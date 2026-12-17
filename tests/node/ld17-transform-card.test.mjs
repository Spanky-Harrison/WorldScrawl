// LD-17: the transform card, through the real handlers (applyTrackerResult -> the card -> decideNpc -> npcAt).
// A full rewrite names target `appearance` with no warning and no failed-call note; its card says what it rewrote and gives the
// model's why (or none), never "not judged"; the Cast pane credits the stamp that changed a plain row; and a lasting full and a
// temporary full are two layers: the lasting one rewrites the pinned base (asked with its own descriptive text), the temporary
// one overlays that result and leaves it when it ends.
import { pickPc } from './helpers.mjs';
import './ststub.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { hesk } from './fixtures/hesk.v2.mjs';
import { makeDoc } from './fakedom.mjs';

const ext = await import('../../extension/index.js');
const { NPC_KEY, npcAt, npcPlayState } = await import('../../extension/npc.mjs');
const { applyTrackerResult } = await import('../../extension/discovery.mjs');
const { decideNpc } = await import('../../extension/scene.mjs');
const { renderPatchCards } = await import('../../extension/waits.mjs');
const { messageActivity } = await import('../../extension/activity.mjs');
const { resolvedCard } = await import('../../plugin/ui/castdata.mjs');
const { loadCalendar, rememberWorlds } = await import('../../extension/clock.mjs');
await loadCalendar();

const PROMPTS = JSON.parse(fs.readFileSync(new URL('../../plugin/prompts/default.json', import.meta.url), 'utf8'));
const DRESSED = hesk({
    appearance: {
        gist: 'big woman, copper braids',
        age: 'forty',
        features: { hair: 'two copper braids wound tight at the crown', eyes: 'pale and watchful' },
        marks: [{ id: 'brow', at: 'brow', text: 'a thin brow-scar' }],
        notes: 'Tall and raw-boned.',
    },
    outfit: { note: "Widow's black, leather apron.", worn: [{ id: 'dress', garment: 'peasant_dress', color: 'black' }], carried: [{ id: 'keys', text: 'a ring of keys' }] },
});
const rec = () => ({ ok: true, ...DRESSED, looks: DRESSED.appearance.gist, body: DRESSED.appearance.notes, outfit: DRESSED.outfit.note, worn: DRESSED.outfit.worn, carried: DRESSED.outfit.carried, file: 'hesk.json' });

const GNOLL = { appearance: { gist: 'a hulking gnoll with a spotted pelt', notes: 'hyena-headed, spotted fur, a barking laugh', features: { hair: 'a bristling mane' } }, outfit: { note: 'a dusty pelt' } };
const TAUR = { appearance: { gist: 'a dragon-taur, scaled and winged', notes: 'a dragon from the waist down, six legs, a long tail', features: { hair: 'copper braids' } }, outfit: { note: 'scale barding' } };
const TAUR_TEXT = 'a dragon-taur: a dragon from the waist down, six legs, folded wings and a long tail';

function boot(reply = () => JSON.stringify(GNOLL)) {
    ext.setPrompts(PROMPTS);
    rememberWorlds({ default: 'riverton', worlds: [{ id: 'riverton', name: 'Riverton', cast: [rec()] }] });
    const c = SillyTavern.getContext();
    c.chatId = 'ld17'; c.getCurrentChatId = () => 'ld17';
    c.chatMetadata = { worldscrawl_enabled: true };
    c.saveChat = async () => {}; c.saveSettingsDebounced = () => {}; c.updateMessageBlock = () => {}; c.setExtensionPrompt = () => {};
    const calls = [];
    c.generateRaw = async args => { const p = String(args.prompt ?? ''); calls.push(p); return reply(p); };
    Object.assign(ext.settings(), { flagNpcs: true, flagTags: true });
    c.chat = pickPc([{ mes: 'The landlady is at the bar.', is_user: false, swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: 'm0' } }]);
    return { c, calls };
}
const push = (c, n) => { c.chat.push({ mes: 'Time passes.', is_user: false, swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: `m${n}` } }); return c.chat.length - 1; };
const ownerOn = (c, i = 0) => (c.chat[i].extra[NPC_KEY] ?? []).find(s => s.type === 'npc_appearance' && s.candidate);
const at = (c, i, elapsed) => npcAt(c.chat, i, [rec()], 'hesk', () => ({ elapsed }));
const asks = calls => calls.filter(p => /full-scope rewrite/.test(p));
const fullItem = (over = {}) => ({ id: 'hesk', action: 'appearance', op: 'full', target: 'appearance', intent: 'turned into a gnoll', lasts: '10m', ...over });
const track = (i, ...people) => applyTrackerResult(i, { place: null, wait: null, people });

test('a full rewrite on target appearance: no warning, no failed-call note, no notes fallback', async () => {
    const { c } = boot();
    await track(0, fullItem());
    const o = ownerOn(c);
    assert.equal(o.op, 'full');
    assert.equal(o.target, 'appearance');
    assert.deepEqual(c.chat[0].extra.worldscrawl_npcwarn ?? [], [], 'no warning');
    assert.deepEqual(messageActivity(c.chat[0], 0).filter(e => e.status === 'failed'), [], 'no failed model call');
});

test('any other op on target appearance still warns, and the warning is a warning entry, never a failed model call', async () => {
    const { c } = boot();
    await track(0, { id: 'hesk', action: 'appearance', op: 'add', target: 'appearance', text: 'soaked through', lasts: '1h' });
    assert.equal(ownerOn(c).target, 'appearance.notes', 'the fallback is unchanged for a non-full op');
    const warns = c.chat[0].extra.worldscrawl_npcwarn ?? [];
    assert.match(warns[0]?.text ?? '', /unknown target "appearance"/);
    const entries = messageActivity(c.chat[0], 0);
    assert.ok(entries.some(e => e.kind === 'warning' && /unknown target "appearance"/.test(e.text)), 'logged as a warning');
    assert.deepEqual(entries.filter(e => e.status === 'failed'), [], 'not as a failed model call');
});

test('a full rewrite is not "not judged": the model\'s why shows, and no why shows nothing', async () => {
    const { c } = boot();
    await track(0, fullItem({ why: 'her whole body changed' }));
    assert.equal(ownerOn(c).candidate.why ?? ownerOn(c).why, 'her whole body changed');
    const { c: c2 } = boot();
    await track(0, fullItem());
    const o = ownerOn(c2);
    assert.equal(/not judged|so the default|not given/i.test(`${o.why ?? ''} ${o.candidate?.why ?? ''}`), false, `why: ${o.why} / ${o.candidate?.why}`);
    // a light-touch item that was not judged still says so
    const { c: c3 } = boot();
    await track(0, { id: 'hesk', action: 'appearance', op: 'set', target: 'hair', text: 'soaked', lasts: '1h' });
    assert.match(`${ownerOn(c3).why ?? ''}${ownerOn(c3).candidate?.why ?? ''}`, /default|not judged|not given/i);
});

test('the card names what a full rewrite rewrote: one line per text, never "body rewritten", no duplicate line', async () => {
    const { c } = boot();
    await track(0, fullItem());
    const doc = makeDoc();
    globalThis.document = doc;
    renderPatchCards();
    const card = doc.querySelector('.worldscrawl_npcpending');
    const items = card.querySelectorAll('li').map(li => li.textContent);
        // LD-19: the summary names every resolved row the rewrite changed; this answer also replaces the features.
    assert.deepEqual(items, ['Hesk: Notes rewritten (for 10m)', 'Hesk: Outfit note rewritten (for 10m)', 'Hesk: Looks rewritten (for 10m)', 'Hesk: Features rewritten (for 10m)']);
    assert.equal(new Set(items).size, items.length);
    assert.equal(items.some(x => /body rewritten/.test(x)), false);
});

test('a one-target change names its target on the card', async () => {
    const { c } = boot();
    await track(0, { id: 'hesk', action: 'appearance', op: 'set', target: 'hair', text: 'soaked and plastered', lasts: '2h' });
    const doc = makeDoc();
    globalThis.document = doc;
    renderPatchCards();
    const items = doc.querySelector('.worldscrawl_npcpending').querySelectorAll('li').map(li => li.textContent);
        // LD-19: the hair set also changes the Looks row (the stale-gist fallback), so Looks is named too.
    assert.deepEqual(items, ['Hesk: hair changed (for 2h)', 'Hesk: Looks changed (for 2h)']);
});

// ---------------------------------------------------------------- the Cast pane credits the stamp that changed a plain row
const rowOf = (play, key) => resolvedCard(rec(), play).find(r => r.key === key);
const playOf = (c, i, elapsed) => npcPlayState(c.chat.slice(0, i + 1), [rec()], { clock: () => ({ elapsed }) }).find(n => n.id === 'hesk');

test('plain rows credit the active stamp (a temporary feature set), and say "cast file" when nothing changed them', async () => {
    const { c } = boot();
    const before = playOf(c, 0, 0);
    assert.equal(rowOf(before, 'Features').source, 'cast file');
    assert.equal(rowOf(before, 'Age').source, 'cast file');
    await track(0, { id: 'hesk', action: 'appearance', op: 'set', target: 'hair', text: 'soaked and plastered', lasts: '2h' });
    const o = ownerOn(c, 0);
    assert.ok(decideNpc(c.chat, o.identity, o.decisionRev, 'approve', { token: o.candidate.token, elapsed: 0 }).ok);
    const play = playOf(c, 0, 60);
    assert.match(rowOf(play, 'Features').source, /message #0/);
    assert.match(rowOf(play, 'Features').source, /soaked|effect/);
    assert.equal(rowOf(play, 'Marks').source, 'cast file', 'a row nothing touched stays "cast file"');
    assert.equal(rowOf(play, 'Age').source, 'cast file');
});

test('each plain row credits only the stamps that write it', async () => {
    const { c } = boot();
    const keep = k => { const s = ownerOn(c, k); assert.ok(s, `a card on message ${k}`); assert.ok(decideNpc(c.chat, s.identity, s.decisionRev, 'approve', { token: s.candidate.token, elapsed: 0 }).ok); };
    await track(0, { id: 'hesk', action: 'appearance', op: 'set', target: 'hair', text: 'soaked and plastered', lasts: '2h' });
    keep(0);
    const i = push(c, 1);
    await track(i, { id: 'hesk', action: 'appearance', op: 'set', target: 'build', text: 'lean and wiry' });
    keep(i);
    const play = playOf(c, i, 60);
    const features = rowOf(play, 'Features').source, build = rowOf(play, 'Build').source;
    assert.match(features, /message #0/);
    assert.doesNotMatch(features, /message #1/, 'the build set did not write the features');
    assert.match(build, /message #1/);
    assert.doesNotMatch(build, /message #0/, 'the hair set did not write the build');
});

test('a full rewrite is credited on every plain row it rewrote', async () => {
    const WORN = { ...GNOLL, outfit: { note: 'a dusty pelt', worn: [{ id: 'pelt', garment: 'pelt' }] } };
    const { c } = boot(() => JSON.stringify(WORN));
    await track(0, fullItem({ lasts: null }));
    const o = ownerOn(c);
    assert.ok(decideNpc(c.chat, o.identity, o.decisionRev, 'approve', { token: o.candidate.token, elapsed: 0 }).ok);
    const play = playOf(c, 0, 0);
    for (const key of ['Features', 'Worn']) assert.match(rowOf(play, key).source, /message #0/, key);
    assert.match(rowOf(play, 'Features').source, /turned into a gnoll/);
});

// ---------------------------------------------------------------- the two layers of full rewrites
// LD-20 item 8 (intended change): fulls resolve in time order. The gnoll (first) and the dragon-taur (later) are one run of
// fulls, asked once together on the pinned base; the lasting view is the dragon-taur alone, and that answer is reused on expiry.
test('a lasting dragon-taur after a temporary gnoll: one run of both while the gnoll lasts, the lasting base is the dragon-taur, and she is a dragon-taur when it ends', async () => {
    const { c, calls } = boot(p => (/dragon-taur/.test(p.split('Reply with')[0]) && !/turned into a gnoll/.test(p) ? JSON.stringify(TAUR)
        : /turned into a gnoll/.test(p) ? JSON.stringify(GNOLL) : JSON.stringify(TAUR)));
    // the temporary gnoll first (10m), approved
    await track(0, fullItem());
    const gnoll = ownerOn(c, 0);
    assert.ok(decideNpc(c.chat, gnoll.identity, gnoll.decisionRev, 'approve', { token: gnoll.candidate.token, elapsed: 0 }).ok);
    assert.equal(asks(calls).length, 1);
    assert.match(asks(calls)[0], /copper braids/, 'the gnoll is asked against the pinned base');
    // then a lasting full whose intent is just "transformation" and whose text is the sentence
    const i = push(c, 1);
    await track(i, { id: 'hesk', action: 'appearance', op: 'full', target: 'appearance', intent: 'transformation', text: TAUR_TEXT });
    const taur = ownerOn(c, i);
    assert.equal(taur.candidate.phase, 'review');
    const taurAsk = asks(calls)[1];
    assert.ok(taurAsk.includes(TAUR_TEXT), 'the askFull prompt carries the stamp\'s descriptive text, not just "transformation"');
    assert.match(taurAsk, /copper braids/, 'the lasting full is asked against the pinned base');
    assert.doesNotMatch(taurAsk, /hulking gnoll|spotted/, 'never against the live temporary look');
    const overAsk = asks(calls)[2];
    assert.ok(overAsk.includes(TAUR_TEXT), 'the live run carries the dragon-taur text');
    assert.match(overAsk, /turned into a gnoll/, 'and the gnoll, in one run');
    assert.match(overAsk, /copper braids/, 'asked on the pinned base, not over a cached result');
    assert.ok(decideNpc(c.chat, taur.identity, taur.decisionRev, 'approve', { token: taur.candidate.token, elapsed: 60 }).ok);
    const n = asks(calls).length;

    const during = at(c, i, 60);
    assert.equal(during.appearance.gist, GNOLL.appearance.gist, 'the run\'s answer while the gnoll is active');
    assert.equal(during.lasting.looks, TAUR.appearance.gist, 'the lasting base is the dragon-taur');
    assert.equal(during.pinned.looks ?? during.pinned.appearance?.gist, 'big woman, copper braids', 'the pinned baseline is still the cast file');
    const after = at(c, i, 11 * 60);
    assert.equal(after.appearance.gist, TAUR.appearance.gist, 'on expiry she is a dragon-taur');
    assert.equal(after.body, TAUR.appearance.notes);
    assert.equal(asks(calls).length, n, 'expiry asks nothing');
    assert.equal(at(c, i, 3600).appearance.gist, TAUR.appearance.gist, 'and stays one');
});

test('two lasting fulls with different texts, then the same intent twice, do not collide on one cache key', async () => {
    const { c, calls } = boot(p => JSON.stringify(/dragon/.test(p) ? TAUR : GNOLL));
    await track(0, { id: 'hesk', action: 'appearance', op: 'full', target: 'appearance', intent: 'transformation', text: 'a dragon-taur, scaled and winged' });
    const a = ownerOn(c, 0);
    assert.ok(decideNpc(c.chat, a.identity, a.decisionRev, 'approve', { token: a.candidate.token, elapsed: 0 }).ok);
    const i = push(c, 1);
    await track(i, { id: 'hesk', action: 'appearance', op: 'full', target: 'appearance', intent: 'transformation', text: 'a hulking gnoll with a spotted pelt', lasts: '10m' });
    assert.equal(asks(calls).length, 2, 'a different text is its own ask, not a cache hit on the intent');
});
