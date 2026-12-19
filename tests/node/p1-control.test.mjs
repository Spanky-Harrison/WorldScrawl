// Protagonist rework P1a: the ws_control stamp, viewpointAt, and the Play-as pick at chat start through the real handler
// (footer.mjs pickPlayAs, the picker's change handler), then whoMoves / {{party}} / {pc} and the change bar's summary.
// R1: the stamp names the character in "control" (not "id"), and the pick lives on the greeting (message 0).
import './ststub.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const ext = await import('../../extension/index.js');
const { pickPlayAs } = await import('../../extension/footer.mjs');
const ctl = await import('../../extension/control.mjs');
const { NPC_KEY, stampSummary, npcPlayState } = await import('../../extension/npc.mjs');
const scene = await import('../../extension/scene.mjs');
const { rememberWorlds } = await import('../../extension/clock.mjs');

const PROMPTS = JSON.parse(fs.readFileSync(new URL('../../plugin/prompts/default.json', import.meta.url), 'utf8'));
const HESK = { ok: true, id: 'hesk', name: 'Hesk Varn', gist: 'smith', file: 'hesk.json' };
const MARA = { ok: true, id: 'mara', name: 'Mara', gist: 'thief', file: 'mara.json' };
const greeting = () => ({ is_user: false, mes: 'Welcome. [ws-start]', swipe_id: 0, swipes: ['Welcome. [ws-start]', 'Hello again. [ws-start]'], swipe_info: [{ extra: {} }, { extra: {} }], extra: {} });

function boot(chat, cast = [HESK, MARA]) {
    ext.setPrompts(PROMPTS);
    rememberWorlds({ default: 'riverton', worlds: [{ id: 'riverton', name: 'Riverton', cast }] });
    const c = SillyTavern.getContext();
    c.chatId = 'p1'; c.getCurrentChatId = () => 'p1';
    c.chatMetadata = { worldscrawl_enabled: true };
    c.name1 = 'Knarfy';
    const added = [], updated = [], saves = [];
    c.saveChat = async () => { saves.push(c.chat.length); }; c.saveSettingsDebounced = () => {}; c.setExtensionPrompt = () => {};
    c.addOneMessage = m => added.push(m); c.updateMessageBlock = (i, m) => updated.push([i, m]);
    ext.settings().whoMoves = '{{user}}'; c.substituteParams = s => String(s).replace('{{user}}', 'Knarfy');
    globalThis.document = { querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, createElement: () => ({ style: {}, classList: { add() {} }, appendChild() {}, addEventListener() {} }) };
    c.chat = chat;
    return { c, added, updated, saves };
}
const controls = m => (m?.extra?.[NPC_KEY] ?? []).filter(s => s.type === 'ws_control');

test('no pick is director mode (the stub): whoMoves keeps the setting, viewpoint null', () => {
    const { c } = boot([greeting()]);
    assert.equal(ctl.viewpointNow(c.chat), null);
    assert.equal(ext.whoMoves(), 'Knarfy');
    assert.equal(ext.partyText(), 'Knarfy');
});

test('Play as at chat start stamps a swipe-independent ws_control on the greeting itself; no message is added', async () => {
    const { c, added, updated, saves } = boot([greeting()]);
    const r = await pickPlayAs('mara');
    assert.equal(r.ok, true);
    assert.equal(c.chat.length, 1, 'the greeting stays the last message (swipe arrows)');
    assert.equal(added.length, 0);
    assert.deepEqual(saves, [1], 'saved once');
    assert.deepEqual(updated.at(-1), [0, c.chat[0]], 'the greeting is redrawn');
    const g = c.chat[0];
    assert.deepEqual(g.extra[NPC_KEY], [{ v: 2, type: 'ws_control', control: 'mara', swipe: null }]);
    assert.equal('id' in g.extra[NPC_KEY][0], false, 'the controlled character is not stored as id');
    assert.equal(g.mes, 'Welcome. [ws-start]', 'the greeting text is untouched');
    for (const sw of g.swipe_info) assert.deepEqual(controls(sw), [{ v: 2, type: 'ws_control', control: 'mara', swipe: null }], 'every greeting swipe keeps the pick');
    assert.equal(ctl.viewpointAt(c.chat, 0), 'mara');
    assert.equal(ext.whoMoves(), 'Mara');
    assert.equal(ext.partyText(), 'Mara');
    // Swiping the greeting swaps in the other swipe's saved extra (SillyTavern syncSwipeToMes): the pick stays.
    g.extra = structuredClone(g.swipe_info[1].extra); g.swipe_id = 1;
    assert.equal(ctl.viewpointNow(c.chat), 'mara');
});

test('changing the pick before the story starts replaces the stamp on the greeting (not a hop)', async () => {
    const { c, added } = boot([greeting()]);
    await pickPlayAs('mara');
    const r = await pickPlayAs('hesk');
    assert.equal(r.ok, true);
    assert.equal(c.chat.length, 1); assert.equal(added.length, 0);
    assert.deepEqual(controls(c.chat[0]).map(s => s.control), ['hesk']);
    for (const sw of c.chat[0].swipe_info) assert.deepEqual(controls(sw).map(s => s.control), ['hesk']);
    assert.equal(ext.whoMoves(), 'Hesk Varn');
});

test('other stamps on the greeting are kept when the pick is written', async () => {
    const g = greeting();
    g.extra[NPC_KEY] = [{ v: 2, type: 'npc_memory', id: 'hesk', note: 'x', swipe: 0 }];
    g.swipe_info[1].extra[NPC_KEY] = [{ v: 2, type: 'npc_memory', id: 'mara', note: 'y', swipe: 1 }];
    const { c } = boot([g]);
    await pickPlayAs('hesk');
    assert.deepEqual(c.chat[0].extra[NPC_KEY].map(s => s.type), ['npc_memory', 'ws_control']);
    assert.deepEqual(c.chat[0].swipe_info[1].extra[NPC_KEY].map(s => s.type), ['npc_memory', 'ws_control']);
    const noInfo = greeting(); delete noInfo.swipe_info;
    const b = boot([noInfo]);
    assert.equal((await pickPlayAs('mara')).ok, true);
    assert.equal(ctl.viewpointNow(b.c.chat), 'mara', 'a greeting without swipe data still takes the pick');
    const bare = greeting(); bare.swipe_info = [{}, null, { extra: {} }];
    const d = boot([bare]);
    assert.equal((await pickPlayAs('mara')).ok, true);
    assert.deepEqual(controls(bare.swipe_info[0]).map(s => s.control), ['mara'], 'a swipe without saved extra gets one, with the pick');
    assert.deepEqual(controls(bare.swipe_info[2]).map(s => s.control), ['mara']);
});

test('P2b: picking mid-chat queues a pending hop without changing viewpoint until the next user message', async () => {
    const { c } = boot([greeting()]);
    await pickPlayAs('mara');
    c.chat.push({ is_user: true, mes: 'I look around', extra: {} });
    assert.equal(ctl.canPick(c.chat), false);
    assert.equal(ctl.canHop(c.chat), true);
    assert.equal(ctl.pickControl(c.chat, 'hesk', [HESK, MARA]).ok, false, 'pickControl is greeting-only');
    const r = await pickPlayAs('hesk');
    assert.equal(r.ok, true);
    assert.equal(r.pending, 'hesk');
    assert.equal(ctl.pendingHop('p1'), 'hesk');
    assert.equal(ctl.viewpointNow(c.chat), 'mara', 'viewpoint stays on old V until next user message');
    ctl.clearPendingHop('p1');
});

test('director and unknown ids are refused; the chat is untouched', async () => {
    const { c } = boot([greeting()]);
    for (const id of ['', null, 'nobody']) {
        const r = await pickPlayAs(id);
        assert.equal(r.ok, false);
    }
    assert.match((await pickPlayAs('')).error, /Director mode is not available yet/);
    assert.match((await pickPlayAs(null)).error, /Director mode is not available yet/);
    assert.match((await pickPlayAs('nobody')).error, /not in this world/);
    assert.equal(c.chat.length, 1);
    assert.equal(controls(c.chat[0]).length, 0);
    assert.equal(ctl.pickControl(c.chat, 'mara', [{ ok: false, id: 'mara', name: 'Mara' }]).ok, false, 'a record that did not validate is not offered');
    assert.equal(ctl.pickControl([], 'mara', [MARA]).ok, false);
    const u = boot([{ is_user: true, mes: 'hello', extra: {} }]);
    assert.equal(ctl.pickControl(u.c.chat, 'mara', [MARA]).ok, false, 'a chat that opens on a user message has no greeting');
});

test('viewpointAt folds: latest wins, turned off or deleted falls back, assistant replies and swiped stamps never count', () => {
    const st = (id, more = {}) => ({ v: 2, type: 'ws_control', control: id, swipe: null, ...more });
    const chat = [
        { ...greeting(), extra: { [NPC_KEY]: [st('mara')] } },
        { is_user: true, mes: 'a', extra: {} },
        { is_user: false, mes: 'b', extra: { [NPC_KEY]: [st('hesk')] } },
        { is_user: true, mes: 'c', extra: { [NPC_KEY]: [st('hesk', { swipe: 0 })] } },
        { is_user: true, mes: 'd', extra: { [NPC_KEY]: [st('hesk', { v: 1 })] } },
        { is_user: false, is_system: true, mes: 'note', extra: { worldscrawl_notice_kind: 'control', [NPC_KEY]: [st('hesk')] } },
    ];
    assert.equal(ctl.viewpointAt(chat, 0), 'mara', 'the greeting holds the starting pick');
    assert.equal(ctl.viewpointAt(chat, 5), 'mara', 'assistant, notice, swiped and v1 stamps are ignored');
    chat.push({ is_user: true, mes: 'e', extra: { [NPC_KEY]: [st('hesk')] } });
    assert.equal(ctl.viewpointAt(chat, 6), 'hesk');
    assert.equal(ctl.viewpointAt(chat, 5), 'mara', 'per message');
    chat[6].extra[NPC_KEY][0].off = true;
    assert.equal(ctl.viewpointAt(chat, 6), 'mara', 'turned off falls back');
    chat[6].extra[NPC_KEY][0].off = false;
    chat.push({ is_user: true, mes: 'f', extra: { [NPC_KEY]: [st(null)] } });
    assert.equal(ctl.viewpointAt(chat, 7), null, 'an explicit null is director');
    chat.splice(7, 1); chat.splice(0, 1);
    assert.equal(ctl.viewpointAt(chat, 5), 'hesk', 'deleting the greeting drops the starting pick');
    assert.equal(ctl.viewpointAt(null, 3), null);
    assert.equal(ctl.viewpointAt(chat, 99), 'hesk', 'clamped to the chat');
});

test('{pc} is the controlled character, else the persona; the change bar says who is played', async () => {
    const { c } = boot([greeting()]);
    assert.equal(stampSummary({ type: 'ws_control', control: 'mara' }, '', { personName: id => ({ mara: 'Mara' })[id] }), 'Playing as Mara');
    assert.equal(stampSummary({ type: 'ws_control', control: 'zed' }), 'Playing as zed');
    assert.equal(stampSummary({ type: 'ws_control', control: null }, ''), 'Director mode');
    assert.equal(scene.npcEnv(c.chat, null).pc, 'Knarfy');
    await pickPlayAs('hesk');
    assert.equal(scene.npcEnv(c.chat, null).pc, 'Hesk Varn');
    const pv = JSON.stringify(await scene.npcPreview({ chatId: 'p1', id: 'mara' }));
    assert.ok(pv.includes('Hesk Varn') && !pv.includes('Knarfy'), 'the narrator preview uses the controlled character as {pc}');
    assert.deepEqual(ctl.pickable([MARA, HESK, MARA]).map(p => p.id), ['hesk', 'mara'], 'sorted by name, no repeats');
    assert.equal(ctl.castName([HESK], 'zed'), 'zed');
    assert.equal(ctl.castName([HESK], ''), '');
    assert.deepEqual(ctl.controlStamp('  hesk '), { v: 2, type: 'ws_control', control: 'hesk', swipe: null });
    assert.equal(ctl.controlStamp('  ').control, null);
});

test('N6: a whoMoves setting of the player\'s own wins over V; V is used only with the default setting', async () => {
    const { c } = boot([greeting()]);
    await pickPlayAs('mara');
    ext.settings().whoMoves = 'Wanderer';
    assert.equal(ext.whoMoves(), 'Wanderer');
    assert.equal(ext.partyText(), 'Wanderer');
    ext.settings().whoMoves = '{{user}}';
    assert.equal(ext.whoMoves(), 'Mara');
    ext.settings().whoMoves = '   ';
    assert.equal(ext.whoMoves(), 'Mara', 'a blank setting is the default');
    ext.settings().whoMoves = '';
    assert.equal(ext.whoMoves(), 'Mara');
});

test('R1: a control stamp is not grouped under, or counted for, the character it names', async () => {
    const { c } = boot([greeting()]);
    await pickPlayAs('mara');
    c.chat.push({ is_user: true, mes: 'I look around', extra: { [NPC_KEY]: [{ v: 2, type: 'npc_memory', id: 'mara', note: 'Mara met a stranger.', swipe: 0 }] } });
    const play = npcPlayState(c.chat, [HESK, MARA], scene.npcEnv(c.chat, null));
    assert.ok(Array.isArray(play), 'the inspector lists people');
    const mara = play.find(p => p.id === 'mara');
    assert.deepEqual(mara.stamps.map(s => s.type), ['npc_memory'], 'only Mara\'s own change is grouped under Mara');
    for (const p of play) assert.equal(p.stamps.some(s => s.type === 'ws_control'), false, p.id + ': no control stamp');
    // The readers that filter stamps by s.id never see it.
    assert.equal(c.chat[0].extra[NPC_KEY].filter(s => s.id === 'mara').length, 0);
});
