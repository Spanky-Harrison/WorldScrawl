// The change call (the model's map edits): its op list comes from the engine's OPS, story-made places get engine ids,
// several new places work in one change, and "can't express this" is a plain answer.
import { extSource } from './helpers.mjs';
import './useprompts.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { client, RIVERTON, TAVERN } from './helpers.mjs';
import { OPS, readChangeAnswer, personClaimWarning, applyPatch } from '../../plugin/shared/patches.mjs';
import { read_world_raw } from '../../plugin/world.mjs';

const src = extSource();
const c = client(RIVERTON);

// R8: the op list is the prompt entry change.edit_types (a piece), one line per op the model may write, in OPS order.
const EDIT_TYPES = JSON.parse(readFileSync(new URL('../../plugin/prompts/default.json', import.meta.url), 'utf8')).prompts.find(e => e.id === 'change.edit_types');
test('change prompt: every editor op is documented in change.edit_types, in OPS order (create_place included)', () => {
    const d = EDIT_TYPES.text, lines = d.split('\n');
    const want = OPS.filter(o => o !== 'discover' && o !== 'set_private');
    assert.deepEqual(lines.map(l => /^\{"op":"([a-z_]+)"/.exec(l)?.[1]), want, 'one line per op, in OPS order');
    assert.ok(!/set_private/.test(d), 'private is the player\'s or author\'s call: not offered to the change model');
    for (const o of ['create_place', 'create_subregion', 'create_region', 'add_exit', 'move_location', 'remove_area', 'set_exit']) assert.match(d, new RegExp(`"op":"${o}"`));
    assert.doesNotMatch(d, /"op":"discover"/);
    assert.ok(EDIT_TYPES.piece && EDIT_TYPES.locked && EDIT_TYPES.group === 'change');
    assert.match(src, /edit_types: P\('change\.edit_types'\)/, 'the extension prompt fills the entry in');
    assert.doesNotMatch(src, /\{"op":"block_exit"\|"open_exit"/, 'no hand-written op list left');
    assert.match(readFileSync(new URL("../../plugin/prompts/default.json", import.meta.url), "utf8"), /\\"cant\\"/);
});

test('change answer: ops, nothing, or cant; model-written create_place ids are dropped', () => {
    assert.deepEqual(readChangeAnswer({ ops: [] }), { nothing: true });
    assert.deepEqual(readChangeAnswer({ cant: 'The room floats in the sky.' }), { cant: 'The room floats in the sky.' });
    assert.equal(readChangeAnswer('x'), null);
    assert.equal(readChangeAnswer({ foo: 1 }), null);
    const r = readChangeAnswer({ ops: [{ op: 'create_place', id: 'riverton:drowned_rat/common_room', name: 'X', description: 'y', exits: [] }] });
    assert.equal(r.ops[0].id, undefined);
    assert.equal(r.ops[0].story, true);
});

const hub = (names, dirs) => readChangeAnswer({ ops: names.map((n, i) => ({ op: 'create_place', name: n, description: `The ${n.toLowerCase()}, made by magic.`,
    exits: [{ to: TAVERN, direction: 'hub', return_direction: dirs[i], door: true }] })) }).ops;

test('a place answer that also claims a Hesk card update does not write that card', () => {
    const ans = readChangeAnswer({
        ops: [
            { op: 'set_description', loc: TAVERN, text: 'The common room is ash.' },
            { op: 'update_npc', id: 'hesk', field: 'personality.summary', text: 'broken by the fire' },
        ],
        people: [{ id: 'hesk', name: 'Hesk', personality: { summary: 'soot-stained and shaken' }, appearance: { summary: 'ash in her braids' } }],
    });
    assert.equal(ans.ops.length, 1);
    assert.equal(ans.ops[0].op, 'set_description');
    assert.equal(ans.ops[0].text, 'The common room is ash.');
    assert.equal(ans.personClaims.length, 2);
    const warn = personClaimWarning(ans.personClaims);
    assert.match(warn, /Warning:/);
    assert.match(warn, /Hesk/);
    assert.match(warn, /not written/);
    const named = readChangeAnswer({ ops: [{ op: 'set_description', loc: TAVERN, text: 'Hesk sweeps ash from the boards.' }] });
    assert.equal(named.personClaims, undefined);
    assert.equal(named.ops[0].text, 'Hesk sweeps ash from the boards.');
    const only = readChangeAnswer({ people: [{ id: 'hesk', name: 'Hesk', personality: { summary: 'shaken' } }] });
    assert.equal(only.nothing, true);
    assert.equal(only.personClaims.length, 1);
    const sched = readChangeAnswer({ ops: [
        { op: 'set_description', loc: TAVERN, text: 'Ash.' },
        { op: 'npc_schedule', id: 'hesk', schedule: [{ place: 'riverton:streets/square', activity: 'moved' }] },
    ] });
    assert.equal(sched.personClaims, undefined);
    assert.equal(sched.ops.some(o => o.op === 'npc_schedule'), true);
    const preview = c.post('/patch/preview', { json: { patch: { ops: ans.ops } } }).json();
    assert.equal(preview.after[TAVERN].description, 'The common room is ash.');
    assert.equal(JSON.stringify(preview.ops).includes('hesk'), false);
    const hesk = c.get('/cast').json().npcs.find(n => n.id === 'hesk');
    assert.equal(hesk.role, 'landlady of the Drowned Rat');
    assert.doesNotMatch(hesk.gist, /soot|shaken|broken/);
    assert.doesNotMatch(hesk.looks, /ash in her braids/);
});

test('three new rooms off a hub in one change: engine ids, one linked door pair each', () => {
    const ops = hub(['Crystal Room', 'Ember Room', 'Tide Room'], ['crystal arch', 'ember arch', 'tide arch']);
    const r = c.post('/patch/preview', { json: { patch: { ops } } }).json();
    assert.ok(r.ops, JSON.stringify(r));
    const ids = r.ops.map(o => o.id);
    assert.deepEqual(ids, ['crystal_room', 'ember_room', 'tide_room']);
    const area = TAVERN.slice(0, TAVERN.indexOf('/'));
    for (const id of ids) {
        const a = `${area}/${id}`, room = r.after[a];
        assert.equal(room.exits.length, 1); assert.equal(room.exits[0].to, TAVERN);
        const back = r.after[TAVERN].exits.filter(x => x.to === a);
        assert.equal(back.length, 1, 'one exit pair');
        assert.equal([room.exits[0], back[0]].filter(x => x.barrier).length, 1, 'one shared door');
    }
    const moved = c.post('/move', { json: { from: TAVERN, direction: 'ember arch', changes: [{ type: 'patch', id: 'h', note: 'hub', at: 0, ops: r.ops }] } }).json();
    assert.equal(moved.address, `${area}/ember_room`);
});

test('story-made places: same name twice gets a fresh id; a later new room can link to an earlier one', () => {
    const ops = hub(['Vault', 'Vault'], ['vault', 'second vault']);
    const r = c.post('/patch/preview', { json: { patch: { ops } } }).json();
    assert.deepEqual(r.ops.map(o => o.id), ['vault', 'vault_2']);
    const chain = readChangeAnswer({ ops: [
        { op: 'create_place', name: 'Antechamber', description: 'A small stone room.', exits: [{ to: TAVERN, direction: 'out', return_direction: 'stone door' }] },
        { op: 'create_place', name: 'Inner Sanctum', description: 'A domed room.', exits: [{ to: 'antechamber', direction: 'out', return_direction: 'inner door' }] }] }).ops;
    const r2 = c.post('/patch/preview', { json: { patch: { ops: chain } } }).json();
    assert.ok(r2.ops, JSON.stringify(r2));
    assert.match(r2.ops[1].exits[0].to, /\/antechamber$/);
});

test('story-made places respect "expandable"; editor-made ones keep the id clash check', () => {
    const [, raw] = read_world_raw(RIVERTON);
    const r0 = structuredClone(raw);
    const [rid, rest] = TAVERN.split(':'), [sid, lid] = rest.split('/');
    r0[rid].subregions[sid].locations[lid].expandable = false;
    assert.throws(() => applyPatch(r0, { ops: hub(['Crystal Room'], ['crystal arch']) }), /can't be expanded/);
    assert.throws(() => applyPatch(structuredClone(raw), { ops: [{ op: 'create_place', area: `${rid}:${sid}`, name: raw[rid].subregions[sid].locations[lid].name, description: 'x', exits: [{ to: TAVERN, direction: 'a', return_direction: 'b' }] }] }), /suggested/);
});

