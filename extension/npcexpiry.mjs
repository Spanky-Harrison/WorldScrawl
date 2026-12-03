// Temporary person changes that ran out. Place expiries come from the map's patches (expiredBetween);
// people keep theirs as stamps on messages (appearance owners with start/lasts; facts have no end).
// The engine drops an elapsed one from the replay by itself; this module names it, so the narrator,
// the tracker, the chat notice and a wait's summary all hear about it once.
import { liveNpcStamps } from './npc.mjs';
import { render as P } from './shared.mjs';
import { capFirst, handleOf, knows, shownName } from './names.mjs';
import { importedOwners, isOwnerStamp, readBaselineMap, targetLabel } from './replay.mjs';

export const NPC_EXPIRED_KIND = 'npc_expired';
const isStory = m => !!m && !m.is_user && !m.is_system;
const stampsOf = m => liveNpcStamps(m, m?.swipe_id ?? 0); // D3: a v1 stamp never expires into a wore-off notice
const clip = (t, n) => { t = String(t ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

/** What a change is called on the notice: its intent, else its text (an item's name for a worn/carried/mark text), else the stamp's own intent, else the field it changed. */
export function effectWhat(c, intent = '') {
    const t = c?.text;
    const text = typeof t === 'string' ? t : t && typeof t === 'object' ? (t.text || t.garment || t.name || t.id || '') : '';
    return clip(c?.intent || text || intent || (c?.target ? `a change to ${targetLabel(c.target).toLowerCase()}` : ''), 160) || 'a change to how they look';
}

/**
 * Temporary person changes that run out after game time `before` and by `after` (seconds), in the order they end:
 * [{key, id, kind: 'appearance', what, ends, msg}]. An appearance owner carries its own start. `clock` is unused (kept for the callers' shape).
 * The effects a cast file brought in (importedOwners: no message, start with the chat) are walked too, keyed `imp:<id>:<index>`.
 * Only people already in the pinned baseline (replayed in this chat) are walked; the key is index-based and fresh-chat-only.
 */
export function personExpiriesBetween(chat, before, after, clock) {
    const out = [];
    if (!Number.isFinite(after)) return out;
    const push = (s, key, msg) => {
        if (!isOwnerStamp(s) || !s.committed || !(s.lasts > 0) || !Number.isFinite(s.start)) return;
        const ends = s.start + s.lasts * 60;
        if (ends > before && ends <= after) out.push({ key, id: s.id, kind: 'appearance', what: effectWhat(s.committed, s.intent), ends, msg });
    };
    (chat ?? []).forEach((m, i) => { for (const s of stampsOf(m)) push(s, `own:${s.owner || s.identity?.owner}`, i); });
    for (const id of Object.keys(readBaselineMap(chat))) for (const s of importedOwners(chat, id)) push(s, s.owner, 0);
    return out.sort((a, b) => a.ends - b.ends);
}

/**
 * The stretch of game time the next story reply (or the tracker reading reply `end`) has not narrated yet:
 * from just before the latest story reply before `end`, to message `end`. A change that ran out before the
 * narrator last spoke is old news; one that ran out on that reply's own wait, or after it, is not.
 */
export function expiryWindow(chat, end, clock) {
    let last = -1;
    for (let i = Math.min(end, (chat?.length ?? 0)) - 1; i >= 0; i--) if (isStory(chat[i])) { last = i; break; }
    let after = NaN, before = -Infinity;
    try { after = clock(end); } catch { after = NaN; }
    if (last >= 1) { try { const b = clock(last - 1); if (Number.isFinite(b)) before = b; } catch { /* no clock */ } }
    return { before, after };
}

/** How to name the person: the real name, plus how the player knows them while the name is unknown. */
export function whoText(n, party = 'the player') {
    const name = n?.name || n?.id || 'someone';
    if (n && !knows(n).known && n.unknownAs) return `${name} (known to ${party} only as "${n.unknownAs}")`;
    return name;
}

/** Each expiry with the person as they are now (live Body/Outfit/Looks after the revert). `person(id)` folds them. */
export function describeExpiries(items, person, party) {
    return (items ?? []).flatMap(it => {
        const n = person(it.id);
        if (!n) return [];
        return [{ ...it, name: n.name || it.id, who: whoText(n, party), shown: shownName(n), handle: handleOf(n.id || it.id), looks: n.looks || '', body: n.body || '', outfit: n.outfit || '' }]; // name-ok: the chat notice (player-facing); the model gets shown
    });
}

/** "the temporary change "turned into a gnoll" on Hesk": one item, for lists (a wait's summary, the tracker). */
export const changeLabel = it => `the temporary change "${it.what}" on ${it.who || it.name || it.id}`;

/** The chat notice text, worded like a place expiry's "[Engine: ...]" line. */
export function expiryNoticeText(items) {
    const parts = (items ?? []).map(it => `${it.who}: "${it.what}" ran out.${it.kind === 'appearance' && it.looks ? ` Looks now: ${it.looks}` : ''}`.replace(/\.\.$/, '.'));
    return `[Engine: ${parts.join(' ')}]`;
}

/** The narrator's one-time note: who changed back, and what they look like now, so the next reply gets it right
 *  (narration.person_wore_off; R5 N5: "as they were before", in the narrator's own labels). */
export function expiryNarratorNote(items, party = 'the player') {
    if (!items?.length) return '';
    const lines = items.map(it => {
        const now = [it.looks && P('narration.npc_looks', { looks: it.looks }), it.body && P('narration.npc_body', { body: it.body }), it.outfit && P('narration.npc_wearing', { outfit: it.outfit })].filter(Boolean).map(t => /[.!?]$/.test(t) ? t : `${t}.`).join(' ').replace(/\.\./g, '.');
        return P('narration.person_wore_off_line', { name: capFirst(it.shown || it.who), intent: it.what, appearance: now ? ` ${P('narration.person_looks_now', { looks: now })}` : '' });
    });
    return P('narration.person_wore_off', { lines: lines.join('\n'), party });
}

/** The tracker's list of what the engine already did, so a story that narrates it is not reported again. */
export function trackerExpiryLines(items) {
    if (!items?.length) return '(none)';
    return items.map(it => P('npc.tracker_expired', { name: capFirst(it.shown || it.name), handle: it.handle || it.id, intent: it.what, shown: it.shown || it.who || it.name || it.id })).join('\n');
}

/** Keys of the expiries a notice in this chat already announced (people, and timed place changes: patches.mjs). */
export function noticedExpiries(chat) {
    const out = new Set();
    for (const m of chat ?? []) {
        const list = m?.extra?.worldscrawl_notice_kind === NPC_EXPIRED_KIND ? m.extra.worldscrawl_notice_people : m?.extra?.worldscrawl_notice_kind === 'place_expired' ? m.extra.worldscrawl_notice_places : null;
        for (const p of list ?? []) if (p?.key) out.add(`${p.key}@${p.ends}`);
    }
    return out;
}
export const expiryKey = it => `${it.key}@${it.ends}`;
