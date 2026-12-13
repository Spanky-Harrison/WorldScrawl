import './useprompts.mjs';
// LD-7 M3d slice 1: the silhouette and concealment engine (plugin/shared/silhouette.mjs) over the real silhouette table
// (plugin/catalog/silhouette.json through loadSilhouette), the real core catalog and anatomy, the real outfit view, the real
// cast validator, the /worlds answer and the narrator's Looks line (extension npcSlices). Every §7.4b worked case and fixture.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, client, tmpPath } from './helpers.mjs';
import { ANATOMY } from '../../plugin/anatomy.mjs';
import { SILHOUETTE, SILHOUETTE_FILE, loadCatalog, loadSilhouette } from '../../plugin/catalog.mjs';
import { validateRecord } from '../../plugin/npc.mjs';
import { outfitView } from '../../plugin/shared/outfit.mjs';
import { BUILDS, SIZES, formatHeight, parseHeight } from '../../plugin/shared/npc.mjs';
import { anatomyFor } from '../../plugin/shared/zones.mjs';
import { blurClause, checkSilhouette, concealedLooks, concealment, expandZones, figureLabel, heightClass, kindSize, regionTightness, shownSize, silhouetteOf, sizeWord, typicalHeight } from '../../plugin/shared/silhouette.mjs';
const { render: P } = await import('../../extension/shared.mjs');
const { configureOutfit } = await import('../../extension/outfitdata.mjs');
const { npcSlices } = await import('../../extension/npc.mjs');

const D = SILHOUETTE;
const HUMAN = anatomyFor(ANATOMY, 'human');
const BASE = loadCatalog(ROOT).data;
const FACE = ['forehead', 'eye_l', 'eye_r', 'nose', 'lower_face'];
const both = n => [n + '_l', n + '_r'];
const WRAP = ['upper_chest', 'chest', 'breasts', 'nipples', 'abdomen', 'groin', 'privates', 'anus', 'buttocks', 'upper_back', 'mid_back', 'lower_back',
    ...['shoulder', 'bicep', 'elbow', 'forearm', 'upper_thigh', 'lower_thigh', 'knee', 'shin'].flatMap(both)];
// Test fixtures beside the core pack: a full hooded wrap cloak (the core cloak is a short shoulder cloak) and a full face mask.
const CAT = { ...BASE, garments: { ...BASE.garments,
    hooded_cloak: { name: 'hooded cloak', covers: WRAP, layers: ['drape'], toggles: { hood: ['scalp', 'ear_l', 'ear_r', 'forehead', 'eye_l', 'eye_r', 'neck_front', 'neck_back'] }, tightness: 'obscuring', figure: 'cloaked' },
    full_mask: { name: 'mask', covers: FACE, layers: ['outer'], tightness: 'skin_tight' },
    stilt_robe: { name: 'stilt robe', covers: ['upper_thigh_l', 'upper_thigh_r'], layers: ['outer'], tightness: 'obscuring', gait: 'sways on hidden stilts', height_add: 18 },
} };
const view = (worn, appearance = {}, extra = {}) => outfitView({ worn, appearance, ...extra }, { catalog: CAT, anatomy: ANATOMY });
const sil = (worn, appearance = {}, extra = {}) => silhouetteOf({ appearance, ...extra }, view(worn, appearance, extra), { catalog: CAT, data: D });
const DRESS = { id: 'd', garment: 'peasant_dress', color: 'black', material: 'wool' };
const VEIL = { id: 'v', garment: 'veil', color: 'white' };
const CLOAK = (hood = true, material = 'wool') => ({ id: 'c', garment: 'hooded_cloak', color: 'grey', material, ...(hood ? { toggled: ['hood'] } : {}) });
const SLIGHT = { size: 'medium', height: 60, build: 'slight' };
const HEAVY = { size: 'medium', height: 60, build: 'heavy' };
const say = (id, vars) => P(id, vars);

test('silhouette.json loads through loadSilhouette, passes its checks, and weighs every anatomy zone (torso and legs above hands, feet and ears)', () => {
    assert.deepEqual(checkSilhouette(D, ANATOMY), []);
    assert.deepEqual(loadSilhouette(SILHOUETTE_FILE, ANATOMY), D);
    assert.deepEqual(D.sizes, SIZES); assert.deepEqual(D.builds, BUILDS);
    assert.deepEqual(D.size_words, { fine: 'minute', diminutive: 'tiny', tiny: 'tiny', large: 'large', huge: 'huge', gargantuan: 'gigantic', colossal: 'colossal' });
    assert.deepEqual(D.height_thresholds, { short_below: 0.12, tall_above: 0.08, towering_above: 0.15 });
    assert.deepEqual(D.plain_words, { slight: 'slight', average: '', heavy: 'heavyset' });
    assert.deepEqual(D.coarse_words, { slight: 'thin', average: '', heavy: 'bulky' });
    assert.deepEqual(D.concealment_thresholds, { heavy: 0.7, full: 0.85 });
    assert.deepEqual(D.face_zones, FACE);
    assert.equal(D.default_figure_word, 'covered');
    assert.deepEqual(Object.keys(D.zone_weights).sort(), [...HUMAN.ids].sort());
    assert.deepEqual(expandZones(D.age_zones, D), [...FACE, 'scalp', 'hand_l', 'hand_r', 'finger_l', 'finger_r']);
    for (const z of ['chest', 'abdomen', 'upper_back', 'upper_thigh_l', 'shin_r']) for (const small of ['hand_l', 'foot_r', 'ear_l', 'toe_l', 'finger_r']) assert.ok(D.zone_weights[z] > D.zone_weights[small], z + ' > ' + small);
    for (const s of SIZES) assert.ok(D.height_defaults.sizes[s] > 0, s);
    assert.equal(D.height_defaults.kinds.halfling.size, 'small');
});

test('checkSilhouette names each broken part of a table, and loadSilhouette refuses a bad file', () => {
    const bad = (mut, re) => { const d = structuredClone(D); mut(d); const p = checkSilhouette(d, ANATOMY); assert.ok(p.some(x => re.test(x)), re + ' in ' + JSON.stringify(p)); };
    bad(d => { delete d.zone_weights.nose; }, /no weight for "nose"/);
    bad(d => { d.zone_weights.tail = 1; }, /unknown zone "tail"/);
    bad(d => { d.zone_weights.chest = 0; }, /zone_weights.chest/);
    bad(d => { d.sizes = [...SIZES].reverse(); }, /"sizes" must be/);
    bad(d => { d.builds = ['thin']; }, /"builds" must be/);
    bad(d => { d.concealment_thresholds.full = 0.6; }, /full" must be above "heavy/);
    bad(d => { d.concealment_thresholds.heavy = 1.2; }, /concealment_thresholds.heavy/);
    bad(d => { d.height_thresholds.towering_above = 0.05; }, /towering_above" must be above/);
    bad(d => { d.height_thresholds.short_below = 0; }, /short_below/);
    bad(d => { delete d.size_words.huge; }, /"size_words" has no "huge"/);
    bad(d => { d.size_words.medium = 'average'; }, /"size_words" has an unknown key "medium"/);
    bad(d => { d.coarse_words.heavy = 3; }, /coarse_words.heavy" must be text/);
    bad(d => { delete d.height_defaults.sizes.tiny; }, /height_defaults.sizes.tiny/);
    bad(d => { d.height_defaults.kinds.ogre = { size: 'big', height: 100 }; }, /kinds.ogre/);
    bad(d => { d.face_zones = ['forehead', 'snout']; }, /face_zones" has unknown zones snout/);
    bad(d => { d.age_zones = ['face', 'paws']; }, /age_zones" has unknown zones paws/);
    bad(d => { d.age_zones = []; }, /age_zones/);
    bad(d => { delete d.region_zones.legs; }, /region_zones.legs/);
    bad(d => { d.default_figure_word = ''; }, /default_figure_word/);
    bad(d => { d.words.person = { she: 'woman' }; }, /words.person/);
    bad(d => { d.words.uncertain_age = ''; }, /words.uncertain_age/);
    bad(d => { d.extra = 1; }, /unknown key "extra"/);
    assert.deepEqual(checkSilhouette(null, ANATOMY), ['silhouette data is not an object']);
    const f = path.join(tmpPath(), 'silhouette.json');
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify({ ...D, concealment_thresholds: { heavy: 0.9, full: 0.8 } }));
    assert.throws(() => loadSilhouette(f, ANATOMY), /silhouette\.json: "concealment_thresholds.full" must be above "heavy"/);
});

test('the /worlds answer and GET /catalog carry the silhouette table beside the anatomy', () => {
    const c = client(ROOT);
    const w = c.get('/worlds').json().worlds[0];
    assert.deepEqual(w.silhouette, D);
    assert.deepEqual(c.get('/catalog').json().silhouette, D);
});

test('size and height: bulk steps clamp, kinds are measured against their own kind, never "tiny" for a 3\'0" halfling', () => {
    assert.equal(shownSize('medium', 1), 'large'); assert.equal(shownSize('colossal', 2), 'colossal'); assert.equal(shownSize('fine', -1), 'fine'); assert.equal(shownSize('small', 0), 'small'); assert.equal(shownSize('nope', 1), null);
    assert.equal(kindSize('Halfling', D), 'small'); assert.equal(kindSize('ogre', D), 'large'); assert.equal(kindSize('gelatinous cube', D), 'medium');
    assert.equal(typicalHeight('small', 'halfling', D), 36); assert.equal(typicalHeight('small', 'human', D), 40); assert.equal(typicalHeight('large', 'human', D), 108);
    assert.equal(heightClass(36, 36, D), ''); assert.equal(heightClass(31, 36, D), 'short'); assert.equal(heightClass(0, 36, D), ''); assert.equal(heightClass(70, null, D), '');
    // exact thresholds land on their side (12% below, 8% and 15% above)
    assert.equal(heightClass(88, 100, D), 'short'); assert.equal(heightClass(89, 100, D), '');
    assert.equal(heightClass(108, 100, D), 'tall'); assert.equal(heightClass(107, 100, D), '');
    assert.equal(heightClass(115, 100, D), 'towering'); assert.equal(heightClass(114, 100, D), 'tall');
    assert.equal(sizeWord('small', 36, 'halfling', D), '');
    assert.equal(sizeWord('small', 30, 'halfling', D), 'short');
    assert.equal(sizeWord('small', 36, 'human', D), '');
    assert.equal(sizeWord('medium', 60, 'human', D), 'short');
    assert.equal(sizeWord('medium', 75, 'human', D), 'tall');
    assert.equal(sizeWord('medium', 80, 'human', D), 'towering');
    assert.equal(sizeWord('medium', 52, 'dwarf', D), '');
    assert.equal(sizeWord('medium', null, 'human', D), '');
    assert.equal(sizeWord('large', 108, 'ogre', D), 'large');
    assert.equal(sizeWord('large', 120, 'ogre', D), 'towering');
    assert.equal(sizeWord('large', 90, 'ogre', D), 'large');
    assert.equal(sizeWord('large', 74, 'human', D), 'large');
    for (const [s, w] of [['fine', 'minute'], ['diminutive', 'tiny'], ['tiny', 'tiny'], ['huge', 'huge'], ['gargantuan', 'gigantic'], ['colossal', 'colossal']]) assert.equal(sizeWord(s, null, 'human', D), w);
    assert.equal(sizeWord('huge', 300, 'giant', D), 'huge');
    assert.equal(sizeWord('', 70, 'human', D), '');
    const h = sil([], { size: 'small', height: 36 }, { npcKind: 'halfling' });
    assert.equal(h.sizeWord, ''); assert.equal(h.heightText, '3\'0"');
});

test('heights: 6\'2" written and read back, and the cast validator takes only positive whole inches', () => {
    assert.equal(formatHeight(74), '6\'2"'); assert.equal(formatHeight(36), '3\'0"'); assert.equal(formatHeight(11), '0\'11"'); assert.equal(formatHeight(0), ''); assert.equal(formatHeight(70.5), '');
    for (const [t, n] of [['74', 74], [74, 74], ['74 in', 74], ['74"', 74], ['6\'2"', 74], ['6\' 2"', 74], ['6 ft 2 in', 74], ['6ft', 72], ['6\'', 72], ['6 feet 11 inches', 83], ['5\'0', 60]]) assert.equal(parseHeight(t), n, String(t));
    for (const t of ['', 'tall', '6\'12"', '0', 0, -3, '0\'0"', '6.5 ft', 'six foot']) assert.equal(parseHeight(t), null, String(t));
    const base = JSON.parse(fs.readFileSync(path.join(ROOT, 'cast', 'hesk.json'), 'utf8'));
    const rec = appearance => validateRecord({ ...base, appearance: { ...base.appearance, ...appearance } }, { file: 'hesk.json' });
    const ok = rec({ size: 'large', build: 'slight', height: 74, gait: 'a long, loping stride', build_detail: 'wiry; quick hands' });
    assert.deepEqual(ok.problems.filter(p => /appearance/.test(p)), []);
    assert.deepEqual([ok.appearance.size, ok.appearance.build, ok.appearance.height, ok.appearance.gait, ok.appearance.build_detail], ['large', 'slight', 74, 'a long, loping stride', 'wiry; quick hands']);
    assert.ok(rec({ size: 'enormous' }).problems.some(p => /"appearance.size" must be one of fine, diminutive/.test(p)));
    assert.ok(rec({ build: 'muscular' }).problems.some(p => /"appearance.build" must be one of slight, average, heavy/.test(p)));
    for (const h of [0, -5, 70.5, '6\'2"', 1201]) assert.ok(rec({ height: h }).problems.some(p => /"appearance.height" must be whole inches, 1 to 1200/.test(p)), String(h));
    assert.equal(rec({ height: 1 }).appearance.height, 1);
    assert.equal(rec({ height: 1200 }).appearance.height, 1200);
    assert.ok(rec({ gait: 'x'.repeat(121) }).problems.some(p => /appearance.gait/.test(p)));
    // a record without any silhouette field still loads clean
    const bare = { ...base.appearance }; for (const k of ['size', 'height', 'build', 'build_detail', 'gait']) delete bare[k];
    const r = validateRecord({ ...base, appearance: bare }, { file: 'hesk.json' });
    assert.equal(r.ok, true); assert.equal(r.appearance.size, undefined);
});

test('shape tightness per region: the loosest of the outermost items over most zones; bare reads skin-tight; transparency never enters', () => {
    const t = (worn, r) => regionTightness(view(worn).layout, D.region_zones[r]);
    assert.equal(t([], 'torso'), 'skin_tight');
    assert.equal(t([{ id: 'b', garment: 'bodysuit' }], 'torso'), 'skin_tight');
    assert.equal(t([{ id: 'b', garment: 'bodysuit' }, DRESS], 'torso'), 'loose', 'a skin-tight bodysuit under a loose dress reads loose');
    assert.equal(t([{ id: 'b', garment: 'bodystocking' }], 'legs'), 'skin_tight', 'a sheer skin-tight garment shows the shape');
    assert.equal(t([DRESS, CLOAK(false, 'gauze')], 'torso'), 'obscuring', 'a sheer obscuring cloak still hides the shape');
    assert.equal(t([DRESS, { id: 'm', garment: 'lace_mantle' }], 'arms'), 'obscuring', 'half the arm zones under the mantle: it counts (the looser first on a tie)');
    assert.equal(t([DRESS, { id: 'm', garment: 'lace_mantle' }], 'torso'), 'loose', 'the dress holds most of the torso');
    assert.equal(t([{ id: 'br', garment: 'bra' }], 'torso'), 'skin_tight', 'mostly bare torso');
    assert.equal(t([{ id: 'tb', garment: 'tube_top' }], 'torso'), 'loose', 'half bare, half a loose top: the looser wins the tie');
    assert.equal(regionTightness(view([]).layout, []), 'skin_tight');
    assert.equal(regionTightness(view([]).layout, ['tail']), 'skin_tight');
});

test('worked case: a hooded wool cloak over a dress plus a veil, on a slight and on a heavy 5\'0" human (hood up: full; hood down: heavy)', () => {
    const s = sil([DRESS, VEIL, CLOAK()], SLIGHT);
    assert.ok(s.bodyShare >= 0.85 && s.bodyShare < 0.95, String(s.bodyShare));
    assert.equal(s.faceHidden, true); assert.equal(s.level, 'full');
    assert.equal(s.figureWord, 'cloaked'); assert.equal(s.figureItem.id, 'c');
    assert.equal(s.figureLabel, 'a short, thin cloaked figure');
    assert.deepEqual(s.tightness, { torso: 'obscuring', arms: 'obscuring', legs: 'obscuring' });
    assert.equal(s.build, 'thin'); assert.equal(s.coarseBuild, 'thin');
    const h = sil([DRESS, VEIL, CLOAK()], HEAVY);
    assert.equal(h.figureLabel, 'a short, bulky cloaked figure'); assert.equal(h.build, 'bulky');
    const down = sil([DRESS, VEIL, CLOAK(false)], SLIGHT);
    assert.equal(down.faceHidden, false, 'the veil leaves the brow and eyes');
    assert.ok(down.bodyShare >= 0.7 && down.bodyShare < 0.85, String(down.bodyShare));
    assert.equal(down.level, 'heavy'); assert.equal(down.figureLabel, '', 'the label goes when the hood comes down');
    const avg = sil([DRESS, VEIL, CLOAK()], { size: 'medium', height: 69, build: 'average' });
    assert.equal(avg.figureLabel, 'a cloaked figure');
});

test('worked case: a large slight ogre and a large heavy ogre in the cloak, and a huge heavy ogre', () => {
    const w = [DRESS, VEIL, CLOAK()];
    assert.equal(sil(w, { size: 'large', height: 108, build: 'slight' }, { npcKind: 'ogre' }).figureLabel, 'a large, thin cloaked figure');
    assert.equal(sil(w, { size: 'large', height: 108, build: 'heavy' }, { npcKind: 'ogre' }).figureLabel, 'a large, bulky cloaked figure');
    assert.equal(sil(w, { size: 'large', height: 125, build: 'heavy' }, { npcKind: 'ogre' }).figureLabel, 'a towering, bulky cloaked figure');
    assert.equal(sil(w, { size: 'huge', build: 'heavy' }, { npcKind: 'ogre' }).figureLabel, 'a huge, bulky cloaked figure');
    assert.equal(sil(w, { size: 'huge', build: 'average' }, { npcKind: 'ogre' }).figureLabel, 'a huge cloaked figure');
});

test('worked case: full plate (bulk 1, obscuring, full) and power armour on a 6\'2" medium human (shown large)', () => {
    const p = sil([{ id: 'p', garment: 'full_plate', material: 'steel' }], {});
    assert.equal(p.bodyShare, 1); assert.equal(p.faceHidden, true); assert.equal(p.level, 'full');
    assert.equal(p.size, 'medium'); assert.equal(p.shownSize, 'large');
    assert.equal(p.figureLabel, 'a large armoured figure');
    assert.equal(p.gait, 'moves with a clank of plate');
    const small = sil([{ id: 'p', garment: 'full_plate' }], { size: 'small' });
    assert.equal(small.shownSize, 'medium'); assert.equal(small.figureLabel, 'an armoured figure');
    const pa = sil([{ id: 'pa', garment: 'power_armour' }], { size: 'medium', height: 74, build: 'average' });
    assert.equal(pa.shownSize, 'large'); assert.equal(pa.size, 'medium', 'the real size never changes');
    assert.equal(pa.sizeWord, 'large'); assert.equal(pa.figureLabel, 'a large armoured figure'); assert.equal(pa.heightText, '6\'2"');
    assert.equal(pa.gait, 'moves with a heavy servo whine');
    const ogre = sil([{ id: 'pa', garment: 'power_armour' }], { size: 'huge' }, { npcKind: 'ogre' });
    assert.equal(ogre.shownSize, 'gargantuan'); assert.equal(ogre.figureLabel, 'a gigantic armoured figure');
});

test('worked case: a skin-tight black bodysuit and an opaque mask conceal nothing of the body (face hidden, shape and build show, tattoos do not)', () => {
    const app = { size: 'medium', build: 'slight', build_detail: 'wiry, long-limbed', marks: [{ id: 't', at: ['chest'], text: 'a snake tattoo' }] };
    const worn = [{ id: 'b', garment: 'bodysuit', color: 'black' }, { id: 'm', garment: 'full_mask', color: 'black' }];
    const v = view(worn, app);
    const s = silhouetteOf({ appearance: app }, v, { catalog: CAT, data: D });
    assert.equal(s.bodyShare, 0); assert.equal(s.faceHidden, true);
    assert.equal(s.level, 'partial'); assert.equal(s.figureLabel, '');
    assert.equal(s.tightness.torso, 'skin_tight'); assert.equal(s.build, 'slight'); assert.equal(s.buildDetail, 'wiry, long-limbed');
    assert.equal(v.marks[0].mode, 'none', 'the tattoo stays hidden');
    assert.equal(concealedLooks({}, s, { looks: 'x', say, data: D }), null);
});

test('worked case: the same cloak in gauze (sheer obscuring) conceals nothing; a lace mantle (translucent obscuring) does conceal', () => {
    const g = sil([DRESS, CLOAK(true, 'gauze')], SLIGHT);
    assert.equal(g.bodyShare, 0); assert.equal(g.level, 'none'); assert.equal(g.figureLabel, ''); assert.equal(g.figureItem, null);
    assert.equal(g.figureWord, 'covered', 'no concealing garment: the default figure word');
    const gv = view([DRESS, CLOAK(true, 'gauze')]);
    assert.equal(gv.zones.get('chest').seen.find(x => x.item.id === 'd').mode, 'outline', 'the dress shows in outline');
    const lace = sil([DRESS, { id: 'm', garment: 'lace_mantle', color: 'black' }], SLIGHT);
    const w = D.zone_weights;
    const want = ['upper_back', 'mid_back', 'lower_back', 'shoulder_l', 'shoulder_r', 'bicep_l', 'bicep_r'].reduce((n, z) => n + w[z], 0) / Object.values(w).reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(lace.bodyShare - want) < 1e-9, String(lace.bodyShare));
    assert.equal(lace.level, 'partial'); assert.equal(lace.figureWord, 'mantled');
    assert.equal(lace.tightness.arms, 'obscuring'); assert.equal(lace.build, 'thin', 'the shape is hidden: the coarse word');
    assert.equal(sil([DRESS, { id: 'm', garment: 'lace_mantle', material: 'gauze' }], SLIGHT).bodyShare, 0, 'the same mantle in gauze is sheer');
});

test('worked case: the full veil robe (burqa-style) conceals the body; with the eyes covered too it is full', () => {
    const r = sil([DRESS, { id: 'r', garment: 'full_veil_robe', color: 'black' }], SLIGHT);
    assert.ok(r.bodyShare >= 0.85, String(r.bodyShare));
    assert.equal(r.faceHidden, false, 'the core robe leaves the eyes open'); assert.equal(r.level, 'heavy');
    const f = sil([DRESS, { id: 'r', garment: 'full_veil_robe', color: 'black' }, { id: 'e', garment: 'domino_mask', color: 'black' }], SLIGHT);
    assert.equal(f.level, 'full'); assert.equal(f.figureLabel, 'a short, thin shrouded figure');
    assert.equal(f.age.mode, 'full', 'bare hands still show the age');
});

test('build_detail: in full under skin-tight, first clause under loose, dropped under obscuring; build plain vs coarse', () => {
    const app = { build: 'heavy', build_detail: 'raw-boned, broad through the shoulders; scarred knuckles' };
    assert.equal(blurClause(app.build_detail), 'raw-boned'); assert.equal(blurClause('quick. light'), 'quick'); assert.equal(blurClause(''), '');
    const bare = sil([], app);
    assert.equal(bare.shape, 'skin_tight'); assert.equal(bare.buildDetail, app.build_detail); assert.equal(bare.build, 'heavyset');
    const bs = sil([{ id: 'b', garment: 'bodysuit' }], app);
    assert.equal(bs.buildDetail, app.build_detail);
    const loose = sil([DRESS], app);
    assert.equal(loose.shape, 'loose'); assert.equal(loose.buildDetail, 'raw-boned'); assert.equal(loose.build, 'heavyset');
    const obs = sil([DRESS, CLOAK(false)], app);
    assert.equal(obs.shape, 'obscuring'); assert.equal(obs.buildDetail, ''); assert.equal(obs.build, 'bulky');
    assert.equal(sil([DRESS], { build: 'average' }).build, '');
    assert.equal(sil([DRESS, CLOAK()], { build: 'average' }).build, '');
    assert.equal(sil([DRESS], {}).build, '');
});

test('gait reads through everything; an obscuring item over the legs with its own gait replaces it', () => {
    const app = { gait: 'a quick, light step', size: 'medium', height: 69 };
    assert.equal(sil([DRESS, CLOAK()], app).gait, 'a quick, light step', 'a cloak with no gait of its own');
    assert.equal(sil([{ id: 'p', garment: 'full_plate' }], app).gait, 'moves with a clank of plate');
    const st = sil([DRESS, { id: 's', garment: 'stilt_robe' }], app);
    assert.equal(st.gait, 'sways on hidden stilts');
    assert.equal(st.shownHeight, 87, 'height_add raises the shown height'); assert.equal(st.height, 69);
    assert.equal(st.sizeWord, 'towering');
    assert.equal(sil([], {}).gait, '');
});

test('age reads from the face, scalp and hands: visible, only through translucency ("of uncertain age"), or hidden (dropped)', () => {
    const app = { age: 'late forties' };
    assert.deepEqual(sil([DRESS], app).age, { mode: 'full', text: 'late forties' });
    const lace = { id: 'l', text: 'lace shroud', covers: [...FACE, 'scalp', 'hand_l', 'hand_r', 'finger_l', 'finger_r'], layers: ['outer'], transparency: 'translucent', tightness: 'loose' };
    assert.deepEqual(sil([lace], app).age, { mode: 'hint', text: 'of uncertain age' });
    const opaque = { ...lace, transparency: 'opaque' };
    assert.deepEqual(sil([opaque], app).age, { mode: 'none', text: '' });
    const handsOut = { ...opaque, covers: [...FACE, 'scalp'] };
    assert.equal(sil([handsOut], app).age.mode, 'full', 'one visible hand is enough');
    assert.equal(sil([{ id: 'p', garment: 'full_plate' }], app).age.mode, 'none');
    assert.deepEqual(sil([lace], {}).age, { mode: 'hint', text: '' });
    // with no anatomy every zone reads as showing
    assert.equal(silhouetteOf({ appearance: app }, outfitView({ worn: [], appearance: app }, { catalog: CAT }), { catalog: CAT, data: D }).age.mode, 'full');
});

test('concealment edge cases: no anatomy conceals nothing, the face needs every face zone opaque, thresholds are inclusive', () => {
    const none = concealment({ items: [], an: null }, D);
    assert.deepEqual(none, { bodyShare: 0, faceHidden: false, level: 'none' });
    const half = sil([{ id: 'h', garment: 'half_mask' }, { id: 'e', garment: 'domino_mask' }], {});
    assert.equal(half.faceHidden, false, 'the forehead is bare');
    const fm = sil([{ id: 'm', garment: 'full_mask' }], {});
    assert.equal(fm.faceHidden, true); assert.equal(fm.level, 'partial');
    const sheerMask = sil([{ id: 'm', garment: 'full_mask', material: 'gauze' }], {});
    assert.equal(sheerMask.faceHidden, false); assert.equal(sheerMask.level, 'none');
    const lay = view([DRESS, VEIL, CLOAK()]).layout;
    const share = concealment(lay, D).bodyShare;
    assert.equal(concealment(lay, { ...D, concealment_thresholds: { heavy: 0.5, full: share } }).level, 'full');
    assert.equal(concealment(lay, { ...D, concealment_thresholds: { heavy: share, full: 0.99 } }).level, 'heavy');
    assert.equal(concealment(lay, { ...D, concealment_thresholds: { heavy: 0.99, full: 0.995 } }).level, 'partial');
    const down = view([DRESS, VEIL, CLOAK(false)]).layout;
    const s2 = concealment(down, D).bodyShare;
    assert.equal(concealment(down, { ...D, concealment_thresholds: { heavy: s2, full: s2 / 2 + 0.5 } }).level, 'heavy');
    assert.equal(concealment(down, { ...D, concealment_thresholds: { heavy: s2 + 0.001, full: 0.99 } }).level, 'partial');
    assert.equal(figureLabel('', '', 'cloaked', D), 'a cloaked figure');
    assert.equal(figureLabel('', '', '', D), 'a figure');
    assert.equal(figureLabel('towering', 'bulky', 'armoured', D), 'a towering, bulky armoured figure');
    assert.equal(figureLabel('', 'thin', 'armoured', D), 'a thin armoured figure');
    assert.equal(figureLabel('', '', 'enrobed', D), 'an enrobed figure');
    assert.equal(figureLabel('', 'unseen', 'x', D), 'an unseen x figure');
});

test('concealedLooks: full is silhouette only, heavy leads with the silhouette, none and partial keep the caller\'s line', () => {
    const s = sil([DRESS, VEIL, CLOAK()], { ...SLIGHT, gait: 'a quick, light step' });
    assert.equal(concealedLooks({ pronouns: 'she/her' }, s, { looks: 'copper braids', clothing: 'in a white veil', say, data: D }), 'a short, thin figure in a grey hooded cloak, a quick, light step');
    const d = sil([DRESS, VEIL, CLOAK(false)], { ...HEAVY, height: 76 });
    assert.equal(concealedLooks({ pronouns: 'she/her' }, d, { looks: 'copper braids', clothing: 'in a white veil', say, data: D }), 'a tall, bulky woman in a grey hooded cloak, copper braids, in a white veil');
    assert.equal(concealedLooks({ pronouns: 'he/him' }, d, { say, data: D }), 'a tall, bulky man in a grey hooded cloak');
    assert.equal(concealedLooks({}, d, { say, data: D }), 'a tall, bulky person in a grey hooded cloak');
    assert.equal(concealedLooks({ npcKind: 'Ogre', pronouns: 'he' }, d, { say, data: D }), 'a tall, bulky ogre in a grey hooded cloak');
    assert.equal(concealedLooks({ npcKind: 'humanoid', pronouns: 'he' }, d, { say, data: D }), 'a tall, bulky man in a grey hooded cloak');
    const plain = sil([DRESS, VEIL, CLOAK(false)], {});
    assert.equal(concealedLooks({ pronouns: 'they' }, plain, { say, data: D }), 'a person in a grey hooded cloak');
    const full0 = sil([{ id: 'p', garment: 'full_plate', color: 'black' }], { size: 'small' });
    assert.equal(concealedLooks({}, full0, { say, data: D }), 'a figure in a black ' + CAT.garments.full_plate.name + ', moves with a clank of plate');
    assert.equal(concealedLooks({}, null, { say, data: D }), null);
    assert.equal(concealedLooks({}, { ...s, level: 'partial' }, { say, data: D }), null);
    assert.equal(concealedLooks({}, { ...s, level: 'none' }, { say, data: D }), null);
});

// ------------------------------------------------------------------ through the narrator's people block
const person = (id, extra) => ({ id, name: id[0].toUpperCase() + id.slice(1), pronouns: 'she/her', kind: '', gist: '', ...extra });
const looksOf = (present, data) => { configureOutfit(() => data); return npcSlices(present, {}, {}).npcs_present; };

test('the people block: full concealment is silhouette-only (no hidden features, no age), heavy leads with the silhouette', () => {
    const appearance = { gist: 'a raw-boned woman in her late forties with copper braids', age: 'late forties', ...SLIGHT, gait: 'a quick, light step', features: { hair: 'copper braids' }, gistFrom: ['age', 'hair'] };
    const full = person('mira', { appearance, looks: appearance.gist, worn: [DRESS, VEIL, CLOAK()] });
    const out = looksOf([full], { catalog: CAT, anatomy: ANATOMY, silhouette: D });
    assert.match(out, /a short, thin figure in a grey hooded cloak, a quick, light step/);
    assert.doesNotMatch(out, /copper|forties|white veil/);
    const heavy = person('mira', { appearance, looks: appearance.gist, worn: [DRESS, VEIL, CLOAK(false)] });
    const h = looksOf([heavy], { catalog: CAT, anatomy: ANATOMY, silhouette: D });
    assert.match(h, /Looks: a short, thin woman in a grey hooded cloak, late forties, in a black peasant dress and a white veil\./);
    assert.doesNotMatch(h, /figure/);
});

test('the people block: age through translucency is "of uncertain age"; fully hidden it drops out; no table keeps the old line', () => {
    const appearance = { gist: 'late forties, copper braids', age: 'late forties', features: { hair: 'copper braids' }, gistFrom: ['age', 'hair'] };
    const lace = { id: 'l', text: 'lace shroud', covers: [...FACE, 'scalp', 'hand_l', 'hand_r', 'finger_l', 'finger_r'], layers: ['outer'], transparency: 'translucent', tightness: 'loose' };
    const p = person('nell', { appearance, looks: appearance.gist, worn: [DRESS, lace] });
    assert.match(looksOf([p], { catalog: CAT, anatomy: ANATOMY, silhouette: D }), /of uncertain age, copper braids/);
    const hid = person('nell', { appearance, looks: appearance.gist, worn: [DRESS, { ...lace, transparency: 'opaque' }] });
    const hidden = looksOf([hid], { catalog: CAT, anatomy: ANATOMY, silhouette: D });
    assert.doesNotMatch(hidden, /forties|uncertain|copper/); assert.match(hidden, /Looks: in a black peasant dress and a lace shroud\./);
    assert.match(looksOf([p], { catalog: CAT, anatomy: ANATOMY }), /late forties, copper braids/);
    const shown = person('nell', { appearance, looks: appearance.gist, worn: [DRESS] });
    assert.match(looksOf([shown], { catalog: CAT, anatomy: ANATOMY, silhouette: D }), /late forties, copper braids/);
    const pending = person('nell', { appearance, looks: appearance.gist, looksHow: 'pending', worn: [DRESS, lace] });
    assert.match(looksOf([pending], { catalog: CAT, anatomy: ANATOMY, silhouette: D }), /late forties, copper braids/);
    const noAge = person('nell', { appearance: { ...appearance, gistFrom: ['hair'] }, looks: appearance.gist, worn: [DRESS, lace] });
    assert.match(looksOf([noAge], { catalog: CAT, anatomy: ANATOMY, silhouette: D }), /late forties, copper braids/, 'age not in gistFrom: the authored gist stays');
});

test('the people block: an unconcealed person reads exactly the same with or without the silhouette table', () => {
    const hesk = JSON.parse(fs.readFileSync(path.join(ROOT, 'cast', 'hesk.json'), 'utf8'));
    const appearance = { ...hesk.appearance };
    const p = person('hesk', { appearance, looks: appearance.gist, worn: [{ id: 's', garment: 'chemise', color: 'white' }, DRESS, { id: 'c', garment: 'cloak', color: 'grey', toggled: ['hood'] }] });
    const a = looksOf([p], { catalog: CAT, anatomy: ANATOMY });
    const b = looksOf([p], { catalog: CAT, anatomy: ANATOMY, silhouette: D });
    assert.equal(b, a);
    assert.match(b, /Looks: heavy build, raw-boned, broad through the shoulders/);
});

// ------------------------------------------------------------------ edges the planted-bug sweep asked for
const inl = (id, covers, more = {}) => ({ id, text: id, covers, layers: ['outer'], tightness: 'loose', ...more });
test('checkSilhouette messages, exactly', () => {
    const probs = mut => { const d = structuredClone(D); mut(d); return checkSilhouette(d, ANATOMY); };
    assert.deepEqual(probs(d => { d.size_words = 'x'; }), ['"size_words" must be an object']);
    assert.deepEqual(probs(d => { d.height_defaults.sizes.fine = 0; }), ['"height_defaults.sizes.fine" must be inches above 0']);
    assert.deepEqual(probs(d => { d.height_defaults.sizes.fine = Infinity; }), ['"height_defaults.sizes.fine" must be inches above 0']);
    assert.deepEqual(probs(d => { d.height_defaults.sizes.fine = 1; }), []);
    assert.deepEqual(probs(d => { d.height_defaults = { kinds: {} }; }), ['"height_defaults.sizes" must give inches for every size']);
    assert.deepEqual(probs(d => { delete d.height_defaults; }), ['"height_defaults.sizes" must give inches for every size']);
    assert.deepEqual(probs(d => { delete d.height_defaults.kinds; }), []);
    assert.deepEqual(probs(d => { d.height_thresholds.short_below = 1; }), ['"height_thresholds.short_below" must be a fraction between 0 and 1']);
    assert.deepEqual(probs(d => { d.height_thresholds.towering_above = d.height_thresholds.tall_above; }), ['"height_thresholds.towering_above" must be above "tall_above"']);
    assert.deepEqual(probs(d => { delete d.concealment_thresholds.full; }), ['"concealment_thresholds.full" must be a fraction between 0 and 1']);
    assert.deepEqual(probs(d => { d.concealment_thresholds.full = d.concealment_thresholds.heavy; }), ['"concealment_thresholds.full" must be above "heavy"']);
    assert.deepEqual(probs(d => { d.face_zones = ['forehead', 3]; }), ['"face_zones" must be a list of zones']);
    assert.deepEqual(probs(d => { delete d.zone_groups; d.age_zones = ['scalp']; }), []);
    assert.deepEqual(probs(d => { d.age_zones = 'face'; }), ['"age_zones" must be a list of zones or zone groups']);
    assert.deepEqual(probs(d => { d.zone_weights.chest = -1; }), ['"zone_weights.chest" must be a number above 0']);
    assert.deepEqual(probs(d => { d.default_figure_word = '  '; }), ['"default_figure_word" must be text']);
    assert.deepEqual(probs(d => { d.words.figure = ' '; }), ['"words.figure" must be text']);
    const person = '"words.person" must map pronouns to a noun, with a "default"';
    assert.deepEqual(probs(d => { d.words.person.default = ' '; }), [person]);
    assert.deepEqual(probs(d => { d.words.person.she = 3; }), [person]);
});
test('size, height and kind edges', () => {
    assert.equal(shownSize('small'), 'small'); assert.equal(shownSize('small', 1.5), 'small');
    assert.equal(kindSize(' Ogre ', D), 'large'); assert.equal(typicalHeight('small', ' halfling ', D), 36);
    assert.equal(heightClass(1, 10, D), 'short'); assert.equal(heightClass(2, 1, D), 'towering');
    assert.equal(sil([], { size: 'small', height: 34 }, { npcKind: 'halfling' }).sizeWord, '');
    assert.equal(sil([], { size: 'small', height: 34 }, { kind: 'halfling' }).sizeWord, '');
    assert.equal(sil([], { size: 'small', height: 34 }).sizeWord, 'short');
    assert.equal(sil([], { height: 0 }).height, null); assert.equal(sil([], { height: 1 }).height, 1); assert.equal(sil([], { height: '74' }).height, null);
    assert.equal(sil([], { build_detail: '  wiry  ' }).buildDetail, 'wiry');
    assert.equal(blurClause('  raw-boned , broad'), 'raw-boned');
    assert.equal(sil([], { gait: ' quick ' }).gait, 'quick');
    assert.equal(sil([], { age: '  ' }).age.text, '');
});
test('region tightness stops at exactly half, and not before', () => {
    const t = worn => regionTightness(view(worn).layout, D.region_zones.torso);
    // 3 skin-tight + 2 loose + 2 bare + 1 skin-tight: the loose item is needed to reach half
    assert.equal(t([inl('a', ['upper_chest', 'chest', 'breasts'], { tightness: 'skin_tight' }), inl('b', ['nipples', 'abdomen']), inl('c', ['lower_back'], { tightness: 'skin_tight' })]), 'loose');
    // 4 skin-tight already hold half: the loose item after it does not count
    assert.equal(t([inl('a', ['upper_chest', 'chest', 'breasts', 'nipples'], { tightness: 'skin_tight' }), inl('b', ['abdomen', 'upper_back'])]), 'skin_tight');
});
test('concealment weighs only the zones the table weighs, and a one-zone face works', () => {
    const lay = view([inl('o', ['chest'], { tightness: 'obscuring' })]).layout;
    assert.equal(concealment(lay, { ...D, zone_weights: { chest: 0.5, scalp: 0.5 } }).bodyShare, 0.5);
    assert.equal(concealment(view([{ id: 'h', garment: 'half_mask' }]).layout, { ...D, face_zones: ['nose'] }).faceHidden, true);
});
test('gait and figure: the outermost item wins, then the one covering more, then the newer', () => {
    const legs = ['upper_thigh_l', 'upper_thigh_r'];
    const g = (worn, app = { gait: 'walks' }) => sil(worn, app).gait;
    assert.equal(g([inl('b', legs, { tightness: 'obscuring', gait: 'B' }), inl('a', legs, { tightness: 'obscuring', gait: 'A', layers: ['drape'] })]), 'A');
    assert.equal(g([inl('a', legs, { tightness: 'obscuring', gait: 'A', layers: ['drape'] }), inl('b', legs, { tightness: 'obscuring', gait: 'B' })]), 'A');
    assert.equal(g([inl('a', legs, { tightness: 'obscuring', gait: 'A' }), inl('b', [...legs, 'knee_l', 'knee_r'], { tightness: 'obscuring', gait: 'B' })]), 'B');
    assert.equal(g([inl('b', [...legs, 'knee_l', 'knee_r'], { tightness: 'obscuring', gait: 'B' }), inl('a', legs, { tightness: 'obscuring', gait: 'A' })]), 'B');
    assert.equal(g([inl('a', legs, { tightness: 'obscuring', gait: 'A' }), inl('b', legs, { tightness: 'obscuring', gait: 'B' })]), 'B');
    assert.equal(g([inl('a', legs, { tightness: 'obscuring', gait: '  ' })]), 'walks');
    assert.equal(g([inl('a', legs, { tightness: 'obscuring', gait: ' stomps ' })]), 'stomps');
    const f = worn => sil(worn).figureWord;
    assert.equal(f([inl('b', legs, { tightness: 'obscuring', figure: 'B' }), inl('a', legs, { tightness: 'obscuring', figure: 'A', layers: ['drape'] })]), 'A');
    assert.equal(f([inl('a', legs, { tightness: 'obscuring', figure: 'A', layers: ['drape'] }), inl('b', legs, { tightness: 'obscuring', figure: 'B' })]), 'A');
    assert.equal(f([inl('a', legs, { tightness: 'obscuring', figure: 'A' }), inl('b', [...legs, 'knee_l'], { tightness: 'obscuring', figure: 'B' })]), 'B');
    assert.equal(f([inl('b', [...legs, 'knee_l'], { tightness: 'obscuring', figure: 'B' }), inl('a', legs, { tightness: 'obscuring', figure: 'A' })]), 'B');
    assert.equal(f([inl('a', legs, { tightness: 'obscuring', figure: 'A' }), inl('b', legs, { tightness: 'obscuring', figure: 'B' })]), 'B');
    assert.equal(f([inl('a', legs, { tightness: 'obscuring', figure: ' ' })]), 'covered');
    assert.equal(f([inl('a', legs, { tightness: 'obscuring', figure: ' robed ' })]), 'robed');
});
test('age: a bare face shows the age even with translucent gloves; Looks nouns read trimmed pronouns and kinds', () => {
    assert.equal(sil([inl('g', ['hand_l', 'hand_r', 'finger_l', 'finger_r'], { transparency: 'translucent' })], { age: 'old' }).age.mode, 'full');
    const d = sil([DRESS, VEIL, CLOAK(false)], { ...HEAVY, height: 76 });
    assert.equal(concealedLooks({ pronouns: ' He/him' }, d, { say, data: D }), 'a tall, bulky man in a grey hooded cloak');
    assert.equal(concealedLooks({ npcKind: ' human ', pronouns: 'she' }, d, { say, data: D }), 'a tall, bulky woman in a grey hooded cloak');
});

test('checkSilhouette: a bad zone in a group is named with its group', () => {
    const d = structuredClone(D); d.zone_groups.hands_all = ['hand_l', 'paw'];
    assert.deepEqual(checkSilhouette(d, ANATOMY), ['"zone_groups.hands_all" has unknown zones paw', '"age_zones" has unknown zones paw']);
});

test('parseHeight edges: one inch is a height, padding is ignored', () => {
    assert.equal(parseHeight(1), 1); assert.equal(parseHeight('1'), 1); assert.equal(parseHeight('0\'1"'), 1); assert.equal(parseHeight(' 74 '), 74);
});
test('dressView: the cached view follows every silhouette field, the table and the catalog', async () => {
    const { dressView } = await import('../../extension/npc.mjs');
    configureOutfit(() => ({ catalog: CAT, anatomy: ANATOMY, silhouette: D }));
    const base = person('ivy', { appearance: { size: 'medium', height: 69, build: 'heavy', build_detail: 'broad', gait: 'walks', age: 'old' }, worn: [DRESS, CLOAK()] });
    const s0 = dressView(base).silhouette;
    assert.equal(s0.figureWord, 'cloaked');
    const vary = (patch, read) => { const a = read(dressView(base).silhouette); const b = read(dressView({ ...base, ...patch(base) }).silhouette); assert.notDeepEqual(a, b, JSON.stringify(patch(base))); };
    vary(p => ({ npcKind: 'halfling', appearance: { ...p.appearance, size: undefined } }), s => s.shownSize);
    vary(p => ({ appearance: { ...p.appearance, size: 'large' } }), s => s.shownSize);
    vary(p => ({ appearance: { ...p.appearance, height: 80 } }), s => s.shownHeight);
    vary(p => ({ appearance: { ...p.appearance, build: 'slight' } }), s => s.build);
    vary(p => ({ appearance: { ...p.appearance, gait: 'runs' } }), s => s.gait);
    vary(p => ({ appearance: { ...p.appearance, age: 'young' } }), s => s.age);
    vary(p => ({ worn: [DRESS] }), s => s.buildDetail);
    const bare = person('ivy', { appearance: { build_detail: 'broad' }, worn: [] });
    assert.equal(dressView(bare).silhouette.buildDetail, 'broad');
    assert.equal(dressView({ ...bare, appearance: { build_detail: 'lean' } }).silhouette.buildDetail, 'lean');
    configureOutfit(() => ({ catalog: CAT, anatomy: ANATOMY }));
    assert.equal(dressView(base).silhouette, undefined, 'no table, no silhouette');
    configureOutfit(() => ({ catalog: BASE, anatomy: ANATOMY, silhouette: D }));
    assert.equal(dressView(base).silhouette.figureItem, null, 'another catalog: the fixture cloak is unknown there');
});
test('the people block: a visible age keeps the authored gist; a blank age gates nothing', () => {
    const appearance = { gist: 'in her late forties, with copper braids', age: 'late forties', features: { hair: 'copper braids' }, gistFrom: ['age', 'hair'] };
    const seen = person('nell', { appearance, looks: appearance.gist, worn: [DRESS] });
    assert.match(looksOf([seen], { catalog: CAT, anatomy: ANATOMY, silhouette: D }), /Looks: in her late forties, with copper braids, in a black peasant dress/);
    const lace = { id: 'l', text: 'lace shroud', covers: [...FACE, 'hand_l', 'hand_r', 'finger_l', 'finger_r'], layers: ['outer'], transparency: 'opaque', tightness: 'loose' };
    const blank = person('nell', { appearance: { ...appearance, age: '  ', gistFrom: ['age'] }, looks: appearance.gist, worn: [DRESS, { ...lace, covers: [...lace.covers, 'scalp'] }] });
    assert.match(looksOf([blank], { catalog: CAT, anatomy: ANATOMY, silhouette: D }), /Looks: in her late forties, with copper braids,/);
});
