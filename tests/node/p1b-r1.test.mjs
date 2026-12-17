// P1b-1 R1 (Ast): the cast panel keeps playable; the protagonist block leaves out V's feeling toward a disguised or concealed person V has not seen through.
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

// ---- P1b-1 R1 (Ast): playable survives a cast panel save; V's relation toward a disguised person V has not seen through is left out.
const CD = await import('../../plugin/ui/castdata.mjs');

test('R1: playable: true survives the cast panel round trip; unticked, it is not written', () => {
    const rec = { schema: 2, id: 'mara', name: 'Mara', identity: { gist: 'a thief' }, playable: true };
    const f = CD.formFromRecord(rec);
    assert.equal(f.playable, true);
    assert.equal(CD.recordFromForm(f).playable, true);
    assert.equal(CD.formFromRecord({ ...rec, playable: undefined }).playable, false);
    const off = CD.formFromRecord(rec); off.playable = false;
    assert.equal('playable' in CD.recordFromForm(off), false);
});

const mine = h => block(h).split('\n').find(l => / \(the player's character, whose words/.test(l)) ?? '';
const addG = item => ({ action: 'outfit', op: 'add', item });
const heskRec = () => worldCasts.get('riverton').npcs.find(n => n.id === 'hesk');

test('R1: V\'s feeling toward a present person in an explicit disguise is left out of the protagonist block', async () => {
    const h = inn();
    heskRec().appearance = { ...heskRec().appearance, disguise: 'a pilgrim in grey' };
    await narrate(h);
    const b = mine(h);
    assert.ok(b, 'the protagonist block');
    assert.doesNotMatch(b, /wary \(an old debt\)|pilgrim|Relationships/, b);
});

test('R1: V\'s feeling toward a present, fully concealed person V has not seen conceal herself is left out', async () => {
    const h = inn();
    const hesk = heskRec();
    hesk.worn = [...(hesk.worn ?? []), { id: 'robe', garment: 'full_veil_robe', color: 'black' }, { id: 'blind', garment: 'blindfold', color: 'black' }];
    await narrate(h);
    const b = mine(h);
    assert.ok(b, 'the protagonist block');
    assert.match(block(h), /shrouded figure: /, 'she is here, under her figure label');
    assert.doesNotMatch(b, /wary \(an old debt\)|shrouded|Relationships/, b);
});

test('R1: V\'s feeling toward a concealed person V knows and saw conceal herself (seen through) stays in the protagonist block', async () => {
    const h = inn();
    h.c.chat[0].extra.worldscrawl_location = { mara: 'riverton:drowned_rat/common_room' }; // P1b-2: keyed by V // so the walk can tell she was in the player's scene
    h.c.chatMetadata.worldscrawl_reveal_names = true; // V knows her name
    const i = reply(h.c, 'Hesk pulls on a black full veil robe.'); await H.kept(h.c, i, addG('black full veil robe'));
    const k = reply(h.c, 'She ties a blindfold over her eyes.'); await H.kept(h.c, k, addG('blindfold'));
    await narrate(h);
    const b = mine(h);
    assert.ok(b, 'the protagonist block');
    assert.match(block(h), /shrouded/, 'she is concealed');
    assert.match(b, /wary \(an old debt\)/, b);
});

test('R1: V\'s feeling toward someone present who is not disguised stays (old logic)', async () => {
    const h = inn();
    await narrate(h);
    assert.match(mine(h), /wary \(an old debt\)/);
});

test('R1: playable is kept only when it is exactly true (form and save)', () => {
    assert.equal(CD.formFromRecord({ schema: 2, id: 'mara', name: 'Mara', identity: { gist: 'a thief' }, playable: 'yes' }).playable, false);
    const f = CD.formFromRecord({ schema: 2, id: 'mara', name: 'Mara', identity: { gist: 'a thief' } });
    f.playable = 'yes';
    assert.equal('playable' in CD.recordFromForm(f), false);
});

test('R1: playable: true is carried on the runtime person, so Save as new NPC and Update keep it', async () => {
    const h = inn();
    worldCasts.get('riverton').npcs.find(n => n.id === 'mara').playable = true;
    await narrate(h);
    const ppl = H.scene.peopleNow();
    if (ppl) {
        assert.equal(ppl.find(p => p.id === 'mara')?.playable, true);
        assert.notEqual(ppl.find(p => p.id === 'hesk')?.playable, true);
        assert.equal(NPCV2.authorRecord(ppl.find(p => p.id === 'mara')).playable, true);
    } else assert.fail('peopleNow not exported');
});

test('R1: a concealed person V saw conceal herself, but whose name V does not know, is not seen through: the feeling is left out', async () => {
    const h = inn();
    h.c.chat[0].extra.worldscrawl_location = 'riverton:drowned_rat/common_room';
    const i = reply(h.c, 'Hesk pulls on a black full veil robe.'); await H.kept(h.c, i, addG('black full veil robe'));
    const k = reply(h.c, 'She ties a blindfold over her eyes.'); await H.kept(h.c, k, addG('blindfold'));
    await narrate(h);
    const b = mine(h);
    assert.ok(b, 'the protagonist block');
    assert.match(block(h), /shrouded/, 'she is concealed');
    assert.doesNotMatch(b, /wary \(an old debt\)/, b);
});

test('R1: the row is judged by the person it names, not by whoever is first among the people here', async () => {
    const h = inn({ extra: [BO()] });
    heskRec().appearance = { ...heskRec().appearance, disguise: 'a pilgrim in grey' };
    await narrate(h);
    const b = mine(h);
    assert.ok(b, 'the protagonist block');
    assert.doesNotMatch(b, /wary \(an old debt\)|pilgrim/, b);
});
