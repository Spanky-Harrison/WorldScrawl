// NPC records, stamps and context slices. The server stores nothing during play: a cast file is the
// template, and every change is a stamp on the message (extra.worldscrawl_npc), per swipe.
// Schedules resolve through the same kind of redirect a player position uses. A bad entry is marked, never thrown.

import { viewpointAt } from './control.mjs';
import { positionOf } from './actors.mjs';
import { npc, render as P, outfit as O, silhouette as SIL } from './shared.mjs';
import { outfitData } from './outfitdata.mjs';
import { DIRECTOR, capFirst, figureFor, handleOf, hasSeenThrough, isDirectorViewer, isFigureMasked, knows, maskedAs, renderDisguisedMemory, secretIdentity, selfId, shownName } from './names.mjs';
import { durationWords } from './words.mjs';
import { APPEARANCE_FIELDS, alreadyShown, appearanceFieldsChanged, appearanceIntent, judgeAppearance, junkAppearanceIntent, noopAppearance, readAppearanceAnswer, sameAppearanceBase, classifyAppearanceReply, featureText, renderValue, firstClause, suggestGistFrom, fallbackLooks } from './npceffects.mjs';
import { REVIEW_ROWS, composeRecords, endsOf, importedOwners, isOwnerStamp, pinBaseline, projectAppearance, readBaselineMap, redressCutOf, redressed, isSceneOutfit, REDRESS_TYPE, reviewFields, targetLabel } from './replay.mjs';
export { APPEARANCE_FIELDS, alreadyShown, appearanceFieldsChanged, appearanceIntent, judgeAppearance, junkAppearanceIntent, noopAppearance, readAppearanceAnswer, sameAppearanceBase, classifyAppearanceReply, featureText, renderValue, firstClause, suggestGistFrom };

const { APPEARANCE_MAX, CAPS, DISPOSITIONS, MEMORY_CAP, NPC_ID, NPC_STATUSES, NOWHERE, exportRecord, authorRecord, canHear, condKey, readRecordFields, scheduleLine, areaPick, blockSpan, blockStartOf, isMight, isNowhere, isObj, matchEnum, mightKey, nameIn, normName, npcTokenIds, parseHm, pickFromTable, readMightEntry, resolveNear, resolveSchedulePlace, secretKey, str, wanderChain } = npc;
export { secretKey, condKey, canHear, NPC_STATUSES };

export const NPC_KEY = 'worldscrawl_npc';

export const FOUND_KEY = 'worldscrawl_found';


export const SUGGEST_AFTER = 3;

export const READBACK_CAP = 24;

export const STAY_SECONDS = 3600;

const LADDER = DISPOSITIONS;

/** Per disposition stamp, what the fold did with it: {from: the value it started from, to: the value it set}. Filled by
 *  the fold (applyStamp), read by claimResult (was it applied as the ladder allows?) and stampSummary (what the card says). */
const DISPOSITION_FOLDS = new WeakMap();
export const dispositionFold = stamp => (stamp && typeof stamp === 'object' ? DISPOSITION_FOLDS.get(stamp) ?? null : null);

/**
 * Card text fields a stamp can set: the v2 path -> its folded key (one name set; no aliases). appearance.gist, .notes and
 * outfit.note are the interim appearance fields (looks, body, outfit) until M2 keys them.
 */
export const CARD_FIELDS = { 'identity.role': 'role', 'identity.gist': 'gist', pronouns: 'pronouns', kind: 'npcKind', unknownAs: 'unknownAs',
    'personality.manner': 'manner', 'personality.speech': 'speech', 'personality.says': 'says', 'personality.wants': 'wants',
    'appearance.gist': 'looks', 'appearance.notes': 'body', 'outfit.note': 'outfit' };
/** The cap of each folded card field (characters). */
const FIELD_CAP = { role: CAPS.role, gist: CAPS.gist, pronouns: CAPS.pronouns, npcKind: CAPS.kind, unknownAs: 80, manner: CAPS.manner, speech: CAPS.speech, says: CAPS.says, wants: CAPS.wants, looks: CAPS.looks, body: CAPS.notes, outfit: CAPS.outfitNote };

export const NPC_WARN_KEY = 'worldscrawl_npcwarn';
/**
 * Whether a narrator stamp is visible on the folded person.
 * 'waiting' is a lasting change still on its Approve notice. 'missed' is a claim that is not on the card.
 * Appearance counts as landed once the effect is on the person (a pending rebuild is still that effect).
 */
export function claimResult(npc, stamp) {
    if (!stamp || typeof stamp !== 'object') return 'missed';
    if (stamp.pending === true) return 'waiting';
    if (!npc) return 'missed';
    if (stamp.type === 'npc_fact') {
        const field = String(stamp.field ?? 'fact');
        const text = String(stamp.text ?? '').trim();
        if (!text) return 'missed';
        if (CARD_FIELDS[field]) return String(npc[CARD_FIELDS[field]] ?? '').trim() === text ? 'landed' : 'missed';
        if (field === 'secrets') return (npc.secrets ?? []).some(x => String(x?.text ?? '').trim() === text) ? 'landed' : 'missed';
        return (npc.facts ?? []).some(f => String(f).trim() === text) ? 'landed' : 'missed';
    }
    if (stamp.type === 'npc_reveal') { // P5/M6a: the secret is (or, a player edit, is no longer) known to that cast actor
        const who = String(stamp.to ?? '').trim();
        if (!who) return 'missed';
        const x = (npc.secrets ?? []).find(y => secretKey(y) === stamp.secret);
        return x && secretKnown(x, who, npc.id) === (stamp.known !== false) ? 'landed' : 'missed';
    }
    if (stamp.type === 'npc_bond') {
        const text = String(stamp.text ?? '').trim();
        return text && String(npc.relations?.[stamp.who]?.bond ?? '').trim() === text ? 'landed' : 'missed';
    }
    if (stamp.type === 'npc_memory') {
        const note = String(stamp.note ?? '').trim();
        return note && (npc.memory ?? []).some(m => String(m).trim() === note) ? 'landed' : 'missed';
    }
    if (stamp.type === 'npc_disposition') {
        const who = stamp.who;
        // The ladder moves one step unless the stamp is dramatic: the expected value is that clamp from where the fold started.
        const fold = dispositionFold(stamp);
        const expected = fold ? clampDisposition(fold.from, stamp.value, !!stamp.dramatic) : stamp.value;
        return npc.relations?.[who]?.attitude === expected ? 'landed' : 'missed';
    }
    if (stamp.type === 'npc_appearance' || stamp.type === 'npc_baseline') {
        if (stamp.candidate && !stamp.committed) return 'waiting';
        if (!stamp.committed) return 'missed';
        const lasting = !(stamp.lasts > 0);
        const inLasting = (npc.lastingOps ?? []).some(o => o.owner === stamp.owner);
        const inLive = (npc.liveOps ?? []).some(o => o.owner === stamp.owner);
        if (lasting) return inLasting ? 'landed' : 'missed';
        return inLive ? 'landed' : 'missed';
    }
    return 'landed';
}
/** The warning line when a claimed person update is not on the card. */
export function claimMissText(stamp, who = '') {
    const name = who || stamp?.id || 'someone';
    return `Warning: a person update for ${name} did not land on the card.`;
}
/** Warning lines for stamps that were applied and are not waiting, but are not on `npc`. */
export function claimWarnings(npc, stamps) {
    const who = npc?.name || '';
    const out = [];
    for (const s of stamps ?? []) {
        if (claimResult(npc, s) !== 'missed') continue;
        out.push(claimMissText(s, who || s?.id || ''));
    }
    return out;
}

const DAY_MINUTES = 1440;

/** Remember's memory lines: one short line each (240, like an npc_memory stamp), no empty or repeated lines, at most MEMORY_CAP. */
const memoryList = v => (Array.isArray(v) ? [...new Set(v.map(x => (typeof x === 'string' ? x.trim().slice(0, 240).trim() : '')).filter(Boolean))].slice(0, MEMORY_CAP) : []);
const cleanList = (v, cap) => (Array.isArray(v) ? v.map(x => (typeof x === 'string' ? x.trim().slice(0, 200) : '')).filter(Boolean).slice(0, cap) : []);

const clone = v => (v == null ? v : JSON.parse(JSON.stringify(v)));

/** 0-99, stable for the same seed (shared/npc.mjs). Every schedule roll seeds from an actual start time, so a swipe cannot flip it. */
export const hashRoll = seed => npc.hashRoll(seed);

/** True when `minutes` sits in [from, to). A window that passes midnight wraps. No times means always. */
export function inTimeWindow(minutes, from, to, dayMinutes = DAY_MINUTES) {
    if (from == null && to == null) return true;
    const start = from ?? 0, end = to ?? dayMinutes;
    if (start === end) return true;
    if (start < end) return minutes >= start && minutes < end;
    return minutes >= start || minutes < end;
}

/** True when room address `here` is the mapped place `near` (a room, anywhere in that subregion, or anywhere in that region). */
export function withinNear(here, near) {
    if (!here || !near || near.kind !== 'map') return false;
    if (near.scope === 'room') return here === near.address;
    if (near.scope === 'subregion') return here === near.address || here.startsWith(`${near.address}/`);
    if (near.scope === 'region') return here.split(':')[0] === near.address;
    return false;
}

const nearOf = (entry, env) => resolveNear(entry?.near, env?.index ? { ...env.index, exists: env.exists ?? env.index.exists, relocate: env.relocate ?? env.index.relocate ?? {} } : null);

const dayOf = env => env?.dayMinutes ?? DAY_MINUTES;
/** Absolute game minutes of a clock: day number times minutes per day, plus the minute of the day. */
export const absMinutes = (clock, env) => (Number.isFinite(clock?.day) ? clock.day : 0) * dayOf(env) + (clock?.minutes ?? 0);
/** A clock ({day, hour, minute, minutes}) for absolute game minute `t`. */
export function clockAtMinutes(t, env) {
    const D = dayOf(env), day = Math.floor(t / D), m = t - day * D;
    return { day, hour: Math.floor(m / 60), minute: m % 60, minutes: m };
}
const hhmmOf = m => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/**
 * What a might option can put someone in on the live map, before any roll: {kind: 'room', address, how} (a room, after the
 * usual redirects; a private room named outright counts), {kind: 'area', address, name, rooms} (the live public rooms of
 * that subregion or region: a private one needs the schedule to name it, unless `anywhere` is set on the block), {kind: 'offmap', near} (a stub place or plain
 * text), or {kind: 'away', note?} (nowhere, a gone room, an unknown address). The one resolver the roll (mightPlace),
 * [find] and Who's here share.
 */
function optionRooms(opt, env, anywhere = false) {
    if (!opt || isNowhere(opt.text)) return { kind: 'away' };
    const text = opt.text;
    const r = resolveSchedulePlace(text, env ?? {});
    if (r.ok) return { kind: 'room', address: r.address, how: r.how };
    if (r.how === 'expired') return { kind: 'away', note: `${text} is gone from the map, so away this time.` };
    const idx = env?.index;
    const scope = idx?.subs?.has?.(text) ? 'subregion' : idx?.regions?.has?.(text) ? 'region' : null;
    if (scope) {
        const area = { kind: 'map', scope, address: text };
        const live = env?.exists ?? idx.exists;
        const rooms = [...(idx.rooms ?? [])].filter(a => (!live || live(a)) && withinNear(a, area) && (anywhere || !idx.privates?.has?.(a))).sort();
        return { kind: 'area', address: text, name: idx.nameOf?.(text) ?? text, rooms };
    }
    const stub = idx?.stubs?.get?.(text);
    if (stub) return { kind: 'offmap', near: { kind: 'stub', id: text, name: stub.name || text, about: stub.about || '', lore: stub.lore || '' } };
    if (text.includes(':')) return { kind: 'away', note: `${text} is not on the map, so away this time.` };
    return { kind: 'offmap', near: { kind: 'text', text } };
}
/** True when might option `opt` can put someone in room `place` (optionRooms: the room itself, or one of an area's public rooms; any room with `anywhere`). */
const optionHas = (opt, place, env, anywhere = false) => { const o = optionRooms(opt, env, anywhere); return o.kind === 'room' ? o.address === place : o.kind === 'area' && o.rooms.includes(place); };

/**
 * Where a might option puts someone for a block or segment starting at absolute minute `s`: {address, offmap, how, near?, area?, note?}.
 * A room goes through the usual redirects (gone: away, with a note). An area picks its highest-scoring live public room
 * (none: away, with a note). A stub place or plain text is off the map. Nowhere is away.
 */
function mightPlace(opt, base, s, env, anywhere = false) {
    const away = note => ({ address: null, offmap: true, how: 'nowhere', near: { kind: 'none' }, ...(note ? { note } : {}) });
    const o = optionRooms(opt, env, anywhere);
    if (o.kind === 'room') return { address: o.address, offmap: false, how: o.how };
    if (o.kind === 'area') {
        const hit = areaPick(base, s, o.rooms);
        if (!hit) return away(`No ${anywhere ? '' : 'public '}room in ${o.name} to pick, so away this time.`);
        return { address: hit.address, offmap: false, how: 'area', area: { address: o.address, name: o.name, of: hit.of } };
    }
    if (o.kind === 'offmap') return { address: null, offmap: true, how: 'offmap', near: o.near };
    return away(o.note);
}

/**
 * A might block at absolute minute `now` (inside its window): {kind: 'might', entry, key, blockStart, blockEnd, segStart, segEnd,
 * roll, pick, address|null, offmap, how, near?, area?, note?, activity}. A normal block rolls once at its start; a wandering one
 * walks its chain of 15-60 minute segments, each rolling its own place on the same table.
 */
export function mightAt(npc, entry, now, env) {
    const D = dayOf(env);
    const key = mightKey(entry), base = `${npc?.id ?? ''}|${key}`;
    const blockStart = blockStartOf(entry.fromMin, now, D);
    const blockEnd = blockStart + blockSpan(entry.fromMin, entry.toMin, D);
    let segStart = blockStart, segEnd = blockEnd, roll;
    if (entry.wandering) {
        const seg = wanderChain(base, blockStart, blockEnd, now).at(-1);
        segStart = seg.start; segEnd = seg.end; roll = seg.roll;
    } else roll = hashRoll(`block|${base}|${blockStart}`);
    const opt = pickFromTable(entry.options ?? [], roll); // an option not on the live map yet resolves to away in mightPlace
    return { kind: 'might', entry, key, blockStart, blockEnd, segStart, segEnd, roll, pick: opt && !isNowhere(opt.text) ? opt.text : NOWHERE,
        activity: entry.activity, where: '', ...mightPlace(opt, base, segStart, env, entry.anywhere === true) };
}

/**
 * The appearance stamp that covers this might block, or null: the latest one for the block. On a wandering block a turn-up
 * covers its segment only; a [find] (`whole`) covers the rest of the block, through every segment.
 */
export function appearanceFor(npc, sched) {
    if (sched?.kind !== 'might') return null;
    return [...(npc?.appearances ?? [])].reverse().find(a => a.blockStart === sched.blockStart && (!sched.entry.wandering || a.whole || a.segStart === sched.segStart)) ?? null;
}

/**
 * The schedule entry in force at `clock`. A might block whose window holds now comes first (it beats an overlapping is-at
 * entry, and is never a fallback outside its window). Then is-at entries: matching timed, open, then the other timed ones.
 * A placeless entry is off the map (address null) unless a found stamp for its `where` label names a room.
 */
export function scheduleAt(npc, clock, env) {
    const all = (npc?.schedule ?? []).filter(e => e && !e.broken);
    if (!all.length) return null;
    const minutes = clock?.minutes ?? 0;
    const day = env?.dayMinutes ?? DAY_MINUTES;
    const might = all.find(e => isMight(e) && e.fromMin != null && e.toMin != null && inTimeWindow(minutes, e.fromMin, e.toMin, day));
    if (might) return mightAt(npc, might, absMinutes(clock, env), env);
    const entries = all.filter(e => !isMight(e));
    const timed = entries.filter(e => e.fromMin != null || e.toMin != null);
    const open = entries.filter(e => e.fromMin == null && e.toMin == null);
    const matching = timed.filter(e => inTimeWindow(minutes, e.fromMin, e.toMin, day));
    const order = [...matching, ...open, ...timed.filter(e => !matching.includes(e))];
    for (const entry of order) {
        if (!entry.place) {
            const where = entry.where ?? '';
            const near = nearOf(entry, env);
            const hit = npc.found?.[where];
            if (hit?.place) {
                const r = resolveSchedulePlace(hit.place, env);
                if (r.ok) return { address: r.address, how: 'found', activity: entry.activity, entry, kind: 'schedule', where, near, offmap: false };
            }
            return { address: null, offmap: true, how: 'offmap', activity: entry.activity, entry, kind: 'schedule', where, near };
        }
        const r = resolveSchedulePlace(entry.place, env);
        if (r.ok) return { address: r.address, how: r.how, activity: entry.activity, entry, kind: 'schedule' };
    }
    return null;
}

/** Narrator line for someone whose current entry keeps them off the map (narration.npc_elsewhere). */
export const offmapAbsentLine = (npc, sched) => sayLine(offmapAbsent(npc, sched));
/** A people-block line as data ({id, vars}): presentAt keeps it unrendered, so it works before the prompts load. */
export const sayLine = l => (l ? P(l.id, l.vars) : '');
function offmapAbsent(npc, sched) {
    const name = npc ? capFirst(shownName(npc)) : 'Someone';
    const activity = sched?.activity || sched?.entry?.activity || 'away';
    const where = sched?.where || sched?.entry?.where || '';
    const near = sched?.near;
    let place = '';
    if (near?.kind === 'map') place = `in ${near.name || near.address}`;
    else if (near?.kind === 'stub') place = `in ${near.name}${near.about ? `, ${near.about}` : ''}`;
    else if (near?.kind === 'text' && near.text) place = near.text;
    const hint = [where, place].filter(Boolean).join(', ');
    return { id: 'narration.npc_elsewhere', vars: { name, activity, where: hint ? ` (${hint})` : '' } };
}

/** How a resolved near reads in the inspector: "map: The Drowned Rat (riverton:drowned_rat)". */
export function nearPhrase(near) {
    if (!near || near.kind === 'none') return 'nowhere named';
    if (near.kind === 'map') return `map: ${near.name || near.address} (${near.address}, ${near.scope})`;
    if (near.kind === 'stub') return `stub: ${near.name}${near.about ? ` — ${near.about}` : ''}`;
    const note = near.warn === 'typo' ? 'probably a typo' : 'not in the list';
    return `text: ${near.text} (${note})`;
}

/**
 * Inspector view of who is off the map, the stub-region list (and who is off in each), and found-flag outcomes.
 * `play` is npcPlayState's rows (each may carry why.schedule and foundAttempts).
 */
export function offMapReport(play, elsewhere = []) {
    const people = [];
    for (const n of play ?? []) {
        const s = n.why?.schedule;
        if (!s?.offmap) continue;
        people.push({ id: n.id, name: n.name, activity: s.activity ?? '', where: s.where ?? '', near: s.near ?? { kind: 'none' }, how: nearPhrase(s.near) }); // name-ok: inspector map state
    }
    const stubs = (elsewhere ?? []).map(s => ({
        id: s.id, name: s.name, about: s.about ?? '', lore: !!s.lore, shadowed: !!s.shadowed, // name-ok: a stub place
        who: people.filter(p => p.near?.kind === 'stub' && p.near.id === s.id).map(p => ({ id: p.id, name: p.name, activity: p.activity, where: p.where })), // name-ok: inspector map state
    }));
    const found = [];
    for (const n of play ?? []) for (const a of n.foundAttempts ?? []) found.push({ id: n.id, name: n.name, ...a }); // name-ok: inspector map state
    return { people, stubs, found };
}

/**
 * Whether [find] / a found flag brings `npc` to `room`. With `at` (the message index), "where they are now" is the same place
 * Who's here and the cast panel show (follow, a stay, an appearance stamp, the roll).
 * - Already in `room`: {ok, here}: nothing changes, the player is told they are right here.
 * - A might block whose current pick (wandering: this segment's) puts them somewhere on the map, and `room` is one of the
 *   block's options (optionRooms: a room named outright, private or not, or a public room of a named area, any room when the entry is anywhere): {ok, appear}
 *   with a whole-block appearance stamp, so they are here, guaranteed, until the block ends. No roll.
 * - Nowhere or off the map this block, `room` not one of its options, an "is at" entry elsewhere, following someone else,
 *   told to stay elsewhere, or no schedule: rejected with a plain reason.
 * `player: false` (the after-reply tracker or a narrator flag, when the story brought them in) also keeps the placeless
 * path: a found room for the off-map entry's where label when `room` is within its near.
 */
export function judgeFound(npc, clock, room, env, { at = null, player = true } = {}) {
    const name = npc ? capFirst(shownName(npc)) : 'They';
    if (npc?.status === 'dead' || npc?.status === 'missing') return { ok: false, where: '', reason: `${name} is ${npc.status}${npc.statusReason ? ` (${npc.statusReason})` : ''}.` };
    let due = null;
    if (Number.isInteger(at)) { try { due = duePlace(npc, at, env); } catch { due = null; } }
    const sched = scheduleAt(npc, clock, env);
    const why = sched?.kind === 'might' ? { detail: mightWhy(npc, sched, env) } : {};
    if (room && due?.address === room) return { ok: true, here: true, where: '', place: room, reason: `${name} is right here.`, ...why };
    if (due?.kind === 'follow') return { ok: false, where: '', reason: `${name} is with someone else right now.` };
    if (due?.kind === 'stay') return { ok: false, where: '', reason: `${name} is waiting somewhere else right now.` };
    if (!sched) return { ok: false, reason: `${name} has no schedule in force.` };
    if (sched.kind === 'might') {
        const detail = why.detail;
        if (!room) return { ok: false, where: '', reason: 'There is no current room to find them in.', detail };
        const now = appearanceFor(npc, sched)?.place ?? sched.address;
        if (now && now === room) return { ok: true, here: true, where: '', place: room, reason: `${name} is right here.`, detail };
        if (!now) return { ok: false, where: '', reason: `${name} is nowhere to be found right now.`, detail };
        if (!(sched.entry.options ?? []).some(o => optionHas(o, room, env, sched.entry.anywhere === true))) return { ok: false, where: '', reason: `${name} wouldn't be around here right now.`, detail };
        return { ok: true, moved: true, where: '', place: room, appear: { place: room, blockStart: sched.blockStart, whole: true }, reason: `Found: ${name} comes here.`, detail };
    }
    const placeless = sched.offmap || sched.how === 'found';
    if (player || !placeless) {
        if (!placeless && sched.address === room) return { ok: true, here: true, where: '', place: room, reason: `${name} is right here.` };
        return { ok: false, where: sched.where ?? '', reason: placeless ? `${name} is nowhere to be found right now.` : `${name} is somewhere else right now.`, detail: `${placeless ? 'Off the map' : placeLabel(env, sched.address)}${sched.activity ? `, ${sched.activity}` : ''}.` };
    }
    const near = sched.near;
    const where = sched.where ?? '';
    if (!near || near.kind === 'none') return { ok: false, where, reason: `${name} is off the map with no "near", so they can't be found in a room.` };
    if (near.kind === 'stub') return { ok: false, where, reason: `${name} is off in ${near.name}${near.about ? `, ${near.about}` : ''}, which is not on the map, so they can't be found in a room.` };
    if (near.kind === 'text') return { ok: false, where, reason: `${name} is off the map (${near.text}), not near a mapped place, so they can't be found in a room.` };
    if (!room) return { ok: false, where, reason: 'There is no current room to find them in.' };
    if (!withinNear(room, near)) return { ok: false, where, reason: `${name} is near ${near.name || near.address}, and this room is not within it.` };
    return { ok: true, where, place: room, reason: `Accepted: this room is within ${near.name || near.address} (${near.scope}).` };
}

/** An edited found room still has to be on the map and within the `where` label's near. */
export function foundEditOk(npc, where, place, env) {
    const label = String(where ?? '').trim();
    const entry = (npc?.schedule ?? []).find(e => e && !e.broken && !e.place && (e.where ?? '') === label);
    if (!entry) return { ok: false, reason: 'No off-map entry uses that where.' };
    const near = nearOf(entry, env);
    if (near.kind !== 'map') return { ok: false, reason: 'That where is not near a mapped place.' };
    const r = resolveSchedulePlace(place, env);
    if (!r.ok) return { ok: false, reason: 'That room is not on the map.' };
    if (!withinNear(r.address, near)) return { ok: false, reason: `That room is not within ${near.name || near.address}.` };
    return { ok: true, place: r.address };
}


/** One step along the attitude ladder, unless this is the first value or something dramatic happened. */
export function clampDisposition(from, to, dramatic = false) {
    const next = matchEnum(to, DISPOSITIONS);
    if (!next) return null;
    if (dramatic || !from || from === 'unknown' || !LADDER.includes(from)) return next;
    const a = LADDER.indexOf(from), b = LADDER.indexOf(next);
    if (Math.abs(b - a) <= 1) return next;
    return LADDER[a + Math.sign(b - a)];
}

const cloneList = v => (Array.isArray(v) ? JSON.parse(JSON.stringify(v)) : []);
/** A folded person from a validated record (a cast file, or a remembered person's npc_create): one field-name set (v2). */
function blankFrom(rec) {
    const looks = rec.looks ?? '', body = rec.body ?? '', outfit = rec.outfit ?? '';
    const base = rec.base ? { looks: rec.base.looks ?? looks, body: rec.base.body ?? body, outfit: rec.base.outfit ?? outfit } : { looks, body, outfit };
    return {
        id: rec.id, name: rec.name, pronouns: rec.pronouns ?? '', npcKind: rec.npcKind ?? '', role: rec.role ?? '', gist: rec.gist ?? '',
        status: NPC_STATUSES.includes(rec.status) ? rec.status : 'alive', baseStatus: NPC_STATUSES.includes(rec.status) ? rec.status : 'alive',
        statusReason: rec.statusReason ?? '', baseStatusReason: rec.statusReason ?? '',
        manner: rec.manner ?? '', speech: rec.speech ?? '', says: rec.says ?? '', wants: rec.wants ?? '',
        agenda: rec.agenda ?? '', baseAgenda: rec.agenda ?? '',
        conditions: cloneList(rec.conditions), baseConditions: cloneList(rec.conditions),
        looks, body, outfit, castLooks: looks, base, effects: [], fileEffects: cloneList(rec.fileEffects), caches: {}, appearanceHow: 'base', appearanceKey: '',
        appearance: clone(rec.appearance ?? {}), worn: cloneList(rec.worn), carried: cloneList(rec.carried), ...(rec.dressAs ? { dressAs: rec.dressAs } : {}),
        unknownAs: rec.unknownAs ?? '', aliases: Array.isArray(rec.aliases) ? rec.aliases.filter(a => typeof a === 'string' && a.trim()) : [],
        unconfirmed: [...(rec.unconfirmed ?? [])], relations: normalizeStartRelations(rec.relations), castRelations: clone(rec.relations ?? {}), secrets: cloneList(rec.secrets), // castRelations (M4b): the file's rows as authored, for export without the playthrough
        facts: [...(rec.facts ?? [])], core: [...(rec.core ?? [])], historical: [...(rec.historical ?? [])], memory: [...(rec.memory ?? rec.historical ?? [])].slice(-MEMORY_CAP),
        schedule: (rec.schedule ?? []).map(e => ({ ...e })),
        ...(rec.stats !== undefined ? { stats: clone(rec.stats) } : {}), ...(rec.image !== undefined ? { image: rec.image } : {}),
        ...(rec.playable === true ? { playable: true } : {}), // P1b R1: carried on the runtime person, so Save as new NPC / Update keep it
        ok: rec.ok !== false, from: rec.from ?? 'cast', following: null, held: null, appearances: [], stays: [], found: {}, knownBy: clone(rec.knownBy ?? {}), seenBy: clone(rec.seenBy ?? {}),
    };
}

function snapshot(state) {
    const out = new Map();
    for (const [id, n] of state) out.set(id, {
        ...n, facts: n.facts.slice(), core: (n.core ?? []).slice(), memory: n.memory.slice(), historical: (n.historical ?? []).slice(),
        relations: clone(n.relations ?? {}), castRelations: clone(n.castRelations ?? {}), secrets: cloneList(n.secrets), conditions: cloneList(n.conditions), baseConditions: cloneList(n.baseConditions), appearance: clone(n.appearance ?? {}), worn: cloneList(n.worn), carried: cloneList(n.carried),
        unconfirmed: (n.unconfirmed ?? []).slice(), appearances: n.appearances.slice(), stays: n.stays.slice(),
        base: { ...(n.base ?? { looks: n.looks, body: n.body, outfit: n.outfit }) },
        effects: (n.effects ?? []).map(e => ({ ...e, fields: (e.fields ?? []).slice(), text: e.text ? { ...e.text } : undefined })),
        caches: clone(n.caches ?? {}),
        following: n.following ? { ...n.following } : null, held: n.held ? { ...n.held } : null, schedule: n.schedule,
        found: Object.fromEntries(Object.entries(n.found ?? {}).map(([k, v]) => [k, { ...v }])), knownBy: clone(n.knownBy ?? {}), seenBy: clone(n.seenBy ?? {}),
    });
    return out;
}

const LASTS_RE = /^(?:for\s+)?(\d+(?:\.\d+)?)\s*(m|mins?|minutes?|h|hrs?|hours?|d|days?)$/i;
/** Why a model fact with a duration is dropped (facts are permanent: they last until the story changes them). */
export const FACT_NO_END = 'a fact has no end';
/** A fact's `lasts` that asks for an end: any readable duration, or any other words that are not a way of saying "no end". */
export function factHasEnd(v) {
    if (v == null || v === '' || v === 0) return false;
    if (lastsMinutes(v)) return true;
    return !/^\s*(?:0|none|no|never|null|n\/a|-|permanent(?:ly)?|forever|for good|indefinite(?:ly)?|lasting|no end)?\s*$/i.test(String(v));
}
/** A `lasts` value in game minutes: a number, or text like '2 hours', '30 min', '1 day'. null when lasting (or unreadable). */
export function lastsMinutes(v) {
    if (Number.isFinite(v)) return v > 0 ? Math.round(v) : null;
    const m = LASTS_RE.exec(String(v ?? '').trim());
    if (!m) return null;
    const k = m[2][0].toLowerCase();
    const n = Math.round(Number(m[1]) * (k === 'd' ? 1440 : k === 'h' ? 60 : 1));
    return n > 0 ? n : null;
}
/** '2h', '30m', '1d4h': a lasts value for labels. */
export function lastsText(min) {
    const d = Math.floor(min / 1440), h = Math.floor((min % 1440) / 60), m = min % 60;
    return `${d ? `${d}d` : ''}${h ? `${h}h` : ''}${m ? `${m}m` : ''}` || '0m';
}

/** What a person-change summary calls a target, in words: "hair", "notes", "outfit note", "looks". */
const targetWords = t => (String(t ?? '') === 'appearance.gist' ? 'looks' : targetLabel(t).toLowerCase());
const FIELD_WORDS = Object.fromEntries(REVIEW_ROWS.map(([key, label]) => [key, label]));
/** The changed rows' labels, each once, in row order ("Notes", "Looks", "Features"). */
const changedLabels = rows => {
    const seen = new Set(), out = [];
    for (const r of (rows ?? []).filter(r => r.changed !== false)) {
        if (seen.has(r.field)) continue;
        seen.add(r.field);
        out.push(FIELD_WORDS[r.field] ?? targetWords(r.field));
    }
    return out;
};
/** The row a one-target op is about, so its summary keeps naming it ("hair changed") even when the target's own row did not change. */
function targetRow(target) {
    const t = String(target ?? '');
    if (t === 'appearance.notes') return 'body';
    if (t === 'outfit.note') return 'outfit';
    if (t === 'appearance.gist') return 'looks';
    if (t.startsWith('appearance.features.')) return 'features';
    if (t === 'appearance.marks+' || t.startsWith('appearance.marks.')) return 'marks';
    if (t.startsWith('outfit.worn')) return 'worn';
    if (t.startsWith('outfit.carried')) return 'carried';
    if (t === 'appearance.build_detail') return 'build';
    const k = t.startsWith('appearance.') ? t.slice('appearance.'.length) : '';
    return REVIEW_ROWS.some(([key]) => key === k) ? k : '';
}
/**
 * LD-21: a change on a feature key that the person's appearance does not have before it and has after it (the live view for a
 * temporary change, the lasting one otherwise): the tracker named a body part that becomes a new feature.
 */
export function isNewFeature(c) {
    const t = String(c?.target ?? '');
    if (!t.startsWith('appearance.features.')) return false;
    const k = t.slice('appearance.features.'.length);
    const temp = Number(c?.proposedLasts) > 0;
    const before = (temp ? c?.liveBefore : c?.lastingBefore)?.appearance?.features ?? {};
    const after = (temp ? c?.livePreview : c?.lastingPreview)?.appearance?.features ?? {};
    const has = (f, key) => Object.prototype.hasOwnProperty.call(f, key) && !!featureText(f[key]);
    return !has(before, k) && has(after, k);
}
/** LD-22: " (bust → breasts)" when a sure-shot synonym sent the change to the person's existing key; '' otherwise. */
export function synonymNote(c) {
    const from = String(c?.synonym?.from ?? '').trim(), to = String(c?.synonym?.to ?? '').trim();
    return from && to && from !== to ? ` (${from} → ${to})` : '';
}
/**
 * The summary bullets for a person's pending appearance change, naming what changed ("Hesk: Looks rewritten (for 1h)").
 * One line per resolved row the approve would change (Notes, Outfit note, Looks, Age, Size, Height, Build, Gait, Features,
 * Marks, Worn, Carried). A full rewrite says "rewritten". Any other op says "changed": it names its own target first
 * ("Hesk: hair changed (for 2h)"), then any other row it changed ("Hesk: Looks changed (for 2h)"). Nothing changed: no line.
 */
export function reviewSummary(c, who, rows) {
    const lasts = lastsMinutes(c?.proposedLasts);
    const tail = lasts ? ` (for ${lastsText(lasts)})` : '';
    // LD-20 item 9: an early end names the change it stops.
    if (c?.op === 'end') return [`${who}: "${c.intent || 'a temporary change'}" ends now`];
    const changed = (rows ?? []).filter(r => r.changed !== false);
    if (!changed.length) return [];
    const labels = changedLabels(changed);
    if (c?.op !== 'full' && c?.kind !== 'baseline' && c?.target) {
        const own = targetRow(c.target);
        const ownLabel = FIELD_WORDS[own];
        const rest = labels.filter(l => l !== ownLabel);
        // LD-21: a feature the person did not have before this change is named as new ("Hesk: Fins (new feature) (for 30m)").
        if (isNewFeature(c)) return [`${who}: ${targetLabel(c.target)} (new feature)${synonymNote(c)}${tail}`, ...rest.map(l => `${who}: ${l} changed${tail}`)];
        return [`${who}: ${targetWords(c.target)} changed${synonymNote(c)}${tail}`, ...rest.map(l => `${who}: ${l} changed${tail}`)];
    }
    return labels.map(l => `${who}: ${l} rewritten${tail}`);
}

/** How well an actor knows another person, in order. Automatic changes only move forward; a player edit (npc_rel) can go back. */
export const REL_STATES = npc.REL_STATES ?? ['unmet', 'met', 'named'];
/** Convert authored string knows on file relation rows into folded {state, at, by} objects on a fresh runtime copy. */
function normalizeStartRelations(raw) {
    const out = clone(raw ?? {});
    for (const r of Object.values(out)) {
        if (typeof r?.knows === 'string' && REL_STATES.includes(r.knows)) r.knows = { state: r.knows, at: null, by: 'cast file' };
    }
    return out;
}
/**
 * P2a (§2.2, Ast R1 #7, Ast R2 #3): seed starting `knows` on every cast pair before play-time stamps fold.
 * For A's knowledge of B (A.relations[B].knows):
 *   2. Explicit starting `knows` on A's own row (A.castRelations[B].knows)
 *   3. If A has an authored row toward B (without explicit `knows`), A starts 'named' (implied default on own row)
 *   4. Else if B has an authored row toward A: explicit `knows` on B's reverse row (step 3), else 'named' (step 4)
 *   5. Otherwise unmet.
 */
export function seedStartingKnowledge(state) {
    const authored = r => (typeof r?.knows === 'string' && REL_STATES.includes(r.knows) ? r.knows : null);
    const list = [...state.values()];
    for (const a of list) {
        for (const b of list) {
            if (a.id === b.id) continue;
            const ownRow = a.castRelations?.[b.id];
            const revRow = b.castRelations?.[a.id];
            if (!ownRow && !revRow) continue;
            const st = authored(ownRow) ?? (ownRow ? 'named' : authored(revRow) ?? 'named');
            relRow(a, b.id).knows = { state: st, at: null, by: 'cast file' };
        }
        for (const [who, ownRow] of Object.entries(a.castRelations ?? {})) {
            if (who === a.id || state.has(who)) continue;
            const st = authored(ownRow) ?? 'named';
            relRow(a, who).knows = { state: st, at: null, by: 'cast file' };
            a.knownBy = a.knownBy ?? {};
            a.knownBy[who] = { state: st, at: null, by: 'cast file' };
        }
    }
}
/** The attitude a first meeting sets (the engine's default, not the story's: never fed as a relation to another person). */
const JUST_MET = { value: 'indifferent', reason: 'just met' };
/** Move `n`'s knowledge of `who` forward to `state` (never back). The first meeting moves an unknown attitude to indifferent. */
function relUp(n, who, state, at, by) {
    if (!n || !who || n.id === who) return;
    const row = relRow(n, who);
    const cur = row.knows?.state ?? 'unmet';
    if (REL_STATES.indexOf(state) <= REL_STATES.indexOf(cur)) return;
    row.knows = { state, at, by };
    if (cur === 'unmet' && !row.attitude) Object.assign(row, { attitude: JUST_MET.value, reason: JUST_MET.reason });
}
/** Move an uncarded actor `who`'s knowledge of `n` forward to `state` on `n.knownBy[who]` (separate from `n.relations[who]`). */
function knownByUp(n, who, state, at, by) {
    if (!n || !who || n.id === who) return;
    n.knownBy = n.knownBy ?? {};
    const cur = n.knownBy[who]?.state ?? 'unmet';
    if (REL_STATES.indexOf(state) <= REL_STATES.indexOf(cur)) return;
    n.knownBy[who] = { state, at, by };
}
/** Mark two characters as having met each other (both directions, forward-only). */
function meetBoth(state, aId, bId, at, by) {
    if (!aId || !bId || aId === bId) return;
    const a = state.get(aId), b = state.get(bId);
    if (a) relUp(a, bId, 'met', at, by);
    else if (b) knownByUp(b, aId, 'met', at, by);
    if (b) relUp(b, aId, 'met', at, by);
    else if (a) knownByUp(a, bId, 'met', at, by);
}
/** M4b: n's one relation record toward `who` (made empty when missing): {attitude, reason, bond, knows: {state, at, by}}. */
function relRow(n, who) {
    n.relations = n.relations ?? {};
    return (n.relations[who] = n.relations[who] ?? {});
}
export const REL_TEXT = { unmet: "hasn't met them", met: "met, doesn't know the name", named: 'knows the name' };
const REL_WORDS = { unmet: 'unmet', "hasn't met": 'unmet', 'not met': 'unmet', never: 'unmet', met: 'met', named: 'named', name: 'named', 'knows the name': 'named', known: 'named' };
/** '/ws-know Hesk | met' or '/ws-know Mara knows Hesk | named' → {who, name, state}; null state when invalid. */
export function parseRelArg(text) {
    const [left = '', word = ''] = String(text ?? '').split('|').map(x => x.trim());
    const m = /^(.+?)\s+knows\s+(.+)$/i.exec(left);
    const who = m ? m[1].trim() : '';
    const name = m ? m[2].trim() : left;
    return { who, name, state: REL_WORDS[word.toLowerCase()] ?? null };
}
/** P2a: what `n` knows of `who` (n.relations[who].knows): {state, at, by}; unmet (at null) when nothing set it. */
export const relOf = (n, who = selfId()) => n?.relations?.[who]?.knows ?? { state: 'unmet', at: null, by: '' };
/** M4b: n's attitude toward `who` (the player unless given): {value, reason}; value 'unknown' when none is set. */
export const attitudeOf = (n, who = selfId()) => { const r = n?.relations?.[who]; return r?.attitude ? { value: r.attitude, reason: r.reason ?? '' } : { value: 'unknown', reason: '' }; };

function applyStamp(state, s, index, elapsed = null) {
    if (!s || s.off === true || s.pending === true || typeof s.type !== 'string') return;
    const id = s.id;
    if (s.type === 'npc_create') {
        // A remembered person: the stamp carries the v2 record (`record`, the file shape without a schedule).
        if (!id || !NPC_ID.test(id) || state.has(id) || !isObj(s.record)) return;
        const name = str(s.record.name, 80); // name-ok: a remember card answer (inbound)
        const f = readRecordFields(s.record);
        if (!name || !f.gist) return;
        // P2a: whoever remembered them (knownBy = V at stamp time) knows their name; the new person has met knownBy.
        const n = blankFrom({ ...f, id, name, ok: true, from: 'play', schedule: [], relations: {}, historical: [], memory: [] });
        state.set(id, n);
        const kb = str(s.knownBy, 40);
        if (kb) {
            const learner = state.get(kb);
            if (learner) relRow(learner, id).knows = { state: 'named', at: index, by: 'remembered' };
            else { n.knownBy = n.knownBy ?? {}; n.knownBy[kb] = { state: 'named', at: index, by: 'remembered' }; }
            relUp(n, kb, 'met', index, 'remembered');
        }
        return;
    }
    if (s.type === 'npc_decline') return;
    // P2a: npc_rel where subject `id` is an uncarded id (e.g. 'pc') writes target.knownBy[id].
    if (s.type === 'npc_rel' && id && !state.has(id)) {
        const target = str(s.who, 40) ? state.get(str(s.who, 40)) : null;
        if (target && target.id !== id && REL_STATES.includes(s.state)) {
            target.knownBy = target.knownBy ?? {};
            target.knownBy[id] = { state: s.state, at: index, by: 'player edit' };
        }
        return;
    }
    const n = id ? state.get(id) : null;
    if (!n) return;
    if (s.type === 'npc_fact') {
        const field = String(s.field ?? 'fact');
        const key = CARD_FIELDS[field];
        const text = str(s.text, key ? FIELD_CAP[key] : field === 'secrets' ? CAPS.secret : CAPS.fact);
        if (!text) return;
        if (key) n[key] = text;
        else if (field === 'secrets') { // P5/M6a: a secret added in the chat gets an id from its text; the same truth again sets its cover
            const cover = str(s.cover, CAPS.secret) || '';
            const had = n.secrets.find(x => x.text === text);
            if (had) { if (cover) had.cover = cover; return; }
            const taken = new Set(n.secrets.map(secretKey)), base = secretKey({ text });
            let sid = base;
            for (let k = 2; taken.has(sid); k++) sid = `${base}_${k}`;
            n.secrets = [...n.secrets, { id: sid, text, ...(cover ? { cover } : {}) }].slice(-CAPS.secrets);
        }
        else if (field === 'fact' && !n.facts.includes(text)) n.facts.push(text); // a cast fact restamped in chat stays single
        return;
    }
    if (s.type === 'npc_bond') { // M4b: a bond toward who (the player unless given), in the one relation record
        const text = str(s.text, CAPS.relText);
        if (text && str(s.who, 40)) relRow(n, str(s.who, 40)).bond = text; // P1b-2: who is a cast id written in at stamp time
        return;
    }
    if (s.type === 'npc_memory') {
        const note = str(s.note, 240);
        if (!note) return;
        const who = str(s.who, 40);
        if (who) meetBoth(state, id, who, index, 'memory');
        n.memory.push(note);
        if (n.memory.length > MEMORY_CAP) n.memory.splice(0, n.memory.length - MEMORY_CAP);
        return;
    }
    if (s.type === 'npc_disposition') {
        const who = str(s.who, 40);
        if (!who) return; // P1b-2: stamps carry ids; no default who
        meetBoth(state, id, who, index, 'disposition');
        const row = relRow(n, who);
        const cur = row.attitude || 'unknown';
        const value = clampDisposition(cur, s.value, !!s.dramatic);
        if (!value) return;
        DISPOSITION_FOLDS.set(s, { from: cur, to: value });
        Object.assign(row, { attitude: value, reason: str(s.reason, 240) ?? '' });
        return;
    }
    if (s.type === 'npc_name') {
        // P2a (§2.2): npc_name {id: named, who: learner} writes learner.relations[named].knows = 'named' (or n.knownBy[who] when uncarded).
        const who = str(s.who, 40);
        if (!who || who === id) return;
        const by = s.source === 'bracket' ? 'name bracket' : s.source === 'tracker' ? 'heard in dialogue' : s.source === 'player line' ? 'said by the player' : 'name flag';
        const learner = state.get(who);
        if (learner) relUp(learner, id, 'named', index, by);
        else knownByUp(n, who, 'named', index, by);
        return;
    }
    if (s.type === 'npc_reveal') { // P5/M6a: who knows a secret, per cast character (knownBy). The story only reveals; a player edit can take it back.
        const who = str(s.to, 40);
        if (!who || who === id) return;
        const x = n.secrets.find(y => secretKey(y) === String(s.secret ?? ''));
        if (!x) return;
        if (s.known === false) {
            if (s.by !== 'map' || !x.knownBy?.[who]) return;
            const { [who]: gone, ...rest } = x.knownBy;
            if (Object.keys(rest).length) x.knownBy = rest; else delete x.knownBy;
            return;
        }
        if (!x.knownBy?.[who]) x.knownBy = { ...(x.knownBy ?? {}), [who]: { at: index, by: s.by === 'map' ? 'player edit' : 'the story' } };
        return;
    }
    if (s.type === 'npc_rel') { // P2a: id's knowledge of who (the player's edit: the only way back)
        const who = str(s.who, 40);
        if (who && who !== id && REL_STATES.includes(s.state)) relRow(n, who).knows = { state: s.state, at: index, by: 'player edit' };
        return;
    }
    if (s.type === 'npc_status') { // P6/M6b: alive | dead | missing
        const st = matchEnum(s.status, NPC_STATUSES);
        if (!st) return;
        n.status = st;
        n.statusReason = st === 'alive' ? '' : (str(s.reason, CAPS.statusReason) || '');
        if (st === 'dead' || st === 'missing') { n.following = null; n.held = null; }
        return;
    }
    if (s.type === 'npc_agenda') { // P6/M6b: current scene/short-term agenda (empty text clears it)
        n.agenda = str(s.text, CAPS.agenda) ?? '';
        return;
    }
    if (s.type === 'npc_condition') { // P6/M6b: temporary condition (optional lasts in minutes, optional cantHear override)
        const text = str(s.text, CAPS.condition);
        if (!text) return;
        const cid = str(s.condId || s.cond, 80) || condKey({ text });
        const lasts = Number.isFinite(s.lasts) && s.lasts > 0 ? Math.min(Math.round(s.lasts), CAPS.conditionMinutes) : lastsMinutes(s.lasts);
        const start = Number.isFinite(s.start) ? s.start : (Number.isFinite(elapsed) ? elapsed : null);
        const entry = {
            id: cid, text,
            ...(typeof s.cantHear === 'boolean' ? { cantHear: s.cantHear } : {}),
            ...(lasts ? { lasts } : {}),
            ...(Number.isFinite(start) ? { start } : {}),
            at: index,
        };
        const rest = (n.conditions ?? []).filter(c => condKey(c) !== cid && normName(c.text) !== normName(text));
        n.conditions = [...rest, entry].slice(-CAPS.conditions);
        return;
    }
    if (s.type === 'npc_condition_end') { // P6/M6b: clear one condition (by condId or text) or all ('*')
        const cid = str(s.condId || s.cond, 80);
        const text = str(s.text, CAPS.condition);
        if (!cid && !text) return;
        if (cid === '*' || normName(text) === 'all') { n.conditions = []; return; }
        const nText = normName(text);
        n.conditions = (n.conditions ?? []).filter(c => {
            if (cid && condKey(c) === cid) return false;
            if (nText && (normName(c.text) === nText || normName(c.text).includes(nText))) return false;
            return true;
        });
        return;
    }
    if (s.type === 'npc_unmask') { // P3a: who saw through id's disguise or concealment (or false to undo via editor)
        const who = str(s.who, 40);
        if (!who || who === id) return;
        const value = s.value !== false;
        const by = s.source === 'tracker' ? 'unmasked in story' : s.source === 'edit' || s.by === 'map' ? 'player edit' : (s.source || 'unmasked');
        const seer = state.get(who);
        if (seer) relRow(seer, id).sees = { value, at: index, by };
        else { n.seenBy = n.seenBy ?? {}; n.seenBy[who] = { value, at: index, by }; }
        return;
    }
    if (s.type === 'npc_found') {
        const place = str(s.place, 200);
        if (!place) return;
        const where = typeof s.where === 'string' ? s.where.trim() : '';
        n.found = n.found ?? {};
        n.found[where] = { place, at: index };
        return;
    }
    if (s.type === 'npc_follow') { const who = str(s.who, 40); if (!who) return; meetBoth(state, id, who, index, 'follow'); n.following = { who, at: index }; n.held = null; return; }
    // Came along on the reply to a move (4-NF): held where the player is at that reply, by the same hold as a stay (no
    // following state). The next move is judged on its own.
    if (s.type === 'npc_along') {
        const place = str(s.place, 200);
        if (!place) return;
        n.following = null;
        n.held = { place, at: index, along: true, with: str(s.who, 40) || '' }; // P1b-2: who they came along with (V at stamp time)
        return;
    }
    if (s.type === 'npc_stay') {
        n.following = null;
        const place = str(s.place, 200);
        // No place (a stamp from before holds existed): back on the schedule, as that older stamp meant.
        n.held = place ? { place, at: index } : null;
        return;
    }
    if (s.type === 'npc_staying') { n.stays.push({ at: index, elapsed: Number.isFinite(s.elapsed) ? s.elapsed : 0 }); return; }
    if (s.type === 'npc_appear') { // they turned up for a might block (wandering: for one segment) where the player is, or a [find] brought them (whole: the rest of the block)
        if (typeof s.place !== 'string' || !Number.isInteger(s.blockStart)) return;
        n.appearances.push({ place: s.place, blockStart: s.blockStart, segStart: Number.isInteger(s.segStart) ? s.segStart : null, whole: s.whole === true, at: index });
        return;
    }
    if (s.type === 'npc_schedule') {
        if (!Array.isArray(s.schedule)) return; // entries only: a kept schedule holds no pick (the work place is read from the entries)
        n.schedule = s.schedule.filter(e => e && typeof e === 'object').map(e => {
            if (Array.isArray(e.might)) return readMightEntry(e).entry; // shared with the server's validateEntry
            const activity = str(e.activity, 200) ?? '';
            if (!activity) return null;
            const x = { activity };
            const place = str(e.place, 200);
            if (place) x.place = place;
            else {
                const where = str(e.where, 80), near = str(e.near, 200);
                if (where) x.where = where;
                if (near) x.near = near;
            }
            const from = str(e.from, 8), to = str(e.to, 8), importance = str(e.importance, 20);
            // The minutes too, as the server's validateEntry gives a cast entry: without them a timed chat entry acted untimed.
            const fromMin = parseHm(from), toMin = parseHm(to);
            if (from && fromMin != null) { x.from = from; x.fromMin = fromMin; }
            if (to && toMin != null) { x.to = to; x.toMin = toMin; }
            if (importance) x.importance = importance;
            return x;
        }).filter(Boolean);
        return;
    }
    if (s.type === 'npc_appearance' || s.type === 'npc_baseline' || s.type === 'npc_appearance_cache') return;
}

/** The NPC stamp marker: every stamp written from v2 on carries it. A stamp without it is a v1 stamp and is ignored. */
export const NPC_STAMP_V = 2;
/**
 * The one live-stamp predicate (D3): the rows of one message that are objects, not turned off (unless `off`), of the given
 * swipe, and carry `v: 2`. Every reader that folds or renders NPC stamps uses it, so a v1 stamp (an old chat) is never
 * folded, never expires into a notice, never draws a card and never names a card.
 */
export function liveNpcStamps(msg, swipe = null, { off = false } = {}) {
    const list = msg?.extra?.[NPC_KEY];
    if (!Array.isArray(list)) return [];
    return list.filter(s => s && typeof s === 'object' && (off || s.off !== true) && (swipe == null || s.swipe == null || s.swipe === swipe) && s.v === NPC_STAMP_V);
}
/** Stamps on one message that count (a turned-off stamp does not). `swipe` keeps each swipe's own list. */
export function stampsOn(msg, swipe = null) {
    return liveNpcStamps(msg, swipe);
}

/** Calls of framesOf in this process (tests: a long unmet-expiry walk must not grow with every turn). */
export const framesOfStats = { calls: 0 };
export function resetFramesOfStats() { framesOfStats.calls = 0; }

/** State after each message through `index`. Cast entries that did not validate are left out. */
export function framesOf(chat, index, cast = [], clock = null, { pin = true } = {}) {
    framesOfStats.calls++;
    const end = Math.max(-1, Math.min(index ?? -1, (chat?.length ?? 0) - 1));
    const state = new Map();
    for (const rec of cast ?? []) if (rec?.ok && rec.id && !state.has(rec.id)) state.set(rec.id, blankFrom(rec));
    seedStartingKnowledge(state);
    const frames = [];
    for (let i = 0; i <= end; i++) {
        let el = null;
        if (clock) { try { el = clock(i)?.elapsed; } catch { el = null; } }
        const active = chat[i]?.swipe_id ?? 0;
        for (const s of stampsOn(chat[i], active)) applyStamp(state, s, i, Number.isFinite(el) ? el : null);
        const flagged = flagsOn(chat[i]).map(normName);
        if (flagged.length) {
            const v = viewpointAt(chat, i);
            const hits = [...state.values()].filter(n => flagged.includes(normName(n.name)) || flagged.includes(n.id)); // name-ok: inbound match
            for (const n of hits) {
                if (v && n.id !== v) meetBoth(state, n.id, v, i, 'npc flag');
                for (const other of hits) if (other.id !== n.id) meetBoth(state, n.id, other.id, i, 'npc flag');
            }
        }
        if (Number.isFinite(el)) for (const n of state.values()) {
            // Drop expired appearance effects (lasts in game minutes from start; start is elapsed seconds).
            n.effects = (n.effects ?? []).filter(e => !(e.lasts > 0 && Number.isFinite(e.start) && el >= e.start + e.lasts * 60));
            // P6/M6b: drop expired temporary conditions (same clock rule: lasts in game minutes from start).
            // Ast P6 R1 RISK: a condition authored in a cast file has no start; it counts from chat start (start 0), like imported activeEffects.
            n.conditions = (n.conditions ?? []).filter(c => { const start = Number.isFinite(c.start) ? c.start : 0; return !(c.lasts > 0 && el >= start + c.lasts * 60); });
        }
        const records = composeRecords(chat, i);
        const ownersOf = id => {
            const out = [...importedOwners(chat, id)]; // the effects the cast file carried into this chat (pinned with the base), from chat start
            const cut = redressCutOf(chat, id, i); // M3b slice 3: a redress off-screen clears the scene clothing changes before it
            for (let k = 0; k <= i; k++) {
                const swipe = chat[k]?.swipe_id ?? 0;
                for (const s of stampsOn(chat[k], swipe)) if (s.id === id && isOwnerStamp(s) && !redressed(s, k, cut)) out.push(s);
            }
            return out;
        };
        for (const n of state.values()) {
            if (pin && !readBaselineMap(chat)[n.id]) pinBaseline(chat, n.id, { appearance: n.appearance, worn: n.worn, carried: n.carried, outfitNote: n.outfit, body: n.body, looks: n.castLooks ?? n.looks, effects: n.fileEffects });
            const pinned = readBaselineMap(chat)[n.id] ?? { body: n.body ?? '', outfit: n.outfit ?? '' };
            const owners = ownersOf(n.id);
            const view = projectAppearance({ pinned, appearance: pinned.appearance ?? n.appearance, worn: pinned.worn ?? n.worn, carried: pinned.carried ?? n.carried, outfitNote: pinned.outfitNote ?? n.outfit, body: n.body, looks: n.castLooks ?? n.looks }, owners, records, Number.isFinite(el) ? el : null);
            n.pinned = view.pinned;
            n.lasting = view.lasting;
            const ended = endsOf(owners, Number.isFinite(el) ? el : null); // LD-20 item 9: a change ended early is not in force from its end on
            const alive = s => s.committed && s.off !== true && s.committed.op !== 'end' && !ended.has(s.owner) && !(s.lasts > 0 && Number.isFinite(el) && Number.isFinite(s.start) && el >= s.start + s.lasts * 60);
            n.lastingOps = owners.filter(s => alive(s) && !(s.lasts > 0));
            n.liveOps = owners.filter(alive);
            n.base = { looks: n.castLooks ?? '', body: view.pinned.body, outfit: view.pinned.outfit, appearance: view.pinned.appearance };
            n.body = view.live.unresolved ? '' : (view.live.body ?? '');
            n.outfit = view.live.unresolved ? '' : (view.live.outfit ?? '');
            n.looks = view.live.unresolved ? (view.live.looks || '') : (view.live.looks ?? n.looks);
            if (view.live.appearance) n.appearance = view.live.appearance;
            if (view.live.worn) n.worn = view.live.worn;
            if (view.live.carried) n.carried = view.live.carried;
            n.staleGist = !!view.live.staleGist;
            n.fallback = !!view.live.fallback;
            n.modifiers = view.live.modifiers ?? [];
            n.modifierRows = view.live.modifierRows ?? [];
            n.sources = view.live.sources ?? {};
            n.appearanceHow = view.live.unresolved ? 'pending' : (view.live.how || 'base');
            n.appearanceKey = view.live.key;
            n.looksHow = view.live.looksHow;
            n.looksKey = view.live.key;
            n.caches = n.caches ?? {};
            n.effects = n.effects ?? [];
        }
        frames.push(snapshot(state));
    }
    return frames;
}

export function sceneStart(end, playerAt) {
    const here = playerAt(end);
    for (let i = end; i >= 0; i--) if (playerAt(i) !== here) return i + 1;
    return 0;
}

function entryKey(sched) {
    if (!sched?.entry) return '';
    if (sched.kind === 'might') return `might|${sched.key}|${sched.blockStart}`; // a hold ends with the block, not each segment
    const e = sched.entry;
    return `${e.place ?? ''}|${e.where ?? ''}|${e.from ?? ''}|${e.to ?? ''}|${e.activity ?? ''}`;
}

/** The player left the held place and has come back by message `j`. */
function rejoined(npc, j, env) {
    const h = npc.held;
    if (!h?.place || j <= h.at) return false;
    let left = false;
    for (let i = h.at + 1; i <= j; i++) {
        const at = env.playerAt?.(i);
        if (!at) continue;
        if (at !== h.place) left = true;
        else if (left) return true;
    }
    return false;
}

/**
 * A stay stamp holds them at that place until the schedule entry in force changes (the next one
 * started, the old one ended, or a might block ended), or the player comes back after leaving.
 * Following again clears the hold. Until then they do not return to the schedule.
 */
function holdActive(npc, j, env) {
    const h = npc.held;
    if (!h?.place || j < h.at) return false;
    if (rejoined(npc, j, env)) return false;
    const then = env.clock?.(h.at) ?? {};
    const now = env.clock?.(j) ?? then;
    const thenSched = scheduleAt(npc, then, env);
    const nowSched = scheduleAt(npc, now, env);
    if (entryKey(thenSched) !== entryKey(nowSched)) return false;
    return true;
}

function duePlace(npc, j, env, { useRoll = false } = {}) {
    if (npc?.status === 'dead' || npc?.status === 'missing') return null;
    if (npc.following) {
        const who = npc.following.who; // P1b-2: a cast id (V when they follow the controlled character); env.actorAt(j, V) is V's place
        const address = env.actorAt?.(j, who) || env.playerAt(j);
        return address ? { address, activity: `with ${env.personName?.(who) || who}`, activityKind: 'with', activityWith: who, kind: 'follow', entry: null } : null;
    }
    if (holdActive(npc, j, env)) return npc.held.along && npc.held.with
        ? { address: npc.held.place, activity: `with ${env.personName?.(npc.held.with) || npc.held.with}`, activityKind: 'with', activityWith: npc.held.with, kind: 'stay', entry: null }
        : { address: npc.held.place, activity: 'waiting', activityKind: 'waiting', kind: 'stay', entry: null };
    const clock = env.clock(j);
    const sched = scheduleAt(npc, clock, env);
    if (sched?.kind === 'might') {
        // Turning up where the player is needs an appearance stamp (prepareNpcs, or a [find] for the rest of the block); it also freezes an area pick.
        const stamp = appearanceFor(npc, sched);
        if (stamp) return { ...sched, address: stamp.place, offmap: false, stamped: true };
        if (sched.address && sched.address === env.playerAt(j) && !useRoll) return { ...sched, awaiting: true };
    }
    return sched;
}

/**
 * R7, the scope ladder's places for one person at message `j` (never live now): `now`, where they are or are due at that
 * message (duePlace: follow, a stay, an appearance stamp, the schedule; an off-map entry by its `near` on the map), and
 * `anchors`, their job and every place their schedule names (an is-at place, a might option, an off-map near). Addresses
 * only; scopeLevel (names.mjs) compares them with the player's room.
 */
export function personPlaces(npc, j, env) {
    const now = [], anchors = [];
    const onMap = text => {
        const t = String(text ?? '').trim();
        if (!t || /^offmap:/i.test(t)) return '';
        const r = resolveSchedulePlace(t, env ?? {});
        if (r.ok) return r.address;
        const idx = env?.index;
        return idx?.subs?.has?.(t) || idx?.regions?.has?.(t) ? t : '';
    };
    let due = null;
    try { due = duePlace(npc, j, env); } catch { due = null; }
    if (due?.address) now.push(due.address);
    else if (due?.near?.kind === 'map' && due.near.address) now.push(due.near.address);
    for (const e of npc?.schedule ?? []) {
        if (!e || e.broken) continue;
        if (isMight(e)) { for (const o of e.options ?? []) { const a = onMap(o?.text); if (a) anchors.push(a); } continue; }
        if (e.place) { const a = onMap(e.place); if (a) anchors.push(a); continue; }
        const near = nearOf(e, env);
        if (near?.kind === 'map' && near.address) anchors.push(near.address);
    }
    return { now, anchors: [...new Set(anchors)] };
}

function placeLabel(env, address) {
    return env.names?.(address) || address;
}
/** A might entry's first option that resolves to a place on the live map (a room, or an area with a room to pick), as a label; '' when none does. */
function firstMightPlace(entry, env) {
    for (const opt of entry?.options ?? []) {
        const o = optionRooms(opt, env, entry.anywhere === true);
        if (o.kind === 'room') return placeLabel(env, o.address);
        if (o.kind === 'area' && o.rooms.length) return o.name;
    }
    return '';
}

function overdueNote(npc, sched, clock, env) {
    const name = capFirst(shownName(npc));
    const act = sched.entry?.activity || 'elsewhere';
    const where = placeLabel(env, sched.address);
    let hours = 0;
    if (sched.entry?.fromMin != null) {
        let late = (clock.minutes ?? 0) - sched.entry.fromMin;
        const day = env.dayMinutes ?? DAY_MINUTES;
        if (late < 0) late += day;
        hours = Math.floor(late / 60);
    }
    if (hours <= 0) return { id: 'narration.npc_due', vars: { name, place: where, activity: act } };
    return { id: 'narration.npc_late', vars: { name, late: durationWords(hours * 3600), activity: act } };
}

function stayCovers(npc, scene, clock) {
    const stay = [...(npc.stays ?? [])].reverse().find(s => s.at >= scene);
    if (!stay || !Number.isFinite(clock?.elapsed)) return false;
    return clock.elapsed - stay.elapsed < STAY_SECONDS;
}

/** They turned up during this same might block (any segment of it): no overdue note until it ends. */
const appearedThisBlock = (npc, sched) => (npc.appearances ?? []).some(a => a.blockStart === sched.blockStart);

/**
 * Who is in the player's scene after message `index`.
 * An NPC already in the scene is not removed when their hour ends; the narrator gets an overdue note instead.
 * Saved people are never filled in as unnamed strangers: they are here only by schedule, an appearance stamp for a might block, or following.
 * Mid-block (a wandering chain moving on) there is no note; when the block ends the usual one applies.
 */
/** Whether person `id` is in the player's scene after each message from `from` to `end` (presentAt's rule; [] index 0 = `from`). */
function sceneWalk(chat, frames, from, end, id, env) {
    const out = [];
    let inScene = false, ban = false;
    for (let j = from; j <= end; j++) {
        const then = frames[j]?.get(id);
        if (then) {
            if (then.status === 'dead' || then.status === 'missing') { inScene = false; ban = true; out.push(false); continue; }
            const stamps = stampsOn(chat[j]).filter(s => s.id === id);
            if (stamps.some(s => s.type === 'npc_leave')) { ban = true; inScene = false; }
            if (stamps.some(s => s.type === 'npc_follow' || s.type === 'npc_along')) ban = false;
            if (!ban) {
                const due = duePlace(then, j, env);
                const hereJ = env.playerAt(j);
                if (due?.address && due.address === hereJ && !due.awaiting) inScene = true;
                else if (then.held?.place && then.held.place === hereJ && rejoined(then, j, env)) inScene = true;
            }
        }
        out.push(inScene);
    }
    return out;
}
/** In the player's scene after each message 0..end: the walk restarts wherever the player's place changes (sceneStart). */
function sceneFlags(chat, frames, end, id, env) {
    const out = [];
    let from = 0;
    for (let j = 0; j <= end; j++) {
        if (j > 0 && env.playerAt(j) !== env.playerAt(j - 1)) from = j;
        if (j === end || env.playerAt(j + 1) !== env.playerAt(j)) out.push(...sceneWalk(chat, frames, from, j, id, env));
    }
    return out;
}
/**
 * M3b slice 3: who redresses off-screen before message `index` is narrated: [{id, why: 'day' | 'shift'}]. Someone with a scene
 * clothing change still in force (replay.mjs isSceneOutfit, after their last redress) who is NOT in the player's scene now,
 * when the game day is later than the day of the anchor (their last clothing change, or the last message they were in the
 * scene after it), or their schedule entry changed since the anchor. Someone with the player is never redressed, whatever the
 * clock does. No timers: the clock is read only at messages. Pure (no stamps written): prepareNpcs stamps the answer.
 */
export function redressDue(chat, index, cast, env) {
    const end = Math.max(0, Math.min(index ?? 0, (chat?.length ?? 1) - 1));
    if (!chat?.length || !env?.clock || !env?.playerAt) return [];
    const frames = framesOf(chat, end, cast, env.clock, { pin: env.pin !== false });
    const out = [];
    for (const npc of frames[end]?.values() ?? []) {
        const cut = redressCutOf(chat, npc.id, end);
        let last = -1;
        for (let k = Math.max(0, cut); k <= end; k++) {
            for (const s of stampsOn(chat[k], chat[k]?.swipe_id ?? 0)) if (s.id === npc.id && s.committed && s.committed.op !== 'end' && isSceneOutfit(s)) last = k;
        }
        if (last < 0) continue;
        const flags = sceneFlags(chat, frames, end, npc.id, env);
        if (flags[end]) continue;
        let anchor = last;
        for (let j = end - 1; j >= last; j--) if (flags[j]) { anchor = j; break; }
        const c0 = env.clock(anchor), c1 = env.clock(end);
        if (Number.isFinite(c0?.day) && Number.isFinite(c1?.day) && c1.day > c0.day) { out.push({ id: npc.id, why: 'day' }); continue; }
        const was = entryKey(scheduleAt(frames[anchor]?.get(npc.id), c0, env));
        for (let j = anchor + 1; j <= end; j++) {
            if (entryKey(scheduleAt(frames[j]?.get(npc.id), env.clock(j), env)) !== was) { out.push({ id: npc.id, why: 'shift' }); break; }
        }
    }
    return out;
}

export function presentAt(chat, index, cast, env) {
    const end = Math.max(0, Math.min(index ?? 0, (chat?.length ?? 1) - 1));
    if (!chat?.length) return [];
    const frames = framesOf(chat, end, cast, env?.clock, { pin: env?.pin !== false });
    if (!frames.length) return [];
    const scene = sceneStart(end, i => env.playerAt(Math.min(i, end)));
    const here = env.playerAt(end);
    const clock = env.clock(end);
    const v = viewpointAt(chat, end); // P1b: the character the player controls is never one of the people here (the protagonist block)
    const allNow = [...frames[end].values()];
    const out = [];
    for (const npc of frames[end].values()) {
        if (npc.id === v || npc.status === 'dead' || npc.status === 'missing') continue;
        if (!sceneWalk(chat, frames, scene, end, npc.id, env).at(-1)) continue;
        const now = frames[end].get(npc.id);
        const due = duePlace(now, end, env);
        let overdue = '', alongDue = null, activity = due?.activity ?? '';
        if (!now.following && (!due || due.address !== here)) {
            const sched = scheduleAt(now, clock, env);
            const covered = stayCovers(now, scene, clock);
            // 5C B1: someone who came along with the player and whose hour has ended is still with the player: no "an
            // hour late" or absent-elsewhere line, but where they would usually be now (offmap: its own words).
            // A might entry (one of several places) takes this branch too: the first option that resolves is named, and
            // with none the line is left out (Ast, 5C round 1).
            if (now.held?.along && now.held.with && !rejoined(now, end, env) && sched) {
                activity = `with ${env.personName?.(now.held.with) || now.held.with}`;
                const activityKind = 'with', activityWith = now.held.with;
                const where = sched.kind === 'might' ? firstMightPlace(sched.entry, env) : sched.offmap ? (sched.where || sched.entry?.where || sched.activity || 'elsewhere') : placeLabel(env, sched.address);
                if (!covered && where) alongDue = { where, activity: sched.entry?.activity || sched.activity || 'elsewhere' };
                out.push({ ...publicNpc(now), activity, activityKind, activityWith, place: here, here, overdue: '', alongDue, kind: 'stay', known: knows(now, v, allNow) });
                continue;
            }
            const movedOn = { id: 'narration.npc_moved_on', vars: { name: capFirst(shownName(now, v, allNow)) } };
            if (sched?.kind === 'might') overdue = covered || appearedThisBlock(now, sched) ? '' : movedOn;
            else if (sched?.offmap) overdue = covered ? '' : offmapAbsent(now, sched);
            else if (sched && sched.address !== here) overdue = covered ? '' : overdueNote(now, sched, clock, env);
            else if (!sched && (now.appearances ?? []).some(a => a.at >= scene)) overdue = covered ? '' : movedOn;
        }
        out.push({ ...publicNpc(now), activity, activityKind: due?.activityKind ?? '', activityWith: due?.activityWith ?? '', place: due?.address ?? here, here, overdue, kind: due?.kind ?? 'scene', known: knows(now, v, allNow) });
    }
    out.sort((a, b) => a.name.localeCompare(b.name));
    return out;
}

/**
 * Saved people who belong here (a schedule stop at this place, or a {{npc:id}} token in the lore being fed, `lore`)
 * but are not in the scene now. One line each, from the schedule entry in force; with none, no place is named (never invented). `onOffmap` is called for each line
 * about someone elsewhere (every line: the caller then adds the elsewhere rule, narration.offmap_found).
 */
export function absentAt(chat, index, cast, env, { lore = '', present = [], onOffmap = () => {} } = {}) {
    const end = Math.max(0, Math.min(index ?? 0, (chat?.length ?? 1) - 1));
    if (!chat?.length) return [];
    const frames = framesOf(chat, end, cast, env?.clock);
    if (!frames.length) return [];
    const here = env.playerAt(end);
    const clock = env.clock(end);
    const ids = new Set((present ?? []).map(p => p.id));
    const named = new Set(npcTokenIds(lore));
    const v = viewpointAt(chat, end); // P1b: never an absence line for the character the player controls
    const out = [];
    for (const npc of frames[end].values()) {
        if (ids.has(npc.id) || npc.following || npc.id === v) continue;
        const sched = scheduleAt(npc, clock, env);
        const stops = (npc.schedule ?? []).filter(e => e && !e.broken && e.place).some(e => resolveSchedulePlace(e.place, env).address === here);
        const nearHere = !!(sched?.offmap && withinNear(here, sched.near));
        if (!stops && !named.has(String(npc.id).toLowerCase()) && !nearHere) continue;
        if (npc.status === 'dead' || npc.status === 'missing') {
            const who = shownName(npc);
            out.push(P('narration.npc_absent_status', { name: capFirst(who), status: npc.status, reason: npc.statusReason ? ` (${npc.statusReason})` : '' }));
            continue;
        }
        if (sched?.offmap) { out.push(offmapAbsentLine(npc, sched)); onOffmap(); continue; }
        const where = sched && sched.address !== here
            ? ` (${[sched.activity, env.names ? env.names(sched.address) : sched.address].filter(Boolean).join(', ')})` : '';
        const who = shownName(npc);
        // R4 N3: what is true, not a ban; the elsewhere rule line (narration.offmap_found) follows it (R5: narration.npc_absent).
        out.push(P('narration.npc_absent', { name: capFirst(who), where }));
        onOffmap();
    }
    return out.sort();
}

function publicNpc(n) {
    return {
        id: n.id, name: n.name, pronouns: n.pronouns ?? '', npcKind: n.npcKind ?? '', role: n.role ?? '', gist: n.gist ?? '', // name-ok: the record, not prompt text
        ...(n.playable === true ? { playable: true } : {}), // P1b R1: the map's cast state, which Save as new NPC / Update seed from
        status: n.status ?? 'alive', baseStatus: n.baseStatus ?? 'alive', statusReason: n.statusReason ?? '', baseStatusReason: n.baseStatusReason ?? '',
        manner: n.manner ?? '', speech: n.speech ?? '', says: n.says ?? '', wants: n.wants ?? '', agenda: n.agenda ?? '', baseAgenda: n.baseAgenda ?? '',
        conditions: cloneList(n.conditions), baseConditions: cloneList(n.baseConditions),
        looks: n.looks ?? '', body: n.body ?? '', outfit: n.outfit ?? '',
        appearance: clone(n.appearance ?? {}), worn: cloneList(n.worn), carried: cloneList(n.carried), ...(n.dressAs ? { dressAs: n.dressAs } : {}),
        pinned: n.pinned ? { ...n.pinned } : null,
        sources: clone(n.sources ?? {}),
        importedEffects: (n.liveOps ?? []).filter(o => o.imported).map(o => ({ owner: o.owner, op: o.committed?.op, target: o.committed?.target, text: o.committed?.text, intent: o.committed?.intent || '', lasts: o.lasts, start: o.start })),
        lasting: n.lasting ? { ...n.lasting } : null, knownBy: clone(n.knownBy ?? {}), seenBy: clone(n.seenBy ?? {}),
        base: { ...(n.base ?? { looks: n.looks ?? '', body: n.body ?? '', outfit: n.outfit ?? '' }) },
        effects: (n.effects ?? []).map(e => ({ ...e, fields: (e.fields ?? []).slice(), text: e.text ? { ...e.text } : undefined })),
        caches: clone(n.caches ?? {}),
        appearanceHow: n.appearanceHow ?? 'base', appearanceKey: n.appearanceKey ?? '',
        looksHow: n.looksHow ?? 'base', looksKey: n.looksKey ?? '',
        liveOps: (n.liveOps ?? []).map(o => ({ owner: o.owner, lasts: o.lasts ?? null, start: o.start, intent: o.committed?.intent || o.intent || '', fields: o.committed?.fields || '' })),
        unknownAs: n.unknownAs ?? '', aliases: [...(n.aliases ?? [])], unconfirmed: (n.unconfirmed ?? []).slice(),
        relations: clone(n.relations ?? {}), castRelations: clone(n.castRelations ?? {}), secrets: cloneList(n.secrets), facts: [...n.facts], core: [...(n.core ?? [])], historical: [...(n.historical ?? [])],
        memory: n.memory.slice(),
        ...(n.stats !== undefined ? { stats: clone(n.stats) } : {}), ...(n.image !== undefined ? { image: n.image } : {}),
        following: n.following ? { ...n.following } : null, from: n.from,
        schedule: n.schedule.map(e => ({ ...e })),
    };
}

/** The latest folded NPC, for export and the character bar. */
export function npcAt(chat, index, cast, id, clock = null) {
    const frames = framesOf(chat, index, cast, clock);
    const end = frames.length - 1;
    if (end < 0) return null;
    const n = frames[end].get(id);
    return n ? publicNpc(n) : null;
}

/**
 * When a field change ends, for the inspector: {lasting: true}, or {lasts, until: {day, hour, minute} | null, over}.
 * Worked out from the game clock at the stamp's message (nothing stored): `env.clock(i)` and `env.timeAt(seconds)`.
 */
export function expiryOf(s, i, end, env) {
    const lasts = Number.isFinite(s?.lasts) ? s.lasts : lastsMinutes(s?.lasts);
    if (!lasts) return { lasting: true };
    let start = Number.isFinite(s?.start) ? s.start : null, now = null, until = null;
    try { if (!Number.isFinite(start)) start = env.clock(i)?.elapsed; now = env.clock(end)?.elapsed; } catch { /* no clock */ }
    if (!Number.isFinite(start)) return { lasts, until: null, over: false };
    try { until = env.timeAt?.(start + lasts * 60) ?? null; } catch { until = null; }
    return { lasts, until, over: Number.isFinite(now) && now >= start + lasts * 60 };
}

/** What a card about a stamp was drawn from: a click from a card drawn before any of this changed is stale. */
export function stampSig(s) {
    const t = JSON.stringify([s?.decisionRev ?? 1, s?.off === true, s?.text, s?.note, s?.reason, s?.line, s?.place, s?.pending, s?.candidate?.token ?? null, s?.candidate?.phase ?? null]);
    let h = 0x811c9dc5; // FNV-1a: a short tag, so every stamp in the map broadcast stays small
    for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(36);
}
/**
 * Where everyone stands at the end of the chat, for the map's cast browser: the folded NPC, where they are and why,
 * whether they are in the player's scene, and every stamp about them (with its message index). `cast` is the cast list.
 */
const fullAt = n => dressView(n)?.silhouette?.level === 'full';
/**
 * M3d: did the player witness the start of the current run of full concealment of person p (after message last)? Walks back
 * from last over the frames through the continuous run of messages where p is at full concealment. Switching which item is
 * outermost while p stays at full does not restart the run (robe on, a cloak over it, the cloak off: one run); dropping below
 * full ends it. The run's first message is where it began. That counts only when the message carries a scene clothing change
 * for p (replay.mjs isSceneOutfit; a redress is not one: it clears them and dresses p off-screen), and p was in the player's
 * scene when it committed (sceneWalk: presentAt's rule). A run that began before any such message (the file, an imported
 * change, a redress) or while the player was away was not seen, whatever was added later while she stayed at full. Scene
 * changes do not end it.
 */
function witnessed(p, last, { chat, env, frames, viewer = null }) {
    const id = p.id;
    const vId = viewer || viewpointAt(chat, last);
    if (vId && vId === id) return true;
    const cur = k => frames[k]?.get(id);
    for (let k = last; k >= 0; k--) {
        const now = cur(k);
        if (!now || !fullAt(now)) return false;
        // before message 0 the worn list is the baseline the cast file pinned (what she walked in wearing)
        const before = k > 0 ? cur(k - 1) : { npcKind: now.npcKind, worn: readBaselineMap(chat)[id]?.worn ?? [] };
        if (before && fullAt(before)) continue;
        // k is where this run began: was it a clothing change that viewer saw?
        const stamped = stampsOn(chat[k], chat[k]?.swipe_id ?? 0).some(s => s.id === id && s.committed && s.committed.op !== 'end' && isSceneOutfit(s));
        if (!stamped) return false;
        const vAtK = viewpointAt(chat, k);
        const from = sceneStart(k, i => env.playerAt(Math.min(i, k)));
        try {
            if (!vId || vId === vAtK) return !!sceneWalk(chat, frames, from, k, id, env).at(-1);
            if (id === vAtK) return !!sceneWalk(chat, frames, from, k, vId, env).at(-1);
            // P3a: neither p nor viewer was V at message k — check whether both were in the same place at k.
            const vRec = frames[k]?.get(vId);
            if (!vRec) return false;
            const pPlace = npcWhy(now, k, env)?.place || positionOf(chat, k, id)?.address || '';
            const vPlace = npcWhy(vRec, k, env)?.place || positionOf(chat, k, vId)?.address || '';
            return !!pPlace && pPlace === vPlace;
        } catch { return false; } // no clock or place: not known to be in the same room
    }
    return false;
}
/**
 * M3d: the figure label the name portal shows for p (null when there is none): an explicit disguise label (appearance.disguise,
 * set by the author) wins; else the computed label at full concealment. inView: the player witnessed p become concealed (see
 * witnessed above) and it has not ended since, so someone the player knows keeps the name with the figure word ("Hesk,
 * cloaked"). A disguise is never in view: it only becomes known when the author sets it. The word is the figure item's, or
 * words.disguised. frames (framesOf through end) come from the caller or are built from cast (cached per turn, figureFrames); view: false skips the walk
 * (the portal needs it only for someone the player knows).
 */
// M3d: framesOf for the portal's walk, kept for the turn: keyed by the chat array, its length, the last message's swipe and
// the chat id. A message added, a swipe changed or another chat rebuilds it. Edits in place on a message are not part of the
// key, as for the other per-turn memos.
let figureFrameCache = null;
let figureEnvCache = null;
export const figureFrameStats = { builds: 0, envs: 0 };
const figureKey = (chat, chatId, gen) => JSON.stringify([chat.length, chat[chat.length - 1]?.swipe_id ?? 0, chatId ?? null, gen ?? null]);
/** npcEnv built by the thunk make, kept for the same turn key as the frames. */
function figureEnv(chat, make, chatId, gen) {
    const key = figureKey(chat, chatId, gen);
    if (figureEnvCache && figureEnvCache.chat === chat && figureEnvCache.key === key) return figureEnvCache.env;
    figureFrameStats.envs++;
    const env = make();
    figureEnvCache = { chat, key, env };
    return env;
}
function figureFrames(chat, last, cast, env, chatId, gen) {
    const key = figureKey(chat, chatId, gen);
    if (figureFrameCache && figureFrameCache.chat === chat && figureFrameCache.key === key && figureFrameCache.last === last) return figureFrameCache.frames;
    figureFrameStats.builds++;
    const frames = framesOf(chat, last, cast);
    figureFrameCache = { chat, key, last, frames };
    return frames;
}
export function figureOf(p, { chat = [], end = (chat?.length ?? 1) - 1, env = null, cast = [], frames = null, view = true, viewer = null, chatId = null, gen = null } = {}) {
    if (!p) return null;
    const disguise = String(p.appearance?.disguise ?? '').trim();
    const sil = disguise ? null : dressView(p)?.silhouette;
    if (!disguise && sil?.level !== 'full') return null;
    const label = disguise || sil.figureLabel;
    const word = disguise ? String(outfitData().silhouette?.words?.disguised ?? '') : sil.figureWord;
    let inView = false;
    if (!disguise && view && chat?.length && (typeof env === 'function' || typeof env?.playerAt === 'function')) {
        const last = Math.max(0, Math.min(end, chat.length - 1));
        if (typeof env === 'function') env = figureEnv(chat, env, chatId, gen); // the scene's npcEnv, built only when a walk needs it
        const fs = frames ?? figureFrames(chat, last, cast, env, chatId, gen);
        inView = witnessed(p, last, { chat, env, frames: fs, viewer });
    }
    return { label, word, inView, disguise: !!disguise };
}
/** M3d: the inspector's concealment readout for a folded person (silhouette.mjs concealmentSummary), or null with no silhouette table. */
function concealmentOf(n, chat, end, env, frames) {
    const sil = dressView(n)?.silhouette;
    if (!sil || !SIL?.concealmentSummary) return null;
    const f = figureOf(n, { chat, end, env, frames });
    return SIL.concealmentSummary(sil, { data: outfitData().silhouette ?? null, label: f?.label ?? '', word: f?.word ?? '', disguise: String(n.appearance?.disguise ?? '').trim(), inView: !!f?.inView });
}
export function npcPlayState(chat, cast, env) {
    const end = (chat?.length ?? 0) - 1;
    if (end < 0) return [];
    const frames = framesOf(chat, end, cast, env?.clock);
    const last = frames[end];
    if (!last) return [];
    let present = new Set();
    try { present = new Set(presentAt(chat, end, cast, env).map(n => n.id)); } catch { /* no position without a clock */ }
    let declined = new Set();
    try { declined = declinesInScene(chat, end, i => env.playerAt(i)); } catch { /* no position */ }
    const stamps = new Map();
    const attempts = new Map();
    const dropped = new Map(); // M3a: person -> outfit garment names the catalog lacks
    // LD-20 item 9: changes ended early (owner -> the end's message): the inspector shows them as over.
    const endedAt = new Map();
    chat.forEach((msg, i) => { for (const s of liveNpcStamps(msg, msg.swipe_id ?? null)) if (s?.committed?.op === 'end' && s.committed.endsOwner && !endedAt.has(s.committed.endsOwner)) endedAt.set(s.committed.endsOwner, i); });
    chat.forEach((msg, i) => {
        const swipe = msg.swipe_id ?? null;
        const list = msg?.extra?.[NPC_KEY];
        // Live v2 stamps (turned-off ones too: the inspector lists them); `index` stays the row's place in the raw list.
        if (Array.isArray(list)) for (const s of liveNpcStamps(msg, swipe, { off: true })) {
            const index = list.indexOf(s);
            if (typeof s.id !== 'string') continue;
            if (!stamps.has(s.id)) stamps.set(s.id, []);
            const extra = {};
            if (s.type === 'npc_fact') { extra.field = s.field ?? 'fact'; extra.text = typeof s.text === 'string' ? s.text : ''; }
            else if (s.type === 'npc_appearance' || s.type === 'npc_baseline') {
                extra.intent = s.committed?.intent || s.candidate?.intent || s.intent || '';
                extra.op = s.committed?.op || s.candidate?.op || s.op || '';
                extra.target = s.committed?.target || s.candidate?.target || s.target || '';
                extra.lasting = !(s.lasts > 0);
                extra.identity = s.identity;
                extra.decisionRev = s.decisionRev ?? 1;
                extra.candidate = s.candidate ? s.candidate.phase : '';
                extra.candidateToken = s.candidate?.token || '';
                if (s.type === 'npc_baseline' || s.committed?.kind === 'baseline') extra.baseField = s.committed?.field || 'body';
                if (s.candidate?.phase === 'review') {
                    extra.diffs = reviewFields(s.candidate, { all: true });
                    // LD-12: the same summary lines the chat card shows ("Hesk: hair changed (for 2h)"), not "appearance proposal"
                    if (s.candidate.lastingPreview && s.candidate.livePreview) extra.reviewLines = reviewSummary(s.candidate, last.get(s.id)?.name ?? s.record?.name ?? s.id, reviewFields(s.candidate));
                }
                const sc = s.candidate ?? s.committed;
                if (sc && sc.kind !== 'baseline' && s.kind !== 'baseline') extra.scopeLevel = sc.scope === 'heavy' ? 'heavy' : 'light', extra.scope = `${sc.scope === 'heavy' ? 'full rewrite' : 'light touch'}${sc.why ? `: ${sc.why}` : ''}`;
            }
            else if (s.type === 'npc_appearance_cache') continue;
            else if (s.type === 'npc_memory') extra.note = typeof s.note === 'string' ? s.note : '';
            else if (s.type === 'npc_disposition') { extra.value = s.value ?? ''; extra.reason = typeof s.reason === 'string' ? s.reason : ''; }
            else if (s.type === 'npc_status') { extra.status = s.status ?? ''; extra.reason = typeof s.reason === 'string' ? s.reason : ''; }
            else if (s.type === 'npc_agenda') extra.text = typeof s.text === 'string' ? s.text : '';
            else if (s.type === 'npc_condition') { extra.text = typeof s.text === 'string' ? s.text : ''; extra.condId = s.condId ?? ''; if (s.lasts) extra.lasts = s.lasts; }
            else if (s.type === 'npc_condition_end') { extra.text = typeof s.text === 'string' ? s.text : ''; extra.condId = s.condId ?? ''; }
            else if (s.type === 'npc_schedule') extra.count = Array.isArray(s.schedule) ? s.schedule.length : 0;
            stamps.get(s.id).push({ msg: i, type: s.type, off: s.off === true, pending: s.pending === true || !!(s.candidate && !s.committed), where: s.where, place: s.place, owner: s.owner || s.identity?.owner || '', identity: s.identity || null, decisionRev: s.decisionRev ?? 1, summary: stampSummary(s, last.get(s.id)?.name ?? s.record?.name ?? s.id, { nameOf: env?.names, personName: id => last.get(id)?.name || '' }), ...extra, ...(s.type === 'npc_appearance' || s.type === 'npc_baseline' ? { expiry: endedAt.has(s.owner) ? { ...expiryOf(s, i, end, env), over: true, ended: endedAt.get(s.owner) } : expiryOf(s, i, end, env) } : {}), index, sig: stampSig(s) }); // name-ok: inspector
        }
        for (const d of Array.isArray(msg?.extra?.[OUTFIT_DROPPED_KEY]) ? msg.extra[OUTFIT_DROPPED_KEY] : []) {
            if (!d?.id) continue;
            if (!dropped.has(d.id)) dropped.set(d.id, []);
            dropped.get(d.id).push({ msg: i, op: d.op ?? '', name: String(d.name ?? '') });
        }
        const found = msg?.extra?.[FOUND_KEY];
        if (Array.isArray(found)) for (const f of found) {
            if (!f || (swipe != null && f.swipe != null && f.swipe !== swipe)) continue;
            const id = f.id || '';
            if (!id) continue;
            if (!attempts.has(id)) attempts.set(id, []);
            attempts.get(id).push({ msg: i, ok: !!f.ok, reason: f.reason ?? '', ...(f.detail ? { detail: f.detail } : {}), where: f.where ?? '', place: f.place ?? '', source: f.source ?? '' });
        }
    });
    const out = [];
    for (const n of last.values()) {
        let due = null;
        try { due = duePlace(n, end, env); } catch { /* no clock */ }
        out.push({ ...publicNpc(n), held: n.held ? { ...n.held } : null, position: due ? { place: due.address, kind: due.kind, activity: due.activity ?? '' } : null,
            present: present.has(n.id), stamps: stamps.get(n.id) ?? [], foundAttempts: attempts.get(n.id) ?? [], record: exportRecord(n), why: { ...npcWhy(n, end, env, { declined }), droppedGarments: dropped.get(n.id) ?? [], concealment: concealmentOf(n, chat, end, env, frames) } });
    }
    out.sort((a, b) => a.name.localeCompare(b.name));
    return out;
}

/**
 * Under the hood, for the map's inspector: why `n` (a folded NPC) is where they are after message `j`.
 * Every roll is the same seeded one presentAt uses, so this never disagrees with the narrator.
 */
export function npcWhy(n, j, env, { declined = null } = {}) {
    const clock = (() => { try { return env.clock(j); } catch { return null; } })();
    const tier = n.manner || n.speech || n.secrets?.length || Object.values(n.relations ?? {}).some(r => r?.bond) || (n.facts?.length ?? 0) > (n.core?.length ?? 0) ? 'full' : 'stub';
    const out = { clock: clock ? { day: clock.day, hour: clock.hour, minute: clock.minute } : null, tier, from: n.from, following: n.following ? { ...n.following } : null,
        held: null, schedule: null, kind: null, place: null, reason: '', declined: false };
    if (declined && declined.has(normName(n.name))) out.declined = true; // name-ok: inbound match
    if (!clock) { out.reason = 'No game clock yet.'; return out; }
    let due = null; try { due = duePlace(n, j, env); } catch { /* no position */ }
    out.kind = due?.kind ?? null; out.place = due?.address ?? null;
    try { if (n.held?.place) out.held = { place: n.held.place, at: n.held.at, active: holdActive(n, j, env) }; } catch { /* ignore */ }
    const entries = n.schedule ?? [];
    const sched = (() => { try { return scheduleAt(n, clock, env); } catch { return null; } })();
    if (entries.length) {
        const i = sched ? entries.indexOf(sched.entry) : -1;
        const e = sched?.entry;
        const timed = e && (e.fromMin != null || e.toMin != null);
        const inside = timed && inTimeWindow(clock.minutes ?? 0, e.fromMin, e.toMin, env?.dayMinutes ?? DAY_MINUTES);
        const near = sched?.near ?? null;
        out.schedule = { entry: i, address: sched?.address ?? null, how: sched?.how ?? null, activity: sched?.activity ?? '',
            offmap: !!sched?.offmap, where: e?.where ?? '', near,
            ...(sched?.kind === 'might' ? { might: { from: e.from, to: e.to, blockStart: sched.blockStart, blockEnd: sched.blockEnd, segStart: sched.segStart, segEnd: sched.segEnd, roll: sched.roll, pick: sched.pick,
                wandering: !!e.wandering, area: sched.area ?? null, note: sched.note ?? '', stamped: !!appearanceFor(n, sched) } } : {}),
            why: sched?.kind === 'might' ? `Entry ${i + 1}: ${mightWhy(n, sched, env)}`
                : i < 0 ? 'No entry resolves to a place in this world.'
                : sched?.offmap ? `Off the map: ${e?.activity || 'away'}${e?.where ? ` (${e.where})` : ''}. Near ${nearPhrase(near)}.`
                    : sched?.how === 'found' ? `Found in this chat (${e?.where || 'that where'} → ${sched.address}). ${inside ? `Entry ${i + 1} covers ${e.from}–${e.to}.` : !timed ? `Entry ${i + 1} has no times and fills the rest of the day.` : `Entry ${i + 1} is in force.`}`
                        : inside ? `Entry ${i + 1} covers ${e.from}–${e.to}.` : !timed ? `No timed entry covers now; entry ${i + 1} has no times and fills the rest of the day.` : `No entry covers now; entry ${i + 1} is the first that resolves.`,
            broken: entries.map((x, k) => (x?.broken ? k : -1)).filter(k => k >= 0) };
    }
    out.disposition = attitudeOf(n);
    out.memory = [...(n.memory ?? [])];
    out.reason = n.following ? `Following ${env?.personName?.(n.following.who) || n.following.who}.`
        : out.held?.active ? 'Told to stay; the hold is still on.'
            : due?.kind === 'schedule' || due?.kind === 'might' ? (out.schedule?.why ?? 'On their schedule.')
                : 'Nowhere this hour.';
    return out;
}

/** Where a might pick reads in the inspector: a room's name, an off-map place, or away. */
function mightLabel(sched, env) {
    if (sched.address) return placeLabel(env, sched.address);
    if (sched.near?.kind === 'stub') return `${sched.near.name} (off the map)`;
    if (sched.near?.kind === 'text') return `${sched.near.text} (off the map)`;
    return 'away';
}
/**
 * The inspector's account of a might block: "Might be here 10:00–13:00: rolled 34 → Market Lane", "Away this block (rolled 81)",
 * "Wandering: Market Lane 10:45–11:15, then the store until 12:00", plus "Area: Courtyard, highest of 3 rooms" and any note.
 */
export function mightWhy(npc, sched, env) {
    const e = sched.entry, D = dayOf(env);
    const t = m => hhmmOf(((m % D) + D) % D);
    const any = e.anywhere === true;
    const areaWhy = sched.area ? (sched.area.of === 1
        ? `Area: ${placeLabel(env, sched.address)}, its only ${any ? '' : 'public '}room in ${sched.area.name}${any ? ' (private rooms included)' : ''}.`
        : `Area: ${placeLabel(env, sched.address)}, highest of ${sched.area.of} rooms in ${sched.area.name}${any ? ' (private rooms included)' : ''}.`) : '';
    const tail = [areaWhy, sched.note ?? ''].filter(Boolean).join(' ');
    let head;
    if (e.wandering) {
        let next = null;
        if (sched.segEnd < sched.blockEnd) next = mightAt(npc, e, sched.segEnd, env);
        head = `Wandering ${e.from}–${e.to}: ${mightLabel(sched, env)} ${t(sched.segStart)}–${t(sched.segEnd)} (rolled ${sched.roll})${next ? `, then ${mightLabel(next, env)} until ${t(next.segEnd)}` : ''}.`;
    } else head = sched.how === 'nowhere' && !sched.note ? `Away this block, ${e.from}–${e.to} (rolled ${sched.roll}).` : `Might be here ${e.from}–${e.to}: rolled ${sched.roll} → ${mightLabel(sched, env)}.`;
    return tail ? `${head} ${tail}` : head;
}

/** Whether any might option of `e` can put someone in `place` (optionRooms, the roll's own resolver). */
const mightPointsAt = (e, place, env) => (e.options ?? []).some(o => optionHas(o, place, env, e.anywhere === true));

/**
 * Who's at `place` after message `index`: everyone due there, plus everyone whose schedule points there but who is
 * not there now, with the reason (another entry, a might block that rolled elsewhere, following someone, told to stay elsewhere).
 */
export function whoAt(chat, index, cast, env, place) {
    const end = Math.max(0, Math.min(index ?? 0, (chat?.length ?? 1) - 1));
    if (!chat?.length || !place) return [];
    const frames = framesOf(chat, end, cast, env?.clock);
    const last = frames[end];
    if (!last) return [];
    let present = new Set();
    try { present = new Set(presentAt(chat, end, cast, env).map(n => n.id)); } catch { /* no clock */ }
    const out = [];
    for (const n of last.values()) {
        const w = npcWhy(n, end, env);
        let due = null; try { due = duePlace(n, end, env, { useRoll: true }); } catch { /* no clock */ }
        const live = (n.schedule ?? []).filter(e => e && !e.broken);
        const pointsHere = live.some(e => !isMight(e) && e.place && (resolveSchedulePlace(e.place, env).address ?? e.place) === place)
            || live.some(e => !isMight(e) && !e.place && withinNear(place, nearOf(e, env)))
            || live.some(e => isMight(e) && mightPointsAt(e, place, env)) || n.held?.place === place;
        const here = due?.address === place;
        if (!here && !pointsHere && !present.has(n.id)) continue;
        let reason = w.reason;
        if (!here && pointsHere) {
            if (n.following) reason = `Not here: following ${last.get(n.following.who)?.name || n.following.who}.`;
            else if (w.held?.active && n.held.place !== place) reason = 'Not here: told to stay somewhere else.';
            else if (w.schedule?.might) reason = `Not here: ${w.schedule.why}`;
            else if (w.schedule?.offmap) reason = `Not here: ${offmapAbsentLine(n, { activity: w.schedule.activity, where: w.schedule.where, near: w.schedule.near })}`;
            else if (w.schedule && w.schedule.address !== place) reason = `Not here: ${w.schedule.why} (${placeLabel(env, w.schedule.address ?? '') || 'nowhere'}${w.schedule.activity ? `, ${w.schedule.activity}` : ''})`;
            else reason = `Not here now. ${w.reason}`;
        }
        out.push({ id: n.id, name: n.name, here, inScene: present.has(n.id), kind: here ? due?.kind ?? null : null, activity: here ? due?.activity ?? '' : '', reason }); // name-ok: inspector
    }
    out.sort((a, b) => (b.here - a.here) || a.name.localeCompare(b.name));
    return out;
}

/**
 * What the narrator was told for the reply at message `reply`: the scene as it stood after the message before, the stored
 * focus (or the focus rules on that user message), and the npcSlices text, with who was listed at which depth and which memories went in.
 */
export function narratorView(chat, reply, cast, env, focusKey = 'worldscrawl_focus') {
    const before = reply - 1;
    if (!chat?.length || before < 0) return null;
    let present = [];
    try { present = presentAt(chat, before, cast, env); } catch (e) { return { reply, error: e.message }; }
    let ui = -1;
    for (let i = before; i >= 0; i--) if (chat[i]?.is_user) { ui = i; break; }
    const stored = ui >= 0 ? chat[ui]?.extra?.[focusKey] : null;
    const focus = stored && stored.depth ? stored : focusRules(ui >= 0 ? chat[ui]?.mes ?? '' : '', present);
    let asked = [];
    try { asked = askedLoreNames(chat, before, i => env.playerAt(i)); } catch { asked = []; }
    let people = [];
    try { people = [...(framesOf(chat, before, cast, env?.clock).at(-1)?.values() ?? [])]; } catch { people = []; }
    const viewer = viewpointAt(chat, before);
    const protagonist = viewer ? people.find(p => p.id === viewer) ?? null : null;
    const tiers = npcTiers(present, focus, { chat, index: before, said: ui >= 0 ? chat[ui]?.mes ?? '' : '', asked, people, viewer });
    const slices = npcSlices(present, focus, { tiers, pc: env?.pc || 'the player', lines: { said: ui >= 0 ? chat[ui]?.mes ?? '' : '' }, people, viewer });
    const knowledge = knowledgeBlock({ present, protagonist, viewer, people, tiers, focus });
    const listed = present.map(p => ({ id: p.id, name: p.name, depth: focus?.id === p.id && focus.depth !== 'present' ? focus.depth : 'present', // name-ok: inspector
        memories: focus?.id === p.id && focus.depth && focus.depth !== 'present' ? (p.memory ?? []).map(m => renderDisguisedMemory(m, p, people, { viewer })) : [],
        tier: tiers[p.id].tier, why: tiers[p.id].why, topical: tiers[p.id].topical ? tiers[p.id].topicalWhy : tiers[p.id].namedFacts?.length ? 'a fact names someone just named' : '', relations: tiers[p.id].relations,
        secretIdentity: (() => { const s = secretIdentity(p, viewer, people); return s ? { as: s.as, who: s.who } : null; })(),
        known: p.known?.known !== false, nameWhy: p.known?.reason ?? '', shownAs: shownName(p, viewer, people) })); // name-ok: inspector
    let comings = [];
    try { comings = comingsAndGoings(chat, before, cast, env); } catch { comings = []; }
    return { reply, user: ui, focus: focus ? { id: focus.id ?? null, depth: focus.depth ?? 'present', stored: !!(stored && stored.depth) } : null, listed, comings, ...slices, knowledge };
}

const hhmm = m => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
/** The next absolute minute after `t` when where the schedule puts them could change: any entry's from or to, or the end of the might block or segment in force. */
function nextChange(npc, t, sched, env) {
    const D = dayOf(env), tod = ((t % D) + D) % D;
    let best = t + D;
    for (const e of npc?.schedule ?? []) for (const m of [e?.fromMin, e?.toMin]) if (m != null) best = Math.min(best, t + ((((m - tod) % D) + D) % D || D));
    if (sched?.kind === 'might') best = Math.min(best, sched.segEnd);
    return best;
}
/**
 * The stretches [start, end) of absolute minutes between t0 and t1 when the schedule alone (rolls and chains included, no
 * appearance stamp needed) puts them at `place`, clipped to the window. Walks entry boundaries, blocks and segments.
 */
export function visitsBetween(npc, t0, t1, place, env) {
    const out = [];
    let t = t0, cur = null, steps = 0;
    while (t < t1 && steps++ < 5000) {
        const sched = scheduleAt(npc, clockAtMinutes(t, env), env);
        const next = Math.min(nextChange(npc, t, sched, env), t1);
        if (sched?.address && sched.address === place) {
            if (cur && cur.end === t) cur.end = next;
            else { cur = { start: t, end: next }; out.push(cur); }
        }
        t = next;
    }
    return out;
}
/** The first time from `fromClock` to `toClock` that their schedule puts them at `place` (mid-chain included): {at (absolute minutes), clock} or null. */
export function nextTurnUp(npc, fromClock, toClock, place, env) {
    const t0 = absMinutes(fromClock, env);
    const t1 = Number.isFinite(toClock?.elapsed) && Number.isFinite(fromClock?.elapsed) ? t0 + Math.round((toClock.elapsed - fromClock.elapsed) / 60) : absMinutes(toClock, env);
    const v = visitsBetween(npc, t0, t1 + 1, place, env)[0];
    return v ? { at: v.start, clock: clockAtMinutes(v.start, env) } : null;
}

/**
 * Saved people who came or went between the last narrator reply and `end` while the player stayed put and game time passed:
 * ['[14:20] Hesk arrives.', '[15:00] Maren leaves.']. Only people outside the scene come and go (presentAt keeps anyone
 * already in the scene, so they never snap back to their schedule). The time is the schedule's start (arrival) or end
 * (departure) when it falls inside the wait, else the time now. Someone on a might block arrives at the block or segment
 * start, and every stretch the wait crosses where they come into this room and go again is listed (arrival and departure).
 */
export function comingsAndGoings(chat, end, cast, env) {
    let p = -1;
    for (let i = Math.min(end, (chat?.length ?? 0) - 1); i >= 0; i--) if (chat[i] && !chat[i].is_user && i < end) { p = i; break; }
    if (p < 0) return [];
    let before, now, c0, c1;
    try {
        if (env.playerAt(p) !== env.playerAt(end)) return [];
        c0 = env.clock(p); c1 = env.clock(end);
        if (!(c1?.elapsed > c0?.elapsed)) return [];
        before = presentAt(chat, p, cast, env); now = presentAt(chat, end, cast, env);
    } catch { return []; }
    // P2b R1: a same-room hop swaps who is the protagonist: presentAt leaves out A before and B after, so B looks gone and A
    // looks arrived although neither moved. Leave both out of the arrive/leave comparison (other people still count).
    const v0 = viewpointAt(chat, p), v1 = viewpointAt(chat, end);
    const swapped = new Set(v0 !== v1 ? [v0, v1].filter(Boolean) : []);
    const was = new Set(before.map(n => n.id)), is = new Set(now.map(n => n.id));
    const span = Math.round((c1.elapsed - c0.elapsed) / 60);
    const inside = m => m != null && ((m - (c0.minutes ?? 0)) % 1440 + 1440) % 1440 <= span;
    const at = m => hhmm(inside(m) ? m : c1.minutes ?? 0);
    const shown = n => capFirst(shownName(n));
    // R5 N7: each line is a prompt piece (narration.npc_arrives / npc_leaves / npc_fades); the list sorts by its [HH:MM] start.
    const arrives = (time, n) => P('narration.npc_arrives', { time, name: shown(n) });
    const leaves = (time, n) => P('narration.npc_leaves', { time, name: shown(n) });
    const D = dayOf(env), t0 = absMinutes(c0, env), t1 = t0 + span;
    const stamp = m => hhmm(((m % D) + D) % D);
    const here = env.playerAt(end);
    const lines = [];
    const covered = new Set(); // people whose lines came from the might walk
    let last = null;
    try { last = framesOf(chat, end, cast, env.clock).at(-1) ?? null; } catch { last = null; }
    for (const n of last?.values() ?? []) {
        if (swapped.has(n.id) || was.has(n.id) || n.following || !(n.schedule ?? []).some(e => e && !e.broken && isMight(e))) continue;
        const visits = visitsBetween(n, t0, t1, here, env);
        if (!visits.length) continue;
        let arrivedNow = false;
        visits.forEach((v, k) => {
            if (k === visits.length - 1 && v.end >= t1) { if (is.has(n.id)) { lines.push(arrives(stamp(v.start), n)); arrivedNow = true; } return; }
            lines.push(arrives(stamp(v.start), n), leaves(stamp(v.end), n));
        });
        if (arrivedNow || !is.has(n.id)) covered.add(n.id);
    }
    for (const n of now) if (!swapped.has(n.id) && !was.has(n.id) && !covered.has(n.id)) lines.push(arrives(at(scheduleAt(n, c1, env)?.entry?.fromMin), n));
    for (const n of before) if (!swapped.has(n.id) && !is.has(n.id)) {
        const sc = scheduleAt(n, c0, env);
        lines.push(leaves(sc?.kind === 'might' ? (sc.segEnd <= t1 ? stamp(sc.segEnd) : stamp(t1)) : at(sc?.entry?.toMin), n));
    }
    // Appearance effects that expired while the person was still in the scene.
    const beforeMap = new Map(before.map(n => [n.id, n]));
    for (const n of now) {
        const prev = beforeMap.get(n.id);
        if (!prev) continue;
        const still = new Set((n.liveOps ?? []).map(o => o.owner));
        for (const e of (prev.liveOps ?? [])) {
            if (!(e.lasts > 0) || !e.intent) continue;
            if (still.has(e.owner)) continue;
            const expiryMin = Number.isFinite(e.start) && e.lasts
                ? Math.round((e.start + e.lasts * 60) / 60) % 1440
                : (c1.minutes ?? 0);
            lines.push(P('narration.npc_fades', { time: at(expiryMin), name: shown(n), intent: e.intent }));
        }
    }
    return lines.sort();
}

/**
 * People the engine is counting toward a Remember card: names the narrator flagged ([ws_flag: npc | Name]) in this scene
 * that no one has saved, with their reply count against the threshold, and whether a "no" was said for them in this scene.
 */
export function unsavedPeople(chat, { known = [], threshold = SUGGEST_AFTER, playerAt = () => '', rememberKey = 'worldscrawl_remember' } = {}) {
    const end = (chat?.length ?? 0) - 1;
    if (end < 0) return [];
    const declined = declinesInScene(chat, end, playerAt);
    const cards = new Map();
    for (const m of chat) { const r = m?.extra?.[rememberKey]; if (r?.name) cards.set(normName(r.name), r.status ?? ''); }
    return flaggedPeople(chat, sceneStartOf(chat, end, playerAt), end, { known, threshold })
        .map(r => ({ name: r.name, count: r.count, threshold, ready: r.ready && !declined.has(r.key), declined: declined.has(r.key), card: cards.get(r.key) ?? null }))
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/** People following someone after message `index` (who: the cast id they follow, written into the stamp). */
export function followersAt(chat, index, cast = []) {
    const frames = framesOf(chat, index, cast);
    const end = frames.length - 1;
    if (end < 0) return [];
    return [...frames[end].values()].filter(n => n.following && n.status !== 'dead' && n.status !== 'missing').map(n => ({ id: n.id, name: n.name, who: n.following.who })); // name-ok: followers list (movement, not prompt text)
}

/** Index where the scene holding message `index` starts (player at the same place). */
export function sceneStartOf(chat, index, playerAt) {
    const end = Math.max(0, Math.min(index ?? 0, (chat?.length ?? 1) - 1));
    return sceneStart(end, i => playerAt(Math.min(i, end)));
}

export function declinesInScene(chat, index, playerAt) {
    const end = Math.max(-1, Math.min(index ?? -1, (chat?.length ?? 0) - 1));
    if (end < 0) return new Set();
    const scene = sceneStart(end, i => playerAt(Math.min(i, end)));
    const names = new Set();
    for (let i = scene; i <= end; i++) for (const s of stampsOn(chat[i])) if (s.type === 'npc_decline' && s.name) names.add(normName(s.name)); // name-ok: inbound match
    return names;
}

const DEEP_RE = /\b(secrets?|past|histor(?:y|ies)|used to|childhood|owes?|sister|brother|mother|father|think of (?:me|us|you)|remember when)\b/i;

const TALK_RE = /\b(talk(?:s|ed|ing)?|speak(?:s|ing)?|spoke|ask(?:s|ed|ing)?|tell(?:s|ing)?|told|greet(?:s|ed|ing)?|approach(?:es|ed|ing)?|chat(?:s|ted|ting)?)\b/i;

const LOOK_AT_RE = /\b(look(?:s|ed|ing)?|watch(?:es|ed|ing)?|stud(?:y|ies|ied)|examin(?:e|es|ed)|inspect(?:s|ed|ing)?)\b/i;

/**
 * Who the message is about, from the words alone. `ambiguous` means the caller should ask a pick-one
 * question (names + nobody). Depth is a rule, not a second model call.
 */
export function focusRules(text, present) {
    const said = String(text ?? '');
    const named = (present ?? []).filter(p => nameIn(said, p.name) || nameIn(said, p.id)); // name-ok: inbound match (the player's words)
    let id = null, ambiguous = false;
    if (named.length === 1) id = named[0].id;
    else if (named.length > 1) ambiguous = true;
    else if ((TALK_RE.test(said) || LOOK_AT_RE.test(said)) && present.length === 1) id = present[0].id;
    else if ((TALK_RE.test(said) || LOOK_AT_RE.test(said)) && present.length > 1) ambiguous = true;
    const addressed = !!(id && (named.length || TALK_RE.test(said) || LOOK_AT_RE.test(said)));
    const depth = !id ? 'present' : DEEP_RE.test(said) ? 'deep' : addressed ? 'focused' : 'present';
    return { id, depth, ambiguous };
}

function dispositionLine(n, pc = 'the player', viewer = selfId()) {
    const d = attitudeOf(n, viewer);
    if (d.value === 'unknown') return '';
    return P('narration.npc_attitude', { pc, attitude: d.value, reason: d.reason ? ` (${d.reason})` : '' });
}

const LOOK_BRACKET_RE = /\[\s*look\b/i;

/** Does a lore request's asked name `asked` name person p: equal to, or containing, her name, id or unknownAs (whole words). */
export function loreAskedNamesPerson(asked, p) {
    return [p?.name, p?.id, p?.unknownAs].filter(Boolean).some(nm => normName(asked) === normName(nm) || nameIn(asked, nm)); // name-ok: inbound match
}

/** The lore requests in this scene up to `index` that name no place (e.g. [lore] Hesk or [ws_flag: lore | Hesk]): their asked names. */
export function askedLoreNames(chat, index, playerAt) {
    const end = Math.max(0, Math.min(index ?? 0, (chat?.length ?? 1) - 1));
    if (!chat?.length) return [];
    const out = [];
    for (let i = sceneStartOf(chat, end, playerAt); i <= end; i++) for (const r of loreRequestsOn(chat[i])) if (!r.level && r.place) out.push(r.place);
    return out;
}

/** P5/M6a: whether cast actor `who` knows secret x (the owner always knows their own secret). `who` is a required cast id. */
export const secretKnown = (x, who, ownerId = null) => !!(who && ((ownerId && who === ownerId) || x?.knownBy?.[who]));
/** P5/M6a: a person's core facts, fed at T2 whenever they are engaged (the validator caps them at CAPS.coreFacts characters in all). */
export const coreFacts = p => { const core = new Set(p?.core ?? []); return (p?.facts ?? []).filter(f => core.has(f)); };
/** A person's non-core facts: what `[lore] <name>` pulls (D6; facts replaced the old history). */
export const topicalFacts = p => { const core = new Set(p?.core ?? []); return (p?.facts ?? []).filter(f => !core.has(f)); };
/** Pronouns, kind (only when not human) and role: the T0 identity bits after the name. */
function identityBits(p) {
    const out = [];
    if (p.pronouns) out.push(P('narration.npc_pronouns', { pronouns: p.pronouns }));
    if (p.npcKind && normName(p.npcKind) !== 'human') out.push(P('narration.npc_kind', { kind: p.npcKind }));
    if (p.role) out.push(P('narration.npc_role', { role: p.role }));
    return out;
}
/** T2 appearance: the feature keys as a labelled list, with active add phrases ("hair: two copper braids (now soaked)"). */
export const featureList = p => {
    const adds = new Map();
    for (const m of p?.modifiers ?? []) {
        const k = String(m.target ?? '').startsWith('appearance.features.') ? m.target.slice('appearance.features.'.length) : '';
        if (k) adds.set(k, [...(adds.get(k) ?? []), m.text]);
    }
    return Object.entries(p?.appearance?.features ?? {}).map(([k, v]) => `${k.replace(/_/g, ' ')}: ${renderValue(featureText(v), adds.get(k) ?? [])}`).filter(x => !/:\s*$/.test(x)).join('; ');
};
/**
 * Engaged-person target index for the tracker (§5.3, M2): `hair: …; eyes: …; marks: brow-scar`, about 60 characters per key.
 * Worn/carried are names only (visibility composition is M3a).
 */
export function targetIndex(p, cap = 60) {
    const clip = (t, max = cap) => { t = String(t ?? '').replace(/\s+/g, ' ').trim(); return t.length > max ? `${t.slice(0, max - 1)}…` : t; };
    const bits = [];
    for (const [k, v] of Object.entries(p?.appearance?.features ?? {})) {
        const t = featureText(v);
        if (t) bits.push(`${k.replace(/_/g, ' ')}: ${clip(t)}`);
    }
    const marks = (p?.appearance?.marks ?? []).map(m => firstClause(m.text) || m.id).filter(Boolean);
    if (marks.length) bits.push(`marks: ${clip(marks.join(', '))}`);
    const nameOf = x => String(x?.garment ?? '').replace(/_/g, ' ') || String(x?.text ?? '').trim();
    // LD-20 item 1: usable keys only. The outfit note is where clothing condition goes; the item lists are labelled as lists.
    // M3a: a worn item reads as the story would name it, with the name the outfit action uses in brackets.
    bits.push(P('npc.tracker_target_note'));
    const wornName = x => { const words = [x?.color, x?.material, nameOf(x)].filter(Boolean).join(' '); return x?.id && x.id !== words ? `${words} [${x.id}]` : words; };
    const worn = (p?.worn ?? []).map(wornName).filter(Boolean);
    if (worn.length) bits.push(`worn items: ${clip(worn.join(', '), cap * 4)}`); // M3a: the [names] the outfit action uses must survive the clip
    const carried = (p?.carried ?? []).map(nameOf).filter(Boolean);
    if (carried.length) bits.push(`carried items: ${clip(carried.join(', '))}`);
    bits.push(P('npc.tracker_target_new')); // LD-21: a body part they do not have yet becomes a new feature
    return bits.join('; ');
}
/** The feature key a look names, by key name or the feature's default `at`; else (M3a) a feature at the zones the look's words name. */
export function lookPartOf(said, person, view = null) {
    const text = String(said ?? '');
    if (!LOOK_AT_RE.test(text) && !LOOK_BRACKET_RE.test(text)) return null;
    for (const [k, v] of Object.entries(person?.appearance?.features ?? {})) {
        const label = k.replace(/_/g, ' ');
        if (nameIn(text, k) || nameIn(text, label)) return k;
        const at = typeof v === 'object' && v ? String(v.at ?? '').trim() : '';
        if (at && nameIn(text, at)) return k;
    }
    const zones = lookZonesOf(text);
    if (zones.length && view) for (const [k, f] of Object.entries(view.features ?? {})) if ((f.zones ?? []).some(z => zones.includes(z))) return k;
    return null;
}
/** M3a: the zones a look names ("[look] at her left forearm"), through the world's word table; [] when it is not a look. */
export function lookZonesOf(said) {
    const text = String(said ?? '');
    if (!LOOK_AT_RE.test(text) && !LOOK_BRACKET_RE.test(text)) return [];
    const d = outfitData();
    return d.catalog && O?.lookZones ? O.lookZones(text, d.catalog) : [];
}
/**
 * M3a: what anyone can see of a person (outfit.mjs outfitView over the world's catalog and anatomy), cached per input.
 * Null when the shared outfit module is not loaded.
 */
const VIEW_CACHE = new Map();
let viewCatalog = null;
export function dressView(p) {
    if (!O?.outfitView || !p) return null;
    const d = outfitData();
    if (!d.catalog) return null; // a world with no catalog packs: items are shown by name, as written
    if (viewCatalog !== d.catalog) { VIEW_CACHE.clear(); viewCatalog = d.catalog; }
    const a = p.appearance ?? {};
    const key = JSON.stringify([p.npcKind ?? '', p.worn ?? [], p.carried ?? [], a.features ?? {}, a.marks ?? [], !!d.anatomy, !!d.silhouette, a.size ?? '', a.height ?? '', a.build ?? '', a.build_detail ?? '', a.gait ?? '', a.age ?? '']);
    let v = VIEW_CACHE.get(key);
    if (!v) {
        v = O.outfitView({ appearance: p.appearance, worn: p.worn, carried: p.carried, npcKind: p.npcKind }, { catalog: d.catalog ?? null, anatomy: d.anatomy ?? null });
        // M3d: what the silhouette shows through the clothes, and how concealed the person is (§7.4b).
        if (d.silhouette && SIL?.silhouetteOf) v.silhouette = SIL.silhouetteOf({ appearance: p.appearance, npcKind: p.npcKind }, v, { catalog: d.catalog ?? null, data: d.silhouette });
        if (VIEW_CACHE.size > 300) VIEW_CACHE.clear();
        VIEW_CACHE.set(key, v);
    }
    return v;
}
/**
 * M3a, the visibility half of stale-gist (§7.5): when a feature the gist is written from is hidden now (a hood over the
 * hair), the Looks line is built from the first clause of each key that still shows, plus the add phrases.
 */
export function visibleLooks(p, view) {
    const gistFrom = Array.isArray(p?.appearance?.gistFrom) ? p.appearance.gistFrom.map(String) : [];
    const hidden = gistFrom.filter(k => view?.features?.[k] && !view.features[k].visible);
    // M3d: age reads from the face, scalp and hands (§7.4b): through something translucent it is a hint, fully hidden it drops out.
    const age = view?.silhouette?.age;
    const ageGated = !!age && age.mode !== 'full' && gistFrom.includes('age') && !view?.features?.age && !!String(p?.appearance?.age ?? '').trim();
    if ((!hidden.length && !ageGated) || p.looksHow === 'pending') return p?.looks ?? '';
    const keys = gistFrom.filter(k => !hidden.includes(k) && !(ageGated && age.mode === 'none' && k === 'age'));
    const appearance = ageGated && age.mode === 'hint' ? { ...p.appearance, age: age.text } : p.appearance;
    return fallbackLooks(appearance, keys, (p.modifiers ?? []).map(m => m.text).filter(Boolean));
}
/** Worn and carried items as plain words ("white linen chemise, black wool peasant dress"). Visibility is M3a. */
export function itemWords(p) {
    const one = x => (x?.garment ? [x.color, x.material, String(x.garment).replace(/_/g, ' ')].filter(Boolean).join(' ') : x?.text ?? '');
    return [...(p?.worn ?? []), ...(p?.carried ?? [])].map(one).filter(Boolean).join(', ');
}
/** What they are wearing for the engaged line: what shows of the items (M3a, outermost first), then the outfit note. */
const wearingText = (p, view) => {
    const d = outfitData();
    const items = view && O?.wearingText ? O.wearingText(view, { catalog: d.catalog ?? null, say: P }) : itemWords(p);
    return [items, p.outfit].filter(Boolean).join('; ');
};
/**
 * M4: the line that tells the narrator who a concealed person really is (narration.npc_secret_identity), or ''. `name` overrides the
 * name shown (the portal's gated token {{npc!:id}} in the facts block); the default is the real name or alias the narrator would use.
 */
export function secretIdentityLine(p, pc = 'the player', name = null, { viewer = null, people = null, notes = '' } = {}) {
    const s = secretIdentity(p, viewer, people);
    if (!s) return '';
    return P('narration.npc_secret_identity', { shown: capFirst(s.as), identity: (name && s.real ? name : s.who) + (p.role ? ', ' + p.role : ''), notes }).trim();
}
/** M4: the person a relation key means: a cast id (exact, in `people`), else null (a plain-text name, never looked up). */
const relPerson = (key, people) => (people ?? []).find(q => q?.id === key) ?? null;
/**
 * M4: what p feels toward others (not the player): {who: {attitude, reason, bond}}, from the one relation record (M4b: the file's
 * starting rows, with disposition and bond stamps folded over them); a first meeting's default
 * (indifferent, just met) is not a relation. Rows with neither an attitude nor a bond are left out.
 */
export function relationsOf(p, viewer = selfId()) {
    const out = {};
    for (const [who, r] of Object.entries(p?.relations ?? {})) {
        if (viewer && who === viewer) continue; // P1b-2 / P2a: toward viewer is the protagonist relation line, not a relation row
        const met = r?.attitude === JUST_MET.value && r?.reason === JUST_MET.reason;
        out[who] = { attitude: met ? '' : r?.attitude ?? '', reason: met ? '' : r?.reason ?? '', bond: r?.bond ?? '' };
    }
    return Object.fromEntries(Object.entries(out).filter(([, r]) => r.attitude || r.bond));
}
/** M4: the words that name q to `viewer` through the name portal: name and aliases once known, unknownAs, and q's handle. */
const portalWords = (q, viewer = selfId(), people = null) => [...(knows(q, viewer, people).known ? [q.name, ...(Array.isArray(q.aliases) ? q.aliases : [])] : []), q.unknownAs, handleOf(q.id)].filter(w => typeof w === 'string' && w.trim()); // name-ok: inbound match
/** P5/M6a: the words a fact may name q by (real names and the alias the story calls them by; matched in stored text, never shown directly). */
const factWords = q => [q.name, ...(Array.isArray(q.aliases) ? q.aliases : []), q.unknownAs].filter(w => typeof w === 'string' && w.trim()); // name-ok: inbound match
/** P5/M6a (§4.5): when a fact names someone present whom holder has not seen through, tag it "(doesn't recognise them here)". */
const tagUnrecognisedFact = (f, holder, present, people) => {
    const masked = (present ?? []).some(q => q?.id && q.id !== holder?.id && isFigureMasked(q, holder.id, people) && factWords(q).some(w => nameIn(f, w)));
    const tag = P('narration.npc_unrecognised');
    return masked && !String(f).endsWith(tag) ? `${f} ${tag}` : f; // tagging twice (namedFacts, then npcSlices) never doubles the tag
};
/**
 * P5/M6a (Q3): p's non-core facts that name someone the player's line or the last reply names by an exact trigger through the portal
 * (an unknown name stays masked): T3, at any tier. Loose topic words never pull a fact. When a fact names a present person whom p
 * has not seen through, tags "(doesn't recognise them here)" (§4.5).
 */
export function namedFacts(p, people, texts, viewer = selfId(), { present = null } = {}) {
    const hit = (people ?? []).filter(q => q?.id && q.id !== p?.id && relationNamed(q.id, people, texts, viewer));
    return topicalFacts(p)
        .filter(f => hit.some(q => factWords(q).some(w => nameIn(f, w))))
        .map(f => tagUnrecognisedFact(f, p, present, people));
}
/** M4 (Q3): is relation key `key` named in one of `texts`? A cast person by an exact trigger through the portal (an unknown name stays masked); a plain-text key as written. */
export function relationNamed(key, people, texts, viewer = selfId()) {
    const q = relPerson(key, people);
    const words = q ? portalWords(q, viewer, people) : [key];
    return (texts ?? []).some(t => words.some(w => nameIn(t, w)));
}
/** M4 / P3a (§4.5): one relation as the narrator reads it: "the old farmer: unfriendly (he cheated her), owes him money".
 *  When holder does not see through a disguised/concealed target who is present here, tags "(doesn't recognise them here)". */
const relationText = (key, r, people, viewer = selfId(), { holder = null, present = null } = {}) => {
    const q = relPerson(key, people);
    const att = r.attitude ? r.attitude + (r.reason ? ' (' + r.reason + ')' : '') : '';
    const unrecognised = holder && q && present?.some(x => x?.id === q.id) && isFigureMasked(q, holder.id, people) ? ` ${P('narration.npc_unrecognised')}` : '';
    return (q ? shownName(q, viewer, people) : key) + ': ' + [att, r.bond].filter(Boolean).join(', ') + unrecognised;
};
/** The latest narrator reply at or before `index` (its text), or ''. */
function lastReplyText(chat, index) {
    for (let i = Math.min(index, (chat?.length ?? 0) - 1); i >= 0; i--) { const m = chat[i]; if (m && !m.is_user && !m.is_system) return String(m.mes ?? ''); }
    return '';
}

/**
 * Feeding tiers for the people present: {id: {tier, why, topical, topicalWhy}}.
 * - 'present' (background): name or unknownAs, pronouns, kind, role, identity.gist, Looks, current activity.
 * - 'engaged': looked at, in focus (talking), following the player, or flagged by the narrator ([ws_flag: npc | Name])
 *   in one of the last `recent` replies: adds features, notes, wearing, manner, speech, says, disposition and memory highlights.
 * - topical: their non-core facts (D6), only when a lore request in this scene names them (`asked`, from askedLoreNames).
 * - relations (M4): `present`, the keys of others present (fed when engaged, T2); `named`, keys named in the player's
 *   line or the last reply (T3, any tier; `people`, the whole folded cast, resolves cast ids through the name portal).
 */
export function npcTiers(present, focus, { chat = [], index = -1, said = '', asked = [], recent = 3, people = [], viewer = selfId() } = {}) {
    const out = {};
    const flagged = [];
    for (let i = Math.min(index, (chat?.length ?? 0) - 1), seen = 0; i >= 0 && seen < recent; i--) {
        const m = chat[i];
        if (!m || m.is_system || m.is_user) continue;
        seen++;
        flagged.push(...flagsOn(m));
    }
    const hits = (list, p) => list.some(x => loreAskedNamesPerson(x, p));
    const texts = [said, lastReplyText(chat, index)].filter(Boolean);
    const everyone = [...(present ?? []), ...(people ?? [])];
    for (const p of present ?? []) {
        const focused = focus?.id === p.id && focus.depth && focus.depth !== 'present';
        let why = '';
        if (focused && (LOOK_AT_RE.test(said) || LOOK_BRACKET_RE.test(said))) why = 'the player looked at them';
        else if (focused) why = 'in active interaction (in focus)';
        else if (p.following) why = 'following the player';
        else if (hits(flagged, p)) why = 'the narrator flagged them in a recent reply';
        const topical = topicalFacts(p).length > 0 && hits(asked, p);
        const keys = Object.keys(relationsOf(p, viewer));
        // P3a (§4.5, Ast R1 #2): when p does not see through a disguised/concealed person q, q does not count as "present" for T2.
        const here = keys.filter(k => { const q = relPerson(k, present); return k !== p.id && q && !isFigureMasked(q, p.id, everyone); });
        const named = keys.filter(k => k !== p.id && !here.includes(k) && relationNamed(k, everyone, texts, viewer));
        out[p.id] = { tier: why ? 'engaged' : 'present', why: why || 'in the background', topical, topicalWhy: topical ? 'a lore request named them' : '', relations: { present: here, named }, namedFacts: topical ? [] : namedFacts(p, everyone, texts, viewer, { present }) };
    }
    return out;
}

/**
 * Prompt slices by tier (see npcTiers). Everyone present gets one line: T0 (label, pronouns, kind when not human, role,
 * identity.gist), T1 Looks (engine-assembled gist or stale-gist fallback plus up to 3 modifier phrases), activity. Engaged people (T2) add the feature
 * list, appearance notes, what they wear (item words + outfit note), manner, speech, says, disposition and their last few
 * memories; topical (D6) adds their non-core facts. The focus slice keeps facts, the full memory and (when deep) the
 * secrets' truth and the relations' bonds (interim until M6 / M4).
 */
/** 'Met Joe but doesn't know him by name.': what this person knows of the player character. */
export function relLine(p, pc = 'the player', viewer = selfId()) {
    const st = relOf(p, viewer).state;
    if (st === 'named') return P('narration.npc_knows_name', { pc });
    if (st === 'met') return P('narration.npc_met', { pc });
    return P('narration.npc_not_met', { pc });
}
export function npcSlices(present, focus = {}, { tiers = null, pc = 'the player', gate = null, secretGate = null, lines: say = {}, people = [], viewer = selfId() } = {}) {
    const list = present ?? [];
    const everyone = [...list, ...(people ?? [])];
    if (!list.length) return { npcs_present: '', npc_focus: '' };
    const tierOf = p => tiers?.[p.id] ?? { tier: focus?.id === p.id ? 'engaged' : 'present' };
    // R5: every label is a prompt piece (D8); the person is named as the narrator may call them, with no handle (N4, D1).
    const withName = id => (id && id === viewer ? pc : (() => { const q = people.find(x => x?.id === id); return q ? shownName(q, viewer, everyone) : id; })()); // P1b-2 / P2a: V by their real name ({pc})
    const activityOf = p => (p.activityKind === 'with' ? P('narration.npc_with', { name: withName(p.activityWith) }) : p.activityKind === 'waiting' ? P('narration.npc_waiting') : p.activity);
    // Ast P3a R1 #2: p's attitude / knowledge toward V, when V is disguised or concealed and p does not see through it, carries the same
    // "(doesn't recognise them here)" tag as NPC-to-NPC relation rows toward a disguised target (relationText).
    const director = isDirectorViewer(viewer);
    const vPerson = !director && viewer ? everyone.find(x => x?.id === viewer) ?? null : null;
    const roomHere = [...(vPerson && !list.some(q => q?.id === vPerson.id) ? [vPerson] : []), ...list]; // everyone present, V included (Ast P5 R1 #1)
    const towardV = p => (vPerson && p.id !== vPerson.id && isFigureMasked(vPerson, p.id, everyone) ? ` ${P('narration.npc_unrecognised')}` : '');
    const od = outfitData();
    const views = [];
    const lines = list.map(p => {
        const t = tierOf(p);
        const view = dressView(p);
        // The glossary explains only what this prompt names: T1 names the outermost items with their colour, T2 everything that shows.
        if (view) views.push(t.tier === 'engaged' ? view : { items: view.items.filter(v => view.t1.includes(v.item)).map(v => ({ ...v, item: { ...v.item, material: '' } })) });
        const dirFig = director ? figureFor(p, true, null)?.label : null;
        const bits = [dirFig ? `${capFirst(shownName(p, viewer, everyone))} (${P('narration.npc_disguised_as', { shown: dirFig })}):` : `${capFirst(shownName(p, viewer, everyone))}:`];
        if (gate && p.unknownAs && !knows(p, viewer, everyone).known && shownName(p, viewer, everyone) !== p.name) bits.push(gate(p)); // name-ok: portal compare (a known name that is concealed is told by the secret line)
        bits.push(...identityBits(p));
        if (p.gist) bits.push(P('narration.npc_gist', { gist: p.gist }));
        // M3a T1: the Looks gist (a hidden feature drops out of it), then the outermost clothing by name.
        // M3d: under heavy concealment the silhouette leads; under full it is all the Looks line says (§7.4b).
        const sil = view?.silhouette;
        const concealed = sil?.level === 'full' || sil?.level === 'heavy';
        const clothing = view && O?.clothingPhrase ? O.clothingPhrase(concealed && sil.figureItem ? { ...view, t1: view.t1.filter(it => it !== sil.figureItem) } : view, P) : '';
        const baseLooks = view ? visibleLooks(p, view) : p.looks;
        const looks = (concealed && SIL?.concealedLooks ? SIL.concealedLooks(p, sil, { looks: baseLooks, clothing, say: P, data: od.silhouette ?? null }) : null) ?? [baseLooks, clothing].filter(Boolean).join(', ');
        if (looks) bits.push(P('narration.npc_looks', { looks }));
        const lookAt = say.said && focus?.id === p.id ? lookZonesOf(say.said) : [];
        const shows = k => !view?.features?.[k] || view.features[k].visible;
        const part = say.said ? lookPartOf(say.said, p, view) : null;
        if (part && t.tier !== 'engaged' && shows(part)) {
            const one = featureList({ appearance: { features: { [part]: p.appearance?.features?.[part] } }, modifiers: p.modifiers });
            if (one) bits.push(P('narration.npc_features', { features: one }));
        }
        if (lookAt.length && t.tier !== 'engaged' && view && O?.marksText) {
            const at = { ...view, marks: view.marks.filter(m => m.zones.some(z => lookAt.includes(z))) };
            const marks = O.marksText(at, { catalog: od.catalog ?? null, say: P, lookZones: lookAt });
            if (marks) bits.push(P('narration.npc_marks', { marks }));
        }
        if (p.activity) bits.push(P('narration.npc_now', { activity: activityOf(p) }));
        if (p.conditions?.length) bits.push(P('narration.npc_conditions', { conditions: p.conditions.map(c => c.text).join('; ') }));
        // P6/M6b: agenda feeds at T2 (engaged), and ALSO at T1 for disguised people as the likely "why" (proposal §2.5, §8).
        const disguised = !!(figureFor(p, true, null)?.label);
        if (p.agenda && t.tier !== 'engaged' && disguised) bits.push(P('narration.npc_agenda', { agenda: p.agenda }));
        if (p.overdue) bits.push(sayLine(p.overdue));
        if (p.alongDue && say.alongDue) bits.push(say.alongDue(p)); // 5C B1: from the narration.npc_along_due prompt
        if (t.tier === 'engaged') {
            // M3a: only the features that show; marks as far as they show (in full at the place looked at).
            const seen = view ? { ...p, appearance: { ...p.appearance, features: Object.fromEntries(Object.entries(p.appearance?.features ?? {}).filter(([k]) => shows(k))) } } : p;
            const features = featureList(seen), wearing = wearingText(p, view);
            const marks = view && O?.marksText ? O.marksText(view, { catalog: od.catalog ?? null, say: P, lookZones: lookAt }) : '';
            if (features) bits.push(P('narration.npc_features', { features }));
            if (marks) bits.push(P('narration.npc_marks', { marks }));
            if (p.body) bits.push(P('narration.npc_body', { body: p.body }));
            if (wearing) bits.push(P('narration.npc_wearing', { outfit: wearing }));
            if (p.manner) bits.push(P('narration.npc_manner', { manner: p.manner }));
            if (p.speech) bits.push(P('narration.npc_speech', { speech: p.speech }));
            if (p.says) bits.push(P('narration.npc_says', { says: p.says }));
            if (p.wants) bits.push(P('narration.npc_wants', { wants: p.wants }));
            if (p.agenda) bits.push(P('narration.npc_agenda', { agenda: p.agenda }));
            // Ast P5 R1 #1: every emitted fact (core, [lore] topical, named, focus at focused or deep) is tagged when it names someone present
            // (V included) whom the holder has not seen through.
            const core = coreFacts(p).map(f => tagUnrecognisedFact(f, p, roomHere, everyone));
            if (core.length) bits.push(P('narration.npc_core_facts', { facts: core.join('; ') }));
            // P5/M6a: at T2, feed covers for secrets that not everyone present knows (or where the owner is disguised to a knower).
            // Who knows each secret is told in Who knows what (narration.knowledge), never as a per-person "learned by" line.
            const othersHere = [...(vPerson && vPerson.id !== p.id ? [vPerson] : []), ...list.filter(q => q.id !== p.id)];
            const covers = (p.secrets ?? []).filter(x => x?.cover && (!othersHere.length || othersHere.some(q => !secretKnown(x, q.id, p.id) || isFigureMasked(p, q.id, everyone)))).map(x => x.cover);
            if (covers.length) bits.push(P('narration.npc_secret_covers', { covers: covers.join('; ') }));
            if (!director) {
                const d = dispositionLine(p, pc, viewer).trim();
                if (d) bits.push(d + towardV(p));
                bits.push(relLine(p, pc, viewer) + towardV(p));
            }
            if (p.memory?.length && focus?.id !== p.id) bits.push(P('narration.npc_remembers', { memories: p.memory.slice(-3).map(m => renderDisguisedMemory(m, p, everyone, { viewer })).join('; ') }));
        }
        // D6: [lore] <name> pulls their non-core facts; P5/M6a (Q3): else those naming someone just named (not when the focus slice lists them all).
        const factsInFocus = focus?.id === p.id && focus.depth && focus.depth !== 'present';
        const extraFacts = (factsInFocus ? [] : t.topical ? topicalFacts(p) : t.namedFacts ?? []).map(f => tagUnrecognisedFact(f, p, roomHere, everyone));
        if (extraFacts.length) bits.push(P('narration.npc_topical_facts', { facts: extraFacts.join('; ') }));
        // M4: relations to others present (T2, engaged) and to someone named (T3); the deep focus slice below lists them all.
        const deepHere = focus?.id === p.id && focus.depth === 'deep';
        const rels = relationsOf(p, viewer);
        const relKeys = deepHere ? [] : [...(t.tier === 'engaged' ? t.relations?.present ?? [] : []), ...(t.relations?.named ?? [])].filter(k => rels[k]);
        if (relKeys.length) bits.push(P('narration.npc_relationships', { relationships: relKeys.map(k => relationText(k, rels[k], everyone, viewer, { holder: p, present: list })).join('; ') }));
        return bits.join(' ').replace(/\.\./g, '.');
    });
    const who = focus?.id ? list.find(p => p.id === focus.id) : null;
    let npc_focus = '';
    if (who && focus.depth && focus.depth !== 'present') {
        const bits = [P('narration.npc_more', { shown: shownName(who, viewer, everyone) }), ...(director ? [] : [relLine(who, pc, viewer) + towardV(who)])]; // the secret-identity line is in the person's npcs_present entry only (Ast R2 nit)
        const rest = topicalFacts(who).map(f => tagUnrecognisedFact(f, who, roomHere, everyone)); // P5/M6a: core facts are on their T2 line already
        if (rest.length) bits.push(P('narration.npc_facts', { facts: rest.join('; ') }));
        if (who.memory?.length) bits.push(P('narration.npc_memory', { memories: who.memory.map(m => `- ${renderDisguisedMemory(m, who, everyone, { viewer })}`).join('\n') }));
        if (focus.depth === 'deep') {
            // P5/M6a: the truth of each secret feeds at deep focus (who knows each secret is noted in Who knows what). M4: every relation (T3 by depth).
            const secrets = (who.secrets ?? []).map(x => x?.text).filter(Boolean);
            const rels = Object.entries(relationsOf(who, viewer));
            if (secrets.length) bits.push(P('narration.npc_secrets', { secrets: secrets.join('; ') }));
            if (rels.length) bits.push(P('narration.npc_relationships', { relationships: rels.map(([k, r]) => relationText(k, r, everyone, viewer, { holder: who, present: list })).join('; ') }));
        }
        npc_focus = bits.join('\n');
    }
    // M3a: a world-specific garment, material or colour someone shows gets one plain line, once (the glossary).
    const glossary = O?.glossaryEntries && od.catalog ? O.glossaryEntries(views, od.catalog) : [];
    if (glossary.length) lines.push(P('npc.outfit_glossary', { entries: glossary.join('; ') }));
    return { npcs_present: lines.join('\n'), npc_focus };
}
/** The person a relation key means, from the people here first, else the folded cast; null for a plain-text key. */
const personOf = (key, present, people) => (present ?? []).find(q => q?.id === key) ?? (people ?? []).find(q => q?.id === key) ?? null;
/**
 * P1b: the protagonist block (narration.protagonist): the character the player controls, by their real name ({pc}), with their full
 * entry: role and gist, looks and what they wear, features, body notes, manner, voice, facts, the secrets they hold, wants, and how
 * they feel about the people here (present: the people-here rows; people: the folded cast, for names). '' with no person.
 */
export function protagonistEntry(p, { present = [], people = [] } = {}) {
    if (!p?.id) return '';
    const view = dressView(p);
    const bits = [...identityBits(p)];
    if (p.gist) bits.push(P('narration.npc_gist', { gist: p.gist }));
    const clothing = view && O?.clothingPhrase ? O.clothingPhrase(view, P) : '';
    const looks = [view ? visibleLooks(p, view) : p.looks, clothing].filter(Boolean).join(', ');
    if (looks) bits.push(P('narration.npc_looks', { looks }));
    const features = featureList(p), wearing = wearingText(p, view);
    if (features) bits.push(P('narration.npc_features', { features }));
    if (p.body) bits.push(P('narration.npc_body', { body: p.body }));
    if (wearing) bits.push(P('narration.npc_wearing', { outfit: wearing }));
    if (p.manner) bits.push(P('narration.npc_manner', { manner: p.manner }));
    if (p.speech) bits.push(P('narration.npc_speech', { speech: p.speech }));
    if (p.says) bits.push(P('narration.npc_says', { says: p.says }));
    const facts = (p.facts ?? []).map(f => (typeof f === 'string' ? f : f?.text)).filter(Boolean);
    if (facts.length) bits.push(P('narration.npc_facts', { facts: facts.join('; ') }));
    const secrets = (p.secrets ?? []).map(x => x?.text).filter(Boolean);
    if (secrets.length) bits.push(P('narration.npc_secrets', { secrets: secrets.join('; ') }));
    if (p.status && p.status !== 'alive') bits.push(P('narration.npc_status', { status: p.status, reason: p.statusReason ? ` (${p.statusReason})` : '' }));
    if (p.conditions?.length) bits.push(P('narration.npc_conditions', { conditions: p.conditions.map(c => c.text).join('; ') }));
    const wants = (Array.isArray(p.wants) ? p.wants : [p.wants]).map(w => String(w ?? '').trim()).filter(Boolean);
    if (wants.length) bits.push(P('narration.protagonist_wants', { wants: wants.join('; ') }));
    if (p.agenda) bits.push(P('narration.npc_agenda', { agenda: p.agenda }));
    const here = new Set((present ?? []).map(q => q?.id));
    // R1 (Ast): a row toward someone present whom V has not seen through (disguised or fully concealed, shown by their figure label) is left
    // out: naming that figure beside V's feeling would tie V's feeling to the figure. Seen through (known and in view) it stays.
    const everyone = [...(present ?? []), ...(people ?? [])];
    const rels = Object.entries(relationsOf(p, p.id)).filter(([k]) => here.has(k) && !isFigureMasked(personOf(k, present, people), p.id, everyone));
    if (rels.length) bits.push(P('narration.npc_relationships', { relationships: rels.map(([k, r]) => relationText(k, r, everyone, p.id)).join('; ') }));
    return P('narration.protagonist', { pc: p.name, entry: bits.join(' ').replace(/\.\./g, '.') }); // name-ok: the player's own character, by their real name ({pc})
}

/** Soft cap on lines inside the Who knows what block (Ast R1 #10). Identity, V, and disguise lines are never dropped. */
export const KNOWLEDGE_CAP = 8;

/**
 * P3a (§4.2, §4.3, §4.5, §5.2, N5): the Who knows what block (narration.knowledge), placed right after the NPC and
 * protagonist blocks. Emits:
 * 1. One identity line per person present who is masked to V (by figure label/disguise or unknownAs), carrying their
 *    role and who among V and the others present knows / does not know. When `gateLines` is given (applyFacts), uses
 *    the gated token {{npc!:id}} so maskText leaves the real name intact and pushes the plain line to gateLines for nameLeaks.
 * 2. Symmetric disguise / unknown-name line for V when V is disguised or unknown to anyone present.
 * 3. Per-character knowledge notes for people visible to V whom others present do not recognise or do not know by name.
 * Soft cap of 8 lines: drops background then engaged non-disguise, non-V, non-identity lines first, calling onDrop(line).
 */
export function knowledgeBlock({ present = [], protagonist = null, viewer = selfId(), people = [], tiers = null, focus = null, onDrop = null, gateLines = null } = {}) {
    const director = isDirectorViewer(viewer);
    const list = (present ?? []).filter(p => p?.id && (director || p.id !== viewer));
    const v = director ? null : (protagonist?.id ? protagonist : (viewer ? (people ?? []).find(p => p?.id === viewer) ?? null : null));
    if (!list.length && !v) return '';
    const everyone = [...(v ? [v] : []), ...list, ...(people ?? [])].filter((p, i, a) => p?.id && a.findIndex(q => q?.id === p.id) === i);
    const labelOfV = p => capFirst(shownName(p, viewer, everyone));
    const selfLabel = () => P('narration.knowledge_self');
    const entries = []; // { text, plain, gate, priority: 'never' | 'engaged' | 'background' }

    // 1. Identity lines: one per person present who is masked to V (figure-masked or unknownAs-masked).
    for (const p of list) {
        const as = maskedAs(p, viewer, everyone);
        if (!as) continue;
        const figMasked = isFigureMasked(p, viewer, everyone);
        const others = list.filter(q => q.id !== p.id);
        const noteParts = [];
        if (figMasked) {
            const unseeing = others.filter(q => isFigureMasked(p, q.id, everyone)).map(labelOfV);
            const seeing = others.filter(q => !isFigureMasked(p, q.id, everyone)).map(labelOfV);
            noteParts.push(P('narration.knowledge_unseen', { people: [selfLabel(), ...unseeing].join(', ') }));
            if (seeing.length) noteParts.push(P('narration.knowledge_seen', { people: seeing.join(', ') }));
        } else {
            const unknowing = others.filter(q => !knows(p, q.id, everyone).known).map(labelOfV);
            const knowing = others.filter(q => knows(p, q.id, everyone).known).map(labelOfV);
            noteParts.push(P('narration.knowledge_unnamed', { people: [selfLabel(), ...unknowing].join(', ') }));
            if (knowing.length) noteParts.push(P('narration.knowledge_named', { people: knowing.join(', ') }));
        }
        const notes = noteParts.join(' ');
        const rolePart = p.role ? `, ${p.role}` : '';
        const plainBody = P('narration.npc_secret_identity', { shown: capFirst(as), identity: `${p.name}${rolePart}`, notes }).trim(); // name-ok: identity line (N5)
        const emitBody = gateLines ? P('narration.npc_secret_identity', { shown: capFirst(as), identity: `{{npc!:${p.id}}}${rolePart}`, notes }).trim() : plainBody;
        entries.push({ text: `- ${emitBody}`, plain: `- ${plainBody}`, gate: plainBody, priority: 'never' });
    }

    // 2. Symmetric disguise / unknown-name for V (never dropped).
    if (v && list.length) {
        const unseeingV = list.filter(q => isFigureMasked(v, q.id, everyone));
        if (unseeingV.length) {
            const vFig = capFirst(figureFor(v, false, null)?.label || '');
            const body = P('narration.knowledge_v_disguised', { pc: v.name, shown: vFig, people: unseeingV.map(labelOfV).join(', ') }); // name-ok: V's own real name ({pc})
            entries.push({ text: `- ${body}`, plain: `- ${body}`, gate: null, priority: 'never' });
        }
        // Ast P3a R1 #1: siblings, as in section 3: someone who sees through V's disguise but does not know V's name still gets the unknown-name note.
        const unknowingV = list.filter(q => !isFigureMasked(v, q.id, everyone) && !knows(v, q.id, everyone).known);
        if (unknowingV.length) {
            const body = P('narration.knowledge_v_unnamed', { pc: v.name, people: unknowingV.map(labelOfV).join(', ') }); // name-ok: V's own real name ({pc})
            entries.push({ text: `- ${body}`, plain: `- ${body}`, gate: null, priority: 'never' });
        }
    }

    // 3. Other characters' knowledge of people who are visible to V (grouped by shared state).
    for (const p of list) {
        if (maskedAs(p, viewer, everyone)) continue; // already covered in p's identity line above
        const others = list.filter(q => q.id !== p.id);
        if (!others.length) continue;
        const pLabel = shownName(p, viewer, everyone);
        const unseeing = others.filter(q => isFigureMasked(p, q.id, everyone));
        if (unseeing.length) {
            const fig = capFirst(figureFor(p, false, null)?.label || '');
            const body = P('narration.knowledge_other_disguised', { shown: fig, name: pLabel, people: unseeing.map(labelOfV).join(', ') });
            entries.push({ text: `- ${body}`, plain: `- ${body}`, gate: null, priority: 'never' }); // disguise lines are never dropped (§4.3)
        }
        const unknowing = others.filter(q => !isFigureMasked(p, q.id, everyone) && !knows(p, q.id, everyone).known);
        if (unknowing.length) {
            const isEngaged = tiers?.[p.id]?.tier === 'engaged' || focus?.id === p.id || unknowing.some(q => tiers?.[q.id]?.tier === 'engaged' || focus?.id === q.id);
            const body = P('narration.knowledge_other_unnamed', { name: pLabel, people: unknowing.map(labelOfV).join(', ') });
            entries.push({ text: `- ${body}`, plain: `- ${body}`, gate: null, priority: isEngaged ? 'engaged' : 'background' });
        }
    }

    // 4. Secret notes (P5/M6a, §4.3 line 2): emitted for secrets fed this turn (protagonist secrets, deep-focus truths, T2 covers/known splits).
    const everyoneHere = [...(v ? [v] : []), ...list];
    const clipSecret = t => { const s = String(t ?? '').trim(); return s.length > 60 ? `${s.slice(0, 57).trimEnd()}…` : s; };
    const actorLabel = q => (q.id === viewer ? selfLabel() : labelOfV(q));
    const emitSecrets = (owner, { truthFed, priority }) => {
        const others = everyoneHere.filter(q => q.id !== owner.id);
        if (!others.length) return;
        const ownerLabel = owner.id === viewer ? selfLabel() : labelOfV(owner);
        for (const x of owner.secrets ?? []) {
            if (!x?.text) continue;
            const knowers = others.filter(q => secretKnown(x, q.id, owner.id));
            const unknowers = others.filter(q => !secretKnown(x, q.id, owner.id));
            const maskedToKnower = knowers.some(q => isFigureMasked(owner, q.id, everyone));
            if (!unknowers.length && !maskedToKnower) continue; // everyone present knows it (and recognises the owner)
            if (!truthFed && !x.cover && !knowers.length) continue; // not fed at T2 and nobody else knows it
            const about = truthFed ? P('narration.knowledge_secret_truth', { text: clipSecret(x.text) }) : x.cover ? P('narration.knowledge_secret_cover', { cover: clipSecret(x.cover) }) : '';
            const status = [
                knowers.length ? P('narration.knowledge_secret_known', { people: knowers.map(actorLabel).join(', ') }) : '',
                unknowers.length ? P('narration.knowledge_secret_unknown', { people: unknowers.map(actorLabel).join(', ') }) : '',
            ].filter(Boolean).join('; ');
            const body = P('narration.knowledge_secret', { owner: ownerLabel, about, status });
            entries.push({ text: `- ${body}`, plain: `- ${body}`, gate: null, priority });
        }
    };
    if (v) emitSecrets(v, { truthFed: true, priority: 'never' });
    for (const p of list) {
        const isDeep = focus?.id === p.id && focus.depth === 'deep';
        const isEngaged = tiers?.[p.id]?.tier === 'engaged' || focus?.id === p.id;
        if (!isDeep && !isEngaged) continue; // background NPC: neither covers nor truths are fed
        emitSecrets(p, { truthFed: isDeep, priority: 'engaged' });
    }

    // Soft cap (Ast R1 #10): drop background lines first, then engaged, never identity / V / disguise lines.
    while (entries.length > KNOWLEDGE_CAP) {
        let dropIdx = -1;
        for (let i = entries.length - 1; i >= 0; i--) if (entries[i].priority === 'background') { dropIdx = i; break; }
        if (dropIdx < 0) for (let i = entries.length - 1; i >= 0; i--) if (entries[i].priority === 'engaged') { dropIdx = i; break; }
        if (dropIdx < 0) break;
        const [dropped] = entries.splice(dropIdx, 1);
        onDrop?.(dropped.plain);
    }

    if (!entries.length) return '';
    if (gateLines) for (const e of entries) if (e.gate) gateLines.push(e.gate);
    return P(director ? 'narration.knowledge_director' : 'narration.knowledge', { lines: entries.map(e => e.text).join('\n') });
}

/** M4d: a rough token count (characters / 4, rounded up), shown for information only. Nothing is capped, trimmed or chosen by it. */
export const estimateTokens = text => Math.ceil(String(text ?? '').length / 4);

/**
 * M4d: everyone as the chat has them now, for the Cast pane's preview. Read-only: the live fold pins a first baseline onto the chat the
 * first time it runs, so this folds a copy of the chat (the same people, the same text) and asking for a preview writes nothing.
 */
export const previewState = (chat, cast) => framesOf(structuredClone(chat ?? []), Math.max(0, (chat?.length ?? 1) - 1), cast ?? []).at(-1) ?? new Map();
/**
 * M4d: one cast person as the narrator feeding would read them (the shape presentAt builds), from previewState's map. Their current
 * activity is the first schedule entry's (an illustration; the live line uses where the clock puts them). Null when they are not in the chat.
 */
export function previewPerson(state, id, viewer = selfId()) {
    const n = state.get(id) ? publicNpc(state.get(id)) : null;
    if (!n) return null;
    const first = (n.schedule ?? []).find(e => e && !e.broken && e.activity);
    return { ...n, activity: first?.activity ?? '', activityKind: '', place: '', here: true, overdue: '', kind: 'scene', known: knows(n, viewer, [...state.values()]) };
}

/** The four ways one person reaches the narrator (the order the preview shows them). */
export const PREVIEW_VIEWS = [
    { key: 'present', label: 'Present, in the background', tier: 'present', depth: 'present', about: 'In the room and nothing more: the first lines only.' },
    { key: 'engaged', label: 'Engaged', tier: 'engaged', depth: 'present', about: 'Acting or spoken to this reply: adds features, clothing, manner, speech, disposition, bonds and the relations to people who are here.' },
    { key: 'focus', label: 'In focus', tier: 'engaged', depth: 'focused', about: 'Engaged, plus the facts and what they remember.' },
    { key: 'deep', label: 'Deep focus', tier: 'engaged', depth: 'deep', about: 'In focus, plus their secrets and every relation, however far away.' },
];

/**
 * M4d: what the narrator is given for one person at each tier, and how concealment and the secret-identity line change it.
 * It runs the same npcSlices the live feed runs, on a copy, so it cannot cap or change what is fed. nameKnown: 'chat' keeps
 * the chat's own state; 'known' / 'unknown' shows the same person as if the player did / did not know their name.
 * The relations a person has with cast people count as present in the Engaged and In focus views; a plain-name
 * relation (and a name the player has not said) shows only in Deep focus, as it does in play.
 * Returns {id, name, nameKnown, concealment:{shownAs, secretIdentity, line}, views:[{key, label, about, tier, depth, present, focus, tokens}], tokens}.
 */
export function tierPreview(person, { people = [], pc = 'the player', nameKnown = 'chat', viewer = selfId() } = {}) {
    if (!person) return null;
    const director = isDirectorViewer(viewer);
    const known = director ? null : (nameKnown === 'known' ? true : nameKnown === 'unknown' ? false : null);
    const vId = director ? false : (typeof viewer === 'string' && viewer ? viewer : selfId());
    const vOrig = !director && vId ? people.find(q => q?.id === vId) ?? null : null;
    const vCopy = vOrig && known != null ? {
        ...vOrig,
        relations: { ...(vOrig.relations ?? {}), [person.id]: { ...(vOrig.relations?.[person.id] ?? {}), knows: { state: known ? 'named' : 'met', at: null, by: 'preview' } } },
    } : vOrig;
    const p = known == null ? person : {
        ...person,
        known: { known, reason: known ? 'known: previewed as known' : 'not known: previewed as not known' },
        ...(!vOrig && vId ? { knownBy: { ...(person.knownBy ?? {}), [vId]: { state: known ? 'named' : 'met', at: null, by: 'preview' } } } : {}),
    };
    const everyone = [p, ...(vCopy && vCopy.id !== p.id ? [vCopy] : []), ...people.filter(q => q && q.id !== p.id && q.id !== vCopy?.id)];
    const pcLabel = (vCopy?.name && vId !== selfId()) ? vCopy.name : pc;
    const here = Object.keys(relationsOf(p, vId)).filter(k => k !== p.id && relPerson(k, everyone));
    const views = PREVIEW_VIEWS.map(v => {
        const t = { tier: v.tier, why: v.key === 'present' ? 'in the background' : 'preview', topical: false, topicalWhy: '', relations: { present: v.tier === 'engaged' ? here : [], named: [] } };
        const out = npcSlices([p], { id: p.id, depth: v.depth }, { tiers: { [p.id]: t }, pc: pcLabel, people: everyone, viewer: vId });
        return { key: v.key, label: v.label, about: v.about, tier: v.tier, depth: v.depth, present: out.npcs_present, focus: out.npc_focus, tokens: estimateTokens([out.npcs_present, out.npc_focus].filter(Boolean).join('\n')) };
    });
    const si = secretIdentity(p, vId, everyone);
    const dirFig = director ? figureFor(p, true, null)?.label : null;
    return {
        id: p.id, name: p.name, nameKnown, viewer: director ? DIRECTOR : (vId || ''), // name-ok: the author's preview header, never model text
        concealment: { shownAs: dirFig ? `${shownName(p, vId, everyone)} (${P('narration.npc_disguised_as', { shown: dirFig })})` : shownName(p, vId, everyone), secretIdentity: si ? { as: si.as, who: si.who } : null, line: si ? secretIdentityLine(p, pcLabel, null, { viewer: vId, people: everyone }) : '' },
        views, tokens: Object.fromEntries(views.map(v => [v.key, v.tokens])),
    };
}

function diffLine(field, from, to, lines) {
    const a = from ?? '', b = to ?? '';
    if (a === b) return;
    lines.push({ field, from: a, to: b });
}

/** What changed between a cast file and the record play would write. Empty when they match. */
export function recordDiff(before, after, { includePlay = false } = {}) {
    const a = (before?.schema === 2 && isObj(before.identity) ? before : exportRecord(before, { includePlay })) ?? (isObj(before) ? before : {});
    const b = (after?.schema === 2 && isObj(after.identity) ? after : exportRecord(after, { includePlay })) ?? (isObj(after) ? after : {});
    const lines = [];
    const show = v => (v == null || v === '' ? '' : typeof v === 'string' ? v : JSON.stringify(v));
    for (const k of ['name', 'unknownAs', 'pronouns', 'kind']) diffLine(k, show(a[k]), show(b[k]), lines);
    diffLine('aliases', (a.aliases ?? []).join('; '), (b.aliases ?? []).join('; '), lines);
    for (const k of ['role', 'gist']) diffLine(`identity.${k}`, show(a.identity?.[k]), show(b.identity?.[k]), lines);
    for (const k of ['gist', 'age', 'size', 'height', 'build', 'build_detail', 'gait', 'disguise', 'features', 'marks', 'gistFrom', 'notes']) diffLine(`appearance.${k}`, show(a.appearance?.[k]), show(b.appearance?.[k]), lines);
    for (const k of ['worn', 'carried', 'note', 'dress_as']) diffLine(`outfit.${k}`, show(a.outfit?.[k]), show(b.outfit?.[k]), lines);
    for (const k of ['manner', 'speech', 'says', 'wants']) diffLine(`personality.${k}`, show(a.personality?.[k]), show(b.personality?.[k]), lines);
    const whos = new Set([...Object.keys(a.relations ?? {}), ...Object.keys(b.relations ?? {})]);
    const rel = r => (r ? [r.attitude ? `${r.attitude}${r.reason ? ` (${r.reason})` : ''}` : '', r.bond ? `bond: ${r.bond}` : '', typeof r.knows === 'string' ? `knows: ${r.knows}` : ''].filter(Boolean).join('; ') : '');
    for (const who of [...whos].sort()) diffLine(`relations.${who}`, rel(a.relations?.[who]), rel(b.relations?.[who]), lines);
    const list = xs => (xs ?? []).map(x => (typeof x === 'string' ? x : x?.core ? `${x.text} (core)` : x?.text ?? JSON.stringify(x))).join('; ');
    const secret = xs => (xs ?? []).map(x => `${x.text}${x.cover ? ` (cover: ${x.cover})` : ''}`).join('; ');
    diffLine('secrets', secret(a.secrets), secret(b.secrets), lines);
    diffLine('facts', list(a.facts), list(b.facts), lines);
    diffLine('historical', list(a.historical), list(b.historical), lines);
    diffLine('schedule', JSON.stringify(a.schedule ?? []), JSON.stringify(b.schedule ?? []), lines);
    diffLine('unconfirmed', (a.unconfirmed ?? []).join('; '), (b.unconfirmed ?? []).join('; '), lines);
    const text = lines.map(l => `${l.field}\n- ${l.from || '(empty)'}\n+ ${l.to || '(empty)'}`).join('\n');
    return { changed: lines.length > 0, lines, text };
}

/** Diff a cast file against what Update may write (the playthrough's memories and attitudes only with `includePlay`). Temporary appearance and temporary facts are not in the diff. */
export function fileDiff(before, npc, { includePlay = false } = {}) {
    const rec = authorRecord(npc, { includePlay });
    if (!rec) return recordDiff(before, npc ?? {}, { includePlay });
    return recordDiff(before, rec, { includePlay });
}

export const NPC_FLAG_KEY = 'worldscrawl_npc_flags';
/** M3a: garment names an outfit action used that the world's catalog lacks, on the message they came with: [{id, op, name}]. */
export const OUTFIT_DROPPED_KEY = 'worldscrawl_outfit_dropped';

/** The narrator's [ws_flag: npc | Name] tags: the names come back, the text without the tags. */
export const NPC_FLAG_TAG = /\s*\[ws_flag:\s*npc\s*\|\s*([^\]|]{1,60})\]/gi;

export function takeNpcFlags(text) {
    const names = [];
    const cleaned = String(text ?? '').replace(NPC_FLAG_TAG, (_all, n) => { const v = n.trim(); if (v) names.push(v); return ''; });
    return { names, text: cleaned };
}

/** The narrator's [ws_flag: name | Name] tags (the player just learned that person's name): the names, the text without them. */
export const NAME_FLAG_TAG = /\s*\[ws_flag:\s*name\s*\|\s*([^\]|]{1,60})\]/gi;

export function takeNameFlags(text) {
    const names = [];
    const cleaned = String(text ?? '').replace(NAME_FLAG_TAG, (_all, n) => { const v = n.trim(); if (v) names.push(v); return ''; });
    return { names, text: cleaned };
}

/** The narrator's [ws_flag: found | Name] tags: the names, the text without them. */
export const FOUND_FLAG_TAG = /\s*\[ws_flag:\s*found\s*\|\s*([^\]|]{1,80})\]/gi;

export function takeFoundFlags(text) {
    const names = [];
    const cleaned = String(text ?? '').replace(FOUND_FLAG_TAG, (_all, n) => { const v = n.trim(); if (v) names.push(v); return ''; });
    return { names, text: cleaned };
}

/** Names the narrator flagged on message m (the shown swipe). */
export const flagsOn = m => (m?.extra?.[NPC_FLAG_KEY] ?? []).filter(f => (f?.swipe ?? 0) === (m?.swipe_id ?? 0)).flatMap(f => f.names ?? []);

/**
 * Unsaved people the narrator flagged in this scene (messages from..to), counted once per reply, most recent first.
 * Saved names (`known`) and the scene's no (`declined`, normalized) are skipped. `ready` when count >= threshold.
 */
export function flaggedPeople(chat, from, to, { known = [], declined = [], threshold = SUGGEST_AFTER } = {}) {
    const skip = new Set([...known.map(normName), ...declined].filter(Boolean));
    const rows = new Map();
    for (let i = Math.max(0, from); i <= to && i < (chat?.length ?? 0); i++) {
        const m = chat[i];
        if (!m || m.is_user || m.is_system) continue;
        const seen = new Set();
        for (const name of flagsOn(m)) {
            const key = normName(name);
            if (!key || seen.has(key) || skip.has(key) || known.some(k => nameIn(name, k) || nameIn(k, name))) continue;
            seen.add(key);
            const row = rows.get(key) ?? { key, name, count: 0, last: i };
            row.count++; row.last = i; row.name = name; // name-ok: an unsaved name (inbound)
            rows.set(key, row);
        }
    }
    return [...rows.values()].map(r => ({ ...r, ready: r.count >= threshold })).sort((a, b) => b.last - a.last);
}

/** Messages from the first one that names them, capped at the most recent `cap` of that span. */
export function readBack(messages, name, cap = READBACK_CAP) {
    const list = messages ?? [];
    let first = -1;
    for (let i = 0; i < list.length; i++) if (nameIn(list[i].text ?? list[i].mes ?? '', name)) { first = i; break; }
    const span = first < 0 ? list : list.slice(first);
    const sliced = span.slice(-cap);
    return { start: first < 0 ? 0 : (list[first].index ?? first), messages: sliced, truncated: span.length > sliced.length };
}

const TAG_KIND = { fact: 'npc_fact', memory: 'npc_memory', disposition: 'npc_disposition', leave: 'npc_leave', staying: 'npc_staying', follow: 'npc_follow', stay: 'npc_stay', appearance: 'npc_appearance', came_along: 'npc_along' };

/** One [ws_npc: ...] body -> a stamp, or null when it does not parse. */
export function parseNpcTag(body) {
    const p = String(body ?? '').split('|').map(s => s.trim());
    const kind = (p[0] ?? '').toLowerCase();
    const type = TAG_KIND[kind];
    const id = p[1] ?? '';
    if (!type || !NPC_ID.test(id)) return null;
    if (type === 'npc_fact') {
        // A fact has no end: a trailing duration ("| 3h") drops the whole tag (the reader notes it), never a timed fact.
        const rest = p.slice(2), lasts = rest.length > 1 && lastsMinutes(rest.at(-1)) ? rest.at(-1) : '';
        const text = (lasts ? rest.slice(0, -1) : rest).join(' | ').trim();
        if (!text) return null;
        return lasts ? { dropped: FACT_NO_END, type, id, text, lasts } : { type, id, field: 'fact', text };
    }
    if (type === 'npc_memory') { const note = p.slice(2).join(' | ').trim(); return note ? { type, id, note } : null; }
    if (type === 'npc_disposition') {
        const value = matchEnum(p[2], DISPOSITIONS);
        if (!value) return null;
        return { type, id, value, reason: p.slice(3).join(' | ').trim() }; // who: V, filled when stamped (scene.mjs addNpcStamp)
    }
    if (type === 'npc_follow') return NPC_ID.test(p[2] ?? '') ? { type, id, who: p[2] } : { type, id }; // no who: V, filled when stamped
    if (type === 'npc_appearance') {
        // appearance|id|intent|fields?|lasts?  — fields omit/"all" → all three; lasts omit → lasting.
        // An empty intent still parses: the reply handler rejects it when nothing changed, instead of dropping it.
        const intent = (p[2] ?? '').trim();
        const rest = p.slice(3);
        let lasts = null, fields = null;
        if (rest.length) {
            const maybeLasts = lastsMinutes(rest.at(-1));
            if (maybeLasts) { lasts = maybeLasts; rest.pop(); }
            if (rest.length) fields = rest.join('|');
        }
        return { type, id, intent, ...(fields ? { fields } : {}), ...(lasts ? { lasts } : {}) };
    }
    return { type, id };
}

export const NPC_TAG = /\[ws_npc:\s*([^\]]{0,400})\]/gi;

/** Pull every NPC tag out of a reply. The story text comes back without the tags; a fact tag with a duration is in `dropped`. */
export function takeNpcTags(text) {
    const stamps = [], dropped = [];
    const cleaned = String(text ?? '').replace(NPC_TAG, (_all, body) => {
        const s = parseNpcTag(body);
        if (s?.dropped) dropped.push(s);
        else if (s) stamps.push(s);
        return '';
    }).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trimEnd();
    return { stamps, dropped, text: cleaned };
}

/** Remember's made-up paths that never count: a memory is never made up (the prompt says so; this enforces it). */
const NEVER_UNCONFIRMED = /^(memory|memories|historical)\b/;
/**
 * The Remember answer (the v2 shape: {name, unknownAs, pronouns, kind, identity: {role, gist}, appearance: {gist,
 * features, notes}, outfit: {note}, personality: {manner, speech, says, wants}, attitude: {value, reason}, facts,
 * memory, unconfirmed}) as the card's flat fields: {name, unknownAs, pronouns, kind, role, gist, looks, features, body,
 * outfit, manner, speech, says, wants, facts, memory, unconfirmed, disposition?}. Name and identity.gist are required.
 * `unconfirmed` lists the paths the model made up to fill gaps (not in the story), shown ⚠ when the card is reviewed.
 */
export function readRememberAnswer(ans, { catalog = outfitData().catalog ?? null } = {}) {
    if (!isObj(ans)) return null;
    const name = str(ans.name, 80);
    const idn = isObj(ans.identity) ? ans.identity : {}, pers = isObj(ans.personality) ? ans.personality : {}, app = isObj(ans.appearance) ? ans.appearance : {}, out0 = isObj(ans.outfit) ? ans.outfit : {};
    const cut = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max).trim() : '');
    const gist = cut(idn.gist, CAPS.gist);
    if (!name || !gist) return null;
    const features = {};
    if (isObj(app.features)) for (const [k, v] of Object.entries(app.features).slice(0, CAPS.features)) { const t = cut(typeof v === 'string' ? v : v?.text, CAPS.feature); const key = String(k).trim().toLowerCase().replace(/\s+/g, '_'); if (t && key) features[key] = t; }
    const looks = cut(app.gist, CAPS.looks);
    const gistFrom = Array.isArray(app.gistFrom) && app.gistFrom.length
        ? app.gistFrom.map(k => String(k).trim()).filter(Boolean).slice(0, CAPS.gistFrom)
        : suggestGistFrom(looks, features);
    const out = { name, unknownAs: cut(ans.unknownAs, 80), pronouns: cut(ans.pronouns, CAPS.pronouns), kind: cut(ans.kind, CAPS.kind), role: cut(idn.role, CAPS.role), gist,
        looks, features, gistFrom, body: cut(app.notes, CAPS.notes), outfit: cut(out0.note, CAPS.outfitNote),
        manner: cut(pers.manner, CAPS.manner), speech: cut(pers.speech, CAPS.speech), says: cut(pers.says, CAPS.says), wants: cut(pers.wants, CAPS.wants),
        facts: cleanList(ans.facts, 8), memory: memoryList(ans.memory), unconfirmed: [...new Set(cleanList(ans.unconfirmed, CAPS.unconfirmed).filter(x => !NEVER_UNCONFIRMED.test(x)))] };
    const d = isObj(ans.attitude) ? ans.attitude : typeof ans.attitude === 'string' ? { value: ans.attitude } : null;
    const value = d ? matchEnum(d.value, DISPOSITIONS) : null;
    if (value) out.disposition = { value, reason: str(d.reason, 240) ?? '' };
    // M3a: who they dress as (stored for M3b), and what they wear now: at most 4 catalog garments, matched exactly.
    const dressAs = cut(out0.dress_as, CAPS.dressAs ?? 120);
    if (dressAs) out.dressAs = dressAs;
    const { worn, dropped } = rememberWearing(out0.wearing, catalog);
    if (worn.length) out.worn = worn;
    if (dropped.length) out.droppedWearing = dropped;
    return out;
}
/** Remember's `wearing` names as worn items: each must name a catalog garment exactly (colour or material words in front are kept). */
export function rememberWearing(list, catalog) {
    const worn = [], dropped = [];
    for (const raw of (Array.isArray(list) ? list : []).slice(0, CAPS.wearing ?? 4)) {
        const name = typeof raw === 'string' ? raw.trim() : isObj(raw) ? String(raw.item ?? raw.garment ?? raw.name ?? '').trim() : '';
        if (!name) continue;
        const g = catalog && O?.readGarmentName ? O.readGarmentName(name, catalog, isObj(raw) ? { color: str(raw.color, 40) ?? '', material: str(raw.material, 40) ?? '' } : {}) : null;
        if (!g) { dropped.push(name); continue; }
        let id = g.garment;
        for (let k = 2; worn.some(x => x.id === id); k++) id = `${g.garment}_${k}`;
        worn.push({ id, garment: g.garment, ...(g.color ? { color: g.color } : {}), ...(g.material ? { material: g.material } : {}) });
    }
    return { worn, dropped };
}
/** A remembered person's npc_create record as the Remember card's flat fields (the inverse of rememberRecord). */
export function gotFromRecord(r) {
    if (!isObj(r)) return {};
    const idn = isObj(r.identity) ? r.identity : {}, app = isObj(r.appearance) ? r.appearance : {}, pers = isObj(r.personality) ? r.personality : {};
    const features = {};
    for (const [k, v] of Object.entries(isObj(app.features) ? app.features : {})) { const t = typeof v === 'string' ? v : v?.text; if (t) features[k] = t; }
    return { name: r.name ?? '', unknownAs: r.unknownAs ?? '', pronouns: r.pronouns ?? '', kind: r.kind ?? '', role: idn.role ?? '', gist: idn.gist ?? '',
        looks: app.gist ?? '', features, gistFrom: Array.isArray(app.gistFrom) ? app.gistFrom.map(String) : suggestGistFrom(app.gist ?? '', features), body: app.notes ?? '', outfit: isObj(r.outfit) ? r.outfit.note ?? '' : '',
        manner: pers.manner ?? '', speech: pers.speech ?? '', says: pers.says ?? '', wants: pers.wants ?? '',
        facts: (r.facts ?? []).map(f => (typeof f === 'string' ? f : f?.text)).filter(Boolean), memory: [], unconfirmed: [...(r.unconfirmed ?? [])],
        ...(isObj(r.outfit) && Array.isArray(r.outfit.worn) && r.outfit.worn.length ? { worn: clone(r.outfit.worn) } : {}), ...(isObj(r.outfit) && r.outfit.dress_as ? { dressAs: r.outfit.dress_as } : {}) };
}
/** The v2 record a remembered person's npc_create stamp carries (the file shape without a schedule: entries come in their own stamp). */
export function rememberRecord(got) {
    if (!got?.name || !got.gist) return null;
    const keep = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v != null && !(isObj(v) && !Object.keys(v).length) && !(Array.isArray(v) && !v.length)));
    return keep({
        schema: 2, name: got.name, unknownAs: got.unknownAs ?? '', pronouns: got.pronouns ?? '', kind: got.kind ?? '',
        identity: keep({ role: got.role ?? '', gist: got.gist }),
        appearance: keep({ gist: got.looks ?? '', features: { ...(got.features ?? {}) }, notes: got.body ?? '', gistFrom: [...(got.gistFrom ?? [])] }),
        outfit: keep({ note: got.outfit ?? '', worn: clone(got.worn ?? []), dress_as: got.dressAs ?? '' }),
        personality: keep({ manner: got.manner ?? '', speech: got.speech ?? '', says: got.says ?? '', wants: got.wants ?? '' }),
        facts: [...(got.facts ?? [])], unconfirmed: [...(got.unconfirmed ?? [])],
    });
}

/** A one-line description of one stamp, for the "Character changed here" bar. */
export function stampSummary(s, name = '', { nameOf = null, personName = null, secretText = null } = {}) {
    const who = name || s?.id || 'Someone';
    if (!s) return who;
    if (s.type === 'npc_fact') return `${who}: ${s.text}${s.storeWarn?.length ? ' ⚠' : ''}`;
    if (s.type === 'npc_memory') return `${who}: remembered — ${s.note}${s.storeWarn?.length ? ' ⚠' : ''}`;
    if (s.type === 'npc_disposition') {
        // A change the ladder cut short says what it did: "moved one step to unfriendly (asked for hostile: why)".
        const fold = dispositionFold(s);
        // Ast R1 (M4d): say who the attitude is toward: "toward the player", or "toward Hesk" (the display name when the caller can give one).
        const toward = `toward ${personName?.(s.who) || s.who || 'someone'}`; // P1b-2: always a cast id, shown by display name
        if (fold && fold.to && fold.to !== s.value) return `${who}: ${toward}: moved one step to ${fold.to} (asked for ${s.value}${s.reason ? `: ${s.reason}` : ''})`;
        return `${who}: ${toward}: ${s.value}${s.reason ? ` (${s.reason})` : ''}`;
    }
    if (s.type === 'ws_control') return s.control ? `Playing as ${personName?.(s.control) || s.control}` : 'Director mode';
    if (s.type === 'npc_follow') return `${who} comes along`;
    if (s.type === 'npc_stay') return `${who} stays behind`;
    if (s.type === 'npc_along') return `${who} came along${s.where ? ` to ${s.where}` : ''}`;
    if (s.type === 'npc_leave') return `${who} leaves`;
    if (s.type === 'npc_staying') return `${who} is staying`;
    if (s.type === 'npc_create') return `${who} remembered`;
    if (s.type === 'npc_name') return `${personName?.(s.who) || s.who || 'Someone'} learned ${who}'s name${s.override ? ` (player override: ${s.override})` : ''}`;
    if (s.type === 'npc_bond') return `${who}: bond with ${personName?.(s.who) || s.who || 'someone'}: ${s.text}`;
    if (s.type === 'npc_reveal') { // P5/M6a: show the secret's text (Ast nit), falling back to its key
        const to = personName?.(s.to) || s.to || 'someone';
        const label = secretText?.(s.id, s.secret) || s.text || s.secret;
        return s.known === false ? `${who}: ${to} no longer knows the secret "${label}"` : `${who}: ${to} learned the secret "${label}"`;
    }
    if (s.type === 'npc_rel') return `${who} → ${personName?.(s.who) || s.who || 'someone'}: ${REL_TEXT[s.state] ?? s.state}`;
    if (s.type === 'npc_unmask') return s.value === false ? `${personName?.(s.who) || s.who || 'Someone'} no longer sees through ${who}'s disguise` : `${personName?.(s.who) || s.who || 'Someone'} saw through ${who}'s disguise`;
    if (s.type === 'npc_status') return `${who}: status — ${s.status}${s.reason ? ` (${s.reason})` : ''}`;
    if (s.type === 'npc_agenda') return s.text ? `${who}: agenda — ${s.text}` : `${who}: agenda cleared`;
    if (s.type === 'npc_condition') {
        const lasts = Number.isFinite(s.lasts) ? s.lasts : lastsMinutes(s.lasts);
        return `${who}: condition — ${s.text}${lasts ? ` (for ${lastsText(lasts)})` : ''}`;
    }
    if (s.type === 'npc_condition_end') return s.condId === '*' || normName(s.text) === 'all' ? `${who}: all conditions cleared` : `${who}: condition ended — ${s.text || s.condId}`;
    if (s.type === 'npc_found') return `${who} found${s.where ? ` (${s.where})` : ''} at ${s.place}`;
    if (s.type === 'npc_appear') return `${who} is here`;
    if (s.type === REDRESS_TYPE) return `${who} dressed again off-screen (${s.why === 'shift' ? 'a new part of the day' : 'a new day'})`;
    if (s.type === 'npc_appearance' || s.type === 'npc_baseline') {
        if (s.candidate && !s.committed) return `${who}: appearance proposal`;
        if (s.committed?.op === 'end') return `${who}: "${s.committed.intent || 'a temporary change'}" ended here`; // LD-20 item 9
        const intent = s.committed?.intent || s.committed?.text || s.intent || 'appearance';
        const lasts = Number.isFinite(s.lasts) ? s.lasts : lastsMinutes(s.lasts);
        return `${who}: appearance — ${intent}${lasts ? ` (for ${lastsText(lasts)})` : ''}`;
    }
    if (s.type === 'npc_appearance_cache') return '';
    if (s.type === 'npc_schedule') {
        // Computed from the entries at display time (no stored text, so a Cast-pane grid edit can never leave it stale).
        const entries = (Array.isArray(s.schedule) ? s.schedule : []).filter(e => e && typeof e === 'object').map(e => (Array.isArray(e.might) ? readMightEntry(e).entry : e));
        const line = scheduleLine(entries, { nameOf: a => (nameOf ? nameOf(a) : '') || a });
        return line.startsWith('(') ? `${who}: schedule ${line}` : `${who}: schedule — ${line}`;
    }
    return who;
}

export const LORE_KEY = 'worldscrawl_lore';

/** The narrator's [ws_flag: lore | Place] tags: the places come back, the text without the tags. */
export const LORE_FLAG_TAG = /\s*\[ws_flag:\s*lore\s*(?:\|\s*([^\]|]{0,80}))?\]/gi;

export function takeLoreFlags(text) {
    const places = [];
    const cleaned = String(text ?? '').replace(LORE_FLAG_TAG, (_all, n) => { places.push(String(n ?? '').trim()); return ''; });
    return { places, text: cleaned };
}

/** The chain entries a request names: "" / "here" / "all" -> every one; else the entry whose name matches. */
export function loreFor(chain, place) {
    const p = normName(place);
    if (!p || ['here', 'all', 'this place', 'everything'].includes(p)) return [...(chain ?? [])];
    const exact = (chain ?? []).filter(c => normName(c.name) === p);
    if (exact.length) return exact;
    return (chain ?? []).filter(c => nameIn(place, c.name) || nameIn(c.name, place)).slice(0, 1);
}

/**
 * A lore request, stamped on the message it came from: {swipe, place, level, address, source: 'flag' | 'bracket'}.
 * `place` is the place's name as matched in the lore chain (or as asked, when nothing matched; then level is '').
 */
export function addLoreRequest(msg, req) {
    msg.extra = msg.extra ?? {};
    const list = Array.isArray(msg.extra[LORE_KEY]) ? msg.extra[LORE_KEY] : [];
    msg.extra[LORE_KEY] = [...list, { swipe: msg.swipe_id ?? 0, place: String(req.place ?? ''), level: String(req.level ?? ''), address: String(req.address ?? ''), source: req.source === 'bracket' ? 'bracket' : 'flag' }];
}

/** The lore requests on message m (its shown swipe). */
export const loreRequestsOn = m => (Array.isArray(m?.extra?.[LORE_KEY]) ? m.extra[LORE_KEY] : []).filter(r => r && (r.swipe ?? 0) === (m?.swipe_id ?? 0));

/**
 * Every lore request in a chat, oldest first, for the inspector's lore-request log:
 * [{index, place, level, address, source: 'flag' | 'bracket'}] (index = the message it is stamped on).
 */
export function loreRequests(chat) {
    const out = [];
    (chat ?? []).forEach((m, index) => { for (const r of loreRequestsOn(m)) out.push({ index, place: r.place, level: r.level, address: r.address, source: r.source }); });
    return out;
}

/** The part of an address a lore level covers: "riverton:drowned_rat/common_room" -> region "riverton", subregion "riverton:drowned_rat", room the whole. */
export function loreScope(address, level) {
    const a = String(address ?? '');
    if (level === 'region') return a.includes(':') ? a.slice(0, a.indexOf(':')) : a;
    if (level === 'subregion') return a.includes('/') ? a.slice(0, a.lastIndexOf('/')) : a;
    return a;
}

/**
 * The lore to feed at message `index`: chain entries (innermost first) that were asked for while the player has been
 * inside them. A request for a level stays active as long as the player stays inside that level (room: the same room;
 * subregion: anywhere in it; region: anywhere in it), looking back until the player was last outside it. Requests with
 * level '' (nothing matched) keep the exact-room, this-scene rule. `extra` are requests not stamped yet (this turn's [lore]).
 */
export function activeLore(chat, index, chain, playerAt, extra = []) {
    if (!chain?.length) return [];
    const n = chat?.length ?? 0;
    const end = Math.max(0, Math.min(index ?? 0, n - 1));
    const here = playerAt(end);
    const levels = new Set();
    const add = r => { for (const c of (r.level ? chain.filter(c => c.level === r.level) : loreFor(chain, r.place))) levels.add(c.level); };
    for (const r of extra) add(r);
    for (const c of chain) {
        const scope = loreScope(here, c.level);
        for (let i = end; i >= 0 && i < n; i--) {
            if (loreScope(playerAt(i), c.level) !== scope) break;
            if (loreRequestsOn(chat[i]).some(r => r.level === c.level && (!r.address || loreScope(r.address, c.level) === scope))) { levels.add(c.level); break; }
        }
    }
    const from = n ? sceneStartOf(chat, end, playerAt) : 0;
    for (let i = from; i <= end && i < n; i++) for (const r of loreRequestsOn(chat[i])) if (!r.level && (!r.address || r.address === here)) add(r);
    // Stub-region lore (level "elsewhere") stays for the scene: the player cannot stand inside a place that is not on the map.
    const elseIds = new Set();
    const stub = r => { if (r?.level === 'elsewhere' && r.address) elseIds.add(r.address); };
    for (const r of extra) stub(r);
    for (let i = from; i <= end && i < n; i++) for (const r of loreRequestsOn(chat[i])) stub(r);
    return chain.filter(c => levels.has(c.level) || (c.level === 'elsewhere' && elseIds.has(c.id ?? c.address)));
}
