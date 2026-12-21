// Protagonist rework P1b-1: the character the player controls (V, from the ws_control pick) is never one of the people here;
// the narrator gets them in their own block (narration.protagonist); the after-reply tracker lists them as "You: …", labels
// the player's line with their name, and may report changes to them; npc.who asks who V is addressing; playable: true sorts
// the Play-as picker. Through the real handlers: applyFacts (the narrator block), runTracker / applyTrackerResult (the
// tracker), the cast file reader and export, and the picker's list. With no pick (the director stub) everything is as before.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as H from './ld20-harness.mjs';
import { isTrackerCall } from './helpers.mjs';
const { worldCasts } = await import('../../extension/clock.mjs');
const ctl = await import('../../extension/control.mjs');
const NPCV2 = await import('../../plugin/shared/npc.mjs');
const { handleOf } = await import('../../extension/names.mjs');
const NPC_KEY = H.NPC_KEY;

const MARA = () => ({ ...H.rec(), id: 'mara', name: 'Mara Quill', file: 'mara.json', unknownAs: 'the thief', gist: 'a wiry thief with quick hands',
    appearance: { ...H.rec().appearance, gist: 'a wiry woman with cropped black hair' }, looks: 'a wiry woman with cropped black hair', manner: 'watchful.', speech: 'clipped.', says: '"Keep it quiet."', wants: 'to clear her brother\'s name',
    facts: ['grew up on the docks', { text: 'owes the guild a favour' }], core: [], secrets: [{ id: 'ledger', text: 'stole the guild ledger' }], memory: [], historical: [],
    relations: { hesk: { attitude: 'wary', reason: 'an old debt', bond: '' } } });
const BO = () => ({ ...H.rec(), id: 'bo', name: 'Bo Tamsin', file: 'bo.json', unknownAs: 'the cellarman', gist: 'the cellarman', relations: {}, secrets: [], facts: [], memory: [], historical: [] });
function inn({ pick = 'mara', extra = [] } = {}) {
    const h = H.inn();
    const cast = worldCasts.get('riverton');
    cast.npcs.push(MARA(), ...extra); // Mara keeps Hesk's schedule: as an NPC she would be at the bar too
    if (pick) h.c.chat[0].extra[NPC_KEY] = [...(h.c.chat[0].extra[NPC_KEY] ?? []).filter(s => s?.type !== 'ws_control'), ctl.controlStamp(pick)]; // P1b-2: the harness picks 'pc'; this replaces it
    return h;
}
const user = (c, mes) => { c.chat.push({ is_user: true, mes, swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: 'u' + c.chat.length, worldscrawl_intent_checked: true } }); };
const reply = (c, mes) => { c.chat.push({ is_user: false, mes, swipe_id: 0, swipes: [mes], swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: 'r' + c.chat.length } }); return c.chat.length - 1; };
const block = h => Object.values(h.blocks).join('\n');
async function narrate(h, said = 'I watch the room.') { user(h.c, said); await H.scene.applyFacts(); return block(h); }

test('with a pick, V is not under People here and gets the protagonist block: full entry, secrets, wants, feelings about the people here', async () => {
    const h = inn();
    const hesk = worldCasts.get('riverton').npcs.find(n => n.id === 'hesk');
    hesk.relations = { ...hesk.relations, mara: { attitude: 'indifferent', reason: 'Strangers are customers until they make trouble.' } }; // P1b-2: her row toward V
    const text = await narrate(h);
    const people = text.slice(text.indexOf('People here'));
    const mine = text.split('\n').filter(l => l.startsWith('Mara Quill (the player\'s character'));
    assert.equal(mine.length, 1, 'one protagonist block');
    const b = mine[0];
    assert.match(b, /^Mara Quill \(the player's character, whose words and actions the player decides\): /);
    assert.match(b, /a wiry thief with quick hands/);
    assert.match(b, /Looks: a wiry woman with cropped black hair/);
    assert.match(b, /Manner: watchful\./);
    assert.match(b, /Known facts: grew up on the docks; owes the guild a favour/, 'facts as text, a fact object by its text');
    assert.doesNotMatch(b, /object Object/);
    assert.match(b, /Looks: a wiry woman with cropped black hair, in a black peasant dress/, 'the clothing phrase after the looks');
    assert.match(b, /Features: hair: two copper braids/);
    assert.match(b, /Body: Tall and raw-boned\./);
    assert.match(b, /Wearing: brown leather apron/);
    assert.match(b, /Speech: clipped\./);
    assert.match(b, /Says: "Keep it quiet\."/);
    assert.match(b, /Secrets: stole the guild ledger/);
    assert.match(b, /Wants: to clear her brother's name/);
    assert.match(b, /wary \(an old debt\)/, 'how she feels about Hesk, who is here');
    assert.deepEqual(people.split('\n').filter(l => /^(Mara Quill|The thief|Mara)\b/.test(l) && !l.startsWith('Mara Quill (the player')), [], 'never listed as one of the people here, nor as absent');
    assert.match(people, /Attitude toward Mara Quill: /, '{pc} is her real name');
    assert.match(people, /The landlady: |Hesk: /, 'Hesk is still here');
});

test('a relation toward someone not here is left out of the protagonist block', async () => {
    const h = inn();
    worldCasts.get('riverton').npcs.find(n => n.id === 'mara').relations = { bo: { attitude: 'friendly', reason: 'drinks', bond: '' } };
    const text = await narrate(h);
    const b = text.split('\n').find(l => l.startsWith('Mara Quill (the player'));
    assert.ok(b);
    assert.doesNotMatch(b, /friendly|Relationships/);
});

test('no pick (the director stub): no protagonist block, and a cast character is one of the people here as before', async () => {
    const h = inn({ pick: null });
    const text = await narrate(h);
    assert.doesNotMatch(text, /the player's character, whose words/);
    assert.match(text, /\n(Mara Quill|The thief): /, 'Mara at the bar by her schedule, as an NPC');
});

test('the tracker with a pick: "Mara Quill (player):", a You line with her handle, and the rule that she gets items', async () => {
    const h = inn();
    user(h.c, 'I lean on the bar.');
    const i = reply(h.c, 'Mara\'s sleeve tears on a nail.');
    await H.discovery.runTracker(i);
    const p = h.calls.filter(x => /PEOPLE\./.test(x.prompt)).at(-1)?.prompt ?? '';
    assert.match(p, /\nMara Quill \(player\): I lean on the bar\.\nNarrator: /);
    assert.match(p, new RegExp('\\nYou: Mara Quill \\[' + handleOf('mara') + '\\]'));
    assert.match(p, /The player controls Mara Quill, who is listed as "You: Mara Quill"\. Report changes to Mara Quill like anyone else\./);
    assert.doesNotMatch(p, /The player's own character is not listed/);
    assert.doesNotMatch(p, /You: Mara Quill \[[^\]]+\][^\n]*Disposition: wary/, 'no attitude of hers toward herself');
});

test('the tracker with no pick (Director mode): "Director:", no You line, and every character is listed', async () => {
    const h = inn({ pick: null });
    user(h.c, 'I lean on the bar.');
    const i = reply(h.c, 'A sleeve tears on a nail.');
    await H.discovery.runTracker(i);
    const p = h.calls.filter(x => /PEOPLE\./.test(x.prompt)).at(-1)?.prompt ?? '';
    assert.match(p, /\nDirector: I lean on the bar\.\nNarrator: /);
    assert.doesNotMatch(p, /\nYou: /);
    assert.match(p, /The player directs the scene; every character is listed\./);
});

test('a tracker item on V\'s handle lands on V (she is listed, so it is not dropped)', async () => {
    const h = inn();
    user(h.c, 'I wring out my hair.');
    const i = reply(h.c, 'Mara wrings rainwater from her hair.');
    await H.discovery.applyTrackerResult(i, { place: null, wait: null, people: [{ id: handleOf('mara'), action: 'fact', text: 'got soaked in the rain' }] });
    const stamps = (h.c.chat[i].extra[NPC_KEY] ?? []).filter(s => s.id === 'mara');
    assert.ok(stamps.length >= 1, JSON.stringify(h.c.chat[i].extra[NPC_KEY] ?? []));
});

test('npc.who with a pick asks who V is addressing; with no pick, the player', async () => {
    for (const [pick, who] of [['mara', 'Mara Quill'], [null, 'the player']]) {
        const h = inn({ pick, extra: [BO()] });
        user(h.c, 'I ask about the room.');
        await H.scene.prepareNpcs(h.c.chat.at(-1));
        const q = h.calls.map(x => x.prompt).find(x => /addressing or looking at\?/.test(x)) ?? '';
        assert.match(q, new RegExp('Who is ' + who + ' addressing or looking at\\?'), pick ?? 'no pick');
        if (pick) assert.doesNotMatch(q, new RegExp('- ' + handleOf('mara') + ':'), 'V is not an option');
    }
});

test('the protagonist block also comes when nobody else is here, and when the only others are absence lines', async () => {
    const SCHED_BO = [{ activity: 'asleep', where: 'his own room', near: 'riverton:drowned_rat', from: '00:00', to: '23:59' }];
    for (const [label, others] of [['nobody', []], ['absent only', [{ ...BO(), schedule: SCHED_BO }]]]) {
        const h = inn();
        const npcs = worldCasts.get('riverton').npcs;
        const mara = npcs.find(n => n.id === 'mara');
        npcs.length = 0; npcs.push(mara, ...others);
        const text = await narrate(h);
        assert.equal(text.split('\n').filter(l => l.startsWith('Mara Quill (the player\'s character')).length, 1, label);
        if (others.length) assert.match(text, /People here[^]*\(none\)/, 'nobody here, an absence line for Bo');
    }
});

test('protagonistEntry with no person is empty', () => {
    assert.equal(H.npcMod.protagonistEntry(null), '');
    assert.equal(H.npcMod.protagonistEntry({ name: 'Nobody' }), '');
});

test('the You line never carries an attitude of V toward the player', async () => {
    const h = inn();
    (h.c.chat[1].extra[NPC_KEY] ??= []).push({ v: 2, type: 'npc_disposition', id: 'mara', who: 'player', value: 'hostile', reason: 'a tracker slip', swipe: 0 });
    user(h.c, 'I lean on the bar.');
    const i = reply(h.c, 'Nothing much.');
    await H.discovery.runTracker(i);
    const p = h.calls.filter(x => /PEOPLE\./.test(x.prompt)).at(-1)?.prompt ?? '';
    const you = p.split('\n').find(l => l.startsWith('You: ')) ?? '';
    assert.match(you, /Disposition toward Mara Quill: \(none\)$/, you);
});

test('the portal\'s self rule is only the player\'s view: another character\'s view of V is unchanged', async () => {
    const h = inn();
    const N = await import('../../extension/names.mjs');
    const mara = worldCasts.get('riverton').npcs.find(n => n.id === 'mara');
    assert.equal(N.knows(mara).known, true, 'V knows their own name');
    assert.equal(N.knows(mara, 'stranger').known, false, 'an unacquainted character does not, by this rule');
    h.c.chat[0].extra[NPC_KEY] = [];
    assert.equal(N.knows(mara).known, true, 'no pick is director mode: real names known');
});

test('playable: true sorts the Play-as picker first; the flag is read from the file and exported; a non-boolean warns', () => {
    const cast = [{ ok: true, id: 'zed', name: 'Zed' }, { ok: true, id: 'ann', name: 'Ann' }, { ok: true, id: 'yul', name: 'Yul', playable: true }, { ok: true, id: 'bea', name: 'Bea', playable: true }];
    assert.deepEqual(ctl.pickable(cast), [{ id: 'bea', name: 'Bea' }, { id: 'yul', name: 'Yul' }, { id: 'ann', name: 'Ann' }, { id: 'zed', name: 'Zed' }]);
    assert.deepEqual(ctl.pickable(cast.map(r => ({ ...r, playable: false }))).map(p => p.id), ['ann', 'bea', 'yul', 'zed'], 'false sorts by name');
    assert.deepEqual(ctl.pickable([{ ok: true, id: 'b', name: 'B', playable: 'yes' }, { ok: true, id: 'a', name: 'A' }]).map(p => p.id), ['a', 'b'], 'only true sorts first');
    const base = { schema: 2, id: 'mara', name: 'Mara', identity: { gist: 'a thief' } };
    const warns = [];
    const yes = NPCV2.readRecordFields({ ...base, playable: true }, { file: 'mara.json', warn: w => warns.push(w) });
    assert.equal(yes.playable, true);
    assert.equal(NPCV2.readRecordFields(base, { warn: w => warns.push(w) }).playable, undefined);
    assert.equal(NPCV2.readRecordFields({ ...base, playable: false }, { warn: w => warns.push(w) }).playable, undefined);
    assert.deepEqual(warns, [], 'playable is a known field');
    const bad = [];
    assert.equal(NPCV2.readRecordFields({ ...base, playable: 'yes' }, { file: 'mara.json', warn: w => bad.push(w) }).playable, undefined);
    assert.deepEqual(bad, ['mara.json: playable must be true or false (ignored)']);
    assert.equal(NPCV2.exportRecord({ id: 'mara', name: 'Mara', playable: true }).playable, true);
    assert.equal('playable' in NPCV2.exportRecord({ id: 'mara', name: 'Mara' }), false);
    assert.equal('playable' in NPCV2.exportRecord({ id: 'mara', name: 'Mara', playable: false }), false);
});
