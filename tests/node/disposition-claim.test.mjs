// Disposition claims: a ladder-clamped change is not reported as missed and its card says what happened; a dramatic tracker
// change jumps. Through the real handlers (the r1a harness):
// onReplyForFlags -> runTracker -> applyTrackerResult with a fake model routed by isTrackerCall, the real cards
// (renderPatchCards on fakedom, real card clicks), npcChatEdit, and the map state (npcPlayState / stampCard).
import './ststub.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { RIVERTON, TAVERN, clientDir, isTrackerCall, pickPc } from './helpers.mjs';
import { makeDoc } from './fakedom.mjs';
(await import('../../plugin/ui/castdata.mjs')).setSelf('pc'); // P1b-2: the Cast pane's "you" is the fixture protagonist

globalThis.getComputedStyle = () => ({ getPropertyValue: () => '' });
const ext = await import('../../extension/index.js');
const NPC = await import('../../extension/npc.mjs');
const scene = await import('../../extension/scene.mjs');
const N = await import('../../extension/names.mjs');
const T = await import('../../extension/tracker.mjs');
const { renderPatchCards } = await import('../../extension/waits.mjs');
const { onReplyForFlags } = await import('../../extension/discovery.mjs');
const { messageActivity } = await import('../../extension/activity.mjs');
const { exitsCache } = await import('../../extension/footer.mjs');
const { stampCard, chatStamps, formFromPlay } = await import('../../plugin/ui/castdata.mjs');
const CLK = await import('../../extension/clock.mjs');
const { rememberWorlds, loadCalendar } = CLK;
await loadCalendar();
const { NPC_KEY, npcAt, npcPlayState } = NPC;

const PROMPTS = JSON.parse(fs.readFileSync(new URL('../../plugin/prompts/default.json', import.meta.url), 'utf8'));
const entry = id => PROMPTS.prompts.find(e => e.id === id);
const server = clientDir(path.dirname(RIVERTON));
const FLAG = 'worldscrawl_flag', PATCH = 'worldscrawl_patches', WAIT = 'worldscrawl_wait';
const SKELETON = 'Reply with one JSON object and nothing else: {"place": null or {...}, "people": [...], "wait": null or {...}}. place, people and wait may all be set in one answer. If nothing changed and nobody gained a memory they would keep: {"place": null, "people": [], "wait": null}';

let n = 0;
/** A fresh Riverton chat at `time` in the common room (Hesk is at the bar at 17:00). `tracker` answers the tracker call
 *  (a string is sent as is; an object as JSON; a function gets the prompt). Every model call is recorded with its args. */
function boot({ time = '17:00', tracker = { place: null, people: [], wait: null }, other = null } = {}) {
    exitsCache.clear();
    globalThis.BroadcastChannel = undefined;
    globalThis.document = { querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, createElement: () => ({ style: {}, append() {}, appendChild() {} }), body: {}, documentElement: {} };
    globalThis.fetch = async (url, opts = {}) => {
        const u = new URL(String(url), 'http://local');
        const r = server.request(opts.method || 'GET', u.pathname.replace(/^\/api\/plugins\/worldscrawl/, '') + u.search, { json: opts.body ? JSON.parse(opts.body) : undefined });
        return { ok: r.status_code < 400, status: r.status_code, headers: { get: k => r.headers.get(k) }, json: async () => r.json() };
    };
    ext.setPrompts(PROMPTS);
    const worlds = server.get('/worlds').json();
    for (const w of worlds.worlds) w.start_date = { ...w.start_date, time };
    rememberWorlds(worlds);
    const c = SillyTavern.getContext(), id = `dc${++n}`;
    c.chatId = id; c.getCurrentChatId = () => id; c.characterId = 0;
    c.chatMetadata = { worldscrawl_enabled: true };
    c.saveChat = async () => {}; c.saveSettingsDebounced = () => {}; c.updateMessageBlock = () => {}; c.addOneMessage = () => {};
    c.setExtensionPrompt = () => {};
    c.registerFunctionTool = () => {}; c.unregisterFunctionTool = () => {};
    c.generate = async () => {};
    c.executeSlashCommandsWithOptions = async cmd => { c.chat.push({ is_user: true, mes: cmd.replace(/^\/send /, ''), swipe_id: 0, extra: {} }); };
    const calls = [];
    c.generateRaw = async args => {
        calls.push(args);
        if (isTrackerCall(args)) { const a = typeof tracker === 'function' ? tracker(String(args.prompt ?? '')) : tracker; return typeof a === 'string' ? a : JSON.stringify(a); }
        if (other) return other(args);
        if (/Looks line/.test(String(args?.prompt ?? ''))) return '{"looks":"a big woman with copper braids"}';
        return '{}';
    };
    globalThis.toastr = { info() {}, success() {}, warning() {}, error() {} };
    Object.assign(ext.settings(), { flagNpcs: true, flagTags: true, autoKeep: false, autoKeepWaits: true, moveMode: 'buttons' });
    c.chat = pickPc([{ is_user: false, mes: 'Evening in the common room. The landlady pours ale.', swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_world: { id: 'riverton', name: 'Riverton' }, worldscrawl_location: { pc: TAVERN } } }]);
    return { c, calls, trackerCalls: () => calls.filter(a => isTrackerCall(a)) };
}
const say = (c, text, extra = {}) => { c.chat.push({ is_user: true, mes: text, swipe_id: 0, extra: { worldscrawl_intent_checked: true, ...extra } }); return c.chat.length - 1; };
const reply = (c, text) => { c.chat.push({ is_user: false, mes: text, swipe_id: 0, swipes: [text], swipe_info: [{ extra: {} }], extra: {} }); return c.chat.length - 1; };
const notes = m => Object.values(m.extra?.worldscrawl_calls ?? {}).flat();
const flush = (ms = 30) => new Promise(r => setTimeout(r, ms));
const hesk = () => N.handleOf('hesk');
const stamps = (m, type) => (m.extra?.[NPC_KEY] ?? []).filter(s => !type || s.type === type);
const facts = c => npcAt(c.chat, c.chat.length - 1, scene.castPack()?.npcs ?? [], 'hesk')?.facts ?? [];
const env = c => scene.npcEnv(c.chat, { address: TAVERN });
const btns = root => root.querySelectorAll('.worldscrawl_card_btn').map(b => b.textContent);
const byText = (root, t) => root.querySelectorAll('.worldscrawl_card_btn').find(b => b.textContent === t);
const noteEl = (doc, re) => [...doc.querySelectorAll('.worldscrawl_card_fact')].find(e => re.test(e.textContent));
function draw(c) { const doc = makeDoc(c.chat.map((_, i) => i)); globalThis.document = doc; renderPatchCards(); return doc; }


const STEP = { place: null, wait: null };
const warnsOf = m => (m.extra?.worldscrawl_npcwarn ?? []).map(w => w.text);
const heskNow = c => npcAt(c.chat, c.chat.length - 1, scene.castPack()?.npcs ?? [], 'hesk');
const dispo = c => NPC.attitudeOf(heskNow(c)).value;
const cardText = doc => doc.querySelectorAll('.worldscrawl_card_fact').map(e => e.textContent).join(' | ');
const BUCKET = 'Water slams down on her copper braids in a cold sheet. The landlady gasps, jerks backward, and her pale grey eyes lock on Frankie. "Get out."';
const memory = { id: 'hesk', action: 'memory', text: "Frankie used magic to dump a bucket of cold water over Hesk's head in the common room." };
const hostile = extra => ({ id: 'hesk', action: 'disposition', value: 'hostile', reason: 'Frankie assaulted her with magic and told her to leave', ...extra });
const hair = { id: 'hesk', action: 'appearance', op: 'add', target: 'hair', text: 'soaked and dripping; copper braids pasted flat against her skull', lasts: '2h', intent: 'doused with water' };

test('a clamped disposition (indifferent -> hostile, not dramatic): no warning, one step, and the card says what the ladder did', async () => {
    const { c } = boot({ tracker: { ...STEP, people: [hostile()] } });
    say(c, 'I tip the bucket over her.');
    const id = reply(c, BUCKET);
    await onReplyForFlags(id);
    assert.equal(dispo(c), 'unfriendly', 'indifferent moves one step');
    assert.deepEqual(warnsOf(c.chat[id]), [], 'a clamped change is not a miss');
    const text = cardText(draw(c));
    assert.match(text, /Character changed here: Hesk: toward pc: moved one step to unfriendly \(asked for hostile: Frankie assaulted her with magic and told her to leave\)/);
    assert.doesNotMatch(text, /Hesk: toward pc: hostile/);
    const row = NPC.npcPlayState(c.chat, scene.castPack()?.npcs ?? [], env(c)).find(p => p.id === 'hesk').stamps.find(s => s.type === 'npc_disposition');
    assert.match(row.summary, /moved one step to unfriendly/, 'the Cast pane row says the same');
});

test('a dramatic tracker change goes from indifferent straight to hostile: no warning, the card shows the value', async () => {
    const { c } = boot({ tracker: { ...STEP, people: [hostile({ dramatic: true })] } });
    say(c, 'I tip the bucket over her.');
    const id = reply(c, BUCKET);
    await onReplyForFlags(id);
    assert.equal(stamps(c.chat[id], 'npc_disposition')[0]?.dramatic, true, 'the flag is on the stamp');
    assert.equal(dispo(c), 'hostile');
    assert.deepEqual(warnsOf(c.chat[id]), []);
    assert.match(cardText(draw(c)), /Character changed here: Hesk: toward pc: hostile \(Frankie assaulted her/);
});

test('the tracker reads dramatic as true or "true", only on a disposition item', () => {
    const read = o => T.readTrackerAnswer(JSON.stringify({ people: [o] })).people[0];
    assert.equal(read(hostile({ dramatic: true })).dramatic, true);
    assert.equal(read(hostile({ dramatic: 'True' })).dramatic, true);
    assert.equal(read(hostile({ dramatic: false })).dramatic, undefined);
    assert.equal(read(hostile({ dramatic: 'no' })).dramatic, undefined);
    assert.equal(read(hostile({})).dramatic, undefined);
    assert.equal(read({ ...hair, dramatic: true }).dramatic, undefined, 'not a flag on appearance items');
    assert.equal(read({ ...memory, dramatic: true }).dramatic, undefined);
});

test('claimResult follows the ladder: the clamped value lands, the wrong value and a never-applied claim do not', () => {
    const s = { type: 'npc_disposition', v: 2, who: 'pc', value: 'hostile' };
    const person = value => ({ id: 'hesk', name: 'Hesk', relations: { pc: { attitude: value, reason: '' } } });
    // Folded for real: the fold records where it started.
    return (async () => {
        const { c } = boot({});
        const st = { type: 'npc_disposition', v: 2, id: 'hesk', who: 'pc', value: 'hostile', reason: 'r' };
        c.chat[0].extra[NPC_KEY] = [{ v: 2, type: 'ws_control', control: 'pc', swipe: null }, st];
        const live = npcAt(c.chat, 0, scene.castPack()?.npcs ?? [], 'hesk');
        assert.equal(live.relations.pc.attitude, 'unfriendly');
        assert.equal(NPC.dispositionFold(st)?.from, 'indifferent');
        assert.equal(NPC.claimResult(live, st), 'landed');
        assert.equal(NPC.claimResult(person('indifferent'), st), 'missed', 'nothing moved');
        assert.equal(NPC.claimResult(person('hostile'), st), 'missed', 'a jump the ladder did not allow');
        const dr = { ...st, dramatic: true };
        c.chat[0].extra[NPC_KEY] = [{ v: 2, type: 'ws_control', control: 'pc', swipe: null }, dr];
        const jumped = npcAt(c.chat, 0, scene.castPack()?.npcs ?? [], 'hesk');
        assert.equal(jumped.relations.pc.attitude, 'hostile');
        assert.equal(NPC.claimResult(jumped, dr), 'landed', 'a dramatic stamp is expected to jump');
        assert.equal(NPC.claimResult(person('unfriendly'), dr), 'missed', 'and a one-step result is then a miss');
        assert.equal(NPC.claimResult(person('unfriendly'), s), 'missed', 'a stamp the fold never saw is matched exactly');
        assert.equal(NPC.claimResult(person('hostile'), s), 'landed');
    })();
});

test('a full turn (name, memory, disposition, appearance) leaves zero warnings and every change on the person', async () => {
    const { c } = boot({ tracker: { ...STEP, people: [{ id: 'hesk', action: 'name', name: 'Hesk' }, memory, hostile({ dramatic: true }), hair] } });
    say(c, 'I tip the bucket over her.');
    const id = reply(c, BUCKET);
    await onReplyForFlags(id);
    const m = c.chat[id];
    assert.deepEqual(warnsOf(m), [], 'no warning at all');
    const types = stamps(m).map(s => s.type);
    for (const t of ['npc_memory', 'npc_disposition', 'npc_appearance']) assert.ok(types.includes(t), `${t} stamped: ${types}`);
    assert.equal(dispo(c), 'hostile');
    assert.ok((heskNow(c).memory ?? []).some(x => /bucket of cold water/.test(x)));
    const owner = stamps(m, 'npc_appearance')[0];
    assert.equal(owner.target, 'appearance.features.hair');
    assert.ok(owner.candidate, 'the hair add waits as a card, which is not a miss');
    const text = cardText(draw(c));
    assert.match(text, /Hesk: toward pc: hostile/);
    assert.doesNotMatch(text, /did not land/);
});

test('the same full turn without dramatic: still zero warnings; the clamp shows on the card instead', async () => {
    const { c } = boot({ tracker: { ...STEP, people: [memory, hostile(), hair] } });
    say(c, 'I tip the bucket over her.');
    const id = reply(c, BUCKET);
    await onReplyForFlags(id);
    assert.deepEqual(warnsOf(c.chat[id]), []);
    assert.equal(dispo(c), 'unfriendly');
    assert.match(cardText(draw(c)), /moved one step to unfriendly/);
});

test('a change that really does not land still warns (a person who is not there)', async () => {
    const { c } = boot({ tracker: { ...STEP, people: [{ id: 'nobody-here', action: 'disposition', value: 'hostile', reason: 'r' }] } });
    say(c, 'I tip the bucket over her.');
    const id = reply(c, BUCKET);
    await onReplyForFlags(id);
    assert.match(warnsOf(c.chat[id]).join('\n'), /did not land/);
});

test('the tracker prompt tells the model when to mark a disposition dramatic, and that ordinary shifts are one step', async () => {
    const { c, trackerCalls } = boot();
    say(c, 'I ask the landlady about the river.');
    await onReplyForFlags(reply(c, 'She shrugs and keeps pouring.'));
    const p = String(trackerCalls()[0].prompt);
    assert.match(p, /A shift moves them one step along that list\. Add "dramatic": true only when a sharp, clear cause in this exchange \(violence, betrayal, a rescue\) changes their attitude at once; they then go straight to value\. Leave it off for ordinary shifts\./);
});

test('a reloaded chat (new stamp objects, nothing folded yet) still draws the clamped card text', async () => {
    const { c } = boot({ tracker: { ...STEP, people: [hostile()] } });
    say(c, 'I tip the bucket over her.');
    await onReplyForFlags(reply(c, BUCKET));
    c.chat = JSON.parse(JSON.stringify(c.chat));
    assert.equal(NPC.dispositionFold(stamps(c.chat.at(-1), 'npc_disposition')[0]), null, 'a fresh object has no fold yet');
    assert.match(cardText(draw(c)), /moved one step to unfriendly \(asked for hostile/);
});
