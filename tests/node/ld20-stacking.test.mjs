// LD-20 items 8 and 4: an NPC's look is recomputed from the whole active stack in time order whenever a change starts,
// expires or ends, in any order (scope §1-§3). Through the real handlers: applyTrackerResult -> the card -> decideNpc approve
// -> the game clock from [wait] messages -> npcAt / the Cast pane / ensureAppearanceRebuilds, with a stubbed model.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as H from './ld20-harness.mjs';
const { reviewFields } = await import('../../extension/replay.mjs');

const GNOLL = 'turned into a gnoll';
const T = { [GNOLL]: { height: 80, hair: 'a coarse gnoll mane', notes: 'a gnoll frame' } };
const gnoll = (lasts = '2h') => ({ op: 'full', target: 'appearance', intent: GNOLL, ...(lasts ? { lasts } : {}) });
const setH = (n, lasts) => ({ op: 'set', target: 'height', text: String(n), ...(lasts ? { lasts } : {}) });
const setHair = (text, lasts) => ({ op: 'set', target: 'hair', text, intent: `hair ${text}`, ...(lasts ? { lasts } : {}) });
const addHair = (text, lasts) => ({ op: 'add', target: 'hair', text, intent: `hair ${text}`, ...(lasts ? { lasts } : {}) });
const fullOf = (intent, lasts = '3h', traits) => ({ op: 'full', target: 'appearance', intent, ...(lasts ? { lasts } : {}) });
const H71 = 71;
const rebuilds = calls => calls.filter(x => H.isRebuild(x.prompt));
const removals = calls => calls.filter(x => H.isRemoval(x.prompt));
const modelCalls = calls => calls.filter(x => H.isRebuild(x.prompt) || H.isRemoval(x.prompt));
/** The live height after the turn's rebuild (if any) at the last message. */
async function heightNow(c) { await H.rebuild(c); return H.height(H.view(c)); }

// ------------------------------------------------------------------ §2a: temporary gnoll 80, then temporary shrink 30
test('§2a: gnoll 80 then shrink 30; the shrink runs out first: 71 -> 80 -> 30 -> 80 -> 71', async () => {
    const { c } = H.boot(H.traitModel(T));
    assert.equal(H.height(H.view(c, 0)), H71, 'start: base');
    await H.kept(c, 0, gnoll('2h'));
    assert.equal(H.height(H.view(c, 0)), 80, 'gnoll payload writes height');
    const i = H.after(c, 10);
    await H.kept(c, i, setH(30, '30m'));
    assert.equal(H.height(H.view(c, i)), 30, 'the later shrink wins');
    H.after(c, 40);
    assert.equal(await heightNow(c), 80, 'shrink gone: the gnoll is the newest height writer left');
    H.after(c, 90);
    assert.equal(await heightNow(c), H71, 'both gone: base');
});
test('§2a alternative: the gnoll runs out first: the shrink is still active (30)', async () => {
    const { c } = H.boot(H.traitModel(T));
    await H.kept(c, 0, gnoll('20m'));
    const i = H.after(c, 10);
    await H.kept(c, i, setH(30, '2h'));
    H.after(c, 15);
    assert.equal(await heightNow(c), 30);
});

// ------------------------------------------------------------------ §2b: lasting 75 vs temporary gnoll 80 (time order, not duration class)
test('§2b.1: temp gnoll 80, then a later lasting set 75: 75, still 75 after the gnoll expires', async () => {
    const { c } = H.boot(H.traitModel(T));
    await H.kept(c, 0, gnoll('30m'));
    const i = H.after(c, 5);
    await H.kept(c, i, setH(75));
    assert.equal(H.height(H.view(c, i)), 75);
    H.after(c, 60);
    assert.equal(await heightNow(c), 75);
});
test('§2b.2: lasting set 75, then a later temp gnoll 80: 80 while the gnoll lasts, 75 after', async () => {
    const { c } = H.boot(H.traitModel(T));
    await H.kept(c, 0, setH(75));
    const i = H.after(c, 5);
    await H.kept(c, i, gnoll('30m'));
    assert.equal(H.height(H.view(c, i)), 80);
    H.after(c, 60);
    assert.equal(await heightNow(c), 75);
});
test('§2b.3: temp gnoll 80, then a later lasting full (75): 75; still 75 after the gnoll expires, with no new call', async () => {
    const { c, calls } = H.boot(H.traitModel({ ...T, 'grew old': { height: 75, notes: 'stooped with age' } }));
    await H.kept(c, 0, gnoll('30m'));
    const i = H.after(c, 5);
    await H.kept(c, i, fullOf('grew old', null));
    assert.equal(H.height(H.view(c, i)), 75);
    const n = modelCalls(calls).length;
    H.after(c, 60);
    assert.equal(await heightNow(c), 75);
    assert.equal(modelCalls(calls).length, n, 'the lasting run alone was asked for the lasting view; reused');
});
test('§2b.4: temp set 80, then a later lasting full (75): 75 (the set is in the full\'s input)', async () => {
    const { c, calls } = H.boot(H.traitModel({ 'grew old': { height: 75 } }));
    await H.kept(c, 0, setH(80, '30m'));
    const i = H.after(c, 5);
    await H.kept(c, i, fullOf('grew old', null));
    assert.equal(H.height(H.view(c, i)), 75);
    assert.ok(rebuilds(calls).some(x => /"height": "?80"?/.test(x.prompt)), 'asked on the input with the set');
});
test('§2b.5: lasting full (75), then a later temp set 80: 80 while the set lasts, 75 after', async () => {
    const { c } = H.boot(H.traitModel({ 'grew old': { height: 75 } }));
    await H.kept(c, 0, fullOf('grew old', null));
    const i = H.after(c, 5);
    await H.kept(c, i, setH(80, '30m'));
    assert.equal(H.height(H.view(c, i)), 80);
    H.after(c, 60);
    assert.equal(await heightNow(c), 75);
});

// ------------------------------------------------------------------ §2b on the LD-19 card: rows from the live view
/** The tracker proposes `item` on message i; the pending card's rows (the review panel). */
async function cardRows(c, i, item) {
    await H.track(i, { id: 'hesk', action: 'appearance', ...item });
    const o = H.ownerOn(c, i);
    assert.equal(o?.candidate?.phase, 'review');
    return reviewFields(o.candidate).map(r => [r.label, r.before, r.after]);
}
test('§2b card: temp gnoll 80 active, a later lasting set 75: exactly one row "Height 80 in -> 75 in", no (lasting)/(for now) pair', async () => {
    const { c } = H.boot(H.traitModel(T));
    await H.kept(c, 0, gnoll('2h'));
    const i = H.after(c, 5);
    const got = await cardRows(c, i, setH(75));
    assert.deepEqual(got.map(r => r[0]), ['Height']);
    const doc = H.draw(c);
    const el = H.mesEl(doc, i).querySelector('.worldscrawl_npcpending');
    const labels = [...new Set(el.querySelectorAll('.wsdiff-label').map(l => l.textContent.replace(/ \(unchanged\)$/, '')))];
    assert.deepEqual(labels, ['Height']);
    const text = el.querySelectorAll('.wsdiff-text').map(t => t.textContent).join(' ');
    assert.match(text, /80 in/); assert.match(text, /75 in/);
});
test('§2b card: a lasting set 75 then a temp gnoll: the gnoll card shows "(for now)" rows against 75', async () => {
    const { c } = H.boot(H.traitModel(T));
    await H.kept(c, 0, setH(75));
    const i = H.after(c, 5);
    const got = await cardRows(c, i, gnoll('30m'));
    const h = got.find(r => r[0] === 'Height (for now)');
    assert.ok(h, JSON.stringify(got));
    assert.ok(got.every(r => / \(for now\)$/.test(r[0])), 'every row of a temporary change says for now');
});
test('§2b card: temp gnoll 80 then a later lasting full 75: plain rows, Height 80 -> 75', async () => {
    const { c } = H.boot(H.traitModel({ ...T, 'grew old': { height: 75 } }));
    await H.kept(c, 0, gnoll('2h'));
    const i = H.after(c, 5);
    const got = await cardRows(c, i, fullOf('grew old', null));
    assert.ok(got.every(r => !/\((lasting|for now)\)/.test(r[0])), JSON.stringify(got));
    assert.deepEqual(got.find(r => r[0] === 'Height')?.slice(1), ['80 in', '75 in']);
});
test('§2b card: temp set 80 then a later lasting full 75: Height 80 -> 75', async () => {
    const { c } = H.boot(H.traitModel({ 'grew old': { height: 75 } }));
    await H.kept(c, 0, setH(80, '2h'));
    const i = H.after(c, 5);
    const got = await cardRows(c, i, fullOf('grew old', null));
    assert.deepEqual(got.find(r => r[0] === 'Height')?.slice(1), ['80 in', '75 in']);
});
test('§2b card: lasting full 75 then a later temp set 80: one row "Height (for now)" 75 -> 80', async () => {
    const { c } = H.boot(H.traitModel({ 'grew old': { height: 75 } }));
    await H.kept(c, 0, fullOf('grew old', null));
    const i = H.after(c, 5);
    assert.deepEqual(await cardRows(c, i, setH(80, '30m')), [['Height (for now)', '75 in', '80 in']]);
});

// ------------------------------------------------------------------ §2c: additions are their own layer
const BRAIDS = 'two copper braids wound tight at the crown';
const hairNow = c => H.hair(H.view(c));
const looksNow = c => H.view(c).looks;
test('§2c: soaked add, then a black replace keeps the soak (black, now soaked); the soak runs out: black (dry)', async () => {
    const { c } = H.boot();
    await H.kept(c, 0, addHair('soaked', '20m'));
    assert.equal(hairNow(c), BRAIDS); assert.match(looksNow(c), /\(now soaked\)/);
    const i = H.after(c, 5);
    await H.kept(c, i, setHair('black', '2h'));
    assert.equal(hairNow(c), 'black'); assert.match(looksNow(c), /\(now soaked\)/, 'the later replace does not clear the earlier add');
    H.after(c, 30);
    assert.equal(hairNow(c), 'black'); assert.doesNotMatch(looksNow(c), /soaked/);
});
test('§2c: red at t2, black at t3 (both replace): black', async () => {
    const { c } = H.boot();
    await H.kept(c, 0, setHair('red', '2h'));
    const i = H.after(c, 5);
    await H.kept(c, i, setHair('black', '2h'));
    assert.equal(hairNow(c), 'black');
});
test('§2c: black replace, then a soaked add: black (now soaked)', async () => {
    const { c } = H.boot();
    await H.kept(c, 0, setHair('black', '2h'));
    const i = H.after(c, 5);
    await H.kept(c, i, addHair('soaked', '20m'));
    assert.equal(hairNow(c), 'black'); assert.match(looksNow(c), /\(now soaked\)/);
});
test('§2c: soaked add, black replace, then a later white replace: white (now soaked)', async () => {
    const { c } = H.boot();
    await H.kept(c, 0, addHair('soaked', '2h'));
    let i = H.after(c, 5);
    await H.kept(c, i, setHair('black', '2h'));
    i = H.after(c, 5);
    await H.kept(c, i, setHair('white', '2h'));
    assert.equal(hairNow(c), 'white'); assert.match(looksNow(c), /\(now soaked\)/);
});
test('§2c: black set, a temp full gnoll, then a soaked add: gnoll hair (now soaked); the full\'s input has the black set and no soak; the soak ending costs no call', async () => {
    const { c, calls } = H.boot(H.traitModel(T));
    await H.kept(c, 0, setHair('black', '3h'));
    let i = H.after(c, 5);
    await H.kept(c, i, gnoll('2h'));
    assert.equal(rebuilds(calls).length, 1);
    assert.match(rebuilds(calls)[0].prompt, /"hair": "black"/, 'the full is asked on base + the black set');
    i = H.after(c, 5);
    await H.kept(c, i, addHair('soaked', '20m'));
    assert.equal(hairNow(c), 'a coarse gnoll mane'); assert.match(looksNow(c), /\(now soaked\)/);
    assert.equal(modelCalls(calls).length, 1, 'adding the soak asks nothing');
    assert.ok(calls.every(x => !/soaked/.test(x.prompt)), 'the soak is never in a full\'s input');
    H.after(c, 30);
    await H.rebuild(c);
    assert.equal(hairNow(c), 'a coarse gnoll mane'); assert.doesNotMatch(looksNow(c), /soaked/);
    assert.equal(modelCalls(calls).length, 1, 'the soak ending: no model call, the full\'s key is unchanged');
});

// ------------------------------------------------------------------ §3a: out-of-order expiry (O1-O10, O15, O16)
test('O1: gnoll 80 (2h) then shrink 30 (30m); the shrink expires first: 80', async () => {
    const { c } = H.boot(H.traitModel(T));
    await H.kept(c, 0, gnoll('2h'));
    const i = H.after(c, 5);
    await H.kept(c, i, setH(30, '30m'));
    H.after(c, 40);
    assert.equal(await heightNow(c), 80);
});
test('O2: gnoll 80 (20m) then shrink 30 (2h); the gnoll expires first: 30', async () => {
    const { c } = H.boot(H.traitModel(T));
    await H.kept(c, 0, gnoll('20m'));
    const i = H.after(c, 5);
    await H.kept(c, i, setH(30, '2h'));
    H.after(c, 30);
    assert.equal(await heightNow(c), 30);
});
test('O3: temp full A, temp add B (soaked), temp full C; B ends in the middle: its phrase drops, no call, A and C stay one run', async () => {
    const { c, calls } = H.boot(H.traitModel({ 'alpha change': { hair: 'alpha hair' }, 'gamma change': { notes: 'gamma body' } }));
    await H.kept(c, 0, fullOf('alpha change'));
    let i = H.after(c, 5);
    await H.kept(c, i, addHair('soaked', '20m'));
    i = H.after(c, 5);
    await H.kept(c, i, fullOf('gamma change'));
    const run = rebuilds(calls).at(-1);
    assert.deepEqual(H.intentsIn(run.prompt), ['alpha change', 'gamma change'], 'the add does not split the run');
    const runKeys = H.composeKeys(c).filter(k => /@in:/.test(k));
    assert.match(looksNow(c), /\(now soaked\)/);
    const n = modelCalls(calls).length;
    H.after(c, 20);
    await H.rebuild(c);
    assert.doesNotMatch(looksNow(c), /soaked/);
    assert.deepEqual(H.composeKeys(c).filter(k => /@in:/.test(k)), runKeys, 'same run, same input, same key: nothing new written');
    assert.equal(modelCalls(calls).length, n, 'no call');
    assert.equal(H.view(c).body, 'gamma body');
});

const ABC = { 'alpha change': { hair: 'alpha hair' }, 'beta change': { height: 90 }, 'gamma change': { notes: 'gamma body' } };
/** Three stacked temporary fulls A, B, C (one run), each approved on its own message; lasts in minutes. */
async function threeFulls(lasts) {
    const h = H.boot(H.traitModel(ABC));
    await H.kept(h.c, 0, fullOf('alpha change', `${lasts[0]}m`));
    let i = H.after(h.c, 5);
    await H.kept(h.c, i, fullOf('beta change', `${lasts[1]}m`));
    i = H.after(h.c, 5);
    await H.kept(h.c, i, fullOf('gamma change', `${lasts[2]}m`));
    assert.deepEqual(H.intentsIn(rebuilds(h.calls).at(-1).prompt), ['alpha change', 'beta change', 'gamma change']);
    return h;
}
test('O4: A, B, C temp fulls; B (middle) ends first: the removal call from the cached A‖B‖C answer, "remove B", keep A and C', async () => {
    const { c, calls } = await threeFulls([180, 20, 180]);
    const n = calls.length;
    H.after(c, 20);
    await H.rebuild(c);
    const asked = calls.slice(n);
    assert.equal(asked.length, 1, 'one call');
    assert.ok(H.isRemoval(asked[0].prompt), 'the removal call, not a rebuild');
    assert.deepEqual(H.removedIn(asked[0].prompt), ['beta change']);
    assert.deepEqual(H.keptIn(asked[0].prompt), ['alpha change', 'gamma change']);
    assert.match(asked[0].prompt, /"gist": "alpha change \+ beta change \+ gamma change"/, 'the base is the combined answer');
    assert.match(asked[0].sys, /start from it, not from an older description/);
    const v = H.view(c);
    assert.equal(v.appearance.gist, 'alpha change + gamma change');
    assert.equal(v.body, 'removal: gamma body');
    assert.ok(H.composeKeys(c).some(k => /alpha change/.test(k) && /gamma change/.test(k) && !/beta change/.test(k) && /@in:/.test(k)), 'cached under the remaining run\'s key');
    // The removal answer is cached under the remaining run's key: a second read asks nothing.
    await H.rebuild(c);
    H.after(c, 1);
    await H.rebuild(c);
    assert.equal(calls.length, n + 1, 'asked once');
    assert.equal(H.view(c).appearance.gist, 'alpha change + gamma change');
});
test('O5: A, B, C temp fulls; A (first) expires first: the removal call for B‖C on the base', async () => {
    const { c, calls } = await threeFulls([20, 180, 180]);
    const n = calls.length;
    H.after(c, 20);
    await H.rebuild(c);
    const asked = calls.slice(n);
    assert.equal(asked.length, 1);
    assert.ok(H.isRemoval(asked[0].prompt));
    assert.deepEqual(H.removedIn(asked[0].prompt), ['alpha change']);
    assert.deepEqual(H.keptIn(asked[0].prompt), ['beta change', 'gamma change']);
    assert.equal(H.view(c).appearance.gist, 'beta change + gamma change');
    assert.equal(H.height(H.view(c)), 90);
});
test('O6: A, B, C temp fulls; C (last) expires first: A‖B is the earlier cached key, reused with no call', async () => {
    const { c, calls } = await threeFulls([180, 180, 20]);
    const n = calls.length;
    H.after(c, 20);
    await H.rebuild(c);
    assert.equal(calls.length, n, 'no call');
    assert.equal(H.view(c).appearance.gist, 'alpha change + beta change');
});
test('O4 without a cached superset: a rebuild on the input, not a removal call', async () => {
    const { c, calls } = await threeFulls([180, 20, 180]);
    // Drop every compose record: no answer for A‖B‖C is cached anywhere.
    for (const m of c.chat) { delete m.extra.worldscrawl_compose; for (const si of m.swipe_info ?? []) if (si?.extra) delete si.extra.worldscrawl_compose; }
    const n = calls.length;
    H.after(c, 20);
    await H.rebuild(c);
    const asked = calls.slice(n);
    assert.equal(asked.length, 1);
    assert.ok(H.isRebuild(asked[0].prompt) && !H.isRemoval(asked[0].prompt));
    assert.deepEqual(H.intentsIn(asked[0].prompt), ['alpha change', 'gamma change']);
    assert.match(asked[0].prompt, /two copper braids/, 'rebuilt on the pinned base');
});
test('O7: temp full gnoll, then a later lasting set height 75; the gnoll expires: 75', async () => {
    const { c } = H.boot(H.traitModel(T));
    await H.kept(c, 0, gnoll('20m'));
    const i = H.after(c, 5);
    await H.kept(c, i, setH(75));
    H.after(c, 30);
    assert.equal(await heightNow(c), 75);
});
test('O8: lasting set 75, then a later temp full gnoll 80; the gnoll expires: 75', async () => {
    const { c } = H.boot(H.traitModel(T));
    await H.kept(c, 0, setH(75));
    const i = H.after(c, 5);
    await H.kept(c, i, gnoll('20m'));
    assert.equal(H.height(H.view(c)), 80);
    H.after(c, 30);
    assert.equal(await heightNow(c), 75);
});
test('O9: soaked add, a later black replace, a later muddy add; the black replace ends (not the soak): base hair (now soaked, muddy)', async () => {
    const { c } = H.boot();
    await H.kept(c, 0, addHair('soaked', '3h'));
    let i = H.after(c, 5);
    await H.kept(c, i, setHair('black', '20m'));
    i = H.after(c, 5);
    await H.kept(c, i, addHair('muddy', '3h'));
    assert.equal(hairNow(c), 'black');
    H.after(c, 30);
    assert.equal(hairNow(c), BRAIDS);
    assert.match(looksNow(c), /\(now soaked, muddy\)/);
});
test('O10: soaked add, a later black replace; the soak ends first: black (dry)', async () => {
    const { c } = H.boot();
    await H.kept(c, 0, addHair('soaked', '20m'));
    const i = H.after(c, 5);
    await H.kept(c, i, setHair('black', '3h'));
    H.after(c, 30);
    assert.equal(hairNow(c), 'black');
    assert.doesNotMatch(looksNow(c), /soaked/);
});
test('O15: a temp hair set "braided" (20m) under a later temp full gnoll (2h); the set expires: one rebuild on the base without the braid', async () => {
    const { c, calls } = H.boot(H.traitModel(T));
    await H.kept(c, 0, setHair('braided', '20m'));
    const i = H.after(c, 5);
    await H.kept(c, i, gnoll('2h'));
    assert.match(rebuilds(calls)[0].prompt, /"hair": "braided"/, 'the set was the full\'s input');
    const before = H.composeKeys(c).filter(k => /@in:/.test(k));
    const n = calls.length;
    H.after(c, 30);
    await H.rebuild(c);
    const asked = calls.slice(n);
    assert.equal(asked.length, 1, 'one rebuild');
    assert.ok(H.isRebuild(asked[0].prompt) && !H.isRemoval(asked[0].prompt), 'a rebuild: a superset would sit on another input');
    assert.doesNotMatch(asked[0].prompt, /braided/);
    assert.ok(H.composeKeys(c).some(k => /@in:/.test(k) && !before.includes(k)), 'a new key: the input changed');
    assert.equal(hairNow(c), 'a coarse gnoll mane');
});
test('O16: a temp add "soaked" (20m) under a later temp full gnoll (2h); the add expires: the key is unchanged, no call', async () => {
    const { c, calls } = H.boot(H.traitModel(T));
    await H.kept(c, 0, addHair('soaked', '20m'));
    const i = H.after(c, 5);
    await H.kept(c, i, gnoll('2h'));
    assert.ok(calls.every(x => !/soaked/.test(x.prompt)), 'the add is not in the full\'s input');
    const keys = H.composeKeys(c).filter(k => /@in:/.test(k));
    assert.match(looksNow(c), /\(now soaked\)/);
    const n = calls.length;
    H.after(c, 30);
    await H.rebuild(c);
    assert.equal(calls.length, n, 'no call');
    assert.deepEqual(H.composeKeys(c).filter(k => /@in:/.test(k)), keys, 'the run key is unchanged');
    assert.doesNotMatch(looksNow(c), /soaked/);
    assert.equal(H.height(H.view(c)), 80);
});

// ------------------------------------------------------------------ ties and the lasting view
test('ties at the same game second go by chat order: the later message\'s set wins', async () => {
    const { c } = H.boot();
    await H.kept(c, 0, setHair('red', '2h'));
    const i = H.after(c, 0);
    await H.kept(c, i, setHair('black', '2h'));
    assert.equal(H.elapsedAt(c, 0), H.elapsedAt(c, i));
    assert.equal(hairNow(c), 'black');
});
test('the lasting view (export) is the same walk over lasting changes only', async () => {
    const { c } = H.boot(H.traitModel(T));
    await H.kept(c, 0, setH(75));
    const i = H.after(c, 5);
    await H.kept(c, i, gnoll('2h'));
    const v = H.view(c);
    assert.equal(H.height(v), 80);
    assert.equal(Number(v.lasting?.appearance?.height ?? v.lasting?.height), 75);
});

// ------------------------------------------------------------------ item 5: the Cast pane credits the latest writer
test('item 5: a lasting height 75 after a temporary gnoll: Height cites the 75 set only, and keeps citing it after the gnoll ends', async () => {
    const { c } = H.boot(H.traitModel(T));
    await H.kept(c, 0, gnoll('30m'));
    const i = H.after(c, 5);
    await H.kept(c, i, setH(75));
    const s = H.row(c, i, 'Height').source;
    assert.match(s, new RegExp(`message #${i}`)); assert.doesNotMatch(s, /message #0/);
    assert.match(H.row(c, i, 'Notes').source, /message #0/, 'the gnoll still owns Notes');
    const j = H.after(c, 60);
    await H.rebuild(c);
    assert.match(H.row(c, j, 'Height').source, new RegExp(`message #${i}`));
    assert.doesNotMatch(H.row(c, j, 'Notes').source, /message #0/, 'the expired gnoll is not cited');
});

test('item 5, no compose sources: the Cast pane falls back to the target, and still skips a change that ran out', async () => {
    const { c } = H.boot(H.traitModel(T));
    await H.kept(c, 0, gnoll('30m'));
    const i = H.after(c, 5);
    await H.kept(c, i, setH(75));
    const j = H.after(c, 60);
    await H.rebuild(c);
    const p = { ...H.play(c, j) };
    delete p.sources; // a person the live compose gave no sources: the target decides which changes are cited
    const card = H.castdata.resolvedCard(H.rec(), p);
    const src = key => card.find(r => r.key === key)?.source ?? '';
    assert.match(src('Height'), new RegExp(`message #${i}`), 'the lasting set touches Height and is cited');
    assert.doesNotMatch(src('Notes'), /message #0/, 'the expired gnoll is not cited, even with the target fallback');
    assert.doesNotMatch(src('Height'), /message #0/);
});
test('item 4: a cached larger run on another input is not a superset: once the earlier temporary set is gone too, the run is rebuilt', async () => {
    const { c, calls } = H.boot(H.traitModel(ABC));
    await H.kept(c, 0, setH(75, '60m')); // a replace layer under the fulls: in their input
    let i = H.after(c, 5);
    await H.kept(c, i, fullOf('alpha change', '180m'));
    i = H.after(c, 5);
    await H.kept(c, i, fullOf('beta change', '20m'));
    assert.ok(H.composeKeys(c).some(k => /alpha change\|\|beta change @in:/.test(k)), 'A‖B cached on the input with the set');
    const n = calls.length;
    H.after(c, 55); // beta ran out, and so did the set under both: A is now written on another input
    await H.rebuild(c);
    const asked = modelCalls(calls.slice(n));
    assert.equal(asked.length, 1, JSON.stringify(asked.map(x => x.prompt.slice(0, 80))));
    assert.ok(H.isRebuild(asked[0].prompt), 'a rebuild on the new input, not the removal call from A‖B (another input)');
    assert.deepEqual(H.intentsIn(asked[0].prompt), ['alpha change']);
    assert.equal(removals(calls).length, 0);
    assert.equal(H.height(H.view(c)), H71, 'the set ran out: the pinned height again');
});

// ------------------------------------------------------------------ R5.4 (a) for the removal call
const { markerPrompts } = await import('./helpers.mjs');
test('R5.4 (a) for the removal call: with every entry a bare marker, its prompt and system prompt have no text of their own', async () => {
    let bare = false;
    const traits = H.traitModel(ABC);
    const { c, calls } = H.boot(p => (bare ? '{"appearance":{"gist":"g","notes":"n"}}' : traits(p)));
    await H.kept(c, 0, fullOf('alpha change'));
    let i = H.after(c, 5);
    await H.kept(c, i, fullOf('beta change', '20m'));
    i = H.after(c, 5);
    await H.kept(c, i, fullOf('gamma change'));
    bare = true;
    H.ext.setPrompts(markerPrompts(H.PROMPTS));
    try {
        const n = calls.length;
        H.after(c, 20);
        await H.rebuild(c);
        const asked = calls.slice(n);
        assert.equal(asked.length, 1);
        assert.match(asked[0].prompt, /⟦npc\.appearance_remove⟧/);
        assert.match(asked[0].sys, /⟦npc\.appearance_remove_system⟧/);
        const left = t => String(t).replace(/⟦[a-z_.]+⟧/g, ' ');
        for (const t of [asked[0].prompt, asked[0].sys]) assert.match(left(t), /^[\s\p{P}\p{S}]*$/u, JSON.stringify(left(t)).slice(0, 200));
    } finally { H.ext.setPrompts(H.PROMPTS); }
});
