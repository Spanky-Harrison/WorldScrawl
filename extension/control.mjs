// Who the player drives (protagonist rework P1/P2b/P4). One chat-level stamp, ws_control {control: <cast id> | null}, in the NPC
// stamp list (extra.worldscrawl_npc) of the greeting (message 0, the starting pick) or of a user message (a hop, P2b/P4),
// never an assistant reply. The field is "control", not "id", so readers that group stamps by person (s.id) never count it
// as that person's change. It is stored with swipe: null, so it counts for every swipe of its message, and on the greeting
// it is copied into every greeting swipe's own extra, so swiping the greeting keeps the pick. viewpointAt folds the live
// ones: the latest at or before a message wins, a turned-off or deleted one falls back to the one before it, and none at
// all is director mode (null).
// P2b/P4: mid-chat picks queue a pending hop (keyed by chat id) that stamps ws_control + npc_stay (for the old protagonist)
// on the next user message, including hops into or out of Director mode (DIRECTOR / null).

import { NPC_KEY, NPC_STAMP_V, liveNpcStamps } from './npc.mjs';
import { LOC_KEY, placeStamp, positionOf, rekeyStamp } from './actors.mjs';

export const CONTROL_TYPE = 'ws_control';
export const DIRECTOR = '__director__';
const MOVE_KEY = 'worldscrawl_move';

const normTarget = id => (id === null || id === undefined || id === '' || id === DIRECTOR ? null : id);

/** The greeting (message 0): the engine's own notices aside, the chat's first message, an assistant message. */
const isGreeting = (chat, k) => k === 0 && !!chat[0] && chat[0].is_user !== true;

/** Whether message k may hold a control stamp: the greeting, or a user message. */
const canCarry = (chat, k) => !!chat?.[k] && (isGreeting(chat, k) || chat[k].is_user === true);

/** A new control stamp. A blank, DIRECTOR, or non-string id is director mode (null). */
export function controlStamp(id) {
    const t = normTarget(id);
    return { v: NPC_STAMP_V, type: CONTROL_TYPE, control: typeof t === 'string' && t.trim() ? t.trim() : null, swipe: null };
}

/** The live control stamp on message k, or undefined. */
export function controlOn(chat, k) {
    if (!canCarry(chat, k)) return undefined;
    let got;
    for (const s of liveNpcStamps(chat[k])) if (s.type === CONTROL_TYPE && s.swipe == null) got = s;
    return got;
}

/** The controlled cast id from message i on (the latest live stamp at or before i), or null (director mode). */
export function viewpointAt(chat, i) {
    if (!Array.isArray(chat)) return null;
    const end = Math.min(Number.isFinite(i) ? i : chat.length - 1, chat.length - 1);
    for (let k = end; k >= 0; k--) {
        const s = controlOn(chat, k);
        if (s) return typeof s.control === 'string' && s.control ? s.control : null;
    }
    return null;
}

/** The viewpoint at the end of the chat. */
export const viewpointNow = chat => viewpointAt(chat, (chat?.length ?? 0) - 1);

/** P1b-2: where the controlled character (V at message i) is after message i: {address, index}, or null (director mode, or not placed). */
export const vPositionOf = (chat, i) => positionOf(chat, i, viewpointAt(chat, i));

/** P4 (§3): in director mode, the scene and map centre on the place of the last story move at or before message i, or null. */
export function directorPositionAt(chat, i) {
    if (!Array.isArray(chat) || !chat.length) return null;
    const end = Math.min(Number.isFinite(i) ? i : chat.length - 1, chat.length - 1);
    for (let k = end; k >= 0; k--) {
        const to = chat[k]?.extra?.[MOVE_KEY]?.to;
        if (typeof to === 'string' && to.trim()) return { address: to.trim(), index: k };
    }
    return null;
}

/** Where the current scene is at message i: V's position when a character is controlled, else the last story move (director mode). */
export function scenePositionOf(chat, i) {
    const v = viewpointAt(chat, i);
    return v ? positionOf(chat, i, v) : directorPositionAt(chat, i);
}

/** P4 R2: the scene's place (address) at message i, or ''. In director mode before the first story move there is no
 *  stamped place yet; it is where the next story move after i started from (the starting room), or '' if none follows. */
export function sceneAddressAt(chat, i) {
    const p = scenePositionOf(chat, i);
    if (p?.address) return p.address;
    if (!Array.isArray(chat) || viewpointAt(chat, i)) return '';
    const end = Math.min(Number.isFinite(i) ? i : chat.length - 1, chat.length - 1);
    for (let k = end + 1; k < chat.length; k++) {
        const mv = chat[k]?.extra?.[MOVE_KEY];
        if (typeof mv?.to !== 'string' || !mv.to.trim()) continue;
        return typeof mv.from === 'string' ? mv.from.trim() : '';
    }
    return '';
}

/** Whether the chat has a user message yet. */
export const hasUserMessage = chat => Array.isArray(chat) && chat.some(m => m?.is_user === true);

/** Whether a starting Play-as pick may be made on the greeting: a chat is open, and no user message yet. */
export const canPick = chat => Array.isArray(chat) && chat.length > 0 && !hasUserMessage(chat);

/** P2b/P4: whether a mid-chat character/director hop may be queued (the story has started). */
export const canHop = chat => Array.isArray(chat) && hasUserMessage(chat);

/** P4: director mode is live; no control stamp means director mode, so a turn can always run. */
export function noPickReason() {
    return '';
}

/** The display name of a cast id, from cast pack records ({id, name}); the bare id when it is not in the cast. */
export function castName(cast, id) {
    if (!id) return '';
    const rec = (cast ?? []).find(r => r && r.id === id);
    return String(rec?.name ?? '').trim() || id;
}

/** P1b-2: the name on a cast id's record, or '' when no record has it. */
export function castRecName(cast, id) {
    if (!id) return '';
    return String((cast ?? []).find(r => r && r.id === id)?.name ?? '').trim();
}

/** Cast characters the picker offers: [{id, name}]. Only records that validated. Files marked playable: true come first (P1b),
 *  then by name. The flag only sorts; any cast character can be picked. */
export function pickable(cast) {
    const out = [];
    for (const r of cast ?? []) if (r && r.ok !== false && typeof r.id === 'string' && r.id && !out.some(o => o.id === r.id)) out.push({ id: r.id, name: castName(cast, r.id), playable: r.playable === true });
    out.sort((a, b) => (a.playable === b.playable ? a.name.localeCompare(b.name) : a.playable ? -1 : 1));
    return out.map(({ id, name }) => ({ id, name }));
}

/** Put the control stamp (replacing any earlier one) into one extra object, keeping its other stamps. */
function putControl(extra, id) {
    const list = (Array.isArray(extra[NPC_KEY]) ? extra[NPC_KEY] : []).filter(s => s?.type !== CONTROL_TYPE);
    list.push(controlStamp(id));
    extra[NPC_KEY] = list;
}

/**
 * Apply a Play-as pick at chat start (no I/O). The stamp goes on the greeting itself (message 0), so no message is added
 * after it and the greeting stays the last message, which keeps its swipe arrows. It is also written into every greeting
 * swipe's saved extra, so swiping to an alternate greeting keeps the pick. Changing the pick before the story starts
 * replaces the stamp (not a hop). Passing null, '' or DIRECTOR picks Director mode.
 * Returns { ok, msg (the greeting), id } or { ok:false, error }.
 * Once the chat has a user message, use queueHop / applyHop (P2b/P4).
 */
export function pickControl(chat, id, cast) {
    if (!Array.isArray(chat) || !chat.length) return { ok: false, error: 'Open a chat first.' };
    if (hasUserMessage(chat)) return { ok: false, error: 'Use a mid-chat hop once the story has started.' };
    const target = normTarget(id);
    if (target !== null && !pickable(cast).some(p => p.id === target)) return { ok: false, error: 'That character is not in this world\'s cast.' };
    const msg = chat[0];
    if (msg.is_user === true) return { ok: false, error: 'This chat has no greeting to put the pick on.' };
    const was = viewpointAt(chat, 0);
    // P1b-2/P4: the start position on the greeting is keyed by the picked character; a changed pick moves it (or drops it for Director).
    const rekey = extra => {
        if (!was || was === target || !extra[LOC_KEY]) return;
        if (target) {
            const st = rekeyStamp(extra[LOC_KEY], was, target);
            if (st) extra[LOC_KEY] = st; else delete extra[LOC_KEY];
        } else if (typeof extra[LOC_KEY] === 'object' && !Array.isArray(extra[LOC_KEY])) {
            const next = { ...extra[LOC_KEY] };
            delete next[was];
            if (Object.keys(next).length) extra[LOC_KEY] = next; else delete extra[LOC_KEY];
        }
    };
    msg.extra = msg.extra ?? {};
    rekey(msg.extra);
    putControl(msg.extra, target);
    for (const sw of Array.isArray(msg.swipe_info) ? msg.swipe_info : []) if (sw && typeof sw === 'object') { sw.extra = sw.extra ?? {}; rekey(sw.extra); putControl(sw.extra, target); }
    return { ok: true, msg, id: target };
}

// ---- P2b/P4: mid-chat character/director hopping (pending hop -> stamped on the next user message) ----
const pendingHops = new Map(); // chatKey -> cast id or DIRECTOR
const hopKeyOf = k => String(k ?? '');

/** The cast id (or DIRECTOR) queued for the next user message in this chat, or null. */
export function pendingHop(chatKey = '') {
    return pendingHops.get(hopKeyOf(chatKey)) || null;
}

/** Cancel any pending hop for this chat (or all chats when chatKey is null). */
export function clearPendingHop(chatKey = '') {
    if (chatKey === null) { pendingHops.clear(); return; }
    pendingHops.delete(hopKeyOf(chatKey));
}

/**
 * Queue a mid-chat hop (no stamp yet: takes effect on the next user message).
 * Passing null, '' or DIRECTOR queues a switch to Director mode.
 * Picking the mode/character already in control cancels any pending hop.
 * Returns { ok, id, pending, cancelled? } or { ok: false, error }.
 */
export function queueHop(chat, id, cast, chatKey = '') {
    if (!Array.isArray(chat) || !chat.length) return { ok: false, error: 'Open a chat first.' };
    if (!canHop(chat)) return { ok: false, error: 'Pick who you play on the greeting before the story starts.' };
    const target = normTarget(id);
    if (target !== null && !pickable(cast).some(p => p.id === target)) return { ok: false, error: 'That character is not in this world\'s cast.' };
    const now = viewpointNow(chat);
    if (target === now) {
        clearPendingHop(chatKey);
        return { ok: true, id: target, pending: null, cancelled: true };
    }
    const pend = target ?? DIRECTOR;
    pendingHops.set(hopKeyOf(chatKey), pend);
    return { ok: true, id: target, pending: pend };
}

/**
 * Stamp a pending hop onto user message `index`: ws_control { control: target, swipe: null }, npc_stay holding the old
 * protagonist at `oldPlace` so they do not snap-follow, and `newPlace` on worldscrawl_location for the new protagonist
 * when given. Passing null, '' or DIRECTOR hops into Director mode.
 * Returns { ok, msg, from, to, oldPlace, newPlace } or { ok: false, error }.
 */
export function applyHop(chat, index, id, cast, { oldPlace = '', newPlace = '' } = {}) {
    if (!Array.isArray(chat) || !Number.isInteger(index) || index < 1 || index >= chat.length) return { ok: false, error: 'No user message to stamp the hop on.' };
    const msg = chat[index];
    if (msg?.is_user !== true) return { ok: false, error: 'A hop can only be stamped on a user message.' };
    const target = normTarget(id);
    if (target !== null && !pickable(cast).some(p => p.id === target)) return { ok: false, error: 'That character is not in this world\'s cast.' };
    const from = viewpointAt(chat, index - 1);
    if (from === target) return { ok: false, error: target ? 'Already playing that character.' : 'Already in director mode.' };
    msg.extra = msg.extra ?? {};
    putControl(msg.extra, target);
    if (from && oldPlace) {
        const list = msg.extra[NPC_KEY].filter(s => !(s?.type === 'npc_stay' && s.id === from));
        list.push({ v: NPC_STAMP_V, type: 'npc_stay', id: from, place: oldPlace, swipe: null });
        msg.extra[NPC_KEY] = list;
    }
    if (target && newPlace) {
        const loc = placeStamp(msg.extra[LOC_KEY], target, newPlace);
        if (loc) msg.extra[LOC_KEY] = loc;
    }
    return { ok: true, msg, from, to: target, oldPlace: oldPlace || null, newPlace: newPlace || null };
}

/** On a user message that hopped control (between characters, or to/from Director mode), { from, to }; else null. */
export function hopAt(chat, index) {
    if (!Array.isArray(chat) || !Number.isInteger(index) || index < 1 || index >= chat.length) return null;
    if (chat[index]?.is_user !== true) return null;
    const cur = controlOn(chat, index);
    if (!cur) return null;
    const to = typeof cur.control === 'string' && cur.control ? cur.control : null;
    const prev = viewpointAt(chat, index - 1);
    if (prev === to) return null;
    return { from: prev, to };
}
