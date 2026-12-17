// LD-7 M2: tracker op/target, target index, [look] at a part, through the real handlers.
import { pickPc } from './helpers.mjs';
import './ststub.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { hesk, person } from './fixtures/hesk.v2.mjs';
import { targetIndex, lookPartOf, npcSlices, featureList } from '../../extension/npc.mjs';

const ext = await import('../../extension/index.js');
const { NPC_KEY } = await import('../../extension/npc.mjs');
const { applyTrackerResult } = await import('../../extension/discovery.mjs');
const { decideNpc } = await import('../../extension/scene.mjs');
const { loadCalendar, rememberWorlds } = await import('../../extension/clock.mjs');
const { npcAt } = await import('../../extension/npc.mjs');
await loadCalendar();

const PROMPTS = JSON.parse(fs.readFileSync(new URL('../../plugin/prompts/default.json', import.meta.url), 'utf8'));
const DRESSED = hesk({
    appearance: {
        gist: 'big woman, copper braids',
        gistFrom: ['build', 'hair'],
        features: { build: 'a big, raw-boned woman', hair: 'two copper braids wound tight at the crown', eyes: 'pale and watchful' },
        marks: [{ id: 'brow', at: ['eye_l'], text: 'a thin brow-scar' }],
        notes: 'Tall and raw-boned.',
    },
    outfit: { note: "Widow's black, leather apron.", worn: [{ id: 'dress', garment: 'peasant_dress', color: 'black' }, { id: 'apron', garment: 'apron', color: 'brown' }], carried: [{ id: 'keys', text: 'a ring of keys' }] },
});

function boot() {
    ext.setPrompts(PROMPTS);
    const rec = { ok: true, ...DRESSED, looks: DRESSED.appearance.gist, body: DRESSED.appearance.notes, outfit: DRESSED.outfit.note, worn: DRESSED.outfit.worn, carried: DRESSED.outfit.carried };
    rememberWorlds({ default: 'riverton', worlds: [{ id: 'riverton', name: 'Riverton', cast: [rec] }] });
    const c = SillyTavern.getContext();
    c.chatId = 'm2'; c.getCurrentChatId = () => 'm2';
    c.chatMetadata = { worldscrawl_enabled: true };
    c.saveChat = async () => {}; c.saveSettingsDebounced = () => {}; c.updateMessageBlock = () => {}; c.setExtensionPrompt = () => {};
    const calls = [];
    c.generateRaw = async args => { calls.push(args); return '{"appearance":{"gist":"should not be used"}}'; };
    Object.assign(ext.settings(), { flagNpcs: true, flagTags: true });
    c.chat = pickPc([{ mes: 'The landlady is at the bar.', is_user: false, swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: 'm2' } }]);
    return { c, calls, rec };
}

test('target index: hair, eyes, marks, outfit note, worn items, carried items, clipped per key', () => {
    ext.setPrompts(PROMPTS);
    const line = targetIndex({ appearance: DRESSED.appearance, worn: DRESSED.outfit.worn, carried: DRESSED.outfit.carried });
    assert.match(line, /hair: two copper braids wound tight at the crown/);
    assert.match(line, /eyes: pale and watchful/);
    assert.match(line, /marks: a thin brow-scar/);
    // LD-20 item 1: the item lists are labelled as lists, and the outfit note is always offered for clothing condition.
    // LD-7 M3a: each worn item as colour, material and name with its id in brackets (what an outfit action names).
    assert.match(line, /worn items: black peasant dress \[dress\], brown apron \[apron\]/);
    assert.match(line, /carried items: a ring of keys/);
    assert.match(line, /outfit\.note \(clothing condition\)/);
    const long = targetIndex({ appearance: { features: { hair: 'x'.repeat(80) } } });
    const hair = long.split('; ')[0];
    assert.ok(hair.length < 80, 'clipped to about 60');
    assert.match(hair, /…$/);
});

test('[look] at a part feeds that one feature key (by key name or default at)', () => {
    ext.setPrompts(PROMPTS);
    const p = { id: 'hesk', name: 'Hesk', looks: 'big woman, copper braids', appearance: DRESSED.appearance, modifiers: [] };
    assert.equal(lookPartOf('I look at her hair', p), 'hair');
    assert.equal(lookPartOf('[look] at her brow', p), null); // brow is a mark's at, not a feature at; features have no at here
    assert.equal(lookPartOf('[look] eyes', p), 'eyes');
    const slices = npcSlices([p], { id: 'hesk', depth: 'present' }, { tiers: { hesk: { tier: 'present', why: 'background' } }, lines: { said: 'I look at her hair' } });
    assert.match(slices.npcs_present, /hair: two copper braids/);
    assert.doesNotMatch(slices.npcs_present, /eyes: pale/);
});

test('soaked hair add 2h through applyTrackerResult: no model call; Approve lands the phrase; it expires exactly', async () => {
    const { c, calls } = boot();
    await applyTrackerResult(0, { place: null, wait: null, people: [{ id: 'hesk', action: 'appearance', op: 'add', target: 'hair', text: 'soaked, plastered to her neck', lasts: '2h' }] });
    assert.equal(calls.length, 0, 'add is engine-composed; no model');
    const owner = (c.chat[0].extra[NPC_KEY] ?? []).find(s => s.type === 'npc_appearance');
    assert.ok(owner?.candidate, 'a review card waits');
    assert.equal(owner.op, 'add');
    assert.equal(owner.target, 'appearance.features.hair');
    const approved = decideNpc(c.chat, owner.identity, owner.decisionRev, 'approve', { token: owner.candidate.token, elapsed: 0 });
    assert.equal(approved.ok, true, approved.error);
    const play = npcAt(c.chat, 0, [ { ok: true, ...DRESSED, looks: DRESSED.appearance.gist, body: DRESSED.appearance.notes, outfit: DRESSED.outfit.note, worn: DRESSED.outfit.worn, carried: DRESSED.outfit.carried } ], 'hesk', () => ({ elapsed: 0 }));
    assert.equal(calls.length, 0);
    assert.match(play.looks, /soaked, plastered to her neck/);
    const later = npcAt(c.chat, 0, [ { ok: true, ...DRESSED, looks: DRESSED.appearance.gist, body: DRESSED.appearance.notes, outfit: DRESSED.outfit.note } ], 'hesk', () => ({ elapsed: 2 * 3600 }));
    assert.doesNotMatch(later.looks, /soaked/);
});

test('an unknown tracker target falls back to notes and warns (LD-21: an unknown field path; a body part name is a new feature)', async () => {
    const { c, calls } = boot();
    await applyTrackerResult(0, { place: null, wait: null, people: [{ id: 'hesk', action: 'appearance', op: 'add', target: 'appearance.bogus', text: 'wet and dripping' }] });
    assert.equal(calls.length, 0);
    const owner = (c.chat[0].extra[NPC_KEY] ?? []).find(s => s.type === 'npc_appearance');
    assert.equal(owner?.target, 'appearance.notes');
    const warns = c.chat[0].extra.worldscrawl_npcwarn ?? [];
    assert.match(warns[0]?.text ?? '', /unknown target "appearance\.bogus"/);
});

function heskRec() {
    return { ok: true, ...DRESSED, looks: DRESSED.appearance.gist, body: DRESSED.appearance.notes, outfit: DRESSED.outfit.note, worn: DRESSED.outfit.worn, carried: DRESSED.outfit.carried };
}
const ownerOn = (c, i = 0) => (c.chat[i].extra[NPC_KEY] ?? []).find(s => s.type === 'npc_appearance' && s.candidate);
const rebuildAsks = calls => calls.filter(a => /full-scope rewrite/.test(String(a.prompt ?? '')));

test('an approved full, then a later temporary set, then that set expiring: 0 extra model calls and the transformation stays; a later eyes set does not ask again', async () => {
    const { c, calls } = boot();
    c.generateRaw = async args => {
        calls.push(args);
        return '{"appearance":{"gist":"a hyena-headed woman","notes":"a furred gnoll","features":{"hair":"a dark mane","eyes":"amber"}},"outfit":{"note":"a dusty pelt"}}';
    };
    await applyTrackerResult(0, { place: null, wait: null, people: [{ id: 'hesk', action: 'appearance', op: 'full', target: 'appearance', intent: 'turned into a gnoll' }] });
    const gnoll = ownerOn(c, 0);
    assert.equal(gnoll?.candidate?.phase, 'review');
    assert.equal(rebuildAsks(calls).length, 1, 'the uncached full is asked once');
    assert.match(rebuildAsks(calls)[0].prompt, /turned into a gnoll/);
    assert.ok(decideNpc(c.chat, gnoll.identity, gnoll.decisionRev, 'approve', { token: gnoll.candidate.token, elapsed: 0 }).ok);

    c.chat.push({ mes: 'Rain soaks her mane.', is_user: false, swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: 'm3' } });
    await applyTrackerResult(1, { place: null, wait: null, people: [{ id: 'hesk', action: 'appearance', op: 'set', target: 'hair', text: 'soaked and plastered', lasts: '1h' }] });
    const hair = ownerOn(c, 1);
    assert.equal(hair?.candidate?.phase, 'review', 'the hair set is a pending card');
    assert.equal(rebuildAsks(calls).length, 1, 'the hair set does not ask a second rewrite');
    assert.equal(rebuildAsks(calls).every(a => !/soaked and plastered/.test(String(a.prompt ?? ''))), true, 'set intents are not in the full-rewrite prompt');
    assert.equal(hair.candidate.livePreview.appearance?.gist ?? hair.candidate.livePreview.looks, 'a hyena-headed woman', 'pending card: the transformation is still visible');
    assert.equal(hair.candidate.lastingPreview.appearance?.gist ?? hair.candidate.lastingPreview.looks, 'a hyena-headed woman');
    assert.ok(decideNpc(c.chat, hair.identity, hair.decisionRev, 'approve', { token: hair.candidate.token, elapsed: 10 }).ok);

    const mid = npcAt(c.chat, 1, [heskRec()], 'hesk', () => ({ elapsed: 10 }));
    assert.equal(mid.appearance?.gist ?? mid.looks, 'a hyena-headed woman');
    assert.match(mid.looks, /soaked and plastered/);

    const expired = npcAt(c.chat, 1, [heskRec()], 'hesk', () => ({ elapsed: 10 + 3600 }));
    assert.equal(rebuildAsks(calls).length, 1, 'expiry does not ask a rewrite');
    assert.equal(expired.appearance?.gist ?? expired.looks, 'a hyena-headed woman', 'after the set expires the transformation is still visible, not the base');
    assert.doesNotMatch(expired.looks, /soaked and plastered/);
    assert.doesNotMatch(expired.looks, /copper braids/);

    c.chat.push({ mes: 'Her eyes flash gold.', is_user: false, swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: 'm4' } });
    const asksBeforeEyes = rebuildAsks(calls).length;
    await applyTrackerResult(2, { place: null, wait: null, people: [{ id: 'hesk', action: 'appearance', op: 'set', target: 'eyes', text: 'bright gold', lasts: '2h' }] });
    assert.equal(rebuildAsks(calls).length, asksBeforeEyes, 'an unrelated later eyes set does not trigger a second call');
    assert.equal(rebuildAsks(calls).length, 1);
});
