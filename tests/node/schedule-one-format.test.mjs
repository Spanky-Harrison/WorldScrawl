// LD-7 M1 (§A.1, D5): one schedule format. A pick (pattern, job, home, favorites) is a generation input only: the kept
// npc_schedule stamp, the fold and a cast file hold full timed entries. Everything that read the stored job (the identity
// line after a failed [find], the R7 scope anchors) now reads the entries through workPlaceOf, and must say what master
// said. The MASTER values below were produced by master (1e19f39) itself: scratch/ld7-m1/master-identity.mjs, run in a
// copy of that tree with identityRole exported, over the same Riverton world and the same pick shapes.
// The 'unknownAs at' value came from the same master tree (scratch/ld7-m1: zz-n1.mjs in /tmp/m1master-n1).
import './ststub.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { clientDir, RIVERTON, pickPc } from './helpers.mjs';
import { createStamp, v2 } from './fixtures/hesk.v2.mjs';

const ext = await import('../../extension/index.js');
const scene = await import('../../extension/scene.mjs');
const { NPC_KEY, framesOf, personPlaces, stampSummary } = await import('../../extension/npc.mjs');
const { expandPattern, exportRecord, readSchedulePick, workPlaceOf, scheduleLine } = await import('../../plugin/shared/npc.mjs');
const { validateRecord } = await import('../../plugin/npc.mjs');
const { rememberWorlds, loadCalendar } = await import('../../extension/clock.mjs');
await loadCalendar();
ext.setPrompts(JSON.parse(fs.readFileSync(new URL('../../plugin/prompts/default.json', import.meta.url), 'utf8')));

const server = clientDir(path.dirname(RIVERTON));
rememberWorlds(server.get('/worlds').json());
const c = SillyTavern.getContext();
c.chatMetadata = { worldscrawl_enabled: true };
c.chat = pickPc([{ mes: 'x', is_user: false, swipe_id: 0, extra: { } }]);

const MASTER = {
    cast: { hesk: 'the landlady of the Drowned Rat' },
    picks: {
        'day shift|room|nohome': "the porter of Marlow's General Store", 'day shift|room|home': "the porter of Marlow's General Store",
        'day shift|area|nohome': "the porter of Brask's Smithy", 'day shift|area|home': "the porter of Brask's Smithy",
        'day shift|offmap|nohome': 'the porter of the docks', 'day shift|offmap|home': 'the porter of the docks',
        'night shift|room|nohome': "the porter of Marlow's General Store", 'night shift|room|home': "the porter of Marlow's General Store",
        'night shift|area|nohome': "the porter of Brask's Smithy", 'night shift|area|home': "the porter of Brask's Smithy",
        'night shift|offmap|nohome': 'the porter of the docks', 'night shift|offmap|home': 'the porter of the docks',
        // Master kept a passing-through pick's job, so its line named a work place the entries never visit.
        'passing through|room|nohome': "the porter of Marlow's General Store", 'passing through|room|home': "the porter of Marlow's General Store",
        'passing through|area|nohome': "the porter of Brask's Smithy", 'passing through|area|home': "the porter of Brask's Smithy",
        'passing through|offmap|nohome': 'the porter of the docks', 'passing through|offmap|home': 'the porter of the docks',
        // An unknownAs that already says where (" at "/" of ") got the work place appended anyway.
        'day shift|bar|unknownAs at': 'the woman at the bar of the Drowned Rat',
    },
    anchors: {
        room: ['riverton:general_store', 'riverton:general_store/shop'],
        area: ['riverton:smithy'],
    },
};
const JOBS = { room: ['riverton:general_store/shop', false], area: ['riverton:smithy', true], offmap: ['offmap: the docks', false] };
const HOMES = { nohome: null, home: 'riverton:drowned_rat/upstairs' };
const known = n => ({ ...n, known: { known: true } });
const pickOf = (pattern, jk, hk) => { const [job, area] = JOBS[jk]; return { pattern, job, job_activity: 'working', home: HOMES[hk], favorites: [], ...(area ? { job_area: true } : {}) }; };
/** A remembered person as the kept Remember stamps leave them: the v2 record, then a kept npc_schedule with entries and met. */
function remembered(pick, flat = {}) {
    const chat = [{ mes: 'x', is_user: false, swipe_id: 0, extra: { [NPC_KEY]: [
        createStamp('x', { name: 'Xan', unknownAs: 'the porter', gist: 'a local', ...flat }, { swipe: 0 }),
        v2({ type: 'npc_schedule', id: 'x', schedule: expandPattern(pick), met: null, swipe: 0 }),
    ] } }];
    return framesOf(chat, 0, [])[0].get('x');
}

test('identity parity vs master: every Riverton cast person renders the same line', () => {
    const cast = server.get('/cast').json().npcs.filter(n => n.ok);
    assert.deepEqual(cast.map(n => n.id).sort(), Object.keys(MASTER.cast).sort());
    for (const n of cast) {
        const who = scene.identityRole(known(n));
        assert.ok(who, n.id);
        const line = who.the ? `the ${who.role}` : who.role;
        assert.equal(line, MASTER.cast[n.id], n.id);
    }
});

test('identity parity vs master: day and night shift × room, area and off-map job, with and without an on-map home (the kept stamp has no job)', () => {
    for (const pattern of ['day shift', 'night shift']) for (const jk of Object.keys(JOBS)) for (const hk of Object.keys(HOMES)) {
        const key = `${pattern}|${jk}|${hk}`;
        const n = remembered(pickOf(pattern, jk, hk));
        assert.equal(n.job, undefined, `${key}: no job in the fold`);
        assert.deepEqual(scene.identityRole(known(n)), { role: MASTER.picks[key], the: false }, key);
    }
});

test('passing through with a named job: the pick drops the job, and the identity line is pinned to the new value (visible change)', () => {
    const PLACES = {
        rooms: new Map([['riverton:general_store/shop', { name: "Marlow's General Store" }], ['riverton:drowned_rat/upstairs', { name: 'Upstairs', private: true }], ['riverton:drowned_rat/common_room', { name: 'Common Room' }]]),
        areas: new Map([['riverton:smithy', "Brask's Smithy"], ['riverton:drowned_rat', 'The Drowned Rat']]),
        stubs: new Map(),
    };
    const read = readSchedulePick({ pattern: 'passing through', job: 'riverton:general_store/shop', job_activity: 'carrying sacks', home: 'riverton:drowned_rat/upstairs' }, PLACES);
    assert.deepEqual(read.pick, { pattern: 'passing through', job: null, job_activity: null, home: 'riverton:drowned_rat/upstairs', favorites: [] });
    const NEW = { nohome: 'the porter', home: 'the porter of the Drowned Rat' };
    for (const jk of Object.keys(JOBS)) for (const hk of Object.keys(HOMES)) {
        const key = `passing through|${jk}|${hk}`;
        const raw = pickOf('passing through', jk, hk);
        const pick = readSchedulePick(raw, PLACES).pick ?? { ...raw, job: null, job_activity: null };
        assert.equal(pick.job, null, `${key}: no job on the pick`);
        const n = remembered(pick);
        const got = scene.identityRole(known(n)).role;
        assert.equal(got, NEW[hk], `${key}: the bare unknownAs, or "of <home building>" with an on-map home`);
        assert.notEqual(got, MASTER.picks[key], `${key}: master named the job the entries never visit`);
    }
});

test('the no-suffix rule covers the unknownAs fallback: "the woman at the bar" with a work place stays bare (master appended "of the Drowned Rat")', () => {
    const key = 'day shift|bar|unknownAs at';
    const pick = { pattern: 'day shift', job: 'riverton:drowned_rat/common_room', job_activity: 'pouring drinks', home: null, favorites: [] };
    const n = remembered(pick, { unknownAs: 'the woman at the bar' });
    assert.equal(n.role ?? '', '', 'no role: the line falls back to unknownAs');
    assert.equal(workPlaceOf(n.schedule)?.value, 'riverton:drowned_rat/common_room', 'the entries do name a work place');
    const who = scene.identityRole(known(n));
    assert.deepEqual(who, { role: 'the woman at the bar', the: false });
    assert.notEqual(who.role, MASTER.picks[key], 'a visible change from master, pinned');
    // Control: a plain unknownAs with the same work place still gets the suffix.
    assert.equal(scene.identityRole(known(remembered(pick, { unknownAs: 'the porter' }))).role, 'the porter of the Drowned Rat');
});

test('R7 scope vs master: the anchors for a room job and an area job are master\'s, from the entries alone', () => {
    const env = scene.npcEnv(c.chat, null);
    for (const jk of ['room', 'area']) {
        const n = remembered(pickOf('day shift', jk, 'nohome'));
        assert.equal(n.job, undefined);
        assert.deepEqual([...personPlaces(n, 0, env).anchors].sort(), MASTER.anchors[jk], jk);
    }
});

test('workPlaceOf: importance first, then entry order (no most-minutes rule); a high might is its top-share option; a high off-map entry is its near text', () => {
    const BAR = 'riverton:drowned_rat/common_room', STORE = 'riverton:general_store/shop', SQ = 'riverton:streets/square';
    assert.equal(workPlaceOf([{ place: SQ, activity: 'a', from: '08:00', to: '20:00' }, { place: STORE, activity: 'b', from: '20:00', to: '21:00', importance: 'high' }]).value, STORE, 'importance beats minutes');
    assert.equal(workPlaceOf([{ place: BAR, activity: 'a', from: '08:00', to: '09:00' }, { place: STORE, activity: 'b', from: '09:00', to: '20:00' }]).value, BAR, 'same importance: entry order, not most minutes');
    assert.equal(workPlaceOf([{ place: BAR, activity: 'a', from: '08:00', to: '09:00', importance: 'low' }, { place: STORE, activity: 'b', from: '09:00', to: '10:00' }]).value, STORE);
    const area = workPlaceOf([{ might: ['riverton:streets(20)', 'riverton:smithy(80)'], activity: 'work', from: '08:00', to: '17:00', importance: 'high' }]);
    assert.deepEqual([area.kind, area.value, area.index], ['place', 'riverton:smithy', 0]);
    const off = workPlaceOf([{ activity: 'hauling', where: 'at the docks', near: 'the docks', from: '08:00', to: '17:00', importance: 'high' }]);
    assert.deepEqual([off.kind, off.value], ['offmap', 'the docks']);
    assert.equal(workPlaceOf([]), null);
});

test('stampSummary renders the kept schedule from its entries (work place, hours, count); a stored about is not read', () => {
    const entries = expandPattern(pickOf('day shift', 'room', 'nohome'));
    const names = { 'riverton:general_store/shop': "Marlow's General Store" };
    const nameOf = a => names[a] ?? a;
    const s = v2({ type: 'npc_schedule', id: 'x', schedule: entries, met: null, swipe: 0 });
    const line = stampSummary(s, 'Xan', { nameOf });
    assert.match(line, new RegExp(`works at Marlow's General Store 08:00–17:00 \\(${entries.length} entries\\)`));
    assert.equal(stampSummary({ ...s, about: 'STALE TEXT' }, 'Xan', { nameOf }), line, 'about is never shown');
    assert.equal(line, `Xan: schedule — ${scheduleLine(entries, { nameOf })}`);
});

test('a cast file with a job or a pattern key is rejected; export of a remembered person writes entries only', () => {
    for (const k of ['job', 'pattern', 'job_activity', 'home', 'favorites']) {
        const r = validateRecord({ schema: 2, id: 'x', name: 'X', identity: { gist: 'y' }, [k]: 'riverton:smithy' }, { file: 'x.json' });
        assert.equal(r.ok, false, k);
    }
    const n = remembered(pickOf('day shift', 'area', 'home'));
    const out = exportRecord(n);
    assert.deepEqual(out.schedule.map(e => e.activity), expandPattern(pickOf('day shift', 'area', 'home')).map(e => e.activity));
    for (const k of ['job', 'pattern', 'job_activity', 'home', 'favorites', 'pick']) assert.equal(k in out, false, k);
    for (const e of out.schedule) assert.equal('job' in e, false);
});
