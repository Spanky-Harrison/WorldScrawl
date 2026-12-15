// LD-7 M4 slice 1: relations fed to the narrator (T2: to others present, for an engaged person; T3: to someone named in the
// player's line or the last reply, by an exact trigger through the name portal; deep focus: all of them), and the figure
// cache keyed by the cast generation. Through the real handlers: the served cast files (validator, /worlds), the narrator
// block (applyFacts), the scene's configureNames wiring, and the per-turn figure cache.
import './ststub.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { TAVERN, clientDir } from './helpers.mjs';
import { hesk, person, worldsWith } from './fixtures/hesk.v2.mjs';

const ext = await import('../../extension/index.js');
const scene = await import('../../extension/scene.mjs');
const NPC = await import('../../extension/npc.mjs');
const { exitsCache } = await import('../../extension/footer.mjs');
const { positionOf } = await import('../../extension/actors.mjs');
const { rememberWorlds, loadCalendar } = await import('../../extension/clock.mjs');
await loadCalendar();
const PROMPTS = JSON.parse(fs.readFileSync(new URL('../../plugin/prompts/default.json', import.meta.url), 'utf8'));

const HESK_REL = hesk({ relations: { 'old-tom': { attitude: 'unfriendly', reason: 'he never pays', bond: 'owes him money; avoids him' } } });
const tom = place => person({ id: 'old-tom', name: 'Old Tom', unknownAs: 'the old farmer', pronouns: 'he', role: 'farmer', gist: 'a stooped farmer who never stops complaining about the river',
    schedule: [{ place, activity: 'nursing an ale' }] });
const HERE = clientDir(worldsWith({ 'hesk.json': HESK_REL, 'old-tom.json': tom(TAVERN) }));
const AWAY = clientDir(worldsWith({ 'hesk.json': HESK_REL, 'old-tom.json': tom('riverton:streets/square') }));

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
    const c = SillyTavern.getContext(), id = 'm4a' + (++n);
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
const relLine = text => (text.match(/Relationships: .*$/m) ?? [""])[0]; // M6: from the label on (her line also carries her core facts)
const herLine = text => (text.split('\n').find(l => /^(The landlady|Hesk)\b.*:/.test(l)) ?? '');

test('T2: Hesk engaged with Old Tom present gets her relation to him, named as the player knows him; never his name or cast id', async () => {
    const h = boot(HERE);
    const text = await narrate(h, 'I talk to Hesk.');
    assert.match(text, /The old farmer:/, 'Tom is here');
    assert.match(herLine(text), /Relationships: the old farmer: unfriendly \(he never pays\), owes him money; avoids him/);
    assert.doesNotMatch(relLine(text), /Old Tom/, 'the relation names him as the player knows him (the gated name line is the portal own)');
    assert.doesNotMatch(text, /old-tom/);
    assert.doesNotMatch(relLine(text), /Corran/, 'a plain-name relation is not fed without its trigger');
});

test('T2 needs the person engaged: in the background, no relations; and Tom (no relations of his own) never gets a line', async () => {
    const h = boot(HERE);
    const text = await narrate(h, 'I look at the fire.');
    assert.equal(relLine(text), '');
});

test('T3: someone not present is fed only when named by an exact trigger; an unknown real name stays masked', async () => {
    const h = boot(AWAY);
    let text = await narrate(h, 'I look at the fire.');
    assert.doesNotMatch(text, /The old farmer:/, 'Tom is away');
    assert.equal(relLine(text), '', 'absent and not named: nothing');
    text = await narrate(h, 'I wonder whether Old Tom is coming tonight.');
    assert.equal(relLine(text), '', 'the player does not know his name: "Old Tom" is no trigger');
    text = await narrate(h, 'I wonder whether the old farmer is coming tonight.');
    assert.match(herLine(text), /Relationships: the old farmer: unfriendly \(he never pays\), owes him money; avoids him/);
    assert.doesNotMatch(text, /old-tom/);
});

test('T3: a plain-name relation by its name in the line, and a named person by the last reply', async () => {
    const h = boot(AWAY);
    let text = await narrate(h, 'I raise a cup to Corran.');
    assert.match(herLine(text), /Relationships: Corran: late husband, drowned in a spring flood eleven years ago/);
    assert.doesNotMatch(relLine(text), /old farmer/);
    text = await narrate(h, 'I nod.', 'The landlady mutters that the old farmer still owes her for last winter.');
    assert.match(herLine(text), /the old farmer: unfriendly/);
    assert.doesNotMatch(relLine(text), /Corran/, 'Corran is not in this line or the last reply');
});

test('deep focus: the focus slice lists every relation through the portal, and her line does not repeat them', async () => {
    const h = boot(HERE);
    const text = await narrate(h, 'I ask Hesk about her past.');
    const focus = text.slice(text.indexOf('More about'));
    assert.match(text, /Relationships: (?:the old farmer: unfriendly \(he never pays\), owes him money; avoids him; Corran: late husband|Corran: late husband[^\n]*; the old farmer: unfriendly)/);
    assert.doesNotMatch(herLine(text), /Relationships:/);
    assert.doesNotMatch(text, /old-tom/);
    assert.doesNotMatch(relLine(text), /Old Tom/);
    assert.ok(focus.length > 0);
});

test('relationsOf: one record per person (M4b); the player row and a first meeting default are not relations; a reason alone is no row', () => {
    const p = { relations: { player: { attitude: 'friendly', knows: { state: 'named' } }, 'old-tom': { attitude: 'hostile', reason: 'he hit her', bond: 'owes him' }, Corran: { reason: 'only a reason' },
        bryn: { attitude: 'indifferent', reason: 'just met', knows: { state: 'met' } }, ada: { knows: { state: 'met' } }, cy: { attitude: 'friendly', reason: 'kind' }, dot: { attitude: 'indifferent', reason: 'just met', bond: 'her niece' } } };
    assert.deepEqual(NPC.relationsOf(p), { 'old-tom': { attitude: 'hostile', reason: 'he hit her', bond: 'owes him' }, cy: { bond: '', attitude: 'friendly', reason: 'kind' }, dot: { attitude: '', reason: '', bond: 'her niece' } });
    assert.deepEqual(NPC.relationsOf({ relations: { bryn: { attitude: 'indifferent', reason: 'met at the docks' } } }), { bryn: { bond: '', attitude: 'indifferent', reason: 'met at the docks' } });
    assert.deepEqual(NPC.relationsOf({ relations: { bryn: { attitude: 'friendly', reason: 'just met' } } }), { bryn: { bond: '', attitude: 'friendly', reason: 'just met' } });
});

test("the inspector's What the narrator was told: each person's relation keys fed, the same text as the narrator got", async () => {
    const h = boot(AWAY);
    await narrate(h, 'I talk to Hesk about the old farmer.');
    h.c.chat.push({ is_user: false, mes: 'She scowls.', swipe_id: 0, swipe_info: [{ extra: {} }], extra: {} });
    const c = h.c;
    const env = { exists: a => !!a, relocate: {}, names: a => a, clock: k => scene.npcClock(c.chat, k), playerAt: k => positionOf(c.chat, Math.min(k, c.chat.length - 1))?.address ?? '' };
    const v = NPC.narratorView(c.chat, c.chat.length - 1, scene.castPack().npcs, env);
    const her = v.listed.find(x => x.id === 'hesk');
    assert.deepEqual(her.relations, { present: [], named: ['old-tom'] });
    assert.match(v.npcs_present, /Relationships: the old farmer: unfriendly \(he never pays\), owes him money; avoids him/);
});

test('npcTiers: a row keyed by the person themselves is never fed as a relation to someone present', () => {
    const p = { id: 'hesk', name: 'Hesk', relations: { hesk: { bond: 'talks to herself' }, 'old-tom': { bond: 'owes him' } } };
    const q = { id: 'old-tom', name: 'Old Tom' };
    assert.deepEqual(NPC.npcTiers([p, q], {}, {}).hesk.relations, { present: ['old-tom'], named: [] });
});

const viewEnv = c => ({ exists: a => !!a, relocate: {}, names: a => a, clock: k => scene.npcClock(c.chat, k), playerAt: k => positionOf(c.chat, Math.min(k, c.chat.length - 1))?.address ?? '' });
const msg = (is_user, mes, extra = {}) => ({ is_user, mes, swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_intent_checked: true, ...extra } });

test('T3 by the last reply when that reply is the first message of the chat', async () => {
    const h = boot(AWAY);
    h.c.chat[0].mes = 'The landlady glares at the stool the old farmer left empty.';
    const text = await narrate(h, 'I nod.');
    assert.match(herLine(text), /the old farmer: unfriendly/);
});

test("the inspector: a chat that opens with the player's line, and a name learned later counts from the cast as it stood at that reply", async () => {
    const h = boot(AWAY);
    const c = h.c;
    const first = c.chat[0].extra;
    c.chat = [msg(true, 'I ask Hesk about the old farmer.', first), msg(false, 'She scowls.')];
    let v = NPC.narratorView(c.chat, 1, scene.castPack().npcs, viewEnv(c));
    let her = v.listed.find(x => x.id === 'hesk');
    assert.deepEqual(her.relations, { present: [], named: ['old-tom'] });
    assert.match(v.npcs_present, /Attitude toward the player/);
    assert.doesNotMatch(v.npcs_present, /undefined/);
    c.chat.push(msg(true, 'Who is the old farmer?'), msg(false, 'Hesk says his name is Old Tom.', { worldscrawl_npc: [{ swipe: 0, type: 'npc_name', v: 2, id: 'old-tom', who: 'player', source: 'bracket' }] }),
        msg(true, 'I ask Hesk whether Old Tom is coming tonight.'), msg(false, 'She shrugs.'));
    v = NPC.narratorView(c.chat, 5, scene.castPack().npcs, viewEnv(c));
    her = v.listed.find(x => x.id === 'hesk');
    assert.deepEqual(her.relations, { present: [], named: ['old-tom'] }, 'now known: his real name is a trigger');
    assert.match(v.npcs_present, /Relationships: Old Tom: unfriendly/);
});

test('portal words: a cast person with no unknownAs is named by name', () => {
    const p = { id: 'hesk', name: 'Hesk', relations: { bryn: { bond: 'her cousin' } } };
    assert.deepEqual(NPC.npcTiers([p], {}, { said: 'Is Bryn about?', people: [{ id: 'bryn', name: 'Bryn' }] }).hesk.relations, { present: [], named: ['bryn'] });
});

test("the inspector: a [look] in the chat's very first message (message 0) feeds the looked-at part, as the narrator got it", async () => {
    const h = boot(HERE);
    const c = h.c;
    c.chat = [msg(true, 'I [look] at her hair.', { worldscrawl_location: TAVERN }), msg(false, 'Her sleeves are rolled to the elbow.')];
    await scene.applyFacts();
    const told = h.text();
    const v = NPC.narratorView(c.chat, 1, scene.castPack().npcs, viewEnv(c));
    const look = /(?:Features|Marks): [^.]*\./g;
    const inTold = told.match(look) ?? [];
    assert.ok(inTold.length > 0, 'the look added a part line: ' + told);
    assert.deepEqual(v.npcs_present.match(look) ?? [], inTold);
});

test("relUp: a first meeting never overwrites a starting attitude from the cast file (only an unknown one becomes indifferent)", async () => {
    const h = boot(HERE);
    const c = h.c;
    c.chat.push(msg(true, 'I nod.'), msg(false, 'She nods back.', { worldscrawl_npc: [{ swipe: 0, type: 'npc_memory', v: 2, id: 'hesk', note: 'The player nodded.' }] }));
    const her = NPC.npcAt(c.chat, c.chat.length - 1, scene.castPack().npcs, 'hesk');
    assert.equal(her.relations.player.knows.state, 'met');
    assert.deepEqual([her.relations.player.attitude, her.relations.player.reason], ['indifferent', 'Strangers are customers until they make trouble.']);
});
