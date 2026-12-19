// Protagonist rework P1b-2: no PLAYER pseudo-actor. Positions, party, following, the map and the relations row are keyed by the
// controlled character's cast id (V, from the ws_control pick); a story needs a pick (director mode comes later); stay /
// came_along read "with {V}" by V's real name. Through the real handlers: the generation interceptor, the Play-as picker
// (footer.mjs pickPlayAs), the in-process map server, scene.npcEnv / applyFacts, npcChatEdit, mapState and the Cast pane data.
import './ststub.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { clientDir, RIVERTON, TAVERN, SQUARE, pickStamp } from './helpers.mjs';

const ext = await import('../../extension/index.js');
const { pickPlayAs, exitsCache } = await import('../../extension/footer.mjs');
const ctl = await import('../../extension/control.mjs');
const NPC = await import('../../extension/npc.mjs');
const scene = await import('../../extension/scene.mjs');
const { rememberWorlds, worldCasts } = await import('../../extension/clock.mjs');
const { mapState } = await import('../../extension/mapwindow.mjs');
const CD = await import('../../plugin/ui/castdata.mjs');
const { buildGraph } = await import('../../plugin/ui/mapdata.mjs');
const { NPC_KEY } = NPC;

globalThis.getComputedStyle = () => ({ getPropertyValue: () => '' }); // mapState reads the theme
const PROMPTS = JSON.parse(fs.readFileSync(new URL('../../plugin/prompts/default.json', import.meta.url), 'utf8'));
const server = clientDir(path.dirname(RIVERTON));
const fetches = [];
globalThis.fetch = async (url, opts = {}) => {
    const u = new URL(String(url), 'http://local');
    const route = u.pathname.replace(/^\/api\/plugins\/worldscrawl/, '') + u.search;
    fetches.push(route);
    const r = server.request(opts.method || 'GET', route, { json: opts.body ? JSON.parse(opts.body) : undefined });
    return { ok: r.status_code < 400, status: r.status_code, headers: { get: k => r.headers.get(k) }, json: async () => r.json() };
};
const HESK = { ok: true, id: 'hesk', name: 'Hesk Varn', gist: 'smith', file: 'hesk.json' };
const MARA = { ok: true, id: 'mara', name: 'Mara Quill', gist: 'thief', file: 'mara.json' };
const greeting = (extra = {}) => ({ is_user: false, mes: 'Welcome. [ws-start]', swipe_id: 0, swipes: ['Welcome. [ws-start]', 'Again. [ws-start]'], swipe_info: [{ extra: structuredClone(extra) }, { extra: structuredClone(extra) }], extra: structuredClone(extra) });
const toasts = [];
let chats = 0;
function boot(chat, cast = [HESK, MARA]) {
    ext.setPrompts(PROMPTS);
    rememberWorlds({ default: 'riverton', worlds: [{ id: 'riverton', name: 'Riverton', cast }] });
    const c = SillyTavern.getContext();
    const id = 'p1b2-' + (++chats);
    c.chatId = id; c.getCurrentChatId = () => id;
    c.chatMetadata = { worldscrawl_enabled: true };
    c.name1 = 'Knarfy';
    c.saveChat = async () => {}; c.saveSettingsDebounced = () => {}; c.setExtensionPrompt = () => {};
    c.addOneMessage = () => {}; c.updateMessageBlock = () => {};
    c.generateRaw = async () => { throw new Error('no model call expected'); };
    exitsCache.clear();
    toasts.length = 0;
    globalThis.toastr = { info: m => toasts.push(['info', m]), success() {}, warning: m => toasts.push(['warning', m]), error: m => toasts.push(['error', m]) };
    globalThis.document = { querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, createElement: () => ({ style: {}, classList: { add() {} }, appendChild() {}, addEventListener() {} }) };
    c.chat = chat;
    return c;
}
const locOf = m => m?.extra?.worldscrawl_location;

// ---- A story needs a pick: the interceptor runs no turn without one.
test('no pick: the interceptor aborts the turn with a toast naming Play as; nothing is stamped and no model is called', async () => {
    const c = boot([greeting(), { is_user: true, mes: 'I [move] out', swipe_id: 0, extra: {} }]);
    const before = JSON.stringify(c.chat);
    const aborts = [];
    await globalThis.worldscrawlInterceptor(structuredClone(c.chat), 0, v => aborts.push(v), 'normal'); // the prompt's copy
    assert.deepEqual(aborts, [true], 'the generation is stopped');
    assert.deepEqual(toasts, [['warning', 'WorldScrawl: Pick who you play (Play as, under the greeting) before the story starts.']]);
    assert.equal(JSON.stringify(c.chat), before, 'no move, no stamp, no notice');
});

test('no pick in a world with no cast: the toast says to add a cast character first', async () => {
    const c = boot([greeting(), { is_user: true, mes: 'I look around.', swipe_id: 0, extra: {} }], []);
    const aborts = [];
    await globalThis.worldscrawlInterceptor(structuredClone(c.chat), 0, v => aborts.push(v), 'normal');
    assert.deepEqual(aborts, [true]);
    assert.deepEqual(toasts, [['warning', 'WorldScrawl: This world has no cast characters to play yet. Add one to the cast, then pick who you play.']]);
    assert.equal(ctl.noPickReason(c.chat, [HESK]), 'Pick who you play (Play as, under the greeting) before the story starts.');
    assert.equal(ctl.noPickReason([{ extra: { [NPC_KEY]: [pickStamp('hesk')] } }], []), '', 'a pick: no reason');
});

test('with a pick the interceptor does not refuse the turn', async () => {
    const c = boot([greeting({ [NPC_KEY]: [pickStamp('hesk')], worldscrawl_location: { hesk: TAVERN } }), { is_user: true, mes: 'I look around.', swipe_id: 0, extra: { worldscrawl_intent_checked: true } }]);
    c.generateRaw = async () => '{}';
    const aborts = [];
    await globalThis.worldscrawlInterceptor(c.chat, 0, v => aborts.push(v), 'normal');
    assert.equal(aborts.includes(true), false);
    assert.equal(toasts.some(([, m]) => /Pick who you play|no cast characters/.test(m)), false);
});

// ---- The pick writes the start position, keyed by the picked character; a changed pick moves it.
test('picking at chat start stamps the start room on the greeting keyed by the picked id (no player key, no bare string)', async () => {
    const c = boot([greeting()]);
    assert.equal(locOf(c.chat[0]), undefined);
    const r = await pickPlayAs('hesk');
    assert.equal(r.ok, true, JSON.stringify(r));
    const loc = locOf(c.chat[0]);
    assert.equal(typeof loc, 'object');
    assert.deepEqual(Object.keys(loc), ['hesk']);
    assert.equal(typeof loc.hesk, 'string');
    assert.ok(loc.hesk.startsWith('riverton:'), loc.hesk);
    assert.equal(ext.narratedView(c.chat).address, loc.hesk, 'the narrated place is V\'s');
});

test('changing the pick before the story starts moves the greeting\'s position (and every swipe\'s) to the new id', async () => {
    const c = boot([greeting({ worldscrawl_location: { hesk: TAVERN, bo: SQUARE } })]);
    c.chat[0].extra[NPC_KEY] = [pickStamp('hesk')];
    for (const sw of c.chat[0].swipe_info) sw.extra[NPC_KEY] = [pickStamp('hesk')];
    const r = await pickPlayAs('mara');
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(locOf(c.chat[0]), { bo: SQUARE, mara: TAVERN });
    for (const sw of c.chat[0].swipe_info) assert.deepEqual(sw.extra.worldscrawl_location, { bo: SQUARE, mara: TAVERN });
    assert.equal(ctl.vPositionOf(c.chat, 0).address, TAVERN);
    assert.equal(NPC.stampSummary({ type: 'ws_control', control: 'mara' }, '', { personName: id => ctl.castName([HESK, MARA], id) }), 'Playing as Mara Quill');
});

test('a chat with lines but no pick yet can still take one (not a hop); once picked, mid-chat pick queues a pending hop', async () => {
    const c = boot([greeting({ worldscrawl_location: { hesk: TAVERN } }), { is_user: true, mes: 'hello', swipe_id: 0, extra: {} }]);
    assert.equal(ctl.canPick(c.chat), true);
    const r = await pickPlayAs('hesk');
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(ctl.viewpointNow(c.chat), 'hesk');
    assert.equal(ctl.canPick(c.chat), false);
    const again = await pickPlayAs('mara');
    assert.equal(again.ok, true);
    assert.equal(again.pending, 'mara');
    assert.equal(ctl.viewpointNow(c.chat), 'hesk', 'pending hop does not change viewpoint yet');
    assert.deepEqual(locOf(c.chat[0]), { hesk: TAVERN }, 'a pending hop moves nothing on message 0');
    ctl.clearPendingHop(null);
    assert.equal(ctl.canPick([]), false);
});

// ---- "with {V}": V's real name, from the cast; an uncarded V is the persona.
test('npcEnv names V by their cast name, an uncarded V by the persona, anyone else by their cast name or id', () => {
    const c = boot([greeting({ [NPC_KEY]: [pickStamp('mara')], worldscrawl_location: { mara: TAVERN } })]);
    const env = scene.npcEnv(c.chat, { address: TAVERN });
    assert.equal(env.personName('mara'), 'Mara Quill');
    assert.equal(env.personName('hesk'), 'Hesk Varn');
    assert.equal(env.personName('zed'), 'zed');
    assert.equal(env.playerAt(0), TAVERN, 'playerAt is where V is');
    assert.equal(env.actorAt(0, 'mara'), TAVERN);
    assert.equal(env.actorAt(0, 'hesk'), '', 'someone unstamped is nowhere');
    c.chat[0].extra[NPC_KEY] = [pickStamp('ghost')];
    c.chat[0].extra.worldscrawl_location = { ghost: TAVERN };
    assert.equal(scene.npcEnv(c.chat, { address: TAVERN }).personName('ghost'), 'Knarfy', 'a pick with no card: the persona');
});

test('follow and came_along read "with {V}" and follow V\'s position; a follow with no who is nothing', () => {
    const c = boot([greeting({ [NPC_KEY]: [pickStamp('mara')], worldscrawl_location: { mara: TAVERN } })]);
    const cast = scene.castPack()?.npcs ?? [];
    const bo = NPC.framesOf([{ extra: { [NPC_KEY]: [{ v: 2, type: 'npc_create', id: 'bo', record: { id: 'bo', name: 'Bo', identity: { gist: 'a carter' } }, swipe: 0, knownBy: 'mara' }, { v: 2, type: 'npc_follow', id: 'bo', swipe: 0 }] } }], 0, cast)[0].get('bo');
    assert.equal(bo.following, null, 'no who: not following anyone');
    c.chat[0].extra[NPC_KEY].push({ v: 2, type: 'npc_create', id: 'bo', record: { id: 'bo', name: 'Bo', identity: { gist: 'a carter' } }, swipe: 0, knownBy: 'mara' }, { v: 2, type: 'npc_follow', id: 'bo', who: 'mara', swipe: 0 });
    c.chat.push({ is_user: true, mes: 'I go out.', swipe_id: 0, extra: { worldscrawl_location: { mara: SQUARE } } });
    const env = scene.npcEnv(c.chat, { address: SQUARE });
    const row = NPC.presentAt(c.chat, 1, cast, env).find(p => p.id === 'bo');
    assert.ok(row, 'Bo came along to the square');
    assert.equal(row.activity, 'with Mara Quill');
    assert.equal(row.activityKind, 'with');
    assert.equal(row.activityWith, 'mara');
    assert.deepEqual(ext.partyMembers().map(p => p.id), ['mara', 'bo'], 'the party: V, then whoever follows V');
    assert.equal(ext.partyText(), 'Mara Quill and Bo');
    c.chat[0].extra[NPC_KEY] = c.chat[0].extra[NPC_KEY].map(s => (s.type === 'npc_follow' ? { ...s, who: 'hesk' } : s));
    assert.deepEqual(ext.partyMembers().map(p => p.id), ['mara'], 'following someone else is not V\'s party');
});

// ---- The writer fills who (and knownBy) with V; relations default to V.
test('a chat edit without who is stamped toward V; the record\'s row is V\'s', async () => {
    const c = boot([greeting({ [NPC_KEY]: [pickStamp('mara')], worldscrawl_location: { mara: TAVERN } })]);
    const r2 = await scene.npcChatEdit({ chatId: c.chatId, msg: 0, swipe: 0, id: 'hesk', stamps: [{ type: 'npc_disposition', value: 'friendly', reason: 'paid', dramatic: true }] });
    assert.equal(r2.ok, true, JSON.stringify(r2));
    const d = c.chat[0].extra[NPC_KEY].find(s => s.type === 'npc_disposition');
    assert.equal(d.who, 'mara');
    const her = NPC.npcAt(c.chat, 0, scene.castPack().npcs, 'hesk');
    assert.equal(her.relations.mara.attitude, 'friendly');
    assert.equal(her.relations.player, undefined);
    assert.deepEqual(NPC.attitudeOf(her), { value: 'friendly', reason: 'paid' }, 'the default viewer is V');
});

// ---- The map and the Cast pane: V's id, not 'player'.
test('mapState carries the protagonist and V\'s position; the marker goes there', async () => {
    const c = boot([greeting({ [NPC_KEY]: [pickStamp('mara')], worldscrawl_location: { mara: TAVERN } })]);
    const st = await mapState();
    assert.equal(st.protagonist, 'mara');
    assert.deepEqual(st.positions, { mara: TAVERN });
    const room = (address, name) => ({ address, name, description: name, exits: [], subregion: { id: 's', name: 'S', entrance: address }, region: { id: 'r', name: 'R', entrance: address } });
    const rooms = new Map([[TAVERN, room(TAVERN, 'Tavern')], [SQUARE, room(SQUARE, 'Square')]]);
    assert.equal(buildGraph({ location: SQUARE, protagonist: 'mara', positions: { mara: TAVERN }, stood: [TAVERN, SQUARE], seen: [], doors_open: [] }, rooms).nodes.find(n => n.here).id, TAVERN);
    assert.equal(buildGraph({ location: SQUARE, protagonist: 'mara', positions: {}, stood: [TAVERN, SQUARE], seen: [], doors_open: [] }, rooms).nodes.find(n => n.here).id, SQUARE, 'no position for V: the location');
    c.chat[0].extra[NPC_KEY] = [];
    const none = await mapState();
    assert.equal(none.protagonist ?? null, null);
    assert.deepEqual(none.positions ?? {}, {});
});

test('the Cast pane reads and writes "you" as the controlled character\'s row (setSelf); with no one set, there is no such row', () => {
    const play = { id: 'hesk', relations: { mara: { attitude: 'wary', reason: 'debt', knows: { state: 'named', at: 1, by: 'name flag' } }, bo: { attitude: 'friendly' } }, why: { disposition: {} } };
    CD.setSelf('mara');
    assert.equal(CD.selfOf(), 'mara');
    const rows = CD.playSummary(play);
    assert.deepEqual(rows.find(r => r[0] === 'Toward you'), ['Toward you', 'wary (debt)']);
    assert.match(rows.find(r => r[0] === 'Knows you')[1], /knows your name/);
    assert.deepEqual(CD.playSummary({ ...play, following: { who: 'mara', at: 1 } }).find(r => r[0] === 'Status'), ['Status', 'following you']);
    assert.deepEqual(CD.playSummary({ ...play, following: { who: 'bo', at: 1 } }).find(r => r[0] === 'Status'), ['Status', 'following bo']);
    const f = CD.formFromPlay({ ...play, record: { id: 'hesk', relations: {} } });
    assert.equal(f.disposition, 'wary');
    assert.equal(f.relations.some(r => r.who === 'mara'), false, 'V\'s row is the fields above, not a row');
    assert.ok(f.relations.some(r => r.who === 'bo'));
    const st = CD.chatStamps(f, { ...f, disposition: 'hostile', reason: 'lied' });
    assert.ok(st.stamps.some(s => s.type === 'npc_disposition' && s.who === 'mara' && s.value === 'hostile'), JSON.stringify(st));
    assert.equal(CD.formWarnings({ id: 'hesk', relations: [{ who: 'mara', attitude: '', reason: '', bond: '' }], schedule: [] }, { people: [] })['relations.warn'], 'This is the character you play: their row is the fields above, so this row is not used.');
    CD.setSelf(null);
    assert.equal(CD.selfOf(), null);
    assert.deepEqual(CD.playSummary(play).find(r => r[0] === 'Toward you'), ['Toward you', 'unknown'], 'no one set: nobody\'s row');
    assert.equal(CD.formWarnings({ id: 'hesk', relations: [{ who: 'mara', attitude: '', reason: '', bond: '' }], schedule: [] }, { people: [] })['relations.warn'], undefined);
    CD.setSelf('');
    assert.equal(CD.selfOf(), null, 'an empty id is no one');
    CD.setSelf('pc');
});

// ---- Survivors from the mutant run.
test('P1b-2: vPositionOf follows the viewpoint at that message, not the one at the greeting', () => {
    const c = boot([greeting({ [NPC_KEY]: [pickStamp('hesk')], worldscrawl_location: { hesk: TAVERN, mara: SQUARE } }),
        { is_user: true, mes: 'hello', swipe_id: 0, extra: { [NPC_KEY]: [pickStamp('mara')] } },
        { is_user: false, mes: 'Later.', swipe_id: 0, extra: {} }]);
    assert.equal(ctl.viewpointAt(c.chat, 0), 'hesk');
    assert.equal(ctl.viewpointAt(c.chat, 1), 'mara', 'a later control stamp changes V from there on');
    assert.equal(ctl.vPositionOf(c.chat, 0)?.address, TAVERN);
    assert.equal(ctl.vPositionOf(c.chat, 1)?.address, SQUARE,
 "V's place after the change is the new V's");
});

test("P1b-2: actorAt(i, V) is V's resolved place (playerAt), including the room the caller gives when V has no stamp", () => {
    const c = boot([greeting({ [NPC_KEY]: [pickStamp('mara')], worldscrawl_location: { hesk: SQUARE } })]);
    const env = scene.npcEnv(c.chat, { address: TAVERN });
    assert.equal(env.playerAt(0), TAVERN);
    assert.equal(env.actorAt(0, 'mara'), env.playerAt(0), "V unstamped: V's place is the given room");
    assert.equal(env.actorAt(0, 'hesk'), SQUARE, "someone else's stamped place is their own");
});

test("P1b-2: a chat edit about V themself gets no who (a row is never toward its own subject)", async () => {
    const c = boot([greeting({ [NPC_KEY]: [pickStamp('mara')], worldscrawl_location: { mara: TAVERN } })]);
    const r = await scene.npcChatEdit({ chatId: c.chatId, msg: 0, swipe: 0, id: 'mara', stamps: [{ type: 'npc_disposition', value: 'friendly', reason: 'rested', dramatic: true }] });
    assert.equal(r.ok, true, JSON.stringify(r));
    const d = c.chat[0].extra[NPC_KEY].find(s => s.type === 'npc_disposition' && s.id === 'mara');
    assert.ok(d, 'the edit was stamped');
    assert.equal(d.who, undefined, 'no who on V\'s own row: ' + JSON.stringify(d));
});
