// Per-actor positions keyed by cast id (P1b-2): no PLAYER pseudo-actor and no bare-string stamps. A stamp is
// {castId: address}; the party is the controlled character (V, from the ws_control pick) plus whoever follows them;
// the memo matches a full replay; a second actor can stand somewhere else.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as A from '../../extension/actors.mjs';
import { readPositions, addressOf, partyAddresses, positionStamp, placeStamp, rekeyStamp, replayPositions, positionsAt, positionOf, actorHistory } from '../../extension/actors.mjs';
import { resolveActors, relocateMap } from '../../plugin/position.mjs';
import { SnapshotCache } from '../../plugin/snapcache.mjs';
import { apply_changes } from '../../plugin/changes.mjs';
import { activeChanges } from '../../plugin/shared/patches.mjs';
import { build_world, read_world_raw } from '../../plugin/world.mjs';
import { buildGraph } from '../../plugin/ui/mapdata.mjs';
import { client, RIVERTON, TAVERN, SQUARE, YARD, pickPc, pickStamp } from './helpers.mjs';
import './ststub.mjs';

const ext = await import('../../extension/index.js');
const c = client(RIVERTON);

test('there is no PLAYER actor and no party helpers in actors.mjs; a bare string is not a stamp', () => {
    for (const gone of ['PLAYER', 'playerAddress', 'partyIds', 'followers']) assert.equal(gone in A, false, gone);
    assert.equal(readPositions('inn/yard'), null);
    assert.equal(readPositions(null), null);
    assert.equal(readPositions([]), null);
    assert.equal(readPositions({}), null);
    assert.deepEqual(readPositions({ pc: 'inn/yard', bad: '', n: 3 }), { pc: 'inn/yard' });
    const chat = [{ extra: { worldscrawl_location: 'inn/taproom' } }, { extra: { worldscrawl_location: { pc: 'inn/yard' } } }];
    assert.equal(positionOf(chat, 0, 'pc'), null, 'a string stamp places nobody');
    assert.deepEqual(positionOf(chat, 1, 'pc'), { address: 'inn/yard', index: 1 });
    assert.equal(positionOf(chat, 1), null, 'no actor: no default');
    assert.equal(positionOf(chat, 1, ''), null);
    assert.deepEqual(actorHistory(chat, 2), [], 'no actor: no history');
    assert.deepEqual(actorHistory(chat, 2, 'pc'), ['inn/yard']);
});

test('P1b-2: an actor that is not a non-empty string id places nobody and has no history, even when its text matches a key', () => {
    // Object lookup turns a non-string key into text: ['pc'] becomes "pc", null becomes "null", undefined becomes "undefined".
    const chat = [{ extra: { worldscrawl_location: { pc: 'inn/yard', null: 'gate', undefined: 'square' } } }, { extra: {} }];
    assert.deepEqual(positionOf(chat, 1, 'pc'), { address: 'inn/yard', index: 0 });
    for (const bad of [['pc'], null, undefined, new String('pc'), 0, {}]) {
        assert.equal(positionOf(chat, 1, bad), null, `positionOf with actor ${JSON.stringify(bad) ?? 'undefined'}`);
        assert.deepEqual(actorHistory(chat, 2, bad), [], `actorHistory with actor ${JSON.stringify(bad) ?? 'undefined'}`);
    }
    assert.deepEqual(actorHistory(chat, 2, 'null'), ['gate']);
});

test('P1b-2: a stamp entry with an empty key names nobody', () => {
    assert.deepEqual(readPositions({ '': 'inn/yard', pc: 'inn/taproom' }), { pc: 'inn/taproom' });
    assert.equal(readPositions({ '': 'inn/yard' }), null);
    const chat = [{ extra: { worldscrawl_location: { '': 'inn/yard' } } }];
    assert.deepEqual(positionsAt(chat, 0), {});
    assert.deepEqual(replayPositions(chat, 0), {});
});

test('addressOf, partyAddresses, positionStamp, placeStamp and rekeyStamp', () => {
    assert.equal(addressOf({ pc: 'a', guard: 'b' }, 'guard'), 'b');
    assert.equal(addressOf({ pc: 'a' }, 'guard'), null);
    assert.equal(addressOf({ pc: 'a' }, null), null);
    assert.equal(addressOf('a', 'pc'), null);
    assert.deepEqual(partyAddresses({ pc: 'square', guard: 'gate', bo: 'square' }, ['pc', 'bo']), ['square'], 'no repeats');
    assert.deepEqual(partyAddresses({ pc: 'square', guard: 'gate' }, ['pc', 'guard']), ['square', 'gate'], 'in party order');
    assert.deepEqual(partyAddresses({ guard: 'gate' }, ['pc']), []);
    assert.deepEqual(partyAddresses({ pc: 'square' }), [], 'no party given: nobody');
    assert.deepEqual(partyAddresses('square', ['pc']), []);
    assert.deepEqual(partyAddresses({ pc: 'square' }, [null, '', 'pc']), ['square']);
    // Always an object, keys sorted, even for one actor.
    assert.deepEqual(positionStamp({ pc: 'inn/yard' }), { pc: 'inn/yard' });
    assert.deepEqual(Object.keys(positionStamp({ zed: 'b', amy: 'a' })), ['amy', 'zed']);
    assert.equal(positionStamp({}), null);
    assert.equal(positionStamp(null), null);
    assert.equal(positionStamp({ pc: '' }), null);
    const stamped = placeStamp({ pc: 'inn/taproom' }, 'guard', 'gate');
    assert.deepEqual(stamped, { guard: 'gate', pc: 'inn/taproom' });
    assert.deepEqual(placeStamp(null, 'pc', 'inn/yard'), { pc: 'inn/yard' }, 'V alone is still an object');
    assert.deepEqual(placeStamp({ pc: 'a', guard: 'b' }, 'guard', ''), { pc: 'a' }, 'no address takes the actor off');
    assert.deepEqual(placeStamp({ pc: 'a' }, null, 'b'), { pc: 'a' }, 'no actor: unchanged');
    const orig = { pc: 'a' };
    placeStamp(orig, 'pc', 'b');
    assert.deepEqual(orig, { pc: 'a' }, 'not mutated');
    assert.deepEqual(rekeyStamp({ pc: 'a', guard: 'g' }, 'pc', 'mara'), { guard: 'g', mara: 'a' });
    assert.deepEqual(rekeyStamp({ pc: 'a' }, 'pc', 'pc'), { pc: 'a' });
    assert.deepEqual(rekeyStamp({ guard: 'g' }, 'pc', 'mara'), { guard: 'g' }, 'nothing under the old id: unchanged');
    assert.deepEqual(rekeyStamp({ pc: 'a' }, null, 'mara'), { pc: 'a' });
    assert.deepEqual(rekeyStamp({ pc: 'a' }, 'pc', ''), { pc: 'a' });
    assert.equal(rekeyStamp(null, 'pc', 'mara'), null);
    const o2 = { pc: 'a' };
    rekeyStamp(o2, 'pc', 'mara');
    assert.deepEqual(o2, { pc: 'a' }, 'not mutated');
});

test('positions resolve per actor; a second actor is independent of V', () => {
    const chat = [
        { extra: { worldscrawl_location: { pc: 'inn/taproom' } } },
        { extra: { worldscrawl_location: { guard: 'gate' } } },
        { extra: { worldscrawl_location: { guard: 'gate', pc: 'square' } } },
    ];
    assert.equal(positionOf(chat, 1, 'pc').address, 'inn/taproom', 'a message that moves someone else keeps V put');
    assert.deepEqual(positionOf(chat, 1, 'guard'), { address: 'gate', index: 1 });
    assert.equal(positionOf(chat, 2, 'pc').address, 'square');
    assert.equal(positionOf(chat, 99, 'pc').address, 'square');
    assert.equal(positionOf(chat, 2, 'guard').address, 'gate');
    assert.deepEqual(actorHistory(chat, 3, 'pc'), ['square', 'inn/taproom']);
    assert.deepEqual(actorHistory(chat, 3, 'guard'), ['gate']);
});

test('the position memo equals a full replay, including after an edit', () => {
    const chat = [];
    for (let i = 0; i < 40; i++) chat.push({ extra: { worldscrawl_location: i % 5 === 4 ? { guard: 'g' + i } : { pc: 'p' + i } } });
    const same = (upTo, msg) => { for (let i = 0; i <= upTo; i++) assert.deepEqual(positionsAt(chat, i), replayPositions(chat, i), msg + ' @' + i); };
    same(39, 'first walk');
    same(39, 'cached walk');
    chat[10].extra.worldscrawl_location = { pc: 'p10-edited' };
    same(39, 'edited stamp');
    assert.equal(positionsAt(chat, 10).pc.address, 'p10-edited');
    assert.equal(positionsAt(chat, 9).pc.address, 'p8');
    assert.equal(positionsAt(chat, 9).guard.address, 'g9');
    chat[12].extra.worldscrawl_location = 'p12-string';
    same(39, 'a string is no stamp');
    assert.equal(positionsAt(chat, 12).pc.address, 'p11');
    chat.splice(20, 1);
    same(chat.length - 1, 'deleted message');
    chat.push({ extra: { worldscrawl_location: { pc: 'end', guard: 'end-g' } } });
    same(chat.length - 1, 'new stamp');
    assert.equal(positionOf(chat, chat.length - 1, 'guard').address, 'end-g');
    assert.equal(positionOf(chat, chat.length - 1, 'pc').address, 'end');
});

test('resolving two actors on the snapshot cache equals a full replay; /resolve has no player actor', () => {
    const [WJ, RAW] = read_world_raw(RIVERTON);
    const changes = [{ type: 'patch', id: 'p1', note: 'test', at: 0, _msg: 1, swipe: 0, ops: [{ op: 'remove_location', loc: YARD }] }];
    const active = activeChanges(changes, null);
    const cache = new SnapshotCache();
    const snap = cache.build('riverton\u0000test', WJ, RAW, changes, null);
    const info = { patches: [] };
    const [wj, raw] = apply_changes(WJ, RAW, active, { now: null, info, lenient: true });
    assert.deepEqual(snap.wj, wj);
    const opts = { relocate: relocateMap(info.patches) };
    const actors = { mara: SQUARE, guard: YARD };
    const fromCache = resolveActors(build_world(snap.wj, snap.raw), actors, opts);
    const fromReplay = resolveActors(build_world(wj, raw), actors, opts);
    assert.deepEqual(fromCache, fromReplay);
    assert.equal(fromReplay.mara.moved, false);
    assert.equal(fromReplay.guard.moved, true);
    const http = c.post('/resolve', { json: { actors, changes } });
    assert.equal(http.status_code, 200);
    const body = http.json();
    assert.deepEqual(Object.keys(body), ['actors'], 'only the actors map: nobody is promoted to the top level');
    assert.equal(body.actors.mara.address, SQUARE);
    assert.equal(body.actors.guard.moved, true);
    assert.notEqual(body.actors.guard.address, YARD);
    // A 'player' key is just another id; a top-level history is never its history.
    const p = c.post('/resolve', { json: { actors: { player: SQUARE }, history: [TAVERN], changes } }).json();
    assert.deepEqual(Object.keys(p), ['actors']);
    assert.equal(p.actors.player.address, SQUARE);
    // A single address still resolves as that one place, with no actors map.
    const one = c.post('/resolve', { json: { address: TAVERN, changes } });
    assert.equal(one.status_code, 200);
    assert.equal(one.json().actors, undefined);
    assert.equal(one.json().address, TAVERN);
});

test('{{party}} is V (whoMoves) then V\'s followers; the map marker is V\'s position', () => {
    const ctx = SillyTavern.getContext();
    ctx.chat = pickPc([{ is_user: false, mes: 'hi', extra: { worldscrawl_location: { pc: TAVERN } } }]);
    assert.deepEqual(ext.partyMembers().map(a => a.id), ['pc']);
    assert.equal(ext.partyText(), ext.whoMoves());
    const room = (address, name) => ({ address, name, description: name, exits: [], subregion: { id: 's', name: 'S', entrance: address }, region: { id: 'r', name: 'R', entrance: address } });
    const rooms = new Map([[TAVERN, room(TAVERN, 'Tavern')], [YARD, room(YARD, 'Yard')], [SQUARE, room(SQUARE, 'Square')]]);
    const stood = [TAVERN, YARD, SQUARE];
    const plain = buildGraph({ location: YARD, stood, seen: [], doors_open: [] }, rooms);
    assert.equal(plain.nodes.find(n => n.here).id, YARD);
    const marked = buildGraph({ location: TAVERN, protagonist: 'mara', positions: { mara: YARD, guard: SQUARE }, stood, seen: [], doors_open: [] }, rooms);
    assert.equal(marked.nodes.find(n => n.here).id, YARD, 'the marker is V, not another actor and not a stale location');
    const noV = buildGraph({ location: TAVERN, positions: { player: YARD }, stood, seen: [], doors_open: [] }, rooms);
    assert.equal(noV.nodes.find(n => n.here).id, TAVERN, 'a player key is nobody special: the location');
});

test('narration, history and doors follow V\'s entries only', () => {
    const pick = [pickStamp('pc')];
    const mixed = [
        { mes: 'hi', extra: { worldscrawl_npc: pick, worldscrawl_location: { pc: 'inn/upstairs' } } },
        { mes: 'A guard waits.', extra: { worldscrawl_location: { guard: 'gate' } } },
        { mes: 'You enter.', extra: { worldscrawl_location: { pc: 'inn/yard', guard: 'gate' } } },
    ];
    assert.equal(ext.narratedView(mixed).address, 'inn/yard');
    assert.equal(ext.previousAddress('inn/yard', mixed), 'inn/upstairs');
    const open = { type: 'open_door', door: 'd1', from: 'room-a', to: 'room-b', stays_open: false, rooms: ['room-a', 'room-b'] };
    const closedBy = loc => !ext.doorOverrides([
        { extra: { worldscrawl_npc: pick, worldscrawl_change: open, worldscrawl_location: { pc: 'room-a' } } },
        { extra: { worldscrawl_location: loc } },
    ]).has('d1');
    assert.equal(closedBy({ pc: 'room-c' }), true);
    assert.equal(closedBy({ pc: 'room-c', guard: 'room-a' }), true, 'V left; a guard still inside is not the party');
    assert.equal(closedBy({ pc: 'room-a' }), false);
    assert.equal(closedBy({ guard: 'room-c' }), false, 'someone else moving does not move V');
});
