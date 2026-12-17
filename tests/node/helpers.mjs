import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from '../../plugin/server.mjs';
import { log } from '../../plugin/world.mjs';

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const ROOT = path.join(REPO, 'worlds', 'riverton');
export const RIVERTON = ROOT;
export const TAVERN = 'riverton:drowned_rat/common_room';
export const SQUARE = 'riverton:streets/square';
export const YARD = 'riverton:drowned_rat/courtyard';

/** A fresh temp folder (pytest's tmp_path), removed after the test run. */
export function tmpPath() {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-test-'));
    process.on('exit', () => fs.rmSync(d, { recursive: true, force: true }));
    return fs.realpathSync(d);
}
export const mkdir = p => { fs.mkdirSync(p); return p; };
export const write = (p, s) => fs.writeFileSync(p, s);
export const read = p => fs.readFileSync(p, 'utf8');
export const copytree = (a, b) => fs.cpSync(a, b, { recursive: true });

export function makeWorld(dir, regions, startRegion = 'r', raw = {}) {
    fs.mkdirSync(path.join(dir, 'regions'));
    write(path.join(dir, 'world.json'), JSON.stringify({ start_region: startRegion }));
    for (const [rid, data] of Object.entries(regions)) write(path.join(dir, 'regions', `${rid}.json`), JSON.stringify(data));
    for (const [name, text] of Object.entries(raw)) write(path.join(dir, 'regions', name), text);
    return dir;
}

/** In-process client for the plugin's handler, shaped like FastAPI's TestClient. */
export class TestClient {
    constructor(opts) { this.server = createServer({ env: { WORLDSCRAWL_NO_OPEN: '1' }, ...opts }); }
    request(method, url, { json, params } = {}) {
        const u = new URL(url, 'http://x');
        for (const [k, v] of Object.entries(params ?? {})) u.searchParams.set(k, v);
        const r = this.server.handle(method, u.pathname + u.search, json === undefined ? undefined : JSON.parse(JSON.stringify(json)));
        const headers = Object.fromEntries(Object.entries(r.headers).map(([k, v]) => [k.toLowerCase(), v]));
        return { status_code: r.status, headers: { get: k => headers[k.toLowerCase()] ?? null }, json: () => JSON.parse(JSON.stringify(r.body)) };
    }
    get(url, o) { return this.request('GET', url, o); }
    post(url, o) { return this.request('POST', url, o); }
}
/** Address paths as the browser sends them: "/location/riverton:x/y" works unencoded too. */
export const client = worldDir => new TestClient({ worldDir });
export const clientDir = worldsDir => new TestClient({ worldsDir });

/** Capture log lines while fn runs (pytest's caplog). */
export function caplog(fn) {
    const lines = [], { info, warning } = log;
    log.info = (...a) => lines.push(a.join(' '));
    log.warning = (...a) => lines.push(a.join(' '));
    try { return [fn(), lines.join('\n')]; } finally { Object.assign(log, { info, warning }); }
}

/** All extension source text (index.js and its modules), for tests that check the source for a pattern. */
export const extSource = () => fs.readdirSync(path.join(REPO, 'extension')).filter(f => /\.(m?js)$/.test(f)).sort()
    .map(f => fs.readFileSync(path.join(REPO, 'extension', f), 'utf8')).join('\n');

/** The tracker's fake-model routing key: its system prompt opens "You are the bookkeeper for a text adventure" (npc.tracker_system).
 *  Route on this, never on wording inside the tracker's user prompt, so that prompt can be reordered or reworded freely.
 *  Takes the args the extension passes to generateRaw ({ prompt, systemPrompt }) or a recorded call ({ prompt, sys }). */
export const TRACKER_SYSTEM_MARK = 'You are the bookkeeper for a text adventure';
export const isTrackerCall = a => String(a?.systemPrompt ?? a?.sys ?? a?.system ?? '').includes(TRACKER_SYSTEM_MARK);
/** R5.4: a prompt entry as a bare marker. */
export const MARK = id => `⟦${id}⟧`;
/** default.json with every entry's text replaced by its marker. keepPlaceholders appends the entry's own placeholders
 *  after the marker, so the entries filled into it (and the data) still come through: that run shows which ids are reached. */
export const markerPrompts = (def, { keepPlaceholders = false } = {}) => ({ ...def, prompts: def.prompts.map(e => ({ ...e, text: MARK(e.id) + (keepPlaceholders ? (e.placeholders ?? []).map(p => `{{${p.name}}}`).join('') : '') })) });
let liveCallsOf = null;
/** Hand callKind the extension's live-call list (work.mjs liveCalls), once the extension is loaded. */
export const useLiveCalls = fn => { liveCallsOf = fn; };
/** Which model call this generateRaw is: the gen kind label of the call that is running (work.mjs withCall, the newest
 *  one started; gen calls generateRaw in the same tick), else the tracker's system prompt (also as a marker), else ''. */
export const callKind = args => liveCallsOf?.().at(-1)?.kind ?? (isTrackerCall(args) || String(args?.systemPrompt ?? '').includes(MARK('npc.tracker_system')) ? 'tracker' : '');

/** P1b-2: a story needs a pick (ws_control). The fixture protagonist: an uncarded cast id ('pc'), so prompts keep the persona
 *  name ({pc}, whoMoves) as before; positions are keyed by it ({ pc: address }). On the chat's first message (a greeting or a
 *  user line both carry it). */
export const PC = 'pc';
export const pickStamp = (id = PC) => ({ v: 2, type: 'ws_control', control: id, swipe: null });
export function pickPc(chat, id = PC) {
    const m = chat?.[0];
    if (!m) return chat;
    m.extra = m.extra ?? {};
    const list = (m.extra.worldscrawl_npc ?? []).filter(s => s?.type !== 'ws_control');
    m.extra.worldscrawl_npc = [...list, pickStamp(id)]; // last, so a test's own stamp indexes stay as written
    return chat;
}
