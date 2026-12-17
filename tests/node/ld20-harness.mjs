// LD-20 test harness: Hesk in a fresh chat, the real tracker handler (applyTrackerResult), the real card decision (decideNpc),
// the game clock from [wait] messages (npcClock), and a stubbed model that records every prompt it is sent.
import './ststub.mjs';
import fs from 'node:fs';
import { hesk } from './fixtures/hesk.v2.mjs';
import { makeDoc } from './fakedom.mjs';
import path from 'node:path';
import { clientDir, RIVERTON, TAVERN, isTrackerCall } from './helpers.mjs';

export const ext = await import('../../extension/index.js');
export const npcMod = await import('../../extension/npc.mjs');
export const scene = await import('../../extension/scene.mjs');
export const discovery = await import('../../extension/discovery.mjs');
export const waits = await import('../../extension/waits.mjs');
export const castdata = await import('../../plugin/ui/castdata.mjs');
const { loadCalendar, rememberWorlds } = await import('../../extension/clock.mjs');
await loadCalendar();
export const PROMPTS = JSON.parse(fs.readFileSync(new URL('../../plugin/prompts/default.json', import.meta.url), 'utf8'));
const { NPC_KEY, npcAt } = npcMod;

export const HESK = hesk({
    appearance: {
        gist: 'big woman, copper braids', age: 'forty', height: 71,
        features: { hair: 'two copper braids wound tight at the crown', eyes: 'pale and watchful' },
        notes: 'Tall and raw-boned.',
    },
    outfit: { note: "Widow's black, leather apron." },
});
let fileEffects = [];
export const rec = () => ({ ok: true, ...HESK, ...(fileEffects.length ? { fileEffects: JSON.parse(JSON.stringify(fileEffects)) } : {}), looks: HESK.appearance.gist, body: HESK.appearance.notes, outfit: HESK.outfit.note, worn: HESK.outfit.worn, carried: HESK.outfit.carried, file: 'hesk.json' });

/** A model answer for a full rewrite: `{gist, notes, height, hair, outfit}` folded into the appearance JSON. */
export const look = ({ gist, notes, height, hair, outfit } = {}) => JSON.stringify({
    appearance: { ...(gist ? { gist } : {}), ...(notes ? { notes } : {}), ...(height ? { height } : {}), ...(hair ? { features: { hair } } : {}) },
    ...(outfit ? { outfit: { note: outfit } } : {}),
});
export const isRebuild = p => /full-scope rewrite/.test(p);
export const isRemoval = p => /Take the ended changes out of/.test(p);

let chats = 0;
/** `answer(prompt)` answers every model call; `calls` records {prompt, sys}. */
export function boot(answer = () => '{}', { id, effects = [] } = {}) {
    fileEffects = effects;
    ext.setPrompts(PROMPTS);
    rememberWorlds({ default: 'riverton', worlds: [{ id: 'riverton', name: 'Riverton', cast: [rec()] }] });
    const c = SillyTavern.getContext();
    const chatId = id || `ld20_${++chats}`;
    c.chatId = chatId; c.getCurrentChatId = () => chatId;
    c.chatMetadata = { worldscrawl_enabled: true };
    c.saveChat = async () => {}; c.saveSettingsDebounced = () => {}; c.updateMessageBlock = () => {}; c.setExtensionPrompt = () => {}; c.addOneMessage = () => {};
    const calls = [];
    c.generateRaw = async args => { const prompt = String(args?.prompt ?? ''); calls.push({ prompt, sys: String(args?.systemPrompt ?? '') }); return answer(prompt, args); };
    Object.assign(ext.settings(), { flagNpcs: true, flagTags: true });
    c.chat = [{ mes: 'The landlady is at the bar.', is_user: false, swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_npc: [{ v: 2, type: 'ws_control', control: 'pc', swipe: null }],  worldscrawl_mid: 'm0' } }];
    return { c, calls, prompts: () => calls.map(x => x.prompt) };
}
let mids = 0;
/** A story reply after `minutes` of game time pass (a [wait] on a player line before it). Returns the reply's index. */
export function after(c, minutes) {
    if (minutes > 0) c.chat.push({ is_user: true, mes: `I wait ${minutes} minutes.`, swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_intent_checked: true, worldscrawl_wait: { seconds: minutes * 60 } } });
    c.chat.push({ mes: 'Time passes.', is_user: false, swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: `r${++mids}` } });
    return c.chat.length - 1;
}
export const elapsedAt = (c, i) => scene.npcClock(c.chat, i).elapsed;
export const ownerOn = (c, i) => (c.chat[i].extra[NPC_KEY] ?? []).find(s => s.type === 'npc_appearance' && s.candidate);
export const ownersOn = (c, i) => (c.chat[i].extra[NPC_KEY] ?? []).filter(s => s.type === 'npc_appearance');
export const track = (i, ...people) => discovery.applyTrackerResult(i, { place: null, wait: null, people });
/** The tracker proposes `item` on message i; the card is approved at that message's clock. Returns the owner. */
export async function kept(c, i, item) {
    await track(i, { id: 'hesk', action: 'appearance', ...item });
    const o = ownerOn(c, i);
    if (!o) throw new Error(`no card for ${JSON.stringify(item)}: ${JSON.stringify(c.chat[i].extra.worldscrawl_npcwarn ?? c.chat[i].extra.worldscrawl_calls ?? null)}`);
    if (o.candidate.phase !== 'review') throw new Error(`card not in review: ${o.candidate.phase} ${o.candidate.error ?? ''}`);
    const r = scene.decideNpc(c.chat, o.identity, o.decisionRev, 'approve', { token: o.candidate.token, elapsed: elapsedAt(c, i) });
    if (!r.ok) throw new Error(`approve failed: ${JSON.stringify(r)}`);
    return o;
}
/** Hesk as the game shows her at message i (the card clock), after any rebuild the turn would run. */
export const view = (c, i = c.chat.length - 1) => npcAt(c.chat, i, [rec()], 'hesk', k => scene.npcClock(c.chat, k));
export const rebuild = (c, i = c.chat.length - 1) => scene.ensureAppearanceRebuilds(i, { ids: ['hesk'], timeout: 200 });
export const hair = p => { const h = p?.appearance?.features?.hair; return typeof h === 'string' ? h : h?.text ?? ''; };
export const height = p => { const h = p?.appearance?.height; return h === undefined || h === null || h === '' ? h : Number(h); };
/** Every compose record key written in the chat (all messages and swipes). */
export const composeKeys = c => c.chat.flatMap(m => [m.extra?.worldscrawl_compose, ...(m.swipe_info ?? []).map(si => si?.extra?.worldscrawl_compose)]).flatMap(x => x?.records ?? []).map(r => r.key);
export function draw(c, ids = c.chat.map((_, i) => i)) {
    const doc = makeDoc(ids);
    globalThis.document = doc;
    waits.renderPatchCards();
    return doc;
}
export const mesEl = (doc, id) => doc.querySelectorAll('.mes').find(m => m.getAttribute('mesid') === String(id));
export const btns = root => (root?.querySelectorAll('.worldscrawl_card_btn') ?? []).map(b => b.textContent);
export const byText = (root, t) => root?.querySelectorAll('.worldscrawl_card_btn').find(b => b.textContent === t);
export const flush = (ms = 20) => new Promise(r => setTimeout(r, ms));
export { NPC_KEY, npcAt };
/** The Cast pane's play state and its resolved rows (what the player sees, with each row's source). */
export const play = (c, i = c.chat.length - 1) => npcMod.npcPlayState(c.chat.slice(0, i + 1), [rec()], { clock: k => scene.npcClock(c.chat, k) }).find(n => n.id === 'hesk');
export const rows = (c, i) => castdata.resolvedCard(rec(), play(c, i));
export const row = (c, i, key) => rows(c, i).find(r => r.key === key);

/** The change lines a rebuild prompt lists (its "Active intents"), or the kept lines of a removal prompt, as intents. */
const linesAfter = (p, head) => {
    const at = p.indexOf(head);
    if (at < 0) return [];
    return p.slice(at + head.length).split(/\n(?:Reply with|Remove only|Keep everything)/)[0].split('\n').map(s => s.trim()).filter(s => s && s !== 'full-scope rewrite').map(s => s.split(':')[0]);
};
export const intentsIn = p => linesAfter(p, 'Active intents (oldest first):');
export const removedIn = p => linesAfter(p, 'Remove only these changes:');
export const keptIn = p => linesAfter(p, 'Keep everything else these changes made:');
/**
 * A model that answers full rewrites from `traits` ({intent: {height, hair, notes, outfit}}): the answer folds the traits of
 * the run's intents in order (later wins) over nothing, and names them in the gist ("A + B"); a removal answer does the same
 * for the kept intents, with "removal:" in the notes. Anything else gets '{}'.
 */
export function traitModel(traits = {}) {
    return p => {
        const removal = isRemoval(p);
        const list = removal ? keptIn(p) : isRebuild(p) ? intentsIn(p) : null;
        if (!list) return '{}';
        const t = Object.assign({}, ...list.map(i => traits[i] ?? {}));
        return look({ gist: list.join(' + '), notes: `${removal ? 'removal: ' : ''}${t.notes ?? list.join(' + ')}`, height: t.height, hair: t.hair, outfit: t.outfit });
    };
}

// ------------------------------------------------------------------ the inn: the map server, Hesk in the Common Room
const { exitsCache } = await import('../../extension/footer.mjs');
const server = clientDir(path.dirname(RIVERTON));
const serve = () => globalThis.fetch = async (url, opts = {}) => {
    const u = new URL(String(url), 'http://local');
    const route = u.pathname.replace(/^\/api\/plugins\/worldscrawl/, '') + u.search;
    const json = opts.body ? JSON.parse(opts.body) : undefined;
    const r = server.request(opts.method || 'GET', route, { json });
    return { ok: r.status_code < 400, status: r.status_code, headers: { get: k => r.headers.get(k) }, json: async () => r.json() };
};
export const NOTHING = '{"place": null, "people": [], "wait": null}';
export const SMOKE = 'Thick black smoke fills the low-beamed common room. A long oak bar runs along one wall, a fire crackles in a stone hearth, and a creaking staircase climbs to the rooms above.';
export const smoke = lasts => ({ type: 'patch', id: 'p_smoke', at: 0, ops: [{ op: 'set_description', loc: TAVERN, text: SMOKE, lasts }], note: 'Smoke fills the common room', summary: ['Smoke fills the common room'], swipe: 0 });
export const T = { 'turned into a gnoll': { height: 80, hair: 'a coarse gnoll mane', notes: 'a gnoll frame' } };

/**
 * The inn: the player walks in, Hesk is there (reply #1). `model(prompt)` answers person rebuilds and removal calls; the
 * place rebuild ("Before the temporary change it read:") gets the room back; the tracker reads nothing.
 */
export function inn(model = traitModel(T), { place = null, effects = [] } = {}) {
    serve();
    const h = boot((p, args) => {
        if (isTrackerCall(args)) return NOTHING;
        if (/Before the temporary change it read:/.test(p)) return JSON.stringify({ text: 'A low-beamed common room smelling of woodsmoke and spilled ale. A long oak bar runs along one wall, a fire crackles in a stone hearth, and a creaking staircase climbs to the rooms above.' });
        return model(p);
    });
    fileEffects = effects; // after boot, which resets it
    exitsCache.clear();
    // The served Riverton at 17:00, so Hesk is at the bar by her schedule (listed for the tracker), as in a real chat.
    const worlds = server.get('/worlds').json();
    for (const w of worlds.worlds) { w.start_date = { ...w.start_date, time: '17:00' }; if (w.id === 'riverton') w.cast = [rec()]; }
    rememberWorlds(worlds);
    const blocks = {};
    h.c.setExtensionPrompt = (key, text) => { blocks[key] = String(text ?? ''); };
    Object.assign(ext.settings(), { autoKeepWaits: false });
    h.c.chat = [
        { is_user: true, mes: 'I step into the inn.', swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_npc: [{ v: 2, type: 'ws_control', control: 'pc', swipe: null }],  worldscrawl_intent_checked: true, worldscrawl_move: { to: TAVERN } } },
        { is_user: false, mes: 'Hesk is behind the bar.', swipe_id: 0, swipes: ['Hesk is behind the bar.'], swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: 'inn1', [NPC_KEY]: [{ swipe: 0, type: 'npc_appear', v: 2, id: 'hesk', at: TAVERN }], ...(place ? { worldscrawl_patches: [place] } : {}) } },
    ];
    return { ...h, blocks };
}
