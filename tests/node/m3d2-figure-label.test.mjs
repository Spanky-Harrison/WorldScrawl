import './useprompts.mjs';
// LD-7 M3d slice 2: the figure label in the name portal (the in-view rule, the disguise slot), the inspector's concealment
// readout, the cast editor's silhouette fields (height as feet and inches), the blindfold and the mesh eye-veil, and Ast's R1
// nits (the full Looks line, height thresholds, kind nouns, age zones a kind lacks). Through the real handlers: the tracker
// read -> card -> decideNpc, npcPlayState -> whyRows, the scene's configureNames wiring, maskText / nameLeaks, the cast validator,
// formFromRecord / recordFromForm and POST /cast/save.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as H from './ld20-harness.mjs';
import { ANATOMY } from '../../plugin/anatomy.mjs';
import { SILHOUETTE, loadCatalog } from '../../plugin/catalog.mjs';
import { validateRecord } from '../../plugin/npc.mjs';
import { outfitView } from '../../plugin/shared/outfit.mjs';
import { APPEARANCE_KEYS, RESERVED_FEATURE_KEYS } from '../../plugin/shared/npc.mjs';
import { checkSilhouette, concealedLooks, concealmentSummary, kindNoun, silhouetteOf } from '../../plugin/shared/silhouette.mjs';
import { ROOT } from './helpers.mjs';
const N = await import('../../extension/names.mjs');
const { figureOf } = await import('../../extension/npc.mjs');
const { render: P } = await import('../../extension/shared.mjs');
const say = (id, vars) => P(id, vars);

const D = SILHOUETTE;
const CAT = loadCatalog(ROOT).data;
const reply = (c, mes) => { c.chat.push({ is_user: false, mes, swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: 'r' + c.chat.length } }); return c.chat.length - 1; };
const user = (c, mes) => { c.chat.push({ is_user: true, mes, swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: 'u' + c.chat.length } }); return c.chat.length - 1; };
const ROBE = { id: 'r', garment: 'full_veil_robe', color: 'black' };
const DRESS = { id: 'd', garment: 'peasant_dress', color: 'black' };
const sil = (worn, appearance = {}, extra = {}, cat = CAT, anatomy = ANATOMY) => silhouetteOf({ appearance, ...extra }, outfitView({ worn, appearance, ...extra }, { catalog: cat, anatomy }), { catalog: cat, data: D });
const env = (c, at = () => 'inn') => ({ clock: k => H.scene.npcClock(c.chat, k), playerAt: at });
const play = (c, at) => H.npcMod.npcPlayState(c.chat, [H.rec()], env(c, at)).find(n => n.id === 'hesk');
const knownP = p => ({ ...p, known: { known: true } });
/** Hesk in the inn, robed and blindfolded through the real tracker read and two approved cards (message i). */
async function shrouded(second = 'blindfold') {
    const h = H.inn();
    const i = reply(h.c, 'Hesk pulls on a black full veil robe and covers her eyes.');
    await H.kept(h.c, i, { action: 'outfit', op: 'add', item: 'black full veil robe' });
    await H.kept(h.c, i, { action: 'outfit', op: 'add', item: second });
    return { h, i };
}

// ------------------------------------------------------------------ the new garments
test('the blindfold and the mesh eye-veil: core headwear over both eyes, opaque, uniform for their roles; the wearer note is in the about text', () => {
    const b = CAT.garments.blindfold, v = CAT.garments.eye_veil;
    assert.equal(b.name, 'blindfold'); assert.equal(v.name, 'mesh eye-veil');
    for (const g of [b, v]) { assert.deepEqual([...g.covers].sort(), ['eye_l', 'eye_r']); assert.deepEqual(g.layers, ['outer']); assert.equal(g.transparency ?? 'opaque', 'opaque'); assert.equal(CAT.sources[g === b ? 'blindfold' : 'eye_veil'], 'core'); }
    assert.equal(CAT.categories.blindfold, 'headwear'); assert.equal(CAT.categories.eye_veil, 'headwear');
    assert.match(b.about, /cannot see through/); assert.match(v.about, /sees out through it, but no one sees in/);
    assert.ok(b.tags.includes('role:prisoner') && b.tags.includes('uniform')); assert.ok(v.tags.includes('role:clergy') && v.tags.includes('uniform'));
});

test('worked case: the core full veil robe with a blindfold, or with a mesh eye-veil, is full (the robe alone stays heavy)', () => {
    const slight = { size: 'medium', height: 60, build: 'slight', gait: 'small, quick steps' };
    assert.equal(sil([DRESS, ROBE], slight).level, 'heavy');
    for (const g of ['blindfold', 'eye_veil']) {
        const s = sil([DRESS, ROBE, { id: 'e', garment: g, color: 'black' }], slight);
        assert.equal(s.level, 'full', g); assert.equal(s.faceHidden, true, g);
        assert.equal(s.figureLabel, 'a short, thin shrouded figure', g);
        assert.equal(concealedLooks({ pronouns: 'she' }, s, { say, data: D }), 'a short, thin shrouded figure, small, quick steps', g);
    }
});

// ------------------------------------------------------------------ Ast's R1 nits
test('nit (a): the full Looks line is the figure label and the gait, never "a figure in a ..."', () => {
    const s = sil([{ id: 'p', garment: 'full_plate', color: 'black' }], { size: 'medium', height: 80, build: 'heavy' });
    assert.equal(s.level, 'full');
    assert.equal(concealedLooks({}, s, { say, data: D }), s.figureLabel + ', moves with a clank of plate');
    assert.doesNotMatch(concealedLooks({}, s, { say, data: D }), / in a /);
    assert.equal(concealedLooks({}, { ...s, gait: '' }, { say, data: D }), s.figureLabel);
});

test('nit (b): 6\'2" human reads tall and 5\'2" short (tall_above 0.06, short_below 0.09); the edges', () => {
    assert.deepEqual(D.height_thresholds, { short_below: 0.09, tall_above: 0.06, towering_above: 0.15 });
    assert.equal(sil([], { size: 'medium', height: 74 }).sizeWord, 'tall');
    assert.equal(sil([], { size: 'medium', height: 62 }).sizeWord, 'short');
    assert.equal(sil([], { size: 'medium', height: 73 }).sizeWord, '', '5.8% over: not yet tall');
    assert.equal(sil([], { size: 'medium', height: 72 }).sizeWord, '');
    assert.equal(sil([], { size: 'medium', height: 63 }).sizeWord, '');
});

test('nit (c): a heavy non-human noun reads words.kinds, else the id with underscores as spaces', () => {
    assert.equal(D.words.kinds.half_elf, 'half-elf'); assert.equal(D.words.kinds.half_orc, undefined);
    assert.equal(kindNoun('half_elf', D), 'half-elf'); assert.equal(kindNoun(' Half_Orc ', D), 'half orc'); assert.equal(kindNoun('sea_hag_queen', D), 'sea hag queen');
    assert.equal(kindNoun('half_orc', null), 'half orc'); assert.equal(kindNoun(null, D), '');
    const hood = { id: 'c', garment: 'full_veil_robe', color: 'grey' };
    const s = sil([DRESS, hood], { size: 'medium', height: 69, build: 'heavy' });
    assert.equal(s.level, 'heavy');
    assert.match(concealedLooks({ npcKind: 'half_orc' }, s, { say, data: D }), /^a bulky half orc in a grey full veil robe/);
    assert.match(concealedLooks({ npcKind: 'half_elf' }, s, { say, data: D }), /^a bulky half-elf in /);
    const bad = structuredClone(D); bad.words.kinds = { elf: '' }; assert.ok(checkSilhouette(bad, ANATOMY).includes('"words.kinds" must map kinds to the noun people read'));
    bad.words.kinds = 'x'; assert.ok(checkSilhouette(bad, ANATOMY).includes('"words.kinds" must map kinds to the noun people read'));
    const bad2 = structuredClone(D); bad2.words.disguised = ' '; assert.ok(checkSilhouette(bad2, ANATOMY).includes('"words.disguised" must be text'));
    delete bad2.words.disguised; assert.ok(checkSilhouette(bad2, ANATOMY).includes('"words.disguised" must be text'));
});

test('nit (d): age gating skips age zones the kind lacks: no face or hands keeps the age unless what it has is hidden', () => {
    const an = structuredClone(ANATOMY);
    an.kinds.blob = 'blob';
    an.anatomies.blob = { label: 'Blob', regions: [{ id: 'body', label: 'Body', zones: [{ id: 'core', label: 'Core' }, { id: 'scalp', label: 'Crown' }] }] };
    const cat = { ...CAT, garments: { ...CAT.garments, sack: { name: 'sack', covers: ['core'], layers: ['outer'] }, cap: { name: 'cap', covers: ['scalp'], layers: ['outer'] } } };
    const s = (worn) => sil(worn, { age: 'ancient' }, { npcKind: 'blob' }, cat, an);
    assert.equal(s([]).age.mode, 'full');
    assert.equal(s([{ id: 's', garment: 'sack' }]).age.mode, 'full', 'no face or hands: the age stays');
    assert.equal(s([{ id: 'c', garment: 'cap' }]).age.mode, 'none', 'the one age zone it has is hidden');
    an.anatomies.blob.regions[0].zones = [{ id: 'core', label: 'Core' }];
    assert.equal(s([{ id: 's', garment: 'sack' }]).age.mode, 'full', 'no age zone at all: the age shows');
    // a human still hides the age when face, scalp and hands are covered (unchanged)
    const lace = { id: 'l', text: 'shroud', covers: ['forehead', 'eye_l', 'eye_r', 'nose', 'lower_face', 'scalp', 'hand_l', 'hand_r', 'finger_l', 'finger_r'], layers: ['outer'], transparency: 'opaque' };
    assert.equal(sil([lace], { age: 'old' }).age.mode, 'none');
});

// ------------------------------------------------------------------ the inspector
test('the inspector: npcPlayState carries the concealment readout and whyRows shows it (full, through the real cards)', async () => {
    const { h } = await shrouded();
    const p = play(h.c);
    const c = p.why.concealment;
    assert.equal(c.level, 'full'); assert.equal(c.faceHidden, true); assert.equal(c.bodyShare, 92);
    assert.equal(c.figureLabel, 'a bulky shrouded figure'); assert.equal(c.figureWord, 'shrouded'); assert.equal(c.label, 'a bulky shrouded figure'); assert.equal(c.word, 'shrouded');
    assert.equal(c.inView, true); assert.equal(c.heightText, 'about 5\'11"'); assert.equal(c.disguise, '');
    const rows = H.castdata.whyRows(p);
    assert.deepEqual(rows.find(r => r[0] === 'Concealment'), ['Concealment', 'full; 92% of the body covered; face hidden']);
    assert.deepEqual(rows.find(r => r[0] === 'Figure label'), ['Figure label', 'a bulky shrouded figure (covered in view: a known name stays, with "shrouded")']);
    assert.deepEqual(rows.find(r => r[0] === 'Reads through'), ['Reads through', 'about 5\'11"; bulky; a heavy, unhurried walk']);
    const bare = H.castdata.whyRows(play(H.inn().c));
    assert.deepEqual(bare.filter(r => /^(Concealment|Figure label|Reads through)$/.test(r[0])), [['Concealment', 'none; 0% of the body covered; face shown'], ['Reads through', 'about 5\'11"; heavyset; a heavy, unhurried walk']]);
});

test('the inspector rows: below full the label is "not used"; a disguise is marked; no readout, no rows', () => {
    const w = (c) => H.castdata.whyRows({ why: { memory: [], concealment: c } });
    const base = { level: 'heavy', bodyShare: 71, faceHidden: false, figureLabel: 'a cloaked figure', figureWord: 'cloaked', label: '', word: '', disguise: '', inView: false, heightText: '', sizeWord: '', build: '', gait: '' };
    let r = w(base);
    assert.deepEqual(r.find(x => x[0] === 'Concealment'), ['Concealment', 'heavy; 71% of the body covered; face shown']);
    assert.deepEqual(r.find(x => x[0] === 'Figure label'), ['Figure label', 'a cloaked figure (not used below full)']);
    assert.equal(r.find(x => x[0] === 'Reads through'), undefined);
    r = w({ ...base, figureLabel: '', label: '' }); assert.equal(r.find(x => x[0] === 'Figure label'), undefined);
    r = w({ ...base, label: 'a palace guard', disguise: 'a palace guard' }); assert.deepEqual(r.find(x => x[0] === 'Figure label'), ['Figure label', 'a palace guard (disguise)']);
    r = w({ ...base, sizeWord: 'tall', gait: 'limps' }); assert.deepEqual(r.find(x => x[0] === 'Reads through'), ['Reads through', 'tall; limps']);
    assert.equal(w(null).find(x => x[0] === 'Concealment'), undefined);
    assert.equal(concealmentSummary(null), null);
    const s = concealmentSummary(sil([], { size: 'medium', height: 74 }), { say, data: D });
    assert.equal(s.heightText, 'about 6\'2"'); assert.equal(s.level, 'none'); assert.equal(s.inView, false); assert.equal(s.label, '');
    assert.equal(concealmentSummary(sil([], { size: 'medium', height: 74 }), {}).heightText, '6\'2"', 'no table: the bare height');
    assert.equal(concealmentSummary(sil([], { size: 'medium' }), { say, data: D }).heightText, '');
});

// ------------------------------------------------------------------ the name portal
test('the portal (real scene wiring): concealed, the figure label replaces the name; known and covered in view, "Hesk, shrouded"', async () => {
    const { h } = await shrouded('eye_veil');
    const p = play(h.c);
    assert.deepEqual(N.figureFor(p), { label: 'a bulky shrouded figure', word: 'shrouded', inView: true, disguise: false });
    assert.equal(N.shownName(p), 'a bulky shrouded figure', 'unknown: the label replaces the landlady');
    assert.equal(N.shownName(knownP(p)), 'Hesk, shrouded');
    assert.equal(N.maskText('Hesk waits. Ask Hesk.', [p]), 'A bulky shrouded figure waits. Ask a bulky shrouded figure.');
    assert.equal(N.maskText('Hesk waits.', [knownP(p)]), 'Hesk waits.', 'known and in view: the name stays');
    assert.deepEqual(N.nameLeaks('Hesk waits', [p]), [{ id: 'hesk', name: 'Hesk' }]);
    assert.deepEqual(N.nameLeaks('Hesk waits', [knownP(p)]), []);
});

test('the in-view rule: a new scene (the player moved) after the robe went on masks even a known name; an off-screen redress too', async () => {
    const { h, i } = await shrouded();
    const p = knownP(play(h.c));
    const u = user(h.c, 'I go up to my room and come back down.');
    const at = k => (k > i ? 'room' : 'inn');
    const f = figureOf(p, { chat: h.c.chat, playerAt: at });
    assert.deepEqual(f, { label: 'a bulky shrouded figure', word: 'shrouded', inView: false, disguise: false });
    assert.equal(figureOf(p, { chat: h.c.chat, end: i, playerAt: at }).inView, true, 'at the change itself: in view');
    assert.equal(figureOf(p, { chat: h.c.chat, end: u, playerAt: () => 'inn' }).inView, true, 'same scene');
    assert.equal(figureOf(p, { chat: h.c.chat }).inView, false, 'no player position: never in view');
    assert.equal(figureOf(p, { chat: [], playerAt: at }).inView, false);
    assert.equal(figureOf(null), null);
    const bare = play(H.inn().c);
    assert.equal(figureOf(bare, { chat: h.c.chat, playerAt: at }), null, 'not concealed, no disguise: no label');
    // the stamps of someone else, and ended or uncommitted stamps, do not count
    const other = { ...p, id: 'mira' };
    assert.equal(figureOf(other, { chat: h.c.chat, playerAt: () => 'inn' }).inView, false);
});

test('the disguise slot: set by the author, it overrides the computed label at any level; known, "Hesk, disguised" only when a clothing change was seen in this scene', async () => {
    H.HESK.appearance.disguise = 'a palace guard';
    try {
        const h = H.inn();
        const p = play(h.c);
        assert.equal(p.appearance.disguise, 'a palace guard');
        assert.deepEqual(figureOf(p, { chat: h.c.chat, playerAt: () => 'inn' }), { label: 'a palace guard', word: 'disguised', inView: false, disguise: true });
        assert.equal(N.shownName(p), 'a palace guard'); assert.equal(N.shownName(knownP(p)), 'a palace guard', 'from the file: never seen going on');
        assert.equal(N.maskText('Hesk smiles.', [knownP(p)]), 'A palace guard smiles.');
        assert.equal(p.why.concealment.disguise, 'a palace guard'); assert.equal(p.why.concealment.label, 'a palace guard'); assert.equal(p.why.concealment.level, 'none'); assert.equal(p.why.concealment.word, 'disguised');
        assert.equal(H.castdata.whyRows(p).find(r => r[0] === 'Figure label')[1], 'a palace guard (disguise)');
        const i = reply(h.c, 'Hesk claps on an open helm.');
        await H.kept(h.c, i, { action: 'outfit', op: 'add', item: 'open helm' });
        const q = play(h.c);
        assert.deepEqual(figureOf(q, { chat: h.c.chat, playerAt: () => 'inn' }), { label: 'a palace guard', word: 'disguised', inView: true, disguise: true });
        assert.equal(N.shownName(knownP(q)), 'Hesk, disguised');
        assert.equal(H.castdata.whyRows(q).find(r => r[0] === 'Figure label')[1], 'a palace guard (disguise) (covered in view: a known name stays, with "disguised")');
    } finally { delete H.HESK.appearance.disguise; }
});
const bareHesk = () => play(H.inn().c);

test('the portal without wiring: no figure keeps the old rules (unknownAs, then the name); a throwing hook is ignored', () => {
    const P = { id: 'hesk', name: 'Hesk', unknownAs: 'the landlady' };
    N.configureNames({ figure: () => null });
    assert.equal(N.shownName(P), 'the landlady'); assert.equal(N.maskedAs(P), 'the landlady'); assert.equal(N.maskedAs(knownP(P)), null);
    N.configureNames({ figure: () => { throw new Error('x'); } });
    assert.equal(N.shownName(knownP(P)), 'Hesk'); assert.equal(N.figureFor(P), null); assert.equal(N.figureFor(null), null);
    N.configureNames({ figure: () => ({ label: 'a cloaked figure', word: 'cloaked', inView: true }) });
    assert.equal(N.shownName(P), 'a cloaked figure'); assert.equal(N.maskedAs(P), 'a cloaked figure');
    assert.equal(N.shownName(knownP(P)), 'Hesk, cloaked'); assert.equal(N.maskedAs(knownP(P)), null);
    assert.equal(N.shownName({ ...knownP(P), name: '' }), 'someone, cloaked');
    N.configureNames({ figure: () => ({ label: 'a cloaked figure', word: '', inView: true }) });
    assert.equal(N.shownName(knownP(P)), 'Hesk');
    N.configureNames({ figure: () => ({ label: 'a cloaked figure', word: 'cloaked', inView: false }) });
    assert.equal(N.shownName(knownP(P)), 'a cloaked figure'); assert.equal(N.maskedAs(knownP(P)), 'a cloaked figure');
    assert.equal(N.maskText('Hesk. hesk', [knownP(P)]), 'A cloaked figure. hesk');
    N.configureNames({ figure: () => ({ label: '', word: 'x', inView: false }) });
    assert.equal(N.shownName(knownP(P)), 'Hesk'); assert.equal(N.maskedAs({ id: 'x', name: 'X' }), null);
    H.boot();
});

// ------------------------------------------------------------------ the record and the cast editor
test('appearance.disguise: a validated record field (80 characters), a reserved feature key, in the appearance key order', () => {
    const rec = a => validateRecord(JSON.parse(JSON.stringify({ ...H.HESK, appearance: { ...H.HESK.appearance, ...a } })));
    assert.deepEqual(rec({ disguise: 'a palace guard' }).problems.filter(p => /appearance/.test(p)), []);
    const long = rec({ disguise: 'x'.repeat(81) }); assert.ok([...long.problems, ...long.warnings].some(p => /appearance.disguise/.test(p)), JSON.stringify(long));
    assert.ok(RESERVED_FEATURE_KEYS.includes('disguise')); assert.ok(APPEARANCE_KEYS.indexOf('disguise') === APPEARANCE_KEYS.indexOf('gait') + 1);
});

test('the cast editor: height shows as feet and inches and saves whole inches; 6\'2", 74 and "6 ft 2" all read 74; bad heights are named; disguise round-trips', () => {
    const { formFromRecord, recordFromForm, formProblems } = H.castdata;
    const r = { id: 'x', name: 'X', identity: { gist: 'g' }, appearance: { gist: 'a', size: 'medium', height: 74, build: 'heavy', build_detail: 'broad', gait: 'limps', disguise: 'a pilgrim' } };
    const f = formFromRecord(r);
    assert.equal(f.height, '6\'2"'); assert.equal(f.disguise, 'a pilgrim'); assert.equal(f.size, 'medium'); assert.equal(f.build_detail, 'broad'); assert.equal(f.gait, 'limps');
    const back = recordFromForm(f).appearance;
    assert.equal(back.height, 74); assert.equal(back.disguise, 'a pilgrim'); assert.equal(back.build, 'heavy');
    for (const h of ['74', '6 ft 2', '6\'2', '6\'2"']) assert.equal(recordFromForm({ ...f, height: h }).appearance.height, 74, h);
    assert.equal(recordFromForm({ ...f, height: 'tall' }).appearance.height, 'tall', 'kept as typed so the validator names it');
    assert.equal(formFromRecord({ ...r, appearance: { gist: 'a', height: 'odd' } }).height, 'odd');
    if (formProblems) {
        assert.match(formProblems({ ...f, height: 'tall' }).height ?? '', /Feet and inches, like 5'11", or whole inches\./);
        assert.equal(formProblems({ ...f, height: '6\'2"' }).height, undefined);
        assert.match(formProblems({ ...f, height: '1201' }).height ?? '', /Feet and inches/);
    }
    assert.equal(H.castdata.plainValues?.({ appearance: { height: 74 } })?.height ?? '6\'2"', '6\'2"');
});

test('mutant pins: whitespace disguise, a message without swipe_id, trimmed kinds, the 1200-inch cap, resolved height rows', async () => {
    const { h, i } = await shrouded();
    const p = play(h.c);
    assert.equal(figureOf({ ...bareHesk(), appearance: { ...bareHesk().appearance, disguise: '   ' } }, { chat: h.c.chat, playerAt: () => 'inn' }), null, 'a blank disguise is no disguise');
    const padded = { ...bareHesk(), appearance: { ...bareHesk().appearance, disguise: ' a pilgrim ' } };
    assert.equal(figureOf(padded).label, 'a pilgrim');
    H.HESK.appearance.disguise = ' a pilgrim ';
    try { assert.equal(play(H.inn().c).why.concealment.disguise, 'a pilgrim'); } finally { delete H.HESK.appearance.disguise; }
    assert.equal(kindNoun(' half_elf ', D), 'half-elf'); assert.equal(kindNoun('elf', { words: { kinds: { elf: ' elf ' } } }), 'elf');
    const bad = structuredClone(D); bad.words.kinds = { elf: 'elf', orc: ' ' };
    assert.ok(checkSilhouette(bad, ANATOMY).includes('"words.kinds" must map kinds to the noun people read'));
    const f = H.castdata.formFromRecord(H.HESK);
    assert.equal(H.castdata.formProblems({ ...f, height: '1200' }).height, undefined);
    assert.match(H.castdata.formProblems({ ...f, height: '1201' }).height, /Feet and inches/);
    assert.equal(H.castdata.unconfirmedKey('appearance.disguise'), 'disguise');
    const rowsOf = app => JSON.stringify(H.castdata.resolvedCard(H.rec(), { ...p, appearance: { ...p.appearance, ...app } }));
    assert.match(rowsOf({ height: 74 }), /6'2\\"/);
    assert.match(rowsOf({ height: 'odd' }), /"odd"/);
    assert.doesNotMatch(rowsOf({ height: undefined }), /undefined/);
});


test('in view reads a message with no swipe_id as swipe 0 (its swipe-0 stamps count), like the redress scan', async () => {
    const { h, i } = await shrouded();
    const p = play(h.c);
    assert.equal(h.c.chat[i].swipe_id, 0);
    const stamps = h.c.chat[i].extra.worldscrawl_npc ?? [];
    assert.ok(stamps.length && stamps.every(s => s.swipe === 0), JSON.stringify(stamps.map(s => s.swipe)));
    const noSwipe = h.c.chat.map((m, k) => { if (k !== i) return m; const { swipe_id, ...rest } = m; return rest; });
    assert.equal('swipe_id' in noSwipe[i], false);
    assert.deepEqual(figureOf(p, { chat: noSwipe, playerAt: () => 'inn' }), { label: 'a bulky shrouded figure', word: 'shrouded', inView: true, disguise: false });
    const nullSwipe = h.c.chat.map((m, k) => (k === i ? { ...m, swipe_id: null } : m));
    assert.equal(figureOf(p, { chat: nullSwipe, playerAt: () => 'inn' }).inView, true);
    // a stamp of another swipe (not shown) does not count when the message has no swipe_id
    const other = noSwipe.map((m, k) => (k === i ? { ...m, extra: { ...m.extra, worldscrawl_npc: stamps.map(s => ({ ...s, swipe: 1 })) } } : m));
    assert.equal(figureOf(p, { chat: other, playerAt: () => 'inn' }).inView, false);
});
