import './useprompts.mjs';
// LD-7 M3a slice 2: the tracker's outfit action (catalog garments only, exact match), its review card and Undo, the strict
// refusal, no duration on clothes (a lasts is ignored: every outfit stamp is lasting), Remember's wearing / dress_as, the cast
// validator and the catalog pack reader. Through the real handlers: the tracker read, applyTrackerResult -> card -> decideNpc /
// settleNpc, the generation interceptor, validateRecord, POST /cast/save and loadCatalog.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as H from './ld20-harness.mjs';
import { ANATOMY } from '../../plugin/anatomy.mjs';
import { loadCatalog, packsOf } from '../../plugin/catalog.mjs';
import { validateRecord } from '../../plugin/npc.mjs';
import { GARMENT_KEYS, checkCatalog, matchGarment, readGarmentName } from '../../plugin/shared/outfit.mjs';
import { RIVERTON, client, copytree, tmpPath, isTrackerCall } from './helpers.mjs';
import { hesk, HESK_FILE } from './fixtures/hesk.v2.mjs';
const { readOutfitAction } = await import('../../extension/outfitaction.mjs');
const { readTrackerAnswer } = await import('../../extension/tracker.mjs');
const { readRememberAnswer, rememberRecord } = await import('../../extension/npc.mjs');

const CAT = loadCatalog(RIVERTON).data;
const notes = (c, i) => JSON.stringify(c.chat[i].extra.worldscrawl_calls ?? {});
const card = async (c, i, item) => { await H.track(i, { id: 'hesk', action: 'outfit', ...item }); return H.ownerOn(c, i); };
const approve = (c, i, o) => { const r = H.scene.decideNpc(c.chat, o.identity, o.decisionRev, 'approve', { token: o.candidate.token, elapsed: H.elapsedAt(c, i) }); assert.ok(r.ok, JSON.stringify(r)); return o; };
const kept = async (c, i, item) => { const o = await card(c, i, item); assert.ok(o, `no card: ${notes(c, i)}`); return approve(c, i, o); };
const reply = (c, mes) => { c.chat.push({ is_user: false, mes, swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: `r${c.chat.length}` } }); return c.chat.length - 1; };
const worn = c => H.view(c).worn.map(x => x.id);

// ---- exact matching
test('exact garment matching: name, alias, id, plurals and articles, colour and material peeled; nothing fuzzy', () => {
    assert.equal(matchGarment('frocks', CAT), 'peasant_dress', 'the alias, made singular');
    assert.equal(matchGarment('the T-shirts', CAT), 'tshirt');
    assert.equal(matchGarment('peasant_dress', CAT), 'peasant_dress');
    assert.deepEqual(readGarmentName('a black wool frock', CAT), { garment: 'peasant_dress', color: 'black', material: 'wool' });
    for (const near of ['doublet', 'peasant dres', 'frockcoat', 'dresses of silk', 'cloaks and boots', 'pesant dress']) assert.equal(readGarmentName(near, CAT), null, near);
});

test('the outfit action through the tracker: "black frocks" puts on a peasant dress (card, then Wearing); "doublet" is dropped, logged and listed in the inspector', async () => {
    const h = H.inn();
    const i = reply(h.c, 'Hesk throws on a doublet and a second frock.');
    await H.track(i, { id: 'hesk', action: 'outfit', op: 'add', item: 'doublet' }, { id: 'hesk', action: 'outfit', op: 'add', item: 'black frocks' });
    assert.match(notes(h.c, i), /"doublet\\" is not a garment in this world's catalog; dropped/);
    const owners = H.ownersOn(h.c, i);
    assert.equal(owners.length, 1, 'one card: the doublet made none');
    const o = owners[0];
    assert.equal(o.candidate.target, 'outfit.worn+');
    assert.deepEqual(o.candidate.text, { id: 'peasant_dress', garment: 'peasant_dress', color: 'black' });
    approve(h.c, i, o);
    assert.deepEqual(worn(h.c), ['shift', 'dress', 'apron', 'belt', 'peasant_dress']);
    const p = H.play(h.c);
    assert.deepEqual(p.why.droppedGarments, [{ msg: i, op: 'add', name: 'doublet' }]);
    assert.deepEqual(H.castdata.whyRows(p).find(r => r[0] === 'Dropped clothes'), ['Dropped clothes', `"doublet" (add), message #${i}`]);
});

test('change, toggle and remove on worn items: one card each (never merged); the card and the Cast row write the item state; Undo takes it back', async () => {
    const h = H.inn();
    const i = reply(h.c, 'The apron tears and she shrugs on a cloak, hood up.');
    await H.track(i,
        { id: 'hesk', action: 'outfit', op: 'change', item: 'brown apron', text: 'torn', uncovers: 'her right knee', transparency: 'translucent' },
        { id: 'hesk', action: 'outfit', op: 'add', item: 'grey cloak' });
    const [a, b] = H.ownersOn(h.c, i);
    assert.equal(a.candidate.target, 'outfit.worn.apron');
    assert.deepEqual(a.candidate.text, { text: 'torn', bare: ['knee_r'], transparency: 'translucent' });
    assert.equal(b.candidate.target, 'outfit.worn+');
    // Through the card's own handler (settleNpc): deciding one refreshes its sibling.
    const settle = async o => { const r = await H.scene.settleNpc(h.c.chat, o.identity, o.decisionRev, 'approve', { token: o.candidate.token, elapsed: H.elapsedAt(h.c, i) }); assert.ok(r?.ok, JSON.stringify(r)); };
    await settle(a);
    await settle(H.ownersOn(h.c, i)[1]);
    const j = reply(h.c, 'She pulls the hood up.');
    const t = await kept(h.c, j, { op: 'toggle', item: 'cloak', toggle: 'hood' });
    assert.deepEqual(t.committed.text, { text: '', toggle: { hood: true } });
    const ap = H.view(h.c).worn.find(x => x.id === 'apron');
    assert.deepEqual([ap.mods, ap.bare, ap.transparency], [['torn'], ['knee_r'], 'translucent']);
    assert.match(H.row(h.c, j, 'Worn').value, /brown leather apron \(stained\) \[now torn; bare: knee_r; translucent\]; leather belt at her waist; grey cloak \[hood up\]/);
    // Undo the toggle (its own card): the hood is down again; the apron keeps its state.
    const r = await H.scene.settleNpc(h.c.chat, t.identity, H.ownerOn(h.c, j)?.decisionRev ?? t.decisionRev, 'undo', {});
    assert.ok(r?.ok, JSON.stringify(r));
    assert.equal(H.view(h.c).worn.find(x => x.id === 'cloak').toggled, undefined);
    assert.deepEqual(H.view(h.c).worn.find(x => x.id === 'apron').mods, ['torn']);
    // Remove the belt: the keys on it come off with it (a call-log note) and read as plain carried.
    const k = reply(h.c, 'She unbuckles her belt and drops it on the bar.');
    await kept(h.c, k, { op: 'remove', item: 'belt' });
    assert.match(notes(h.c, k), /a ring of iron keys came off with the leather belt|a ring of iron keys came off with the belt/);
    assert.ok(!worn(h.c).includes('belt'));
});

test('a strict garment refuses anything on its layers: power armour over her dress is refused from the tracker (no card, a call-log line)', async () => {
    const h = H.inn();
    const i = reply(h.c, 'She climbs into the power armour.');
    await H.track(i, { id: 'hesk', action: 'outfit', op: 'add', item: 'power armour' });
    assert.equal(H.ownersOn(h.c, i).length, 0);
    assert.match(notes(h.c, i), /can't put the power armour on with the black peasant dress: the power armour leaves no room on that layer/);
    // Pure: on a bare body it goes on; then nothing else fits.
    assert.equal(readOutfitAction({ op: 'add', item: 'power armour' }, { worn: [] }, { catalog: CAT, anatomy: ANATOMY }).ok, true);
    const r = readOutfitAction({ op: 'add', item: 'cloak' }, { worn: [{ id: 'pa', garment: 'power_armour' }] }, { catalog: CAT, anatomy: ANATOMY });
    assert.equal(r.ok, false); assert.match(r.reason, /power armour leaves no room/);
});

test('a non-strict clash is put on (stacked by coverage) with a call-log line; an uncovers phrase the table does not know is kept as words', () => {
    const r = readOutfitAction({ op: 'add', item: 'armour vest' }, { worn: [{ id: 'd', garment: 'peasant_dress' }] }, { catalog: CAT, anatomy: ANATOMY });
    assert.equal(r.ok, true); assert.match(r.notes.join(), /share a layer; the one covering more goes on top/);
    const c = readOutfitAction({ op: 'change', item: 'd', uncovers: 'somewhere odd' }, { worn: [{ id: 'd', garment: 'peasant_dress' }] }, { catalog: CAT, anatomy: ANATOMY });
    assert.deepEqual(c.item.text, { text: 'open at somewhere odd' }); assert.match(c.notes.join(), /names no body area the game knows/);
    assert.equal(readOutfitAction({ op: 'remove', item: 'doublet' }, { worn: [] }, { catalog: CAT }).dropped, 'doublet');
    assert.equal(readOutfitAction({ op: 'wear', item: 'cloak' }, { worn: [] }, { catalog: CAT }).ok, false);
});

test('through the real tracker read: the model\'s JSON answer (item, colour, uncovers, toggle; a lasts is ignored) reaches the outfit action; the catalog garment list is in the prompt', async () => {
    const N = await import('../../extension/names.mjs');
    const h = H.inn();
    const answer = JSON.stringify({ place: null, wait: null, people: [
        { id: N.handleOf('hesk'), action: 'outfit', op: 'change', item: 'apron', text: 'torn', uncovers: 'her right knee', transparency: 'translucent', why: 'a nail' },
        { id: N.handleOf('hesk'), action: 'outfit', op: 'add', item: 'red wool cloak', lasts: '2h' },
        { id: N.handleOf('hesk'), action: 'outfit', op: 'add', item: 'doublet' },
    ] });
    const reads = [], model = h.c.generateRaw;
    h.c.generateRaw = async args => { if (isTrackerCall(args)) { reads.push(String(args?.prompt ?? '') + String(args?.systemPrompt ?? '')); return answer; } return model(args); };
    h.c.chat.push({ is_user: true, mes: 'I watch her work.', swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_intent_checked: true } });
    h.c.chat.push({ is_user: false, mes: 'Her apron catches and tears; she throws on a red cloak.', swipe_id: 0, swipes: ['x'], swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: 'tt' } });
    const at = h.c.chat.length - 1;
    await H.discovery.onReplyForFlags(at);
    await H.flush(40);
    assert.match(reads[0], /belt, armour vest, power armour, cuirass, full plate, open helm, full helm, visored helm, cloak, tabard, veil, cape, lace mantle, full veil robe, peasant dress, gown, robe, backless dress, chiffon overdress, sandals, boots, shoes, single bracer, fingerless gloves, eyepatch, half-mask, domino mask, blindfold, mesh eye-veil, kerchief, trousers, skirt, hose, apron, jacket, t-shirt, shirt, tunic, fishnet top, tube top, cutout top, crop top, sleeveless tunic, piercing, brooch, necklace, ring, keys, chemise, bodysuit, loincloth, breast band, bra, pasties, thong, crotchless panties, bodystocking, corset/);
    const [a, b] = H.ownersOn(h.c, at);
    assert.equal(H.ownersOn(h.c, at).length, 2, JSON.stringify(h.c.chat[at].extra.worldscrawl_calls));
    assert.deepEqual([a.candidate.target, a.candidate.text], ['outfit.worn.apron', { text: 'torn', bare: ['knee_r'], transparency: 'translucent' }]);
    assert.deepEqual([b.candidate.target, b.candidate.text, b.candidate.proposedLasts], ['outfit.worn+', { id: 'cloak', garment: 'cloak', color: 'red', material: 'wool' }, null], 'the model\'s lasts 2h is ignored');
    assert.match(notes(h.c, at), /doublet.{1,3} is not a garment/);
});

// ---- no duration on clothes (Knarfy, round 3): they are on or off
const waitTurn = (c, minutes) => { c.chat.push({ is_user: true, mes: `I [wait] ${minutes} minutes.`, swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_intent_checked: true, worldscrawl_wait: { seconds: minutes * 60 } } }); return c.chat.length - 1; };
const narrate = () => globalThis.worldscrawlInterceptor([], 0, () => {}, 'normal');
const notices = c => c.chat.map((m, i) => ({ m, i })).filter(x => x.m.extra?.worldscrawl_notice && /expired/.test(x.m.extra.worldscrawl_notice_kind));
const personCard = (doc, i) => H.mesEl(doc, i)?.querySelector('.worldscrawl_npcexpired');

const leftOn = o => assert.ok(o.lasts == null && o.candidate?.proposedLasts == null && (o.committed ? o.lasts == null : true), JSON.stringify([o.lasts, o.candidate?.proposedLasts]));
test('clothes have no duration: the tracker read drops `lasts` from an outfit action (add, remove, change, toggle) and keeps it on a plain appearance action', () => {
    const [add, rem, chg, tog, app] = people([
        { id: 'hesk', action: 'outfit', op: 'add', item: 'cloak', lasts: '30m' },
        { id: 'hesk', action: 'outfit', op: 'remove', item: 'apron', lasts: '30m' },
        { id: 'hesk', action: 'outfit', op: 'change', item: 'apron', text: 'torn', lasts: '1h' },
        { id: 'hesk', action: 'outfit', op: 'toggle', item: 'cloak', toggle: 'hood', lasts: '10m' },
        { id: 'hesk', action: 'appearance', op: 'add', target: 'appearance.notes', text: 'muddy', lasts: '2h' }]);
    for (const x of [add, rem, chg, tog]) assert.ok(!('lasts' in x), JSON.stringify(x));
    assert.equal(app.lasts, '2h', 'a non-clothing appearance change keeps its duration');
});
test('a model that sends lasts "30m" on an outfit action gets a lasting stamp: no timer, nothing runs out, no expiry card, the item stays off', async () => {
    const h = H.inn();
    await kept(h.c, 1, { op: 'add', item: 'black wool cloak' });
    const off = await kept(h.c, H.after(h.c, 1), { op: 'remove', item: 'cloak', lasts: '30m' });
    leftOn(off);
    const sw = await kept(h.c, H.after(h.c, 5), { op: 'add', item: 'red tabard', lasts: '10m' });
    leftOn(sw);
    const ch = await kept(h.c, H.after(h.c, 1), { op: 'change', item: 'apron', text: 'torn', lasts: '20m' });
    leftOn(ch);
    // Hours later: nothing ran out.
    waitTurn(h.c, 600);
    await narrate();
    assert.equal(notices(h.c).length, 0, 'no expiry notice');
    const p = H.view(h.c);
    assert.deepEqual(p.worn.map(x => x.id), ['shift', 'dress', 'apron', 'belt', 'tabard'], 'the cloak is still off, the tabard still on');
    assert.deepEqual(p.worn.find(x => x.id === 'apron').mods, ['torn']);
    assert.ok((p.lasting?.worn ?? []).some(x => x.id === 'tabard') && !(p.lasting?.worn ?? []).some(x => x.id === 'cloak'), 'the export (lasting) has the same worn list');
    assert.deepEqual(p.modifiers ?? [], [], 'no temporary modifier on her');
    for (const o of H.ownersOn(h.c, 1).concat(H.ownersOn(h.c, 3))) assert.ok(o.lasts == null, 'every stamp is lasting');
});
test('the outfit stamp built from a tracker action never carries lasts (pure, before any owner is made)', async () => {
    H.inn();
    const { toolNpcStamp } = await import('../../extension/scene.mjs');
    for (const op of ['add', 'remove', 'change', 'toggle']) {
        const st = toolNpcStamp({ id: 'hesk', action: 'outfit', op, item: 'apron', lasts: '30m', intent: 'x' });
        assert.equal(st.type, 'npc_appearance');
        assert.ok(!('lasts' in st) && !('lasts' in (st.outfit ?? {})), JSON.stringify(st));
    }
});
test('a worn-item change sent the old way (an appearance action on outfit.worn.* with lasts) is lasting too: the owner never takes a duration', async () => {
    const h = H.inn();
    await H.track(1, { id: 'hesk', action: 'appearance', op: 'remove', target: 'outfit.worn.apron', intent: 'took off her apron', lasts: '30m' });
    const o = H.ownerOn(h.c, 1);
    assert.ok(o, JSON.stringify(h.c.chat[1].extra.worldscrawl_calls ?? null));
    assert.equal(o.target, 'outfit.worn.apron');
    leftOn(o);
    approve(h.c, 1, o);
    assert.equal(H.ownersOn(h.c, 1)[0].lasts ?? null, null);
});

// ---- round 2 (Ast): a boolean `on` survives the tracker read; a repeated colour or material is not an unknown garment.
const people = ans => readTrackerAnswer(JSON.stringify({ place: null, wait: null, people: [].concat(ans) })).people;
test('toggle `on`: the tracker read keeps a boolean (and reads "true"/"false"); hood already up + on:true keeps it up, on:false puts it down, none flips', () => {
    const [t, f, str, junk] = people([
        { id: 'hesk', action: 'outfit', op: 'toggle', item: 'cloak', toggle: 'hood', on: true },
        { id: 'hesk', action: 'outfit', op: 'toggle', item: 'cloak', toggle: 'hood', on: false },
        { id: 'hesk', action: 'outfit', op: 'toggle', item: 'cloak', toggle: 'hood', on: 'TRUE' },
        { id: 'hesk', action: 'outfit', op: 'toggle', item: 'cloak', toggle: 'hood', on: 'maybe' }]);
    assert.deepEqual([t.on, f.on, str.on, 'on' in junk], [true, false, true, false]);
    const up = { worn: [{ id: 'cloak', garment: 'cloak', toggled: ['hood'] }] };
    const down = { worn: [{ id: 'cloak', garment: 'cloak' }] };
    const to = (a, person) => readOutfitAction(a, person, { catalog: CAT, anatomy: ANATOMY }).item.text.toggle.hood;
    assert.equal(to(t, up), true, 'already up and told "on": stays up (not flipped down)');
    assert.equal(to(f, up), false);
    assert.equal(to(f, down), false, 'already down and told "off": stays down');
    assert.equal(to(junk, up), false, 'no usable on: it flips');
    assert.equal(to(junk, down), true);
});

test('a colour or material repeated in `item` is the same garment: "black cloak" + color black, "wool cloak" + material wool', () => {
    assert.deepEqual(readGarmentName('black cloak', CAT, { color: 'black' }), { garment: 'cloak', color: 'black', material: '' });
    assert.deepEqual(readGarmentName('wool cloak', CAT, { material: 'wool' }), { garment: 'cloak', color: '', material: 'wool' });
    assert.deepEqual(readGarmentName('black wool cloak', CAT, { color: 'black', material: 'wool' }), { garment: 'cloak', color: 'black', material: 'wool' });
    assert.deepEqual(readGarmentName('red cloak', CAT, { color: 'black' }), { garment: 'cloak', color: 'black', material: '' }, 'an explicit colour wins over the peeled word');
    assert.deepEqual(readGarmentName('red wool cloak', CAT, { material: 'linen' }), { garment: 'cloak', color: 'red', material: 'linen' });
    assert.equal(readGarmentName('black black cloak', CAT, { color: 'black' }), null, 'a colour twice in the name is not a garment');
    assert.equal(readGarmentName('doublet', CAT, { color: 'black' }), null);
    // Through the tracker read and the action: the cloak goes on, in black wool.
    const [a] = people({ id: 'hesk', action: 'outfit', op: 'add', item: 'black cloak', color: 'black', material: 'wool' });
    const r = readOutfitAction(a, { worn: [] }, { catalog: CAT, anatomy: ANATOMY });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(r.item.text, { id: 'cloak', garment: 'cloak', color: 'black', material: 'wool' });
});

// ---- Remember
test('Remember: wearing (at most 4, exact-matched; colour and material kept) and dress_as (stored) ride into the record; the rest is dropped', () => {
    const got = readRememberAnswer({ name: 'Mara', identity: { gist: 'a dyer' }, outfit: { note: 'work clothes', dress_as: 'a working dyer', wearing: ['blue linen shirt', 'brown trousers', 'doublet', 'boots', 'leather apron', 'veil'] } }, { catalog: CAT });
    assert.deepEqual(got.worn, [{ id: 'shirt', garment: 'shirt', color: 'blue', material: 'linen' }, { id: 'trousers', garment: 'trousers', color: 'brown' }, { id: 'boots', garment: 'boots' }]);
    assert.deepEqual(got.droppedWearing, ['doublet']);
    assert.equal(got.dressAs, 'a working dyer');
    const rec = rememberRecord(got);
    assert.deepEqual(rec.outfit, { note: 'work clothes', worn: got.worn, dress_as: 'a working dyer' });
    const v = validateRecord({ ...rec, id: 'mara' }, { file: 'mara.json', catalog: CAT });
    assert.equal(v.ok, true, v.problems.join('\n'));
    assert.equal(v.dressAs, 'a working dyer');
});

// ---- the validator
test('validator: Hesk is clean; unknown garment, clash, strict, unknown zones and a gist naming a garment warn; an inline garment without covers or layers fails', () => {
    const ok = validateRecord(HESK_FILE, { file: 'hesk.json', catalog: CAT });
    assert.deepEqual(ok.problems, []);
    const w = validateRecord(hesk({ appearance: { gist: 'a big woman in a black frock' }, outfit: { worn: [
        { id: 'a', garment: 'doublet' }, { id: 'b', garment: 'peasant_dress', bare: ['forearms'] }, { id: 'c', garment: 'armor_vest' },
        { id: 'd', garment: 'cloak' }, { id: 'e', garment: 'power_armour' }, { id: 'f', garment: 'tshirt', layer: 'drape' }] } }), { file: 'hesk.json', catalog: CAT });
    assert.equal(w.ok, true, 'warnings never block a save');
    const all = w.warnings.join('\n');
    assert.match(all, /outfit\.worn\[0\]: garment "doublet" is not in the catalog \(packs: core\)/);
    assert.match(all, /outfit\.worn\[1\]\.bare has an unknown zone "forearms" \(plain zones only\)/);
    assert.match(all, /peasant dress and armour vest both take the middle layer/);
    assert.match(all, /allows nothing else there \(strict\)/);
    assert.match(all, /outfit\.worn\[5\]: layer "drape" is not one T-shirt can take \(skin, inner\)/);
    assert.match(all, /appearance\.gist names the garment "peasant dress"/);
    const bad = validateRecord(hesk({ outfit: { worn: [{ id: 'x', text: 'a sash', covers: ['abdomen'] }] } }), { file: 'hesk.json', catalog: CAT });
    assert.equal(bad.ok, false);
    assert.match(bad.problems.join('\n'), /outfit\.worn\[0\]: an inline garment needs "covers" and "layers" or "occupies"/);
    const inline = validateRecord(hesk({ outfit: { worn: [{ id: 'x', text: 'a sash', covers: ['abdomen'], layers: ['outer'] }] } }), { file: 'hesk.json', catalog: CAT });
    assert.equal(inline.ok, true, inline.problems.join('\n'));
});
test('validator through POST /cast/save: the clash warning comes back and the file is written as given', () => {
    const d = tmpPath(); copytree(RIVERTON, d);
    const file = JSON.parse(fs.readFileSync(path.join(d, 'cast', 'hesk.json'), 'utf8'));
    const npc = { ...file, outfit: { ...file.outfit, worn: [...file.outfit.worn, { id: 'vest', garment: 'armor_vest' }] } };
    const r = client(d).post('/cast/save', { json: { npc, original: 'hesk', original_file: 'hesk.json' } });
    assert.equal(r.status_code, 200, JSON.stringify(r.json()));
    assert.match(JSON.stringify(r.json()), /both take the middle layer/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(d, 'cast', 'hesk.json'), 'utf8')).outfit.worn.at(-1).garment, 'armor_vest');
    assert.match(JSON.stringify(client(d).get('/cast').json().npcs.find(n => n.id === 'hesk').warnings ?? client(d).get('/cast').json()), /both take the middle layer/);
});

// ---- the catalog
test('the catalog pack reader: the packs world.json names (never core by default), merged in order; a world zone_words.json extends the table; bad entries are dropped with a reason', () => {
    assert.deepEqual(packsOf({ catalog_packs: ['core'] }), ['core']);
    assert.deepEqual(packsOf({}), []);
    const d = tmpPath(); copytree(path.dirname(RIVERTON), d);
    const root = path.join(d, 'riverton');
    const wj = JSON.parse(fs.readFileSync(path.join(root, 'world.json'), 'utf8'));
    assert.deepEqual(wj.catalog_packs, ['core'], 'Riverton names the core pack');
    delete wj.catalog_packs; fs.writeFileSync(path.join(root, 'world.json'), JSON.stringify(wj));
    const none = loadCatalog(root);
    assert.deepEqual([none.data.packs, Object.keys(none.data.garments).length, none.problems], [[], 0, []]);
    // A pack of its own beside core, plus a world word table and one broken garment.
    const packs = path.join(d, 'packs');
    fs.cpSync(path.join(path.dirname(new URL(import.meta.url).pathname), '..', '..', 'plugin', 'catalog', 'packs', 'core'), path.join(packs, 'core'), { recursive: true });
    fs.mkdirSync(path.join(packs, 'fey', 'garments'), { recursive: true });
    fs.writeFileSync(path.join(packs, 'fey', 'garments', 'wings.json'), JSON.stringify({ leaf_cloak: { name: 'leaf cloak', covers: ['upper_back'], layers: ['drape'] }, broken: { name: 'broken', covers: ['wing_l'] } }));
    fs.mkdirSync(path.join(root, 'catalog'), { recursive: true });
    fs.writeFileSync(path.join(root, 'catalog', 'zone_words.json'), JSON.stringify({ words: { 'wing root': ['upper_back'] } }));
    const got = loadCatalog(root, { packsDir: packs, worldJson: { catalog_packs: ['core', 'fey'] } });
    assert.ok(got.data.garments.leaf_cloak && got.data.garments.peasant_dress);
    assert.ok(!got.data.garments.broken);
    assert.match(got.problems.join('\n'), /broken/);
    assert.deepEqual(got.data.words['wing root'], ['upper_back']);
    assert.ok(got.data.words.forearm, 'the base table is still there');
});
test('the core pack: about 15 garments, every entry in the frozen schema, no zone groups, no name collisions', () => {
    const core = loadCatalog(RIVERTON);
    assert.deepEqual(core.problems, []);
    assert.deepEqual(checkCatalog(core.data, ANATOMY), []);
    const ids = Object.keys(core.data.garments);
    assert.ok(ids.length >= 15, ids.join());
    for (const id of ['chemise', 'peasant_dress', 'apron', 'belt', 'cloak', 'veil', 'tshirt', 'armor_vest', 'power_armour', 'tabard', 'eyepatch', 'sandals', 'boots']) assert.ok(core.data.garments[id], id);
    for (const [id, g] of Object.entries(core.data.garments)) for (const k of Object.keys(g)) assert.ok(GARMENT_KEYS.includes(k), `${id}.${k}`);
    assert.deepEqual(GARMENT_KEYS, ['name', 'aliases', 'about', 'covers', 'layers', 'occupies', 'strict', 'toggles', 'tightness', 'transparency', 'figure', 'bulk', 'height_add', 'gait', 'tags', 'at', 'where']);
});
