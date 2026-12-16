// Protagonist rework P1a: the ws_control stamp, viewpointAt, and the Play-as pick at chat start through the real handler
// (footer.mjs pickPlayAs, the picker's change handler), then whoMoves / {{party}} / {pc} and the change bar's summary.
import './ststub.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const ext = await import('../../extension/index.js');
const { pickPlayAs } = await import('../../extension/footer.mjs');
const ctl = await import('../../extension/control.mjs');
const { NPC_KEY, stampSummary } = await import('../../extension/npc.mjs');
const scene = await import('../../extension/scene.mjs');
const { rememberWorlds } = await import('../../extension/clock.mjs');

const PROMPTS = JSON.parse(fs.readFileSync(new URL('../../plugin/prompts/default.json', import.meta.url), 'utf8'));
const HESK = { ok: true, id: 'hesk', name: 'Hesk Varn', gist: 'smith', file: 'hesk.json' };
const MARA = { ok: true, id: 'mara', name: 'Mara', gist: 'thief', file: 'mara.json' };
const greeting = () => ({ is_user: false, mes: 'Welcome. [ws-start]', swipe_id: 0, swipe_info: [{ extra: {} }], extra: {} });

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
    ext.settings().whoMoves = 'Wanderer'; c.substituteParams = s => s;
    globalThis.document = { querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, createElement: () => ({ style: {}, classList: { add() {} }, appendChild() {}, addEventListener() {} }) };
    c.chat = chat;
    return { c, added, updated, saves };
}

test('no pick is director mode (the stub): whoMoves keeps the setting, viewpoint null', () => {
    const { c } = boot([greeting()]);
    assert.equal(ctl.viewpointNow(c.chat), null);
    assert.equal(ext.whoMoves(), 'Wanderer');
    assert.equal(ext.partyText(), 'Wanderer');
});

test('Play as at chat start stamps a swipe-independent ws_control on a carrier notice, not an assistant reply', async () => {
    const { c, added, saves } = boot([greeting()]);
    assert.equal(ctl.beforeStory(c.chat), true);
    const r = await pickPlayAs('mara');
    assert.deepEqual(saves, [2], 'saved once, with the carrier');
    assert.equal(ctl.beforeStory(c.chat), true, 'the carrier does not start the story (Start button stays)');
    assert.equal(r.ok, true);
    assert.equal(c.chat.length, 2);
    const m = c.chat[1];
    assert.equal(added[0], m);
    assert.equal(m.is_user, false); assert.equal(m.is_system, true);
    assert.equal(m.extra.worldscrawl_notice_kind, 'control');
    assert.equal(m.mes, 'Playing as Mara.');
    assert.deepEqual(m.extra[NPC_KEY], [{ v: 2, type: 'ws_control', id: 'mara', swipe: null }]);
    assert.deepEqual(c.chat[0].extra[NPC_KEY], undefined, 'nothing on the greeting');
    assert.equal(ctl.viewpointAt(c.chat, 0), null, 'the greeting is before the pick');
    assert.equal(ctl.viewpointAt(c.chat, 1), 'mara');
    assert.equal(ext.whoMoves(), 'Mara');
    assert.equal(ext.partyText(), 'Mara');
});

test('changing the pick before the story starts edits the one carrier in place (not a hop)', async () => {
    const { c, added, updated } = boot([greeting()]);
    await pickPlayAs('mara');
    const r = await pickPlayAs('hesk');
    assert.equal(r.ok, true); assert.equal(r.added, false);
    assert.equal(c.chat.length, 2); assert.equal(added.length, 1);
    assert.deepEqual(updated.at(-1), [1, c.chat[1]]);
    assert.deepEqual(c.chat[1].extra[NPC_KEY].filter(s => s.type === 'ws_control').map(s => s.id), ['hesk']);
    assert.equal(c.chat[1].mes, 'Playing as Hesk Varn.');
    assert.equal(ext.whoMoves(), 'Hesk Varn');
});

test('hops are blocked in P1: no pick once a user message exists', async () => {
    const { c } = boot([greeting()]);
    await pickPlayAs('mara');
    c.chat.push({ is_user: true, mes: 'I look around', extra: {} });
    assert.equal(ctl.beforeStory(c.chat), false);
    assert.equal(ctl.beforeStory([greeting(), { is_user: false, mes: 'x', extra: {} }]), false);
    const r = await pickPlayAs('hesk');
    assert.equal(r.ok, false);
    assert.match(r.error, /before the story starts/);
    assert.equal(ctl.viewpointNow(c.chat), 'mara');
    assert.equal(ctl.canPick(c.chat), false);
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
    assert.equal(ctl.pickControl(c.chat, 'mara', [{ ok: false, id: 'mara', name: 'Mara' }]).ok, false, 'a record that did not validate is not offered');
    assert.equal(ctl.pickControl([], 'mara', [MARA]).ok, false);
});

test('viewpointAt folds: latest wins, turned off or deleted falls back, assistant replies and swiped stamps never count', () => {
    const st = (id, more = {}) => ({ v: 2, type: 'ws_control', id, swipe: null, ...more });
    const chat = [
        greeting(),
        { is_user: false, is_system: true, mes: 'Playing as Mara.', extra: { worldscrawl_notice_kind: 'control', [NPC_KEY]: [st('mara')] } },
        { is_user: true, mes: 'a', extra: {} },
        { is_user: false, mes: 'b', extra: { [NPC_KEY]: [st('hesk')] } },
        { is_user: true, mes: 'c', extra: { [NPC_KEY]: [st('hesk', { swipe: 0 })] } },
        { is_user: true, mes: 'd', extra: { [NPC_KEY]: [st('hesk', { v: 1 })] } },
    ];
    assert.equal(ctl.viewpointAt(chat, 5), 'mara', 'assistant, swiped and v1 stamps are ignored');
    chat.push({ is_user: true, mes: 'e', extra: { [NPC_KEY]: [st('hesk')] } });
    assert.equal(ctl.viewpointAt(chat, 6), 'hesk');
    assert.equal(ctl.viewpointAt(chat, 5), 'mara', 'per message');
    chat[6].extra[NPC_KEY][0].off = true;
    assert.equal(ctl.viewpointAt(chat, 6), 'mara', 'turned off falls back');
    chat[6].extra[NPC_KEY][0].off = false;
    chat.push({ is_user: true, mes: 'f', extra: { [NPC_KEY]: [st(null)] } });
    assert.equal(ctl.viewpointAt(chat, 7), null, 'an explicit null is director');
    chat.splice(7, 1); chat.splice(1, 1);
    assert.equal(ctl.viewpointAt(chat, 5), 'hesk');
    assert.equal(ctl.viewpointAt(chat, 4), null, 'deleting the carrier drops the pick');
    assert.equal(ctl.viewpointAt(null, 3), null);
    assert.equal(ctl.viewpointAt(chat, 99), 'hesk', 'clamped to the chat');
});

test('{pc} is the controlled character, else the persona; the change bar says who is played', async () => {
    const { c } = boot([greeting()]);
    const sumName = s => stampSummary(s, ctl.castName([HESK, MARA], s.id));
    assert.equal(sumName({ type: 'ws_control', id: 'mara' }), 'Playing as Mara');
    assert.equal(stampSummary({ type: 'ws_control', id: null }, ''), 'Director mode');
    assert.equal(scene.npcEnv(c.chat, null).pc, 'Knarfy');
    await pickPlayAs('hesk');
    assert.equal(scene.npcEnv(c.chat, null).pc, 'Hesk Varn');
    const pv = JSON.stringify(await scene.npcPreview({ chatId: 'p1', id: 'mara' }));
    assert.ok(pv.includes('Hesk Varn') && !pv.includes('Knarfy'), 'the narrator preview uses the controlled character as {pc}');
    assert.deepEqual(ctl.pickable([MARA, HESK, MARA]).map(p => p.id), ['hesk', 'mara'], 'sorted by name, no repeats');
    assert.equal(ctl.castName([HESK], 'zed'), 'zed');
    assert.equal(ctl.castName([HESK], ''), '');
    assert.deepEqual(ctl.controlStamp('  hesk '), { v: 2, type: 'ws_control', id: 'hesk', swipe: null });
    assert.equal(ctl.controlStamp('  ').id, null);
});
