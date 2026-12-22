import { DIRECTOR, castName, castRecName, hopAt, sceneAddressAt, scenePositionOf, viewpointAt, viewpointNow } from './control.mjs';
import { appearanceScope, normalizeAppearanceItem } from './npceffects.mjs';
import { configureOutfit, garmentList } from './outfitdata.mjs';
// Moved out of index.js unchanged (see docs/CODEMAP.md).
import { messageActivity } from './activity.mjs';
import { noticeIdOf, newNoticeId, decisionOf, markDecided, unmarkDecided, once } from './notices.mjs';
import { render as P, cards as C, npc as Npc } from './shared.mjs';
import { LOC_KEY, placeStamp, positionOf } from './actors.mjs';
import { authorRecord, freeId, nameIn, normName, resolveSchedulePlace } from './shared.mjs';
import { knowledgeBlock, protagonistEntry } from './npc.mjs';
import { attitudeOf, secretIdentityLine, secretKey, NPC_KEY, NPC_STAMP_V, FOUND_KEY, SUGGEST_AFTER, personPlaces, declinesInScene, focusRules, framesOf, absentAt, npcAt, npcPlayState, npcSlices, npcWhy, narratorView, previewPerson, previewState, tierPreview, unsavedPeople, whoAt, presentAt, readBack, readRememberAnswer, rememberRecord, fileDiff, npcTiers, askedLoreNames, loreAskedNamesPerson,  judgeFound, appearanceFor, redressDue, stampsOn, offMapReport, scheduleAt, flaggedPeople, sceneStartOf, loreFor, addLoreRequest, activeLore, loreRequests, lastsMinutes, lastsText, FACT_NO_END, factHasEnd, comingsAndGoings, parseRelArg, targetIndex, figureOf } from './npc.mjs';
import { activeEffects, bumpEpoch, decideNpc, epochOf as ownerEpoch, fillCandidate, makeOwner, personOps, recompose, refreshSiblings, reviewTyped, askRewriteGist, askSplitFeatures } from './owners.mjs';
import { EXPIRED_KIND, effectWhat, expiredNoticeText, isPersonExpiryNotice, noticePeople, noticePlaces, describeExpiries, expiryKey, expiryNarratorNote, expiryNoticeText, expiryWindow, noticedExpiries, personExpiriesBetween } from './npcexpiry.mjs';
import { contentIdOf, isOwnerStamp, liveOps, messageKey } from './replay.mjs';
import { canHear, capFirst, configureNames, handleOf, knows, markDisguisedMemory, placeLevel, renderDisguisedMemory, resolvePerson, scopeLevel, judgeLearn, maskForModel, maskText, nameLeaks, saidNameOf, shownName, storeCheck } from './names.mjs';
import { LOOK_AROUND_RE, arrival, arrivalReminder, attemptLines, factsText } from './brackets.mjs';
import { parseJsonAnswer } from './carriers.mjs';
import { calendarLib, chatElapsed, clockAt, defaultWorldId, gameDate, gameDateAt, loadCalendar, narratorWeather, placeWeatherNow, rememberWorlds, worldCasts, worldTimes, castGeneration } from './clock.mjs';
import { askValid, baseReply, callTimeoutMs, cancelCall, gen, markLast, noteCall } from './dig.mjs';
import { timeoutText } from './ownedcall.mjs';
import { syncSwipeExtra } from './discovery.mjs';
import { api, currentLocation, doorOverrides, ensurePrompts } from './doors.mjs';
import { aftermathNote, chatKey, relocationNote } from './expiry.mjs';
import { EXPIRY_LINE_KEY, hostIndex, replyBefore, turnStartOf } from './generations.mjs';
import { FACTS_KEY, MOVE_KEY, PATCH_KEY, REMINDER_KEY, activeWorld, broadcastMapState, ctx, expiryPending, isOn, revealNamesOn, toolsOn } from './index.js';
import { displayName, lastUserIndex, optionLines, partyText, pickKey, stamp } from './movement.mjs';
import { freshPlaceExpiries, mapCtx, patchSig, placeNoticeParts, swipeOf } from './patches.mjs';
import { recentWait, renderPatchCards, waitFacts } from './waits.mjs';
import { askSchedule, placeName, prefetchSchedule, scheduleFlight } from './schedulepick.mjs';
import { movedThisTurn } from './tracker.mjs';

/** Everyone in the cast as they are at the end of the chat (names, aliases, rel): what the portal masks against. */
export function peopleNow() {
    const chat = ctx().chat ?? [];
    return [...(framesOf(chat, Math.max(0, chat.length - 1), castPack()?.npcs ?? []).at(-1)?.values() ?? [])];
}
/**
 * Engine text for the model through the name portal (before ST macros run): unknown people's names and aliases become
 * their unknownAs and {{npc:id}} renders as the shown name; an unknown id shows as the bare id, with a console warning.
 * `keepGate` leaves the gated {{npc!:id}} line for the final pass in applyFacts.
 */
export function renderTokens(text, { keepGate = false } = {}) {
    return maskText(text, peopleNow(), { keepGate, onUnknown: id => console.warn(`[WorldScrawl] {{npc:${id}}}: no cast NPC has that id; shown as "${id || 'someone'}".`) });
}
/** Where the player stood at message i (for lore scenes; works without a cast). */
function lorePlayerAt(chat, loc) {
    const end = Math.max(0, (chat?.length ?? 1) - 1);
    return i => (i >= end && loc?.address ? loc.address : (sceneAddressAt(chat, Math.min(Math.max(i, 0), end)) || loc?.address || ''));
}
/** The lore chain entries fed this turn (asked for by flag or [lore] in this scene, at this place). */
export function fedLore(loc, extra = []) {
    const chat = ctx().chat ?? [];
    try { return activeLore(chat, chat.length - 1, loreChain(loc), lorePlayerAt(chat, loc), extra); } catch (e) { console.warn('[WorldScrawl] lore', e.message); return []; }
}
/** The lore index line and the fed-lore block for factsText. The index names what is on file; it does not tell the narrator to tag a request. */
export function loreBits(loc) {
    const chain = loreChain(loc);
    if (!chain.length) return {};
    const fed = fedLore(loc);
    return {
        lore_index: P('narration.lore_index', { lore_places: chain.map(c => c.name).join(', ') }),
        lore_fed: fed.length ? P('narration.lore_block', { lore: fed.map(c => `- ${c.name}: ${c.text}`).join('\n') }) : '',
    };
}
/** People here, with every field the after-reply tracker may change, as the model may see them: the shown name and the opaque handle. Not the narrator prompt. */
export function listedPeople(chat, id, loc) {
    const pack = castPack();
    if (!pack?.npcs?.length || !chat?.length) return [];
    try {
        const env = npcEnv(chat, loc);
        const rows = presentAt(chat, id, pack.npcs, env);
        // P1b: the character the player controls is listed too ("You: Mara [h]"), so the tracker can report changes to them.
        const v = viewpointAt(chat, id);
        const frame = new Map(framesOf(chat, Math.max(0, Math.min(id, chat.length - 1)), pack.npcs).at(-1) ?? []);
        const people = [...frame.values()];
        const me = v ? previewPerson(frame, v) : null;
        if (me) rows.push({ ...me, you: true });
        const viewer = v || false;
        return rows.map(p => {
            const dispo = p.you || !v ? { value: 'unknown', reason: '' } : attitudeOf(p, v); // their own attitude toward themselves (or in director mode) means nothing
            return {
                ...(p.you ? { you: true } : {}),
                id: handleOf(p.id), name: shownName(p, viewer, people), pronouns: p.pronouns || '', looks: p.looks || '', body: p.body || '', outfit: p.outfit || '', // V's shown name is their real name; real names in director mode
                unknownAs: p.unknownAs || '', nameKnown: !v ? true : p.known?.known !== false,
                facts: [...(p.facts ?? [])], memory: (p.memory ?? []).map(m => renderDisguisedMemory(m, p, people, { viewer })),
                secrets: (p.secrets ?? []).filter(x => x?.text).map(x => ({ key: secretKey(x), text: x.text })), // P5/M6a: all secrets with ids for reveal items
                status: p.status || 'alive', agenda: p.agenda || '',
                conditions: (p.conditions ?? []).filter(c => c?.text).map(c => ({ id: c.id || '', text: c.text, lasts: c.lasts ?? null, start: c.start ?? null })),
                disposition: dispo.value === 'unknown' ? '' : dispo.value, dispositionReason: dispo.reason,
                targets: targetIndex(p), appearance: p.appearance, worn: p.worn, carried: p.carried, npcId: p.id,
            };
        });
    } catch (e) { console.warn('[WorldScrawl] tracker people', e.message); return []; }
}
/**
 * LD-20 item 9 (RISK 3): the tracker's list of each listed person's temporary changes in force at reply `id`, with a ref per
 * change ([e1], [e2], … numbered across the read), and the ref map {e1: {npc, owner}}. Built once, when the prompt is built;
 * the answer's refs are read from this map only, never renumbered against what is in force when the answer arrives.
 */
export function withEffectRefs(chat, id, people) {
    const refs = {};
    let n = 0, cn = 0;
    const elapsed = npcClock(chat, id).elapsed;
    const rows = (people ?? []).map(p => {
        if (!p?.npcId) return p;
        const effects = liveOps(personOps(chat, p.npcId), elapsed).filter(s => Number(s.lasts) > 0).map(s => {
            const ref = `e${++n}`;
            refs[ref] = { npc: p.npcId, owner: s.owner };
            const left = Number.isFinite(elapsed) && Number.isFinite(s.start) ? Math.max(1, Math.ceil((s.start + s.lasts * 60 - elapsed) / 60)) : null;
            return { ref, text: effectWhat(s.committed, s.intent), left: left ? lastsText(left) : '' };
        });
        const conditions = (p.conditions ?? []).filter(c => c?.text).map(c => {
            const ref = `c${++cn}`;
            refs[ref] = { npc: p.npcId, condId: c.id || '', text: c.text };
            const left = Number.isFinite(elapsed) && Number.isFinite(c.start) && Number(c.lasts) > 0 ? Math.max(1, Math.ceil((c.start + c.lasts * 60 - elapsed) / 60)) : null;
            return { ...c, ref, left: left ? lastsText(left) : '' };
        });
        return { ...p, ...(effects.length ? { effects } : {}), ...(conditions.length ? { conditions } : {}) };
    });
    return { rows, refs };
}
/**
 * 4-NF: on a reply whose turn moved the player, the saved people who were in the scene the player just left and are not
 * in this one (followers come along, so they never are). Each row is listedPeople's (shown name, handle, looks…) plus
 * `npcId` (the saved id), `from` (that room's name) and `fromAddress`. [] on a turn without a move. No model call.
 */
/** P2b R1: the people with the new protagonist just before this turn's move, when the turn's user message hopped control.
 *  The message before it belongs to the previous protagonist, so it is not used. B's pre-move room is the move's `from`
 *  (else B's stamped place before the turn). The hop message is read with B put back at that room (a move on the same
 *  message overwrites B's place there), so presentAt sees B's own scene: B excluded, the old protagonist included if there. */
function hopPreMove(chat, start, cast, env) {
    const b = viewpointAt(chat, start);
    const pre = chat[start]?.extra?.[MOVE_KEY]?.from || positionOf(chat, start - 1, b)?.address || positionOf(chat, start, b)?.address || '';
    if (!b || !pre || start < 1 || start >= chat.length) return { pre: pre || '', people: [] };
    const copy = chat.slice();
    const src = chat[start];
    const extra = { ...(src?.extra ?? {}) };
    extra[LOC_KEY] = placeStamp(extra[LOC_KEY], b, pre) ?? extra[LOC_KEY];
    copy[start] = { ...src, extra };
    const playerAt = i => (i >= start ? pre : env.playerAt(i));
    const env2 = {
        ...env,
        playerAt,
        actorAt: (i, aid) => (aid && aid === viewpointAt(chat, Math.min(Math.max(i, 0), chat.length - 1)) ? playerAt(i) : (env.actorAt ? env.actorAt(i, aid) : (positionOf(chat, Math.min(Math.max(i, 0), chat.length - 1), aid)?.address || ''))),
    };
    return { pre, people: presentAt(copy, start, cast, env2) };
}
const hoppedOn = (chat, start) => start >= 1 && viewpointAt(chat, start - 1) !== viewpointAt(chat, start);
export function leftBehind(chat, id, loc) {
    const pack = castPack();
    if (!pack?.npcs?.length || !chat?.length || !movedThisTurn(chat, id)) return [];
    try {
        const env = npcEnv(chat, loc), start = turnStartOf(chat, id);
        const now = new Set(presentAt(chat, id, pack.npcs, env).map(p => p.id));
        const hopped = hoppedOn(chat, start);
        const hopBefore = hopped ? hopPreMove(chat, start, pack.npcs, env) : null;
        const before = (hopBefore ? hopBefore.people : presentAt(chat, start - 1, pack.npcs, env)).filter(p => !now.has(p.id));
        if (!before.length) return [];
        const fromAddress = hopBefore ? hopBefore.pre : sceneAddressAt(chat, start - 1);
        const move = chat[start]?.extra?.[MOVE_KEY];
        const from = (move?.from === fromAddress && move?.prev_name) || placeName(fromAddress) || fromAddress;
        const v = viewpointAt(chat, id);
        const people = [...(framesOf(chat, Math.max(0, Math.min(id, chat.length - 1)), pack.npcs).at(-1)?.values() ?? [])];
        return before.map(p => { const sn = shownName(p, v, people); return { id: handleOf(p.id), npcId: p.id, name: sn, label: sn, aliases: [...(p.aliases ?? [])], looks: p.looks || '', unknownAs: p.unknownAs || '', nameKnown: p.known?.known !== false, from, fromAddress }; });
    } catch (e) { console.warn('[WorldScrawl] tracker left behind', e.message); return []; }
}
/** Stamp a lore request for `place` (a name, or ''/"here" for all) on msg. Returns the matched chain entries. */
function requestLore(msg, loc, place, source) {
    let hits = loreFor(loreChain(loc), place);
    if (!hits.length) {
        const stub = matchStubLore(place);
        if (stub) hits = [{ level: 'elsewhere', id: stub.id, name: stub.name, text: stub.lore }];
    }
    if (hits.length) for (const h of hits) addLoreRequest(msg, { place: h.name, level: h.level, address: h.level === 'elsewhere' ? (h.id ?? '') : (loc?.address ?? ''), source });
    else addLoreRequest(msg, { place, level: '', address: loc?.address ?? '', source });
    return hits;
}

const REMEMBER_KEY = 'worldscrawl_remember';
const APPEAR_KEY = 'worldscrawl_appearance'; // pending/failed appearance rebuilds per swipe
const FOCUS_KEY = 'worldscrawl_focus';
function baseCastPack() {
    const id = activeWorld || defaultWorldId;
    return (id && worldCasts.get(id)) || (defaultWorldId && worldCasts.get(defaultWorldId)) || null;
}
// The live map for every NPC-side check (found, follow/stay, near, might picks, people here, schedules):
// the world's places plus rooms this chat's map changes made. The server's effective map already drops
// removed and moved rooms, so exists is "on that map", not "on the map and absent from relocate".
// resolveSchedulePlace follows a relocate key only when the address is missing here. Refreshed whenever
// the chat's active patches change (refreshLivePlaces); until then, and with no patches, the world's own places.
let livePlaces = null; // { key, pack }
const liveKey = () => `${activeWorld || defaultWorldId}\u0000${patchSig()}`;
export async function refreshLivePlaces() {
    try {
        const base = baseCastPack(); if (!base) { livePlaces = null; return; }
        const key = liveKey();
        if (!patchSig()) { livePlaces = null; return; }
        if (livePlaces?.key === key && livePlaces.base === base) return; // P1c: a reloaded cast (a new persona card) is a new base
        // api() returns {ok, status, body}. The place list is body.places. Reading the wrapper
        // itself yields an empty set and every schedule stop looks gone while a patch is on.
        const r = await api(`/cast/places?world=${encodeURIComponent(activeWorld || defaultWorldId)}`, { method: 'POST', body: JSON.stringify(mapCtx()) });
        const w = r?.ok ? r.body : null;
        const places = Array.isArray(w?.places) ? w.places : null;
        if (!places) {
            // A failed or shapeless answer is not an empty map. Leave the last good pack; a new
            // signature simply falls back to the world's own places until a refresh succeeds.
            console.warn('[WorldScrawl] live places', r?.ok ? 'the server answer had no place list' : `the server answered ${r?.status ?? 'no status'}`);
            return;
        }
        const labels = w.place_labels && typeof w.place_labels === 'object' && !Array.isArray(w.place_labels) ? w.place_labels : {};
        livePlaces = { key, base, pack: { ...base, places: new Set(places), subs: new Set(Array.isArray(w.subs) ? w.subs : []), regions: new Set(Array.isArray(w.regions) ? w.regions : []), elsewhere: Array.isArray(w.elsewhere) ? w.elsewhere : base.elsewhere, names: Array.isArray(w.place_names) ? w.place_names : base.names, labels: { ...base.labels, ...labels }, privates: new Set(Array.isArray(w.private_places) ? w.private_places : []) } };
    } catch (e) { console.warn('[WorldScrawl] live places', e.message); }
}
/** {pc}: the controlled character's real name (P1), else the SillyTavern persona name (the director stub). */
function pcName() {
    const v = viewpointNow(ctx().chat ?? []);
    return (v ? castRecName(castPack()?.npcs ?? [], v) : '') || ctx().name1 || 'the player';
}
function castPack() {
    const base = baseCastPack();
    return base && livePlaces && livePlaces.key === liveKey() && livePlaces.base === base ? livePlaces.pack : base; // P1c: never a stale cast
}
// M3a: the garment catalog and the anatomy come with the world's cast pack (the server's /worlds answer).
configureOutfit(() => { const p = castPack(); return p ? { catalog: p.catalog ?? null, anatomy: p.anatomy ?? null, silhouette: p.silhouette ?? null } : null; });
// The name portal reads the chat (handle salt) and the map's place names through these.
// M3d: the figure label (full concealment or a disguise) and the in-view rule (a concealment the player witnessed) read the chat as it is now.
configureNames({ self: () => viewpointNow(ctx().chat ?? []), director: () => !viewpointNow(ctx().chat ?? []), reveal: () => revealNamesOn(), salt: () => ctx().getCurrentChatId?.() ?? ctx().chatId ?? '', places: () => castPack()?.names ?? [], people: () => peopleNow(),
    figure: (p, o) => { const chat = ctx().chat ?? []; return figureOf(p, { chat, env: o?.view === false ? null : () => npcEnv(chat), chatId: ctx().getCurrentChatId?.() ?? ctx().chatId ?? null, gen: castGeneration(), cast: castPack()?.npcs ?? [], view: o?.view !== false, viewer: o?.viewer ?? null }); } });
function chatRelocate(chat) {
    const out = {};
    for (const m of chat ?? []) for (const p of m?.extra?.[PATCH_KEY] ?? []) {
        if (!p || p.off === true) continue;
        for (const [k, v] of Object.entries(p.relocate ?? {})) out[k] = v;
    }
    return out;
}
function npcClock(chat, i) {
    return clockOf(clockAt(Math.max(0, i), chat));
}
/** Folded person at this message, with the same clock the card uses, so an expired layer is already gone. */
function appearanceNpc(chat, msgId, cast, id) {
    return npcAt(chat, msgId, cast, id, i => npcClock(chat, i));
}
/** The game clock at `elapsed` seconds: {day, hour, minute, minutes, elapsed}. */
function clockOf(elapsed) {
    const t = worldTimes.get(activeWorld || defaultWorldId);
    if (!calendarLib || !t) return { day: 0, hour: 8, minute: 0, minutes: 8 * 60, elapsed };
    try {
        const d = calendarLib.dateAt(elapsed, t.start_date, t.calendar);
        return { day: d.day_number, hour: d.hour, minute: d.minute, minutes: d.hour * 60 + d.minute, elapsed };
    } catch { return { day: 0, hour: 8, minute: 0, minutes: 8 * 60, elapsed }; }
}
function npcEnv(chat, loc) {
    const pack = castPack();
    const relocate = chatRelocate(chat);
    const addresses = pack?.places ?? new Set();
    const end = Math.max(0, (chat?.length ?? 1) - 1);
    const exists = a => !!a && addresses.has(a);
    const rawAt = i => (i >= end && loc?.address ? loc.address : (sceneAddressAt(chat, Math.min(Math.max(i, 0), end)) || loc?.address || ''));
    const playerAt = i => { const raw = rawAt(i); const r = resolveSchedulePlace(raw, { exists, relocate }); return r.ok ? r.address : raw; }; // where V is
    return {
        exists, relocate,
        names: a => pack?.labels?.[a] || (loc?.address === a ? (loc.display_name || loc.name || a) : a),
        playerAt,
        personName: id => (id && id === viewpointNow(chat ?? []) ? pcName() : castName(pack?.npcs ?? [], id)), // P1b-2: display names for 'with Hesk' / 'Following Hesk'; V without a card is the persona
        // P1b-2: V's own place is playerAt (the resolved one); anyone else's stamped place is raw.
        actorAt: (i, id) => (id && id === viewpointAt(chat, Math.min(Math.max(i, 0), end)) ? playerAt(i) : positionOf(chat, Math.min(Math.max(i, 0), end), id)?.address || ''),
        clock: i => npcClock(chat, Math.min(Math.max(i, 0), end)),
        timeAt: clockOf,
        pc: pcName(),
        index: pack ? {
            rooms: addresses, subs: pack.subs ?? new Set(), regions: pack.regions ?? new Set(),
            stubs: new Map((pack.elsewhere ?? []).map(s => [s.id, s])),
            nameOf: a => pack.labels?.[a] || a, exists, relocate, privates: pack.privates ?? new Set(),
        } : null,
    };
}
/**
 * R7, the scope a name is resolved in: the player's room and the clock at message `at` (the command's or the reply's,
 * never live now, so a rebuild, re-run or swipe of that message resolves the same way). `from` replaces the player's
 * room (came_along: the room the party just left). levelOf feeds the ladder in resolvePerson; whereOf names the place
 * that set a person's level, for the "Which one?" notice and the Activity note.
 */
function personScope(chat, at, { from = '' } = {}) {
    const env = npcEnv(chat, null);
    const when = Math.max(0, at);
    const here = from || env.playerAt(when);
    const placesOf = p => personPlaces(p, when, env);
    const best = p => {
        const { now, anchors } = placesOf(p);
        return [...now.map(a => [a, placeLevel(here, a)]), ...anchors.map(a => [a, placeLevel(here, a) + 1])].sort((x, y) => x[1] - y[1])[0]?.[0] ?? '';
    };
    return { at: when, here, levelOf: p => scopeLevel(here, placesOf(p)), whereOf: p => { const a = best(p); return a ? env.names(a) : ''; } };
}
/** Where a tied person is: the place that set their level, or "somewhere else" when they have none (as /ws-find says). */
const whoWhere = (scope, p) => `${shownName(p)} (${scope.whereOf(p) || 'somewhere else'})`;
/**
 * "Which one? the guard (Village Square), the guard (Larkspur Green)": shown names only (the name portal). Two entries
 * that still read the same (same label, same place) get the person's handle, as prompts list people (labelOf), so the
 * choices stay distinct and the player can answer with it.
 */
const whichOne = (scope, tie) => {
    const shown = tie.map(p => whoWhere(scope, p));
    return `Which one? ${shown.map((t, i) => (shown.indexOf(t) !== shown.lastIndexOf(t) ? `${t} [${handleOf(tie[i].id)}]` : t)).join(', ')}`;
};
/**
 * resolvePerson in the scope at message `at`. A pick the ladder made at the town level or wider is noted in the Activity
 * log ("'a guard' read as the guard at Village Square, nearest to you"). The note goes on `noteAt`, the message being
 * resolved for (came_along resolves in the previous message's scope but belongs to this reply); `once`, so re-applying
 * the same reply does not add it again. {person, tie, level, biased, scope}.
 */
function resolveAt(chat, at, text, people, { from = '', noteAt = Math.max(0, at) } = {}) {
    const scope = personScope(chat, at, { from });
    const r = resolvePerson(text, people, scope);
    if (r.person && r.biased && r.level >= 2) {
        const w = scope.whereOf(r.person);
        noteCall(noteAt, { kind: 'person match', status: 'ok', once: true, reason: `'${String(text ?? '').trim()}' read as ${shownName(r.person)}${w ? ` at ${w}` : ''}, nearest to you` });
    }
    return { ...r, scope };
}
/**
 * LD-10: the saved person a [lore] target names, through the same lookup [find] uses (resolveAt: handle, id, name, alias or
 * unknownAs, the scope ladder for ties). `text` is the target as typed. People saved in this chat count, here or not.
 * {person, tie, which}: which is the "Which one? ..." notice text when several people match equally.
 */
function lorePersonFor(msg, text) {
    const chat = ctx().chat ?? [];
    const at = Math.max(0, chat.indexOf(msg));
    const folded = [...(framesOf(chat, at, castPack()?.npcs ?? []).at(-1)?.values() ?? [])];
    const r = resolveAt(chat, at, text, folded);
    // `asked` is what the request is stamped with: the words as typed when the feed-time match (npcTiers) reads them as this
    // person, else the name she is shown as (e.g. "landlady" -> "the landlady"), so the request reaches her.
    const asked = r.person && loreAskedNamesPerson(text, r.person) ? String(text ?? '').trim() : r.person ? shownName(r.person) : '';
    // `here`: is she with the player at this message? If not, the request waits for the scene until she turns up (the Activity log says so).
    let here = false;
    if (r.person) {
        try { here = presentAt(chat, at, castPack()?.npcs ?? [], npcEnv(chat, null)).some(p => p.id === r.person.id); } catch { here = false; }
    }
    return { person: r.person, tie: r.tie ?? [], which: r.tie?.length ? whichOne(r.scope, r.tie) : '', asked, here };
}

/**
 * R7: the scope for a came_along item on the reply at `id`: the message before the turn's move (the last one the party
 * spent in the old room) and that room, so the people just left behind (leftBehind: present there then) are at the room
 * level, and someone due in the new room is not.
 */
function alongScopeOf(chat, id) {
    const start = turnStartOf(chat, id);
    const before = Math.max(0, start - 1);
    return [before, { from: sceneAddressAt(chat, before) }];
}
/** Stubs with lore the narrator may ask for: someone is off in them now, or a request this scene already named them. */
function loreChain(loc) {
    const base = [...(loc?.lore_chain ?? [])];
    const pack = castPack();
    const stubs = (pack?.elsewhere ?? []).filter(s => s.lore && !s.shadowed);
    if (!stubs.length) return base;
    const chat = ctx().chat ?? [];
    const want = new Set();
    try {
        const env = npcEnv(chat, loc);
        const end = Math.max(0, chat.length - 1);
        const last = framesOf(chat, end, pack.npcs ?? []).at(-1);
        if (last && chat.length) for (const n of last.values()) {
            const sched = scheduleAt(n, env.clock(end), env);
            if (sched?.near?.kind === 'stub') want.add(sched.near.id);
        }
    } catch { /* no clock yet */ }
    for (const r of loreRequests(chat)) if (r.level === 'elsewhere' && r.address) want.add(r.address);
    for (const s of stubs) if (want.has(s.id)) base.push({ level: 'elsewhere', id: s.id, name: s.name, text: s.lore }); // name-ok: a stub place
    return base;
}
function matchStubLore(place) {
    const key = normName(place);
    if (!key) return null;
    return (castPack()?.elsewhere ?? []).find(s => !s.shadowed && s.lore && (normName(s.name) === key || s.id === key.replace(/ /g, '_') || nameIn(place, s.name))) ?? null; // name-ok: a stub place
}
// P1b-2: stamps whose effect is toward someone carry that cast id (who), never a default: the character the player
// controls at that message (V) is written in here when the caller left it out. npc_create's knownBy likewise.
const WHO_TYPES = new Set(['npc_name', 'npc_rel', 'npc_disposition', 'npc_bond', 'npc_follow', 'npc_along', 'npc_memory']);
function addNpcStamp(msg, stamp) {
    msg.extra = msg.extra ?? {};
    const swipe = swipeOf(msg);
    const row = { ...stamp, v: NPC_STAMP_V, swipe }; // D3: the only writer, so every v2 stamp carries the marker
    const chat = ctx().chat ?? [], at = chat.indexOf(msg), v = viewpointAt(chat, at >= 0 ? at : chat.length - 1);
    if (v && row.id !== v && WHO_TYPES.has(row.type) && !row.who) row.who = v;
    if (v && row.type === 'npc_create' && !row.knownBy) row.knownBy = v;
    if (!row.identity) {
        const owner = row.owner || `o_${Math.random().toString(36).slice(2, 10)}`;
        row.owner = owner;
        row.decisionRev = row.decisionRev ?? 1;
        row.identity = { chat: ctx().chatId ?? ctx().getCurrentChatId?.() ?? '', message: msg.extra?.worldscrawl_mid || '', swipe, domain: row.type, npc: row.id, owner };
        if (!row.identity.message) {
            msg.extra.worldscrawl_mid = msg.extra.worldscrawl_mid || `m_${Date.now().toString(36)}`;
            row.identity.message = msg.extra.worldscrawl_mid;
        }
    }
    msg.extra[NPC_KEY] = [...(Array.isArray(msg.extra[NPC_KEY]) ? msg.extra[NPC_KEY] : []), row];
    return row; // the stored stamp (the fold keys what it did with a disposition by this object)
}
/**
 * The only writer of npc_name stamps. `target` is who (a handle, id, name or unknownAs), `heard` the name said.
 * Model sources (tracker, flag) must pass the portal's rules (judgeLearn: present, not yet known, the real name or an
 * alias, spoken in dialogue or in the player's line); a refusal is noted on the call log. The player's [name] and
 * /ws-name (source bracket) always land, and a rule they skipped is kept on the stamp as `override` for the inspector.
 * {ok, reason, id, name}.
 */
async function learnName(msg, { target, heard = '', source = 'bracket', who = '' } = {}) {
    const c = ctx(), chat = c.chat ?? [];
    const at = Math.max(0, chat.indexOf(msg));
    const cast = castPack()?.npcs ?? [];
    const folded = [...(framesOf(chat, at, cast).at(-1)?.values() ?? [])];
    const people = folded.length ? folded : cast;
    const hit = resolveAt(chat, at, target, people);
    const person = hit.person;
    const player = source === 'bracket';
    if (!person) {
        const reason = hit.tie.length ? whichOne(hit.scope, hit.tie) : `No saved person is called "${String(target ?? '').trim()}".`;
        if (!player) noteCall(at, { kind: 'name learn', status: 'skipped', reason: `${source}: ${reason}` });
        return { ok: false, reason };
    }
    let present = [];
    try { const loc = await currentLocation(); present = presentAt(chat, at, cast, npcEnv(chat, loc)); } catch { present = []; }
    const v = viewpointAt(chat, at);
    const ui = (() => { for (let i = at - 1; i >= 0; i--) if (chat[i]?.is_user) return i; return -1; })();
    const said = msg.is_user ? msg.mes ?? '' : (ui >= 0 ? chat[ui]?.mes ?? '' : '');
    const story = msg.is_user ? '' : msg.mes ?? '';
    const heardText = heard || (player ? person.name : ''); // name-ok: the player's own [name]
    const saidOnly = source === SAID_SOURCE;
    // P2a (§2.4): bracket ([name], /ws-name) and an explicit `who` credit that one learner (default V).
    // Dialogue sources (tracker, flag) credit everyone present (V + present NPCs) who passes judgeLearn.
    const swipe = swipeOf(msg);
    msg.extra = msg.extra ?? {};
    if (player || who || saidOnly) {
        const learner = who || v;
        const j = judgeLearn({ person, learner, v, people, present, heard: heardText, said, story, saidOnly });
        if (!j.ok && !player) {
            noteCall(at, { kind: 'name learn', status: 'skipped', reason: `${source}: ${j.reason}` });
            return { ok: false, reason: j.reason, id: person.id, name: person.name }; // name-ok: result for the inspector
        }
        msg.extra[NPC_KEY] = (msg.extra[NPC_KEY] ?? []).filter(s => !(s?.type === 'npc_name' && s.source === source && (s.swipe ?? 0) === swipe && s.id === person.id && s.who === learner));
        addNpcStamp(msg, { type: 'npc_name', id: person.id, ...(learner ? { who: learner } : {}), source, ...(j.ok ? {} : { override: j.reason }) });
        return { ok: true, reason: j.ok ? j.reason : `player override: ${j.reason}`, id: person.id, name: person.name, learners: learner ? [learner] : [] }; // name-ok: result for the inspector
    }
    const candidates = [...new Set([v, ...present.map(p => p.id)].filter(id => id && id !== person.id))];
    const passed = [];
    let firstFail = null;
    for (const learner of candidates) {
        const j = judgeLearn({ person, learner, v, people, present, heard: heardText, said, story, saidOnly: false });
        if (j.ok) passed.push({ learner, reason: j.reason });
        else if (!firstFail || learner === v) firstFail = j;
    }
    if (!passed.length) {
        const reason = firstFail?.reason ?? `${person.name} is not here`; // name-ok: call log skip reason
        noteCall(at, { kind: 'name learn', status: 'skipped', reason: `${source}: ${reason}` });
        return { ok: false, reason, id: person.id, name: person.name }; // name-ok: result for the inspector
    }
    msg.extra[NPC_KEY] = (msg.extra[NPC_KEY] ?? []).filter(s => !(s?.type === 'npc_name' && s.source === source && (s.swipe ?? 0) === swipe && s.id === person.id));
    for (const { learner } of passed) addNpcStamp(msg, { type: 'npc_name', id: person.id, who: learner, source });
    return { ok: true, reason: passed[0].reason, id: person.id, name: person.name, learners: passed.map(x => x.learner) }; // name-ok: result for the inspector
}
/** The source of a name the player's own line used (learnSaidNames). */
export const SAID_SOURCE = 'player line';
/**
 * After a story reply: when the player's line before reply `id` uses an unknown person's name or alias as the narrator
 * wrote it in an earlier story reply (in dialogue or not), the name is learned (learnName, source SAID_SOURCE: the
 * portal's rules without presence, and only the player's line counts). Everyone counts, here or not (off the map,
 * elsewhere), so a person here no longer waits on the tracker proposing the name item; it runs first, and a tracker
 * name item for the same person is then skipped as "already knows". No model call.
 */
async function learnSaidNames(id) {
    const c = ctx(), chat = c.chat ?? [], msg = chat[id];
    if (!msg || msg.is_user || msg.is_system) return [];
    const ui = (() => { for (let i = id - 1; i >= 0; i--) if (chat[i]?.is_user) return i; return -1; })();
    const said = ui >= 0 ? chat[ui]?.mes ?? '' : '';
    if (!said.trim()) return [];
    const cast = castPack()?.npcs ?? [];
    const folded = [...(framesOf(chat, id, cast).at(-1)?.values() ?? [])];
    const people = folded.length ? folded : cast;
    const story = chat.slice(0, ui).filter(m => m && !m.is_user && !m.is_system && !m.extra?.worldscrawl_notice).map(m => String(m.mes ?? ''));
    const v = viewpointAt(chat, id);
    let present = [];
    try { const loc = await currentLocation(); present = presentAt(chat, id, cast, npcEnv(chat, loc)); } catch { present = []; }
    const out = [];
    // P2a (§2.4, Ast R1 #6): V learns any unknown name used anywhere in V's own line (if narrator wrote it earlier).
    if (v) {
        for (const p of people) {
            if (p.id === v) continue;
            const name = saidNameOf(p, said, story, { viewer: v, people });
            if (name) out.push(await learnName(msg, { target: p.id, heard: name, source: SAID_SOURCE, who: v })); // name-ok: what the player said
        }
    }
    // Others present learn ONLY names spoken inside quoted speech in V's line (when V already knows the name, or narrator wrote it earlier).
    for (const listener of present) {
        if (!listener?.id || listener.id === v || !canHear(listener)) continue; // P6/M6b (#11): listeners who cannot hear do not learn spoken names
        // P2a R1 (Ast): a listener binds a spoken name to a face only for someone who is here.
        for (const p of people) {
            if (p.id === listener.id) continue;
            if (!present.some(q => q.id === p.id)) continue;
            const speakerKnows = !v || knows(p, v, people).known;
            const name = saidNameOf(p, said, speakerKnows ? null : story, { viewer: listener.id, people, quotedOnly: true });
            if (name) out.push(await learnName(msg, { target: p.id, heard: name, source: SAID_SOURCE, who: listener.id })); // name-ok: spoken aloud by V
        }
    }
    return out;
}
/** P4: parse "[name Mara learns Hesk]" / "[name Mara knows Hesk]" / "[name Mara | Hesk]" or plain "[name Hesk]". */
export function parseNameArg(text) {
    const raw = String(text ?? '').trim();
    if (!raw) return { who: '', target: '' };
    const m = raw.match(/^(.+?)\s+(?:learns?|knows?)\s+(.+)$/i) || raw.match(/^(.+?)\s*[|:]\s*(.+)$/);
    return m ? { who: m[1].trim(), target: m[2].trim() } : { who: '', target: raw };
}
/** [name] /ws-name: the player's own name learn (in director mode, must name who learned: "[name Mara learns Hesk]"). */
async function learnNameOn(msg, name) {
    const raw = String(name ?? '').trim();
    msg.extra = msg.extra ?? {};
    msg.extra.worldscrawl_bracket = { verb: 'name', target: raw };
    if (!raw) { msg.extra.worldscrawl_bracket.status = 'rejected'; msg.extra.worldscrawl_bracket.reason = '[name] needs a name.'; return { ok: false, reason: '[name] needs a name.' }; }
    const { who, target } = parseNameArg(raw);
    const chat = ctx().chat ?? [];
    const at = Math.max(0, chat.indexOf(msg));
    const v = viewpointAt(chat, at);
    let learnerId = null;
    if (who) {
        const cast = castPack()?.npcs ?? [];
        const folded = [...(framesOf(chat, at, cast).at(-1)?.values() ?? [])];
        const people = folded.length ? folded : cast;
        const hit = resolveAt(chat, at, who, people);
        if (!hit.person) {
            const reason = hit.tie.length ? whichOne(hit.scope, hit.tie) : `No saved person is called "${who}".`;
            msg.extra.worldscrawl_bracket.status = 'rejected'; msg.extra.worldscrawl_bracket.reason = reason;
            return { ok: false, reason };
        }
        learnerId = hit.person.id;
    } else if (!v) {
        const reason = 'In director mode, say who learned the name, e.g. [name] Mara learns Hesk.';
        msg.extra.worldscrawl_bracket.status = 'rejected'; msg.extra.worldscrawl_bracket.reason = reason;
        return { ok: false, reason };
    }
    const r = await learnName(msg, { target, heard: target, source: 'bracket', ...(learnerId ? { who: learnerId } : {}) });
    if (!r.ok) { msg.extra.worldscrawl_bracket.status = 'rejected'; msg.extra.worldscrawl_bracket.reason = r.reason; return r; }
    msg.extra.worldscrawl_bracket.status = 'ok';
    syncSwipeExtra(msg);
    await ctx().saveChat?.();
    return r;
}
/** /ws-know <name> | unmet|met|named: the player sets what the PC and this person know of each other (the only way back). */
async function setRelOn(msg, arg) {
    const { who, name, state } = parseRelArg(arg);
    if (!name || !state) return { ok: false, reason: 'Say who and how well, e.g. /ws-know Hesk | met or /ws-know Mara knows Hesk | named (unmet, met or named).' };
    const chat = ctx().chat ?? [];
    const id = Math.max(0, chat.indexOf(msg));
    const folded = [...(framesOf(chat, id, castPack()?.npcs ?? []).at(-1)?.values() ?? [])];
    const targetHit = resolveAt(chat, id, name, folded);
    const target = targetHit.person;
    if (!target) return { ok: false, reason: targetHit.tie.length ? whichOne(targetHit.scope, targetHit.tie) : `No saved person is called ${name}.` };
    let subjectId = viewpointAt(chat, id);
    if (who) {
        const subHit = resolveAt(chat, id, who, folded);
        if (!subHit.person) return { ok: false, reason: subHit.tie.length ? whichOne(subHit.scope, subHit.tie) : `No saved person is called ${who}.` };
        subjectId = subHit.person.id;
    }
    if (!subjectId) return { ok: false, reason: 'Pick who you play first, or say who knows whom (e.g. /ws-know Mara knows Hesk | named).' };
    if (subjectId === target.id) return { ok: false, reason: `${target.name} always knows their own name.` };
    addNpcStamp(msg, { type: 'npc_rel', id: subjectId, who: target.id, state });
    syncSwipeExtra(msg);
    await ctx().saveChat?.();
    return { ok: true, name: target.name, who: subjectId, state }; // name-ok: result for the inspector
}
/**
 * [find] / /ws-find (the player), the tracker's found proposal and [ws_flag: found | Name]: judgeFound decides. Already here:
 * a "right here" notice, nothing stamped. A might block whose options include this room: a whole-block appearance stamp
 * (they come here until the block ends; the narrator is told they have just come in). The tracker and flags keep the
 * placeless path (a found room for the entry's where label). Accepted and rejected both stay on the message, so the notice
 * and the activity log can say why.
 */
async function applyFound(msg, names, source, { slash = false } = {}) {
    const list = [...new Set((names ?? []).map(n => String(n ?? '').trim()).filter(Boolean))];
    if (!list.length) return [];
    const c = ctx();
    const chat = c.chat ?? [];
    const at = Math.max(0, chat.indexOf(msg));
    const loc = await currentLocation();
    const env = npcEnv(chat, loc);
    const swipe = swipeOf(msg);
    msg.extra = msg.extra ?? {};
    msg.extra[NPC_KEY] = (msg.extra[NPC_KEY] ?? []).filter(s => !((s?.type === 'npc_found' || s?.type === 'npc_appear') && (s.swipe ?? 0) === swipe && s.source === source));
    // Folded after this source's earlier stamps on this message are gone: a re-run judges from where they were before it.
    const folded = [...(framesOf(chat, at, castPack()?.npcs ?? []).at(-1)?.values() ?? [])];
    const prev = (msg.extra[FOUND_KEY] ?? []).filter(f => (f?.swipe ?? 0) !== swipe || f.source !== source);
    const decisions = [];
    for (const nm of list) {
        const hit = resolveAt(chat, at, nm, folded);
        const n = hit.person;
        if (!n) { decisions.push({ swipe, name: nm, id: '', ok: false, reason: hit.tie.length ? whichOne(hit.scope, hit.tie) : `No saved person is called "${nm}".`, source, where: '', place: '', ...(slash ? { slash: true } : {}) }); continue; }
        const j = judgeFound(n, env.clock(at), env.playerAt(at), env, { at, player: source === 'bracket' });
        decisions.push({ swipe, name: n.name, id: n.id, ok: !!j.ok, ...(j.here ? { here: true } : {}), ...(j.moved ? { moved: true } : {}), reason: j.reason, ...(j.detail ? { detail: j.detail } : {}), source, where: j.where ?? '', place: j.place ?? '', ...(slash ? { slash: true } : {}) }); // name-ok: found card (player-facing)
        // Right here: nothing to stamp. A might block: a whole-block appearance stamp. An off-map entry (tracker, flag): a found room for its where label.
        if (j.here) continue;
        if (j.ok && j.appear) addNpcStamp(msg, { type: 'npc_appear', id: n.id, ...j.appear, source });
        else if (j.ok) addNpcStamp(msg, { type: 'npc_found', id: n.id, where: j.where ?? '', place: j.place, source });
    }
    msg.extra[FOUND_KEY] = [...prev, ...decisions];
    if (source === 'bracket') msg.extra.worldscrawl_bracket = { verb: 'find', target: list.join(', '), status: decisions.every(d => d.ok) ? 'ok' : 'rejected', reason: decisions.map(d => d.reason).join(' ') };
    syncSwipeExtra(msg);
    await c.saveChat?.();
    try { broadcastMapState(); } catch { /* map window may not be open */ }
    return decisions;
}
/**
 * [find] and /ws-find: the player's find through applyFound, classified. {outcome, reason, decision}: 'empty' (no name),
 * 'unknown' (no saved person by that name), 'here' (right here), 'found' (they come here), 'absent' (known, not around).
 * via 'slash': the decision is stamped slash (no reply follows it, so the narrator never gets its not-found line).
 */
async function runFind(msg, target, { via = 'bracket' } = {}) {
    const name = String(target ?? '').trim();
    if (!name) return { outcome: 'empty', reason: '[find] needs a name.' };
    const [d] = await applyFound(msg, [name], 'bracket', { slash: via === 'slash' });
    if (!d) return { outcome: 'empty', reason: '[find] needs a name.' };
    const outcome = !d.id ? 'unknown' : d.here ? 'here' : d.ok ? 'found' : 'absent';
    return { outcome, reason: d.reason, decision: d };
}
/** Shown names of people the player's latest line brought here with [find] (a whole-block appearance stamp) who are in the scene now. */
function foundNow(chat, present) {
    const ui = lastUserIndex(chat);
    if (ui < 0) return [];
    const ids = new Set(stampsOn(chat[ui], swipeOf(chat[ui])).filter(s => s.type === 'npc_appear' && s.whole === true).map(s => s.id));
    return present.filter(p => ids.has(p.id));
}
/**
 * On a move or travel turn that ended here: the saved people in the scene now who were not with the party before the move
 * (followers come along, so they are not new), minus anyone the turn's [find] brought in. One "the landlady (buying for the
 * inn)" line each, for narration.npc_on_arrival. No model call.
 */
function onArrivalLines(chat, loc, present, env, cast, found, viewer = null, people = null) {
    const ui = lastUserIndex(chat);
    const move = ui >= 0 ? chat[ui]?.extra?.[MOVE_KEY] : null;
    if (!move || move.to !== loc.address || !present.length) return [];
    const before = new Set(hoppedOn(chat, ui) ? hopPreMove(chat, ui, cast, env).people.map(p => p.id) : (ui >= 1 ? presentAt(chat, ui - 1, cast, env).map(p => p.id) : []));
    const skip = new Set(found.map(p => p.id));
    return present.filter(p => !before.has(p.id) && !skip.has(p.id)).map(p => `${shownName(p, viewer, people)}${p.activity ? ` (${p.activity})` : ''}`);
}
/**
 * Shown names of saved people the player's latest line looked for with [find] and did not find (any reason; never "right
 * here"), who are not in the scene now: the narrator is told, in-world, that they are not around.
 */
function notFoundNow(chat, cast, present) {
    const ui = lastUserIndex(chat);
    if (ui < 0) return [];
    const swipe = swipeOf(chat[ui]);
    const ids = [...new Set((chat[ui].extra?.[FOUND_KEY] ?? []).filter(d => d && (d.swipe ?? 0) === swipe && d.source === 'bracket' && !d.slash && !d.ok && d.id).map(d => d.id))];
    if (!ids.length) return [];
    const here = new Set(present.map(p => p.id));
    const last = framesOf(chat, ui, cast ?? []).at(-1);
    return ids.filter(id => !here.has(id) && last?.get(id)).map(id => last.get(id));
}
/** "The Drowned Rat" for a room of it (its building's label), a building's own label, or '' (castPack labels). */
function buildingLabel(address) {
    const labels = castPack()?.labels ?? {}, a = String(address ?? '');
    if (!a) return '';
    return labels[a.split('/')[0]] || labels[a] || '';
}
/** A role with its own article or determiner ("a smith", "her brother's keeper"): the identity line says it as written. */
const HAS_ARTICLE = /^(?:the|a|an|his|her|their|its|one|some)\s/i;
/**
 * Who a saved person is, for the line after the not-found line: {role, the} or null. The role is their identity.role (v2),
 * else their unknownAs, then their work place (workPlaceOf: read from the schedule entries, highest importance then entry
 * order; a room or area by its building's label, off-map text as written). No " of X" when it already names that place
 * or already says where (" of "/" at ").
 * `the`: a bare identity.role ("landlady of the Drowned Rat"), drawn with narration.npc_identity_the ("Hesk is the …").
 * null when there is neither or the player does not know the name yet (the not-found line already calls them by the unknownAs).
 */
export function identityRole(p, viewer = null, people = null) {
    const role = String(p?.role ?? '').trim();
    const as = role || String(p?.unknownAs ?? '').trim();
    const the = !!role && !HAS_ARTICLE.test(role);
    if (!as || normName(shownName(p, viewer, people)) !== normName(p.name ?? '')) return null; // name-ok: only compares, the name is not sent
    const work = Npc.workPlaceOf(p.schedule ?? []);
    const place = !work ? '' : work.kind === 'offmap' ? work.value : buildingLabel(work.value);
    const lc = t => t.toLowerCase();
    // No suffix when the role already says where ("landlady of the Drowned Rat"): an authored role is never doubled.
    if (!place || /\s(?:of|at)\s/i.test(as) || lc(as).includes(lc(place).replace(/^the\s+/, '')) || lc(place).includes(lc(as).replace(/^the\s+/, ''))) return { role: as, the };
    return { role: `${as} of ${place.replace(/^The\s/, 'the ')}`, the };
}
/** The not-found line and, when the player knows who they are, one identity line, for each person a [find] turned down. */
function notFoundLines(chat, cast, present, viewer = null, people = null) {
    const out = [];
    for (const p of notFoundNow(chat, cast, present)) {
        const sn = capFirst(shownName(p, viewer, people));
        out.push(P('narration.npc_not_found', { party: partyText(), not_found: sn }));
        const who = identityRole(p, viewer, people);
        if (who) out.push(P(who.the ? 'narration.npc_identity_the' : 'narration.npc_identity', { shown: sn, role: who.role }));
    }
    return out;
}
/** P1b: the controlled character as a folded cast person at the end of the chat, or null (no pick: director stub). */
function protagonistPerson(chat, viewer = viewpointAt(chat, chat.length - 1), people = peopleNow()) {
    if (!viewer) return null;
    return previewPerson(new Map(people.map(p => [p.id, p])), viewer);
}
/** P1b: the protagonist block for the narrator, or ''. present: the people here (their relations to them are listed). */
function protagonistNow(chat, present, viewer = viewpointAt(chat, chat.length - 1), people = peopleNow()) {
    const p = protagonistPerson(chat, viewer, people);
    return p ? protagonistEntry(p, { present, people }) : '';
}
/** P2b: one-time narrator note on the turn the player hopped to another character, or ''. */
export function hopNoteNow(chat, viewer = viewpointAt(chat, (chat?.length ?? 1) - 1), people = peopleNow()) {
    const h = hopAt(chat, lastUserIndex(chat));
    if (!h || !h.to) return '';
    const cast = castPack()?.npcs ?? [];
    const pcName = castRecName(cast, h.to) || castName(cast, h.to);
    const fromPerson = h.from ? (people ?? []).find(p => p.id === h.from) : null;
    const fromName = h.from ? (fromPerson ? shownName(fromPerson, viewer, people) : castName(cast, h.from)) : 'director mode';
    return P('narration.hop_note', { pc: pcName, from: fromName });
}
/** P2b: where `id` stands right before a hop at message `index` (their due NPC room, else earlier stamped position, else fallback). */
export function hopTargetPlace(chat, index, id, fallback = '') {
    if (!Array.isArray(chat) || !id) return fallback || '';
    const at = Math.max(0, Math.min(index, chat.length - 1));
    const pack = castPack();
    if (pack?.npcs?.length && calendarLib && chat.length) {
        try {
            const frame = framesOf(chat, at, pack.npcs).at(-1);
            const n = frame?.get(id);
            if (n) {
                const why = npcWhy(n, at, npcEnv(chat, null));
                if (why?.place) return why.place;
            }
        } catch { /* fall through to stamped position */ }
    }
    return positionOf(chat, at, id)?.address || fallback || '';
}
// The gated name lines this pass put in the facts block, as rendered: the one place a real name may be (the leak check skips them).
let gateLines = [];
/** People-here text for the narrator. Empty when nobody saved is in the scene, so turns without them stay as they were. */
function npcPromptBits(loc) {
    gateLines = [];
    const pack = castPack();
    const chat = ctx().chat ?? [];
    if (!pack?.npcs?.length || !chat.length || !calendarLib) return {};
    try {
        const v = viewpointAt(chat, chat.length - 1);
        const viewer = v || false; // P4: explicit false for Director mode (real names throughout, no identity lines)
        const director = !v ? P('narration.director') : '';
        const people = peopleNow();
        const env = npcEnv(chat, loc);
        const present = presentAt(chat, chat.length - 1, pack.npcs, env);
        const protagonist = protagonistNow(chat, present, v, people); // P1b: the character the player controls, never under People here
        const hopNote = hopNoteNow(chat, v, people); // P2b: one-time note on a hop turn
        const lore = fedLore(loc).map(c => c.text).join('\n'); // absence lines only for {{npc:id}} in lore being fed
        let elsewhere = false;
        const absent = absentAt(chat, chat.length - 1, pack.npcs, env, { lore, present, onOffmap: () => { elsewhere = true; } });
        // After the player's message (applyFacts' reminder slot), not in the people-here block: who is already there on
        // arrival, who the [find] brought in, who came and went, who was not found.
        const comings = comingsAndGoings(chat, chat.length - 1, pack.npcs, env);
        const foundPeople = foundNow(chat, present);
        const arrived = onArrivalLines(chat, loc, present, env, pack.npcs, foundPeople, viewer, people);
        const after = {
            onArrival: arrived.length ? [P('narration.npc_on_arrival', { where: arrival(loc, chat[lastUserIndex(chat)]?.extra?.[MOVE_KEY]).where, party: partyText(), lines: arrived.join('; ') })] : [],
            found: foundPeople.length ? [P('narration.npc_found', { found: foundPeople.map(p => capFirst(shownName(p, viewer, people))).join(', ') })] : [],
            comings: comings.length ? [P('narration.npc_comings', { lines: comings.join('\n') })] : [],
            notFound: notFoundLines(chat, pack.npcs, present, viewer, people),
        };
        if (!present.length && !absent.length) return { after, protagonist, hopNote, director };
        if (elsewhere) absent.push(P('narration.offmap_found'));
        if (!present.length) return { npcs_present: `(none)\n${absent.join('\n')}`, npc_focus: '', after, protagonist, hopNote, director };
        const ui = lastUserIndex(chat);
        const stored = ui >= 0 ? chat[ui]?.extra?.[FOCUS_KEY] : null;
        const said = ui >= 0 ? chat[ui]?.mes ?? '' : '';
        const focus = stored && stored.depth ? stored : focusRules(said, present);
        const asked = askedLoreNames(chat, chat.length - 1, i => env.playerAt(i));
        const gate = p => { const sn = shownName(p, viewer, people); gateLines.push(P('narration.name_gate', { shown: sn, name: p.name })); return P('narration.name_gate', { shown: sn, name: `{{npc!:${p.id}}}` }); }; // name-ok: the gated line itself
        const alongDue = p => P('narration.npc_along_due', { name: capFirst(shownName(p, viewer, people)), party: partyText(), where: p.alongDue.where, activity: p.alongDue.activity });
        const tiers = npcTiers(present, focus, { chat, index: chat.length - 1, said, asked, people, viewer });
        const sl = npcSlices(present, focus, { tiers, pc: env.pc, gate, lines: { alongDue, said }, people, viewer });
        // P3a (N5, §4.3): one identity line per masked person + grouped knowledge notes in Who knows what; identity lines join gateLines.
        const knowledge = knowledgeBlock({
            present, protagonist: protagonistPerson(chat, v, people), viewer, people, tiers, focus, gateLines,
            onDrop: line => noteCall(undefined, { kind: 'knowledge', status: 'skipped', reason: `knowledge note dropped (cap 8): ${line}` }),
        });
        return { ...sl, ...(absent.length ? { npcs_present: `${sl.npcs_present}\n${absent.join('\n')}` } : {}), after, protagonist, hopNote, director, knowledge };
    } catch (e) { console.warn('[WorldScrawl] npcs', e.message); return {}; }
}
const DRAMATIC_RE = /\b(attacks?|stab(?:s|bed)?|rescues?|sav(?:e|es|ed)|kills?)\b/i;
// R8: each attitude's meaning is a prompt entry (npc.disposition_option.<key>); the keys are the game's own.
const DISPO_KEYS = ['indifferent', 'unfriendly', 'friendly', 'helpful', 'hostile'];
const dispoOpts = () => DISPO_KEYS.map(key => ({ key, label: P(`npc.disposition_option.${key}`) }));
async function askDisposition(person, said) {
    await ensurePrompts();
    const opts = dispoOpts();
    const prompt = P('npc.disposition', { name: shownName(person), line: maskForModel(person.gist), party: partyText(), said: String(said ?? '').slice(0, 800), options: optionLines(opts) });
    const hit = await askValid('disposition', prompt, pickKey(opts));
    return hit?.key ?? 'indifferent';
}
async function askWho(loc, said, present) {
    await ensurePrompts();
    const opts = [...present.map(p => ({ key: handleOf(p.id), label: shownName(p) })), { key: 'nobody', label: P('npc.who_nobody') }];
    const v = viewpointNow(ctx().chat ?? []);
    const prompt = v
        ? P('npc.who', { pc: castRecName(castPack()?.npcs ?? [], v) || P('npc.who_no_pc'), place: displayName(loc), said: String(said ?? '').slice(0, 800), options: optionLines(opts) })
        : P('npc.who_director', { place: displayName(loc), said: String(said ?? '').slice(0, 800), options: optionLines(opts) });
    const hit = await askValid('who', prompt, pickKey(opts));
    return hit?.key && hit.key !== 'nobody' ? present.find(p => handleOf(p.id) === hit.key)?.id ?? null : null;
}
/**
 * Before the narrator speaks: appearance stamps (someone whose might block, or this segment of a wandering one, puts them in
 * the player's room turns up), a first attitude, and who is in focus. One pick-one, one retry, then indifferent.
 */
async function prepareNpcs(userMsg) {
    const pack = castPack();
    const chat = ctx().chat ?? [];
    if (!pack?.npcs?.length || !userMsg || !chat.length) return;
    if (userMsg.extra?.worldscrawl_npc_ready) return;
    userMsg.extra = userMsg.extra ?? {};
    userMsg.extra.worldscrawl_npc_ready = true;
    await loadCalendar();
    const loc = await currentLocation().catch(() => null);
    if (!loc || !calendarLib) {
        // No player location: still refresh appearance the cast viewer is showing. Sighting and disposition need a room.
        await ensureAppearanceRebuilds(chat.lastIndexOf(userMsg)).catch(e => console.warn('[WorldScrawl] appearance rebuild', e));
        return;
    }
    const index = chat.lastIndexOf(userMsg); // the turn's expiry notice may already follow it
    try {
        const env = npcEnv(chat, loc);
        const clock = env.clock(index);
        const here = env.playerAt(index);
        const frame = framesOf(chat, index, pack.npcs);
        const now = frame[frame.length - 1];
        const said = userMsg.mes ?? '';
        if (now) for (const n of now.values()) {
            const sched = scheduleAt(n, clock, env);
            if (sched?.kind !== 'might' || !sched.address || sched.address !== here) continue;
            const wandering = !!sched.entry.wandering;
            if (appearanceFor(n, sched)) continue; // already stamped (a turn-up for this segment, or a [find] for the whole block)
            addNpcStamp(userMsg, { type: 'npc_appear', id: n.id, place: here, blockStart: sched.blockStart, ...(wandering ? { segStart: sched.segStart } : {}) });
        }
        // M3b slice 3: whoever is away from the player on a new day or a new schedule entry is back in their base outfit.
        for (const x of redressDue(chat, index, pack.npcs, env)) addNpcStamp(userMsg, { type: 'npc_redress', id: x.id, why: x.why });
        let present = presentAt(chat, index, pack.npcs, env);
        const vAt = viewpointAt(chat, index);
        if (vAt) { // P4 (§3): no first-meeting attitude question in director mode
            for (const p of present) {
                if (attitudeOf(p, vAt).value !== 'unknown') continue;
                const value = await askDisposition(p, said);
                addNpcStamp(userMsg, { type: 'npc_disposition', id: p.id, who: vAt, value, reason: value === 'indifferent' ? 'No strong impression.' : '', ...(DRAMATIC_RE.test(said) ? { dramatic: true } : {}) });
            }
        }
        present = presentAt(chat, index, pack.npcs, env);
        const rules = focusRules(said, present);
        let focus = rules;
        if (rules.ambiguous && present.length) {
            const id = await askWho(loc, said, present);
            focus = { id, depth: id ? (rules.depth === 'deep' ? 'deep' : 'focused') : 'present', ambiguous: false };
        }
        userMsg.extra[FOCUS_KEY] = { id: focus.id ?? null, depth: focus.depth ?? 'present', swipe: swipeOf(userMsg) };
    } catch (e) { console.warn('[WorldScrawl] npc turn', e?.message || e); }
    // Same pending-only refresh as the no-location path. A resolved person is not asked.
    await ensureAppearanceRebuilds(index).catch(e => console.warn('[WorldScrawl] appearance rebuild', e));
}
function knownNpcNames(chat) {
    const pack = castPack();
    const names = [...(pack?.names ?? []), ...(pack?.npcs ?? []).flatMap(n => [n.name, n.id])]; // name-ok: inbound match
    const frames = framesOf(chat, chat.length - 1, pack?.npcs ?? []);
    const end = frames[frames.length - 1];
    if (end) for (const n of end.values()) names.push(n.name, n.id); // name-ok: inbound match
    return names;
}
async function offerRemember(msg, name) {
    const chat = ctx().chat ?? [];
    let who = String(name ?? '').trim();
    if (!who) who = flaggedInScene(chat, chat.length - 1)[0]?.name ?? ''; // bare [remember]: the most recently flagged unsaved person
    if (!who) { toastr.info('WorldScrawl: say who to remember, e.g. /ws-npc Maren'); return { ok: false, reason: 'Say who to remember, e.g. [remember] Maren (nobody was flagged to remember).' }; }
    const known = knownNpcNames(chat);
    if (known.some(n => normName(n) === normName(who) || nameIn(who, n))) { toastr.info(`WorldScrawl: ${who} is already remembered.`); return { ok: false, reason: `${who} is already remembered.` }; }
    msg.extra = msg.extra ?? {};
    msg.extra[REMEMBER_KEY] = { swipe: swipeOf(msg), name: who, status: 'review', nid: newNoticeId('remember') };
    await ctx().saveChat?.();
    renderPatchCards();
    return { ok: true, name: who };
}
/** Approve on the Remember card. `edited` = {card}: the card exactly as the player typed it (Approve edited). */
async function keepRemember(id, edited = null) {
    const c = ctx(), msg = c.chat?.[id], card = msg?.extra?.[REMEMBER_KEY];
    if (!card || card.status !== 'review') return;
    const nid = noticeIdOf(card, 'remember');
    return once(nid, async () => {
        if (!markDecided(msg, nid, edited ? 'adjust' : 'approve', { swipe: swipeOf(msg), text: `remember ${edited?.card?.name || card.name}` })) return; // decided once: a second Approve is a no-op
        try { await keepRememberNow(c, msg, card, id, edited); } catch (e) { unmarkDecided(msg, nid); renderPatchCards(); throw e; }
    });
}
/**
 * The Remember card's editor values over a parsed card: `changed` keys take the typed text, the rest stay. Made-up (⚠)
 * marks go only from the fields the player changed. {got} or {error}.
 */
/**
 * P3b (§2.6): run storeCheck over Remember's stored text fields (role, gist, facts, memory, wants, attitude reason).
 * Resolves optional [h] handles when resolveHandles is true (model output); never rewrites bare labels or unknownAs.
 * Flagged paths are added to got.unconfirmed (⚠), and warnings are returned for Activity logging.
 */
function checkRememberCard(got, people = [], { resolveHandles = true } = {}) {
    if (!got) return { got, warnings: [] };
    const warnings = [];
    const flaggedPaths = [];
    const run = (val, path) => {
        if (!val || typeof val !== 'string') return val;
        const r = storeCheck(val, people, { resolveHandles });
        if (r.flagged) {
            flaggedPaths.push(path);
            for (const w of r.warnings) warnings.push({ path, message: w.message });
        }
        return resolveHandles ? r.text : val;
    };
    const out = {
        ...got,
        role: run(got.role, 'identity.role'),
        gist: run(got.gist, 'identity.gist'),
        wants: run(got.wants, 'personality.wants'),
        facts: (got.facts ?? []).map((f, i) => run(f, `facts[${i}]`)),
        memory: (got.memory ?? []).map((m, i) => run(m, `memory[${i}]`)),
        ...(got.disposition ? { disposition: { ...got.disposition, reason: run(got.disposition.reason, 'attitude') } } : {}),
    };
    if (flaggedPaths.length) out.unconfirmed = [...new Set([...(out.unconfirmed ?? []), ...flaggedPaths])];
    return { got: out, warnings };
}
/**
 * P3b R1 (§2.6): a fact or memory edited on its card (personNote save / approve) is checked again like a newly written one:
 * storeCheck refreshes storeWarn (cleared when the text is clean, updated when still flagged, logged only when the warning
 * changes), and an npc_memory is re-marked with [id|disguised] from the folded sees/inView state at its message.
 */
export function recheckStoredNote(msg, s) {
    const chat = ctx()?.chat ?? [], at = chat.indexOf(msg);
    if (at < 0 || !s) return;
    const key = s.type === 'npc_fact' ? 'text' : s.type === 'npc_memory' ? 'note' : null;
    if (!key) return;
    const folded = foldedCastNow(chat, at);
    const person = npcAt(chat, at, castPack()?.npcs ?? [], s.id);
    const chk = storeCheck(s[key], folded, { resolveHandles: false });
    const storeWarn = chk.flagged ? chk.warnings.map(w => w.message) : null;
    const before = s.storeWarn ?? null;
    if (storeWarn && JSON.stringify(storeWarn) !== JSON.stringify(before)) noteCall(at, { kind: 'store check', status: 'warn', reason: `⚠ ${person?.name || s.id} ${s.type === 'npc_memory' ? 'memory' : (s.field || 'fact')}: ${storeWarn.join(' ')}` });
    if (s.type === 'npc_memory' && s.note) s.note = markDisguisedMemory(s.note, person ?? { id: s.id, relations: {} }, folded);
    if (storeWarn) s.storeWarn = storeWarn; else delete s.storeWarn;
}
function foldedCastNow(chat = ctx()?.chat ?? [], at = Math.max(0, (chat?.length ?? 1) - 1)) {
    const pack = castPack();
    if (!pack?.npcs?.length) return [];
    try { return [...(framesOf(chat, Math.min(at, Math.max(0, chat.length - 1)), pack.npcs).at(-1)?.values() ?? [])]; } catch { return pack.npcs.filter(x => x?.ok); }
}
function rememberWith(got, values = {}, changed = [], { people = null } = {}) {
    const keys = changed.filter(k => k !== '_intent' && C.REMEMBER_FIELDS.some(([f]) => f === k));
    const v = { ...C.rememberValues(got), ...Object.fromEntries(keys.map(k => [k, String(values[k] ?? '')])) };
    let disposition = got.disposition ?? null;
    if (keys.includes('starts')) {
        const m = /^\s*([A-Za-z]+)\s*(?:[—:\-–]\s*([\s\S]*))?$/.exec(v.starts);
        const value = m ? Npc.matchEnum(m[1], Npc.DISPOSITIONS) : null;
        if (v.starts.trim() && !value) return { error: `Starts: one of ${Npc.DISPOSITIONS.join(', ')}, then an optional reason.` };
        disposition = value ? { value, reason: String(m[2] ?? '').trim() } : null;
    }
    const lines = t => String(t ?? '').split('\n').map(x => x.trim()).filter(Boolean);
    const features = Object.fromEntries(lines(v.features).map(l => { const m = /^([^:]{1,40}):\s*(.+)$/.exec(l); return m ? [m[1].trim(), m[2].trim()] : null; }).filter(Boolean));
    const out = readRememberAnswer({ name: v.name, unknownAs: got.unknownAs ?? '', pronouns: v.pronouns, kind: got.kind ?? '', identity: { role: v.role, gist: v.gist },
        appearance: { gist: v.looks, features, notes: v.body }, outfit: { note: v.outfit }, personality: { manner: v.manner, speech: v.speech, says: v.says, wants: v.wants },
        facts: lines(v.facts), memory: lines(v.memory), unconfirmed: C.inventedAfter(got, keys), attitude: disposition });
    if (!out) return { error: 'A remembered person needs a name and a gist (Who).' };
    if (!disposition) delete out.disposition;
    // P3b (§2.6): Approve edited keeps user text exactly; backup check runs as ⚠ only (no handle rewrite, no label rewrite).
    const checked = checkRememberCard(out, people ?? foldedCastNow(), { resolveHandles: false });
    return { got: checked.got, ...(checked.warnings.length ? { storeWarnings: checked.warnings } : {}) };
}
/** Each Remember card box as the v2 path the model's JSON answer uses (Rewrite with this names what the player typed). */
const REMEMBER_PATHS = { name: 'name', pronouns: 'pronouns', role: 'identity.role', gist: 'identity.gist', looks: 'appearance.gist', features: 'appearance.features', body: 'appearance.notes',
    outfit: 'outfit.note', manner: 'personality.manner', speech: 'personality.speech', says: 'personality.says', wants: 'personality.wants', starts: 'attitude', facts: 'facts', memory: 'memory' };
// R6 F3: a full card, up to 8 memories and the made-up list fit; a cut-off answer is not JSON and counts as a failed try.
const REMEMBER_LENGTH = 1200;
/** The remember model call for `name` at message `id`: a parsed card, or null after two unusable answers. */
/** The story since `name` showed up, up to message `id` (the Remember read-back excerpt, at most 6000 characters). */
function rememberStory(chat, id, name) {
    const back = readBack(chat.slice(0, id + 1).filter(m => !m.is_system).map((m, i) => ({ text: m.mes ?? '', index: i })), name);
    return back.messages.map(m => m.text).join('\n').slice(0, 6000);
}
/**
 * R8: why one Remember try gave no card, for its Activity note: the call timed out or failed, the reply was empty, cut off
 * (its JSON never closed: the length budget ran out), not JSON at all (a refusal or plain text; its start is quoted), or
 * JSON without a name and a line.
 */
export function rememberFailure(raw, err = null) {
    if (err) {
        if (err.code === 'timeout') return `the model didn't answer within ${timeoutText(err.ms ?? callTimeoutMs())} (timed out)`;
        if (err.code === 'cancelled') return 'you cancelled the request';
        return `the call failed (${String(err?.message ?? err).trim() || 'unknown error'})`;
    }
    const t = String(raw ?? '').replace(/```(?:json)?/gi, '').trim();
    if (!t) return 'empty answer';
    const start = t.indexOf('{');
    if (start < 0) return `not JSON ("${t.replace(/\s+/g, ' ').slice(0, 40)}")`;
    if (parseJsonAnswer(t) == null) {
        let depth = 0, inStr = false, esc = false;
        for (const ch of t.slice(start)) { if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; } if (ch === '"') inStr = true; else if (ch === '{') depth++; else if (ch === '}') depth--; }
        return depth > 0 ? 'cut off (the reply stopped before its JSON closed)' : 'unreadable JSON';
    }
    return 'no name or no identity.gist in the JSON';
}
const rememberKey = nid => `remember:${nid}`;
/**
 * The remember call for `name` at message `id`: the parsed card, or null. `out` says why it failed: {reason, timedOut,
 * cancelled}. A timeout or a cancel ends it at once (no second try: a model too slow for one try is too slow for the
 * next, which would also only queue behind the first); an answer that was unusable gets one more try. `noTimeout` waits
 * with no timer, and the call can be cancelled (cancelRemember).
 */
async function askRemember(id, name, { prefetch = false, hint = '', keep = null, noTimeout = false, out = {} } = {}) {
    const kind = prefetch ? 'remember (prefetch)' : 'remember';
    try { return await askRememberTry(id, name, { kind, hint, keep, noTimeout, out }); } catch (e) {
        // Anything thrown before the model was asked (prompts, story, prompt text): a visible failure, never a silent one.
        console.warn('[WorldScrawl] remember', e);
        out.reason = `error: ${e?.message || e}`;
        noteCall(id, { kind, status: 'failed', reason: out.reason });
        return null;
    }
}
async function askRememberTry(id, name, { kind, hint, keep, noTimeout, out }) {
    const chat = ctx().chat ?? [];
    const [, loc] = await Promise.all([ensurePrompts(), currentLocation().catch(() => null)]);
    const story = rememberStory(chat, id, name);
    const kept = Object.entries(keep ?? {}).filter(([, v]) => String(v ?? '').trim()).map(([k, v]) => `- ${REMEMBER_PATHS[k] ?? k}: ${String(v).trim()}`); // the model reads the v2 paths of its own JSON answer (the card labels are for the player)
    const again = hint || kept.length ? `\n\n${P('npc.remember_again', { hint: hint || '(none)', kept: kept.join('\n') || '(none)' })}` : '';
    const prompt = P('npc.remember', { name, place: loc ? displayName(loc) : 'here', story: story || '(nothing was said yet)' }) + again;
    const nid = chat[id]?.extra?.[REMEMBER_KEY]?.nid;
    let got = null;
    for (let t = 0; t < 2 && !got; t++) {
        let raw = null, cause = '';
        const vRem = viewpointAt(chat, id);
        const remSys = vRem ? P('npc.remember_system', { reply: baseReply('json'), pc: pcName(), fact_rules: P('npc.fact_rules'), memory_rules: P('npc.memory_rules'), garments: garmentList() }) : P('npc.remember_system_director', { reply: baseReply('json'), fact_rules: P('npc.fact_rules'), memory_rules: P('npc.memory_rules'), garments: garmentList() });
        try { raw = await gen(kind, { prompt, systemPrompt: remSys, responseLength: REMEMBER_LENGTH }, { at: id, shown: 'card', retry: t > 0, timeout: noTimeout ? 0 : callTimeoutMs(), cancelKey: nid ? rememberKey(nid) : null }); } catch (e) {
            cause = rememberFailure(null, e);
            if (e?.code === 'timeout' || e?.code === 'cancelled') {
                markLast(id, kind, 'failed', `no usable person: ${cause}`);
                Object.assign(out, { reason: cause, timedOut: e.code === 'timeout', cancelled: e.code === 'cancelled' });
                return null;
            }
        }
        if (!cause) { try { got = readRememberAnswer(parseJsonAnswer(raw)); } catch { got = null; } if (!got) cause = rememberFailure(raw); }
        if (got?.droppedWearing?.length) noteCall(id, { kind: 'npc_outfit', status: 'skipped', reason: `Remember: not garments in this world's catalog, dropped: ${got.droppedWearing.map(n => `"${n}"`).join(', ')}` });
        if (!got) {
            const began = String(raw ?? '').replace(/```(?:json)?/gi, '').replace(/\s+/g, ' ').trim().slice(0, 80);
            markLast(id, kind, 'failed', `no usable person: ${cause}${began && !/^not JSON/.test(cause) ? ` — answer began "${began}"` : ''}`); // R8: the Activity note says why
            out.reason = cause;
        }
    }
    if (got) {
        out.reason = '';
        // P3b (§2.6): run storeCheck over Remember's parsed fields; flagged paths go into unconfirmed (⚠) and Activity log.
        const checked = checkRememberCard(got, foldedCastNow(chat, id), { resolveHandles: true });
        got = checked.got;
        if (checked.warnings.length) noteCall(id, { kind: 'store check', status: 'warn', reason: `⚠ Remember ${got.name}: ${checked.warnings.map(w => w.message).join(' ')}` });
    }
    if (got && keep) got = rememberWith(got, keep, Object.keys(keep)).got ?? got; // what the player typed stays exactly
    return got;
}
/** Cancel the Remember call running for this card (a Retry with no timeout run). */
function cancelRemember(id) {
    const card = ctx().chat?.[id]?.extra?.[REMEMBER_KEY];
    return card?.nid ? cancelCall(rememberKey(card.nid)) : Promise.resolve(false);
}
// Prefetch: the remember call starts when the card first shows (once per card id). The answer is cached on the card
// (msg.extra, per swipe) so a redraw never calls again; Approve uses it, or awaits the call still in flight.
const rememberFlights = new Map(); // card nid -> promise of the parsed card (or null)
function prefetchRemember(id, ask = {}) {
    const msg = ctx().chat?.[id], card = msg?.extra?.[REMEMBER_KEY];
    if (!card || card.status !== 'review') return null;
    card.nid = card.nid || newNoticeId('remember');
    if (card.proposal?.name === card.name && card.proposal.got) return Promise.resolve(card.proposal.got);
    if (rememberFlights.has(card.nid)) return rememberFlights.get(card.nid);
    if (card.proposal?.failed && card.proposal.name === card.name) return null; // failed: wait for the retry button
    const name = card.name, gen = card.gen ?? 0, out = {};
    if (ask.noTimeout) card.noTimeout = true; // the card shows Cancel while this one runs
    const p = askRemember(id, name, { prefetch: true, ...ask, out }).catch(e => { console.warn('[WorldScrawl] remember', e); out.reason ||= `error: ${e?.message || e}`; return null; }).then(got => {
        if ((card.gen ?? 0) !== gen) return got; // a newer retry replaced this call
        delete card.noTimeout;
        card.proposal = got ? { name, got } : { name, failed: true, reason: out.reason || 'no usable answer', ...(out.timedOut ? { timedOut: true } : {}), ...(out.cancelled ? { cancelled: true } : {}) };
        syncSwipeExtra(msg);
        ctx().saveChat?.();
        renderPatchCards();
        if (got) prefetchSchedule(id); // the daily pattern question, once the card is ready (it reads the card's line and looks)
        return got;
    }).finally(() => { if (rememberFlights.get(card.nid) === p) rememberFlights.delete(card.nid); });
    rememberFlights.set(card.nid, p);
    return p;
}
/**
 * The card's retry (and Rewrite with this: a Change note, and the fields the player typed, which stay exactly). `noTimeout`
 * is the "Retry with no timeout" button: the call waits with no timer until the player cancels it. Returns at once with the
 * call running (the card redraws to Preparing…, with Cancel; the promise is that call's answer, which the button does not wait for): a second click while one runs asks nothing again.
 */
function retryRemember(id, { hint = '', keep = null, noTimeout = false } = {}) {
    const card = ctx().chat?.[id]?.extra?.[REMEMBER_KEY];
    if (!card || card.status !== 'review') return null;
    if (card.nid && rememberFlights.has(card.nid)) return null; // already asking: never a second call
    if (String(keep?.name ?? '').trim()) card.name = String(keep.name).trim();
    delete card.proposal;
    card.gen = (card.gen ?? 0) + 1;
    const p = prefetchRemember(id, { hint, keep: keep && Object.keys(keep).length ? keep : null, noTimeout });
    renderPatchCards();
    return p;
}
async function keepRememberNow(c, msg, card, id, edited) {
    const chat = c.chat ?? [];
    const name = card.name;
    let got = edited?.card ?? null;
    const failure = {};
    if (!got) {
        if (card.proposal?.name === name && card.proposal.got) got = card.proposal.got; // prefetched: instant
        else if (rememberFlights.has(card.nid)) got = await rememberFlights.get(card.nid); // in flight: never a second call
        else got = await askRemember(id, name, { out: failure }); // nothing asked yet (the card was never drawn)
    }
    // R6 F3: no usable answer (cut off, not JSON, empty, or a model error): nothing is saved. The card shows the failure
    // ("Could not prepare the card." with Check again) and the Approve is undone, never a stand-in person.
    if (!got) {
        if (!(card.proposal?.failed && card.proposal.name === name)) card.proposal = { name, failed: true, reason: failure.reason || 'no usable answer', ...(failure.timedOut ? { timedOut: true } : {}) };
        unmarkDecided(msg, noticeIdOf(card, 'remember'));
        syncSwipeExtra(msg);
        renderPatchCards();
        toastr.warning(`WorldScrawl: could not prepare ${name}'s card, so nothing was saved. Use the retry button on the card.`);
        await c.saveChat?.();
        return;
    }
    // A schedule (passing through the room they were met in) and a stay there, so approving never makes them vanish.
    // The room is the player's room at the card's message on this chat's live map: a room made in play counts.
    // The schedule is the daily pattern the card picked (or the player typed: Approve edited), expanded by the engine;
    // passing through when the question failed. Approve waits for the question in flight and never asks a second time;
    // it is settled before anything is written, so the person, their attitude and their schedule land together.
    const at = Math.max(0, chat.indexOf(msg));
    let room = '';
    try { room = npcEnv(chat, await currentLocation().catch(() => null)).playerAt(at) || ''; } catch { room = ''; }
    let pick = null, minutes = 0;
    if (room) {
        minutes = npcClock(chat, at).minutes ?? 0;
        let sched = edited?.schedule ? { status: 'ok', pick: edited.schedule } : card.schedule?.status ? card.schedule : null;
        if (!sched && scheduleFlight(card)) sched = await scheduleFlight(card);
        if (!sched) sched = await askSchedule(at, { name: got.name, got }).catch(() => null);
        pick = sched?.status === 'ok' && sched.pick ? sched.pick : { pattern: 'passing through', job: null, job_activity: null, home: null, favorites: [] };
    }
    const taken = new Set(knownNpcNames(chat));
    const newId = freeId(got.name, taken);
    addNpcStamp(msg, { type: 'npc_create', id: newId, record: rememberRecord(got) });
    const vKeep = viewpointAt(chat, at);
    if (vKeep) { // P4 (N7): in director mode, Remember leaves the starting attitude unknown
        if (got.disposition) addNpcStamp(msg, { type: 'npc_disposition', id: newId, who: vKeep, value: got.disposition.value, reason: got.disposition.reason ?? '', dramatic: true });
        // No attitude in the answer: the first-meeting rule (unknown becomes indifferent, "just met"), so the next reply does
        // not ask a first-attitude question for someone the player has already met.
        else addNpcStamp(msg, { type: 'npc_disposition', id: newId, who: vKeep, value: 'indifferent', reason: 'just met' });
    }
    if (edited?.storeWarnings?.length) noteCall(at, { kind: 'store check', status: 'warn', reason: `⚠ Remember ${got.name}: ${edited.storeWarnings.map(w => w.message).join(' ')}` });
    // What they already remember from the story: the same npc_memory note the tracker writes (editable and deletable as one).
    // P3b (§2.6): apply [id|disguised] marker deterministically from folded sees/inView state at this message.
    const foldedAt = foldedCastNow(chat, at);
    const holderStub = { id: newId, relations: {} };
    for (const rawNote of (got.memory ?? []).slice(0, Npc.MEMORY_CAP)) {
        const note = markDisguisedMemory(rawNote, holderStub, foldedAt);
        addNpcStamp(msg, { type: 'npc_memory', id: newId, note });
    }
    if (pick) {
        // The pick is a generation input only (t508u): the kept stamp holds the full entries and `met`, never the pick.
        addNpcStamp(msg, { type: 'npc_schedule', id: newId, schedule: Npc.expandPattern(pick, { room, minutes }), met: { room, minutes } });
        addNpcStamp(msg, { type: 'npc_stay', id: newId, place: room });
    } else noteCall(at, { kind: 'schedule', status: 'skipped', reason: `no room for ${got.name}, so no schedule or stay was written` });
    card.status = 'kept'; card.name = got.name;
    const d = decisionOf(msg, card.nid); if (d) d.text = `remembered ${got.name}`;
    syncSwipeExtra(msg);
    renderPatchCards(); // show the result at once; saving and the prompt refresh follow
    toastr.success(`WorldScrawl: ${got.name} remembered. Delete this message to undo it.`);
    await c.saveChat?.();
    await applyFacts();
    renderPatchCards();
    broadcastMapState(); // the Cast pane and the map window list the new person without a refresh
}
async function discardRemember(id) {
    const c = ctx(), msg = c.chat?.[id], card = msg?.extra?.[REMEMBER_KEY];
    if (!card || card.status !== 'review') return;
    if (!markDecided(msg, noticeIdOf(card, 'remember'), 'discard', { swipe: swipeOf(msg), text: `not remembering ${card.name} this scene` })) return;
    addNpcStamp(msg, { type: 'npc_decline', name: card.name });
    card.status = 'declined';
    syncSwipeExtra(msg);
    await c.saveChat?.();
    renderPatchCards();
}
/** Unsaved people the narrator flagged ([ws_flag: npc | Name]) in the scene holding message `id`, most recent first, with counts. */
export function flaggedInScene(chat, id) {
    if (id < 0 || !chat?.length) return [];
    const at = i => scenePositionOf(chat, i)?.address || '';
    const declined = declinesInScene(chat, id, at);
    return flaggedPeople(chat, sceneStartOf(chat, id, at), id, { known: knownNpcNames(chat), declined: [...declined], threshold: SUGGEST_AFTER });
}
function maybeSuggest(id) {
    const chat = ctx().chat ?? [];
    const pack = castPack();
    const msg = chat[id];
    if (!pack || !msg || msg.extra?.[REMEMBER_KEY]) return;
    const known = knownNpcNames(chat);
    const hit = flaggedInScene(chat, id).find(s => s.ready && !chat.some(m => normName(m?.extra?.[REMEMBER_KEY]?.name ?? '') === s.key));
    if (!hit) return;
    msg.extra = msg.extra ?? {};
    msg.extra[REMEMBER_KEY] = { swipe: swipeOf(msg), name: hit.name, status: 'review', suggested: true, nid: newNoticeId('remember') };
}
async function exportNpc(id, { update = false, includePlay = false, includeEffects = false } = {}) {
    const chat = ctx().chat ?? [];
    const pack = castPack();
    const npc = npcAt(chat, chat.length - 1, pack?.npcs ?? [], id, i => npcClock(chat, i));
    if (npc?.lasting?.unresolved) { const error = 'Lasting appearance is unresolved. Export waits until that rewrite succeeds.'; toastr.warning(`WorldScrawl: ${error}`); return { ok: false, error }; }
    // The lasting result is what a cast file may hold (authorRecord reads it): never the live look, which carries temporary changes.
    // Include active effects (off by default): the temporary changes in force go in their own list; the base stays lasting only.
    const eff = npc && includeEffects ? activeEffects(chat, id, npcClock(chat, chat.length - 1).elapsed) : { ok: true, effects: [] };
    if (!eff.ok) { toastr.warning(`WorldScrawl: ${eff.error}`); return { ok: false, error: eff.error }; }
    const record = npc ? authorRecord(npc, { includePlay, effects: includeEffects ? eff.effects : null }) : null;
    if (!record) { toastr.warning('WorldScrawl: that person is not in this chat.'); return; }
    const r = await api('/cast/export', { method: 'POST', body: JSON.stringify({ npc: record, ...(update ? { update: true } : {}) }) });
    if (!r.ok) { const msg = typeof r.body?.detail === 'string' ? r.body.detail : 'Could not export.'; toastr.warning(msg); return { ok: false, error: msg }; }
    rememberWorlds((await api('/worlds').catch(() => null))?.body);
    const where = `cast/${r.body.file}`;
    toastr.success(r.body.updated ? `WorldScrawl: updated ${where}.` : `WorldScrawl: wrote ${where}${r.body.renamed ? ` (as ${r.body.id}, the old file was kept)` : ''}.`);
    broadcastMapState();
    return { ok: true, id: r.body.id, file: r.body.file, updated: !!r.body.updated };
}
/** The map's cast browser: every saved person in this chat, where they are, their stamps, and the Update diff against their cast file. */
function mapNpcs(chat, here) {
    const pack = castPack();
    if (!pack) return [];
    try {
        return npcPlayState(chat ?? [], pack.npcs ?? [], npcEnv(chat ?? [], here)).map(n => {
            const castNpc = (pack.npcs ?? []).find(x => x.ok && x.id === n.id) ?? null;
            const { record, ...rest } = n;
            // The temporary changes in force now, as an export would list them (the Update form's Include active effects).
            const effectsNow = activeEffects(chat ?? [], n.id, npcClock(chat ?? [], (chat ?? []).length - 1).elapsed);
            const fig = figureOf(n, { chat: chat ?? [], end: Math.max(0, (chat ?? []).length - 1), env: npcEnv(chat ?? [], here), cast: pack.npcs ?? [], view: false });
            return { ...rest, record, figureLabel: fig?.label ?? '', effectsNow: effectsNow.ok ? effectsNow.effects : [], inCast: !!castNpc, diff: castNpc ? fileDiff(castNpc, n) : null, appearanceJob: appearanceJobFor(chat ?? [], n.id) };
        });
    } catch (e) { console.warn('[WorldScrawl] npc state for the map failed', e); return []; }
}
/** The per-message activity log for the map: the last 30 messages, newest first, with the might-block rolls in force at each. */
function mapActivity(chat, here) {
    if (!chat?.length) return [];
    const c = ctx(), chatId = c.chatId ?? c.getCurrentChatId?.();
    const pack = castPack();
    let env = null, frames = null;
    try { env = npcEnv(chat, here); frames = framesOf(chat, chat.length - 1, pack?.npcs ?? []); } catch { /* no world */ }
    const out = [];
    for (let i = chat.length - 1; i >= 0 && out.length < 30; i--) {
        const m = chat[i]; if (!m) continue;
        const rolls = [];
        if (env && frames?.[i] && !m.is_user) for (const n of frames[i].values()) {
            try {
                const sc = scheduleAt(n, env.clock(i), env);
                if (sc?.kind === 'might') rolls.push({ kind: 'roll', label: `${n.name} ${sc.entry.from}–${sc.entry.to}${sc.entry.wandering ? ' (wandering)' : ''}`, roll: sc.roll, pick: sc.address ? env.names(sc.address) : sc.near?.kind === 'stub' ? sc.near.name : sc.near?.kind === 'text' ? sc.near.text : 'away', present: !!sc.address && sc.address === env.playerAt(i) }); // name-ok: inspector
            } catch { /* skip */ }
        }
        out.push({ msg: i, who: m.is_user ? 'you' : m.is_system ? 'system' : m.name ?? 'narrator', snippet: String(m.mes ?? '').slice(0, 80), entries: messageActivity(m, i, { chatId, extra: rolls }) });
    }
    return out;
}
/** The map inspector: who is at each place that matters (with no-show reasons), what the narrator was told per reply, and unsaved people. */
function mapInspect(chat, here) {
    const pack = castPack();
    if (!pack || !chat?.length) return null;
    try {
        const env = npcEnv(chat, here);
        const end = chat.length - 1;
        const places = new Set([here?.address].filter(Boolean));
        for (const n of pack.npcs ?? []) for (const e of n.schedule ?? []) {
            if (e?.place) places.add(resolveSchedulePlace(e.place, env).address ?? e.place);
            for (const o of Array.isArray(e?.might) ? e.options ?? [] : []) { const r = resolveSchedulePlace(o.text, env); if (r.ok) places.add(r.address); }
        }
        const play = mapNpcs(chat, here);
        for (const n of play) if (n.position?.place) places.add(n.position.place);
        const who = {};
        for (const a of places) who[a] = whoAt(chat, end, pack.npcs ?? [], env, a);
        const narrator = [];
        for (let i = end; i > 0 && narrator.length < 15; i--) if (chat[i] && !chat[i].is_user && !chat[i].is_system) { const v = narratorView(chat, i, pack.npcs ?? [], env, FOCUS_KEY); if (v) narrator.push(v); }
        const unsaved = unsavedPeople(chat, { known: knownNpcNames(chat), threshold: SUGGEST_AFTER, playerAt: i => env.playerAt(i) || '', rememberKey: REMEMBER_KEY });
        return { who, narrator, unsaved, threshold: SUGGEST_AFTER, offmap: offMapReport(play, pack.elsewhere ?? []) };
    } catch (e) { console.warn('[WorldScrawl] npc inspector failed', e); return null; }
}
/** "In this chat" edits from the map: stamps on the latest message, only if the chat, message and swipe are still the ones the map saw. */
/** The Cast editor's refusal for a fact sent with a duration (nothing is stamped). */
const FACT_LASTS_REFUSED = "Facts are permanent; they can't have a duration.";
const CHAT_EDIT_TYPES = new Set(['npc_fact', 'npc_bond', 'npc_memory', 'npc_disposition', 'npc_rel', 'npc_reveal', 'npc_unmask', 'npc_appearance', 'npc_baseline', 'npc_schedule', 'npc_status', 'npc_agenda', 'npc_condition', 'npc_condition_end']);
/**
 * M4d: the Cast pane's narrator preview: what the narrator is given for one person at each tier (tierPreview), read from this chat as
 * it stands. Read-only: it stamps nothing and changes nothing that is fed.
 */
async function npcPreview(d) {
    const c = ctx(), chat = c.chat ?? [];
    if (!d?.chatId || d.chatId !== (c.chatId ?? c.getCurrentChatId?.())) return { ok: false, error: 'That chat is not open in SillyTavern any more.' };
    const state = previewState(chat, castPack()?.npcs ?? []);
    const explicitDir = d.viewer === DIRECTOR || d.viewer === false;
    const reqViewer = explicitDir ? false : (typeof d.viewer === 'string' && d.viewer && state.has(d.viewer) ? d.viewer : (viewpointNow(chat) || false));
    const person = previewPerson(state, String(d.id ?? ''), reqViewer);
    if (!person) return { ok: false, error: 'That person is not in this chat.' };
    const nameKnown = d.nameKnown === 'known' || d.nameKnown === 'unknown' ? d.nameKnown : 'chat';
    const pc = (typeof reqViewer === 'string' && state.get(reqViewer)?.name) || pcName();
    return { ok: true, ...tierPreview(person, { people: [...state.values()], pc, nameKnown, viewer: reqViewer }) };
}
async function npcChatEdit(d) {
    const c = ctx(), chat = c.chat ?? [];
    if (!d.chatId || d.chatId !== (c.chatId ?? c.getCurrentChatId?.())) return { ok: false, error: 'That chat is not open in SillyTavern any more.' };
    const i = Number(d.msg), msg = chat[i];
    if (!msg || i !== chat.length - 1) return { ok: false, error: 'The chat has moved on since the map loaded; check the In this chat view again.', stale: true };
    if ((d.swipe ?? null) !== (swipeOf(msg) ?? null)) return { ok: false, error: 'That message is on a different swipe now.', stale: true };
    const id = String(d.id ?? '');
    if (!npcAt(chat, i, castPack()?.npcs ?? [], id)) return { ok: false, error: 'That person is not in this chat.' };
    // A schedule edit (the Cast pane's grid) is full entries only: never a pick or stored summary text.
    const stamps = (Array.isArray(d.stamps) ? d.stamps : []).filter(s => s && CHAT_EDIT_TYPES.has(s.type)).map(s => { const { pick, about, ...rest } = s; const targetId = (s.type === 'npc_rel' || s.type === 'npc_unmask') && typeof s.id === 'string' && s.id && npcAt(chat, i, castPack()?.npcs ?? [], s.id) ? s.id : id; return { ...(s.type === 'npc_schedule' ? rest : s), id: targetId, by: 'map' }; });
    if (!stamps.length) return { ok: false, error: 'Nothing changed.' };
    if (stamps.some(s => s.type === 'npc_fact' && s.lasts != null && s.lasts !== '')) return { ok: false, error: FACT_LASTS_REFUSED };
    const person = npcAt(chat, i, castPack()?.npcs ?? [], id);
    const foldedHere = foldedCastNow(chat, i);
    for (const s of stamps) {
        if (s.type !== 'npc_baseline') {
            let st = s;
            if (s.type === 'npc_fact' && s.text) {
                const chk = storeCheck(s.text, foldedHere, { resolveHandles: false });
                if (chk.flagged) {
                    const storeWarn = chk.warnings.map(w => w.message);
                    noteCall(i, { kind: 'store check', status: 'warn', reason: `⚠ ${person?.name || id} ${s.field || 'fact'}: ${storeWarn.join(' ')}` });
                    st = { ...s, storeWarn };
                }
            } else if (s.type === 'npc_memory' && s.note) {
                const chk = storeCheck(s.note, foldedHere, { resolveHandles: false });
                const storeWarn = chk.flagged ? chk.warnings.map(w => w.message) : null;
                if (storeWarn) noteCall(i, { kind: 'store check', status: 'warn', reason: `⚠ ${person?.name || id} memory: ${storeWarn.join(' ')}` });
                const note = markDisguisedMemory(s.note, person ?? { id, relations: {} }, foldedHere);
                st = { ...s, note, ...(storeWarn ? { storeWarn } : {}) };
            }
            if (st.type === 'npc_condition' && !Number.isFinite(st.start)) { const el = npcClock(chat, i).elapsed; if (Number.isFinite(el)) st = { ...st, start: el }; }
            addNpcStamp(msg, st);
            continue;
        }
        const owner = makeOwner({
            type: 'npc_baseline', kind: 'baseline', id, field: s.field === 'outfit' ? 'outfit' : 'body', text: s.text,
            lasts: null, start: npcClock(chat, i).elapsed ?? 0, chatId: d.chatId, message: msg.extra?.worldscrawl_mid || '', swipe: swipeOf(msg), source: 'map',
        });
        if (!owner.identity.message) {
            msg.extra = msg.extra ?? {};
            msg.extra.worldscrawl_mid = msg.extra.worldscrawl_mid || `m_${Date.now().toString(36)}`;
            owner.identity.message = msg.extra.worldscrawl_mid;
        }
        owner.candidate.epoch = ownerEpoch(msg);
        addNpcStamp(msg, owner);
        await fillCandidate(chat, owner.identity, { baseline: person?.pinned || { body: person?.body ?? '', outfit: person?.outfit ?? '' }, name: person?.name || id, elapsed: npcClock(chat, i).elapsed });
    }
    syncSwipeExtra(msg);
    await c.saveChat?.();
    renderPatchCards();
    broadcastMapState();
    return { ok: true, count: stamps.length, msg: i };
}
const SCOPE_NOT_GIVEN = 'not judged, so the default';
function toolNpcStamp(args = {}) {
    const action = String(args.action ?? '').toLowerCase();
    const id = String(args.id ?? '').trim();
    if (!id) return null;
    if (action === 'fact') {
        if (!args.text) return null;
        // A fact has no end. One that comes with a duration is dropped (the caller notes it), and nothing is made in its place.
        if (factHasEnd(args.lasts)) return { dropped: FACT_NO_END, id, text: String(args.text), lasts: String(args.lasts) };
        return { type: 'npc_fact', id, field: 'fact', text: String(args.text) };
    }
    if (action === 'memory') return args.text ? { type: 'npc_memory', id, note: String(args.text) } : null;
    if (action === 'disposition') return { type: 'npc_disposition', id, value: args.value, reason: String(args.reason ?? args.text ?? ''), ...(args.dramatic === true ? { dramatic: true } : {}) };
    if (action === 'leave') return { type: 'npc_leave', id };
    if (action === 'staying') return { type: 'npc_staying', id, elapsed: chatElapsed() };
    if (action === 'follow') return { type: 'npc_follow', id };
    if (action === 'stay') return { type: 'npc_stay', id };
    if (action === 'came_along') return { type: 'npc_along', id };
    if (action === 'reveal') { const to = String(args.to ?? '').trim() || viewpointNow(ctx().chat ?? ''); return args.secret && to ? { type: 'npc_reveal', id, secret: String(args.secret).trim(), to } : null; }
    if (action === 'unmask') return { type: 'npc_unmask', id, who: args.who ?? 'here' };
    if (action === 'status') { const st = String(args.status ?? args.value ?? '').toLowerCase().trim(); return ['alive', 'dead', 'missing'].includes(st) ? { type: 'npc_status', id, status: st, ...(args.reason ? { reason: String(args.reason).trim() } : {}) } : null; }
    if (action === 'agenda') return args.text !== undefined ? { type: 'npc_agenda', id, text: String(args.text ?? '').trim() } : null;
    if (action === 'condition') {
        const text = String(args.text ?? '').trim();
        if (!text) return null;
        const lasts = lastsMinutes(args.lasts);
        return { type: 'npc_condition', id, text, ...(args.condId ? { condId: String(args.condId).trim() } : {}), ...(typeof args.cantHear === 'boolean' ? { cantHear: args.cantHear } : {}), ...(lasts ? { lasts } : {}) };
    }
    if (action === 'condition_end') {
        const condId = String(args.condId ?? args.cond ?? '').trim(), text = String(args.text ?? '').trim();
        return (condId || text) ? { type: 'npc_condition_end', id, ...(condId ? { condId } : {}), ...(text ? { text } : {}) } : null;
    }
    if (action === 'outfit' && args.item != null) {
        // M3a: the outfit action (catalog garments only). Read against the person when it is applied (discovery).
        const outfit = Object.fromEntries(['op', 'item', 'color', 'material', 'text', 'uncovers', 'transparency', 'tightness', 'toggle', 'on', 'intent'].filter(k => args[k] != null && args[k] !== '').map(k => [k, typeof args[k] === 'boolean' ? args[k] : String(args[k])]));
        return { type: 'npc_appearance', id, outfit, op: String(args.op ?? '').toLowerCase(), intent: String(args.intent ?? '').trim(), scope: 'light', why: String(args.why ?? '').trim() || SCOPE_NOT_GIVEN }; // no lasts: clothes are on or off
    }
    if (action === 'appearance' || action === 'outfit') {
        // Keep an empty intent: the reply handler rejects it when nothing changed, instead of dropping it.
        const n = normalizeAppearanceItem({ ...args, action });
        const lasts = lastsMinutes(n.lasts);
        const judged = String(args.scope ?? n.scope ?? '').trim();
        // A full op is the judgment (the whole appearance is remade): it keeps the model's own why, or none, never "not judged".
        const stamp = { type: 'npc_appearance', id, op: n.op, target: n.target, text: n.text, intent: n.intent, scope: judged || (n.op === 'full' ? 'heavy' : 'light'), why: judged || n.op === 'full' ? String(n.why ?? '').trim() : SCOPE_NOT_GIVEN, ...(n.where ? { where: String(n.where).trim() } : {}), ...(lasts ? { lasts } : {}) };
        return stamp;
    }
    return null;
}

/** carry: the narrator prompt is being built (the generation interceptor), so a pending expiry's line counts as carried.
 *  type: that generation's type (a swipe or continue rewrites the last reply, so its host is the message before it). */
/** R5 N1: the turn's other "what just happened" lines, in this order: a temporary place that ran out with the party
 *  inside (this run's line, or the one a rewritten reply told), else the place being gone or the map changed around the
 *  party; then a wait; then people back as they were. factsText puts them before the stay-put line and the rules. */
async function happenedLines(chat, loc, { carry = false, type = 'normal' } = {}) {
    const out = [];
    const ep = expiryPending?.chat === chatKey() && expiryPending.to === loc.address ? expiryPending : null;
    if (ep) { if (carry) ep.used = true; if (ep.line) out.push(ep.line); }
    // A reply that told an expiry, written again (swipe, regenerate, continue): the line from its host, no new run.
    const told = ep ? null : chat[hostIndex(chat, type === 'swipe' || type === 'continue' ? chat.length - 1 : chat.length)]?.extra?.[EXPIRY_LINE_KEY];
    const retold = told?.to === loc.address && told.line ? told : null;
    if (retold) out.push(retold.line);
    const rn = ep || retold ? '' : relocationNote(chat, loc, partyText());
    if (rn) out.push(rn);
    else if (!ep && !retold) { const am = await aftermathNote(chat, loc).catch(() => ''); if (am) out.push(am); }
    const wf = await waitFacts(chat, loc);
    if (wf) out.push(wf);
    const gone = expiryNarratorNote(freshPersonExpiries(chat, chat.length - 1, partyText()), partyText());
    if (gone) out.push(gone);
    return out;
}
async function applyFacts({ carry = false, type = 'normal' } = {}) {
    await ensurePrompts();
    await refreshLivePlaces();
    const c = ctx();
    if (!isOn()) { c.setExtensionPrompt(FACTS_KEY, '', 1, 1, false, 0); c.setExtensionPrompt(REMINDER_KEY, '', 1, 0, false, 0); return; }
    let text = '', reminder = '';
    try {
        const loc = await currentLocation();
        const ui = lastUserIndex(c.chat ?? []);
        const move = ui >= 0 ? c.chat[ui].extra?.[MOVE_KEY] : null;
        const um = ui >= 0 ? c.chat[ui].extra ?? {} : {};
        await loadCalendar();
        const d = gameDate();
        const moveTools = toolsOn();
        // R4 N8: the time-of-day nudge only on a move, a wait, or a part of the day (morning, afternoon…) other than the one
        // the previous narrator reply was written in (the clock just before it, so a wait the tracker stamped on that reply
        // counts as a change). A swipe or continue rewrites the last reply, so its previous one is the one before. The chat's
        // first narrated reply nudges too: before it there is no reply, or only the greeting, which the game's time never reached.
        const ch = c.chat ?? [];
        const prevReply = replyBefore(ch, type === 'swipe' || type === 'continue' ? ch.length - 1 : ch.length);
        const firstReply = prevReply < 1 || !ch.slice(0, prevReply).some(m => m?.is_user);
        const timeNudge = !!d && (!!move || !!recentWait(ch) || firstReply || gameDateAt(prevReply - 1, ch)?.part !== d.part);
        // R5 N1: everything else that just happened (a temporary place that ran out with the party inside, the place gone,
        // the map changed around the party, a wait, people back as they were) goes into the block before the stay-put line
        // and the rules, so the rules line is always last.
        const happened = await happenedLines(c.chat ?? [], loc, { carry, type });
        const facts = { date: d ? calendarLib.describeDate(d) : '', timeNudge, happened, weather: narratorWeather(placeWeatherNow(loc)), dig: um.worldscrawl_dig, digFailed: um.worldscrawl_dig_failed, look: um.worldscrawl_look, newDoor: um.worldscrawl_new_door, lookAround: ui >= 0 && LOOK_AROUND_RE.test(c.chat[ui].mes ?? '') && !(um.worldscrawl_look && (um.worldscrawl_look.via || um.worldscrawl_look.window)), door: um.worldscrawl_door, open: doorOverrides(), moveTools, ...loreBits(loc), ...npcPromptBits(loc) };
        text = factsText(loc, move, moveTools, facts);
        // After the player's message, in this order: where the turn ends, who is already there, a failed attempt's result,
        // who the [find] brought in, who came and went, then who was not found (and who they are).
        const af = facts.after ?? {};
        reminder = [arrivalReminder(loc, move), ...(af.onArrival ?? []), ...attemptLines(loc, move, facts), ...(af.found ?? []), ...(af.comings ?? []), ...(af.notFound ?? [])].filter(Boolean).join('\n');
    } catch (e) { console.warn('[WorldScrawl] facts unavailable:', e.message); }
    // The prompt choke point: every person name in the block goes through the portal (the gated name line renders here).
    try {
        const people = peopleNow();
        const viewer = viewpointAt(ctx().chat ?? [], Math.max(0, (ctx().chat?.length ?? 1) - 1)) || false;
        text = maskText(text, people, { viewer }); reminder = maskText(reminder, people, { viewer });
        // The check: an unknown person's name or alias left in the block (outside the gated lines) is a leak. Never blocks the turn.
        const leaks = nameLeaks(gateLines.reduce((t, g) => t.split(g).join(''), `${text}\n${reminder}`), people, { viewer });
        if (leaks.length) {
            const reason = `the narrator's facts block names ${leaks.map(l => `"${l.name}"`).join(', ')} before the player learned it`;
            console.warn(`[WorldScrawl] name leak: ${reason}`);
            noteCall(undefined, { kind: 'name leak', status: 'failed', reason });
        }
    } catch (e) { console.warn('[WorldScrawl] name mask:', e.message); }
    c.setExtensionPrompt(FACTS_KEY, text, 1 /* IN_CHAT */, 1, false, 0 /* SYSTEM */);
    // Small models weigh the last lines most: on a move/travel turn, repeat where the turn ends after the player's message.
    c.setExtensionPrompt(REMINDER_KEY, reminder, 1 /* IN_CHAT */, 0, false, 0 /* SYSTEM */);
}


// ---- Person expiries: a temporary appearance or fact that ran out. The replay already dropped it; these name it.
const elapsedAt = chat => i => npcClock(chat, i).elapsed;
const clockBefore = (chat, i, ends) => {
    let el = Infinity;
    try { el = elapsedAt(chat)(i); } catch { /* no clock */ }
    return Number.isFinite(el) && el < ends;
};

/** Cheap identity of a message for the in-play memo: a swipe, edit, or delete changes it.
 *  Covers swipe_id, the active mes text, location (scene presence), move, wait, patches that relocate, and the
 *  live stamps themselves (type/id/off/place, not a count). */
function msgPlaySig(m) {
    const x = m?.extra ?? {};
    const loc = x[LOC_KEY];
    const locSig = typeof loc === 'string' ? loc : (loc && typeof loc === 'object' ? JSON.stringify(loc) : '');
    const stamps = stampsOn(m).map(s => `${s.type}:${s.id ?? ''}:${s.off ? 1 : 0}:${s.place ?? s.at ?? ''}:${s.swipe ?? ''}`).join(',');
    const reloc = (x[PATCH_KEY] ?? []).map(p => p && p.off !== true ? JSON.stringify(p.relocate ?? {}) : '').join(',');
    return `${m?.swipe_id ?? 0}|${m?.mes ?? ''}|${x.worldscrawl_mid ?? ''}|${x[MOVE_KEY]?.to ?? ''}|${locSig}|${x.worldscrawl_wait?.seconds ?? ''}|${reloc}|${stamps}`;
}

/**
 * In-play memo, keyed on the open chat id (SillyTavern reuses one chat array and splices a new chat into it).
 * byId: { at } = earliest message they were in play; { through } = last message scanned while still unmet.
 * sigs[i] is msgPlaySig(chat[i]); a delete, swipe, or edit that changes a prefix rewinds the memo from there
 * so the next look resumes safely (never a stale "in play", never a skip over a new stamp or presence).
 * A bare greeting can look the same in two chats; the chat id keeps one chat's at:0 from leaking into the next.
 * The memo is also dropped when the packed cast is reloaded (an Update can change a schedule and presence).
 */
const playMemo = new Map();
export function clearPlayMemo() { playMemo.clear(); }
function currentChatId() {
    return String(ctx()?.getCurrentChatId?.() ?? ctx()?.chatId ?? '');
}
function playMemoOf(chat) {
    const id = currentChatId();
    const gen = castGeneration();
    const sigs = (chat ?? []).map(msgPlaySig);
    let m = playMemo.get(id);
    if (!m || m.castGen !== gen) {
        m = { sigs, byId: new Map(), castGen: gen };
        playMemo.set(id, m);
        return m;
    }
    let same = 0;
    const n = Math.min(m.sigs.length, sigs.length);
    while (same < n && m.sigs[same] === sigs[same]) same++;
    if (same < m.sigs.length) {
        for (const [id, v] of [...m.byId]) {
            if (v.at != null) { if (v.at >= same) m.byId.delete(id); }
            else if ((v.through ?? -1) >= same) { v.through = same - 1; if (v.through < 0) m.byId.delete(id); }
        }
    }
    m.sigs = sigs;
    return m;
}

/** One pass: each person's earliest stamp index on messages 0..last. */
function earliestStampsThrough(chat, last) {
    const out = new Map();
    for (let i = 0; i <= last; i++) for (const s of stampsOn(chat[i])) if (s?.id && !out.has(s.id)) out.set(s.id, i);
    return out;
}

/**
 * Was this person already in the chat (a stamp, or in the scene) at a message whose clock is still before `ends`?
 * Presence is checked with a one-person cast so a full-cast replay does not pin unmet people as a side effect.
 * Stamp hits come from a single scan (`stamps`); presence is memoized per chat+id and resumes after the last
 * checked index while they are unmet (start = (through ?? -1) + 1).
 */
function personInPlayBefore(chat, id, ends, end, cast, stamps) {
    const last = Math.min(end, (chat?.length ?? 0) - 1);
    const si = stamps?.get(id);
    if (si != null && si <= last && clockBefore(chat, si, ends)) return true;

    const memo = playMemoOf(chat);
    const rec = memo.byId.get(id);
    if (rec?.at != null && rec.at <= last && clockBefore(chat, rec.at, ends)) return true;
    if (rec?.at != null) return false; // in play only from rec.at, which is at or after `ends`

    const person = (cast ?? []).find(n => n?.id === id);
    if (!person) return false;
    let env = null;
    try { env = { ...npcEnv(chat, null), pin: false }; } catch { env = null; }
    if (!env) return false;

    const start = (rec?.through ?? -1) + 1;
    let through = rec?.through ?? -1;
    for (let i = start; i <= last; i++) {
        if (!clockBefore(chat, i, ends)) continue;
        try {
            if (presentAt(chat, i, [person], env).some(p => p.id === id)) {
                memo.byId.set(id, { at: i });
                return true;
            }
        } catch { /* no location yet */ }
        through = i;
    }
    memo.byId.set(id, { through });
    return false;
}

/** The expiries between game times `before` and `after`, with each person as they are at message `end`. `party` words "known only as". */
function personExpiriesIn(chat, before, after, party = partyText(), end = (chat?.length ?? 0) - 1) {
    // Imported effects are only named for a person this chat had already in play before the effect ended (a stamp, or
    // in the scene). "Already pinned" is not enough: a full-cast replay pins everyone, including unmet off-screen people.
    // An unmet person's effects lapse quietly; the first replay shows the reverted look, and no notice, narrator note
    // or tracker line is posted for them. People already in play are pinned here (that person only) so a first wait
    // after meeting still sees their imported effects; personExpiryTurn runs before prepareNpcs.
    // One stamp scan, then at most one presence walk per person (memoized). The pin look (ends = Infinity)
    // fills the memo; the item look is then a clock comparison against the cached index, not a second walk.
    const last = Math.min(end, (chat?.length ?? 0) - 1);
    const cast = castPack()?.npcs ?? [];
    const stamps = earliestStampsThrough(chat, last);
    for (const n of cast) if (n?.id && n.fileEffects?.length && chat?.length && personInPlayBefore(chat, n.id, Infinity, last, cast, stamps)) npcAt(chat, Math.max(0, end), [n], n.id, elapsedAt(chat));
    const items = personExpiriesBetween(chat, before, after, elapsedAt(chat));
    if (!items.length) return [];
    const named = items.filter(it => !String(it.key ?? '').startsWith('imp:') || personInPlayBefore(chat, it.id, it.ends, last, cast, stamps));
    if (!named.length) return [];
    return describeExpiries(named, id => npcAt(chat, end, [cast.find(n => n?.id === id)].filter(Boolean), id, i => npcClock(chat, i)), party);
}
/** The expiries the reply after message `end` has not narrated yet (see expiryWindow). */
function freshPersonExpiries(chat, end, party = partyText()) {
    if (!chat?.length || end < 0) return [];
    const { before, after } = expiryWindow(chat, end, elapsedAt(chat));
    return personExpiriesIn(chat, before, after, party, end);
}
/**
 * LD-20 item 7: one "[Engine: ...]" system notice per turn for everything not announced yet: the people whose temporary
 * changes ran out, then the timed place text changes (kind `expired`, both lists on it). Never in the prompt.
 */
async function postExpiryNotices() {
    const c = ctx(), chat = c.chat ?? [];
    if (!isOn() || !chat.length) return null;
    const seen = noticedExpiries(chat);
    const people = freshPersonExpiries(chat, chat.length - 1, 'you').filter(it => !seen.has(expiryKey(it)));
    const places = freshPlaceExpiries(chat);
    if (!people.length && !places.length) return null;
    const msg = { name: 'WorldScrawl', is_user: false, is_system: true, send_date: Date.now(), mes: expiredNoticeText(people, placeNoticeParts(places)),
        extra: { worldscrawl_notice: true, worldscrawl_notice_kind: EXPIRED_KIND,
            worldscrawl_notice_people: people.map(it => ({ key: it.key, ends: it.ends, id: it.id, kind: it.kind, name: it.name, who: it.who, what: it.what })),
            worldscrawl_notice_places: places } };
    chat.push(msg); c.addOneMessage?.(msg); await c.saveChat?.();
    return msg;
}
/** A notice's line again, with each person as they look now (after the rebuild that followed it). */
async function refreshPersonExpiryNotice(msg) {
    const c = ctx(), chat = c.chat ?? [], at = chat.indexOf(msg);
    if (at < 0 || !noticePeople(msg).length) return;
    const cast = castPack()?.npcs ?? [];
    const items = describeExpiries(noticePeople(msg), id => npcAt(chat, at, cast, id, i => npcClock(chat, i)), 'you');
    const text = expiredNoticeText(items, placeNoticeParts(noticePlaces(msg))); // only the person part is redone
    if (!items.length || text === msg.mes) return;
    msg.mes = text;
    c.updateMessageBlock?.(at, msg);
    await c.saveChat?.();
}
/**
 * A turn's person expiries: the notice first, then the appearance rebuild (stored on `host`, default the latest message),
 * so the rebuild shows working (or failed, with Check again) on the notice's card; then the notice's line is redone with
 * how they look after it. `rebuild: false` when the caller rebuilds itself (the interceptor's prepareNpcs).
 */
async function personExpiryTurn(host = (ctx().chat?.length ?? 0) - 1, { rebuild = true, after = null } = {}) {
    const notice = await postExpiryNotices().catch(e => { console.warn('[WorldScrawl] expiry notice', e?.message || e); return null; });
    if (notice) renderPatchCards();
    if (rebuild && host >= 0) await ensureAppearanceRebuilds(host).catch(e => console.warn('[WorldScrawl] appearance rebuild', e));
    if (after) await after();
    if (notice) await refreshPersonExpiryNotice(notice).catch(e => console.warn('[WorldScrawl] expiry notice', e?.message || e));
    return notice;
}
/**
 * The expiry notice's Edit: the player's own Body/Outfit for what the person went back to. It becomes a normal
 * lasting appearance change on the notice (owner, reviewed as typed text, approved through settleNpc), so it has
 * the usual Edit / Turn off / Undo afterwards and deleting the notice removes it.
 */
async function editExpiryRevert(at, id, text = {}) {
    const c = ctx(), chat = c.chat ?? [], msg = chat[at];
    if (!isPersonExpiryNotice(msg)) return { ok: false, error: 'That notice is gone.' };
    const mine = noticePeople(msg).filter(x => x?.id === id && x.kind === 'appearance');
    const p = mine[0] ?? noticePeople(msg).find(x => x?.id === id);
    if (!p) return { ok: false, error: 'That person is not on this notice.' };
    const what = mine.length > 1 ? mine.map(x => `"${x.what}"`).join(' and ') : `"${p.what}"`; // one card for all of their changes (the collapse rule)
    const elapsed = npcClock(chat, at).elapsed;
    if (!Number.isFinite(elapsed)) return { ok: false, error: 'The game clock is not available yet. Try again once it has loaded.' };
    const live = npcAt(chat, at, castPack()?.npcs ?? [], id, i => npcClock(chat, i));
    if (!live) return { ok: false, error: 'That person is not in this chat.' };
    const typed = { body: String(text.body ?? live.body ?? ''), outfit: String(text.outfit ?? live.outfit ?? '') };
    const touched = ['body', 'outfit'].filter(f => typed[f].trim() && typed[f].trim() !== String(live[f] ?? '').trim());
    if (!touched.length) return { ok: false, error: 'The edited text is the same as now.' };
    const owner = makeOwner({
        id, intent: `after ${what} wore off: ${touched.join(' and ')} as you wrote it`, fields: touched.join(','), layer: {},
        lasts: null, start: elapsed, chatId: c.chatId ?? c.getCurrentChatId?.() ?? '', message: messageKey(msg), swipe: swipeOf(msg), source: 'expiry_edit', why: 'text edited by you',
    });
    owner.candidate.epoch = ownerEpoch(msg);
    addNpcStamp(msg, owner);
    const row = (msg.extra[NPC_KEY] ?? []).find(s => s?.owner === owner.owner);
    const drop = () => { msg.extra[NPC_KEY] = (msg.extra[NPC_KEY] ?? []).filter(s => s !== row); if (!msg.extra[NPC_KEY].length) delete msg.extra[NPC_KEY]; };
    const seeded = reviewTyped(chat, owner.identity, typed, { baseline: live.pinned, elapsed });
    if (!seeded.ok) { drop(); return seeded; }
    const res = await settleNpc(chat, owner.identity, row.decisionRev, 'approve', { token: row.candidate.token, elapsed });
    if (!res?.ok) { drop(); syncSwipeExtra(msg); await c.saveChat?.(); }
    return res ?? { ok: false, error: 'not saved' };
}


/** How a person looked just before a temporary change ran out (the clock held at `ends` - 1 s): the expiry card's "before". */
function npcBefore(chat, at, id, ends) {
    return npcAt(chat, at, castPack()?.npcs ?? [], id, i => { const k = npcClock(chat, i); return Number.isFinite(ends) && k.elapsed >= ends ? clockOf(ends - 1) : k; });
}
/**
 * Approve edited on a kept appearance change: the typed Body/Outfit become the change (the same rules as the review
 * card's Approve edited, no model call); an edited Change line alone asks again (it comes back as a review card).
 * A failed typed save leaves the kept change as it was.
 */
async function editKeptAppearance(chat, identity, rev, { intent = '', typed = null } = {}) {
    const end = Math.max(0, chat.length - 1);
    const elapsed = npcClock(chat, end).elapsed;
    if (!Number.isFinite(elapsed)) return { ok: false, error: 'The game clock is not available yet. Try again once it has loaded.' };
    // Intent-only: the Change line is a label. A set/add with text is already composed; do not start a rewrite.
    if (!typed) {
        if (!intent) return { ok: false, error: 'Nothing changed. Type in a box, or press Close editor.' };
        const found = (chat ?? []).flatMap(m => (m?.extra?.[NPC_KEY] ?? []).map(s => ({ m, s }))).find(x => x.s && (x.s.owner === identity.owner || x.s.identity?.owner === identity.owner));
        const stamp = found?.s;
        if (!stamp?.committed) return { ok: false, error: 'That change is no longer there.' };
        stamp.intent = intent;
        stamp.committed = { ...stamp.committed, intent };
        stamp.decisionRev = (stamp.decisionRev ?? 1) + 1;
        return { ok: true, rev: stamp.decisionRev };
    }
    const ed = decideNpc(chat, identity, rev, 'edit', { ...(intent ? { intent } : {}) });
    if (!ed?.ok) return ed;
    const back = () => decideNpc(chat, identity, ed.rev, 'discard', {});
    const live = npcAt(chat, end, castPack()?.npcs ?? [], identity.npc, i => npcClock(chat, i));
    const seeded = reviewTyped(chat, identity, typed, { baseline: live?.pinned, elapsed });
    if (!seeded.ok) { back(); return seeded; }
    const res = await settleNpc(chat, identity, ed.rev, 'approve', { token: seeded.candidate.token, elapsed });
    if (!res?.ok) { const f = (chat ?? []).flatMap(m => m?.extra?.[NPC_KEY] ?? []).find(s => s?.owner === identity.owner); if (f?.candidate) decideNpc(chat, identity, f.decisionRev, 'discard', {}); }
    return res ?? { ok: false, error: 'not saved' };
}

/** Jobs list on the message for the current swipe (working / failed rebuilds). */
function appearJobs(msg) {
    const block = msg?.extra?.[APPEAR_KEY];
    if (!block || (block.swipe ?? 0) !== swipeOf(msg)) return [];
    return Array.isArray(block.jobs) ? block.jobs : [];
}
function setAppearJob(msg, job) {
    msg.extra = msg.extra ?? {};
    const cur = msg.extra[APPEAR_KEY];
    const jobs = (cur && (cur.swipe ?? 0) === swipeOf(msg) && Array.isArray(cur.jobs)) ? cur.jobs.slice() : [];
    const i = jobs.findIndex(j => j.id === job.id && j.key === job.key);
    if (i >= 0) jobs[i] = job; else jobs.push(job);
    msg.extra[APPEAR_KEY] = { swipe: swipeOf(msg), jobs };
}
function clearAppearJob(msg, id, key) {
    const block = msg.extra?.[APPEAR_KEY];
    if (!block || (block.swipe ?? 0) !== swipeOf(msg)) return;
    const jobs = (block.jobs ?? []).filter(j => !(j.id === id && j.key === key));
    if (jobs.length) msg.extra[APPEAR_KEY] = { swipe: swipeOf(msg), jobs };
    else delete msg.extra[APPEAR_KEY];
}

/** Same bound as a map-change question: two tries, then a visible failure. */
export const APPEARANCE_TRIES = 2;
/** This call owns the wait. A late answer is ignored even when the provider cannot abort. */
const appearEpoch = new WeakMap();
const appearFlights = new Map(); // `${msgId}|${id}|${key}` -> token
const newToken = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
/** A swipe or a newer rewrite makes an in-flight answer stale. */
export function invalidateAppearance(msg) {
    if (!msg) return;
    appearEpoch.set(msg, (appearEpoch.get(msg) ?? 0) + 1);
    bumpEpoch(msg);
}
const epochOf = msg => appearEpoch.get(msg) ?? 0;
const flightKey = (msgId, id, key) => `${msgId}|${id}|${key}`;
/** A working job whose call is gone (reload, crash) becomes a failed one so Retry can show. */
export function abandonStuckAppearance(msg) {
    const jobs = appearJobs(msg);
    let changed = false;
    for (const j of jobs) {
        if (j.status !== 'working') continue;
        const live = [...appearFlights.values()].includes(j.token);
        if (live) continue;
        setAppearJob(msg, { ...j, status: 'failed', kind: 'abandoned', reason: 'the rewrite stopped before it finished' });
        changed = true;
    }
    return changed;
}
/** Latest appearance job for one person on the swipe now showing, or null. */
export function appearanceJobFor(chat, id) {
    for (let i = (chat?.length ?? 0) - 1; i >= 0; i--) {
        abandonStuckAppearance(chat[i]);
        const jobs = appearJobs(chat[i]).filter(j => j.id === id);
        if (jobs.length) return { msg: i, ...jobs[jobs.length - 1] };
    }
    return null;
}

/** Recompose an unresolved live appearance. Does not create an owner or a cache row.
 * Rebuild appearance for NPCs that need the model. Pass `ids` to limit (e.g. just-stamped);
 * otherwise every present person with a pending appearance. Off-screen expiry waits until
 * someone is present (prepareNpcs / a later call with no ids filter).
 */
async function ensureAppearanceRebuilds(msgId, { ids = null, timeout = null, noTimeout = false } = {}) {
    const chat = ctx().chat ?? [];
    const msg = chat[msgId];
    if (!msg || !isOn()) return;
    const pack = castPack()?.npcs ?? [];
    let targets;
    if (ids?.length) {
        targets = ids.map(id => appearanceNpc(chat, msgId, pack, id)).filter(Boolean);
    } else {
        // Pending people only, with or without a player location. A resolved person is not asked,
        // so this is not a fan-out over the cast. The cast viewer shows these same fields.
        const frame = framesOf(chat, msgId, pack, i => npcClock(chat, i)).at(-1);
        targets = [...(frame?.values() ?? [])].filter(n => n.appearanceHow === 'pending' || n.looksHow === 'pending');
    }
    abandonStuckAppearance(msg);
    const elapsed = npcClock(chat, msgId).elapsed;
    for (const npc of targets) {
        const pin = npc.pinned || { body: npc.base?.body ?? '', outfit: npc.base?.outfit ?? '' };
        if (npc.appearanceHow === 'pending' || npc.looksHow === 'pending') {
            const wrote = await recompose(chat, { npc: npc.id, at: msgId, baseline: pin, name: npc.name, elapsed, timeout: noTimeout ? 0 : timeout, noTimeout }); // name-ok: masked in the owners prompt builder
            if (wrote?.msg) syncSwipeExtra(wrote.msg);
        }
    }
}


/** Chat card and the map channel both call this. Appearance changes recompose afterwards. */
async function settleNpc(chat, identity, decisionRev, action, payload = {}) {
    const end = Math.max(0, (chat?.length ?? 1) - 1);
    const elapsed = Number.isFinite(payload.elapsed) ? payload.elapsed : (calendarLib ? npcClock(chat, end).elapsed : NaN);
    const host = (chat ?? []).find(m => (m?.extra?.worldscrawl_npc ?? []).some(s => s && (s.owner === identity?.owner || s.identity?.owner === identity?.owner)));
    const at = Math.max(0, (chat ?? []).indexOf(host));
    if (action === 'retry' && identity?.owner) {
        const filled = await fillCandidate(chat, identity, { baseline: npcAt(chat, end, castPack()?.npcs ?? [], identity.npc)?.pinned, name: identity.npc, elapsed: Number.isFinite(elapsed) ? elapsed : null });
        try { if (host) syncSwipeExtra(host); await ctx().saveChat?.(); renderPatchCards(); broadcastMapState(); } catch (e) { console.warn('[WorldScrawl] npc decision refresh', e?.message || e); }
        return filled;
    }
    const res = decideNpc(chat, identity, decisionRev, action, { ...payload, elapsed });
    // 4-G (Q5): a person's Looks is rebuilt once, after the last of their pending cards on this message is decided
    // (approved or discarded); deciding one card while another for them is still pending waits for it.
    const decided = action === 'approve' || (action === 'discard' && (identity?.domain === 'appearance' || identity?.domain === 'baseline'));
    const siblingPending = decided && !!host && (host.extra?.worldscrawl_npc ?? []).some(s => s && s.id === identity?.npc && isOwnerStamp(s) && s.candidate && s.off !== true
        && (s.owner || s.identity?.owner) !== identity?.owner && (s.swipe ?? 0) === (host.swipe_id ?? 0));
    const touch = (action === 'undo' || action === 'off' || action === 'on' || decided) && !siblingPending;
    const appearance = identity?.domain === 'appearance' || identity?.domain === 'baseline' || identity?.npc;
    if (res?.refill && identity?.owner && Number.isFinite(elapsed)) {
        const live = npcAt(chat, end, castPack()?.npcs ?? [], identity.npc, i => npcClock(chat, i));
        await fillCandidate(chat, identity, { baseline: live?.pinned || { body: '', outfit: '' }, name: live?.name || identity.npc, elapsed });
    } else if (res?.ok && touch && appearance && identity?.npc) {
        const live = npcAt(chat, end, castPack()?.npcs ?? [], identity.npc, i => npcClock(chat, i));
        const wrote = await recompose(chat, { npc: identity.npc, at, baseline: live?.pinned || { body: live?.base?.body ?? '', outfit: live?.base?.outfit ?? '' }, name: live?.name || identity.npc, elapsed });
        if (wrote?.msg) syncSwipeExtra(wrote.msg);
    }
    // 5A: the person's other pending cards (this message or any other) follow the decision, after any recompose, so a
    // rebase can use the text it just wrote. A really stale one shows "Preparing…" and is asked again.
    if ((res?.ok || res?.removed) && ['approve', 'discard', 'off', 'on', 'undo'].includes(action) && identity?.npc) {
        // Each card at its own message's time and with that message's person (Ast round 3), as its own fill was.
        const { refill, touched } = refreshSiblings(chat, identity, i => (calendarLib ? npcClock(chat, i).elapsed : NaN));
        for (const m of touched) syncSwipeExtra(m);
        if (refill.length) {
            try { renderPatchCards(); } catch (e) { console.warn('[WorldScrawl] npc sibling refresh', e?.message || e); }
            for (const sib of refill) {
                const live = npcAt(chat, sib.index, castPack()?.npcs ?? [], identity.npc, i => npcClock(chat, i));
                await fillCandidate(chat, sib.identity, { baseline: live?.pinned || { body: '', outfit: '' }, name: live?.name || identity.npc, elapsed: sib.elapsed }).catch(e => { console.warn('[WorldScrawl] npc sibling refill', e); return null; });
            }
            for (const m of touched) syncSwipeExtra(m);
        }
    }
    try {
        if (host) syncSwipeExtra(host);
        await ctx().saveChat?.();
        await applyFacts();
        renderPatchCards();
        broadcastMapState();
    } catch (e) { console.warn('[WorldScrawl] npc decision refresh', e?.message || e); }
    return res;
}

// ---- LD-20 item 9: ending a temporary change early (End now, Undo end)
/** Every end stamp for `owner` on each message's shown swipe: [{stamp, index}] in chat order. */
function endsFor(chat, owner) {
    const out = [];
    (chat ?? []).forEach((m, index) => {
        for (const s of stampsOn(m, m?.swipe_id ?? 0)) if (isOwnerStamp(s) && s.committed?.op === 'end' && s.committed.endsOwner === owner && s.off !== true) out.push({ stamp: s, index });
    });
    return out;
}
/** Where a change was ended early, as its card says it: {time, message, index} of its end (the earliest), or null. */
function effectEndedAt(chat, owner) {
    const [e] = endsFor(chat, owner);
    if (!e) return null;
    const d = gameDateAt(e.index, chat);
    return { time: d?.time || `${Math.round((Number(e.stamp.start) || 0) / 60)} min in`, message: e.index, index: e.index };
}
/** True when `owner` is a temporary change of person `npc` still in force at the end of the chat (End now is offered). */
function canEndEffect(chat, npc, owner) {
    const last = (chat?.length ?? 0) - 1;
    if (last < 0) return false;
    const elapsed = npcClock(chat, last).elapsed;
    return liveOps(personOps(chat, npc), elapsed).some(s => s.owner === owner && Number(s.lasts) > 0);
}
/** The committed end owner for `target` (a live owner stamp), starting at `start`. Its own owner; the target is never rewritten. */
function endOwner(target, { start, msg, source }) {
    const c = target.committed ?? {};
    const o = makeOwner({ id: target.id, op: 'end', target: c.target || target.target || 'appearance', intent: c.intent || target.intent || '', start,
        chatId: ctx().chatId ?? ctx().getCurrentChatId?.() ?? '', message: messageKey(msg), swipe: swipeOf(msg), source });
    o.committed = { kind: 'appearance', op: 'end', target: o.target, text: '', where: '', intent: o.intent, endsOwner: target.owner };
    o.endsOwner = target.owner;
    o.candidate = null;
    o.contentId = contentIdOf(o.committed, start, null);
    return o;
}
/**
 * End now: the player stops a temporary change on the latest message, at that message's game time (RISK 4). No review card.
 * The look is recomposed from the changes still in force (a model call only when a full rewrite's input changed).
 */
async function endEffectNow(chat, identity) {
    const last = (chat?.length ?? 0) - 1, latest = chat?.[last];
    const npc = identity?.npc, owner = identity?.owner;
    if (!latest || !npc || !owner) return { ok: false, error: 'Nothing to end.' };
    if (!canEndEffect(chat, npc, owner)) return { ok: false, error: 'Only a temporary change that is still in force can be ended.' };
    const target = personOps(chat, npc).find(s => s.owner === owner);
    const start = npcClock(chat, last).elapsed;
    const stamp = endOwner(target, { start: Number.isFinite(start) ? start : 0, msg: latest, source: 'player' });
    stamp.by = 'player';
    addNpcStamp(latest, stamp);
    syncSwipeExtra(latest);
    const live = npcAt(chat, last, castPack()?.npcs ?? [], npc, i => npcClock(chat, i));
    const wrote = await recompose(chat, { npc, at: last, baseline: live?.pinned || { body: live?.base?.body ?? '', outfit: live?.base?.outfit ?? '' }, name: live?.name || npc, elapsed: start });
    if (wrote?.msg) syncSwipeExtra(wrote.msg);
    try { await ctx().saveChat?.(); await applyFacts(); renderPatchCards(); broadcastMapState(); } catch (e) { console.warn('[WorldScrawl] end now refresh', e?.message || e); }
    return { ok: true, index: last, start, owner: stamp.owner };
}
/** Undo end: the end stamps for this change go (each through its own Undo); the change runs until its own end again. */
async function undoEffectEnd(chat, identity) {
    const ends = endsFor(chat, identity?.owner);
    if (!ends.length) return { ok: false, error: 'This change was not ended early.' };
    let res = null;
    for (const { stamp } of ends) res = await settleNpc(chat, stamp.identity, stamp.decisionRev, 'undo', {});
    return res ?? { ok: false };
}

function retryAppearance(msgId, npcId, key, { noTimeout = false } = {}) {
    const msg = ctx().chat?.[msgId];
    if (!msg) return Promise.resolve({ ok: false, error: 'That message is gone.' });
    const guard = `appear:${msgId}:${npcId}:${key || ''}`;
    return once(guard, async () => {
        invalidateAppearance(msg);
        for (const k of [...appearFlights.keys()]) if (k.startsWith(`${msgId}|${npcId}|`)) appearFlights.delete(k);
        if (key) clearAppearJob(msg, npcId, key);
        else for (const j of appearJobs(msg).filter(j => j.id === npcId)) clearAppearJob(msg, npcId, j.key);
        syncSwipeExtra(msg);
        await ensureAppearanceRebuilds(msgId, { ids: [npcId], noTimeout });
        // The narrator reads the rebuilt look from the next prompt on: refresh its facts and the cards now.
        await ctx().saveChat?.();
        await applyFacts();
        renderPatchCards();
        return { ok: true };
    }).then(r => r ?? { ok: false, error: 'Already retrying.' });
}


/**
 * One small model call for a stale gist, then an Approve card (a lasting set on appearance.gist).
 * Writes nothing until the player Approves.
 */
async function rewriteStaleGist(chat, { id, name, elapsed, timeout } = {}) {
    const c = ctx();
    const ch = chat ?? c.chat ?? [];
    const end = Math.max(0, ch.length - 1);
    const at = Number.isFinite(elapsed) ? elapsed : npcClock(ch, end).elapsed;
    if (!Number.isFinite(at)) return { ok: false, error: 'The game clock is not available yet. Try again once it has loaded.' };
    const live = npcAt(ch, end, castPack()?.npcs ?? [], id, i => npcClock(ch, i));
    if (!live) return { ok: false, error: 'That person is not in this chat.' };
    if (!live.staleGist) return { ok: false, error: 'The gist is not stale.' };
    const asked = await askRewriteGist(name || live.name, { gist: live.appearance?.gist ?? live.looks ?? '', features: live.appearance?.features ?? {}, notes: live.appearance?.notes ?? live.body ?? '' }, timeout); // name-ok: masked in the owners prompt builder
    if (!asked.ok) return { ok: false, error: asked.reason || 'The model did not return a gist.' };
    const msg = ch[end];
    const owner = makeOwner({
        id, op: 'set', target: 'appearance.gist', text: asked.gist, intent: 'rewrite gist',
        lasts: null, start: at, chatId: c.chatId ?? c.getCurrentChatId?.() ?? '', message: messageKey(msg), swipe: swipeOf(msg), source: 'gist_rewrite', why: 'stale gist rewrite',
    });
    owner.candidate.epoch = ownerEpoch(msg);
    addNpcStamp(msg, owner);
    const filled = await fillCandidate(ch, owner.identity, { baseline: live.pinned, name: name || live.name, elapsed: at, timeout }); // name-ok: masked in the owners prompt builder
    if (!filled?.ok) {
        msg.extra[NPC_KEY] = (msg.extra[NPC_KEY] ?? []).filter(s => s?.owner !== owner.owner);
        if (!msg.extra[NPC_KEY]?.length) delete msg.extra[NPC_KEY];
        return { ok: false, error: filled?.error || 'The rewrite card could not be prepared.' };
    }
    await c.saveChat?.();
    renderPatchCards();
    return { ok: true, identity: owner.identity, gist: asked.gist };
}

/** One model call that proposes feature keys from prose notes. Writes nothing; the editor shows Approve / Adjust / Discard. */
async function splitIntoFeatures({ name = '', notes = '', features = {}, timeout } = {}) {
    if (!String(notes ?? '').trim()) return { ok: false, error: 'There are no notes to split.' };
    const asked = await askSplitFeatures({ name, notes, features }, timeout);
    if (!asked.ok) return { ok: false, error: asked.reason || 'The model did not return feature keys.' };
    return { ok: true, features: asked.features, notes: asked.notes ?? '' };
}

export { checkRememberCard, npcPreview, postExpiryNotices, endEffectNow, undoEffectEnd, effectEndedAt, canEndEffect, endOwner, endsFor, cancelRemember, REMEMBER_KEY, APPEAR_KEY, runFind, alongScopeOf, personScope, resolveAt, whichOne, rememberStory, personExpiryTurn, rememberWith, editExpiryRevert, editKeptAppearance, npcBefore, freshPersonExpiries, personExpiriesIn, setRelOn, addNpcStamp, applyFacts, applyFound, castPack, discardRemember, exportNpc, keepRemember, learnName, learnNameOn, learnSaidNames, loreChain, mapActivity, mapInspect, mapNpcs, lorePersonFor, matchStubLore, maybeSuggest, npcChatEdit, npcClock, npcEnv, offerRemember, prefetchRemember, prepareNpcs, requestLore, retryRemember, toolNpcStamp, ensureAppearanceRebuilds, retryAppearance, appearJobs, decideNpc, fillCandidate, makeOwner, recompose, settleNpc, rewriteStaleGist, splitIntoFeatures };
