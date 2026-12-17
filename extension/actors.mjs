// Per-actor positions, keyed by cast id. There is no stored party: a party is the character the player controls (V, from the
// ws_control pick: control.mjs viewpointAt) plus whoever is following them. There is no default actor: callers pass V.
//
// A location stamp (message.extra.worldscrawl_location) is { castId: address }: the actors that stamp moved. Actors not
// mentioned keep their earlier position. Fresh chats only: anything else (a bare string) is not a stamp. positionsAt is a
// per-chat memo of a full replay of those stamps, the same idea as clockAt: a changed stamp rebuilds from there, and the
// memo must match the replay.

export const LOC_KEY = 'worldscrawl_location';

const isAddr = v => typeof v === 'string' && v.length > 0;
const isId = v => typeof v === 'string' && v.length > 0;

/** One message's location stamp as {actorId: address}, or null when it isn't one. */
export function readPositions(stamp) {
    if (stamp !== null && typeof stamp === 'object' && !Array.isArray(stamp)) {
        const out = {};
        for (const [k, v] of Object.entries(stamp)) if (k && isAddr(v)) out[k] = v;
        return Object.keys(out).length ? out : null;
    }
    return null;
}

/** One actor's address on this stamp, or null. */
export const addressOf = (stamp, actor) => (isId(actor) ? readPositions(stamp)?.[actor] ?? null : null);

/** Addresses the party (the ids given: V, then their followers) occupies on this stamp, without repeats. */
export function partyAddresses(stamp, party = []) {
    const p = readPositions(stamp);
    if (!p) return [];
    const out = [];
    for (const id of party ?? []) if (isId(id) && p[id] && !out.includes(p[id])) out.push(p[id]);
    return out;
}

/** Value to store: always an object keyed by actor id (sorted), or null when empty. */
export function positionStamp(positions) {
    const entries = Object.entries(positions ?? {}).filter(([k, v]) => isId(k) && isAddr(v));
    entries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    return entries.length ? Object.fromEntries(entries) : null;
}

/** Set one actor on an existing stamp. Does not mutate the stamp. */
export function placeStamp(stamp, actor, address) {
    const cur = { ...(readPositions(stamp) ?? {}) };
    if (!isId(actor)) return positionStamp(cur);
    if (isAddr(address)) cur[actor] = address;
    else delete cur[actor];
    return positionStamp(cur);
}

/** Move one actor's entry on a stamp to another id (a Play-as pick changed before the story starts). Does not mutate. */
export function rekeyStamp(stamp, from, to) {
    const cur = { ...(readPositions(stamp) ?? {}) };
    if (!isId(from) || !isId(to) || from === to || !cur[from]) return positionStamp(cur);
    cur[to] = cur[from];
    delete cur[from];
    return positionStamp(cur);
}

const cloneMap = m => {
    const out = {};
    for (const [k, v] of Object.entries(m ?? {})) out[k] = { address: v.address, index: v.index };
    return out;
};

/** Positions in effect after message `index`, by replaying every stamp. No memo. */
export function replayPositions(chat, index) {
    if (!Array.isArray(chat)) return {};
    const end = Math.min(index, chat.length - 1);
    const out = {};
    for (let i = 0; i <= end; i++) {
        const got = readPositions(chat[i]?.extra?.[LOC_KEY]);
        if (!got) continue;
        for (const [id, address] of Object.entries(got)) out[id] = { address, index: i };
    }
    return out;
}

const stampKey = m => {
    const s = m?.extra?.[LOC_KEY];
    if (s !== null && typeof s === 'object' && !Array.isArray(s)) return `o:${Object.keys(s).sort().map(k => `${k}=${s[k]}`).join('\0')}`;
    return '';
};

// Per chat array, like clockAt. keys[i] is the stamp on message i; maps[i] is positions after that message.
const posCache = new WeakMap();

/**
 * Positions in effect after message index (inclusive): { actorId: { address, index } }.
 * index on each entry is the message that last placed that actor. Redirects are the caller's job.
 * The memo matches replayPositions; editing a stamp rebuilds from that message on.
 */
export function positionsAt(chat, index) {
    if (!Array.isArray(chat)) return {};
    const end = Math.min(index, chat.length - 1);
    if (end < 0) return {};
    let c = posCache.get(chat);
    if (!c) posCache.set(chat, c = { keys: [], maps: [] });
    let stale = false;
    for (let i = 0; i <= end; i++) {
        const key = stampKey(chat[i]);
        if (!stale && c.keys[i] === key && c.maps[i]) continue;
        stale = true;
        const next = i === 0 ? {} : cloneMap(c.maps[i - 1] ?? {});
        const got = readPositions(chat[i]?.extra?.[LOC_KEY]);
        if (got) for (const [id, address] of Object.entries(got)) next[id] = { address, index: i };
        c.keys[i] = key;
        c.maps[i] = next;
    }
    if (stale) { c.keys.length = end + 1; c.maps.length = end + 1; }
    return cloneMap(c.maps[end]);
}

/** One actor's position after message index, or null (also null with no actor: no default). */
export function positionOf(chat, index, actor) {
    if (!isId(actor)) return null;
    const hit = positionsAt(chat, index)[actor];
    return hit ? { address: hit.address, index: hit.index } : null;
}

/** Earlier stamped addresses for one actor before message before, newest first, without repeats. */
export function actorHistory(chat, before, actor) {
    const out = [], end = Math.min(before, chat?.length ?? 0);
    if (!isId(actor)) return out;
    for (let i = end - 1; i >= 0 && out.length < 200; i--) {
        const a = readPositions(chat[i]?.extra?.[LOC_KEY])?.[actor];
        if (a && !out.includes(a)) out.push(a);
    }
    return out;
}
