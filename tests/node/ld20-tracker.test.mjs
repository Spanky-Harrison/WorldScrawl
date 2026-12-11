// LD-20 items 2 and 9 through the after-reply tracker itself (onReplyForFlags -> trackReply -> the tracker prompt -> the
// stubbed answer -> applyTrackerResult): the prompt lists each person's temporary changes in force with [eN] refs, the refs are
// fixed when the prompt is built and stored on the reply's tracked mark, a stale read (the reply swiped meanwhile) lands
// nothing, and the prompt carries the item 2 rules.
import test from 'node:test';
import assert from 'node:assert/strict';
import { isTrackerCall } from './helpers.mjs';
import * as H from './ld20-harness.mjs';
const N = await import('../../extension/names.mjs');
const { TRACKED_KEY } = await import('../../extension/tracker.mjs').then(m => ({ TRACKED_KEY: m.TRACKED_KEY ?? 'worldscrawl_tracked' }));

/** The inn with a temporary soak and a temporary gnoll kept on #1; the tracker answer is `answer(prompt)`. */
async function stack(answer) {
    const h = H.inn();
    await H.kept(h.c, 1, { op: 'add', target: 'hair', text: 'soaked', intent: 'hair soaked', lasts: '1h' });
    await H.kept(h.c, 1, { op: 'full', target: 'appearance', intent: 'turned into a gnoll', lasts: '2h' });
    const reads = [];
    const model = h.c.generateRaw;
    h.c.generateRaw = async args => {
        if (isTrackerCall(args)) { const p = String(args?.prompt ?? ''); reads.push(p); return answer(p); }
        return model(args);
    };
    h.c.chat.push({ is_user: true, mes: 'I hand her a towel.', swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_intent_checked: true } });
    h.c.chat.push({ is_user: false, mes: 'Hesk dries her hair with the towel.', swipe_id: 0, swipes: ['Hesk dries her hair with the towel.'], swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: 'dry' } });
    return { ...h, reads, at: h.c.chat.length - 1 };
}
const endAnswer = ref => JSON.stringify({ place: null, wait: null, people: [{ id: N.handleOf('hesk'), action: 'end', effect: ref, why: 'she dried her hair' }] });
const endsOn = (c, i) => H.ownersOn(c, i).filter(s => s.op === 'end' || s.committed?.op === 'end' || s.candidate?.op === 'end');

test('the tracker prompt lists her temporary changes with refs; the refs are stored on the tracked mark; "end e1" makes the "… ends now" card for the soak', async () => {
    const { c, reads, at } = await stack(() => endAnswer('e1'));
    await H.discovery.onReplyForFlags(at);
    await H.flush(40);
    assert.equal(reads.length, 1);
    const line = reads[0].split('\n').find(l => /the landlady \[/.test(l)) ?? '';
    assert.match(line, /\. Active temporary changes: \[e1\] [^;]*soaked[^;]*\(1h left\); \[e2\] [^;]*gnoll[^;]*\(2h left\)\.$/, line);
    const mark = c.chat[at].extra[TRACKED_KEY];
    assert.ok(mark?.refs?.e1 && mark.refs.e2, JSON.stringify(mark));
    const soakOwner = H.ownersOn(c, 1).find(s => s.committed?.op === 'add');
    assert.equal(mark.refs.e1.owner, soakOwner.owner);
    const [end] = endsOn(c, at);
    assert.equal(end?.endsOwner, soakOwner.owner);
    assert.match(H.mesEl(H.draw(c), at).querySelector('.worldscrawl_npcpending').textContent, /"hair soaked" ends now/);
});

test('item 2: the tracker prompt says a full\'s text is the new look, clothing changes are an outfit item (else the outfit note), and Already-done leftovers are not reported again', async () => {
    const { reads, at } = await stack(() => H.NOTHING);
    await H.discovery.onReplyForFlags(at);
    const p = reads[0];
    assert.match(p, /For op full, text must describe the new look \(or be left out\)\./);
    // LD-7 M3a: what happens to a garment is an outfit item of its own (catalog garments only); the note is for the rest.
    assert.match(p, /Clothes are not the look: what someone puts on, takes off or does to a garment is an outfit item \(below\)\./);
    assert.match(p, /Outfit: \{"id": "their-id", "action": "outfit", "op": "change", "item": "peasant dress"/);
    assert.match(p, /A garment that is not on that list gets no outfit item; put it in the outfit note instead/);
    assert.match(p, /If a temporary change the game already ended is listed under Already done, do not report its leftover details again\./);
    assert.match(p, /End: \{"id": "their-id", "action": "end", "effect": "e1"/);
    assert.match(p, /outfit\.note \(clothing condition\)/, 'item 1: the targets offer the outfit note');
});

test('refs across a swipe: the reply is swiped while the tracker reads; the stale answer is dropped; no end lands', async () => {
    let release;
    const gate = new Promise(r => { release = r; });
    const { c, at } = await stack(() => gate.then(() => endAnswer('e1')));
    const reading = H.discovery.onReplyForFlags(at);
    await H.flush(30);
    const m = c.chat[at];
    m.swipes.push('Hesk ignores the towel.'); m.swipe_info.push({ extra: {} }); m.swipe_id = 1; m.mes = m.swipes[1];
    release();
    await reading;
    await H.flush(30);
    assert.equal(endsOn(c, at).length, 0, 'no end on either swipe');
    assert.ok(/\(now soaked\)/.test(H.view(c).looks), 'the soak is still in force');
});
