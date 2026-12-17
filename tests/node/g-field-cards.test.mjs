// M2: one person card per person per target per message. 4-G (one card per body/outfit field, sibling rebase,
// one-field compose prompts, Looks rebuilt after the last sibling is decided) is deleted. Through the real handlers.
import './ststub.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { RIVERTON, TAVERN, clientDir, isTrackerCall, pickPc } from './helpers.mjs';
import { makeDoc } from './fakedom.mjs';
import { HESK_DRESSED, worldsWith } from './fixtures/hesk.v2.mjs';

globalThis.getComputedStyle = () => ({ getPropertyValue: () => '' });
const ext = await import('../../extension/index.js');
const D = await import('../../extension/discovery.mjs');
const { renderPatchCards } = await import('../../extension/waits.mjs');
const { exitsCache } = await import('../../extension/footer.mjs');
const CLK = await import('../../extension/clock.mjs');
const { rememberWorlds, loadCalendar } = CLK;
await loadCalendar();
const { onReplyForFlags, mergeFieldItems } = D;

const PROMPTS = JSON.parse(fs.readFileSync(new URL('../../plugin/prompts/default.json', import.meta.url), 'utf8'));
// Hesk with notes and an outfit note filled (her shipped file has neither).
const server = clientDir(worldsWith({ 'hesk.json': HESK_DRESSED }));
const NPC = 'worldscrawl_npc';
const LIGHT_SYS = /^You make a small edit to a person's appearance notes/;
const FULL_SYS = /^You rewrite a person's whole appearance as JSON/;

let n = 0;
/** A fresh Riverton chat at 17:00 in the common room (Hesk, "the landlady", at the bar). `tracker`: the tracker's
 *  answer (a function: built at call time). `compose(fields, base)`: the compose answer for the asked fields (default:
 *  each asked field's base with "[field changed]" added, which keeps the light-touch check happy). Every compose call is
 *  recorded as {system, prompt, fields}; Looks calls are counted. */
function boot({ tracker = null, compose = null } = {}) {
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
    const c = SillyTavern.getContext(), id = `g${++n}`;
    c.chatId = id; c.getCurrentChatId = () => id; c.characterId = 0;
    c.chatMetadata = { worldscrawl_enabled: true };
    c.saveChat = async () => {}; c.saveSettingsDebounced = () => {}; c.updateMessageBlock = () => {}; c.addOneMessage = () => {};
    c.setExtensionPrompt = () => {};
    c.registerFunctionTool = () => {}; c.unregisterFunctionTool = () => {};
    c.generate = async () => {};
    const calls = [], looks = [];
    c.generateRaw = async args => {
        const prompt = String(args?.prompt ?? ''), system = String(args?.systemPrompt ?? '');
        if (isTrackerCall(args)) { const a = typeof tracker === 'function' ? tracker() : tracker; return typeof a === 'string' ? a : JSON.stringify(a ?? { place: null, people: [], wait: null }); }
        if (/Looks line/.test(prompt)) { looks.push(prompt); return '{"looks":"a big woman with copper braids"}'; }
        const base = Object.fromEntries([...prompt.matchAll(/^- (body|outfit): (.*)$/gm)].map(m => [m[1], m[2]]));
        const fields = Object.keys(base);
        calls.push({ system, prompt, fields });
        const out = compose ? compose(fields, base, prompt) : Object.fromEntries(fields.map(f => [f, `${base[f]} [${f} changed]`]));
        return JSON.stringify(out);
    };
    globalThis.toastr = { info() {}, success() {}, warning() {}, error() {} };
    const s = ext.settings();
    delete s.trackerRetry; delete s.trackerRetryCount;
    Object.assign(s, { flagNpcs: true, flagTags: true, autoKeep: false, autoKeepWaits: true, moveMode: 'buttons' });
    c.chat = pickPc([{ is_user: false, mes: 'Evening in the common room. The landlady pours ale.', swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_world: { id: 'riverton', name: 'Riverton' }, worldscrawl_location: { pc: TAVERN } } }]);
    return { c, calls, looks };
}
const flush = (ms = 40) => new Promise(r => setTimeout(r, ms));
async function exchange(c, player, story) {
    c.chat.push({ is_user: true, mes: player, swipe_id: 0, extra: { worldscrawl_intent_checked: true } });
    c.chat.push({ is_user: false, mes: story, swipe_id: 0, swipes: [story], swipe_info: [{ extra: {} }], extra: {} });
    const id = c.chat.length - 1;
    globalThis.document = makeDoc(c.chat.map((_, i) => i));
    await onReplyForFlags(id); await flush();
    return id;
}
const owners = (m) => (m.extra?.[NPC] ?? []).filter(s => s.type === 'npc_appearance');
const ownerOf = (m, field) => owners(m).find(s => (s.candidate?.fields ?? s.committed?.fields) === field);
function draw(c) { const doc = makeDoc(c.chat.map((_, i) => i)); globalThis.document = doc; renderPatchCards(); return doc; }
const cardsOf = (doc, id) => [...(doc.querySelector(`.mes[mesid="${id}"]`)?.querySelectorAll('.worldscrawl_npcpending') ?? [])];
const cardFor = (doc, id, title) => cardsOf(doc, id).find(e => e.textContent.includes(title));
const btn = (el, t) => (el?.querySelectorAll('.worldscrawl_card_btn') ?? []).find(b => b.textContent === t);
const item = (h, fields, extra = {}) => ({ id: h, action: 'appearance', intent: 'soaked by the rain', fields, lasts: '', scope: 'light', why: 'one detail', ...extra });
/** Route tracker calls to a fixed answer; everything else to `gen`. */
function withTracker(gen, answer) {
    return async args => (isTrackerCall(args) ? JSON.stringify(answer) : gen(args));
}
async function heskHandle(c) { await exchange(c, 'I nod.', 'The landlady nods back.'); return (await import('../../extension/names.mjs')).handleOf('hesk'); }
const SOAK = 'The landlady comes in from the yard, soaked by the rain, her braids dripping.';


test('4-G is deleted: one leftover item that names Body and Outfit is one card, with no model call', async () => {
    const { c, calls, looks } = boot({});
    const H = await heskHandle(c);
    calls.length = 0; looks.length = 0;
    c.generateRaw = withTracker(c.generateRaw, { place: null, people: [item(H, 'body, outfit')], wait: null });
    const id = await exchange(c, 'I wait by the fire.', SOAK);
    const os = owners(c.chat[id]);
    assert.equal(os.length, 1, 'one card per person per target, not one per leftover field');
    assert.equal(os[0].candidate.op, 'add');
    assert.equal(os[0].candidate.target, 'appearance.notes');
    assert.equal(os[0].candidate.phase, 'review');
    assert.equal(calls.length, 0);
    assert.equal(looks.length, 0);
    const doc = draw(c);
    assert.equal(cardsOf(doc, id).length, 1);
});

test('two tracker items for two targets are two cards, each engine-composed', async () => {
    const { c, calls } = boot({});
    const H = await heskHandle(c);
    calls.length = 0;
    c.generateRaw = withTracker(c.generateRaw, { place: null, people: [
        { id: H, action: 'appearance', intent: 'braids dripping', fields: 'body' },
        { id: H, action: 'appearance', intent: 'soaked by the rain', fields: 'outfit' },
    ], wait: null });
    const id = await exchange(c, 'I wait by the fire.', SOAK);
    const os = owners(c.chat[id]);
    assert.equal(os.length, 2);
    assert.deepEqual(os.map(o => o.candidate.target).sort(), ['appearance.notes', 'outfit.note']);
    for (const o of os) assert.equal(o.candidate.phase, 'review');
    assert.equal(calls.length, 0);
    const doc = draw(c);
    assert.equal(cardsOf(doc, id).length, 2);
});

test('a no-op leftover is dropped: no card and one warning; a real add still lands', async () => {
    const { c, calls } = boot({});
    const H = await heskHandle(c);
    calls.length = 0;
    c.generateRaw = withTracker(c.generateRaw, { place: null, people: [
        { id: H, action: 'appearance', intent: 'looks' },
        { id: H, action: 'appearance', intent: 'soaked by the rain', fields: 'outfit' },
    ], wait: null });
    const id = await exchange(c, 'I wait by the fire.', SOAK);
    const os = owners(c.chat[id]);
    assert.equal(os.length, 1);
    assert.equal(os[0].candidate.target, 'outfit.note');
    assert.equal(calls.length, 0);
    assert.match(JSON.stringify(c.chat[id].extra?.worldscrawl_npcwarn ?? []), /appearance did not change/);
});

test('a full-scope leftover is one askFull; Looks is assembled after Approve, not a summary call', async () => {
    const { c, calls, looks } = boot({
        compose: () => ({ appearance: { gist: 'a furred gnoll', notes: 'a furred gnoll' }, outfit: { note: "Widow's black wool." } }),
    });
    const H = await heskHandle(c);
    calls.length = 0; looks.length = 0;
    c.generateRaw = withTracker(c.generateRaw, { place: null, people: [{ id: H, action: 'appearance', intent: 'turned into a gnoll', fields: 'body', scope: 'heavy', why: 'whole body' }], wait: null });
    const id = await exchange(c, 'A spell hits her.', 'The landlady is a gnoll.');
    const os = owners(c.chat[id]);
    assert.equal(os.length, 1);
    assert.equal(os[0].candidate.op, 'full');
    assert.equal(os[0].candidate.phase, 'review');
    assert.equal(calls.length, 1);
    assert.match(calls[0].system, FULL_SYS);
    const doc = draw(c);
    const card = cardsOf(doc, id)[0];
    assert.ok(card);
    btn(card, 'Approve')?.dispatchEvent({ type: 'click', detail: 1 });
    await flush(80);
    assert.equal(looks.length, 0, 'deleted: Looks is not rebuilt as a summary call after approve');
    assert.ok(owners(c.chat[id])[0].committed);
});

test('5A A4: alreadyEffect is gone; the same leftover item on a later message still makes a card', async () => {
    const { c, calls } = boot({});
    const H = await heskHandle(c);
    const soak = { place: null, people: [item(H, 'outfit')], wait: null };
    c.generateRaw = withTracker(c.generateRaw, soak);
    const first = await exchange(c, 'I wait.', SOAK);
    assert.equal(owners(c.chat[first]).length, 1);
    const second = await exchange(c, 'I wait again.', SOAK);
    assert.equal(owners(c.chat[second]).length, 1, 'a later message still gets its own card');
    assert.equal(calls.filter(x => x.system).length, 0);
});
