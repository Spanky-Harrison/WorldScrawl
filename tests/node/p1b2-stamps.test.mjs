// P1b-2 survivors: the tool-call location stamp (index.js stampLocation, run on TOOL_CALLS_PERFORMED) is keyed by V, and
// the start stamp (expiry.mjs ensureStartStamp, run by applyChatState on chat load) writes nothing while nobody is picked.
// SillyTavern's event bus is stood in for so the real listeners registered by index.js can be fired.
import './ststub.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { clientDir, RIVERTON, TAVERN, pickStamp } from './helpers.mjs';

const handlers = new Map();
const bus = { on(t, f) { if (t) (handlers.get(t) ?? handlers.set(t, []).get(t)).push(f); }, async emit(t, ...a) { for (const f of handlers.get(t) ?? []) await f(...a); } };
const c0 = SillyTavern.getContext();
c0.eventSource = bus;
c0.eventTypes = { TOOL_CALLS_PERFORMED: 'tool_calls_performed', CHAT_CHANGED: 'chat_id_changed', MESSAGE_RECEIVED: 'message_received' };

const ext = await import('../../extension/index.js');
const { exitsCache } = await import('../../extension/footer.mjs');
const { rememberWorlds } = await import('../../extension/clock.mjs');
const NPC = await import('../../extension/npc.mjs');
const { NPC_KEY } = NPC;
const PROMPTS = JSON.parse(fs.readFileSync(new URL('../../plugin/prompts/default.json', import.meta.url), 'utf8'));
const server = clientDir(path.dirname(RIVERTON));
globalThis.fetch = async (url, opts = {}) => {
    const u = new URL(String(url), 'http://local');
    const r = server.request(opts.method || 'GET', u.pathname.replace(/^\/api\/plugins\/worldscrawl/, '') + u.search, { json: opts.body ? JSON.parse(opts.body) : undefined });
    return { ok: r.status_code < 400, status: r.status_code, headers: { get: k => r.headers.get(k) }, json: async () => r.json() };
};
const HESK = { ok: true, id: 'hesk', name: 'Hesk Varn', gist: 'smith', file: 'hesk.json' };
const MARA = { ok: true, id: 'mara', name: 'Mara Quill', gist: 'thief', file: 'mara.json' };
const WORLD = { id: 'riverton', name: 'Riverton' };
globalThis.getComputedStyle = () => ({ getPropertyValue: () => '' });
const greeting = (extra = {}) => ({ is_user: false, mes: 'Welcome.', swipe_id: 0, extra: structuredClone(extra) });
let chats = 0;
function boot(chat) {
    ext.setPrompts(PROMPTS);
    rememberWorlds({ default: 'riverton', worlds: [{ id: 'riverton', name: 'Riverton', cast: [HESK, MARA] }] });
    const c = SillyTavern.getContext();
    const id = 'p1b2s-' + (++chats);
    c.chatId = id; c.getCurrentChatId = () => id;
    c.chatMetadata = { worldscrawl_enabled: true };
    c.name1 = 'Knarfy';
    c.saveChat = async () => {}; c.saveSettingsDebounced = () => {}; c.setExtensionPrompt = () => {};
    c.addOneMessage = () => {}; c.updateMessageBlock = () => {};
    exitsCache.clear();
    globalThis.toastr = { info() {}, success() {}, warning() {}, error() {} };
    c.chat = chat;
    return c;
}
const locOf = m => m?.extra?.worldscrawl_location;

test('P1b-2: a ws_move stamps the new room on the tool-call record keyed by V (an object, no bare string, no player key)', async () => {
    assert.ok((handlers.get('tool_calls_performed') ?? []).length, 'index.js listens for TOOL_CALLS_PERFORMED');
    const c = boot([greeting({ worldscrawl_world: WORLD, [NPC_KEY]: [pickStamp('mara')], worldscrawl_location: { mara: TAVERN, bo: TAVERN } }),
        { is_user: true, mes: 'I head out.', swipe_id: 0, extra: {} }]);
    const look = JSON.parse(await ext.lookAction());
    const dirs = [...JSON.stringify(look).matchAll(/"direction":"([^"]+)"/g)].map(m => m[1]);
    let moved = null;
    for (const d of dirs.length ? dirs : ['out', 'door', 'north', 'south', 'east', 'west']) {
        const r = JSON.parse(await ext.moveAction({ direction: d }));
        if (!r.error && r.address && r.address !== TAVERN) { moved = r.address; break; }
    }
    assert.ok(moved, 'a move out of the tavern worked: ' + JSON.stringify(look).slice(0, 300));
    c.chat.push({ is_user: false, mes: '', swipe_id: 0, extra: {} }); // ST pushes the tool-call record before the event
    await bus.emit('tool_calls_performed');
    const last = c.chat[c.chat.length - 1];
    assert.equal(typeof locOf(last), 'object', 'the stamp is an object keyed by cast id: ' + JSON.stringify(locOf(last)));
    assert.deepEqual(locOf(last), { mara: moved });
    assert.equal(ext.narratedView(c.chat).address, moved, 'V is now in the new room');
});

test('P1b-2: loading a chat with no pick writes no start stamp (no null location, greeting and swipes untouched)', async () => {
    const g = greeting({ worldscrawl_world: WORLD });
    g.swipe_id = 0; g.swipes = ['Welcome.', 'Again.']; g.swipe_info = [{ extra: { worldscrawl_world: WORLD } }, { extra: { worldscrawl_world: WORLD } }];
    const c = boot([g]);
    let saves = 0; c.saveChat = async () => { saves++; };
    await ext.ensureStartStamp();
    assert.equal('worldscrawl_location' in c.chat[0].extra, false);
    for (const sw of c.chat[0].swipe_info) assert.equal('worldscrawl_location' in sw.extra, false, 'swipes too');
    assert.equal(saves, 0, 'no save for a stamp that was not written');
    // With a pick, the same load stamps the start keyed by V.
    c.chat[0].extra[NPC_KEY] = [pickStamp('hesk')];
    await ext.ensureStartStamp();
    assert.deepEqual(Object.keys(locOf(c.chat[0]) ?? {}), ['hesk']);
});
