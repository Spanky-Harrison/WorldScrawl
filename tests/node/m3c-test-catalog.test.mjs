// LD-7 M3c: the minimal test catalog in the core pack (56 garments, materials, colors, palettes, style presets, 5 outfit presets)
// through the real loader, the real layout and visibility code, the real roller and the real routes; plus the preset loader,
// validator and roller paths that M3c added (shared/outfit-roller.mjs checkPreset, choosePreset, rollOutfit({preset}), POST /catalog/roll {preset}).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, client, copytree, tmpPath } from './helpers.mjs';
import { ANATOMY } from '../../plugin/anatomy.mjs';
import { loadCatalog, checkCustomGarment } from '../../plugin/catalog.mjs';
import { LAYERS, TIGHTNESS, checkCatalog, layoutOutfit, normName, outfitView, stackAt } from '../../plugin/shared/outfit.mjs';
import { anatomyFor } from '../../plugin/shared/zones.mjs';
import { allowedFor, checkPreset, checkTags, choosePreset, facetValues, queryMatches, requiredZones, rollOutfit, seededRng } from '../../plugin/shared/outfit-roller.mjs';

const LOADED = loadCatalog(ROOT);
const CAT = LOADED.data;
const HUMAN = anatomyFor(ANATOMY, 'human');
const STYLES = ['default', 'conservative', 'relaxed', 'anything_goes'];
const PRESETS = ['peasant_woman_working', 'town_guard', 'noble_court_dress', 'sailor', 'beggar'];
const world = (extra = null) => { const d = path.join(tmpPath(), 'w'); copytree(ROOT, d); if (extra) extra(d); return d; };
const both = n => [n + '_l', n + '_r'];
const TORSO = ['upper_chest', 'chest', 'breasts', 'nipples', 'abdomen'];
const BACK = ['upper_back', 'mid_back', 'lower_back'];
const PELVIS = ['groin', 'privates', 'anus', 'buttocks'];
const NECK = ['neck_front', 'neck_back'];
const ARMS = [...both('shoulder'), ...both('bicep'), ...both('elbow'), ...both('forearm')];
const HANDS = [...both('hand'), ...both('finger')];
const LEGS = [...both('upper_thigh'), ...both('lower_thigh'), ...both('knee'), ...both('shin'), ...both('ankle')];
const FEET = [...both('foot'), ...both('toe')];
const HEAD = ['scalp', ...both('ear'), 'forehead'];
const FACE = [...both('eye'), 'nose', 'lower_face'];
const ZONES = HUMAN.ids;
const sorted = a => [...a].sort();
const view = (worn, extra = {}) => outfitView({ worn, ...extra }, { catalog: CAT, anatomy: ANATOMY });
const layout = worn => layoutOutfit(worn, { catalog: CAT, anatomy: ANATOMY });
const coversOf = g => sorted(layout([{ garment: g }]).items[0].covers);
const skinAt = (v, z) => v.zones.get(z).skin;
const topAt = (v, z) => v.zones.get(z).seen[0];

test('the core pack loads clean through loadCatalog: counts, one pack, nothing left out', () => {
    assert.deepEqual(LOADED.problems, []);
    assert.deepEqual(LOADED.warnings, []);
    assert.deepEqual(CAT.packs, ['core']);
    assert.equal(Object.keys(CAT.garments).length, 58);
    assert.equal(Object.keys(CAT.materials).length, 10);
    assert.equal(Object.keys(CAT.colors).length, 21);
    assert.equal(Object.keys(CAT.palettes).length, 8);
    assert.equal(Object.keys(CAT.styles).length, 4);
    assert.deepEqual(Object.keys(CAT.presets).sort(), [...PRESETS].sort());
    for (const id of Object.keys(CAT.garments)) assert.equal(CAT.sources[id], 'core', id);
    assert.deepEqual([...new Set(Object.values(CAT.categories))].sort(), ['accessories', 'armour', 'drapes', 'dresses', 'footwear', 'handwear', 'headwear', 'legwear', 'outerwear', 'tops', 'trinkets', 'underwear']);
    const files = fs.readdirSync(path.join(ROOT, '..', '..', 'plugin', 'catalog', 'packs', 'core', 'garments')).map(f => f.slice(0, -5)).sort();
    assert.deepEqual(files, [...new Set(Object.values(CAT.categories))].sort(), 'every category file has garments and every garment is in one');
});

test('the 22 garments of M3a are still there under the same ids and names', () => {
    const first = { belt: 'belt', armor_vest: 'armour vest', power_armour: 'power armour', cloak: 'cloak', tabard: 'tabard', veil: 'veil', peasant_dress: 'peasant dress', gown: 'gown', sandals: 'sandals', boots: 'boots', shoes: 'shoes', eyepatch: 'eyepatch', trousers: 'trousers', skirt: 'skirt', apron: 'apron', tshirt: 'T-shirt', shirt: 'shirt', tunic: 'tunic', chemise: 'chemise', bodysuit: 'bodysuit', loincloth: 'loincloth', breast_band: 'breast band' };
    for (const [id, name] of Object.entries(first)) assert.equal(CAT.garments[id]?.name, name, id);
    assert.deepEqual(CAT.garments.cloak.aliases, ['mantle']);
    assert.deepEqual([CAT.garments.belt.at, CAT.garments.belt.layers, CAT.garments.belt.where], [['abdomen'], ['middle', 'outer'], 'at the waist'], 'the belt keeps its anchor: keys hang from it');
    assert.deepEqual(CAT.garments.tshirt.layers, ['skin', 'inner']);
});

test('every garment is valid on its own and against the rest: zones, layers, tags, names and aliases', () => {
    assert.deepEqual(checkCatalog(CAT, ANATOMY), [], 'the batch validator (schema, zones, name and alias collisions)');
    const seen = new Map();
    for (const [id, g] of Object.entries(CAT.garments)) {
        assert.deepEqual(checkCustomGarment(CAT, { id, category: CAT.categories[id], garment: g }), [], id + ': the wizard validator agrees');
        assert.deepEqual(checkTags(g.tags, id), [], id);
        assert.ok(g.tags.length >= 2, id + ' is tagged');
        assert.equal((g.layers === undefined) !== (g.occupies === undefined), true, id + ': exactly one of layers / occupies');
        for (const z of [...(g.covers ?? []), ...(g.at ?? []), ...Object.values(g.toggles ?? {}).flat()]) assert.ok(HUMAN.byId.has(z), id + ': plain zone ' + z);
        assert.equal(new Set(g.covers ?? []).size, (g.covers ?? []).length, id + ': no zone twice');
        for (const form of new Set([id, g.name, ...(g.aliases ?? [])].map(normName))) {
            assert.ok(form, id);
            assert.equal(seen.has(form) ? seen.get(form) : id, id, '"' + form + '" is answered by two garments');
            seen.set(form, id);
        }
        for (const l of g.layers ?? g.occupies) assert.ok(LAYERS.includes(l), id);
        if (g.tightness !== undefined) assert.ok(TIGHTNESS.includes(g.tightness), id);
    }
    // the same checks catch a planted collision and a planted bad zone
    const bad = { ...CAT, garments: { ...CAT.garments, dup: { name: 'Thong', covers: ['groin'], layers: ['skin'] }, bad: { name: 'bad', covers: ['crotch'], layers: ['skin'] } } };
    const probs = checkCatalog(bad, ANATOMY);
    assert.ok(probs.some(p => /"thong" and "dup" both answer to "thong"|"dup" and "thong"/.test(p)), probs.join('|'));
    assert.ok(probs.some(p => /unknown zone "crotch"/.test(p)));
});

test('materials, colors and palettes: names resolve, tags are valid, palettes only name catalog colors', () => {
    const cats = new Set(Object.values(CAT.categories));
    for (const [id, m] of Object.entries(CAT.materials)) {
        assert.deepEqual(checkTags(m.tags, id), []);
        for (const c of m.categories ?? []) assert.ok(cats.has(c), id + ' suits the category ' + c);
        for (const c of [...(m.natural ?? []), ...(m.colors ?? [])]) assert.ok(CAT.colors[c], id + ': color ' + c);
    }
    for (const [id, c] of Object.entries(CAT.colors)) assert.deepEqual(checkTags(c.tags, id), []);
    for (const [id, p] of Object.entries(CAT.palettes)) { assert.deepEqual(checkTags(p.tags, id), []); for (const c of [...p.base, ...(p.accent ?? []), ...(p.under ?? [])]) assert.ok(CAT.colors[c], id + ': ' + c); }
    assert.deepEqual(CAT.palettes.sailor.tags, ['role:sailor']);
    // transparency lives on materials: opaque ones are plain, lace is translucent, gauze and chiffon are sheer
    assert.equal(CAT.materials.lace.transparency, 'translucent');
    assert.equal(CAT.materials.gauze.transparency, 'sheer');
    assert.equal(CAT.materials.chiffon.transparency, 'sheer');
    for (const m of ['linen', 'wool', 'homespun', 'leather', 'silk', 'steel']) assert.equal(CAT.materials[m].transparency, undefined, m);
    // handwear is a category the materials know
    assert.ok(CAT.materials.leather.categories.includes('handwear') && CAT.materials.wool.categories.includes('handwear'));
});

test('every rule has a garment that exercises it (the checklist of the proposal, §7.8)', () => {
    const G = CAT.garments;
    const has = (pred) => Object.entries(G).filter(([, g]) => pred(g)).map(([id]) => id);
    // every layer, as a single fixed layer, an alternative, or held at once
    for (const l of LAYERS) assert.ok(has(g => (g.layers ?? g.occupies).includes(l)).length >= 3, l);
    assert.deepEqual(['chemise', 'loincloth'].map(id => G[id].layers), [['skin'], ['skin']]);
    assert.deepEqual(G.shirt.layers, ['inner']);
    for (const id of ['tunic', 'peasant_dress']) assert.deepEqual(G[id].layers, ['middle']);
    for (const id of ['jacket', 'apron', 'cuirass']) assert.ok(G[id].layers.includes('outer'), id);
    for (const id of ['cloak', 'cape', 'veil']) assert.deepEqual(G[id].layers, ['drape']);
    assert.ok(G.robe.layers.includes('middle') && G.robe.tightness === 'loose');
    // occupies: the vest holds middle + outer; plate and power armour hold every layer but skin, cover every zone, obscure, bulk 1, strict
    assert.deepEqual(G.armor_vest.occupies, ['middle', 'outer']);
    assert.deepEqual(has(g => g.occupies).sort(), ['armor_vest', 'full_plate', 'power_armour']);
    for (const id of ['full_plate', 'power_armour']) {
        assert.deepEqual(G[id].occupies, ['inner', 'middle', 'outer', 'drape'], id);
        assert.deepEqual(sorted(G[id].covers), sorted(ZONES), id + ' covers all 48 zones');
        assert.equal(G[id].tightness, 'obscuring'); assert.equal(G[id].bulk, 1); assert.equal(G[id].strict, true); assert.equal(G[id].figure, 'armoured');
    }
    // toggles
    assert.deepEqual(G.cloak.toggles, { hood: ['scalp', 'ear_l', 'ear_r', 'neck_back'] });
    assert.deepEqual(Object.keys(G.visored_helm.toggles), ['visor']);
    assert.deepEqual(sorted(G.visored_helm.toggles.visor), sorted([...FACE, 'neck_front']));
    // transparency caps (the rest come from materials) and tightness
    assert.deepEqual(['fishnet_top', 'chiffon_overdress', 'bodystocking'].map(id => G[id].transparency), ['sheer', 'sheer', 'sheer']);
    assert.equal(G.lace_mantle.transparency, 'translucent');
    assert.deepEqual(has(g => g.transparency).sort(), ['bodystocking', 'chiffon_overdress', 'fishnet_top', 'lace_mantle']);
    assert.deepEqual(['bodystocking', 'hose', 'corset', 'bodysuit', 'cuirass'].map(id => G[id].tightness), Array(5).fill('skin_tight'));
    assert.equal(G.lace_mantle.tightness, 'obscuring');
    assert.deepEqual(['cloak', 'full_veil_robe', 'armor_vest', 'full_plate', 'power_armour'].map(id => G[id].tightness), Array(5).fill('obscuring'));
    for (const t of TIGHTNESS) assert.ok(has(g => (g.tightness ?? 'loose') === t).length >= 3, t);
    // every named tricky garment, accessory and alias exists
    for (const id of ['bra', 'tube_top', 'cutout_top', 'pasties', 'thong', 'crotchless_panties', 'backless_dress', 'crop_top', 'sleeveless_tunic', 'half_mask', 'domino_mask', 'eyepatch', 'single_bracer', 'open_helm', 'full_helm', 'fingerless_gloves', 'sandals', 'apron', 'piercing', 'brooch', 'necklace', 'belt', 'ring', 'keys', 'hose', 'corset', 'full_veil_robe']) assert.ok(G[id], id);
    // fixed and variable layers of the accessories
    assert.deepEqual([G.piercing.layers, G.brooch.layers, G.ring.layers, G.necklace.layers], [['skin'], ['drape'], ['skin'], ['skin', 'inner', 'middle', 'outer']]);
    for (const id of ['piercing', 'brooch', 'necklace', 'ring', 'keys', 'belt']) { assert.deepEqual(G[id].covers, [], id); assert.ok(G[id].at.length, id); }
    // the stricter style's modesty fallbacks and the materials' transparency map are what the roller relies on
    for (const z of ['groin', 'privates', 'anus', 'buttocks', 'nipples', 'feet', 'toes']) assert.ok(CAT.styles.default.fallbacks[z], z);
});

test('the tricky covers cover exactly the zones that were meant (through the real layout)', () => {
    const none = z => assert.deepEqual(z, []);
    const exact = (g, zones) => assert.deepEqual(coversOf(g), sorted(zones), g);
    exact('bra', ['breasts', 'nipples']);
    exact('pasties', ['nipples']);
    exact('thong', ['groin', 'privates', 'anus']);
    exact('crotchless_panties', ['groin', 'buttocks']);
    exact('tube_top', ['chest', 'breasts', 'nipples', 'mid_back']);
    exact('crop_top', ['upper_chest', 'chest', 'breasts', 'nipples', ...both('shoulder'), ...both('bicep'), 'upper_back', 'mid_back']);
    exact('cutout_top', ['upper_chest', 'chest', 'breasts', 'nipples', ...both('shoulder'), ...both('bicep'), ...BACK]);
    exact('sleeveless_tunic', [...TORSO, ...BACK, 'groin', 'buttocks']);
    exact('backless_dress', [...TORSO, ...both('shoulder'), ...PELVIS, ...LEGS]);
    exact('corset', ['chest', 'abdomen', 'mid_back', 'lower_back']);
    exact('half_mask', ['nose', 'lower_face']);
    exact('domino_mask', both('eye'));
    exact('eyepatch', ['eye_r']);
    exact('single_bracer', ['forearm_l']);
    exact('fingerless_gloves', both('hand'));
    exact('open_helm', HEAD);
    exact('full_helm', [...HEAD, ...FACE, ...NECK]);
    exact('sandals', both('foot'));
    exact('apron', ['abdomen', 'groin', 'privates', ...both('upper_thigh'), ...both('lower_thigh'), ...both('knee')]);
    exact('hose', [...PELVIS, ...LEGS]);
    exact('cuirass', [...TORSO, ...BACK]);
    exact('full_veil_robe', ZONES.filter(z => !both('eye').includes(z) && !HANDS.includes(z) && !FEET.includes(z)));
    exact('bodystocking', [...TORSO, ...BACK, ...ARMS, ...PELVIS, ...LEGS]);
    // what each leaves bare (the point of the tricky cases)
    assert.ok(!coversOf('thong').includes('buttocks') && !coversOf('crotchless_panties').includes('privates') && !coversOf('crotchless_panties').includes('anus'));
    assert.ok(!coversOf('backless_dress').some(z => BACK.includes(z)) && !coversOf('crop_top').includes('abdomen') && !coversOf('cutout_top').includes('abdomen'));
    assert.ok(!coversOf('corset').includes('breasts') && !coversOf('sandals').some(z => z.startsWith('toe')) && !coversOf('apron').some(z => BACK.includes(z)));
    assert.ok(!coversOf('eyepatch').includes('eye_l') && !coversOf('single_bracer').includes('forearm_r') && !coversOf('fingerless_gloves').some(z => z.startsWith('finger')));
    none(coversOf('full_veil_robe').filter(z => z.startsWith('eye')));
});

test('toggles: the cloak hood and the helm visor add zones only while on', () => {
    assert.ok(!layout([{ garment: 'cloak' }]).items[0].covers.has('scalp'));
    const hooded = layout([{ garment: 'cloak', toggled: ['hood'] }]).items[0];
    assert.deepEqual(['scalp', 'ear_l', 'ear_r', 'neck_back'].filter(z => hooded.covers.has(z)).length, 4);
    assert.equal(hooded.covers.size, layout([{ garment: 'cloak' }]).items[0].covers.size + 4);
    assert.ok(!layout([{ garment: 'cloak', toggled: ['visor'] }]).items[0].toggled.length, 'a toggle the garment does not have is ignored');
    const up = layout([{ garment: 'visored_helm' }]).items[0], down = layout([{ garment: 'visored_helm', toggled: ['visor'] }]).items[0];
    assert.ok(FACE.every(z => !up.covers.has(z)) && !up.covers.has('neck_front'));
    assert.ok(FACE.every(z => down.covers.has(z)) && down.covers.has('neck_front'));
    for (const z of HEAD) assert.ok(up.covers.has(z), z);
    // the face is bare with the visor up and hidden with it down, through the visibility code
    const f = { features: { eyes: {}, face: {} } };
    assert.equal(view([{ garment: 'visored_helm' }], { appearance: f }).features.eyes.visible, true);
    assert.equal(view([{ garment: 'visored_helm', toggled: ['visor'] }], { appearance: f }).features.eyes.visible, false);
    assert.equal(view([{ garment: 'visored_helm', toggled: ['visor'] }], { appearance: f }).features.face.visible, false);
    // the hood hides the hair; down, it shows
    const hair = { features: { hair: {} } };
    assert.equal(view([{ garment: 'cloak' }], { appearance: hair }).features.hair.visible, true);
    assert.equal(view([{ garment: 'cloak', toggled: ['hood'] }], { appearance: hair }).features.hair.visible, false);
});

test('occupies: full plate, power armour and the armour vest hold their layers at once; clashes follow', () => {
    const l = layout([{ garment: 'full_plate' }]).items[0];
    assert.deepEqual(l.layers, ['inner', 'middle', 'outer', 'drape']);
    assert.equal(l.covers.size, 48);
    assert.equal(l.tightness, 'obscuring');
    assert.equal(l.strict, true);
    assert.deepEqual(layout([{ garment: 'armor_vest' }]).items[0].layers, ['middle', 'outer']);
    const clash = worn => layout(worn).clashes;
    assert.deepEqual(clash([{ id: 'c', garment: 'chemise' }, { id: 'p', garment: 'full_plate' }]), [], 'the skin layer is not held by plate');
    const sh = clash([{ id: 's', garment: 'shirt' }, { id: 'p', garment: 'full_plate' }]);
    assert.equal(sh.length, 1); assert.equal(sh[0].layer, 'inner'); assert.equal(sh[0].strict, true);
    const pp = clash([{ id: 'pa', garment: 'power_armour' }, { id: 'p', garment: 'full_plate' }]);
    assert.equal(pp.length, 1); assert.equal(pp[0].layer, 'inner');
    const vest = clash([{ id: 'v', garment: 'armor_vest' }, { id: 'c', garment: 'cuirass' }]);
    assert.equal(vest.length, 1); assert.equal(vest[0].layer, 'outer'); assert.equal(vest[0].strict, false);
    assert.equal(clash([{ id: 't', garment: 'tunic' }, { id: 'v', garment: 'armor_vest' }])[0].layer, 'middle');
    assert.deepEqual(clash([{ id: 'v', garment: 'armor_vest' }, { id: 'k', garment: 'cloak' }]), [], 'a cloak (drape) goes over a vest');
    // alternatives: the T-shirt takes skin, or inner when skin is taken on its zones
    assert.deepEqual(layout([{ garment: 'tshirt' }]).items[0].layers, ['skin']);
    assert.deepEqual(layout([{ garment: 'chemise' }, { garment: 'tshirt' }]).items[1].layers, ['inner']);
    // plate hides everything under it: no zone shows skin, and the stack top is the plate
    const v = view([{ id: 'c', garment: 'chemise' }, { id: 'p', garment: 'full_plate', material: 'steel', color: 'grey' }]);
    for (const z of ZONES) { assert.equal(skinAt(v, z).mode, 'none', z); assert.equal(topAt(v, z).item.id, 'p', z); }
    assert.equal(v.items.find(i => i.item.id === 'c').visible, false);
    assert.equal(v.items.find(i => i.item.id === 'p').visible, true);
});

test('transparency cross cases: sheer skin-tight, translucent obscuring, garment-capped sheer', () => {
    // bodystocking: sheer (its cap) and skin-tight: the body shows in full through it, and its shape reads
    const marks = [{ id: 'm1', text: 'a tattoo', at: ['upper_back'] }, { id: 'm2', text: 'a scar', at: ['forearm_r'] }];
    const bs = view([{ id: 'bs', garment: 'bodystocking', material: 'silk', color: 'black' }], { appearance: { marks } });
    assert.equal(bs.layout.byId.get('bs').transparency, 'sheer', 'the cap wins over an opaque material');
    assert.equal(bs.layout.byId.get('bs').tightness, 'skin_tight');
    assert.equal(skinAt(bs, 'chest').mode, 'full'); assert.equal(skinAt(bs, 'chest').sheer.id, 'bs');
    assert.deepEqual(bs.marks.map(m => m.mode), ['full', 'full'], 'marks show through sheer skin-tight');
    assert.equal(topAt(bs, 'chest').mode, 'full');
    // an opaque shirt over it hides the back mark; the forearm of a short sleeve shows
    const over = view([{ id: 'bs', garment: 'bodystocking' }, { id: 's', garment: 'tshirt', layer: 'inner' }], { appearance: { marks } });
    assert.deepEqual(over.marks.map(m => m.mode), ['none', 'full']);
    // lace mantle: translucent and obscuring: the dress under it shows only as a colour, and nothing of the skin or marks does
    const lm = view([{ id: 'd', garment: 'peasant_dress', color: 'black' }, { id: 'lm', garment: 'lace_mantle', material: 'lace', color: 'white' }], { appearance: { marks, features: { skin: {} } } });
    assert.equal(lm.layout.byId.get('lm').transparency, 'translucent'); assert.equal(lm.layout.byId.get('lm').tightness, 'obscuring');
    assert.equal(topAt(lm, 'upper_back').item.id, 'lm');
    assert.equal(topAt(lm, 'upper_back').mode, 'full');
    const under = lm.zones.get('upper_back').seen.find(s => s.item.id === 'd');
    assert.equal(under.mode, 'colour'); assert.equal(under.by.id, 'lm');
    assert.equal(skinAt(lm, 'upper_back').mode, 'none');
    assert.equal(lm.marks[0].mode, 'none', 'the tattoo under an obscuring lace never shows');
    assert.equal(lm.items.find(i => i.item.id === 'd').mode, 'full', 'the dress shows in full where the mantle does not reach (the chest)');
    // fishnet top: sheer even in an opaque material; what is under it shows through, in full
    const fn = view([{ id: 'b', garment: 'bra' }, { id: 'f', garment: 'fishnet_top', material: 'linen', color: 'black', layer: 'inner' }], { appearance: { marks: [{ id: 'm', text: 'a mole', at: ['abdomen'] }] } });
    assert.equal(fn.layout.byId.get('f').transparency, 'sheer');
    assert.equal(fn.marks[0].mode, 'full');
    assert.equal(skinAt(fn, 'abdomen').mode, 'full');
    const bra = fn.items.find(i => i.item.id === 'b');
    assert.equal(bra.visible, true); assert.equal(bra.mode, 'full'); assert.equal(bra.by?.id, 'f', 'seen under the sheer top');
    // chiffon overdress: sheer; the gown under it stays plain to see
    const cd = view([{ id: 'g', garment: 'gown' }, { id: 'o', garment: 'chiffon_overdress', color: 'white' }]);
    assert.equal(cd.layout.byId.get('o').transparency, 'sheer');
    assert.equal(cd.items.find(i => i.item.id === 'g').mode, 'full');
    // a sheer material on an item with no cap is as sheer as the material says; the cap never makes a material more opaque
    assert.equal(view([{ id: 'v', garment: 'veil', material: 'gauze' }]).layout.byId.get('v').transparency, 'sheer');
    assert.equal(view([{ id: 'ch', garment: 'chemise', material: 'lace' }]).layout.byId.get('ch').transparency, 'translucent');
    assert.equal(view([{ id: 'f', garment: 'fishnet_top', material: 'lace' }]).layout.byId.get('f').transparency, 'sheer');
});

test('one-sided and partial covers: eyepatch, single bracer, masks, helms, gloves, sandals, apron, through the visibility code', () => {
    const eyes = { features: { eyes: {} } };
    assert.equal(view([{ garment: 'eyepatch' }], { appearance: eyes }).features.eyes.visible, true, 'one eye is still seen');
    assert.equal(view([{ garment: 'domino_mask' }], { appearance: eyes }).features.eyes.visible, false);
    assert.equal(view([{ garment: 'eyepatch' }, { garment: 'domino_mask' }], { appearance: eyes }).features.eyes.visible, false);
    const bracer = { marks: [{ id: 'l', text: 'left scar', at: ['forearm_l'] }, { id: 'r', text: 'right scar', at: ['forearm_r'] }] };
    assert.deepEqual(view([{ garment: 'single_bracer' }], { appearance: bracer }).marks.map(m => m.mode), ['none', 'full']);
    const face = { features: { face: {}, nose: {} } };
    assert.equal(view([{ garment: 'open_helm' }], { appearance: face }).features.face.visible, true);
    assert.equal(view([{ garment: 'full_helm' }], { appearance: face }).features.face.visible, false);
    assert.equal(view([{ garment: 'half_mask' }], { appearance: face }).features.nose.visible, false);
    assert.equal(view([{ garment: 'half_mask' }], { appearance: face }).features.face.visible, true, 'the forehead and eyes show over a half-mask');
    const hands = { features: { hands: {} } };
    assert.equal(view([{ garment: 'fingerless_gloves' }], { appearance: hands }).features.hands.visible, true, 'the fingers are bare');
    assert.equal(view([{ garment: 'full_plate' }], { appearance: hands }).features.hands.visible, false);
    const feet = { marks: [{ id: 'f', text: 'a scar', at: ['foot_l'] }, { id: 't', text: 'a bunion', at: ['toe_l'] }] };
    assert.deepEqual(view([{ garment: 'sandals' }], { appearance: feet }).marks.map(m => m.mode), ['none', 'full'], 'toes bare in sandals');
    assert.deepEqual(view([{ garment: 'shoes' }], { appearance: feet }).marks.map(m => m.mode), ['none', 'none']);
    const front = { marks: [{ id: 'f', text: 'a belly scar', at: ['abdomen'] }, { id: 'b', text: 'a back scar', at: ['mid_back'] }] };
    assert.deepEqual(view([{ garment: 'apron' }], { appearance: front }).marks.map(m => m.mode), ['none', 'full'], 'an apron covers the front only');
    // the abdomen shows through a cutout and a crop top, but not through a tunic; the back stays covered by a backless dress's front only
    assert.equal(skinAt(view([{ garment: 'cutout_top' }]), 'abdomen').mode, 'full');
    assert.equal(skinAt(view([{ garment: 'crop_top' }]), 'abdomen').mode, 'full');
    assert.equal(skinAt(view([{ garment: 'tunic' }]), 'abdomen').mode, 'none');
    assert.equal(skinAt(view([{ garment: 'backless_dress' }]), 'mid_back').mode, 'full');
    assert.equal(skinAt(view([{ garment: 'backless_dress' }]), 'chest').mode, 'none');
    assert.equal(skinAt(view([{ garment: 'thong' }]), 'buttocks').mode, 'full');
    assert.equal(skinAt(view([{ garment: 'thong' }]), 'privates').mode, 'none');
    assert.equal(skinAt(view([{ garment: 'crotchless_panties' }]), 'privates').mode, 'full');
    assert.equal(skinAt(view([{ garment: 'pasties' }]), 'nipples').mode, 'none');
    assert.equal(skinAt(view([{ garment: 'pasties' }]), 'breasts').mode, 'full');
});

test('tightness and concealment pieces: skin-tight, loose and obscuring items, the full veil robe', () => {
    const t = g => layout([{ garment: g }]).items[0].tightness;
    assert.deepEqual(['hose', 'corset', 'bodysuit', 'bodystocking'].map(t), Array(4).fill('skin_tight'));
    assert.deepEqual(['robe', 'peasant_dress', 'gown', 'cape'].map(t), Array(4).fill('loose'));
    assert.deepEqual(['cloak', 'full_veil_robe', 'lace_mantle', 'full_plate', 'power_armour', 'armor_vest'].map(t), Array(6).fill('obscuring'));
    // a robe over a corset: the corset (inner) is under the robe (middle)
    assert.deepEqual(layout([{ garment: 'corset' }, { garment: 'robe' }]).items.map(i => i.layers), [['inner'], ['middle']]);
    // full veil robe + the eyes: only the eyes, hands and feet show; every other zone is under an obscuring, opaque item
    const v = view([{ id: 'r', garment: 'full_veil_robe', color: 'black' }, { id: 's', garment: 'bodysuit' }]);
    for (const z of ZONES) {
        const open = [...both('eye'), ...HANDS, ...FEET].includes(z) || (z === 'scalp' ? false : false);
        assert.equal(skinAt(v, z).mode === 'none', !open && !(z === 'scalp' && false), z);
    }
    assert.equal(topAt(v, 'chest').item.id, 'r');
    assert.equal(topAt(v, 'chest').item.tightness, 'obscuring');
    assert.equal(v.layout.byId.get('r').strict, false);
    assert.equal(CAT.garments.full_veil_robe.figure, 'shrouded');
    // the veil + hood case for M3d: a hooded cloak over a dress, plus a veil, covers the head and face
    const hv = view([{ garment: 'peasant_dress' }, { garment: 'cloak', toggled: ['hood'] }, { garment: 'veil' }]);
    for (const z of ['scalp', 'ear_l', 'nose', 'lower_face', 'neck_back']) assert.ok(stackAt(hv.layout, z).length >= 1, z);
});

test('accessories through the layout and visibility: piercing, brooch, necklace, ring, belt and keys', () => {
    const vis = (worn, id) => view(worn).items.find(i => i.item.id === id).visible;
    // piercing (fixed skin, at the left ear): seen bare; hidden by the hood (drape, opaque) when it is up
    assert.equal(vis([{ id: 'p', garment: 'piercing' }], 'p'), true);
    assert.equal(vis([{ id: 'p', garment: 'piercing' }, { garment: 'cloak', toggled: ['hood'] }], 'p'), false);
    assert.equal(vis([{ id: 'p', garment: 'piercing' }, { garment: 'cloak' }], 'p'), true, 'hood down: the ear is bare');
    assert.equal(vis([{ id: 'p', garment: 'piercing' }, { garment: 'full_helm', material: 'steel' }], 'p'), false);
    assert.equal(layout([{ garment: 'piercing' }]).items[0].accessory, true);
    // brooch (fixed drape, at the left shoulder): on top of a cloak, never hidden by it
    assert.equal(vis([{ id: 'b', garment: 'brooch' }, { garment: 'cloak' }], 'b'), true);
    assert.equal(vis([{ id: 'b', garment: 'brooch' }, { garment: 'full_plate' }], 'b'), true, 'nothing is above the drape layer, so a brooch is never hidden');
    // necklace (skin to outer): auto-picks skin, hidden under a helm that covers the throat; written on the outer layer it shows over it
    assert.equal(layout([{ garment: 'necklace' }]).items[0].layers[0], 'skin');
    assert.equal(vis([{ id: 'n', garment: 'necklace' }, { garment: 'full_helm', material: 'steel' }], 'n'), false);
    assert.equal(vis([{ id: 'n', garment: 'necklace', layer: 'outer' }, { garment: 'full_helm', material: 'steel' }], 'n'), true);
    assert.equal(vis([{ id: 'n', garment: 'necklace', layer: 'middle' }, { garment: 'full_veil_robe' }], 'n'), false, 'a drape hides a necklace on any lower layer');
    assert.equal(vis([{ id: 'n', garment: 'necklace' }, { garment: 'shirt' }], 'n'), true, 'a shirt does not reach the throat');
    // ring (fixed skin, a finger): bare hands and fingerless gloves show it; plate hides it
    assert.equal(vis([{ id: 'r', garment: 'ring' }, { garment: 'fingerless_gloves' }], 'r'), true);
    assert.equal(vis([{ id: 'r', garment: 'ring' }, { garment: 'full_plate' }], 'r'), false);
    // belt and keys: keys ride on the belt and follow it
    assert.equal(vis([{ id: 'belt1', garment: 'belt' }, { id: 'k', garment: 'keys', on: 'belt1' }], 'k'), true);
    assert.equal(vis([{ id: 'belt1', garment: 'belt' }, { id: 'k', garment: 'keys', on: 'belt1' }, { garment: 'armor_vest' }], 'belt1'), false, 'the vest covers the waist');
    const hidden = view([{ id: 'belt1', garment: 'belt' }, { id: 'k', garment: 'keys', on: 'belt1' }, { garment: 'armor_vest' }]);
    assert.equal(hidden.items.find(i => i.item.id === 'k').visible, false, 'keys follow their belt');
    assert.equal(view([{ id: 'k', garment: 'keys', on: 'gone' }]).items[0].visible, true, 'no belt, so plain carried');
    const carried = view([{ id: 'belt1', garment: 'belt' }, { garment: 'full_plate' }], { carried: [{ id: 'c1', text: 'a ring of iron keys', on: 'belt1' }, { id: 'c2', text: 'a lantern' }] });
    assert.deepEqual(carried.carried.map(c => c.visible), [false, true]);
    const loose = view([{ garment: 'chemise' }], { carried: [{ id: 'c1', text: 'a ring of iron keys', on: 'belt1' }] });
    assert.deepEqual([loose.carried[0].visible, loose.carried[0].detached], [true, true]);
});

test('presets: the five starter presets are valid against the live catalog', () => {
    for (const [id, p] of Object.entries(CAT.presets)) {
        assert.deepEqual(checkPreset(id, p, CAT), [], id);
        assert.equal(CAT.palettes[p.palette ?? 'muted_earth'] !== undefined, true);
        assert.ok(p.name && p.about && p.tags.length && p.slots.length >= 5, id);
        assert.ok(facetValues(p.tags, 'era').includes('medieval'), id);
        for (const s of p.slots) if (s.garment) { assert.ok(CAT.garments[s.garment], s.garment); if (s.layer) assert.ok(CAT.garments[s.garment].layers.includes(s.layer)); } else assert.ok(queryMatches(CAT.garments, CAT.categories, s.query).length, id + ' query');
    }
    assert.deepEqual(CAT.presets.noble_court_dress.tags.filter(t => t.startsWith('class:')), ['class:noble']);
    assert.deepEqual(facetValues(CAT.presets.town_guard.tags, 'role'), ['guard']);
    assert.deepEqual(facetValues(CAT.presets.sailor.tags, 'role'), ['sailor']);
    assert.deepEqual(facetValues(CAT.presets.beggar.tags, 'class'), ['destitute']);
    assert.deepEqual(facetValues(CAT.presets.peasant_woman_working.tags, 'cut'), ['feminine']);
});

const PROBLEMS = (p, extra = {}) => checkPreset('x', p, { garments: CAT.garments, categories: CAT.categories, materials: CAT.materials, colors: CAT.colors, palettes: CAT.palettes, ...extra });
const okSlots = [{ garment: 'chemise' }];
test('checkPreset: each way a preset can be wrong is named', () => {
    assert.deepEqual(PROBLEMS({ name: 'ok', tags: ['class:peasant'], palette: 'peasant_drab', slots: [{ garment: 'chemise', material: 'linen', color: 'undyed', chance: 50 }, { query: { category: 'tops', tags: ['plain'] }, chance: 0 }, { garment: 'tshirt', layer: 'inner' }] }), []);
    assert.deepEqual(PROBLEMS(null), ['preset "x" must be an object']);
    assert.deepEqual(PROBLEMS([]), ['preset "x" must be an object']);
    assert.match(PROBLEMS({ slots: okSlots }).join('|'), /"name" is required/);
    assert.match(PROBLEMS({ name: ' ', slots: okSlots }).join('|'), /"name" is required/);
    assert.match(PROBLEMS({ name: 'n', slots: okSlots, extra: 1 }).join('|'), /unknown key "extra"/);
    assert.match(PROBLEMS({ name: 'n', about: 3, slots: okSlots }).join('|'), /"about" must be text/);
    assert.match(PROBLEMS({ name: 'n', tags: ['nope:x'], slots: okSlots }).join('|'), /unknown facet "nope"/);
    assert.match(PROBLEMS({ name: 'n', tags: 'x', slots: okSlots }).join('|'), /"tags" must be a list/);
    assert.match(PROBLEMS({ name: 'n', palette: 7, slots: okSlots }).join('|'), /"palette" must be a palette id/);
    assert.match(PROBLEMS({ name: 'n', palette: 'nope', slots: okSlots }).join('|'), /unknown palette "nope"/);
    assert.deepEqual(PROBLEMS({ name: 'n', palette: 'nope', slots: okSlots }, { palettes: null }), [], 'a palette is only checked when the table is given');
    for (const slots of [undefined, [], 'x', {}]) assert.match(PROBLEMS({ name: 'n', slots }).join('|'), /"slots" must be a list/);
    assert.match(PROBLEMS({ name: 'n', slots: ['x'] }).join('|'), /slot 1 must be an object/);
    assert.match(PROBLEMS({ name: 'n', slots: [{}] }).join('|'), /slot 1: give exactly one of "garment" or "query"/);
    assert.match(PROBLEMS({ name: 'n', slots: [{ garment: 'chemise', query: { category: 'tops' } }] }).join('|'), /exactly one of/);
    assert.match(PROBLEMS({ name: 'n', slots: [{ garment: 'chemise', bogus: 1 }] }).join('|'), /slot 1: unknown key "bogus"/);
    for (const chance of [-1, 101, '50', NaN]) assert.match(PROBLEMS({ name: 'n', slots: [{ garment: 'chemise', chance }] }).join('|'), /"chance" must be a percent/, String(chance));
    for (const chance of [0, 100, 33.5]) assert.deepEqual(PROBLEMS({ name: 'n', slots: [{ garment: 'chemise', chance }] }), [], String(chance));
    assert.match(PROBLEMS({ name: 'n', slots: [{ garment: 'nope' }] }).join('|'), /slot 1: names the unknown garment "nope"/);
    assert.match(PROBLEMS({ name: 'n', slots: [{ garment: 5 }] }).join('|'), /"garment" must be a garment id/);
    assert.match(PROBLEMS({ name: 'n', slots: [{ garment: 'chemise', material: 'nope' }] }).join('|'), /unknown material "nope"/);
    assert.match(PROBLEMS({ name: 'n', slots: [{ garment: 'chemise', material: 7 }] }).join('|'), /"material" must be a material id/);
    assert.match(PROBLEMS({ name: 'n', slots: [{ garment: 'chemise', material: 'steel' }] }).join('|'), /"steel" does not suit chemise \(underwear\)/);
    assert.match(PROBLEMS({ name: 'n', slots: [{ garment: 'chemise', color: 'nope' }] }).join('|'), /unknown color "nope"/);
    assert.match(PROBLEMS({ name: 'n', slots: [{ garment: 'chemise', color: 7 }] }).join('|'), /"color" must be a color id/);
    assert.match(PROBLEMS({ name: 'n', slots: [{ garment: 'cuirass', material: 'steel', color: 'red' }] }).join('|'), /"steel" does not take the color "red"/);
    assert.deepEqual(PROBLEMS({ name: 'n', slots: [{ garment: 'cuirass', material: 'steel', color: 'black' }] }), []);
    assert.match(PROBLEMS({ name: 'n', slots: [{ garment: 'chemise', layer: 'inner' }] }).join('|'), /"layer" must be one of the layers chemise may take/);
    assert.match(PROBLEMS({ name: 'n', slots: [{ garment: 'full_plate', layer: 'outer' }] }).join('|'), /"layer" must be one of the layers/, 'an occupies garment has no alternative to choose');
    assert.match(PROBLEMS({ name: 'n', slots: [{ garment: 'chemise', layer: 'cloud' }] }).join('|'), /"layer" must be one of/);
    assert.deepEqual(PROBLEMS({ name: 'n', slots: [{ garment: 'chemise', layer: 'skin' }] }), []);
    // queries
    assert.match(PROBLEMS({ name: 'n', slots: [{ query: 'tops' }] }).join('|'), /"query" must be \{category, tags\?\}/);
    assert.match(PROBLEMS({ name: 'n', slots: [{ query: {} }] }).join('|'), /the query needs a "category"/);
    assert.match(PROBLEMS({ name: 'n', slots: [{ query: { category: 'tops', x: 1 } }] }).join('|'), /the query has the unknown key "x"/);
    assert.match(PROBLEMS({ name: 'n', slots: [{ query: { category: 'tops', tags: ['nope:x'] } }] }).join('|'), /unknown facet "nope"/);
    assert.match(PROBLEMS({ name: 'n', slots: [{ query: { category: 'capes' } }] }).join('|'), /the query matches no garment \(capes\)/);
    assert.match(PROBLEMS({ name: 'n', slots: [{ query: { category: 'tops', tags: ['class:royal', 'plain'] } }] }).join('|'), /matches no garment \(tops: class:royal, plain\)/);
    assert.deepEqual(PROBLEMS({ name: 'n', slots: [{ query: { category: 'capes' } }] }, { garments: null }), [], 'a query is only checked against the garments when they are given');
    for (const k of ['material', 'color', 'layer']) assert.match(PROBLEMS({ name: 'n', slots: [{ query: { category: 'tops' }, [k]: 'x' }] }).join('|'), new RegExp('a query takes no "' + k + '"'));
    // a clean preset comes back with no problems when no tables are given at all
    assert.deepEqual(checkPreset('x', { name: 'n', slots: [{ garment: 'whatever', material: 'm', color: 'c' }, { query: { category: 'z' } }] }), []);
    // two problems are two lines
    assert.equal(PROBLEMS({ name: 'n', slots: [{ garment: 'nope' }, { garment: 'chemise', color: 'nope' }] }).length, 2);
});

test('queryMatches: the category and every tag, sorted by key', () => {
    const G = { b: { tags: ['x', 'y'] }, a: { tags: ['x'] }, c: { tags: ['x', 'y'] }, d: { tags: ['x', 'y'] }, e: 5 }, C = { a: 'one', b: 'one', c: 'one', d: 'two', e: 'one' };
    assert.deepEqual(queryMatches(G, C, { category: 'one', tags: ['x'] }), ['a', 'b', 'c']);
    assert.deepEqual(queryMatches(G, C, { category: 'one', tags: ['x', 'y'] }), ['b', 'c']);
    assert.deepEqual(queryMatches(G, C, { category: 'one' }), ['a', 'b', 'c']);
    assert.deepEqual(queryMatches(G, C, { category: 'two', tags: ['y'] }), ['d']);
    assert.deepEqual(queryMatches(G, C, { category: 'three' }), []);
    assert.deepEqual(queryMatches(null, C, { category: 'one' }), []);
    assert.deepEqual(queryMatches(CAT.garments, CAT.categories, { category: 'drapes', tags: ['waterproof'] }), ['cloak']);
    assert.deepEqual(queryMatches(CAT.garments, CAT.categories, { category: 'headwear', tags: ['class:peasant'] }), ['kerchief']);
    assert.deepEqual(queryMatches(CAT.garments, CAT.categories, { category: 'dresses', tags: ['class:peasant'] }), ['peasant_dress']);
});

test('loadCatalog and presets: a world adds, overrides and breaks presets; broken ones are left out and listed', () => {
    const d = world(d => {
        fs.mkdirSync(path.join(d, 'catalog', 'garments'), { recursive: true });
        fs.writeFileSync(path.join(d, 'catalog', 'presets.json'), JSON.stringify({
            sailor: { name: 'my sailor', tags: ['role:sailor'], slots: [{ garment: 'shirt' }] },
            mine: { name: 'mine', slots: [{ garment: 'hose' }, { query: { category: 'headwear', tags: ['mask'] } }] },
            nogarment: { name: 'x', slots: [{ garment: 'nope' }] },
            notobj: 4,
            noname: { slots: [{ garment: 'shirt' }] },
            badpalette: { name: 'b', palette: 'ghost', slots: [{ garment: 'shirt' }] },
            hidden: { name: 'h', slots: [{ garment: 'brokenone' }] },
        }));
        fs.writeFileSync(path.join(d, 'catalog', 'garments', 'misc.json'), JSON.stringify({ brokenone: { name: 'broken', covers: ['crotch'], layers: ['skin'] } }));
    });
    const c = loadCatalog(d);
    assert.equal(c.data.presets.sailor.name, 'my sailor', 'the world overrides a pack preset by id');
    assert.ok(c.data.presets.mine && c.data.presets.town_guard && c.data.presets.beggar, 'the pack presets and the world presets merge');
    for (const gone of ['nogarment', 'notobj', 'noname', 'badpalette', 'hidden']) assert.equal(c.data.presets[gone], undefined, gone);
    const text = c.problems.join('\n');
    for (const re of [/preset "nogarment" slot 1: names the unknown garment "nope"/, /preset "notobj" must be an object/, /preset "noname": "name" is required/, /preset "badpalette": names the unknown palette "ghost"/, /preset "hidden" slot 1: names the unknown garment "brokenone"/]) assert.match(text, re);
    assert.ok(c.problems.every(p => p.startsWith('catalog: ') || p.startsWith('world.json')), 'each is listed as a catalog problem');
    // a world with a broken presets.json: the problem is listed and the pack presets are still there
    const e = world(d => { fs.mkdirSync(path.join(d, 'catalog'), { recursive: true }); fs.writeFileSync(path.join(d, 'catalog', 'presets.json'), '{ nope'); });
    const ce = loadCatalog(e);
    assert.ok(ce.problems.some(p => /^world\/presets\.json: /.test(p)));
    assert.equal(Object.keys(ce.data.presets).length, 5);
    // a world with no catalog_packs has no presets and no problems
    assert.deepEqual(loadCatalog(world(d => { const wj = JSON.parse(fs.readFileSync(path.join(d, 'world.json'))); delete wj.catalog_packs; fs.writeFileSync(path.join(d, 'world.json'), JSON.stringify(wj)); })).data.presets, {});
});

// ------------------------------------------------------------------ sample rolls
const lay = (roll, cat = CAT) => layoutOutfit(roll.worn, { catalog: cat, anatomy: ANATOMY });
function checkRoll(roll, style, ctx, what) {
    const l = lay(roll);
    assert.deepEqual(l.clashes, [], what + ': no layer clash');
    assert.deepEqual(roll.uncovered, [], what + ': nothing uncovered');
    for (const z of requiredZones(CAT.styles[style], HUMAN, ctx)) assert.ok(l.items.some(it => it.known && it.covers.has(z) && it.transparency === 'opaque'), what + ': ' + z + ' is covered by an opaque item (' + roll.worn.map(w => w.garment).join(',') + ')');
    for (const w of roll.worn) assert.ok(CAT.garments[w.garment], what + ': ' + w.garment);
    return l;
}
const rollPreset = (id, style, seed, extra = {}) => rollOutfit({ catalog: CAT, anatomy: ANATOMY, preset: id, tags: CAT.presets[id].tags, style, seed, ...extra });

test('sample rolls of the five presets, in every style: deterministic, no clash, the modesty floor holds', () => {
    for (const id of PRESETS) for (const style of STYLES) for (let i = 0; i < 40; i++) {
        const a = rollPreset(id, style, 'seed' + i);
        assert.deepEqual(rollPreset(id, style, 'seed' + i), a, id + ' is deterministic');
        assert.equal(a.preset, id); assert.equal(a.style, style);
        checkRoll(a, style, CAT.presets[id].tags, id + '/' + style + '/' + i);
    }
    // seeds vary the chance slots and the picks
    for (const id of PRESETS) assert.ok(new Set(Array.from({ length: 40 }, (_, i) => JSON.stringify(rollPreset(id, 'default', 'seed' + i).worn))).size > 1, id + ' varies by seed');
    // a different rng source in place of a seed is honoured too
    assert.deepEqual(rollOutfit({ catalog: CAT, anatomy: ANATOMY, preset: 'beggar', tags: CAT.presets.beggar.tags, rng: seededRng('k') }).worn, rollOutfit({ catalog: CAT, anatomy: ANATOMY, preset: 'beggar', tags: CAT.presets.beggar.tags, rng: seededRng('k') }).worn);
});

test('each preset dresses its role: fixed slots, materials, colors and the palette are what the preset says', () => {
    const N = 60;
    const rolls = id => Array.from({ length: N }, (_, i) => rollPreset(id, 'default', 'r' + i));
    const g = w => w.map(x => x.garment);
    // town guard: always the same kit; steel armour grey/black; tabard in the martial palette; no variation in the fixed slots
    const guard = rolls('town_guard'), martial = [...CAT.palettes.martial.base, ...CAT.palettes.martial.accent];
    for (const r of guard) {
        assert.equal(r.palette, 'martial');
        for (const gid of ['loincloth', 'shirt', 'trousers', 'cuirass', 'tabard', 'boots', 'belt']) assert.ok(g(r.worn).includes(gid), gid);
        assert.deepEqual(r.worn.find(w => w.garment === 'cuirass'), { id: 'cuirass', garment: 'cuirass', material: 'steel', color: r.worn.find(w => w.garment === 'cuirass').color });
        assert.ok(['grey', 'black'].includes(r.worn.find(w => w.garment === 'cuirass').color), 'steel takes grey or black');
        assert.deepEqual(r.worn.find(w => w.garment === 'boots'), { id: 'boots', garment: 'boots', material: 'leather', color: 'brown' });
        assert.deepEqual(r.worn.find(w => w.garment === 'belt'), { id: 'belt', garment: 'belt', material: 'leather', color: 'black', layer: 'middle' });
        assert.deepEqual(r.worn.find(w => w.garment === 'loincloth'), { id: 'loincloth', garment: 'loincloth', material: 'linen', color: 'undyed' });
        assert.equal(r.worn.find(w => w.garment === 'shirt').material, 'wool');
        assert.ok([...martial, ...CAT.materials.homespun.colors].includes(r.worn.find(w => w.garment === 'tabard').color), 'the martial palette, or a homespun tone when the palette color is not one homespun takes');
        assert.ok(!g(r.worn).includes('cloak') && !g(r.worn).includes('apron'));
    }
    const helms = guard.filter(r => g(r.worn).includes('open_helm')).length;
    assert.ok(helms > 0 && helms < N, 'the open helm is an 80% slot: ' + helms + '/' + N);
    // noble: silk chemise white and corset, a gown in the noble palette, the black shoes; a cape or lace mantle half the time; a gold necklace most of the time
    const noble = rolls('noble_court_dress'), rich = [...CAT.palettes.noble_rich.base, ...CAT.palettes.noble_rich.accent];
    for (const r of noble) {
        assert.equal(r.palette, 'noble_rich');
        assert.deepEqual(r.worn.find(w => w.garment === 'chemise'), { id: 'chemise', garment: 'chemise', material: 'silk', color: 'white' });
        assert.equal(r.worn.find(w => w.garment === 'corset').material, 'silk');
        const gown = r.worn.find(w => w.garment === 'gown');
        assert.equal(gown.material, 'silk'); assert.ok(rich.includes(gown.color), gown.color);
        assert.deepEqual(r.worn.find(w => w.garment === 'shoes'), { id: 'shoes', garment: 'shoes', material: 'leather', color: 'black' });
        for (const w of r.worn) if (w.garment === 'necklace') assert.equal(w.color, 'gold');
        for (const w of r.worn) if (['cape', 'lace_mantle'].includes(w.garment)) assert.ok(rich.includes(w.color) || !w.color, w.color);
    }
    const nl = noble.filter(r => g(r.worn).includes('necklace')).length, dr = noble.filter(r => g(r.worn).some(x => ['cape', 'lace_mantle'].includes(x))).length;
    assert.ok(nl > N / 2 && nl < N, 'necklace 80%: ' + nl); assert.ok(dr > 0 && dr < N, 'a drape 50%: ' + dr);
    // sailor: the sailor palette; a linen shirt, wool trousers, leather belt, sandals; an eyepatch now and then; the rain cloak now and then
    const sailor = rolls('sailor'), sp = [...CAT.palettes.sailor.base, ...CAT.palettes.sailor.accent];
    for (const r of sailor) {
        assert.equal(r.palette, 'sailor');
        assert.deepEqual([r.worn.find(w => w.garment === 'shirt').material, r.worn.find(w => w.garment === 'trousers').material, r.worn.find(w => w.garment === 'belt').material], ['linen', 'wool', 'leather']);
        assert.ok(g(r.worn).includes('sandals'));
        assert.ok(sp.includes(r.worn.find(w => w.garment === 'shirt').color), r.worn.find(w => w.garment === 'shirt').color);
    }
    const patches = sailor.filter(r => g(r.worn).includes('eyepatch')).length;
    assert.ok(patches > 0 && patches < N / 2, 'an eyepatch 15%: ' + patches);
    assert.ok(sailor.some(r => g(r.worn).includes('cloak')) && sailor.some(r => !g(r.worn).includes('cloak')));
    // beggar: homespun only, peasant drab, usually barefoot; the loincloth is always there as the floor
    const beggar = rolls('beggar');
    for (const r of beggar) {
        assert.equal(r.palette, 'peasant_drab');
        assert.ok(g(r.worn).includes('loincloth'));
        for (const w of r.worn) if (['shirt', 'cloak'].includes(w.garment)) { assert.equal(w.material, 'homespun'); assert.ok(CAT.materials.homespun.colors.includes(w.color), w.color); }
    }
    const shod = beggar.filter(r => g(r.worn).includes('sandals')).length;
    assert.ok(shod > 0 && shod < N / 2, 'sandals 25%: ' + shod);
    assert.ok(beggar.some(r => g(r.worn).includes('trousers')) && beggar.some(r => !g(r.worn).includes('trousers')));
    for (const r of beggar) assert.deepEqual(r.fallbacks, [], 'a destitute beggar needs no shoes, so no feet fallback');
    // peasant woman: chemise linen undyed, the peasant dress, an apron 60%, a kerchief 50%, work shoes or boots
    const pw = rolls('peasant_woman_working');
    for (const r of pw) {
        assert.deepEqual(r.worn.find(w => w.garment === 'chemise'), { id: 'chemise', garment: 'chemise', material: 'linen', color: 'undyed' });
        assert.ok(g(r.worn).includes('peasant_dress') && g(r.worn).some(x => ['shoes', 'boots'].includes(x)));
        assert.equal(r.palette, 'peasant_drab');
    }
    const ap = pw.filter(r => g(r.worn).includes('apron')).length, kc = pw.filter(r => g(r.worn).includes('kerchief')).length;
    assert.ok(ap > N * 0.3 && ap < N * 0.9, 'apron 60%: ' + ap); assert.ok(kc > N * 0.2 && kc < N * 0.8, 'kerchief 50%: ' + kc);
});

test('the conservative and relaxed styles act on preset rolls: toes, chest and shoulders; and the floor takes over when a preset leaves a gap', () => {
    // the sailor goes barefoot-ish (sandals leave the toes bare): conservative needs the toes covered, so shoes replace the sandals
    for (let i = 0; i < 20; i++) {
        const r = rollPreset('sailor', 'conservative', 's' + i);
        assert.deepEqual(r.fallbacks, ['toe_l'], 'the shoes for one toe cover the other: ' + r.notes.join('|'));
        assert.ok(r.worn.some(w => w.garment === 'shoes') && !r.worn.some(w => w.garment === 'sandals'));
        assert.ok(r.notes.some(n => /took off sandals for the shoes fallback/.test(n)));
        const d = rollPreset('sailor', 'default', 's' + i);
        assert.deepEqual(d.fallbacks, [], 'default needs the feet only, and sandals cover them');
    }
    // the beggar is a destitute context: no feet rule even in the conservative style
    const b = rollPreset('beggar', 'conservative', 's1');
    assert.deepEqual(b.required.filter(z => /foot|toe/.test(z)), []);
    assert.ok(b.required.includes('shoulder_l'));
    // anything_goes: nothing required, nothing added: the beggar's slots only
    for (let i = 0; i < 20; i++) assert.ok(rollPreset('beggar', 'anything_goes', 'a' + i).worn.every(w => ['loincloth', 'shirt', 'trousers', 'skirt', 'cloak', 'sandals'].includes(w.garment)));
    // relaxed: only the privates are required, and the preset's own items cover them
    assert.deepEqual(rollPreset('town_guard', 'relaxed', 'x').required, ['privates']);
});

const CONTEXTS = [['era:medieval', 'class:peasant', 'cut:feminine'], ['era:medieval', 'role:guard', 'class:commoner', 'cut:masculine'], ['era:medieval', 'class:noble', 'cut:feminine'],
    ['era:medieval', 'role:sailor', 'class:commoner'], ['era:medieval', 'class:destitute'], ['era:modern', 'cut:feminine'], ['era:medieval', 'role:knight', 'class:noble'],
    ['era:medieval', 'role:clergy', 'class:commoner', 'climate:hot'], ['era:medieval', 'role:innkeeper', 'class:commoner'], ['role:thief', 'era:medieval'], ['climate:cold', 'era:medieval', 'class:merchant']];
test('generic template rolls over the whole test catalog: no clash, the floor holds in every style, role and era gates keep rare pieces to their owners', () => {
    let rolled = new Set();
    for (const ctx of CONTEXTS) for (const style of STYLES) for (let i = 0; i < 30; i++) {
        const r = rollOutfit({ catalog: CAT, anatomy: ANATOMY, tags: ctx, style, seed: ctx.join() + i });
        assert.equal(r.preset, null);
        checkRoll(r, style, ctx, ctx.join() + '/' + style + '/' + i);
        for (const w of r.worn) {
            const g = CAT.garments[w.garment]; rolled.add(w.garment);
            assert.ok(allowedFor(g.tags, ctx), w.garment + ' is allowed for ' + ctx.join());
            if (g.tags.includes('uniform')) assert.ok(facetValues(g.tags, 'role').some(x => facetValues(ctx, 'role').includes(x)), w.garment + ' needs one of its roles');
            assert.ok(!['piercing', 'brooch', 'necklace', 'ring', 'keys', 'single_bracer', 'fingerless_gloves'].includes(w.garment), w.garment + ' is dressed in by presets, not by the template');
        }
        // a sheer-capped garment can never be the opaque item a floor zone needs, so it only rolls where that zone is not required
        if (style === 'default' || style === 'conservative') for (const w of r.worn) assert.ok(!['fishnet_top', 'bodystocking', 'chiffon_overdress'].includes(w.garment), w.garment + ' on a covered zone in ' + style);
    }
    // what the template can reach, and what only presets (or the author) dress in
    assert.deepEqual(Object.keys(CAT.garments).filter(g => !rolled.has(g)).sort(), ['blindfold', 'corset', 'fingerless_gloves', 'full_plate', 'keys', 'necklace', 'piercing', 'power_armour', 'ring', 'single_bracer', 'brooch'].sort()); // the blindfold is for a prisoner role no context has
});

test('rollOutfit with a preset: a missing preset, a custom object and "auto"', () => {
    const base = { catalog: CAT, anatomy: ANATOMY, seed: 'z' };
    const none = rollOutfit({ ...base, tags: ['era:medieval'] });
    assert.equal(none.preset, null);
    const unknown = rollOutfit({ ...base, tags: ['era:medieval'], preset: 'nope' });
    assert.equal(unknown.preset, null);
    assert.ok(unknown.notes.includes('no preset "nope"'));
    assert.deepEqual(unknown.worn, none.worn, 'an unknown preset rolls from the template');
    const custom = rollOutfit({ ...base, preset: { name: 'c', slots: [{ garment: 'shirt', material: 'linen', color: 'red' }, { garment: 'trousers' }] }, style: 'anything_goes' });
    assert.equal(custom.preset, 'custom');
    assert.deepEqual(custom.worn.slice(0, 1), [{ id: 'shirt', garment: 'shirt', material: 'linen', color: 'red' }]);
    assert.equal(custom.worn.length, 2);
    // auto: the best preset for the tags
    const pick = tags => rollOutfit({ ...base, tags, preset: 'auto' });
    assert.equal(pick(['era:medieval', 'role:guard']).preset, 'town_guard');
    assert.ok(['town_guard', 'sailor'].includes(pick(['era:medieval', 'role:guard', 'class:commoner']).preset), 'a commoner guard may also be dressed as a sailor: both share the class');
    assert.equal(pick(['era:medieval', 'role:sailor']).preset, 'sailor');
    assert.equal(pick(['era:medieval', 'class:noble', 'cut:feminine']).preset, 'noble_court_dress');
    assert.equal(pick(['era:medieval', 'class:destitute']).preset, 'beggar');
    assert.equal(pick(['era:medieval', 'class:peasant', 'cut:feminine']).preset, 'peasant_woman_working');
    assert.ok(['peasant_woman_working', 'town_guard', 'sailor'].includes(pick(['era:medieval', 'class:peasant', 'formality:work']).preset), 'work clothes share a formality tag with the guard and the sailor');
    const miss = pick(['era:medieval', 'role:wizard']);
    assert.equal(miss.preset, null);
    assert.ok(miss.notes.includes('no preset matches: rolled from the template'));
    assert.equal(pick(['era:modern', 'role:guard']).preset, null, 'era is a hard filter');
    assert.equal(pick(['era:medieval', 'class:royal', 'role:guard']).preset, null, 'a commoner preset is more than one class step from royal');
    assert.equal(rollOutfit({ ...base, tags: ['role:guard', 'era:medieval'], preset: 'auto', exclude: ['formality:work'] }).preset, null, 'exclude rules a preset out by its tags');
    assert.equal(rollOutfit({ ...base, tags: ['role:guard'], preset: 'auto', catalog: { ...CAT, presets: {} } }).preset, null);
    assert.deepEqual(pick(['role:guard', 'era:medieval']), pick(['role:guard', 'era:medieval']));
});

test('choosePreset: hard tags, a shared role / class / formality tag, the top five by score, key order irrelevant', () => {
    const P = {
        a: { tags: ['role:guard', 'class:commoner'] }, b: { tags: ['role:guard'] }, c: { tags: ['class:noble'] }, d: { tags: ['era:medieval'] }, e: { tags: ['cut:feminine', 'climate:hot'] },
        f: { tags: ['formality:work', 'era:modern'] }, g: { tags: ['faction:x', 'uniform'] }, h: { tags: ['role:guard', 'class:royal'] },
    };
    const rng = () => 0;
    const at = ctx => choosePreset(P, ctx, rng)?.id ?? null;
    assert.equal(at(['role:guard', 'class:commoner']), 'a', 'the best score');
    assert.equal(at(['role:guard']), 'a');
    assert.equal(at(['role:guard', 'class:royal']), 'h', 'a class two steps from a preset is out, so royal reaches h');
    assert.equal(at(['class:noble']), 'c');
    assert.equal(at(['era:medieval']), null, 'an era alone is not a match');
    assert.equal(at(['cut:feminine', 'climate:hot']), null, 'cut and climate alone are not a match');
    assert.equal(at(['formality:work']), null, 'f is era:modern, which the context does not name');
    assert.equal(at(['formality:work', 'era:modern']), 'f');
    assert.equal(at(['faction:x']), null, 'a uniform preset needs one of its roles');
    assert.equal(choosePreset(P, ['role:guard'], rng, ['class:commoner'])?.id, 'b', 'exclude by tag');
    assert.equal(choosePreset(null, ['role:guard'], rng), null);
    assert.equal(choosePreset({ a: 4, b: { tags: ['role:guard'] } }, ['role:guard'], rng).id, 'b');
    // the same context and the same rng pick the same preset whatever the key order
    const rev = Object.fromEntries(Object.entries(P).reverse());
    for (const s of ['x', 'y', 'z', 'w']) assert.equal(choosePreset(P, ['role:guard', 'class:royal', 'class:commoner'], seededRng(s))?.id, choosePreset(rev, ['role:guard', 'class:royal', 'class:commoner'], seededRng(s))?.id);
    // only the top five by score are in the draw
    const many = Object.fromEntries('abcdefgh'.split('').map((k, i) => [k, { tags: ['role:guard', ...Array.from({ length: i }, (_, j) => 'free' + j)] }]));
    const ctx = ['role:guard', ...Array.from({ length: 8 }, (_, j) => 'free' + j)];
    const got = new Set(Array.from({ length: 200 }, (_, i) => choosePreset(many, ctx, seededRng('k' + i)).id));
    assert.deepEqual([...got].sort(), ['d', 'e', 'f', 'g', 'h']);
});

// A small catalog to pin the roller's preset paths one by one.
const MINI = () => ({
    garments: {
        top: { name: 'top', covers: ['upper_chest', 'chest', 'breasts', 'nipples'], layers: ['middle'], tags: ['t', 'plain'] },
        top2: { name: 'top2', covers: ['upper_chest', 'chest', 'breasts', 'nipples'], layers: ['middle'], tags: ['t'] },
        loin: { name: 'loin', covers: ['groin', 'privates', 'anus', 'buttocks'], layers: ['skin'], tags: [] },
        sheer: { name: 'sheer', covers: ['groin', 'privates', 'anus', 'buttocks'], layers: ['inner'], transparency: 'sheer', tags: [] },
        pants: { name: 'pants', covers: ['groin', 'privates', 'anus', 'buttocks'], layers: ['middle'], tags: ['p'] },
        hat: { name: 'hat', covers: ['scalp'], layers: ['inner', 'outer'], tags: ['h'] },
        coat: { name: 'coat', covers: ['upper_chest', 'chest'], layers: ['outer'], tags: ['h'] },
        vest: { name: 'vest', covers: ['chest'], occupies: ['middle', 'outer'], tags: [] },
        far: { name: 'far', covers: ['antenna'], layers: ['outer'], tags: [] },
    },
    categories: { top: 'tops', top2: 'tops', loin: 'underwear', sheer: 'underwear', pants: 'legwear', hat: 'headwear', coat: 'outerwear', vest: 'outerwear', far: 'headwear' },
    materials: { wool: { categories: ['tops', 'legwear'] }, gauze: { transparency: 'sheer', categories: ['tops', 'legwear', 'underwear'] }, plain: { categories: ['headwear'], colors: ['blue'] } },
    colors: { red: {}, blue: {}, green: {} },
    palettes: { reds: { base: ['red'] }, blues: { base: ['blue'] } },
    styles: { default: { modesty: { cover_opaque: ['groin', 'privates', 'anus', 'buttocks', 'nipples'] }, fallbacks: { groin: { garment: 'loin', material: 'wool', color: 'green' }, privates: { garment: 'loin' }, anus: { garment: 'loin' }, buttocks: { garment: 'loin' }, nipples: { garment: 'top' } } } },
    presets: {},
});
const roll = (cat, preset, extra = {}) => rollOutfit({ catalog: cat, anatomy: ANATOMY, preset, style: 'default', seed: 's', ...extra });
const ids = r => r.worn.map(w => w.garment);

test('rollOutfit preset slots: chance, fixed items, layers, duplicates, queries, floor', () => {
    const C = MINI();
    // chance 100 (the default) always places; chance 0 never does
    for (let i = 0; i < 30; i++) {
        const r = roll(C, { name: 'p', slots: [{ garment: 'top' }, { garment: 'pants', chance: 0 }, { garment: 'loin', chance: 100 }] }, { seed: 'c' + i });
        assert.deepEqual(ids(r), ['top', 'loin']);
    }
    // a chance in between varies with the seed, and about right
    let hit = 0;
    for (let i = 0; i < 400; i++) if (ids(roll(C, { name: 'p', slots: [{ garment: 'top' }, { garment: 'hat', chance: 25 }] }, { seed: 'h' + i })).includes('hat')) hit++;
    assert.ok(hit > 60 && hit < 140, 'a 25% slot: ' + hit + '/400');
    // the slot order is the layer order: the first item holds a layer, a later one that clashes is skipped with a note
    const clash = roll(C, { name: 'p', slots: [{ garment: 'top' }, { garment: 'top2' }, { garment: 'vest' }] });
    assert.deepEqual(ids(clash).slice(0, 1), ['top']);
    assert.ok(!ids(clash).includes('top2') && !ids(clash).includes('vest'));
    assert.ok(clash.notes.includes('preset garment "top2" was skipped: its layer is taken'));
    assert.ok(clash.notes.includes('preset garment "vest" was skipped: its layer is taken'));
    // the same garment twice is placed once
    const twice = roll(C, { name: 'p', slots: [{ garment: 'hat' }, { garment: 'hat' }] }, { style: 'anything_goes' });
    assert.deepEqual(ids(twice), ['hat']);
    assert.ok(twice.notes.includes('preset garment "hat" was skipped: its layer is taken'));
    // a slot's layer is honoured, written on the item; with none, the first free alternative
    assert.deepEqual(roll(C, { name: 'p', slots: [{ garment: 'hat', layer: 'outer' }] }, { style: 'anything_goes' }).worn, [{ id: 'hat', garment: 'hat', layer: 'outer', material: 'plain', color: 'blue' }]);
    assert.deepEqual(roll(C, { name: 'p', slots: [{ garment: 'hat' }] }, { style: 'anything_goes' }).worn[0].layer, 'inner');
    assert.equal(roll(C, { name: 'p', slots: [{ garment: 'hat', layer: 'inner' }] }, { style: 'anything_goes' }).worn[0].layer, 'inner');
    assert.equal(roll(C, { name: 'p', slots: [{ garment: 'coat' }, { garment: 'hat', layer: 'outer' }] }, { style: 'anything_goes' }).worn[1].layer, 'outer', 'different zones: both outer');
    // a garment the catalog lacks, or that does not fit the body, is skipped with a note (and the rest still go on)
    const gone = roll(C, { name: 'p', slots: [{ garment: 'ghost' }, { garment: 'far' }, { garment: 'top' }] }, { style: 'anything_goes' });
    assert.deepEqual(ids(gone), ['top']);
    assert.ok(gone.notes.includes('preset garment "ghost" is not in the catalog or does not fit') && gone.notes.includes('preset garment "far" is not in the catalog or does not fit'));
    // queries: seeded picks among the matching garments, only those that are free; none left is a note
    const q = { name: 'p', slots: [{ query: { category: 'tops', tags: ['t'] } }] };
    const picked = new Set(Array.from({ length: 60 }, (_, i) => ids(roll(C, q, { seed: 'q' + i, style: 'anything_goes' })).join()));
    assert.deepEqual([...picked].sort(), ['top', 'top2']);
    assert.deepEqual(ids(roll(C, { name: 'p', slots: [{ query: { category: 'tops', tags: ['plain'] } }] }, { style: 'anything_goes' })), ['top']);
    const nothing = roll(C, { name: 'p', slots: [{ query: { category: 'tops', tags: ['nope'] } }, { garment: 'top' }, { query: { category: 'tops', tags: ['t'] } }] }, { style: 'anything_goes' });
    assert.deepEqual(ids(nothing), ['top']);
    assert.deepEqual(nothing.notes.filter(n => /had no garment/.test(n)), ['preset slot (tops) had no garment to pick', 'preset slot (tops) had no garment to pick']);
    // a query respects the hard tags of the context (here: exclude)
    assert.deepEqual(ids(roll(C, q, { exclude: ['plain'], style: 'anything_goes' })), ['top2']);
    // a preset replaces the template: with an empty-ish preset and nothing required, nothing is added
    assert.deepEqual(roll(C, { name: 'p', slots: [{ garment: 'hat', chance: 0 }] }, { style: 'anything_goes' }).worn, []);
});

test('rollOutfit presets and the modesty floor: sheer items do not count, opaque ones do, fallbacks fill the gap', () => {
    const C = MINI();
    // nothing in the preset covers the floor zones: the floor picks (loin or pants or top for the chest) and the roll is whole
    const empty = roll(C, { name: 'p', slots: [{ garment: 'hat' }] });
    assert.deepEqual(empty.uncovered, []);
    for (const z of empty.required) assert.ok(lay(empty, C).items.some(it => it.covers.has(z) && it.transparency === 'opaque'), z);
    // a fixed garment that is sheer by its cap does not satisfy the floor even though it covers the zones
    const sheer = roll(C, { name: 'p', slots: [{ garment: 'sheer' }, { garment: 'top' }] });
    assert.ok(sheer.worn.some(w => w.garment === 'sheer'), 'the sheer item stays');
    assert.ok(sheer.worn.some(w => ['loin', 'pants'].includes(w.garment)), 'and an opaque one is added for the floor: ' + ids(sheer));
    assert.deepEqual(sheer.uncovered, []);
    // a fixed material that is sheer does the same; an opaque material counts
    const gauze = roll(C, { name: 'p', slots: [{ garment: 'pants', material: 'gauze' }, { garment: 'top', material: 'wool' }] });
    assert.ok(ids(gauze).includes('pants') && ids(gauze).includes('loin'), 'the gauze trousers do not count, so a loin is added: ' + JSON.stringify(gauze.worn));
    assert.deepEqual(gauze.uncovered, []);
    const wool = roll(C, { name: 'p', slots: [{ garment: 'pants', material: 'wool' }, { garment: 'top', material: 'wool' }] });
    assert.deepEqual(ids(wool), ['pants', 'top'], 'wool trousers and top are enough');
    assert.deepEqual(wool.fallbacks, []);
    // opaque fixed garments count without any material named
    assert.deepEqual(ids(roll(C, { name: 'p', slots: [{ garment: 'pants' }, { garment: 'top' }] })), ['pants', 'top']);
    // a floor zone nothing can cover falls back to the style's item (here: the loin with its own material and color)
    const fb = MINI(); fb.garments.pelvis = { name: 'pelvis', covers: ['groin', 'privates', 'anus', 'buttocks'], layers: ['skin'], transparency: 'sheer', tags: [] };
    for (const k of ['pants', 'loin', 'sheer']) delete fb.garments[k];
    fb.styles.default.fallbacks = { ...fb.styles.default.fallbacks, groin: { garment: 'pelvis', material: 'wool', color: 'green' }, privates: { garment: 'pelvis', material: 'wool', color: 'green' }, anus: { garment: 'pelvis', material: 'wool', color: 'green' }, buttocks: { garment: 'pelvis', material: 'wool', color: 'green' } };
    const r = roll(fb, { name: 'p', slots: [{ garment: 'hat' }, { garment: 'top' }] });
    assert.deepEqual(r.fallbacks, ['groin'], 'nothing opaque covers the pelvis, so the style fallback does, once');
    assert.deepEqual(r.worn.find(w => w.garment === 'pelvis'), { id: 'pelvis', garment: 'pelvis', material: 'wool', color: 'green' });
    assert.ok(r.notes.includes('fallback for groin: pelvis'));
    assert.deepEqual(r.uncovered, []);
});

test('rollOutfit presets: materials, colors and palettes (a preset palette, a given palette, none)', () => {
    const C = MINI();
    C.presets = { red: { name: 'r', palette: 'reds', slots: [{ garment: 'top', material: 'wool' }] } };
    const worn = (p, extra) => roll(C, p, { style: 'anything_goes', ...extra });
    const withPal = worn({ name: 'r', palette: 'reds', slots: [{ garment: 'top', material: 'wool' }] });
    assert.equal(withPal.palette, 'reds'); assert.deepEqual(withPal.worn, [{ id: 'top', garment: 'top', material: 'wool', color: 'red' }]);
    // an explicit palette beats the preset's; false means none; an object is custom
    assert.equal(worn({ name: 'r', palette: 'reds', slots: [{ garment: 'top' }] }, { palette: 'blues' }).worn[0].color, 'blue');
    assert.equal(worn({ name: 'r', palette: 'reds', slots: [{ garment: 'top' }] }, { palette: 'blues' }).palette, 'blues');
    assert.equal(worn({ name: 'r', palette: 'reds', slots: [{ garment: 'top' }] }, { palette: false }).palette, null);
    assert.equal(worn({ name: 'r', palette: 'reds', slots: [{ garment: 'top' }] }, { palette: { base: ['green'] } }).worn[0].color, 'green');
    // a slot's own color and material win over the palette; the other half is still rolled
    const fixed = worn({ name: 'r', palette: 'reds', slots: [{ garment: 'top', color: 'green' }, { garment: 'hat', material: 'plain' }] });
    assert.equal(fixed.worn[0].color, 'green'); assert.ok(['wool', 'gauze'].includes(fixed.worn[0].material), 'the material is rolled from those the garment category takes');
    assert.deepEqual(fixed.worn[1], { id: 'hat', garment: 'hat', layer: 'inner', material: 'plain', color: 'blue' }, 'a material that takes only blue');
    // a preset naming a palette the catalog lacks falls back to a roll by tags (and says nothing: validation catches it earlier)
    assert.equal(worn({ name: 'r', palette: 'ghost', slots: [{ garment: 'top' }] }).palette, null);
    assert.ok(worn({ name: 'r', palette: 'ghost', slots: [{ garment: 'top' }] }).notes.includes('no palette "ghost"'));
    // a stored preset id is looked up in the catalog
    assert.equal(worn('red').preset, 'red'); assert.equal(worn('red').worn[0].color, 'red');
    // determinism does not depend on the key order of the catalog
    const shuffled = { ...C, garments: Object.fromEntries(Object.entries(C.garments).reverse()), materials: Object.fromEntries(Object.entries(C.materials).reverse()), colors: Object.fromEntries(Object.entries(C.colors).reverse()) };
    const preset = { name: 'p', slots: [{ garment: 'hat' }, { query: { category: 'tops', tags: ['t'] } }, { query: { category: 'underwear' } }] };
    for (let i = 0; i < 20; i++) assert.deepEqual(roll(shuffled, preset, { seed: 'd' + i }), roll(C, preset, { seed: 'd' + i }));
    // and for the real catalog and the five presets
    const realShuffled = { ...CAT, garments: Object.fromEntries(Object.entries(CAT.garments).reverse()), presets: Object.fromEntries(Object.entries(CAT.presets).reverse()) };
    for (const id of PRESETS) for (let i = 0; i < 10; i++) assert.deepEqual(rollOutfit({ catalog: realShuffled, anatomy: ANATOMY, preset: id, tags: CAT.presets[id].tags, seed: 'o' + i }), rollPreset(id, 'default', 'o' + i));
});

test('a plate preset is whole by itself: full plate satisfies the floor without any fallback', () => {
    for (const style of ['default', 'conservative']) {
        const r = rollOutfit({ catalog: CAT, anatomy: ANATOMY, preset: { name: 'knight', tags: ['role:knight'], slots: [{ garment: 'full_plate', material: 'steel', color: 'grey' }] }, tags: ['role:knight'], style, seed: 'k' });
        assert.deepEqual(r.worn, [{ id: 'full_plate', garment: 'full_plate', material: 'steel', color: 'grey' }]);
        assert.deepEqual(r.fallbacks, []); assert.deepEqual(r.uncovered, []);
    }
    // the same plate in a roll by tags: every other slot is blocked, so a knight in plate gets only the plate (plus the floor)
    const bare = rollOutfit({ catalog: CAT, anatomy: ANATOMY, preset: { name: 'k', slots: [{ garment: 'bodystocking' }, { garment: 'full_plate' }] }, style: 'default', seed: 'k' });
    assert.ok(bare.worn.some(w => w.garment === 'full_plate'));
    assert.deepEqual(bare.uncovered, []);
});

test('GET /catalog and POST /catalog/roll carry presets through the real routes', () => {
    const c = client(world());
    const j = c.get('/catalog').json();
    assert.deepEqual(Object.keys(j.presets).sort(), [...PRESETS].sort());
    assert.equal(j.presets.town_guard.name, 'town guard');
    assert.equal(Object.keys(j.garments).length, 58);
    assert.deepEqual(j.problems, []);
    const body = { npc: 'hesk', tags: ['era:medieval', 'role:guard'] };
    const none = c.post('/catalog/roll', { json: body });
    assert.equal(none.status_code, 200);
    assert.equal(none.json().preset, null);
    const withId = c.post('/catalog/roll', { json: { ...body, preset: 'sailor' } }).json();
    assert.equal(withId.preset, 'sailor'); assert.ok(withId.worn.some(w => w.garment === 'belt'));
    const auto = c.post('/catalog/roll', { json: { ...body, preset: 'auto' } }).json();
    assert.equal(auto.preset, 'town_guard');
    assert.deepEqual(auto.worn, c.post('/catalog/roll', { json: { ...body, preset: 'auto' } }).json().worn, 'seeded by world + NPC');
    assert.notDeepEqual(auto.worn, withId.worn);
    const direct = rollOutfit({ catalog: CAT, anatomy: ANATOMY, kind: 'human', style: 'default', tags: body.tags, exclude: [], palette: null, preset: 'auto', seed: auto.seed });
    assert.deepEqual(auto.worn, direct.worn, 'the route is the roller');
    const unknown = c.post('/catalog/roll', { json: { ...body, preset: 'nope' } });
    assert.equal(unknown.status_code, 422);
    assert.equal(unknown.json().detail.error, 'unknown_preset');
    assert.match(unknown.json().detail.problems[0], /no outfit preset "nope" \(.*town_guard.*, or "auto"\)/);
    // a world preset shows up and can be rolled; the pack's id is overridden
    const w = world(d => { fs.mkdirSync(path.join(d, 'catalog'), { recursive: true }); fs.writeFileSync(path.join(d, 'catalog', 'presets.json'), JSON.stringify({ naked: { name: 'bare', tags: ['role:nudist'], slots: [{ garment: 'chemise' }] } })); });
    const r = client(w).post('/catalog/roll', { json: { npc: 'x', preset: 'naked', style: 'anything_goes' } }).json();
    assert.equal(r.preset, 'naked'); assert.deepEqual(r.worn.map(x => x.garment), ['chemise']);
    assert.equal(Object.keys(client(w).get('/catalog').json().presets).length, 6);
});

// ------------------------------------------------------------------ the review table: every garment M3c added, exactly
const NEW_GARMENTS = {
    bra: { layers: ['skin'], covers: ['breasts', 'nipples'] },
    pasties: { layers: ['skin'], covers: ['nipples'] },
    thong: { layers: ['skin'], covers: ['groin', 'privates', 'anus'] },
    crotchless_panties: { layers: ['skin'], covers: ['groin', 'buttocks'] },
    bodystocking: { layers: ['skin'], covers: [...TORSO, ...BACK, ...ARMS, ...PELVIS, ...LEGS], tightness: 'skin_tight', transparency: 'sheer' },
    corset: { layers: ['inner', 'middle', 'outer'], covers: ['chest', 'abdomen', 'mid_back', 'lower_back'], tightness: 'skin_tight' },
    fishnet_top: { layers: ['skin', 'inner'], covers: [...TORSO, ...BACK], transparency: 'sheer' },
    tube_top: { layers: ['inner', 'middle'], covers: ['chest', 'breasts', 'nipples', 'mid_back'] },
    cutout_top: { layers: ['inner', 'middle'], covers: ['upper_chest', 'chest', 'breasts', 'nipples', ...both('shoulder'), ...both('bicep'), ...BACK] },
    crop_top: { layers: ['inner', 'middle'], covers: ['upper_chest', 'chest', 'breasts', 'nipples', ...both('shoulder'), ...both('bicep'), 'upper_back', 'mid_back'] },
    sleeveless_tunic: { layers: ['middle'], covers: [...TORSO, ...BACK, 'groin', 'buttocks'] },
    robe: { layers: ['middle', 'outer'], covers: [...TORSO, ...BACK, ...ARMS, ...PELVIS, ...LEGS], tightness: 'loose' },
    backless_dress: { layers: ['middle'], covers: [...TORSO, ...both('shoulder'), ...PELVIS, ...LEGS] },
    chiffon_overdress: { layers: ['outer'], covers: [...TORSO, ...BACK, ...ARMS, ...PELVIS, ...LEGS], transparency: 'sheer' },
    cape: { layers: ['drape'], covers: [...both('shoulder'), 'upper_back', 'mid_back'], tightness: 'loose' },
    lace_mantle: { layers: ['drape'], covers: [...both('shoulder'), ...both('bicep'), ...BACK], tightness: 'obscuring', transparency: 'translucent' },
    full_veil_robe: { layers: ['drape'], covers: ZONES.filter(z => !both('eye').includes(z) && !HANDS.includes(z) && !FEET.includes(z)), tightness: 'obscuring' },
    jacket: { layers: ['outer'], covers: [...TORSO, ...BACK, ...ARMS] },
    cuirass: { layers: ['outer'], covers: [...TORSO, ...BACK], tightness: 'skin_tight' },
    full_plate: { occupies: ['inner', 'middle', 'outer', 'drape'], covers: ZONES, tightness: 'obscuring' },
    open_helm: { layers: ['outer'], covers: HEAD },
    full_helm: { layers: ['outer'], covers: [...HEAD, ...FACE, ...NECK] },
    visored_helm: { layers: ['outer'], covers: [...HEAD, 'neck_back'], toggles: { visor: [...FACE, 'neck_front'] } },
    half_mask: { layers: ['outer'], covers: ['nose', 'lower_face'] },
    domino_mask: { layers: ['outer'], covers: both('eye') },
    kerchief: { layers: ['outer'], covers: ['scalp', ...both('ear')] },
    single_bracer: { layers: ['outer'], covers: ['forearm_l'] },
    fingerless_gloves: { layers: ['outer'], covers: both('hand') },
    hose: { layers: ['inner', 'middle'], covers: [...PELVIS, ...LEGS], tightness: 'skin_tight' },
    piercing: { layers: ['skin'], covers: [], at: ['ear_l'] },
    brooch: { layers: ['drape'], covers: [], at: ['shoulder_l'] },
    necklace: { layers: ['skin', 'inner', 'middle', 'outer'], covers: [], at: ['neck_front'] },
    ring: { layers: ['skin'], covers: [], at: ['finger_l'] },
    keys: { layers: ['outer'], covers: [], at: ['abdomen'] },
    // M3d slice 2: the blindfold and the mesh eye-veil (opaque over both eyes; the M3d tests hold their worked cases)
    blindfold: { layers: ['outer'], covers: ['eye_l', 'eye_r'] },
    eye_veil: { layers: ['outer'], covers: ['eye_l', 'eye_r'] },
};
const UNIFORM = { armor_vest: ['guard', 'soldier'], power_armour: ['soldier'], tabard: ['guard', 'herald'], cuirass: ['guard', 'knight', 'soldier'], full_plate: ['knight'], open_helm: ['guard', 'knight', 'soldier'],
    full_helm: ['knight', 'soldier'], visored_helm: ['guard', 'knight', 'soldier'], half_mask: ['thief'], domino_mask: ['thief'], blindfold: ['prisoner'], eye_veil: ['clergy'], full_veil_robe: ['clergy'], keys: ['innkeeper', 'jailer'] };

test('the review table: every garment M3c added has exactly the coverage, layers, tightness, transparency and anchors that were reviewed', () => {
    assert.equal(Object.keys(NEW_GARMENTS).length + 22, Object.keys(CAT.garments).length, '22 from M3a and M3d and the table');
    for (const [id, e] of Object.entries(NEW_GARMENTS)) {
        const g = CAT.garments[id];
        assert.ok(g, id);
        assert.deepEqual(sorted(g.covers), sorted(e.covers), id + ' covers');
        assert.deepEqual(g.layers, e.layers, id + ' layers'); assert.deepEqual(g.occupies, e.occupies, id + ' occupies');
        assert.equal(g.tightness ?? 'loose', e.tightness ?? 'loose', id + ' tightness');
        assert.equal(g.transparency, e.transparency, id + ' transparency');
        assert.deepEqual(g.at, e.at, id + ' at'); assert.deepEqual(g.toggles && Object.fromEntries(Object.entries(g.toggles).map(([k, v]) => [k, sorted(v)])), e.toggles && { visor: sorted(e.toggles.visor) }, id + ' toggles');
    }
});

test('uniform garments roll only for their roles: exactly these, each with exactly these roles', () => {
    const got = Object.fromEntries(Object.entries(CAT.garments).filter(([, g]) => g.tags.includes('uniform')).map(([id, g]) => [id, sorted(facetValues(g.tags, 'role'))]));
    assert.deepEqual(got, UNIFORM);
    // the roles that no uniform names are the "ordinary" ones: none of these garments is gated by a role outside its list
    for (const [id, roles] of Object.entries(UNIFORM)) {
        for (const role of ['guard', 'soldier', 'knight', 'thief', 'clergy', 'innkeeper', 'jailer', 'sailor']) assert.equal(allowedFor(CAT.garments[id].tags, ['era:medieval', 'genre:sci-fi', 'role:' + role]), roles.includes(role) || !CAT.garments[id].tags.includes('uniform'), id + ' for ' + role);
        assert.equal(allowedFor(CAT.garments[id].tags, ['era:medieval', 'genre:sci-fi']), false, id + ' needs a role');
    }
    // era: the medieval armour is not for a modern context
    for (const id of ['cuirass', 'full_plate', 'open_helm', 'full_helm', 'visored_helm']) assert.deepEqual(facetValues(CAT.garments[id].tags, 'era'), ['medieval'], id);
    for (const id of ['bra', 'pasties', 'thong', 'crotchless_panties', 'bodystocking', 'fishnet_top', 'tube_top', 'cutout_top', 'crop_top', 'backless_dress']) assert.deepEqual(facetValues(CAT.garments[id].tags, 'era'), ['modern'], id);
    assert.deepEqual(CAT.palettes.sailor, { name: 'sailor', tags: ['role:sailor'], base: ['woad_blue', 'white', 'oatmeal', 'grey'], accent: ['red'], under: ['undyed'] });
});

test('preset rolls never meet a note about a slot: every slot of every preset resolves, in every style', () => {
    for (const id of PRESETS) for (const style of ['default', 'relaxed', 'anything_goes']) for (let i = 0; i < 150; i++) {
        const r = rollPreset(id, style, 'n' + i);
        assert.deepEqual(r.notes.filter(n => /^preset /.test(n)), [], id + '/' + style + '/' + i);
    }
});

test('slot chances are what the preset says (large samples of the seeded roll)', () => {
    const N = 300;
    const frac = (id, f) => Array.from({ length: N }, (_, i) => rollPreset(id, 'default', 'f' + i)).filter(r => f(r.worn.map(w => w.garment))).length / N;
    const between = (x, lo, hi, what) => assert.ok(x >= lo && x <= hi, what + ': ' + x);
    between(frac('sailor', g => g.includes('eyepatch')), 0.09, 0.21, 'eyepatch 15%');
    between(frac('sailor', g => g.includes('cloak')), 0.2, 0.4, 'cloak 30%');
    between(frac('beggar', g => g.includes('sandals')), 0.17, 0.33, 'sandals 25%');
    between(frac('beggar', g => g.includes('trousers') || g.includes('skirt')), 0.72, 0.88, 'legwear 80%');
    between(frac('beggar', g => g.includes('cloak')), 0.4, 0.6, 'cloak 50%');
    between(frac('town_guard', g => g.includes('open_helm')), 0.72, 0.88, 'helm 80%');
    between(frac('noble_court_dress', g => g.includes('necklace')), 0.72, 0.88, 'necklace 80%');
    between(frac('noble_court_dress', g => g.includes('cape') || g.includes('lace_mantle')), 0.4, 0.6, 'drape 50%');
    between(frac('peasant_woman_working', g => g.includes('apron')), 0.5, 0.7, 'apron 60%');
    between(frac('peasant_woman_working', g => g.includes('kerchief')), 0.4, 0.6, 'kerchief 50%');
    // chances at the edge of the dice: 0 never places, even on a roll of exactly 0; 100 always places, even on the highest roll
    const edge = (chance, v) => rollOutfit({ catalog: CAT, anatomy: ANATOMY, style: 'anything_goes', preset: { name: 'e', slots: [{ garment: 'hat_that_is_not_there' }, { garment: 'shirt', chance }] }, rng: () => v }).worn.length;
    assert.equal(edge(0, 0), 0); assert.equal(edge(100, 0.9999999), 1); assert.equal(edge(50, 0.4999), 1); assert.equal(edge(50, 0.5), 0);
});

test('checkPreset and choosePreset: the corners the first pass missed', () => {
    assert.match(PROBLEMS({ name: 'n', slots: [{ query: { category: '' } }] }).join('|'), /the query needs a "category"/);
    assert.deepEqual(PROBLEMS({ name: 'n', slots: [{ query: { category: 'tops', tags: ['nope:x'] } }] }).length, 1, 'a bad tag is one problem, not also a query that matches nothing');
    assert.deepEqual(PROBLEMS({ name: 'n', slots: [{ query: { category: 'tops' } }] }, { categories: null }), [], 'without the category table a query is not checked against garments');
    assert.deepEqual(PROBLEMS({ name: 'n', slots: [{ garment: 'chemise', material: 'star_cloth' }] }), [], 'a material that names no categories suits any garment');
    assert.deepEqual(PROBLEMS({ name: 'n', slots: [{ garment: 'chemise', material: 'star_cloth', color: 'red' }] }), [], 'and takes any color');
    assert.match(checkPreset('x', { name: 'n', slots: [{ garment: 'chemise', layer: 'cloud' }] }).join('|'), /"layer" must be one of the layers/, 'a layer that is not a layer, even with no tables');
    assert.deepEqual(checkPreset('x', { name: 'n', slots: [{ garment: 'chemise', layer: 'inner' }] }), [], 'with no tables the garment cannot say which layers it takes');
    const F = { a: { tags: ['faction:x'] }, b: { tags: ['region:y'] }, c: { tags: ['formality:ceremonial'] } };
    assert.equal(choosePreset(F, ['faction:x'], () => 0)?.id, 'a'); assert.equal(choosePreset(F, ['region:y'], () => 0)?.id, 'b'); assert.equal(choosePreset(F, ['formality:ceremonial'], () => 0)?.id, 'c');
    assert.equal(choosePreset(F, ['faction:q', 'region:q'], () => 0), null);
    // two presets with the same score come in key order, whatever order they were written in (the first of the draw at rng 0)
    const T = { z: { tags: ['role:guard'] }, a: { tags: ['role:guard'] }, m: { tags: ['role:guard'] } };
    assert.equal(choosePreset(T, ['role:guard'], () => 0).id, 'a');
    assert.equal(choosePreset(Object.fromEntries(Object.entries(T).reverse()), ['role:guard'], () => 0).id, 'a');
    assert.equal(choosePreset(T, ['role:guard'], () => 0.99).id, 'z');
});

const OPT = () => { const C = MINI(); C.garments.cap = { name: 'cap', covers: ['scalp'], layers: ['inner', 'outer'], tags: [] }; C.categories.cap = 'headwear'; return C; };
test('rollOutfit preset paths: a written layer that is taken is not swapped, a query of two tags needs both, items off the floor may be sheer', () => {
    const C = OPT();
    const taken = roll(C, { name: 'p', slots: [{ garment: 'cap', layer: 'outer' }, { garment: 'hat', layer: 'outer' }] }, { style: 'anything_goes' });
    assert.deepEqual(ids(taken), ['cap'], 'the hat asked for outer, which the cap holds on the scalp');
    assert.ok(taken.notes.includes('preset garment "hat" was skipped: its layer is taken'));
    assert.deepEqual(roll(C, { name: 'p', slots: [{ garment: 'cap', layer: 'outer' }, { garment: 'hat' }] }, { style: 'anything_goes' }).worn.map(w => w.layer), ['outer', 'inner'], 'with no layer written, the hat takes the free one');
    // a query of two tags: only a garment with both
    for (let i = 0; i < 60; i++) assert.deepEqual(ids(roll(C, { name: 'p', slots: [{ query: { category: 'tops', tags: ['t', 'plain'] } }] }, { seed: 'm' + i, style: 'anything_goes' })), ['top']);
    // an item that touches no floor zone may take a sheer material: gauze comes up for a top when nothing is required
    const mats = new Set(Array.from({ length: 80 }, (_, i) => roll(C, { name: 'p', slots: [{ garment: 'top' }] }, { seed: 'g' + i, style: 'anything_goes' }).worn[0].material));
    assert.deepEqual([...mats].sort(), ['gauze', 'wool']);
    // and with the floor on, the same top touches the nipples and so is opaque: wool only
    const req = new Set(Array.from({ length: 80 }, (_, i) => roll(C, { name: 'p', slots: [{ garment: 'top' }] }, { seed: 'g' + i }).worn.find(w => w.garment === 'top').material));
    assert.deepEqual([...req], ['wool']);
});

test('loadCatalog drops a preset for each table it checks against: materials, colors, categories, garments', () => {
    const d = world(d => {
        fs.mkdirSync(path.join(d, 'catalog'), { recursive: true });
        fs.writeFileSync(path.join(d, 'catalog', 'presets.json'), JSON.stringify({
            ghostmat: { name: 'a', slots: [{ garment: 'chemise', material: 'ghost' }] }, steelshirt: { name: 'b', slots: [{ garment: 'chemise', material: 'steel' }] },
            ghostcolor: { name: 'c', slots: [{ garment: 'chemise', color: 'ghost' }] }, steelred: { name: 'd', slots: [{ garment: 'cuirass', material: 'steel', color: 'red' }] },
            emptyq: { name: 'e', slots: [{ query: { category: 'tops', tags: ['nope'] } }] }, noqcat: { name: 'f', slots: [{ query: { category: 'ghosts' } }] },
            fine: { name: 'g', slots: [{ garment: 'chemise', material: 'linen', color: 'undyed' }, { query: { category: 'tops' } }] },
        }));
    });
    const c = loadCatalog(d);
    for (const gone of ['ghostmat', 'steelshirt', 'ghostcolor', 'steelred', 'emptyq', 'noqcat']) assert.equal(c.data.presets[gone], undefined, gone);
    assert.ok(c.data.presets.fine);
    const text = c.problems.join('\n');
    for (const re of [/unknown material "ghost"/, /material "steel" does not suit chemise/, /unknown color "ghost"/, /does not take the color "red"/, /query matches no garment \(tops: nope\)/, /query matches no garment \(ghosts\)/]) assert.match(text, re);
    assert.equal(c.problems.length, 6);
});
