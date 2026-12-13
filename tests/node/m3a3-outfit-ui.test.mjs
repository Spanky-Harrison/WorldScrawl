// LD-7 M3a slice 3: the Cast editor's worn-item rows and the paper-doll stack view. The catalog comes from GET /cast (the
// packs world.json names; never `core` by name), the helpers in plugin/ui/wornrows.mjs, and the real castPanel drawn with
// fakedom, saving through the real POST /cast/save handler.
import './ststub.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ANATOMY } from '../../plugin/anatomy.mjs';
import { loadCatalog } from '../../plugin/catalog.mjs';
import { wornWarnings } from '../../plugin/shared/npc.mjs';
import { stackAt } from '../../plugin/shared/outfit.mjs';
import { anatomyFor, isZone } from '../../plugin/shared/zones.mjs';
import { castPanel } from '../../plugin/ui/castpanel.mjs';
import { formFromRecord, formWarnings, recordFromForm } from '../../plugin/ui/castdata.mjs';
import { paperDoll } from '../../plugin/ui/paperdoll.mjs';
import { coverableZones, dropOn, ensureRowId, garmentOptions, layerChoice, layerGroups, moveInLayer, outfitPicture, placeAbove, rowKind, rowLayout, rowNotes, searchGarments, setRowBare, setRowGarment, setRowLayer, setRowToggle, stackLine, zoneStack, zoneStates } from '../../plugin/ui/wornrows.mjs';
import { RIVERTON, clientDir, copytree, tmpPath } from './helpers.mjs';
import { makeDoc } from './fakedom.mjs';

const CAT = loadCatalog(RIVERTON).data;
const HESK = JSON.parse(fs.readFileSync(path.join(RIVERTON, 'cast', 'hesk.json'), 'utf8'));
const humanoid = anatomyFor(ANATOMY, 'human');
const ctx = (extra = {}) => ({ catalog: CAT, anatomy: ANATOMY, kind: 'human', ...extra });
const row = (garment, rest = {}, more = {}) => ({ garment, text: '', color: '', material: '', note: '', where: '', rest: { ...rest }, ...more });
const flush = (ms = 20) => new Promise(r => setTimeout(r, ms));
const world = (edit = null) => {
    const d = tmpPath(); copytree(path.dirname(RIVERTON), d);
    const dir = path.join(d, 'riverton');
    if (edit) { const f = path.join(dir, 'world.json'); const wj = JSON.parse(fs.readFileSync(f, 'utf8')); edit(wj); fs.writeFileSync(f, JSON.stringify(wj, null, 2)); }
    return { dir, server: clientDir(d) };
};

// ---- the catalog on GET /cast follows world.json

test('GET /cast carries the world\'s catalog from its catalog_packs, never core by name', () => {
    const cast = world().server.get('/cast?world=riverton').json();
    assert.deepEqual(cast.catalog.packs, ['core']);
    assert.ok(cast.catalog.garments.peasant_dress && cast.catalog.garments.cloak, 'the packs named in world.json');
    assert.ok(cast.catalog.colors.black && cast.catalog.materials.lace);
    assert.deepEqual(cast.catalog_problems, []);
    // a world that names no packs gets no garments; one naming a pack that does not exist lists a problem
    const none = world(wj => { wj.catalog_packs = []; }).server.get('/cast?world=riverton').json();
    assert.deepEqual(none.catalog.packs, []);
    assert.deepEqual(Object.keys(none.catalog.garments), []);
    const absent = world(wj => { delete wj.catalog_packs; }).server.get('/cast?world=riverton').json();
    assert.deepEqual(Object.keys(absent.catalog.garments), [], 'no catalog_packs: no garments (core is not assumed)');
    const odd = world(wj => { wj.catalog_packs = ['nosuchpack']; }).server.get('/cast?world=riverton').json();
    assert.deepEqual(odd.catalog.packs, []);
    assert.match(odd.catalog_problems.join(' '), /catalog pack "nosuchpack"/);
});

// ---- the pure helpers

test('garment picker list: the catalog by name, searched over names, aliases and ids', () => {
    const all = garmentOptions(CAT);
    assert.equal(all.length, Object.keys(CAT.garments).length);
    assert.deepEqual(all.map(o => o.name), [...all.map(o => o.name)].sort((a, b) => a.localeCompare(b)));
    assert.deepEqual(searchGarments(CAT, 'frock').map(o => o.id), ['peasant_dress'], 'an alias finds it');
    assert.deepEqual(searchGarments(CAT, 'MANTLE').map(o => o.id), ['cloak', 'lace_mantle']);
    assert.ok(searchGarments(CAT, 'power armour').some(o => o.id === 'power_armour'));
    assert.deepEqual(searchGarments(CAT, 'zzz'), []);
    assert.equal(searchGarments(CAT, '').length, all.length);
    assert.deepEqual(garmentOptions(null), []);
    assert.deepEqual(garmentOptions({ garments: { x: { name: 'X', layers: ['inner'] } } }).map(o => o.id), ['x'], 'whatever the world loaded');
});

test('layer choice: limited to the garment\'s layers; occupies and one-layer garments are fixed', () => {
    assert.deepEqual(layerChoice(row('tshirt'), CAT), { fixed: null, options: ['skin', 'inner'], value: '' });
    assert.deepEqual(layerChoice(row('tshirt', { layer: 'inner' }), CAT).value, 'inner');
    assert.deepEqual(layerChoice(row('tshirt', { layer: 'drape' }), CAT).value, '', 'a layer it cannot take reads as auto');
    assert.deepEqual(layerChoice(row('power_armour'), CAT).fixed, ['inner', 'middle', 'outer', 'drape']);
    assert.deepEqual(layerChoice(row('apron'), CAT).fixed, ['outer']);
    assert.deepEqual(layerChoice(row('belt'), CAT).options, ['middle', 'outer']);
    assert.deepEqual(layerChoice(row('doublet'), CAT), { fixed: null, options: [], value: '' }, 'not in the catalog: no layer');
    const r = row('tshirt');
    setRowLayer(r, 'inner', CAT); assert.equal(r.rest.layer, 'inner');
    setRowLayer(r, 'drape', CAT); assert.equal('layer' in r.rest, false, 'not allowed: nothing written (auto)');
    setRowLayer(r, 'skin', CAT); setRowLayer(r, '', CAT); assert.equal('layer' in r.rest, false);
    const armour = row('power_armour');
    setRowLayer(armour, 'outer', CAT); assert.equal('layer' in armour.rest, false, 'a fixed garment never gets a written layer');
});

test('bare zones: only zones the garment covers (or a toggle adds), plain zone ids in body order', () => {
    const dress = row('peasant_dress');
    setRowBare(dress, ['forearm_r', 'hand_l', 'forearm_l', 'forearms', 'arms'], CAT, ANATOMY);
    assert.deepEqual(dress.rest.bare, ['forearm_l', 'forearm_r'], 'hand_l is not covered; group names are never stored');
    for (const z of dress.rest.bare) assert.ok(isZone(humanoid, z));
    setRowBare(dress, [], CAT, ANATOMY);
    assert.equal('bare' in dress.rest, false, 'an empty list is not written');
    const cloak = row('cloak');
    assert.ok(coverableZones(cloak, CAT, ANATOMY).includes('scalp'), 'the hood\'s zones can be bared too');
    assert.deepEqual(coverableZones(row('belt'), CAT, ANATOMY), []);
    assert.deepEqual(coverableZones(row('doublet'), CAT, ANATOMY), []);
});

test('toggles and switching garment: only the garment\'s own toggles; a new garment drops what it cannot keep', () => {
    const r = row('cloak');
    setRowToggle(r, 'hood', true, CAT); assert.deepEqual(r.rest.toggled, ['hood']);
    setRowToggle(r, 'visor', true, CAT); assert.deepEqual(r.rest.toggled, ['hood'], 'not a cloak toggle');
    setRowToggle(r, 'hood', false, CAT); assert.equal('toggled' in r.rest, false);
    const t = row('tshirt', { layer: 'inner', toggled: ['hood'], bare: ['bicep_l', 'shin_l'], id: 'top' }, { color: 'red', note: 'faded' });
    setRowGarment(t, 'cloak', CAT, ANATOMY);
    assert.equal(t.garment, 'cloak');
    assert.deepEqual(t.rest, { toggled: ['hood'], bare: ['bicep_l'], id: 'top' }, 'the inner layer and shin_l go; the hood and bicep stay');
    assert.equal(t.color, 'red'); assert.equal(t.note, 'faded');
    const text = row('', {}, { text: 'a strange brass harness' });
    assert.equal(rowKind(text, CAT), 'text');
    setRowGarment(text, 'vest_that_is_not_there', CAT, ANATOMY);
    assert.equal(text.garment, '', 'an id the catalog lacks is not picked');
    setRowGarment(text, 'tabard', CAT, ANATOMY);
    assert.equal(text.garment, 'tabard'); assert.equal(text.text, '');
    assert.equal(rowKind(row('doublet'), CAT), 'unknown');
    assert.equal(rowKind(row('', { covers: ['chest'], layers: ['drape'] }, { text: 'harness' }), CAT), 'inline');
});

test('layer groups: outermost layer first, the top item first, the same order as the narrator\'s stack', () => {
    const f = formFromRecord(HESK);
    assert.deepEqual(layerGroups(f.worn, ctx()).map(g => [g.layer, g.rows]), [['outer', [2, 3]], ['middle', [1]], ['skin', [0]]]);
    const rows = [row('tabard', { id: 'tabard' }), row('cloak', { id: 'cloak' }), row('', {}, { text: 'a brass harness' }), row('doublet')];
    const groups = layerGroups(rows, ctx());
    assert.deepEqual(groups.map(g => [g.layer, g.rows]), [['drape', [1, 0]], ['', [2, 3]]], 'the cloak covers more, so it is on top; text and unknown items have no layer');
    const armour = layerGroups([row('power_armour')], ctx());
    assert.deepEqual([armour[0].layer, armour[0].also], ['drape', ['inner', 'middle', 'outer']]);
    // the group order agrees with stackAt at a zone both cover
    const layout = rowLayout(rows, ctx());
    assert.deepEqual(stackAt(layout, 'mid_back').map(it => it.order), [1, 0]);
});

test('reorder inside a layer writes above: up, down and a drop; ids are written when needed', () => {
    const rows = [row('tabard'), row('cloak')];
    assert.equal(moveInLayer(rows, 0, -1, ctx()), true, 'the tabard goes over the cloak');
    assert.deepEqual(rows[0].rest, { id: 'tabard', above: 'cloak' });
    assert.deepEqual(rows[1].rest, { id: 'cloak' });
    assert.equal(rows[0].order[0], 'id', 'a written id comes first in the item');
    assert.deepEqual(layerGroups(rows, ctx())[0].rows, [0, 1]);
    assert.deepEqual(stackAt(rowLayout(rows, ctx()), 'upper_back').map(it => it.id), ['tabard', 'cloak'], 'the narrator\'s stack follows');
    assert.equal(moveInLayer(rows, 0, -1, ctx()), false, 'already on top');
    // down again: the cloak goes on top, and the tabard's old override is dropped so they do not fight
    assert.equal(moveInLayer(rows, 0, 1, ctx()), true);
    assert.deepEqual(rows[1].rest, { id: 'cloak', above: 'tabard' });
    assert.equal('above' in rows[0].rest, false);
    assert.deepEqual(stackAt(rowLayout(rows, ctx()), 'upper_back').map(it => it.id), ['cloak', 'tabard']);
    // a drop: dragging the tabard onto the cloak takes its place
    assert.equal(dropOn(rows, 0, 1, ctx()), true);
    assert.deepEqual(layerGroups(rows, ctx())[0].rows, [0, 1]);
    assert.equal(rows[0].rest.above, 'cloak');
    // items in different layers are never ordered by above
    const mixed = [row('cloak'), row('peasant_dress')];
    assert.equal(placeAbove(mixed, 1, 0, ctx()), false);
    assert.equal(dropOn(mixed, 1, 0, ctx()), false);
    assert.equal('above' in mixed[1].rest, false);
    // ids stay unique
    const two = [row('cloak'), row('cloak'), row('tabard')];
    assert.equal(ensureRowId(two, 1), 'cloak-2');
    assert.equal(ensureRowId(two, 1), 'cloak-2', 'once written, kept');
});

test('row notes: a clash on a layer, a strict garment, an id not in the catalog, a layer it cannot take', () => {
    const notes = rowNotes([row('cloak'), row('tabard'), row('doublet'), row('apron', { layer: 'drape' })], ctx());
    assert.match(notes[0].join(), /clashes with the tabard on the drape layer \(3 zones\)/);
    assert.match(notes[1].join(), /clashes with the cloak/);
    assert.match(notes[2].join(), /"doublet" is not in this world's catalog \(packs: core\); kept as written/);
    assert.match(notes[3].join(), /the drape layer is not one it can take/);
    const strict = rowNotes([row('peasant_dress'), row('power_armour')], ctx());
    assert.match(strict[1].join(), /strict/);
    assert.deepEqual(rowNotes(formFromRecord(HESK).worn, ctx()), {}, 'Hesk as shipped: nothing to say');
});

test('zone stack: skin to drape, what is seen, bare overrides, marks hidden or hinted, clashes', () => {
    const f = formFromRecord(HESK);
    const app = HESK.appearance;
    const chest = zoneStack(f.worn, 'chest', ctx({ appearance: app }));
    assert.deepEqual(chest.items.map(e => [e.id, e.layer, e.mode]), [['dress', 'middle', 'full']]);
    assert.equal(chest.state, 'covered');
    assert.deepEqual(chest.marks, [{ id: 'anchor', text: 'a faded anchor tattoo over her heart', shows: 'hidden' }], 'the anchor under the opaque dress is hidden');
    const belly = zoneStack(f.worn, 'abdomen', ctx({ appearance: app }));
    assert.deepEqual(belly.items.map(e => [e.id, e.layer, e.mode]), [['shift', 'skin', 'hidden'], ['dress', 'middle', 'hidden'], ['apron', 'outer', 'full']], 'skin first, drape last');
    assert.equal(stackLine(belly.items[2]), 'Outer · brown leather apron (opaque) — seen');
    const arm = zoneStack(f.worn, 'forearm_l', ctx({ appearance: app }));
    assert.deepEqual(arm.items, []);
    assert.deepEqual(arm.bared, [{ row: 1, name: 'black wool peasant dress' }], 'rolled sleeves');
    assert.equal(arm.state, 'bare');
    const eye = zoneStack(f.worn, 'eye_l', ctx({ appearance: app }));
    assert.deepEqual(eye.marks.map(m => m.shows), ['visible']);
    assert.deepEqual(eye.features.map(x => x.key).sort(), ['eyes', 'face']);
    // lace (translucent) over the chest: the tattoo is hinted; sheer: visible
    const lace = structuredClone(f.worn); lace[1].rest.transparency = 'translucent';
    const laced = zoneStack(lace, 'chest', ctx({ appearance: app }));
    assert.deepEqual([laced.state, laced.skin, laced.marks[0].shows], ['hint', 'hint', 'hinted']);
    const sheer = structuredClone(f.worn); sheer[1].rest.transparency = 'sheer';
    assert.deepEqual(zoneStack(sheer, 'chest', ctx({ appearance: app })).marks[0].shows, 'visible');
    // a clash shows at the zone and paints it
    const clash = [row('cloak', { id: 'cloak' }), row('tabard', { id: 'tabard' })];
    const back = zoneStack(clash, 'mid_back', ctx());
    assert.deepEqual(back.clashes, [{ a: 'cloak', b: 'tabard', layer: 'drape', strict: false }]);
    assert.deepEqual(back.items.map(e => [e.id, e.mode]), [['tabard', 'hidden'], ['cloak', 'full']], 'the tabard is under the cloak (opaque)');
    const states = zoneStates(clash, ctx());
    assert.equal(states.mid_back, 'clash');
    assert.equal(states.shoulder_l, 'covered');
    assert.equal(states.nose, 'bare');
    assert.match(outfitPicture(clash, ctx()).title('mid_back'), /^Mid back.*: clash \(top: cloak\)$/i);
});

test('formWarnings with the catalog: the validator\'s clash, strict and gist-names-a-garment warnings, live', () => {
    const f = formFromRecord(HESK);
    assert.equal(formWarnings(f, { catalog: CAT, anatomy: ANATOMY })['worn.warn'], undefined, 'Hesk is clean');
    f.worn.push(row('power_armour'));
    f.looks = 'a big woman in a black peasant dress';
    const w = formWarnings(f, { catalog: CAT, anatomy: ANATOMY })['worn.warn'];
    assert.match(w, /allows nothing else there \(strict\)/);
    assert.match(w, /The Looks line names the garment "peasant dress"/);
    assert.doesNotMatch(w, /^: |outfit\.worn[[:]|appearance\.gist/);
    assert.equal(formWarnings(f, {})['worn.warn'], undefined, 'no catalog loaded: nothing claimed');
    assert.deepEqual(wornWarnings(null, { catalog: CAT }), { errors: [], warnings: [] });
});

test('paper doll `only`: zones outside the list are greyed and ignore clicks; a region picks only allowed zones', () => {
    let last = null;
    const doll = paperDoll(makeDoc(), { anatomy: humanoid, only: ['forearm_l', 'forearm_r', 'elbow_l', 'elbow_r'], onChange: z => { last = z; } });
    const zone = z => doll.el.querySelectorAll(`.pd-zone[data-zone="${z}"]`);
    assert.ok(zone('hand_l')[0].classList.contains('pd-na'));
    zone('hand_l')[0].click();
    assert.equal(last, null, 'a zone the garment does not cover does nothing');
    zone('forearm_l')[0].click();
    assert.deepEqual(last, ['forearm_l', 'forearm_r']);
    doll.el.querySelector('.pd-region[data-region="arms"]').click();
    assert.deepEqual(last, ['elbow_l', 'elbow_r', 'forearm_l', 'forearm_r']);
    assert.equal(doll.el.querySelectorAll('.pd-region[data-region="head"]').length, 0, 'a region with nothing allowed has no button');
});

test('paper doll inspect mode: zones painted by state, a click selects one zone, nothing is stored', () => {
    const picks = [];
    const st = { chest: 'covered', mid_back: 'clash' };
    const doll = paperDoll(makeDoc(), { anatomy: humanoid, inspect: { stateOf: z => st[z] ?? 'bare', titleOf: z => `tip ${z}`, onPick: z => picks.push(z) } });
    assert.equal(doll.el.querySelectorAll('.pd-region').length, 0);
    assert.equal(doll.el.querySelectorAll('.pd-sym').length, 0);
    const g = z => doll.el.querySelectorAll(`.pd-zone[data-zone="${z}"]`)[0];
    assert.ok(g('chest').classList.contains('pd-st-covered'));
    assert.ok(g('mid_back').classList.contains('pd-st-clash'));
    assert.ok(g('nose').classList.contains('pd-st-bare'));
    assert.equal(g('chest').querySelector('title').textContent, 'tip chest');
    g('chest').click();
    assert.deepEqual(picks, ['chest']);
    assert.equal(doll.selected(), 'chest');
    assert.ok(g('chest').classList.contains('on'));
    g('nose').click();
    assert.ok(!g('chest').classList.contains('on') && g('nose').classList.contains('on'), 'one zone at a time');
    st.nose = 'covered'; doll.refresh();
    assert.ok(g('nose').classList.contains('pd-st-covered') && !g('nose').classList.contains('pd-st-bare'));
});

// ---- the editor (castPanel through fakedom, saving through the real handler)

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
const change = (el, v) => { if (v !== undefined) el.value = v; el.dispatchEvent({ type: 'change' }); };
const saveForm = async panel => { panel.el.querySelectorAll('.cast-save')[0].click(); panel.el.querySelectorAll('.cast-confirm')[0].click(); await flush(40); };
const wornRow = (panel, i) => panel.el.querySelectorAll('.cf-wornrow').find(r => r.getAttribute('data-i') === String(i));
const newFile = dir => JSON.parse(fs.readFileSync(path.join(dir, 'cast', fs.readdirSync(path.join(dir, 'cast')).find(f => f !== 'hesk.json')), 'utf8'));

test('editor: Hesk\'s worn items as rows grouped by layer; an unchanged save writes the same outfit', async () => {
    const w = world();
    const { panel, saved, dir } = await panelFor(w);
    assert.deepEqual(panel.el.querySelectorAll('.cf-worn-layerhead').map(h => h.textContent), ['Outer', 'Middle', 'Skin']);
    assert.deepEqual(panel.el.querySelectorAll('.cf-wornrow').map(r => r.getAttribute('data-i')), ['2', '3', '1', '0'], 'top first inside each layer');
    assert.deepEqual(panel.el.querySelectorAll('.cf-worn-garment').map(s => s.value), ['apron', 'belt', 'peasant_dress', 'chemise']);
    assert.equal(wornRow(panel, 2).querySelector('.cf-worn-layerfixed').textContent, 'Layer: Outer');
    assert.equal(wornRow(panel, 3).querySelector('.cf-worn-layer').value, 'outer', 'the belt can take middle or outer: a select');
    assert.deepEqual(wornRow(panel, 3).querySelector('.cf-worn-layer').querySelectorAll('option').map(o => o.getAttribute('value')), ['', 'middle', 'outer']);
    assert.equal(wornRow(panel, 1).querySelector('.cf-worn-bare').textContent, 'Bare: Forearms ▾');
    assert.equal(wornRow(panel, 3).querySelectorAll('.cf-worn-bare').length, 0, 'the belt covers nothing: no bare button');
    assert.ok(panel.el.querySelector('.cf-colorlist').querySelectorAll('option').some(o => o.getAttribute('value') === 'black'));
    assert.ok(panel.el.querySelector('.cf-materiallist').querySelectorAll('option').some(o => o.getAttribute('value') === 'lace'));
    assert.equal(panel.el.querySelector('[data-for="worn.warn"]').textContent, '');
    await saveForm(panel);
    assert.equal(saved.length, 1);
    assert.deepEqual(newFile(dir).outfit, HESK.outfit, 'byte for byte');
});

test('editor: add a cloak and a tabard, hood up, reorder, bare a sleeve, lace; save writes it and the doll reads it back', async () => {
    const w = world();
    const { panel, saved, dir } = await panelFor(w);
    // add a worn item: search the catalog and pick the cloak
    panel.el.querySelector('.cf-addworn').click();
    let r = wornRow(panel, 4);
    input(r.querySelector('.cf-worn-gsearch'), 'mantle');
    assert.deepEqual(r.querySelector('.cf-worn-garment').querySelectorAll('option').map(o => o.getAttribute('value')), ['', 'cloak', 'lace_mantle'], 'the search narrows the list');
    change(r.querySelector('.cf-worn-garment'), 'cloak');
    r = wornRow(panel, 4);
    assert.equal(r.getAttribute('data-layer'), 'drape');
    input(r.querySelector('.cf-worn-color'), 'grey');
    input(r.querySelector('.cf-worn-material'), 'wool');
    const hood = r.querySelector('.cf-worn-toggle');
    assert.equal(hood.getAttribute('data-toggle'), 'hood');
    hood.checked = true; change(hood);
    // a tabard: it clashes with the cloak on the drape layer, which the row and the warning line say
    panel.el.querySelector('.cf-addworn').click();
    change(wornRow(panel, 5).querySelector('.cf-worn-garment'), 'tabard');
    assert.match(wornRow(panel, 5).querySelector('.cf-worn-warn').textContent, /clashes with the cloak on the drape layer/);
    assert.match(panel.el.querySelector('[data-for="worn.warn"]').textContent, /both take the drape layer/);
    assert.deepEqual(panel.el.querySelectorAll('.cf-wornrow').filter(x => x.getAttribute('data-layer') === 'drape').map(x => x.getAttribute('data-i')), ['4', '5'], 'the cloak covers more: on top');
    assert.equal(wornRow(panel, 4).querySelector('.cf-worn-up').disabled, true);
    wornRow(panel, 5).querySelector('.cf-worn-up').click();
    assert.deepEqual(panel.el.querySelectorAll('.cf-wornrow').filter(x => x.getAttribute('data-layer') === 'drape').map(x => x.getAttribute('data-i')), ['5', '4'], '▲ puts the tabard on top');
    // a drag inside the layer: the cloak dropped on the tabard goes back on top
    wornRow(panel, 4).querySelector('.cf-worn-grip').dispatchEvent({ type: 'dragstart' });
    wornRow(panel, 5).dispatchEvent({ type: 'drop' });
    assert.deepEqual(panel.el.querySelectorAll('.cf-wornrow').filter(x => x.getAttribute('data-layer') === 'drape').map(x => x.getAttribute('data-i')), ['4', '5']);
    // bare the dress's left elbow too (the doll only takes zones the dress covers)
    wornRow(panel, 1).querySelector('.cf-worn-bare').click();
    const doll = wornRow(panel, 1).querySelector('.paperdoll');
    assert.ok(doll.querySelectorAll('.pd-zone[data-zone="hand_l"]')[0].classList.contains('pd-na'));
    doll.querySelector('.pd-sym').checked = false; doll.querySelector('.pd-sym').dispatchEvent({ type: 'change' });
    doll.querySelectorAll('.pd-zone[data-zone="elbow_l"]')[0].click();
    doll.querySelectorAll('.pd-zone[data-zone="hand_l"]')[0].click();
    assert.equal(wornRow(panel, 1).querySelector('.cf-worn-bare').textContent, 'Bare: Left elbow, Forearms ▾');
    // lace over the chest: the transparency override, under More
    change(wornRow(panel, 1).querySelector('.cf-worn-transparency'), 'translucent');
    // the paper doll: open it, click the chest; the stack and the hinted tattoo show
    panel.el.querySelector('.cf-outfitview-btn').click();
    const view = panel.el.querySelector('.cf-outfitview');
    assert.ok(view.querySelector('.pd-inspect'));
    view.querySelectorAll('.pd-zone[data-zone="chest"]')[0].click();
    const ro = view.querySelector('.cf-zonestack');
    assert.deepEqual(ro.querySelectorAll('.cf-stackitem').map(li => li.getAttribute('data-row')), ['1', '5'], 'skin to drape: the dress, then the tabard');
    assert.deepEqual(ro.querySelectorAll('.cf-stackmark').map(m => m.getAttribute('data-shows')), ['hidden'], 'the opaque tabard hides it');
    view.querySelectorAll('.pd-zone[data-zone="mid_back"]')[0].click();
    assert.match(ro.querySelector('.cf-stackclash').textContent, /cloak and tabard both take the drape layer here/);
    assert.equal(view.querySelectorAll('.pd-zone[data-zone="mid_back"]')[0].getAttribute('data-state'), 'clash');
    // remove the tabard: the chest is hinted through the lace dress now, live
    wornRow(panel, 5).querySelector('.cf-worn-x').click();
    view.querySelectorAll('.pd-zone[data-zone="chest"]')[0].click();
    assert.deepEqual(ro.querySelectorAll('.cf-stackmark').map(m => m.getAttribute('data-shows')), ['hinted']);
    assert.equal(view.querySelectorAll('.pd-zone[data-zone="chest"]')[0].getAttribute('data-state'), 'hint');
    await saveForm(panel);
    assert.equal(saved.length, 1);
    const out = newFile(dir).outfit.worn;
    assert.deepEqual(out[1], { id: 'dress', garment: 'peasant_dress', color: 'black', material: 'wool', bare: ['elbow_l', 'forearm_l', 'forearm_r'], note: 'sleeves rolled to the elbow', transparency: 'translucent' });
    assert.deepEqual(out[4], { id: 'cloak', garment: 'cloak', color: 'grey', material: 'wool', toggled: ['hood'] }, 'the tabard is gone and its above with it; clothes carry no duration');
    assert.deepEqual(Object.keys(out[4]), ['id', 'garment', 'color', 'material', 'toggled']);
    assert.equal(out.length, 5);
    assert.ok(out.every(x => !('lasts' in x)));
});

test('editor: an id the world\'s catalog lacks is shown, kept and saved as written; a world with no packs still edits', async () => {
    const w = world(wj => { wj.catalog_packs = []; });
    const { panel, saved, dir } = await panelFor(w);
    const sel = wornRow(panel, 1).querySelector('.cf-worn-garment');
    assert.equal(sel.value, 'peasant_dress');
    assert.match(sel.querySelectorAll('option')[1].textContent, /not in this world's catalog/);
    assert.match(wornRow(panel, 1).querySelector('.cf-worn-warn').textContent, /packs: none/);
    input(wornRow(panel, 1).querySelector('.cf-worn-note'), 'sleeves rolled');
    await saveForm(panel);
    assert.equal(saved.length, 1);
    const out = newFile(dir).outfit.worn;
    assert.deepEqual(out.map(x => x.garment), ['chemise', 'peasant_dress', 'apron', 'belt']);
    assert.deepEqual(out[1].bare, ['forearm_l', 'forearm_r'], 'nothing stripped');
    assert.equal(out[1].note, 'sleeves rolled');
});

test('editor: a worn row needs a garment (a colour alone blocks saving); the layer select writes only an allowed layer', async () => {
    const w = world();
    const { panel, dir } = await panelFor(w);
    panel.el.querySelector('.cf-addworn').click();
    assert.equal(wornRow(panel, 4).querySelectorAll('.cf-worn-text').length, 0, 'no free-text garment: worn items come from the catalog');
    input(wornRow(panel, 4).querySelector('.cf-worn-color'), 'red');
    assert.equal(panel.el.querySelector('[data-for="worn.4.garment"]').textContent, 'Name the garment.');
    assert.equal(panel.el.querySelector('.cast-save').disabled, true);
    change(wornRow(panel, 4).querySelector('.cf-worn-garment'), 'tshirt');
    assert.equal(panel.el.querySelector('.cast-save').disabled, false);
    const ls = wornRow(panel, 4).querySelector('.cf-worn-layer');
    assert.deepEqual(ls.querySelectorAll('option').map(o => o.getAttribute('value')), ['', 'skin', 'inner']);
    assert.match(ls.querySelectorAll('option')[0].textContent, /^Auto \((Skin|Inner)\)$/);
    change(ls, 'inner');
    assert.equal(wornRow(panel, 4).getAttribute('data-layer'), 'inner');
    await saveForm(panel);
    assert.deepEqual(newFile(dir).outfit.worn[4], { garment: 'tshirt', color: 'red', layer: 'inner' });
    assert.deepEqual(Object.keys(newFile(dir).outfit.worn[4]), ['garment', 'color', 'layer'], 'a new item in the usual key order');
});
