// LD-7 M1: Export / Update through the production entry (scene.exportNpc → POST /cast/export → the cast file on disk).
// A schedule is written as full timed entries (never a job or a pick); the chat's memories and the chat's attitude
// toward the player go to the file only with "Include this playthrough"; unconfirmed paths are written as unconfirmed.
import './ststub.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { client, copytree, RIVERTON, tmpPath, pickPc } from './helpers.mjs';
import { createStamp, v2 } from './fixtures/hesk.v2.mjs';

const ext = await import('../../extension/index.js');
const scene = await import('../../extension/scene.mjs');
const { NPC_KEY } = await import('../../extension/npc.mjs');
const { rememberWorlds, loadCalendar } = await import('../../extension/clock.mjs');
const { expandPattern } = await import('../../plugin/shared/npc.mjs');
await loadCalendar();
ext.setPrompts(JSON.parse(fs.readFileSync(new URL('../../plugin/prompts/default.json', import.meta.url), 'utf8')));

const SQUARE = 'riverton:streets/square';
const BAR = 'riverton:drowned_rat/common_room';

/** A temp Riverton served by the real plugin routes; the extension's fetch goes to them. */
function world() {
    const dir = tmpPath();
    copytree(RIVERTON, dir);
    const srv = client(dir);
    const posts = [];
    globalThis.fetch = async (url, opts = {}) => {
        const u = new URL(String(url), 'http://x');
        u.searchParams.delete('world'); // one world served here, under the temp folder's name
        const route = u.pathname.replace(/^.*?(?=\/(?:cast|worlds|location|prompts)\b)/, '') + u.search;
        const body = opts.body ? JSON.parse(opts.body) : undefined;
        if (body) posts.push({ route, body });
        const r = srv.request(opts.method ?? 'GET', route, { json: body });
        return { ok: r.status_code < 400, status: r.status_code, headers: r.headers, json: async () => r.json() };
    };
    const cast = srv.get('/cast').json().npcs;
    rememberWorlds({ default: 'riverton', worlds: [{ id: 'riverton', name: 'Riverton', cast }] });
    const c = SillyTavern.getContext();
    Object.assign(c, { chatId: 'c1', getCurrentChatId: () => 'c1', chatMetadata: { worldscrawl_enabled: true }, saveChat: async () => {}, updateMessageBlock: () => {}, setExtensionPrompt: () => {} });
    return { dir, c, posts, file: id => JSON.parse(fs.readFileSync(path.join(dir, 'cast', `${id}.json`), 'utf8')) };
}
const bot = stamps => ({ mes: 'x', is_user: false, swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: 'm', [NPC_KEY]: stamps } });

test('a remembered person exports full schedule entries only: no job, no pick, no about', async () => {
    const { c, file } = world();
    const pick = { pattern: 'day shift', job: SQUARE, job_activity: 'grinding knives', home: null, favorites: [] };
    const entries = expandPattern(pick, { name: 'Maren' });
    assert.ok(entries.length > 1);
    c.chat = [bot([
        createStamp('maren', { name: 'Maren', role: 'knife-grinder', gist: 'cheerful, shrewd', pronouns: 'she' }, { swipe: 0 }),
        v2({ type: 'npc_schedule', id: 'maren', schedule: entries, met: SQUARE, swipe: 0 }),
    ])];
    const r = await scene.exportNpc('maren');
    assert.equal(r?.ok, true, r?.error);
    const f = file(r.id);
    assert.equal(f.schema, 2);
    assert.deepEqual(f.identity, { role: 'knife-grinder', gist: 'cheerful, shrewd' });
    assert.ok(Array.isArray(f.schedule) && f.schedule.length === entries.length, JSON.stringify(f.schedule));
    const keys = new Set();
    const walk = v => { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { keys.add(k); walk(x); } };
    walk(f);
    for (const k of ['job', 'pattern', 'job_activity', 'home', 'favorites', 'pick', 'about', 'met']) assert.equal(keys.has(k), false, `no "${k}" key in the file`);
    for (const e of f.schedule) assert.ok(e.activity && (e.from || e.might), `a full entry: ${JSON.stringify(e)}`);
});

test('the chat\'s memories and attitude are written only with "Include this playthrough"', async () => {
    const { c, file, posts } = world();
    c.chat = [bot([
        v2({ who: 'pc', type: 'npc_memory', id: 'hesk', note: 'Mara paid in silver.', swipe: 0 }),
        v2({ who: 'pc', type: 'npc_disposition', id: 'hesk', value: 'friendly', reason: 'You paid without haggling.', swipe: 0 }),
        v2({ type: 'npc_fact', id: 'hesk', field: 'fact', text: 'Keeps a cudgel under the bar.', swipe: 0 }),
    ])];
    const before = file('hesk');
    const plain = await scene.exportNpc('hesk', { update: true });
    assert.equal(plain?.ok, true, plain?.error);
    const f = file('hesk');
    assert.equal(f.historical, undefined, 'no chat memories by default');
    assert.equal(f.relations?.pc?.attitude, before.relations?.pc?.attitude, 'the chat attitude stays out by default');
    assert.doesNotMatch(JSON.stringify(f), /Mara paid|without haggling/);
    assert.ok(f.facts.some(x => (x.text ?? x) === 'Keeps a cudgel under the bar.'), 'facts are lasting: always written');
    assert.equal(posts.at(-1).body.npc.historical, undefined);
    const withPlay = await scene.exportNpc('hesk', { update: true, includePlay: true });
    assert.equal(withPlay?.ok, true, withPlay?.error);
    const g = file('hesk');
    assert.deepEqual(g.historical, ['Mara paid in silver.']);
    assert.deepEqual(g.relations.pc, { ...(before.relations?.pc ?? {}), attitude: 'friendly', reason: 'You paid without haggling.' });
});

test('unconfirmed paths from Remember are written as unconfirmed (never "invented")', async () => {
    const { c, file } = world();
    c.chat = pickPc([bot([createStamp('tamsin', { name: 'Tamsin', gist: 'a quiet fiddler', body: 'Thin, with ink-stained fingers.', unconfirmed: ['appearance.notes'] }, { swipe: 0 })])]);
    const r = await scene.exportNpc('tamsin');
    assert.equal(r?.ok, true, r?.error);
    const f = file(r.id);
    assert.deepEqual(f.unconfirmed, ['appearance.notes']);
    assert.equal(f.invented, undefined);
    assert.equal(f.appearance.notes, 'Thin, with ink-stained fingers.');
});
