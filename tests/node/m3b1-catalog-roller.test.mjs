// LD-7 M3b slice 1: the garment catalog (pack + world merge, custom garments through the real routes), tags, palettes,
// style presets and the outfit roller.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, client, copytree, tmpPath } from './helpers.mjs';
import { ANATOMY } from '../../plugin/anatomy.mjs';
import { loadCatalog, checkCustomGarment } from '../../plugin/catalog.mjs';
import { layoutOutfit, outfitView } from '../../plugin/shared/outfit.mjs';
import { anatomyFor } from '../../plugin/shared/zones.mjs';
import { allowedFor, checkPalette, checkStyle, checkTags, choosePalette, classOf, expandModesty, fallbackFor, outfitSeed, parseTag, pickWeighted,
    requiredZones, rollOutfit, seededRng, styleOf, tagScore, hashString, fitsAnatomy, DEFAULT_TEMPLATE } from '../../plugin/shared/outfit-roller.mjs';

const world = (extra = null) => { const d = path.join(tmpPath(), 'w'); copytree(ROOT, d); if (extra) extra(d); return d; };
const CORE = loadCatalog(ROOT).data;
const HUMAN = anatomyFor(ANATOMY, 'human');
const hat = { name: 'straw hat', aliases: ['sun hat'], covers: ['scalp'], layers: ['outer'], tags: ['climate:hot', 'role:farmer'] };
const OPAQUE = new Set(['opaque']);

test('the core pack loads clean: tags, palettes and the four style presets', () => {
    const c = loadCatalog(ROOT);
    assert.deepEqual(c.problems, []);
    assert.deepEqual(c.warnings, []);
    assert.deepEqual(Object.keys(c.data.styles).sort(), ['anything_goes', 'conservative', 'default', 'relaxed']);
    for (const p of ['muted_earth', 'peasant_drab', 'noble_rich', 'martial', 'tavern', 'workwear', 'widow_black']) assert.ok(c.data.palettes[p], p);
    for (const [id, g] of Object.entries(c.data.garments)) { assert.ok(g.tags.length, id); assert.deepEqual(checkTags(g.tags, id), []); assert.equal(c.data.sources[id], 'core'); }
    assert.equal(c.data.categories.loincloth, 'underwear');
    assert.equal(c.data.categories.gown, 'dresses');
    assert.deepEqual(c.data.styles.default.modesty.cover_opaque, ['groin', 'privates', 'anus', 'buttocks', 'nipples']);
    assert.deepEqual(c.data.styles.default.modesty.feet.cover, ['feet']);
    for (const m of Object.values(c.data.materials)) for (const t of m.tags ?? []) assert.ok(parseTag(t));
});

test('world catalog overrides packs by id; files merge in sorted order; bad entries are left out and listed', () => {
    const d = world(d => {
        fs.mkdirSync(path.join(d, 'catalog', 'garments'), { recursive: true });
        fs.writeFileSync(path.join(d, 'catalog', 'garments', 'zz.json'), JSON.stringify({ boots: { name: 'boots', covers: ['foot_l'], layers: ['outer'], tags: ['b'] } }));
        fs.writeFileSync(path.join(d, 'catalog', 'garments', 'aa.json'), JSON.stringify({ boots: { name: 'boots', covers: ['foot_r'], layers: ['outer'], tags: ['a'] }, bad: { name: 'bad', covers: ['crotch'], layers: ['outer'] }, tagbad: { name: 'tagbad', covers: [], layers: ['outer'], tags: ['nope:x'] } }));
        fs.writeFileSync(path.join(d, 'catalog', 'palettes.json'), JSON.stringify({ mine: { tags: ['faction:varr'], base: ['black'] }, broken: { base: ['nocolor'] } }));
        fs.writeFileSync(path.join(d, 'catalog', 'style_presets.json'), JSON.stringify({ warny: { modesty: { cover_opaque: ['groin', 'toes'] } }, groupy: { modesty: { cover_opaque: ['crotch'] } } }));
    });
    const c = loadCatalog(d);
    assert.deepEqual(c.data.garments.boots.covers, ['foot_l']); // zz.json after aa.json
    assert.equal(c.data.sources.boots, 'world');
    assert.equal(c.data.categories.boots, 'zz');
    assert.equal(c.data.garments.bad, undefined);
    assert.equal(c.data.garments.tagbad, undefined);
    assert.equal(c.data.sources.bad, undefined);
    assert.ok(c.problems.some(p => /garment "bad"/.test(p)));
    assert.ok(c.problems.some(p => /tag "nope:x" has an unknown facet/.test(p)));
    assert.ok(c.data.palettes.mine);
    assert.equal(c.data.palettes.broken, undefined);
    assert.ok(c.problems.some(p => /palette "broken".*unknown color "nocolor"/.test(p)));
    assert.ok(c.data.styles.warny);
    assert.ok(c.warnings.some(w => /"toes" in "cover_opaque"/.test(w)));
    assert.equal(c.data.styles.groupy, undefined);
    assert.ok(c.problems.some(p => /"crotch", a group: write its zones instead \(groin, privates, anus\)/.test(p)));
    assert.ok(c.data.garments.chemise, 'the pack still loads');
});

test('GET /catalog: the merged catalog, sources, the world style and the wizard lists', () => {
    const c = client(world());
    const r = c.get('/catalog');
    assert.equal(r.status_code, 200);
    const j = r.json();
    assert.equal(j.outfit_style, 'default');
    assert.deepEqual(j.packs, ['core']);
    assert.equal(j.sources.cloak, 'core');
    assert.equal(j.categories.cloak, 'drapes');
    assert.deepEqual(j.layers, ['skin', 'inner', 'middle', 'outer', 'drape']);
    assert.ok(j.facets.includes('class') && j.class_order[0] === 'destitute');
    assert.ok(j.styles.relaxed && j.palettes.noble_rich && j.materials.homespun && j.colors.tyrian);
    assert.deepEqual(j.problems, []);
    assert.ok(j.map_version);
});

test('world.json outfit_style picks the style; styleOf defaults to "default"', () => {
    const d = world(d => { const wj = JSON.parse(fs.readFileSync(path.join(d, 'world.json'))); wj.outfit_style = 'relaxed'; fs.writeFileSync(path.join(d, 'world.json'), JSON.stringify(wj)); });
    assert.equal(client(d).get('/catalog').json().outfit_style, 'relaxed');
    const r = client(d).post('/catalog/roll', { json: { npc: 'x' } }).json();
    assert.equal(r.style, 'relaxed');
    assert.deepEqual(r.required, ['privates']);
    assert.equal(styleOf({}), 'default');
    assert.equal(styleOf({ outfit_style: ' strict ' }), 'strict');
    assert.equal(styleOf({ outfit_style: 3 }), 'default');
});

test('POST /catalog/save: create, refuse a taken id, update, rename, override a pack garment, delete', () => {
    const d = world();
    const c = client(d);
    let r = c.post('/catalog/save', { json: { id: 'straw_hat', category: 'headwear', garment: hat } });
    assert.equal(r.status_code, 200);
    assert.equal(r.json().created, true);
    assert.equal(r.json().source, 'world');
    const file = path.join(d, 'catalog', 'garments', 'headwear.json');
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { straw_hat: hat });
    assert.equal(c.get('/catalog').json().sources.straw_hat, 'world');
    assert.equal(c.get('/catalog').json().categories.straw_hat, 'headwear');
    r = c.post('/catalog/save', { json: { id: 'straw_hat', category: 'headwear', garment: hat } });
    assert.equal(r.status_code, 409);
    assert.equal(r.json().detail.error, 'garment_exists');
    r = c.post('/catalog/save', { json: { id: 'straw_hat', category: 'headwear', garment: { ...hat, about: 'wide' }, update: true } });
    assert.equal(r.status_code, 200);
    assert.equal(r.json().created, false);
    assert.equal(c.get('/catalog').json().garments.straw_hat.about, 'wide');
    // rename + move to another category: the old entry and its now-empty file go
    r = c.post('/catalog/save', { json: { id: 'sun_hat', category: 'hats', garment: { ...hat, aliases: ['sunhat'] }, original: 'straw_hat' } });
    assert.equal(r.status_code, 200, JSON.stringify(r.json()));
    assert.equal(fs.existsSync(file), false);
    let cat = c.get('/catalog').json();
    assert.equal(cat.garments.straw_hat, undefined);
    assert.equal(cat.categories.sun_hat, 'hats');
    // a pack garment: refused without override, saved as a world override with it
    r = c.post('/catalog/save', { json: { id: 'boots', category: 'footwear', garment: { name: 'boots', covers: ['foot_l', 'foot_r'], layers: ['outer'] } } });
    assert.equal(r.status_code, 409);
    assert.equal(r.json().detail.error, 'garment_in_pack');
    r = c.post('/catalog/save', { json: { id: 'boots', category: 'footwear', garment: { name: 'boots', covers: ['foot_l', 'foot_r'], layers: ['outer'] }, override: true } });
    assert.equal(r.status_code, 200);
    assert.equal(r.json().overrides, 'core');
    assert.equal(c.get('/catalog').json().sources.boots, 'world');
    r = c.post('/catalog/delete', { json: { id: 'boots' } });
    assert.equal(r.status_code, 200);
    assert.equal(r.json().restored, 'core');
    cat = c.get('/catalog').json();
    assert.equal(cat.sources.boots, 'core');
    assert.equal(cat.garments.boots.covers.length, 8);
    r = c.post('/catalog/delete', { json: { id: 'cloak' } });
    assert.equal(r.status_code, 404);
    assert.equal(r.json().detail.error, 'garment_not_found');
    r = c.post('/catalog/delete', { json: { id: 'sun_hat' } });
    assert.equal(r.status_code, 200);
    assert.equal(r.json().restored, null);
    assert.equal(c.get('/catalog').json().garments.sun_hat, undefined);
});

test('POST /catalog/save and /catalog/check refuse bad garments with the problems listed', () => {
    const c = client(world());
    const bad = (body, re, status = 422) => {
        const r = c.post('/catalog/save', { json: body });
        assert.equal(r.status_code, status, JSON.stringify(r.json()));
        if (re) assert.ok(r.json().detail.problems?.some(p => re.test(p)) ?? re.test(JSON.stringify(r.json())), JSON.stringify(r.json()));
        return r;
    };
    bad({ id: 'x_hat', category: 'headwear', garment: { name: 'x', covers: ['feet_all'], layers: ['outer'] } }, /unknown zone "feet_all"/);
    bad({ id: 'x_hat', category: 'headwear', garment: { name: 'x', covers: [], layers: ['top'] } }, /"layers" must be a list of layers/);
    bad({ id: 'x_hat', category: 'headwear', garment: { name: 'x', covers: [] } }, /exactly one of "layers"/);
    bad({ id: 'x_hat', category: 'headwear', garment: { name: 'cloak', covers: [], layers: ['outer'] } }, /garment "cloak" already answers to "cloak"/);
    bad({ id: 'x_hat', category: 'headwear', garment: { name: 'x', aliases: ['frock'], covers: [], layers: ['outer'] } }, /"peasant_dress" already answers to "frock"/);
    bad({ id: 'x_hat', category: 'headwear', garment: { name: 'x', covers: [], layers: ['outer'], tags: ['weird:x'] } }, /unknown facet "weird"/);
    bad({ id: 'x_hat', category: 'headwear', garment: { name: 'x', covers: [], layers: ['outer'], tags: ['Big Hat'] } }, /must be lowercase words/);
    bad({ id: 'X Hat', category: 'headwear', garment: { name: 'x', covers: [], layers: ['outer'] } }, /the id must be lowercase/);
    bad({ id: 'x_hat', category: '../evil', garment: { name: 'x', covers: [], layers: ['outer'] } }, /"category" must be lowercase words/);
    bad({ id: 'x_hat', category: 'headwear', garment: 'nope' }, /valid dictionary/);
    bad({ id: 'x_hat', garment: { name: 'x', covers: [], layers: ['outer'] } }, /Field required/);
    bad({ id: 'x_hat', category: 'headwear', garment: hat, original: 'cloak' }, /not in this world's catalog/, 404);
    let r = c.post('/catalog/check', { json: { id: 'x_hat', category: 'headwear', garment: { name: 'x', covers: ['crotch'], layers: ['outer'] } } });
    assert.equal(r.status_code, 200);
    assert.equal(r.json().ok, false);
    assert.ok(r.json().problems.some(p => /crotch/.test(p)));
    r = c.post('/catalog/check', { json: { id: 'straw_hat', category: 'headwear', garment: hat } });
    assert.deepEqual(r.json(), { ok: true, problems: [] });
    r = c.post('/catalog/check', { json: { id: 'cloak', category: 'drapes', garment: CORE.garments.cloak } });
    assert.equal(r.json().ok, true, 'a garment never collides with itself');
    r = c.post('/catalog/check', { json: { id: 'cape', category: 'drapes', garment: { ...CORE.garments.cloak, name: 'cape', aliases: [] }, original: 'cloak' } });
    assert.equal(r.json().ok, true, 'nor with the id it is renamed from');
    assert.deepEqual(checkCustomGarment(CORE, { id: '', category: 'x', garment: {} }), ['"id" is required']);
    // a renamed garment cannot take an id that is already taken
    c.post('/catalog/save', { json: { id: 'straw_hat', category: 'headwear', garment: hat } });
    bad({ id: 'cloak', category: 'headwear', garment: { ...hat, name: 'straw hat 2', aliases: [] }, original: 'straw_hat' }, /already exists/, 409);
    assert.equal(fs.existsSync(path.join(c.server.state.worlds.get('default').root, 'catalog', 'garments', 'headwear.json')), true);
});

test('a hand-edited world catalog shows up on rescan (the map version covers it)', () => {
    const top = tmpPath();
    copytree(ROOT, path.join(top, 'riverton'));
    const c = client(path.join(top, 'riverton'));
    const v0 = c.get('/catalog').json().map_version;
    const r = c.post('/catalog/save', { json: { id: 'straw_hat', category: 'headwear', garment: hat } });
    assert.notEqual(r.json().map_version, v0);
});

test('tags: facets, hard rules (era, class one step, uniform, exclude) and soft scores', () => {
    assert.deepEqual(parseTag('class:noble'), { facet: 'class', value: 'noble' });
    assert.deepEqual(parseTag('waterproof'), { facet: '', value: 'waterproof' });
    assert.equal(parseTag('Bad Tag'), null);
    assert.deepEqual(checkTags(['class:noble', 'sci-fi', 'cost:dear'], 'g'), []);
    assert.equal(checkTags('x', 'g').length, 1);
    assert.equal(classOf(['class:peasant', 'class:merchant']), 3);
    assert.equal(classOf(['role:guard']), -1);
    assert.equal(allowedFor(['genre:sci-fi'], ['class:peasant']), false);
    assert.equal(allowedFor(['genre:sci-fi'], ['genre:sci-fi']), true);
    assert.equal(allowedFor(['era:modern'], ['era:medieval']), false);
    assert.equal(allowedFor(['plain'], ['era:medieval']), true);
    assert.equal(allowedFor(['class:noble'], ['class:peasant']), false);
    assert.equal(allowedFor(['class:noble'], ['class:merchant']), true);
    assert.equal(allowedFor(['class:noble'], ['class:commoner']), false, 'two steps away');
    assert.equal(allowedFor(['class:peasant'], ['class:commoner']), true);
    assert.equal(allowedFor(['class:noble', 'class:commoner'], ['class:peasant']), true);
    assert.equal(allowedFor(['class:noble'], []), true);
    assert.equal(allowedFor(['uniform', 'role:guard'], ['role:farmer']), false);
    assert.equal(allowedFor(['uniform', 'role:guard'], ['role:guard']), true);
    assert.equal(allowedFor(['armour'], [], ['armour']), false);
    assert.equal(tagScore(['role:guard', 'class:commoner', 'climate:cold', 'cut:masculine', 'waterproof', 'formality:work'], ['role:guard', 'class:commoner', 'climate:cold', 'cut:masculine', 'waterproof', 'formality:work']), 1 + 3 + 3 + 1 + 1 + 1 + 2);
    assert.equal(tagScore(['role:guard'], []), 1);
    assert.equal(tagScore(['faction:varr', 'region:x', 'style:revealing', 'family:earth'], ['faction:varr', 'region:x', 'style:revealing', 'family:earth']), 1 + 2 + 2 + 2 + 1);
});

test('the seeded random source and weighted pick are deterministic', () => {
    const a = seededRng('x'), b = seededRng('x'), c = seededRng('y');
    const sa = [a(), a(), a()], sb = [b(), b(), b()];
    assert.deepEqual(sa, sb);
    assert.notDeepEqual(sa, [c(), c(), c()]);
    assert.ok(sa.every(v => v >= 0 && v < 1));
    assert.equal(hashString('a'), 0xe40c292c);
    assert.equal(seededRng(5)(), seededRng(5)());
    assert.equal(outfitSeed('w', 'hesk', 2), 'w\u0000hesk\u0000outfit\u00002');
    assert.equal(pickWeighted(() => 0, [{ key: 'a', weight: 0 }, { key: 'b', weight: 1 }]).key, 'b');
    assert.equal(pickWeighted(() => 0.99, [{ key: 'a', weight: 1 }, { key: 'b', weight: 3 }]).key, 'b');
    assert.equal(pickWeighted(() => 0.2, [{ key: 'a', weight: 1 }, { key: 'b', weight: 3 }]).key, 'a');
    assert.equal(pickWeighted(() => 0.5, [{ key: 'a', weight: 0 }]), null);
    assert.equal(pickWeighted(() => 0.9999999999, [{ key: 'a', weight: 1 }, { key: 'b', weight: 1 }]).key, 'b');
});

test('palettes: checks and the most specific match (faction > region > role > class > default)', () => {
    assert.deepEqual(checkPalette('p', { base: ['black'], tags: ['class:noble'] }, CORE.colors), []);
    assert.ok(checkPalette('p', { base: [] }).some(p => /"base" must be a list/.test(p)));
    assert.ok(checkPalette('p', { base: ['black'], extra: 1 }).some(p => /unknown key "extra"/.test(p)));
    assert.ok(checkPalette('p', { base: ['black'], accent: 'gold' }).some(p => /"accent" must be a list/.test(p)));
    assert.ok(checkPalette('p', 'x')[0].includes('must be an object'));
    const P = { a_def: { tags: ['default'], base: ['grey'] }, b_class: { tags: ['class:noble'], base: ['black'] }, c_role: { tags: ['role:guard'], base: ['red'] }, d_region: { tags: ['region:riverton'], base: ['blue'] }, e_faction: { tags: ['faction:varr'], base: ['yellow'] } };
    const r = () => 0;
    assert.equal(choosePalette(P, ['class:noble', 'role:guard', 'region:riverton', 'faction:varr'], r).id, 'e_faction');
    assert.equal(choosePalette(P, ['class:noble', 'role:guard', 'region:riverton'], r).id, 'd_region');
    assert.equal(choosePalette(P, ['class:noble', 'role:guard'], r).id, 'c_role');
    assert.equal(choosePalette(P, ['class:noble'], r).id, 'b_class');
    assert.equal(choosePalette(P, ['class:peasant'], r).id, 'a_def');
    assert.equal(choosePalette({ x: { tags: [], base: ['grey'] } }, [], r), null);
    const tie = { m: { tags: ['class:noble'], base: ['x'] }, n: { tags: ['class:noble'], base: ['y'] } };
    assert.equal(choosePalette(tie, ['class:noble'], () => 0).id, 'm');
    assert.equal(choosePalette(tie, ['class:noble'], () => 0.9).id, 'n');
    assert.equal(choosePalette({ n: tie.n, m: tie.m }, ['class:noble'], () => 0).id, 'm', 'key order does not matter');
});

test('style presets: zones and sided-pair plurals, groups refused naming the zones, feet in cover_opaque warns, fallbacks', () => {
    assert.deepEqual(expandModesty(HUMAN, 'feet'), ['foot_l', 'foot_r']);
    assert.deepEqual(expandModesty(HUMAN, 'toes'), ['toe_l', 'toe_r']);
    assert.deepEqual(expandModesty(HUMAN, 'groin'), ['groin']);
    assert.equal(expandModesty(HUMAN, 'crotch'), null);
    assert.deepEqual(checkStyle('s', CORE.styles.default, ANATOMY, CORE.garments), { errors: [], warnings: [] });
    let c = checkStyle('s', { modesty: { cover_opaque: ['feet_all', 'pelvis', 'zzz'] } }, ANATOMY);
    assert.ok(c.errors.some(e => /"feet_all", a group: write its zones instead \(foot_l, foot_r, toe_l, toe_r\)/.test(e)));
    assert.ok(c.errors.some(e => /"pelvis", a group: write its zones instead \(groin, privates, anus, buttocks\)/.test(e)));
    assert.ok(c.errors.some(e => /"zzz", which is not a zone/.test(e)));
    c = checkStyle('s', { modesty: { cover_opaque: ['groin', 'foot_l'] } }, ANATOMY);
    assert.deepEqual(c.errors, []);
    assert.equal(c.warnings.length, 1);
    c = checkStyle('s', { modesty: { feet: { cover: ['crotch'], unless: ['Bad Tag'] } }, fallbacks: { feet: { garment: 'nope' }, nowhere: { garment: 'shoes' }, toes: 'x' }, odd: 1 }, ANATOMY, CORE.garments);
    assert.ok(c.errors.some(e => /the feet rule has "crotch"/.test(e)));
    assert.ok(c.errors.some(e => /Bad Tag/.test(e)));
    assert.ok(c.errors.some(e => /unknown garment "nope"/.test(e)));
    assert.ok(c.errors.some(e => /fallback "nowhere" is not a zone/.test(e)));
    assert.ok(c.errors.some(e => /fallback "toes" needs a "garment"/.test(e)));
    assert.ok(c.errors.some(e => /unknown key "odd"/.test(e)));
    assert.ok(checkStyle('s', { modesty: { cover_opaque: 'groin', feet: 'x' } }, ANATOMY).errors.length >= 2);
    assert.ok(checkStyle('s', { modesty: 3 }, ANATOMY).errors.some(e => /"modesty" must be an object/.test(e)));
    assert.ok(checkStyle('s', { fallbacks: [] }, ANATOMY).errors.some(e => /"fallbacks" must map/.test(e)));
    assert.ok(checkStyle('s', null, ANATOMY).errors[0].includes('must be an object'));
    // required zones: the feet rule honours unless; a stricter world adds toes and still honours unless
    assert.deepEqual(requiredZones(CORE.styles.default, HUMAN, []), ['nipples', 'groin', 'privates', 'anus', 'buttocks', 'foot_l', 'foot_r']);
    assert.deepEqual(requiredZones(CORE.styles.default, HUMAN, ['barefoot']), ['nipples', 'groin', 'privates', 'anus', 'buttocks']);
    assert.ok(requiredZones(CORE.styles.conservative, HUMAN, []).includes('toe_l'));
    assert.ok(!requiredZones(CORE.styles.conservative, HUMAN, ['class:destitute']).includes('toe_l'));
    assert.deepEqual(requiredZones(CORE.styles.relaxed, HUMAN, []), ['privates']);
    assert.deepEqual(requiredZones(CORE.styles.anything_goes, HUMAN, []), []);
    assert.deepEqual(requiredZones(null, HUMAN, []), []);
    assert.equal(fallbackFor(CORE.styles.default, HUMAN, 'foot_r').garment, 'shoes');
    assert.equal(fallbackFor(CORE.styles.default, HUMAN, 'groin').garment, 'loincloth');
    assert.equal(fallbackFor(CORE.styles.default, HUMAN, 'nose'), null);
});

// ------------------------------------------------------------------ the roller
const roll = o => rollOutfit({ catalog: CORE, anatomy: ANATOMY, ...o });
const opaqueOk = (r, cat = CORE) => {
    const lay = layoutOutfit(r.worn, { catalog: cat, anatomy: ANATOMY });
    assert.deepEqual(lay.clashes, [], JSON.stringify(r.worn));
    for (const z of r.required) if (!r.uncovered.includes(z)) assert.ok(lay.items.some(it => it.covers.has(z) && OPAQUE.has(it.transparency)), z + ' ' + JSON.stringify(r.worn));
    for (const it of lay.items) if ([...it.covers].some(z => r.required.includes(z))) assert.equal(it.transparency, 'opaque', it.id);
    return lay;
};
const CTXS = [['class:peasant', 'cut:feminine'], ['role:guard', 'class:commoner', 'climate:cold'], ['class:noble', 'cut:feminine'], ['class:destitute'], ['role:innkeeper', 'climate:hot'], []];

test('roller: same seed same outfit; candidate and JSON key order do not matter; another seed can differ', () => {
    const shuffled = JSON.parse(JSON.stringify(CORE));
    for (const k of ['garments', 'materials', 'colors', 'palettes', 'categories']) shuffled[k] = Object.fromEntries(Object.entries(shuffled[k]).reverse());
    const seen = new Set();
    for (const tags of CTXS) for (let i = 0; i < 8; i++) {
        const seed = outfitSeed('riverton', 'npc' + i, 0);
        const a = roll({ tags, seed }), b = roll({ tags, seed }), c = rollOutfit({ catalog: shuffled, anatomy: ANATOMY, tags, seed });
        assert.deepEqual(a, b);
        assert.deepEqual(a.worn, c.worn);
        assert.equal(a.palette, c.palette);
        seen.add(JSON.stringify(a.worn));
    }
    assert.ok(seen.size > 10, 'rolls vary by seed: ' + seen.size);
    const r1 = roll({ seed: 1 }), rng = seededRng(1);
    assert.deepEqual(roll({ rng }).worn, r1.worn, 'an injected random source is the same as its seed');
    assert.equal(roll({ rng: seededRng(1) }).seed, null);
});

test('roller: every roll lays out with no clash, covers the modesty floor opaquely and stays within the context', () => {
    for (const tags of CTXS) for (let i = 0; i < 25; i++) {
        const r = roll({ tags, seed: 'm' + i });
        const lay = opaqueOk(r);
        assert.deepEqual(r.uncovered, []);
        assert.equal(r.style, 'default');
        const ids = r.worn.map(w => w.id);
        assert.equal(new Set(ids).size, ids.length);
        for (const w of r.worn) {
            const g = CORE.garments[w.garment];
            assert.ok(allowedFor(g.tags, tags), w.garment + ' for ' + tags);
            if (w.material) assert.ok((CORE.materials[w.material].categories ?? []).includes(CORE.categories[w.garment]), w.material + ' on ' + w.garment);
            if (w.color) assert.ok(CORE.colors[w.color], w.color);
            if (w.layer) assert.ok(g.layers.length > 1 && g.layers.includes(w.layer));
        }
        assert.ok(!r.worn.some(w => w.garment === 'power_armour' || w.garment === 'tshirt' || w.garment === 'bodysuit'), 'era/genre gear never rolls without its era');
        if (!tags.includes('role:guard')) assert.ok(!r.worn.some(w => ['armor_vest', 'tabard'].includes(w.garment)), 'uniforms only for their role');
        if (tags.includes('class:peasant') || tags.includes('class:destitute')) {
            assert.ok(!r.worn.some(w => w.garment === 'gown'), 'a gown is two classes away');
            assert.ok(!r.worn.some(w => w.material === 'silk' || w.material === 'lace' || w.material === 'chiffon'), 'no dear cloth below merchant');
            for (const w of r.worn) if (w.color && r.palette !== 'peasant_drab') assert.ok(!['crimson', 'gold', 'tyrian'].includes(w.color));
        }
        const v = outfitView({ worn: r.worn }, { catalog: CORE, anatomy: ANATOMY });
        assert.ok(v.items.every(x => x.item.known));
        void lay;
    }
});

test('roller: the guard in the cold gets martial colours; a barefoot rule; sandals satisfy default feet but not toes', () => {
    const g = roll({ tags: ['role:guard', 'class:commoner'], seed: 3 });
    assert.equal(g.palette, 'martial');
    for (const w of g.worn) if (w.color && !['leather', 'steel'].includes(w.material) && CORE.categories[w.garment] !== 'underwear') assert.ok([...CORE.palettes.martial.base, ...CORE.palettes.martial.accent].includes(w.color), w.color);
    // barefoot: destitute is in the default feet rule's unless
    for (let i = 0; i < 10; i++) assert.deepEqual(roll({ tags: ['class:destitute'], seed: 'b' + i }).required, ['nipples', 'groin', 'privates', 'anus', 'buttocks']);
    // only sandals as footwear: default feet is met by sandals; conservative (toes) needs shoes, and still honours unless
    const cat = { ...CORE, garments: { ...CORE.garments }, categories: { ...CORE.categories } };
    delete cat.garments.boots;
    const only = { ...cat, garments: { ...cat.garments } }; delete only.garments.shoes;
    const tpl = DEFAULT_TEMPLATE.map(s => (s.id === 'feet' ? { ...s, chance: 100 } : s));
    const d = rollOutfit({ catalog: only, anatomy: ANATOMY, seed: 1, template: tpl });
    assert.ok(d.worn.some(w => w.garment === 'sandals'));
    assert.deepEqual(d.uncovered, []);
    const strict = rollOutfit({ catalog: cat, anatomy: ANATOMY, style: 'conservative', seed: 1, template: tpl });
    opaqueOk(strict, cat);
    assert.ok(strict.worn.some(w => w.garment === 'shoes'), JSON.stringify(strict.worn));
    assert.ok(!strict.worn.some(w => w.garment === 'sandals'));
    assert.deepEqual(strict.uncovered, []);
    for (let i = 0; i < 15; i++) { const x = rollOutfit({ catalog: cat, anatomy: ANATOMY, style: 'conservative', seed: 's' + i, template: tpl }); assert.deepEqual(x.uncovered, []); opaqueOk(x, cat); }
    const strictBare = rollOutfit({ catalog: cat, anatomy: ANATOMY, style: 'conservative', tags: ['barefoot'], seed: 1, template: tpl.filter(s => s.id !== 'feet') });
    assert.ok(!strictBare.required.includes('toe_l'));
    assert.ok(!strictBare.worn.some(w => CORE.categories[w.garment] === 'footwear'));
});

test('roller: the fallback covers a zone no pick can; a missing fallback is listed as uncovered', () => {
    // underwear and every pelvis piece gone except the fallback loincloth, which no slot may pick (template without underwear)
    const keep = new Set(['loincloth', 'breast_band', 'shoes', 'shirt', 'cloak']);
    const cat = { ...CORE, garments: Object.fromEntries(Object.entries(CORE.garments).filter(([k]) => keep.has(k))) };
    const r = rollOutfit({ catalog: cat, anatomy: ANATOMY, seed: 2, template: [{ id: 'top', categories: ['tops'], fills: ['chest'], chance: 100 }] });
    const lc = r.worn.find(w => w.garment === 'loincloth');
    assert.ok(lc, JSON.stringify(r));
    assert.deepEqual(r.uncovered, []);
    opaqueOk(r, cat);
    // with the extra pick blocked (only the fallback-less style): modesty extra pick finds the loincloth itself
    const pickOnly = rollOutfit({ catalog: cat, anatomy: ANATOMY, style: { modesty: { cover_opaque: ['groin'] } }, seed: 2, template: [] });
    assert.deepEqual(pickOnly.worn.map(w => w.garment), ['loincloth']);
    assert.equal(pickOnly.style, 'custom');
    // no garment covers the zone and no fallback: uncovered + a note
    const none = { ...CORE, garments: { shirt: CORE.garments.shirt } };
    const u = rollOutfit({ catalog: none, anatomy: ANATOMY, seed: 2, style: { modesty: { cover_opaque: ['groin'] } }, template: [] });
    assert.deepEqual(u.uncovered, ['groin']);
    assert.ok(u.notes.some(n => /nothing could cover groin \(no fallback\)/.test(n)));
    // the fallback garment is used when nothing else can be picked: a sheer-only catalog
    const sheer = { ...CORE, garments: { veilpants: { name: 'veil pants', covers: ['groin'], layers: ['middle'], transparency: 'sheer' }, loincloth: CORE.garments.loincloth }, categories: { ...CORE.categories, veilpants: 'legwear' } };
    const st = { modesty: { cover_opaque: ['groin'] }, fallbacks: { groin: { garment: 'loincloth', material: 'linen', color: 'undyed' } } };
    const s = rollOutfit({ catalog: { ...sheer, categories: { veilpants: 'legwear' } }, anatomy: ANATOMY, seed: 2, style: st, template: [{ id: 'legs', categories: ['legwear'], chance: 100 }] });
    assert.deepEqual(s.worn.map(w => w.garment), ['loincloth']);
    assert.deepEqual(s.fallbacks, ['groin']);
    assert.deepEqual(s.worn[0], { id: 'loincloth', garment: 'loincloth', material: 'linen', color: 'undyed' });
    assert.ok(s.notes.some(n => /fallback for groin: loincloth/.test(n)));
    // a fallback that is not in the catalog
    const gone = rollOutfit({ catalog: { ...CORE, garments: {} }, anatomy: ANATOMY, seed: 2, style: st, template: [] });
    assert.deepEqual(gone.uncovered, ['groin']);
    assert.ok(gone.notes.some(n => /the fallback "loincloth" is not in the catalog/.test(n)));
    // a fallback that clashes with what is worn
    const blocker = { ...CORE, garments: { wrap: { name: 'wrap', covers: ['groin'], layers: ['skin'], transparency: 'sheer' }, loincloth: CORE.garments.loincloth }, categories: { wrap: 'underwear', loincloth: 'underwear' } };
    const cl = rollOutfit({ catalog: blocker, anatomy: ANATOMY, seed: 2, style: { modesty: {} }, template: [{ id: 'u', categories: ['underwear'], fills: ['groin'], chance: 100 }] });
    assert.equal(cl.worn.length, 1);
    const opq = { ...blocker, garments: { ...blocker.garments, wrap: { ...blocker.garments.wrap, transparency: undefined, tags: ['style:revealing'] } } };
    const off = rollOutfit({ catalog: opq, anatomy: ANATOMY, seed: 2, style: st, exclude: [], template: [{ id: 'u', categories: ['underwear'], fills: ['groin'], chance: 100 }] });
    assert.ok(off.worn.length >= 1);
    const sheerFirst = rollOutfit({ catalog: blocker, anatomy: ANATOMY, seed: 2, style: { ...st, modesty: { cover_opaque: ['groin'] } }, template: [{ id: 'u', categories: ['underwear'], chance: 100 }], exclude: ['nothing'] });
    assert.deepEqual(sheerFirst.worn.map(w => w.garment), ['loincloth'], 'a sheer wrap never covers a required zone');
    // the fallback takes off a sheer wrap the template put on (a style that only asks later)
    const tpl2 = [{ id: 'u', categories: ['underwear'], chance: 100 }];
    const wrapOnly = { ...blocker, garments: { wrap: blocker.garments.wrap, loincloth: blocker.garments.loincloth } };
    const replaced = rollOutfit({ catalog: wrapOnly, anatomy: ANATOMY, seed: 2, style: st, template: tpl2 });
    assert.deepEqual(replaced.worn.map(w => w.garment), ['loincloth']);
    const cl2 = rollOutfit({ catalog: blocker, anatomy: ANATOMY, seed: 2, style: st, template: [] });
    assert.deepEqual(cl2.worn.map(w => w.garment), ['loincloth'], 'the sheer wrap is never picked for a modesty zone');
});

test('roller: modesty items roll opaque only (no lace on the pelvis), a sheer cap never covers a modesty zone', () => {
    for (let i = 0; i < 40; i++) {
        const r = roll({ tags: ['class:noble'], seed: 'o' + i });
        const lay = opaqueOk(r);
        for (const it of lay.items) if ([...it.covers].some(z => r.required.includes(z))) assert.ok(!['lace', 'chiffon', 'gauze'].includes(it.material.toLowerCase()), it.material);
    }
    // the relaxed style: lace may roll where nothing is required
    let lace = false;
    for (let i = 0; i < 80 && !lace; i++) lace = roll({ tags: ['class:noble'], style: 'relaxed', seed: 'l' + i }).worn.some(w => w.material === 'lace');
    assert.ok(lace, 'lace rolls when the style does not require the zone');
});

test('roller: layer order and alternatives; occupies blocks a clash; slots skip when their zones are covered', () => {
    const r = roll({ tags: ['era:modern'], seed: 7, template: [{ id: 'a', categories: ['tops'], fills: ['chest'], chance: 100 }, { id: 'b', categories: ['tops'], chance: 100, count: 3 }] });
    const lay = opaqueOk(r);
    for (const it of lay.items) assert.equal(it.layers.length, 1);
    // armour vest (middle+outer) never rolls over a dress on middle
    const cat = { ...CORE, garments: { peasant_dress: CORE.garments.peasant_dress, armor_vest: CORE.garments.armor_vest } };
    const a = rollOutfit({ catalog: cat, anatomy: ANATOMY, tags: ['role:guard'], style: 'anything_goes', seed: 1, template: [{ id: 'd', categories: ['dresses'], chance: 100 }, { id: 'v', categories: ['armour'], chance: 100 }] });
    assert.deepEqual(a.worn.map(w => w.garment), ['peasant_dress']);
    // the T-shirt takes its first free layer and writes it: skin, then inner over a skin piece
    const t = rollOutfit({ catalog: { ...CORE, garments: { chemise: CORE.garments.chemise, tshirt: CORE.garments.tshirt } }, anatomy: ANATOMY, tags: ['era:modern'], style: 'anything_goes', seed: 1, template: [{ id: 'c', categories: ['underwear'], chance: 100 }, { id: 't', categories: ['tops'], chance: 100 }] });
    assert.deepEqual(t.worn.map(w => [w.garment, w.layer ?? '']), [['chemise', ''], ['tshirt', 'inner']]);
    const t2 = rollOutfit({ catalog: { ...CORE, garments: { tshirt: CORE.garments.tshirt } }, anatomy: ANATOMY, tags: ['era:modern'], style: 'anything_goes', seed: 1, template: [{ id: 't', categories: ['tops'], chance: 100 }] });
    assert.equal(t2.worn[0].layer, 'skin');
    // a slot whose zones are covered is skipped: legwear never rolls under a dress
    for (let i = 0; i < 20; i++) { const x = roll({ tags: ['cut:feminine', 'class:peasant'], seed: 'd' + i }); if (x.worn.some(w => w.garment === 'peasant_dress' || w.garment === 'gown')) assert.ok(!x.worn.some(w => ['trousers', 'skirt'].includes(w.garment)), JSON.stringify(x.worn)); }
    // chance 0 never fills; a climate entry replaces the chance
    assert.deepEqual(roll({ style: 'anything_goes', seed: 1, template: [{ id: 'x', categories: ['drapes'], chance: 0 }] }).worn, []);
    assert.equal(roll({ style: 'anything_goes', tags: ['climate:cold'], seed: 1, template: [{ id: 'x', categories: ['drapes'], chance: 0, climate: { cold: 100 } }] }).worn.length, 1);
    assert.equal(roll({ style: 'anything_goes', tags: ['climate:hot'], seed: 1, template: [{ id: 'x', categories: ['drapes'], chance: 100, climate: { cold: 0 } }] }).worn.length, 1);
    // count: up to that many of one category, no repeats
    const acc = { ...CORE, garments: { belt: CORE.garments.belt, sash: { name: 'sash', covers: [], at: ['abdomen'], layers: ['outer'], tags: [] }, ring: { name: 'ring', covers: [], layers: ['skin'], tags: [] } }, categories: { belt: 'accessories', sash: 'accessories', ring: 'accessories' } };
    const two = rollOutfit({ catalog: acc, anatomy: ANATOMY, style: 'anything_goes', seed: 1, template: [{ id: 'a', categories: ['accessories'], chance: 100, count: 2 }] });
    assert.equal(two.worn.length, 2);
    assert.equal(new Set(two.worn.map(w => w.garment)).size, 2);
    assert.deepEqual(layoutOutfit(two.worn, { catalog: acc, anatomy: ANATOMY }).clashes, []);
    // one accessory and room for three: it is worn once (accessories never clash, so only the no-repeat rule stops it)
    const one = rollOutfit({ catalog: { ...acc, garments: { belt: CORE.garments.belt } }, anatomy: ANATOMY, style: 'anything_goes', seed: 1, template: [{ id: 'a', categories: ['accessories'], chance: 100, count: 3 }] });
    assert.deepEqual(one.worn.map(w => w.id), ['belt']);
    // a slot whose zones are already covered draws nothing from the random source
    const counting = () => { let n = 0; const base = seededRng(4); return { rng: () => { n++; return base(); }, n: () => n }; };
    const shirtOnly = { ...CORE, garments: { shirt: CORE.garments.shirt } };
    const c1 = counting(), c2 = counting();
    rollOutfit({ catalog: shirtOnly, anatomy: ANATOMY, style: 'anything_goes', rng: c1.rng, template: [{ id: 'a', categories: ['tops'], fills: ['chest'], chance: 100 }] });
    rollOutfit({ catalog: shirtOnly, anatomy: ANATOMY, style: 'anything_goes', rng: c2.rng, template: [{ id: 'a', categories: ['tops'], fills: ['chest'], chance: 100 }, { id: 'b', categories: ['tops'], fills: ['chest'], chance: 100 }] });
    assert.equal(c2.n(), c1.n());
});

test('roller: a non-humanoid anatomy gets only garments that fit it, and only its own zones are required', () => {
    const anatomy = { default: 'humanoid', kinds: { human: 'humanoid', serpent: 'naga' }, anatomies: { ...ANATOMY.anatomies, naga: { label: 'Naga', regions: ANATOMY.anatomies.humanoid.regions.filter(r => r.id !== 'legs') } } };
    const an = anatomyFor(anatomy, 'serpent');
    assert.equal(an.id, 'naga');
    assert.equal(fitsAnatomy(CORE.garments.boots, an), false);
    assert.equal(fitsAnatomy(CORE.garments.shirt, an), true);
    assert.equal(fitsAnatomy(CORE.garments.shirt, null), false);
    for (let i = 0; i < 20; i++) {
        const r = rollOutfit({ catalog: CORE, anatomy, kind: 'serpent', seed: 'n' + i, tags: ['class:commoner'] });
        assert.deepEqual(r.required, ['nipples', 'groin', 'privates', 'anus', 'buttocks'], 'no feet to shod');
        assert.deepEqual(r.uncovered, []);
        for (const w of r.worn) assert.ok(fitsAnatomy(CORE.garments[w.garment], an), w.garment);
        assert.ok(!r.worn.some(w => ['boots', 'sandals', 'shoes', 'trousers', 'peasant_dress', 'skirt', 'gown', 'apron', 'cloak'].includes(w.garment)), JSON.stringify(r.worn));
    }
});

test('roller colours: plain undergarments, natural leather, material colour lists, one accent, adjacent layers differ, monochrome', () => {
    for (let i = 0; i < 30; i++) {
        const r = roll({ tags: ['class:noble'], seed: 'c' + i });
        let accents = 0;
        for (const w of r.worn) {
            if (CORE.categories[w.garment] === 'underwear') assert.ok(['white'].includes(w.color), 'noble palette under: ' + w.color);
            if (w.material === 'leather') assert.ok(CORE.materials.leather.natural.includes(w.color), w.color);
            if (w.color && CORE.palettes.noble_rich.accent.includes(w.color)) accents++;
        }
        assert.ok(accents <= 1, JSON.stringify(r.worn));
        assert.equal(r.palette, 'noble_rich');
    }
    for (let i = 0; i < 30; i++) {
        const r = roll({ tags: ['class:peasant'], seed: 'h' + i });
        for (const w of r.worn) {
            if (CORE.categories[w.garment] === 'underwear') assert.equal(w.color, 'undyed');
            if (w.material === 'homespun') assert.ok(CORE.materials.homespun.colors.includes(w.color), w.color);
        }
    }
    // no palette: underwear white or undyed, other colours by cost (no dear dye below merchant)
    for (let i = 0; i < 30; i++) {
        const r = roll({ tags: ['class:peasant'], palette: false, seed: 'np' + i });
        assert.equal(r.palette, null);
        for (const w of r.worn) {
            if (CORE.categories[w.garment] === 'underwear') assert.ok(['undyed', 'white'].includes(w.color));
            else if (w.color) assert.ok(!['crimson', 'deep_green', 'midnight_blue', 'gold', 'tyrian', 'octarine'].includes(w.color), w.color);
        }
    }
    let rich = false;
    for (let i = 0; i < 40 && !rich; i++) rich = roll({ tags: ['class:merchant'], palette: false, seed: 'mp' + i }).worn.some(w => ['crimson', 'deep_green', 'midnight_blue', 'gold', 'tyrian', 'octarine'].includes(w.color));
    assert.ok(rich, 'a merchant may wear dear dye');
    // a peasant palette that lists a dear colour may use it
    const pp = { tags: [], base: ['crimson'] };
    const pr = roll({ tags: ['class:peasant'], palette: pp, seed: 1, template: [{ id: 'top', categories: ['tops'], fills: ['chest'], chance: 100 }], style: 'anything_goes' });
    assert.equal(pr.palette, 'custom');
    assert.ok(pr.worn.every(w => w.material !== 'linen' && w.material !== 'wool' || w.color === 'crimson'), JSON.stringify(pr.worn));
    // adjacent layers differ when the palette allows; monochrome keeps one colour
    const two = { tags: [], base: ['black', 'grey'] };
    const tpl = [{ id: 'a', categories: ['tops'], fills: ['chest'], chance: 100 }, { id: 'b', categories: ['drapes'], chance: 100 }];
    const cat = { ...CORE, materials: { linen: CORE.materials.linen }, garments: { shirt: CORE.garments.shirt, tabard: { ...CORE.garments.tabard, tags: [] } } };
    for (let i = 0; i < 15; i++) {
        const r = rollOutfit({ catalog: cat, anatomy: ANATOMY, palette: two, style: 'anything_goes', seed: 'a' + i, template: tpl });
        assert.equal(r.worn.length, 2);
        assert.notEqual(r.worn[0].color, r.worn[1].color);
        const m = rollOutfit({ catalog: cat, anatomy: ANATOMY, palette: { tags: ['monochrome'], base: ['black'] }, style: 'anything_goes', seed: 'a' + i, template: tpl });
        assert.deepEqual(m.worn.map(w => w.color), ['black', 'black']);
    }
    let same = 0;
    for (let i = 0; i < 20; i++) { const m = rollOutfit({ catalog: cat, anatomy: ANATOMY, palette: { tags: ['monochrome'], base: ['black', 'grey'] }, style: 'anything_goes', seed: 'mo' + i, template: tpl }); if (m.worn[0].color === m.worn[1].color) same++; }
    assert.ok(same > 0, 'a monochrome palette does not force adjacent layers apart');
    // an accent is used sometimes, never twice
    let used = 0;
    const acc = { tags: [], base: ['black'], accent: ['gold'] };
    const cat2 = { ...CORE, garments: { shirt: CORE.garments.shirt, cloak: CORE.garments.cloak, belt: CORE.garments.belt } };
    for (let i = 0; i < 40; i++) {
        const r = rollOutfit({ catalog: cat2, anatomy: ANATOMY, palette: acc, style: 'anything_goes', seed: 'ac' + i, template: [{ id: 'a', categories: ['tops'], chance: 100 }, { id: 'b', categories: ['drapes'], chance: 100 }, { id: 'c', categories: ['accessories'], chance: 100 }] });
        const golds = r.worn.filter(w => w.color === 'gold');
        assert.ok(golds.length <= 1);
        if (golds.length) { used++; assert.notEqual(golds[0].garment, 'shirt', 'the shirt is neither outermost nor an accessory'); }
    }
    assert.ok(used > 3 && used < 37, 'accent used ' + used);
});

test('roller options: exclude, unknown style or palette noted, default style, palette by id', () => {
    for (let i = 0; i < 15; i++) assert.ok(!roll({ tags: ['role:guard'], exclude: ['armour'], seed: 'e' + i }).worn.some(w => w.garment === 'armor_vest'));
    let vest = false;
    for (let i = 0; i < 40 && !vest; i++) vest = roll({ tags: ['role:guard'], seed: 'e' + i }).worn.some(w => w.garment === 'armor_vest');
    assert.ok(vest, 'a guard can roll the armour vest');
    const u = roll({ style: 'nope', seed: 1 });
    assert.equal(u.style, null);
    assert.deepEqual(u.required, []);
    assert.ok(u.notes.some(n => /no style preset "nope"/.test(n)));
    assert.equal(rollOutfit({ catalog: CORE, anatomy: ANATOMY, style: null, seed: 1 }).style, 'default');
    assert.equal(roll({ palette: 'tavern', seed: 1 }).palette, 'tavern');
    const np = roll({ palette: 'nope', seed: 1 });
    assert.equal(np.palette, null);
    assert.ok(np.notes.some(n => /no palette "nope"/.test(n)));
    const empty = rollOutfit({});
    assert.deepEqual(empty.worn, []);
    assert.equal(empty.style, null);
    assert.deepEqual(rollOutfit({ catalog: CORE, anatomy: ANATOMY, template: null, style: 'anything_goes' }).worn, []);
});

test('POST /catalog/roll: seeded by world + NPC + rerolls, world outfit_tags, validation of style and palette', () => {
    const d = world(d => { const wj = JSON.parse(fs.readFileSync(path.join(d, 'world.json'))); wj.outfit_tags = ['era:modern']; fs.writeFileSync(path.join(d, 'world.json'), JSON.stringify(wj)); });
    const c = client(d);
    const a = c.post('/catalog/roll', { json: { npc: 'hesk', tags: ['class:peasant', 'cut:feminine'] } });
    assert.equal(a.status_code, 200);
    const j = a.json();
    assert.equal(j.seed, outfitSeed('default', 'hesk', 0));
    assert.equal(j.rerolls, 0);
    assert.equal(j.style, 'default');
    const cat = loadCatalog(d).data;
    assert.deepEqual(j.worn, rollOutfit({ catalog: cat, anatomy: ANATOMY, tags: ['class:peasant', 'cut:feminine', 'era:modern'], seed: j.seed }).worn);
    assert.deepEqual(c.post('/catalog/roll', { json: { npc: 'hesk', tags: ['class:peasant', 'cut:feminine'] } }).json(), j, 'the same NPC rolls the same outfit');
    const r2 = c.post('/catalog/roll', { json: { npc: 'hesk', rerolls: 1, tags: ['class:peasant', 'cut:feminine'] } }).json();
    assert.equal(r2.seed, outfitSeed('default', 'hesk', 1));
    assert.equal(r2.rerolls, 1);
    const s = c.post('/catalog/roll', { json: { seed: 'fixed', style: 'relaxed', palette: 'noble_rich', exclude: ['plain'], kind: 'human' } }).json();
    assert.equal(s.seed, 'fixed');
    assert.equal(s.palette, 'noble_rich');
    assert.deepEqual(s.required, ['privates']);
    assert.ok(!s.worn.some(w => (cat.garments[w.garment].tags ?? []).includes('plain')));
    assert.equal(c.post('/catalog/roll', { json: { seed: 'fixed', palette: false } }).json().palette, null);
    let bad = c.post('/catalog/roll', { json: { style: 'nope' } });
    assert.equal(bad.status_code, 422);
    assert.equal(bad.json().detail.error, 'unknown_style');
    bad = c.post('/catalog/roll', { json: { palette: 'nope' } });
    assert.equal(bad.json().detail.error, 'unknown_palette');
    assert.equal(c.post('/catalog/roll', { json: { tags: 'x' } }).status_code, 422);
    assert.equal(c.post('/catalog/roll', { json: { rerolls: -1 } }).status_code, 422);
    assert.equal(c.post('/catalog/roll', {}).status_code, 422);
    // a tshirt can roll here because the world's outfit_tags say modern
    let tee = false;
    for (let i = 0; i < 30 && !tee; i++) tee = c.post('/catalog/roll', { json: { npc: 'n' + i } }).json().worn.some(w => w.garment === 'tshirt' || w.garment === 'bodysuit');
    assert.ok(tee);
});
