// Light touch / full rewrite on place (map) change proposals, through the production paths: real tracker JSON ->
// readTrackerAnswer/readPlace -> applyTrackerResult -> flagMessage -> analyzeFlag (stubbed model, the real map server
// in-process) -> the review card's buttons.
import './ststub.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { clientDir, RIVERTON, TAVERN, YARD } from './helpers.mjs';
import { makeDoc } from './fakedom.mjs';

const ext = await import('../../extension/index.js');
const { renderPatchCards } = await import('../../extension/waits.mjs');
const { applyTrackerResult, flagMessage } = await import('../../extension/discovery.mjs');
const { readTrackerAnswer, readPlace } = await import('../../extension/tracker.mjs');
const { analyzeFlag, swapRewrite } = await import('../../extension/carriers.mjs');
const { callNotes } = await import('../../extension/calllog.mjs');
const textLib = await import('../../plugin/shared/text.mjs');
const rr = await import('../../extension/arearewrite.mjs');
const patchesExt = await import('../../extension/patches.mjs');
patchesExt.useDiffLib(await import('../../plugin/ui/diffview.mjs'));
patchesExt.useFormLib(await import('../../plugin/ui/patchform.mjs'));
const { rememberWorlds, loadCalendar } = await import('../../extension/clock.mjs');
await loadCalendar();

const PROMPTS = JSON.parse(fs.readFileSync(new URL('../../plugin/prompts/default.json', import.meta.url), 'utf8'));
const FLAG = 'worldscrawl_flag';
const server = clientDir(path.dirname(RIVERTON));
const COMMON_WAS = 'A low-beamed common room smelling of woodsmoke and spilled ale. A long oak bar runs along one wall, a fire crackles in a stone hearth, and a creaking staircase climbs to the rooms above.';
const flush = (ms = 20) => new Promise(r => setTimeout(r, ms));

globalThis.fetch = async (url, opts = {}) => {
    const u = new URL(String(url), 'http://local');
    const route = u.pathname.replace(/^\/api\/plugins\/worldscrawl/, '') + u.search;
    const json = opts.body ? JSON.parse(opts.body) : undefined;
    const r = server.request(opts.method || 'GET', route, { json });
    return { ok: r.status_code < 400, status: r.status_code, headers: { get: k => r.headers.get(k) }, json: async () => r.json() };
};

/** A stubbed model: answers by which question it was asked. Records every prompt. */
function model(answers) {
    const calls = [];
    const c = SillyTavern.getContext();
    c.generateRaw = async args => {
        const p = String(args?.prompt ?? ''), sys = String(args?.systemPrompt ?? '');
        calls.push({ prompt: p, sys });
        const kind = /Which places did the story change/.test(p) ? 'rooms' : /Write the patch JSON/.test(p) ? 'patch' : /Write the ops JSON/.test(p) ? 'rewrite' : 'other';
        const a = answers[kind];
        return typeof a === 'function' ? a(p, sys) : a ?? '{}';
    };
    return calls;
}
function boot() {
    ext.setPrompts(PROMPTS);
    rememberWorlds({ default: 'riverton', worlds: [{ id: 'riverton', name: 'Riverton', cast: [] }] });
    const c = SillyTavern.getContext();
    c.chatId = 'area1'; c.getCurrentChatId = () => 'area1';
    c.chatMetadata = { worldscrawl_enabled: true };
    c.saveChat = async () => {}; c.saveSettingsDebounced = () => {}; c.updateMessageBlock = () => {}; c.setExtensionPrompt = () => {};
    ext.settings().flagTags = true; ext.settings().flagNpcs = true; ext.settings().autoKeep = false;
    c.chat = [
        { is_user: true, mes: 'I kick the stool over.', swipe_id: 0, extra: { worldscrawl_npc: [{ v: 2, type: 'ws_control', control: 'pc', swipe: null }], worldscrawl_move: { to: TAVERN } } },
        { is_user: false, mes: 'The stool splinters the floorboards near the bar.', swipe_id: 0, swipe_info: [{ extra: {} }], extra: {} },
    ];
    return c;
}
async function settled(id = 1) {
    for (let i = 0; i < 100; i++) { const f = SillyTavern.getContext().chat[id]?.extra?.[FLAG]; if (f && f.status !== 'working') return f; await flush(10); }
    throw new Error('the flag never settled');
}
const btns = root => root.querySelectorAll('.worldscrawl_card_btn').map(b => b.textContent);
const byText = (root, t) => root.querySelectorAll('.worldscrawl_card_btn').find(b => b.textContent === t);
function draw() { const doc = makeDoc([0, 1]); globalThis.document = doc; renderPatchCards(); return doc; }

const BOARDS = 'A low-beamed common room smelling of woodsmoke and spilled ale. A long oak bar runs along one wall, splintered floorboards lie near a knocked-over stool, a fire crackles in a stone hearth, and a creaking staircase climbs to the rooms above.';
const PALACE = 'A gilded throne hall under a painted ceiling. An old oak bar rail shows under the gold leaf, and a marble stair sweeps up to the galleries.';
const YARD_EXIT = 'A gilded archway into the courtyard.';
const ops = list => JSON.stringify({ ops: list });
const descOp = (text, extra = {}) => ({ op: 'set_description', loc: TAVERN, text, ...extra });
const blockBack = { op: 'block_exit', loc: TAVERN, direction: 'back', lasts: '1h' };
const tracker = place => readTrackerAnswer(JSON.stringify({ place: { changed: true, kind: 'change', ...place }, people: [], wait: null }));
const flagOf = () => SillyTavern.getContext().chat[1].extra[FLAG];
async function proposed(place, patch, more = {}) {
    const c = boot();
    const calls = model({ rooms: `{"rooms":["${TAVERN}"]}`, patch, ...more });
    await applyTrackerResult(1, tracker(place));
    const f = await settled();
    assert.equal(f.status, 'review', f.error);
    return { c, calls, f };
}
const sentences = t => t.split(/(?<=\.)\s+/);

test('tracker rewrite/why: readPlace keeps them, the flag and proposal carry them, the patch prompt follows, the card shows them', async () => {
    const given = { changed: true, kind: 'change', note: 'boards', rewrite: 'Full', why: 'remade' };
    assert.deepEqual(readPlace(given), { changed: true, kind: 'change', note: 'boards', rewrite: 'full', why: 'remade', raw: given });
    assert.equal(readPlace({ changed: true, note: 'boards', why: 'no pick given' }).why, undefined, 'a reason without a pick is dropped');
    assert.equal(readTrackerAnswer('{"changes":[{"type":"place","note":"boards","rewrite":"light","why":"one spot"}]}').place.rewrite, 'light', 'the changes[] form too');
    const { calls, f } = await proposed({ note: 'the stool splintered the floorboards', rewrite: 'light', why: 'only the floor' }, ops([descOp(BOARDS), blockBack]));
    assert.equal(f.rewrite, 'light'); assert.equal(f.why, 'only the floor'); assert.equal(f.proposal.rewrite, 'light');
    const patchQ = calls.find(x => /Write the patch JSON/.test(x.prompt)).prompt;
    assert.match(patchQ, /How much to rewrite: light touch\. In each existing description, note or exit text you change, change only what the note names/);
    assert.match(patchQ, /Prefer one set_description with the whole edited text over append_description/);
    const doc = draw();
    assert.equal(doc.querySelector('.worldscrawl_scope').textContent, 'Light touch: only the floor');
    assert.deepEqual(btns(doc.querySelector('.worldscrawl_flagreview')), ['Check again', 'Edit', 'Make it a full rewrite', 'Approve', 'Discard']);

    const full = await proposed({ note: 'the inn became a palace', rewrite: 'full', why: 'the whole room is remade' }, ops([descOp(PALACE)]));
    assert.equal(full.f.rewrite, 'full');
    assert.match(full.calls.find(x => /Write the patch JSON/.test(x.prompt)).prompt, /How much to rewrite: full rewrite\. The change remakes the place/);
    const doc2 = draw();
    assert.equal(doc2.querySelector('.worldscrawl_scope').textContent, 'Full rewrite: the whole room is remade');
    assert.ok(byText(doc2, 'Make it a light touch'));
});

test('no pick from the tracker says "not judged"; a flag the player raised is a plain light touch; a discovery has none', async () => {
    const { f } = await proposed({ note: 'boards', why: 'invented?' }, ops([descOp(BOARDS)]));
    assert.equal(f.rewrite, 'light'); assert.equal(f.why, 'not judged, so the default');
    assert.equal(draw().querySelector('.worldscrawl_scope').textContent, 'Light touch: not judged, so the default');

    const c = boot();
    model({ rooms: `{"rooms":["${TAVERN}"]}`, patch: ops([descOp(BOARDS)]) });
    await flagMessage(1, { note: 'the floor splintered', source: 'command' });
    const g = await settled();
    assert.equal(g.rewrite, 'light'); assert.equal(g.why, undefined);
    assert.equal(draw().querySelector('.worldscrawl_scope').textContent, 'Light touch');

    boot();
    model({ other: '{}' });
    await flagMessage(1, { note: 'the trapdoor', kind: 'discover', source: 'command' });
    assert.equal(flagOf().rewrite, undefined, 'discoveries make new rooms: no rewrite');
});

test('an unclear pick: a why that leads with the word gives it (word taken out), else not judged; the raw place object stays on the flag', async () => {
    const cases = [
        { place: { note: 'the inn burned', rewrite: 'medium', why: 'full: the inn burned to its beams' }, rewrite: 'full', label: 'Full rewrite: the inn burned to its beams', patch: /How much to rewrite: full rewrite/ },
        { place: { note: 'a scorched wall', rewrite: 'yes', why: 'Light touch - one wall scorched' }, rewrite: 'light', label: 'Light touch: one wall scorched', patch: /How much to rewrite: light touch/ },
        { place: { note: 'a flood', why: 'heavy, the cellar is under water' }, rewrite: 'full', label: 'Full rewrite: the cellar is under water', patch: /How much to rewrite: full rewrite/ },
        { place: { note: 'the boards', rewrite: 'medium', why: 'some of it' }, rewrite: 'light', label: 'Light touch: not judged, so the default', patch: /How much to rewrite: light touch/ },
        { place: { note: 'the boards', rewrite: 'full', why: 'Full' }, rewrite: 'full', label: 'Full rewrite', patch: /How much to rewrite: full rewrite/ },
        { place: { note: 'the boards', rewrite: 'light', why: 'full: the whole floor' }, rewrite: 'light', label: 'Light touch: full: the whole floor', patch: /How much to rewrite: light touch/ }, // a clear rewrite wins; the why that disagrees stays as given
    ];
    for (const k of cases) {
        const { calls, f } = await proposed(k.place, ops([descOp(BOARDS)]));
        assert.equal(f.rewrite, k.rewrite, k.place.why);
        assert.deepEqual(f.trackerPlace, { changed: true, kind: 'change', ...k.place }, 'the tracker\'s place object as given');
        assert.match(calls.find(x => /Write the patch JSON/.test(x.prompt)).prompt, k.patch);
        assert.equal(draw().querySelector('.worldscrawl_scope').textContent, k.label);
    }
    // Only the tracker's flags carry it.
    boot();
    model({ rooms: `{"rooms":["${TAVERN}"]}`, patch: ops([descOp(BOARDS)]) });
    await flagMessage(1, { note: 'the floor splintered', source: 'command', raw: { rewrite: 'x' } });
    assert.equal((await settled()).trackerPlace, undefined);
});

test('a light swap rewrites only the listed text: sentences the note does not name stay, every other edit and lasts stay', async () => {
    const { calls, f } = await proposed({ note: 'the stool splintered the floorboards', rewrite: 'full', why: 'judged big' }, ops([descOp(PALACE), blockBack]));
    const before = structuredClone(f.proposal.ops), rooms = Object.keys(f.proposal.after).sort();
    assert.ok(calls.some(x => /How much to rewrite: full rewrite/.test(x.prompt)));
    const calls2 = model({ rewrite: ops([descOp(BOARDS)]) }); // the stub's light answer: one clause added, the rest as written
    byText(draw(), 'Make it a light touch').click();
    await flush(60);
    assert.equal(calls2.length, 1, 'one call, and not the which-rooms or patch steps');
    assert.match(calls2[0].prompt, /1\. the description of Common Room \(riverton:drowned_rat\/common_room\)\. Answer with \{"op":"set_description"/);
    assert.ok(calls2[0].prompt.includes(`Before the change: ${COMMON_WAS}`));
    assert.ok(!calls2[0].prompt.includes('As proposed now') && !calls2[0].prompt.includes(PALACE), 'the switch never shows the proposal it replaces (the model would echo it)');
    assert.match(calls2[0].prompt, /The texts this change rewrites, as they were before the change:/);
    assert.match(calls2[0].prompt, /How much to rewrite: light touch/);
    assert.match(calls2[0].sys, /Never add other ops, never change an address, an exit name or how long anything lasts/);
    assert.match(calls2[0].sys, /about the place, not the characters/, 'the description rule and "not the characters" still apply');
    const g = flagOf();
    assert.equal(g.status, 'review');
    assert.equal(g.rewrite, 'light'); assert.equal(g.why, 'set by you');
    assert.equal(g.proposal.ops.length, 2);
    assert.deepEqual(g.proposal.ops[1], before[1], 'the blocked exit and its 1h are untouched');
    const was = sentences(COMMON_WAS), now = sentences(g.proposal.ops[0].text);
    assert.equal(now[0], was[0], 'the first sentence, which the note does not name, is identical');
    assert.equal(now.length, was.length);
    assert.deepEqual(Object.keys(g.proposal.after).sort(), rooms, 'the same rooms');
    const doc = draw();
    assert.equal(doc.querySelector('.worldscrawl_scope').textContent, 'Light touch: set by you');
    assert.ok(byText(doc, 'Make it a full rewrite'));
});

test('a full swap stays within the selected rooms; a rewrite of an unselected room or a non-text edit is rejected and the old proposal kept', async () => {
    const exitText = { op: 'set_exit_description', loc: YARD, direction: 'in', text: 'The back door into the common room, its sill splintered.' };
    const { f } = await proposed({ note: 'the inn became a palace', rewrite: 'light', why: 'judged small' }, ops([descOp(BOARDS), exitText, blockBack]),
        { rooms: `{"rooms":["${TAVERN}","${YARD}"]}` });
    const old = structuredClone(f.proposal);
    const calls = model({ rewrite: ops([descOp(PALACE), { ...exitText, text: YARD_EXIT }]) });
    byText(draw(), 'Make it a full rewrite').click();
    await flush(60);
    assert.match(calls[0].prompt, /2\. the "in" exit text of Courtyard \(riverton:drowned_rat\/courtyard\), this side only/);
    let g = flagOf();
    assert.equal(g.rewrite, 'full');
    assert.deepEqual(g.proposal.ops.map(o => [o.op, o.loc, o.direction ?? '', o.lasts ?? '']), old.ops.map(o => [o.op, o.loc, o.direction ?? '', o.lasts ?? '']));
    assert.deepEqual(Object.keys(g.proposal.after).sort(), Object.keys(old.after).sort(), 'the same rooms change');
    assert.equal(g.proposal.ops[0].text, PALACE); assert.equal(g.proposal.ops[1].text, YARD_EXIT);

    // Now back to light, but the model also rewrites the kitchens, which this change does not touch.
    const kept = structuredClone(g.proposal);
    model({ rewrite: ops([descOp(BOARDS), { op: 'set_description', loc: 'riverton:drowned_rat/kitchens', text: 'Kitchens, gilded.' }]) });
    byText(draw(), 'Make it a light touch').click();
    await flush(60);
    g = flagOf();
    assert.deepEqual(g.proposal, kept, 'rejected: the proposal is exactly as it was');
    assert.equal(g.rewrite, 'full'); assert.equal(g.why, 'set by you');
    assert.match(g.rewriteError, /Couldn't switch to a light touch: the answer rewrote riverton:drowned_rat\/kitchens, which is not one of this change's texts\. The change is as it was\./);
    const doc = draw();
    assert.match(doc.querySelector('.worldscrawl_rewrite_error').textContent, /^⚠ Couldn't switch to a light touch/);
    assert.deepEqual(btns(doc.querySelector('.worldscrawl_flagreview')), ['Check again', 'Edit', 'Make it a light touch', 'Approve', 'Discard'], 'the card still works');
});

test('the op-diff guard rejects a swap that changes lasts, a structural op or a target', async () => {
    for (const [answer, why] of [
        [ops([descOp(BOARDS, { lasts: '2h' })]), /changed "lasts"/],
        [ops([descOp(BOARDS), { op: 'block_exit', loc: TAVERN, direction: 'back', lasts: '3h' }]), /block_exit edit, which a rewrite can't change/],
        [ops([{ op: 'set_name', loc: TAVERN, text: 'Throne Hall' }]), /set_name edit, which a rewrite can't change/],
        [ops([{ op: 'append_description', loc: YARD, text: 'Gold.' }]), /courtyard, which is not one of this change's texts/],
        ['I would rather not', /not \{"ops": \[\.\.\.\]\} JSON/],
    ]) {
        const { f } = await proposed({ note: 'boards', rewrite: 'full' }, ops([descOp(PALACE), blockBack]));
        const old = structuredClone(f.proposal);
        model({ rewrite: answer });
        byText(draw(), 'Make it a light touch').click();
        await flush(60);
        const g = flagOf();
        assert.deepEqual(g.proposal, old, String(answer));
        assert.equal(g.rewrite, 'full');
        assert.match(g.rewriteError, why);
    }
    // The guard itself, on op lists: text may change; nothing else may.
    const a = [descOp(BOARDS), blockBack, { op: 'update_area', area: 'riverton:drowned_rat', name: 'Palace', lore: 'old' }, { op: 'set_exit', loc: YARD, direction: 'in', fields: { description: 'x', sight: 'clear' } }];
    assert.equal(rr.rewriteGuard(a, [descOp(PALACE), blockBack, { ...a[2], lore: 'new' }, { ...a[3], fields: { description: 'y', sight: 'clear' } }]), '');
    assert.equal(rr.rewriteGuard([{ op: 'append_description', loc: TAVERN, text: 'x' }], [descOp(BOARDS)]), '', 'an appended text may come back whole');
    assert.match(rr.rewriteGuard(a, [descOp(PALACE), { ...blockBack, lasts: '2h' }, a[2], a[3]]), /edit 2 \(block_exit\) changed how long it lasts/);
    assert.match(rr.rewriteGuard(a, [descOp(PALACE), { ...blockBack, op: 'lock_exit' }, a[2], a[3]]), /edit 2 became lock_exit/);
    assert.match(rr.rewriteGuard(a, [{ ...descOp(PALACE), loc: YARD }, blockBack, a[2], a[3]]), /edit 1 \(set_description\) moved to a different room/);
    assert.match(rr.rewriteGuard(a, [descOp(PALACE), blockBack, { ...a[2], name: 'Hovel' }, a[3]]), /edit 3 \(update_area\) changed more than its text/);
    assert.match(rr.rewriteGuard(a, [descOp(PALACE), blockBack, a[2], { ...a[3], fields: { description: 'y', sight: 'none' } }]), /edit 4 \(set_exit\) changed more than its text/);
    assert.match(rr.rewriteGuard(a, a.slice(0, 3)), /it has 3 edits instead of 4/);
    // Only existing prose is a target: no new rooms, structural ops, renames or a new exit's text.
    const t = rr.textTargets({ ops: [descOp(BOARDS), blockBack, { op: 'set_name', loc: TAVERN, text: 'X' }, { op: 'set_description', loc: 'riverton:drowned_rat/new_room', text: 'x' }, { op: 'set_exit_description', loc: TAVERN, direction: 'secret', text: 'x' }],
        before: { [TAVERN]: { name: 'Common Room', description: COMMON_WAS, exits: [{ direction: 'back', description: 'A back door' }] } }, after: {} });
    assert.deepEqual(t.map(x => x.key), [`desc:${TAVERN}`]);
});

test('Check again keeps the player\'s rewrite setting and note; Rewrite with this reruns both steps with the new note', async () => {
    await proposed({ note: 'the stool splintered the floorboards', rewrite: 'light', why: 'judged' }, ops([descOp(BOARDS)]));
    model({ rewrite: ops([descOp(PALACE)]) });
    byText(draw(), 'Make it a full rewrite').click();
    await flush(60);
    assert.equal(flagOf().rewrite, 'full');
    let calls = model({ rooms: `{"rooms":["${TAVERN}"]}`, patch: ops([descOp(PALACE)]) });
    byText(draw(), 'Check again').click();
    await settled(); await flush(30);
    let g = flagOf();
    assert.equal(g.rewrite, 'full'); assert.equal(g.why, 'set by you'); assert.equal(g.note, 'the stool splintered the floorboards');
    assert.ok(calls.some(x => /Which places did the story change/.test(x.prompt)), 'both steps ran');
    assert.match(calls.find(x => /Write the patch JSON/.test(x.prompt)).prompt, /How much to rewrite: full rewrite/);

    // Edit: the op form plus a Change box; the row follows the person card's.
    byText(draw(), 'Edit').click();
    await flush(60);
    let doc = draw();
    assert.ok(doc.querySelector('.wspf'), 'the op form is still there');
    const box = doc.querySelector('.worldscrawl_flag_intent');
    assert.equal(box.value, 'the stool splintered the floorboards');
    assert.deepEqual(btns(doc.querySelector('.worldscrawl_flagreview')).filter(b => !/^(Add|Remove|↑|↓)/.test(b)), ['Check again', 'Close editor', 'Make it a light touch', 'Rewrite with this', 'Approve edited', 'Discard']);
    box.value = 'the inn was turned into a palace';
    box.dispatchEvent({ type: 'input' });
    calls = model({ rooms: `{"rooms":["${TAVERN}"]}`, patch: ops([descOp(PALACE)]) });
    byText(doc, 'Rewrite with this').click();
    await settled(); await flush(30);
    g = flagOf();
    assert.equal(g.note, 'the inn was turned into a palace');
    assert.equal(g.rewrite, 'full', 'the player\'s pick is kept');
    assert.ok(calls.find(x => /Which places did the story change/.test(x.prompt)).prompt.includes('"the inn was turned into a palace"'));
    assert.ok(calls.find(x => /Write the patch JSON/.test(x.prompt)).prompt.includes('"the inn was turned into a palace"'));
    assert.ok(!patchesExt.openForms.has('1|flag'), 'the editor closed');
});

test('a swap with hand edits in the open editor asks first; no edits, no question', async () => {
    await proposed({ note: 'boards', rewrite: 'light' }, ops([descOp(BOARDS), blockBack]));
    const asked = [];
    const prev = ext.hooks.confirm;
    try {
        byText(draw(), 'Edit').click();
        await flush(60);
        let calls = model({ rewrite: ops([descOp(PALACE)]) });
        ext.hooks.confirm = async t => { asked.push(t); return false; };
        byText(draw(), 'Make it a full rewrite').click();
        await flush(60);
        assert.equal(asked.length, 0, 'nothing edited: no question');
        assert.equal(flagOf().rewrite, 'full');
        assert.equal(calls.length, 1);

        byText(draw(), 'Edit').click();
        await flush(60);
        const form = patchesExt.openForms.get('1|flag');
        form.setOps([{ ...form.getOps()[0], text: 'My own words.' }, form.getOps()[1]]);
        calls = model({ rewrite: ops([descOp(BOARDS)]) });
        byText(draw(), 'Make it a light touch').click();
        await flush(60);
        assert.equal(asked.length, 1); assert.match(asked[0], /drops the edits you made in the editor/);
        assert.equal(calls.length, 0, 'cancelled: no call');
        assert.ok(patchesExt.openForms.has('1|flag'), 'cancelled: the editor and its edits stay');
        assert.equal(flagOf().rewrite, 'full');

        ext.hooks.confirm = async t => { asked.push(t); return true; };
        byText(draw(), 'Make it a light touch').click();
        await flush(60);
        assert.equal(calls.length, 1);
        assert.equal(flagOf().rewrite, 'light');
        assert.ok(!patchesExt.openForms.has('1|flag'));
    } finally { ext.hooks.confirm = prev; }
});

test('stale results: a swap answered after a swipe, a newer request or Discard writes nothing', async () => {
    const pending = () => { let release; const c = SillyTavern.getContext(); const p = new Promise(r => { release = r; }); c.generateRaw = () => p; return a => release(a); };
    // While a swap runs, the card says so and offers only Check again and Discard.
    let { f } = await proposed({ note: 'boards', rewrite: 'light' }, ops([descOp(BOARDS), blockBack]));
    let release = pending();
    byText(draw(), 'Make it a full rewrite').click();
    await flush(30);
    let doc = draw();
    assert.equal(doc.querySelector('.worldscrawl_rewriting').textContent, '🗺 Rewriting the text as a full rewrite…');
    assert.deepEqual(btns(doc.querySelector('.worldscrawl_flagreview')), ['Check again', 'Discard']);
    // A newer request (Check again) wins over the swap still in flight.
    let calls = model({ rooms: `{"rooms":["${TAVERN}"]}`, patch: ops([descOp(BOARDS + ' Newer.')]) });
    byText(doc, 'Check again').click();
    await settled(); await flush(30);
    release(ops([descOp(PALACE)]));
    await flush(60);
    let g = flagOf();
    assert.equal(g.proposal.ops[0].text, BOARDS + ' Newer.');
    assert.equal(g.rewrite, 'light', 'the late swap did not land');
    assert.ok(!g.rewriteError);
    assert.ok(calls.length >= 2);

    // A swipe: the tracker's flag goes with the swipe it was on, and the late answer has nowhere to land.
    ({ f } = await proposed({ note: 'boards', rewrite: 'light' }, ops([descOp(BOARDS)])));
    release = pending();
    byText(draw(), 'Make it a full rewrite').click();
    await flush(30);
    const msg = SillyTavern.getContext().chat[1];
    msg.swipe_id = 1; msg.swipes = [msg.mes, 'Another reply.']; msg.swipe_info.push({ extra: {} });
    const { onStorySwipe } = await import('../../extension/discovery.mjs');
    const r2 = pending();
    const swiping = onStorySwipe(1);
    release(ops([descOp(PALACE)]));
    await flush(60);
    r2('{"place": null, "people": [], "wait": null}');
    await swiping;
    assert.equal(msg.extra[FLAG], undefined, 'the tracker flag left with its swipe');
    assert.equal(f.proposal.ops[0].text, BOARDS, 'and the detached flag was not written to either');
    assert.equal(f.rewrite, 'light');

    // A button flag (not the tracker's) stays on the message but belongs to swipe 0: still stale.
    boot();
    model({ rooms: `{"rooms":["${TAVERN}"]}`, patch: ops([descOp(BOARDS)]) });
    await flagMessage(1, { note: 'boards', source: 'command' });
    const h = await settled();
    release = pending();
    byText(draw(), 'Make it a full rewrite').click();
    await flush(30);
    SillyTavern.getContext().chat[1].swipe_id = 1;
    release(ops([descOp(PALACE)]));
    await flush(60);
    assert.equal(h.proposal.ops[0].text, BOARDS); assert.equal(h.rewrite, 'light');

    // Discard during the swap: nothing comes back.
    await proposed({ note: 'boards', rewrite: 'light' }, ops([descOp(BOARDS)]));
    release = pending();
    byText(draw(), 'Make it a full rewrite').click();
    await flush(30);
    byText(draw(), 'Discard').click();
    await flush(30);
    release(ops([descOp(PALACE)]));
    await flush(60);
    assert.equal(flagOf(), undefined);

    // A late analysis (Check again twice) only lands the newest.
    await proposed({ note: 'boards', rewrite: 'light' }, ops([descOp(BOARDS)]));
    const first = pending();
    analyzeFlag(1);
    await flush(20);
    model({ rooms: `{"rooms":["${TAVERN}"]}`, patch: ops([descOp(BOARDS + ' Second.')]) });
    await analyzeFlag(1);
    first(`{"rooms":["${TAVERN}"]}`);
    await flush(80);
    assert.equal(flagOf().proposal.ops[0].text, BOARDS + ' Second.');
});

test('button order on the area card in each state', async () => {
    // A change with no existing text to rewrite (a door barred): no rewrite line and no switch.
    await proposed({ note: 'the back door is barred', rewrite: 'light' }, ops([blockBack]));
    let doc = draw();
    assert.equal(doc.querySelector('.worldscrawl_scope'), null);
    assert.deepEqual(btns(doc.querySelector('.worldscrawl_flagreview')), ['Check again', 'Edit', 'Approve', 'Discard']);
    // Text to rewrite: the switch sits after Edit, like the person card.
    await proposed({ note: 'boards', rewrite: 'light' }, ops([descOp(BOARDS), blockBack]));
    doc = draw();
    assert.deepEqual(btns(doc.querySelector('.worldscrawl_flagreview')), ['Check again', 'Edit', 'Make it a full rewrite', 'Approve', 'Discard']);
    // A proposal that did not fit the map: no switch (fix it in the editor first).
    await proposed({ note: 'boards', rewrite: 'light' }, ops([{ op: 'set_description', loc: 'riverton:nowhere/room', text: 'x' }]));
    doc = draw();
    assert.ok(flagOf().proposal.invalid);
    assert.deepEqual(btns(doc.querySelector('.worldscrawl_flagreview')), ['Check again', 'Edit', 'Approve', 'Discard']);
    // Approve still keeps the proposal as before, with its text.
    await proposed({ note: 'boards', rewrite: 'light' }, ops([descOp(BOARDS)]));
    byText(draw(), 'Approve').click();
    await flush(60);
    assert.equal(flagOf().status, 'kept');
    assert.equal(SillyTavern.getContext().chat[1].extra.worldscrawl_patches[0].ops[0].text, BOARDS);
});

test('prompts: the tracker judges rewrite by the result; the patch and rewrite prompts carry the pick; nothing changes without one', async () => {
    const text = id => PROMPTS.prompts.find(e => e.id === id).text;
    assert.match(text('npc.tracker'), /"rewrite": "light", "why": "a few words"/);
    assert.match(text('npc.tracker'), /Judge it by how much of the description the result changes, not by how many words the change takes/);
    assert.match(text('npc.tracker'), /an inn turned into a palace/);
    assert.match(text('change.patch'), /\{\{what\}\}\n\{\{rewrite\}\}\{\{retry\}\}/);
    const pl = await import('../../plugin/shared/patches.mjs');
    assert.equal(pl.rewritePiece(''), '');
    assert.equal(pl.patchPrompt({ outline: [] }, {}), pl.patchPrompt({ outline: [] }, { rewrite: '' }));
    assert.match(pl.patchPrompt({ outline: [] }, { rewrite: 'full' }), /How much to rewrite: full rewrite/);
    assert.match(text('npc.tracker'), /rewrite is "light" when one part of the place changes .* and "full" when the place is remade/);
    assert.match(text('npc.tracker'), /why names the physical change in a few story words/);
    assert.equal(rr.areaRewrite('heavy'), 'full'); assert.equal(rr.areaRewrite('Light'), 'light');
    assert.equal(rr.areaRewrite('medium'), '', 'an unclear word is not judged'); assert.equal(rr.areaRewrite(undefined), '');
});

// ---- B4: one text edit per target, the switch from the text before the change, the light touch on an appended text,
// visible failures for an echo or a light touch that drops most of the text, and a stale card click.
const appendOp = (text, extra = {}) => ({ op: 'append_description', loc: TAVERN, text, ...extra });

test('collapseTextOps: last wins per text and lasts; an append before a set is dropped, after it folds in; other ops keep their order', () => {
    const r = rr.collapseTextOps([appendOp('Dust.'), blockBack, descOp(BOARDS), appendOp('Splinters glint.'), appendOp('Smoke.', { lasts: '1h' }), { op: 'append_lore', area: 'riverton:drowned_rat', text: 'A.' }, { op: 'append_lore', area: 'riverton:drowned_rat', text: 'B.' }]);
    assert.equal(r.merged, 3);
    assert.deepEqual(r.ops, [blockBack, descOp(`${BOARDS} Splinters glint.`), appendOp('Smoke.', { lasts: '1h' }), { op: 'append_lore', area: 'riverton:drowned_rat', text: 'A. B.' }]);
    assert.deepEqual(rr.collapseTextOps([descOp('one'), descOp('two')]), { ops: [descOp('two')], merged: 1 }, 'a later set replaces an earlier one');
    assert.deepEqual(rr.collapseTextOps([descOp('one'), blockBack]), { ops: [descOp('one'), blockBack], merged: 0 });
});

test('a patch answer with two edits of one text becomes one edit (noted), so the switch can rewrite it', async () => {
    const { f, c } = await proposed({ note: 'the stool splintered the floorboards', rewrite: 'light', why: 'only the floor' },
        ops([appendOp('Dust hangs in the air.'), descOp(BOARDS), appendOp('Splinters glint by the bar.'), blockBack]));
    assert.deepEqual(f.proposal.ops.map(o => o.op), ['set_description', 'block_exit']);
    assert.equal(f.proposal.ops[0].text, `${BOARDS} Splinters glint by the bar.`);
    assert.ok(callNotes(c.chat[1]).some(n => /merged 2 duplicate text edits/.test(n.reason ?? '')), JSON.stringify(callNotes(c.chat[1])));
    assert.ok(byText(draw(), 'Make it a full rewrite'), 'one target: the switch is offered');
});

test('the switch: an answer that only echoes the proposal fails visibly and keeps it', async () => {
    const { f, c } = await proposed({ note: 'the inn became a palace', rewrite: 'full', why: 'remade' }, ops([descOp(PALACE), blockBack]));
    const old = structuredClone(f.proposal);
    model({ rewrite: ops([descOp(`  ${PALACE.replace('. ', '.  ')} `)]) });
    byText(draw(), 'Make it a light touch').click();
    await flush(60);
    const g = flagOf();
    assert.deepEqual(g.proposal, old);
    assert.equal(g.rewrite, 'full');
    assert.match(g.rewriteError, /Couldn't switch to a light touch: the model gave back the same text\. The change is as it was\./);
    assert.ok(callNotes(c.chat[1]).some(n => n.kind === 'map rewrite' && n.status === 'failed' && /same text/.test(n.reason)));
});

test('the switch to a light touch: an answer that drops most of the old text fails; one that keeps half passes', async () => {
    assert.equal(textLib.keepShare(COMMON_WAS, 'A gilded throne hall.'), 0);
    assert.equal(textLib.keepShare(COMMON_WAS, BOARDS), 0.5);
    assert.equal(textLib.keepShare('One sentence only.', 'Something else.'), 1, 'a one-sentence text is exempt');
    assert.equal(textLib.keepShare('A b c. D e f. G h i.', 'a B c! Then more. D e f'), 2 / 3, 'case and punctuation aside');
    const { f } = await proposed({ note: 'the inn became a palace', rewrite: 'full', why: 'remade' }, ops([descOp(PALACE)]));
    const old = structuredClone(f.proposal);
    model({ rewrite: ops([descOp('A gilded hall, newly swept. The bar is gone.')]) });
    byText(draw(), 'Make it a light touch').click();
    await flush(60);
    const g = flagOf();
    assert.deepEqual(g.proposal, old);
    assert.match(g.rewriteError, /Couldn't switch to a light touch: the light touch dropped most of the description of Common Room\. The change is as it was\./);
    // The full rewrite is never held to it.
    await proposed({ note: 'boards', rewrite: 'light' }, ops([descOp(BOARDS)]));
    model({ rewrite: ops([descOp(PALACE)]) });
    byText(draw(), 'Make it a full rewrite').click();
    await flush(60);
    assert.equal(flagOf().rewrite, 'full', flagOf().rewriteError); assert.equal(flagOf().proposal.ops[0].text, PALACE);
});

test('a light touch on an appended text asks for the added part only and keeps it an append', async () => {
    const ADDED = 'Gold leaf now covers every beam, and a throne stands where the hearth was.';
    const { f } = await proposed({ note: 'the stool splintered the floorboards', rewrite: 'full', why: 'judged big' }, ops([appendOp(ADDED), blockBack]));
    assert.equal(f.proposal.ops[0].op, 'append_description');
    const calls = model({ rewrite: ops([appendOp('Splintered boards lie by a knocked-over stool.')]) });
    byText(draw(), 'Make it a light touch').click();
    await flush(60);
    assert.equal(calls.length, 1);
    const q = calls[0].prompt;
    assert.match(q, /Answer with \{"op":"append_description","loc":"riverton:drowned_rat\/common_room","text":"\.\.\."\}/);
    assert.ok(q.includes(`Before the change: ${COMMON_WAS}`));
    assert.ok(q.includes(`The change adds: ${ADDED}`));
    assert.match(q, /Answer with the added part only; the text before it stays as it is\./);
    const g = flagOf();
    assert.equal(g.rewrite, 'light', g.rewriteError);
    assert.deepEqual(g.proposal.ops[0], appendOp('Splintered boards lie by a knocked-over stool.'));
    assert.ok(g.proposal.after[TAVERN].description.startsWith(COMMON_WAS), 'the old text is all still there');
    // A full rewrite of the same append asks for the whole text, as a set.
    const calls2 = model({ rewrite: ops([descOp(PALACE)]) });
    byText(draw(), 'Make it a full rewrite').click();
    await flush(60);
    assert.match(calls2[0].prompt, /Answer with \{"op":"set_description"/);
    assert.ok(!calls2[0].prompt.includes('The change adds'));
    assert.equal(flagOf().proposal.ops[0].op, 'set_description');
});

test('a place card drawn before the proposal changed is stale: its Approve keeps nothing', async () => {
    await proposed({ note: 'the inn became a palace', rewrite: 'full', why: 'remade' }, ops([descOp(PALACE)]));
    const oldDoc = draw();
    model({ rewrite: ops([descOp(BOARDS)]) });
    byText(draw(), 'Make it a light touch').click();
    await flush(60);
    assert.equal(flagOf().proposal.ops[0].text, BOARDS);
    byText(oldDoc, 'Approve').click();
    await flush(60);
    assert.equal(flagOf().status, 'review', 'the click on the old drawing did nothing');
    byText(draw(), 'Approve').click();
    await flush(60);
    assert.equal(flagOf().status, 'kept');
});

// ---- fx: full-rewrite answer matching (the playtest: an update_area with its notes under "text", answered with append_lore).
const AREA = 'riverton:drowned_rat';
const RATS = 'Rats now scurry in the walls of the inn, and the landlady keeps a terrier.';
const RATS_FULL = 'The Drowned Rat is overrun: rats nest in every wall, and the landlady has given up on her terrier.';

test('fx: an update_area with its notes under "text" applies them as the area\'s notes (before: refused without a name, dropped with one)', async () => {
    const P = await import('../../plugin/shared/patches.mjs');
    const world = () => ({ riverton: { name: 'Riverton', subregions: { drowned_rat: { name: 'The Drowned Rat', lore: 'An inn.', places: {} } } } });
    let raw = world();
    assert.deepEqual(P.applyPatch(raw, { ops: [{ op: 'update_area', area: AREA, text: RATS }] }).summary, ['The Drowned Rat: notes rewritten']);
    assert.equal(raw.riverton.subregions.drowned_rat.lore, RATS);
    raw = world();
    const out = P.applyPatch(raw, { ops: [{ op: 'update_area', area: AREA, name: 'The Wet Rat', text: RATS }] });
    assert.equal(raw.riverton.subregions.drowned_rat.lore, RATS, 'not dropped beside a rename');
    assert.equal(raw.riverton.subregions.drowned_rat.name, 'The Wet Rat');
    assert.deepEqual(out.ops[0], { op: 'update_area', area: AREA, name: 'The Wet Rat', lore: RATS }, 'stored as lore');
    assert.deepEqual(P.loreAlias({ op: 'update_area', area: AREA, lore: 'kept', text: 'ignored' }), { op: 'update_area', area: AREA, lore: 'kept', text: 'ignored' }, 'a real lore wins');
    assert.deepEqual(P.loreAlias({ op: 'set_lore', area: AREA, text: 'x' }), { op: 'set_lore', area: AREA, text: 'x' }, 'other ops untouched');
});

test('fx: the playtest case through the card: the note under "text" is a rewrite target, and a full rewrite answered as append_lore with "loc" is matched and added to the notes as they were (5B)', async () => {
    const { f } = await proposed({ note: 'rats in the walls', rewrite: 'light', why: 'one detail' }, ops([{ op: 'update_area', area: AREA, text: RATS }]));
    assert.equal(f.proposal.after[AREA]?.lore, RATS, 'the preview shows the new notes');
    assert.deepEqual(rr.textTargets(f.proposal).map(t => t.key), [`lore:${AREA}`]);
    const calls = model({ rewrite: ops([{ op: 'append_lore', loc: AREA, text: RATS_FULL }]) });
    byText(draw(), 'Make it a full rewrite').click();
    await flush(60);
    const g = flagOf();
    assert.equal(g.rewriteError, undefined, g.rewriteError);
    assert.equal(g.rewrite, 'full');
    assert.equal(g.proposal.ops.length, 1);
    assert.equal(g.proposal.ops[0].op, 'update_area');
    const was = f.proposal.before[AREA].lore;
    assert.ok(was.length > 20);
    assert.equal(g.proposal.ops[0].lore, `${was} ${RATS_FULL}`, '5B: the appended part goes after the notes before the change, nothing dropped');
    assert.match(calls[0].prompt, /the notes of The Drowned Rat \(riverton:drowned_rat\)/);
    byText(draw(), 'Approve').click();
    await flush(60);
    assert.equal(flagOf().status, 'kept');
    assert.equal(SillyTavern.getContext().chat[1].extra.worldscrawl_patches[0].ops[0].lore, `${was} ${RATS_FULL}`, 'kept as the whole notes');
});

test('fx: a notes answer with no area is matched when the change has one notes text; with two it fails saying which area is missing', async () => {
    {
        await proposed({ note: 'rats in the walls', rewrite: 'light', why: 'one detail' }, ops([{ op: 'update_area', area: AREA, text: RATS }]));
        model({ rewrite: ops([{ op: 'set_lore', text: RATS_FULL }]) });
        byText(draw(), 'Make it a full rewrite').click();
        await flush(60);
        const g = flagOf();
        assert.equal(g.rewriteError, undefined, g.rewriteError);
        assert.equal(g.proposal.ops[0].lore, RATS_FULL);
    }
    const two = [{ key: `lore:${AREA}`, i: 0, op: 'update_area', family: 'lore', where: AREA, label: 'a' }, { key: 'lore:riverton', i: 1, op: 'set_lore', family: 'lore', where: 'riverton', label: 'b' }];
    const old = [{ op: 'update_area', area: AREA, lore: RATS }, { op: 'set_lore', area: 'riverton', text: 'A river town.' }];
    assert.deepEqual(rr.mergeRewrite(old, two, [{ op: 'set_lore', text: RATS_FULL }]), { error: "the answer's note edit didn't say which area (this change has 2 notes texts)" });
    assert.equal(rr.mergeRewrite(old, two, [{ op: 'set_lore', loc: 'riverton', text: 'A drowned town.' }]).ops[1].text, 'A drowned town.', '"loc" names it');
});

test('fx: unmatched text edits say plainly what was missing; the structure guard is unchanged', async () => {
    const t = [{ key: `desc:${TAVERN}`, i: 0, op: 'set_description', family: 'desc', where: TAVERN, label: 'the description' }];
    const old = [descOp(BOARDS)];
    assert.equal(rr.mergeRewrite(old, t, [{ op: 'set_description', text: PALACE }]).ops?.[0].text, PALACE, '5B: one description target: a description with no room is matched to it');
    assert.deepEqual(rr.mergeRewrite(old, t, [{ op: 'set_exit_description', loc: TAVERN, text: 'x' }]), { error: "the answer's exit text edit didn't say which room and direction" });
    assert.deepEqual(rr.mergeRewrite(old, t, [{ op: 'block_exit', loc: TAVERN, direction: 'back' }]), { error: "the answer had a block_exit edit, which a rewrite can't change" });
    const lore = [{ key: `lore:${AREA}`, i: 0, op: 'update_area', family: 'lore', where: AREA, label: 'n' }];
    const oldLore = [{ op: 'update_area', area: AREA, text: RATS }];
    assert.deepEqual(rr.mergeRewrite(oldLore, lore, [{ op: 'append_lore', loc: 'riverton:other', text: 'x' }]), { error: "the answer rewrote riverton:other, which is not one of this change's texts" }, 'a "loc" naming another area is still refused');
    assert.deepEqual(rr.mergeRewrite(oldLore, lore, [{ op: 'update_area', area: AREA, name: 'The Wet Rat', lore: 'x' }]), { error: `the answer's notes edit also renamed ${AREA}; a rewrite only changes the text` }, 'a rename is still refused (5B wording)');
    const m = rr.mergeRewrite(oldLore, lore, [{ op: 'append_lore', area: AREA, text: RATS_FULL }]);
    assert.equal(rr.rewriteGuard(oldLore, m.ops), '', 'the old op read with its notes as lore compares equal in structure');
    assert.equal(m.ops[0].lore, RATS_FULL);
    assert.equal(rr.mergeRewrite(oldLore, lore, [{ op: 'update_area', area: AREA, text: RATS_FULL }]).ops?.[0].lore, RATS_FULL, 'an answer with its notes under "text" is read the same way');
    // Read directly (any caller, not only through a normalized proposal), the note under "text" is the area's notes.
    assert.equal(rr.targetKeyOf({ op: 'update_area', area: AREA, text: RATS }), `lore:${AREA}`);
    assert.deepEqual(rr.withText({ op: 'update_area', area: AREA, text: RATS }, RATS_FULL), { op: 'update_area', area: AREA, lore: RATS_FULL }, 'no stray "text" left beside the new notes');
});

// ---- 5B: append answers to a whole text, answers that leave out the room, renames on any op.
const GILDED = 'A gilded rail now runs along the bar.';
const YARD_PALACE = 'A paved court of white marble with a fountain at its heart.';

test('5B: a full rewrite answered with append_description on a set_description is added to the description before the change; a set answer is the whole text as before', async () => {
    const { f } = await proposed({ note: 'gilded bar', rewrite: 'light', why: 'one detail' }, ops([descOp(BOARDS)]));
    assert.equal(f.proposal.before[TAVERN].description, COMMON_WAS);
    model({ rewrite: ops([{ op: 'append_description', loc: TAVERN, text: GILDED }]) });
    byText(draw(), 'Make it a full rewrite').click();
    await flush(60);
    let g = flagOf();
    assert.equal(g.rewriteError, undefined, g.rewriteError);
    assert.deepEqual(g.proposal.ops.map(o => [o.op, o.loc, o.text]), [['set_description', TAVERN, `${COMMON_WAS} ${GILDED}`]], 'still one set_description, now the whole text');
    model({ rewrite: ops([descOp(BOARDS)]) });
    byText(draw(), 'Make it a light touch').click();
    await flush(60);
    g = flagOf();
    assert.equal(g.rewriteError, undefined, g.rewriteError);
    assert.equal(g.proposal.ops[0].text, BOARDS, 'a set answer is the whole text, as asked');
});

test('5B: appendTo adds after the text before the change, never twice; an append answered to an append stays an append', () => {
    assert.equal(rr.appendTo('Old notes.', 'More.'), 'Old notes. More.');
    assert.equal(rr.appendTo('Old notes.', 'Old notes. More.'), 'Old notes. More.', 'an answer that already repeats the text is not doubled');
    assert.equal(rr.appendTo('', 'More.'), 'More.');
    const t = [{ key: `lore:${AREA}`, i: 0, op: 'append_lore', family: 'lore', where: AREA, label: 'n', was: 'Old notes.' }];
    const m = rr.mergeRewrite([{ op: 'append_lore', area: AREA, text: 'Rats.' }], t, [{ op: 'append_lore', area: AREA, text: 'Mice.' }]);
    assert.deepEqual(m.ops, [{ op: 'append_lore', area: AREA, text: 'Mice.' }], 'unchanged: the added part only');
    const set = [{ key: `lore:${AREA}`, i: 0, op: 'set_lore', family: 'lore', where: AREA, label: 'n', was: 'Old notes.' }];
    assert.deepEqual(rr.mergeRewrite([{ op: 'set_lore', area: AREA, text: 'New notes.' }], set, [{ op: 'append_lore', area: AREA, text: 'Mice.' }]).ops,
        [{ op: 'set_lore', area: AREA, text: 'Old notes. Mice.' }], 'a set_lore target answered with an append: the old notes plus the added part');
});

test('5B: a description answer with no room is matched when the change has one description; with two it fails with the count and the proposal is kept', async () => {
    await proposed({ note: 'the inn became a palace', rewrite: 'light', why: 'judged small' }, ops([descOp(BOARDS)]));
    model({ rewrite: ops([{ op: 'set_description', text: PALACE }]) });
    byText(draw(), 'Make it a full rewrite').click();
    await flush(60);
    let g = flagOf();
    assert.equal(g.rewriteError, undefined, g.rewriteError);
    assert.equal(g.proposal.ops[0].text, PALACE);
    assert.equal(g.proposal.ops[0].loc, TAVERN);

    const { f } = await proposed({ note: 'the inn became a palace', rewrite: 'light', why: 'judged small' }, ops([descOp(BOARDS), { op: 'set_description', loc: YARD, text: YARD_PALACE }]),
        { rooms: `{"rooms":["${TAVERN}","${YARD}"]}` });
    const old = structuredClone(f.proposal);
    model({ rewrite: ops([{ op: 'set_description', text: PALACE }]) });
    byText(draw(), 'Make it a full rewrite').click();
    await flush(60);
    g = flagOf();
    assert.deepEqual(g.proposal, old, 'refused: the proposal is as it was');
    assert.match(g.rewriteError, /Couldn't switch to a full rewrite: the answer's description edit didn't say which room \(this change has 2 descriptions\)\. The change is as it was\./);
    assert.match(draw().querySelector('.worldscrawl_rewrite_error').textContent, /didn't say which room \(this change has 2 descriptions\)/);
});

test('5B: an exit text answer with no room or direction is matched when one exit text fits; two in one room need the direction', async () => {
    const exitText = { op: 'set_exit_description', loc: YARD, direction: 'in', text: 'The back door into the common room, its sill splintered.' };
    await proposed({ note: 'the inn became a palace', rewrite: 'light', why: 'judged small' }, ops([descOp(BOARDS), exitText]), { rooms: `{"rooms":["${TAVERN}","${YARD}"]}` });
    model({ rewrite: ops([descOp(PALACE), { op: 'set_exit_description', text: YARD_EXIT }]) });
    byText(draw(), 'Make it a full rewrite').click();
    await flush(60);
    const g = flagOf();
    assert.equal(g.rewriteError, undefined, g.rewriteError);
    assert.deepEqual([g.proposal.ops[1].loc, g.proposal.ops[1].direction, g.proposal.ops[1].text], [YARD, 'in', YARD_EXIT]);

    const two = [
        { key: `exit:${YARD}|in`, i: 0, op: 'set_exit_description', family: 'exit', where: YARD, direction: 'in', label: 'a' },
        { key: `exit:${YARD}|out`, i: 1, op: 'set_exit_description', family: 'exit', where: YARD, direction: 'out', label: 'b' },
    ];
    const old = [{ op: 'set_exit_description', loc: YARD, direction: 'in', text: 'a' }, { op: 'set_exit_description', loc: YARD, direction: 'out', text: 'b' }];
    assert.deepEqual(rr.mergeRewrite(old, two, [{ op: 'set_exit_description', loc: YARD, text: 'x' }]), { error: "the answer's exit text edit didn't say which room and direction (this change has 2 exit texts)" });
    assert.equal(rr.mergeRewrite(old, two, [{ op: 'set_exit_description', direction: 'out', text: 'x' }]).ops?.[1].text, 'x', 'the direction alone picks the one that fits');
    assert.deepEqual(rr.mergeRewrite(old, two, [{ op: 'set_description', loc: 'riverton:drowned_rat/kitchens', text: 'x' }]), { error: "the answer rewrote riverton:drowned_rat/kitchens, which is not one of this change's texts" }, 'a room that is not a target is still refused');
});

test('5B (Ast round 1): the room an answer names is matched exactly first, then in any case, and the target keeps its own address (never lowercased)', async () => {
    // Through the card: the answer names the room in another case; the rewrite lands on the target's own address.
    const exitText = { op: 'set_exit_description', loc: YARD, direction: 'in', text: 'The back door into the common room, its sill splintered.' };
    await proposed({ note: 'the inn became a palace', rewrite: 'light', why: 'judged small' }, ops([descOp(BOARDS), exitText]), { rooms: `{"rooms":["${TAVERN}","${YARD}"]}` });
    const shout = a => a.replace(/(^|[:/_])([a-z])/g, (m, p, c) => p + c.toUpperCase()); // riverton:drowned_rat/common_room -> Riverton:Drowned_Rat/Common_Room
    model({ rewrite: ops([{ op: 'set_description', loc: shout(TAVERN), text: PALACE }, { op: 'set_exit_description', loc: shout(YARD), direction: 'IN', text: YARD_EXIT }]) });
    byText(draw(), 'Make it a full rewrite').click();
    await flush(60);
    let g = flagOf();
    assert.equal(g.rewriteError, undefined, g.rewriteError);
    assert.deepEqual(g.proposal.ops.map(o => [o.op, o.loc, o.direction, o.text]),
        [['set_description', TAVERN, undefined, PALACE], ['set_exit_description', YARD, 'in', YARD_EXIT]], 'matched in another case; the targets\' own addresses are kept');
    // ...and named exactly, as before.
    model({ rewrite: ops([{ op: 'set_description', loc: TAVERN, text: BOARDS }, { op: 'set_exit_description', loc: YARD, direction: 'in', text: exitText.text.replace('splintered', 'cracked') }]) });
    byText(draw(), 'Make it a light touch').click();
    await flush(60);
    g = flagOf();
    assert.equal(g.rewriteError, undefined, g.rewriteError);
    assert.deepEqual(g.proposal.ops.map(o => o.loc), [TAVERN, YARD]);

    // An address with capitals. World files only allow lowercase ids, so the map can't hold one; the merge the card runs
    // (mergeRewrite) is driven directly. Named exactly it keys to its text; in another case it is matched and keeps its address.
    const HALL = 'Riverton:Old_Town/Great_Hall';
    const desc = [{ key: `desc:${HALL}`, i: 0, op: 'set_description', family: 'desc', where: HALL, label: 'd' }];
    const was = [{ op: 'set_description', loc: HALL, text: 'a' }];
    assert.deepEqual(rr.mergeRewrite(was, desc, [{ op: 'set_description', loc: HALL, text: 'b' }]).ops, [{ op: 'set_description', loc: HALL, text: 'b' }], 'named exactly');
    assert.deepEqual(rr.mergeRewrite(was, desc, [{ op: 'set_description', loc: HALL.toLowerCase(), text: 'b' }]).ops, [{ op: 'set_description', loc: HALL, text: 'b' }], 'another case: the target\'s address');
    const exit = [{ key: `exit:${HALL}|north`, i: 0, op: 'set_exit_description', family: 'exit', where: HALL, direction: 'north', label: 'e' }];
    const ewas = [{ op: 'set_exit_description', loc: HALL, direction: 'north', text: 'a' }];
    for (const loc of [HALL, HALL.toUpperCase()]) {
        const m = rr.mergeRewrite(ewas, exit, [{ op: 'set_exit_description', loc, direction: 'North', text: 'b' }]);
        assert.equal(m.error, undefined, m.error);
        assert.deepEqual([m.ops[0].loc, m.ops[0].direction, m.ops[0].text], [HALL, 'north', 'b'], `exit named ${loc}`);
    }
    // Two rooms differing only in case: an exact name picks its own; another case for both is not guessed.
    const two = [
        { key: 'desc:a:b/Hall', i: 0, op: 'set_description', family: 'desc', where: 'a:b/Hall', label: 'x' },
        { key: 'desc:a:b/hall', i: 1, op: 'set_description', family: 'desc', where: 'a:b/hall', label: 'y' },
    ];
    const twoWas = [{ op: 'set_description', loc: 'a:b/Hall', text: '1' }, { op: 'set_description', loc: 'a:b/hall', text: '2' }];
    assert.deepEqual(rr.mergeRewrite(twoWas, two, [{ op: 'set_description', loc: 'a:b/Hall', text: 'n' }]).ops.map(o => o.text), ['n', '2']);
    assert.deepEqual(rr.mergeRewrite(twoWas, two, [{ op: 'set_description', loc: 'a:b/hall', text: 'n' }]).ops.map(o => o.text), ['1', 'n']);
    assert.deepEqual(rr.mergeRewrite(twoWas, two, [{ op: 'set_description', loc: 'A:B/HALL', text: 'n' }]), { error: "the answer rewrote A:B/HALL, which is not one of this change's texts" });
    // An exit answer with a room but no direction: the exact room's one exit is the fit, not both rooms' exits.
    const twoExits = [
        { key: 'exit:a:b/Hall|up', i: 0, op: 'set_exit_description', family: 'exit', where: 'a:b/Hall', direction: 'up', label: 'x' },
        { key: 'exit:a:b/hall|down', i: 1, op: 'set_exit_description', family: 'exit', where: 'a:b/hall', direction: 'down', label: 'y' },
    ];
    const exWas = [{ op: 'set_exit_description', loc: 'a:b/Hall', direction: 'up', text: '1' }, { op: 'set_exit_description', loc: 'a:b/hall', direction: 'down', text: '2' }];
    assert.deepEqual(rr.mergeRewrite(exWas, twoExits, [{ op: 'set_exit_description', loc: 'a:b/hall', text: 'n' }]).ops?.map(o => o.text), ['1', 'n'], 'the exact room wins over the same name in another case');
});

test('5B: a name on any answer op must be the old name: a renamed description, notes or area edit is refused, the same name passes, set_name is not a text edit', async () => {
    const desc = [{ key: `desc:${TAVERN}`, i: 0, op: 'set_description', family: 'desc', where: TAVERN, label: 'd' }];
    assert.deepEqual(rr.mergeRewrite([descOp(BOARDS)], desc, [{ ...descOp(PALACE), name: 'Throne Hall' }]),
        { error: `the answer's description edit also renamed ${TAVERN}; a rewrite only changes the text` }, 'a set_description carrying a name (the old op has none)');
    const lore = [{ key: `lore:${AREA}`, i: 0, op: 'set_lore', family: 'lore', where: AREA, label: 'n' }];
    assert.deepEqual(rr.mergeRewrite([{ op: 'set_lore', area: AREA, text: RATS }], lore, [{ op: 'append_lore', area: AREA, name: 'The Wet Rat', text: 'x' }]),
        { error: `the answer's notes edit also renamed ${AREA}; a rewrite only changes the text` }, 'an append_lore carrying a name against a set_lore');
    const area = [{ key: `lore:${AREA}`, i: 0, op: 'update_area', family: 'lore', where: AREA, label: 'n' }];
    const named = [{ op: 'update_area', area: AREA, name: 'The Drowned Rat', lore: RATS }];
    assert.deepEqual(rr.mergeRewrite(named, area, [{ op: 'update_area', area: AREA, name: 'The Wet Rat', lore: 'x' }]), { error: `the answer's notes edit also renamed ${AREA}; a rewrite only changes the text` });
    assert.equal(rr.mergeRewrite(named, area, [{ op: 'update_area', area: AREA, name: 'The Drowned Rat', lore: 'x' }]).ops?.[0].lore, 'x', 'the same name passes');
    assert.deepEqual(rr.mergeRewrite(named, area, [{ op: 'set_name', loc: TAVERN, text: 'Throne Hall' }]), { error: "the answer had a set_name edit, which a rewrite can't change" });
    assert.match(rr.mergeRewrite([descOp(BOARDS, { lasts: '2h' })], desc, [descOp(PALACE, { lasts: '3h' })]).error, /^the answer's edit also changed "lasts" on .*; a rewrite only changes the text$/);

    // Through the card: the renamed description is refused, the proposal kept and the reason shown.
    const { f } = await proposed({ note: 'the inn became a palace', rewrite: 'light', why: 'judged small' }, ops([descOp(BOARDS)]));
    const old = structuredClone(f.proposal);
    model({ rewrite: ops([{ ...descOp(PALACE), name: 'Throne Hall' }]) });
    byText(draw(), 'Make it a full rewrite').click();
    await flush(60);
    assert.deepEqual(flagOf().proposal, old);
    assert.match(draw().querySelector('.worldscrawl_rewrite_error').textContent, /the answer's description edit also renamed riverton:drowned_rat\/common_room; a rewrite only changes the text/);
});
