// LD-12 editor polish: (a) the targeted appearance review card and its scope line, (b) the paper doll's region heading when
// only some zones can be picked, (c) no literal "null" child anywhere in the Cast editor, (d) the ✕ and core box leading each
// list row (with the core tooltip), (e) one shared separated-entry rule.
import './ststub.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ANATOMY } from '../../plugin/anatomy.mjs';
import { anatomyFor, toggleRegion } from '../../plugin/shared/zones.mjs';
import { castPanel, CORE_HELP } from '../../plugin/ui/castpanel.mjs';
import { stampCard } from '../../plugin/ui/castdata.mjs';
import { paperDoll } from '../../plugin/ui/paperdoll.mjs';
import { pickList } from '../../plugin/ui/picker.mjs';
import { personReview, engineComposed, SCOPE_NOT_JUDGED } from '../../plugin/shared/cards.mjs';
import { RIVERTON, clientDir, copytree, tmpPath, pickPc } from './helpers.mjs';
import { hesk } from './fixtures/hesk.v2.mjs';
import { makeDoc } from './fakedom.mjs';

const ext = await import('../../extension/index.js');
const { NPC_KEY, npcPlayState } = await import('../../extension/npc.mjs');
const { applyTrackerResult } = await import('../../extension/discovery.mjs');
const { renderPatchCards } = await import('../../extension/waits.mjs');
const { loadCalendar, rememberWorlds } = await import('../../extension/clock.mjs');
await loadCalendar();

const flush = (ms = 20) => new Promise(r => setTimeout(r, ms));
const PROMPTS = JSON.parse(fs.readFileSync(new URL('../../plugin/prompts/default.json', import.meta.url), 'utf8'));
const humanoid = anatomyFor(ANATOMY, 'human');

// ------------------------------------------------------------------ (a) the appearance review card
const rec = () => { const D = hesk(); return { ok: true, ...D, looks: D.appearance.gist, body: D.appearance.notes, outfit: D.outfit?.note, worn: D.outfit?.worn, carried: D.outfit?.carried, file: 'hesk.json' }; };
const GNOLL = { appearance: { gist: 'a towering, tawny-furred gnoll', notes: 'the beast stands six feet tall', height: 72, features: { hair: 'coarse mane of copper fur' }, marks: [] }, outfit: { note: 'the garments are stretched taut' } };
function boot(reply = () => JSON.stringify(GNOLL)) {
    ext.setPrompts(PROMPTS);
    rememberWorlds({ default: 'riverton', worlds: [{ id: 'riverton', name: 'Riverton', cast: [rec()] }] });
    const c = SillyTavern.getContext();
    c.chatId = 'ld12'; c.getCurrentChatId = () => 'ld12';
    c.chatMetadata = { worldscrawl_enabled: true };
    c.saveChat = async () => {}; c.saveSettingsDebounced = () => {}; c.updateMessageBlock = () => {}; c.setExtensionPrompt = () => {};
    const calls = [];
    c.generateRaw = async args => { calls.push(String(args.prompt ?? '')); return reply(args); };
    Object.assign(ext.settings(), { flagNpcs: true, flagTags: true });
    c.chat = pickPc([{ mes: 'The landlady is at the bar.', is_user: false, swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: 'm0' } }]);
    return { c, calls };
}
const track = (...people) => applyTrackerResult(0, { place: null, wait: null, people });
function draw() { const doc = makeDoc([0, 1]); globalThis.document = doc; renderPatchCards(); return doc; }
const cardOf = doc => doc.querySelector('.worldscrawl_npcpending');
const summaryOf = el => el.querySelectorAll('li').map(li => li.textContent);
const scopeOf = el => el.querySelector('.worldscrawl_scope')?.textContent ?? null;
const hair = (over = {}) => ({ id: 'hesk', action: 'appearance', op: 'add', target: 'hair', text: 'soaked with rain', intent: 'her hair is soaked', lasts: '2h', ...over });

test('a temporary add on hair: the card names the target ("hair changed"), never "body rewritten", and has no "not judged" scope line', async () => {
    const { calls } = boot();
    await track(hair());
    const el = cardOf(draw());
    assert.ok(el, 'a pending person card');
    assert.equal(summaryOf(el)[0], 'Hesk: hair changed (for 2h)');
    assert.equal(summaryOf(el).some(l => /rewritten/.test(l)), false, summaryOf(el).join(' | '));
    assert.match(el.textContent, /Hair: Proposed person change:/);
    assert.equal(scopeOf(el), null, 'no Light touch line: the engine composed it');
    assert.equal(/not judged|so the default/.test(el.textContent), false);
    assert.equal(calls.length, 0, 'no model call ran for it');
});

test('a temporary set on hair reads the same way, and a lasting add has no "(for …)" and no scope line', async () => {
    boot();
    await track(hair({ op: 'set', text: 'cropped short' }));
    let el = cardOf(draw());
    assert.equal(summaryOf(el)[0], 'Hesk: hair changed (for 2h)');
    assert.equal(scopeOf(el), null);
    boot();
    await track(hair({ lasts: '' }));
    el = cardOf(draw());
    assert.equal(summaryOf(el)[0], 'Hesk: hair changed');
    assert.equal(scopeOf(el), null);
});

test('a new body part names itself as a new feature, with no scope line', async () => {
    boot();
    await track(hair({ target: 'fins', text: 'green fins' }));
    const el = cardOf(draw());
    assert.equal(summaryOf(el)[0], 'Hesk: Fins (new feature) (for 2h)');
    assert.equal(scopeOf(el), null);
});

test('a pick the model really gave stays on an add/set card ("Light touch: one detail"), and a full rewrite keeps its scope line', async () => {
    boot();
    await track(hair({ op: 'set', scope: 'light', why: 'one detail' }));
    assert.equal(scopeOf(cardOf(draw())), 'Light touch: one detail');
    boot();
    await track({ id: 'hesk', action: 'appearance', op: 'full', target: 'appearance', intent: 'turned into a gnoll', lasts: '30m', why: 'her whole body changed' });
    const el = cardOf(draw());
    assert.equal(scopeOf(el), 'Full rewrite: her whole body changed');
    assert.ok(summaryOf(el).every(l => /rewritten/.test(l)), summaryOf(el).join(' | '));
    boot();
    await track({ id: 'hesk', action: 'appearance', op: 'full', target: 'appearance', intent: 'turned into a gnoll', lasts: '30m' });
    assert.equal(scopeOf(cardOf(draw())), 'Full rewrite', 'a full rewrite with no why still says what it is');
});

test('the Cast pane card reads like the chat card: the same summary line, and no scope line for an engine-composed add', async () => {
    const { c } = boot();
    await track(hair());
    const play = npcPlayState(c.chat, [rec()], { clock: () => ({ elapsed: 0 }) }).find(n => n.id === 'hesk');
    const x = play.stamps.find(s => s.candidate === 'review');
    assert.ok(x, 'a pending stamp row');
    const built = stampCard(x, { who: 'Hesk', play });
    assert.deepEqual(built.desc.summary, ['Hesk: hair changed (for 2h)', 'Hesk: Looks changed (for 2h)']);
    assert.equal((built.desc.notes ?? []).some(n => n.cls === 'worldscrawl_scope'), false);
    boot();
    await track({ id: 'hesk', action: 'appearance', op: 'full', target: 'appearance', intent: 'turned into a gnoll', lasts: '30m', why: 'her whole body changed' });
    const p2 = npcPlayState(SillyTavern.getContext().chat, [rec()], { clock: () => ({ elapsed: 0 }) }).find(n => n.id === 'hesk');
    const b2 = stampCard(p2.stamps.find(s => s.candidate === 'review'), { who: 'Hesk', play: p2 });
    assert.ok(b2.desc.notes.some(n => n.cls === 'worldscrawl_scope' && n.text === 'Full rewrite: her whole body changed'));
    assert.ok(b2.desc.summary.every(l => /rewritten/.test(l)));
});

test('personReview: the scope line is dropped only for an engine-composed (not full, not heavy, not judged) change', () => {
    const base = { key: 'k', who: 'Hesk', phase: 'review', scoped: true, summary: ['x'], panelRows: [], intent: '', fields: [] };
    const note = v => (personReview({ ...base, ...v }).notes ?? []).find(n => n.cls === 'worldscrawl_scope')?.text ?? null;
    assert.equal(note({ op: 'add', why: SCOPE_NOT_JUDGED }), null);
    assert.equal(note({ op: 'set', why: '' }), null);
    assert.equal(note({ op: 'remove', why: SCOPE_NOT_JUDGED }), null);
    assert.equal(note({ op: 'add', why: 'one detail' }), 'Light touch: one detail');
    assert.equal(note({ op: 'add', heavy: true, why: SCOPE_NOT_JUDGED }), 'Full rewrite: not judged, so the default');
    assert.equal(note({ op: 'full', heavy: true, why: '' }), 'Full rewrite');
    assert.equal(note({ op: 'full', heavy: false, why: SCOPE_NOT_JUDGED }), 'Light touch: not judged, so the default', 'a full rewrite switched to light touch still says so');
    assert.equal(note({ op: '', why: SCOPE_NOT_JUDGED }), 'Light touch: not judged, so the default', 'no op known: keep the line');
    assert.equal(note({ op: 'end', why: SCOPE_NOT_JUDGED }), 'Light touch: not judged, so the default', 'an end op is not engine-composed: keep the line');
    assert.equal(engineComposed({ scoped: true, op: 'end' }), false);
    assert.equal(engineComposed({ scoped: false, op: 'add' }), false);
});

// ------------------------------------------------------------------ (b) the paper doll's region heading with a limited set of zones
const cls = (doll, region) => ['on', 'some'].filter(k => doll.el.querySelector(`.pd-region[data-region="${region}"]`).classList.contains(k));

test('only: a region heading picks just the zones that can be picked, and a second click clears them', () => {
    const got = [];
    const doll = paperDoll(makeDoc(), { anatomy: humanoid, only: ['forearm_l', 'forearm_r'], onChange: l => got.push(l) });
    const btn = doll.el.querySelector('.pd-region[data-region="arms"]');
    assert.deepEqual(cls(doll, 'arms'), []);
    btn.click();
    assert.deepEqual(doll.get(), ['forearm_l', 'forearm_r']);
    assert.deepEqual(cls(doll, 'arms'), ['on'], 'all the pickable arm zones are on: the heading is on, not partly');
    btn.click();
    assert.deepEqual(doll.get(), [], 'the second click clears them');
    assert.deepEqual(cls(doll, 'arms'), []);
    assert.deepEqual(got, [['forearm_l', 'forearm_r'], []]);
    btn.click(); doll.el.querySelector('.pd-clear').click();
    assert.deepEqual(doll.get(), []);
});

test('only: one pickable zone of the region; a partly picked region shows "some", then the heading finishes it, then clears it', () => {
    const doll = paperDoll(makeDoc(), { anatomy: humanoid, only: ['forearm_l', 'forearm_r', 'hand_l'], symmetrical: false });
    const btn = doll.el.querySelector('.pd-region[data-region="arms"]');
    doll.el.querySelector('.pd-front .pd-zone[data-zone="hand_l"]').dispatchEvent({ type: 'click' });
    assert.deepEqual(doll.get(), ['hand_l']);
    assert.deepEqual(cls(doll, 'arms'), ['some']);
    btn.click();
    assert.deepEqual(doll.get().sort(), ['forearm_l', 'forearm_r', 'hand_l']);
    assert.deepEqual(cls(doll, 'arms'), ['on']);
    btn.click();
    assert.deepEqual(doll.get(), []);
    // a zone outside `only` is never picked, by click or heading
    doll.el.querySelector('.pd-front .pd-zone[data-zone="bicep_l"]').dispatchEvent({ type: 'click' });
    assert.deepEqual(doll.get(), []);
});

test('without only, a region heading still toggles every zone of the region', () => {
    const doll = paperDoll(makeDoc(), { anatomy: humanoid });
    const btn = doll.el.querySelector('.pd-region[data-region="arms"]');
    btn.click();
    const arms = humanoid.regions.find(r => r.id === 'arms').zones.map(z => z.id);
    assert.deepEqual(doll.get().sort(), [...arms].sort());
    assert.deepEqual(cls(doll, 'arms'), ['on']);
    btn.click();
    assert.deepEqual(doll.get(), []);
});

test('toggleRegion(…, can): the zones that cannot be picked neither count nor change', () => {
    const arms = humanoid.regions.find(r => r.id === 'arms').zones.map(z => z.id);
    const can = z => z === 'forearm_l' || z === 'forearm_r';
    const on = toggleRegion(humanoid, [], 'arms', can);
    assert.deepEqual(on, ['forearm_l', 'forearm_r']);
    assert.deepEqual(toggleRegion(humanoid, on, 'arms', can), []);
    assert.deepEqual(toggleRegion(humanoid, ['forearm_l'], 'arms', can), ['forearm_l', 'forearm_r']);
    assert.equal(toggleRegion(humanoid, [], 'arms').length, arms.length, 'no can: the whole region');
    assert.deepEqual(toggleRegion(humanoid, ['hand_l'], 'arms', () => false), ['hand_l'], 'nothing pickable: nothing changes');
});

test('a body with no figure: the zone buttons of zones that cannot be picked are marked pd-na and aria-disabled, and ignore clicks', () => {
    const odd = anatomyFor({ default: 'odd', anatomies: { odd: { label: 'Odd', regions: [{ id: 'wings', label: 'Wings', zones: [{ id: 'wing_l', label: 'Left wing' }, { id: 'wing_r', label: 'Right wing' }, { id: 'tail', label: 'Tail' }] }] } } }, 'x');
    const doll = paperDoll(makeDoc(), { anatomy: odd, only: ['tail'] });
    const b = id => doll.el.querySelector(`.pd-zonelist .pd-zone[data-zone="${id}"]`);
    assert.equal(b('wing_l').classList.contains('pd-na'), true);
    assert.equal(b('wing_l').getAttribute('aria-disabled'), 'true');
    assert.equal(b('wing_r').getAttribute('aria-disabled'), 'true');
    assert.equal(b('tail').classList.contains('pd-na'), false);
    assert.equal(b('tail').getAttribute('aria-disabled'), null);
    b('wing_l').click();
    assert.deepEqual(doll.get(), []);
    b('tail').click();
    assert.deepEqual(doll.get(), ['tail']);
    // no limit: nothing is disabled
    const free = paperDoll(makeDoc(), { anatomy: odd });
    assert.equal(free.el.querySelectorAll('.pd-zonelist .pd-na').length, 0);
    assert.equal(free.el.querySelectorAll('.pd-zonelist [aria-disabled]').length, 0);
    // the humanoid figure marks them too (unchanged)
    const fig = paperDoll(makeDoc(), { anatomy: humanoid, only: ['forearm_l'] });
    assert.equal(fig.el.querySelector('.pd-front .pd-zone[data-zone="nose"]').getAttribute('aria-disabled'), 'true');
});

// ------------------------------------------------------------------ (c)-(e) the Cast editor
const world = () => { const d = tmpPath(); copytree(path.dirname(RIVERTON), d); return { dir: path.join(d, 'riverton'), server: clientDir(d) }; };
async function panelFor({ server }, { id = 'hesk', mode = '.cast-saveas', split = null } = {}) {
    const doc = makeDoc();
    const panel = castPanel(doc, {
        load: async () => server.get('/cast?world=riverton').json(), outline: async () => null, play: () => null, placeName: a => a,
        save: async () => ({ file: 'x.json' }), splitFeatures: split,
    });
    await panel.refresh();
    if (id) { panel.selectId(id, 'resolved'); panel.el.querySelectorAll(mode)[0].click(); }
    else panel.el.querySelectorAll('.cast-new')[0].click();
    return { panel, doc };
}
/** Every element whose whole text is a stringified nothing: what a null child becomes under a native append. */
const nothings = root => { const out = []; const walk = n => { for (const c of n.children ?? []) { if (!c.children.length && /^(null|undefined|false)$/.test(c.textContent.trim())) out.push(c.tag + '.' + c.className); walk(c); } }; walk(root); return out; };

for (const [name, opts] of [['Save as new', { mode: '.cast-saveas' }], ['New person', { id: null }], ['Edit in this chat', { mode: '.cast-edit' }], ['Edit schedule in this chat', { mode: '.cast-editsched' }], ['Edit outfit in this chat', { mode: '.cast-editoutfit' }]]) {
    test(`no literal "null" child anywhere in the Cast editor (${name}), before and after adding rows`, async () => {
        const { panel } = await panelFor(world(), opts);
        assert.ok(panel.el.querySelector('.castform'), 'the form is open');
        assert.deepEqual(nothings(panel.el), []);
        for (const add of ['.cf-addfeatures', '.cf-addmarks', '.cf-addworn', '.cf-addcarried', '.cf-addrelations', '.cf-addsecrets', '.cf-addfacts', '.cf-addsched']) panel.el.querySelectorAll(add)[0]?.click();
        assert.deepEqual(nothings(panel.el), []);
        // LD-23: Edit has Facts and no Worn, Edit outfit has Worn and no Facts, Edit schedule has neither; the cast file forms have both.
        const facts = panel.el.querySelector('.cf-row[data-field="facts"]'), worn = panel.el.querySelector('.cf-row[data-field="worn"]');
        const want = { '.cast-edit': [true, false], '.cast-editsched': [false, false], '.cast-editoutfit': [false, true] }[opts.mode] ?? [true, true];
        assert.deepEqual([!!facts, !!worn], want, 'which sections this form has');
        if (facts) assert.equal(/null/.test(facts.textContent), false, 'the Facts section');
        if (worn) assert.equal(/null|undefined/.test(worn.textContent), false, 'the Worn section');
        if (opts.mode === '.cast-editsched') assert.ok(panel.el.querySelectorAll('.cf-sched').length > 0, 'the schedule rows');
    });
}

test('no literal "null" after Split into features shows its preview, adjusted or not', async () => {
    const { panel } = await panelFor(world(), { split: async () => ({ ok: true, features: { hair: 'copper braids' }, notes: 'left over' }) });
    panel.el.querySelectorAll('.cf-splitbtn')[0].click();
    await flush(40);
    assert.ok(panel.el.querySelector('.cf-split-approve'), 'the preview is up');
    assert.deepEqual(nothings(panel.el), []);
    panel.el.querySelectorAll('.cf-split-adjust')[0].click();
    assert.deepEqual(nothings(panel.el), []);
});

test('the Cast panel with no cast, and a person\'s tabs, draw no "null" either', async () => {
    const w = world();
    const { panel } = await panelFor(w, { id: 'hesk', mode: '.cast-saveas' });
    panel.el.querySelectorAll('.cast-cancel')[0].click();
    assert.deepEqual(nothings(panel.el), []);
    for (const t of ['resolved', 'raw', 'state', 'warnings', 'changes']) { panel.selectId('hesk', t); assert.deepEqual(nothings(panel.el), [], t); }
});

test('the facts rows: the ✕ and the core box lead the text box on one line, and the core box has a tooltip saying what a core fact is', async () => {
    const { panel } = await panelFor(world());
    panel.el.querySelectorAll('.cf-addfacts')[0].click();
    const rows = panel.el.querySelectorAll('.cf-factsrow');
    assert.ok(rows.length >= 1);
    for (const r of rows) {
        const kids = r.children.filter(k => !/cf-err/.test(k.className));
        assert.match(kids[0].className, /pf-x/, 'the ✕ is first');
        assert.equal(kids[0].textContent, '✕');
        assert.match(kids[1].className, /cf-check/, 'the core box is next');
        assert.equal(kids[2].tag, 'input'); assert.match(kids[2].className, /cf-facts-text/, 'then the fact text');
        assert.match(r.className, /cf-listrow/);
        const cb = r.querySelector('.cf-facts-core');
        assert.equal(cb.getAttribute('title'), CORE_HELP);
        assert.equal(kids[1].getAttribute('title'), CORE_HELP);
    }
    assert.match(CORE_HELP, /^Core fact:/);
    assert.match(CORE_HELP, /\[lore\]/);
    assert.match(CORE_HELP, /240/);
});

test('every list row leads with its ✕: features, marks, carried, relations, secrets, worn items and schedule entries', async () => {
    const { panel } = await panelFor(world());
    for (const key of ['features', 'marks', 'carried', 'relations', 'secrets', 'facts']) {
        panel.el.querySelectorAll(`.cf-add${key}`)[0].click();
        const rows = panel.el.querySelectorAll(`.cf-${key}row`);
        assert.ok(rows.length >= 1, key);
        for (const r of rows) { assert.match(r.children[0].className, /pf-x/, `${key}: ✕ first`); assert.equal(r.children[0].textContent, '✕'); assert.equal(r.querySelectorAll('.pf-x').length, 1); }
    }
    panel.el.querySelectorAll('.cf-addworn')[0].click();
    const wrows = panel.el.querySelectorAll('.cf-wornrow');
    assert.ok(wrows.length >= 2);
    for (const r of wrows) { const line = r.children[0]; assert.match(line.className, /cf-worn-line/); assert.match(line.children[0].className, /cf-worn-x/, 'worn: ✕ first on the first line'); }
    panel.el.querySelectorAll('.cf-addsched')[0].click();
    const sched = panel.el.querySelectorAll('.cf-sched');
    assert.ok(sched.length >= 1);
    for (const e of sched) assert.match(e.querySelector('.cf-line1').children[0].className, /cf-schedx/, 'schedule: ✕ first');
});

test('the might-be-at chips lead with their ✕', () => {
    const doc = makeDoc();
    const resolve = a => (a ? { kind: 'unknown', text: a } : null);
    const pl = pickList(doc, { resolve, outline: null, elsewhere: [], value: 'the bar', title: 'places', onChange: () => {} });
    const chips = pl.querySelectorAll('.cf-chip');
    assert.ok(chips.length >= 1);
    for (const c of chips) assert.match(c.children[0].className, /cf-chipx/);
});

test('one shared separated-entry rule covers every list entry in the Cast panel', () => {
    const css = fs.readFileSync(new URL('../../plugin/ui/app.css', import.meta.url), 'utf8');
    const m = /(\.castform \.cf-sched,[^{]*)\{([^}]*)\}/.exec(css);
    assert.ok(m, 'the shared rule is there');
    for (const sel of ['.castform .cf-sched', '.castform .cf-item', '.castform .cf-chip', '.castform .cf-wornrow', '.castpanel .cast-sched li', '.castpanel .cast-wholist li', '.castpanel .cast-stub', '.castpanel .cast-stamps .cast-card']) assert.ok(m[1].includes(sel), sel);
    assert.match(m[2], /border: 1px solid var\(--SmartThemeBorderColor\)/);
    assert.match(m[2], /border-radius: 6px/);
    assert.match(m[2], /padding: 4px 6px/);
    // no entry type keeps its own, weaker border
    assert.equal(/\.cf-wornrow \{[^}]*border-left/.test(css), false);
    assert.match(css, /\.castform \.cf-listrow \{[^}]*display: flex;[^}]*flex-wrap: wrap/);
});

test('a person in play: the resolved tab and the "Narrator now" box draw no "null", stale gist or pending rewrite or not', async () => {
    const w = world();
    const heskRec = w.server.get('/cast?world=riverton').json().npcs.find(n => n.id === 'hesk');
    for (const over of [{}, { staleGist: true }, { appearanceHow: 'pending' }]) {
        const play = { id: 'hesk', name: heskRec.name, looks: heskRec.looks, body: heskRec.body, outfit: heskRec.outfit, appearanceHow: 'engine', staleGist: false, stamps: [], ...over };
        const doc = makeDoc();
        const panel = castPanel(doc, { load: async () => ({ npcs: [heskRec] }), outline: async () => null, play: () => [play], placeName: a => a, save: async () => ({ file: 'x.json' }) });
        await panel.refresh();
        panel.selectId('hesk', 'resolved');
        assert.deepEqual(nothings(panel.el), [], JSON.stringify(over) + ' resolved');
        panel.el.querySelectorAll('.cast-edit')[0].click();
        assert.ok(panel.el.querySelector('.cf-effective').children.length > 0, 'the Narrator now box is drawn');
        assert.deepEqual(nothings(panel.el), [], JSON.stringify(over) + ' edit');
        for (const t of ['state', 'changes']) { panel.el.querySelectorAll('.cast-cancel')[0]?.click(); panel.selectId('hesk', t); assert.deepEqual(nothings(panel.el), [], JSON.stringify(over) + ' ' + t); }
    }
});


// ------------------------------------------------------------------ tightened after the planted-bug run
// (personReview drops a non-review summary too, so the castdata guard is belt and braces; this pins the visible behaviour)
test('stampCard: reviewLines belong to a pending review only; any other candidate phase ignores them', async () => {
    const { c } = boot();
    await track(hair());
    const play = npcPlayState(c.chat, [rec()], { clock: () => ({ elapsed: 0 }) }).find(n => n.id === 'hesk');
    const x = play.stamps.find(s => s.candidate === 'review');
    assert.ok(x && x.reviewLines?.length, 'a pending review carries its summary lines');
    const lines = ['Hesk: SENTINEL changed'];
    assert.deepEqual(stampCard({ ...x, reviewLines: lines }, { who: 'Hesk', play }).desc.summary, lines, 'in review the lines are used');
    for (const candidate of ['accept', 'applied', 'none', '', undefined]) {
        const sum = stampCard({ ...x, candidate, reviewLines: lines }, { who: 'Hesk', play }).desc.summary ?? [];
        assert.equal(sum.includes(lines[0]), false, 'candidate ' + JSON.stringify(candidate) + ': ' + JSON.stringify(sum));
    }
});

test('the inspector row carries no reviewLines when the review has no lasting or no live preview', async () => {
    const { c } = boot();
    await track(hair());
    const rows = () => npcPlayState(c.chat, [rec()], { clock: () => ({ elapsed: 0 }) }).find(n => n.id === 'hesk').stamps.filter(s => s.candidate === 'review');
    assert.ok(rows()[0].reviewLines?.length, 'both previews present: the lines are there');
    const cand = c.chat.flatMap(m => m.extra?.[NPC_KEY] ?? []).map(s => s.candidate).find(k => k?.phase === 'review');
    assert.ok(cand?.lastingPreview && cand?.livePreview, 'a review with both previews');
    for (const drop of ['lastingPreview', 'livePreview']) {
        const keep = cand[drop];
        delete cand[drop];
        const r = rows();
        assert.ok(r.length >= 1, drop + ' gone: the review is still listed');
        for (const s of r) assert.equal(s.reviewLines, undefined, drop + ' gone: no summary lines');
        cand[drop] = keep;
    }
    assert.ok(rows()[0].reviewLines?.length, 'restored: the lines are back');
});

test('the who-is-here list draws no "undefined" or "false" for a missing reason, name or activity', async () => {
    const place = 'riverton:drowned_rat/bar';
    const doc = makeDoc();
    const panel = castPanel(doc, {
        load: async () => ({ npcs: [] }), outline: async () => null, play: () => null, placeName: a => a, save: async () => ({ file: 'x.json' }),
        inspect: () => ({ who: { [place]: [{ id: 'a', name: 'Ann', here: true, reason: undefined }, { id: 'b', name: 'Bo', here: false, reason: false, activity: undefined }, { id: 'c', name: undefined, here: true, reason: null, activity: false }] } }),
    });
    await panel.refresh();
    panel.selectPlace(place);
    assert.equal(panel.el.querySelectorAll('.cast-wholist li').length, 3, 'the list is drawn');
    assert.deepEqual(nothings(panel.el), []);
    assert.equal(/undefined|false|null/.test(panel.el.querySelector('.cast-wholist').textContent), false, panel.el.querySelector('.cast-wholist').textContent);
});

test('worn rows: a drag from one row is accepted (dragenter, dragover) by other rows of its own layer only', async () => {
    const { panel } = await panelFor(world());
    const rows = panel.el.querySelectorAll('.cf-wornrow').filter(r => r.getAttribute('data-layer'));
    const byLayer = {}; for (const r of rows) (byLayer[r.getAttribute('data-layer')] ??= []).push(r);
    const same = Object.values(byLayer).find(g => g.length >= 2);
    assert.ok(same, 'a layer with two items');
    const [a, b] = same;
    const other = rows.find(r => r.getAttribute('data-layer') !== a.getAttribute('data-layer'));
    assert.ok(other, 'an item in another layer');
    const fire = (el, type) => { let n = 0; for (const fn of el.listeners[type] ?? []) fn({ preventDefault() { n++; } }); return n; };
    // nothing is being dragged: no row takes anything
    for (const type of ['dragenter', 'dragover']) for (const r of [a, b, other]) assert.equal(fire(r, type), 0, 'idle ' + type);
    a.querySelector('.cf-worn-grip').listeners.dragstart[0]({});
    for (const type of ['dragenter', 'dragover']) {
        assert.equal(fire(b, type), 1, type + ' on another item of the same layer is accepted');
        assert.equal(fire(a, type), 0, type + ' on the dragged item itself is not');
        assert.equal(fire(other, type), 0, type + ' on an item of another layer is not');
    }
    assert.ok(b.listeners.dragenter?.length >= 1, 'dragenter is handled, not just dragover');
    let dropped = 0; for (const fn of b.listeners.drop) fn({ preventDefault() { dropped++; } });
    assert.equal(dropped, 1, 'the drop is cancelled too');
    a.querySelector('.cf-worn-grip').listeners.dragend?.[0]({});
    for (const type of ['dragenter', 'dragover']) assert.equal(fire(b, type), 0, 'after the drag ends ' + type);
});
