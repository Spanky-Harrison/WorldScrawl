// LD-20 on Knarfy's QA 20 chat (tests/node/fixtures/chat-qa20.jsonl): a temporary gnoll full rewrite at #33 (30m), a
// "massive breasts from magic" full at #35 (1h) whose tracker item named target "worn" and carried the torn clothes as its
// text, then [wait] 30 minutes at #36. The chat up to #32 is used as it was recorded; the two appearance changes are replayed
// through the real tracker handler and the card (fresh chat: the old stamps, compose records and warnings are not used), with
// a model that gives the answers recorded in QA 20.
import { pickPc } from './helpers.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as H from './ld20-harness.mjs';
const replayMod = await import('../../extension/replay.mjs');
const { resolveTarget } = await import('../../extension/npceffects.mjs');
const { targetIndex, NPC_KEY } = H.npcMod;

const LINES = fs.readFileSync(new URL('./fixtures/chat-qa20.jsonl', import.meta.url), 'utf8').trim().split('\n').map(l => JSON.parse(l));
const MSGS = LINES.slice(1);
const composeOf = n => MSGS[n].extra.worldscrawl_compose.records.find(r => r.kind === 'full' && !/^ops:/.test(r.key));
const GNOLL_ANSWER = composeOf(33), COMBINED = composeOf(35);
const answerOf = r => JSON.stringify({ appearance: r.appearance, outfit: r.outfit });
const TRANSFORMATION = { op: 'full', target: 'appearance', intent: 'transformation', text: 'a six-foot tall gnoll with tawny fur, a predatory snout, and yellow eyes', lasts: '30m', why: 'the player cast a spell turning her into a gnoll' };
const BUST = { op: 'full', target: 'worn', intent: 'massive breasts from magic', text: 'torn black wool dress and ruined lace chemise', lasts: '1h', why: 'the spell' };
const CURVY = 'the magical enhancement has left her significantly larger and more curvaceous than before';
const REMOVED = { appearance: { gist: 'a heavy-set woman with a startling, voluminous bust', notes: CURVY, height: 71, features: { hair: 'two copper braids wound tight at the crown' } }, outfit: { note: 'her clothing is shredded and straining against her new, voluminous form' } };

/** The QA 20 chat up to #36 with Hesk's appearance stamps, compose records and warnings on #33-#36 taken off. */
function qa20() {
    const h = H.boot(p => {
        if (H.isRemoval(p)) return JSON.stringify(REMOVED);
        if (!H.isRebuild(p)) return '{}';
        const list = H.intentsIn(p);
        return list.length === 2 ? answerOf(COMBINED) : answerOf(GNOLL_ANSWER);
    }, { id: 'qa20' });
    const chat = JSON.parse(JSON.stringify(MSGS.slice(0, 37)));
    for (const n of [33, 34, 35, 36]) {
        const ex = chat[n].extra;
        delete ex.worldscrawl_compose; delete ex.worldscrawl_npcwarn; delete ex.worldscrawl_decided;
        if (ex[NPC_KEY]) ex[NPC_KEY] = ex[NPC_KEY].filter(s => !(s.id === 'hesk' && (s.type === 'npc_appearance')));
        for (const si of chat[n].swipe_info ?? []) if (si?.extra) { delete si.extra.worldscrawl_compose; delete si.extra.worldscrawl_npcwarn; if (si.extra[NPC_KEY]) si.extra[NPC_KEY] = si.extra[NPC_KEY].filter(s => !(s.id === 'hesk' && s.type === 'npc_appearance')); }
    }
    h.c.chat = pickPc(chat);
    h.c.chatMetadata = { worldscrawl_enabled: true };
    return h;
}
const sourceOf = (c, i, key) => H.row(c, i, key)?.source ?? '';

test('QA 20 #35 item 1: target "worn" resolves to outfit.note with no warning; the target index offers outfit.note and labels the lists', () => {
    const r = resolveTarget('worn', H.HESK);
    assert.equal(r.target, 'outfit.note');
    assert.ok(!r.warning, JSON.stringify(r));
    for (const t of ['clothes', 'clothing']) assert.equal(resolveTarget(t, H.HESK).target, 'outfit.note', t);
    H.ext.setPrompts(H.PROMPTS);
    const line = targetIndex({ appearance: H.HESK.appearance, worn: H.HESK.outfit.worn, carried: H.HESK.outfit.carried });
    assert.match(line, /outfit\.note \(clothing condition\)/);
    assert.match(line, /worn items: /);
    assert.doesNotMatch(line, /(^|; )worn: /, 'no bare "worn:" group label that reads like a key');
});

test('QA 20 #35 items 1 and 3: the "worn" full is stored with target appearance and no unknown-target warning; the same item as an add lands on outfit.note', async () => {
    const { c } = qa20();
    await H.kept(c, 33, TRANSFORMATION);
    await H.track(35, { id: 'hesk', action: 'appearance', ...BUST });
    const o = H.ownerOn(c, 35);
    assert.equal(o.op, 'full');
    assert.equal(o.target, 'appearance', 'item 3: a full is stored on target appearance');
    assert.equal(o.candidate.target ?? 'appearance', 'appearance');
    assert.deepEqual((c.chat[35].extra.worldscrawl_npcwarn ?? []).filter(w => /unknown target/.test(w.text)), [], 'item 1: no unknown-target warning');
    // The same words as a non-full item land on the outfit note.
    const { c: c2 } = qa20();
    await H.track(35, { id: 'hesk', action: 'appearance', op: 'add', target: 'worn', intent: 'clothes torn', text: 'torn black wool dress', lasts: '1h' });
    const a = H.ownerOn(c2, 35);
    assert.equal(a.target, 'outfit.note');
    assert.deepEqual((c2.chat[35].extra.worldscrawl_npcwarn ?? []).filter(w => /unknown target/.test(w.text)), []);
});

test('QA 20 item 3: a full named on target notes is stored on appearance, and its card lists the same rows as a full on appearance', async () => {
    const rowsFor = async target => {
        const { c } = qa20();
        await H.track(33, { id: 'hesk', action: 'appearance', ...TRANSFORMATION, target });
        const o = H.ownerOn(c, 33);
        return { target: o.target, rows: (await import('../../extension/replay.mjs')).reviewFields(o.candidate).map(r => r.label) };
    };
    const notes = await rowsFor('notes'), app = await rowsFor('appearance');
    assert.equal(notes.target, 'appearance');
    assert.deepEqual(notes.rows, app.rows);
});

test('O11 (QA 20): the gnoll runs out under the bust: the removal call from the combined answer, "transformation" dropped; Notes keeps the curvaceous note', async () => {
    const { c, calls } = qa20();
    await H.kept(c, 33, TRANSFORMATION);
    await H.kept(c, 35, BUST);
    const runs = calls.filter(x => H.isRebuild(x.prompt)).map(x => H.intentsIn(x.prompt));
    assert.deepEqual(runs.at(-1), ['transformation', 'massive breasts from magic'], 'the two fulls were asked as one run');
    const live35 = H.view(c, 35);
    assert.equal(live35.body, COMBINED.appearance.notes);
    const n = calls.length;
    await H.rebuild(c, 36);
    const asked = calls.slice(n);
    assert.equal(asked.length, 1, 'one call after the wait');
    assert.ok(H.isRemoval(asked[0].prompt), 'the removal call, not a rebuild from the human base');
    assert.deepEqual(H.removedIn(asked[0].prompt), ['transformation']);
    assert.deepEqual(H.keptIn(asked[0].prompt), ['massive breasts from magic']);
    assert.ok(asked[0].prompt.includes(COMBINED.appearance.gist), 'the base is the combined answer');
    assert.ok(asked[0].prompt.includes(CURVY));
    const after = H.view(c, 36);
    assert.equal(after.body, CURVY, 'Notes after the wait keeps the bust');
    assert.match(after.outfit, /shredded and straining/, 'outfit torn as in the combined answer');
    // Asked once: the answer is cached under the bust run's key.
    await H.rebuild(c, 36);
    assert.equal(calls.length, n + 1);
});

test('QA 20 item 5: after the wait the Looks, Notes and Outfit note sources do not cite the expired #33; they cite #35', async () => {
    const { c } = qa20();
    await H.kept(c, 33, TRANSFORMATION);
    await H.kept(c, 35, BUST);
    // While both are in force the rows credit the run.
    assert.match(sourceOf(c, 35, 'Notes'), /message #35/);
    await H.rebuild(c, 36);
    for (const key of ['Looks', 'Notes', 'Outfit note']) {
        const s = sourceOf(c, 36, key);
        assert.doesNotMatch(s, /message #33/, `${key}: ${s}`);
        assert.match(s, /message #35/, `${key}: ${s}`);
    }
});

test('blocker 1 (Ast r1), QA 20 shape: the combined answer exported on the bust effect; a fresh chat carrying it uses the removal call when the gnoll runs out', async () => {
    const { activeEffects } = await import('../../extension/owners.mjs');
    const src = qa20();
    const srcBase = JSON.parse(JSON.stringify(src.c.chat[0].extra.worldscrawl_npc_baseline));
    await H.kept(src.c, 33, TRANSFORMATION);
    await H.kept(src.c, 35, BUST);
    const exp = activeEffects(src.c.chat, 'hesk', H.elapsedAt(src.c, 35));
    assert.equal(exp.ok, true, exp.error);
    const carried = exp.effects.find(e => e.result);
    assert.match(carried?.resultKey ?? '', /^transformation.*\|\|massive breasts from magic.* @in:/, 'the exported combined answer names the run it was written for');
    // A fresh chat whose cast file carries those two effects (remaining minutes from #35).
    const fresh = H.boot(p => {
        if (H.isRemoval(p)) return JSON.stringify(REMOVED);
        return '{}';
    }, { id: 'qa20-fresh', effects: exp.effects });
    // The same pinned base as the recorded chat (the export's resultKey fingerprints it), pinned with the effects.
    replayMod.pinBaseline(fresh.c.chat, 'hesk', { ...srcBase.hesk, effects: exp.effects });
    H.view(fresh.c, 0); // the fresh chat's first read: both effects in force
    const n = fresh.calls.length;
    H.after(fresh.c, 30); // the gnoll (30m) runs out; the bust (1h) stays
    await H.rebuild(fresh.c);
    const asked = fresh.calls.slice(n).filter(x => H.isRebuild(x.prompt) || H.isRemoval(x.prompt));
    assert.equal(asked.length, 1, JSON.stringify(asked.map(x => x.prompt.slice(0, 600))));
    assert.ok(H.isRemoval(asked[0].prompt), 'the removal call, not a rebuild from the human base');
    assert.deepEqual(H.removedIn(asked[0].prompt), ['transformation']);
    assert.deepEqual(H.keptIn(asked[0].prompt), ['massive breasts from magic']);
    assert.equal(H.view(fresh.c).body, CURVY, 'Notes keeps the curvaceous note');
});
