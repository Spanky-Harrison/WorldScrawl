// LD-20 item 9: an early "end" for one temporary change. The tracker proposes it against an [eN] ref from the list its prompt
// was built with (a review card "… ends now"); the kept card's End now does it at once on the latest message; Undo end takes it
// back. Turn off stays retroactive; an end is not. Through the real handlers (applyTrackerResult, the card buttons through
// cardacts, decideNpc / settleNpc) with the clock from [wait] messages.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as H from './ld20-harness.mjs';
const { withEffectRefs, endsFor } = H.scene;

const T = { 'turned into a gnoll': { height: 80, hair: 'a coarse gnoll mane', notes: 'a gnoll frame' } };
const soak = (lasts = '1h') => ({ op: 'add', target: 'hair', text: 'soaked', intent: 'hair soaked', lasts });
const gnoll = (lasts = '2h') => ({ op: 'full', target: 'appearance', intent: 'turned into a gnoll', lasts });
const setHair = (text, lasts) => ({ op: 'set', target: 'hair', text, intent: `hair ${text}`, ...(lasts ? { lasts } : {}) });
const soaked = c => /\(now soaked\)/.test(H.view(c).looks);
const soakedAt = (c, i) => /\(now soaked\)/.test(H.view(c, i).looks);
const refsAt = (c, i) => withEffectRefs(c.chat, i, [{ npcId: 'hesk', id: 'hesk' }]);
const endItem = effect => ({ id: 'hesk', action: 'end', effect, why: 'she dried her hair' });
/** The kept person card on message i whose title names `what`. */
const keptCard = (doc, i, what) => H.mesEl(doc, i)?.querySelectorAll('.worldscrawl_npcchange').find(el => el.textContent.includes(what));
async function click(c, i, what, label) {
    const doc = H.draw(c);
    const card = keptCard(doc, i, what);
    assert.ok(card, `a kept card naming ${what} on #${i}`);
    const b = H.byText(card, label);
    assert.ok(b, `${label} on the card: ${JSON.stringify(H.btns(card))}`);
    b.click();
    await H.flush(60);
}

// ------------------------------------------------------------------ the tracker end item
test('a tracker end item: a review card "Hesk: "hair soaked" ends now"; approved, the soak is gone from then on and still there before', async () => {
    const { c } = H.boot();
    const soakOwner = await H.kept(c, 0, soak('2h'));
    const i = H.after(c, 10);
    const { rows, refs } = refsAt(c, i);
    assert.deepEqual(Object.keys(refs), ['e1']);
    assert.equal(refs.e1.owner, soakOwner.owner);
    assert.equal(rows[0].effects[0].ref, 'e1');
    await H.discovery.applyTrackerResult(i, { place: null, wait: null, people: [endItem('e1')] }, { refs });
    const o = H.ownerOn(c, i);
    assert.equal(o?.candidate?.phase, 'review');
    assert.equal(o.op, 'end');
    assert.equal(o.endsOwner, soakOwner.owner);
    const card = H.mesEl(H.draw(c), i).querySelector('.worldscrawl_npcpending');
    assert.match(card.textContent, /Hesk: "hair soaked" ends now/);
    assert.ok(soakedAt(c, i), 'still soaked until approved');
    assert.ok(H.scene.decideNpc(c.chat, o.identity, o.decisionRev, 'approve', { token: o.candidate.token, elapsed: H.elapsedAt(c, i) }).ok);
    assert.ok(!soakedAt(c, i), 'ended from the end message on');
    assert.ok(soakedAt(c, 0), 'still soaked before it (not retroactive)');
    // No expiry notice for an approved end (Q5).
    assert.equal(c.chat.filter(m => m.extra?.worldscrawl_notice).length, 0);
});

test('RISK 3: refs come from the list the prompt was built with: e1 expires before the answer; "end e2" ends the gnoll, "end e1" is dropped with a note', async () => {
    const { c } = H.boot(H.traitModel(T));
    await H.kept(c, 0, soak('20m'));
    let i = H.after(c, 5);
    const gnollOwner = await H.kept(c, i, gnoll('2h'));
    i = H.after(c, 5);
    const { refs } = refsAt(c, i); // the prompt: [e1] soak, [e2] gnoll
    assert.deepEqual(Object.values(refs).map(r => r.owner).slice(1), [gnollOwner.owner]);
    const j = H.after(c, 15); // e1 runs out before the answer is read
    await H.discovery.applyTrackerResult(j, { place: null, wait: null, people: [endItem('e2')] }, { refs });
    const o = H.ownerOn(c, j);
    assert.equal(o?.endsOwner, gnollOwner.owner, 'e2 is still the gnoll (never renumbered to "the second active effect now")');
    // e1 is no longer active: dropped with a note, nothing else ended.
    const k = H.after(c, 1);
    await H.discovery.applyTrackerResult(k, { place: null, wait: null, people: [endItem('e1')] }, { refs });
    assert.equal(H.ownerOn(c, k), undefined, 'no card');
    const notes = Object.values(c.chat[k].extra.worldscrawl_calls ?? {}).flat();
    assert.ok(notes.some(n => n.kind === 'tracker end' && /end: effect e1 is no longer active/.test(n.reason ?? '')), JSON.stringify(notes));
    // An unknown ref: a warning, no card.
    const u = H.after(c, 1);
    await H.discovery.applyTrackerResult(u, { place: null, wait: null, people: [endItem('e9')] }, { refs });
    assert.equal(H.ownerOn(c, u), undefined);
    assert.ok((c.chat[u].extra.worldscrawl_npcwarn ?? []).some(w => /e9/.test(w.text)));
});

test('the tracker scrap lists each person\'s temporary changes with refs and time left', async () => {
    const { c } = H.boot(H.traitModel(T));
    await H.kept(c, 0, soak('20m'));
    const i = H.after(c, 5);
    await H.kept(c, i, gnoll('2h'));
    const { rows } = refsAt(c, i);
    const { trackerPeopleLines } = await import('../../extension/tracker.mjs');
    const line = trackerPeopleLines([{ ...rows[0], name: 'Hesk', handle: 'hesk' }]);
    assert.match(line, /Active temporary changes: \[e1\] [^;]*soaked[^;]* \(15m left\); \[e2\] [^;]*gnoll[^;]* \(2h left\)\./);
});

// ------------------------------------------------------------------ End now / Undo end on the kept card
test('End now: no review card; the change ends on the latest message at its clock; its card says where, with Undo end; Undo end brings it back until its own end', async () => {
    const { c } = H.boot();
    await H.kept(c, 0, soak('2h'));
    H.after(c, 10);
    const last = H.after(c, 10);
    assert.ok(soaked(c));
    await click(c, 0, 'soaked', 'End now');
    // Placement (RISK 4): on the latest message, start = that message's elapsed; no review.
    const ends = H.ownersOn(c, last).filter(s => s.committed?.op === 'end');
    assert.equal(ends.length, 1, 'the end stamp is on the last message');
    assert.equal(ends[0].start, H.elapsedAt(c, last));
    assert.equal(ends[0].candidate, null, 'no review card');
    assert.equal(H.ownersOn(c, 0).filter(s => s.committed?.op === 'end').length, 0, 'not on the effect\'s own message');
    assert.ok(!soaked(c), 'ended now');
    assert.ok(soakedAt(c, 2), 'in force before the end');
    let card = keptCard(H.draw(c), 0, 'soaked');
    assert.match(card.textContent, new RegExp(`Ended at .* \\(message #${last}\\)`));
    assert.ok(H.btns(card).includes('Undo end'));
    assert.ok(!H.btns(card).includes('End now'));
    const endCard = H.mesEl(H.draw(c), last).querySelector('.worldscrawl_npcchange');
    assert.match(endCard.textContent, /ended "hair soaked" here/);
    // Undo end: in force again until its own end.
    await click(c, 0, 'soaked', 'Undo end');
    assert.ok(soaked(c), 'in force again');
    card = keptCard(H.draw(c), 0, 'soaked');
    assert.doesNotMatch(card.textContent, /Ended at/);
    assert.ok(H.btns(card).includes('End now'));
    H.after(c, 120);
    assert.ok(!soaked(c), 'and runs out at its own end');
});

test('an end is not retroactive for a read of an earlier reply over the whole chat: the tracker list for #2 still has the change', async () => {
    const { c } = H.boot();
    await H.kept(c, 0, soak('2h'));
    H.after(c, 10);
    H.after(c, 10);
    await click(c, 0, 'soaked', 'End now');
    // A tracker read (or Retry) on an earlier reply builds its list from the whole chat at that reply's clock.
    const early = refsAt(c, 2);
    assert.deepEqual(Object.keys(early.refs), ['e1'], 'in force at #2: the later end has not happened yet');
    assert.equal(Object.keys(refsAt(c, c.chat.length - 1).refs).length, 0, 'ended at the latest message');
});
test('End now on a lasting change through the card action handler: refused, nothing stamped', async () => {
    const { c } = H.boot();
    const o = await H.kept(c, 0, setHair('black'));
    const last = H.after(c, 5);
    const res = await H.scene.endEffectNow(c.chat, o.identity);
    assert.equal(res.ok, false);
    assert.match(res.error, /temporary change that is still in force/);
    assert.equal(H.ownersOn(c, last).filter(s => s.committed?.op === 'end').length, 0);
    assert.match(H.hair(H.view(c)), /black/);
});
test('End now is not offered on a lasting change, nor on one that has run out', async () => {
    const { c } = H.boot();
    await H.kept(c, 0, setHair('black'));
    const i = H.after(c, 1);
    await H.kept(c, i, soak('20m'));
    let doc = H.draw(c);
    assert.ok(!H.btns(keptCard(doc, 0, 'black')).includes('End now'), 'lasting: Turn off only');
    assert.ok(H.btns(keptCard(doc, 0, 'black')).includes('Turn off'));
    assert.ok(H.btns(keptCard(doc, i, 'soaked')).includes('End now'));
    H.after(c, 30);
    doc = H.draw(c);
    assert.ok(!H.btns(keptCard(doc, i, 'soaked')).includes('End now'), 'ran out: nothing to end');
});

test('Turn off vs End now: Turn off removes the change from the whole chat; End now keeps the earlier period', async () => {
    const off = H.boot();
    await H.kept(off.c, 0, soak('2h'));
    H.after(off.c, 10);
    await click(off.c, 0, 'soaked', 'Turn off');
    assert.ok(!soakedAt(off.c, 0), 'Turn off is retroactive');
    const end = H.boot();
    await H.kept(end.c, 0, soak('2h'));
    H.after(end.c, 10);
    await click(end.c, 0, 'soaked', 'End now');
    assert.ok(soakedAt(end.c, 0), 'End now keeps the period before it');
    assert.ok(!soaked(end.c));
});

test('End now on an add: its phrase goes; a later replace stays', async () => {
    const { c } = H.boot();
    await H.kept(c, 0, soak('2h'));
    const i = H.after(c, 5);
    await H.kept(c, i, setHair('black', '2h'));
    H.after(c, 5);
    await click(c, 0, 'soaked', 'End now');
    assert.ok(!soaked(c));
    assert.equal(H.hair(H.view(c)), 'black');
});

test('O12: a temp full, then a later temp hair set; the full ended early with End now: the same as it running out (the set\'s hair)', async () => {
    const { c, calls } = H.boot(H.traitModel(T));
    await H.kept(c, 0, gnoll('2h'));
    const i = H.after(c, 5);
    await H.kept(c, i, setHair('black', '2h'));
    H.after(c, 5);
    assert.equal(H.height(H.view(c)), 80);
    const n = calls.length;
    await click(c, 0, 'gnoll', 'End now');
    const v = H.view(c);
    assert.equal(H.hair(v), 'black');
    assert.equal(H.height(v), 71, 'the gnoll\'s height is gone');
    assert.equal(calls.length, n, 'no call: nothing after the full is a full');
});

test('End now on a middle full of three (O4 through End now): the removal call keeps the other two', async () => {
    const ABC = { 'alpha change': { hair: 'alpha hair' }, 'beta change': { height: 90 }, 'gamma change': { notes: 'gamma body' } };
    const { c, calls } = H.boot(H.traitModel(ABC));
    const full = intent => ({ op: 'full', target: 'appearance', intent, lasts: '3h' });
    await H.kept(c, 0, full('alpha change'));
    let i = H.after(c, 5);
    await H.kept(c, i, full('beta change'));
    const bAt = i;
    i = H.after(c, 5);
    await H.kept(c, i, full('gamma change'));
    H.after(c, 5);
    const n = calls.length;
    await click(c, bAt, 'beta change', 'End now');
    const asked = calls.slice(n);
    assert.equal(asked.length, 1);
    assert.ok(H.isRemoval(asked[0].prompt));
    assert.deepEqual(H.removedIn(asked[0].prompt), ['beta change']);
    assert.equal(H.view(c).appearance.gist, 'alpha change + gamma change');
});

// ------------------------------------------------------------------ End now and swipes (RISK 4)
test('End now and a swipe: on swipe 0 the change is ended; swipe 1 shows it in force and no "Ended at"; back on swipe 0 it is ended again', async () => {
    const { c } = H.boot();
    await H.kept(c, 0, soak('2h'));
    const last = H.after(c, 10);
    const m = c.chat[last];
    m.swipes = ['Time passes.', 'Another take.'];
    m.swipe_info = [{ extra: {} }, { extra: {} }];
    await click(c, 0, 'soaked', 'End now');
    assert.ok(!soaked(c));
    m.swipe_id = 1;
    assert.ok(soaked(c), 'the other swipe has no end');
    assert.doesNotMatch(keptCard(H.draw(c), 0, 'soaked').textContent, /Ended at/);
    m.swipe_id = 0;
    assert.ok(!soaked(c), 'back: ended again');
    assert.match(keptCard(H.draw(c), 0, 'soaked').textContent, /Ended at/);
    // Deleting the end's message removes the end.
    c.chat.pop();
    assert.ok(soaked(c));
});

test('End now when the latest message is a player line (no swipes): the end stays', async () => {
    const { c } = H.boot();
    await H.kept(c, 0, soak('2h'));
    H.after(c, 10);
    c.chat.push({ is_user: true, mes: 'I look at her.', swipe_id: 0, extra: { worldscrawl_intent_checked: true } });
    const last = c.chat.length - 1;
    await click(c, 0, 'soaked', 'End now');
    assert.equal(H.ownersOn(c, last).filter(s => s.committed?.op === 'end').length, 1);
    H.after(c, 1);
    assert.ok(!soaked(c));
    assert.equal(endsFor(c.chat, H.ownersOn(c, 0)[0].owner).length, 1);
});

// ------------------------------------------------------------------ imported effects (from the cast file)
const IMPORTED = [{ op: 'add', target: 'appearance.features.hair', text: 'soaked', intent: 'caught in the rain', remaining: 60 }];
test('an imported temporary change can be ended through the tracker itself (onReplyForFlags: prompt lists it, answer "end e1" makes the card)', async () => {
    const { isTrackerCall } = await import('./helpers.mjs');
    const N = await import('../../extension/names.mjs');
    const { TRACKED_KEY } = await import('../../extension/tracker.mjs').then(m => ({ TRACKED_KEY: m.TRACKED_KEY ?? 'worldscrawl_tracked' }));
    const h = H.inn(undefined, { effects: IMPORTED });
    const c = h.c;
    assert.ok(soakedAt(c, 1), 'the imported soak is in force');
    const reads = [];
    const model = c.generateRaw;
    c.generateRaw = async args => {
        if (isTrackerCall(args)) { reads.push(String(args?.prompt ?? '')); return JSON.stringify({ place: null, wait: null, people: [{ id: N.handleOf('hesk'), action: 'end', effect: 'e1', why: 'she dried her hair' }] }); }
        return model(args);
    };
    c.chat.push({ is_user: true, mes: 'I hand her a towel.', swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_intent_checked: true } });
    c.chat.push({ is_user: false, mes: 'Hesk dries her hair with the towel.', swipe_id: 0, swipes: ['Hesk dries her hair with the towel.'], swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: 'dry' } });
    const at = c.chat.length - 1;
    await H.discovery.onReplyForFlags(at);
    await H.flush(40);
    assert.equal(reads.length, 1, 'one tracker read');
    assert.match(reads[0], /Active temporary changes: \[e1\] [^;\n]*caught in the rain|Active temporary changes: \[e1\] [^;\n]*soaked/, 'the imported change is listed with its ref');
    assert.equal(c.chat[at].extra[TRACKED_KEY]?.refs?.e1?.owner, 'imp:hesk:0', 'the ref the prompt was built with is stored on the reply');
    const o = H.ownersOn(c, at).find(s => s.op === 'end' || s.candidate?.op === 'end' || s.committed?.op === 'end');
    assert.equal(o?.endsOwner ?? o?.candidate?.endsOwner, 'imp:hesk:0');
    assert.ok(H.scene.decideNpc(c.chat, o.identity, o.decisionRev, 'approve', { token: o.candidate.token, elapsed: H.elapsedAt(c, at) }).ok);
    assert.ok(!soakedAt(c, at), 'ended from here on');
    assert.ok(soakedAt(c, 1), 'still in force before the end');
});

test('O13: an imported temporary change and a later chat change; the imported one ends first: the chat change stays, recomputed', async () => {
    const { c } = H.boot(() => '{}', { effects: [{ op: 'set', target: 'appearance.features.hair', text: 'red', intent: 'dyed red', remaining: 20 }] });
    assert.equal(H.hair(H.view(c, 0)), 'red');
    const i = H.after(c, 5);
    await H.kept(c, i, soak('2h'));
    assert.equal(H.hair(H.view(c)), 'red');
    H.after(c, 30);
    assert.equal(H.hair(H.view(c)), 'two copper braids wound tight at the crown');
    assert.ok(soaked(c), 'the chat change stays');
});
