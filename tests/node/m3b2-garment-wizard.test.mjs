// LD-7 M3b slice 2: Tools > Garment wizard (plugin/ui/garmentwizard.mjs), its own tool apart from the Cast editor. The real
// wizard on fakedom talks to the real world server (GET /catalog, POST /catalog/check, /catalog/save, /catalog/delete) on a
// copy of Riverton; the 300px layout and the Cast > Edit outfit refresh in a browser are in tests/e2e/parts/11-cast.part.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, client, copytree, tmpPath } from './helpers.mjs';
import { makeDoc } from './fakedom.mjs';
import { loadCatalog, checkCustomGarment, saveGarment } from '../../plugin/catalog.mjs';
import { garmentWizard, garmentList, filterGarmentList, garmentSlug, splitTags, joinTags, draftFrom, newDraft, copyDraft, garmentFromDraft, saveAction, saveBody, checkBody,
    sourceKind, facetSuggestions, tagValue, savedLine, deletedLine, errorProblems, categoriesOf } from '../../plugin/ui/garmentwizard.mjs';
import { TAG_FACETS } from '../../plugin/shared/outfit-roller.mjs';
import { ANATOMY } from '../../plugin/anatomy.mjs';
import { anatomyFor, normalizeZones } from '../../plugin/shared/zones.mjs';

const world = () => { const d = path.join(tmpPath(), 'w'); copytree(ROOT, d); return d; };
const flush = (ms = 5) => new Promise(r => setTimeout(r, ms));
const hatFile = d => path.join(d, 'catalog', 'garments', 'headwear.json');
/** The wizard's io over the real server: a refusal throws like app.js postJson (Error with .detail). */
function ioFor(d, log = []) {
    const c = client(d);
    const post = (p, b) => { log.push([p, b]); const r = c.post(p, { json: b }); const j = r.json(); if (r.status_code >= 400) { const e = new Error(j?.detail?.error ?? 'refused'); e.detail = j.detail; throw e; } return j; };
    const io = { calls: log, changed: 0, answers: [], load: async () => c.get('/catalog').json(), check: async b => post('/catalog/check', b), save: async b => post('/catalog/save', b),
        del: async b => post('/catalog/delete', b), choose: async (m, bs) => { io.asked = m; return io.answers.shift() ?? bs[0]; } };
    io.changed = 0; const ch = () => { io.changed++; }; io.changedFn = ch;
    return Object.assign(io, { changed: ch, count: () => log.length }), io;
}
async function boot() {
    const d = world(), io = ioFor(d), doc = makeDoc([]);
    let changes = 0; io.changed = () => { changes++; };
    const body = doc.createElement('div'); doc.body.append(body);
    const w = garmentWizard(doc, body, io);
    await w.ready;
    return { d, io, doc, body, w, changes: () => changes };
}
const type = (el, v) => { el.value = v; el.dispatchEvent({ type: 'input' }); };
const pick = (el, v) => { el.value = v; el.dispatchEvent({ type: 'change' }); };
const tick = (el, on) => { el.checked = on; el.dispatchEvent({ type: 'change' }); };
const addTag = (body, facet, v) => { const i = body.querySelector('.gw-facet[data-facet="' + facet + '"] .gw-tagin'); i.value = v; i.dispatchEvent({ type: 'keydown', key: 'Enter' }); };
const rowIds = body => body.querySelectorAll('.gw-row').map(r => r.getAttribute('data-id'));

test('the Garment wizard is a Tools menu item of its own (not in the Cast editor)', () => {
    const app = fs.readFileSync(new URL('../../plugin/ui/app.js', import.meta.url), 'utf8');
    const tools = app.slice(app.indexOf('export const TOOLS = ['), app.indexOf('];', app.indexOf('export const TOOLS = [')));
    assert.match(tools, /\{ id: 'garments', label: 'Garment wizard', open: \(\) => openToolView\('garments', 'Garment wizard', body => garmentWizard\(document, body,/);
    assert.match(app, /catalogChanged = \(\) => cast\.refresh\(\);/);
    const cast = fs.readFileSync(new URL('../../plugin/ui/castpanel.mjs', import.meta.url), 'utf8');
    assert.doesNotMatch(cast, /garmentwizard|catalog\/save/);
});

test('pure helpers: slug, tags by facet, source kinds, list filters, save actions', () => {
    assert.equal(garmentSlug("Farmer's Straw Hat!"), 'farmers_straw_hat');
    assert.equal(garmentSlug('3-piece suit'), 'g_3_piece_suit');
    assert.equal(garmentSlug('  '), '');
    const sp = splitTags(['plain', 'class:noble', 'class:noble', 'climate:cold', 'bad:x', 'Nope']);
    assert.deepEqual(sp.free, ['plain', 'bad:x', 'Nope']);
    assert.deepEqual(sp.facets.class, ['noble']);
    assert.deepEqual(Object.keys(sp.facets), TAG_FACETS);
    assert.deepEqual(joinTags({ free: ['plain'], facets: { climate: ['cold'], class: ['noble', 'royal'] } }), ['plain', 'class:noble', 'class:royal', 'climate:cold']);
    assert.equal(tagValue('  Hot Climate '), 'hot_climate');
    const info = { garments: { a: { name: 'Apron', tags: ['role:cook'] }, b: { name: 'boots', aliases: ['high boots'] }, c: { name: 'cap' } }, categories: { a: 'aprons', b: 'footwear', c: 'headwear' },
        sources: { a: 'core', b: 'world', c: 'world' }, overrides: { b: 'core' }, materials: { m: { tags: ['role:smith', 'cost:cheap'] } } };
    assert.deepEqual([sourceKind(info, 'a'), sourceKind(info, 'b'), sourceKind(info, 'c'), sourceKind(info, 'zz')], ['pack', 'override', 'world', null]);
    const list = garmentList(info);
    assert.deepEqual(list.map(r => [r.id, r.kind, r.pack]), [['a', 'pack', 'core'], ['b', 'override', 'core'], ['c', 'world', null]]);
    assert.deepEqual(filterGarmentList(list, { q: 'high' }).map(r => r.id), ['b']);
    assert.deepEqual(filterGarmentList(list, { q: 'foot' }).map(r => r.id), ['b']);
    assert.deepEqual(filterGarmentList(list, { kind: 'world' }).map(r => r.id), ['c']);
    assert.deepEqual(filterGarmentList(list, { category: 'aprons' }).map(r => r.id), ['a']);
    assert.deepEqual(filterGarmentList(list, { q: 'apron cap' }).map(r => r.id), []);
    assert.deepEqual(categoriesOf(info), ['aprons', 'footwear', 'headwear']);
    assert.deepEqual(facetSuggestions(info, 'role'), ['cook', 'smith']);
    assert.ok(facetSuggestions(info, 'cost').includes('luxury') && facetSuggestions(info, 'class').includes('royal'));
    // drafts and what Save sends
    const n = { ...newDraft(), id: 'x', name: 'X', category: 'tops', covers: ['chest'], layers: ['outer', 'inner'] };
    assert.equal(saveAction(n), 'new');
    assert.deepEqual(saveBody(n), { id: 'x', category: 'tops', garment: { name: 'X', covers: ['chest'], layers: ['inner', 'outer'] } });
    const pk = draftFrom(info, 'a');
    assert.equal(saveAction(pk), 'override');
    assert.equal(saveBody(pk).override, true);
    assert.equal(saveAction({ ...pk, id: 'a2' }), 'new');
    assert.equal(saveBody({ ...pk, id: 'a2' }).original, undefined);
    const wd = draftFrom(info, 'c');
    assert.equal(saveAction(wd), 'update');
    assert.equal(saveBody(wd).update, true);
    assert.deepEqual([saveAction({ ...wd, id: 'c2' }), saveBody({ ...wd, id: 'c2' }).original, checkBody({ ...wd, id: 'c2' }).original, checkBody(wd).original], ['rename', 'c', 'c', undefined]);
    assert.equal(saveAction({ ...draftFrom(info, 'b'), id: 'b2' }), 'rename');
    const cp = copyDraft(pk);
    assert.deepEqual([cp.id, cp.name, cp.origin, saveAction(cp)], ['a_copy', 'Apron (copy)', null, 'new']);
    // untouched keys (toggles, at, bulk) survive, in the catalog's key order; occupies replaces layers
    const g = garmentFromDraft({ ...draftFrom({ garments: { z: { name: 'mail', toggles: { hood: ['scalp'] }, bulk: 1, occupies: ['middle', 'outer'], covers: ['chest'], tags: ['x'] } }, sources: { z: 'world' } }, 'z') });
    assert.deepEqual(g, { name: 'mail', covers: ['chest'], occupies: ['middle', 'outer'], toggles: { hood: ['scalp'] }, bulk: 1, tags: ['x'] });
    assert.deepEqual(Object.keys(g), ['name', 'covers', 'occupies', 'toggles', 'bulk', 'tags']);
    assert.match(savedLine({ id: 'a', garment: { name: 'Apron' }, overrides: 'core' }, 'override'), /override of the core pack garment/);
    assert.match(savedLine({ id: 'c2', garment: { name: 'cap' } }, 'rename'), /as c2 \(renamed\)/);
    assert.match(savedLine({ id: 'c', category: 'headwear', garment: { name: 'cap' } }, 'new'), /catalog \(headwear\)/);
    assert.match(deletedLine({ id: 'b', restored: 'core' }, 'boots'), /The core pack garment b is back/);
    assert.match(deletedLine({ id: 'c', restored: null }, 'cap'), /^Deleted "cap" from/);
    assert.deepEqual(errorProblems(Object.assign(new Error('x'), { detail: { problems: ['p1'] } })), ['p1']);
    assert.deepEqual(errorProblems(new Error('boom')), ['boom']);
});

test('browse: every garment with its source, search and filters, then a new garment end to end (zones, tags, live check, save)', async () => {
    const { d, io, body, w, changes } = await boot();
    const core = Object.keys(loadCatalog(ROOT).data.garments).length;
    assert.equal(rowIds(body).length, core);
    assert.match(body.querySelector('.gw-count').textContent, new RegExp('^' + core + ' of ' + core));
    assert.equal(body.querySelector('.gw-row[data-id="tshirt"]').getAttribute('data-kind'), 'pack');
    type(body.querySelector('.gw-q'), 'tee');
    assert.deepEqual(rowIds(body), ['tshirt']);
    type(body.querySelector('.gw-q'), '');
    pick(body.querySelector('.gw-cat'), 'footwear');
    assert.ok(rowIds(body).length > 0 && rowIds(body).every(id => loadCatalog(ROOT).data.categories[id] === 'footwear'));
    pick(body.querySelector('.gw-cat'), '');
    pick(body.querySelector('.gw-kind'), 'world');
    assert.deepEqual(rowIds(body), []);
    pick(body.querySelector('.gw-kind'), '');
    assert.ok(body.querySelector('.gw-empty'));
    // New garment: the id follows the name until edited
    body.querySelector('.gw-new').click(); await flush(); // New garment asks first when there are unsaved edits (async)
    type(body.querySelector('.gw-name'), 'Straw Hat');
    assert.equal(body.querySelector('.gw-id').value, 'straw_hat');
    assert.equal(w.draft().id, 'straw_hat');
    await w.checkNow();
    const probs = w.problems();
    assert.ok(probs.some(p => /category/.test(p)) && probs.some(p => /"layers"/.test(p)), JSON.stringify(probs));
    assert.equal(body.querySelector('.gw-save').disabled, true);
    assert.ok(body.querySelectorAll('.gw-problem').length >= 2);
    assert.equal(io.calls.filter(([p]) => p === '/catalog/check').length >= 1, true);
    type(body.querySelector('.gw-category'), 'headwear');
    tick(body.querySelector('.gw-layer[data-layer="outer"]'), true);
    type(body.querySelector('.gw-aliases'), 'sun hat,  farmer hat ,');
    pick(body.querySelector('.gw-tightness'), 'loose');
    // the paper doll: plain zones; a sided click with Symmetrical picks both ears
    body.querySelector('.gw-cover .pd-figure [data-zone="scalp"]').click();
    body.querySelector('.gw-cover .pd-figure [data-zone="ear_l"]').click();
    assert.deepEqual([...w.draft().covers].sort(), ['ear_l', 'ear_r', 'scalp']);
    addTag(body, 'climate', 'Hot');
    addTag(body, 'role', 'farmer');
    addTag(body, 'free', 'straw');
    addTag(body, 'role', 'farmer');
    assert.deepEqual(body.querySelectorAll('.gw-facet[data-facet="role"] .gw-chip').map(c => c.getAttribute('data-tag')), ['farmer']);
    assert.ok(body.querySelector('.gw-facet[data-facet="class"] datalist').children.length >= 6);
    assert.equal(body.querySelectorAll('.gw-facet').length, 13);
    await w.checkNow();
    assert.deepEqual(w.problems(), []);
    assert.equal(body.querySelector('.gw-save').disabled, false);
    assert.equal(body.querySelector('.gw-save').textContent, 'Save new garment');
    assert.equal(w.dirty(), true);
    body.querySelector('.gw-save').click();
    await flush(20);
    const file = JSON.parse(fs.readFileSync(hatFile(d), 'utf8'));
    assert.deepEqual(file, { straw_hat: { name: 'Straw Hat', aliases: ['sun hat', 'farmer hat'], covers: ['scalp', 'ear_l', 'ear_r'], layers: ['outer'], tightness: 'loose', tags: ['straw', 'role:farmer', 'climate:hot'] } });
    assert.equal(changes(), 1);
    assert.match(body.querySelector('.gw-msg').textContent, /Saved "Straw Hat" to this world's catalog \(headwear\)/);
    assert.equal(body.querySelector('.gw-row[data-id="straw_hat"]').getAttribute('data-kind'), 'world');
    assert.equal(w.draft().origin.id, 'straw_hat');
    assert.equal(w.dirty(), false);
    assert.equal(body.querySelector('.gw-save').textContent, 'Save changes');
    // live refresh: the Cast pane's catalog (GET /cast) has it at once
    assert.equal(client(d).get('/cast').json().catalog.garments.straw_hat.name, 'Straw Hat');
});

test('update, rename, copy, delete of a world garment; a refused save lists the server problems', async () => {
    const { d, io, body, w, changes } = await boot();
    await io.save({ id: 'straw_hat', category: 'headwear', garment: { name: 'straw hat', covers: ['scalp'], layers: ['outer'], toggles: { brim_down: ['forehead'] } } });
    await w.refresh();
    body.querySelector('.gw-row[data-id="straw_hat"]').querySelector('.gw-pick').click(); await flush();
    assert.equal(body.querySelector('.gw-save').textContent, 'Save changes');
    assert.equal(body.querySelector('.gw-delete').textContent, 'Delete');
    type(body.querySelector('.gw-about'), 'wide brim');
    await w.checkNow();
    body.querySelector('.gw-save').click(); await flush(20);
    assert.deepEqual(JSON.parse(fs.readFileSync(hatFile(d), 'utf8')).straw_hat, { name: 'straw hat', about: 'wide brim', covers: ['scalp'], layers: ['outer'], toggles: { brim_down: ['forehead'] } });
    assert.equal(io.calls.filter(([p]) => p === '/catalog/save').at(-1)[1].update, true);
    // rename (the id box): original goes with it
    type(body.querySelector('.gw-id'), 'sun_hat');
    assert.equal(body.querySelector('.gw-save').getAttribute('data-action'), 'rename');
    assert.match(body.querySelector('.gw-note').textContent, /renames straw_hat to sun_hat/);
    await w.checkNow();
    assert.equal(io.calls.filter(([p]) => p === '/catalog/check').at(-1)[1].original, 'straw_hat');
    body.querySelector('.gw-save').click(); await flush(20);
    const hats = JSON.parse(fs.readFileSync(hatFile(d), 'utf8'));
    assert.deepEqual(Object.keys(hats), ['sun_hat']);
    assert.ok(rowIds(body).includes('sun_hat') && !rowIds(body).includes('straw_hat'));
    // a refused save: a name the core pack already uses
    type(body.querySelector('.gw-aliases'), 'tee');
    w.draft(); body.querySelector('.gw-save').disabled = false; // force the click past the live check: the server refuses too
    body.querySelector('.gw-save').click(); await flush(20);
    assert.ok(w.problems().some(p => /"tshirt" already answers to "tee"/.test(p)), JSON.stringify(w.problems()));
    assert.equal(body.querySelector('.gw-msg').textContent, 'Not saved.');
    // copy as new, then close with unsaved edits: asks, Stay keeps it
    io.answers.push('Discard');
    body.querySelector('.gw-copy').click(); await flush();
    assert.deepEqual([w.draft().id, w.draft().origin], ['sun_hat_copy', null]);
    io.answers.push('Stay');
    assert.equal(await w.onClose(), false);
    assert.equal(io.asked, 'Discard unsaved garment edits?');
    io.answers.push('Discard');
    body.querySelector('.gw-cancel').click(); await flush();
    assert.equal(w.draft(), null);
    assert.equal(await w.onClose(), true);
    // delete: asks first; Cancel keeps it
    body.querySelector('.gw-row[data-id="sun_hat"]').querySelector('.gw-pick').click(); await flush();
    io.answers.push('Cancel');
    body.querySelector('.gw-delete').click(); await flush(20);
    assert.ok(fs.existsSync(hatFile(d)));
    const before = changes();
    io.answers.push('Delete');
    body.querySelector('.gw-delete').click(); await flush(20);
    assert.equal(fs.existsSync(hatFile(d)), false);
    assert.equal(changes(), before + 1);
    assert.match(body.querySelector('.gw-msg').textContent, /Deleted "straw hat" from this world's catalog/);
    assert.equal(w.draft(), null);
    assert.ok(!rowIds(body).includes('sun_hat'));
});

test('a pack garment: no Delete, Save is a world override; deleting the override restores the pack garment', async () => {
    const { d, io, body, w } = await boot();
    body.querySelector('.gw-row[data-id="tshirt"]').querySelector('.gw-pick').click(); await flush();
    assert.equal(body.querySelector('.gw-delete'), null);
    assert.equal(body.querySelector('.gw-save').textContent, 'Save as world override');
    assert.match(body.querySelector('.gw-note').textContent, /comes from the core pack/);
    pick(body.querySelector('.gw-transparency'), 'translucent');
    await w.checkNow();
    assert.deepEqual(w.problems(), []);
    body.querySelector('.gw-save').click(); await flush(20);
    assert.equal(io.calls.filter(([p]) => p === '/catalog/save').at(-1)[1].override, true);
    assert.equal(JSON.parse(fs.readFileSync(path.join(d, 'catalog', 'garments', 'tops.json'), 'utf8')).tshirt.transparency, 'translucent');
    assert.match(body.querySelector('.gw-msg').textContent, /override of the core pack garment/);
    const info = await io.load();
    assert.deepEqual([info.sources.tshirt, info.overrides.tshirt], ['world', 'core']);
    assert.equal(body.querySelector('.gw-row[data-id="tshirt"]').getAttribute('data-kind'), 'override');
    assert.match(body.querySelector('.gw-row[data-id="tshirt"]').querySelector('.gw-src').textContent, /override of core/);
    assert.equal(body.querySelector('.gw-delete').textContent, 'Delete override (restore pack)');
    io.answers.push('Delete');
    body.querySelector('.gw-delete').click(); await flush(20);
    assert.match(io.asked, /The core pack garment comes back/);
    assert.match(body.querySelector('.gw-msg').textContent, /The core pack garment tshirt is back/);
    assert.equal(w.draft().origin.kind, 'pack');
    assert.equal((await io.load()).garments.tshirt.transparency, undefined);
    // a new id from a pack garment makes a new world garment and leaves the pack one
    type(body.querySelector('.gw-id'), 'band_tee');
    type(body.querySelector('.gw-aliases'), '');
    type(body.querySelector('.gw-name'), 'band tee');
    assert.match(body.querySelector('.gw-note').textContent, /pack garment tshirt stays/);
    await w.checkNow();
    assert.deepEqual(w.problems(), []);
    body.querySelector('.gw-save').click(); await flush(20);
    const after = await io.load();
    assert.deepEqual([after.sources.band_tee, after.sources.tshirt], ['world', 'core']);
});

test('renaming a world override checks the restored pack garment: its id, name and aliases may not be kept (R1 nit)', async () => {
    const d = world();
    const cat0 = loadCatalog(d).data;
    const tee = cat0.garments.tshirt;
    saveGarment(d, cat0, { id: 'tshirt', category: 'tops', garment: { ...tee, transparency: 'sheer' }, override: true });
    const cat = loadCatalog(d).data;
    assert.deepEqual(cat.overridden.tshirt, { pack: 'core', garment: tee });
    // keeping the old pack id as an alias, or its name / alias, collides with the pack garment that comes back
    for (const aliases of [['tshirt'], ['tee'], ['t shirt']]) {
        const p = checkCustomGarment(cat, { id: 'sheer_tee', category: 'tops', garment: { ...tee, name: 'sheer tee', aliases, transparency: 'sheer' }, original: 'tshirt' });
        assert.ok(p.some(x => /garment "tshirt" from the pack "core" comes back when this override is renamed/.test(x)), JSON.stringify([aliases, p]));
    }
    const pName = checkCustomGarment(cat, { id: 'sheer_tee', category: 'tops', garment: { name: 'T-shirt', covers: ['chest'], layers: ['inner'] }, original: 'tshirt' });
    assert.ok(pName.some(x => /comes back/.test(x)), JSON.stringify(pName));
    // fresh names pass; an update in place (no rename) never collides with itself
    assert.deepEqual(checkCustomGarment(cat, { id: 'sheer_tee', category: 'tops', garment: { ...tee, name: 'sheer tee', aliases: ['see-through tee'] }, original: 'tshirt' }), []);
    assert.deepEqual(checkCustomGarment(cat, { id: 'tshirt', category: 'tops', garment: { ...tee, transparency: 'sheer' } }), []);
    // a plain world garment renamed may keep its old id as an alias (nothing comes back)
    saveGarment(d, cat, { id: 'straw_hat', category: 'headwear', garment: { name: 'straw hat', covers: ['scalp'], layers: ['outer'] } });
    const cat2 = loadCatalog(d).data;
    assert.equal(cat2.overridden.straw_hat, undefined);
    assert.deepEqual(checkCustomGarment(cat2, { id: 'sun_hat', category: 'headwear', garment: { name: 'sun hat', aliases: ['straw hat', 'straw_hat'], covers: ['scalp'], layers: ['outer'] }, original: 'straw_hat' }), []);
    // through the real route: refused, and the reload stays clean when a fresh name is used instead
    const c = client(d);
    let r = c.post('/catalog/save', { json: { id: 'sheer_tee', category: 'tops', garment: { ...tee, name: 'sheer tee', aliases: ['tshirt'] }, original: 'tshirt' } });
    assert.equal(r.status_code, 422);
    r = c.post('/catalog/save', { json: { id: 'sheer_tee', category: 'tops', garment: { ...tee, name: 'sheer tee', aliases: ['see-through tee'] }, original: 'tshirt' } });
    assert.equal(r.status_code, 200);
    const loaded = loadCatalog(d);
    assert.deepEqual(loaded.problems, []);
    assert.deepEqual([loaded.data.sources.tshirt, loaded.data.sources.sheer_tee, loaded.data.overridden.tshirt], ['core', 'world', undefined]);
    assert.deepEqual(c.get('/catalog').json().overrides, {});
});

test('a bad world override is left out and is not listed as overriding its pack', () => {
    const d = world();
    fs.mkdirSync(path.join(d, 'catalog', 'garments'), { recursive: true });
    fs.writeFileSync(path.join(d, 'catalog', 'garments', 'tops.json'), JSON.stringify({ tshirt: { name: 'T-shirt', covers: ['crotch'], layers: ['inner'] } }));
    const c = loadCatalog(d);
    assert.equal(c.data.overridden.tshirt, undefined);
    assert.equal(c.data.garments.tshirt, undefined);
});

test('the id follows the name only on a new garment until edited; strict; opening a garment is not an edit (zones in the doll order)', async () => {
    const { d, io, body, w } = await boot();
    body.querySelector('.gw-row[data-id="tshirt"]').querySelector('.gw-pick').click(); await flush();
    type(body.querySelector('.gw-name'), 'Tee shirt');
    assert.deepEqual([w.draft().id, body.querySelector('.gw-id').value], ['tshirt', 'tshirt']);
    io.answers.push('Discard');
    body.querySelector('.gw-new').click(); await flush();
    type(body.querySelector('.gw-id'), 'my_hat');
    type(body.querySelector('.gw-name'), 'Other Name');
    assert.equal(w.draft().id, 'my_hat');
    tick(body.querySelector('.gw-strict'), true);
    assert.equal(saveBody(w.draft()).garment.strict, true);
    tick(body.querySelector('.gw-strict'), false);
    assert.equal(saveBody(w.draft()).garment.strict, undefined);
    io.answers.push('Discard');
    await io.save({ id: 'odd_hat', category: 'headwear', garment: { name: 'odd hat', covers: ['ear_r', 'scalp', 'ear_l'], layers: ['outer'] } });
    await w.refresh();
    body.querySelector('.gw-row[data-id="odd_hat"]').querySelector('.gw-pick').click(); await flush();
    const order = normalizeZones(anatomyFor(ANATOMY, 'human'), ['ear_r', 'scalp', 'ear_l']);
    assert.deepEqual(w.draft().covers, order);
    assert.equal(w.dirty(), false);
    assert.deepEqual(saveBody(w.draft()).garment.covers, order);
});
