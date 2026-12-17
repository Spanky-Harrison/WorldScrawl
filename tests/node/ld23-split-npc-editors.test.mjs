// LD-23: the Cast pane's Edit is split in three. Edit is the person without their schedule and outfit; Edit schedule is the
// schedule editor on its own; Edit outfit is the outfit editor on its own (worn rows, paper doll, drag reorder, carried, outfit
// note). Each form saves only its own fields (castdata partForm) and is blocked only by its own problems (editPartOf). Every
// test runs the real castPanel on fakedom over the real world server and saves through the real chat handler
// (chatStamps -> scene.npcChatEdit) on a fresh chat. The 300px layout is checked in the e2e (tests/e2e/parts/11-cast.part).
import './ststub.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { RIVERTON, TAVERN, copytree, tmpPath, write, clientDir, isTrackerCall, pickPc } from './helpers.mjs';
import { EDIT_PARTS, editPartOf, partForm, formFromRecord, chatStamps } from '../../plugin/ui/castdata.mjs';
import { makeDoc } from './fakedom.mjs';

const ext = await import('../../extension/index.js');
const NPC = await import('../../extension/npc.mjs');
const scene = await import('../../extension/scene.mjs');
const { exitsCache } = await import('../../extension/footer.mjs');
const { rememberWorlds, loadCalendar } = await import('../../extension/clock.mjs');
const { castPanel } = await import('../../plugin/ui/castpanel.mjs');
await loadCalendar();
const { NPC_KEY, framesOf } = NPC;

const PROMPTS = JSON.parse(fs.readFileSync(new URL('../../plugin/prompts/default.json', import.meta.url), 'utf8'));
const BAR = TAVERN;
const flush = (ms = 30) => new Promise(r => setTimeout(r, ms));
const HESK = JSON.parse(fs.readFileSync(path.join(RIVERTON, 'cast', 'hesk.json'), 'utf8'));

// ---- the harness (the shape of group2.test.mjs)
const servers = new Map();
function serverFor(cards) {
    const key = JSON.stringify(cards);
    if (servers.has(key)) return servers.get(key);
    const d = tmpPath();
    copytree(path.dirname(RIVERTON), d);
    for (const card of cards) write(path.join(d, 'riverton', 'cast', `${card.id}.json`), JSON.stringify(card, null, 2));
    const sv = { server: clientDir(d), dir: path.join(d, 'riverton') };
    servers.set(key, sv);
    return sv;
}
function boot({ time = '10:00', cards = [], here = BAR } = {}) {
    exitsCache.clear();
    const { server, dir } = serverFor(cards);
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
    const c = SillyTavern.getContext();
    c.chatId = 'ld23'; c.getCurrentChatId = () => 'ld23';
    c.chatMetadata = { worldscrawl_enabled: true };
    c.saveChat = async () => {}; c.saveSettingsDebounced = () => {}; c.updateMessageBlock = () => {};
    const blocks = {};
    c.setExtensionPrompt = (key, text) => { blocks[key] = String(text ?? ''); };
    c.registerFunctionTool = () => {}; c.unregisterFunctionTool = () => {};
    c.generateRaw = async args => (isTrackerCall(args) ? '{"place": null, "people": [], "wait": null}' : '');
    Object.assign(ext.settings(), { flagNpcs: true, flagTags: true, autoKeep: false });
    c.chat = pickPc([{ is_user: false, mes: 'A quiet morning.', swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_world: { id: 'riverton', name: 'Riverton' }, worldscrawl_location: { pc: here } } }]);
    return { c, blocks, server, dir };
}
const envOf = c => scene.npcEnv(c.chat, { address: c.chat.findLast?.(m => m.extra?.worldscrawl_location?.pc)?.extra.worldscrawl_location.pc ?? BAR });
const cast = () => scene.castPack().npcs;
const folded = (c, id) => framesOf(c.chat, c.chat.length - 1, cast(), envOf(c).clock).at(-1).get(id);
const day0 = c => envOf(c).clock(0).day;
const stampsOf = (m, type) => (m.extra?.[NPC_KEY] ?? []).filter(s => s.type === type);

const allStamps = c => c.chat.flatMap(m => m.extra?.[NPC_KEY] ?? []).filter(s => s?.type !== 'ws_control'); // P1b-2: not the pick

function panelFor(server, { outline = null, play = null, chatAt = null, chatEdit = null, picks = [] } = {}) {
    const doc = makeDoc();
    const saved = [], specs = [];
    doc.defaultView.wsPick = async spec => {
        specs.push(spec);
        const next = picks.shift();
        if (next === undefined) return null;
        if (spec.multi) return next === null ? null : [].concat(next);
        return next === null ? null : String(next);
    };
    const panel = castPanel(doc, {
        load: async () => server.get('/cast?world=riverton').json(), outline: async () => outline, play: () => play?.() ?? null, placeName: a => a,
        ...(chatAt ? { chatAt } : {}), ...(chatEdit ? { chatEdit } : {}),
        save: async (npc, original, originalFile) => { saved.push(npc); const res = server.post('/cast/save?world=riverton', { json: { npc, ...(original ? { original } : {}), ...(originalFile ? { original_file: originalFile } : {}) } }); if (res.status_code >= 400) throw new Error(res.json()?.error ?? 'save failed'); return res.json(); },
    });
    return { panel, doc, saved, specs, picks };
}
function chatPanel({ c, server, live = true }) {
    const stamped = [];
    const p = panelFor(server, {
        play: () => scene.mapNpcs(c.chat, { address: BAR }), ...(live ? { chatAt: () => ({ msg: c.chat.length - 1, swipe: c.chat.at(-1).swipe_id ?? null }) } : {}),
        chatEdit: async (id, stamps, at) => { stamped.push(...stamps); const res = await scene.npcChatEdit({ chatId: 'ld23', msg: at.msg, swipe: at.swipe, id, stamps }); return { ...res, count: stamps.length }; },
    });
    return { ...p, stamped };
}
const click = el => el.click();
const input = (el, v) => { el.value = v; el.dispatchEvent({ type: 'input' }); };
const q = (p, sel) => p.panel.el.querySelectorAll(sel);
const form = p => q(p, '.castform')[0];
const fields = p => form(p).querySelectorAll('.cf-row').map(r => r.getAttribute('data-field'));
async function open(btn, { live = true } = {}) {
    const { c, server } = boot();
    const p = chatPanel({ c, server, live });
    await p.panel.refresh();
    p.panel.selectId('hesk', 'resolved');
    if (btn) click(q(p, btn)[0]);
    return { c, p };
}
async function save(p) {
    click(q(p, '.castform .cast-save')[0]);
    const review = q(p, '.cast-review')[0].textContent;
    const confirm = q(p, '.cast-confirm')[0];
    if (confirm) { click(confirm); await flush(80); }
    return review;
}
/** The folded person minus what a given part owns, to compare before and after a save. */
const SNAP = ['id', 'name', 'pronouns', 'npcKind', 'role', 'gist', 'manner', 'speech', 'says', 'wants', 'looks', 'body', 'outfit', 'appearance', 'worn', 'carried', 'unknownAs', 'aliases', 'relations', 'secrets', 'facts', 'memory', 'disposition', 'schedule'];
const snap = (c, drop = []) => { const h = folded(c, 'hesk'); return JSON.stringify(Object.fromEntries(SNAP.filter(k => !drop.includes(k)).map(k => [k, h[k] ?? null]))); };
const PROFILE_FIELDS = ['name', 'unknownAs', 'pronouns', 'gist', 'looks', 'features', 'marks', 'body', 'manner', 'says', 'relations', 'secrets', 'facts', 'memory'];
const OUTFIT_FIELDS = ['worn', 'outfitview', 'carried', 'outfit'];

// ---- the buttons
test('the header has Edit, Edit schedule and Edit outfit in that order, all disabled with no chat and all enabled with one; each opens its own titled form', async () => {
    const off = await open(null, { live: false });
    const acts = () => q(off.p, '.cast-fileacts')[0].querySelectorAll('button').map(b => b.className.split(' ').pop());
    assert.deepEqual(acts().slice(0, 3), ['cast-edit', 'cast-editsched', 'cast-editoutfit']);
    for (const sel of ['.cast-edit', '.cast-editsched', '.cast-editoutfit']) assert.equal(q(off.p, sel)[0].getAttribute('disabled'), '', sel + ' is disabled with no chat');
    const on = await open(null);
    assert.deepEqual(['.cast-edit', '.cast-editsched', '.cast-editoutfit'].map(s => [q(on.p, s)[0].textContent, q(on.p, s)[0].getAttribute('disabled')]), [['Edit', null], ['Edit schedule', null], ['Edit outfit', null]]);
    for (const [sel, part] of [['.cast-edit', 'profile'], ['.cast-editsched', 'schedule'], ['.cast-editoutfit', 'outfit']]) {
        click(q(on.p, sel)[0]);
        assert.equal(form(on.p).getAttribute('data-part'), part);
        assert.equal(form(on.p).getAttribute('data-mode'), 'chat');
        assert.match(form(on.p).className, new RegExp('castform-' + part));
        assert.equal(q(on.p, '.castform').length, 1, 'one form at a time');
        click(q(on.p, '.castform .cast-cancel')[0]);
    }
});

// ---- Edit: the profile
test('Edit omits Schedule and Outfit (no schedule rows, worn rows, paper doll, carried or outfit note) and keeps the rest of the person', async () => {
    const { p } = await open('.cast-edit');
    const f = fields(p);
    for (const k of PROFILE_FIELDS) assert.ok(f.includes(k), 'Edit shows ' + k);
    for (const k of OUTFIT_FIELDS) assert.ok(!f.includes(k), 'Edit has no ' + k);
    for (const sel of ['.cf-schedule', '.cf-sched', '.cf-addsched', '.cf-mighthelp', '.cf-wornrow', '.cf-addworn', '.cf-addcarried', '.cf-outfitview-btn']) assert.equal(form(p).querySelectorAll(sel).length, 0, 'Edit has no ' + sel);
    assert.equal(form(p).querySelectorAll('b').some(b => b.textContent === 'Schedule'), false, 'no Schedule heading');
    assert.ok(form(p).querySelectorAll('.cf-effective').length === 1, 'the narrator text box stays in Edit');
    assert.match(form(p).querySelector('.cf-modenote').textContent, /The schedule and the outfit have their own buttons\./);
});
test('Edit saves the profile only: a says change is one stamp, and the schedule and outfit are untouched', async () => {
    const { c, p } = await open('.cast-edit');
    const before = snap(c, ['says']);
    const sched = JSON.stringify(folded(c, 'hesk').schedule), outfit = JSON.stringify([folded(c, 'hesk').outfit, folded(c, 'hesk').worn, folded(c, 'hesk').carried]);
    input(form(p).querySelector('.cf-row[data-field="says"] input'), '"Three coppers, and not a bit less."');
    const review = await save(p);
    assert.match(review, /says: "Three coppers, and not a bit less\."/);
    assert.deepEqual(p.stamped.map(s => [s.type, s.field]), [['npc_fact', 'personality.says']]);
    assert.equal(folded(c, 'hesk').says, '"Three coppers, and not a bit less."');
    assert.equal(JSON.stringify(folded(c, 'hesk').schedule), sched, 'the schedule is untouched');
    assert.ok(folded(c, 'hesk').worn.length === 4 && folded(c, 'hesk').carried.length === 1);
    assert.equal(JSON.stringify([folded(c, 'hesk').outfit, folded(c, 'hesk').worn, folded(c, 'hesk').carried]), outfit, 'the outfit is untouched');
    assert.equal(snap(c, ['says']), before, 'nothing else moved');
    assert.equal(stampsOf(c.chat.at(-1), 'npc_schedule').length + stampsOf(c.chat.at(-1), 'npc_baseline').length, 0);
    assert.equal(q(p, '.castform').length, 0, 'back to the person');
});

// ---- Edit schedule
test('Edit schedule shows only the schedule editor (the same entries, Add, the Might help) and no profile or outfit fields', async () => {
    const { c, p } = await open('.cast-editsched');
    assert.deepEqual(fields(p), [], 'no profile or outfit rows');
    for (const sel of ['.cf-effective', '.cf-section', '.cf-wornrow', '.cf-outfitview-btn', '.cf-addfacts', '.cf-includeplay']) assert.equal(form(p).querySelectorAll(sel).length, 0, 'Edit schedule has no ' + sel);
    assert.equal(form(p).querySelectorAll('.cf-sched').length, folded(c, 'hesk').schedule.length, 'one row per entry');
    assert.equal(form(p).querySelectorAll('.cf-addsched').length, 1);
    assert.equal(form(p).querySelectorAll('.cf-mighthelp').length, 1);
    assert.ok(form(p).querySelectorAll('b').some(b => b.textContent === 'Schedule'));
    assert.match(form(p).querySelector('.cf-modenote').textContent, /Only the schedule is changed here/);
    assert.deepEqual(['.cast-save', '.cast-cancel'].map(s => form(p).querySelectorAll(s).length), [1, 1]);
    assert.equal(form(p).querySelector('.cast-save').textContent, 'Save in this chat');
});
test('Edit schedule saves the schedule only: one npc_schedule stamp, the profile and the outfit untouched', async () => {
    const { c, p } = await open('.cast-editsched');
    const before = snap(c, ['schedule']);
    const i = form(p).querySelectorAll('.cf-sched').findIndex(r => r.querySelectorAll('.cf-activity').length && !r.className.includes('cf-might'));
    input(form(p).querySelectorAll('.cf-sched')[i].querySelector('.cf-activity'), 'counting the till');
    const review = await save(p);
    assert.match(review, /schedule: .*counting the till/);
    assert.deepEqual(p.stamped.map(s => s.type), ['npc_schedule']);
    assert.equal(folded(c, 'hesk').schedule[i].activity, 'counting the till');
    assert.equal(snap(c, ['schedule']), before, 'identity, facts, relations, appearance and outfit did not move');
    assert.deepEqual(allStamps(c).map(s => s.type), ['npc_schedule']);
});
test('Edit schedule: an invalid entry blocks its own Save; Cancel stamps nothing, goes back to the person and drops the draft', async () => {
    const { c, p } = await open('.cast-editsched');
    const before = snap(c);
    const row = () => form(p).querySelectorAll('.cf-sched')[0];
    input(row().querySelector('.cf-activity'), '');
    assert.equal(form(p).querySelector('.cast-save').disabled, true, 'an empty activity blocks Save');
    input(row().querySelector('.cf-activity'), 'scrubbing the cellar steps');
    assert.equal(form(p).querySelector('.cast-save').disabled, false);
    click(form(p).querySelector('.cast-cancel'));
    assert.equal(q(p, '.castform').length, 0);
    assert.ok(q(p, '.tabs .tab[data-tab="resolved"]')[0].className.includes('active'), 'back on Resolved');
    assert.equal(p.stamped.length, 0);
    assert.equal(snap(c), before);
    click(q(p, '.cast-editsched')[0]);
    assert.notEqual(row().querySelector('.cf-activity').value, 'scrubbing the cellar steps', 'the draft was dropped');
});
test('Edit schedule is not blocked by a problem in a field it does not show, and Edit is not blocked by a schedule problem', async () => {
    const { p } = await open('.cast-edit');
    input(form(p).querySelector('.cf-row[data-field="gist"] input'), '');
    assert.equal(form(p).querySelector('.cast-save').disabled, true, 'an empty Who blocks Edit');
    // the same person's schedule form, with the profile draft left broken
    click(q(p, '.cast-editsched')[0]);
    assert.equal(form(p).getAttribute('data-part'), 'schedule');
    assert.equal(form(p).querySelector('.cast-save').disabled, false);
    input(form(p).querySelectorAll('.cf-sched')[0].querySelector('.cf-activity'), '');
    assert.equal(form(p).querySelector('.cast-save').disabled, true);
    click(q(p, '.cast-edit')[0]);
    assert.equal(form(p).querySelector('.cf-row[data-field="gist"] input').value, '', 'the Edit draft is its own (kept)');
    input(form(p).querySelector('.cf-row[data-field="gist"] input'), 'stern, watchful');
    assert.equal(form(p).querySelector('.cast-save').disabled, false, 'the broken schedule draft does not block Edit');
});

// ---- Edit outfit
test('Edit outfit shows only the outfit editor: worn rows by layer with the grip and ▲▼, the paper doll, carried and the outfit note', async () => {
    const { p } = await open('.cast-editoutfit');
    assert.deepEqual(fields(p), OUTFIT_FIELDS);
    for (const sel of ['.cf-effective', '.cf-sched', '.cf-addsched', '.cf-addfacts', '.cf-addfeatures']) assert.equal(form(p).querySelectorAll(sel).length, 0, 'Edit outfit has no ' + sel);
    assert.deepEqual(form(p).querySelectorAll('.cf-section').map(s => s.getAttribute('data-section')), ['outfit']);
    assert.deepEqual(form(p).querySelectorAll('.cf-worn-layerhead').map(h => h.textContent), ['Outer', 'Middle', 'Skin']);
    assert.deepEqual(form(p).querySelectorAll('.cf-wornrow').map(r => r.getAttribute('data-i')), ['2', '3', '1', '0']);
    assert.equal(form(p).querySelectorAll('.cf-worn-grip').length, 4);
    assert.equal(form(p).querySelectorAll('.cf-worn-up').length, 4);
    assert.equal(form(p).querySelectorAll('.cf-carriedrow').length, HESK.outfit.carried.length);
    click(form(p).querySelector('.cf-outfitview-btn'));
    assert.ok(form(p).querySelectorAll('.cf-outfitview .pd-zone').length > 10, 'the paper doll opens');
    assert.match(form(p).querySelector('.cf-modenote').textContent, /Only the outfit is changed here\./);
});
test('Edit outfit: drag reorder and ▲▼ work in the split form; a worn change cannot be stamped in a chat and says so, nothing is written', async () => {
    const { c, p } = await open('.cast-editoutfit');
    const before = snap(c);
    const order = () => form(p).querySelectorAll('.cf-wornrow[data-layer="outer"]').map(r => r.getAttribute('data-i'));
    assert.deepEqual(order(), ['2', '3']);
    const row = i => form(p).querySelectorAll('.cf-wornrow').find(r => r.getAttribute('data-i') === String(i));
    row(3).querySelector('.cf-worn-grip').dispatchEvent({ type: 'dragstart' });
    row(2).dispatchEvent({ type: 'drop' });
    assert.deepEqual(order(), ['3', '2'], 'the belt dragged onto the apron goes on top');
    click(row(2).querySelector('.cf-worn-up'));
    assert.deepEqual(order(), ['2', '3'], '▲ puts the apron back on top');
    click(row(2).querySelector('.cf-worn-x'));
    const review = await save(p);
    assert.match(review, /Can't change worn items in this chat/);
    assert.match(review, /Nothing changed\./);
    assert.equal(p.stamped.length, 0);
    assert.equal(snap(c), before);
});
test('Edit outfit saves the outfit only: an outfit note change is one baseline stamp, the profile and the schedule untouched', async () => {
    const { c, p } = await open('.cast-editoutfit');
    const before = snap(c, ['outfit', 'looks', 'appearance']);
    const sched = JSON.stringify(folded(c, 'hesk').schedule);
    input(form(p).querySelector('.cf-row[data-field="outfit"] textarea'), 'a black wool dress under a stained leather apron');
    const review = await save(p);
    assert.match(review, /outfit: a black wool dress/);
    assert.deepEqual(p.stamped.map(s => [s.type, s.field]), [['npc_baseline', 'outfit']]);
    const bl = stampsOf(c.chat.at(-1), 'npc_baseline');
    assert.equal(bl.length, 1, 'one baseline owner on the latest message, written by the real handler');
    assert.match(JSON.stringify(bl[0]), /"field":"outfit"/);
    assert.match(JSON.stringify(bl[0]), /a black wool dress under a stained leather apron/);
    assert.equal(folded(c, 'hesk').worn.length, 4, 'the worn items stay');
    assert.equal(JSON.stringify(folded(c, 'hesk').schedule), sched);
    assert.equal(snap(c, ['outfit', 'looks', 'appearance']), before, 'identity, facts, relations and the schedule did not move');
});
test('Edit outfit: Cancel stamps nothing, goes back to the person and drops the draft', async () => {
    const { c, p } = await open('.cast-editoutfit');
    const before = snap(c);
    input(form(p).querySelector('.cf-row[data-field="outfit"] textarea'), 'nothing but a sack');
    click(form(p).querySelector('.cast-cancel'));
    assert.equal(q(p, '.castform').length, 0);
    assert.equal(p.stamped.length, 0);
    assert.equal(snap(c), before);
    click(q(p, '.cast-editoutfit')[0]);
    assert.notEqual(form(p).querySelector('.cf-row[data-field="outfit"] textarea').value, 'nothing but a sack');
});

// ---- the cast file forms stay whole
test('New person, Save as new and Update stay one whole form: profile, outfit and schedule together, and New person creates with all three', async () => {
    const { c, p } = await open('.cast-saveas');
    for (const k of [...PROFILE_FIELDS.filter(k => k !== 'memory'), ...OUTFIT_FIELDS]) assert.ok(fields(p).includes(k), 'Save as new shows ' + k);
    assert.ok(form(p).querySelectorAll('.cf-sched').length > 0);
    assert.equal(form(p).getAttribute('data-part'), 'all');
    click(q(p, '.cast-new')[0]);
    assert.equal(form(p).getAttribute('data-part'), 'all');
    for (const k of ['name', 'id', 'gist', 'worn', 'carried', 'outfit', 'facts']) assert.ok(fields(p).includes(k), 'New person shows ' + k);
    assert.equal(form(p).querySelectorAll('.cf-addsched').length, 1);
    input(form(p).querySelector('.cf-row[data-field="name"] input'), 'Pip');
    input(form(p).querySelector('.cf-row[data-field="gist"] input'), 'A barefoot errand boy.');
    input(form(p).querySelector('.cf-row[data-field="outfit"] textarea'), 'a patched coat');
    click(form(p).querySelector('.cf-addsched'));
    const r0 = form(p).querySelectorAll('.cf-sched')[0];
    const off = r0.querySelector('.cf-offmap'); off.checked = true; off.dispatchEvent({ type: 'change' });
    input(form(p).querySelectorAll('.cf-sched')[0].querySelector('.cf-activity'), 'running errands');
    await save(p);
    assert.equal(p.saved.length, 1);
    assert.equal(p.saved[0].outfit.note, 'a patched coat');
    assert.equal(p.saved[0].schedule[0].activity, 'running errands');
    assert.equal(p.saved[0].identity.gist, 'A barefoot errand boy.');
    assert.ok(c);
});

// ---- the pure helpers
test('editPartOf: schedule keys to schedule, worn/carried/outfit keys to outfit, everything else to the profile', () => {
    assert.deepEqual(EDIT_PARTS, { schedule: ['schedule'], outfit: ['worn', 'carried', 'outfit'] });
    for (const k of ['schedule', 'schedule.0.place', 'schedule.3.options']) assert.equal(editPartOf(k), 'schedule', k);
    for (const k of ['worn', 'worn.1.garment', 'carried.0.text', 'outfit', 'worn.warn']) assert.equal(editPartOf(k), 'outfit', k);
    for (const k of ['gist', 'name', 'id', 'facts.0.text', 'relations.1.who', 'outfitview', 'schedules', 'wornout', '', null, undefined]) assert.equal(editPartOf(k), 'profile', String(k));
});
test('partForm: a part takes its own fields from the draft and every other field from the seed; all is the draft itself', () => {
    const seed = formFromRecord(HESK);
    const f = structuredClone(seed);
    f.says = 'changed'; f.gist = 'changed'; f.outfit = 'changed'; f.worn = []; f.carried = []; f.schedule = []; f.facts = [...f.facts, { text: 'new fact', core: false }];
    assert.equal(partForm(seed, f, 'all'), f);
    assert.equal(partForm(seed, f), f);
    const sp = partForm(seed, f, 'schedule');
    assert.deepEqual(sp.schedule, []); assert.equal(sp.says, seed.says); assert.equal(sp.gist, seed.gist); assert.equal(sp.outfit, seed.outfit); assert.deepEqual(sp.worn, seed.worn); assert.deepEqual(sp.facts, seed.facts);
    const op = partForm(seed, f, 'outfit');
    assert.equal(op.outfit, 'changed'); assert.deepEqual(op.worn, []); assert.deepEqual(op.carried, []); assert.deepEqual(op.schedule, seed.schedule); assert.equal(op.says, seed.says);
    const pp = partForm(seed, f, 'profile');
    assert.equal(pp.says, 'changed'); assert.equal(pp.gist, 'changed'); assert.equal(pp.facts.length, seed.facts.length + 1); assert.deepEqual(pp.schedule, seed.schedule); assert.equal(pp.outfit, seed.outfit); assert.deepEqual(pp.worn, seed.worn);
    // a field only the draft has still follows its owner
    const extra = partForm({ a: 1 }, { a: 2, outfit: 'x' }, 'schedule');
    assert.deepEqual(extra, { a: 1, outfit: undefined });
    // through chatStamps: a part saves only its own stamps
    assert.deepEqual(chatStamps(seed, sp).stamps.map(s => s.type), ['npc_schedule']);
    assert.deepEqual(chatStamps(seed, op).stamps.map(s => [s.type, s.field]), [['npc_baseline', 'outfit']]);
    assert.deepEqual(chatStamps(seed, pp).stamps.map(s => s.field ?? s.type).sort(), ['fact', 'identity.gist', 'personality.says']);
});
