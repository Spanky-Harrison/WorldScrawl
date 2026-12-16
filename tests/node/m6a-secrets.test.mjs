// LD-7 M6a: secrets with a cover and a per-actor reveal (npc_reveal: the story only reveals, a player edit takes it back), wants and
// core facts at T2, non-core facts on an exact name trigger (Q3). Through the real handlers: the narrator block (applyFacts), the
// after-reply tracker (onReplyForFlags -> the tracker prompt -> the stubbed answer), npcChatEdit from the real Cast pane on fakedom,
// npcPreview, and the server's /cast validator.
import './ststub.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeDoc } from './fakedom.mjs';
import { TAVERN, clientDir, isTrackerCall } from './helpers.mjs';
import * as H from './ld20-harness.mjs';
import { hesk, person, worldsWith } from './fixtures/hesk.v2.mjs';

const ext = await import('../../extension/index.js');
const scene = await import('../../extension/scene.mjs');
const NPC = await import('../../extension/npc.mjs');
const N = await import('../../extension/names.mjs');
const { exportRecord, secretKey } = await import('../../plugin/shared/npc.mjs');
const { castPanel } = await import('../../plugin/ui/castpanel.mjs');
const { chatStamps, chatStampLines, formFromPlay, formFromRecord, recordFromForm } = await import('../../plugin/ui/castdata.mjs');
const { exitsCache } = await import('../../extension/footer.mjs');
const { positionOf } = await import('../../extension/actors.mjs');
const { rememberWorlds, loadCalendar } = await import('../../extension/clock.mjs');
await loadCalendar();
const PROMPTS = JSON.parse(fs.readFileSync(new URL('../../plugin/prompts/default.json', import.meta.url), 'utf8'));

const LENT = 'Lent Old Tom money last winter and has not seen it back.';
const HESK6 = hesk({ facts: [...hesk().facts, LENT], relations: { 'old-tom': { attitude: 'unfriendly', reason: 'he never pays' } } });
const TOM = person({ id: 'old-tom', name: 'Old Tom', unknownAs: 'the old farmer', pronouns: 'he', role: 'farmer', gist: 'a stooped farmer who never stops complaining about the river',
    schedule: [{ place: TAVERN, activity: 'nursing an ale' }] });
const HERE = clientDir(worldsWith({ 'hesk.json': HESK6, 'old-tom.json': TOM }));
const TRUTH = 'still fences goods for the Kettle crew', COVER = 'says she wants nothing to do with the river trade';
const CORE = "a bargeman's daughter, widowed when the river took her husband Corran eleven years ago; has run the inn alone since";

let n = 0;
function boot(server = HERE) {
    exitsCache.clear();
    globalThis.fetch = async (url, opts = {}) => {
        const u = new URL(String(url), 'http://local');
        const r = server.request(opts.method || 'GET', u.pathname.replace(/^\/api\/plugins\/worldscrawl/, '') + u.search, { json: opts.body ? JSON.parse(opts.body) : undefined });
        return { ok: r.status_code < 400, status: r.status_code, headers: { get: k => r.headers.get(k) }, json: async () => r.json() };
    };
    ext.setPrompts(PROMPTS);
    const worlds = server.get('/worlds').json();
    for (const w of worlds.worlds) w.start_date = { ...w.start_date, time: '17:00' };
    rememberWorlds(worlds);
    const c = SillyTavern.getContext(), id = 'm6a' + (++n);
    c.chatId = id; c.getCurrentChatId = () => id;
    c.chatMetadata = { worldscrawl_enabled: true };
    c.saveChat = async () => {}; c.saveSettingsDebounced = () => {}; c.updateMessageBlock = () => {}; c.addOneMessage = () => {};
    const blocks = {};
    c.setExtensionPrompt = (key, text) => { blocks[key] = String(text ?? ''); };
    c.generateRaw = async () => '{"place": null, "people": [], "wait": null}';
    Object.assign(ext.settings(), { flagNpcs: true, flagTags: true, autoKeep: false });
    c.chat = [{ is_user: false, mes: 'Evening in the common room. The landlady pours ale.', swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_world: { id: 'riverton', name: 'Riverton' }, worldscrawl_location: TAVERN } }];
    return { c, text: () => Object.values(blocks).join('\n') };
}
async function narrate(h, said, reply = null) {
    if (reply) h.c.chat.push({ is_user: false, mes: reply, swipe_id: 0, swipe_info: [{ extra: {} }], extra: {} });
    h.c.chat.push({ is_user: true, mes: said, swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_intent_checked: true } });
    await scene.applyFacts();
    return h.text();
}
const stamp = (h, s) => { const m = h.c.chat[0]; m.extra[NPC.NPC_KEY] = [...(m.extra[NPC.NPC_KEY] ?? []), { swipe: 0, v: 2, id: 'hesk', ...s }]; return m.extra[NPC.NPC_KEY].at(-1); };
const her = h => NPC.npcAt(h.c.chat, h.c.chat.length - 1, scene.castPack().npcs, 'hesk');
const herLine = text => (text.split('\n').find(l => /^(The landlady|Hesk)\b.*:/.test(l)) ?? '');
const focusOf = text => text.slice(text.indexOf('More about'));
const kettle = h => her(h).secrets.find(x => x.id === 'kettle');
const reveal = (extra = {}) => ({ type: 'npc_reveal', secret: 'kettle', to: 'player', ...extra });

test('T2 engaged: wants, the core facts and the cover; never the truth. In the background none of them', async () => {
    const h = boot();
    const bg = herLine(await narrate(h, 'I look around the room.'));
    assert.ok(bg, 'she is listed');
    for (const re of [/Wants:/, /Core facts:/, /What they say/, /Kettle/]) assert.doesNotMatch(bg, re);
    const text = await narrate(h, 'I talk to Hesk.');
    const line = herLine(text);
    assert.match(line, /Wants: keep the Drowned Rat out of debt and out of trouble\./);
    assert.ok(line.includes('Core facts: ' + CORE + '.'), line);
    assert.ok(line.includes('What they say, not the whole truth: ' + COVER + '.'), line);
    assert.doesNotMatch(text, /Kettle crew/, 'the truth is not fed at T2 or in focus');
    // In focus: the non-core facts, once; the core fact is on her line only.
    const focus = focusOf(text);
    assert.match(focus, /Known facts: She came to Riverton as a bargeman's daughter/);
    assert.ok(!focus.includes(CORE), 'the core fact is not fed twice');
    assert.doesNotMatch(focus, /Secrets:/);
});

test('T3 deep focus: the truth, only for a secret the player does not know; the cover stays on her line', async () => {
    const h = boot();
    const text = await narrate(h, 'I ask Hesk about her past and her secrets.');
    assert.ok(focusOf(text).includes('Secrets: ' + TRUTH), text);
    assert.ok(herLine(text).includes(COVER));
});

test('npc_reveal: known to the player, the truth is common ground at T2 (no cover, no deep truth); the story cannot take it back, a player edit can', async () => {
    const h = boot();
    const s = stamp(h, reveal({ source: 'tracker' }));
    let text = await narrate(h, 'I talk to Hesk.');
    assert.ok(herLine(text).includes('Secrets learned by'), herLine(text));
    assert.match(herLine(text), /Secrets learned by .+ \(common ground now\): still fences goods for the Kettle crew\./);
    assert.doesNotMatch(herLine(text), /What they say/);
    assert.equal(NPC.claimResult(her(h), s), 'landed');
    assert.deepEqual(kettle(h).known.player.by, 'the story');
    text = await narrate(h, 'I ask Hesk about her secrets.');
    assert.doesNotMatch(focusOf(text), /Secrets:/, 'a known secret is not a deep-focus truth any more');
    // A known: false that is not a player edit does nothing.
    stamp(h, reveal({ known: false, source: 'tracker' }));
    assert.equal(NPC.secretKnown(kettle(h)), true);
    // The chat editor's stamp (by: map) takes it back.
    const back = stamp(h, reveal({ known: false, by: 'map' }));
    assert.equal(NPC.secretKnown(kettle(h)), false);
    assert.equal(kettle(h).known, undefined);
    assert.equal(NPC.claimResult(her(h), back), 'landed');
    text = await narrate(h, 'I talk to Hesk.');
    assert.ok(herLine(text).includes(COVER));
    assert.doesNotMatch(herLine(text), /Secrets learned by/);
    // Revealed again by a player edit: the record says so.
    stamp(h, reveal({ by: 'map' }));
    assert.equal(kettle(h).known.player.by, 'player edit');
});

test('npc_reveal per actor: known to Old Tom is not known to the player; a missing secret lands nothing; Export never writes who knows', async () => {
    const h = boot();
    const tom = stamp(h, reveal({ to: 'old-tom' }));
    assert.equal(NPC.secretKnown(kettle(h), 'old-tom'), true);
    assert.equal(NPC.secretKnown(kettle(h)), false);
    assert.equal(NPC.claimResult(her(h), tom), 'landed');
    assert.equal(NPC.claimResult(her(h), { ...reveal() }), 'missed', 'not known to the player');
    const text = await narrate(h, 'I talk to Hesk.');
    assert.ok(herLine(text).includes(COVER));
    const none = stamp(h, reveal({ secret: 'nope' }));
    assert.equal(NPC.claimResult(her(h), none), 'missed');
    assert.equal(her(h).secrets.length, 1);
    stamp(h, reveal());
    assert.deepEqual(exportRecord(her(h)).secrets, [{ id: 'kettle', text: TRUTH, cover: COVER }]);
    // The first reveal keeps its message.
    const at = kettle(h).known.player.at;
    stamp(h, reveal());
    assert.equal(kettle(h).known.player.at, at);
    // A later message revealing it again to the player keeps the first reveal; only the named actor is ever taken back.
    h.c.chat.push({ is_user: false, mes: 'The fire crackles.', swipe_id: 0, swipe_info: [{ extra: {} }], extra: {} });
    const later = h.c.chat.length - 1;
    h.c.chat[later].extra[NPC.NPC_KEY] = [...(h.c.chat[later].extra[NPC.NPC_KEY] ?? []), { swipe: 0, v: 2, id: 'hesk', ...reveal({ to: 'old-tom' }) }, { swipe: 0, v: 2, id: 'hesk', ...reveal() }];
    assert.equal(kettle(h).known.player.at, at, 'a second reveal does not move the first');
    assert.equal(kettle(h).known['old-tom'].at, 0);
    h.c.chat[later].extra[NPC.NPC_KEY].push({ swipe: 0, v: 2, id: 'hesk', ...reveal({ known: false, by: 'map' }) });
    assert.equal(NPC.secretKnown(kettle(h)), false);
    assert.equal(NPC.secretKnown(kettle(h), 'old-tom'), true, 'taking it back from the player leaves Old Tom knowing it');
});

test('stamp summaries: who learned which secret, and a player edit taking it back', () => {
    assert.equal(NPC.stampSummary(reveal(), 'Hesk'), 'Hesk: the player learned the secret "kettle"');
    assert.equal(NPC.stampSummary(reveal({ known: false }), 'Hesk'), 'Hesk: the player no longer knows the secret "kettle"');
    assert.equal(NPC.stampSummary(reveal({ to: 'old-tom' }), 'Hesk', { personName: id => (id === 'old-tom' ? 'Old Tom' : '') }), 'Hesk: Old Tom learned the secret "kettle"');
    assert.equal(NPC.stampSummary(reveal({ to: 'old-tom' }), 'Hesk'), 'Hesk: old-tom learned the secret "kettle"');
});

test('a secret added in the chat: an id from its text (another _2 when taken), its cover, and the same truth again sets a new cover', () => {
    const h = boot();
    const add = stamp(h, { type: 'npc_fact', field: 'secrets', text: 'Kettle', cover: 'never heard of it' });
    let x = her(h).secrets.find(y => y.text === 'Kettle');
    assert.deepEqual(x, { id: 'kettle_2', text: 'Kettle', cover: 'never heard of it' }, 'kettle is taken by the file secret');
    assert.equal(NPC.claimResult(her(h), add), 'landed');
    stamp(h, { type: 'npc_fact', field: 'secrets', text: 'Kettle', cover: 'shrugs it off' });
    stamp(h, { type: 'npc_fact', field: 'secrets', text: 'Kettle' });
    x = her(h).secrets.find(y => y.text === 'Kettle');
    assert.equal(x.cover, 'shrugs it off', 'no cover on the stamp keeps the one it has');
    stamp(h, { type: 'npc_fact', field: 'secrets', text: 'Owes the brewer money!' });
    assert.deepEqual(her(h).secrets.at(-1), { id: 'owes_the_brewer_money', text: 'Owes the brewer money!' });
    stamp(h, reveal({ secret: 'kettle_2' }));
    assert.equal(NPC.secretKnown(her(h).secrets.find(y => y.id === 'kettle_2')), true);
    assert.equal(NPC.secretKnown(kettle(h)), false);
});

test('Q3: a non-core fact naming someone the player names through the portal is fed at any tier; a real name the player has not learned is no trigger', async () => {
    const h = boot();
    let line = herLine(await narrate(h, 'I wave at the old farmer.'));
    assert.match(line, /Also true: Lent (Old Tom|the old farmer) money last winter and has not seen it back\./, line);
    assert.doesNotMatch(line, /Knows the old river-smuggling routes/, 'only the facts that name him');
    assert.doesNotMatch(line, /Wants:/, 'she is not engaged');
    line = herLine(await narrate(h, 'I wave at Old Tom.'));
    assert.doesNotMatch(line, /Also true/, 'his name is unknown to the player: no trigger');
    line = herLine(await narrate(h, 'I look at the bar.', 'The old farmer grumbles about the river.'));
    assert.match(line, /Also true: Lent (Old Tom|the old farmer)/, 'the last reply naming him counts');
    line = herLine(await narrate(h, 'I ask about the river and the past.', 'The fire crackles.'));
    assert.doesNotMatch(line, /Also true/, 'loose words never pull a fact');
    const tiers = NPC.npcTiers([her(h)], {}, { said: 'I greet the old farmer.', people: scene.castPack().npcs.map(p => ({ ...p })) });
    assert.deepEqual(tiers.hesk.namedFacts, [LENT]);
});

test('Q3 named facts: never by her own name, and by the other person\'s figure label when a fact calls them that', async () => {
    const SELF = 'Hesk waters the ale on busy nights.';
    const LABEL = 'Owes the old farmer a sack of barley.';
    const W = clientDir(worldsWith({ 'hesk.json': hesk({ facts: [...hesk().facts, LENT, SELF, LABEL] }), 'old-tom.json': TOM }));
    boot(W);
    const people = scene.castPack().npcs.map(p => ({ ...p }));
    const p = people.find(x => x.id === 'hesk');
    assert.deepEqual(NPC.namedFacts(p, people, ['I greet the landlady.']), [], 'her own name in a fact is no trigger');
    assert.deepEqual(NPC.namedFacts(p, people, ['I greet the old farmer.']), [LENT, LABEL]);
    // A lore request about her: every non-core fact is hers already, so no named facts are listed beside them.
    const h = boot(W);
    h.c.chat.push({ is_user: true, mes: 'I wonder about her. [lore] the landlady', swipe_id: 0, extra: {} });
    h.c.executeSlashCommandsWithOptions = async () => {};
    const was = { document: globalThis.document, toastr: globalThis.toastr };
    globalThis.toastr = { info() {}, success() {}, warning() {}, error() {} };
    globalThis.document = { querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, createElement: () => ({ style: {}, append() {}, appendChild() {} }), body: {}, documentElement: {} };
    await globalThis.worldscrawlInterceptor(h.c.chat.filter(m => !m.is_system).map(m => ({ ...m })), 0, () => {}, 'normal');
    await new Promise(r => setTimeout(r, 50));
    Object.assign(globalThis, was);
    await narrate(h, 'I wave at the old farmer.', 'She nods.');
    const tiers = NPC.npcTiers([her(h)], {}, { said: 'I wave at the old farmer.', asked: ['the landlady'], people: scene.castPack().npcs.map(x => ({ ...x })) });
    assert.equal(tiers.hesk.topical, true, 'the lore request made her topical');
    assert.deepEqual(tiers.hesk.namedFacts, []);
});

test("the inspector's What the narrator was told: '+ facts' says a fact named someone just named, and a lore request still says its own reason", async () => {
    const h = boot();
    await narrate(h, 'I wave at the old farmer.');
    h.c.chat.push({ is_user: false, mes: 'He waves back.', swipe_id: 0, swipe_info: [{ extra: {} }], extra: {} });
    const c = h.c;
    const env = { exists: a => !!a, relocate: {}, names: a => a, clock: k => scene.npcClock(c.chat, k), playerAt: k => positionOf(c.chat, Math.min(k, c.chat.length - 1))?.address ?? '' };
    const v = NPC.narratorView(c.chat, c.chat.length - 1, scene.castPack().npcs, env);
    assert.equal(v.listed.find(x => x.id === 'hesk').topical, 'a fact names someone just named');
    await narrate(h, 'I look at the fire.', 'The fire crackles.');
    c.chat.push({ is_user: false, mes: 'Quiet.', swipe_id: 0, swipe_info: [{ extra: {} }], extra: {} });
    assert.equal(NPC.narratorView(c.chat, c.chat.length - 1, scene.castPack().npcs, env).listed.find(x => x.id === 'hesk').topical, '');
});

test('Q3: while someone else is the focus, her facts naming him stay on her own line', async () => {
    const h = boot();
    h.c.chat.push({ is_user: false, mes: 'Hesk says his name is Old Tom.', swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_npc: [{ swipe: 0, type: 'npc_name', v: 2, id: 'old-tom', who: 'player', source: 'bracket' }] } });
    for (const said of ['I talk to Old Tom.', 'I look at Old Tom.']) {
        const text = await narrate(h, said, 'The fire crackles.');
        assert.match(text, /More about Old Tom:/, 'he is the focus');
        assert.match(herLine(text), /Also true: Lent Old Tom money last winter and has not seen it back\./, said + ': ' + herLine(text));
    }
});

test('Q3: a lore request about her pulls every non-core fact (not twice); in focus they are in the focus slice instead', async () => {
    const h = boot();
    // The bracket is read by the generation interceptor (it stamps the lore request), then the next turn is fed.
    h.c.chat.push({ is_user: true, mes: 'I wonder about her. [lore] the landlady', swipe_id: 0, extra: {} });
    h.c.executeSlashCommandsWithOptions = async () => {};
    const was = { document: globalThis.document, toastr: globalThis.toastr };
    globalThis.toastr = { info() {}, success() {}, warning() {}, error() {} };
    globalThis.document = { querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, createElement: () => ({ style: {}, append() {}, appendChild() {} }), body: {}, documentElement: {} }; // as ld10-lore-person
    await globalThis.worldscrawlInterceptor(h.c.chat.filter(m => !m.is_system).map(m => ({ ...m })), 0, () => {}, 'normal');
    await new Promise(r => setTimeout(r, 50));
    Object.assign(globalThis, was);
    const text = await narrate(h, 'I wave at the old farmer.', 'She nods.');
    const line = herLine(text);
    assert.match(line, /Also true: She came to Riverton/);
    assert.equal(line.match(/Lent (Old Tom|the old farmer) money/g)?.length, 1);
    const f = await narrate(h, 'I talk to Hesk about the old farmer.');
    assert.doesNotMatch(herLine(f), /Also true/);
    assert.match(focusOf(f), /Lent (Old Tom|the old farmer) money/);
});

test('concealed: her cover and the common-ground line sit under the figure label, never her name', async () => {
    const h = H.inn();
    h.c.chat[0].extra.worldscrawl_location = TAVERN;
    h.c.chat.push({ is_user: false, mes: 'Hesk veils herself, robe and blindfold.', swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: 'veil' } });
    const i = h.c.chat.length - 1;
    await H.kept(h.c, i, { action: 'outfit', op: 'add', item: 'black full veil robe' });
    await H.kept(h.c, i, { action: 'outfit', op: 'add', item: 'blindfold' });
    (h.c.chat[i].extra.worldscrawl_npc ??= []).push({ swipe: 0, v: 2, type: 'npc_reveal', id: 'hesk', secret: 'kettle', to: 'player' });
    h.c.chat.push({ is_user: true, mes: 'I talk to the shrouded figure.', swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: 'u', worldscrawl_intent_checked: true } });
    await H.scene.applyFacts();
    const block = Object.values(h.blocks).join('\n');
    const line = block.split('\n').find(l => /common ground now/.test(l)) ?? '';
    assert.match(line, /^A [a-z ]*shrouded figure: /i, line);
    assert.match(line, /Secrets learned by .+ \(common ground now\): still fences goods for the Kettle crew\./);
    assert.doesNotMatch(line.replace(/their name is Hesk\./, ''), /Hesk/, 'only the existing gate sentence has the name');
});

test('the tracker: its people list shows the secrets the player does not know with their ids; a reveal lands at once (no review), a repeat or an unknown id is skipped and noted', async () => {
    const h = H.inn();
    const reads = [];
    let answer = () => H.NOTHING;
    h.c.generateRaw = async args => { if (isTrackerCall(args)) { reads.push(String(args?.prompt ?? '')); return answer(); } return '{}'; };
    const turn = async (said, story) => {
        h.c.chat.push({ is_user: true, mes: said, swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_intent_checked: true } });
        h.c.chat.push({ is_user: false, mes: story, swipe_id: 0, swipes: [story], swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: 'r' + h.c.chat.length } });
        const at = h.c.chat.length - 1;
        await H.discovery.onReplyForFlags(at);
        await H.flush(40);
        return at;
    };
    const ans = people => () => JSON.stringify({ place: null, wait: null, people });
    answer = ans([{ id: N.handleOf('hesk'), action: 'reveal', secret: 'kettle', known: false }]);
    const at = await turn('Who do you fence for?', 'Hesk sighs. "The Kettle crew. Keep it quiet."');
    const line = reads[0].split('\n').find(l => /\[p[0-9a-z]{4}\]/.test(l)) ?? '';
    assert.match(line, /Known facts: [^\n]*\. Secrets the player does not know yet: \[kettle\] still fences goods for the Kettle crew\. Memories:/, line);
    assert.match(reads[0], /Reveal: \{"id": "their-id", "action": "reveal", "secret": "kettle"\}/);
    const s = (h.c.chat[at].extra[H.NPC_KEY] ?? []).find(x => x.type === 'npc_reveal');
    assert.ok(s, 'stamped');
    assert.equal(s.pending, undefined, 'no review card');
    assert.equal(s.to, 'player');
    assert.equal(s.known, undefined, 'the story only reveals: a known: false from the model is not read');
    const now = H.view(h.c);
    assert.equal(NPC.secretKnown(now.secrets.find(x => x.id === 'kettle')), true);
    // Asked again: the list no longer has it, and a repeat reveal (or one for a secret she does not have) stamps nothing.
    answer = ans([{ id: N.handleOf('hesk'), action: 'reveal', secret: 'kettle' }, { id: N.handleOf('hesk'), action: 'reveal', secret: 'nope' }, { id: N.handleOf('hesk'), action: 'reveal' }]);
    const at2 = await turn('Anything else?', 'Hesk shakes her head.');
    assert.doesNotMatch(reads[1], /Secrets the player does not know yet/);
    assert.equal((h.c.chat[at2].extra[H.NPC_KEY] ?? []).filter(x => x.type === 'npc_reveal').length, 0);
    const notes = JSON.stringify(h.c.chat[at2].extra);
    assert.match(notes, /the player already knows \\"kettle\\"/);
    assert.match(notes, /no such secret \\"nope\\"/);
    assert.match(notes, /Hesk: the player already knows \\"kettle\\"/, 'the note names her');
    assert.match(notes, /Hesk: no such secret \\"nope\\"/, 'the note names her');
    assert.doesNotMatch(notes, /undefined/, 'a reveal with no secret is no reveal at all');
});

test('the chat editor: a known box per secret (not in a file form); ticking it is an npc_reveal, unticking it takes it back; a cover is stamped with its secret', async () => {
    const h = boot();
    const doc = makeDoc();
    let saved = null;
    const panel = castPanel(doc, {
        load: async () => HERE.get('/cast?world=riverton').json(), outline: async () => null, play: () => scene.mapNpcs(h.c.chat, { address: TAVERN }), placeName: a => a,
        chatAt: () => ({ msg: h.c.chat.length - 1, swipe: h.c.chat.at(-1).swipe_id ?? null }),
        chatEdit: async (id, stamps, at) => ({ ...(await scene.npcChatEdit({ chatId: h.c.chatId, msg: at.msg, swipe: at.swipe, id, stamps })), count: stamps.length }),
        save: async body => { saved = body; return { ok: true }; },
    });
    await panel.refresh();
    const q = sel => panel.el.querySelectorAll(sel);
    const input = (el, v) => { el.value = v; el.dispatchEvent({ type: 'input' }); };
    const tick = (el, v) => { el.checked = v; el.dispatchEvent({ type: 'change' }); };
    const open = () => { panel.selectId('hesk', 'resolved'); q('.cast-edit')[0].click(); };
    open();
    assert.match(q('.castform')[0].textContent, /The cover is fed while the player deals with them; the truth only when they are the focus of a deep question\./);
    assert.equal(q('.cf-secrets-known').length, 1);
    assert.equal(q('.cf-secrets-known')[0].checked, false);
    tick(q('.cf-secrets-known')[0], true);
    q('.castform .cast-save')[0].click();
    assert.match(q('.cast-review')[0].textContent, /you know the secret "kettle"/);
    q('.cast-confirm')[0].click();
    await new Promise(r => setTimeout(r, 80));
    assert.equal(NPC.secretKnown(kettle(h)), true);
    assert.equal(kettle(h).known.player.by, 'player edit');
    // Reopened: ticked. Unticked, with a new cover, and a new secret with its cover: the stamps say so.
    await panel.refresh();
    open();
    assert.equal(q('.cf-secrets-known')[0].checked, true);
    tick(q('.cf-secrets-known')[0], false);
    input(q('.cf-secrets-cover')[0], 'swears she is out of the river trade');
    q('.cf-addsecrets')[0].click();
    input(q('.cf-secrets-text')[1], 'owes the brewer money');
    input(q('.cf-secrets-cover')[1], 'says the brewer is paid up');
    q('.castform .cast-save')[0].click();
    const review = q('.cast-review')[0].textContent;
    assert.match(review, /you no longer know the secret "kettle"/);
    assert.match(review, /secret: owes the brewer money/);
    q('.cast-confirm')[0].click();
    await new Promise(r => setTimeout(r, 80));
    assert.equal(NPC.secretKnown(kettle(h)), false);
    assert.equal(kettle(h).cover, 'swears she is out of the river trade');
    assert.deepEqual(her(h).secrets.at(-1), { id: 'owes_the_brewer_money', text: 'owes the brewer money', cover: 'says the brewer is paid up' });
    const text = await narrate(h, 'I talk to Hesk.');
    assert.ok(herLine(text).includes('What they say, not the whole truth: swears she is out of the river trade; says the brewer is paid up.'), herLine(text));
    // A file form has no known box.
    await panel.refresh();
    panel.selectId('hesk', 'resolved');
    q('.cast-saveas')[0].click();
    assert.equal(q('.cf-secrets-known').length, 0);
    assert.match(q('.castform')[0].textContent, /until the player learns it/);
});

test('chatStamps: clearing a cover is reported; a known box on a new secret reveals it by the id its text makes; known on a file secret uses its id', () => {
    const h = boot();
    const play = scene.mapNpcs(h.c.chat, { address: TAVERN }).find(p => p.id === 'hesk');
    const f = formFromPlay(play);
    assert.deepEqual(f.secrets, [{ id: 'kettle', text: TRUTH, cover: COVER, known: false }]);
    f.secrets[0].cover = '';
    f.secrets.push({ id: '', text: 'Owes Bryn', cover: '', known: true });
    const r = chatStamps(play, f);
    assert.deepEqual(r.cannot, ['clear the cover of the secret "' + TRUTH + '"']);
    assert.deepEqual(r.stamps, [{ type: 'npc_fact', field: 'secrets', text: 'Owes Bryn' }, { type: 'npc_reveal', secret: 'owes_bryn', to: 'player', known: true }]);
    assert.deepEqual(chatStampLines(r.stamps), ['secret: Owes Bryn', 'you know the secret "owes_bryn"']);
    const g = formFromPlay(play);
    g.secrets[0].known = true;
    assert.deepEqual(chatStamps(play, g).stamps, [{ type: 'npc_reveal', secret: 'kettle', to: 'player', known: true }]);
    assert.deepEqual(chatStamps(play, formFromPlay(play)).stamps, [], 'nothing changed: nothing stamped');
    // Two secrets: the known box follows the one the player learned, and only what the player learned.
    const h2 = boot();
    stamp(h2, { type: 'npc_fact', field: 'secrets', text: 'Owes the brewer money', cover: 'says the brewer is paid up' });
    stamp(h2, reveal({ to: 'old-tom' }));
    const boxes = () => formFromPlay(scene.mapNpcs(h2.c.chat, { address: TAVERN }).find(x => x.id === 'hesk')).secrets.map(x => [x.id, x.known]);
    assert.deepEqual(boxes(), [['kettle', false], ['owes_the_brewer_money', false]], 'known to Old Tom is not known to the player');
    stamp(h2, reveal({ secret: 'owes_the_brewer_money' }));
    assert.deepEqual(boxes(), [['kettle', false], ['owes_the_brewer_money', true]]);
});

test('the file: a secret without an id gets one from its text (the editor saves it), two secrets may not share an id', () => {
    const f = formFromRecord(hesk());
    f.secrets.push({ id: '', text: 'Hides a  letter from Corran.', cover: '' });
    assert.deepEqual(recordFromForm(f).secrets, [{ id: 'kettle', text: TRUTH, cover: COVER }, { id: 'hides_a_letter_from_corran', text: 'Hides a  letter from Corran.' }]);
    assert.equal(secretKey({ text: '!!!' }), 'secret');
    assert.equal(secretKey({ id: '  x1 ', text: 'y' }), 'x1');
    assert.equal(secretKey({ id: '   ', text: 'Owes Bryn' }), 'owes_bryn', 'a blank id is no id: made from the text');
    assert.equal(secretKey({ text: 'a'.repeat(39) + ' bcd' }), 'a'.repeat(39), 'cut to 40 characters, no trailing _');
    const ok = clientDir(worldsWith({ 'hesk.json': hesk({ secrets: [{ text: 'Hides a letter.' }] }) })).get('/cast?world=riverton').json();
    const got = ok.npcs.find(p => p.id === 'hesk');
    assert.deepEqual(got.secrets, [{ id: 'hides_a_letter', text: 'Hides a letter.' }]);
    const bad = clientDir(worldsWith({ 'hesk.json': hesk({ secrets: [{ id: 'kettle', text: 'one' }, { text: 'Kettle' }] }) })).get('/cast?world=riverton').json();
    assert.match(JSON.stringify(bad), /secrets\[1\] has the id \\"kettle\\" another secret already has/);
});

test('the Narrator preview: engaged shows wants, core facts and the cover; deep shows the truth; after a reveal, common ground and no truth', async () => {
    const h = boot();
    const view = (r, k) => { const v = r.views.find(x => x.key === k); return v.present + '\n' + v.focus; };
    let r = await scene.npcPreview({ chatId: h.c.chatId, id: 'hesk' });
    assert.doesNotMatch(view(r, 'present'), /Wants:|Core facts:|What they say/);
    assert.match(view(r, 'engaged'), /Wants: keep the Drowned Rat/);
    assert.ok(view(r, 'engaged').includes('Core facts: ' + CORE));
    assert.ok(view(r, 'engaged').includes(COVER));
    assert.doesNotMatch(view(r, 'focus'), /Kettle crew/);
    assert.ok(view(r, 'deep').includes('Secrets: ' + TRUTH));
    stamp(h, reveal());
    r = await scene.npcPreview({ chatId: h.c.chatId, id: 'hesk' });
    assert.match(view(r, 'engaged'), /common ground now\): still fences goods for the Kettle crew/);
    assert.doesNotMatch(view(r, 'deep'), /Secrets: /);
    assert.doesNotMatch(view(r, 'engaged'), /What they say/);
});

test('the tracker: a reveal whose secret id has spaces around it still names the secret', async () => {
    const h = H.inn();
    let answer = () => H.NOTHING;
    h.c.generateRaw = async args => (isTrackerCall(args) ? answer() : '{}');
    answer = () => JSON.stringify({ place: null, wait: null, people: [{ id: N.handleOf('hesk'), action: 'reveal', secret: '  kettle ' }] });
    h.c.chat.push({ is_user: true, mes: 'Who do you fence for?', swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_intent_checked: true } });
    h.c.chat.push({ is_user: false, mes: 'Hesk sighs. "The Kettle crew."', swipe_id: 0, swipes: ['Hesk sighs. "The Kettle crew."'], swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: 'r' + h.c.chat.length } });
    const at = h.c.chat.length - 1;
    await H.discovery.onReplyForFlags(at);
    await H.flush(40);
    const s = (h.c.chat[at].extra[H.NPC_KEY] ?? []).find(x => x.type === 'npc_reveal');
    assert.equal(s?.secret, 'kettle', 'the id is trimmed: ' + JSON.stringify(h.c.chat[at].extra[H.NPC_KEY]));
    assert.equal(NPC.secretKnown(NPC.npcAt(h.c.chat, at, scene.castPack().npcs, 'hesk').secrets.find(x => x.id === 'kettle')), true, 'the player learned it');
});
