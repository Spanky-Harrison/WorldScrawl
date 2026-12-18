import './useprompts.mjs';
import './ststub.mjs';
// P1c: the Start button's "Play as my persona" card (POST /cast/persona: the card whose id is the persona's name slugged;
// made when missing, never edited when it exists; saved worlds too) and the Cast pane's fields toward V (named after V,
// hidden with no V). Through the real route, the real footer handlers and the real panel.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { client, copytree, RIVERTON, tmpPath } from './helpers.mjs';
import { makeDoc } from './fakedom.mjs';
import { personaCardId, personaRecord } from '../../plugin/cast.mjs';
import { CAPS } from '../../plugin/shared/npc.mjs';
const castdata = await import('../../plugin/ui/castdata.mjs');
const { castPanel } = await import('../../plugin/ui/castpanel.mjs');

const temp = () => { const d = tmpPath(); copytree(RIVERTON, d); return d; };
const cardFile = (dir, id) => path.join(dir, 'cast', id + '.json');
const readCard = (dir, id) => JSON.parse(fs.readFileSync(cardFile(dir, id), 'utf8'));
const bytes = (dir, id) => fs.readFileSync(cardFile(dir, id));
const castIds = dir => fs.readdirSync(path.join(dir, 'cast')).sort();
const post = (c, json) => c.post('/cast/persona', { json });

test('persona card: "Play as my persona" writes cast/<name slug>.json (not pc): playable, name, gist = first sentence, facts = sentences; the served cast has it', () => {
    const dir = temp(), c = client(dir);
    const before = castIds(dir);
    assert.equal(fs.existsSync(cardFile(dir, 'pc')), false);
    const r = post(c, { name: "Wren O'Ash", description: '{{user}} is a wandering tinker. She hates boats! Owes the ferryman.' });
    assert.equal(r.status_code, 200, JSON.stringify(r.json()));
    const b = r.json();
    assert.equal(b.ok, true); assert.equal(b.id, 'wren-oash'); assert.equal(b.created, true); assert.equal(b.file, 'wren-oash.json');
    const f = readCard(dir, 'wren-oash');
    assert.equal(f.id, 'wren-oash'); assert.equal(f.name, "Wren O'Ash"); assert.equal(f.playable, true); assert.equal(f.schema, 2);
    assert.equal(f.identity.gist, "Wren O'Ash is a wandering tinker.");
    assert.deepEqual(f.facts, ["Wren O'Ash is a wandering tinker.", 'She hates boats!', 'Owes the ferryman.']);
    assert.deepEqual(castIds(dir), [...before, 'wren-oash.json'].sort(), 'one new card, no pc.json');
    const pc = c.get('/cast').json().npcs.find(n => n.id === 'wren-oash');
    assert.ok(pc && pc.ok !== false, 'the reloaded world serves the card');
    assert.equal(pc.name, "Wren O'Ash"); assert.equal(pc.playable, true);
});

test('persona card: an existing card with that id is never edited: a changed description or name spelling, or a re-pick, leaves the file byte for byte', () => {
    const dir = temp(), c = client(dir);
    post(c, { name: 'Wren', description: 'A tinker.' });
    const f0 = readCard(dir, 'wren');
    fs.writeFileSync(cardFile(dir, 'wren'), JSON.stringify({ ...f0, name: 'Wren the Tinker', pronouns: 'she', identity: { ...f0.identity, gist: 'hand-edited gist', role: 'tinker' }, relations: { hesk: { attitude: 'unfriendly', reason: 'unpaid tab' } } }, null, 2));
    const b0 = bytes(dir, 'wren'), t0 = fs.statSync(cardFile(dir, 'wren')).mtimeMs;
    for (const body of [{ name: 'Wren', description: 'A retired tinker. Sharp eyes.' }, { name: '  WREN ', description: '' }, { name: 'Wren' }]) {
        const r = post(c, body);
        assert.equal(r.status_code, 200, JSON.stringify(r.json()));
        assert.equal(r.json().id, 'wren'); assert.equal(r.json().created, false);
        assert.equal(r.json().record.name, 'Wren the Tinker', 'the existing record comes back as it is');
        assert.ok(bytes(dir, 'wren').equals(b0), 'the file is untouched: ' + JSON.stringify(body));
    }
    assert.equal(fs.statSync(cardFile(dir, 'wren')).mtimeMs, t0, 'not rewritten');
    assert.deepEqual(castIds(dir).filter(n => n.startsWith('wren')), ['wren.json'], 'one file, not a second card');
});

test('persona card: a different persona name makes a second, separate card; the first stays in the cast', () => {
    const dir = temp(), c = client(dir);
    post(c, { name: 'Wren', description: 'A tinker.' });
    const b0 = bytes(dir, 'wren');
    const r = post(c, { name: 'Bramble Fox', description: 'A courier.' });
    assert.equal(r.status_code, 200); assert.equal(r.json().id, 'bramble-fox'); assert.equal(r.json().created, true);
    assert.ok(bytes(dir, 'wren').equals(b0), 'the first card is untouched');
    const ids = c.get('/cast').json().npcs.map(n => n.id);
    assert.ok(ids.includes('wren') && ids.includes('bramble-fox') && ids.includes('hesk'), JSON.stringify(ids));
});

test('persona card: a card saved under another file name is found by the id inside it and left alone; a card with a bad schedule is not re-checked', () => {
    const dir = temp(), c = client(dir);
    fs.writeFileSync(path.join(dir, 'cast', 'traveller.json'), JSON.stringify({ schema: 2, id: 'wren', name: 'Wren', identity: { gist: 'x' }, schedule: [{ place: 'riverton:nowhere', activity: 'lost' }] }, null, 2));
    const b0 = fs.readFileSync(path.join(dir, 'cast', 'traveller.json'));
    const r = post(c, { name: 'Wren', description: 'Changed.' });
    assert.equal(r.status_code, 200, JSON.stringify(r.json())); assert.equal(r.json().created, false); assert.equal(r.json().file, 'traveller.json');
    assert.ok(fs.readFileSync(path.join(dir, 'cast', 'traveller.json')).equals(b0));
    assert.equal(fs.existsSync(cardFile(dir, 'wren')), false, 'no second file');
});

test('persona card: a broken file named <id>.json is never overwritten (422)', () => {
    const dir = temp(), c = client(dir);
    fs.writeFileSync(cardFile(dir, 'wren'), '{ broken');
    const r = post(c, { name: 'Wren', description: 'A tinker.' });
    assert.equal(r.status_code, 422);
    assert.equal(fs.readFileSync(cardFile(dir, 'wren'), 'utf8'), '{ broken');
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
    assert.equal(readCard(dir, 'wren').identity.gist, "the player's own character");
    assert.equal(readCard(dir, 'wren').facts, undefined);
    assert.deepEqual(c.get('/cast').json().npcs.map(n => n.id), ['wren']);
});

test('persona card: a punctuation-only description ("...") does not throw and gets the default gist, no facts', () => {
    for (const d of ['...', '?!', '!!!']) {
        const r = personaRecord({ name: 'Wren', description: d });
        assert.equal(r.identity.gist, "the player's own character", d);
        assert.equal(r.facts, undefined, d);
    }
    const dir = temp(), c = client(dir);
    const r = post(c, { name: 'Wren', description: '...' });
    assert.equal(r.status_code, 200, JSON.stringify(r.json()));
    assert.equal(readCard(dir, 'wren').identity.gist, "the player's own character");
});

test('persona record: id from the name slug, clips to the caps, spaces folded', () => {
    assert.equal(personaCardId('Wren Ash'), 'wren-ash');
    assert.equal(personaCardId("Hesk's"), 'hesks');
    assert.equal(personaCardId('!!!'), 'npc');
    assert.equal(personaCardId('User'), 'user');
    const long = 'x'.repeat(400);
    const r = personaRecord({ name: '  Wren \n Ash ', description: long + '. ' + 'y'.repeat(300) });
    assert.equal(r.id, 'wren-ash'); assert.equal(r.schema, 2); assert.equal(r.name, 'Wren Ash'); assert.equal(r.playable, true);
    assert.equal(r.identity.gist.length, CAPS.gist); assert.ok(r.identity.gist.endsWith('…'));
    assert.ok(r.facts.every(f => f.length <= CAPS.fact)); assert.equal(r.facts.length, 2);
    assert.equal(personaRecord({ name: 'A'.repeat(100) }).name.length, 80);
    const many = Array.from({ length: 40 }, (_, i) => 'Fact ' + i + '.').join(' ');
    assert.equal(personaRecord({ name: 'W', description: many }).facts.length, CAPS.facts);
    assert.equal(personaRecord({ name: 'W', description: 'no stop at the end' }).identity.gist, 'no stop at the end');
    assert.throws(() => personaRecord({}), /no name/);
});

test('P1c mutants: folded description spaces, exact-cap names and gists', () => {
    const r = personaRecord({ name: 'W', description: 'A   wandering\n tinker.  Sharp   eyes.' });
    assert.deepEqual(Object.keys(r.identity), ['gist']);
    assert.equal(r.identity.gist, 'A wandering tinker.');
    assert.deepEqual(r.facts, ['A wandering tinker.', 'Sharp eyes.']);
    const n80 = 'N'.repeat(80);
    assert.equal(personaRecord({ name: n80 }).name, n80, 'exactly the cap is not clipped');
    const g160 = 'g'.repeat(160);
    assert.equal(personaRecord({ name: 'W', description: g160 }).identity.gist, g160);
});

// ---- the footer: playAsPersona and the popup, through the real handlers.
await import('../../extension/index.js');
const footer = await import('../../extension/footer.mjs');
const stctx = () => SillyTavern.getContext();
async function withPersona(name, description, fn) {
    const c = stctx(), n0 = c.name1, p0 = c.powerUserSettings, f0 = globalThis.fetch, doc0 = globalThis.document;
    const sent = [];
    c.name1 = name; c.powerUserSettings = { ...(p0 ?? {}), persona_description: description };
    globalThis.fetch = async (url, opt = {}) => { sent.push({ url: String(url), body: opt.body ? JSON.parse(opt.body) : null }); return { ok: false, status: 500, headers: { get: () => null }, json: async () => ({ detail: 'stub' }) }; };
    try { return await fn(sent); } finally { c.name1 = n0; c.powerUserSettings = p0; globalThis.fetch = f0; globalThis.document = doc0; }
}

test('playAsPersona: a blank persona name is sent as "User", the name the popup button shows; a real name is sent as it is', async () => {
    for (const blank of ['', '   ', undefined]) {
        await withPersona(blank, 'A tinker.', async sent => {
            await footer.playAsPersona();
            const p = sent.find(s => s.url.includes('/cast/persona'));
            assert.ok(p, 'posted to /cast/persona');
            assert.equal(p.body.name, 'User'); assert.equal(p.body.description, 'A tinker.');
        });
    }
    await withPersona(' Wren ', 'x', async sent => { await footer.playAsPersona(); assert.equal(sent.find(s => s.url.includes('/cast/persona')).body.name, 'Wren'); });
});

test('askWhoToPlay: every cast character is listed (a persona card too), playable first, plus Play as my persona (User) for a blank name', async () => {
    await withPersona('', '', async () => {
        const doc = makeDoc();
        doc.removeEventListener = () => {};
        globalThis.document = doc;
        const pend = footer.askWhoToPlay();
        const box = doc.body.querySelector('.worldscrawl_who');
        assert.ok(box, 'the popup is drawn');
        assert.equal(box.querySelector('.worldscrawl_who_persona').textContent, 'Play as my persona (User)');
        const ids = [...box.querySelectorAll('.worldscrawl_who_pick')].map(b => b.dataset.id);
        const { pickable } = await import('../../extension/control.mjs');
        const { castPack } = await import('../../extension/scene.mjs');
        assert.deepEqual(ids, pickable(castPack()?.npcs ?? []).map(p => p.id), 'every pickable character');
        for (const fn of box.querySelector('.worldscrawl_who_cancel').listeners.click ?? []) fn({ type: 'click', target: null, stopPropagation() {}, preventDefault() {} });
        assert.equal(await pend, null);
    });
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
        const { q } = await newForm('wren');
        const rows = Object.fromEntries(fieldRows(q));
        assert.match(rows.disposition, /^Starts toward Wren/); assert.match(rows.reason, /^Because/); assert.match(rows.playerBond, /^Bond with Wren/);
        assert.doesNotMatch(q('.castform')[0].textContent, /toward the player|with the player|Pick who you play/i);
        assert.match(q('.castform')[0].textContent, /Toward Wren is fed while they are here/);
        const f = { id: 'x', name: 'X', gist: 'y', disposition: 'warm', reason: 'kin', playerBond: 'cousin', relations: [] };
        assert.deepEqual(castdata.recordFromForm(f).relations, { wren: { attitude: 'warm', reason: 'kin', bond: 'cousin' } });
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

// ---- P1c R2 survivors: the id cap, a <id>.json file holding another id, and a pc card in the popup.
test('persona card id: the name slug is cut to 48 characters (like every other id from a name), and a cut that ends on a dash drops it', () => {
    assert.equal(personaCardId('a'.repeat(60)), 'a'.repeat(48));
    assert.equal(personaCardId('a'.repeat(48)), 'a'.repeat(48), 'exactly 48 is kept');
    assert.equal(personaCardId('b'.repeat(47) + ' cee'), 'b'.repeat(47), 'the cut lands on the dash, which is trimmed');
    assert.equal(personaRecord({ name: 'Wren '.repeat(20) }).id.length <= 48, true);
    assert.equal(personaRecord({ name: 'c'.repeat(70) }).id, 'c'.repeat(48));
    const dir = temp(), c = client(dir);
    const r = post(c, { name: 'd'.repeat(70), description: 'A tinker.' });
    assert.equal(r.status_code, 200, JSON.stringify(r.json()));
    assert.equal(r.json().id, 'd'.repeat(48)); assert.equal(r.json().file, 'd'.repeat(48) + '.json');
});

test('persona card: a file named <id>.json that holds another id is that existing card: returned by the id inside it, created false, left alone', () => {
    const dir = temp(), c = client(dir);
    fs.writeFileSync(cardFile(dir, 'wren'), JSON.stringify({ schema: 2, id: 'traveller', name: 'The Traveller', identity: { gist: 'x' } }, null, 2));
    const b0 = bytes(dir, 'wren'), before = castIds(dir);
    const r = post(c, { name: 'Wren', description: 'Changed.' });
    assert.equal(r.status_code, 200, JSON.stringify(r.json()));
    assert.equal(r.json().created, false);
    assert.equal(r.json().file, 'wren.json');
    assert.equal(r.json().id, 'traveller', 'the id inside the file, not the name slug');
    assert.equal(r.json().record.name, 'The Traveller');
    assert.ok(bytes(dir, 'wren').equals(b0), 'untouched');
    assert.deepEqual(castIds(dir), before, 'no new file');
});

test('askWhoToPlay: a cast card with id pc is listed as an ordinary character', async () => {
    const { rememberWorlds } = await import('../../extension/clock.mjs');
    const { castPack } = await import('../../extension/scene.mjs');
    rememberWorlds({ default: 'riverton', worlds: [{ id: 'riverton', name: 'Riverton', cast: [{ ok: true, id: 'hesk', name: 'Hesk' }, { ok: true, id: 'pc', name: 'User' }] }] });
    assert.deepEqual(castPack().npcs.map(n => n.id), ['hesk', 'pc']);
    await withPersona('', '', async () => {
        const doc = makeDoc();
        doc.removeEventListener = () => {};
        globalThis.document = doc;
        const pend = footer.askWhoToPlay();
        const box = doc.body.querySelector('.worldscrawl_who');
        const ids = [...box.querySelectorAll('.worldscrawl_who_pick')].map(b => b.dataset.id);
        assert.deepEqual(ids, ['hesk', 'pc']);
        for (const fn of box.querySelector('.worldscrawl_who_cancel').listeners.click ?? []) fn({ type: 'click', target: null, stopPropagation() {}, preventDefault() {} });
        assert.equal(await pend, null);
    });
});
