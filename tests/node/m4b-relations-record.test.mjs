// LD-7 M4b: one relations record per person, relations.<who> = {attitude, reason, bond, knows}. The cast file's rows are
// its start; npc_disposition writes the attitude, the new npc_bond stamp the bond, npc_name / npc_rel / a first meeting the
// knows record. No disposition, rel or fromCast record is left. Through the real handlers: the served cast files (validator,
// /worlds), the fold (npcAt), the narrator block (applyFacts), prepareNpcs, the chat editor (chatStamps -> npcChatEdit),
// export (exportRecord) and the card summaries.
import './ststub.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { TAVERN, clientDir } from './helpers.mjs';
import { hesk, person, worldsWith } from './fixtures/hesk.v2.mjs';

const ext = await import('../../extension/index.js');
const scene = await import('../../extension/scene.mjs');
const NPC = await import('../../extension/npc.mjs');
const { knows } = await import('../../extension/names.mjs');
const { exportRecord } = await import('../../plugin/shared/npc.mjs');
const { chatStamps, formFromPlay, playSummary, resolvedCard, castRows, chatStampLines } = await import('../../plugin/ui/castdata.mjs');
const { exitsCache } = await import('../../extension/footer.mjs');
const { rememberWorlds, loadCalendar } = await import('../../extension/clock.mjs');
await loadCalendar();
const PROMPTS = JSON.parse(fs.readFileSync(new URL('../../plugin/prompts/default.json', import.meta.url), 'utf8'));

const HESK_REL = hesk({ relations: { 'old-tom': { attitude: 'unfriendly', reason: 'he never pays', bond: 'owes him money; avoids him' } } });
const TOM = person({ id: 'old-tom', name: 'Old Tom', unknownAs: 'the old farmer', pronouns: 'he', role: 'farmer', gist: 'a stooped farmer who never stops complaining about the river',
    schedule: [{ place: TAVERN, activity: 'nursing an ale' }] });
const HERE = clientDir(worldsWith({ 'hesk.json': HESK_REL, 'old-tom.json': TOM }));
const COLD = clientDir(worldsWith({ 'hesk.json': hesk({ relations: { player: null } }), 'old-tom.json': TOM })); // no starting attitude toward the player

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
    c.chat = [{ is_user: false, mes: 'Evening in the common room. The landlady pours ale.', swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_world: { id: 'riverton', name: 'Riverton' }, worldscrawl_location: TAVERN } }];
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
    assert.deepEqual(start.relations['old-tom'], { attitude: 'unfriendly', reason: 'he never pays', bond: 'owes him money; avoids him' });
    assert.deepEqual(start.relations.player, { attitude: 'indifferent', reason: 'Strangers are customers until they make trouble.' });
    assert.deepEqual(NPC.attitudeOf(start), { value: 'indifferent', reason: 'Strangers are customers until they make trouble.' });
    assert.deepEqual(NPC.attitudeOf(start, 'old-tom'), { value: 'unfriendly', reason: 'he never pays' });
    assert.deepEqual(NPC.attitudeOf(start, 'bryn'), { value: 'unknown', reason: '' });
    const d = stamp(h, { type: 'npc_disposition', who: 'old-tom', value: 'friendly', reason: 'he paid at last', dramatic: true });
    const b = stamp(h, { type: 'npc_bond', who: 'old-tom', text: 'paid his debt; drinks on credit again' });
    const now = her(h);
    assert.deepEqual(now.relations['old-tom'], { attitude: 'friendly', reason: 'he paid at last', bond: 'paid his debt; drinks on credit again', knows: { state: 'met', at: 0, by: 'disposition' } });
    assert.deepEqual(now.castRelations['old-tom'], { attitude: 'unfriendly', reason: 'he never pays', bond: 'owes him money; avoids him' }, 'the file start stays beside it');
    assert.equal(NPC.dispositionFold(d).from, 'unfriendly', 'the ladder starts from the file attitude');
    assert.equal(NPC.claimResult(now, d), 'landed');
    assert.equal(NPC.claimResult(now, b), 'landed');
    assert.equal(NPC.claimResult(now, { ...b, text: 'something else' }), 'missed');
    assert.equal(NPC.claimResult(now, { ...b, who: undefined }), 'missed', 'no who is the player, whose bond this is not');
    assert.equal(NPC.stampSummary(b, 'Hesk'), 'Hesk: bond with old-tom: paid his debt; drinks on credit again');
    assert.equal(NPC.stampSummary({ type: 'npc_bond', text: 'x' }, 'Hesk'), 'Hesk: bond with the player: x');
    // M4a feeding reads the one record: the relation line has the play attitude and the play bond.
    const text = await narrate(h, 'I talk to Hesk.');
    assert.match(herLine(text), /Relationships: the old farmer: friendly \(he paid at last\), paid his debt; drinks on credit again/);
    assert.doesNotMatch(text, /he never pays|owes him money/);
});

test('npc_bond: toward the player by default, at most 240 characters; a bond is no longer an npc_fact path; an empty one is nothing', async () => {
    const h = boot(HERE);
    stamp(h, { type: 'npc_fact', field: 'relations.player.bond', text: 'old fact path' });
    stamp(h, { type: 'npc_bond', who: 'Corran', text: '   ' });
    let p = her(h);
    assert.equal(p.relations.player.bond, undefined, 'the old fact path writes nothing');
    assert.equal(p.facts.includes('old fact path'), false);
    assert.deepEqual(p.relations.Corran, { bond: 'late husband, drowned in a spring flood eleven years ago' });
    stamp(h, { type: 'npc_bond', text: 'x'.repeat(241) });
    assert.equal(her(h).relations.player.bond, undefined, 'over the cap is refused, like a file bond');
    stamp(h, { type: 'npc_bond', text: 'x'.repeat(240) });
    p = her(h);
    assert.equal(p.relations.player.bond, 'x'.repeat(240));
    assert.equal(p.relations.player.attitude, 'indifferent', 'the bond leaves the attitude alone');
});

test('knows: npc_name, npc_rel and a first meeting write relations.<who>.knows; names reads it', async () => {
    const h = boot(HERE);
    assert.deepEqual(NPC.relOf(her(h)), { state: 'unmet', at: null, by: '' });
    stamp(h, { type: 'npc_memory', note: 'Saw the player come in.' });
    assert.deepEqual(her(h).relations.player.knows, { state: 'met', at: 0, by: 'memory' });
    assert.equal(her(h).relations.player.attitude, 'indifferent', 'a first meeting keeps the file attitude');
    assert.equal(knows(her(h)).known, false);
    stamp(h, { type: 'npc_name', who: 'player', source: 'bracket' });
    assert.deepEqual(NPC.relOf(her(h)), { state: 'named', at: 0, by: 'name bracket' });
    assert.equal(knows(her(h)).known, true);
    stamp(h, { type: 'npc_rel', who: 'player', state: 'met' });
    assert.deepEqual(NPC.relOf(her(h)), { state: 'met', at: 0, by: 'player edit' });
    stamp(h, { type: 'npc_name', who: 'old-tom', source: 'tracker' });
    assert.deepEqual(her(h).relations['old-tom'].knows, { state: 'named', at: 0, by: 'heard in dialogue' });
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
    stamp(h, { type: 'npc_disposition', who: 'player', value: 'unfriendly', reason: '', dramatic: true });
    stamp(h, { type: 'npc_bond', who: 'old-tom', text: 'paid his debt' });
    stamp(h, { type: 'npc_name', who: 'player', source: 'bracket' });
    stamp(h, { type: 'npc_follow', who: 'Bryn' });
    const p = her(h);
    const file = exportRecord(p), play = exportRecord(p, { includePlay: true });
    assert.deepEqual(file.relations, { player: { attitude: 'indifferent', reason: 'Strangers are customers until they make trouble.' }, Corran: { bond: 'late husband, drowned in a spring flood eleven years ago' },
        'old-tom': { attitude: 'unfriendly', reason: 'he never pays', bond: 'paid his debt' } });
    assert.deepEqual(play.relations, { player: { attitude: 'unfriendly' }, Corran: { bond: 'late husband, drowned in a spring flood eleven years ago' },
        'old-tom': { attitude: 'friendly', reason: 'he paid at last', bond: 'paid his debt' }, Bryn: { attitude: 'indifferent', reason: 'just met' } });
    assert.doesNotMatch(JSON.stringify([file, play]), /knows|disposition|fromCast/);
    assert.deepEqual(castRows([], [{ ...p, record: file }]).map(r => r.disposition), ['unfriendly'], 'the cast list shows the play attitude');
    const mapped = scene.mapNpcs(h.c.chat, await (await import('../../extension/doors.mjs')).currentLocation()).find(x => x.id === 'hesk');
    assert.equal(mapped.relations['old-tom'].bond, 'paid his debt', 'the map state carries the one record');
    const card = resolvedCard(scene.castPack().npcs.find(x => x.id === 'hesk'), mapped);
    assert.equal(card.find(r => r.key === 'Disposition')?.value, 'unfriendly');
    assert.match(card.find(r => r.key === 'Bonds')?.source ?? '', /message #0/, 'the bond row names its npc_bond stamp');
});

test('the chat editor writes bonds as npc_bond stamps and npcChatEdit keeps them on the record', async () => {
    const h = boot(HERE);
    const p = her(h), play = { ...p, record: exportRecord(p) };
    const f = formFromPlay(play);
    f.playerBond = 'her best customer';
    f.relations = f.relations.map(r => (r.who === 'old-tom' ? { ...r, bond: 'drinks on credit' } : r));
    const { stamps, cannot } = chatStamps(play, f);
    assert.deepEqual(cannot, []);
    assert.deepEqual(stamps, [{ type: 'npc_bond', who: 'old-tom', text: 'drinks on credit' }, { type: 'npc_bond', who: 'player', text: 'her best customer' }]);
    assert.deepEqual(chatStampLines(stamps), ['bond with old-tom: drinks on credit', 'bond with player: her best customer']);
    const res = await scene.npcChatEdit({ chatId: h.c.chatId, msg: 0, swipe: 0, id: 'hesk', stamps });
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.equal(her(h).relations['old-tom'].bond, 'drinks on credit');
    assert.equal(her(h).relations.player.bond, 'her best customer');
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
        if (asks) assert.equal(her(h).relations.player.attitude, made[0].value);
        else assert.equal(her(h).relations.player.attitude, 'indifferent');
    }
});

test('facts in the focus slice are text: the validated v2 file folds {text, core} into strings (Ast note: harness-only)', async () => {
    const h = boot(HERE);
    assert.ok(her(h).facts.every(f => typeof f === 'string'));
    const text = await narrate(h, 'I talk to Hesk.');
    assert.match(text, /Known facts: [^\n]*Knows the old river-smuggling routes around Riverton/);
    assert.doesNotMatch(text, /\[object Object\]/);
});
