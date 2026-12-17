import './useprompts.mjs';
// P1c: the Start button's "Play as my persona" card (POST /cast/persona: create or refresh cast/pc.json, saved worlds too)
// and the Cast pane's fields toward V (named after V, hidden with no V). Through the real route and the real panel.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { client, copytree, RIVERTON, tmpPath } from './helpers.mjs';
import { makeDoc } from './fakedom.mjs';
import { PERSONA_ID, personaRecord } from '../../plugin/cast.mjs';
import { CAPS } from '../../plugin/shared/npc.mjs';
const castdata = await import('../../plugin/ui/castdata.mjs');
const { castPanel } = await import('../../plugin/ui/castpanel.mjs');

const temp = () => { const d = tmpPath(); copytree(RIVERTON, d); return d; };
const pcFile = dir => path.join(dir, 'cast', 'pc.json');
const readPc = dir => JSON.parse(fs.readFileSync(pcFile(dir), 'utf8'));
const post = (c, json) => c.post('/cast/persona', { json });

test('persona card: the first "Play as my persona" writes cast/pc.json (playable, name, gist = first sentence, facts = sentences) and the served cast has it', () => {
    const dir = temp(), c = client(dir);
    assert.equal(fs.existsSync(pcFile(dir)), false);
    const r = post(c, { name: 'Wren', description: '{{user}} is a wandering tinker. She hates boats! Owes the ferryman.' });
    assert.equal(r.status_code, 200, JSON.stringify(r.json()));
    const b = r.json();
    assert.equal(b.ok, true); assert.equal(b.id, 'pc'); assert.equal(b.created, true); assert.equal(b.file, 'pc.json');
    const f = readPc(dir);
    assert.equal(f.id, 'pc'); assert.equal(f.name, 'Wren'); assert.equal(f.playable, true); assert.equal(f.schema, 2);
    assert.equal(f.identity.gist, 'Wren is a wandering tinker.');
    assert.deepEqual(f.facts, ['Wren is a wandering tinker.', 'She hates boats!', 'Owes the ferryman.']);
    const pc = c.get('/cast').json().npcs.find(n => n.id === 'pc');
    assert.ok(pc && pc.ok !== false, 'the reloaded world serves the card');
    assert.equal(pc.name, 'Wren'); assert.equal(pc.playable, true);
});

test('persona card: an existing pc card is reused; name, gist and facts refreshed, everything else kept; an empty description keeps the old gist and facts', () => {
    const dir = temp(), c = client(dir);
    post(c, { name: 'Wren', description: 'A tinker.' });
    const f0 = readPc(dir);
    fs.writeFileSync(pcFile(dir), JSON.stringify({ ...f0, pronouns: 'she', identity: { ...f0.identity, role: 'tinker' }, relations: { hesk: { attitude: 'unfriendly', reason: 'unpaid tab' } } }, null, 2));
    const r = post(c, { name: 'Wren Ashdown', description: 'A retired tinker. Sharp eyes.' });
    assert.equal(r.status_code, 200); assert.equal(r.json().created, false);
    const f1 = readPc(dir);
    assert.equal(f1.name, 'Wren Ashdown'); assert.equal(f1.identity.gist, 'A retired tinker.'); assert.equal(f1.identity.role, 'tinker');
    assert.deepEqual(f1.facts, ['A retired tinker.', 'Sharp eyes.']);
    assert.equal(f1.pronouns, 'she'); assert.deepEqual(f1.relations, { hesk: { attitude: 'unfriendly', reason: 'unpaid tab' } });
    assert.deepEqual(fs.readdirSync(path.join(dir, 'cast')).filter(n => n.startsWith('pc')), ['pc.json'], 'one file, not a second card');
    const r2 = post(c, { name: 'Wren', description: '   ' });
    assert.equal(r2.status_code, 200);
    const f2 = readPc(dir);
    assert.equal(f2.name, 'Wren'); assert.equal(f2.identity.gist, 'A retired tinker.'); assert.deepEqual(f2.facts, ['A retired tinker.', 'Sharp eyes.']);
});

test('persona card: a saved world with no cast folder gets one; no description reads as "the player\'s own character"; no name is refused', () => {
    const dir = temp();
    fs.rmSync(path.join(dir, 'cast'), { recursive: true });
    const c = client(dir);
    assert.equal(post(c, { name: '', description: 'x' }).status_code, 422);
    assert.equal(post(c, { name: '   ' }).status_code, 422);
    assert.equal(fs.existsSync(path.join(dir, 'cast')), false, 'a refused card writes nothing');
    const r = post(c, { name: 'Wren' });
    assert.equal(r.status_code, 200, JSON.stringify(r.json()));
    assert.equal(readPc(dir).identity.gist, "the player's own character");
    assert.equal(readPc(dir).facts, undefined);
    assert.deepEqual(c.get('/cast').json().npcs.map(n => n.id), ['pc']);
});

test('personaRecord: clips to the caps, spaces folded, id and schema forced, old non-object identity replaced', () => {
    const long = 'x'.repeat(400);
    const r = personaRecord({ id: 'other', schema: 1, identity: 'bad', stats: { hp: 3 } }, { name: '  Wren \n Ash ', description: long + '. ' + 'y'.repeat(300) });
    assert.equal(PERSONA_ID, 'pc');
    assert.equal(r.id, 'pc'); assert.equal(r.schema, 2); assert.equal(r.name, 'Wren Ash'); assert.deepEqual(r.stats, { hp: 3 });
    assert.equal(r.identity.gist.length, CAPS.gist); assert.ok(r.identity.gist.endsWith('…'));
    assert.ok(r.facts.every(f => f.length <= CAPS.fact)); assert.equal(r.facts.length, 2);
    assert.equal(personaRecord(null, { name: 'A'.repeat(100) }).name.length, 80);
    const many = Array.from({ length: 40 }, (_, i) => 'Fact ' + i + '.').join(' ');
    assert.equal(personaRecord(null, { name: 'W', description: many }).facts.length, CAPS.facts);
    assert.equal(personaRecord(null, { name: 'W', description: 'no stop at the end' }).identity.gist, 'no stop at the end');
    assert.throws(() => personaRecord(null, {}), /no name/);
});

// ---- the Cast pane: the fields toward V.
function panel(dir) {
    const doc = makeDoc();
    const server = client(dir);
    const p = castPanel(doc, { load: async () => server.get('/cast').json(), outline: async () => null, play: () => null, placeName: a => a, save: async () => ({}) });
    return { p, q: sel => p.el.querySelectorAll(sel) };
}
const fieldRows = q => q('.castform .cf-row').map(r => [r.getAttribute('data-field'), r.querySelector('.pf-label')?.textContent ?? '']);
async function newForm(self) {
    const dir = temp(), c = client(dir);
    post(c, { name: 'Wren', description: 'A tinker.' });
    castdata.setSelf(self);
    const { p, q } = panel(dir);
    await p.refresh();
    q('.cast-new')[0].click();
    return { p, q };
}

test('Cast pane: with no V (no chat, or no pick) the three fields toward V are not shown, and the section says to pick who you play', async () => {
    try {
        const { q } = await newForm(null);
        const keys = fieldRows(q).map(([k]) => k);
        assert.ok(keys.includes('relations') || q('.castform')[0].textContent.includes('Others'), 'the form is there');
        for (const k of ['disposition', 'reason', 'playerBond']) assert.equal(keys.includes(k), false, k + ' hidden');
        assert.match(q('.castform')[0].textContent, /Pick who you play in a chat/);
        assert.doesNotMatch(q('.castform')[0].textContent, /toward the player|with the player/i);
    } finally { castdata.setSelf('pc'); }
});

test('Cast pane: with V the fields are named after V ("Starts toward Wren", "Because", "Bond with Wren") and save into relations[V]', async () => {
    try {
        const { q } = await newForm('pc');
        const rows = Object.fromEntries(fieldRows(q));
        assert.match(rows.disposition, /^Starts toward Wren/); assert.match(rows.reason, /^Because/); assert.match(rows.playerBond, /^Bond with Wren/);
        assert.doesNotMatch(q('.castform')[0].textContent, /toward the player|with the player|Pick who you play/i);
        assert.match(q('.castform')[0].textContent, /Toward Wren is fed while they are here/);
        const f = { id: 'x', name: 'X', gist: 'y', disposition: 'warm', reason: 'kin', playerBond: 'cousin', relations: [] };
        assert.deepEqual(castdata.recordFromForm(f).relations, { pc: { attitude: 'warm', reason: 'kin', bond: 'cousin' } });
    } finally { castdata.setSelf('pc'); }
});

test('selfFieldLabels: null with no V; chat mode reads "Toward"; an uncarded V falls back to its id', () => {
    try {
        castdata.setSelf(null);
        assert.equal(castdata.selfFieldLabels(false, () => 'Wren'), null);
        assert.equal(castdata.selfFieldLabels(true, () => 'Wren'), null);
        castdata.setSelf('pc');
        assert.deepEqual(castdata.selfFieldLabels(true, () => 'Wren'), { name: 'Wren', disposition: 'Toward Wren', reason: 'Because', bond: 'Bond with Wren' });
        assert.deepEqual(castdata.selfFieldLabels(false, () => ' '), { name: 'pc', disposition: 'Starts toward pc', reason: 'Because', bond: 'Bond with pc' });
        assert.equal(castdata.selfFieldLabels(false, undefined).name, 'pc');
    } finally { castdata.setSelf('pc'); }
});

test('P1c mutants: identity, blank gist, folded description spaces, exact-cap names, and the route checks old schedule places', () => {
    const r = personaRecord({ identity: 'bad' }, { name: 'W', description: 'A   wandering\n tinker.  Sharp   eyes.' });
    assert.deepEqual(Object.keys(r.identity), ['gist'], 'a non-object identity is replaced, not spread');
    assert.equal(r.identity.gist, 'A wandering tinker.');
    assert.deepEqual(r.facts, ['A wandering tinker.', 'Sharp eyes.']);
    assert.equal(personaRecord({ identity: { gist: '   ' } }, { name: 'W' }).identity.gist, "the player's own character", 'a blank old gist gets the default');
    const n80 = 'N'.repeat(80);
    assert.equal(personaRecord(null, { name: n80 }).name, n80, 'exactly the cap is not clipped');
    const g160 = 'g'.repeat(160);
    assert.equal(personaRecord(null, { name: 'W', description: g160 }).identity.gist, g160);
    const dir = temp(), c = client(dir);
    post(c, { name: 'Wren', description: 'A tinker.' });
    const bad = { ...readPc(dir), schedule: [{ place: 'riverton:nowhere', activity: 'lost' }] };
    fs.writeFileSync(pcFile(dir), JSON.stringify(bad, null, 2));
    assert.equal(post(c, { name: 'Wren Ash', description: 'A tinker.' }).status_code, 422, 'the old file\'s schedule places are checked like any cast save');
    assert.equal(readPc(dir).name, 'Wren', 'a refused refresh leaves the file as it was');
});

