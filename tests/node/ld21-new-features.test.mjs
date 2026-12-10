// LD-21: a tracker target that names a body part the person does not have becomes a new feature (appearance.features.<key>).
// Through the real tracker handler (applyTrackerResult), the real card (decideNpc, renderPatchCards), the Cast pane rows
// (resolvedCard) and the after-reply tracker prompt (onReplyForFlags), on Hesk in a fresh chat (ld20-harness).
import test from 'node:test';
import assert from 'node:assert/strict';
import { isTrackerCall } from './helpers.mjs';
import * as H from './ld20-harness.mjs';
const { resolveTarget, existingFeatureKey, featureKeyOf } = await import('../../extension/npceffects.mjs');
const { targetIndex } = H.npcMod;

const warnsOn = (c, i) => (c.chat[i].extra.worldscrawl_npcwarn ?? []).map(w => w.text);
const cardText = (c, i) => H.mesEl(H.draw(c), i)?.querySelector('.worldscrawl_npcpending')?.textContent ?? '';
const feat = (p, k) => { const v = p?.appearance?.features?.[k]; return typeof v === 'string' ? v : v?.text; };
const FINS = { op: 'add', target: 'fins', intent: 'fins sprout along her forearms', text: 'webbed green fins along both forearms', lasts: '30m', why: 'a spell' };
/** Hesk with extra features for one test (the harness's cast record reads HESK when it is asked). */
async function withFeatures(extra, fn) {
    const had = H.HESK.appearance.features;
    H.HESK.appearance.features = { ...had, ...extra };
    try { return await fn(); } finally { H.HESK.appearance.features = had; }
}

// ------------------------------------------------------------------ resolveTarget (the rules)
const P = {
    appearance: { features: { hair: 'copper braids', eyes: 'grey', tail: 'a short tail', left_arm: 'scarred', breasts: 'heavy' }, marks: [{ id: 'brow_scar', text: 'a scar' }] },
    worn: [{ id: 'chemise', garment: 'chemise', text: 'white linen chemise' }],
};
test('a new body part: plain and prefixed names become a new feature; the key is lowercase snake_case', () => {
    for (const t of ['fins', 'Fins', 'features.fins', 'appearance.features.fins', 'FEATURES.Fins']) {
        assert.deepEqual(resolveTarget(t, P, { op: 'add' }), { target: 'appearance.features.fins', newFeature: true }, t);
    }
    assert.deepEqual(resolveTarget('appearance.features.Dorsal Fins', P, { op: 'set' }), { target: 'appearance.features.dorsal_fins', newFeature: true });
    assert.deepEqual(resolveTarget('rocket-tail', { appearance: { features: { hair: 'x' } } }, { op: 'set' }), { target: 'appearance.features.rocket_tail', newFeature: true });
    assert.equal(featureKeyOf("  Dragon's  Horns!! "), 'dragons_horns');
    // A remove never makes a part (there is nothing to take off).
    const rm = resolveTarget('fins', P, { op: 'remove' });
    assert.equal(rm.target, 'appearance.notes');
    assert.match(rm.warning, /^unknown target "fins" \(no such feature to remove\); fell back to appearance\.notes$/);
});

test('near-duplicates map to the existing key: plural/singular and case/underscore/hyphen/space only; anything else is a new feature', () => {
    const near = { tails: 'tail', TAIL: 'tail', 'Left Arm': 'left_arm', 'left-arm': 'left_arm', LEFT_ARM: 'left_arm', leftarm: 'left_arm', 'left arms': 'left_arm',
        breast: 'breasts', 'features.tails': 'tail', 'appearance.features.Eye': 'eyes', 'appearance.tail': 'tail' };
    for (const [name, key] of Object.entries(near)) {
        assert.deepEqual(resolveTarget(name, P, { op: 'add' }), { target: `appearance.features.${key}` }, name);
    }
    // No typo matching (Knarfy): a misspelling or a one-letter difference is a new feature.
    for (const name of ['brests', 'breasst', 'hiar', 'tale', 'nails', 'ears', 'cheet']) {
        assert.deepEqual(resolveTarget(name, P, { op: 'add' }), { target: `appearance.features.${name}`, newFeature: true }, name);
    }
    assert.deepEqual(resolveTarget('chest', { appearance: { features: { crest: 'red crest' } } }, { op: 'add' }), { target: 'appearance.features.chest', newFeature: true }, '"chest" with "crest" is a new feature');
    assert.equal(existingFeatureKey('Tails', P.appearance.features), 'tail');
    assert.equal(existingFeatureKey('wings', P.appearance.features), null);
});
test('reserved and field names, invalid keys and the feature limit fall back to notes with a warning naming why', () => {
    const cases = {
        'features.height': '"height" is a reserved name', 'features.notes': '"notes" is a reserved name', 'features.gistFrom': '"gistfrom" is a reserved name',
        heights: '"heights" is a reserved name', 'features.marks': '"marks" is a reserved name', 'features.worn': '"worn" is a reserved name', appearance: '"appearance" is a reserved name',
        '!!!': 'no feature name', 'features.': 'no feature name', '9lives': '"9lives" is not a valid feature name', 'features.a_very_long_name_for_a_body_part_that_goes_on': 'is not a valid feature name',
    };
    for (const [t, why] of Object.entries(cases)) {
        const r = resolveTarget(t, P, { op: 'set' });
        assert.equal(r.target, 'appearance.notes', t);
        assert.ok(!r.newFeature, t);
        assert.ok(r.warning.startsWith(`unknown target "${t}" (`) && r.warning.includes(why) && r.warning.endsWith('; fell back to appearance.notes'), `${t}: ${r.warning}`);
    }
    const twelve = { appearance: { features: Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`part${i}`, 'x'])) } };
    const cap = resolveTarget('fins', twelve, { op: 'add' });
    assert.equal(cap.target, 'appearance.notes');
    assert.equal(cap.warning, 'unknown target "fins" (already 12 features, the limit); fell back to appearance.notes');
    assert.equal(resolveTarget('part3', twelve, { op: 'add' }).target, 'appearance.features.part3', 'an existing key at the limit still lands');
    assert.deepEqual(resolveTarget('appearance.features.fins', twelve, { op: 'set', stored: true }), { target: 'appearance.features.fins' }, 'a stored target is not counted again (Ast r1: kept as it is, nothing is new on replay)');
});

test('unknown appearance.* / outfit.* paths fall back to notes; aliases and every known path keep working', () => {
    for (const t of ['appearance.bogus', 'outfit.bogus', 'appearance.gistFrom', 'appearance.features_x']) {
        const r = resolveTarget(t, P, { op: 'set' });
        assert.equal(r.target, 'appearance.notes', t);
        assert.equal(r.warning, `unknown target "${t}" (not a known field); fell back to appearance.notes`);
    }
    const kept = ['appearance.notes', 'appearance.gist', 'appearance.age', 'appearance.size', 'appearance.build', 'appearance.build_detail', 'appearance.height', 'appearance.gait',
        'appearance.marks', 'appearance.marks+', 'appearance.marks.brow_scar', 'outfit.note', 'outfit.worn+', 'outfit.worn-', 'outfit.carried+', 'outfit.carried-', 'outfit.worn.chemise', 'outfit.carried.lamp'];
    for (const t of kept) assert.deepEqual(resolveTarget(t, P, { op: 'add' }), { target: t }, t);
    const routed = [['appearance.looks', 'set', 'appearance.gist'], ['appearance.body', 'set', 'appearance.notes'], ['outfit.wearing', 'set', 'outfit.note'], ['outfit.clothes', 'add', 'outfit.note'],
        ['outfit.worn', 'add', 'outfit.worn+'], ['outfit.worn', 'remove', 'outfit.worn-'], ['outfit.carried', 'set', 'outfit.note'], ['appearance.hair', 'add', 'appearance.features.hair'],
        ['worn', 'add', 'outfit.note'], ['marks', 'add', 'appearance.marks+'], ['carried', 'add', 'outfit.carried+'], ['notes', 'set', 'appearance.notes'], ['looks', 'set', 'appearance.gist'],
        ['chemise', 'remove', 'outfit.worn.chemise'], ['linen chemise', 'add', 'appearance.features.linen_chemise'], ['chemise', 'add', 'outfit.note'], ['brow_scar', 'remove', 'appearance.marks.brow_scar']];
    for (const [t, op, to] of routed) assert.equal(resolveTarget(t, P, { op }).target, to, `${op} ${t}`);
    assert.deepEqual(resolveTarget('gnoll', P, { op: 'full' }), { target: 'appearance' }, 'a full is still the whole appearance');
});

// ------------------------------------------------------------------ through the tracker, the card and the Cast pane
test('tracker "fins" (plain): a new feature card "Hesk: Fins (new feature) (for 30m)", stored as a set on appearance.features.fins, no warning', async () => {
    const { c } = H.inn();
    await H.track(1, { id: 'hesk', action: 'appearance', ...FINS });
    const o = H.ownerOn(c, 1);
    assert.equal(o.target, 'appearance.features.fins');
    assert.equal(o.op, 'set', 'a new part\'s add is its first text');
    assert.deepEqual(warnsOn(c, 1).filter(w => /unknown target/.test(w)), []);
    const text = cardText(c, 1);
    assert.match(text, /Hesk: Fins \(new feature\) \(for 30m\)/, text);
    assert.match(text, /fins: webbed green fins along both forearms/);
    assert.doesNotMatch(text, /fins changed/);
});

test('tracker "features.fins" and "appearance.features.Fins" (prefixed) land on the same new feature', async () => {
    for (const target of ['features.fins', 'appearance.features.Fins']) {
        const { c } = H.inn();
        await H.track(1, { id: 'hesk', action: 'appearance', ...FINS, target });
        const o = H.ownerOn(c, 1);
        assert.equal(o.target, 'appearance.features.fins', target);
        assert.match(cardText(c, 1), /Fins \(new feature\)/, target);
    }
});

test('approve: the fins show in her features and in the Cast pane\'s Features row (credited to the change), and they go at expiry', async () => {
    const { c } = H.inn();
    await H.kept(c, 1, FINS);
    assert.equal(feat(H.view(c, 1), 'fins'), 'webbed green fins along both forearms');
    const row = H.row(c, 1, 'Features');
    assert.match(row?.value ?? '', /(^|; )fins: webbed green fins along both forearms($|; )/, row?.value);
    assert.match(row.source, /message #1/, row.source);
    assert.match(row.source, /effect: fins sprout along her forearms/, row.source);
    // 29 minutes on: still there. 31: gone, through the time-ordered stack, with no model call.
    const mid = H.after(c, 29);
    assert.equal(feat(H.view(c, mid), 'fins'), 'webbed green fins along both forearms');
    const end = H.after(c, 2);
    const gone = H.view(c, end);
    assert.equal(feat(gone, 'fins'), undefined);
    assert.equal(feat(gone, 'hair'), 'two copper braids wound tight at the crown');
    assert.doesNotMatch(H.row(c, end, 'Features')?.value ?? '', /fins/);
});

test('a lasting new part (a tail, set) stays; a later "tails" add is an add on that tail, shown in Looks', async () => {
    const { c } = H.inn();
    await H.kept(c, 1, { op: 'set', target: 'tail', intent: 'grew a tail', text: 'a long copper-furred tail', why: 'a spell' });
    const i = H.after(c, 10);
    await H.kept(c, i, { op: 'add', target: 'tails', intent: 'tail singed', text: 'singed at the tip', lasts: '1h' });
    const [o] = H.ownersOn(c, i);
    assert.equal(o.target, 'appearance.features.tail', '"tails" is the tail she now has');
    assert.equal(o.op, 'add', 'an add on a part she has stays an add');
    const p = H.view(c, i);
    assert.equal(feat(p, 'tail'), 'a long copper-furred tail');
    assert.match(p.looks, /\(now singed at the tip\)$/);
    assert.equal(H.npcMod.featureList({ appearance: p.appearance, modifiers: [{ target: o.target, text: 'singed at the tip' }] }).split('; ').at(-1), 'tail: a long copper-furred tail (now singed at the tip)');
    const later = H.after(c, 600);
    assert.equal(feat(H.view(c, later), 'tail'), 'a long copper-furred tail', 'lasting');
});

test('tracker near-duplicate: "Tails" when she has a tail is that tail (no second row, not "new feature")', async () => {
    await withFeatures({ tail: 'a stub of a tail' }, async () => {
        const { c } = H.inn();
        await H.track(1, { id: 'hesk', action: 'appearance', op: 'set', target: 'Tails', intent: 'tail grows', text: 'a long tail', lasts: '1h' });
        const o = H.ownerOn(c, 1);
        assert.equal(o.target, 'appearance.features.tail');
        const text = cardText(c, 1);
        assert.match(text, /Hesk: tail changed \(for 1h\)/, text);
        assert.doesNotMatch(text, /new feature/);
    });
});

test('tracker reserved name and unknown field: notes, with the warning in the Activity log', async () => {
    for (const [target, why] of [['features.height', '"height" is a reserved name'], ['appearance.bogus', 'not a known field']]) {
        const { c } = H.inn();
        await H.track(1, { id: 'hesk', action: 'appearance', op: 'add', target, intent: 'odd change', text: 'something odd', lasts: '1h' });
        assert.equal(H.ownerOn(c, 1).target, 'appearance.notes', target);
        assert.ok(warnsOn(c, 1).includes(`Warning: Hesk: unknown target "${target}" (${why}); fell back to appearance.notes`), JSON.stringify(warnsOn(c, 1)));
    }
});

test('tracker at the feature limit: a new part falls back to notes with the limit warning; two new parts in one answer count toward it', async () => {
    assert.equal(Object.keys(H.HESK.appearance.features).length, 3, 'hair, face, eyes');
    const nine = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`part${i}`, 'x']));
    await withFeatures(nine, async () => { // 3 + 9 = 12
        const { c } = H.inn();
        await H.track(1, { id: 'hesk', action: 'appearance', ...FINS });
        assert.equal(H.ownerOn(c, 1).target, 'appearance.notes');
        assert.ok(warnsOn(c, 1).includes('Warning: Hesk: unknown target "fins" (already 12 features, the limit); fell back to appearance.notes'), JSON.stringify(warnsOn(c, 1)));
    });
    const eight = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`part${i}`, 'x']));
    await withFeatures(eight, async () => { // 11: one more fits
        const { c } = H.inn();
        await H.track(1, { id: 'hesk', action: 'appearance', ...FINS }, { id: 'hesk', action: 'appearance', op: 'set', target: 'horns', intent: 'horns', text: 'two ram horns', lasts: '30m' });
        const targets = H.ownersOn(c, 1).map(s => s.target).sort();
        assert.deepEqual(targets, ['appearance.features.fins', 'appearance.notes']);
        assert.ok(warnsOn(c, 1).some(w => /unknown target "horns" \(already 12 features, the limit\)/.test(w)), JSON.stringify(warnsOn(c, 1)));
    });
});

test('two adds on the same new part in one answer are one card, their phrases joined', async () => {
    const { c } = H.inn();
    await H.track(1, { id: 'hesk', action: 'appearance', ...FINS }, { id: 'hesk', action: 'appearance', op: 'add', target: 'features.fins', intent: 'fins glow', text: 'glowing faintly', lasts: '30m' });
    const list = H.ownersOn(c, 1);
    assert.equal(list.length, 1);
    assert.equal(list[0].target, 'appearance.features.fins');
    assert.equal(list[0].op, 'set');
    assert.equal(list[0].committed?.text ?? list[0].candidate?.text ?? list[0].text, 'webbed green fins along both forearms, glowing faintly');
});

test('an item name is the clothes, never a new feature: remove takes it off, add goes to the outfit note', async () => {
    const worn = H.HESK.outfit.worn ?? [];
    const item = worn[0];
    assert.ok(item?.id, 'Hesk wears something');
    const name = item.garment ?? item.text;
    const { c } = H.inn();
    await H.track(1, { id: 'hesk', action: 'appearance', op: 'add', target: name, intent: 'torn', text: 'torn at the hem', lasts: '1h' });
    assert.equal(H.ownerOn(c, 1).target, 'outfit.note');
    const { c: c2 } = H.inn();
    await H.track(1, { id: 'hesk', action: 'appearance', op: 'remove', target: name, intent: `took off the ${name}` });
    assert.equal(H.ownerOn(c2, 1).target, `outfit.worn.${item.id}`);
});

// ------------------------------------------------------------------ the tracker prompt
test('the tracker prompt: one body part is set/add on that part\'s key, never full; the Targets list says a new body part may be named', async () => {
    const h = H.inn();
    const reads = [];
    const model = h.c.generateRaw;
    h.c.generateRaw = async args => { if (isTrackerCall(args)) { reads.push(String(args?.prompt ?? '')); return H.NOTHING; } return model(args); };
    h.c.chat.push({ is_user: true, mes: 'I cast a spell on her.', swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_intent_checked: true } });
    h.c.chat.push({ is_user: false, mes: 'Fins sprout along her forearms.', swipe_id: 0, swipes: ['Fins sprout along her forearms.'], swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: 'fins' } });
    await H.discovery.onReplyForFlags(h.c.chat.length - 1);
    assert.equal(reads.length, 1);
    const p = reads[0];
    assert.match(p, /A change to one body part \(growing a tail, fins or horns, new genitals, a bigger bust, hair dyed black\) is set or add on that part's key, never full\./);
    assert.match(p, /or the name of a body part they do not have yet \(tail, fins\), which becomes a new key\./);
    assert.match(p, /Targets: [^\n]*hair: [^\n]*; or a new body part by name \(tail, fins\)\./);
    H.ext.setPrompts(H.PROMPTS);
    assert.match(targetIndex({ appearance: H.HESK.appearance }), /; or a new body part by name \(tail, fins\)$/);
});

// ------------------------------------------------------------------ Ast r1 blocker: a stored target is replayed as it was resolved
/** Hesk's live appearance and the replay's target warnings, with cast-file activeEffects `fx` carried into a fresh chat. */
async function carried(features, fx) {
    const had = H.HESK.appearance.features;
    H.HESK.appearance.features = { ...had, ...features };
    try {
        const { c } = H.inn(() => '{}', { effects: fx });
        const i = H.after(c, 1);
        const p = H.view(c, i);
        const replay = await import('../../extension/replay.mjs');
        const v = replay.projectAppearance({ pinned: p.pinned }, [...replay.importedOwners(c.chat, p.id)], [], H.elapsedAt(c, i));
        return { features: p.appearance?.features ?? {}, warnings: v.live.warnings ?? [] };
    } finally { H.HESK.appearance.features = had; }
}

test('Ast r1 blocker: a stored remove of a feature an earlier change in the same walk created keeps its target (no "no such feature" warning)', async () => {
    const r = await carried({}, [
        { op: 'set', target: 'fins', text: 'blue fins', intent: 'grew fins', remaining: 600 },
        { op: 'remove', target: 'appearance.features.fins', text: 'fins', intent: 'cut fins', remaining: 600 },
    ]);
    assert.deepEqual(r.warnings, [], 'no fallback warning on replay');
    assert.equal(r.features.fins, 'blue fins');
    // The composer has never taken a feature off on remove (master is the same): the fins stay.
});

test('a stored plain body-part name at the 12-feature limit is still the new feature (the limit is checked only when the change is made)', async () => {
    const nine = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`part${i}`, 'x'])); // hair, face, eyes + 9 = 12
    const r = await carried(nine, [{ op: 'set', target: 'fins', text: 'blue fins', intent: 'grew fins', remaining: 600 }]);
    assert.equal(Object.keys(r.features).length, 13, JSON.stringify(Object.keys(r.features)));
    assert.equal(r.features.fins, 'blue fins');
    assert.deepEqual(r.warnings, []);
});

test('Ast r1 blocker: a stored set on a key that is a near-duplicate of a base key is replayed on its own key, not retargeted', async () => {
    const r = await carried({ tail: 'a stub of a tail' }, [
        { op: 'set', target: 'appearance.features.tails', text: 'two long tails', intent: 'grew two tails', remaining: 600 },
    ]);
    assert.equal(r.features.tails, 'two long tails', JSON.stringify(r.features));
    assert.equal(r.features.tail, 'a stub of a tail');
    assert.deepEqual(r.warnings, []);
    // A stored canonical path with a reserved-looking or invalid key is not accepted as-is.
    assert.equal(resolveTarget('appearance.features.9lives', {}, { op: 'set', stored: true }).target, 'appearance.notes');
    const long = `appearance.features.${'a'.repeat(41)}`;
    assert.equal(resolveTarget(long, {}, { op: 'set', stored: true }).target, 'appearance.notes', 'a stored key over 40 characters is not a valid key');
    // At creation (not stored) the checks still apply.
    assert.match(resolveTarget('appearance.features.fins', {}, { op: 'remove' }).warning, /no such feature to remove/);
});
