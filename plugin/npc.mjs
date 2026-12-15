// NPC record checks and the near-index: server only (cast files). The rest of the NPC code is in shared/npc.mjs
// (both sides) and extension/npc.mjs (play).
import { DISPOSITIONS, NPC_ID, PATTERN_KEYS, PATTERN_RULE, SCHEMA, isMight, isNowhere, isObj, matchEnum, normName, parseHm, readMightEntry, readRecordFields, resolveNear, str, windowsOverlap } from './shared/npc.mjs';
import { ANATOMY } from './anatomy.mjs';

export { parseHm };
const NOWHERE_KEY = '\u0000nowhere';

export const DISPOSITION_ALL = ['unknown', ...DISPOSITIONS];

export const IMPORTANCE = ['low', 'normal', 'high'];

/** The fix a v1 (or unversioned) file's error names. */
export const V1_FIX = 're-create it in the editor, or hand-edit it to v2 ("schema": 2; see worlds/riverton/cast/hesk.json)';

/**
 * One cast record (a v2 file: docs/npc-design.md). Never throws. A file without `"schema": 2` is rejected with one error
 * naming the file and the fix (no converter). `places` (a Set of addresses), when given, marks a schedule place that is not
 * in the world as broken. A place that exists here can still expire later; that is decided when the schedule is resolved.
 * The result is the folded record the play side reads (one field-name set): role, gist, looks (appearance.gist), body
 * (appearance.notes), outfit (outfit.note), appearance {age, size, …}, worn, carried, manner, speech, says, wants,
 * relations (the starting rows of the one relation record, M4b), secrets, facts + core, historical + memory (until M5),
 * schedule, unconfirmed, stats and image (both loaded and ignored).
 */
export function validateRecord(raw, { file = 'npc', places = null, nearIndex = null, anatomy = ANATOMY, catalog = null } = {}) {
    const problems = [];
    const errors = [];
    const fail = m => { problems.push(m); errors.push(m); };
    const note = m => problems.push(m);
    // Warnings load and save (a hand-written overlap, a single-word off-map name, a place not on the map yet, a field that
    // is ignored); every other problem blocks a save from the editor.
    const warnings = [];
    const warn = m => { problems.push(m); warnings.push(m); };
    const empty = (extra = {}) => ({ ok: false, id: '', name: '', gist: '', role: '', problems, warnings, schedule: [], from: 'cast', ...extra });
    if (!isObj(raw)) { fail(`${file}: not an object`); return empty(); }
    const id = typeof raw.id === 'string' ? raw.id.trim() : '';
    if (raw.schema !== SCHEMA) {
        fail(`${file}: not a v2 cast file (${raw.schema == null ? 'no "schema"' : `"schema": ${JSON.stringify(raw.schema)}`}); ${V1_FIX}`);
        return empty({ id: NPC_ID.test(id) ? id : '', name: str(raw.name, 80) ?? '', v1: true });
    }
    if (!NPC_ID.test(id)) fail(`${file}: "id" must be a lowercase slug (letters, digits, dashes or underscores)`);
    const stem = String(file).replace(/\.json$/i, '');
    if (id && stem && stem !== id && stem !== 'npc') warn(`${file}: file name should match "id" (${id})`);
    const name = str(raw.name, 80);
    if (!name) fail(`${file}: "name" is required`);
    const f = readRecordFields(raw, { file, fail, warn, anatomy, catalog });
    const schedule = [];
    if (raw.schedule != null) {
        if (!Array.isArray(raw.schedule)) {
            if (isObj(raw.schedule) && PATTERN_KEYS.some(k => raw.schedule[k] !== undefined)) fail(`${file}: "schedule" holds a pattern (${PATTERN_RULE})`);
            else fail(`${file}: "schedule" must be a list`);
        } else {
            raw.schedule.forEach((e, i) => {
                const bad = isObj(e) ? PATTERN_KEYS.filter(k => e[k] !== undefined) : [];
                if (bad.length) fail(`${file} schedule[${i}]: "${bad.join('", "')}" is not an entry key (${PATTERN_RULE})`);
                schedule.push(isObj(e) && Array.isArray(e.might) ? validateMight(e, `${file} schedule[${i}]`, places, note, nearIndex, warn) : validateEntry(e, `${file} schedule[${i}]`, places, note, nearIndex, warn));
            });
            overlapNotes(schedule, `${file} schedule`, warn);
        }
    }
    const ok = errors.length === 0 && !!id && !!name && !!f.gist;
    return {
        ok, id, name: name ?? '', ...f, schedule,
        problems, warnings, from: 'cast',
    };
}

function validateEntry(e, where, places, fail, nearIndex = null, warn = fail) {
    if (!isObj(e)) { fail(`${where}: must be an object`); return { place: '', activity: '', broken: true, problem: 'not an object' }; }
    const place = str(e.place, 200) ?? '';
    const activity = str(e.activity, 200) ?? '';
    const whereLabel = str(e.where, 80) ?? '';
    const near = str(e.near, 200) ?? '';
    const problems = [];
    // A place puts them on the map. No place is a placeless entry: off the map, with activity required.
    if (!activity) problems.push('activity is required');
    if (!place && !activity) problems.push('activity is required');
    let fromMin = null, toMin = null, from = null, to = null;
    if (e.from != null && String(e.from).trim()) {
        fromMin = parseHm(e.from);
        if (fromMin == null) problems.push('from must look like "08:00"');
        else from = String(e.from).trim();
    }
    if (e.to != null && String(e.to).trim()) {
        toMin = parseHm(e.to);
        if (toMin == null) problems.push('to must look like "17:00"');
        else to = String(e.to).trim();
    }
    let importance = null;
    if (e.importance != null && String(e.importance).trim()) {
        importance = matchEnum(e.importance, IMPORTANCE);
        if (!importance) problems.push('importance must be low, normal or high');
    }
    let nearNote = '';
    if (!place && near && nearIndex) {
        const resolved = resolveNear(near, nearIndex);
        if (resolved.kind === 'text' && resolved.warn === 'typo') {
            nearNote = 'probably a typo';
            warn(`${where}: near "${near}" matches no place and no stub region (a single word; probably a typo)`);
        } else if (resolved.kind === 'text') nearNote = 'not in the list';
    }
    let broken = problems.length > 0;
    let problem = problems.join('; ');
    if (!broken && place && places && !places.has(place)) {
        broken = true;
        problem = 'place is not in this world';
        fail(`${where}: ${problem} (${place})`);
    } else if (broken) fail(`${where}: ${problem}`);
    return {
        ...(place ? { place } : {}), activity,
        ...(!place && whereLabel ? { where: whereLabel } : {}),
        ...(!place && near ? { near } : {}),
        ...(nearNote ? { nearNote } : {}),
        ...(from ? { from } : {}), ...(to ? { to } : {}), fromMin, toMin,
        ...(importance ? { importance } : {}), ...(broken ? { broken: true, problem } : {}),
    };
}

/**
 * What one might option is in this world: a room, an area (subregion or region), a stub place, plain off-map text, or nowhere.
 * An address-like option (with a colon) that is on no map is `unknown`. Without a place list everything but nowhere is unchecked.
 */
export function mightOptionKind(text, places = null, nearIndex = null) {
    if (isNowhere(text)) return 'nowhere';
    if (places?.has?.(text) || nearIndex?.rooms?.has?.(text)) return 'room';
    if (nearIndex?.subs?.has?.(text) || nearIndex?.regions?.has?.(text)) return 'area';
    if (nearIndex?.stubs?.has?.(text)) return 'stub';
    if (!places && !nearIndex) return 'unchecked';
    return text.includes(':') ? 'unknown' : 'text';
}

/**
 * A might-be-at entry (shared readMightEntry plus the world checks). An option that is not on this map yet stays in the
 * table: the roll resolves it against the live map (a room made in play counts), and until it exists that share is away.
 * Every option unknown is not broken either: the whole block is away until one exists. Both get a note that does not block loading.
 */
function validateMight(e, where, places, note, nearIndex = null, warn = note) {
    const { entry, warnings } = readMightEntry(e);
    for (const w of warnings) warn(`${where}: ${w}`);
    if (!entry.broken && (places || nearIndex)) {
        const unknown = entry.options.filter(o => mightOptionKind(o.text, places, nearIndex) === 'unknown');
        if (unknown.length && unknown.length === entry.options.length) warn(`${where}: no might option is on the map yet (${unknown.map(o => o.text).join(', ')}); the whole block is away until one exists`);
        else for (const o of unknown) warn(`${where}: might option "${o.text}" is not on the map yet; that share is away until it exists`);
        for (const o of entry.options) if (mightOptionKind(o.text, places, nearIndex) === 'text' && !/\s/.test(o.text)) warn(`${where}: might option "${o.text}" matches no place and no stub region (a single word; probably a typo), so it is read as off the map`);
    }
    if (!entry.broken) {
        const seen = new Set(), twice = new Set();
        for (const o of entry.options) { const k = isNowhere(o.text) ? NOWHERE_KEY : normName(o.text); if (seen.has(k)) twice.add(o.text); seen.add(k); }
        for (const x of twice) warn(`${where}: "${x}" is listed twice; their shares add up. Remove one`);
    }
    if (!entry.broken && entry.anywhere && nearIndex && !entry.options.some(o => mightOptionKind(o.text, places, nearIndex) === 'area')) warn(`${where}: "anywhere" has no effect: no option is an area`);
    if (entry.broken) note(`${where}: ${entry.problem}`);
    return entry;
}

/** A load note for each hand-written overlap between a might block and another timed entry (the might block wins). */
function overlapNotes(schedule, where, note) {
    const timed = schedule.map((e, i) => ({ e, i })).filter(({ e }) => e && !e.broken && e.fromMin != null && e.toMin != null);
    for (const a of timed) for (const b of timed) {
        if (b.i <= a.i || !(isMight(a.e) || isMight(b.e))) continue;
        if (windowsOverlap(a.e.fromMin, a.e.toMin, b.e.fromMin, b.e.toMin)) note(`${where}[${a.i}] and [${b.i}] overlap (${a.e.from}–${a.e.to}, ${b.e.from}–${b.e.to}); the might block is used there`);
    }
}

/** Index for resolveNear from a loaded world (rooms, subregions, regions, stub regions). */
export function nearIndexFrom(world) {
    if (!world?.locations) return null;
    const rooms = new Set(world.locations.keys());
    const subs = new Set(world.subregions?.keys?.() ?? []);
    const regions = new Set(world.regions?.keys?.() ?? []);
    const stubs = world.elsewhere instanceof Map ? world.elsewhere : new Map();
    const nameOf = a => world.locations.get(a)?.name || world.subregions?.get(a)?.name || world.regions?.get(a)?.name || stubs.get(a)?.name || a;
    return { rooms, subs, regions, stubs, nameOf, exists: a => rooms.has(a), relocate: {} };
}
