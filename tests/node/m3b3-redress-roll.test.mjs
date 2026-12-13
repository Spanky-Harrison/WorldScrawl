// LD-7 M3b slice 3: Roll outfit in the cast file forms (POST /catalog/roll through the real server), New garment asks
// before dropping unsaved edits (Garment wizard), and redressing off-screen on a new day or a new schedule entry (npc_redress).
import './ststub.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { castPanel } from '../../plugin/ui/castpanel.mjs';
import { garmentWizard } from '../../plugin/ui/garmentwizard.mjs';
import { rolledRows, rollBody, rollLine, rollError } from '../../plugin/ui/wornrows.mjs';
import { validateRecord } from '../../plugin/npc.mjs';
import { NPC_KEY, framesOf, redressDue, presentAt, stampSummary } from '../../extension/npc.mjs';
import { isSceneOutfit, redressCutOf, redressed } from '../../extension/replay.mjs';
import { personExpiriesBetween } from '../../extension/npcexpiry.mjs';
import { activeEffects } from '../../extension/owners.mjs';
import { RIVERTON, ROOT, client, clientDir, copytree, tmpPath } from './helpers.mjs';
import { makeDoc } from './fakedom.mjs';

const flush = (ms = 20) => new Promise(r => setTimeout(r, ms));

// ---- Garment wizard: New garment goes through the unsaved-edits question (Slice 2 R1 nit)
test('Garment wizard: New garment with unsaved edits asks; Stay keeps the draft, Discard opens a blank one', async () => {
    const d = path.join(tmpPath(), 'w'); copytree(ROOT, d);
    const c = client(d);
    const post = (p, b) => { const r = c.post(p, { json: b }); const j = r.json(); if (r.status_code >= 400) { const e = new Error(j?.detail?.error ?? 'refused'); e.detail = j.detail; throw e; } return j; };
    const io = { answers: [], asked: null, load: async () => c.get('/catalog').json(), check: async b => post('/catalog/check', b), save: async b => post('/catalog/save', b), del: async b => post('/catalog/delete', b),
        choose: async (m, bs) => { io.asked = m; return io.answers.shift() ?? bs[0]; }, changed: () => {} };
    const doc = makeDoc([]); const body = doc.createElement('div'); doc.body.append(body);
    const w = garmentWizard(doc, body, io); await w.ready;
    // no edits: New garment opens at once, nothing asked
    body.querySelector('.gw-new').click(); await flush();
    assert.equal(io.asked, null);
    const name = body.querySelector('.gw-name'); name.value = 'sun hat'; name.dispatchEvent({ type: 'input' });
    assert.equal(w.draft().name, 'sun hat');
    io.answers.push('Stay');
    body.querySelector('.gw-new').click(); await flush();
    assert.equal(io.asked, 'Discard unsaved garment edits?');
    assert.equal(w.draft().name, 'sun hat', 'Stay keeps the edits');
    io.asked = null; io.answers.push('Discard');
    body.querySelector('.gw-new').click(); await flush();
    assert.equal(io.asked, 'Discard unsaved garment edits?');
    assert.equal(w.draft().name, '', 'Discard opens a blank garment');
    assert.equal(body.querySelector('.gw-name').value, '');
});

// ---- Roll outfit: pure helpers
test('Roll outfit helpers: request body, rows from a rolled worn list, the lines', () => {
    assert.deepEqual(rollBody({ npc: ' hesk ', rerolls: 2.7, kind: 'human', tags: 'class:noble, climate:cold  ' }), { npc: 'hesk', rerolls: 2, kind: 'human', tags: ['class:noble', 'climate:cold'] });
    assert.deepEqual(rollBody({}), { rerolls: 0 });
    assert.deepEqual(rollBody({ rerolls: -3 }), { rerolls: 0 });
    const rows = rolledRows([{ id: 'chemise', garment: 'chemise', color: 'white', layer: 'skin' }, null, 'x']);
    assert.deepEqual(rows, [{ garment: 'chemise', text: '', color: 'white', material: '', note: '', where: '', rest: { id: 'chemise', layer: 'skin' }, order: ['id', 'garment', 'color', 'layer'] }]);
    assert.deepEqual(rolledRows(null), []);
    assert.equal(rollLine({ worn: [{}, {}], style: 'default', palette: 'earth', uncovered: [] }), 'Rolled 2 items (style default, palette earth). Not saved: edit the pieces, Roll again, or Cancel.');
    assert.equal(rollLine({ worn: [{}], uncovered: ['feet'] }), 'Rolled 1 item. Still bare where the style wants cover: feet. Not saved: edit the pieces, Roll again, or Cancel.');
    assert.match(rollLine({ worn: [] }), /found nothing.*unchanged/);
    assert.equal(rollError({ detail: { problems: ['no style preset "x"'] } }), 'Roll failed: no style preset "x". The worn items are unchanged.');
    assert.equal(rollError(new Error('map server answered 500')), 'Roll failed: map server answered 500. The worn items are unchanged.');
    assert.equal(rollError(null), 'Roll failed: no answer. The worn items are unchanged.');
});

// ---- Roll outfit in the cast file form, through the real server
const world = () => { const d = tmpPath(); copytree(path.dirname(RIVERTON), d); return { dir: path.join(d, 'riverton'), server: clientDir(d) }; };
async function panelFor({ server }, { roll = null, mode = '.cast-saveas' } = {}) {
    const doc = makeDoc();
    const saved = [], rolls = [];
    const panel = castPanel(doc, {
        load: async () => server.get('/cast?world=riverton').json(), outline: async () => null, play: () => null, placeName: a => a,
        save: async npc => { saved.push(npc); const res = server.post('/cast/save?world=riverton', { json: { npc } }); if (res.status_code >= 400) throw new Error(JSON.stringify(res.json())); return res.json(); },
        roll: roll ?? (async b => { rolls.push(b); const r = server.post('/catalog/roll?world=riverton', { json: b }); const j = r.json(); if (r.status_code >= 400) { const e = new Error('refused'); e.detail = j.detail; throw e; } return j; }),
    });
    await panel.refresh();
    panel.selectId('hesk', 'resolved'); panel.el.querySelectorAll(mode)[0].click();
    return { panel, saved, rolls, doc };
}
const garments = panel => panel.el.querySelectorAll('.cf-worn-garment').map(s => s.value).sort();

test('Roll outfit: fills the worn rows from POST /catalog/roll, saves nothing, Roll again rerolls; the save writes the roll', async () => {
    const w = world();
    const { panel, saved, rolls } = await panelFor(w);
    const btn = panel.el.querySelector('.cf-roll');
    assert.equal(btn.textContent, 'Roll outfit');
    const before = garments(panel);
    btn.click(); await flush(40);
    assert.deepEqual(rolls[0], { npc: 'hesk-2', rerolls: 0, kind: 'human' }, 'the form\'s own id seeds it (Save as new: the new id)');
    const direct = w.server.post('/catalog/roll?world=riverton', { json: rolls[0] }).json();
    assert.ok(direct.worn.length > 0);
    assert.deepEqual(garments(panel), direct.worn.map(x => x.garment).sort(), 'the rows are the rolled outfit');
    assert.notDeepEqual(garments(panel), before);
    assert.match(panel.el.querySelector('.cf-roll-msg').textContent, /^Rolled \d+ items? .*Not saved/);
    assert.equal(saved.length, 0, 'nothing saved');
    assert.equal(panel.el.querySelector('.cf-roll').textContent, 'Roll again');
    // tags ride along; the second click is reroll 1
    const tags = panel.el.querySelector('.cf-roll-tags'); tags.value = 'climate:cold';
    panel.el.querySelector('.cf-roll').click(); await flush(40);
    assert.deepEqual(rolls[1], { npc: 'hesk-2', rerolls: 1, kind: 'human', tags: ['climate:cold'] });
    const again = w.server.post('/catalog/roll?world=riverton', { json: rolls[1] }).json();
    assert.deepEqual(garments(panel), again.worn.map(x => x.garment).sort());
    // save: the worn items written are the rolled ones
    panel.el.querySelectorAll('.cast-save')[0].click(); panel.el.querySelectorAll('.cast-confirm')[0].click(); await flush(40);
    assert.equal(saved.length, 1);
    assert.deepEqual(saved[0].outfit.worn.map(x => x.garment).sort(), again.worn.map(x => x.garment).sort());
});

test('Roll outfit: a refused roll and an empty roll leave the rows as they were', async () => {
    const w = world();
    let next = 'refuse';
    const roll = async () => { if (next === 'refuse') { const e = new Error('refused'); e.detail = { problems: ['no style preset "x"'] }; throw e; } return { worn: [], style: 'default' }; };
    const { panel, saved } = await panelFor(w, { roll });
    const before = garments(panel);
    panel.el.querySelector('.cf-roll').click(); await flush();
    assert.equal(panel.el.querySelector('.cf-roll-msg').textContent, 'Roll failed: no style preset "x". The worn items are unchanged.');
    assert.deepEqual(garments(panel), before);
    assert.equal(panel.el.querySelector('.cf-roll').disabled, false);
    next = 'empty';
    panel.el.querySelector('.cf-roll').click(); await flush();
    assert.match(panel.el.querySelector('.cf-roll-msg').textContent, /found nothing/);
    assert.deepEqual(garments(panel), before);
    assert.equal(panel.el.querySelector('.cf-roll').textContent, 'Roll outfit', 'an empty roll is not counted');
    assert.equal(saved.length, 0);
});

test('Roll outfit is not offered in a chat Edit outfit form (worn items cannot be stamped in a chat yet)', async () => {
    const src = fs.readFileSync(new URL('../../plugin/ui/castpanel.mjs', import.meta.url), 'utf8');
    assert.match(src, /!chatMode && io\.roll \? rollRow\(\) : null/);
    const app = fs.readFileSync(new URL('../../plugin/ui/app.js', import.meta.url), 'utf8');
    assert.match(app, /roll: body => postJson\(\x60\$\{API\}\/catalog\/roll\$\{worldQ\(\)\}\x60, body\)/);
});

// ---- Redressing off-screen
const BAR = 'riverton:drowned_rat/common_room';
const UP = 'riverton:drowned_rat/upstairs';
const FORGE = 'riverton:smithy/forge';
const places = new Set([BAR, UP, FORGE]);
const hesk = () => validateRecord({
    schema: 2, id: 'hesk', name: 'Hesk', identity: { gist: 'The landlady.' },
    outfit: { worn: [{ id: 'dress', garment: 'peasant_dress' }], note: 'plain wool' },
    schedule: [{ place: BAR, activity: 'pouring drinks', from: '16:00', to: '02:00' }, { place: UP, activity: 'asleep' }],
}, { file: 'hesk.json', places });
const at = (day, hour, minute = 0) => ({ day, hour, minute, minutes: hour * 60 + minute, elapsed: day * 86400 + hour * 3600 + minute * 60 });
let ownerN = 0;
const owner = (op, target, start, extra = {}) => ({ type: 'npc_appearance', v: 2, id: 'hesk', owner: 'o' + (++ownerN), identity: { npc: 'hesk', owner: 'o' + ownerN, message: 'm' }, start, lasts: null, off: false, source: 'tracker',
    committed: { kind: 'appearance', op, target, text: extra.text ?? '' }, ...extra });
const redress = (why = 'day', extra = {}) => ({ type: 'npc_redress', id: 'hesk', why, v: 2, ...extra });
/** A chat from [{clock, place, stamps}] rows; env reads them by message. */
function chatOf(rows) {
    const chat = rows.map(r => ({ mes: 'x', is_user: true, extra: { [NPC_KEY]: r.stamps ?? [] } }));
    const env = { exists: a => places.has(a), relocate: {}, names: a => a, playerAt: i => rows[Math.min(i, rows.length - 1)].place, clock: i => rows[Math.min(i, rows.length - 1)].clock, pin: false };
    return { chat, env };
}
const worn = (chat, i) => framesOf(chat, i, [hesk()], null)[i].get('hesk').worn.map(x => x.id);
const off = (start, extra) => owner('remove', 'outfit.worn.dress', start, extra);

test('redress: away on a new day she is dressed again; with the player she is not, however late it gets', () => {
    const { chat, env } = chatOf([
        { clock: at(1, 20), place: BAR },
        { clock: at(1, 20, 30), place: BAR, stamps: [off(at(1, 20, 30).elapsed)] },
        { clock: at(1, 23, 50), place: BAR },
        { clock: at(2, 0, 30), place: BAR }, // midnight passed while she is right there
    ]);
    assert.deepEqual(worn(chat, 1), []);
    assert.deepEqual(redressDue(chat, 3, [hesk()], env), [], 'in the scene: never redressed');
    assert.ok(presentAt(chat, 3, [hesk()], env).some(p => p.id === 'hesk'));
    // the player leaves for the forge the same night: same day as the last time seen, same schedule entry
    const b = chatOf([...[0, 1, 2, 3].map(i => ({ clock: env.clock(i), place: env.playerAt(i), stamps: chat[i].extra[NPC_KEY] })), { clock: at(2, 1), place: FORGE }]);
    assert.deepEqual(redressDue(b.chat, 4, [hesk()], b.env), [], 'last seen on day 2 at 00:30, still her shift');
    // next morning at the forge: her entry changed (asleep upstairs) -> shift
    const c = chatOf([...[0, 1, 2, 3, 4].map(i => ({ clock: b.env.clock(i), place: b.env.playerAt(i), stamps: b.chat[i].extra[NPC_KEY] })), { clock: at(2, 3), place: FORGE }]);
    assert.deepEqual(redressDue(c.chat, 5, [hesk()], c.env), [{ id: 'hesk', why: 'shift' }]);
});

test('redress: a new day while away (same schedule entry) redresses; the same day and entry does not', () => {
    const rows = [
        { clock: at(1, 10), place: UP },
        { clock: at(1, 10, 30), place: UP, stamps: [off(at(1, 10, 30).elapsed)] },
        { clock: at(1, 11), place: FORGE },
    ];
    let { chat, env } = chatOf(rows);
    assert.deepEqual(redressDue(chat, 2, [hesk()], env), [], 'same day, same entry');
    ({ chat, env } = chatOf([...rows, { clock: at(2, 10), place: FORGE }]));
    assert.deepEqual(redressDue(chat, 3, [hesk()], env), [{ id: 'hesk', why: 'day' }]);
    // with the player on the new day: no
    ({ chat, env } = chatOf([...rows, { clock: at(2, 10), place: UP }]));
    assert.deepEqual(redressDue(chat, 3, [hesk()], env), []);
    // nothing to put back: no change, no redress
    ({ chat, env } = chatOf([{ clock: at(1, 10), place: UP }, { clock: at(2, 10), place: FORGE }]));
    assert.deepEqual(redressDue(chat, 1, [hesk()], env), []);
    // no clock or player place: nothing
    assert.deepEqual(redressDue(chat, 1, [hesk()], {}), []);
    assert.deepEqual(redressDue([], 0, [hesk()], env), []);
});

test('redress: shift while away compares every message since the anchor (an entry that changed and came back still counts)', () => {
    const rows = [
        { clock: at(1, 14), place: UP },
        { clock: at(1, 14, 10), place: UP, stamps: [off(at(1, 14, 10).elapsed)] },
        { clock: at(1, 15), place: FORGE },
        { clock: at(1, 17), place: FORGE },
    ];
    const { chat, env } = chatOf(rows);
    assert.deepEqual(redressDue(chat, 2, [hesk()], env), []);
    assert.deepEqual(redressDue(chat, 3, [hesk()], env), [{ id: 'hesk', why: 'shift' }]);
    // the bar shift ended and she is back on her open entry by the last message: the change in between still counts
    const { chat: c2, env: e2 } = chatOf([...rows.slice(0, 3), { clock: at(1, 17), place: FORGE }, { clock: at(1, 15, 30), place: FORGE }]);
    assert.deepEqual(redressDue(c2, 4, [hesk()], e2), [{ id: 'hesk', why: 'shift' }]);
});

test('redress stamp: scene clothing changes before it are gone; the base, Cast pane edits and later changes stay; swipe-safe', () => {
    const later = owner('remove', 'outfit.worn.dress', at(2, 12).elapsed);
    const mapNote = owner('set', 'outfit.note', at(1, 9).elapsed, { source: 'map', text: 'black wool' });
    const { chat } = chatOf([
        { clock: at(1, 9), place: UP, stamps: [mapNote] },
        { clock: at(1, 10), place: UP, stamps: [off(at(1, 10).elapsed), owner('set', 'outfit.note', at(1, 10).elapsed, { text: 'soaked' })] },
        { clock: at(2, 10), place: FORGE, stamps: [redress()] },
        { clock: at(2, 12), place: UP, stamps: [later] },
    ]);
    const f = i => framesOf(chat, i, [hesk()], null)[i].get('hesk');
    assert.deepEqual(worn(chat, 1), []);
    assert.equal(f(1).outfit, 'soaked');
    assert.deepEqual(worn(chat, 2), ['dress'], 'dressed again');
    assert.equal(f(2).outfit, 'black wool', 'the Cast pane edit is the base the redress goes back to');
    assert.deepEqual(worn(chat, 3), [], 'a change after the redress counts');
    assert.equal(redressCutOf(chat, 'hesk'), 2);
    assert.equal(redressCutOf(chat, 'hesk', 1), -1);
    assert.equal(redressCutOf(chat, 'tam'), -1);
    // a redress on another swipe, or turned off, does not count
    chat[2].extra[NPC_KEY] = [redress('day', { swipe: 1 })];
    assert.deepEqual(worn(chat, 2), []);
    chat[2].extra[NPC_KEY] = [redress('day', { off: true })];
    assert.deepEqual(worn(chat, 2), []);
    chat[2].extra[NPC_KEY] = [{ ...redress(), v: undefined }];
    assert.deepEqual(worn(chat, 2), [], 'a v1 stamp is ignored');
    chat[2].swipe_id = 1; chat[2].extra[NPC_KEY] = [redress('day', { swipe: 1 })];
    assert.deepEqual(worn(chat, 2), ['dress'], 'its own swipe');
});

test('redress: what counts as a scene clothing change, and the summary line', () => {
    assert.equal(isSceneOutfit(off(0)), true);
    assert.equal(isSceneOutfit(owner('add', 'outfit.worn+', 0)), true);
    assert.equal(isSceneOutfit(owner('set', 'outfit.note', 0)), true);
    assert.equal(isSceneOutfit(owner('set', 'outfit.note', 0, { source: 'map' })), false, 'a Cast pane edit is the base');
    assert.equal(isSceneOutfit(owner('set', 'appearance.notes', 0)), false, 'the body is not clothes');
    assert.equal(isSceneOutfit({ ...off(0), imported: true }), false, 'a cast file effect');
    assert.equal(isSceneOutfit({ ...off(0), committed: null, candidate: { target: 'outfit.worn.dress' } }), true, 'a pending card');
    assert.equal(isSceneOutfit({ type: 'npc_fact', id: 'hesk' }), false);
    assert.equal(redressed(off(0), 1, 2), true);
    assert.equal(redressed(off(0), 2, 2), false, 'same message: kept');
    assert.equal(redressed(off(0), 1, -1), false);
    assert.equal(redressed(owner('set', 'appearance.notes', 0), 1, 2), false);
    assert.equal(stampSummary(redress('day'), 'Hesk'), 'Hesk dressed again off-screen (a new day)');
    assert.equal(stampSummary(redress('shift'), 'Hesk'), 'Hesk dressed again off-screen (a new part of the day)');
});

test('redress: a temporary clothing change a redress cleared posts no expiry later', () => {
    const tmp = owner('set', 'outfit.note', at(1, 10).elapsed, { text: 'soaked', lasts: 24 * 60 * 3 });
    const { chat } = chatOf([{ clock: at(1, 10), place: UP, stamps: [tmp] }, { clock: at(2, 10), place: FORGE }]);
    assert.equal(personExpiriesBetween(chat, 0, at(9, 0).elapsed).length, 1);
    chat[1].extra[NPC_KEY] = [redress()];
    assert.equal(personExpiriesBetween(chat, 0, at(9, 0).elapsed).length, 0);
});

test('redress: only committed scene changes after the last redress count; a pending card or an end does not trigger one', () => {
    const rows = [
        { clock: at(1, 10), place: UP },
        { clock: at(1, 10, 30), place: UP, stamps: [{ ...off(at(1, 10, 30).elapsed), committed: null, candidate: { target: 'outfit.worn.dress', op: 'remove' } }] },
        { clock: at(2, 10), place: FORGE },
    ];
    let { chat, env } = chatOf(rows);
    assert.deepEqual(redressDue(chat, 2, [hesk()], env), [], 'a pending card is not a change in force');
    rows[1].stamps = [owner('end', 'outfit.note', at(1, 10, 30).elapsed, { committed: { kind: 'appearance', op: 'end', target: 'outfit.note', endsOwner: 'x' } })];
    ({ chat, env } = chatOf(rows));
    assert.deepEqual(redressDue(chat, 2, [hesk()], env), [], 'an end is not a clothing change');
    // already redressed: the old change does not redress her again on the next day away
    rows[1].stamps = [off(at(1, 10, 30).elapsed)];
    rows[2].stamps = [redress()];
    ({ chat, env } = chatOf([...rows, { clock: at(3, 10), place: FORGE }]));
    assert.deepEqual(redressDue(chat, 3, [hesk()], env), []);
    // a change but no clock: nothing (never a guess)
    assert.deepEqual(redressDue(chatOf(rows.slice(0, 2)).chat, 1, [hesk()], {}), []);
    assert.deepEqual(redressDue(chatOf(rows.slice(0, 2)).chat, 1, [hesk()], { clock: () => at(1, 1) }), []);
});

test('redress: the active effects a cast file export carries leave out a clothing change a redress cleared (owners.mjs personOps)', () => {
    const tmp = owner('set', 'outfit.note', at(1, 10).elapsed, { text: 'soaked', lasts: 24 * 60 * 3 });
    const { chat } = chatOf([{ clock: at(1, 10), place: UP, stamps: [tmp] }, { clock: at(2, 10), place: FORGE }]);
    assert.equal(activeEffects(chat, 'hesk', at(2, 10).elapsed).effects.length, 1);
    chat[1].extra[NPC_KEY] = [redress()];
    assert.deepEqual(activeEffects(chat, 'hesk', at(2, 10).elapsed), { ok: true, effects: [] });
});
