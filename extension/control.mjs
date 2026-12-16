// Who the player drives (protagonist rework P1). One chat-level stamp, ws_control {id: <cast id> | null}, in the NPC stamp
// list (extra.worldscrawl_npc) of a user message or of the engine's control carrier notice, never an assistant reply. It is
// stored with swipe: null, so it counts for every swipe of its message. viewpointAt folds the live ones: the latest at or
// before a message wins, a turned-off or deleted one falls back to the one before it, and none at all is director mode (null).
// P1: the pick is made only at chat start, before the first user message. Hops (a pick after that) land in P2.

import { NPC_KEY, NPC_STAMP_V, liveNpcStamps } from './npc.mjs';

export const CONTROL_TYPE = 'ws_control';
export const CONTROL_KIND = 'control';

/** The engine's control carrier: a small notice that is not an assistant reply and has no swipes. */
export const isControlCarrier = m => m?.extra?.worldscrawl_notice_kind === CONTROL_KIND;

/** Messages a control stamp may live on. */
const canCarry = m => !!m && (m.is_user === true || isControlCarrier(m));

/** A new control stamp. A blank or non-string id is director mode (null). */
export function controlStamp(id) {
    return { v: NPC_STAMP_V, type: CONTROL_TYPE, id: typeof id === 'string' && id.trim() ? id.trim() : null, swipe: null };
}

/** The live control stamp on one message, or undefined. */
export function controlOn(m) {
    if (!canCarry(m)) return undefined;
    let got;
    for (const s of liveNpcStamps(m)) if (s.type === CONTROL_TYPE && s.swipe == null) got = s;
    return got;
}

/** The controlled cast id from message i on (the latest live stamp at or before i), or null (director mode). */
export function viewpointAt(chat, i) {
    if (!Array.isArray(chat)) return null;
    const end = Math.min(Number.isFinite(i) ? i : chat.length - 1, chat.length - 1);
    for (let k = end; k >= 0; k--) {
        const s = controlOn(chat[k]);
        if (s) return typeof s.id === 'string' && s.id ? s.id : null;
    }
    return null;
}

/** The viewpoint at the end of the chat. */
export const viewpointNow = chat => viewpointAt(chat, (chat?.length ?? 0) - 1);

/** Whether the chat has a user message yet. The Play-as pick is open only before the first one (P1: no hops). */
export const hasUserMessage = chat => Array.isArray(chat) && chat.some(m => m?.is_user === true);

/** Before the story starts: only the greeting, plus the Play-as carrier when a character was picked (the Start button's test). */
export const beforeStory = chat => (chat ?? []).filter(m => !isControlCarrier(m)).length <= 1;

/** Whether a Play-as pick may be made now: WorldScrawl on, and no user message yet. */
export const canPick = chat => Array.isArray(chat) && chat.length > 0 && !hasUserMessage(chat);

/** The display name of a cast id, from cast pack records ({id, name}); the bare id when it is not in the cast. */
export function castName(cast, id) {
    if (!id) return '';
    const rec = (cast ?? []).find(r => r && r.id === id);
    return String(rec?.name ?? '').trim() || id;
}

/** Cast characters the picker offers, sorted by name: [{id, name}]. Only records that validated. */
export function pickable(cast) {
    const out = [];
    for (const r of cast ?? []) if (r && r.ok !== false && typeof r.id === 'string' && r.id && !out.some(o => o.id === r.id)) out.push({ id: r.id, name: castName(cast, r.id) });
    return out.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Apply a Play-as pick at chat start (no I/O). It stamps the control carrier notice after the greeting: it adds one when
 * there is none, or changes the stamp on it (changing the pick before the story starts is not a hop).
 * Returns { ok, msg (the carrier), added (true when the carrier is new), id } or { ok:false, error }.
 * Refused once the chat has a user message: hops land in P2.
 */
export function pickControl(chat, id, cast, { now = Date.now() } = {}) {
    if (!Array.isArray(chat) || !chat.length) return { ok: false, error: 'Open a chat first.' };
    if (hasUserMessage(chat)) return { ok: false, error: 'You can only pick who you play before the story starts. Switching characters mid-story comes later.' };
    if (id === null || id === undefined || id === '') return { ok: false, error: 'Director mode is not available yet: pick a character to play.' };
    if (!pickable(cast).some(p => p.id === id)) return { ok: false, error: 'That character is not in this world\'s cast.' };
    const name = castName(cast, id);
    let msg = chat.find(isControlCarrier), added = false;
    if (!msg) {
        msg = { name: 'WorldScrawl', is_user: false, is_system: true, send_date: now, mes: '', extra: { worldscrawl_notice: true, worldscrawl_notice_kind: CONTROL_KIND, [NPC_KEY]: [] } };
        chat.push(msg); added = true;
    }
    msg.extra = msg.extra ?? {};
    const list = (Array.isArray(msg.extra[NPC_KEY]) ? msg.extra[NPC_KEY] : []).filter(s => s?.type !== CONTROL_TYPE);
    list.push(controlStamp(id));
    msg.extra[NPC_KEY] = list;
    msg.mes = playingLine(name);
    return { ok: true, msg, added, id };
}

/** The carrier's text. */
export const playingLine = name => 'Playing as ' + name + '.';
