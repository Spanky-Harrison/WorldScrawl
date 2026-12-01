// LD-7 M3a slice 1: body zones (plugin/catalog/anatomy.json + shared/zones.mjs), the paper-doll picker, marks `at` as a
// list of zones, and "Written from" offering age, build, size, gait, marks and notes. The server side goes through the real
// handlers (POST /cast/save, GET /cast), the editor through the real castPanel drawn with fakedom, the stale-gist rules
// through composeAppearance / resolvedCard.
import './ststub.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ANATOMY } from '../../plugin/anatomy.mjs';
import { validateRecord } from '../../plugin/npc.mjs';
import { CAPS, GIST_FIELDS, gistKeyOfTarget, renameGistKey, suggestGistFrom } from '../../plugin/shared/npc.mjs';
import { anatomyFor, anatomyIdFor, checkAnatomy, describeZones, isZone, labelOf, mirrorOf, normalizeZones, regionHeadings, toggleRegion, toggleZone, unknownZones } from '../../plugin/shared/zones.mjs';
import { FIGURE, figureZones, paperDoll } from '../../plugin/ui/paperdoll.mjs';
import { castPanel } from '../../plugin/ui/castpanel.mjs';
import { formFromRecord, recordFromForm, resolvedCard } from '../../plugin/ui/castdata.mjs';
import { composeAppearance, fallbackLooks } from '../../extension/npceffects.mjs';
import { RIVERTON, clientDir, copytree, tmpPath } from './helpers.mjs';
import { HESK_FILE } from './fixtures/hesk.v2.mjs';
import { makeDoc } from './fakedom.mjs';

const humanoid = anatomyFor(ANATOMY, 'human');
const flush = (ms = 20) => new Promise(r => setTimeout(r, ms));
const world = () => { const d = tmpPath(); copytree(path.dirname(RIVERTON), d); return { dir: path.join(d, 'riverton'), server: clientDir(d) }; };
const person = (over = {}) => ({ schema: 2, id: 'wren', name: 'Wren', identity: { gist: 'a ferry hand' }, ...over });
const save = (server, npc) => server.post('/cast/save?world=riverton', { json: { npc } });

// ---- the data and the pure helpers

test('anatomy.json: 48 zones in 7 regions, sided _l/_r pairs mirror each other, no shorthand groups', () => {
    assert.deepEqual(checkAnatomy(ANATOMY), []);
    assert.equal(humanoid.ids.length, 48);
    assert.deepEqual(regionHeadings(humanoid).map(r => [r.id, r.zones.length]), [['head', 8], ['neck', 2], ['torso_front', 5], ['pelvis', 4], ['back', 3], ['arms', 12], ['legs', 14]]);
    for (const z of humanoid.ids) {
        if (/_[lr]$/.test(z)) { const m = mirrorOf(humanoid, z); assert.ok(m && mirrorOf(humanoid, m) === z && m.slice(0, -2) === z.slice(0, -2) && m !== z, z); }
        else assert.equal(mirrorOf(humanoid, z), null, `${z} is a midline zone`);
    }
    // feet and toes are separate zones; the plural / composite names are not zones
    for (const ok of ['foot_l', 'foot_r', 'toe_l', 'toe_r', 'finger_l', 'eye_l', 'breasts', 'upper_chest', 'privates']) assert.ok(isZone(humanoid, ok), ok);
    for (const group of ['feet', 'toes', 'feet_all', 'hands_all', 'forearms', 'eyes', 'legs', 'torso', 'body', 'all', 'head', 'Eye_L']) assert.equal(isZone(humanoid, group), false, group);
    assert.deepEqual(unknownZones(humanoid, ['eye_l', 'feet_all', 'hand_r', 'x']), ['feet_all', 'x']);
    assert.equal(labelOf(humanoid, 'eye_l'), 'Left eye (with brow)');
    assert.equal(labelOf(humanoid, 'nope'), 'nope');
});

test('kind picks the anatomy: every kind is humanoid for now, an unknown kind uses the default', () => {
    for (const k of ['', undefined, 'human', ' Human ', 'humanoid', 'dragon', 'gnoll']) assert.equal(anatomyIdFor(ANATOMY, k), 'humanoid', String(k));
    assert.equal(anatomyFor(ANATOMY, 'dragon').ids.length, 48);
    const two = { ...ANATOMY, kinds: { ...ANATOMY.kinds, snake: 'serpent' }, anatomies: { ...ANATOMY.anatomies, serpent: { label: 'Serpent', regions: [{ id: 'body', label: 'Body', zones: [{ id: 'head', label: 'Head' }, { id: 'tail', label: 'Tail' }] }] } } };
    assert.deepEqual(checkAnatomy(two), []);
    assert.deepEqual(anatomyFor(two, 'snake').ids, ['head', 'tail']);
    assert.equal(anatomyFor(two, 'human').ids.length, 48);
});

test('checkAnatomy catches a broken anatomy file: a duplicate, a one-way mirror, a sided zone with no mirror, a kind pointing nowhere', () => {
    const copy = () => JSON.parse(JSON.stringify(ANATOMY));
    const head = d => d.anatomies.humanoid.regions[0].zones;
    let d = copy(); head(d).push({ id: 'scalp', label: 'Again' });
    assert.match(checkAnatomy(d).join(), /"scalp" is listed twice/);
    d = copy(); delete head(d).find(z => z.id === 'ear_l').mirror;
    assert.match(checkAnatomy(d).join(), /sided zone "ear_l" has no mirror/);
    d = copy(); head(d).find(z => z.id === 'ear_l').mirror = 'eye_r';
    assert.match(checkAnatomy(d).join(), /do not mirror each other|mirrors/);
    d = copy(); d.kinds.orc = 'orcish';
    assert.match(checkAnatomy(d).join(), /kind "orc" points at the missing anatomy/);
    d = copy(); head(d).push({ id: 'Bad-Id', label: 'x' });
    assert.match(checkAnatomy(d).join(), /must be lowercase words/);
    assert.deepEqual(checkAnatomy(null), ['anatomy data is not an object']);
});

test('zones helpers: order, no repeats, symmetry, region toggles, short phrases', () => {
    assert.deepEqual(normalizeZones(humanoid, ['toe_r', 'eye_l', 'eye_l', ' ', 5, 'feet_all', 'scalp']), ['scalp', 'eye_l', 'toe_r', 'feet_all'], 'known zones in body order, unknown ones kept at the end');
    assert.deepEqual(toggleZone(humanoid, [], 'hand_l', { symmetrical: true }), ['hand_l', 'hand_r']);
    assert.deepEqual(toggleZone(humanoid, ['hand_l', 'hand_r'], 'hand_r', { symmetrical: true }), []);
    assert.deepEqual(toggleZone(humanoid, ['hand_l'], 'hand_r', { symmetrical: true }), ['hand_l', 'hand_r'], 'the clicked side was off, so both go on');
    assert.deepEqual(toggleZone(humanoid, [], 'hand_l'), ['hand_l']);
    assert.deepEqual(toggleZone(humanoid, [], 'nose', { symmetrical: true }), ['nose'], 'a midline zone has no mirror');
    assert.deepEqual(toggleRegion(humanoid, [], 'neck'), ['neck_front', 'neck_back']);
    assert.deepEqual(toggleRegion(humanoid, ['neck_front'], 'neck'), ['neck_front', 'neck_back'], 'a partly picked region fills up first');
    assert.deepEqual(toggleRegion(humanoid, ['neck_front', 'neck_back'], 'neck'), []);
    assert.equal(toggleRegion(humanoid, [], 'arms').length, 12);
    assert.equal(describeZones(humanoid, []), 'Anywhere');
    assert.equal(describeZones(humanoid, ['hand_r', 'hand_l', 'finger_l']), 'Hands, Left fingers');
    assert.equal(describeZones(humanoid, ['eye_l']), 'Left eye (with brow)');
});

// ---- the validator, through the real handlers

test('GET /cast carries the anatomy for the editor; the shipped Hesk loads clean with marks as zone lists', () => {
    const { server } = world();
    const cast = server.get('/cast?world=riverton').json();
    assert.equal(cast.anatomy.anatomies.humanoid.regions.flatMap(r => r.zones).length, 48);
    assert.deepEqual(cast.problems, []);
    const hesk = cast.npcs.find(n => n.id === 'hesk');
    assert.deepEqual(hesk.warnings ?? [], []);
    assert.deepEqual(hesk.appearance.marks.map(m => [m.id, m.at]), [['brow-scar', ['eye_l']], ['anchor', ['chest']]]);
    assert.deepEqual(hesk.appearance.gistFrom, ['build', 'hair', 'notes']);
    for (const m of hesk.appearance.marks) assert.deepEqual(unknownZones(humanoid, m.at), []);
});

test('a mark with several zones (both hands and fingers) saves through /cast/save and reads back as the same list', () => {
    const { server, dir } = world();
    const at = ['hand_l', 'hand_r', 'finger_l', 'finger_r'];
    const r = save(server, person({ appearance: { marks: [{ id: 'burn', at, text: 'old rope burns' }] } }));
    assert.equal(r.status_code, 200, JSON.stringify(r.json()));
    assert.deepEqual(r.json().warnings ?? [], []);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'cast', 'wren.json'), 'utf8')).appearance.marks, [{ id: 'burn', at, text: 'old rope burns' }]);
    assert.deepEqual(server.get('/cast?world=riverton').json().npcs.find(n => n.id === 'wren').appearance.marks[0].at, at);
});

test('an unknown zone or a group name in marks.at is a warning that names it and still saves; a non-list is an error', () => {
    const { server, dir } = world();
    const r = save(server, person({ appearance: { marks: [{ id: 'a', at: ['eye_l', 'feet_all', 'forearms'], text: 'x' }, { id: 'b', at: ['toe_r'], text: 'y' }] } }));
    assert.equal(r.status_code, 200, JSON.stringify(r.json()));
    const warnings = (r.json().warnings ?? []).join(' | ');
    assert.match(warnings, /appearance\.marks\[0\]\.at has unknown zones "feet_all", "forearms"/);
    assert.doesNotMatch(warnings, /"eye_l"|marks\[1\]/);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'cast', 'wren.json'), 'utf8')).appearance.marks[0].at, ['eye_l', 'feet_all', 'forearms'], 'kept as written, in body order then the unknown ones');
    const bad = save(server, person({ id: 'wren2', name: 'Wren Two', appearance: { marks: [{ at: 'eye_l', text: 'x' }] } }));
    assert.equal(bad.status_code, 422);
    assert.match(JSON.stringify(bad.json()), /marks\[0\]\.at must be a list of body zones/);
    assert.equal(fs.existsSync(path.join(dir, 'cast', 'wren2.json')), false);
    assert.equal(save(server, person({ id: 'wren3', name: 'Wren Three', appearance: { marks: [{ at: ['eye_l', 3], text: 'x' }] } })).status_code, 422);
    // a mark with no `at` is fine (anywhere), and a model-written mark keeps its plain words in `where`
    const ok = save(server, person({ id: 'wren4', name: 'Wren Four', appearance: { marks: [{ id: 'lip', where: 'on her lip', text: 'a split lip' }] } }));
    assert.equal(ok.status_code, 200);
    assert.deepEqual(ok.json().warnings ?? [], []);
});

test('validateRecord with no anatomy (the extension side) checks the shape only', () => {
    const raw = person({ appearance: { marks: [{ at: ['feet_all'], text: 'x' }] } });
    assert.deepEqual(validateRecord(raw, { file: 'wren.json', anatomy: null }).warnings, []);
    assert.equal(validateRecord(raw, { file: 'wren.json' }).warnings.length, 1);
});

// ---- the paper doll

const byZone = (el, z) => el.querySelectorAll(`.pd-zone[data-zone="${z}"]`);
const clickZone = (el, z, view = 0) => byZone(el, z)[view].click();
const isOn = (el, z) => byZone(el, z).every(g => g.classList.contains('on'));

test('the figure draws every zone, front or back, with the character\'s left on the viewer\'s right from the front', () => {
    assert.deepEqual([...figureZones()].sort(), [...humanoid.ids].sort());
    const cx = (view, z) => { const g = FIGURE[view].find(([id]) => id === z)[1][0]; return g.t === 'rect' ? g.x + g.width / 2 : g.cx; };
    for (const base of ['hand', 'foot', 'forearm', 'ear']) {
        assert.ok(cx('front', `${base}_l`) > 60 && cx('front', `${base}_r`) < 60, `${base} from the front`);
        assert.ok(cx('back', `${base}_l`) < 60 && cx('back', `${base}_r`) > 60, `${base} from the back`);
    }
    // each sided zone is drawn once on each side per view it appears in, and the front and back views share the zone ids
    for (const z of ['breasts', 'abdomen', 'nose']) assert.ok(FIGURE.front.some(([id]) => id === z) && !FIGURE.back.some(([id]) => id === z), z);
    for (const z of ['buttocks', 'lower_back', 'neck_back']) assert.ok(FIGURE.back.some(([id]) => id === z) && !FIGURE.front.some(([id]) => id === z), z);
});

test('paper doll: Symmetrical is on by default; a click picks both sides and stores plain zones; off picks one', () => {
    const doc = makeDoc();
    const seen = [];
    const doll = paperDoll(doc, { anatomy: humanoid, value: [], onChange: z => seen.push(z) });
    assert.equal(doll.symmetrical(), true);
    assert.equal(doll.el.querySelector('.pd-sym').checked, true, 'the checkbox is on by default');
    clickZone(doll.el, 'eye_l');
    assert.deepEqual(doll.get(), ['eye_l', 'eye_r']);
    assert.ok(isOn(doll.el, 'eye_l') && isOn(doll.el, 'eye_r'), 'both drawn as picked, in both views');
    clickZone(doll.el, 'nose', 0);
    assert.deepEqual(seen.at(-1), ['eye_l', 'eye_r', 'nose']);
    clickZone(doll.el, 'eye_r');
    assert.deepEqual(doll.get(), ['nose'], 'a click on the other eye cleared both (symmetrical)');
    // the back view's shape toggles the same zone as the front view's
    clickZone(doll.el, 'hand_l', 0);
    assert.deepEqual(doll.get(), ['nose', 'hand_l', 'hand_r']);
    clickZone(doll.el, 'hand_r', 1);
    assert.deepEqual(doll.get(), ['nose']);
    // Symmetrical off
    const box = doll.el.querySelector('.pd-sym');
    box.checked = false; box.dispatchEvent({ type: 'change' });
    assert.equal(doll.symmetrical(), false);
    clickZone(doll.el, 'hand_l');
    assert.deepEqual(doll.get(), ['nose', 'hand_l']);
    assert.equal(isOn(doll.el, 'hand_r'), false);
    box.checked = true; box.dispatchEvent({ type: 'change' });
    assert.equal(doll.symmetrical(), true, 'the checkbox turns it back on');
    for (const list of seen) for (const z of list) assert.ok(isZone(humanoid, z), `${z} is a plain zone`);
    doll.el.querySelector('.pd-clear').click();
    assert.deepEqual(doll.get(), []);
});

test('paper doll: a region heading picks its zones (stored as plain zones), again clears them; single-select mode', () => {
    const doc = makeDoc();
    let last = null;
    const doll = paperDoll(doc, { anatomy: humanoid, value: ['neck_front'], onChange: z => { last = z; } });
    assert.deepEqual(doll.el.querySelectorAll('.pd-region').map(b => b.getAttribute('data-region')), ['head', 'neck', 'torso_front', 'pelvis', 'back', 'arms', 'legs']);
    doll.el.querySelector('.pd-region[data-region="arms"]').click();
    assert.equal(last.length, 13);
    assert.ok(last.every(z => isZone(humanoid, z)) && last.includes('finger_r') && last.includes('neck_front'));
    assert.ok(doll.el.querySelector('.pd-region[data-region="arms"]').classList.contains('on'));
    assert.ok(doll.el.querySelector('.pd-region[data-region="neck"]').classList.contains('some'));
    doll.el.querySelector('.pd-region[data-region="arms"]').click();
    assert.deepEqual(last, ['neck_front']);
    // single-select
    const one = paperDoll(makeDoc(), { anatomy: humanoid, multi: false, onChange: z => { last = z; } });
    assert.equal(one.el.querySelectorAll('.pd-region').length, 0);
    clickZone(one.el, 'hand_l'); assert.deepEqual(last, ['hand_l']);
    clickZone(one.el, 'hand_r'); assert.deepEqual(last, ['hand_r'], 'a second click picks that zone instead');
    clickZone(one.el, 'hand_r'); assert.deepEqual(last, [], 'the same zone again clears it');
    // a value with an unknown zone keeps it until cleared (the validator warns about it)
    assert.deepEqual(paperDoll(makeDoc(), { anatomy: humanoid, value: ['feet_all', 'eye_l'] }).get(), ['eye_l', 'feet_all']);
});

// ---- the editor (castPanel through fakedom)

async function panelFor({ server, dir }, id = 'hesk', mode = '.cast-saveas') {
    const doc = makeDoc();
    const saved = [];
    const panel = castPanel(doc, {
        load: async () => server.get('/cast?world=riverton').json(), outline: async () => null, play: () => null, placeName: a => a,
        save: async (npc, original, originalFile) => { saved.push(npc); const res = server.post('/cast/save?world=riverton', { json: { npc, ...(original ? { original } : {}), ...(originalFile ? { original_file: originalFile } : {}) } }); if (res.status_code >= 400) throw new Error(JSON.stringify(res.json())); return res.json(); },
    });
    await panel.refresh();
    if (id) { panel.selectId(id, 'resolved'); panel.el.querySelectorAll(mode)[0].click(); }
    return { panel, saved, doc, dir };
}
const input = (el, v) => { el.value = v; el.dispatchEvent({ type: 'input' }); };
const saveForm = async (panel) => { panel.el.querySelectorAll('.cast-save')[0].click(); panel.el.querySelectorAll('.cast-confirm')[0].click(); await flush(40); };

test('editor: the mark row says where in words and opens the paper doll; picking zones writes a multi-zone mark to the file', async () => {
    const w = world();
    const { panel, saved } = await panelFor(w);
    const rows = panel.el.querySelectorAll('.cf-marksrow');
    assert.equal(rows.length, 2);
    assert.equal(panel.el.querySelectorAll('.cf-marks-at')[0].querySelector('.cf-zones-btn').textContent, 'Where: Left eye (with brow) ▾');
    assert.equal(panel.el.querySelectorAll('.cf-marks-at')[1].querySelector('.cf-zones-btn').textContent, 'Where: Chest (around the breasts or pecs) ▾');
    assert.equal(panel.el.querySelectorAll('.paperdoll').length, 0, 'closed until asked');
    assert.equal(panel.el.querySelectorAll('.cf-marks-at input[type=text]').length, 0, 'no free-text area box any more');
    // open the first mark's doll: it starts from the stored zones
    panel.el.querySelectorAll('.cf-marks-at')[0].querySelector('.cf-zones-btn').click();
    const doll = panel.el.querySelector('.paperdoll');
    assert.ok(doll, 'the doll opens under the row');
    assert.ok(isOn(doll, 'eye_l') && !isOn(doll, 'eye_r'));
    // Symmetrical (default on): picking a hand picks both; then a finger, both sides
    clickZone(doll, 'hand_l');
    clickZone(doll, 'finger_r');
    assert.equal(panel.el.querySelectorAll('.cf-marks-at')[0].querySelector('.cf-zones-btn').textContent, 'Where: Left eye (with brow), Hands, Fingers ▾');
    assert.match(panel.el.querySelector('.cf-raw')?.textContent ?? '', /"hand_l"/, 'the raw preview follows');
    await saveForm(panel);
    assert.equal(saved.length, 1);
    assert.deepEqual(saved[0].appearance.marks.map(m => [m.id, m.at]), [['brow-scar', ['eye_l', 'hand_l', 'hand_r', 'finger_l', 'finger_r']], ['anchor', ['chest']]]);
    const files = fs.readdirSync(path.join(w.dir, 'cast')).filter(f => f !== 'hesk.json');
    assert.equal(files.length, 1);
    const onDisk = JSON.parse(fs.readFileSync(path.join(w.dir, 'cast', files[0]), 'utf8'));
    assert.deepEqual(onDisk.appearance.marks[0].at, ['eye_l', 'hand_l', 'hand_r', 'finger_l', 'finger_r']);
    // and the form reads that file back into the same zones
    assert.deepEqual(formFromRecord(onDisk).marks[0].at, ['eye_l', 'hand_l', 'hand_r', 'finger_l', 'finger_r']);
    assert.deepEqual(recordFromForm(formFromRecord(onDisk)).appearance.marks, onDisk.appearance.marks, 'a mark round-trips byte for byte');
});

test('editor: the doll\'s region heading and Symmetrical off store plain zones; a new mark row starts with no zones ("anywhere")', async () => {
    const w = world();
    const { panel, saved } = await panelFor(w);
    panel.el.querySelector('.cf-addmarks').click();
    const rows = () => panel.el.querySelectorAll('.cf-marksrow');
    assert.equal(rows().length, 3);
    const cell = () => panel.el.querySelectorAll('.cf-marks-at')[2];
    assert.equal(cell().querySelector('.cf-zones-btn').textContent, 'Where: anywhere ▾');
    input(rows()[2].querySelector('.cf-marks-text'), 'a brand on the shoulder');
    cell().querySelector('.cf-zones-btn').click();
    const doll = cell().querySelector('.paperdoll');
    const sym = doll.querySelector('.pd-sym'); sym.checked = false; sym.dispatchEvent({ type: 'change' });
    clickZone(doll, 'shoulder_r');
    assert.equal(cell().querySelector('.cf-zones-btn').textContent, 'Where: Right shoulder (top of the upper arm) ▾');
    cell().querySelector('.cf-zones-btn').click(); // closes
    assert.equal(cell().querySelectorAll('.paperdoll').length, 0);
    cell().querySelector('.cf-zones-btn').click();
    cell().querySelector('.paperdoll').querySelector('.pd-region[data-region="neck"]').click();
    await saveForm(panel);
    assert.deepEqual(saved[0].appearance.marks[2], { at: ['neck_front', 'neck_back', 'shoulder_r'], text: 'a brand on the shoulder' });
    assert.ok(saved[0].appearance.marks[2].at.every(z => isZone(humanoid, z)), 'no heading or group name is stored');
    // a mark with text and no zones saves without an `at`
    const w2 = world();
    const two = await panelFor(w2);
    two.panel.el.querySelector('.cf-addmarks').click();
    input(two.panel.el.querySelectorAll('.cf-marksrow')[2].querySelector('.cf-marks-text'), 'freckles');
    await saveForm(two.panel);
    assert.deepEqual(two.saved[0].appearance.marks[2], { text: 'freckles' });
});

test('editor: Notes has the new placeholder, and Written from lists age, build, size, gait, marks and notes beside the feature keys', async () => {
    const { panel } = await panelFor(world());
    const notes = panel.el.querySelector('[data-field="body"] textarea');
    assert.equal(notes.getAttribute('placeholder'), 'Anything physical no other field covers: a missing arm, a hunched back, a burn');
    const keys = () => panel.el.querySelectorAll('[data-field="gistFrom"] .cf-gistfrom-cb').map(c => c.getAttribute('data-key'));
    assert.deepEqual(keys(), ['hair', 'face', 'eyes', ...GIST_FIELDS]);
    const checked = () => panel.el.querySelectorAll('[data-field="gistFrom"] .cf-gistfrom-cb').filter(c => c.checked).map(c => c.getAttribute('data-key'));
    assert.deepEqual(checked(), ['hair', 'build', 'notes'], 'Hesk: her file said build, hair, notes');
});

test('editor: a new person has notes checked by default, and the suggester also ticks age, build and marks by shared words', async () => {
    const w = world();
    const { panel } = await panelFor(w, null);
    panel.el.querySelectorAll('.cast-new')[0].click();
    const checked = () => panel.el.querySelectorAll('[data-field="gistFrom"] .cf-gistfrom-cb').filter(c => c.checked).map(c => c.getAttribute('data-key'));
    assert.deepEqual(checked(), ['notes']);
    input(panel.el.querySelector('[data-field="looks"] input'), 'a stooped old man with a ragged beard and a limp');
    input(panel.el.querySelector('[data-field="age"] input'), 'seventies');
    assert.deepEqual(checked(), ['notes']);
    input(panel.el.querySelector('[data-field="age"] input'), 'old, stooped');
    input(panel.el.querySelector('[data-field="gait"] input'), 'a limp, dragging the left foot');
    panel.el.querySelector('.cf-addfeatures').click();
    input(panel.el.querySelector('.cf-features-key'), 'beard');
    input(panel.el.querySelector('.cf-features-text'), 'ragged and grey');
    assert.deepEqual(checked().sort(), ['age', 'beard', 'gait', 'notes'], 'age (stooped), gait (limp) and the beard overlap the Looks line');
    // once the author changes it, the suggester stops
    const gaitBox = panel.el.querySelectorAll('[data-field="gistFrom"] .cf-gistfrom-cb').find(c => c.getAttribute('data-key') === 'gait');
    gaitBox.checked = false; gaitBox.dispatchEvent({ type: 'change' });
    input(panel.el.querySelector('[data-field="gait"] input'), 'a limp again');
    assert.deepEqual(checked().sort(), ['age', 'beard', 'notes']);
});

test('editor: renaming a feature key moves its Written from entry with it; removing one drops it on save', async () => {
    const w = world();
    const { panel, saved } = await panelFor(w);
    const keyInputs = () => panel.el.querySelectorAll('.cf-features-key');
    assert.deepEqual(keyInputs().map(i => i.value), ['hair', 'face', 'eyes']);
    // type "hair" -> "locks" one letter at a time; the entry follows each step
    for (const v of ['hai', 'ha', 'h', '', 'l', 'lo', 'loc', 'lock', 'locks']) input(keyInputs()[0], v);
    const checked = () => panel.el.querySelectorAll('[data-field="gistFrom"] .cf-gistfrom-cb').filter(c => c.checked).map(c => c.getAttribute('data-key'));
    assert.deepEqual(checked().sort(), ['build', 'locks', 'notes']);
    assert.equal(panel.el.querySelectorAll('[data-field="gistFrom"] .cf-gistfrom-cb').some(c => c.getAttribute('data-key') === 'hair'), false, 'no orphan "hair" left');
    // remove the eyes row (not in Written from) and the renamed row's twin: an orphan entry is dropped on save
    panel.el.querySelectorAll('.cf-features .pf-x')[2].click();
    await saveForm(panel);
    assert.deepEqual(saved[0].appearance.gistFrom, ['build', 'locks', 'notes']);
    assert.deepEqual(Object.keys(saved[0].appearance.features), ['locks', 'face']);
});

test('recordFromForm drops a Written from entry that names no feature and no field (an orphan), and keeps the field names', () => {
    const f = formFromRecord(HESK_FILE);
    f.gistFrom = ['hair', 'locks', 'notes', 'marks', 'age', 'ghost'];
    assert.deepEqual(recordFromForm(f).appearance.gistFrom, ['hair', 'notes', 'marks', 'age']);
    assert.deepEqual(renameGistKey(['build', 'hair', 'notes'], 'hair', 'locks'), ['build', 'locks', 'notes']);
    assert.deepEqual(renameGistKey(['hair', 'locks'], 'hair', 'locks'), ['locks'], 'a rename onto an existing entry does not repeat it');
    assert.deepEqual(renameGistKey(['a'], 'hair', 'locks'), ['a']);
});

// ---- Written from: the stale-gist rules

const BASE = () => ({ appearance: structuredClone(HESK_FILE.appearance), worn: [], carried: [], outfitNote: '' });
const withFrom = (...keys) => { const b = BASE(); b.appearance.gistFrom = keys; b.appearance.notes = 'A burn scars her left arm.'; return b; };
const op = (o, extra = {}) => ({ op: 'set', start: 0, ...o, ...extra });

test('a lasting set on age, build, size, gait or notes marks the gist stale when it is in Written from, and the stand-in line carries its text', () => {
    const cases = [
        ['appearance.age', 'age', 'her sixties', /her sixties/],
        ['appearance.build', 'build', 'slight', /slight build/],
        ['appearance.build_detail', 'build', 'gaunt, all elbows', /gaunt, all elbows/],
        ['appearance.size', 'size', 'large', /large size/],
        ['appearance.gait', 'gait', 'a hobbling limp', /a hobbling limp/],
        ['appearance.notes', 'notes', 'Both legs gone below the knee.', /Both legs gone below the knee/],
    ];
    for (const [target, key, text, re] of cases) {
        assert.equal(gistKeyOfTarget(target), key, target);
        const on = composeAppearance(withFrom(key, 'hair'), [op({ target, text })], { elapsed: 10 });
        assert.equal(on.staleGist, true, `${target} in Written from`);
        assert.equal(on.fallback, true, target);
        assert.equal(on.needsModel, false, 'no model call');
        assert.match(on.looks, re, target);
        const off = composeAppearance(withFrom('hair'), [op({ target, text })], { elapsed: 10 });
        assert.equal(off.staleGist, false, `${target} not in Written from`);
        assert.equal(off.fallback, false, target);
        assert.equal(off.looks, HESK_FILE.appearance.gist);
        const temp = composeAppearance(withFrom(key, 'hair'), [op({ target, text, lasts: 60 })], { elapsed: 10 });
        assert.equal(temp.staleGist, false, `a temporary ${target} is no badge`);
        assert.equal(temp.fallback, true, `but it uses the stand-in line while it lasts`);
        assert.match(temp.looks, re);
        const over = composeAppearance(withFrom(key, 'hair'), [op({ target, text, lasts: 60 })], { elapsed: 61 * 60 });
        assert.equal(over.fallback, false, `${target} ran out: the gist is back`);
        assert.equal(over.looks, HESK_FILE.appearance.gist);
    }
});

test('a mark added or removed for good marks the gist stale when marks is in Written from; a Rewrite gist after it clears the badge', () => {
    const add = { op: 'add', target: 'appearance.marks+', text: 'a branded V on her cheek', markId: 'brand', start: 0 };
    const stale = composeAppearance(withFrom('marks', 'hair'), [add], { elapsed: 10 });
    assert.equal(stale.staleGist, true);
    assert.match(stale.looks, /a branded V on her cheek/, 'the stand-in line names the new mark');
    assert.match(stale.looks, /a thin white scar through her left eyebrow/, 'and the old ones');
    assert.equal(composeAppearance(withFrom('hair'), [add], { elapsed: 10 }).staleGist, false, 'marks not in Written from');
    const removed = composeAppearance(withFrom('marks'), [{ op: 'remove', target: 'appearance.marks.anchor', start: 0 }], { elapsed: 10 });
    assert.equal(removed.staleGist, true);
    assert.doesNotMatch(removed.looks, /anchor/);
    const tempMark = composeAppearance(withFrom('marks'), [{ ...add, lasts: 30 }], { elapsed: 10 });
    assert.equal(tempMark.staleGist, false);
    assert.equal(tempMark.fallback, true);
    const rewritten = composeAppearance(withFrom('marks'), [add, op({ target: 'appearance.gist', text: 'a big woman with a branded cheek', start: 5 })], { elapsed: 10 });
    assert.equal(rewritten.staleGist, false, 'the gist was rewritten after the change');
    assert.equal(rewritten.looks, 'a big woman with a branded cheek');
    const notesThenGist = composeAppearance(withFrom('notes'), [op({ target: 'appearance.notes', text: 'No left arm.' }), op({ target: 'appearance.gist', text: 'a one-armed landlady', start: 5 })], { elapsed: 10 });
    assert.equal(notesThenGist.staleGist, false);
});

test('fallbackLooks reads each Written from key: a feature, age, build detail (or the build word), size, gait, every mark, notes', () => {
    const a = { ...HESK_FILE.appearance, notes: 'A missing finger on the right hand. Calluses.' };
    assert.equal(fallbackLooks(a, ['age'], []), 'late forties');
    assert.equal(fallbackLooks(a, ['build'], []), 'heavy build, raw-boned, broad through the shoulders from years of hauling casks');
    assert.equal(fallbackLooks({ build: 'heavy' }, ['build'], []), 'heavy build');
    assert.equal(fallbackLooks({ build_detail: 'gaunt' }, ['build'], []), 'gaunt');
    assert.equal(fallbackLooks(a, ['size'], []), 'medium size');
    assert.equal(fallbackLooks(a, ['gait'], []), 'a heavy, unhurried walk');
    assert.equal(fallbackLooks(a, ['marks'], []), 'a thin white scar through her left eyebrow, a faded anchor tattoo over her heart');
    assert.equal(fallbackLooks(a, ['notes'], []), 'A missing finger on the right hand', 'the first clause only');
    assert.equal(fallbackLooks(a, ['eyes', 'notes'], ['soaked']), 'pale grey, A missing finger on the right hand (now soaked)');
    assert.equal(fallbackLooks(a, ['height', 'ghost'], []), '', 'height and a key that names nothing add nothing');
    // a feature with the same name as a field wins where both exist
    assert.equal(fallbackLooks({ build: 'heavy', features: { build: 'barrel-chested' } }, ['build'], []), 'barrel-chested');
});

test('suggestGistFrom: notes always; age, build, size, gait and marks by shared words, beside the feature keys', () => {
    const a = HESK_FILE.appearance;
    assert.deepEqual(suggestGistFrom('', {}, {}), ['notes']);
    assert.deepEqual(suggestGistFrom('a big, raw-boned woman in her late forties with long copper braids', a.features, a), ['hair', 'age', 'build', 'notes']);
    assert.deepEqual(suggestGistFrom('a scar over the left eyebrow', a.features, a), ['marks', 'notes']);
    assert.equal(suggestGistFrom('x', {}, {}).length <= CAPS.gistFrom, true);
});

test('Cast pane: the Looks row names a change to size, gait, notes or marks as a source, not only features, age and build', () => {
    const rec = { ok: true, ...HESK_FILE, id: 'hesk', file: 'hesk.json', looks: HESK_FILE.appearance.gist, body: '', outfit: '' };
    for (const [target, hit] of [['appearance.size', true], ['appearance.gait', true], ['appearance.notes', true], ['appearance.marks+', true], ['appearance.marks.anchor', true], ['appearance.build_detail', true], ['appearance.age', true], ['appearance.features.hair', true], ['appearance.height', false], ['outfit.note', false]]) {
        const play = { id: 'hesk', looks: 'x', body: 'y', outfit: 'z', appearanceHow: 'engine', stamps: [{ type: 'npc_appearance', msg: 7, target }] };
        const looks = resolvedCard(rec, play).find(r => r.key === 'Looks');
        assert.equal(/message #7/.test(looks.source), hit, `${target}: ${looks.source}`);
    }
});
