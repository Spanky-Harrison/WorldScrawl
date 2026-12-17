// Model call timeout setting and the after-reply tracker's failure handling, through the real handlers: onReplyForFlags ->
// runTracker -> trackReply -> applyTrackerResult with a fake model routed by isTrackerCall, the marker/card drawn by
// renderPatchCards on fakedom with real clicks, the settings panel, and Remember through offerRemember.
//  - the "Model call timeout (seconds)" setting: its default, its validation, that the tracker, Remember, the appearance
//    rebuild and the place revert honor it, and that "Retry with no timeout" ignores it;
//  - the tracker: any failure (error, timeout, cancel) shows its reason and a Retry; a timeout offers "Retry with no timeout",
//    which becomes Cancel while it runs; a Retry never applies twice; a successful run never shows a Retry.
import './ststub.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { RIVERTON, TAVERN, clientDir, isTrackerCall } from './helpers.mjs';
import { makeDoc } from './fakedom.mjs';
import { createStamp } from './fixtures/hesk.v2.mjs';

globalThis.getComputedStyle = () => ({ getPropertyValue: () => '' });
const ext = await import('../../extension/index.js');
const N = await import('../../extension/names.mjs');
const T = await import('../../extension/tracker.mjs');
const D = await import('../../extension/discovery.mjs');
const scene = await import('../../extension/scene.mjs');
const { renderPatchCards } = await import('../../extension/waits.mjs');
const { messageActivity } = await import('../../extension/activity.mjs');
const { exitsCache } = await import('../../extension/footer.mjs');
const { addSettingsPanel } = await import('../../extension/settings.mjs');
const CLK = await import('../../extension/clock.mjs');
const { rememberWorlds, loadCalendar } = CLK;
await loadCalendar();
const { onReplyForFlags, onStorySwipe, trackerSettled, TRACKER_WAIT } = D;
const { callTimeoutSeconds, callTimeoutMs, rawCallCount } = await import('../../extension/dig.mjs');

const PROMPTS = JSON.parse(fs.readFileSync(new URL('../../plugin/prompts/default.json', import.meta.url), 'utf8'));
const server = clientDir(path.dirname(RIVERTON));
const NPC = 'worldscrawl_npc', WARN = 'worldscrawl_npcwarn';
const GOOD = { place: null, people: [], wait: null };
const CUT = '{"place": null, "people": [{"id":';

let n = 0;
/** A fresh Riverton chat at 17:00 in the common room (Hesk, "the landlady", is at the bar). `tracker` answers each
 *  tracker call: a list is used in order (the last one repeats), a function gets the call number. `two`: Corwin is
 *  remembered and following the player. Every tracker call records the marker text drawn at that moment. */
function boot({ tracker = GOOD, retry = undefined, count = undefined, autoKeep = false, two = false, delay = 0 } = {}) {
    exitsCache.clear();
    globalThis.BroadcastChannel = undefined;
    globalThis.document = makeDoc([0]);
    globalThis.fetch = async (url, opts = {}) => {
        const u = new URL(String(url), 'http://local');
        const r = server.request(opts.method || 'GET', u.pathname.replace(/^\/api\/plugins\/worldscrawl/, '') + u.search, { json: opts.body ? JSON.parse(opts.body) : undefined });
        return { ok: r.status_code < 400, status: r.status_code, headers: { get: k => r.headers.get(k) }, json: async () => r.json() };
    };
    ext.setPrompts(PROMPTS);
    const worlds = server.get('/worlds').json();
    for (const w of worlds.worlds) w.start_date = { ...w.start_date, time: '17:00' };
    rememberWorlds(worlds);
    const c = SillyTavern.getContext(), id = `ct${++n}`;
    c.chatId = id; c.getCurrentChatId = () => id; c.characterId = 0;
    c.chatMetadata = { worldscrawl_enabled: true };
    c.saveChat = async () => {}; c.saveSettingsDebounced = () => {}; c.updateMessageBlock = () => {}; c.addOneMessage = () => {};
    c.setExtensionPrompt = () => {};
    c.registerFunctionTool = () => {}; c.unregisterFunctionTool = () => {};
    c.generate = async () => {};
    c.executeSlashCommandsWithOptions = async cmd => { c.chat.push({ is_user: true, mes: cmd.replace(/^\/send /, ''), swipe_id: 0, extra: {} }); };
    const seen = [], marks = [];
    c.generateRaw = async args => {
        if (!isTrackerCall(args)) return /Looks line/.test(String(args?.prompt ?? '')) ? '{"looks":"a big woman with copper braids"}' : '{}';
        const k = seen.length;
        seen.push(args);
        marks.push(globalThis.document?.querySelector?.('.worldscrawl_trackmark')?.textContent ?? null);
        if (delay) await new Promise(r => setTimeout(r, delay));
        const a0 = typeof tracker === 'function' ? tracker(k) : Array.isArray(tracker) ? tracker[Math.min(k, tracker.length - 1)] : tracker;
        const a = typeof a0 === 'function' ? a0() : a0; // a function: built at call time, when the chat's handles are set
        return typeof a === 'string' ? a : JSON.stringify(a);
    };
    globalThis.toastr = { info() {}, success() {}, warning() {}, error() {} };
    const s = ext.settings();
    delete s.trackerRetry; delete s.trackerRetryCount; delete s.callTimeoutSeconds;
    Object.assign(s, { flagNpcs: true, flagTags: true, autoKeep, autoKeepWaits: true, moveMode: 'buttons' }, retry ? { trackerRetry: retry } : {}, count ? { trackerRetryCount: count } : {});
    const first = { is_user: false, mes: 'Evening in the common room. The landlady pours ale.', swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_world: { id: 'riverton', name: 'Riverton' }, worldscrawl_location: { pc: TAVERN } } };
    if (two) first.extra[NPC] = [createStamp('corwin', { name: 'Corwin', gist: 'a ferryman with a tarred coat' }), { who: 'pc', type: 'npc_follow', id: 'corwin', v: 2 }];
    c.chat = [first];
    return { c, calls: () => seen.length, marks };
}
const say = (c, text) => { c.chat.push({ is_user: true, mes: text, swipe_id: 0, extra: { worldscrawl_intent_checked: true } }); return c.chat.length - 1; };
const reply = (c, text) => { c.chat.push({ is_user: false, mes: text, swipe_id: 0, swipes: [text], swipe_info: [{ extra: {} }], extra: {} }); return c.chat.length - 1; };
const notes = m => Object.values(m.extra?.worldscrawl_calls ?? {}).flat();
const flush = (ms = 30) => new Promise(r => setTimeout(r, ms));
const hesk = () => N.handleOf('hesk');
const stamps = (m, type) => (m.extra?.[NPC] ?? []).filter(s => !type || s.type === type);
/** Point the fake DOM at every message, then draw. */
function draw(c) { const doc = makeDoc(c.chat.map((_, i) => i)); globalThis.document = doc; renderPatchCards(); return doc; }
const markOf = (doc, id) => doc.querySelector(`.mes[mesid="${id}"]`)?.querySelector('.worldscrawl_trackmark') ?? null;
const btns = el => (el?.querySelectorAll('.worldscrawl_card_btn') ?? []).map(b => b.textContent);
async function exchange(c, player, story) { say(c, player); const id = reply(c, story); globalThis.document = makeDoc(c.chat.map((_, i) => i)); await onReplyForFlags(id); await flush(40); return id; }
const soaked = (extra = {}) => ({ place: null, people: [{ id: hesk(), action: 'appearance', intent: 'cloak soaked through', fields: 'outfit', lasts: '2h', scope: 'light', why: 'only the cloak', ...extra }], wait: null });

// ---------------------------------------------------------------- helpers
const click = el => el.click();
const byText = (el, t) => (el?.querySelectorAll('.worldscrawl_card_btn') ?? []).find(b => b.textContent === t);
const realTimeout = globalThis.setTimeout;
const sleep = ms => new Promise(r => realTimeout(r, ms));
/** Every timer the code asks for is recorded; `map` shortens chosen ones (ms asked -> ms really waited). */
async function timers(map, fn) {
    const asked = [];
    globalThis.setTimeout = (f, ms, ...a) => { asked.push(ms); return realTimeout(f, map[ms] ?? ms, ...a); };
    try { return await fn(asked); } finally { globalThis.setTimeout = realTimeout; }
}
/** The tracker's model: `answers[n]` is 'hang' (never), 'held' (until release(n)), 'throw', or text/an object. Records signals. */
function model(c, answers) {
    const m = { calls: 0, signals: [], releases: [] };
    c.eventTypes = { GENERATION_STOPPED: 'generation_stopped' };
    c.eventSource = { on() {}, emit: async ev => { (m.emitted ??= []).push(ev); } };
    c.generateRaw = async args => {
        if (!isTrackerCall(args)) return '{}';
        const n = m.calls++; m.signals.push(args.signal);
        const a = answers[Math.min(n, answers.length - 1)];
        if (a === 'hang') return new Promise(() => {});
        if (a === 'held') return new Promise(r => { m.releases[n] = () => r(JSON.stringify(soaked())); });
        if (a === 'throw') throw new Error('backend down');
        return typeof a === 'string' ? a : JSON.stringify(a);
    };
    return m;
}
const undo = c => { c.eventTypes = {}; c.eventSource = { on() {} }; };
const cardAt = (c, id) => markOf(draw(c), id);
const noRetry = (c, id) => { const doc = draw(c); return !/Retry/.test(doc.querySelector(`.mes[mesid="${id}"]`).textContent) && !doc.querySelector('.worldscrawl_card_track'); };

// ================================================================ the setting
test('timeout setting: the default is 180 seconds, in the settings object and in the reader', () => {
    boot();
    const s = ext.settings();
    delete s.callTimeoutSeconds;
    assert.equal(ext.settings().callTimeoutSeconds, 180);
    assert.equal(callTimeoutSeconds(), 180);
    assert.equal(callTimeoutMs(), 180000);
});
test('timeout setting: invalid input is the default or is clamped to 15..3600; a good number is used', () => {
    boot();
    const cases = [[undefined, 180], [null, 180], ['', 180], ['  ', 180], ['abc', 180], [NaN, 180], [Infinity, 180], [{}, 180],
        [0, 15], [-30, 15], [1, 15], [14, 15], [15, 15], [16, 16], [90, 90], ['90', 90], [' 120 ', 120], [45.4, 45], [45.6, 46], [3600, 3600], [3601, 3600], [1e9, 3600]];
    for (const [raw, want] of cases) {
        ext.settings().callTimeoutSeconds = raw;
        assert.equal(callTimeoutSeconds(), want, `${JSON.stringify(raw)} -> ${want}`);
        assert.equal(callTimeoutMs(), want * 1000);
    }
});
test('timeout setting: the panel box shows it, saves a valid number, and fixes a bad one on the spot', () => {
    boot();
    const doc = makeDoc([0]), els = {}, html = [];
    doc.getElementById = id => (id === 'extensions_settings2' ? { insertAdjacentHTML: (_, h) => html.push(h) } : (els[id] ??= Object.assign(doc.createElement(/count|url|name|nudge|timeout/.test(id) ? 'input' : 'select'), { id })));
    doc.querySelectorAll = () => [];
    globalThis.document = doc;
    ext.settings().callTimeoutSeconds = 240;
    addSettingsPanel();
    const page = html.join('');
    assert.match(page, /Model call timeout \(seconds\)/);
    const box = els.worldscrawl_call_timeout;
    assert.equal(box.value, '240');
    box.value = '300'; box.dispatchEvent({ type: 'change' });
    assert.equal(ext.settings().callTimeoutSeconds, 300);
    box.value = '5'; box.dispatchEvent({ type: 'change' });
    assert.equal(ext.settings().callTimeoutSeconds, 15);
    assert.equal(box.value, '15', 'raised to the minimum in the box too');
    box.value = 'soon'; box.dispatchEvent({ type: 'change' });
    assert.equal(ext.settings().callTimeoutSeconds, 180);
    assert.equal(box.value, '180');
    box.value = ''; box.dispatchEvent({ type: 'change' });
    assert.equal(ext.settings().callTimeoutSeconds, 180);
    box.value = '99999'; box.dispatchEvent({ type: 'change' });
    assert.equal(ext.settings().callTimeoutSeconds, 3600);
});
test('timeout setting: the tracker waits as long as the setting says (45 s), not 180 s', async () => {
    await timers({ 45000: 20 }, async asked => {
        const { c } = boot();
        ext.settings().callTimeoutSeconds = 45;
        const m = model(c, ['hang']);
        const id = await exchange(c, 'I nod.', 'The landlady nods back.');
        await flush(60);
        assert.ok(asked.includes(45000), 'a 45 s timer was set');
        assert.equal(asked.includes(180000), false, 'no 180 s timer');
        assert.equal(m.calls, 1);
        assert.match(cardAt(c, id).textContent, /^tracking failed: the model didn't answer within 45 seconds \(timed out\)\./);
        undo(c);
    });
});
test('timeout setting: with no setting saved the tracker waits 180 s', async () => {
    await timers({ 180000: 20 }, async asked => {
        const { c } = boot();
        delete ext.settings().callTimeoutSeconds;
        const m = model(c, ['hang']);
        const id = await exchange(c, 'I nod.', 'The landlady nods back.');
        await flush(60);
        assert.ok(asked.includes(180000));
        assert.match(cardAt(c, id).textContent, /^tracking failed: the model didn't answer within 3 minutes \(timed out\)\./);
        undo(c);
    });
});
// ================================================================ the tracker: any failure shows its reason and a Retry
for (const retry of ['ask', 'auto']) {
    test(`tracker, a model error (retry setting ${retry}): the failure and its reason show with Retry; one click reads the reply again and applies once`, async () => {
        const { c } = boot({ retry, count: 2 });
        const m = model(c, ['throw', soaked()]);
        const id = await exchange(c, 'I wait by the fire.', 'The landlady wrings out her soaked cloak.');
        assert.equal(m.calls, 1, 'no automatic retry after an error');
        assert.equal(T.trackMark(c.chat[id]), 'failed');
        assert.deepEqual(stamps(c.chat[id]), []);
        const card = cardAt(c, id);
        assert.match(card.textContent, /^tracking failed: backend down\./);
        assert.deepEqual(btns(card), ['Retry']);
        assert.ok(notes(c.chat[id]).some(x => x.kind === 'tracker' && x.status === 'failed' && x.reason === 'backend down'), 'the call note says why');
        const b = byText(card, 'Retry');
        b.click(); b.click();
        await flush(60);
        assert.equal(m.calls, 2, 'one click (and a double click) is one more call');
        assert.equal(stamps(c.chat[id], 'npc_appearance').length, 1, 'applied once');
        assert.equal(T.trackMark(c.chat[id]), '');
        assert.equal(noRetry(c, id), true, 'no Retry after the success');
        undo(c);
    });
}
test('tracker, an unreadable answer under Ask names the cause and offers Retry', async () => {
    const { c, calls } = boot({ retry: 'ask', tracker: [CUT] });
    const id = await exchange(c, 'I nod.', 'The landlady nods back.');
    assert.equal(calls(), 1, 'Ask does not retry on its own');
    const ask = cardAt(c, id);
    assert.match(ask.textContent, /^tracking failed: the answer could not be read\. Nothing was added\./);
    assert.deepEqual(btns(ask), ['Retry']);
    const r = boot({ retry: 'ask', tracker: [''] });
    const id2 = await exchange(r.c, 'I nod.', 'The landlady nods back.');
    const empty = cardAt(r.c, id2);
    assert.match(empty.textContent, /^tracking failed: the answer could not be read\. Nothing was added\./);
    assert.deepEqual(btns(empty), ['Retry'], 'an empty answer too');
});
test('settings: the retry panel has no Off option, only Ask and Retry automatically', () => {
    boot();
    const doc = makeDoc([0]), els = {}, html = [];
    doc.getElementById = id => (id === 'extensions_settings2' ? { insertAdjacentHTML: (_, h) => html.push(h) } : (els[id] ??= Object.assign(doc.createElement(/count|url|name|nudge|timeout/.test(id) ? 'input' : 'select'), { id })));
    doc.querySelectorAll = () => [];
    globalThis.document = doc;
    ext.settings().trackerRetry = 'ask';
    addSettingsPanel();
    const page = html.join('');
    assert.match(page, /<option value="ask">Ask \(Retry button\)<\/option><option value="auto">Retry automatically<\/option>/);
    assert.equal(/value="off"|\bOff<\/option>/.test(page), false, 'no Off option in the panel');
});
test('tracker, a failed Retry fails visibly again; a later Retry succeeds and applies once', async () => {
    const { c } = boot({ retry: 'ask' });
    const m = model(c, ['throw', 'throw', soaked()]);
    const id = await exchange(c, 'I wait by the fire.', 'The landlady wrings out her soaked cloak.');
    byText(cardAt(c, id), 'Retry').click(); await flush(60);
    assert.equal(m.calls, 2);
    assert.equal(T.trackMark(c.chat[id]), 'failed');
    assert.match(cardAt(c, id).textContent, /^tracking failed: backend down\./);
    byText(cardAt(c, id), 'Retry').click(); await flush(60);
    assert.equal(m.calls, 3);
    assert.equal(stamps(c.chat[id], 'npc_appearance').length, 1);
    assert.equal(noRetry(c, id), true);
});
test('tracker, no duplicate application: a Retry of a read that left its stamps behind starts clean and lands them once', async () => {
    const { c } = boot({ retry: 'ask' });
    const m = model(c, [soaked()]);
    const id = await exchange(c, 'I wait by the fire.', 'The landlady wrings out her soaked cloak.');
    assert.equal(stamps(c.chat[id], 'npc_appearance').length, 1, 'the first read applied');
    // The read is marked failed after its stamps landed (an error after the apply): the Retry must not stack a second copy.
    T.markTracked(c.chat[id], T.trackerGen(c.chat[id]), 'failed', { tries: 1, reason: 'backend down' });
    byText(cardAt(c, id), 'Retry').click(); await flush(60);
    assert.equal(m.calls, 2);
    assert.equal(stamps(c.chat[id], 'npc_appearance').length, 1, 'still one stamp, not two');
    assert.equal(T.trackMark(c.chat[id]), '');
});

// ================================================================ the tracker: a successful run never shows Retry
for (const retry of ['ask', 'auto']) {
    for (const [what, answer, expect] of [['with changes', soaked, 1], ['with no changes', GOOD, 0]]) {
        test(`tracker, a successful run ${what} shows no Retry (retry setting ${retry})`, async () => {
            const { c, calls } = boot({ retry, count: 2, tracker: [answer], autoKeep: true });
            const id = await exchange(c, 'I wait by the fire.', 'The landlady wrings out her soaked cloak.');
            assert.equal(calls(), 1);
            assert.equal(stamps(c.chat[id], 'npc_appearance').length, expect);
            assert.notEqual(T.trackMark(c.chat[id]), 'failed');
            assert.equal(T.trackFailure(c.chat[id]), null, 'no failure recorded');
            assert.equal(noRetry(c, id), true, 'no Retry button or track card anywhere in the message');
            assert.equal(markOf(draw(c), id)?.querySelector?.('.worldscrawl_card_btn') ?? null, null);
        });
    }
}
test('tracker, a read that is still running shows no Retry', async () => {
    const { c } = boot({ retry: 'ask' });
    const m = model(c, ['held']);
    say(c, 'I wait.'); const id = reply(c, 'The landlady wrings out her soaked cloak.');
    globalThis.document = makeDoc(c.chat.map((_, i) => i));
    const run = onReplyForFlags(id);
    await flush(30);
    assert.equal(T.trackMark(c.chat[id]), 'tracking');
    assert.equal(noRetry(c, id), true);
    m.releases[0](); await run; await flush(30);
    assert.equal(noRetry(c, id), true);
    undo(c);
});

// ================================================================ the tracker: a timeout, Retry with no timeout, Cancel
test('tracker, a timeout: one call (no automatic retry even on auto), the reason says so, Retry with no timeout', async () => {
    await timers({ 180000: 30 }, async () => {
        const { c } = boot({ retry: 'auto', count: 3 });
        const m = model(c, ['hang']);
        const id = await exchange(c, 'I nod.', 'The landlady nods back.');
        await flush(80);
        assert.equal(m.calls, 1);
        assert.equal(T.trackMark(c.chat[id]), 'failed');
        const card = cardAt(c, id);
        assert.match(card.textContent, /^tracking failed: the model didn't answer within 3 minutes \(timed out\)\./);
        assert.deepEqual(btns(card), ['Retry with no timeout']);
        assert.ok(notes(c.chat[id]).some(x => x.kind === 'tracker' && x.status === 'failed' && /timed out/.test(x.reason)), 'noted in Activity');
        undo(c);
    });
});
test('tracker, Retry with no timeout waits past the timer, shows only Cancel while it runs, then lands once and shows no Retry', async () => {
    await timers({ 180000: 30 }, async asked => {
        const { c } = boot({ retry: 'ask' });
        const m = model(c, ['hang', 'held']);
        const id = await exchange(c, 'I wait by the fire.', 'The landlady wrings out her soaked cloak.');
        await flush(80);
        const b = byText(cardAt(c, id), 'Retry with no timeout');
        const before = asked.length;
        b.click(); b.click();
        await flush(40);
        assert.equal(m.calls, 2, 'a double click asks once');
        assert.equal(asked.slice(before).includes(180000), false, 'no timer on this run');
        const live = cardAt(c, id);
        assert.deepEqual(btns(live), ['Cancel']);
        assert.match(live.querySelector('.worldscrawl_card_btn').title, /group auto-mode/, 'Cancel tooltip notes it may stop group auto-mode');
        assert.match(live.textContent, /^tracking… \(no timeout\)/);
        await flush(120); // far past the shortened timer: still waiting
        assert.equal(T.trackMark(c.chat[id]), 'tracking');
        m.releases[1](); await flush(60);
        assert.equal(stamps(c.chat[id], 'npc_appearance').length, 1, 'applied once');
        assert.equal(noRetry(c, id), true);
        undo(c);
    });
});
test('tracker, Cancel kills the request (stop signal, abort), goes back to failed with Retry with no timeout, and a late answer changes nothing', async () => {
    await timers({ 180000: 30 }, async () => {
        const { c } = boot({ retry: 'ask' });
        const m = model(c, ['hang', 'held', soaked()]);
        const id = await exchange(c, 'I wait by the fire.', 'The landlady wrings out her soaked cloak.');
        await flush(80);
        byText(cardAt(c, id), 'Retry with no timeout').click(); await flush(40);
        assert.equal(m.calls, 2);
        byText(cardAt(c, id), 'Cancel').click(); await flush(60);
        assert.equal(m.signals[1].aborted, true, 'the request was aborted');
        assert.deepEqual(m.emitted, ['generation_stopped'], 'SillyTavern was told to stop');
        assert.equal(T.trackMark(c.chat[id]), 'failed');
        const card = cardAt(c, id);
        assert.match(card.textContent, /^tracking failed: you cancelled the request\./);
        assert.deepEqual(btns(card), ['Retry with no timeout']);
        m.releases[1](); await flush(60);
        assert.deepEqual(stamps(c.chat[id]), [], 'the cancelled call\'s late answer applied nothing');
        assert.equal(T.trackMark(c.chat[id]), 'failed');
        byText(cardAt(c, id), 'Retry with no timeout').click(); await flush(60);
        assert.equal(m.calls, 3);
        assert.equal(stamps(c.chat[id], 'npc_appearance').length, 1);
        assert.equal(noRetry(c, id), true);
        undo(c);
    });
});
test('tracker, a stale Cancel (nothing running) does nothing', async () => {
    const { cancelCall } = await import('../../extension/dig.mjs');
    const { c } = boot();
    const m = model(c, ['throw']);
    const id = await exchange(c, 'I nod.', 'The landlady nods back.');
    await cancelCall(T.trackerKey(id, 0));
    assert.equal(T.trackMark(c.chat[id]), 'failed');
    assert.equal(m.emitted, undefined, 'no stop signal sent');
    undo(c);
});

test('Cancel of one in-flight call leaves another WorldScrawl call alive: no stop event, the other lands', async () => {
    const { c } = boot({ retry: 'ask', autoKeep: true });
    const released = {};
    const emitted = [];
    c.eventTypes = { GENERATION_STOPPED: 'generation_stopped' };
    c.eventSource = { on() {}, emit: async ev => { emitted.push(ev); } };
    c.generateRaw = async args => {
        const p = String(args?.prompt ?? '');
        if (isTrackerCall(args)) return new Promise(r => { released.tracker = () => r(JSON.stringify(soaked())); });
        if (/Remember this person/.test(p)) return new Promise(r => { released.remember = () => r('{"name":"Tessa","identity":{"role":"server","gist":"daughter of Hesk"},"appearance":{"gist":"auburn hair"}}'); });
        return '{}';
    };
    say(c, 'I wait.');
    const id = reply(c, 'The landlady wrings out her soaked cloak. Tessa watches from the kitchen.');
    globalThis.document = makeDoc(c.chat.map((_, i) => i));
    const trackP = onReplyForFlags(id);
    await scene.offerRemember(c.chat[id], 'Tessa');
    draw(c);
    await flush(60);
    assert.equal(rawCallCount(), 2, 'Remember and the tracker are both waiting');
    const cancelled = await scene.cancelRemember(id);
    assert.equal(cancelled, true);
    await flush(40);
    assert.deepEqual(emitted, [], 'no GENERATION_STOPPED: the other call is still in flight');
    assert.equal(c.chat[id].extra[scene.REMEMBER_KEY].proposal?.cancelled, true, 'Remember was cancelled');
    assert.equal(rawCallCount(), 1, 'only the tracker is still waiting');
    released.tracker();
    await trackP;
    await flush(40);
    assert.equal(stamps(c.chat[id], 'npc_appearance').length, 1, 'the tracker landed; it was not aborted');
    assert.deepEqual(emitted, []);
    released.remember?.(); // the cancelled Remember's late answer
    await flush(40);
    assert.equal(c.chat[id].extra[scene.REMEMBER_KEY].proposal?.got, undefined, 'the cancelled call\'s late answer was dropped');
    assert.equal(rawCallCount(), 0);
    c.eventTypes = {}; c.eventSource = { on() {} };
});
