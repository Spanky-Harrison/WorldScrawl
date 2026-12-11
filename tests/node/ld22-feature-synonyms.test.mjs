// LD-22: an explicit, sure-shot synonym list for body parts/features (rule 3, after LD-21's same key / same name form).
// Through the real tracker handler (applyTrackerResult), the real card (renderPatchCards), approve (decideNpc), the Cast pane
// rows and the composer's stored replay, on Hesk in a fresh chat (ld20-harness).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as H from './ld20-harness.mjs';
const { resolveTarget, synonymFeatureKey, nameForm } = await import('../../extension/npceffects.mjs');
const { FEATURE_SYNONYM_GROUPS } = await import('../../plugin/shared/feature-synonyms.mjs');

const warnsOn = (c, i) => (c.chat[i].extra.worldscrawl_npcwarn ?? []).map(w => w.text);
const cardText = (c, i) => H.mesEl(H.draw(c), i)?.querySelector('.worldscrawl_npcpending')?.textContent ?? '';
const feat = (p, k) => { const v = p?.appearance?.features?.[k]; return typeof v === 'string' ? v : v?.text; };
async function withFeatures(extra, fn) {
    const had = H.HESK.appearance.features;
    H.HESK.appearance.features = { ...had, ...extra };
    try { return await fn(); } finally { H.HESK.appearance.features = had; }
}
const P = { appearance: { features: { hair: 'copper braids', eyes: 'grey', breasts: 'heavy' } } };

// ------------------------------------------------------------------ the list itself
test('the synonym list: sure-shot groups only; no word is in two groups; the left-out words are not in it', () => {
    assert.deepEqual(FEATURE_SYNONYM_GROUPS, [['breasts', 'bust', 'bosom'], ['navel', 'belly_button'], ['armpit', 'underarm']]);
    const seen = new Map();
    for (const g of FEATURE_SYNONYM_GROUPS) for (const w of g) {
        const f = nameForm(w);
        assert.ok(!seen.has(f), `${w} is in two groups`);
        seen.set(f, g);
    }
    for (const w of ['chest', 'pecs', 'crest', 'mane', 'belly', 'stomach', 'abdomen', 'tummy', 'butt', 'buttocks', 'behind', 'rear', 'crotch', 'groin',
        'privates', 'member', 'penis', 'cock', 'fangs', 'teeth', 'claws', 'nails', 'paws', 'feet', 'snout', 'nose', 'locks', 'hair']) {
        assert.ok(!seen.has(nameForm(w)), `${w} must not be a synonym`);
    }
});

// ------------------------------------------------------------------ resolveTarget (the rules)
test('rule 3: a sure-shot synonym of one key the person has is that key, and says it was redirected; plurals and case too', () => {
    for (const t of ['bust', 'Bust', 'bosom', 'busts', 'features.bust', 'appearance.features.Bosom', 'appearance.bust']) {
        const from = /bosom/i.test(t) ? 'bosom' : /busts/i.test(t) ? 'busts' : 'bust';
        assert.deepEqual(resolveTarget(t, P, { op: 'set' }), { target: 'appearance.features.breasts', synonym: { from, to: 'breasts' } }, t);
    }
    assert.deepEqual(resolveTarget('Belly-Buttons', { appearance: { features: { navel: 'small' } } }, { op: 'add' }), { target: 'appearance.features.navel', synonym: { from: 'belly buttons', to: 'navel' } });
    assert.deepEqual(resolveTarget('underarm', { appearance: { features: { armpit: 'x' } } }, { op: 'add' }), { target: 'appearance.features.armpit', synonym: { from: 'underarm', to: 'armpit' } });
    // The other way round: the person has "bust", the tracker says "breasts".
    assert.deepEqual(resolveTarget('breasts', { appearance: { features: { bust: 'x' } } }, { op: 'add' }), { target: 'appearance.features.bust', synonym: { from: 'breasts', to: 'bust' } });
    // A remove of a synonym is a remove of the key she has.
    assert.equal(resolveTarget('bust', P, { op: 'remove' }).target, 'appearance.features.breasts');
});

test('a word in no group is a new feature, even next to a related key: chest, crest, mane, belly, member', () => {
    const cases = [['chest', 'breasts'], ['crest', 'chest'], ['chest', 'crest'], ['mane', 'hair'], ['belly', 'navel'], ['stomach', 'navel'], ['member', 'penis'],
        ['pecs', 'breasts'], ['butt', 'buttocks'], ['paws', 'feet'], ['brests', 'breasts']];
    for (const [name, key] of cases) {
        assert.deepEqual(resolveTarget(name, { appearance: { features: { [key]: 'x' } } }, { op: 'add' }), { target: `appearance.features.${name}`, newFeature: true }, `${name} next to ${key}`);
    }
});

test('the person has none of the group: the typed name is a new feature under its own key (not renamed to a group word)', () => {
    for (const t of ['bust', 'bosom', 'belly_button', 'underarm']) {
        assert.deepEqual(resolveTarget(t, { appearance: { features: { hair: 'x' } } }, { op: 'set' }), { target: `appearance.features.${t}`, newFeature: true }, t);
    }
    assert.equal(synonymFeatureKey('bust', { hair: 'x' }), null);
});

test('two keys of one group: exact or form match wins; otherwise notes with a warning, no guessing', () => {
    const two = { appearance: { features: { breasts: 'a', bust: 'b' } } };
    assert.deepEqual(resolveTarget('bust', two, { op: 'set' }), { target: 'appearance.features.bust' });
    assert.deepEqual(resolveTarget('Busts', two, { op: 'set' }), { target: 'appearance.features.bust' });
    assert.deepEqual(resolveTarget('breasts', two, { op: 'set' }), { target: 'appearance.features.breasts' });
    const r = resolveTarget('bosom', two, { op: 'set' });
    assert.equal(r.target, 'appearance.notes');
    assert.equal(r.warning, 'unknown target "bosom" ("bosom" is a synonym of more than one of their features: breasts, bust); fell back to appearance.notes');
    assert.ok(!r.newFeature && !r.synonym);
    assert.equal(resolveTarget('appearance.bosom', two, { op: 'set' }).target, 'appearance.notes');
    // Two keys that are the same name form (bust, Busts) are one key to rule 2, not two.
    assert.deepEqual(resolveTarget('bosom', { appearance: { features: { bust: 'a' } } }, { op: 'set' }), { target: 'appearance.features.bust', synonym: { from: 'bosom', to: 'bust' } });
});

test('stored replays do not re-run synonyms: a stored plain "bust" or canonical appearance.features.bust stays bust next to breasts', () => {
    assert.deepEqual(resolveTarget('appearance.features.bust', P, { op: 'set', stored: true }), { target: 'appearance.features.bust' });
    assert.deepEqual(resolveTarget('bust', P, { op: 'set', stored: true }), { target: 'appearance.features.bust', newFeature: true });
    assert.deepEqual(resolveTarget('features.bosom', P, { op: 'add', stored: true }), { target: 'appearance.features.bosom', newFeature: true });
    // Rules 1 and 2 still run on a stored plain name, as in LD-21.
    assert.equal(resolveTarget('Breasts', P, { op: 'set', stored: true }).target, 'appearance.features.breasts');
});

// ------------------------------------------------------------------ through the tracker, the card, approve and the Cast pane
const BUST = { op: 'set', target: 'bust', intent: 'bust grows', text: 'fuller and heavier', lasts: '1h', why: 'a spell' };

test('tracker "bust" when she has breasts: stored on appearance.features.breasts; the card says "breasts changed (bust → breasts)"; approve changes breasts, no bust row', async () => {
    await withFeatures({ breasts: 'heavy' }, async () => {
        const { c } = H.inn();
        await H.track(1, { id: 'hesk', action: 'appearance', ...BUST });
        const o = H.ownerOn(c, 1);
        assert.equal(o.target, 'appearance.features.breasts');
        assert.deepEqual(o.candidate.synonym, { from: 'bust', to: 'breasts' });
        const text = cardText(c, 1);
        assert.match(text, /Hesk: breasts changed \(bust → breasts\) \(for 1h\)/, text);
        assert.doesNotMatch(text, /new feature/);
        assert.deepEqual(warnsOn(c, 1).filter(w => /unknown target/.test(w)), []);
        const r = H.scene.decideNpc(c.chat, o.identity, o.decisionRev, 'approve', { token: o.candidate.token, elapsed: H.elapsedAt(c, 1) });
        assert.ok(r.ok, JSON.stringify(r));
        const p = H.view(c, 1);
        assert.match(feat(p, 'breasts') ?? '', /fuller and heavier/, JSON.stringify(p.appearance.features));
        assert.equal(feat(p, 'bust'), undefined);
        assert.doesNotMatch(H.row(c, 1, 'Features')?.value ?? '', /(^|; )bust:/);
    });
});

test('tracker "bosom" prefixed, add: same redirect, shown on the card', async () => {
    await withFeatures({ breasts: 'heavy' }, async () => {
        const { c } = H.inn();
        await H.track(1, { id: 'hesk', action: 'appearance', op: 'add', target: 'features.bosom', intent: 'freckles', text: 'freckled', lasts: '1h' });
        assert.equal(H.ownerOn(c, 1).target, 'appearance.features.breasts');
        assert.match(cardText(c, 1), /breasts changed \(bosom → breasts\)/);
    });
});

test('tracker "bust" when she has no breasts: a new feature "bust" under its own key, card "Bust (new feature)", no redirect', async () => {
    const { c } = H.inn();
    await H.track(1, { id: 'hesk', action: 'appearance', ...BUST });
    const o = H.ownerOn(c, 1);
    assert.equal(o.target, 'appearance.features.bust');
    assert.equal(o.candidate.synonym, undefined);
    const text = cardText(c, 1);
    assert.match(text, /Hesk: Bust \(new feature\) \(for 1h\)/, text);
    assert.doesNotMatch(text, /→/);
});

test('tracker "chest" when she has breasts: a new feature chest (chest is not a synonym), no redirect on the card', async () => {
    await withFeatures({ breasts: 'heavy' }, async () => {
        const { c } = H.inn();
        await H.track(1, { id: 'hesk', action: 'appearance', op: 'set', target: 'chest', intent: 'tattoo', text: 'inked', lasts: '1h' });
        assert.equal(H.ownerOn(c, 1).target, 'appearance.features.chest');
        const text = cardText(c, 1);
        assert.match(text, /Chest \(new feature\)/, text);
        assert.doesNotMatch(text, /→/);
    });
});

test('tracker "bosom" when she has both breasts and bust: notes, with the warning in the Activity log', async () => {
    await withFeatures({ breasts: 'heavy', bust: 'full' }, async () => {
        const { c } = H.inn();
        await H.track(1, { id: 'hesk', action: 'appearance', op: 'add', target: 'bosom', intent: 'wet', text: 'wet', lasts: '1h' });
        assert.equal(H.ownerOn(c, 1).target, 'appearance.notes');
        assert.ok(warnsOn(c, 1).includes('Warning: Hesk: unknown target "bosom" ("bosom" is a synonym of more than one of their features: breasts, bust); fell back to appearance.notes'), JSON.stringify(warnsOn(c, 1)));
        assert.doesNotMatch(cardText(c, 1), /→/);
    });
});

test('same message: a new "bust" then "breasts" land on one card (the pending new feature counts as one she has)', async () => {
    const { c } = H.inn();
    await H.track(1, { id: 'hesk', action: 'appearance', op: 'set', target: 'bust', intent: 'bust grows', text: 'fuller', lasts: '1h' },
        { id: 'hesk', action: 'appearance', op: 'add', target: 'breasts', intent: 'gleam', text: 'gleaming', lasts: '1h' });
    const list = H.ownersOn(c, 1);
    assert.equal(list.length, 1, JSON.stringify(list.map(s => s.target)));
    assert.equal(list[0].target, 'appearance.features.bust');
    assert.match(cardText(c, 1), /Hesk: Bust \(new feature\) \(breasts → bust\) \(for 1h\)/, cardText(c, 1));
});

// ------------------------------------------------------------------ stored replay through the composer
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

test('a stored "bust" carried in from the cast file is replayed as bust next to a base breasts (no synonym redirect on replay)', async () => {
    for (const target of ['bust', 'appearance.features.bust']) {
        const r = await carried({ breasts: 'heavy' }, [{ op: 'set', target, text: 'fuller', intent: 'bust grows', remaining: 600 }]);
        assert.equal(r.features.bust, 'fuller', `${target}: ${JSON.stringify(r.features)}`);
        assert.equal(r.features.breasts, 'heavy', target);
        assert.deepEqual(r.warnings, [], target);
    }
});
