import './useprompts.mjs';
// LD-7 M3d slice 3: the in-view rule. A known person keeps their name beside the figure word ("Hesk, shrouded") only while a
// concealment the player WITNESSED is in force: the stamp that brought them to full concealment (or added the figure item)
// committed while they were in the player's scene, and the concealment has not ended since (scene changes do not end it).
// Through the real handlers: the tracker read -> card -> decideNpc, framesOf / npcPlayState, the scene's configureNames
// wiring (npcEnv, castPack), shownName / maskText / nameLeaks, and the README sentence on Reveal names.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as H from './ld20-harness.mjs';
import { ROOT, TAVERN } from './helpers.mjs';
const N = await import('../../extension/names.mjs');
const { figureOf } = await import('../../extension/npc.mjs');
const { positionOf } = await import('../../extension/actors.mjs');

const SQUARE = 'riverton:streets/square';
const reply = (c, mes) => { c.chat.push({ is_user: false, mes, swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: 'r' + c.chat.length } }); return c.chat.length - 1; };
const user = (c, mes, where) => { c.chat.push({ is_user: true, mes, swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: 'u' + c.chat.length, ...(where ? { worldscrawl_location: { pc: where } } : {}) } }); return c.chat.length - 1; };
const posOf = c => k => positionOf(c.chat, Math.min(k, c.chat.length - 1), 'pc')?.address ?? '';
const env = c => ({ exists: a => !!a, relocate: {}, names: a => a, clock: k => H.scene.npcClock(c.chat, k), playerAt: posOf(c) });
const play = c => H.npcMod.npcPlayState(c.chat, [H.rec()], env(c)).find(n => n.id === 'hesk');
const knownP = p => ({ ...p, known: { known: true } });
const inn = () => { const h = H.inn(); h.c.chat[0].extra.worldscrawl_location = { pc: TAVERN }; return h; };
const add = (item) => ({ action: 'outfit', op: 'add', item });
const remove = (item) => ({ action: 'outfit', op: 'remove', item });
/** A turn in the inn (or wherever the player is): Hesk's clothing changes, each a real card kept. */
async function turn(h, text, ...items) { const i = reply(h.c, text); for (const it of items) await H.kept(h.c, i, it); return i; }
/** Run with Hesk's file carrying extra worn items (she walks in already dressed in them). */
async function withFile(extra, fn, drop = []) { const was = H.HESK.outfit.worn; H.HESK.outfit.worn = [...was.filter(w => !drop.includes(w.id)), ...extra]; try { return await fn(); } finally { H.HESK.outfit.worn = was; } }
const ROBE = { id: 'robe', garment: 'full_veil_robe', color: 'black' };
const BLIND = { id: 'blind', garment: 'blindfold', color: 'black' };
const GLOVES = { id: 'gl', garment: 'fingerless_gloves', color: 'brown' };
/** The tracker only lists people who are with the player, so an off-screen change is staged: kept in the inn, then the player is moved to the square at that message. */
const away = (c, i) => { c.chat[i].extra.worldscrawl_location = { pc: SQUARE }; };
const fig = (c, p, o = {}) => figureOf(p, { chat: c.chat, env: env(c), cast: [H.rec()], ...o });
const shown = (c, known = true) => { const p = play(c); return N.shownName(known ? knownP(p) : p); };

test('walks in shrouded (from her file) and takes off a glove: concealed, but never seen going on, so a known name stays masked', async () => {
    await withFile([ROBE, BLIND, GLOVES], async () => {
        const h = inn();
        const p0 = play(h.c);
        assert.equal(p0.why.concealment.level, 'full');
        assert.equal(fig(h.c, p0).inView, false, 'from the file');
        assert.equal(shown(h.c), 'a bulky shrouded figure');
        const i = await turn(h, 'She pulls off a glove and rubs her hand.', remove('fingerless gloves'));
        const p = play(h.c);
        assert.equal(p.worn.some(w => w.id === 'gl'), false, 'the glove came off');
        assert.equal(p.why.concealment.level, 'full');
        assert.deepEqual(fig(h.c, p), { label: 'a bulky shrouded figure', word: 'shrouded', inView: false, disguise: false });
        assert.equal(shown(h.c), 'a bulky shrouded figure');
        assert.equal(p.why.concealment.inView, false);
        assert.ok(i > 1);
    });
});

test('puts the robe on in view: heavy at first (no label), then the blindfold completes full concealment in view: "Hesk, shrouded"', async () => {
    const h = inn();
    await turn(h, 'Hesk pulls on a black full veil robe.', add('black full veil robe'));
    let p = play(h.c);
    assert.equal(p.why.concealment.level, 'heavy'); assert.equal(fig(h.c, p), null, 'below full: no label');
    assert.equal(shown(h.c), 'Hesk');
    const k = await turn(h, 'She ties a blindfold over her eyes.', add('blindfold'));
    p = play(h.c);
    assert.equal(p.why.concealment.level, 'full');
    assert.deepEqual(fig(h.c, p), { label: 'a bulky shrouded figure', word: 'shrouded', inView: true, disguise: false });
    assert.equal(shown(h.c), 'Hesk, shrouded'); assert.equal(shown(h.c, false), 'a bulky shrouded figure');
    // a later clothing change that leaves her shrouded is not the concealment's start: it stays in view
    await turn(h, 'She hangs her apron on a peg.', remove('brown apron'));
    assert.equal(fig(h.c, play(h.c)).inView, true);
    assert.ok(k > 2);
});

test('the robe and a mesh eye-veil in one turn: in view too', async () => {
    const h = inn();
    await turn(h, 'She pulls on a robe and a mesh veil.', add('black full veil robe'), add('mesh eye-veil'));
    assert.equal(fig(h.c, play(h.c)).inView, true);
});

test('a swap that keeps her full but changes the figure (robe and blindfold off, power armour on, one turn) does not restart an unseen run', async () => {
    await withFile([ROBE, BLIND], async () => {
        const h = inn();
        assert.equal(fig(h.c, play(h.c)).inView, false);
        await turn(h, 'Hesk, the landlady, the bulky shrouded figure, sheds robe and blindfold and clanks into power armour.', remove('black full veil robe'), remove('blindfold'), add('power armour'));
        const p = play(h.c);
        assert.equal(p.why.concealment.level, 'full');
        assert.equal(p.why.concealment.figureWord, 'armoured');
        assert.equal(fig(h.c, p).inView, false, 'the run began in her file, unseen: switching the outer item while she stays at full does not restart it');
        assert.equal(shown(h.c), p.why.concealment.figureLabel);
    }, ['dress', 'apron', 'belt']);
});

test('a witnessed concealment persists across scenes: still "Hesk, shrouded" after the player travels on, and when they come back', async () => {
    const h = inn();
    await turn(h, 'Hesk veils herself, robe and blindfold.', add('black full veil robe'), add('blindfold'));
    assert.equal(shown(h.c), 'Hesk, shrouded');
    user(h.c, 'We walk out to the square together.', SQUARE);
    reply(h.c, 'The square is busy.');
    const here = play(h.c);
    assert.equal(posOf(h.c)(h.c.chat.length - 1), SQUARE);
    assert.equal(fig(h.c, here).inView, true, 'scene 2');
    assert.equal(shown(h.c), 'Hesk, shrouded');
    assert.equal(N.maskText('Hesk waits.', [knownP(here)]), 'Hesk waits.');
    user(h.c, 'Back to the inn.', TAVERN);
    reply(h.c, 'The common room.');
    assert.equal(shown(h.c), 'Hesk, shrouded', 'scene 3');
});

test('the robe goes on while the player is away: she is masked, even known, until it is seen going on', async () => {
    const h = inn();
    const i = await turn(h, 'Hesk veils herself, robe and blindfold.', add('black full veil robe'), add('blindfold'));
    away(h.c, i);
    const p = play(h.c);
    assert.equal(p.why.concealment.level, 'full');
    assert.equal(posOf(h.c)(i), SQUARE, 'the player was not there when it committed');
    assert.equal(fig(h.c, p).inView, false);
    assert.equal(shown(h.c), 'a bulky shrouded figure');
    user(h.c, 'I go back in.', TAVERN);
    reply(h.c, 'Hesk is at the bar, veiled.');
    assert.equal(shown(h.c), 'a bulky shrouded figure', 'seeing her shrouded is not seeing it go on');
});

test('a witnessed concealment that ends and is redone off-screen resets: below full, then put on again while the player is away', async () => {
    const h = inn();
    await turn(h, 'Hesk veils herself.', add('black full veil robe'), add('blindfold'));
    assert.equal(shown(h.c), 'Hesk, shrouded');
    await turn(h, 'Hesk takes the blindfold off.', remove('blindfold'));
    const p = play(h.c);
    assert.equal(p.why.concealment.level, 'heavy'); assert.equal(fig(h.c, p), null);
    assert.equal(shown(h.c), 'Hesk');
    away(h.c, await turn(h, 'Hesk ties the blindfold on again.', add('blindfold')));
    assert.equal(play(h.c).why.concealment.level, 'full');
    assert.equal(fig(h.c, play(h.c)).inView, false, 'put on again with the player away');
    assert.equal(shown(h.c), 'a bulky shrouded figure');
});

test('a concealment that ends and is redone in view is in view again; an off-screen redress clears it', async () => {
    const h = inn();
    await turn(h, 'Hesk veils herself.', add('black full veil robe'), add('blindfold'));
    await turn(h, 'She lifts the blindfold.', remove('blindfold'));
    assert.equal(shown(h.c), 'Hesk');
    await turn(h, 'She ties it on again, in front of you.', add('blindfold'));
    assert.equal(shown(h.c), 'Hesk, shrouded');
    // a redress while the player is away puts her back in her file clothes: no label at all
    user(h.c, 'I leave.', SQUARE);
    const r = reply(h.c, 'Hours pass.');
    h.c.chat[r].extra.worldscrawl_npc = [{ type: 'npc_redress', id: 'hesk', why: 'day', v: 2, swipe: 0 }];
    assert.equal(play(h.c).why.concealment.level, 'none');
    assert.equal(fig(h.c, play(h.c)), null);
    assert.equal(shown(h.c), 'Hesk');
});

test('figureOf edges: no player position, no chat, a stranger id, a message without swipe_id', async () => {
    const h = inn();
    const i = await turn(h, 'Hesk veils herself.', add('black full veil robe'), add('blindfold'));
    const p = play(h.c);
    assert.equal(fig(h.c, p).inView, true);
    assert.equal(figureOf(p, { chat: h.c.chat, cast: [H.rec()] }).inView, false, 'no env: never in view');
    assert.equal(figureOf(p, { chat: [], env: env(h.c) }).inView, false);
    assert.equal(figureOf(p, { chat: h.c.chat, env: env(h.c), cast: [H.rec()], view: false }).inView, false, 'view: false skips the walk');
    assert.equal(fig(h.c, { ...p, id: 'mira' }).inView, false);
    assert.equal(fig(h.c, p, { end: i }).inView, true); assert.equal(fig(h.c, p, { end: 0 })?.inView ?? false, false);
    const noSwipe = h.c.chat.map((m, k) => { if (k !== i) return m; const { swipe_id, ...rest } = m; return rest; });
    assert.equal(figureOf(p, { chat: noSwipe, env: env(h.c), cast: [H.rec()] }).inView, true, 'a missing swipe_id reads swipe 0');
    const other = noSwipe.map((m, k) => (k === i ? { ...m, extra: { ...m.extra, worldscrawl_npc: m.extra.worldscrawl_npc.map(s => ({ ...s, swipe: 1 })) } } : m));
    assert.equal(figureOf(p, { chat: other, env: env(h.c), cast: [H.rec()] }).inView, false);
    // an imported or map-sourced clothing change is not something the player saw
    const mapped = h.c.chat.map((m, k) => (k === i ? { ...m, extra: { ...m.extra, worldscrawl_npc: m.extra.worldscrawl_npc.map(s => ({ ...s, source: 'map' })) } } : m));
    assert.equal(figureOf(p, { chat: mapped, env: env(h.c), cast: [H.rec()] }).inView, false);
});

test('a disguise is never in view through stamps, even a clothing change in view', async () => {
    H.HESK.appearance.disguise = 'a palace guard';
    try {
        const h = inn();
        await turn(h, 'Hesk claps on an open helm.', add('open helm'));
        const p = play(h.c);
        assert.deepEqual(fig(h.c, p), { label: 'a palace guard', word: 'disguised', inView: false, disguise: true });
        assert.equal(shown(h.c), 'a palace guard');
        assert.equal(H.castdata.whyRows(p).find(r => r[0] === 'Figure label')[1], 'a palace guard (disguise)');
        // shrouded in view on top of the disguise: still not in view (the label is the author's)
        await turn(h, 'Hesk veils herself, robe and blindfold.', remove('open helm'), add('black full veil robe'), add('blindfold'));
        const q = play(h.c);
        assert.equal(q.why.concealment.level, 'full');
        assert.deepEqual(fig(h.c, q), { label: 'a palace guard', word: 'disguised', inView: false, disguise: true });
        assert.equal(shown(h.c), 'a palace guard');
    } finally { delete H.HESK.appearance.disguise; }
});

test('Reveal names stays names-only: every name is known, but a concealed person keeps the figure label unless it was seen going on', async () => {
    const readme = fs.readFileSync(path.join(ROOT, '..', '..', 'README.md'), 'utf8');
    assert.match(readme, /\*\*Reveal names\*\*:[^\n]*concealment still applies/);
    try {
        await withFile([ROBE, BLIND], async () => {
            const h = inn();
            N.configureNames({ reveal: () => true });
            const p = play(h.c); // shrouded from her file: never seen going on
            assert.equal(N.shownName(p), 'a bulky shrouded figure', 'not lifted for a concealed person');
            assert.equal(N.maskText('Hesk waits.', [p]), 'A bulky shrouded figure waits.');
            assert.deepEqual(N.nameLeaks('Hesk waits', [p]), [{ id: 'hesk', name: 'Hesk' }]);
            await turn(h, 'Hesk sheds robe and blindfold and clanks into power armour.', remove('black full veil robe'), remove('blindfold'), add('power armour'));
            assert.equal(N.shownName(play(h.c)), play(h.c).why.concealment.figureLabel, 'the run began unseen: a swap while she stays at full does not make it seen');
        }, ['dress', 'apron', 'belt']);
        const bare = inn();
        assert.equal(N.shownName(play(bare.c)), 'Hesk', 'a person who is not concealed has their name');
        N.configureNames({ reveal: () => false });
        assert.equal(N.shownName(play(bare.c)), 'the landlady');
    } finally { N.configureNames({ reveal: () => false }); }
});

test('walk-back details through figureOf frames: a figure item revealed by taking another off keeps the run the player saw begin', async () => {
    // armour worn over the robe came off, revealing the robe (frames built from the real chat, the armour added to its worn list)
    const h = inn();
    const i = await turn(h, 'Hesk veils herself, robe and blindfold.', add('black full veil robe'), add('blindfold'));
    const r2 = reply(h.c, 'The robe comes off.');
    const real = H.npcMod.framesOf(h.c.chat, h.c.chat.length - 1, [H.rec()], env(h.c).clock);
    const ARM = { id: 'arm', garment: 'power_armour', color: 'black' };
    const under = n => ({ ...n, worn: [...n.worn, ARM] });
    const f2 = under(real[i].get('hesk'));
    const f3 = { ...f2, worn: f2.worn.filter(w => w.id !== 'arm') };
    const frames = real.map((f, k) => (k === i ? new Map([['hesk', f2]]) : k === r2 ? new Map([['hesk', f3]]) : f));
    assert.equal(H.npcMod.dressView(f2).silhouette.figureItem.id, 'arm');
    assert.equal(H.npcMod.dressView(f3).silhouette.level, 'full'); assert.equal(H.npcMod.dressView(f3).silhouette.figureItem.id, 'full_veil_robe');
    assert.equal(figureOf(f2, { chat: h.c.chat, end: i, env: env(h.c), frames }).inView, true, 'the armour on top: seen going on');
    assert.equal(figureOf(f3, { chat: h.c.chat, env: env(h.c), frames }).inView, true, 'she stayed at full since the robe went on in view: one run');
});

test('a clothing change on message 0 over a baseline that was already shrouded starts no concealment', async () => {
    await withFile([ROBE, BLIND, GLOVES], async () => {
        const h = inn();
        const i = await turn(h, 'She pulls off a glove.', remove('fingerless gloves'));
        assert.equal(fig(h.c, play(h.c)).inView, false);
        // the same change recorded on the first message (the baseline is the file, shrouded already)
        h.c.chat[0].extra.worldscrawl_npc = h.c.chat[i].extra.worldscrawl_npc; h.c.chat[i].extra.worldscrawl_npc = [];
        const p = play(h.c);
        assert.equal(p.why.concealment.level, 'full');
        assert.equal(fig(h.c, p).inView, false);
    });
    // and over a baseline that was not: it brings her to full on message 0, in view
    const h = inn();
    const i = await turn(h, 'Hesk veils herself, robe and blindfold.', add('black full veil robe'), add('blindfold'));
    h.c.chat[0].extra.worldscrawl_npc = [{ v: 2, type: 'ws_control', control: 'pc', swipe: null }, ...(h.c.chat[0].extra.worldscrawl_npc ?? []), ...h.c.chat[i].extra.worldscrawl_npc]; h.c.chat[i].extra.worldscrawl_npc = [];
    assert.equal(play(h.c).why.concealment.level, 'full');
    assert.equal(fig(h.c, play(h.c)).inView, true);
});

// ------------------------------------------------------------------ R1 nits: layered removal, id-less worn entries, the per-turn cache
const CLOAK = { id: 'clk', garment: 'cloak', color: 'grey', toggled: ['hood'] };
test('layered removal: robe on in view, a hooded cloak over it, the cloak off while she stays at full: still witnessed ("Hesk, shrouded")', async () => {
    const h = inn();
    await turn(h, 'Hesk veils herself, robe and blindfold.', add('black full veil robe'), add('blindfold'));
    assert.equal(shown(h.c), 'Hesk, shrouded');
    await turn(h, 'Hesk, shrouded, throws a grey cloak over it, hood up.', add('grey cloak'));
    await turn(h, 'Hesk pulls the grey cloak hood up.', { action: 'outfit', op: 'toggle', item: 'grey cloak', toggle: 'hood' }).catch(() => null);
    const mid = play(h.c);
    assert.equal(mid.why.concealment.level, 'full');
    assert.equal(fig(h.c, mid).inView, true, 'a cloak over it does not restart the run');
    await turn(h, 'Hesk takes the grey cloak off.', remove('grey cloak'));
    const p = play(h.c);
    assert.equal(p.why.concealment.level, 'full'); assert.equal(p.why.concealment.figureWord, 'shrouded');
    assert.equal(fig(h.c, p).inView, true);
    assert.equal(shown(h.c), 'Hesk, shrouded');
});

test('layered removal: robe on unseen, a cloak over it in view, the cloak off: the run began unseen, so she stays masked', async () => {
    await withFile([ROBE, BLIND], async () => {
        const h = inn();
        assert.equal(fig(h.c, play(h.c)).inView, false);
        await turn(h, 'Hesk, the landlady, the bulky shrouded figure, throws a grey cloak over it.', add('grey cloak'));
        assert.equal(play(h.c).why.concealment.level, 'full');
        assert.equal(fig(h.c, play(h.c)).inView, false, 'seen putting a cloak on over an unseen concealment does not start a witnessed run');
        await turn(h, 'Hesk takes the grey cloak off.', remove('grey cloak'));
        assert.equal(fig(h.c, play(h.c)).inView, false);
        assert.equal(shown(h.c), 'a bulky shrouded figure');
    });
});

test('layered removal: drop below full and re-cover unseen: masked again', async () => {
    const h = inn();
    await turn(h, 'Hesk veils herself, robe and blindfold.', add('black full veil robe'), add('blindfold'));
    assert.equal(shown(h.c), 'Hesk, shrouded');
    await turn(h, 'Hesk lifts the blindfold.', remove('blindfold'));
    assert.equal(play(h.c).why.concealment.level, 'heavy');
    away(h.c, await turn(h, 'Hesk ties the blindfold on again.', add('blindfold')));
    assert.equal(play(h.c).why.concealment.level, 'full');
    assert.equal(fig(h.c, play(h.c)).inView, false);
    assert.equal(shown(h.c), 'a bulky shrouded figure');
    // then a cloak over it, in view: still the unseen run
    await turn(h, 'A bulky shrouded figure throws a grey cloak over it.', add('grey cloak'));
    assert.equal(fig(h.c, play(h.c)).inView, false);
});

test('an id-less worn entry (robe and blindfold with no id) keeps a witnessed concealment after later messages', async () => {
    await withFile([{ garment: 'full_veil_robe', color: 'black' }, { garment: 'blindfold', color: 'black' }], async () => {
        const h = inn();
        // from the file: unseen
        assert.equal(fig(h.c, play(h.c)).inView, false);
    });
    const h = inn();
    const i = await turn(h, 'Hesk veils herself, robe and blindfold.', add('black full veil robe'), add('blindfold'));
    for (const m of h.c.chat) for (const s of m.extra?.worldscrawl_npc ?? []) if (s.committed?.text && typeof s.committed.text === 'object') delete s.committed.text.id;
    const p = play(h.c);
    const added = p.worn.filter(w => /full_veil_robe|blindfold/.test(w.garment));
    assert.equal(added.length, 2);
    for (const w of added) delete w.id; // an id-less worn entry, as a hand-written file may hold
    assert.equal(p.why.concealment.level, 'full');
    reply(h.c, 'She pours a drink.');
    reply(h.c, 'She wipes the bar.');
    assert.equal(fig(h.c, play(h.c)).inView, true);
    assert.equal(shown(h.c), 'Hesk, shrouded');
});

test('the per-turn cache: repeated portal calls build the frames once; a new message, a swipe change or another chat rebuilds them', async () => {
    const NPC = H.npcMod;
    const h = inn();
    await turn(h, 'Hesk veils herself, robe and blindfold.', add('black full veil robe'), add('blindfold'));
    const p = knownP(play(h.c));
    const before = NPC.figureFrameStats.builds;
    for (let n = 0; n < 5; n++) { assert.equal(N.shownName(p), 'Hesk, shrouded'); N.maskText('Hesk waits.', [p]); }
    const built = NPC.figureFrameStats.builds - before;
    assert.ok(built <= 1, 'built ' + built);
    const again = NPC.figureFrameStats.builds;
    N.shownName(p);
    assert.equal(NPC.figureFrameStats.builds, again, 'cached');
    reply(h.c, 'She pours a drink.');
    N.shownName(knownP(play(h.c)));
    assert.equal(NPC.figureFrameStats.builds, again + 1, 'a message added: rebuilt');
    const last = h.c.chat[h.c.chat.length - 1];
    last.swipe_id = 1; last.swipes = [last.mes, last.mes]; last.swipe_info = [{ extra: {} }, { extra: {} }];
    N.shownName(knownP(play(h.c)));
    assert.equal(NPC.figureFrameStats.builds, again + 2, 'the swipe changed: rebuilt');
    const saved = h.c.chatId, savedGet = h.c.getCurrentChatId;
    h.c.chatId = 'other-chat'; h.c.getCurrentChatId = () => 'other-chat';
    N.shownName(knownP(play(h.c)));
    assert.equal(NPC.figureFrameStats.builds, again + 3, 'another chat: rebuilt');
    h.c.chatId = saved; h.c.getCurrentChatId = savedGet;
});

test('M4: the per-turn cache is keyed by the cast generation too: a cast reload (an Update) rebuilds the frames', async () => {
    const NPC = H.npcMod;
    const { rememberWorlds } = await import('../../extension/clock.mjs');
    const h = inn();
    await turn(h, 'Hesk veils herself, robe and blindfold.', add('black full veil robe'), add('blindfold'));
    const p = knownP(play(h.c));
    assert.equal(N.shownName(p), 'Hesk, shrouded');
    const again = NPC.figureFrameStats.builds;
    N.shownName(p);
    assert.equal(NPC.figureFrameStats.builds, again, 'same turn, same cast: cached');
    // The /worlds answer again, as a cast reload after an Update gives it (the served Riverton, Hesk's record, 17:00 as inn() set).
    const worlds = await (await fetch('/api/plugins/worldscrawl/worlds')).json();
    for (const w of worlds.worlds) { w.start_date = { ...w.start_date, time: '17:00' }; if (w.id === 'riverton') w.cast = [H.rec()]; }
    rememberWorlds(worlds);
    assert.equal(N.shownName(knownP(play(h.c))), 'Hesk, shrouded');
    assert.equal(NPC.figureFrameStats.builds, again + 1, 'the cast reloaded on the same turn: rebuilt');
    N.shownName(p);
    assert.equal(NPC.figureFrameStats.builds, again + 1, 'then cached again');
});

test('M4: figureOf with no end reads the chat as it is now: the default end is the last message (a chat-like object without length counts as empty)', async () => {
    const h = inn();
    const i = await turn(h, 'Hesk veils herself.', add('black full veil robe'), add('blindfold'));
    const p = play(h.c);
    assert.equal(figureOf(p, { chat: h.c.chat, env: env(h.c), cast: [H.rec()] }).inView, true, 'no end: the last message');
    assert.equal(figureOf(p, { chat: h.c.chat.slice(0, i), env: env(h.c), cast: [H.rec()] }).inView, false, 'before the veil');
    const none = figureOf(p, { chat: null, env: env(h.c), cast: [H.rec()] });
    assert.equal(none.inView, false, 'no chat: never in view, no throw');
});
