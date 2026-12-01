import './useprompts.mjs';
// LD-7 M1: the v2 cast file. v1 and unversioned files are rejected with an error naming the file and the fix (through
// loadCast and POST /cast/save); a one-line person is valid; every cap holds; patterns never enter a file; stats and image are ignored.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { validateRecord } from '../../plugin/npc.mjs';
import { loadCast } from '../../plugin/cast.mjs';
import { CAPS, exportRecord } from '../../plugin/shared/npc.mjs';
import { npcSlices, npcTiers, presentAt } from '../../extension/npc.mjs';
import { client, copytree, RIVERTON, tmpPath } from './helpers.mjs';
import { HESK_FILE, hesk } from './fixtures/hesk.v2.mjs';

const BAR = 'riverton:drowned_rat/common_room';
const temp = () => { const d = tmpPath(); copytree(RIVERTON, d); return d; };
const V1 = { id: 'old', name: 'Old', line: 'stern', manner: 'Brisk.', appearance: { summary: 'tall', body: 'tall' }, history: 'x' };
const check = (raw, opts = {}) => validateRecord(raw, { file: `${raw?.id ?? 'p'}.json`, ...opts });
const errs = r => (r.problems ?? []).join(' | ');

test('v1 and unversioned files are rejected with one error naming the file and the fix', () => {
    for (const [raw, said] of [[V1, /no "schema"/], [{ ...V1, schema: 1 }, /"schema": 1/], [{ ...HESK_FILE, schema: undefined }, /no "schema"/], [{ ...HESK_FILE, schema: '2' }, /"schema": "2"/]]) {
        const r = check(raw);
        assert.equal(r.ok, false);
        assert.match(errs(r), new RegExp(`^${raw.id}\\.json: not a v2 cast file`));
        assert.match(errs(r), said);
        assert.match(errs(r), /re-create it in the editor, or hand-edit it to v2/);
    }
    const dir = temp();
    fs.writeFileSync(path.join(dir, 'cast', 'old.json'), JSON.stringify(V1));
    const cast = loadCast(dir, null);
    const old = cast.npcs.find(n => n.id === 'old' || n.file === 'old.json');
    assert.ok(old, 'the rejected file is listed (broken) so the editor can show why');
    assert.equal(old.ok, false);
    assert.match(errs(old), /old\.json: not a v2 cast file/);
    assert.equal(cast.npcs.find(n => n.id === 'hesk').ok, true, 'a v1 file next door does not stop the v2 ones');
    const c = client(dir);
    const saved = c.post('/cast/save', { json: { npc: { ...V1, id: 'older' } } });
    assert.equal(saved.status_code, 422);
    assert.match(JSON.stringify(saved.json()), /not a v2 cast file/);
    assert.equal(fs.existsSync(path.join(dir, 'cast', 'older.json')), false);
});

test('v1 keys in a v2 file name their v2 home; a missing identity.gist is an error', () => {
    for (const [k, home] of [['line', 'identity.gist'], ['voice', 'personality.speech'], ['history', 'facts'], ['disposition', 'relations'], ['memory', 'historical'], ['deep', 'secrets']]) {
        const r = check({ ...HESK_FILE, [k]: k === 'deep' || k === 'disposition' ? {} : k === 'memory' ? [] : 'x' });
        assert.equal(r.ok, false, k);
        assert.match(errs(r), new RegExp(`"${k}" is a v1 key; v2 writes ${home.replace('.', '\\.')}`), k);
    }
    assert.match(errs(check({ ...HESK_FILE, appearance: { summary: 'x' } })), /appearance\.summary" is a v1 key/);
    assert.match(errs(check({ ...HESK_FILE, personality: { summary: 'x' } })), /personality\.summary" is a v1 key/);
    const nogist = check({ schema: 2, id: 'x', name: 'X', identity: { role: 'smith' } });
    assert.equal(nogist.ok, false);
    assert.match(errs(nogist), /"identity\.gist" is required/);
    assert.equal(check({ schema: 2, id: 'x', name: 'X' }).ok, false);
});

test('a one-line person is valid (Old Tom), and the shipped Hesk loads clean', () => {
    const tom = check({ schema: 2, id: 'old-tom', name: 'Old Tom', identity: { gist: 'a stooped turnip farmer' } });
    assert.equal(tom.ok, true, errs(tom));
    assert.deepEqual(tom.warnings ?? [], []);
    assert.equal(tom.gist, 'a stooped turnip farmer');
    const h = check(HESK_FILE, { places: new Set([BAR, 'riverton:drowned_rat/upstairs', 'riverton:drowned_rat/cellar', 'riverton:streets/square']) });
    assert.equal(h.ok, true, errs(h));
    assert.equal(h.role, 'landlady of the Drowned Rat');
    assert.equal(h.pronouns, 'she');
});

test('patterns are engine-only: job, pattern, job_activity, home or favorites in a file is an error', () => {
    for (const k of ['job', 'pattern', 'job_activity', 'home', 'favorites']) {
        const r = check({ ...HESK_FILE, [k]: 'x' });
        assert.equal(r.ok, false, k);
        assert.match(errs(r), new RegExp(`"${k}" is not a cast file key`), k);
    }
    const inEntry = check({ schema: 2, id: 'x', name: 'X', identity: { gist: 'y' }, schedule: [{ place: BAR, activity: 'working', from: '08:00', to: '17:00', job: BAR }] }, { places: new Set([BAR]) });
    assert.equal(inEntry.ok, false, 'a job key inside a schedule entry too');
    assert.match(errs(inEntry), /job/);
    const c = client(temp());
    assert.equal(c.post('/cast/save', { json: { npc: { schema: 2, id: 'smith', name: 'Smith', identity: { gist: 'y' }, job: BAR } } }).status_code, 422);
});

test('every cap holds: text caps, list caps, core facts', () => {
    const over = n => 'x'.repeat(n + 1);
    const at = n => 'x'.repeat(n);
    const cases = [
        ['pronouns', { pronouns: over(CAPS.pronouns) }, { pronouns: at(CAPS.pronouns) }],
        ['kind', { kind: over(CAPS.kind) }, { kind: at(CAPS.kind) }],
        ['identity.role', { identity: { gist: 'g', role: over(CAPS.role) } }, { identity: { gist: 'g', role: at(CAPS.role) } }],
        ['identity.gist', { identity: { gist: over(CAPS.gist) } }, { identity: { gist: at(CAPS.gist) } }],
        ['appearance.gist', { appearance: { gist: over(CAPS.looks) } }, { appearance: { gist: at(CAPS.looks) } }],
        ['appearance.notes', { appearance: { notes: over(CAPS.notes) } }, { appearance: { notes: at(CAPS.notes) } }],
        ['appearance.age', { appearance: { age: over(CAPS.age) } }, { appearance: { age: at(CAPS.age) } }],
        ['appearance.build_detail', { appearance: { build_detail: over(CAPS.build_detail) } }, { appearance: { build_detail: at(CAPS.build_detail) } }],
        ['appearance.gait', { appearance: { gait: over(CAPS.gait) } }, { appearance: { gait: at(CAPS.gait) } }],
        ['appearance.height', { appearance: { height: CAPS.height + 1 } }, { appearance: { height: CAPS.height } }],
        ['appearance.features', { appearance: { features: Object.fromEntries(Array.from({ length: CAPS.features + 1 }, (_, i) => [`f${i}`, 'x'])) } }, { appearance: { features: Object.fromEntries(Array.from({ length: CAPS.features }, (_, i) => [`f${i}`, 'x'])) } }],
        ['appearance.features.hair', { appearance: { features: { hair: over(CAPS.feature) } } }, { appearance: { features: { hair: at(CAPS.feature) } } }],
        ['appearance.marks', { appearance: { marks: Array.from({ length: CAPS.marks + 1 }, () => ({ text: 'x' })) } }, { appearance: { marks: Array.from({ length: CAPS.marks }, () => ({ text: 'x' })) } }],
        ['appearance.marks text', { appearance: { marks: [{ text: over(CAPS.mark) }] } }, { appearance: { marks: [{ text: at(CAPS.mark) }] } }],
        ['appearance.gistFrom', { appearance: { gistFrom: Array.from({ length: CAPS.gistFrom + 1 }, (_, i) => `k${i}`) } }, { appearance: { gistFrom: Array.from({ length: CAPS.gistFrom }, (_, i) => `k${i}`) } }],
        ['outfit.worn', { outfit: { worn: Array.from({ length: CAPS.worn + 1 }, () => ({ garment: 'apron' })) } }, { outfit: { worn: Array.from({ length: CAPS.worn }, () => ({ garment: 'apron' })) } }],
        ['outfit.carried', { outfit: { carried: Array.from({ length: CAPS.carried + 1 }, () => ({ text: 'x' })) } }, { outfit: { carried: Array.from({ length: CAPS.carried }, () => ({ text: 'x' })) } }],
        ['outfit item text', { outfit: { worn: [{ text: over(CAPS.item) }] } }, { outfit: { worn: [{ text: at(CAPS.item) }] } }],
        ['outfit.note', { outfit: { note: over(CAPS.outfitNote) } }, { outfit: { note: at(CAPS.outfitNote) } }],
        ['personality.manner', { personality: { manner: over(CAPS.manner) } }, { personality: { manner: at(CAPS.manner) } }],
        ['personality.speech', { personality: { speech: over(CAPS.speech) } }, { personality: { speech: at(CAPS.speech) } }],
        ['personality.says', { personality: { says: over(CAPS.says) } }, { personality: { says: at(CAPS.says) } }],
        ['personality.wants', { personality: { wants: over(CAPS.wants) } }, { personality: { wants: at(CAPS.wants) } }],
        ['relations', { relations: Object.fromEntries(Array.from({ length: CAPS.relations + 1 }, (_, i) => [`p${i}`, { bond: 'x' }])) }, { relations: Object.fromEntries(Array.from({ length: CAPS.relations }, (_, i) => [`p${i}`, { bond: 'x' }])) }],
        ['relations bond', { relations: { player: { bond: over(CAPS.relText) } } }, { relations: { player: { bond: at(CAPS.relText) } } }],
        ['secrets', { secrets: Array.from({ length: CAPS.secrets + 1 }, (_, i) => ({ text: `s${i}` })) }, { secrets: Array.from({ length: CAPS.secrets }, (_, i) => ({ text: `s${i}` })) }],
        ['secret text', { secrets: [{ text: over(CAPS.secret) }] }, { secrets: [{ text: at(CAPS.secret) }] }],
        ['facts', { facts: Array.from({ length: CAPS.facts + 1 }, (_, i) => `f${i}`) }, { facts: Array.from({ length: CAPS.facts }, (_, i) => `f${i}`) }],
        ['fact text', { facts: [over(CAPS.fact)] }, { facts: [at(CAPS.fact)] }],
        ['core facts', { facts: [{ text: 'x'.repeat(150), core: true }, { text: 'y'.repeat(150), core: true }] }, { facts: [{ text: 'x'.repeat(CAPS.coreFacts), core: true }] }],
        ['unconfirmed', { unconfirmed: Array.from({ length: CAPS.unconfirmed + 1 }, (_, i) => `facts[${i}]`) }, { unconfirmed: Array.from({ length: CAPS.unconfirmed }, (_, i) => `facts[${i}]`) }],
        ['aliases', { aliases: Array.from({ length: CAPS.aliases + 1 }, (_, i) => `a${i}`) }, { aliases: Array.from({ length: CAPS.aliases }, (_, i) => `a${i}`) }],
    ];
    const base = { schema: 2, id: 'x', name: 'X', identity: { gist: 'g' } };
    for (const [label, bad, good] of cases) {
        assert.equal(check({ ...base, ...bad }).ok, false, `${label}: over the cap`);
        const ok = check({ ...base, ...good });
        assert.equal(ok.ok, true, `${label}: at the cap: ${errs(ok)}`);
    }
    assert.equal(check({ ...base, appearance: { size: 'enormous' } }).ok, false, 'size is a D&D size category');
    assert.equal(check({ ...base, appearance: { build: 'chonky' } }).ok, false);
    assert.equal(check({ ...base, relations: { player: { attitude: 'besotted' } } }).ok, false);
});

test('stats and image are ignored silently: no error, no warning, never fed, kept on the round trip', () => {
    const raw = hesk({ stats: { str: 14, hp: '2d8' }, image: 'portraits/hesk.png' });
    const r = check(raw);
    assert.equal(r.ok, true, errs(r));
    assert.deepEqual(r.warnings ?? [], []);
    assert.deepEqual(r.stats, { str: 14, hp: '2d8' });
    const out = exportRecord(r);
    assert.deepEqual(out.stats, raw.stats);
    assert.equal(out.image, raw.image);
    const odd = check({ schema: 2, id: 'x', name: 'X', identity: { gist: 'g' }, stats: 'anything at all', image: 42 });
    assert.equal(odd.ok, true, 'any shape: no mechanic reads them');
    const places = new Set([BAR]);
    const fed = validateRecord({ ...raw, schedule: [{ place: BAR, activity: 'pouring drinks' }] }, { file: 'hesk.json', places });
    const env = { exists: a => places.has(a), relocate: {}, names: a => a, playerAt: () => BAR, clock: () => ({ day: 1, hour: 18, minute: 0, minutes: 1080, elapsed: 0 }) };
    const present = presentAt([{ mes: 'I look at Hesk.', is_user: true, extra: {} }], 0, [fed], env);
    const focus = { id: 'hesk', depth: 'focused' };
    const tiers = npcTiers(present, focus, { said: 'I look at Hesk.', asked: ['Hesk'] });
    const slices = JSON.stringify(npcSlices(present, focus, { tiers }));
    assert.match(slices, /Hesk|landlady/);
    assert.doesNotMatch(slices, /2d8|portraits|"str"/, 'never fed, at any tier');
});
