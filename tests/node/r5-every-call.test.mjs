// R5.4 (prompt revision, the last test of R5): every model call's text comes from a prompt id, side calls included.
// Every default.json entry is replaced by its marker ⟦id⟧ (pieces too). One scripted pass through the real handlers
// (the generation interceptor, bracketIntent, applyFacts, the tracker after a reply, the cards' own calls) records every
// generateRaw call's prompt and systemPrompt (named by callKind, the gen kind label) and the narrator's
// setExtensionPrompt text. (a) With bare markers, what is left of each call once the markers and the known data spans
// are taken out is only whitespace or punctuation: any other English is code-built prompt text, named by its call.
// (b) With each marker followed by its own placeholders (so the pieces filled into it come through), every prompt id
// shows up in at least one call, or is on the allowlist below with its reason: a dead entry shows up.
import './ststub.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { RIVERTON, TAVERN, SQUARE, YARD, copytree, tmpPath, write, clientDir, MARK, markerPrompts, useLiveCalls, callKind, pickPc } from './helpers.mjs';
import { person } from './fixtures/hesk.v2.mjs';

class Chan {
    static all = [];
    constructor(name) { this.name = name; this.listeners = []; Chan.all.push(this); }
    addEventListener(type, fn) { if (type === 'message') this.listeners.push(fn); }
    postMessage(data) { for (const ch of Chan.all) if (ch !== this && ch.name === this.name) for (const fn of [...ch.listeners]) fn({ data }); }
    close() {}
}
globalThis.BroadcastChannel = Chan; // the map channel opened at init: the map window's Expand comes in on it
globalThis.getComputedStyle = () => ({ getPropertyValue: () => '' });
const ext = await import('../../extension/index.js');
const work = await import('../../extension/work.mjs');
const cards = await import('../../extension/cardacts.mjs');
const { toggleChange } = await import('../../extension/patches.mjs');
const N = await import('../../extension/names.mjs');
const placeform = await import('../../plugin/ui/placeform.mjs');
const scene = await import('../../extension/scene.mjs');
const { NPC_KEY } = await import('../../extension/npc.mjs');
const { onStorySwipe, onReplyForFlags } = await import('../../extension/discovery.mjs');
const { exitsCache } = await import('../../extension/footer.mjs');
const { rememberWorlds, loadCalendar } = await import('../../extension/clock.mjs');
await loadCalendar();
useLiveCalls(work.liveCalls);
const { FACTS_KEY, REMINDER_KEY } = ext;
const DEF = JSON.parse(fs.readFileSync(new URL('../../plugin/prompts/default.json', import.meta.url), 'utf8'));
const DUMP = !!process.env.R5_DUMP;

// ---- the world: Riverton, the common room's back door locked, the courtyard's kitchen door a plain door to open and close.
const HESK = person({
    id: 'hesk', name: 'Zqxhesk', unknownAs: 'the landlady', pronouns: 'she', role: 'landlady',
    gist: 'Stern, watchful, sharp-tongued.', manner: 'Watches the room.', speech: 'Low and quick.', says: '"Two coppers."', wants: 'keep the inn out of debt',
    features: { hair: 'copper braids' },
    // LD-7 M3a: a mark anyone can see and a catalog garment (the served Riverton names the core pack), so the narrator
    // block has its Marks line and its clothing words.
    marks: [{ id: 'brow-scar', at: ['eye_l'], text: 'a thin white scar through her left eyebrow' }],
    worn: [{ id: 'shift', garment: 'chemise', color: 'white' }, { id: 'dress', garment: 'peasant_dress', color: 'black', bare: ['shoulder_l', 'shoulder_r'] }],
    looks: 'a big woman with copper braids', notes: 'Tall and raw-boned.', outfit: 'Widow\'s black and an apron.',
    secrets: [{ id: 'brewer', text: 'owes the brewer money', cover: 'says she owes nobody' }], relations: { Bryn: { bond: 'an old friend' } },
    facts: [{ text: 'keeps the keys', core: true }, 'Came to Riverton as a bargeman\'s daughter.'], historical: ['Threw a drunk out last week.'],
    schedule: [{ place: TAVERN, activity: 'pouring drinks', from: '06:00', to: '20:00', importance: 'high' }, { place: SQUARE, activity: 'walking the square', from: '20:00', to: '22:00' }, { activity: 'asleep', where: 'her own room', near: 'riverton:drowned_rat', from: '22:00', to: '06:00' }],
});
const LANE = 'riverton:streets/market_lane', BOOTH = 'riverton:streets/stall';
const BRYN = { schema: 2, id: 'bryn', name: 'Bryn', kind: 'half-orc', identity: { role: 'a carter', gist: 'Bryn, a carter.' }, relations: { pc: { attitude: 'indifferent', knows: 'unmet' } },
    schedule: [{ might: [YARD, TAVERN], activity: 'loading a cart', from: '06:00', to: '09:00' }, { place: TAVERN, activity: 'drinking', from: '09:00', to: '23:00' },
        { might: [SQUARE, LANE], activity: 'wandering home', from: '23:00', to: '06:00' }] };
let world = null;
function worldOnce() {
    if (world) return world;
    const d = tmpPath();
    copytree(path.dirname(RIVERTON), d);
    const reg = path.join(d, 'riverton', 'regions', 'riverton.json');
    // The back door is locked and lets sound through; the front door has a window in it; the kitchen door is thick;
    // the common room looks out on the square (a view): every glimpse and listen line has a door to come from.
    const txt = fs.readFileSync(reg, 'utf8')
        .replace('"description": "A back door to the courtyard.", "barrier": {}', '"description": "A back door to the courtyard.", "barrier": { "locked": true, "closed_sound": "clear" }')
        .replace('"description": "The front door opens onto the village square.", "barrier": {}', '"description": "The front door opens onto the village square.", "barrier": { "closed_sight": "clear" }')
        .replace('"description": "The kitchen door.", "barrier": {}', '"description": "The kitchen door.", "barrier": { "closed_sound": "none" }')
        .replace('"description": "Across the yard to the stable." }', '"description": "Across the yard to the stable.", "barrier": { "openable": false } }')
        .replace('"description": "A muddy lane slopes down to the river." }', '"description": "A muddy lane slopes down to the river.", "traversal": "The lane is slick with river mud." }')
        .replace('"name": "Common Room",', '"name": "Common Room", "views": ["riverton:streets/market_lane", "riverton:docks/piers"],');
    for (const k of ['"closed_sound": "clear"', '"closed_sight": "clear"', '"closed_sound": "none"', '"views"']) assert.ok(txt.includes(k), `fixture: ${k}`);
    fs.writeFileSync(reg, txt);
    for (const c of [HESK, BRYN]) write(path.join(d, 'riverton', 'cast', `${c.id}.json`), JSON.stringify(c, null, 2));
    world = { server: clientDir(d) };
    return world;
}

// ---- the fake model: answers by call kind (a step may override one); every call recorded.
const DEFAULT_ANSWERS = {
    tracker: '{"place": null, "people": [], "wait": null}',
};
let n = 0;
function boot(prompts, { time = '10:00', here = TAVERN, mode = 'buttons', chat = null, settings = {} } = {}) {
    exitsCache.clear();
    const { server } = worldOnce();
    globalThis.BroadcastChannel = Chan;
    globalThis.document = { querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, createElement: () => ({ style: {}, append() {}, appendChild() {}, setAttribute() {} }), body: {}, documentElement: {} };
    globalThis.fetch = async (url, opts = {}) => {
        const u = new URL(String(url), 'http://local');
        const route = u.pathname.replace(/^\/api\/plugins\/worldscrawl/, '');
        if (route === '/prompts/active') return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ prompts }) };
        const r = server.request(opts.method || 'GET', route + u.search, { json: opts.body ? JSON.parse(opts.body) : undefined });
        return { ok: r.status_code < 400, status: r.status_code, headers: { get: k => r.headers.get(k) }, json: async () => r.json() };
    };
    ext.setPrompts(prompts);
    const worlds = server.get('/worlds').json();
    for (const w of worlds.worlds) w.start_date = { ...w.start_date, time };
    rememberWorlds(worlds);
    const c = SillyTavern.getContext(), id = `r5c${++n}`;
    c.chatId = id; c.getCurrentChatId = () => id; c.characterId = 0;
    c.chatMetadata = { worldscrawl_enabled: true };
    const rec = { calls: [], blocks: [], answers: {} };
    c.saveChat = async () => {}; c.saveSettingsDebounced = () => {}; c.updateMessageBlock = () => {}; c.addOneMessage = () => {};
    c.setExtensionPrompt = (key, text) => { if (String(text ?? '').trim()) rec.blocks.push({ key, text: String(text) }); };
    c.registerFunctionTool = () => {}; c.unregisterFunctionTool = () => {};
    c.generate = async () => {};
    c.executeSlashCommandsWithOptions = async () => {};
    c.generateRaw = async args => {
        const kind = callKind(args);
        rec.calls.push({ kind, prompt: String(args?.prompt ?? ''), sys: String(args?.systemPrompt ?? ''), len: args?.responseLength });
        const a = rec.answers[kind] ?? DEFAULT_ANSWERS[kind] ?? '{}';
        return typeof a === 'function' ? a(args) : Array.isArray(a) ? (a.length > 1 ? a.shift() : a[0]) : a;
    };
    globalThis.toastr = { info() {}, success() {}, warning() {}, error() {} };
    Object.assign(ext.settings(), { flagNpcs: true, flagTags: true, autoKeep: false, autoKeepWaits: true, moveMode: mode, trackerRetry: 'auto', narrateExpiries: true, ...settings });
    c.chat = pickPc([{ is_user: false, mes: 'A quiet morning in the common room.', swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_world: { id: 'riverton', name: 'Riverton' }, worldscrawl_location: { pc: here } } }, ...(chat ?? [])]);
    return { c, rec };
}
const flush = (ms = 20) => new Promise(r => setTimeout(r, ms));
const say = (c, text, extra = {}) => { c.chat.push({ is_user: true, mes: text, swipe_id: 0, extra }); return c.chat.length - 1; };
const reply = (c, text) => { c.chat.push({ is_user: false, mes: text, swipe_id: 0, swipes: [text], swipe_info: [{ extra: {} }], extra: {} }); return c.chat.length - 1; };
async function intercept(c) {
    const core = c.chat.filter(m => !m.is_system).map(m => ({ ...m }));
    await globalThis.worldscrawlInterceptor(core, 0, () => {}, 'normal');
}
/** One player turn and the story's reply (the tracker reads it). */
async function turn(env, text, { answers = {}, story = 'The scene goes on.', mode = null } = {}) {
    const { c, rec } = env;
    Object.assign(rec.answers, answers);
    if (mode) ext.settings().moveMode = mode;
    say(c, text);
    await intercept(c);
    const at = reply(c, story);
    await onReplyForFlags(at); // what MESSAGE_RECEIVED runs: pasted tags, then the tracker
    await settle();
    for (const k of Object.keys(answers)) delete rec.answers[k];
}
/** Let the calls a turn started in the background (map changes, rebuilds, Remember, the schedule pick) finish. */
async function settle() { for (let i = 0; i < 100; i++) { await flush(10); if (!work.liveCalls().length) { await flush(10); if (!work.liveCalls().length) return; } } }
const H = () => N.handleOf('hesk');
// Answers a person pick with the handle listed for that name.
const pickName = name => () => N.handleOf(name === 'Bryn' ? 'bryn' : 'hesk');
/** A move stamp as movement.mjs writes it. */
const mv = (from, to, direction, from_name, to_name) => ({ seconds: 60, direction, from, from_name, to, to_name });
const tracker = o => JSON.stringify({ place: null, people: [], wait: null, ...o });
const patch = (id, at, ops, note, extra = {}) => ({ type: 'patch', id, at, ops, note, summary: [note], swipe: 0, ...extra });
const ai = (mes, extra = {}) => ({ is_user: false, mes, swipe_id: 0, swipes: [mes], swipe_info: [{ extra: {} }], extra });
const user = (mes, extra = {}) => ({ is_user: true, mes, swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_intent_checked: true, ...extra } });
const STALL = (more = {}) => patch('stall', 0, [{ op: 'create_place', area: 'riverton:streets', id: 'stall', name: 'Pop-up Stall', description: 'Canvas and crates.', ...more,
    exits: [{ direction: 'stall', to: SQUARE, return_direction: 'square' }, { direction: 'lane', to: LANE, return_direction: 'stall' }] }], 'A stall goes up');
const COMMON_WAS = 'A low-beamed common room smelling of woodsmoke and spilled ale. A long oak bar runs along one wall, a fire crackles in a stone hearth, and a creaking staircase climbs to the rooms above.';
const SMOKE = 'Thick black smoke fills the low-beamed common room. A long oak bar runs along one wall, a fire crackles in a stone hearth, and a creaking staircase climbs to the rooms above.';
const SMOKE_BOARDS = 'Thick black smoke fills the low-beamed common room. A long oak bar runs along one wall, splintered floorboards lie by the hearth, and a creaking staircase climbs to the rooms above.';
const BOARDS = 'A low-beamed common room smelling of woodsmoke and spilled ale. A long oak bar runs along one wall, splintered floorboards lie by the hearth, and a creaking staircase climbs to the rooms above.';

// What the pass types straight into a handler (not through the chat): data for R8 (c).
const TYPED = ['she grinds knives', 'Riverton', 'A river town.', 'Hall', 'Long.', 'Dusty.', 'Attic'];
/** The scripted pass. Returns every recorded call and narrator block. */
async function pass(prompts) {
    const all = { calls: [], blocks: [], marks: {}, data: [] };
    const run = async (opts, steps) => {
        const env = boot(prompts, opts);
        const answers = { ...DEFAULT_ANSWERS };
        const keepAnswers = env.rec.answers; env.rec.answers = new Proxy(keepAnswers, { set: (o, k, v) => { o[k] = v; answers[`${k}#${Object.keys(answers).length}`] = Array.isArray(v) ? [...v] : v; return true; } });
        await steps(env);
        all.calls.push(...env.rec.calls); all.blocks.push(...env.rec.blocks);
        all.data.push(env.c.chat, answers, TYPED);
    };
    // Narrator: look, move, wait, sleep, find, not-found, doors.
    await run({}, async env => {
        await turn(env, 'I look around.');
        await turn(env, '[move] out');
        await turn(env, '[move] in');
        await turn(env, '[wait] 8h');
        await turn(env, '[sleep] 2h');
    });
    // Typed messages: the intent question and the pick-one questions behind it.
    await run({ mode: 'typed' }, async env => {
        await turn(env, 'I peer through the back door.', { answers: { intent: 'look', 'pick: look target': 'back', 'pick: closed door': 'listen' } });
        await turn(env, 'I look out of the window.', { answers: { intent: 'look', 'pick: look target': 'window' } });
        await turn(env, 'I open a door.', { answers: { intent: 'open a door', 'pick: door': 'back' } });
        await turn(env, 'I peek through the back door.', { answers: { intent: 'look', 'pick: look target': 'back', 'pick: closed door': 'peek' } });
        await turn(env, 'I look at the back door.', { answers: { intent: 'look', 'pick: look target': 'back', 'pick: closed door': 'look' } });
        await turn(env, 'I open the front door and look out.', { answers: { intent: 'look', 'pick: look target': 'out', 'pick: closed door': 'open' } });
        await turn(env, 'I smash through the east wall.', { answers: { intent: 'new opening', 'discovery / dig': '{"new": {"name": "Dusty Crawlspace", "description": "A cramped crawlspace full of cobwebs."}, "direction": "hole", "back": "out", "then": "stay"}' } });
        await turn(env, 'I want to be somewhere else.', { answers: { intent: 'zzz', 'intent: travel yes/no': 'no' } });
        await turn(env, 'I open a hidden door in the panelling.', { answers: { intent: 'try another door' } });
        await turn(env, 'I go out to the square.', { answers: { intent: 'out' } });
        await turn(env, 'I go back to the Common Room.', { answers: { intent: 'Common Room' } });
        await turn(env, 'I hack through the hedge and push on.', { answers: { intent: 'new opening', 'discovery / dig': '{"new": {"name": "Hedge Gap", "description": "A tunnel of torn branches."}, "direction": "gap", "back": "back", "then": "go_through"}' } });
        await turn(env, 'I smash my way out through the floor.', { answers: { intent: 'new opening', 'discovery / dig': '{}' } });
    });
    // Brackets: stuck doors, looks, a loose target, a loose wait, find, lore, travel.
    await run({}, async env => {
        await turn(env, '[open] back');
        await turn(env, '[move] back');
        await turn(env, '[look] back');
        await turn(env, '[look] up');
        await turn(env, '[move] somewhere quiet', { answers: { 'pick: bracket target': 'none' } });
        await turn(env, '[wait] a good long while', { answers: { 'wait amount': '{"seconds": 1800}' } });
        await turn(env, '[find] Bryn');
        await turn(env, '[lore] The Drowned Rat');
        for (const m of ['[move] out', '[move] south', '[move] north', '[move] in']) await turn(env, m);
        await turn(env, '[travel] River Docks');
    });
    await run({ here: YARD }, async env => {
        await turn(env, '[open] kitchen');
        await turn(env, '[close] kitchen');
        await turn(env, 'I listen at the kitchen door.', { mode: 'typed', answers: { intent: 'look', 'pick: look target': 'kitchen', 'pick: closed door': 'listen' } });
        await turn(env, '[open] kitchen', { mode: 'buttons' });
        await turn(env, 'I shut the kitchen door.', { mode: 'typed', answers: { intent: 'close a door', 'pick: door': 'kitchen' } });
        await turn(env, 'I open the kitchen door and look in.', { answers: { intent: 'look', 'pick: look target': 'kitchen', 'pick: closed door': 'open' } });
        await turn(env, 'I listen at the stable.', { answers: { intent: 'look', 'pick: look target': 'stable', 'pick: closed door': 'listen' } });
        await turn(env, 'I look at the stable.', { answers: { intent: 'look', 'pick: look target': 'stable', 'pick: closed door': 'look' } });
        await turn(env, 'I look out of the window.', { answers: { intent: 'look', 'pick: look target': 'window' } });
        await turn(env, '[look] trapdoor');
        await turn(env, '[look] stable');
    });
    // People and the map through the tracker: appearance (compose, looks summary), fact, memory, disposition, a place
    // change (scope, patch, rewrite) and a discovery; then the scope switches, the player's own field, a Retry of an
    // unreadable read, and a wait across the appearance's end (the person expiry lines, the tracker's "already done").
    await run({ settings: { autoKeep: true } }, async env => {
        const { c, rec } = env;
        await turn(env, 'I hand the landlady a towel.', { story: 'The landlady wrings out her soaked braids and smashes a mug on the bar.', answers: {
            tracker: tracker({ place: { changed: true, kind: 'change', note: 'the bar is smashed', rewrite: 'light', why: 'a mug smashed on it' },
                people: [{ id: H(), action: 'appearance', intent: 'braids soaked', fields: 'outfit', lasts: '1h', scope: 'light', why: 'rain' },
                    { id: H(), action: 'appearance', intent: 'turned into someone else', fields: 'body', scope: 'heavy', why: 'a spell' },
                    { id: H(), action: 'memory', text: 'The player gave her a towel.' },
                    { id: H(), action: 'fact', text: 'She hates the rain.' }, { id: H(), action: 'disposition', value: 'friendly', reason: 'a towel' }] }),
            'appearance full': '{"appearance":{"gist":"a big woman with soaked copper braids","notes":"Tall and raw-boned, braids soaked."},"outfit":{"note":"Widow\'s black, soaked through, and an apron."}}',
            'map edit: which rooms': `{"rooms": ["${TAVERN}"], "areas": []}`, 'map edit: the change': JSON.stringify({ ops: [{ op: 'set_description', loc: TAVERN, text: BOARDS }] }),
            'map edit: rewrite (full)': JSON.stringify({ ops: [{ op: 'set_description', loc: TAVERN, text: BOARDS }] }) } });
        // The place card's scope switch (a rewrite call) and the person card's (a compose call), through the card handlers.
        const fi = c.chat.findLastIndex(m => m.extra?.worldscrawl_flag);
        if (fi >= 0) { const msg = c.chat[fi], f = msg.extra.worldscrawl_flag; await cards.runCardAction('place', 'scope', { type: 'place', id: fi, msg, f, key: `${fi}|flag`, still: () => true }, { to: 'full' }); await settle(); }
        const own = c.chat.flatMap((m, i) => (m.extra?.[NPC_KEY] ?? []).map(s => ({ m, s, i }))).find(x => x.s.identity?.owner && x.s.candidate);
        if (own) {
            await cards.runCardAction('person', 'scope', { type: 'person', msg: own.m, s: own.s, who: 'the landlady', rev: own.s.decisionRev ?? 1, token: own.s.candidate?.token ?? null, identity: own.s.identity, key: `${own.s.identity.owner}|npcedit`, still: () => true }, { to: 'full' });
            await settle();
            await scene.settleNpc(c.chat, own.s.identity, own.s.decisionRev, 'edit', { intent: 'a clean apron', fields: 'outfit', scope: 'light', layer: { outfit: 'A clean white apron over widow\'s black.' }, elapsed: 0 });
            await settle();
            const now = (own.m.extra[NPC_KEY] ?? []).find(x => x.identity?.owner === own.s.identity.owner) ?? own.s;
            await cards.runCardAction('person', 'approve', { type: 'person', msg: own.m, s: now, who: 'the landlady', rev: now.decisionRev ?? 1, token: now.candidate?.token ?? null, identity: now.identity, key: `${now.identity.owner}|npcedit`, still: () => true });
            await settle();
        }
        // The map's In this chat edit: a new base text for her body (a baseline owner, composed), then a later light
        // change whose first answer drops too much of the base (the stricter retry line).
        const last = c.chat.length - 1;
        const r = await scene.npcChatEdit({ chatId: c.chatId, msg: last, swipe: c.chat[last].swipe_id ?? 0, id: 'hesk', stamps: [{ type: 'npc_baseline', v: 2, field: 'body', text: 'Tall and raw-boned. A scar runs down one cheek.' }] });
        assert.ok(r.ok, JSON.stringify(r));
        await settle();
        const base = c.chat[last].extra[NPC_KEY].find(x => x.type === 'npc_baseline');
        assert.ok(base?.candidate, 'the baseline owner has a candidate');
        await scene.settleNpc(c.chat, base.identity, base.decisionRev, 'approve', { token: base.candidate.token, elapsed: 0 });
        await settle();
        await turn(env, 'I hand her a shawl.', { story: 'The landlady pulls a grey shawl over her apron.', answers: {
            tracker: () => tracker({ people: [{ id: H(), action: 'appearance', intent: 'a grey shawl', fields: 'outfit', lasts: '1h', scope: 'light', why: 'cold' }] }) } });
        await turn(env, 'I watch her knead dough.', { story: 'The landlady kneads dough; flour streaks her arms.', answers: {
            tracker: () => tracker({ people: [{ id: H(), action: 'appearance', op: 'set', target: 'appearance.notes' }] }),
            'appearance notes light-edit': ['{"notes": "A slight young man with a shaved head and a fresh tattoo."}', '{"notes": "Tall and raw-boned, flour to the elbows. A scar runs down one cheek."}'] } });
        // Keep the shawl and the flour, then turn them off again: each field is rebuilt from the base with the changes
        // left, so the replaced base text (body) and her own written outfit (the edited apron) are listed again.
        const npcStamps = () => c.chat.flatMap(m => m.extra?.[NPC_KEY] ?? []);
        assert.ok(env.rec.calls.some(c => c.kind === 'appearance notes light-edit'), 'a set on notes with no text asks the notes light-edit');
        const st = npcStamps().find(x => x.identity?.owner && x.candidate?.intent === 'a grey shawl');
        assert.ok(st?.candidate, 'a grey shawl');
        await scene.settleNpc(c.chat, st.identity, st.decisionRev, 'approve', { token: st.candidate.token, elapsed: 0 });
        await settle();
        const now = npcStamps().find(x => x.identity?.owner === st.identity.owner);
        await scene.settleNpc(c.chat, now.identity, now.decisionRev, 'off', { elapsed: 0 });
        await settle();
        await turn(env, 'I look behind the bar.', { story: 'Behind the bar, a narrow door you had not noticed stands ajar.', answers: {
            tracker: tracker({ place: { changed: true, kind: 'discover', note: 'a narrow door behind the bar' } }),
            'map edit: discovery': '{"name": "Back Office", "description": "A cramped office.", "direction": "narrow door", "return_direction": "out"}' } });
        const trackerCalls = () => env.rec.calls.filter(c => c.kind === 'tracker').length;
        const t0 = trackerCalls();
        await turn(env, 'I wait for her braids to dry.', { answers: { tracker: ['not json at all', tracker({})] } });
        all.marks.retryTurnTrackerCalls = trackerCalls() - t0; // the first answer is unreadable: asked once more on this turn
        await turn(env, '[wait] 2h');
        await turn(env, 'I talk to the landlady about the drunk.', { answers: { 'pick: who': pickName('the landlady') } });
        await turn(env, 'I ask Zqxhesk about her past, her secrets and her friends.');
    });
    // Remember (and again, with a hint), the schedule pick.
    await run({}, async env => {
        const { c } = env;
        const at = reply(c, 'Maren, the knife-grinder, works the wheel by the fire.');
        const REM = JSON.stringify({ name: 'Maren', identity: { gist: 'A knife-grinder.' }, personality: { manner: 'Watches hands.', speech: 'Quick.' }, appearance: { gist: 'wiry woman', notes: 'Wiry.' }, outfit: { note: 'A smock.' }, facts: ['sharpens knives'], memory: [] });
        Object.assign(env.rec.answers, { remember: REM, 'remember (prefetch)': REM,
            schedule: '{"pattern": "day_job", "job": "common_room", "home": "common_room"}' });
        await scene.offerRemember(c.chat[at], 'Maren');
        await settle();
        await scene.retryRemember(at, { hint: 'she grinds knives' });
        await settle();
    });
    // A timed place text that ran out under a later change: the rebuild call, and the narrator's "expired" line.
    await run({ chat: [user('I step into the inn.', { worldscrawl_move: mv(SQUARE, TAVERN, 'in', 'Village Square', 'Common Room') }),
        ai('A pot boils over and smoke pours out.', { worldscrawl_patches: [patch('p_smoke', 0, [{ op: 'set_description', loc: TAVERN, text: SMOKE, lasts: '1h' }], 'Smoke fills the common room')] }),
        ai('A barrel rolls and smashes the floorboards.', { worldscrawl_patches: [patch('p_boards', 600, [{ op: 'set_description', loc: TAVERN, text: SMOKE_BOARDS }], 'The floorboards by the hearth are splintered')] })] }, async env => {
        env.rec.answers['map rebuild'] = JSON.stringify({ text: BOARDS });
        await turn(env, '[wait] 2h');
    });
    // The party inside a stall that runs out: where they end up (the pick), narrated; then the same as a notice.
    for (const narrate of [true, false]) {
        await run({ here: SQUARE, settings: { narrateExpiries: narrate }, chat: [user('I step into the stall.', { worldscrawl_patches: [STALL({ lasts: '1h' })], worldscrawl_move: mv(SQUARE, BOOTH, 'into the stall', 'Village Square', 'Stall') }), ai('Canvas flaps around you.', { worldscrawl_location: { pc: BOOTH } })] }, async env => {
            await turn(env, '[wait] 2h');
            await turn(env, 'I look around.');
        });
    }
    // R8: a timed new building runs out with the party in its room: the server finds no change that made that room itself,
    // so the narrator and the pick get the no-duration fact (narration.ended_unknown).
    const FAIR = patch('fair', 0, [{ op: 'create_subregion', region: 'riverton', id: 'fair', name: 'Fairground', lore: 'A travelling fair.', lasts: '1h',
        place: { id: 'tent', name: 'Big Tent', description: 'Striped canvas over trodden grass.', exits: [{ direction: 'tent', to: SQUARE, return_direction: 'square' }, { direction: 'lane', to: LANE, return_direction: 'tent' }] } }], 'A fair sets up');
    await run({ here: SQUARE, chat: [user('I step into the tent.', { worldscrawl_patches: [FAIR], worldscrawl_move: mv(SQUARE, 'riverton:fair/tent', 'tent', 'Village Square', 'Big Tent') }), ai('Canvas flaps around you.', { worldscrawl_location: { pc: 'riverton:fair/tent' } })] }, async env => {
        await turn(env, '[wait] 2h');
    });
    // A change turned off under the party (relocation without expiry), and around it (aftermath: gone, lost exits).
    await run({ here: SQUARE, chat: [user('A stall goes up.', { worldscrawl_patches: [STALL()], worldscrawl_move: mv(SQUARE, BOOTH, 'into the stall', 'Village Square', 'Stall') }), ai('You are in the stall.', { worldscrawl_location: { pc: BOOTH } })] }, async env => {
        await toggleChange(1, 'stall'); await settle();
        await turn(env, 'I look around.');
    });
    await run({ here: SQUARE, chat: [user('A stall goes up.', { worldscrawl_patches: [STALL()] }), ai('You are in the square. A stall stands across the way.', { worldscrawl_location: { pc: SQUARE } })] }, async env => {
        await toggleChange(1, 'stall'); await settle();
        await turn(env, 'I look around.');
    });
    // The tool mode's rules line; people who follow, wait, came along and are overdue; arrivals and departures in a wait.
    await run({ mode: 'tools' }, async env => { await turn(env, 'I look around.'); });
    const stamps = list => ({ worldscrawl_npc: list.map(s => ({ v: 2, ...s })) });
    await run({ chat: [user('Come with me, and you wait here.', stamps([{ type: 'npc_follow', v: 2, id: 'hesk', who: 'pc' }, { type: 'npc_stay', v: 2, id: 'bryn', place: TAVERN }]))] }, async env => {
        await turn(env, 'I look around.');
        await turn(env, '[move] out');
    });
    await run({ chat: [user('Go with Bryn.', stamps([{ type: 'npc_follow', v: 2, id: 'hesk', who: 'bryn' }]))] }, async env => { await turn(env, 'I look around.'); });
    await run({ time: '09:30' }, async env => {
        await turn(env, '[move] out', { story: 'The landlady steps out with you.', answers: { tracker: () => tracker({ people: [{ id: H(), action: 'came_along' }] }) } });
        await turn(env, 'I look around.', { story: 'The landlady stays at your side.', answers: { tracker: () => tracker({ people: [{ id: H(), action: 'came_along' }] }) } });
        await turn(env, '[wait] 3h');
    });
    await run({ time: '19:30' }, async env => {
        await turn(env, 'I talk to the landlady.', { answers: { 'pick: who': pickName('the landlady') } });
        await turn(env, '[wait] 40m');
        await turn(env, 'I keep talking to the landlady.', { answers: { 'pick: who': pickName('the landlady') } });
        await turn(env, '[wait] 1h');
    });
    await run({ time: '08:30' }, async env => { await turn(env, '[wait] 1h'); await turn(env, '[lore] The Drowned Rat'); });
    await run({ time: '22:30' }, async env => { await turn(env, '[wait] 1h'); });
    // Bryn's hour ends while he is held in the scene (moved on), or while he is with the player (along, due elsewhere).
    await run({ time: '22:40' }, async env => {
        await turn(env, 'I talk to Bryn.', { answers: { 'pick: who': pickName('Bryn') } });
        await turn(env, '[wait] 40m');
        await turn(env, 'I keep talking to Bryn.', { answers: { 'pick: who': pickName('Bryn') } });
    });
    await run({ time: '22:40' }, async env => {
        await turn(env, '[move] up', { story: 'Bryn follows you up the stairs.', answers: { tracker: () => tracker({ people: [{ id: N.handleOf('bryn'), action: 'came_along' }] }) } });
        await turn(env, '[wait] 40m');
        await turn(env, 'I look around.');
    });
    // Bryn passes through while the player waits (his might blocks): he comes and goes.
    await run({ time: '05:30', here: YARD }, async env => { await turn(env, '[wait] 4h'); });
    await run({ time: '22:30', here: SQUARE }, async env => { await turn(env, '[wait] 8h'); });
    await run({ time: '23:30', chat: [user('She knows my name.', stamps([{ type: 'npc_rel', v: 2, id: 'pc', who: 'hesk', state: 'named' }]))] }, async env => { await turn(env, '[find] Zqxhesk'); });
    await run({ time: '19:40' }, async env => {
        await turn(env, '[move] up', { story: 'The landlady follows you up the stairs.', answers: { tracker: () => tracker({ people: [{ id: H(), action: 'came_along' }] }) } });
        await turn(env, '[wait] 30m');
        await turn(env, 'I look around.');
    });
    await run({ time: '19:30' }, async env => { await turn(env, 'I sip my ale.'); await turn(env, '[wait] 1h'); await turn(env, 'I look around.'); });
    for (const here of [TAVERN, YARD]) await run({ time: '07:00', here }, async env => { await turn(env, '[find] Bryn'); });
    await run({}, async env => { await turn(env, 'I look around.', { story: 'Zqxhesk polishes a glass. [ws_flag: lore | Zqxhesk]' }); await turn(env, 'I look around.'); await turn(env, 'I talk to Zqxhesk.'); });
    await run({ time: '21:00' }, async env => { await turn(env, '[lore] The Drowned Rat'); await turn(env, '[find] the landlady'); });
    await run({ time: '23:30' }, async env => { await turn(env, '[lore] The Drowned Rat'); await turn(env, '[find] the landlady'); await turn(env, '[find] Bryn'); await turn(env, '[find] Zqxhesk'); });
    await run({ chat: [user('She knows my name.', stamps([{ type: 'npc_rel', v: 2, id: 'hesk', who: 'pc', state: 'named' }]))] }, async env => {
        await turn(env, 'I talk to the landlady.', { answers: { 'pick: who': pickName('the landlady') } });
        await turn(env, 'I talk to Bryn.', { answers: { 'pick: who': pickName('Bryn') } });
    });
    await run({ here: 'riverton:east_road/road' }, async env => { await turn(env, '[look] east'); });
    // Map changes the player and the narrator raise (no auto-keep): the scope by area, a patch retry, the full-rewrite
    // switch on the card; a discovery whose first answer is unreadable.
    await run({}, async env => {
        const { c, rec } = env;
        say(c, 'I set the kitchen on fire.'); const at = reply(c, 'Flames lick up the kitchen walls of The Drowned Rat.');
        Object.assign(rec.answers, { 'map edit: which rooms': '{"rooms": [], "areas": ["riverton:drowned_rat"]}',
            'map edit: the change': ['not a patch', JSON.stringify({ ops: [{ op: 'set_description', loc: TAVERN, text: BOARDS }] })],
            'map edit: rewrite (full)': JSON.stringify({ ops: [{ op: 'set_description', loc: TAVERN, text: SMOKE_BOARDS }] }),
            'map edit: discovery': ['not json', '{"name": "Root Cellar", "description": "A damp cellar.", "direction": "hatch", "return_direction": "up"}'] });
        await ext.flagMessage(at, { note: 'the kitchen burns', hint: 'The Drowned Rat', source: 'command' });
        await settle();
        const msg = c.chat[at], f = msg.extra.worldscrawl_flag;
        await cards.runCardAction('place', 'scope', { type: 'place', id: at, msg, f, key: `${at}|flag`, still: () => true }, { to: 'full' });
        await settle();
        say(c, 'I look around.'); const at2 = reply(c, 'Smoke curls under the door.');
        await ext.flagMessage(at2, { note: 'smoke under the door', source: 'tag' });
        await settle();
        say(c, 'I pull up a hatch.'); const at3 = reply(c, 'A hatch opens in the floor.');
        await ext.flagMessage(at3, { note: 'a hatch in the floor', source: 'command', kind: 'discover' });
        await settle();
    });
    // The room the narrator last saw is gone, the party already elsewhere (moved out, then the change turned off).
    await run({ here: SQUARE, chat: [user('A stall goes up.', { worldscrawl_patches: [STALL()], worldscrawl_move: mv(SQUARE, BOOTH, 'into the stall', 'Village Square', 'Stall') }), ai('You are in the stall.', { worldscrawl_location: { pc: BOOTH } })] }, async env => {
        // The player walks on to Market Lane; no reply is written yet, so the last story is still the one told in the stall. Then
        // the stall is turned off: the party is not in it (no missing notice), and the narrator is told it is gone.
        say(env.c, '[move] lane');
        await intercept(env.c);
        await toggleChange(1, 'stall'); await settle();
        await intercept(env.c);
    });
    // The map window's Expand with AI: its prompt is built in the map window (placeform) and sent on the channel.
    await run({}, async env => {
        const gui = new Chan('worldscrawl');
        gui.postMessage({ type: 'expand', chatId: env.c.chatId, req: 1, prompt: placeform.expandPrompt({ region: { name: 'Riverton', lore: 'A river town.' }, neighbors: [{ name: 'Hall', short: 'Long.' }] }, { field: 'description', text: 'Dusty.', name: 'Attic', kind: 'room' }) });
        gui.postMessage({ type: 'expand', chatId: env.c.chatId, req: 2, prompt: placeform.expandPrompt({}, { field: 'lore', kind: 'subregion' }) });
        await settle();
    });
    return all;
}

const markersIn = t => [...String(t).matchAll(/⟦([a-z_.]+)⟧/g)].map(m => m[1]);
const reachedIn = got => new Set([...got.calls.flatMap(c => [...markersIn(c.prompt), ...markersIn(c.sys)]), ...got.blocks.flatMap(b => markersIn(b.text))]);

// Entries this pass does not reach, each with its reason. They
// are reached by narrower tests named here. The test fails if one of them is reached after all (the list must stay exact).
const ALLOW = {
    // Protagonist rework P1b: only with a character picked (the scripted run has no pick); each rendered in p1b-protagonist.
    'narration.protagonist': 'needs a picked character (Play as); covered in p1b-protagonist',
    'narration.protagonist_wants': 'a picked character with wants; covered in p1b-protagonist',
    'narration.hop_note': 'only on a character-hop turn; covered in p2b-hopping',
    'npc.tracker_you': 'the picked character\'s tracker line; covered in p1b-protagonist',
    'npc.tracker_who': 'the tracker label with a picked character; covered in p1b-protagonist',
    'npc.tracker_controls': 'the tracker rule with a picked character; covered in p1b-protagonist',
    'narration.look_beyond_unseen': 'needs a peeked destination that is revealed but has no name, which the shipped worlds have none of; rendered in prompt-cases look.6',
    'narration.travel_cut_short': 'needs a multi-step [move] route that stops on the way (a closed door mid-path) in a world built for it; travel lines are in group1-commands',
    'npc.gist_rewrite': 'Cast-pane Rewrite gist (one small model call, then Approve); covered in appearance-ui',
    'npc.gist_rewrite_system': 'the Rewrite gist system prompt; covered in appearance-ui',
    'npc.split_features': 'Cast-pane Split into features; covered in appearance-ui',
    'npc.split_features_system': 'the Split into features system prompt; covered in appearance-ui',
    'npc.appearance_remove': 'LD-20 item 4 removal call: needs two stacked temporary full rewrites with the combined answer cached and one of them ending; covered (with the R5.4 (a) bare-marker check) in ld20-effect-stacking',
    'npc.appearance_remove_system': 'the removal call system prompt; covered in ld20-effect-stacking',
    // LD-7 M3a: clothing pieces that need a garment in a given state (seen through, under sheer, a toggle up, a state
    // change on it, a mark under cloth, an unusual material); each rendered in outfit-visibility.
    'npc.outfit_through': 'a mark seen through a sheer garment; covered in outfit-visibility',
    'npc.outfit_under_sheer': 'a garment under a sheer one; covered in outfit-visibility',
    'npc.outfit_colour_hint': 'a garment wholly under a translucent obscuring one; covered in outfit-visibility',
    'npc.outfit_outline': 'a garment wholly under a sheer obscuring one; covered in outfit-visibility',
    'npc.outfit_now': 'a worn item changed in play (torn); covered in outfit-visibility',
    'npc.outfit_toggled': 'a toggle turned on in play (hood up); covered in outfit-visibility',
    'npc.outfit_mark_hint': 'a mark under translucent cloth; covered in outfit-visibility',
    'npc.outfit_mark_hint_at': 'a mark under translucent cloth; covered in outfit-visibility',
    // Protagonist rework P3a: conditional Who knows what pieces (covered in p3a-disguises and m4a-secret-identity).
    'narration.knowledge_unseen': 'a disguised or concealed person not recognised by someone present; covered in p3a-disguises',
    'narration.knowledge_seen': 'a disguised person recognised by a bystander present; covered in p3a-disguises',
    'narration.knowledge_named': 'an unknown-name person known by name to a bystander present; covered in p3a-disguises',
    'narration.knowledge_v_disguised': 'a disguised player character with bystanders present; covered in p3a-disguises',
    'narration.knowledge_v_unnamed': 'a picked player character whose name is unknown to someone present; covered in p3a-disguises',
    'narration.knowledge_other_disguised': 'a disguised person seen through by V but not by bystanders; covered in p3a-disguises',
    'narration.knowledge_other_unnamed': 'a person known by name to V whose name is unknown to bystanders; covered in p3a-disguises',
    'narration.npc_unrecognised': 'a relation toward a disguised person fed at deep focus or when named; covered in p3a-disguises',
    'narration.knowledge_secret_known': 'a secret known to at least one bystander present; covered in p5-m6a-secrets',
    'npc.outfit_glossary': 'an unusual catalog material (star cloth) worn; covered in outfit-visibility',
    // Protagonist rework P4: director mode prompts (covered in p4-director).
    'narration.director': 'director mode narration instruction (no controlled character); covered in p4-director',
    'narration.knowledge_director': 'director mode Who knows what block (real names, no player character); covered in p4-director',
    'narration.npc_disguised_as': 'director mode disguised person header piece; covered in p4-director',
    'npc.who_director': 'director mode focus disambiguation question; covered in p4-director',
    'npc.remember_system_director': 'director mode Remember system prompt (no protagonist attitude); covered in p4-director',
    // Protagonist rework P6/M6b: status, temporary conditions, and current agenda prompts (covered in p6-m6b).
    'narration.npc_absent_status': 'dead/missing absence line for someone belonging here; covered in p6-m6b',
    'narration.npc_status': 'non-alive status line on protagonist/preview; covered in p6-m6b',
    'narration.npc_conditions': 'active temporary conditions line at T1 and on protagonist; covered in p6-m6b',
    'narration.npc_agenda': 'current agenda line at T2, on protagonist, and at T1 for disguised people; covered in p6-m6b',
    'npc.tracker_agenda': 'tracker people-list current agenda piece; covered in p6-m6b',
    'npc.tracker_conditions': 'tracker people-list active conditions piece; covered in p6-m6b',
    'npc.tracker_condition': 'tracker people-list one active condition with [c1] ref; covered in p6-m6b',
};
// (a) sees only text outside every entry. Text inside placeholder values is R8 (c), below: since R8 the map-edit op list
// (change.edit_types) and the pick-one option meanings are entries too, and the player's quoted message is pick.said (R6).
// The group 4 side calls (R5.4): the tracker retry, the own-field compose and the scope-switch rewrite are model calls too.
const KINDS_REQUIRED = ['intent', 'intent: travel yes/no', 'wait amount', 'tracker', 'schedule', 'map expand', 'map rebuild', 'appearance full',
    'appearance notes light-edit', 'remember (prefetch)', 'discovery / dig', 'pick: look target', 'pick: closed door', 'pick: view', 'pick: door', 'pick: bracket target',
    'pick: disposition', 'pick: who', 'pick: expiry', 'map edit: which rooms', 'map edit: the change', 'map edit: discovery', 'map edit: rewrite (full)'];

let passes = null;
const both = () => passes ??= (async () => ({ bare: await pass(markerPrompts(DEF)), keep: await pass(markerPrompts(DEF, { keepPlaceholders: true })), real: await pass(DEF) }))();
const left = t => String(t).replace(/⟦[a-z_.]+⟧/g, ' ');
const onlyPunct = t => /^[\s\p{P}\p{S}]*$/u.test(left(t));

test('R5.4 (a): with every entry a bare marker, each model call and narrator block has no text of its own', { timeout: 120000 }, async () => {
    const { bare } = await both();
    const kinds = new Set(bare.calls.map(c => c.kind));
    for (const k of KINDS_REQUIRED) assert.ok(kinds.has(k), `the pass makes a "${k}" call`);
    assert.ok(!kinds.has(''), 'every call is named by its kind');
    // The tracker retry: two tracker calls for one reply (the first answer unreadable).
    assert.equal(bare.marks.retryTurnTrackerCalls, 2, 'the retry turn itself asks the tracker twice');
    for (const c of bare.calls) {
        assert.ok(onlyPunct(c.sys), `${c.kind} (system): ${JSON.stringify(left(c.sys).trim()).slice(0, 200)}`);
        assert.ok(onlyPunct(c.prompt), `${c.kind}: ${JSON.stringify(left(c.prompt).trim()).slice(0, 200)}`);
    }
    assert.ok(bare.blocks.length > 50);
    for (const b of bare.blocks) assert.ok(onlyPunct(b.text), `narrator ${b.key}: ${JSON.stringify(left(b.text).trim()).slice(0, 200)}`);
});

test('R5.4 (b): every prompt id is reached by some call or narrator block, or is on the allowlist with its reason', { timeout: 120000 }, async () => {
    const { keep } = await both();
    const reached = reachedIn(keep);
    const ids = DEF.prompts.map(e => e.id);
    for (const id of Object.keys(ALLOW)) assert.ok(ids.includes(id), `allowlisted ${id} is an entry`);
    assert.deepEqual(ids.filter(id => !reached.has(id) && !ALLOW[id]), [], 'unreached ids');
    assert.deepEqual(Object.keys(ALLOW).filter(id => reached.has(id)), [], 'allowlisted ids that are reached after all');
});

test('R5.1: every narration.* entry the narrator gets comes from its entry (marker override through applyFacts)', { timeout: 120000 }, async () => {
    const { keep } = await both();
    const inBlocks = new Set(keep.blocks.flatMap(b => markersIn(b.text)));
    // narration.expiry_pick is the expiry pick's own question (a side call), not narrator text.
    const narration = DEF.prompts.map(e => e.id).filter(id => id.startsWith('narration.') && !ALLOW[id] && id !== 'narration.expiry_pick');
    assert.deepEqual(narration.filter(id => !inBlocks.has(id)), []);
});

test('R5.2 (N1): one-time lines come before stay-put, and the rules line is last, on every narrator turn', { timeout: 120000 }, async () => {
    const { bare } = await both();
    const ONCE = ['narration.waited', 'narration.slept', 'narration.wait_weather', 'narration.wait_wore_off', 'narration.expired', 'narration.aftermath_gone', 'narration.relocated_gone', 'narration.relocated_missing', 'narration.aftermath_lost_exits', 'narration.person_wore_off'];
    let rules = 0, tools = 0;
    const seen = new Set();
    for (const b of bare.blocks) {
        const m = markersIn(b.text);
        const last = m.filter(id => id === 'narration.rules' || id === 'narration.rules_tools');
        if (last.length) { rules++; if (last[0] === 'narration.rules_tools') tools++; assert.equal(last.length, 1); assert.equal(m.at(-1), last[0], `rules last: ${m.join(' ')}`); }
        const sp = m.indexOf('narration.stay_put');
        for (const id of ONCE) if (m.includes(id)) { seen.add(id); if (sp >= 0) assert.ok(m.indexOf(id) < sp, `${id} before stay_put: ${m.join(' ')}`); }
    }
    assert.ok(rules > 50, `${rules} rules lines`);
    assert.ok(tools >= 1, 'the tools-mode turn (rules_tools) is covered');
    if (DUMP) console.log('ONCE seen', [...seen].join(' '));
    assert.deepEqual(ONCE.filter(id => !seen.has(id)), [], 'every one-time line is checked on some turn');
});

test('R5.3 / R5.3b (N5, N4): with the shipped prompts, the narrator gets durations in words and no handles; the tracker and the who pick keep theirs', { timeout: 120000 }, async () => {
    const { real } = await both();
    // R8: no cut-out. The server's bookkeeping line for a timed change ("X expired at <date> (lasted 1h, from message #1)")
    // no longer reaches the model; the narrator gets the plain fact (narration.ended).
    const narrator = real.blocks.map(b => b.text).join('\n');
    assert.deepEqual(narrator.match(/.{0,80}(\b\d+h\d*m?\b|\b\d+m\b).{0,40}/g) ?? [], [], 'no 2h / 40m');
    assert.doesNotMatch(narrator, /\[p[0-9a-z]{4}\]/, 'no [pxxxx] handles');
    assert.doesNotMatch(narrator, /(?<!\bif )you can see/i);
    assert.match(narrator, /\b(an hour|40 minutes|2 hours|3 hours|8 hours)\b/, 'waits in words');
    const tracker = real.calls.filter(c => c.kind === 'tracker' && /\bp[0-9a-z]{4}\b/.test(c.prompt));
    assert.ok(tracker.length, 'the tracker lists people by handle');
    assert.ok(real.calls.some(c => c.kind === 'pick: who' && /^- p[0-9a-z]{4}: /m.test(c.prompt)), 'the who pick lists handles');
});

// ---- R6 (prompt polish), through the same passes.
// The kinds whose question quotes the player's message ({{said}}): intent, travel, look, door and dig.
const SAID_KINDS = ['intent', 'intent: travel yes/no', 'pick: look target', 'pick: closed door', 'pick: view', 'pick: door', 'discovery / dig'];
test('R6 pick.said: the customized entry (its marker) is the only way the player\'s words reach intent, travel, look, door and dig; the shipped one reads The player wrote: "…"', { timeout: 120000 }, async () => {
    const { keep, real } = await both();
    for (const kind of SAID_KINDS) {
        const calls = keep.calls.filter(c => c.kind === kind);
        assert.ok(calls.length, `the pass makes a "${kind}" call`);
        for (const c of calls) {
            assert.match(c.prompt, /⟦pick\.said⟧\S/, `${kind}: the player's words come through pick.said`);
            assert.doesNotMatch(c.prompt, /The player wrote/, `${kind}: no hardcoded "The player wrote"`);
        }
        const shipped = real.calls.filter(c => c.kind === kind);
        assert.ok(shipped.length && shipped.every(c => /^The player wrote: "[^"\n]+"$/m.test(c.prompt)), `${kind}: shipped pick.said`);
    }
    // Only those questions use it: no other call or narrator block quotes the player through pick.said.
    assert.deepEqual([...new Set(keep.calls.filter(c => /⟦pick\.said⟧/.test(c.prompt + c.sys)).map(c => c.kind))].sort(), [...SAID_KINDS].sort());
    assert.ok(!keep.blocks.some(b => /⟦pick\.said⟧/.test(b.text)));
});
test('R6 F3 / P5 / P6 on the shipped prompts: the Remember budget, the pattern question one line per key, attitude in prose and disposition once in the tracker', { timeout: 120000 }, async () => {
    const { real } = await both();
    // F3: the Remember call may write 1200 tokens.
    const rem = real.calls.filter(c => c.kind.startsWith('remember'));
    assert.ok(rem.length && rem.every(c => c.len === 1200), JSON.stringify(rem.map(c => [c.kind, c.len])));
    // P5: the daily pattern system prompt, one line per key, every sentence as it was.
    const sched = real.calls.find(c => c.kind === 'schedule');
    assert.ok(sched, 'the pass asks the pattern');
    const lines = sched.sys.split('\n');
    assert.equal(lines.length, 8, sched.sys);
    assert.match(lines[1], /^Reply with JSON only: \{"pattern": /);
    // R8 P5: job_activity has its own line too, in the JSON key order.
    assert.deepEqual(lines.slice(2, 7).map(l => l.split(' ')[1]), ['pattern', 'job', 'job_activity', 'home', 'favorites']);
    for (const l of lines.slice(2, 7)) assert.match(l, /^- [a-z_]+ (is|are) /);
    assert.equal(lines[7], 'Use only KEYs from the list. No other keys.');
    assert.equal(lines[4], '- job_activity is a few words for what they do at work (pours drinks, mends nets), or null when they have no job or you cannot tell.');
    // The wording is the same as the one paragraph it was (R5), sentence for sentence.
    assert.equal(lines[0], 'You choose the daily routine of a person the story has just met in a text adventure. The game turns your choice into their schedule.');
    assert.match(lines[2], /, passing through for a traveller, a visitor or anyone not settled here, and unsure when the story gives no hint\.$/);
    assert.match(lines[3], /\(an innkeeper, a smith whose workplace is a whole building, a watchman on rounds\); an area job means anywhere public in that area\. job can also be offmap: and a few words, or null when you cannot tell\.$/);
    assert.match(lines[5], /^- home is a room KEY from the list, or offmap: and a few words for a place that is not on the list \(at most 80 characters\), or null when you cannot tell\.$/);
    assert.equal(lines[6], '- favorites are up to 3 KEYs of public places (not marked [private]) where they spend free time; an area KEY means anywhere public in that area.');
    // P6: the tracker names it once, then says disposition; the people lines say Disposition; never "stance".
    const trackers = real.calls.filter(c => c.kind === 'tracker');
    assert.ok(trackers.length);
    for (const t of trackers) {
        assert.equal(t.prompt.split('disposition (their attitude toward ').length - 1, 1, 'introduced once');
        assert.match(t.prompt, /when their disposition actually shifted compared to the disposition and reason listed above/);
        assert.doesNotMatch(t.prompt + t.sys, /stance/i);
    }
    assert.ok(trackers.some(t => /\. Disposition toward [^:]+: friendly \(a towel\)$/m.test(t.prompt)), 'a listed person\'s Disposition line');
    // The first-attitude pick and the narrator say attitude.
    const dispo = real.calls.filter(c => c.kind === 'pick: disposition');
    assert.ok(dispo.length && dispo.every(c => /What is .+'s attitude toward .+\?/.test(c.prompt) && !/feel about|stance/i.test(c.prompt)));
    const narrator = real.blocks.map(b => b.text).join('\n');
    assert.match(narrator, /Attitude toward [^:\n]+: /);
    assert.doesNotMatch(narrator, /stance|feel about/i);
});

test('R5.4 dump', { skip: !DUMP }, async () => {
    const { keep, bare } = await both();
    console.log('KINDS', [...new Set(keep.calls.map(c => c.kind))].join(' | '));
    const reached = reachedIn(keep);
    console.log('UNREACHED', DEF.prompts.map(e => e.id).filter(id => !reached.has(id)).join(' '));
    for (const c of bare.calls) console.log('CALL', c.kind, JSON.stringify(c.sys).slice(0, 200), '||', JSON.stringify(c.prompt).slice(0, 400));
    for (const b of bare.blocks) console.log('BLOCK', b.key, JSON.stringify(b.text).slice(0, 600));
});


// ---- R8 (c): inside the placeholder values. (a) sees only text outside every entry; English the code builds and fills
// into a placeholder (an option's meaning, a list line, a fallback) rides inside a value. Here every entry is its marker
// followed by each placeholder wrapped as ⟨name⟩{{name}}⟨/⟩, so each value can be read on its own (an entry filled into
// it shows as its marker, with its own values inside). What is left of a value once the entries it holds, the data
// (every string in the world files, the cast, the chat, the stamps and the fake model's answers, whole or by sentence)
// and the machine tokens (handles, keys, addresses, JSON keys, the intent answer keys the game parses back) are taken
// out must be only punctuation and numbers, or words on the queued list below for that placeholder (each with its reason).
const valuePrompts = def => ({ ...def, prompts: def.prompts.map(e => ({ ...e, text: MARK(e.id) + (e.placeholders ?? []).map(p => `⟨${p.name}⟩{{${p.name}}}⟨/⟩`).join('') })) });
/** The text pieces of each placeholder value: [{id, name, text}], innermost (an entry filled in is cut out). */
function valuesOf(text) {
    const out = [], stack = [];
    let cur = null;
    for (const t of String(text).split(/(⟦[a-z_.]+⟧|⟨\w+⟩|⟨\/⟩)/)) {
        let m;
        if (!t) continue;
        if ((m = /^⟦([a-z_.]+)⟧$/.exec(t))) cur = m[1];
        else if ((m = /^⟨(\w+)⟩$/.exec(t))) stack.push({ id: cur, name: m[1] });
        else if (t === '⟨/⟩') cur = stack.pop()?.id ?? null;
        else if (stack.length) out.push({ ...stack.at(-1), text: t.replace(/\{\{\w+\}\}/g, ' ') });
    }
    return out;
}
function stringsIn(x, out = new Set()) {
    if (typeof x === 'string') { out.add(x); try { const j = JSON.parse(x); if (j && typeof j === 'object') stringsIn(j, out); } catch { /* text */ } }
    else if (Array.isArray(x)) for (const y of x) stringsIn(y, out);
    else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) { out.add(k); stringsIn(v, out); }
    return out;
}
function worldStrings() {
    const out = new Set();
    const walk = d => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else if (f.name.endsWith('.json')) stringsIn(JSON.parse(fs.readFileSync(p, 'utf8')), out); } };
    // LD-7 M3a: the garment catalog (names, aliases, materials, colours, the body word table) is data too.
    walk(RIVERTON); stringsIn([HESK, BRYN], out);
    // Only its names and words: the "about" lines are not shown in these passes (and would hide code English like "warm").
    const cat = d => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) cat(p); else if (f.name.endsWith('.json')) names(JSON.parse(fs.readFileSync(p, 'utf8'))); } };
    const names = x => { if (Array.isArray(x)) x.forEach(names); else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) { if (k === 'name' || k === 'aliases' || k === 'parts') stringsIn(v, out); else if (k !== 'about') names(v); } };
    cat(fileURLToPath(new URL('../../plugin/catalog', import.meta.url)));
    return out;
}
const reEsc = t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Takes the data and the machine tokens out of a value, longest data first, whole words only. */
function dataStripper(data) {
    const spans = new Set();
    for (const t of new Set([...worldStrings(), ...stringsIn(data)])) {
        for (const piece of [t, ...t.split(/(?<=[.!?;])\s+|\n+/)]) {
            const x = piece.trim().replace(/[.;]$/, '');
            if (x.length < 2 || !/[A-Za-z]/.test(x) || x.length > 4000) continue;
            // As written, capitalized at a sentence start, and with Hesk's name masked (the narrator gets her unknownAs).
            const named = [HESK.unknownAs, HESK.name, BRYN.name].map(n => x.replace(/\{\{npc!?:\w+\}\}/g, n)); // a {{npc:id}} token in the world text, as shown
            for (const y of new Set([x, x.split(HESK.name).join(HESK.unknownAs), ...named])) { spans.add(y); spans.add(y[0].toUpperCase() + y.slice(1)); spans.add(y[0].toLowerCase() + y.slice(1)); }
        }
    }
    const list = [...spans].sort((a, b) => b.length - a.length);
    const KEYS = [ext.LOOK, ext.OPEN_DOOR, ext.CLOSE_DOOR, ext.NEW_DOOR, 'new opening', 'stay', 'elsewhere', 'unclear'];
    return v => {
        let r = String(v);
        for (const t of list) if (r.includes(t)) r = r.replace(new RegExp(`(?<![A-Za-z])${reEsc(t)}(?![A-Za-z])`, 'g'), ' ');
        for (const k of KEYS) r = r.replace(new RegExp(`(?<![A-Za-z])${reEsc(k)}(?![A-Za-z])`, 'g'), ' ');
        return r.replace(/"[A-Za-z_]+"\s*:/g, ' ') // JSON keys
            .replace(/\bp[0-9a-z]{4}\b/g, ' ') // handles
            .replace(/[\w.-]*[_:/][\w.:/-]*/g, ' ') // keys and addresses (snake_case, region:sub/room)
            .replace(/\b[A-Z]{2,}\b/g, ' ') // ADDR, AREA, KEY
            .replace(/\b(?:true|false|null)\b/g, ' '); // JSON literals
    };
}
const wordsLeft = t => [...new Set(String(t).match(/[A-Za-z]+/g) ?? [])].filter(w => w.length > 1 || /[A-Za-z]/.test(w) && w !== 's');
let valuePass = null;
const valuesRun = () => valuePass ??= (async () => { const got = await pass(valuePrompts(DEF)); const strip = dataStripper(got.data); const found = new Map(); // placeholder name -> Map(word -> sample)
    const add = (where, v) => { for (const w of wordsLeft(strip(v.text))) { if (!found.has(v.name)) found.set(v.name, new Map()); const m = found.get(v.name); if (!m.has(w)) m.set(w, `${v.id}.${v.name} (${where}): ${JSON.stringify(v.text.trim()).slice(0, 160)}`); } };
    for (const c of got.calls) for (const v of [...valuesOf(c.prompt), ...valuesOf(c.sys)]) add(c.kind, v);
    for (const b of got.blocks) for (const v of valuesOf(b.text)) add('narrator', v);
    return { got, found }; })();
test('R8 dump values', { skip: !DUMP }, async () => {
    const { found } = await valuesRun();
    for (const [name, m] of [...found].sort()) { console.log('##', name, JSON.stringify([...m.keys()])); for (const x of new Set(m.values())) console.log('   ', x); }
});

// Code-built English still inside a value, queued for later builds (R8 audit; each moves its words into entries as a whole,
// too large to half-do here). Keyed by placeholder name, with the exact words left; the test fails when a word turns up that
// is not listed (new code English), and when a listed word is no longer seen (the list must stay exact).
const QUEUED = {
    party: [['You', 'and'], 'partyText: "You", "You and the landlady" (movement.mjs)'],
    pc: [['You'], 'partyText as the player character\'s name in the people lines'],
    name: [['You'], 'P1b-2: "with {V}" names the controlled character; the fixture protagonist has no card, so it is the persona "You"'],
    arrival: [['You', 'arrived', 'the', 'of', 'and'], 'the arrival sentence " You arrived in the X of Y." (brackets.mjs / movement.mjs)'],
    where: [['the', 'of'], 'withArticle place phrase "the Common Room of The Drowned Rat" (brackets.mjs)'],
    role: [['of'], 'the person\'s role phrase "the landlady of the Drowned Rat" (npc.mjs)'],
    direction: [['through', 'the'], 'exit phrase "through the kitchen" for glimpses and lost exits (exitPhrase)'],
    date: [['Saturday', 'morning', 'th', 'of', 'evening', 'afternoon', 'night', 'Sunday', 'dawn'], 'calendar describeDate (plugin/shared/calendar.mjs)'],
    date_before: [['Saturday', 'morning', 'th', 'of', 'evening', 'night', 'dawn'], 'calendar describeDate'],
    part: [['morning', 'evening', 'afternoon', 'night', 'dawn'], 'calendar part-of-day names'],
    part_before: [['morning', 'evening', 'dawn', 'night'], 'calendar part-of-day names'],
    duration: [['an', 'hour', 'a', 'minute', 'hours', 'less', 'than'], 'durationWords (words.mjs, R5 N5)'],
    late: [['an', 'hour'], 'durationWords for an overdue person'],
    weather: [['Weather', 'outside', 'Partly', 'cloudy', 'breezy', 'F', 'feels', 'like', 'humidity', 'Spring', 'Inside', 'the', 'wind', 'and', 'warm', 'Foggy', 'cool', 'Overcast', 'windy', 'freezing', 'it', 'is', 'damp'], 'the weather line (plugin/shared/weather.mjs)'],
    disposition: [['just', 'met'], 'the tracker person line\'s "(just met)" reason'],
    reason: [['just', 'met'], 'the narrator attitude line\'s "(just met)" reason'],
    looks: [['now'], 'assembleLooks / renderValue modifier phrase " (now ...)"'],
    error: [['the', 'was', 'not'], 'the retry errors ("the answer was not JSON") of the change and discovery calls'],
    outline: [['blocked'], 'the map outline\'s "(blocked)" exit mark'],
    place_list: [['anywhere', 'public', 'inside', 'the'], 'the schedule pick\'s area lines ("anywhere public inside the ...")'],
    revert_ended: [['It', 'made', 'the'], 'the rebuild call\'s change lines ("It made the text:")'],
    revert_kept: [['It', 'made', 'the'], 'the rebuild call\'s change lines'],
    revert_text: [['the', 'of'], 'the rebuild call\'s "the description of X"'],
    targets: [['the', 'of', 'with'], 'the full-rewrite targets ("1. the description of X. Answer with {...} Before the change:")'],
    clothes: [['a'], 'LD-7 M3a: the article before each garment in the brief clothing phrase ("a black peasant dress"; outfit.mjs article)'],
    context: [['Connected'], 'the map window\'s Expand context ("Region:", "Connected places:"), built in plugin/ui/placeform.mjs'],
};
test('R8 (c): inside every placeholder value, what is left of the data is no English of the code\'s own, but the queued words', { timeout: 120000 }, async () => {
    const { got, found } = await valuesRun();
    assert.ok(got.calls.length > 100 && got.blocks.length > 50);
    const extra = [], unused = [];
    for (const [name, m] of found) for (const [w, where] of m) if (!QUEUED[name]?.[0].includes(w)) extra.push(`${w}: ${where}`);
    for (const [name, [words]] of Object.entries(QUEUED)) for (const w of words) if (!found.get(name)?.has(w)) unused.push(`${name}: ${w}`);
    assert.deepEqual(extra, [], 'code-built English inside a placeholder value');
    assert.deepEqual(unused, [], 'queued words no longer seen (take them off the list)');
});

// ---- R8 on the shipped prompts and the marker passes.
test('R8 ended: a run-out place reaches the narrator and the expiry pick as the plain fact; the bookkeeping line only in the Activity note', { timeout: 120000 }, async () => {
    const { real, keep } = await both();
    const narrator = real.blocks.map(b => b.text).join('\n');
    assert.match(narrator, /Pop-up Stall \(Riverton Streets\) has come to an end; it was only meant to last an hour\./);
    assert.match(narrator, /Big Tent \(Fairground\) has come to an end; its time ran out\./, 'no change made the room itself: narration.ended_unknown');
    assert.match(narrator, /ended up in Village Square \(Riverton Streets\) \(out through the stall\)/);
    const picks = real.calls.filter(c => c.kind === 'pick: expiry');
    assert.ok(picks.some(c => /which is coming to an end: it was only meant to last an hour\.\n/.test(c.prompt)), picks.map(c => c.prompt).join('\n---\n'));
    assert.ok(picks.some(c => /^- village_square_riverton_streets: Village Square \(Riverton Streets\) \(out through the stall\)$/m.test(c.prompt)));
    // Nothing the model gets carries the date, the "lasted 1h" or the message number.
    for (const t of [...real.calls.flatMap(c => [c.prompt, c.sys]), ...real.blocks.map(b => b.text)]) assert.doesNotMatch(t, /expired at|\(lasted |from message #/);
    // The entries: the fact and the way out are markers inside both.
    const kb = keep.blocks.map(b => b.text).join('\n'), kp = keep.calls.filter(c => c.kind === 'pick: expiry').map(c => c.prompt).join('\n');
    for (const id of ['narration.ended', 'narration.ended_unknown', 'narration.expiry_via']) assert.match(kb, new RegExp(`⟦${id.replace('.', '\\.')}⟧`), id);
    for (const id of ['narration.ended', 'narration.expiry_via']) assert.match(kp, new RegExp(`⟦${id.replace('.', '\\.')}⟧`), id);
    // The bookkeeping line is the expiry note in the Activity log of the chat it happened in.
    const notes = real.data.flatMap(d => (Array.isArray(d) ? d : [])).flatMap(m => Object.values(m?.extra?.worldscrawl_calls ?? {}).flat()).filter(n => n.kind === 'expiry');
    assert.ok(notes.some(n => /^Pop-up Stall expired at .+ \(lasted 1h, from message #1\)$/.test(n.reason)), JSON.stringify(notes));
});
test('R8 option labels and the op list: the shipped text reads as before, and each comes from its entry', { timeout: 120000 }, async () => {
    const { real, keep } = await both();
    const has = (kind, re) => assert.ok(real.calls.some(c => c.kind === kind && re.test(c.prompt + '\n' + c.sys)), `${kind}: ${re}`);
    has('pick: look target', /^- around: around here in general, nothing specific$/m);
    has('pick: look target', /^- window: out a window or opening with no exit$/m);
    has('pick: look target', /^- out: the out exit \(to Village Square\)$/m);
    has('pick: look target', /^- trapdoor: the trapdoor exit$/m);
    has('pick: door', /^- back: the back exit \(to Courtyard\)$/m);
    has('pick: bracket target', /^- up: the up exit \(to Upstairs Rooms\)$/m);
    has('intent', /^- out \(to Village Square, where you came from\)$/m);
    has('intent', /^- up \(to Upstairs Rooms\)$/m);
    has('pick: who', /^- nobody: nobody in particular$/m);
    has('pick: disposition', /- indifferent: the usual answer; no reason to feel strongly either way\n- unfriendly: cold, short or suspicious\n- friendly: warm, glad to see them\n- helpful: goes out of their way to help\n- hostile: wants to harm them\n/);
    const editTypes = DEF.prompts.find(e => e.id === 'change.edit_types').text;
    assert.ok(real.calls.some(c => c.kind === 'map edit: the change' && c.sys.includes(`Allowed ops (exactly what the map editor can do):\n${editTypes}\n`)));
    const keepHas = (kind, ids) => { const t = keep.calls.filter(c => c.kind === kind).map(c => c.prompt + c.sys).join('\n'); for (const id of ids) assert.ok(t.includes(MARK(id)), `${kind}: ${id}`); };
    keepHas('pick: look target', ['look.option_around', 'look.option_window', 'pick.exit', 'pick.exit_to']);
    keepHas('pick: door', ['pick.exit_to']);
    keepHas('pick: bracket target', ['pick.exit_to']);
    keepHas('intent', ['intent.exit_to', 'intent.exit_back']);
    keepHas('pick: who', ['npc.who_nobody']);
    keepHas('pick: disposition', ['npc.disposition_option.indifferent', 'npc.disposition_option.unfriendly', 'npc.disposition_option.friendly', 'npc.disposition_option.helpful', 'npc.disposition_option.hostile']);
    keepHas('map edit: the change', ['change.edit_types']);
});
