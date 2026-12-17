// R6 F3: the Remember answer's budget (1200 tokens) and its failure path, through the real handlers: a real world
// server behind the fetch shim, the real Remember card drawn with fakedom (offerRemember, renderPatchCards, card clicks
// through cardacts), and a fake model. A cut-off, unparseable, empty or failed answer never saves anyone: the card
// shows "Could not prepare the card." with Check again, and an Approve that waited for it is undone.
import './ststub.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { RIVERTON, TAVERN, copytree, tmpPath, clientDir, pickPc } from './helpers.mjs';
import { makeDoc } from './fakedom.mjs';

const ext = await import('../../extension/index.js');
const NPC = await import('../../extension/npc.mjs');
const scene = await import('../../extension/scene.mjs');
const { renderPatchCards } = await import('../../extension/waits.mjs');
const { callNotes } = await import('../../extension/calllog.mjs');
const { decisionOf } = await import('../../extension/notices.mjs');
const { exitsCache } = await import('../../extension/footer.mjs');
const { rememberWorlds, loadCalendar } = await import('../../extension/clock.mjs');
await loadCalendar();
const { NPC_KEY } = NPC;

const PROMPTS = JSON.parse(fs.readFileSync(new URL('../../plugin/prompts/default.json', import.meta.url), 'utf8'));
const BAR = TAVERN;
const flush = (ms = 30) => new Promise(r => setTimeout(r, ms));
let server = null;
const toasts = [];
function boot() {
    exitsCache.clear();
    if (!server) { const d = tmpPath(); copytree(path.dirname(RIVERTON), d); server = clientDir(d); }
    globalThis.BroadcastChannel = undefined;
    globalThis.document = { querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, createElement: () => ({ style: {}, append() {}, appendChild() {} }), body: {}, documentElement: {} };
    globalThis.fetch = async (url, opts = {}) => {
        const u = new URL(String(url), 'http://local');
        const r = server.request(opts.method || 'GET', u.pathname.replace(/^\/api\/plugins\/worldscrawl/, '') + u.search, { json: opts.body ? JSON.parse(opts.body) : undefined });
        return { ok: r.status_code < 400, status: r.status_code, headers: { get: k => r.headers.get(k) }, json: async () => r.json() };
    };
    toasts.length = 0;
    globalThis.toastr = { info: t => toasts.push(['info', t]), success: t => toasts.push(['success', t]), warning: t => toasts.push(['warning', t]), error: t => toasts.push(['error', t]) };
    ext.setPrompts(PROMPTS);
    const worlds = server.get('/worlds').json();
    for (const w of worlds.worlds) w.start_date = { ...w.start_date, time: '10:00' };
    rememberWorlds(worlds);
    const c = SillyTavern.getContext();
    c.chatId = 'r6rem'; c.getCurrentChatId = () => 'r6rem';
    c.chatMetadata = { worldscrawl_enabled: true };
    c.saveChat = async () => {}; c.saveSettingsDebounced = () => {}; c.updateMessageBlock = () => {};
    c.setExtensionPrompt = () => {};
    c.registerFunctionTool = () => {}; c.unregisterFunctionTool = () => {};
    Object.assign(ext.settings(), { flagNpcs: true, flagTags: true, autoKeep: false });
    c.chat = pickPc([{ is_user: false, mes: 'The common room is quiet.', swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_world: { id: 'riverton', name: 'Riverton' }, worldscrawl_location: { pc: BAR } } }]);
    return c;
}
const reply = (c, text) => { const m = { is_user: false, mes: text, swipe_id: 0, swipes: [text], swipe_info: [{ extra: {} }], extra: {} }; c.chat.push(m); return m; };
const btns = root => root.querySelectorAll('.worldscrawl_card_btn').map(b => b.textContent);
const byText = (root, t) => root.querySelectorAll('.worldscrawl_card_btn').find(b => b.textContent === t);
function draw(ids) { const doc = makeDoc(ids); globalThis.document = doc; renderPatchCards(); return doc; }
const remEl = doc => doc.querySelector('.worldscrawl_remembercard');
const stampsOf = (m, type) => (m.extra?.[NPC_KEY] ?? []).filter(s => s.type === type);
const isRemember = p => /Remember this person/.test(p);
const MAREN = { name: 'Maren', identity: { gist: 'A knife-grinder who works for Hesk.' }, personality: { manner: 'Brisk.', speech: 'Clipped.' }, appearance: { gist: 'wiry woman with a whetstone' }, facts: [], unconfirmed: [] };
const FULL = JSON.stringify(MAREN);
/** The answers that are not a usable person: cut off by the budget, not JSON, empty, and a model error. */
const BAD = { 'cut off': FULL.slice(0, 70), 'not JSON': 'Maren is a knife-grinder.', empty: '', 'model error': new Error('the server is down') };
const gateOf = () => { let release; const promise = new Promise(r => { release = r; }); return { promise, release }; };
/** The fake model: `remember(n)` answers the nth Remember call (an Error is thrown); a gate holds Remember answers back. */
function fakeModel(c, { remember = () => FULL, gate = null } = {}) {
    const calls = { remember: [], other: [] };
    c.generateRaw = async args => {
        const p = String(args?.prompt ?? '');
        if (isRemember(p)) {
            calls.remember.push(args);
            if (gate) await gate.promise;
            const a = remember(calls.remember.length);
            if (a instanceof Error) throw a;
            return a;
        }
        calls.other.push(args);
        if (/^Choose a daily pattern for /.test(p)) return JSON.stringify({ pattern: 'day shift', job: BAR, job_activity: 'grinding knives', home: null, favorites: [] });
        return '{"place": null, "people": [], "wait": null}';
    };
    return calls;
}
async function rememberCard(opts = {}) {
    const c = boot();
    const calls = fakeModel(c, opts);
    reply(c, 'Maren, the knife-grinder, works the wheel by the fire.');
    await scene.offerRemember(c.chat[1], 'Maren');
    const doc = draw([0, 1]);
    await flush(80);
    return { c, calls, doc, card: () => c.chat[1].extra[scene.REMEMBER_KEY] };
}
const failedCard = (el, why) => {
    assert.equal(el.dataset.state, 'failed', why);
    assert.match(el.textContent, /Could not prepare the card\./, why);
    assert.deepEqual(btns(el), ['Check again', 'Discard'], `${why}: no Approve on a failed card`);
};

test('R6 F3: the Remember question (the prefetch and Check again) may answer up to 1200 tokens', async () => {
    const { calls, doc } = await rememberCard({ remember: n => (n === 1 ? FULL : FULL) });
    assert.equal(remEl(doc).dataset.state, 'review');
    byText(remEl(doc), 'Check again').click();
    await flush(80);
    assert.equal(calls.remember.length, 2);
    assert.deepEqual(calls.remember.map(a => a.responseLength), [1200, 1200]);
});

for (const [what, bad] of Object.entries(BAD)) {
    test(`R6 F3: a Remember answer that is ${what} shows on the card as failed (both tries), saves nobody, and Check again recovers`, async () => {
        const { c, calls, doc, card } = await rememberCard({ remember: n => (n <= 2 ? bad : FULL) });
        assert.equal(calls.remember.length, 2, 'two tries');
        failedCard(remEl(doc), what);
        assert.equal(card().proposal.failed, true); assert.equal(card().proposal.name, 'Maren'); assert.ok(card().proposal.reason, 'the failure keeps its reason');
        assert.ok(callNotes(c.chat[1]).some(n => /remember/.test(n.kind) && n.status === 'failed'), 'the call note says failed');
        assert.equal(stampsOf(c.chat[1], 'npc_create').length, 0);
        byText(remEl(doc), 'Check again').click();
        await flush(80);
        assert.equal(remEl(doc).dataset.state, 'review');
        byText(remEl(doc), 'Approve').click();
        await flush(80);
        assert.equal(card().status, 'kept');
        assert.equal(stampsOf(c.chat[1], 'npc_create').length, 1);
    });
}

test('R6 F3: Approve clicked while the answer is on its way, and the answer fails: nothing is saved, the card shows the failure, the Approve is undone', async () => {
    const gate = gateOf();
    const { c, calls, doc, card } = await rememberCard({ gate, remember: n => (n <= 2 ? BAD['cut off'] : FULL) });
    byText(remEl(doc), 'Approve').click();
    await flush(40);
    assert.match(remEl(doc).textContent, /Saving…/);
    gate.release();
    await flush(120);
    assert.equal(calls.remember.length, 2, 'Approve waited for the call in flight and asked no third time');
    assert.equal(stampsOf(c.chat[1], 'npc_create').length, 0, 'no stand-in person');
    assert.ok(!(scene.castPack()?.npcs ?? []).some(n => /Maren/.test(n.name ?? '')), 'Maren is not in the cast');
    assert.equal(card().status, 'review', 'the card is still open');
    assert.equal(decisionOf(c.chat[1], card().nid) ?? null, null, 'the Approve decision is undone');
    // The live card (no manual redraw): keepRememberNow's own redraw takes it out of Saving… into failed.
    failedCard(remEl(doc), 'the live card after a failed Approve');
    assert.doesNotMatch(remEl(doc).textContent, /Saving…/);
    const el = remEl(draw([0, 1]));
    failedCard(el, 'after a failed Approve, drawn again');
    assert.ok(toasts.some(([k, t]) => k === 'warning' && t === "WorldScrawl: could not prepare Maren's card, so nothing was saved. Use the retry button on the card."), JSON.stringify(toasts));
    assert.ok(!toasts.some(([k]) => k === 'success'), 'no "remembered" toast');
    // Check again, then Approve: saved for real.
    byText(el, 'Check again').click();
    await flush(80);
    byText(remEl(globalThis.document), 'Approve').click();
    await flush(80);
    assert.equal(card().status, 'kept');
    assert.equal(stampsOf(c.chat[1], 'npc_create').length, 1);
});

test('R6 F3: Approve with no card drawn (keepRemember asks itself) and a failed answer saves nobody and leaves the card failed', async () => {
    const c = boot();
    const calls = fakeModel(c, { remember: () => BAD['model error'] });
    reply(c, 'Maren, the knife-grinder, works the wheel by the fire.');
    await scene.offerRemember(c.chat[1], 'Maren');
    await scene.keepRemember(1);
    assert.equal(calls.remember.length, 2);
    const card = c.chat[1].extra[scene.REMEMBER_KEY];
    assert.equal(card.status, 'review');
    assert.equal(card.proposal.failed, true); assert.equal(card.proposal.name, 'Maren'); assert.ok(card.proposal.reason, 'the failure keeps its reason');
    assert.equal(stampsOf(c.chat[1], 'npc_create').length, 0);
    failedCard(remEl(draw([0, 1])), 'no card drawn');
});

// ---- R8: a failed Remember call's Activity note says why (the toast stays as it is).
const { messageActivity } = await import('../../extension/activity.mjs');
const failedReasons = c => callNotes(c.chat[1]).filter(n => /^remember/.test(n.kind) && n.status === 'failed').map(n => n.reason);
const CAUSES = {
    'cut off': /^no usable person: cut off \(the reply stopped before its JSON closed\) — answer began "\{"name":"Maren"/,
    'not JSON': /^no usable person: not JSON \("Maren is a knife-grinder\."\)$/,
    empty: /^no usable person: empty answer$/,
    'model error': /^no usable person: the call failed \(the server is down\)$/,
};
for (const [what, bad] of Object.entries(BAD)) {
    test(`R8: a Remember answer that is ${what}: the call note and the Activity log say so`, async () => {
        const { c } = await rememberCard({ remember: () => bad });
        const reasons = failedReasons(c);
        assert.ok(reasons.length, 'a failed note');
        for (const r of reasons) assert.match(r, CAUSES[what]);
        const act = messageActivity(c.chat[1], 1).filter(e => e.kind === 'call' && /^remember/.test(e.label) && e.status === 'failed');
        assert.ok(act.length && act.every(e => CAUSES[what].test(e.reason)), JSON.stringify(act));
    });
}
test('R8: a Remember answer that is JSON without a name and a line says so', async () => {
    const { c } = await rememberCard({ remember: () => JSON.stringify({ name: 'Maren', personality: {} }) });
    assert.deepEqual(failedReasons(c), ['no usable person: no name or no identity.gist in the JSON — answer began "{"name":"Maren","personality":{}}"']);
});
test('R8: a Remember call that times out says so (the 180 s Remember timer, shortened)', async () => {
    const real = globalThis.setTimeout;
    globalThis.setTimeout = (fn, ms, ...a) => real(fn, ms === 180000 ? 5 : ms, ...a);
    try {
        const { c, calls } = await rememberCard({ remember: () => new Promise(() => {}) });
        assert.equal(calls.remember.length, 1, 'one call: no second try after a timeout');
        assert.deepEqual(failedReasons(c), ["no usable person: the model didn't answer within 3 minutes (timed out)"]);
    } finally { globalThis.setTimeout = real; }
});
test('R8: the Model call timeout setting is what Remember waits: 45 s asked for, never the 180 s default', async () => {
    const real = globalThis.setTimeout, asked = [];
    globalThis.setTimeout = (fn, ms, ...a) => { asked.push(ms); return real(fn, ms === 45000 ? 5 : ms, ...a); };
    try {
        ext.settings().callTimeoutSeconds = 45;
        const { c, calls } = await rememberCard({ remember: () => new Promise(() => {}) });
        assert.equal(calls.remember.length, 1);
        assert.ok(asked.includes(45000), 'a 45 s timer');
        assert.equal(asked.includes(180000), false, 'not the default');
        assert.deepEqual(failedReasons(c), ["no usable person: the model didn't answer within 45 seconds (timed out)"]);
    } finally { globalThis.setTimeout = real; delete ext.settings().callTimeoutSeconds; }
});
test('R8: Approve on a failed answer keeps the toast as it was, and the note names the cause', async () => {
    const c = boot();
    fakeModel(c, { remember: () => BAD.empty });
    reply(c, 'Maren, the knife-grinder, works the wheel by the fire.');
    await scene.offerRemember(c.chat[1], 'Maren');
    await scene.keepRemember(1);
    assert.ok(toasts.some(([k, t]) => k === 'warning' && t === "WorldScrawl: could not prepare Maren's card, so nothing was saved. Use the retry button on the card."), JSON.stringify(toasts));
    assert.deepEqual(failedReasons(c), ['no usable person: empty answer']);
});

// ---- R9: Remember's own 180 s timeout, no automatic retry after a timeout, the failure says why, Retry with no timeout and
// Cancel. The exact fenced answer a slow local model gave for Tessa (fixtures/tessa-remember.txt). The 60 s and 180 s timers
// are shortened to 60 ms and 180 ms; an answer after 100 ms is "after 60 s but inside 180 s", one after 300 ms is "after 180 s".
const TESSA = fs.readFileSync(new URL('./fixtures/tessa-remember.txt', import.meta.url), 'utf8');
const realTimeout = globalThis.setTimeout;
const sleep = ms => new Promise(r => realTimeout(r, ms));
async function shortTimers(fn) {
    globalThis.setTimeout = (f, ms, ...a) => realTimeout(f, ms === 180000 ? 180 : ms === 60000 ? 60 : ms, ...a);
    try { return await fn(); } finally { globalThis.setTimeout = realTimeout; }
}
/** A model whose Remember answers are `answers[n]`: a delay then the text, or 'hang' (never), or 'held' (until release()). */
function slowModel(c, answers) {
    const m = { calls: [], signals: [], releases: [] };
    c.generateRaw = async args => {
        const p = String(args?.prompt ?? '');
        if (!isRemember(p)) return /^Choose a daily pattern for /.test(p) ? JSON.stringify({ pattern: 'passing through', job: null, job_activity: null, home: null, favorites: [] }) : '{"place": null, "people": [], "wait": null}';
        const n = m.calls.length; m.calls.push(args); m.signals.push(args.signal);
        const a = answers[Math.min(n, answers.length - 1)];
        if (a === 'hang') return new Promise(() => {});
        if (a === 'held') return new Promise(r => { m.releases[n] = () => r(TESSA); });
        await sleep(a);
        return TESSA;
    };
    return m;
}
async function tessaCard(answers, then) {
    return shortTimers(async () => {
        const c = boot(), m = slowModel(c, answers);
        const emitted = [];
        c.eventTypes = { GENERATION_STOPPED: 'generation_stopped' };
        c.eventSource = { on() {}, emit: async ev => { emitted.push(ev); } };
        try {
            reply(c, '"Delightful." Frankie will [remember] Tessa.');
            await scene.offerRemember(c.chat[1], 'Tessa');
            const doc = draw([0, 1]);
            return await then({ c, m, doc, emitted, card: () => c.chat[1].extra[scene.REMEMBER_KEY], redraw: () => remEl(draw([0, 1])) });
        } finally { c.eventTypes = {}; c.eventSource = { on() {} }; }
    });
}

test('R9: the exact Tessa answer arriving after the old 60 s timer but inside 180 s: one call, a review card, Approve keeps her', async () => {
    await tessaCard([100], async ({ c, m, doc, card }) => {
        await flush(250);
        assert.equal(m.calls.length, 1, 'one call');
        assert.equal(remEl(doc).dataset.state, 'review');
        assert.match(remEl(doc).textContent, /New person: Tessa — daughter of Hesk/);
        assert.equal(card().proposal.got.name, 'Tessa');
        byText(remEl(doc), 'Approve').click();
        await flush(150);
        assert.equal(card().status, 'kept');
        assert.equal(stampsOf(c.chat[1], 'npc_create').length, 1);
        assert.equal(stampsOf(c.chat[1], 'npc_create')[0].record.name, 'Tessa');
        assert.equal(stampsOf(c.chat[1], 'npc_create')[0].v, 2);
        assert.equal(stampsOf(c.chat[1], 'npc_create')[0].knownBy, 'pc', 'P1b-2: the writer stamps who made them up: V');
        assert.deepEqual(failedReasons(c), [], 'no failed note');
    });
});

test('R9: no answer within 180 s: one call only (no automatic retry), the card says the model timed out, and offers Retry with no timeout', async () => {
    await tessaCard(['hang'], async ({ c, m, doc, card }) => {
        await flush(400);
        assert.equal(m.calls.length, 1, 'exactly one call: a retry would only queue behind the first');
        failedCardWith(remEl(doc), ['Retry with no timeout', 'Discard']);
        assert.match(remEl(doc).textContent, /Could not prepare the card\. The model didn't answer within 3 minutes \(timed out\)\./);
        assert.equal(card().proposal.timedOut, true);
        assert.deepEqual(failedReasons(c), ["no usable person: the model didn't answer within 3 minutes (timed out)"]);
        assert.equal(m.calls[0].responseLength, 1200);
    });
});

test('R9: Retry with no timeout waits past 180 s and succeeds late; it turns into Cancel while it runs; a double click asks once', async () => {
    await tessaCard(['hang', 300], async ({ c, m, doc, card, redraw }) => {
        await flush(400);
        const b = byText(remEl(doc), 'Retry with no timeout');
        b.click(); b.click();
        await flush(30);
        const live = redraw();
        assert.equal(live.dataset.state, 'working');
        assert.deepEqual(btns(live), ['Cancel', 'Approve', 'Discard'], 'the retry button became Cancel');
        assert.equal(m.calls.length, 2, 'the double click asked once');
        assert.equal(scene.retryRemember(1), null, 'asking again while a call is running asks nothing');
        await flush(500); // past the 180 ms (= 180 s) timer: still waiting, then the late answer lands
        assert.equal(m.calls.length, 2);
        const done = redraw();
        assert.equal(done.dataset.state, 'review', 'the late answer made the card');
        assert.equal(card().proposal.got.name, 'Tessa');
        assert.equal(card().noTimeout, undefined);
        byText(done, 'Approve').click();
        await flush(150);
        assert.equal(card().status, 'kept');
        assert.equal(stampsOf(c.chat[1], 'npc_create').length, 1);
    });
});

test('R9: Cancel aborts the request (its signal and the stop event), the card returns to failed with Retry, and the late answer is ignored', async () => {
    await tessaCard(['hang', 'held'], async ({ c, m, doc, card, emitted, redraw }) => {
        await flush(400);
        byText(remEl(doc), 'Retry with no timeout').click();
        await flush(30);
        assert.equal(m.signals[1]?.aborted, false, 'the call carries a signal');
        const cancel = byText(redraw(), 'Cancel');
        cancel.click(); cancel.click();
        await flush(60);
        assert.equal(m.signals[1].aborted, true, 'the signal was aborted');
        assert.deepEqual(emitted, ['generation_stopped'], 'SillyTavern was told to stop the one request, once');
        const el = redraw();
        failedCardWith(el, ['Retry with no timeout', 'Discard']);
        assert.match(el.textContent, /You cancelled the request\./);
        assert.equal(card().proposal.cancelled, true);
        assert.equal(m.calls.length, 2);
        // The model answers anyway, late: nothing changes.
        m.releases[1]();
        await flush(80);
        assert.equal(card().proposal.got, undefined, 'the late answer was dropped');
        assert.equal(remEl(draw([0, 1])).dataset.state, 'failed');
        assert.equal(stampsOf(c.chat[1], 'npc_create').length, 0);
        // Retry once more: it works (a third call).
        byText(remEl(globalThis.document), 'Retry with no timeout').click();
        await flush(30);
        m.releases[2]?.();
        await flush(80);
        assert.equal(m.calls.length, 3);
        assert.equal(remEl(draw([0, 1])).dataset.state, 'review');
    });
});

test('R9: a Cancel pressed when nothing is running does nothing', async () => {
    const { cancelCall, isOwnStop } = await import('../../extension/dig.mjs');
    assert.equal(await cancelCall('remember:nothing'), false);
    assert.equal(isOwnStop(), false);
});

test('R9: an error thrown before the model is asked leaves a visible note, a console line and a reason on the card', async () => {
    const c = boot();
    const calls = fakeModel(c);
    ext.setPrompts({ prompts: PROMPTS.prompts.filter(e => e.id !== 'npc.remember') }); // the prompt piece is gone: the prompt cannot be built
    const warns = [], realWarn = console.warn;
    console.warn = (...a) => { warns.push(a.map(String).join(' ')); };
    try {
        reply(c, 'Maren, the knife-grinder, works the wheel by the fire.');
        await scene.offerRemember(c.chat[1], 'Maren');
        const doc = draw([0, 1]);
        await flush(80);
        assert.equal(calls.remember.length, 0, 'the model was never asked');
        failedCard(remEl(doc), 'a thrown error');
        assert.match(remEl(doc).textContent, /Could not prepare the card\. Error: WorldScrawl prompt "npc\.remember" is missing\./);
        assert.deepEqual(failedReasons(c), ['error: WorldScrawl prompt "npc.remember" is missing']);
        assert.ok(warns.some(w => /\[WorldScrawl\] remember/.test(w) && /npc\.remember/.test(w)), warns.join('\n'));
        const act = messageActivity(c.chat[1], 1).filter(e => e.kind === 'call' && /^remember/.test(e.label) && e.status === 'failed');
        assert.equal(act.length, 1);
        // A plain failure (not a timeout) keeps the ordinary Check again.
        assert.deepEqual(btns(remEl(doc)), ['Check again', 'Discard']);
    } finally { console.warn = realWarn; }
});
function failedCardWith(el, buttons) {
    assert.equal(el.dataset.state, 'failed');
    assert.deepEqual(btns(el), buttons);
}
