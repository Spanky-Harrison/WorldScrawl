import './useprompts.mjs';
// LD-7 M3a slice 2: worn items against the garment catalog and what anyone can see (plugin/shared/outfit.mjs), pure and
// through the real narrator block (applyFacts with the served Riverton: catalog_packs ["core"]) and the real tracker
// handler (applyTrackerResult -> card -> decideNpc). Hesk's anchor tattoo sits on her chest under the dress.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as H from './ld20-harness.mjs';
import { ANATOMY } from '../../plugin/anatomy.mjs';
import { loadCatalog } from '../../plugin/catalog.mjs';
import { RIVERTON } from './helpers.mjs';
import { clothingPhrase, glossaryEntries, layoutOutfit, lookZones, marksText, outfitView, stackAt, wearingText, zonesFor } from '../../plugin/shared/outfit.mjs';
const { render: P } = await import('../../extension/shared.mjs');
const { dressView, npcSlices } = await import('../../extension/npc.mjs');

const CAT = loadCatalog(RIVERTON).data;
const say = (id, vars) => P(id, vars);
const lay = worn => layoutOutfit(worn, { catalog: CAT, anatomy: ANATOMY });
const see = (worn, appearance = {}, carried = []) => outfitView({ worn, appearance, carried }, { catalog: CAT, anatomy: ANATOMY });
const top = (worn, zone) => stackAt(lay(worn), zone).map(it => it.id);
const ANCHOR = { id: 'anchor', at: ['chest'], text: 'a faded anchor tattoo over her heart' };
const marks = (v, lookAt = []) => marksText(v, { catalog: CAT, say, lookZones: lookAt });
const wearing = v => wearingText(v, { catalog: CAT, say });

const narrate = async (c, said = '') => {
    if (said) c.chat.push({ is_user: true, mes: said, swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_intent_checked: true } });
    await H.scene.applyFacts();
};
const block = h => Object.values(h.blocks).join('\n');
const outfitCard = async (c, i, item) => {
    await H.track(i, { id: 'hesk', action: 'outfit', ...item });
    const o = H.ownerOn(c, i);
    if (!o) throw new Error(`no card for ${JSON.stringify(item)}: ${JSON.stringify(c.chat[i].extra.worldscrawl_calls ?? null)}`);
    return o;
};
const outfitKept = async (c, i, item) => {
    const o = await outfitCard(c, i, item);
    const r = H.scene.decideNpc(c.chat, o.identity, o.decisionRev, 'approve', { token: o.candidate.token, elapsed: H.elapsedAt(c, i) });
    if (!r.ok) throw new Error(`approve failed: ${JSON.stringify(r)}`);
    return o;
};

// ---- Hesk, through the narrator block
test("Hesk's anchor tattoo under the opaque dress never reaches the narrator, not even when she is looked at and talked to", async () => {
    const h = H.inn();
    await narrate(h.c, '[look] at the landlady');
    const text = block(h);
    assert.match(text, /Looks: big woman, copper braids, in a black peasant dress and a brown apron\./);
    assert.match(text, /Marks: a thin white scar through her left eyebrow\./);
    assert.match(text, /Wearing: brown leather apron, stained; leather belt at her waist; black wool peasant dress, sleeves rolled to the elbow; a ring of iron keys hanging from her belt/);
    assert.doesNotMatch(text, /anchor/);
    assert.doesNotMatch(text, /chemise/, 'the chemise is fully under the dress');
    await narrate(h.c, 'I ask her about the anchor on her chest.');
    assert.doesNotMatch(block(h), /anchor tattoo/);
});

test('a torn dress (uncovers "her bust") lays the tattoo bare: the change goes through the outfit action and its card, and the tattoo is fed', async () => {
    const h = H.inn();
    const o = await outfitKept(h.c, 1, { op: 'change', item: 'dress', text: 'torn open', uncovers: 'her bust' });
    assert.equal(o.committed.target, 'outfit.worn.dress');
    assert.deepEqual(o.committed.text, { text: 'torn open', bare: ['chest', 'breasts', 'nipples'] });
    const dress = H.view(h.c).worn.find(x => x.id === 'dress');
    assert.deepEqual(dress.mods, ['torn open']);
    assert.deepEqual(dress.bare, ['forearm_l', 'forearm_r', 'chest', 'breasts', 'nipples']);
    await narrate(h.c, '[look] at the landlady');
    const text = block(h);
    assert.match(text, /Marks: a thin white scar through her left eyebrow; a faded anchor tattoo over her heart\./);
    assert.match(text, /black wool peasant dress, sleeves rolled to the elbow \(now torn open\)/);
    assert.match(row(h), /now torn open; bare: forearm_l, forearm_r, chest, breasts, nipples/, 'the Cast row writes the item state');
});
const row = h => H.row(h.c, h.c.chat.length - 1, 'Worn')?.value ?? '';

// ---- the transparency walk (pure)
test('lace over the anchor: a hint and where, "through the lace"; the full text only on a look at her chest', () => {
    const v = see([{ id: 'dress', garment: 'peasant_dress', color: 'black', material: 'lace' }], { marks: [ANCHOR] });
    assert.equal(v.marks[0].mode, 'hint');
    assert.equal(marks(v), 'a mark at the bust, seen through the lace');
    assert.deepEqual(lookZones('[look] at her chest', CAT), ['chest', 'breasts', 'nipples']);
    assert.equal(marks(v, lookZones('[look] at her chest', CAT)), 'a faded anchor tattoo over her heart, seen through the lace');
    assert.equal(marks(v, lookZones('[look] at her face', CAT)), 'a mark at the bust, seen through the lace', 'a look elsewhere does not lift it');
});
test('sheer gauze: the tattoo in full; what is under a sheer item reads "under sheer gauze"', () => {
    const v = see([{ id: 'shift', garment: 'chemise', color: 'white' }, { id: 'dress', garment: 'peasant_dress', color: 'grey', material: 'gauze' }], { marks: [ANCHOR] });
    assert.equal(v.marks[0].mode, 'full');
    assert.equal(marks(v), 'a faded anchor tattoo over her heart');
    assert.match(wearing(v), /grey gauze peasant dress; white chemise, under sheer gauze/);
});
// What sits wholly under the cloak (an inline garment: covers + layers, no catalog id) shows only as a colour or an outline.
const UNDER = { id: 'vest', text: 'quilted vest', color: 'black', covers: ['upper_back', 'mid_back', 'lower_back'], layers: ['inner'] };
test('a translucent obscuring cloak (star cloth): only the colour of what is under it, no marks, and its glossary line once', () => {
    const v = see([UNDER, { id: 'cloak', garment: 'cloak', color: 'silver', material: 'star_cloth' }], { marks: [{ id: 'back-scar', at: ['upper_back'], text: 'an old lash scar' }] });
    assert.equal(v.marks[0].mode, 'none', 'obscuring blocks marks');
    assert.equal(marks(v), '');
    assert.equal(wearing(v), 'silver star cloth cloak; a black colour under the star cloth');
    assert.deepEqual(glossaryEntries([v, v], CAT), ['Star cloth: silvery fabric woven from fallen-star thread; faintly glows']);
});
test('an obscuring cloak blocks a mark on bare skin under it, translucent or sheer; a loose translucent one only hints', () => {
    const back = [{ id: 'scar', at: ['upper_back'], text: 'an old lash scar' }];
    for (const material of ['star_cloth', 'gauze']) assert.equal(see([{ id: 'cloak', garment: 'cloak', material }], { marks: back }).marks[0].mode, 'none', material);
    assert.equal(see([{ id: 'cloak', garment: 'cloak', material: 'gauze', tightness: 'loose' }], { marks: back }).marks[0].mode, 'full', 'a loose sheer cloak shows what is under it');
});
test('a sheer obscuring cloak: only the outline of what is under it; an opaque one hides it', () => {
    assert.equal(wearing(see([UNDER, { id: 'cloak', garment: 'cloak', material: 'gauze' }])), 'gauze cloak; the outline of a black quilted vest under the gauze');
    assert.equal(wearing(see([UNDER, { id: 'cloak', garment: 'cloak', material: 'wool' }])), 'wool cloak');
});

// ---- layers and stacking
test('T-shirt auto-picks skin alone, inner over a chemise; the armour vest occupies middle and outer and clashes with a dress', () => {
    assert.deepEqual(lay([{ id: 't', garment: 'tshirt' }]).items[0].layers, ['skin']);
    assert.deepEqual(lay([{ id: 's', garment: 'chemise' }, { id: 't', garment: 'tshirt' }]).items[1].layers, ['inner']);
    const v = lay([{ id: 'v', garment: 'armor_vest' }]);
    assert.deepEqual(v.items[0].layers, ['middle', 'outer']);
    const c = lay([{ id: 'd', garment: 'peasant_dress' }, { id: 'v', garment: 'armor_vest' }]).clashes;
    assert.equal(c.length, 1); assert.equal(c[0].layer, 'middle'); assert.equal(c[0].strict, false);
});
test('a tabard and a cloak on the drape layer: the one covering more is on top; newer wins a tie; `above` overrides', () => {
    const tabard = { id: 'tabard', garment: 'tabard' }, cloak = { id: 'cloak', garment: 'cloak' };
    assert.deepEqual(top([tabard, cloak], 'upper_back'), ['cloak', 'tabard'], 'cloak (10 zones) over tabard (7)');
    assert.deepEqual(top([cloak, tabard], 'upper_back'), ['cloak', 'tabard'], 'whatever the order');
    assert.deepEqual(top([cloak, { ...tabard, above: 'cloak' }], 'upper_back'), ['tabard', 'cloak'], 'above moves it up within the layer');
    const a = { id: 'a', garment: 'tabard' }, b = { id: 'b', garment: 'tabard' };
    assert.deepEqual(top([a, b], 'abdomen'), ['b', 'a'], 'same coverage: the newer one on top');
});
test('the hood toggle over a veil: hood up counts its zones (on top at the hair); hood down leaves the veil on top', () => {
    const veil = { id: 'veil', garment: 'veil', color: 'white' };
    assert.deepEqual(top([veil, { id: 'cloak', garment: 'cloak' }], 'scalp'), ['veil']);
    assert.deepEqual(top([veil, { id: 'cloak', garment: 'cloak', toggled: ['hood'] }], 'scalp'), ['cloak', 'veil']);
    const v = see([{ id: 'cloak', garment: 'cloak', toggled: ['hood'] }], { features: { hair: 'copper braids', eyes: 'grey' } });
    assert.equal(v.features.hair.visible, false); assert.equal(v.features.eyes.visible, true);
});
test('an under layer that shows only at a few places reads "showing at" those parts (in body words, never zone ids)', () => {
    const v = see([{ id: 'shift', garment: 'chemise', color: 'white' }, { id: 'dress', garment: 'peasant_dress', color: 'black', bare: ['shoulder_l', 'shoulder_r'] }]);
    assert.equal(wearing(v), 'black peasant dress; white chemise, showing at the shoulders');
    assert.equal(see([{ id: 'shift', garment: 'chemise' }]).items[0].showingAt.length, 0, 'not when it is all on show');
});
test('keys on the belt hide with the belt under a tabard; with the belt gone they are plain carried', () => {
    const keys = [{ id: 'keys', text: 'a ring of iron keys', on: 'belt', where: 'hanging from her belt' }];
    const worn = [{ id: 'dress', garment: 'peasant_dress' }, { id: 'belt', garment: 'belt', layer: 'outer' }];
    const open = see(worn, {}, keys);
    assert.equal(open.carried[0].visible, true);
    const under = see([...worn, { id: 'tabard', garment: 'tabard' }], {}, keys);
    assert.equal(under.items.find(x => x.item.id === 'belt').visible, false);
    assert.equal(under.carried[0].visible, false);
    assert.doesNotMatch(wearing(under), /keys|belt/);
    const gone = see([worn[0]], {}, keys);
    assert.equal(gone.carried[0].visible, true); assert.equal(gone.carried[0].detached, true);
    assert.equal(wearing(gone), 'peasant dress; a ring of iron keys', 'no "hanging from her belt" once the belt is off');
});
test('an eyepatch hides one side only; sandals leave the toes bare, boots do not', () => {
    const v = see([{ id: 'patch', garment: 'eyepatch' }], { features: { eyes: 'grey' }, marks: [{ id: 'l', at: ['eye_l'], text: 'a scar by the left eye' }, { id: 'r', at: ['eye_r'], text: 'a scar by the right eye' }] });
    assert.equal(v.features.eyes.visible, true);
    assert.deepEqual(v.marks.map(m => m.mode), ['full', 'none']);
    const toe = { id: 'ring', at: ['toe_l'], text: 'a toe ring' };
    assert.equal(see([{ id: 's', garment: 'sandals' }], { marks: [toe] }).marks[0].mode, 'full');
    assert.equal(see([{ id: 'b', garment: 'boots' }], { marks: [toe] }).marks[0].mode, 'none');
});

// ---- marks without `at`, the word table, the T1 phrase
test('a mark with no `at`: its `where` goes through the word table; nothing resolves -> hidden under any opaque torso or leg layer', () => {
    const dress = [{ id: 'dress', garment: 'peasant_dress' }];
    assert.equal(see([{ id: 's', garment: 'chemise' }], { marks: [{ id: 'm', where: 'on her left forearm', text: 'a burn' }] }).marks[0].mode, 'full', 'the chemise leaves the forearms bare');
    assert.equal(see(dress, { marks: [{ id: 'm', where: 'on her left forearm', text: 'a burn' }] }).marks[0].mode, 'none', 'the dress sleeves cover them');
    assert.deepEqual(see([], { marks: [{ id: 'm', where: 'on her left forearm', text: 'a burn' }] }).marks[0].zones, ['forearm_l']);
    assert.equal(see(dress, { marks: [{ id: 'm', where: 'over her heart', text: 'a tattoo' }] }).marks[0].mode, 'none');
    assert.equal(see(dress, { marks: [{ id: 'm', where: 'somewhere odd', text: 'a birthmark' }] }).marks[0].mode, 'none', 'unresolved: covered by the opaque dress');
    assert.equal(see([{ id: 'p', garment: 'eyepatch' }], { marks: [{ id: 'm', where: 'somewhere odd', text: 'a birthmark' }] }).marks[0].mode, 'full', 'nothing opaque on torso or legs');
});
test('the word table: a side word picks that side ("left forearm" -> forearm_l), none means both; longest phrase first', () => {
    assert.deepEqual(zonesFor('torn at her left forearm', CAT.words).zones, ['forearm_l']);
    assert.deepEqual(zonesFor('torn at the right knee', CAT.words).zones, ['knee_r']);
    assert.deepEqual(zonesFor('both forearms', CAT.words).zones, ['forearm_l', 'forearm_r']);
    assert.deepEqual(zonesFor('the small of the back', CAT.words).zones, ['lower_back']);
    assert.equal(zonesFor('somewhere odd', CAT.words).unmapped, true);
});
test('T1: the outermost item per area with colour, no material, at most three; nothing when no catalog', () => {
    const v = see([{ id: 's', garment: 'chemise', color: 'white' }, { id: 'd', garment: 'peasant_dress', color: 'black', material: 'wool' }, { id: 'b', garment: 'boots', color: 'brown' }, { id: 'v', garment: 'veil', color: 'white' }]);
    assert.equal(clothingPhrase(v, say), 'in a black peasant dress, brown boots and a white veil', 'more coverage first');
    const none = outfitView({ worn: [{ id: 'd', garment: 'peasant_dress' }] }, { catalog: null, anatomy: null });
    assert.equal(clothingPhrase(none, say), '');
});

// ---- the visibility half of stale-gist, through the narrator
test('a hood over her hair: the Looks line drops the hair clause (built from what still shows), and Features leaves the hair out', async () => {
    const h = H.inn();
    await outfitKept(h.c, 1, { op: 'add', item: 'black wool cloak' });
    h.c.chat.push({ is_user: false, mes: 'Hesk pulls her hood up.', swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: 'hood' } });
    const o = await outfitKept(h.c, 2, { op: 'toggle', item: 'cloak', toggle: 'hood' });
    assert.deepEqual(o.committed.text, { text: '', toggle: { hood: true } });
    const p = H.view(h.c);
    assert.deepEqual(p.worn.find(x => x.id === 'cloak').toggled, ['hood']);
    const v = dressView(p);
    assert.equal(v.features.hair.visible, false);
    await narrate(h.c, '[look] at the landlady');
    const text = block(h);
    assert.doesNotMatch(text, /copper braids/, 'neither the gist clause nor the feature');
    assert.match(text, /Looks: heavy build, raw-boned[^\n]*a black cloak/);
    assert.match(text, /Wearing: black wool cloak \(now hood up\);/);
});

test('a world with no catalog packs: items are plain words as written, no clothing on the Looks line', async () => {
    H.boot(); // no catalog in the remembered world
    const p = { id: 'x', name: 'X', looks: 'a tall man', worn: [{ id: 'd', garment: 'peasant_dress', color: 'black' }], appearance: {} };
    const out = npcSlices([p], { id: 'x', depth: 'talk' }, { tiers: { x: { tier: 'engaged' } } }).npcs_present;
    assert.match(out, /Looks: a tall man\. Wearing: black peasant_dress|Looks: a tall man\. Wearing: black peasant dress/);
    assert.equal(dressView(p), null);
});
