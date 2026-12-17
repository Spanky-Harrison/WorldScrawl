// LD-17: Export / Update write the lasting record only, and "Include active effects" (off by default) adds the temporary changes
// in force as a separate `activeEffects` list. Through the production entry (scene.exportNpc -> POST /cast/export -> the cast file),
// then a fresh chat reads the file back: the effects are active with the time they had left, run out on their own, and never
// merge into the base.
import './ststub.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { client, copytree, RIVERTON, tmpPath, pickPc } from './helpers.mjs';
import { hesk, v2 } from './fixtures/hesk.v2.mjs';
import { makeDoc } from './fakedom.mjs';

const ext = await import('../../extension/index.js');
const scene = await import('../../extension/scene.mjs');
const { NPC_KEY, npcAt, npcPlayState } = await import('../../extension/npc.mjs');
const { applyTrackerResult } = await import('../../extension/discovery.mjs');
const { rememberWorlds, loadCalendar } = await import('../../extension/clock.mjs');
const { loadCast, tidyRecord } = await import('../../plugin/cast.mjs');
const { castPanel } = await import('../../plugin/ui/castpanel.mjs');
const { resolvedCard, editSeed, authoringChanges, recordFromForm, formFromRecord } = await import('../../plugin/ui/castdata.mjs');
await loadCalendar();
const PROMPTS = JSON.parse(fs.readFileSync(new URL('../../plugin/prompts/default.json', import.meta.url), 'utf8'));
ext.setPrompts(PROMPTS);

const GNOLL = { appearance: { gist: 'a hulking gnoll with a spotted pelt', notes: 'hyena-headed, spotted fur, a barking laugh' }, outfit: { note: 'a dusty pelt' } };

/** A temp Riverton served by the real plugin routes; the extension's fetch goes to them. */
function world() {
    const dir = tmpPath();
    copytree(RIVERTON, dir);
    const srv = client(dir);
    globalThis.fetch = async (url, opts = {}) => {
        const u = new URL(String(url), 'http://x');
        u.searchParams.delete('world');
        const route = u.pathname.replace(/^.*?(?=\/(?:cast|worlds|location|prompts)\b)/, '') + u.search;
        const body = opts.body ? JSON.parse(opts.body) : undefined;
        const r = srv.request(opts.method ?? 'GET', route, { json: body });
        return { ok: r.status_code < 400, status: r.status_code, headers: r.headers, json: async () => r.json() };
    };
    const castRows = () => srv.get('/cast').json().npcs;
    rememberWorlds({ default: 'riverton', worlds: [{ id: 'riverton', name: 'Riverton', cast: castRows() }] });
    const c = SillyTavern.getContext();
    const calls = [];
    Object.assign(c, { chatId: 'c1', getCurrentChatId: () => 'c1', chatMetadata: { worldscrawl_enabled: true }, saveChat: async () => {}, saveSettingsDebounced: () => {}, updateMessageBlock: () => {}, setExtensionPrompt: () => {}, generateRaw: async a => { calls.push(String(a.prompt ?? '')); return JSON.stringify(GNOLL); } });
    Object.assign(ext.settings(), { flagNpcs: true, flagTags: true });
    return { dir, c, calls, srv, castRows, file: id => JSON.parse(fs.readFileSync(path.join(dir, 'cast', `${id}.json`), 'utf8')) };
}
const bot = stamps => ({ mes: 'x', is_user: false, swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: 'm', [NPC_KEY]: stamps } });
const wait = seconds => ({ mes: 'Time passes.', is_user: false, swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: 'w', worldscrawl_wait: { seconds } } });
let n = 0;
/** A committed appearance owner stamp, as Approve leaves it. */
function owner(op, target, text, { lasts = null, intent = '' } = {}) {
    const id = `o${++n}`;
    const committed = { kind: 'appearance', op, target, text, where: '', intent };
    return v2({ type: 'npc_appearance', id: 'hesk', owner: id, swipe: 0, start: 0, lasts, candidate: null, off: false, decisionRev: 1, contentId: `c_${id}`, op, target, text, intent,
        identity: { owner: id, message: 'm', swipe: 0, npc: 'hesk', domain: 'appearance', chat: 'c1' }, committed });
}
const LASTING = () => [
    owner('add', 'outfit.worn+', { id: 'cl', garment: 'cloak', color: 'red' }),
    owner('add', 'outfit.carried+', { id: 'lamp', text: 'a storm lantern' }),
    owner('add', 'appearance.marks+', { id: 'burn', text: 'a burn mark', at: 'forearm' }),
    owner('set', 'appearance.features.eyes', 'amber, and always watching'),
];
const TEMP = () => [
    owner('set', 'appearance.features.hair', 'soaked and plastered to her neck', { lasts: 60, intent: 'caught in the rain' }),
    owner('add', 'outfit.worn+', { id: 'shawl', garment: 'wet shawl' }, { lasts: 60 }),
    owner('add', 'outfit.carried+', { id: 'umb', text: 'a dripping umbrella' }, { lasts: 60 }),
    owner('add', 'appearance.marks+', { id: 'hand', text: 'a red handprint', at: 'cheek' }, { lasts: 90 }),
];
const TEMP_WORDS = /soaked|wet shawl|dripping umbrella|red handprint/;

test('Update writes the lasting features, marks, worn and carried, and never a temporary one', async () => {
    const { c, file } = world();
    c.chat = [bot([...LASTING(), ...TEMP()])];
    const r = await scene.exportNpc('hesk', { update: true });
    assert.equal(r?.ok, true, r?.error);
    const f = file('hesk');
    assert.equal(f.appearance.features.eyes, 'amber, and always watching');
    assert.ok(f.appearance.marks.some(m => m.text === 'a burn mark'), 'the lasting mark is written');
    assert.ok(f.outfit.worn.some(w => w.garment === 'cloak'), 'the lasting worn item is written');
    assert.ok(f.outfit.carried.some(w => w.text === 'a storm lantern'), 'the lasting carried item is written');
    assert.doesNotMatch(JSON.stringify(f), TEMP_WORDS, 'no temporary value is in the file');
    assert.equal(f.activeEffects, undefined, 'no effects list by default');
});

test('Include active effects: the temporary changes go in their own list with the minutes left; the base is identical', async () => {
    const { c, file } = world();
    c.chat = [bot([...LASTING(), ...TEMP()]), wait(25 * 60)];
    assert.equal((await scene.exportNpc('hesk', { update: true }))?.ok, true);
    const plain = file('hesk');
    const r = await scene.exportNpc('hesk', { update: true, includeEffects: true });
    assert.equal(r?.ok, true, r?.error);
    const { activeEffects, ...base } = file('hesk');
    assert.deepEqual(base, plain, 'the base record is the same with or without the list');
    assert.deepEqual(activeEffects.map(e => [e.op, e.target, e.remaining]), [
        ['set', 'appearance.features.hair', 35],
        ['add', 'outfit.worn+', 35],
        ['add', 'outfit.carried+', 35],
        ['add', 'appearance.marks+', 65],
    ]);
    assert.equal(activeEffects[0].text, 'soaked and plastered to her neck');
    assert.equal(activeEffects[0].intent, 'caught in the rain');
    assert.deepEqual(activeEffects[1].text, { id: 'shawl', garment: 'wet shawl' });
    assert.equal(activeEffects.some(e => /cloak|lantern|amber|burn/.test(JSON.stringify(e))), false, 'lasting changes are not listed');
    // an effect that already ran out is not listed
    c.chat.push(wait(40 * 60));
    assert.equal((await scene.exportNpc('hesk', { update: true, includeEffects: true }))?.ok, true);
    assert.deepEqual(file('hesk').activeEffects.map(e => [e.target, e.remaining]), [['appearance.marks+', 25]]);
});

test('a fresh chat reads the file: the effects are active with their time left, expire on their own, and the base never changes', async () => {
    const { c, file, castRows } = world();
    c.chat = [bot([...LASTING(), ...TEMP()]), wait(25 * 60)];
    assert.equal((await scene.exportNpc('hesk', { update: true, includeEffects: true }))?.ok, true);
    const base = castRows().find(r => r.id === 'hesk');
    assert.equal(base.ok, true, base.problems?.join('; '));
    assert.equal(base.fileEffects.length, 4);
    // a fresh chat from that file
    const fresh = [bot([])];
    const at = (elapsed, i = 0) => npcAt(fresh, i, castRows(), 'hesk', () => ({ elapsed }));
    const now = at(0);
    assert.match(now.appearance.features.hair, /soaked and plastered/, 'the temporary hair is active from the start');
    assert.ok(now.worn.some(w => w.garment === 'wet shawl'));
    assert.ok(now.carried.some(w => /umbrella/.test(w.text)));
    assert.ok(now.appearance.marks.some(m => /handprint/.test(m.text)));
    assert.equal(now.lasting.looks, castRows().find(r => r.id === 'hesk').looks, 'the lasting base is the file\'s');
    assert.doesNotMatch(JSON.stringify(now.lasting), TEMP_WORDS, 'never merged into the base');
    assert.doesNotMatch(JSON.stringify(now.pinned.appearance), TEMP_WORDS);
    assert.equal(fresh[0].extra.worldscrawl_npc_baseline.hesk.effects.length, 4, 'pinned once, with the baseline');
    // the Cast pane credits them to the file's list (there is no message), and a row nothing touched stays "cast file"
    const play = npcPlayState(fresh, castRows(), scene.npcEnv(fresh, null)).find(x => x.id === 'hesk');
    const rows = Object.fromEntries(resolvedCard(base, play).map(r => [r.key, r.source]));
    assert.match(rows.Features, /from the cast file/);
    assert.match(rows.Features, /effect: caught in the rain/);
    assert.match(rows.Worn, /from the cast file/);
    assert.match(rows.Marks, /from the cast file/);
    assert.equal(rows.Age, 'cast file');
    // the minutes left run out one by one (35 min for three, 65 for the mark)
    const mid = at(34 * 60);
    assert.match(mid.appearance.features.hair, /soaked/);
    const later = at(36 * 60);
    assert.doesNotMatch(later.appearance.features.hair, /soaked/, 'the hair is back to the file\'s');
    assert.equal(later.worn.some(w => w.garment === 'wet shawl'), false);
    assert.equal(later.carried.some(w => /umbrella/.test(w.text)), false);
    assert.ok(later.appearance.marks.some(m => /handprint/.test(m.text)), 'the 65-minute mark is still on');
    const over = at(66 * 60);
    assert.equal(over.appearance.marks.some(m => /handprint/.test(m.text)), false);
    assert.deepEqual(over.lasting.looks, now.lasting.looks);
    assert.equal(file('hesk').appearance.features.hair, hesk().appearance.features.hair, 'the cast file\'s base hair is untouched');
});

test('a temporary full rewrite round-trips with its result: no model call in the fresh chat, the file\'s person returns when it ends', async () => {
    const { c, file, castRows, calls } = world();
    c.chat = [bot([])];
    await applyTrackerResult(0, { place: null, wait: null, people: [{ id: 'hesk', action: 'appearance', op: 'full', target: 'appearance', intent: 'turned into a gnoll', lasts: '30m' }] });
    const o = (c.chat[0].extra[NPC_KEY] ?? []).find(s => s.type === 'npc_appearance');
    assert.ok(scene.decideNpc(c.chat, o.identity, o.decisionRev, 'approve', { token: o.candidate.token, elapsed: 0 }).ok);
    assert.equal(calls.length > 0, true);
    c.chat.push(wait(10 * 60));
    const plain = await scene.exportNpc('hesk', { update: true });
    assert.equal(plain?.ok, true, plain?.error);
    assert.doesNotMatch(JSON.stringify(file('hesk')), /gnoll/, 'the base never holds the transformation');
    const r = await scene.exportNpc('hesk', { update: true, includeEffects: true });
    assert.equal(r?.ok, true, r?.error);
    const eff = file('hesk').activeEffects;
    assert.equal(eff.length, 1);
    assert.deepEqual([eff[0].op, eff[0].target, eff[0].remaining, eff[0].intent], ['full', 'appearance', 20, 'turned into a gnoll']);
    assert.equal(eff[0].result.appearance.gist, GNOLL.appearance.gist, 'the rewritten appearance rides on the effect');
    assert.doesNotMatch(JSON.stringify(file('hesk')).replace(JSON.stringify(eff), ''), /gnoll/);
    // a fresh chat: nothing is asked of the model
    const before = calls.length;
    const fresh = [bot([])];
    const at = elapsed => npcAt(fresh, 0, castRows(), 'hesk', () => ({ elapsed }));
    assert.equal(at(0).appearance.gist, GNOLL.appearance.gist);
    assert.equal(at(19 * 60).appearance.gist, GNOLL.appearance.gist);
    assert.equal(at(21 * 60).appearance.gist, hesk().appearance.gist, 'after the 20 minutes she is the file\'s Hesk again');
    assert.equal(calls.length, before, 'no model call');
});

test('Include active effects waits while a temporary rewrite is not written yet', async () => {
    const { c, file } = world();
    const pending = v2({ ...owner('full', 'appearance', '', { lasts: 60, intent: 'turned into a gnoll' }) });
    c.chat = [bot([pending])];
    const r = await scene.exportNpc('hesk', { update: true, includeEffects: true });
    assert.equal(r?.ok, false);
    assert.match(r.error, /still being written/);
    assert.equal(file('hesk').activeEffects, undefined, 'nothing was written');
    const plain = await scene.exportNpc('hesk', { update: true });
    assert.equal(plain?.ok, true, 'a plain export does not wait for the rewrite');
});

test('the cast file validator: a bad effect is named, a good one is read as minutes left', () => {
    const dir = tmpPath();
    fs.mkdirSync(path.join(dir, 'cast'), { recursive: true });
    const write = (id, activeEffects) => fs.writeFileSync(path.join(dir, 'cast', `${id}.json`), JSON.stringify({ ...hesk(), id, name: id, activeEffects }));
    write('bad-op', [{ op: 'explode', target: 'appearance.notes', remaining: 10 }]);
    write('bad-time', [{ op: 'set', target: 'appearance.notes', text: 'x', remaining: 0 }]);
    write('good', [{ op: 'set', target: 'appearance.features.hair', text: 'wet', remaining: 9.2 }]);
    const rows = Object.fromEntries(loadCast(dir).npcs.map(r => [r.id, r]));
    assert.equal(rows['bad-op'].ok, false);
    assert.match(rows['bad-op'].problems.join(';'), /activeEffects\[0\].*op/);
    assert.equal(rows['bad-time'].ok, false);
    assert.match(rows['bad-time'].problems.join(';'), /activeEffects\[0\]\.remaining/);
    assert.equal(rows.good.ok, true, rows.good.problems.join(';'));
    assert.deepEqual(rows.good.fileEffects, [{ op: 'set', target: 'appearance.features.hair', remaining: 10, text: 'wet' }]);
    assert.equal(rows.good.warnings.some(w => /unknown field/.test(w)), false, 'activeEffects is a known key');
    // a saved file keeps the list in its place, before the reserved keys
    const tidy = tidyRecord({ schema: 2, id: 'x', name: 'X', identity: { gist: 'g' }, image: 'i', activeEffects: [{ op: 'set', target: 'appearance.notes', text: 't', remaining: 5 }] });
    assert.deepEqual(Object.keys(tidy), ['schema', 'id', 'name', 'identity', 'activeEffects', 'image']);
});

test('a card proposed in a chat that came from such a file previews with the imported effects still on', async () => {
    const { c, file, castRows } = world();
    c.chat = [bot([...TEMP()]), wait(5 * 60)];
    assert.equal((await scene.exportNpc('hesk', { update: true, includeEffects: true }))?.ok, true);
    const fresh = [bot([])];
    c.chat = pickPc(fresh);
    await applyTrackerResult(0, { place: null, wait: null, people: [{ id: 'hesk', action: 'appearance', op: 'set', target: 'appearance.notes', text: 'She has grown stooped and grey.' }] });
    const o = (fresh[0].extra[NPC_KEY] ?? []).find(x => x.type === 'npc_appearance' && x.candidate);
    assert.ok(o?.candidate?.livePreview, JSON.stringify(o?.candidate));
    assert.match(o.candidate.livePreview.appearance.features.hair, /soaked and plastered/, 'the imported effect is part of the live preview');
    assert.doesNotMatch(JSON.stringify(o.candidate.lastingPreview), TEMP_WORDS, 'and not of the lasting one');
});

test('the Update form: Include active effects is off by default, writes the list when ticked, and a file\'s own list is not an authoring change', async () => {
    const { c, castRows } = world();
    c.chat = [bot([...LASTING(), ...TEMP()]), wait(25 * 60)];
    const play = npcPlayState(c.chat, castRows(), scene.npcEnv(c.chat, null)).find(x => x.id === 'hesk');
    assert.equal(play.effectsNow, undefined, 'the map state adds it');
    const rec = castRows().find(r => r.id === 'hesk');
    const plainSeed = recordFromForm(editSeed({ ...play, effectsNow: [{ op: 'set', target: 'appearance.notes', text: 'x', remaining: 5 }] }, rec));
    assert.equal(plainSeed.activeEffects, undefined);
    const ticked = recordFromForm(editSeed({ ...play, effectsNow: [{ op: 'set', target: 'appearance.notes', text: 'x', remaining: 5 }] }, rec, { includeEffects: true }));
    assert.deepEqual(ticked.activeEffects, [{ op: 'set', target: 'appearance.notes', text: 'x', remaining: 5 }]);
    // a file that carries a list: opening it for Edit keeps the list; it alone does not make Update appear
    const withList = { ...rec, raw: { ...rec.raw, activeEffects: [{ op: 'set', target: 'appearance.notes', text: 'x', remaining: 5 }] } };
    assert.deepEqual(recordFromForm(formFromRecord(withList)).activeEffects, [{ op: 'set', target: 'appearance.notes', text: 'x', remaining: 5 }]);
    const calm = npcPlayState([bot([])], castRows(), scene.npcEnv([bot([])], null)).find(x => x.id === 'hesk');
    assert.deepEqual(authoringChanges(withList, calm), []);
});

test('the Cast pane\'s Update form has an Include active effects box, off by default; ticked, Confirm saves the list with the base', async () => {
    const { c, castRows, srv } = world();
    c.chat = [bot([...LASTING(), ...TEMP()]), wait(25 * 60)];
    globalThis.getComputedStyle = () => ({ getPropertyValue: () => '', backgroundColor: '' });
    const saved = [];
    const flush = () => new Promise(r => setTimeout(r, 20));
    const open = async () => {
        const doc = makeDoc();
        globalThis.document = doc;
        const panel = castPanel(doc, {
            load: async () => srv.get('/cast').json(), outline: async () => null, placeName: a => a, chatAt: () => ({ msg: 0, swipe: 0 }),
            play: () => npcPlayState(c.chat, castRows(), scene.npcEnv(c.chat, null)).map(x => ({ ...x, effectsNow: scene.mapNpcs(c.chat, null).find(m => m.id === x.id)?.effectsNow ?? [] })),
            save: async rec => { saved.push(rec); return { file: 'hesk.json', warnings: [] }; },
        });
        await panel.refresh();
        panel.selectId('hesk', 'resolved');
        const update = panel.el.querySelector('.cast-update');
        assert.ok(update, 'Update is offered: the lasting changes differ from the file');
        update.click();
        return { doc: panel.el, panel };
    };
    const confirm = async doc => { doc.querySelector('.cast-save').click(); await flush(); doc.querySelector('.cast-confirm').click(); await flush(); };
    // off by default
    let { doc } = await open();
    const box = doc.querySelector('.cf-includeeffects');
    assert.ok(box, 'the box is on the Update form');
    assert.equal(!!box.checked, false, 'off by default');
    await confirm(doc);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].activeEffects, undefined, 'nothing about the temporary changes is saved');
    assert.doesNotMatch(JSON.stringify(saved[0]), TEMP_WORDS);
    // ticked
    ({ doc } = await open());
    const on = doc.querySelector('.cf-includeeffects');
    on.checked = true;
    on.dispatchEvent({ type: 'change' });
    await flush();
    await confirm(doc);
    assert.equal(saved.length, 2);
    assert.deepEqual(saved[1].activeEffects.map(e => [e.op, e.target, e.remaining]), [['set', 'appearance.features.hair', 35], ['add', 'outfit.worn+', 35], ['add', 'outfit.carried+', 35], ['add', 'appearance.marks+', 65]]);
    const { activeEffects, ...base } = saved[1];
    assert.deepEqual(base, saved[0], 'the base is the same either way');
});
