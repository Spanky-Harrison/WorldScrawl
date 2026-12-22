// The name portal: every person name the model sees, and every name or id the model (or the player) sends back, goes
// through here. Outbound, a person the player has not learned the name of is their unknownAs ("the landlady"), and the
// model never sees a cast id: it sees a per-chat opaque handle ("p7k2"). Inbound, a handle, id, name, alias or
// unknownAs resolves to one person. Known-ness is read from the folded stamps at a message (never stored), so Undo and
// Turn off on a name stamp take effect at once. Pure: no DOM, fetch or model calls.

import { npc } from './shared.mjs';

const { nameIn, normName, checkStoredText, isDistinctiveUnknownAs, canHear } = npc;
export { isDistinctiveUnknownAs, canHear };

// The wiring scene.mjs gives the portal: the chat's Reveal names switch, the handle salt (the chat), the map's
// place names (left untouched by masking: "Hesk's Room" is a place, not a person), and the cast as it is now (people).
// figure (M3d): the figure label for a person, from npc.mjs figureOf ({label, word, inView} or null); the second argument says whether the in-view walk is needed (only someone the player knows).
// self (P1b): the cast id of the character the player controls (or null): they always know their own name.
export const DIRECTOR = '__director__';
let wiring = { reveal: () => false, salt: () => '', places: () => [], people: () => [], figure: () => null, self: () => null, director: () => false };
export function configureNames(w = {}) { wiring = { ...wiring, ...w }; }
const safe = (f, d) => { try { return f() ?? d; } catch { return d; } };
export const revealNames = () => !!safe(wiring.reveal, false);
/** P1b-2: the cast id of the character the player controls (V), or null. Knowledge and relations default to them. */
export const selfId = () => safe(wiring.self, null);
/** P4: true when viewing in Director mode (explicit false / DIRECTOR, or null when director wiring is active). */
export const isDirectorViewer = (viewer = null) => viewer === false || viewer === DIRECTOR || (viewer == null && !!safe(wiring.director, false));

/** P2a: resolve a viewer (person object or cast id; defaults to selfId()) against `people` or wired people. */
function viewerRecord(viewer, people = null) {
    if (viewer && typeof viewer === 'object') return { rec: viewer, carded: true };
    const id = typeof viewer === 'string' && viewer ? viewer : selfId();
    if (!id) return null;
    const list = Array.isArray(people) && people.length ? people : safe(wiring.people, []);
    const found = list.find(p => p?.id === id);
    return found ? { rec: found, carded: true } : { rec: { id, relations: {} }, carded: false };
}
// P2a: directional knowledge — for a carded viewer, viewer.relations[target.id].knows; for an uncarded id (e.g. a deleted
// protagonist file or uncarded fixture id), target.knownBy[viewerId] (kept separate from target.relations[viewerId]).
function knowsRow(n, viewer = selfId(), people = null) {
    const v = viewerRecord(viewer, people);
    if (!v || !n?.id) return { state: 'unmet', at: null, by: '' };
    if (v.carded) return v.rec.relations?.[n.id]?.knows ?? { state: 'unmet', at: null, by: '' };
    return n.knownBy?.[v.rec.id] ?? { state: 'unmet', at: null, by: '' };
}

/**
 * Whether `viewer` (a cast id or person record; defaults to V) knows person n's name, and why. Known when Reveal names
 * is on, when n is viewer themselves, when viewer's relation row toward n says 'named' (starting cast row, npc_name,
 * [remember], or /ws-know), or when the card has no unknownAs (nothing else to call them).
 */
export function knows(n, viewer = selfId(), people = null) {
    if (isDirectorViewer(viewer)) return { known: true, reason: 'known: director mode' };
    if (revealNames()) return { known: true, reason: 'known: Reveal names is on' };
    const v = viewerRecord(viewer, people);
    if (n?.id && v?.rec?.id && n.id === v.rec.id) return { known: true, reason: 'known: their own name' };
    const r = knowsRow(n, viewer, people);
    if (r.state === 'named') return { known: true, reason: `known: ${r.by}` };
    if (!n?.unknownAs) return { known: true, reason: 'known: no unknownAs on the card' };
    return { known: false, reason: `not known: shown as "${n.unknownAs}"` };
}
const isKnown = (p, viewer = null, people = null) => (isDirectorViewer(viewer) || revealNames() ? true : viewer == null && p?.known && typeof p.known === 'object' ? p.known.known !== false : knows(p, viewer ?? selfId(), people).known);

// P3a: directional sees-through state — for a carded viewer, viewer.relations[target.id].sees; for an uncarded id, target.seenBy[viewerId].
function seesRow(n, viewer = selfId(), people = null) {
    const v = viewerRecord(viewer, people);
    if (!v || !n?.id) return { value: false, at: null, by: '' };
    if (v.carded) return v.rec.relations?.[n.id]?.sees ?? { value: false, at: null, by: '' };
    return n.seenBy?.[v.rec.id] ?? { value: false, at: null, by: '' };
}
/** P3a: whether `viewer` has explicitly seen through p's disguise/concealment (via npc_unmask or editor), or is p themselves. */
export function hasSeenThrough(p, viewer = selfId(), people = null) {
    if (!p?.id) return false;
    if (isDirectorViewer(viewer)) return true;
    const v = viewerRecord(viewer, people);
    if (v?.rec?.id && p.id === v.rec.id) return true;
    return seesRow(p, viewer, people)?.value === true;
}

/** M3d / P3a: the figure label the portal has for p from `viewer`'s point of view (an explicit disguise, or full concealment): {label, word, inView, disguise}, or null. */
export const figureFor = (p, view = true, viewer = null) => (p ? safe(() => wiring.figure(p, { view, viewer: typeof viewer === 'string' ? viewer : viewer?.id ?? null }), null) : null);

/**
 * P3a (§4.1): whether p is masked behind a figure label (disguised or fully concealed) to `viewer`:
 * true when p has a figure label AND viewer has neither explicitly seen through it (sees) nor (for non-disguise full
 * concealment) witnessed it begin in view while knowing them.
 */
export function isFigureMasked(p, viewer = null, people = null) {
    if (!p) return false;
    if (isDirectorViewer(viewer)) return false;
    const vId = viewer == null ? selfId() : typeof viewer === 'string' ? viewer : viewer?.id ?? null;
    if (vId && p.id === vId) return false;
    if (hasSeenThrough(p, viewer ?? selfId(), people)) return false;
    const k = isKnown(p, viewer, people);
    const f = figureFor(p, k, vId);
    return !!(f?.label && !(k && f.inView));
}

/**
 * M3d / P3a: the words p's real names are masked behind for `viewer` (default V), or null when they are not: the figure
 * label while disguised or concealed and not seen through (via sees or in-view), else unknownAs while the name is unknown.
 * Reveal names makes every name known; it does not lift the figure label of someone not seen through.
 */
export function maskedAs(p, viewer = null, people = null) {
    if (!p) return null;
    if (isDirectorViewer(viewer)) return null;
    const vId = viewer == null ? selfId() : typeof viewer === 'string' ? viewer : viewer?.id ?? null;
    if (vId && p.id === vId) return null;
    const k = isKnown(p, viewer, people);
    const sees = hasSeenThrough(p, viewer ?? selfId(), people);
    const f = figureFor(p, k || sees, vId);
    if (f?.label && !sees && !(k && f.inView)) return f.label;
    return p?.unknownAs && !k ? p.unknownAs : null;
}
/**
 * M4 / P3a (t639u, N5): who a disguised or concealed person really is, for the narrator (never for the player): null unless
 * p is masked behind a figure label to `viewer` (not seen through). Always carries p's real name (the narrator knows who it is).
 * {as, who, real}.
 */
export function secretIdentity(p, viewer = null, people = null) {
    if (!p) return null;
    if (isDirectorViewer(viewer)) return null;
    const vId = viewer == null ? selfId() : typeof viewer === 'string' ? viewer : viewer?.id ?? null;
    if (vId && p.id === vId) return null;
    if (hasSeenThrough(p, viewer ?? selfId(), people)) return null;
    const known = isKnown(p, viewer, people);
    const f = figureFor(p, known, vId);
    if (!f?.label || (known && f.inView)) return null;
    return { as: f.label, who: p.name || 'someone', real: true }; // name-ok: the narrator's identity line (t639u)
}
/**
 * The name the model may use for p from `viewer`'s point of view (default V): the real name once viewer knows it, else
 * unknownAs. M3d / P3a: disguised or concealed and not seen through, the figure label replaces it; seen through (sees or
 * known-and-in-view), the base name (real name or unknownAs) with the figure word ("Hesk, cloaked" / "Hesk, disguised").
 */
export function shownName(p, viewer = null, people = null) {
    if (!p) return 'someone';
    if (isDirectorViewer(viewer)) return p.name || 'someone';
    const vId = viewer == null ? selfId() : typeof viewer === 'string' ? viewer : viewer?.id ?? null;
    const k = isKnown(p, viewer, people);
    const base = k || !p.unknownAs ? (p.name || 'someone') : p.unknownAs;
    if (vId && p.id === vId) return base;
    const sees = hasSeenThrough(p, viewer ?? selfId(), people);
    const f = figureFor(p, k || sees, vId);
    if (f?.label) return (sees || (k && f.inView)) ? [base, f.word].filter(Boolean).join(', ') : f.label;
    return base;
}

// ---- Opaque handles: stable per chat (salted with the chat), never the cast id.
function fnv(text) {
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(36);
}
/** The handle the model sees for cast id `id` in this chat. */
export function handleOf(id) {
    if (!id) return '';
    return `p${fnv(`${safe(wiring.salt, '')}|${id}`).slice(0, 4)}`;
}
/** "the landlady [p7k2]" / "Hesk [p7k2]": how a prompt names a person it lists. */
export const labelOf = (p, viewer = null, people = null) => `${shownName(p, viewer, people)} [${handleOf(p?.id)}]`;

// ---- Inbound: text, handle or id -> one person.
const ARTICLE = /^(?:the|a|an) /;
const bareName = s => normName(s).replace(ARTICLE, '');
const namesOf = p => [p?.name, ...(Array.isArray(p?.aliases) ? p.aliases : [])].filter(x => typeof x === 'string' && x.trim());

/** Words that end the person part of what was typed: "the landlady behind the bar" is "the landlady". */
const PLACE_WORD = /\s+(?:behind|beside|by|near|next|at|in|inside|outside|on|under|over|with|from|across|around|among|between|into|through|toward|towards|upstairs|downstairs)\b.*$/;
/**
 * The person `text` means in `people`: an opaque handle or a cast id first, then an exact name, alias or unknownAs
 * (with or without "the"), then a name or alias contained either way, or an unknownAs that starts with the typed words
 * ("guard" -> "guard captain", never "guard captain" -> "guard"). Still nobody: the same with the text cut at its first
 * place word ("the landlady behind the bar" -> "the landlady"). Null when none or several match: no match rather than
 * the wrong person. A made-up id ("mo-ran", "elara") is read as text.
 */
export function findPerson(text, people, scope = null) {
    return resolvePerson(text, people, scope).person;
}
/**
 * findPerson with its reasons (R7). `scope` (personScope in scene.mjs: the player's place and the clock at the message
 * being resolved) breaks a text match that is not unique by the scope ladder (scopeLevel); without it, several matches
 * are null as before. {person, tie: [people equally near] when no guess was made, level, biased: the ladder chose}.
 * Handles and ids never reach the ladder.
 */
export function resolvePerson(text, people, scope = null) {
    const none = { person: null, tie: [], level: null, biased: false };
    const raw = String(text ?? '').trim();
    if (!raw) return none;
    const list = [...(people ?? [])].filter(Boolean);
    const byHandle = list.filter(p => handleOf(p.id) === raw);
    if (byHandle.length === 1) return { ...none, person: byHandle[0] };
    const byId = list.find(p => p.id === raw);
    if (byId) return { ...none, person: byId };
    const said = raw.replace(/[_-]+/g, ' ');
    const hit = matchSaid(said, list, scope);
    if (hit) return hit;
    const cut = said.replace(PLACE_WORD, '').trim();
    return (cut && cut !== said ? matchSaid(cut, list, scope) : null) ?? none;
}
/**
 * The scope ladder (R7): how far `place` is from the player's room `here`. 0 the same room, 1 the same subregion (the
 * `region:sub` prefix), 2 the same region (the `region` prefix), 3 elsewhere or unknown. An area or region address
 * counts at its own level ("riverton:docks" is 1 from any Docks room).
 */
export function placeLevel(here, place) {
    const h = String(here ?? '').trim(), p = String(place ?? '').trim();
    if (!h || !p) return 3;
    if (h === p) return 0;
    const sub = a => a.split('/')[0], region = a => a.split(':')[0];
    if (sub(h).includes(':') && sub(h) === sub(p)) return 1;
    return region(h) === region(p) ? 2 : 3;
}
/** A person's level from `here`: the place they are in or due at now, else their anchors (job, schedule places) one level wider. */
export function scopeLevel(here, { now = [], anchors = [] } = {}) {
    return Math.min(3, ...now.map(a => placeLevel(here, a)), ...anchors.map(a => placeLevel(here, a) + 1));
}
/**
 * One person for the words `said`: {person, tie, level, biased}, a tie (no guess: stop) with person null, or undefined
 * for no match. With a scope, both tiers are gathered first. A proper name (real name or saved alias) typed exactly wins
 * outright when one person has it, wherever they are; several are ranked by level. Otherwise (generic labels: a bare
 * unknownAs, and loose matches) someone in the player's room wins at either tier (exact before loose among them); then
 * exact beats loose at every wider level, and the nearest level of that tier wins.
 */
function matchSaid(said, list, scope = null) {
    const key = normName(said), bare = bareName(said);
    if (!key) return undefined;
    const exact = list.filter(p => namesOf(p).some(n => normName(n) === key) || (p.unknownAs && bareName(p.unknownAs) === bare));
    const starts = d => { const b = bareName(d); return b === bare || b.startsWith(`${bare} `); };
    const looseOf = () => list.filter(p => !exact.includes(p) && (namesOf(p).some(n => nameIn(said, n) || nameIn(n, said)) || (p.unknownAs && bare && !ARTICLE.test(`${bare} `) && starts(p.unknownAs))));
    const one = (person, extra = {}) => ({ person, tie: [], level: null, biased: false, ...extra });
    const tie = (people, level = null) => ({ person: null, tie: people, level, biased: false });
    if (!scope?.levelOf) {
        if (exact.length === 1) return one(exact[0]);
        if (exact.length > 1) return tie(exact);
        const loose = looseOf();
        return loose.length === 1 ? one(loose[0]) : loose.length > 1 ? tie(loose) : undefined;
    }
    const loose = looseOf();
    if (exact.length + loose.length === 0) return undefined;
    if (exact.length + loose.length === 1) return one(exact[0] ?? loose[0]);
    const level = new Map([...exact, ...loose].map(p => [p, scopeOfPerson(scope, p)]));
    // A proper name (the real name or a saved alias, typed exactly) names that person wherever they are: one such hit wins
    // outright; several are ranked by the ladder. Only generic labels (a bare unknownAs) and loose matches are read by
    // the room first. Unlearned real names still match here (inbound only; nothing is shown).
    const proper = list.filter(p => namesOf(p).some(n => normName(n) === key));
    if (proper.length === 1) return one(proper[0], { level: level.get(proper[0]) });
    let pool, best;
    if (proper.length > 1) {
        best = Math.min(...proper.map(p => level.get(p)));
        pool = proper.filter(p => level.get(p) === best);
        return pool.length === 1 ? one(pool[0], { level: best, biased: true }) : tie(pool, best);
    }
    const room = [...exact, ...loose].filter(p => level.get(p) === 0);
    if (room.length) { best = 0; const e = room.filter(p => exact.includes(p)); pool = e.length ? e : room; }
    else {
        const tier = exact.length ? exact : loose;
        best = Math.min(...tier.map(p => level.get(p)));
        pool = tier.filter(p => level.get(p) === best);
    }
    return pool.length === 1 ? one(pool[0], { level: best, biased: true }) : tie(pool, best);
}
const scopeOfPerson = (scope, p) => { try { const l = scope.levelOf(p); return Number.isFinite(l) ? l : 3; } catch { return 3; } };

// ---- Learning a name.
// P2a (§2.4, Ast R1 #6): straight "..." or curly “...” on the same line; an unclosed quote runs to the end of the line.
// Single quotes and apostrophes never count.
const QUOTED = /"([^"\n]*)(?:"|$)|“([^”\n]*)(?:”|$)/gm;
/** The spoken parts of a line or reply: text inside double quotes (straight or curly, per line; unclosed runs to EOL). */
export function spokenParts(text) {
    const out = [];
    for (const m of String(text ?? '').matchAll(QUOTED)) out.push(m[1] ?? m[2] ?? '');
    return out;
}
/** Does `heard` name p (their real name or an alias, whole words)? */
export const isNameOf = (p, heard) => !!normName(heard) && namesOf(p).some(n => normName(n) === normName(heard) || nameIn(heard, n));

/**
 * The rules a model-sourced name learn must pass for `learner` (defaults to V): `person` resolved, is not learner,
 * is present (unless `saidOnly`), learner does not know the name yet, `heard` is their name or an alias, and that name
 * was spoken in this exchange. For V (`learner === v`), anywhere in V's line `said` or quoted speech in `story` counts.
 * For another character present (`learner !== v`), ONLY quoted speech in `said` or `story` counts (Ast R1 #6).
 */
export function judgeLearn({ person, learner = selfId(), v = selfId(), people = null, present = [], heard = '', said = '', story = '', saidOnly = false } = {}) {
    if (!person) return { ok: false, reason: 'no saved person matched' };
    const lInfo = viewerRecord(learner, people ?? present);
    const lRec = lInfo?.rec ?? null;
    const lId = lRec?.id ?? null;
    if (lId && person.id === lId) return { ok: false, reason: `${person.name} already knows their own name` };
    if (!saidOnly && !present.some(p => p.id === person.id)) return { ok: false, reason: `${person.name} is not here` };
    const isV = !lId || (!!v && lId === v);
    const whoLabel = isV ? 'the player' : (lRec?.name || lId);
    if (!isV && !present.some(p => p.id === lId)) return { ok: false, reason: `${whoLabel} is not here` };
    // P6/M6b (#11): "present" for hearing excludes anyone who cannot hear (unconscious, asleep, deafened, gagged, too far, dead/missing).
    if (lRec && (lRec.status === 'dead' || lRec.status === 'missing')) return { ok: false, reason: `${whoLabel} is ${lRec.status}` };
    if ((!saidOnly || !isV) && lRec && !canHear(lRec)) return { ok: false, reason: `${whoLabel} cannot hear right now` };
    if (knowsRow(person, learner, people ?? present).state === 'named' || !person.unknownAs) return { ok: false, reason: `${whoLabel} already knows ${person.name}'s name` };
    if (!isNameOf(person, heard)) return { ok: false, reason: `"${String(heard ?? '').trim()}" is not ${person.name}'s name` };
    const name = namesOf(person).find(n => nameIn(heard, n) || normName(n) === normName(heard)) ?? heard;
    const saidChunks = isV ? [String(said ?? '')] : spokenParts(said);
    const spoken = [...saidChunks, ...(saidOnly ? [] : spokenParts(story))].some(t => nameIn(t, name));
    if (!spoken) return { ok: false, reason: saidOnly ? `${whoLabel} did not ${isV ? 'say' : 'hear'} ${person.name}'s name` : `${person.name}'s name was not said in dialogue` };
    return { ok: true, reason: saidOnly ? (isV ? 'said by the player' : 'heard in dialogue') : 'introduced in dialogue' };
}

// ---- Outbound text.
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const capFirst = s => s.charAt(0).toUpperCase() + s.slice(1);
const NPC_TOKEN = /\{\{\s*npc(!?)\s*:\s*([^{}\s]*)\s*\}\}/gi;
const nameRe = (n, flags = '') => new RegExp(`(?<![\\p{L}\\p{N}_])${esc(n.trim())}(?![\\p{L}\\p{N}_])`, `u${flags}`);
/** Is the match at `at` inside one of the map's place names ("Hesk's Room")? */
function inPlace(all, at, m) {
    return safe(wiring.places, []).some(pl => typeof pl === 'string' && pl.includes(m) && (() => { const i = all.lastIndexOf(pl, at); return i >= 0 && i <= at && i + pl.length >= at + m.length; })());
}

/**
 * Engine text for the model: every real name or alias of a person in `people` the player does not know becomes their
 * unknownAs (exact, case-sensitive, whole words; capitalized at a sentence start; place names are left alone), then
 * {{npc:id}} tokens render as the shown name and {{npc!:id}} (the portal's own gated line only) as the real name.
 * Unknown token ids render as the bare id ("someone" when empty) and go to `onUnknown`. `keepGate` leaves {{npc!:id}}
 * as is, for a block that is masked again at the prompt choke point (applyFacts).
 */
export function maskText(text, people, { onUnknown = null, keepGate = false, viewer = null, holder = null } = {}) {
    const list = [...(people ?? [])].filter(p => p?.id);
    const byId = new Map(list.map(p => [String(p.id).toLowerCase(), p]));
    const tokens = [];
    // Tokens out first (so masking never touches an id), back in last.
    let out = String(text ?? '').replace(NPC_TOKEN, (all, bang, id) => {
        const p = byId.get(String(id).toLowerCase());
        if (bang && keepGate) { tokens.push(all); return `\u0001${tokens.length - 1}\u0001`; }
        let v;
        if (p) v = bang ? (p.name || id) : shownName(p, viewer, list);
        else { onUnknown?.(id); v = id || 'someone'; }
        tokens.push(v);
        return `\u0001${tokens.length - 1}\u0001`;
    });
    // P3b (§2.6): [id|disguised] is storage-only and never shown to a model.
    out = out.replace(DISGUISED_TOKEN, (_all, id, at, all) => {
        const p = byId.get(String(id).toLowerCase());
        const v = resolveDisguisedToken(p, id, holder, viewer, list, all.slice(0, at));
        tokens.push(v);
        return `\u0001${tokens.length - 1}\u0001`;
    });
    for (const p of list) {
        const as = maskedAs(p, viewer, list);
        if (!as) continue;
        // P3a (§4.4): a disguised/figure-masked person's unknownAs is masked behind their figure label too (never leaks "the bald smith" onto a shrouded figure).
        const figUnknown = isFigureMasked(p, viewer, list) && p.unknownAs && normName(p.unknownAs) !== normName(as) ? p.unknownAs : null;
        const terms = [...namesOf(p).map(n => ({ n, ci: false })), ...(figUnknown ? [{ n: figUnknown, ci: true }] : [])].sort((a, b) => b.n.length - a.n.length);
        for (const { n, ci } of terms) {
            out = out.replace(nameRe(n, ci ? 'gi' : 'g'), (m, at, all) => {
                if (inPlace(all, at, m)) return m;
                const before = all.slice(0, at);
                return !before.trim() || /[.!?:]\s*$|\n\s*$/.test(before) ? capFirst(as) : as;
            });
        }
    }
    return out.replace(/\u0001(\d+)\u0001/g, (_all, i) => tokens[Number(i)] ?? '');
}

/** maskText against everyone in the cast as they are now: for engine-built side-call text (never story or player text). */
export const maskForModel = (text, opts = {}) => maskText(text, safe(wiring.people, []), opts);

/**
 * Unknown people whose real name or alias is in `text` outside a place name: the choke-point check, run on the final
 * engine block (with the portal's own gated lines taken out). [{id, name}].
 */
export function nameLeaks(text, people, { viewer = null } = {}) {
    const t = String(text ?? '');
    const list = [...(people ?? [])];
    const out = [];
    for (const p of list) {
        const as = maskedAs(p, viewer, list);
        if (!as) continue;
        // P3a (§4.4): also catch a disguised/figure-masked person's unknownAs outside identity/gate lines.
        const figUnknown = isFigureMasked(p, viewer, list) && p.unknownAs && normName(p.unknownAs) !== normName(as) ? p.unknownAs : null;
        const terms = [...namesOf(p).map(n => ({ n, ci: false })), ...(figUnknown ? [{ n: figUnknown, ci: true }] : [])];
        const hit = terms.find(({ n, ci }) => [...t.matchAll(nameRe(n, ci ? 'gi' : 'g'))].some(m => !inPlace(t, m.index, m[0])));
        if (hit) out.push({ id: p.id, name: hit.n });
    }
    return out;
}

/** Does `text` hold `name` as written (exact case, whole words) outside a place name? */
const writesName = (text, name) => { const t = String(text ?? ''); return [...t.matchAll(nameRe(name, 'g'))].some(m => !inPlace(t, m.index, m[0])); };
/**
 * The player-line learn's test: the real name or alias of p (not yet known to the player) that the player's own line
 * `said` uses (whole words, any case) and the narrator wrote earlier in `story` (earlier story replies, quoted or plain;
 * as written: exact case, whole words, outside a place name). The name, or '' when none.
 */
export function saidNameOf(p, said, story = [], { viewer = null, people = null, quotedOnly = false } = {}) {
    if (!p?.unknownAs || isKnown(p, viewer, people)) return '';
    const chunks = quotedOnly ? spokenParts(said) : [String(said ?? '')];
    return namesOf(p).find(n => chunks.some(c => nameIn(c, n)) && (story === null || story.some(t => writesName(t, n)))) ?? '';
}

// ---- P3b (§2.6): storeCheck + [id|disguised] memory markers.
export const DISGUISED_TOKEN = /\[([^\]|\s]+)\|disguised\]/g;

/**
 * P3b (§2.6): stored-text check wired to the name portal's cast, handles, live figures, and places.
 * Resolves optional [h] handles when resolveHandles is true; flags known figure labels or distinctive unknownAs
 * with warnings without rewriting them; leaves bare common noun phrases alone.
 */
export function storeCheck(text, people = null, { resolveHandles = true, figureOf = null } = {}) {
    const list = Array.isArray(people) ? people : safe(wiring.people, []);
    const figFn = typeof figureOf === 'function' ? figureOf : (p => figureFor(p, false));
    return checkStoredText(text, list, { resolveHandles, handleOf, figureOf: figFn, places: safe(wiring.places, []) });
}

function resolveDisguisedToken(p, id, holder, viewer, list, before = '', figureOf = null) {
    if (!p) return id || 'someone';
    const hInfo = holder != null ? viewerRecord(holder, list) : null;
    const hId = hInfo?.rec?.id ?? null;
    const figFn = typeof figureOf === 'function' ? figureOf : ((x, view, v) => figureFor(x, view, v));
    const seen = hId
        ? (hasSeenThrough(p, hInfo.rec, list) || (isKnown(p, hInfo.rec, list) && !!figFn(p, true, hId)?.inView))
        : hasSeenThrough(p, viewer ?? selfId(), list);
    if (seen) {
        if (isDirectorViewer(viewer)) return p.name || id;
        const as = maskedAs(p, viewer, list);
        if (!as) return p.name || id;
        return !before.trim() || /[.!?:]\s*$|\n\s*$/.test(before) ? capFirst(as) : as;
    }
    const lbl = figFn(p, false, hId)?.label || p.figureLabel || p.disguise || p.appearance?.disguise || 'a disguised figure';
    return !before.trim() || /[.!?:]\s*$|\n\s*$/.test(before) ? capFirst(lbl) : lbl;
}

/**
 * P3b (§2.6): stamp [id|disguised] into a memory note on write whenever the memory's holder has not seen through
 * person p's disguise (and has not witnessed the concealment in view). Deterministic, regardless of what the model wrote.
 */
export function markDisguisedMemory(note, holder, people = null, { figureOf = null } = {}) {
    const raw = String(note ?? '');
    if (!raw || !holder) return raw;
    const list = [...(Array.isArray(people) ? people : safe(wiring.people, []))].filter(p => p?.id);
    const hInfo = viewerRecord(holder, list);
    const hId = hInfo?.rec?.id ?? null;
    if (!hId) return raw;
    const figFn = typeof figureOf === 'function' ? figureOf : ((x, view, v) => figureFor(x, view, v));
    const saved = [];
    let out = raw.replace(DISGUISED_TOKEN, all => { saved.push(all); return `\u0002${saved.length - 1}\u0002`; });
    for (const p of list) {
        if (p.id === hId) continue;
        if (hasSeenThrough(p, hInfo.rec, list)) continue;
        const k = isKnown(p, hInfo.rec, list);
        const f = figFn(p, k, hId);
        if (!(f?.label && !(k && f.inView))) continue;
        const token = `[${p.id}|disguised]`;
        const terms = namesOf(p).sort((a, b) => b.length - a.length);
        for (const n of terms) {
            out = out.replace(nameRe(n, 'g'), (m, at, all) => (inPlace(all, at, m) ? m : token));
        }
    }
    return out.replace(/\u0002(\d+)\u0002/g, (_all, i) => saved[Number(i)] ?? '');
}

/**
 * P3b (§2.6): render [id|disguised] markers in a memory owned by holder for viewer (default V).
 * Shows p's figure label until holder sees through p, then shows viewer's label for p (or p's real name when viewer === false).
 */
export function renderDisguisedMemory(text, holder, people = null, { viewer = null, figureOf = null } = {}) {
    const raw = String(text ?? '');
    if (!raw.includes('|disguised]')) return raw;
    const list = [...(Array.isArray(people) ? people : safe(wiring.people, []))].filter(p => p?.id);
    const byId = new Map(list.map(p => [String(p.id).toLowerCase(), p]));
    return raw.replace(DISGUISED_TOKEN, (_all, id, at, all) => {
        const p = byId.get(String(id).toLowerCase());
        return resolveDisguisedToken(p, id, holder, viewer, list, all.slice(0, at), figureOf);
    });
}
