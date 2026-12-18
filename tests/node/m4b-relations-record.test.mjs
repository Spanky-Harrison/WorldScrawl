// LD-7 M4b: one relations record per person, relations.<who> = {attitude, reason, bond, knows}. The cast file's rows are
// its start; npc_disposition writes the attitude, the new npc_bond stamp the bond, npc_name / npc_rel / a first meeting the
// knows record. No disposition, rel or fromCast record is left. Through the real handlers: the served cast files (validator,
// /worlds), the fold (npcAt), the narrator block (applyFacts), prepareNpcs, the chat editor (chatStamps -> npcChatEdit),
// export (exportRecord) and the card summaries.
import './ststub.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeDoc } from './fakedom.mjs';
import { TAVERN, clientDir, pickPc } from './helpers.mjs';
import { hesk, person, worldsWith } from './fixtures/hesk.v2.mjs';
(await import('../../plugin/ui/castdata.mjs')).setSelf('pc'); // P1b-2: the Cast pane's "you" is the fixture protagonist

const ext = await import('../../extension/index.js');
const scene = await import('../../extension/scene.mjs');
const NPC = await import('../../extension/npc.mjs');
const { knows } = await import('../../extension/names.mjs');
const { exportRecord } = await import('../../plugin/shared/npc.mjs');
const { castPanel } = await import('../../plugin/ui/castpanel.mjs');
const { chatStamps, formFromPlay, playSummary, resolvedCard, castRows, chatStampLines, stampCard, whyRows } = await import('../../plugin/ui/castdata.mjs');
const { createStamp } = await import('./fixtures/hesk.v2.mjs');
const { exitsCache } = await import('../../extension/footer.mjs');
const { rememberWorlds, loadCalendar } = await import('../../extension/clock.mjs');
await loadCalendar();
const PROMPTS = JSON.parse(fs.readFileSync(new URL('../../plugin/prompts/default.json', import.meta.url), 'utf8'));

const HESK_REL = hesk({ relations: { 'old-tom': { attitude: 'unfriendly', reason: 'he never pays', bond: 'owes him money; avoids him' } } });
const TOM = person({ id: 'old-tom', name: 'Old Tom', unknownAs: 'the old farmer', pronouns: 'he', role: 'farmer', gist: 'a stooped farmer who never stops complaining about the river',
    schedule: [{ place: TAVERN, activity: 'nursing an ale' }] });
const HERE = clientDir(worldsWith({ 'hesk.json': HESK_REL, 'old-tom.json': TOM }));
const COLD = clientDir(worldsWith({ 'hesk.json': hesk({ relations: { pc: null } }), 'old-tom.json': TOM })); // no starting attitude toward the player

let n = 0;
function boot(server) {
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
    const c = SillyTavern.getContext(), id = 'm4b' + (++n);
    c.chatId = id; c.getCurrentChatId = () => id;
    c.chatMetadata = { worldscrawl_enabled: true };
    c.saveChat = async () => {}; c.saveSettingsDebounced = () => {}; c.updateMessageBlock = () => {}; c.addOneMessage = () => {};
    const blocks = {};
    c.setExtensionPrompt = (key, text) => { blocks[key] = String(text ?? ''); };
    c.generateRaw = async () => '{"place": null, "people": [], "wait": null}';
    Object.assign(ext.settings(), { flagNpcs: true, flagTags: true, autoKeep: false });
    c.chat = pickPc([{ is_user: false, mes: 'Evening in the common room. The landlady pours ale.', swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_world: { id: 'riverton', name: 'Riverton' }, worldscrawl_location: { pc: TAVERN } } }]);
    return { c, text: () => Object.values(blocks).join('\n') };
}
async function narrate(h, said) {
    h.c.chat.push({ is_user: true, mes: said, swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_intent_checked: true } });
    await scene.applyFacts();
    return h.text();
}
const stamp = (h, s) => { const m = h.c.chat[0]; m.extra[NPC.NPC_KEY] = [...(m.extra[NPC.NPC_KEY] ?? []), { swipe: 0, v: 2, id: 'hesk', ...s }]; return m.extra[NPC.NPC_KEY].at(-1); };
const her = h => NPC.npcAt(h.c.chat, h.c.chat.length - 1, scene.castPack().npcs, 'hesk');
const herLine = text => (text.split('\n').find(l => /^(The landlady|Hesk)\b.*:/.test(l)) ?? '');

test('one record: the file rows are the start; disposition and npc_bond stamps write relations.<who>; no disposition, rel or fromCast is left', async () => {
    const h = boot(HERE);
    const start = her(h);
    for (const k of ['disposition', 'rel', 'fromCast']) assert.equal(k in start, false, k + ' is gone');
    assert.deepEqual(start.relations['old-tom'], { attitude: 'unfriendly', reason: 'he never pays', bond: 'owes him money; avoids him', knows: { state: 'named', at: null, by: 'cast file' } });
    assert.deepEqual(start.relations.pc, { attitude: 'indifferent', reason: 'Strangers are customers until they make trouble.', knows: { state: 'unmet', at: null, by: 'cast file' } });
    assert.deepEqual(NPC.attitudeOf(start), { value: 'indifferent', reason: 'Strangers are customers until they make trouble.' });
    assert.deepEqual(NPC.attitudeOf(start, 'old-tom'), { value: 'unfriendly', reason: 'he never pays' });
    assert.deepEqual(NPC.attitudeOf(start, 'bryn'), { value: 'unknown', reason: '' });
    const d = stamp(h, { type: 'npc_disposition', who: 'old-tom', value: 'friendly', reason: 'he paid at last', dramatic: true });
    const b = stamp(h, { type: 'npc_bond', who: 'old-tom', text: 'paid his debt; drinks on credit again' });
    const now = her(h);
    assert.deepEqual(now.relations['old-tom'], { attitude: 'friendly', reason: 'he paid at last', bond: 'paid his debt; drinks on credit again', knows: { state: 'named', at: null, by: 'cast file' } });
    assert.deepEqual(now.castRelations['old-tom'], { attitude: 'unfriendly', reason: 'he never pays', bond: 'owes him money; avoids him' }, 'the file start stays beside it');
    assert.equal(NPC.dispositionFold(d).from, 'unfriendly', 'the ladder starts from the file attitude');
    assert.equal(NPC.claimResult(now, d), 'landed');
    assert.equal(NPC.claimResult(now, b), 'landed');
    assert.equal(NPC.claimResult(now, { ...b, text: 'something else' }), 'missed');
    assert.equal(NPC.claimResult(now, { ...b, text: '  paid his debt; drinks on credit again ' }), 'landed', 'the claim is compared trimmed');
    assert.equal(NPC.claimResult({ relations: { pc: { bond: ' trusted ' } } }, { type: 'npc_bond', who: 'pc', text: 'trusted' }), 'landed', 'and so is the bond');
    assert.equal(NPC.claimResult(now, { ...b, text: '  ' }), 'missed', 'an empty claim never lands');
    assert.equal(NPC.claimResult(now, { ...b, who: undefined }), 'missed', 'no who is nobody, whose bond this is not');
    assert.equal(NPC.stampSummary(b, 'Hesk'), 'Hesk: bond with old-tom: paid his debt; drinks on credit again');
    assert.equal(NPC.stampSummary({ type: 'npc_bond', text: 'x' }, 'Hesk'), 'Hesk: bond with someone: x'); // P1b-2: who is always written
    assert.equal(NPC.stampSummary({ type: 'npc_bond', who: 'pc', text: 'x' }, 'Hesk', { personName: id => ({ pc: 'Joe' })[id] }), 'Hesk: bond with Joe: x');
    assert.equal(NPC.claimResult(start, { type: 'npc_bond', who: 'bryn', text: '' }), 'missed', 'an empty claim on no bond is not a landing');
    assert.match(JSON.stringify(stampCard({ ...b, msg: 0 }, { who: 'Hesk', editing: true })), /"label":"Bond"/, 'the Cast pane card edits a bond as Bond');
    // M4a feeding reads the one record: the relation line has the play attitude and the play bond.
    const text = await narrate(h, 'I talk to Hesk.');
    assert.match(herLine(text), /Relationships: the old farmer: friendly \(he paid at last\), paid his debt; drinks on credit again/);
    assert.doesNotMatch(text, /he never pays|owes him money/);
});

test('each message keeps its own relation record: a later stamp never changes an earlier frame', async () => {
    const h = boot(HERE);
    h.c.chat.push({ is_user: false, mes: 'Tom pays.', swipe_id: 0, swipe_info: [{ extra: {} }], extra: { [NPC.NPC_KEY]: [{ swipe: 0, v: 2, id: 'hesk', type: 'npc_disposition', who: 'old-tom', value: 'indifferent', reason: 'he paid' }, { swipe: 0, v: 2, id: 'hesk', type: 'npc_bond', who: 'old-tom', text: 'square now' }] } });
    const frames = NPC.framesOf(h.c.chat, 1, scene.castPack().npcs);
    assert.deepEqual(frames[0].get('hesk').relations['old-tom'], { attitude: 'unfriendly', reason: 'he never pays', bond: 'owes him money; avoids him', knows: { state: 'named', at: null, by: 'cast file' } });
    assert.deepEqual(frames[1].get('hesk').relations['old-tom'], { attitude: 'indifferent', reason: 'he paid', bond: 'square now', knows: { state: 'named', at: null, by: 'cast file' } });
});

test('npc_bond: toward the player by default, at most 240 characters; a bond is no longer an npc_fact path; an empty one is nothing', async () => {
    const h = boot(HERE);
    stamp(h, { type: 'npc_fact', field: 'relations.pc.bond', text: 'old fact path' });
    stamp(h, { type: 'npc_bond', who: 'Corran', text: '   ' });
    let p = her(h);
    assert.equal(p.relations.pc.bond, undefined, 'the old fact path writes nothing');
    assert.equal(p.facts.includes('old fact path'), false);
    assert.deepEqual(p.relations.Corran, { bond: 'late husband, drowned in a spring flood eleven years ago', knows: { state: 'named', at: null, by: 'cast file' } });
    stamp(h, { who: 'pc', type: 'npc_bond', text: 'x'.repeat(241) });
    assert.equal(her(h).relations.pc.bond, undefined, 'over the cap is refused, like a file bond');
    stamp(h, { who: 'pc', type: 'npc_bond', text: 'x'.repeat(240) });
    p = her(h);
    assert.equal(p.relations.pc.bond, 'x'.repeat(240));
    assert.equal(p.relations.pc.attitude, 'indifferent', 'the bond leaves the attitude alone');
});

test('knows: npc_name, npc_rel and a first meeting write relations.<who>.knows; names reads it', async () => {
    const h = boot(HERE);
    assert.deepEqual(NPC.relOf(her(h)), { state: 'unmet', at: null, by: 'cast file' });
    stamp(h, { who: 'pc', type: 'npc_memory', note: 'Saw the player come in.' });
    assert.deepEqual(her(h).relations.pc.knows, { state: 'met', at: 0, by: 'memory' });
    assert.equal(her(h).relations.pc.attitude, 'indifferent', 'a first meeting keeps the file attitude');
    assert.equal(knows(her(h)).known, false);
    stamp(h, { type: 'npc_name', who: 'pc', source: 'bracket' });
    assert.deepEqual(her(h).knownBy.pc, { state: 'named', at: 0, by: 'name bracket' });
    assert.equal(knows(her(h)).known, true);
    stamp(h, { type: 'npc_rel', who: 'pc', state: 'met' });
    assert.deepEqual(NPC.relOf(her(h)), { state: 'met', at: 0, by: 'player edit' });
    stamp(h, { type: 'npc_name', who: 'old-tom', source: 'tracker' });
    assert.deepEqual(NPC.npcAt(h.c.chat, h.c.chat.length - 1, scene.castPack().npcs, 'old-tom').relations.hesk.knows, { state: 'named', at: null, by: 'cast file' });
    assert.equal(her(h).relations['old-tom'].attitude, 'unfriendly', 'meeting Tom keeps her file attitude to him');
    stamp(h, { type: 'npc_follow', who: 'Bryn' });
    assert.deepEqual(her(h).relations.Bryn, { knows: { state: 'met', at: 0, by: 'follow' }, attitude: 'indifferent', reason: 'just met' });
    assert.equal(NPC.relationsOf(her(h)).Bryn, undefined, 'a first meeting default is not a relation');
    const sum = playSummary(her(h));
    assert.deepEqual(sum.find(r => r[0] === 'Knows you'), ['Knows you', "met you, doesn't know your name (message #0, player edit)"]);
    assert.deepEqual(sum.find(r => r[0] === 'Toward you'), ['Toward you', 'indifferent (Strangers are customers until they make trouble.)']);
});

test('export: the file start without the playthrough, the play attitude with it; bonds both ways; knows never', async () => {
    const h = boot(HERE);
    stamp(h, { type: 'npc_disposition', who: 'old-tom', value: 'friendly', reason: 'he paid at last', dramatic: true });
    stamp(h, { type: 'npc_disposition', who: 'pc', value: 'unfriendly', reason: '', dramatic: true });
    h.c.chat.push({ is_user: false, mes: 'Tom settles up.', swipe_id: 0, swipe_info: [{ extra: {} }], extra: { [NPC.NPC_KEY]: [{ swipe: 0, v: 2, id: 'hesk', type: 'npc_bond', who: 'old-tom', text: 'paid his debt' }] } });
    stamp(h, { type: 'npc_name', who: 'pc', source: 'bracket' });
    stamp(h, { type: 'npc_follow', who: 'Bryn' });
    const p = her(h);
    const file = exportRecord(p), play = exportRecord(p, { includePlay: true });
    assert.deepEqual(file.relations, { pc: { attitude: 'indifferent', reason: 'Strangers are customers until they make trouble.', knows: 'unmet' }, Corran: { bond: 'late husband, drowned in a spring flood eleven years ago' },
        'old-tom': { attitude: 'unfriendly', reason: 'he never pays', bond: 'paid his debt' } });
    assert.deepEqual(play.relations, { pc: { attitude: 'unfriendly', knows: 'unmet' }, Corran: { bond: 'late husband, drowned in a spring flood eleven years ago' },
        'old-tom': { attitude: 'friendly', reason: 'he paid at last', bond: 'paid his debt' }, Bryn: { attitude: 'indifferent', reason: 'just met' } });
    assert.doesNotMatch(JSON.stringify([file, play]), /"knows":\{|disposition|fromCast/);
    assert.deepEqual(castRows([], [{ ...p, record: file }]).map(r => r.disposition), ['unfriendly'], 'the cast list shows the play attitude');
    const mapped = scene.mapNpcs(h.c.chat, await (await import('../../extension/doors.mjs')).currentLocation()).find(x => x.id === 'hesk');
    assert.equal(mapped.relations['old-tom'].bond, 'paid his debt', 'the map state carries the one record');
    const rec = scene.castPack().npcs.find(x => x.id === 'hesk');
    const card = resolvedCard(rec, mapped);
    assert.equal(card.find(r => r.key === 'Disposition')?.source, 'message #0', 'changed in play: not the cast file');
    assert.deepEqual(castRows([rec], [mapped]).find(r => r.id === 'hesk').disposition, 'unfriendly', 'a cast person in play shows the play attitude');
    assert.deepEqual(castRows([rec], []).find(r => r.id === 'hesk').disposition, 'indifferent', 'not in play: the file attitude');
    assert.deepEqual(whyRows(mapped).find(r => r[0] === 'Toward you'), ['Toward you', 'unfriendly']);
    const form = formFromPlay(mapped);
    assert.deepEqual([form.disposition, form.reason], ['unfriendly', ''], 'In this chat starts from the play attitude, not the file one');
    const form2 = formFromPlay({ ...mapped, relations: { ...mapped.relations, pc: { attitude: 'friendly', reason: 'a kind word' } } });
    assert.deepEqual([form2.disposition, form2.reason], ['friendly', 'a kind word']);
    assert.equal(card.find(r => r.key === 'Disposition')?.value, 'unfriendly');
    assert.equal(card.find(r => r.key === 'Bonds')?.source, 'message #1', 'the bond row names its npc_bond stamp, and only it');
});

test('a kept bond is edited through decideNpc: the typed text replaces it on the record; an empty edit keeps it', async () => {
    const h = boot(HERE);
    scene.addNpcStamp(h.c.chat[0], { type: 'npc_bond', v: 2, id: 'hesk', who: 'old-tom', text: 'owes him' });
    const s = h.c.chat[0].extra[NPC.NPC_KEY].find(x => x.type === 'npc_bond');
    scene.decideNpc(h.c.chat, s.identity, s.decisionRev, 'edit', { text: '' });
    assert.equal(s.text, 'owes him');
    const res = scene.decideNpc(h.c.chat, s.identity, s.decisionRev, 'edit', { text: 'paid him back' });
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.equal(s.text, 'paid him back');
    assert.equal(her(h).relations['old-tom'].bond, 'paid him back');
});

test('the chat editor writes bonds as npc_bond stamps and npcChatEdit keeps them on the record', async () => {
    const h = boot(HERE);
    const p = her(h), play = { ...p, record: exportRecord(p) };
    const f = formFromPlay(play);
    f.playerBond = 'her best customer';
    f.relations = f.relations.map(r => (r.who === 'old-tom' ? { ...r, bond: 'drinks on credit' } : r));
    const { stamps, cannot } = chatStamps(play, f);
    assert.deepEqual(cannot, []);
    assert.deepEqual(stamps, [{ type: 'npc_bond', who: 'old-tom', text: 'drinks on credit' }, { type: 'npc_bond', who: 'pc', text: 'her best customer' }]);
    assert.deepEqual(chatStampLines(stamps), ['bond with old-tom: drinks on credit', 'bond with you: her best customer']);
    const res = await scene.npcChatEdit({ chatId: h.c.chatId, msg: 0, swipe: 0, id: 'hesk', stamps });
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.equal(her(h).relations['old-tom'].bond, 'drinks on credit');
    assert.equal(her(h).relations.pc.bond, 'her best customer');
    // Clearing a bond is not a stamp (a chat edit only adds); it is reported, and the bond stays.
    const p2 = her(h), play2 = { ...p2, record: exportRecord(p2) };
    const g = formFromPlay(play2);
    assert.equal(g.playerBond, 'her best customer');
    g.playerBond = '';
    assert.deepEqual(chatStamps(play2, g), { stamps: [], cannot: ['clear the bond with you (turn its stamp off in the chat instead)'] });
    assert.equal(her(h).relations.pc.bond, 'her best customer', 'nothing stamped: the bond stays');
    // The chat stamp lines: a schedule edit lists each entry (a might entry, a place, an off-map one, no activity) or "(none)".
    assert.deepEqual(chatStampLines([{ type: 'npc_schedule', schedule: [{ might: ['a', 'b'], activity: 'x' }, { place: 'p', where: 'w', activity: 'y' }, { where: 'w' }, {}] }, { type: 'npc_schedule', schedule: [] }, { type: 'npc_schedule' }]),
        ['schedule: might be at a, b — x; p — y; w — ; off the map — ', 'schedule: (none)', 'schedule: (none)']);
});

test('Ast R1: clearing a bond, deleting a row with a bond, or renaming such a row is reported through cannot; a bond-less row dropped is nothing', async () => {
    const h = boot(HERE);
    const p0 = her(h), play0 = { ...p0, record: exportRecord(p0) };
    const seed = formFromPlay(play0);
    seed.playerBond = 'her best customer';
    seed.relations = [...seed.relations.map(r => (r.who === 'old-tom' ? { ...r, bond: 'drinks on credit' } : r)), { who: 'Bryn', attitude: 'friendly', reason: '', bond: '' }];
    const res = await scene.npcChatEdit({ chatId: h.c.chatId, msg: 0, swipe: 0, id: 'hesk', stamps: chatStamps(play0, seed).stamps });
    assert.equal(res.ok, true, JSON.stringify(res));
    const p = her(h), play = { ...p, record: exportRecord(p) };
    const base = formFromPlay(play);
    assert.equal(base.relations.find(r => r.who === 'old-tom').bond, 'drinks on credit');
    const edit = fn => { const f = formFromPlay(play); fn(f); return chatStamps(play, f); };
    const CLEAR = who => `clear the bond with ${who} (turn its stamp off in the chat instead)`;
    const NOATT = who => `set the attitude toward ${who} back to unknown`; // M4d: an attitude toward someone else is stamped when set, reported when cleared
    // Clear a row's bond.
    assert.deepEqual(edit(f => { f.relations = f.relations.map(r => (r.who === 'old-tom' ? { ...r, bond: '' } : r)); }), { stamps: [], cannot: [CLEAR('old-tom')] });
    // Delete a row that has a bond; a deleted row without one is nothing.
    assert.deepEqual(edit(f => { f.relations = f.relations.filter(r => r.who !== 'old-tom'); }), { stamps: [], cannot: [NOATT('old-tom'), CLEAR('old-tom')] });
    assert.deepEqual(edit(f => { f.relations = f.relations.filter(r => r.who !== 'Bryn'); }), { stamps: [], cannot: [NOATT('Bryn')] });
    // Rename a row that has a bond: the new person gets the bond, the old one is reported.
    assert.deepEqual(edit(f => { f.relations = f.relations.map(r => (r.who === 'old-tom' ? { ...r, who: 'Tom' } : r)); }), { stamps: [{ type: 'npc_disposition', who: 'Tom', value: 'unfriendly', reason: 'he never pays', dramatic: true }, { type: 'npc_rel', who: 'Tom', state: 'named' }, { type: 'npc_bond', who: 'Tom', text: 'drinks on credit' }], cannot: [NOATT('old-tom'), CLEAR('old-tom')] });
    // Unchanged bonds, and a file bond left as it is, report nothing.
    assert.deepEqual(edit(() => {}), { stamps: [], cannot: [] });
    // The Corran row (a file bond) cleared and the player bond cleared, together.
    assert.deepEqual(edit(f => { f.relations = f.relations.map(r => (r.who === 'Corran' ? { ...r, bond: '' } : r)); f.playerBond = ''; }), { stamps: [], cannot: [CLEAR('Corran'), CLEAR('you')] });
});

test('Ast R1: in the real Cast pane, "In this chat" review names bonds by display name and lists a cleared bond under Can\'t', async () => {
    const h = boot(HERE);
    const doc = makeDoc();
    globalThis.document = doc;
    const stamped = [];
    const panel = castPanel(doc, {
        load: async () => HERE.get('/cast?world=riverton').json(), outline: async () => null, play: () => scene.mapNpcs(h.c.chat, { address: TAVERN }), placeName: a => a,
        chatAt: () => ({ msg: h.c.chat.length - 1, swipe: h.c.chat.at(-1).swipe_id ?? null }),
        chatEdit: async (id, stamps, at) => { stamped.push(...stamps); return { ...(await scene.npcChatEdit({ chatId: h.c.chatId, msg: at.msg, swipe: at.swipe, id, stamps })), count: stamps.length }; },
    });
    await panel.refresh();
    panel.selectId('hesk', 'resolved');
    const q = sel => panel.el.querySelectorAll(sel);
    const input = (el, v) => { el.value = v; el.dispatchEvent({ type: 'input' }); };
    q('.cast-edit')[0].click();
    const bonds = q('.cf-relations-bond');
    const rows = q('.cf-relationsrow');
    assert.equal(rows.length, bonds.length);
    const tomRow = [...rows].findIndex(r => r.querySelector('.cf-relations-who').value === 'old-tom');
    assert.ok(tomRow >= 0, 'Tom has a row');
    input(bonds[tomRow], 'drinks on credit');
    q('.castform .cast-save')[0].click();
    assert.match(q('.cast-review')[0].textContent, /bond with Old Tom: drinks on credit/);
    assert.doesNotMatch(q('.cast-review')[0].textContent, /old-tom/);
    q('.cast-confirm')[0].click();
    await new Promise(r => setTimeout(r, 80));
    assert.equal(her(h).relations['old-tom'].bond, 'drinks on credit');
    // Clear Corran's bond: reported, not dropped silently.
    panel.selectId('hesk', 'resolved');
    q('.cast-edit')[0].click();
    const corran = [...q('.cf-relationsrow')].findIndex(r => r.querySelector('.cf-relations-who').value === 'Corran');
    input(q('.cf-relations-bond')[corran], '');
    q('.castform .cast-save')[0].click();
    assert.match(q('.cast-review')[0].textContent, /Can't clear the bond with Corran \(turn its stamp off in the chat instead\)\./);
});

test('Ast R1: the chat edit summary names a bond\'s person by display name, and the player "the player"', () => {
    const names = { 'old-tom': 'Old Tom' };
    assert.deepEqual(chatStampLines([{ type: 'npc_bond', who: 'old-tom', text: 'a' }, { type: 'npc_bond', who: 'pc', text: 'b' }, { type: 'npc_bond', text: 'c' }, { type: 'npc_bond', who: 'Corran', text: 'd' }], id => names[id]),
        ['bond with Old Tom: a', 'bond with you: b', 'bond with you: c', 'bond with Corran: d']);
    assert.deepEqual(chatStampLines([{ type: 'npc_bond', who: 'pc', text: 'b' }]), ['bond with you: b']);
});

test('first meeting: a starting attitude toward the player in the file is not asked again; none is, and the answer lands on the record', async () => {
    for (const [server, asks] of [[HERE, 0], [COLD, 1]]) {
        const h = boot(server);
        const asked = [];
        h.c.generateRaw = async (o) => { const t = JSON.stringify(o); if (/attitude toward/i.test(t)) asked.push(t); return 'friendly'; };
        h.c.chat.push({ is_user: true, mes: 'I wave at everyone in the room.', swipe_id: 0, extra: {} });
        await scene.prepareNpcs(h.c.chat.at(-1));
        const made = (h.c.chat.at(-1).extra[NPC.NPC_KEY] ?? []).filter(s => s.type === 'npc_disposition' && s.id === 'hesk');
        assert.equal(made.length, asks, server === HERE ? 'the file attitude counts' : 'no attitude: asked');
        if (asks) assert.equal(her(h).relations.pc.attitude, made[0].value);
        else assert.equal(her(h).relations.pc.attitude, 'indifferent');
    }
});

test('the attitude line: fed when set (file or play), never as unknown; a remembered person is known by whoever remembered them', async () => {
    let h = boot(HERE);
    assert.match(herLine(await narrate(h, 'I talk to Hesk.')), /Attitude toward [^:]+: indifferent \(Strangers are customers until they make trouble\.\)/);
    h = boot(COLD);
    const line = herLine(await narrate(h, 'I talk to Hesk.'));
    assert.ok(line, 'she is listed');
    assert.doesNotMatch(line, /Attitude toward/);
    h = boot(HERE);
    h.c.chat[0].extra[NPC.NPC_KEY] = [{ v: 2, type: 'ws_control', control: 'pc', swipe: null }, { swipe: 0, ...createStamp('maren', { name: 'Maren', gist: 'A knife-grinder.' }), knownBy: 'tam' }];
    const m = NPC.npcAt(h.c.chat, 0, scene.castPack().npcs, 'maren');
    assert.deepEqual(m.knownBy, { tam: { state: 'named', at: 0, by: 'remembered' } });
    assert.deepEqual(m.relations.tam.knows, { state: 'met', at: 0, by: 'remembered' });
    assert.equal(NPC.relOf(m).state, 'unmet');
});

test('facts in the focus slice are text: the validated v2 file folds {text, core} into strings (Ast note: harness-only)', async () => {
    const h = boot(HERE);
    assert.ok(her(h).facts.every(f => typeof f === 'string'));
    const text = await narrate(h, 'I talk to Hesk.');
    assert.match(text, /Known facts: [^\n]*Knows the old river-smuggling routes around Riverton/);
    assert.doesNotMatch(text, /\[object Object\]/);
});
