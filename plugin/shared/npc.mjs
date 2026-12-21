// Shared by the server plugin and the extension (served at /api/plugins/worldscrawl/shared/npc.mjs). Pure: no DOM, Node or fetch.
// NPC records, stamps and context slices. The server stores nothing during play: a cast file is the
// template, and every change is a stamp on the message (extra.worldscrawl_npc), per swipe.
// A schedule address matches a room still on the live map. A relocate map is followed only when that address is gone. A bad entry is marked, never thrown.
import { slug } from './ids.mjs';
import { anatomyFor, normalizeZones, unknownZones } from './zones.mjs';
import { catalogIndex, checkGarment, layoutOutfit, normTokens } from './outfit.mjs';
export { FEATURE_SYNONYM_GROUPS } from './feature-synonyms.mjs';

export const MEMORY_CAP = 8;

export const DISPOSITIONS = ['hostile', 'unfriendly', 'indifferent', 'friendly', 'helpful'];
/** How well an actor knows another person (starting override in cast files, and play-time fold). */
export const REL_STATES = ['unmet', 'met', 'named'];
/** P6/M6b: whether a person is alive, dead, or missing (default 'alive'). */
export const NPC_STATUSES = ['alive', 'dead', 'missing'];
/** P6/M6b (#11): condition words that prevent hearing spoken dialogue (name crediting). */
export const CANT_HEAR_RE = /\b(?:unconscious|asleep|sleeping|knocked\s+out|out\s+cold|passed\s+out|comatose|coma|deaf|deafened|ears?\s+(?:plugged|stuffed|covered|ringing)|gagged|too\s+far\s+to\s+hear|out\s+of\s+earshot)\b/i;

export const NPC_ID = /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/;

/** The cast file version. A file without `"schema": 2` is rejected (no converter, no backward compatibility). */
export const SCHEMA = 2;
/** The field caps of the v2 record (docs/npc-design.md, "Field caps"). Text caps are characters; list caps are entries. */
export const CAPS = {
    pronouns: 20, kind: 40, role: 80, gist: 160, looks: 160, age: 160, build_detail: 160, gait: 120, disguise: 80, height: 1200, notes: 800,
    features: 12, feature: 200, marks: 12, mark: 200, where: 80, gistFrom: 12, worn: 16, carried: 12, item: 200, outfitNote: 400, dressAs: 120, wearing: 4,
    manner: 400, speech: 400, says: 200, wants: 200, agenda: 240, statusReason: 160, coreFacts: 240, facts: 24, fact: 240, relations: 24, relText: 240, secrets: 12, secret: 240,
    unconfirmed: 24, aliases: 12, effects: 12, effect: 200, effectMinutes: 525600, conditions: 12, condition: 160, conditionMinutes: 525600,
};

const STOP_WORDS = new Set(['a', 'an', 'the', 'and', 'or', 'of', 'in', 'on', 'with', 'her', 'his', 'their', 'its', 'she', 'he', 'they', 'from', 'to', 'at', 'as', 'by', 'for']);

/** The first clause of a prose value (up to the first period, semicolon or ellipsis). */
export function firstClause(text) {
    const s = String(text ?? '').trim();
    if (!s) return '';
    const cut = s.search(/[.;…]|\.{3}/);
    return (cut < 0 ? s : s.slice(0, cut)).replace(/[,]+$/, '').trim();
}

/** Content words for gistFrom overlap: lowercased, stop words and single letters dropped. */
export function contentWords(text) {
    return new Set(String(text ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/).filter(w => w.length > 1 && !STOP_WORDS.has(w)));
}

const featureTextOf = v => (typeof v === 'string' ? v : String(v?.text ?? '')).trim();

/** The appearance fields besides feature keys that "Written from" (appearance.gistFrom) can name. A feature with the same name wins where both exist. */
export const GIST_FIELDS = ['age', 'build', 'size', 'gait', 'marks', 'notes'];

/** The gistFrom key an appearance target path feeds (`appearance.features.hair` -> `hair`, `appearance.build_detail` -> `build`), or ''. */
export function gistKeyOfTarget(target) {
    const t = String(target ?? '');
    if (t.startsWith('appearance.features.')) return t.slice('appearance.features.'.length);
    if (t === 'appearance.build_detail') return 'build';
    if (t === 'appearance.marks+' || t === 'appearance.marks' || t.startsWith('appearance.marks.')) return 'marks';
    const k = t.startsWith('appearance.') ? t.slice('appearance.'.length) : '';
    return GIST_FIELDS.includes(k) ? k : '';
}

/**
 * The words a gistFrom key stands for in an appearance (a fallback Looks line, and the suggester): a field's text, or a feature's.
 * build reads "<build> build" then build_detail's first clause; size reads "<size> size"; marks read each mark's first clause.
 */
export function gistFieldText(appearance, key, clause = x => x) {
    const a = appearance ?? {};
    if (a.features && Object.prototype.hasOwnProperty.call(a.features, key)) return clause(featureTextOf(a.features[key])); // a feature of that name wins
    if (key === 'build') return [a.build ? `${a.build} build` : '', clause(String(a.build_detail ?? ''))].filter(Boolean).join(', ');
    if (key === 'size') return a.size ? `${a.size} size` : '';
    if (key === 'marks') return (Array.isArray(a.marks) ? a.marks : []).map(m => clause(String(m?.text ?? ''))).filter(Boolean).join(', ');
    if (key === 'age' || key === 'gait') return clause(String(a[key] ?? ''));
    if (key === 'notes') return clause(String(a.notes ?? ''));
    return clause(featureTextOf(a.features?.[key]));
}

/**
 * Suggest appearance.gistFrom: the feature keys and the fields (age, build, size, gait, marks) whose words overlap the gist
 * ("copper braids" overlaps features.hair; "late forties" overlaps age), and notes always (it is where anything physical that
 * no other field covers lives). `appearance` is the rest of the appearance ({age, build, build_detail, size, gait, marks}).
 * The editor and a Remember answer use this; the author can edit the list. No model call.
 */
export function suggestGistFrom(gist, features, appearance = {}) {
    const g = contentWords(gist);
    const hit = text => [...contentWords(text)].some(w => g.has(w));
    const out = [];
    for (const [k, v] of Object.entries(features ?? {})) if (hit(featureTextOf(v))) out.push(k);
    for (const k of GIST_FIELDS) if (k !== 'notes' && !out.includes(k) && hit(gistFieldText(appearance, k))) out.push(k);
    out.push('notes');
    return out.slice(0, CAPS.gistFrom);
}

/** Feature keys that are also appearance field names. A feature of that name wins in Written from (so the field is shadowed): the validator and the editor warn. */
export const RESERVED_FEATURE_KEYS = ['age', 'size', 'height', 'build', 'build_detail', 'gait', 'disguise', 'notes', 'marks', 'gist', 'gistFrom'];

/**
 * The appearance a model sees (a full-scope rewrite's base): no `gistFrom`, and each mark is `{id, text, where}` with no `at`.
 * Zone ids are the engine's (the paper doll, the §7.6 fold); they never go into a prompt.
 */
export function promptAppearance(appearance) {
    const a = JSON.parse(JSON.stringify(appearance ?? {}));
    delete a.gistFrom;
    if (Array.isArray(a.marks)) a.marks = a.marks.map(m => ({ ...(m?.id ? { id: m.id } : {}), text: String(m?.text ?? ''), ...(m?.where ? { where: String(m.where) } : {}) }));
    return a;
}

/** M3a: the item fields that hold zone ids or layout data: never shown to a model, kept by id across a full rewrite. */
const WORN_ZONE_KEYS = ['bare', 'cover', 'covers', 'at', 'layers', 'occupies', 'toggles', 'above', 'layer', 'strict'];
/** M3a: worn items as a model may see them (a rewrite's input): no zones and no layout data. */
export function promptWorn(list) {
    return Array.isArray(list) ? list.map(x => (isObj(x) ? Object.fromEntries(Object.entries(x).filter(([k]) => !WORN_ZONE_KEYS.includes(k))) : x)) : list;
}
/** M3a: a full rewrite's worn items onto the existing ones: an item the model kept (same id) keeps its zones and layout data. */
export function mergeFullWorn(existing, answered) {
    if (!Array.isArray(answered)) return Array.isArray(existing) ? existing : [];
    const old = new Map((Array.isArray(existing) ? existing : []).filter(x => isObj(x) && x.id).map(x => [x.id, x]));
    return answered.filter(isObj).map(x => {
        const prev = typeof x.id === 'string' ? old.get(x.id) : null;
        if (!prev) return { ...x };
        const kept = Object.fromEntries(WORN_ZONE_KEYS.filter(k => prev[k] !== undefined).map(k => [k, JSON.parse(JSON.stringify(prev[k]))]));
        return { ...Object.fromEntries(Object.entries(x).filter(([k]) => !WORN_ZONE_KEYS.includes(k))), ...kept };
    });
}

/**
 * A model's marks from a full rewrite, onto the existing ones: an existing mark (same `id`) keeps its `at` zones (and `hint`) and takes the
 * model's text and `where`; a mark the model made up is `where` only (no `at`, whatever it wrote there); a mark it left out is gone.
 */
export function mergeFullMarks(existing, answered) {
    if (!Array.isArray(answered)) return Array.isArray(existing) ? existing : [];
    const old = new Map((Array.isArray(existing) ? existing : []).filter(m => m?.id).map(m => [m.id, m]));
    const used = new Set(), out = [];
    for (const m of answered) {
        if (!m || typeof m !== 'object') continue;
        const text = String(m.text ?? '').trim();
        if (!text) continue;
        const where = typeof m.where === 'string' && m.where.trim() ? m.where.trim().slice(0, CAPS.where) : '';
        const prev = typeof m.id === 'string' && !used.has(m.id.trim()) ? old.get(m.id.trim()) : null; // a repeated id is a new mark, not the old one's zones twice
        let id = typeof m.id === 'string' && m.id.trim() ? m.id.trim() : '';
        if (!id || used.has(id)) id = `mk_${out.length + 1}`;
        while (used.has(id)) id += '_';
        used.add(id);
        out.push({ id, ...(prev && Array.isArray(prev.at) && prev.at.length ? { at: [...prev.at] } : {}), ...(where ? { where } : prev?.where ? { where: prev.where } : {}), text, ...(prev?.hint ? { hint: prev.hint } : {}) });
    }
    return out;
}

/** `list` with `from` replaced by `to` (a renamed feature key), no repeats. */
export function renameGistKey(list, from, to) {
    const out = [];
    for (const k of Array.isArray(list) ? list : []) { const n = k === from ? to : k; if (n && !out.includes(n)) out.push(n); }
    return out;
}

/** appearance.notes: the free prose an author writes for anything that fits no key (and, until M2, where story appearance changes land). */
export const APPEARANCE_MAX = CAPS.notes;
/** D&D 3.x size categories (appearance.size). */
export const SIZES = ['fine', 'diminutive', 'tiny', 'small', 'medium', 'large', 'huge', 'gargantuan', 'colossal'];
/** appearance.height as written for people: whole inches -> 6'2" ('' when not a positive whole number). */
export function formatHeight(inches) {
    if (!Number.isInteger(inches) || inches < 1) return '';
    return Math.floor(inches / 12) + "'" + (inches % 12) + '"';
}
/** A height as typed: whole inches ("74", "74 in") or feet and inches ("6'2\"", "6 ft 2 in", "6ft", "6'"). Whole inches, or null. */
export function parseHeight(text) {
    if (Number.isInteger(text)) return text >= 1 ? text : null;
    const s = String(text ?? '').trim().toLowerCase();
    let m = s.match(/^(\d+)\s*(?:"|''|in|inch|inches)?$/);
    if (m) { const n = Number(m[1]); return n >= 1 ? n : null; }
    m = s.match(/^(\d+)\s*(?:'|ft|foot|feet)\s*(?:(\d+)\s*(?:"|''|in|inch|inches)?)?$/);
    if (!m) return null;
    const ft = Number(m[1]), inch = m[2] === undefined ? 0 : Number(m[2]);
    if (inch > 11) return null;
    const n = ft * 12 + inch;
    return n >= 1 ? n : null;
}
/** appearance.build, relative to size. */
export const BUILDS = ['slight', 'average', 'heavy'];
/** Keys a cast file may never hold: a schedule is its full timed entries; patterns and picks are engine-only generation inputs. */
export const PATTERN_KEYS = ['job', 'pattern', 'job_activity', 'home', 'favorites'];
/** The rule a pattern key in a cast file breaks (the validator's error names it). */
export const PATTERN_RULE = 'schedules are full timed entries; patterns are engine-only';

export const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Lowercase, punctuation to spaces. */
export const normName = s => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** A name as a whole word in text. */
export function nameIn(text, name) {
    const n = normName(name);
    if (!n) return false;
    return ` ${normName(text)} `.includes(` ${n} `);
}

/** Lenient text key: exact, or the one key that is a whole word in the answer. */
export function matchEnum(text, keys) {
    const n = normName(text);
    if (!n) return null;
    const exact = keys.find(k => normName(k) === n);
    if (exact) return exact;
    const hits = keys.filter(k => ` ${n} `.includes(` ${normName(k)} `));
    return hits.length === 1 ? hits[0] : null;
}

/** An id for a person met in play. A clash gets -2, -3, ... */
export function freeId(name, taken = new Set()) {
    let id = slug(name, { max: 48, fallback: 'npc' });
    if (!NPC_ID.test(id)) id = 'npc';
    if (!taken.has(id)) return id;
    let n = 2;
    while (taken.has(`${id}-${n}`)) n++;
    return `${id}-${n}`;
}

export function str(v, max) {
    if (typeof v !== 'string') return null;
    const t = v.trim();
    if (!t || (max && t.length > max)) return null;
    return t;
}

/**
 * Where a schedule address is on the live map. `exists` means that address is a room there.
 * A room that is still on the map matches (`here`), even if a patch also lists it in `relocate`
 * (a rename can leave a leftover redirect). Display names are not consulted.
 * Relocate is followed only when the address is gone: a real move, merge, or delete. The walk
 * stops at the first room that exists (`merged`). If the chain runs out, the stop is `expired`.
 * If it was never on the map and nothing redirects it, `missing`. Neighbor, subregion entrance,
 * and world-start fallbacks are not used: a stop that is truly gone does not land somewhere else.
 */
export function resolveSchedulePlace(place, { exists, relocate = {} } = {}) {
    const onMap = a => typeof a === 'string' && !!a && !!exists?.(a);
    if (onMap(place)) return { ok: true, address: place, how: 'here' };
    let a = place;
    const seen = new Set();
    while (typeof a === 'string' && a && !onMap(a) && relocate[a] && !seen.has(a) && seen.size < 32) { seen.add(a); a = relocate[a]; }
    if (onMap(a) && a !== place) return { ok: true, address: a, how: 'merged' };
    if (seen.size || (typeof place === 'string' && Object.prototype.hasOwnProperty.call(relocate, place))) return { ok: false, how: 'expired', from: place };
    return { ok: false, how: 'missing', from: place };
}

/**
 * What a schedule `near` string points at, in order: a real map address (room, subregion `region:sub`, or region id),
 * a stub-region id, or plain text. `index` is {rooms, subs, regions, stubs (Map), nameOf, exists, relocate}.
 * A single word that matches nothing is `warn: 'typo'` (a load warning). Multi-word text is `warn: 'note'`
 * (an inspector note only: "not in the list").
 */
export function resolveNear(near, index = null) {
    const raw = typeof near === 'string' ? near.trim() : '';
    if (!raw) return { kind: 'none' };
    const nameOf = index?.nameOf ?? (a => a);
    if (typeof index?.exists === 'function') {
        const r = resolveSchedulePlace(raw, { exists: index.exists, relocate: index.relocate ?? {} });
        if (r.ok) return { kind: 'map', scope: 'room', address: r.address, name: nameOf(r.address) };
    } else if (index?.rooms?.has?.(raw)) return { kind: 'map', scope: 'room', address: raw, name: nameOf(raw) };
    if (index?.subs?.has?.(raw)) return { kind: 'map', scope: 'subregion', address: raw, name: nameOf(raw) };
    if (index?.regions?.has?.(raw)) return { kind: 'map', scope: 'region', address: raw, name: nameOf(raw) };
    const stub = index?.stubs?.get?.(raw);
    if (stub && !index?.regions?.has?.(raw)) return { kind: 'stub', id: raw, name: stub.name || raw, about: stub.about || '', lore: stub.lore || '' };
    return { kind: 'text', text: raw, warn: /\s/.test(raw) ? 'note' : 'typo' };
}

/** "HH:MM" -> minutes, or null. */
export function parseHm(text) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(text ?? '').trim());
    if (!m) return null;
    const h = +m[1], mi = +m[2];
    if (h > 23 || mi > 59) return null;
    return h * 60 + mi;
}

// ---- Schedules: "might be at" entries (docs/npc-design.md). An entry with `might` is a time block with options and
// percent odds; every other entry is "is at" (certain). Every roll is seeded by the person, the entry and an actual
// start time (absolute game minutes: day * minutes-per-day + minute of the day), so swipes and reloads change nothing.

/**
 * FNV-1a of the seed with a final mix (murmur3's fmix32), unsigned 32-bit. Stable for the same seed. The final mix matters:
 * plain FNV-1a barely spreads a change early in the seed into the low digits, so two entries that differ only in their
 * activity rolled the same numbers block after block.
 */
export function hashScore(seed) {
    let h = 2166136261;
    const s = String(seed);
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
    h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b);
    h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35);
    h ^= h >>> 16;
    return h >>> 0;
}
/** 0-99, stable for the same seed. */
export const hashRoll = seed => hashScore(seed) % 100;

export const NOWHERE = 'nowhere';
/** One might option: "riverton:streets/market_lane", "the tannery(30)", "nowhere(80)" -> {text, pct (an integer percent or null)}; null when empty or the number is not 0-100. */
export function parseMightOption(raw) {
    if (typeof raw !== 'string') return null;
    const t = raw.trim();
    const m = /^(.*?)\s*\(\s*(\d{1,3})\s*%?\s*\)$/.exec(t);
    const text = (m ? m[1] : t).trim();
    if (!text || text.length > 200) return null;
    if (m && +m[2] > 100) return null;
    return { text, pct: m ? +m[2] : null };
}
export const isNowhere = text => normName(text) === NOWHERE;

/**
 * The percent table for a list of parsed options: numbered options keep their number; the unnumbered ones split what is
 * left of 100 evenly, and the rounding remainder goes to the first of them. A total under 100 leaves the rest as nowhere.
 * {options: [{text, pct, share}], total, broken, problems, warnings}: over 100 is broken; unnumbered options with nothing left get 0 and a warning.
 */
export function mightTable(parsed) {
    const options = (parsed ?? []).filter(Boolean).map(o => ({ text: o.text, pct: o.pct ?? null, share: o.pct ?? 0 }));
    const problems = [], warnings = [];
    const numbered = options.filter(o => o.pct != null).reduce((a, o) => a + o.pct, 0);
    if (numbered > 100) problems.push(`the odds add up to ${numbered}%, over 100`);
    const loose = options.filter(o => o.pct == null);
    const left = Math.max(0, 100 - numbered);
    if (loose.length) {
        if (!left) warnings.push(`${loose.map(o => o.text).join(', ')}: no odds left over, so 0%`);
        const each = Math.floor(left / loose.length);
        loose.forEach((o, i) => { o.share = each + (i === 0 ? left - each * loose.length : 0); });
    }
    const total = options.reduce((a, o) => a + o.share, 0);
    return { options, total, broken: problems.length > 0, problems, warnings };
}

/** The option whose band holds `roll` (0-99), walking the options in listed order; null past the last band (nowhere). */
export function pickFromTable(options, roll) {
    let acc = 0;
    for (const o of options ?? []) { acc += o.share ?? 0; if (roll < acc) return o; }
    return null;
}

/** A stable string of a might entry (its options, times, wandering and activity, and `anywhere` only when set): part of every seed, so an edit re-rolls. */
export const mightKey = e => JSON.stringify([e?.might ?? [], e?.from ?? '', e?.to ?? '', !!e?.wandering, e?.activity ?? '', ...(e?.anywhere === true ? ['anywhere'] : [])]);

/** Minutes in a block from `fromMin` to `toMin` (a block that passes midnight wraps; equal times are a whole day). */
export function blockSpan(fromMin, toMin, dayMinutes = 1440) {
    const d = ((toMin - fromMin) % dayMinutes + dayMinutes) % dayMinutes;
    return d || dayMinutes;
}
/** The actual start of the block holding absolute minute `now`: the most recent time the clock passed `fromMin`, at or before now. */
export function blockStartOf(fromMin, now, dayMinutes = 1440) {
    const tod = ((now % dayMinutes) + dayMinutes) % dayMinutes;
    return now - (((tod - fromMin) % dayMinutes) + dayMinutes) % dayMinutes;
}

/** One wandering segment starting at absolute minute `s`: its length is 15, 30, 45 or 60 minutes, clipped at `blockEnd`. */
export function wanderSegment(base, s, blockEnd) {
    const len = 15 * (1 + (hashRoll(`len|${base}|${s}`) % 4));
    return { start: s, end: Math.min(s + len, blockEnd), roll: hashRoll(`place|${base}|${s}`) };
}
/**
 * The wandering chain of a block, from `blockStart`, up to the segment holding absolute minute `t` (or the block end).
 * `base` is `${id}|${mightKey}`. Each segment seeds from its own start. Segments are contiguous: the next starts where one ends.
 */
export function wanderChain(base, blockStart, blockEnd, t = blockEnd - 1) {
    const out = [];
    let s = blockStart;
    while (s < blockEnd && out.length < 400) {
        const seg = wanderSegment(base, s, blockEnd);
        out.push(seg);
        if (t < seg.end) break;
        s = seg.end;
    }
    return out;
}

/** The highest-scoring room of `rooms` for this person, entry and start: {address, of} or null when there is none. */
export function areaPick(base, s, rooms) {
    let best = null, top = -1, of = 0;
    for (const r of rooms ?? []) {
        of++;
        const score = hashScore(`area|${base}|${s}|${r}`);
        if (score > top || (score === top && r < best)) { top = score; best = r; }
    }
    return best ? { address: best, of } : null;
}

/** Whether two time windows (minutes, [from, to), wrapping midnight; equal ends are a whole day) share any minute. */
export function windowsOverlap(a0, a1, b0, b1, dayMinutes = 1440) {
    const inside = (m, f, t) => { if (f === t) return true; return f < t ? m >= f && m < t : m >= f || m < t; };
    return inside(b0, a0, a1, dayMinutes) || inside(a0, b0, b1, dayMinutes);
}

const MIGHT_KEYS = ['might', 'activity', 'from', 'to', 'wandering', 'anywhere', 'importance'];
/**
 * A might entry as both sides read it (the server's validateEntry and the chat's npc_schedule stamp): the parsed options and
 * percent table, the times, wandering, anywhere, and `authored` (the entry as written, for export). Place checks are the caller's.
 * {entry, problems (break it), warnings (load notes)}.
 */
export function readMightEntry(e) {
    const problems = [], warnings = [];
    const list = Array.isArray(e?.might) ? e.might : [];
    if (!Array.isArray(e?.might)) problems.push('"might" must be a list of places');
    const parsed = [];
    for (const raw of list) {
        const o = parseMightOption(raw);
        if (!o) warnings.push(`option ${JSON.stringify(raw)} is not a place with an optional (percent)`);
        else parsed.push(o);
    }
    if (Array.isArray(e?.might) && !parsed.length) problems.push('"might" needs at least one option');
    const table = mightTable(parsed);
    problems.push(...table.problems);
    warnings.push(...table.warnings);
    const activity = str(e?.activity, 200) ?? '';
    if (!activity) problems.push('activity is required');
    const fromMin = parseHm(e?.from), toMin = parseHm(e?.to);
    if (fromMin == null) problems.push('from is required and must look like "10:00"');
    if (toMin == null) problems.push('to is required and must look like "13:00"');
    if (e?.wandering != null && typeof e.wandering !== 'boolean') problems.push('wandering must be true or false');
    if (e?.anywhere != null && typeof e.anywhere !== 'boolean') problems.push('anywhere must be true or false');
    let importance = null;
    if (e?.importance != null && String(e.importance).trim()) {
        importance = matchEnum(e.importance, ['low', 'normal', 'high']);
        if (!importance) problems.push('importance must be low, normal or high');
    }
    const authored = {};
    for (const k of MIGHT_KEYS) if (e?.[k] !== undefined) authored[k] = k === 'might' && Array.isArray(e.might) ? e.might.slice() : e[k];
    const entry = {
        might: list.filter(x => typeof x === 'string').map(x => x.trim()), options: table.options, activity,
        ...(fromMin != null ? { from: String(e.from).trim() } : {}), ...(toMin != null ? { to: String(e.to).trim() } : {}), fromMin, toMin,
        wandering: e?.wandering === true, anywhere: e?.anywhere === true, importance: importance ?? 'low', authored,
    };
    if (problems.length) Object.assign(entry, { broken: true, problem: problems.join('; ') });
    return { entry, problems, warnings };
}
export const isMight = e => !!e && Array.isArray(e.might);

const hourText = h => `${String(((h % 24) + 24) % 24).padStart(2, '0')}:00`;

// ---- Daily patterns (docs/npc-design.md). Remember gives a new person one of these, expanded by the engine into ordinary
// is-at entries and might-be-at blocks. A pick is {pattern, job, job_activity, home, favorites, job_area?}: a job is a place
// KEY (a room address, an area key, or a stub id from elsewhere.json), "offmap: short text", or null; a home is a room, a
// stub, "offmap: short text" or null; favorites are up to 3 public room or area keys. `job_area` is true only for an area
// job (derived on every read, never typed). Engine-made schedules never overlap.
export const PATTERNS = ['day shift', 'night shift', 'passing through'];
export const PICK_PATTERNS = [...PATTERNS, 'unsure'];
export const OFFMAP_MAX = 80;
export const FAVORITES_MAX = 3;
const OFFMAP_RE = /^\s*off[\s-]?map\s*:\s*/i;
/** "offmap: the tannery" -> "the tannery"; null when the text is not off-map text. */
export const offmapText = v => (typeof v === 'string' && OFFMAP_RE.test(v) ? v.replace(OFFMAP_RE, '').trim() : null);
/** The area (subregion, else region) holding room address `a`. */
export const areaOfRoom = a => { const s = String(a ?? ''); return s.includes('/') ? s.slice(0, s.indexOf('/')) : s; };
/** `total` percent split evenly over `spots`, written on each ("a(10)", "b(10)", "c(10)"); the rounding remainder goes to the first. */
export function spotShares(spots, total) {
    const list = (spots ?? []).filter(Boolean);
    if (!list.length) return [];
    const each = Math.floor(total / list.length), rest = total - each * list.length;
    return list.map((s, i) => `${s}(${each + (i === 0 ? rest : 0)})`);
}
/** An is-at entry at place value `v` (a room address, a stub id, "offmap: text" or null) for this window. */
function atEntry(v, activity, from, to, { home = false, importance = null } = {}) {
    const imp = importance ? { importance } : {};
    const off = offmapText(v);
    if (typeof v === 'string' && v && off == null && v.includes(':')) return { place: v, activity, from, to, ...imp };
    const near = off ?? (typeof v === 'string' && v ? v : null);
    return { activity, ...(home ? { where: 'home' } : {}), ...(near ? { near } : {}), from, to, ...imp };
}
/** Free-time spots: the favorites, or with none the area of the job room (on the map), else of the room they were met in. */
function spotsOf(pick, room) {
    if (pick?.favorites?.length) return pick.favorites.slice(0, FAVORITES_MAX);
    const job = pick?.job;
    const onMap = pick?.job_area || (typeof job === 'string' && offmapText(job) == null && job.includes(':'));
    const area = areaOfRoom(onMap ? job : room);
    return area ? [area] : [];
}
/** The free-time blocks of each shift: [from, to, total %, wandering]. */
const FREE_BLOCKS = {
    'day shift': [['12:00', '13:00', 30, false], ['18:30', '20:00', 40, true]],
    'night shift': [['14:30', '16:00', 40, true], ['22:00', '23:00', 30, false]],
};
const hhmm = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
/** Whether `spots` cover `room`: the room itself, a subregion holding it, or its region. */
export const spotsCover = (spots, room) => spots.some(a => a === room || String(room).startsWith(`${a}/`) || String(room).startsWith(`${a}:`));
/**
 * The met-place guard: when they were met (`room`, `minutes`) inside one of the shift's free-time blocks and the spots
 * do not already cover that room, it joins that block's options; the block's [from, to] or null. Passing through: null.
 */
export function metSpotBlock(pick, { room = '', minutes = null } = {}) {
    const blocks = pick?.job ? FREE_BLOCKS[pick.pattern] : null;
    if (!blocks || !room || minutes == null) return null;
    const m = ((minutes % 1440) + 1440) % 1440;
    const b = blocks.find(([from, to]) => m >= hhmm(from) && m < hhmm(to));
    if (!b || spotsCover(spotsOf(pick, room), room)) return null;
    return [b[0], b[1]];
}
/**
 * The schedule entries for a pick (docs/npc-design.md, "Daily patterns"). Day shift: the job 08:00-12:00 and 13:00-17:00
 * (high), home 17:00-18:30 and 20:00-08:00, lunch 12:00-13:00 at the spots (30% in all, normal), evening 18:30-20:00 at the
 * spots (40% in all, wandering). Night shift: the job 18:00-22:00 and 23:00-03:00 (high), home 03:00-14:30 and 16:00-18:00,
 * a break 22:00-23:00 at the spots (30%, normal), afternoon 14:30-16:00 at the spots (40%, wandering). Anything else (passing
 * through, unsure, no pick) is passingThrough at the met `room` and minute of the day. `room` is where they were met.
 * The met-place guard: met inside a free-time block in a room the spots do not cover, that room joins that block's spots.
 */
export function expandPattern(pick, { room = '', minutes = 0 } = {}) {
    const pattern = pick?.pattern;
    if ((pattern === 'day shift' || pattern === 'night shift') && pick.job) {
        const work = pick.job_activity || 'working', spots = spotsOf(pick, room), met = metSpotBlock(pick, { room, minutes });
        const job = (from, to) => (pick.job_area
            ? { might: spotShares([pick.job], 100), activity: work, from, to, wandering: true, importance: 'high' }
            : atEntry(pick.job, work, from, to, { importance: 'high' }));
        const home = (from, to) => atEntry(pick.home ?? null, 'at home', from, to, { home: true });
        const free = (total, from, to, wandering) => ({ might: spotShares(met?.[0] === from ? [...spots, room] : spots, total), activity: 'out and about', from, to, ...(wandering ? { wandering: true } : {}) });
        const [a, b] = FREE_BLOCKS[pattern];
        if (pattern === 'day shift') return [job('08:00', '12:00'), free(a[2], a[0], a[1], a[3]), job('13:00', '17:00'), home('17:00', '18:30'), free(b[2], b[0], b[1], b[3]), home('20:00', '08:00')];
        return [home('03:00', '14:30'), free(a[2], a[0], a[1], a[3]), home('16:00', '18:00'), job('18:00', '22:00'), free(b[2], b[0], b[1], b[3]), job('23:00', '03:00')];
    }
    return passingThrough(room, minutes, pick);
}
/**
 * The passing-through schedule (the Remember default, and the pattern of that name): one normal might block, the met room
 * at 50% (the rest nowhere), from an hour before the met hour (rounded down) to an hour after; home 20:00-07:00, clipped
 * around the block (so engine-made entries never overlap), at the pick's home when it has one, else off the map; the rest
 * of the day about their own business, off the map. Met at 16:17: 15:00-17:00, home 20:00-07:00. At 21:00: 20:00-22:00,
 * home 22:00-07:00.
 */
export function passingThrough(room, minutes, pick = null) {
    const h = Math.floor((((minutes ?? 0) % 1440) + 1440) % 1440 / 60);
    const block = new Set([(h + 23) % 24, h]);
    const home = new Set([20, 21, 22, 23, 0, 1, 2, 3, 4, 5, 6].filter(x => !block.has(x)));
    const runs = [];
    for (const start of [20, 21, 22, 23, 0, 1, 2, 3, 4, 5, 6]) {
        if (!home.has(start) || home.has((start + 23) % 24)) continue; // a run starts where the hour before is not home
        let end = start;
        while (home.has((end + 1) % 24) && (end + 1) % 24 !== start) end = (end + 1) % 24;
        runs.push(atEntry(pick?.home ?? null, 'at home', hourText(start), hourText(end + 1), { home: true }));
    }
    return [
        { might: [`${room}(50)`], activity: 'out and about', from: hourText(h - 1), to: hourText(h + 1) },
        ...runs,
        { activity: 'about their own business' },
    ];
}

/**
 * Read a pattern pick (the model's JSON answer, or the Remember card's typed fields) against `places`:
 * {rooms: Map(address -> {name, private}), areas: Map(address -> name), stubs: Map(id -> name)}. A key or an exact name
 * (any case) is accepted; a job is a room, an area, a stub, "offmap: short text" (at most 80 characters), or empty; a home is
 * a room, a stub, off-map text, or empty; favorites are rooms or areas. {pick, warnings} or {error}. Lenient (the model): unknown or private favorites and any past
 * three are dropped with a warning, a home that is not a room, a stub or off-map text becomes null (off the map) with a
 * warning, a shift with no job becomes passing through, unsure is passing through; a bad job is still an error, and so is an area job with no public room among the rooms listed. Strict (the
 * player's typed edit): each of those is an error instead, so a bad name shows on the card; an area job with no public room
 * is only a warning there (the editor can set Anywhere on its blocks).
 */
export function readSchedulePick(raw, places = {}, { strict = false } = {}) {
    if (!isObj(raw)) return { error: 'the answer is not a JSON object' };
    const rooms = places.rooms ?? new Map(), areas = places.areas ?? new Map(), stubs = places.stubs ?? new Map();
    const warnings = [];
    let pattern = matchEnum(raw.pattern, PICK_PATTERNS);
    if (!pattern) return { error: `pattern must be one of ${PICK_PATTERNS.join(', ')}` };
    if (pattern === 'unsure') pattern = 'passing through';
    const byName = (text, kinds) => {
        const t = String(text).trim(), n = normName(t);
        if (kinds.includes('room') && rooms.has(t)) return t;
        if (kinds.includes('area') && areas.has(t)) return t;
        if (kinds.includes('stub') && stubs.has(t)) return t;
        const hits = [];
        if (kinds.includes('room')) for (const [a, r] of rooms) if (normName(r?.name) === n) hits.push(a);
        if (kinds.includes('area')) for (const [a, name] of areas) if (normName(name) === n) hits.push(a);
        if (kinds.includes('stub')) for (const [a, name] of stubs) if (normName(name) === n) hits.push(a);
        // A room and the area that holds it with one name (a one-room building) is the same place: the area wins.
        if (hits.length === 2) {
            const [room, area] = [hits.find(a => rooms.has(a)), hits.find(a => areas.has(a) && !rooms.has(a))];
            if (room && area && areaOfRoom(room) === area) return area;
        }
        return hits.length === 1 ? hits[0] : hits.length > 1 ? { ambiguous: hits } : null;
    };
    const place = (label, v, { withAreas = false } = {}) => {
        if (v == null) return { value: null };
        if (typeof v !== 'string') return { error: `${label} must be a place key, "offmap: a few words", or null` };
        const t = v.trim();
        if (!t || /^(null|none|nowhere|unknown|-)$/i.test(t)) return { value: null };
        const off = offmapText(t);
        if (off != null) {
            if (!off) return { error: `${label}: say where after "offmap:"` };
            if (off.length > OFFMAP_MAX) return { error: `${label}: off-map text is at most ${OFFMAP_MAX} characters` };
            return { value: `offmap: ${off}` };
        }
        const hit = byName(t, withAreas ? ['room', 'area', 'stub'] : ['room', 'stub']);
        if (typeof hit === 'string') return { value: hit, ...(withAreas && areas.has(hit) && !rooms.has(hit) ? { area: true } : {}) };
        if (hit?.ambiguous) return { error: `${label} "${t}" matches ${hit.ambiguous.join(', ')}; use the key` };
        if (!withAreas && byName(t, ['area'])) return { error: `${label} "${t}" is an area; name one room in it` };
        return { error: `${label} "${t}" is not in the list (use a key, or "offmap: a few words" for a place off the map)` };
    };
    const job = place('job', raw.job, { withAreas: true });
    if (job.error) return { error: job.error };
    if (job.area) { // an area job needs a public room inside it: the model's pick is an error (it asks again), a typed edit a warning (the editor can set Anywhere)
        const open = [...rooms].some(([a, r]) => !r?.private && spotsCover([job.value], a));
        if (!open) {
            const label = `job "${job.value}" has no public room`;
            if (!strict) return { error: `${label}; name a room in it, or offmap: a few words` };
            warnings.push(`${label}, so they are away at work until one is public or the block is set to Anywhere`);
        }
    }
    let home = place('home', raw.home);
    if (home.error) {
        if (strict) return { error: home.error };
        warnings.push(`home dropped (off the map instead): ${home.error}`);
        home = { value: null };
    }
    const favRaw = Array.isArray(raw.favorites) ? raw.favorites : typeof raw.favorites === 'string' ? raw.favorites.split(/[,;\n]/) : raw.favorites == null ? [] : null;
    if (!favRaw) return { error: 'favorites must be a list of place keys' };
    const favorites = [];
    for (const f of favRaw) {
        const t = typeof f === 'string' ? f.trim() : '';
        if (!t) continue;
        const hit = byName(t, ['room', 'area']);
        const why = typeof hit !== 'string' ? (hit?.ambiguous ? `"${t}" matches ${hit.ambiguous.join(', ')}; use the key` : `"${t}" is not in the list`)
            : rooms.get(hit)?.private ? `"${t}" is private; free time goes to public places` : favorites.includes(hit) ? null : favorites.length >= FAVORITES_MAX ? `"${t}": at most ${FAVORITES_MAX} favorites` : '';
        if (why === null) continue;
        if (why) { if (strict) return { error: `favorites: ${why}` }; warnings.push(`favorite dropped: ${why}`); continue; }
        favorites.push(hit);
    }
    if ((pattern === 'day shift' || pattern === 'night shift') && !job.value) {
        if (strict) return { error: `a ${pattern} needs a job: a room, or "offmap: a few words"` };
        warnings.push(`${pattern} with no job, so passing through`);
        pattern = 'passing through';
    }
    const act = str(raw.job_activity, OFFMAP_MAX);
    // Passing through writes no job entry, so the pick keeps no job either: the pick is only a generation input, and its
    // input and its entries agree (the identity line reads the work place from the entries).
    if (pattern === 'passing through') return { pick: { pattern, job: null, job_activity: null, home: home.value, favorites }, warnings };
    return { pick: { pattern, job: job.value, job_activity: act && !/^null$/i.test(act) ? act : null, home: home.value, favorites, ...(job.area && job.value ? { job_area: true } : {}) }, warnings };
}

/** A place value as the player reads it: a room or area by name, a stub by name, off-map text, or `none`. */
function placeWords(v, nameOf, none) {
    if (!v) return none;
    const off = offmapText(v);
    if (off != null) return `${off} (off the map)`;
    return nameOf(v) || v;
}
/** One line for the Remember card and the kept note: "Day shift at Common Room, home off the map; free time around Market Lane". */
export function pickSummary(pick, { nameOf = a => a, room = '', minutes = null } = {}) {
    if (!pick) return '';
    const home = `home ${placeWords(pick.home, nameOf, 'off the map')}`;
    if (pick.pattern === 'day shift' || pick.pattern === 'night shift') {
        const met = metSpotBlock(pick, { room, minutes });
        const spots = [...spotsOf(pick, room), ...(met ? [room] : [])].map(a => nameOf(a) || a).join(', ');
        const hours = pick.pattern === 'day shift' ? '08:00–17:00' : '18:00–03:00';
        return `${capWord(pick.pattern)} ${pick.job_area ? 'around' : 'at'} ${placeWords(pick.job, nameOf, 'work')} (${hours}${pick.job_activity ? `, ${pick.job_activity}` : ''}), ${home}; free time around ${spots || 'nowhere in particular'}`;
    }
    return `Passing through: maybe around ${room ? nameOf(room) || room : 'where they were met'} for an hour either side of the time they were met, ${home}`;
}
const capWord = s => s.charAt(0).toUpperCase() + s.slice(1);
/** The Remember card's schedule boxes for a pick: [key, label, value, placeholder]. Names show where one place has that name. */
export const SCHEDULE_FIELDS = [
    ['sched_pattern', 'Pattern', 'day shift, night shift or passing through'],
    ['sched_job', 'Job', 'a room or an area, or offmap: a few words (empty for none)'],
    ['sched_home', 'Home', 'a room, or offmap: a few words (empty: off the map)'],
    ['sched_favorites', 'Favorites', 'up to 3 public rooms or areas, comma separated'],
];
/** A pick as the editor's text: {sched_pattern, sched_job, sched_home, sched_favorites}. `label` gives a place's shown text. */
export function pickValues(pick, label = a => a) {
    const one = v => (!v ? '' : offmapText(v) != null ? v : label(v) || v);
    return { sched_pattern: pick?.pattern ?? 'passing through', sched_job: one(pick?.job), sched_home: one(pick?.home), sched_favorites: (pick?.favorites ?? []).map(one).join(', ') };
}
/** The editor's text back to a raw pick (then readSchedulePick, strict). Unchanged boxes keep the pick's own values. */
export function pickFromValues(pick, values = {}, changed = []) {
    const has = k => changed.includes(k);
    return {
        pattern: has('sched_pattern') ? String(values.sched_pattern ?? '') : pick?.pattern ?? 'passing through',
        job: has('sched_job') ? String(values.sched_job ?? '') : pick?.job ?? null,
        job_activity: has('sched_job') ? null : pick?.job_activity ?? null,
        home: has('sched_home') ? String(values.sched_home ?? '') : pick?.home ?? null,
        favorites: has('sched_favorites') ? String(values.sched_favorites ?? '') : [...(pick?.favorites ?? [])],
    };
}

/** v1 keys: their v2 home, for the error that names them. */
const V1_KEYS = { line: 'identity.gist', manner: 'personality.manner', voice: 'personality.speech', history: 'facts', disposition: 'relations.<who>.attitude', memory: 'historical', deep: 'secrets / relations.<who>.bond / facts' };
/** The top-level keys of a v2 cast file. */
export const FILE_KEYS = ['schema', 'id', 'name', 'aliases', 'unknownAs', 'pronouns', 'kind', 'identity', 'appearance', 'outfit', 'personality', 'relations', 'secrets', 'facts', 'historical', 'schedule', 'unconfirmed', 'activeEffects', 'stats', 'image', 'playable', 'status', 'statusReason', 'conditions'];
/** The ops an active effect may carry (the appearance composer's own). */
export const EFFECT_OPS = ['set', 'add', 'remove', 'full'];
/**
 * One entry of a file's `activeEffects`: a temporary appearance change the person had when the file was written, with the
 * game minutes it still had left. {op, target, remaining, lasts?, text?, where?, intent?, result?, itemId?, markId?}.
 * `result` is the rewritten appearance a full op carries, so reading it back needs no model call. null (and a `fail`) when unusable.
 */
function readEffect(e, label, fail) {
    if (!isObj(e) || !EFFECT_OPS.includes(e.op) || typeof e.target !== 'string' || !e.target.trim()) { fail(`${label} must be {op (set, add, remove or full), target, remaining}`); return null; }
    const remaining = Number(e.remaining);
    if (!Number.isFinite(remaining) || remaining <= 0 || remaining > CAPS.effectMinutes) { fail(`${label}.remaining must be the game minutes left (more than 0)`); return null; }
    const out = { op: e.op, target: e.target.trim().slice(0, 80), remaining: Math.ceil(remaining) };
    if (Number.isFinite(Number(e.lasts)) && Number(e.lasts) > 0) out.lasts = Math.ceil(Number(e.lasts));
    if (e.text != null && e.text !== '') {
        if (typeof e.text !== 'string' && !isObj(e.text)) { fail(`${label}.text must be text`); return null; }
        if (typeof e.text === 'string' && e.text.trim().length > CAPS.notes) { fail(`${label}.text is at most ${CAPS.notes} characters`); return null; }
        out.text = typeof e.text === 'string' ? e.text.trim() : JSON.parse(JSON.stringify(e.text));
    }
    // LD-20 r1 blocker 1: the run key `result` was written for; the composer uses the result only for that run.
    for (const k of ['where', 'intent', 'itemId', 'markId']) if (typeof e[k] === 'string' && e[k].trim()) out[k] = e[k].trim().slice(0, CAPS.effect);
    if (typeof e.resultKey === 'string' && e.resultKey.trim()) out.resultKey = e.resultKey.trim();
    if (e.result != null) {
        if (!isObj(e.result)) { fail(`${label}.result must be an object`); return null; }
        out.result = JSON.parse(JSON.stringify(e.result));
    }
    return out;
}

/**
 * Every v2 field but id, name and schedule, read and checked against the caps (both sides: the server's validateRecord
 * and a remembered person's npc_create stamp). `fail` gets an error, `warn` a load note. The folded field names (one set):
 * role, gist, looks (appearance.gist), body (appearance.notes), outfit (outfit.note), appearance {age, size, …}, worn,
 * carried, manner, speech, says, wants, relations (M4b: the one relation record's starting rows), secrets, facts + core,
 * historical + memory (until M5), unconfirmed, stats and image (both kept and ignored).
 */
export function readRecordFields(raw, { file = 'npc', fail = () => {}, warn = () => {}, anatomy = null, catalog = null } = {}) {
    const failed = [];
    const fail0 = fail;
    fail = m => { failed.push(m); fail0(m); };
    // A string field: '' when absent; an error when it is not a string or is over its cap.
    const text = (obj, key, max, label) => {
        const v = obj?.[key];
        if (v == null || v === '') return '';
        if (typeof v !== 'string') { fail(`${file}: "${label}" must be a string`); return ''; }
        const t = v.trim();
        if (max && t.length > max) { fail(`${file}: "${label}" is at most ${max} characters`); return ''; }
        return t;
    };
    const obj = (key, label = key) => {
        const v = raw[key];
        if (v == null) return {};
        if (!isObj(v)) { fail(`${file}: "${label}" must be an object`); return {}; }
        return v;
    };
    const list = (v, label, cap) => {
        if (v == null) return [];
        if (!Array.isArray(v)) { fail(`${file}: "${label}" must be a list`); return []; }
        if (cap && v.length > cap) fail(`${file}: "${label}" has at most ${cap} entries`);
        return v;
    };
    // Patterns are engine-only (t508u): a pattern key anywhere in the file, or in a schedule entry, is an error naming the rule.
    for (const k of PATTERN_KEYS) if (raw[k] !== undefined) fail(`${file}: "${k}" is not a cast file key (${PATTERN_RULE})`);
    for (const [k, home] of Object.entries(V1_KEYS)) if (raw[k] !== undefined) fail(`${file}: "${k}" is a v1 key; v2 writes ${home}`);
    for (const k of Object.keys(raw)) if (!FILE_KEYS.includes(k) && !PATTERN_KEYS.includes(k) && !V1_KEYS[k]) warn(`${file}: unknown field "${k}" (ignored${k === 'seen_at' ? '; use a "might" schedule entry instead' : ''})`);
    const unknownAs = text(raw, 'unknownAs', 80, 'unknownAs');
    const pronouns = text(raw, 'pronouns', CAPS.pronouns, 'pronouns');
    const kind = text(raw, 'kind', CAPS.kind, 'kind');
    // Other names for the same person (nicknames, a short form). Masked like the name until it is learned.
    const aliases = list(raw.aliases, 'aliases', CAPS.aliases).map(a => str(a, 80)).filter(Boolean);
    const identity = obj('identity');
    const role = text(identity, 'role', CAPS.role, 'identity.role');
    const gist = text(identity, 'gist', CAPS.gist, 'identity.gist');
    if (!gist && !failed.some(e => e.includes('"identity.gist"'))) fail(`${file}: "identity.gist" is required (a few words: stern, watchful, sharp-tongued)`);
    const app = obj('appearance');
    for (const k of ['summary', 'body', 'outfit']) if (app[k] !== undefined) fail(`${file}: "appearance.${k}" is a v1 key; v2 writes ${k === 'summary' ? 'appearance.gist' : k === 'body' ? 'appearance.features / marks / notes' : 'outfit'}`);
    const looks = text(app, 'gist', CAPS.looks, 'appearance.gist');
    const body = text(app, 'notes', CAPS.notes, 'appearance.notes');
    const appearance = {};
    // disguise (M3d): an explicit disguise label ("a palace guard"); set, it is the figure label the name portal shows.
    for (const k of ['age', 'build_detail', 'gait', 'disguise']) { const t = text(app, k, CAPS[k], `appearance.${k}`); if (t) appearance[k] = t; }
    if (app.size != null && app.size !== '') { const v = matchEnum(app.size, SIZES); if (v && normName(v) === normName(app.size)) appearance.size = v; else fail(`${file}: "appearance.size" must be one of ${SIZES.join(', ')}`); }
    if (app.build != null && app.build !== '') { const v = matchEnum(app.build, BUILDS); if (v && normName(v) === normName(app.build)) appearance.build = v; else fail(`${file}: "appearance.build" must be one of ${BUILDS.join(', ')}`); }
    if (app.height != null && app.height !== '') { if (Number.isInteger(app.height) && app.height >= 1 && app.height <= CAPS.height) appearance.height = app.height; else fail(`${file}: "appearance.height" must be whole inches, 1 to ${CAPS.height}`); }
    if (app.features != null) {
        if (!isObj(app.features)) fail(`${file}: "appearance.features" must be an object keyed by feature (hair, eyes, …)`);
        else {
            const keys = Object.keys(app.features);
            if (keys.length > CAPS.features) fail(`${file}: "appearance.features" has at most ${CAPS.features} keys`);
            const out = {};
            for (const k of keys) {
                const v = app.features[k];
                const t = typeof v === 'string' ? v.trim() : isObj(v) && typeof v.text === 'string' ? v.text.trim() : null;
                if (!t) { fail(`${file}: appearance.features.${k} must be text (or {text, at})`); continue; }
                if (t.length > CAPS.feature) { fail(`${file}: appearance.features.${k} is at most ${CAPS.feature} characters`); continue; }
                if (RESERVED_FEATURE_KEYS.includes(k)) warn(`${file}: appearance.features.${k} has the name of the field "${k}"; in Written from the name means this feature, not the field. Rename the feature (e.g. ${k === 'build' ? 'frame' : k + '_look'}).`);
                out[k] = isObj(v) ? { text: t, ...(typeof v.at === 'string' && v.at.trim() ? { at: v.at.trim() } : {}) } : t;
            }
            if (Object.keys(out).length) appearance.features = out;
        }
    }
    const markAnatomy = anatomy ? anatomyFor(anatomy, kind) : null;
    const marks = list(app.marks, 'appearance.marks', CAPS.marks).map((m, i) => {
        if (!isObj(m) || typeof m.text !== 'string' || !m.text.trim()) { fail(`${file}: appearance.marks[${i}] must be {id, at, text}`); return null; }
        if (m.text.trim().length > CAPS.mark) { fail(`${file}: appearance.marks[${i}].text is at most ${CAPS.mark} characters`); return null; }
        // `at` is a list of plain zones (eye_l, hand_l, hand_r, finger_l…), picked on the paper doll; never a group or a phrase.
        let at = [];
        if (m.at != null) {
            if (!Array.isArray(m.at) || m.at.some(z => typeof z !== 'string')) { fail(`${file}: appearance.marks[${i}].at must be a list of body zones (["eye_l"])`); return null; }
            at = normalizeZones(markAnatomy, m.at);
            if (markAnatomy) { const bad = unknownZones(markAnatomy, at); if (bad.length) warn(`${file}: appearance.marks[${i}].at has ${bad.length > 1 ? 'unknown zones' : 'an unknown zone'} ${bad.map(z => `"${z}"`).join(', ')} (zones are plain names such as eye_l or forearm_r; groups are not allowed)`); }
        }
        const where = typeof m.where === 'string' ? m.where.trim().slice(0, CAPS.where) : '';
        return { ...(typeof m.id === 'string' && m.id.trim() ? { id: m.id.trim() } : {}), ...(at.length ? { at } : {}), ...(where ? { where } : {}), text: m.text.trim(), ...(typeof m.hint === 'string' && m.hint.trim() ? { hint: m.hint.trim() } : {}) };
    }).filter(Boolean);
    if (marks.length) appearance.marks = marks;
    const gistFrom = list(app.gistFrom, 'appearance.gistFrom', CAPS.gistFrom).map(k => str(k, 40)).filter(Boolean);
    if (gistFrom.length) appearance.gistFrom = gistFrom;
    const outfitRaw = obj('outfit');
    const items = (v, label, cap) => list(v, label, cap).map((x, i) => {
        // Shape only until M3a: an item is {id, garment, …} (a catalog garment, resolved from M3a) or inline {id, text, …}.
        if (!isObj(x) || (typeof x.garment !== 'string' && typeof x.text !== 'string')) { fail(`${file}: ${label}[${i}] must be an object with "garment" or "text"`); return null; }
        if (typeof x.text === 'string' && x.text.trim().length > CAPS.item) { fail(`${file}: ${label}[${i}].text is at most ${CAPS.item} characters`); return null; }
        return JSON.parse(JSON.stringify(x));
    }).filter(Boolean);
    const worn = items(outfitRaw.worn, 'outfit.worn', CAPS.worn);
    const carried = items(outfitRaw.carried, 'outfit.carried', CAPS.carried);
    const outfit = text(outfitRaw, 'note', CAPS.outfitNote, 'outfit.note');
    // M3a: who they dress as, in plain words (Remember writes it; the roll that uses it comes in M3b-2). Stored only.
    const dressAs = text(outfitRaw, 'dress_as', CAPS.dressAs, 'outfit.dress_as');
    if (catalog) checkWorn(worn, { file, fail, warn, catalog, anatomy, kind, looks });
    const pers = obj('personality');
    if (pers.summary !== undefined) fail(`${file}: "personality.summary" is a v1 key; v2 writes identity.gist`);
    const manner = text(pers, 'manner', CAPS.manner, 'personality.manner');
    const speech = text(pers, 'speech', CAPS.speech, 'personality.speech');
    const says = text(pers, 'says', CAPS.says, 'personality.says');
    const wants = text(pers, 'wants', CAPS.wants, 'personality.wants');
    const agenda = text(pers, 'agenda', CAPS.agenda, 'personality.agenda');
    const relations = {};
    const relRaw = obj('relations');
    if (Object.keys(relRaw).length > CAPS.relations) fail(`${file}: "relations" has at most ${CAPS.relations} people`);
    for (const [who, row] of Object.entries(relRaw)) {
        if (!isObj(row)) { fail(`${file}: relations.${who} must be {attitude, reason, bond, knows}`); continue; }
        const r = {};
        if (row.attitude != null && row.attitude !== '') {
            const value = matchEnum(row.attitude, DISPOSITIONS);
            if (!value) { fail(`${file}: relations.${who}.attitude must be one of ${DISPOSITIONS.join(', ')}`); continue; }
            r.attitude = value;
        }
        const reason = text(row, 'reason', CAPS.relText, `relations.${who}.reason`), bond = text(row, 'bond', CAPS.relText, `relations.${who}.bond`);
        if (reason) r.reason = reason;
        if (bond) r.bond = bond;
        if (row.knows != null && row.knows !== '') {
            const knows = matchEnum(row.knows, REL_STATES);
            if (!knows) { fail(`${file}: relations.${who}.knows must be one of ${REL_STATES.join(', ')}`); continue; }
            r.knows = knows;
        }
        if (!Object.keys(r).length) continue;
        relations[who] = r;
    }
    const secrets = list(raw.secrets, 'secrets', CAPS.secrets).map((x, i) => {
        if (!isObj(x) || typeof x.text !== 'string' || !x.text.trim()) { fail(`${file}: secrets[${i}] must be {id, text, cover}`); return null; }
        const t = x.text.trim(), cover = typeof x.cover === 'string' ? x.cover.trim() : '';
        if (t.length > CAPS.secret || cover.length > CAPS.secret) { fail(`${file}: secrets[${i}] text and cover are at most ${CAPS.secret} characters`); return null; }
        return { id: secretKey({ id: x.id, text: t }), text: t, ...(cover ? { cover } : {}) };
    }).filter(Boolean);
    // P5/M6a: every secret has an id (made from its text when the file gives none); an npc_reveal stamp names it, so two may not share one.
    secrets.forEach((x, i) => { if (secrets.findIndex(y => y.id === x.id) !== i) fail(`${file}: secrets[${i}] has the id "${x.id}" another secret already has — give one of them an id`); });
    const facts = [], core = [];
    list(raw.facts, 'facts', null).forEach((f, i) => {
        const x = readFact(f);
        if (!x) { fail(`${file}: facts[${i}] must be text or {text, core}`); return; }
        if (x.text.length > CAPS.fact) { fail(`${file}: facts[${i}] is at most ${CAPS.fact} characters`); return; }
        if (facts.includes(x.text)) return;
        facts.push(x.text);
        if (x.core) core.push(x.text);
    });
    if (core.join(' ').length > CAPS.coreFacts) fail(`${file}: core facts are at most ${CAPS.coreFacts} characters in all`);
    if (facts.length - core.length > CAPS.facts) fail(`${file}: "facts" has at most ${CAPS.facts} entries besides the core ones`);
    const historical = list(raw.historical, 'historical', MEMORY_CAP).map((m, i) => {
        const t = typeof m === 'string' ? m.trim() : '';
        if (!t || t.length > 240) { fail(`${file}: historical[${i}] must be one short line (at most 240 characters)`); return null; }
        return t;
    }).filter(Boolean);
    if (raw.playable !== undefined && typeof raw.playable !== 'boolean') warn(`${file}: playable must be true or false (ignored)`);
    const unconfirmed = list(raw.unconfirmed, 'unconfirmed', CAPS.unconfirmed).map(x => str(x, 80)).filter(Boolean);
    let status = 'alive';
    if (raw.status != null && raw.status !== '') {
        const st = matchEnum(raw.status, NPC_STATUSES);
        if (!st) fail(`${file}: status must be one of ${NPC_STATUSES.join(', ')}`);
        else status = st;
    }
    const statusReason = text(raw, 'statusReason', CAPS.statusReason, 'statusReason');
    const conditions = list(raw.conditions, 'conditions', CAPS.conditions).map((c, i) => readCondition(c, `${file}: conditions[${i}]`, fail)).filter(Boolean);
    // Temporary effects the person had when the file was written (an Export with Include active effects). Never part of the base.
    const fileEffects = list(raw.activeEffects, 'activeEffects', CAPS.effects).map((e, i) => readEffect(e, `${file}: activeEffects[${i}]`, fail)).filter(Boolean);
    return {
        // The folded record calls `kind` npcKind: a presence row's `kind` is how they are here (schedule, stay, follow).
        aliases, unknownAs, pronouns, npcKind: kind, role, gist,
        status, ...(statusReason ? { statusReason } : {}),
        looks, body, appearance, worn, carried, outfit, ...(dressAs ? { dressAs } : {}),
        manner, speech, says, wants, agenda,
        relations, secrets, facts, core, historical, memory: historical.slice(-MEMORY_CAP), unconfirmed, conditions, fileEffects,
        // Reserved and ignored: a stats block (no mechanic reads it) and a portrait path (editor only, never fed). Kept for the round trip, silently.
        ...(raw.stats !== undefined ? { stats: JSON.parse(JSON.stringify(raw.stats)) } : {}),
        ...(raw.image !== undefined ? { image: raw.image } : {}),
        // Protagonist rework P1b: only sorts the Play-as picker (first). Being controlled is never part of the file.
        ...(raw.playable === true ? { playable: true } : {}),
    };
}

/**
 * M3a: worn items against the world's catalog (the cast validator; never at play time). A garment id the catalog lacks, a
 * zone that is not plain, a layer the garment does not allow, a clash or a strict garment sharing its layer are warnings
 * (the player is omnipotent: a save is never blocked by them). An inline garment (no catalog id) must give `covers` and
 * `layers` or `occupies` (an error). An appearance gist that names a catalog garment is a warning: clothing is computed.
 */
/**
 * The same worn-item checks for the Cast editor, live while typing: {errors, warnings} as plain sentences (no file name), so
 * a clash, a strict overlap, a layer the garment cannot take or a gist naming a garment shows before saving. Never blocks.
 */
export function wornWarnings(worn, { catalog = null, anatomy = null, kind = 'human', looks = '' } = {}) {
    const errors = [], warnings = [];
    if (!catalog || !Array.isArray(worn)) return { errors, warnings };
    const items = worn.filter(x => isObj(x) && (typeof x.garment === 'string' || typeof x.text === 'string'));
    // "outfit.worn[1]: …" reads "Item 2: …" and "outfit.worn: …" loses its path: the editor shows these beside the rows
    const plain = m => { const t = m.replace(/^: /, '').replace(/^outfit\.worn\[(\d+)\]/, (_, n) => `Item ${Number(n) + 1}`).replace(/^outfit\.worn: /, '').replace(/^appearance\.gist names/, 'The Looks line names'); return t.charAt(0).toUpperCase() + t.slice(1); };
    checkWorn(items, { file: '', fail: m => errors.push(plain(m)), warn: m => warnings.push(plain(m)), catalog, anatomy, kind, looks: String(looks ?? '') });
    return { errors, warnings };
}
function checkWorn(worn, { file, fail, warn, catalog, anatomy, kind, looks }) {
    const an = anatomy ? anatomyFor(anatomy, kind) : null;
    worn.forEach((x, i) => {
        const at = `${file}: outfit.worn[${i}]`;
        if (typeof x.garment === 'string') {
            const g = catalog.garments?.[x.garment];
            if (!g) { warn(`${at}: garment "${x.garment}" is not in the catalog (packs: ${(catalog.packs ?? []).join(', ') || 'none'})`); return; }
            if (typeof x.layer === 'string' && !(Array.isArray(g.layers) && g.layers.includes(x.layer))) warn(`${at}: layer "${x.layer}" is not one ${g.name ?? x.garment} can take (${(g.layers ?? g.occupies ?? []).join(', ')})`);
        } else {
            const missing = checkGarment(x.id ?? `item ${i}`, x, null, { inline: true }).filter(p => /needs "covers"|exactly one of/.test(p));
            if (missing.length) fail(`${at}: an inline garment needs "covers" and "layers" or "occupies"`);
        }
        for (const k of ['bare', 'cover', 'covers']) {
            if (x[k] === undefined || !an) continue;
            const bad = Array.isArray(x[k]) ? unknownZones(an, x[k]) : ['(not a list)'];
            if (bad.length) warn(`${at}.${k} has ${bad.length > 1 ? 'unknown zones' : 'an unknown zone'} ${bad.map(z => `"${z}"`).join(', ')} (plain zones only)`);
        }
    });
    const { clashes, byId } = layoutOutfit(worn, { catalog, anatomy, kind });
    const nm = id => byId.get(id)?.name || id;
    for (const c of clashes) {
        const where = c.zones.length > 3 ? `${c.zones.slice(0, 3).join(', ')} and ${c.zones.length - 3} more` : c.zones.join(', ');
        warn(c.strict ? `${file}: outfit.worn: ${nm(c.a)} and ${nm(c.b)} share the ${c.layer} layer on ${where}, and ${byId.get(c.a)?.strict ? nm(c.a) : nm(c.b)} allows nothing else there (strict)`
            : `${file}: outfit.worn: ${nm(c.a)} and ${nm(c.b)} both take the ${c.layer} layer on ${where}; the one covering more goes on top`);
    }
    const toks = normTokens(looks);
    for (const [form, id] of catalogIndex(catalog).garments) {
        const f = form.split(' ');
        if (f.length && toks.some((_, j) => f.every((w, k) => toks[j + k] === w))) { warn(`${file}: appearance.gist names the garment "${catalog.garments[id]?.name ?? id}"; clothing is worked out from outfit.worn, so keep the gist to the body`); break; }
    }
}

/** The schedule as a file writes it: full timed entries only (never a pattern or a pick), a might block as authored. */
export function scheduleRows(schedule) {
    return (schedule ?? []).filter(e => e && !e.broken).map(e => {
        if (isMight(e)) return JSON.parse(JSON.stringify(e.authored ?? { might: e.might, activity: e.activity, from: e.from, to: e.to, ...(e.wandering ? { wandering: true } : {}), ...(e.anywhere ? { anywhere: true } : {}) })); // as authored
        const row = { activity: e.activity };
        if (e.place) row.place = e.place;
        else {
            if (e.where) row.where = e.where;
            if (e.near) row.near = e.near;
        }
        if (e.from) row.from = e.from;
        if (e.to) row.to = e.to;
        if (e.importance) row.importance = e.importance;
        // place first when they have one, so a saved file reads like the other entries
        if (row.place) { const { place, activity, ...rest } = row; return { place, activity, ...rest }; }
        return row;
    });
}

const IMPORTANCE_RANK = { high: 3, normal: 2, low: 1 };
/**
 * Where someone works, read from their full schedule entries (there is no `job` key and no stored pick): the highest-importance
 * entry, then entry order. Is-at entries with a place count at any importance (today's identity fallback); a high-importance
 * might block (an engine-made area job) counts as its top-share option, and a high-importance off-map entry as its `near`
 * text. {kind: 'place' (a room, area or stub key in `value`) | 'offmap' (plain text), value, entry, index} or null.
 */
export function workPlaceOf(schedule) {
    const rows = [];
    (schedule ?? []).forEach((e, i) => {
        if (!e || e.broken) return;
        const r = IMPORTANCE_RANK[e.importance] ?? IMPORTANCE_RANK.normal;
        if (isMight(e)) {
            if (e.importance !== 'high') return;
            const opts = e.options ?? readMightEntry(e).entry?.options ?? []; // raw entries (a stamp, a file) carry no parsed table
            const top = opts.filter(o => o && !isNowhere(o.text)).reduce((a, o) => (!a || (o.share ?? 0) > (a.share ?? 0) ? o : a), null);
            if (top) rows.push({ kind: 'place', value: top.text, entry: e, index: i, r });
            return;
        }
        if (e.place) { rows.push({ kind: 'place', value: e.place, entry: e, index: i, r }); return; }
        if (e.importance === 'high' && e.near) rows.push({ kind: offmapText(e.near) != null || !String(e.near).includes(':') ? 'offmap' : 'place', value: offmapText(e.near) ?? e.near, entry: e, index: i, r });
    });
    rows.sort((a, b) => b.r - a.r || a.index - b.index);
    const best = rows[0];
    return best ? { kind: best.kind, value: best.value, entry: best.entry, index: best.index } : null;
}
/**
 * A kept schedule in one short line, computed from its entries (never stored text, so a grid edit cannot leave it stale):
 * "works at the Forge 08:00–17:00 (6 entries)". The hours run from the first to the last entry at that work place with its
 * importance. `nameOf` labels a place key.
 */
export function scheduleLine(schedule, { nameOf = a => a } = {}) {
    const list = (schedule ?? []).filter(e => e && typeof e === 'object');
    const n = list.length;
    const count = `${n} ${n === 1 ? 'entry' : 'entries'}`;
    const work = workPlaceOf(list);
    if (!work) return `(${count})`;
    const same = list.filter(e => !e.broken && (e.importance ?? 'normal') === (work.entry.importance ?? 'normal')
        && (isMight(e) ? e === work.entry || (e.options ?? readMightEntry(e).entry?.options ?? []).some(o => o.text === work.value) : (e.place ?? (offmapText(e.near ?? '') ?? e.near)) === work.value));
    const first = same[0] ?? work.entry, last = same.at(-1) ?? work.entry;
    const hours = first.from && last.to ? ` ${first.from}–${last.to}` : '';
    const where = work.kind === 'offmap' ? work.value : (nameOf(work.value) || work.value);
    return `works at ${where}${hours} (${count})`;
}

/**
 * P5/M6a: a secret's key, what an npc_reveal stamp names: its id, else one made from its text (its words joined by "_", at most
 * 40 characters), so a secret added in the chat without an id still has one.
 */
export const secretKey = x => (typeof x?.id === 'string' && x.id.trim() ? x.id.trim() : normName(x?.text).replace(/ /g, '_').slice(0, 40).replace(/_+$/, '') || 'secret');

/** One `facts` entry of a file: {text, core}; null when it is not a fact. */
export function readFact(f) {
    if (typeof f === 'string') { const t = f.trim(); return t ? { text: t, core: false } : null; }
    if (isObj(f) && typeof f.text === 'string' && f.text.trim()) return { text: f.text.trim(), core: f.core === true };
    return null;
}
/** P6/M6b: a condition's stable key — its own id when given, else a slug from its text. */
export function condKey(c) {
    const id = typeof c?.id === 'string' ? c.id.trim() : typeof c?.condId === 'string' ? c.condId.trim() : '';
    if (id) return id;
    return slug(typeof c === 'string' ? c : c?.text) || 'condition';
}
/** P6/M6b (#11): does this condition stop the person from hearing spoken dialogue? */
export function conditionBlocksHearing(c) {
    if (!c) return false;
    if (typeof c === 'string') return CANT_HEAR_RE.test(c);
    if (c.cantHear === true) return true;
    if (c.cantHear === false) return false;
    return CANT_HEAR_RE.test(String(c.text ?? ''));
}
/** P6/M6b (#11): can this person hear spoken dialogue right now? False when dead/missing or under a hearing-blocking condition. */
export function canHear(person) {
    if (!person) return true;
    if (person.status === 'dead' || person.status === 'missing') return false;
    const conds = Array.isArray(person.conditions) ? person.conditions : [];
    return !conds.some(conditionBlocksHearing);
}
/** P6/M6b: read one condition entry from a cast file (string or {id?, text, cantHear?, lasts?}). */
export function readCondition(c, label = 'condition', fail = () => {}) {
    if (typeof c === 'string') {
        const t = c.trim();
        if (!t) { fail(`${label} must be non-empty text or {text, cantHear?, lasts?}`); return null; }
        if (t.length > CAPS.condition) { fail(`${label} is at most ${CAPS.condition} characters`); return null; }
        return { id: condKey({ text: t }), text: t };
    }
    if (!isObj(c) || typeof c.text !== 'string' || !c.text.trim()) { fail(`${label} must be non-empty text or {text, cantHear?, lasts?}`); return null; }
    const t = c.text.trim();
    if (t.length > CAPS.condition) { fail(`${label}.text is at most ${CAPS.condition} characters`); return null; }
    const out = { id: condKey({ id: c.id, text: t }), text: t };
    if (typeof c.cantHear === 'boolean') out.cantHear = c.cantHear;
    if (c.lasts != null && c.lasts !== '') {
        const mins = Number(c.lasts);
        if (!Number.isFinite(mins) || mins <= 0 || mins > CAPS.conditionMinutes) { fail(`${label}.lasts must be minutes between 1 and ${CAPS.conditionMinutes}`); return null; }
        out.lasts = Math.round(mins);
    }
    return out;
}

const KEEP = v => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length) && !(isObj(v) && !Object.keys(v).length);
const pickKeys = (obj, keys) => { const out = {}; for (const k of keys) if (KEEP(obj?.[k])) out[k] = JSON.parse(JSON.stringify(obj[k])); return out; };
/** The v2 file's appearance keys, in file (tier) order, besides gist and notes. */
export const APPEARANCE_KEYS = ['age', 'size', 'height', 'build', 'build_detail', 'gait', 'disguise', 'features', 'marks', 'gistFrom'];

/**
 * A v2 cast file from a folded or validated NPC, keys in tier order (docs/npc-design.md). The schedule is its full entries
 * only (no `job`, no pick). The chat's memories and its attitudes are the playthrough, not the template: they are written
 * only with `includePlay` ("Include this playthrough" on Update); otherwise the file keeps its own `historical` and
 * starting relations. Remember's made-up paths are written as `unconfirmed`. Following and holds stay in the chat.
 */
export function exportRecord(npc, { includePlay = false } = {}) {
    if (!npc?.id) return null;
    const out = { schema: SCHEMA, id: npc.id, name: npc.name }; // name-ok: a cast file export
    if (Array.isArray(npc.aliases) && npc.aliases.length) out.aliases = [...npc.aliases];
    for (const k of ['unknownAs', 'pronouns']) if (npc[k]) out[k] = npc[k];
    if (npc.npcKind) out.kind = npc.npcKind;
    const expStatus = includePlay ? (npc.status ?? 'alive') : (npc.baseStatus ?? npc.status ?? 'alive');
    if (expStatus && expStatus !== 'alive' && NPC_STATUSES.includes(expStatus)) {
        out.status = expStatus;
        const sr = includePlay ? npc.statusReason : (npc.baseStatusReason ?? npc.statusReason);
        if (sr) out.statusReason = sr;
    }
    out.identity = { ...(npc.role ? { role: npc.role } : {}), gist: npc.gist ?? '' };
    const appearance = { ...(npc.looks ? { gist: npc.looks } : {}), ...pickKeys(npc.appearance, APPEARANCE_KEYS), ...(npc.body ? { notes: npc.body } : {}) };
    if (Object.keys(appearance).length) out.appearance = appearance;
    const outfit = { ...pickKeys({ worn: npc.worn, carried: npc.carried }, ['worn', 'carried']), ...(npc.outfit ? { note: npc.outfit } : {}), ...(npc.dressAs ? { dress_as: npc.dressAs } : {}) };
    if (Object.keys(outfit).length) out.outfit = outfit;
    const expAgenda = includePlay ? (npc.agenda ?? '') : (npc.baseAgenda !== undefined ? npc.baseAgenda : (npc.agenda ?? ''));
    const personality = pickKeys({ ...npc, agenda: expAgenda }, ['manner', 'speech', 'says', 'wants', 'agenda']);
    if (Object.keys(personality).length) out.personality = personality;
    const relations = {};
    // M4b / P2a (Ast R1 #7): one relation record. Bonds come from it; attitudes come from it only with includePlay, else
    // from the file's starting rows (castRelations; a validated record has none and is its own start). An authored starting
    // knows override (a plain string in REL_STATES on start[who]) is exported; play-time knows objects are never exported.
    const start = npc.castRelations ?? npc.relations ?? {};
    for (const who of new Set([...Object.keys(npc.relations ?? {}), ...Object.keys(start)])) {
        const row = npc.relations?.[who];
        const r = { ...pickKeys(includePlay ? row : start[who], ['attitude', 'reason']), ...pickKeys(row, ['bond']) };
        if (typeof start[who]?.knows === 'string' && REL_STATES.includes(start[who].knows)) r.knows = start[who].knows;
        if (Object.keys(r).length) relations[who] = r;
    }
    if (Object.keys(relations).length) out.relations = relations;
    const secrets = (npc.secrets ?? []).filter(x => x?.text).map(x => pickKeys(x, ['id', 'text', 'cover']));
    if (secrets.length) out.secrets = secrets;
    const core = new Set(npc.core ?? []);
    const facts = (npc.facts ?? []).map(f => (core.has(f) ? { text: f, core: true } : f));
    if (facts.length) out.facts = facts;
    const historical = includePlay ? (npc.memory ?? []).slice() : (npc.historical ?? []).slice();
    if (historical.length) out.historical = historical;
    const schedule = scheduleRows(npc.schedule);
    if (schedule.length) out.schedule = schedule;
    const unconfirmed = [...new Set([...(npc.unconfirmed ?? [])])].filter(Boolean).slice(0, CAPS.unconfirmed);
    if (unconfirmed.length) out.unconfirmed = unconfirmed;
    const expConds = includePlay ? (npc.conditions ?? []) : (npc.baseConditions !== undefined ? npc.baseConditions : (npc.conditions ?? []));
    const cleanConds = (Array.isArray(expConds) ? expConds : []).filter(c => c?.text).map(c => pickKeys(c, ['id', 'text', 'cantHear', 'lasts']));
    if (cleanConds.length) out.conditions = cleanConds;
    if (Array.isArray(npc.activeEffects) && npc.activeEffects.length) out.activeEffects = JSON.parse(JSON.stringify(npc.activeEffects));
    if (npc.stats !== undefined) out.stats = JSON.parse(JSON.stringify(npc.stats));
    if (npc.image !== undefined) out.image = npc.image;
    if (npc.playable === true) out.playable = true;
    return out;
}

/**
 * What may be written to a cast file: the base appearance (the file plus the lasting effects) and the facts (facts have
 * no end, so every one is lasting). Looks, Notes, Outfit note, features, marks, worn and carried all come from the lasting
 * result (or the pinned base when that is not worked out yet), never from the live one: a temporary change, a full rewrite
 * included, stays out. Runtime (following, holds, rolls) stays out too; memories and attitudes only with `includePlay`.
 */
export function authorRecord(npc, { includePlay = false, effects = null } = {}) {
    if (!npc?.id) return null;
    const lasting = isObj(npc.lasting) && !npc.lasting.unresolved ? npc.lasting : null;
    const base = isObj(npc.base) ? npc.base : null;
    const facts = Array.isArray(npc.facts) ? npc.facts.slice() : npc.facts;
    const pick = k => (lasting ? lasting[k] : base ? base[k] : npc[k]) ?? '';
    const own = lasting ? { appearance: lasting.appearance, worn: lasting.worn, carried: lasting.carried } : base ? { appearance: base.appearance ?? npc.pinned?.appearance, worn: npc.pinned?.worn, carried: npc.pinned?.carried } : {};
    // `effects` (Include active effects): the temporary changes in force, as their own list. The base above stays lasting only.
    return exportRecord({ ...npc, ...own, looks: pick('looks'), body: pick('body'), outfit: pick('outfit'), facts, activeEffects: Array.isArray(effects) ? effects : undefined }, { includePlay });
}

// ---- Place lore (docs/lore.md). A place has a sensory description (fed on moves and looks) and lore: background
// knowledge, fed only when the narrator asks with [ws_flag: lore | Place] or the
// player writes [lore]. The narrator always sees a one-line index of the lore on file. Cast NPCs are written as
// {{npc:castId}} tokens in lore and descriptions; the engine renders them as names before SillyTavern's macros run.
export const NPC_TOKEN = /\{\{\s*npc\s*:\s*([^{}\s]*)\s*\}\}/gi;

/** The cast ids in a text's {{npc:id}} tokens, in order, unique. */
export const npcTokenIds = text => [...new Set([...String(text ?? '').matchAll(NPC_TOKEN)].map(m => m[1].toLowerCase()))];

// ---- P3b (§2.6): stored-text backup check (real names by instruction, optional [h] handle resolution, ⚠ warning on
// known figure labels or distinctive unknownAs, never rewriting labels, leaving bare common noun phrases alone).
const STORE_ARTICLE_RE = /^(?:the|a|an)\s+/i;
const storeEsc = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const storeInPlace = (all, at, m, places) => (places ?? []).some(pl => typeof pl === 'string' && pl.includes(m) && (() => { const i = all.lastIndexOf(pl, at); return i >= 0 && i <= at && i + pl.length >= at + m.length; })());

/**
 * Whether an unknownAs label is distinctive enough to flag in stored text (2+ content words after stripping a leading
 * article, e.g. "the bald smith", "the tall woman in red"). Bare common noun phrases ("the guard", "the woman",
 * "a merchant", "the landlady") return false and are left alone.
 */
export function isDistinctiveUnknownAs(label) {
    const bare = String(label ?? '').trim().replace(STORE_ARTICLE_RE, '').replace(/[.,!?;:]+$/g, '').trim();
    if (!bare) return false;
    return bare.split(/\s+/).filter(Boolean).length >= 2;
}

/**
 * P3b (§2.6) stored-text check, in order:
 * 1. Optional [h] handles (only when resolveHandles && handleOf): resolves [h] (or "<label> [h]") to the person's real name.
 * 2. Real names and aliases stay as written.
 * 3. Backup check (NO rewrite): flags known figure labels (disguise / live figureLabel) and distinctive unknownAs
 *    with warnings. Bare common noun phrases ("the guard", "the woman", "a merchant") are left alone with no flag.
 * Returns { text, flagged, warnings: [{ id, name, label, kind, message }], resolved: [{ handle, id, name }] }.
 */
export function checkStoredText(text, people = [], { resolveHandles = false, handleOf = null, figureOf = null, places = [] } = {}) {
    let out = String(text ?? '');
    const list = (people ?? []).filter(p => p?.id);
    const resolved = [];

    // 1. Optional [h] handles -> real name.
    if (resolveHandles && typeof handleOf === 'function' && out.includes('[')) {
        const byHandle = new Map();
        for (const p of list) {
            const h = handleOf(p.id);
            if (h && p.name) byHandle.set(String(h).toLowerCase(), p); // name-ok: storeCheck
        }
        if (byHandle.size) {
            for (const [h, p] of byHandle) {
                const real = p.name; // name-ok: storeCheck resolves [h] handles to real name for storage
                const fig = (typeof figureOf === 'function' ? figureOf(p)?.label : null) || p.figureLabel || p.disguise || p.appearance?.disguise || '';
                const hRe = new RegExp(`\\[${storeEsc(h)}\\]`, 'gi');
                out = out.replace(hRe, (_m, at, all) => {
                    resolved.push({ handle: h, id: p.id, name: real });
                    const before = all.slice(0, at);
                    // Already preceded by real name / alias: drop the handle only.
                    for (const n of [real, ...(Array.isArray(p.aliases) ? p.aliases : [])].filter(x => typeof x === 'string' && x.trim())) {
                        if (new RegExp(`(?:^|[^\\p{L}\\p{N}_])${storeEsc(n.trim())}\\s*$`, 'u').test(before)) return '';
                    }
                    return real;
                });
                // Clean up "<label> <realName>" if a prompt's "label [h]" was copied, or trailing double space from "Name [h]".
                if (resolved.some(r => r.id === p.id)) {
                    for (const lbl of [p.unknownAs, fig].filter(x => typeof x === 'string' && x.trim())) {
                        const dupRe = new RegExp(`(?<![\\p{L}\\p{N}_])${storeEsc(lbl.trim())}\\s+${storeEsc(real)}\\b`, 'giu');
                        out = out.replace(dupRe, () => real);
                    }
                    out = out.replace(/  +/g, ' ').replace(/\s+([.,!?;:])/g, '$1').trim();
                }
            }
        }
    }

    // 3. Backup check (no rewrite): known figure labels and distinctive unknownAs.
    const warnings = [];
    const seen = new Set();
    for (const p of list) {
        const candidates = [];
        const addCand = (raw, kind) => {
            const v = String(raw ?? '').trim();
            if (!v || v.length < 3) return;
            const bare = v.replace(STORE_ARTICLE_RE, '').trim();
            if (!bare) return;
            if (kind === 'unknownAs' && !isDistinctiveUnknownAs(v)) return;
            // Don't flag if the candidate is identical to the person's own real name or alias.
            const realNames = [p.name, ...(Array.isArray(p.aliases) ? p.aliases : [])].filter(x => typeof x === 'string' && x.trim()).map(normName); // name-ok: storeCheck
            if (realNames.includes(normName(v)) || realNames.includes(normName(bare))) return;
            const key = `${p.id}|${normName(bare)}`;
            if (candidates.some(c => c.key === key)) return;
            candidates.push({ key, bare, kind });
        };
        const liveFig = typeof figureOf === 'function' ? figureOf(p)?.label : null;
        if (liveFig) addCand(liveFig, 'figure');
        if (p.figureLabel) addCand(p.figureLabel, 'figure');
        if (p.disguise) addCand(p.disguise, 'figure');
        if (p.appearance?.disguise) addCand(p.appearance.disguise, 'figure');
        if (p.unknownAs) addCand(p.unknownAs, 'unknownAs');

        for (const c of candidates) {
            const re = new RegExp(`(?<![\\p{L}\\p{N}_])(?:(?:the|a|an)\\s+)?${storeEsc(c.bare)}(?![\\p{L}\\p{N}_])`, 'giu');
            let m;
            while ((m = re.exec(out)) !== null) {
                if (storeInPlace(out, m.index, m[0], places)) continue;
                const dedup = `${p.id}|${normName(m[0])}`;
                if (seen.has(dedup)) continue;
                seen.add(dedup);
                const who = p.name || p.id; // name-ok: storeCheck warning message
                const what = c.kind === 'figure' ? 'disguise/figure label' : 'unknown label';
                warnings.push({ id: p.id, name: who, label: m[0], kind: c.kind, message: `"${m[0]}" looks like ${who}'s ${what}; store their real name (${who}) instead.` });
            }
        }
    }

    return { text: out, flagged: warnings.length > 0, warnings, resolved };
}
