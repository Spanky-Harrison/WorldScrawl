// Who the player drives (protagonist rework P1). One chat-level stamp, ws_control {control: <cast id> | null}, in the NPC
// stamp list (extra.worldscrawl_npc) of the greeting (message 0, the starting pick) or of a user message (a hop, from P2),
// never an assistant reply. The field is "control", not "id", so readers that group stamps by person (s.id) never count it
// as that person's change. It is stored with swipe: null, so it counts for every swipe of its message, and on the greeting
// it is copied into every greeting swipe's own extra, so swiping the greeting keeps the pick. viewpointAt folds the live
// ones: the latest at or before a message wins, a turned-off or deleted one falls back to the one before it, and none at
// all is director mode (null).
// P1: the pick is made only at chat start, before the first user message. Hops (a pick after that) land in P2.

import { NPC_KEY, NPC_STAMP_V, liveNpcStamps } from './npc.mjs';
import { LOC_KEY, positionOf, rekeyStamp } from './actors.mjs';

export const CONTROL_TYPE = 'ws_control';

/** The greeting (message 0): the engine's own notices aside, the chat's first message, an assistant message. */
const isGreeting = (chat, k) => k === 0 && !!chat[0] && chat[0].is_user !== true;

/** Whether message k may hold a control stamp: the greeting, or a user message. */
const canCarry = (chat, k) => !!chat?.[k] && (isGreeting(chat, k) || chat[k].is_user === true);

/** A new control stamp. A blank or non-string id is director mode (null). */
export function controlStamp(id) {
    return { v: NPC_STAMP_V, type: CONTROL_TYPE, control: typeof id === 'string' && id.trim() ? id.trim() : null, swipe: null };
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

/** P1b-2: where the controlled character (V at message i) is after message i: {address, index}, or null (no pick, or not placed). */
export const vPositionOf = (chat, i) => positionOf(chat, i, viewpointAt(chat, i));

/** Whether the chat has a user message yet. The Play-as pick is open only before the first one (P1: no hops). */
export const hasUserMessage = chat => Array.isArray(chat) && chat.some(m => m?.is_user === true);

/** Whether a Play-as pick may be made now: a chat is open, and either no user message yet or no pick at all (P1b-2: a story
 *  can't run without one, so a chat that has none can still make its starting pick). */
export const canPick = chat => Array.isArray(chat) && chat.length > 0 && (!hasUserMessage(chat) || !viewpointNow(chat));

/** P1b-2: why a turn can't run (no pick: director mode is not available yet), or '' when it can. */
export function noPickReason(chat, cast) {
    if (viewpointNow(chat)) return '';
    return pickable(cast).length ? 'Pick who you play (Play as, under the greeting) before the story starts.'
        : 'This world has no cast characters to play yet. Add one to the cast, then pick who you play.';
}

/** The display name of a cast id, from cast pack records ({id, name}); the bare id when it is not in the cast. */
export function castName(cast, id) {
    if (!id) return '';
    const rec = (cast ?? []).find(r => r && r.id === id);
    return String(rec?.name ?? '').trim() || id;
}

/** P1b-2: the name on a cast id's record, or '' when no record has it (a pick whose cast file is gone reads as no name:
 *  whoMoves and {pc} fall back to the persona, as before a pick). */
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
 * replaces the stamp (not a hop).
 * Returns { ok, msg (the greeting), id } or { ok:false, error }.
 * Refused once the chat has a user message and a pick: hops land in P2. A chat with no pick at all may still pick (P1b-2).
 */
export function pickControl(chat, id, cast) {
    if (!Array.isArray(chat) || !chat.length) return { ok: false, error: 'Open a chat first.' };
    if (hasUserMessage(chat) && viewpointNow(chat)) return { ok: false, error: 'You can only pick who you play before the story starts. Switching characters mid-story comes later.' };
    if (id === null || id === undefined || id === '') return { ok: false, error: 'Director mode is not available yet: pick a character to play.' };
    if (!pickable(cast).some(p => p.id === id)) return { ok: false, error: 'That character is not in this world\'s cast.' };
    const msg = chat[0];
    if (msg.is_user === true) return { ok: false, error: 'This chat has no greeting to put the pick on.' };
    const was = viewpointAt(chat, 0);
    // P1b-2: the start position on the greeting is keyed by the picked character; a changed pick moves it to the new one.
    const rekey = extra => { if (was && was !== id && extra[LOC_KEY]) { const st = rekeyStamp(extra[LOC_KEY], was, id); if (st) extra[LOC_KEY] = st; else delete extra[LOC_KEY]; } };
    msg.extra = msg.extra ?? {};
    rekey(msg.extra);
    putControl(msg.extra, id);
    for (const sw of Array.isArray(msg.swipe_info) ? msg.swipe_info : []) if (sw && typeof sw === 'object') { sw.extra = sw.extra ?? {}; rekey(sw.extra); putControl(sw.extra, id); }
    return { ok: true, msg, id };
}
