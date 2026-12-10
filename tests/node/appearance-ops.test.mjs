// LD-7 M2: keyed appearance composer (proposal §4.2, build-plan §M2). Engine-only: no model, no handlers.
import './ststub.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
    resolveTarget, opActive, composeAppearance, assembleLooks, renderValue,
    fallbackLooks, suggestGistFrom, firstClause, featureText,
} from '../../extension/npceffects.mjs';

const HESK = {
    appearance: {
        gist: 'big woman, copper braids',
        gistFrom: ['build', 'hair'],
        features: {
            build: 'a big, raw-boned woman',
            hair: 'two copper braids wound tight at the crown',
            eyes: 'pale and watchful',
        },
        notes: '',
        marks: [{ id: 'brow', at: ['eye_l'], text: 'a thin brow-scar' }],
    },
    worn: [{ id: 'dress', garment: 'peasant_dress', color: 'black', material: 'wool' }, { id: 'apron', garment: 'apron', color: 'brown', material: 'leather' }],
    carried: [{ id: 'keys', text: 'a ring of keys' }],
    outfitNote: "Widow's black, leather apron.",
};

const at = (start, extra = {}) => ({ start, ...extra });
const add = (target, text, start, lasts) => at(start, { op: 'add', target, text, lasts });
const set = (target, text, start, lasts) => at(start, { op: 'set', target, text, lasts });

/** The key the composer asks the model under for these ops (LD-20: the full run plus its input fingerprint). */
const pendingKey = (ops, at = 30) => composeAppearance(HESK, ops, { elapsed: at, person: HESK }).key;

test('resolveTarget: a known feature name, aliases, a new body part (LD-21), and an unknown field falls back to notes with a warning', () => {
    assert.deepEqual(resolveTarget('hair', HESK), { target: 'appearance.features.hair' });
    assert.deepEqual(resolveTarget('features.hair', HESK), { target: 'appearance.features.hair' });
    assert.equal(resolveTarget('notes').target, 'appearance.notes');
    assert.equal(resolveTarget('gist').target, 'appearance.gist');
    // LD-21: a body part she does not have is a new feature, not a notes fallback.
    assert.deepEqual(resolveTarget('fins', HESK, { op: 'add' }), { target: 'appearance.features.fins', newFeature: true });
    const miss = resolveTarget('appearance.fins', HESK, { op: 'add' });
    assert.equal(miss.target, 'appearance.notes');
    assert.match(miss.warning, /unknown target "appearance\.fins" \(not a known field\); fell back to appearance\.notes/);
    const empty = resolveTarget('');
    assert.equal(empty.target, 'appearance.notes');
    assert.match(empty.warning, /missing target/);
});

test('soaked hair add 2h is rendered, expires exactly, and does not need a model', () => {
    const ops = [add('hair', 'soaked, plastered to her neck', 100, 120)];
    const mid = composeAppearance(HESK, ops, { elapsed: 100 + 119 * 60, person: HESK });
    assert.equal(mid.needsModel, false);
    assert.equal(mid.how, 'engine');
    assert.deepEqual(mid.modifiers.map(m => m.text), ['soaked, plastered to her neck']);
    assert.equal(renderValue(featureText(mid.appearance.features.hair), mid.modifiers.filter(m => m.target.endsWith('.hair')).map(m => m.text)),
        'two copper braids wound tight at the crown (now soaked, plastered to her neck)');
    assert.match(mid.looks, /copper braids \(now soaked, plastered to her neck\)/);
    const end = composeAppearance(HESK, ops, { elapsed: 100 + 120 * 60, person: HESK });
    assert.equal(end.modifiers.length, 0);
    assert.equal(end.looks, 'big woman, copper braids');
    assert.equal(featureText(end.appearance.features.hair), 'two copper braids wound tight at the crown');
});

test('two overlapping temporary sets: the latest wins; when it expires the earlier one shows again', () => {
    const ops = [set('hair', 'dyed ash-blonde', 0, 180), set('hair', 'shaved to a dark stubble', 60, 60)];
    const during = composeAppearance(HESK, ops, { elapsed: 60 + 30 * 60, person: HESK });
    assert.equal(featureText(during.appearance.features.hair), 'shaved to a dark stubble');
    const after = composeAppearance(HESK, ops, { elapsed: 60 + 60 * 60, person: HESK });
    assert.equal(featureText(after.appearance.features.hair), 'dyed ash-blonde');
    const done = composeAppearance(HESK, ops, { elapsed: 180 * 60, person: HESK });
    assert.equal(featureText(done.appearance.features.hair), 'two copper braids wound tight at the crown');
});

test('add appends: two active phrases both render in start order; expiry removes only that phrase', () => {
    const ops = [add('hair', 'soaked', 0, 60), add('hair', 'tied back with twine', 10, 180)];
    const both = composeAppearance(HESK, ops, { elapsed: 30 * 60, person: HESK });
    assert.deepEqual(both.modifiers.map(m => m.text), ['soaked', 'tied back with twine']);
    assert.equal(renderValue(featureText(both.appearance.features.hair), both.modifiers.map(m => m.text)),
        'two copper braids wound tight at the crown (now soaked, tied back with twine)');
    const after = composeAppearance(HESK, ops, { elapsed: 60 * 60, person: HESK });
    assert.deepEqual(after.modifiers.map(m => m.text), ['tied back with twine']);
});

test('a full-scope transformation needs the model exactly once per effect set and reuses the cache', () => {
    const ops = [{ op: 'full', intent: 'turned into a gnoll', start: 0, lasts: 240 }];
    const pending = composeAppearance(HESK, ops, { elapsed: 10, person: HESK });
    assert.equal(pending.needsModel, true);
    assert.equal(pending.how, 'pending');
    assert.equal(pending.key, pendingKey(ops));
    assert.equal(pending.pendingRun.key, pending.key);
    const cache = { [pending.key]: { appearance: { gist: 'a hyena-headed woman', features: { hair: 'a dark mane' } } } };
    const hit = composeAppearance(HESK, ops, { elapsed: 10, caches: cache, person: HESK });
    assert.equal(hit.needsModel, false);
    assert.equal(hit.how, 'reuse');
    assert.equal(hit.appearance.gist, 'a hyena-headed woman');
    assert.equal(featureText(hit.appearance.features.hair), 'a dark mane');
});

test('Looks is the gist plus up to 3 modifier phrases; a fourth is dropped', () => {
    assert.equal(assembleLooks('copper braids', ['soaked', 'a split lip', 'muddy hem', 'forgotten']),
        'copper braids (now soaked, a split lip, muddy hem)');
    assert.equal(assembleLooks('', ['soaked']), 'now soaked');
});

test('suggestGistFrom: content-word overlap, no model; firstClause cuts at a period', () => {
    assert.deepEqual(suggestGistFrom('big woman, copper braids', HESK.appearance.features).sort(), ['build', 'hair', 'notes']);
    assert.equal(firstClause('two copper braids wound tight at the crown. A few loose strands.'), 'two copper braids wound tight at the crown');
});

test('stale gist: a temporary set on a gistFrom key uses the fallback line and is not a lasting stale badge', () => {
    const ops = [set('hair', 'dyed ash-blonde, cropped above the ear', 0, 120)];
    const r = composeAppearance(HESK, ops, { elapsed: 10, person: HESK });
    assert.equal(r.staleGist, false);
    assert.equal(r.fallback, true);
    assert.equal(r.needsModel, false);
    assert.equal(r.looks, fallbackLooks(r.appearance, r.appearance.gistFrom, []));
    assert.match(r.looks, /dyed ash-blonde, cropped above the ear/);
    assert.doesNotMatch(r.looks, /copper braids/);
});

test('stale gist: a lasting set on a gistFrom key raises the stale badge and uses the fallback meanwhile', () => {
    const ops = [set('hair', 'cropped close, the copper gone', 0, null)];
    const r = composeAppearance(HESK, ops, { elapsed: 10, person: HESK });
    assert.equal(r.staleGist, true);
    assert.equal(r.fallback, true);
    assert.equal(r.needsModel, false);
    assert.match(r.looks, /cropped close, the copper gone/);
});

test('a temporary remove of a worn item is restored on expiry', () => {
    const ops = [{ op: 'remove', target: 'outfit.worn.apron', start: 0, lasts: 60 }];
    const mid = composeAppearance(HESK, ops, { elapsed: 10, person: HESK });
    assert.deepEqual(mid.worn.map(w => w.id), ['dress']);
    const end = composeAppearance(HESK, ops, { elapsed: 60 * 60, person: HESK });
    assert.deepEqual(end.worn.map(w => w.id), ['dress', 'apron']);
});

test('marks+ stores the phrase and its where; worn+ appends an item', () => {
    const ops = [
        { op: 'add', target: 'marks+', text: 'a split lip', where: 'on her lip', start: 0, lasts: '2d', markId: 'lip' },
        { op: 'add', target: 'worn+', text: { garment: 'cloak', color: 'brown', material: 'wool', id: 'cloak' }, start: 0 },
    ];
    const r = composeAppearance(HESK, ops.map(o => ({ ...o, lasts: o.lasts === '2d' ? 2 * 24 * 60 : o.lasts })), { elapsed: 10, person: HESK });
    assert.ok(r.appearance.marks.some(m => m.id === 'lip' && m.text === 'a split lip' && m.where === 'on her lip' && m.at === undefined), 'plain words go in where; at is zones only');
    assert.ok(r.worn.some(w => w.id === 'cloak' && w.garment === 'cloak'));
});

test('opActive: a lasts window is closed on the end second (exact expiry)', () => {
    const o = { lasts: 60, start: 100 };
    assert.equal(opActive(o, 100), true);
    assert.equal(opActive(o, 100 + 60 * 60 - 1), true);
    assert.equal(opActive(o, 100 + 60 * 60), false);
    assert.equal(opActive({ lasts: null, start: 0 }, 1e9), true);
});

test('stale gist: a later lasting set on the gist itself (Rewrite gist) clears the badge and uses the new line', () => {
    const ops = [
        set('hair', 'cropped close, the copper gone', 0, null),
        set('appearance.gist', 'big woman, hair cropped close', 10, null),
    ];
    const r = composeAppearance(HESK, ops, { elapsed: 20, person: HESK });
    assert.equal(r.staleGist, false);
    assert.equal(r.fallback, false);
    assert.equal(r.looks, 'big woman, hair cropped close');
    assert.equal(r.appearance.gist, 'big woman, hair cropped close');
});

test('modifierRows: a winning set and each add carry identity for Cast-pane Undo', () => {
    const ident = { owner: 'o1', message: 'm', swipe: 0, npc: 'hesk', domain: 'appearance', chat: 'c' };
    const ops = [
        { op: 'set', target: 'hair', text: 'cropped close', start: 0, lasts: null, owner: 'o1', identity: ident, decisionRev: 1, intent: 'a haircut' },
        { op: 'add', target: 'hair', text: 'soaked', start: 5, lasts: 120, owner: 'o2', identity: { ...ident, owner: 'o2' }, decisionRev: 1, intent: 'rain' },
    ];
    const r = composeAppearance(HESK, ops, { elapsed: 10, person: HESK });
    const rows = r.modifierRows;
    assert.ok(rows.some(m => m.op === 'set' && m.target === 'appearance.features.hair' && m.owner === 'o1' && m.identity.owner === 'o1' && m.text === 'cropped close'));
    assert.ok(rows.some(m => m.op === 'add' && m.text === 'soaked' && m.owner === 'o2'));
    assert.ok(r.modifiers.some(m => m.text === 'soaked' && m.owner === 'o2'), 'Looks phrases stay adds-only, with identity');
});

test('normalizeAppearanceItem: fields/scope leftovers, intent as text, passing moments stay empty', async () => {
    const { normalizeAppearanceItem, passingMomentIntent } = await import('../../extension/npceffects.mjs');
    const body = normalizeAppearanceItem({ action: 'appearance', intent: 'braids tied back', fields: 'body', lasts: '2h' });
    assert.equal(body.op, 'add');
    assert.equal(body.target, 'appearance.notes');
    assert.equal(body.text, 'braids tied back');
    const full = normalizeAppearanceItem({ action: 'appearance', intent: 'turned into a gnoll', fields: 'body', scope: 'full' });
    assert.equal(full.op, 'full');
    assert.equal(full.target, 'appearance');
    const outfit = normalizeAppearanceItem({ action: 'appearance', intent: 'hem soaked', fields: 'outfit', text: 'hem soaked from the river' });
    assert.equal(outfit.target, 'outfit.note');
    assert.equal(outfit.text, 'hem soaked from the river');
    assert.equal(passingMomentIntent('holding a list'), true);
    const moment = normalizeAppearanceItem({ action: 'appearance', intent: 'holding a list', fields: 'body,outfit', scope: 'light' });
    assert.equal(moment.text, '');
    assert.equal(moment.target, 'appearance.notes');
});

test('the run key is the full run on its input: a set after it does not change the key, a set before it does (LD-20 item 8)', () => {
    const full = { op: 'full', intent: 'turned into a gnoll', start: 0, lasts: 240 };
    const hair = set('hair', 'soaked and plastered', 10, 60);
    const eyes = set('eyes', 'bright gold', 20, 120);
    const addOn = add('hair', 'tied back', 15, 30);
    assert.equal(pendingKey([full, hair]), pendingKey([full]));
    assert.equal(pendingKey([full, eyes]), pendingKey([full]));
    assert.equal(pendingKey([full, hair, addOn]), pendingKey([full]));
    assert.notEqual(pendingKey([full]), pendingKey([{ ...full, intent: 'turned into a centaur' }]));
    // A set earlier in time is part of the full's input, so the key carries it.
    const early = set('eyes', 'bright gold', 0, 120), late = { ...full, start: 5 };
    assert.notEqual(pendingKey([early, late]), pendingKey([late]));
});

const GNOLL = { gist: 'a hyena-headed woman', notes: 'a furred gnoll', features: { hair: 'a dark mane', eyes: 'amber' } };

test('pending-card cache: an approved full then a later temporary hair set stays a cache hit; when the set expires the transformation is still visible, not the base', () => {
    const full = { op: 'full', intent: 'turned into a gnoll', start: 0, lasts: 240 };
    const hair = set('hair', 'soaked and plastered', 10, 60);
    // Cache written the way production writes it: the pending run's key with the ops present at write time.
    const writtenWithSet = { [pendingKey([full, hair])]: { appearance: GNOLL } };
    const during = composeAppearance(HESK, [full, hair], { elapsed: 10 + 30 * 60, caches: writtenWithSet, person: HESK });
    assert.equal(during.needsModel, false, 'a later set does not miss the cache');
    assert.equal(during.how, 'reuse');
    assert.equal(during.appearance.gist, 'a hyena-headed woman');
    assert.equal(featureText(during.appearance.features.hair), 'soaked and plastered');

    const after = composeAppearance(HESK, [full, hair], { elapsed: 10 + 60 * 60, caches: writtenWithSet, person: HESK });
    assert.equal(after.needsModel, false, 'an expiring set does not bust the cache');
    assert.equal(after.how, 'reuse');
    assert.equal(after.appearance.gist, 'a hyena-headed woman', 'the transformation stays; the view does not fall back to the base');
    assert.equal(featureText(after.appearance.features.hair), 'a dark mane', 'hair returns to the full payload, not the base copper braids');
    assert.doesNotMatch(after.looks, /copper braids/);
});

test('pending-card cache: an unrelated later eyes set does not need a second rewrite', () => {
    const full = { op: 'full', intent: 'turned into a gnoll', start: 0, lasts: 240 };
    const eyes = set('eyes', 'bright gold', 20, 120);
    const cache = { [pendingKey([full])]: { appearance: GNOLL } };
    const later = composeAppearance(HESK, [full, eyes], { elapsed: 20 + 10 * 60, caches: cache, person: HESK });
    assert.equal(later.needsModel, false, 'a later eyes set does not trigger a second call');
    assert.equal(later.how, 'reuse');
    assert.equal(later.appearance.gist, 'a hyena-headed woman');
    assert.equal(featureText(later.appearance.features.eyes), 'bright gold');
});

test('replay explicitResult: an approved full then a later temporary set, then that set expiring, keeps the transformation with no model', async () => {
    const { explicitResult } = await import('../../extension/replay.mjs');
    // LD-20 r1 blocker 1: a result on the op is used only for the run it was written for (resultKey = that run's key).
    const { composeAppearance } = await import('../../extension/npceffects.mjs');
    const resultKey = composeAppearance(HESK, [{ op: 'full', intent: 'turned into a gnoll', start: 0, lasts: 240 }], { elapsed: 0 }).runs[0].key;
    const full = { op: 'full', intent: 'turned into a gnoll', start: 0, lasts: 240, result: { appearance: GNOLL }, resultKey };
    const hair = set('hair', 'soaked and plastered', 10, 60);
    const during = explicitResult(HESK, [full, hair]);
    assert.ok(during, 'explicitResult is replayable while the set is active');
    assert.equal(during.appearance.gist, 'a hyena-headed woman');
    assert.equal(featureText(during.appearance.features.hair), 'soaked and plastered');
    assert.match(during.looks, /soaked and plastered/);

    const after = explicitResult(HESK, [full]); // the set has expired; liveOps would drop it
    assert.ok(after, 'explicitResult is replayable after the set expires; no model');
    assert.equal(after.appearance.gist, 'a hyena-headed woman', 'the transformation stays');
    assert.equal(featureText(after.appearance.features.hair), 'a dark mane', 'hair returns to the full payload, not the base');
    assert.doesNotMatch(after.looks, /copper braids/);

    const eyes = set('eyes', 'bright gold', 20, 120);
    const later = explicitResult(HESK, [full, eyes]);
    assert.ok(later, 'a later eyes set does not make explicitResult need a model');
    assert.equal(later.appearance.gist, 'a hyena-headed woman');
    assert.equal(featureText(later.appearance.features.eyes), 'bright gold');
});
