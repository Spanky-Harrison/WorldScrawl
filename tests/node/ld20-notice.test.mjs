// LD-20 item 7 and §3b: one combined expiry notice per turn for people and places, and the model call a non-add change
// dropping out under a later full rewrite costs (it holds the turn: working, failed, Check again). Through the generation
// interceptor, the in-process map server, the tracker handler and the card, with a stubbed model.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as H from './ld20-harness.mjs';
const { EXPIRED_KIND } = await import('../../extension/npcexpiry.mjs');

const { inn, NOTHING, SMOKE, smoke, T } = H;
const waitTurn = (c, minutes) => { c.chat.push({ is_user: true, mes: `I [wait] ${minutes} minutes.`, swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_intent_checked: true, worldscrawl_wait: { seconds: minutes * 60 } } }); return c.chat.length - 1; };
const narrate = () => globalThis.worldscrawlInterceptor([], 0, () => {}, 'normal');
const notices = c => c.chat.map((m, i) => ({ m, i })).filter(x => x.m.extra?.worldscrawl_notice && /expired/.test(x.m.extra.worldscrawl_notice_kind));
const until = async (f, n = 100) => { for (let i = 0; i < n && !f(); i++) await H.flush(10); };
const personCard = (doc, i) => H.mesEl(doc, i)?.querySelector('.worldscrawl_npcexpired');
const placeCard = (doc, i) => H.mesEl(doc, i)?.querySelector('.worldscrawl_placeexpired');

// ------------------------------------------------------------------ item 7: one notice
test('item 7 (QA 20 #36): a person and a place change run out on one wait: exactly ONE notice naming Hesk then the Common Room', async () => {
    const { c } = inn(undefined, { place: smoke('30m') });
    await H.kept(c, 1, { op: 'add', target: 'hair', text: 'soaked', intent: 'hair soaked', lasts: '20m' });
    const host = waitTurn(c, 40);
    await narrate();
    const got = notices(c);
    assert.equal(got.length, 1, got.map(x => x.m.mes).join(' | '));
    const n = got[0].m;
    assert.equal(n.extra.worldscrawl_notice_kind, EXPIRED_KIND);
    assert.equal(got[0].i, host + 1, 'right after the player line');
    assert.equal(n.extra.worldscrawl_notice_people.length, 1);
    assert.equal(n.extra.worldscrawl_notice_places.length, 1);
    assert.match(n.mes, /Hesk/); assert.match(n.mes, /Common Room|Smoke fills the common room/);
    assert.ok(n.mes.indexOf('Hesk') < n.mes.search(/Smoke fills|Common Room/), 'person first, then place');
    const doc = H.draw(c);
    assert.ok(personCard(doc, got[0].i), 'the person expiry card under it');
    assert.ok(placeCard(doc, got[0].i), 'the place expiry card under it');
    // The next turn: no second notice.
    c.chat.push({ is_user: false, mes: 'The air clears.', swipe_id: 0, swipe_info: [{ extra: {} }], extra: {} });
    waitTurn(c, 1);
    await narrate();
    assert.equal(notices(c).length, 1, 'never announced twice');
    // Deleting the notice undoes nothing (notices carry no changes).
    const looks = H.view(c).looks;
    c.chat.splice(got[0].i, 1);
    assert.equal(H.view(c).looks, looks);
    assert.equal(notices(c).length, 0);
});
test('item 7: a person-only turn and a place-only turn each post one notice', async () => {
    const a = inn();
    await H.kept(a.c, 1, { op: 'add', target: 'hair', text: 'soaked', intent: 'hair soaked', lasts: '20m' });
    waitTurn(a.c, 40);
    await narrate();
    assert.equal(notices(a.c).length, 1);
    assert.equal(notices(a.c)[0].m.extra.worldscrawl_notice_places.length, 0);
    const b = inn(undefined, { place: smoke('30m') });
    waitTurn(b.c, 40);
    await narrate();
    assert.equal(notices(b.c).length, 1);
    assert.equal(notices(b.c)[0].m.extra.worldscrawl_notice_people.length, 0);
});
test('item 7 NIT: a person and a place change end at the same second and the person rebuild fails: one notice; the person card shows the failure and Check again, the place card does not; the text lists both', async () => {
    const { c } = inn(p => (H.isRebuild(p) && H.intentsIn(p).length === 1 && /gnoll/.test(p) && !/braided/.test(p) ? 'I will not.' : H.traitModel(T)(p)), { place: smoke('20m') });
    await H.kept(c, 1, { op: 'set', target: 'hair', text: 'braided', intent: 'hair braided', lasts: '20m' });
    c.chat.push({ is_user: false, mes: 'A spell.', swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: 'inn2' } });
    await H.kept(c, 2, { op: 'full', target: 'appearance', intent: 'turned into a gnoll', lasts: '2h' });
    waitTurn(c, 30);
    await narrate();
    const got = notices(c);
    assert.equal(got.length, 1);
    const n = got[0];
    assert.equal(n.m.extra.worldscrawl_notice_people.length, 1);
    assert.equal(n.m.extra.worldscrawl_notice_places.length, 1);
    assert.match(n.m.mes, /Hesk/); assert.match(n.m.mes, /Smoke fills the common room|Common Room/);
    const doc = H.draw(c);
    const pc = personCard(doc, n.i), pl = placeCard(doc, n.i);
    assert.match(pc.textContent, /⚠.*failed/);
    assert.ok(H.btns(pc).includes('Check again'));
    assert.doesNotMatch(pl.textContent, /failed/);
    assert.ok(!H.btns(pl).includes('Check again'));
});
test('O14: three changes end at the same second; one wait crosses all: one recompute, one notice naming all three', async () => {
    const { c, calls } = inn();
    await H.kept(c, 1, { op: 'add', target: 'hair', text: 'soaked', intent: 'hair soaked', lasts: '20m' });
    await H.kept(c, 1, { op: 'set', target: 'eyes', text: 'glowing', intent: 'eyes glowing', lasts: '20m' });
    await H.kept(c, 1, { op: 'add', target: 'outfit.note', text: 'muddy', intent: 'muddy clothes', lasts: '20m' });
    const n0 = calls.length;
    waitTurn(c, 30);
    await narrate();
    const got = notices(c);
    assert.equal(got.length, 1);
    assert.equal(got[0].m.extra.worldscrawl_notice_people.length, 3);
    assert.equal(calls.slice(n0).filter(x => H.isRebuild(x.prompt) || H.isRemoval(x.prompt)).length, 0, 'engine-only');
    const v = H.view(c);
    assert.doesNotMatch(v.looks, /soaked|muddy/);
});

// ------------------------------------------------------------------ §3b: the blocking call (RISK 2)
/** O15's stack: a temporary braid (20m) under a later temporary gnoll (2h). */
async function o15(model) {
    const h = inn(model);
    await H.kept(h.c, 1, { op: 'set', target: 'hair', text: 'braided', intent: 'hair braided', lasts: '20m' });
    h.c.chat.push({ is_user: false, mes: 'A spell.', swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: 'inn2' } });
    await H.kept(h.c, 2, { op: 'full', target: 'appearance', intent: 'turned into a gnoll', lasts: '2h' });
    return h;
}
const isGnollRebuild = p => H.isRebuild(p) && !/braided/.test(p);
test('B1: the braid runs out under the gnoll: the rebuild holds the turn; the notice card says working…; when it answers the turn goes on and the notice names her new look', async () => {
    let release;
    const gate = new Promise(r => { release = r; });
    const { c, calls, blocks } = await o15(p => (isGnollRebuild(p) ? gate.then(() => H.traitModel(T)(p)) : H.traitModel(T)(p)));
    const n0 = calls.length;
    waitTurn(c, 30);
    let done = false;
    const turn = narrate().then(() => { done = true; });
    await until(() => calls.slice(n0).some(x => isGnollRebuild(x.prompt)));
    await H.flush(30);
    assert.equal(done, false, 'the interceptor has not returned');
    assert.equal(blocks.worldscrawl_facts ?? '', '', 'no narrator facts yet');
    const at = notices(c)[0]?.i;
    assert.ok(at > 0, 'the notice is already posted');
    assert.match(personCard(H.draw(c), at).textContent, /working…/);
    release();
    await turn;
    assert.equal(done, true);
    assert.equal(H.hair(H.view(c)), 'a coarse gnoll mane');
    assert.doesNotMatch(personCard(H.draw(c), at).textContent, /working|failed/);
    assert.match(c.chat[at].mes, /Looks now: hair braided \+ turned into a gnoll|Looks now: turned into a gnoll/);
});
for (const [label, bad] of [['an unusable answer', () => 'I cannot do that.'], ['a timeout', () => { throw Object.assign(new Error('the model timed out'), { name: 'TimeoutError' }); }]]) {
    test(`B2: the rebuild fails (${label}): failed with Check again on the notice card; no Notes/Outfit for her in that turn; no new call on a later turn; Check again asks once and resolves`, async () => {
        let fail = true;
        const { c, calls, blocks } = await o15(p => (isGnollRebuild(p) && fail ? bad() : H.traitModel(T)(p)));
        const n0 = calls.length;
        const host = waitTurn(c, 30);
        await narrate();
        const at = notices(c)[0].i;
        const asked = () => calls.slice(n0).filter(x => isGnollRebuild(x.prompt)).length;
        const tries = asked();
        assert.ok(tries >= 1);
        let card = personCard(H.draw(c), at);
        assert.match(card.textContent, /⚠.*failed/);
        assert.ok(H.btns(card).includes('Check again'));
        assert.equal(H.view(c).body, '', 'unresolved: Notes blank');
        assert.doesNotMatch(blocks.worldscrawl_facts ?? '', /a gnoll frame/);
        // A later turn does not ask again for that key.
        c.chat.push({ is_user: false, mes: 'She growls.', swipe_id: 0, swipe_info: [{ extra: {} }], extra: {} });
        waitTurn(c, 1);
        await narrate();
        assert.equal(asked(), tries, 'exhausted: no automatic re-ask');
        // Check again: one more call; a good answer resolves the look.
        fail = false;
        H.byText(personCard(H.draw(c), at), 'Check again').click();
        await until(() => H.scene.appearJobs(c.chat[host]).length === 0);
        await H.flush(40);
        assert.equal(asked(), tries + 1);
        assert.equal(H.view(c).body, 'a gnoll frame');
        card = personCard(H.draw(c), at);
        assert.doesNotMatch(card.textContent, /failed/);
    });
}
test('B3: an add running out under a later full: zero model calls and the turn is not held', async () => {
    const h = inn();
    await H.kept(h.c, 1, { op: 'add', target: 'hair', text: 'soaked', intent: 'hair soaked', lasts: '20m' });
    h.c.chat.push({ is_user: false, mes: 'A spell.', swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: 'inn2' } });
    await H.kept(h.c, 2, { op: 'full', target: 'appearance', intent: 'turned into a gnoll', lasts: '2h' });
    const n0 = h.calls.length;
    waitTurn(h.c, 30);
    await narrate();
    assert.equal(h.calls.slice(n0).filter(x => H.isRebuild(x.prompt) || H.isRemoval(x.prompt)).length, 0);
    assert.equal(notices(h.c).length, 1);
    assert.doesNotMatch(H.view(h.c).looks, /soaked/);
    assert.match(h.blocks.worldscrawl_facts ?? '', /a gnoll frame|gnoll/);
});
