// P1b-1: old logic on lines this slice touched (absentAt's skip of followers, the name portal's Reveal names check,
// the tracker's clip of the player's line). Through the real handlers: applyFacts (the narrator block) and runTracker.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as H from './ld20-harness.mjs';
const { worldCasts } = await import('../../extension/clock.mjs');
const NPC_KEY = H.NPC_KEY;
const BO = extra => ({ ...H.rec(), id: 'bo', name: 'Bo Tamsin', file: 'bo.json', unknownAs: 'the cellarman', gist: 'the cellarman', relations: {}, secrets: [], facts: [], memory: [], historical: [], ...extra });
const user = (c, mes) => { c.chat.push({ is_user: true, mes, swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: 'u' + c.chat.length, worldscrawl_intent_checked: true } }); };
const reply = (c, mes, stamps = []) => { c.chat.push({ is_user: false, mes, swipe_id: 0, swipes: [mes], swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: 'r' + c.chat.length, ...(stamps.length ? { [NPC_KEY]: stamps } : {}) } }); return c.chat.length - 1; };
const block = h => Object.values(h.blocks).join('\n');
async function narrate(h, said = 'I watch the room.') { user(h.c, said); await H.scene.applyFacts(); return block(h); }
const boLines = t => t.split('\n').filter(l => /^(The cellarman|Bo Tamsin)/.test(l));

test('someone who follows the player but then leaves the scene is not listed as absent while they follow', async () => {
    const out = {};
    for (const follow of [true, false]) {
        const h = H.inn();
        worldCasts.get('riverton').npcs.push(BO({ schedule: [{ activity: 'asleep', where: 'his own room', near: 'riverton:drowned_rat', from: '00:00', to: '23:59' }] }));
        const start = h.c.chat[1].extra[NPC_KEY];
        start.push({ swipe: 0, v: 2, type: 'npc_appear', id: 'bo', at: 'riverton:drowned_rat/common_room' });
        if (follow) start.push({ swipe: 0, v: 2, type: 'npc_follow', id: 'bo', who: 'pc' });
        user(h.c, 'Bo?');
        reply(h.c, 'Bo heads out the door.', [{ swipe: 0, v: 2, type: 'npc_leave', id: 'bo' }]);
        out[follow] = boLines(await narrate(h));
    }
    assert.ok(out[false].length >= 1, 'not following: Bo belongs here and is listed as absent: ' + JSON.stringify(out[false].map(l => l.slice(0, 120))));
    assert.deepEqual(out[true], [], 'following: no line for Bo');
});

test('Reveal names shows an unknown person by their real name in the narrator block', async () => {
    const seen = {};
    for (const on of [false, true]) {
        const h = H.inn();
        if (on) h.c.chatMetadata.worldscrawl_reveal_names = true;
        seen[on] = await narrate(h);
    }
    assert.match(seen[false], /If the landlady is introduced or called by name in spoken dialogue, their name is Hesk\./, 'off: the landlady');
    assert.doesNotMatch(seen[true], /If the landlady is introduced/, 'on: no name gate');
    assert.match(seen[true], /\nHesk( Varn)?: /, 'on: Hesk by her real name');
});

test('the tracker quotes the player line clipped to 1500 characters, whitespace collapsed', async () => {
    const h = H.inn();
    user(h.c, 'I   lean\n on the bar. ' + 'word '.repeat(400));
    const i = reply(h.c, 'Nothing much.');
    await H.discovery.runTracker(i);
    const p = h.calls.filter(x => /PEOPLE\./.test(x.prompt)).at(-1)?.prompt ?? '';
    const line = p.split('\n').find(l => l.startsWith('Director: ')) ?? '';
    assert.ok(line.length <= 'Director: '.length + 1500, 'clipped: ' + line.length);
    assert.match(line, /…$/);
    assert.match(line, /^Director: I lean on the bar\. word/);
});

test('Reveal names: the expiry note names an unknown person without "known only as"', async () => {
    const X = await import('../../extension/npcexpiry.mjs');
    const got = {};
    for (const on of [false, true]) {
        const h = H.inn();
        if (on) h.c.chatMetadata.worldscrawl_reveal_names = true;
        await narrate(h);
        got[on] = X.whoText(worldCasts.get('riverton').npcs.find(n => n.id === 'hesk'));
    }
    assert.equal(got[false], 'Hesk (known to the player only as "the landlady")');
    assert.equal(got[true], 'Hesk');
});
