import './useprompts.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NPC_KEY, NPC_FLAG_KEY, framesOf, npcSlices, relOf, relLine, parseRelArg, stampSummary } from '../../extension/npc.mjs';
import { knows, configureNames } from '../../extension/names.mjs';
import { pickPc } from './helpers.mjs';
(await import('../../plugin/ui/castdata.mjs')).setSelf('pc'); // P1b-2: the Cast pane's "you" is the fixture protagonist

// P1b-2: the character the player controls is the fixture's 'pc' (stamps carry who; knowledge defaults to them).
configureNames({ self: () => 'pc' });
import { relText, playSummary, whyRows } from '../../plugin/ui/castdata.mjs';

const bot = (stamps = [], extra = {}) => ({ mes: 'x', is_user: false, swipe_id: 0, extra: { ...(stamps.length ? { [NPC_KEY]: stamps.map(s => ({ swipe: 0, v: 2, ...s })) } : {}), ...extra } });
const HESK = { id: 'hesk', name: 'Hesk', line: 'The landlady.', unknownAs: 'the landlady', ok: true, schedule: [] };
const fold = chat => framesOf(pickPc(chat), chat.length - 1, [HESK]).at(-1).get('hesk');

test('rel: unmet until the first engagement, which sets met and moves unknown to indifferent', () => {
    assert.deepEqual(relOf(fold([bot()])), { state: 'unmet', at: null, by: '' });
    const h = fold([bot(), bot([{ type: 'npc_memory', v: 2, id: 'hesk', who: 'pc', note: 'Joe asked about rooms.' }])]);
    assert.deepEqual(h.relations.pc.knows, { state: 'met', at: 1, by: 'memory' });
    assert.deepEqual([h.relations.pc.attitude, h.relations.pc.reason], ['indifferent', 'just met']);
    const f = fold([bot([], { [NPC_FLAG_KEY]: [{ swipe: 0, names: ['Hesk'] }] })]);
    assert.deepEqual(f.relations.pc.knows, { state: 'met', at: 0, by: 'npc flag' });
    const d = fold([bot([{ type: 'npc_disposition', v: 2, id: 'hesk', who: 'pc', value: 'friendly', reason: 'tipped well' }])]);
    assert.equal(d.relations.pc.knows.by, 'disposition');
    assert.equal(fold([bot([{ type: 'npc_follow', v: 2, id: 'hesk', who: 'pc' }])]).relations.pc.knows.state, 'met');
});

test('rel: the #95 name tools write named; automatic changes never go back; only a player edit does', () => {
    const named = [bot([{ type: 'npc_name', v: 2, id: 'hesk', who: 'pc', source: 'bracket' }]), bot([{ type: 'npc_memory', v: 2, id: 'hesk', who: 'pc', note: 'Joe paid.' }])];
    const h = fold(named);
    assert.deepEqual(h.relations.pc.knows, { state: 'named', at: 0, by: 'name bracket' });
    assert.deepEqual(knows(h), { known: true, reason: 'known: name bracket' });
    named.push(bot([{ type: 'npc_rel', v: 2, id: 'hesk', who: 'pc', state: 'met' }]));
    assert.deepEqual(fold(named).relations.pc.knows, { state: 'met', at: 2, by: 'player edit' });
    assert.equal(knows(fold(named)).known, false);
    named.push(bot([{ type: 'npc_rel', v: 2, id: 'hesk', who: 'pc', state: 'bogus' }]));
    assert.equal(fold(named).relations.pc.knows.state, 'met', 'unknown state ignored');
    assert.match(stampSummary({ type: 'npc_rel', v: 2, id: 'hesk', who: 'pc', state: 'unmet' }, 'Hesk', { personName: id => ({ pc: 'Joe' })[id] }), /Joe set Hesk to hasn't met/); // P1b-2: who by display name
});

test('rel: /ws-know arguments', () => {
    assert.deepEqual(parseRelArg('Hesk | met'), { name: 'Hesk', state: 'met' });
    assert.deepEqual(parseRelArg('Hesk | knows the name'), { name: 'Hesk', state: 'named' });
    assert.deepEqual(parseRelArg("Hesk | hasn't met"), { name: 'Hesk', state: 'unmet' });
    assert.equal(parseRelArg('Hesk').state, null);
});

test('rel: the line and the name-leak guard go with the memories', () => {
    const p = { id: 'hesk', name: 'Hesk', line: 'The landlady.', unknownAs: 'the landlady', known: { known: false }, memory: ['Joe lied about the coin.'], relations: { pc: { knows: { state: 'met', at: 1, by: 'memory' } } } };
    assert.equal(relLine(p, 'Joe'), "Met Joe but doesn't know Joe by name.");
    assert.equal(relLine({}, 'Joe'), 'Has not met Joe before.');
    const engaged = npcSlices([p], { id: 'x' }, { tiers: { hesk: { tier: 'engaged' } }, pc: 'Joe' }).npcs_present;
    assert.match(engaged, /Met Joe but doesn't know Joe by name\. \(Their memories name people by their real names; the landlady does not know the name Joe and must not say it\.\) Remembers: Joe lied/);
    const focus = npcSlices([p], { id: 'hesk', depth: 'focus' }, { pc: 'Joe' }).npc_focus.split('\n');
    assert.deepEqual(focus.slice(0, 3), ['More about the landlady:', "Met Joe but doesn't know Joe by name.", '(Their memories name people by their real names; the landlady does not know the name Joe and must not say it.)']);
    const known = { ...p, known: { known: true }, relations: { pc: { knows: { state: 'named', at: 0, by: 'name flag' } } } };
    const k = npcSlices([known], { id: 'hesk', depth: 'focus' }, { pc: 'Joe' }).npc_focus;
    assert.match(k, /Knows Joe by name\./);
    assert.doesNotMatch(k, /must not say/);
});

test('rel: the inspector shows the state and the stamp that set it', () => {
    assert.equal(relText({ state: 'met', at: 4, by: 'memory' }), "met you, doesn't know your name (message #4, memory)");
    assert.equal(relText(null), "hasn't met you");
    assert.equal(relText({ state: 'named', at: null }), 'knows your name');
    const play = { relations: { pc: { knows: { state: 'named', at: 2, by: 'name flag' } } }, why: { disposition: {} } };
    assert.deepEqual(playSummary(play, a => a).find(r => r[0] === 'Knows you'), ['Knows you', 'knows your name (message #2, name flag)']);
    assert.deepEqual(whyRows(play, a => a).find(r => r[0] === 'Knows you'), ['Knows you', 'knows your name (message #2, name flag)']);
});
