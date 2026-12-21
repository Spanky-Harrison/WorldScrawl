// The cast browser and editor's data side (pure, no DOM): the list (cast files plus people created in play), search and
// filters, the editor form <-> cast record, inline validation, the in-play view's rows, and the map's NPC markers.
// The server validates again on save (plugin/npc.mjs validateRecord); these checks are for showing problems inline.
import { BUILDS, CAPS, GIST_FIELDS, NPC_STATUSES, checkStoredText, condKey, formatHeight, parseHeight, NPC_ID, REL_STATES, RESERVED_FEATURE_KEYS, SIZES, authorRecord, exportRecord, gistKeyOfTarget, isNowhere, mightTable, normName, parseHm, parseMightOption, renameGistKey, secretKey, suggestGistFrom, windowsOverlap, wornWarnings } from '../shared/npc.mjs';
export { NPC_STATUSES };
// P1b-2: the character the player controls (V, a cast id; null outside a chat or before a pick). The fields that used to be
// "toward the player" read and write that person's row (relations[V]). The Cast pane sets it from the map state (state.protagonist).
let SELF = null;
export const setSelf = id => { SELF = typeof id === 'string' && id ? id : null; };
export const selfOf = () => SELF;
/** P1c: the editor labels for the fields toward V (the character the player controls), named after V; null when there is no V
 *  (no chat open, or no Play-as pick yet): recordFromForm only writes those fields to relations[V], so they are hidden then. */
export function selfFieldLabels(chatMode, nameOf) {
    if (!SELF) return null;
    const name = String(nameOf?.(SELF) ?? '').trim() || SELF;
    return { name, disposition: chatMode ? 'Toward ' + name : 'Starts toward ' + name, reason: 'Because', bond: 'Bond with ' + name };
}
export { suggestGistFrom, renameGistKey };
import * as C from '../shared/cards.mjs';
import { ITEM_KEYS, itemLabel } from '../shared/outfit.mjs';
export const DISPOSITIONS = ['hostile', 'unfriendly', 'indifferent', 'friendly', 'helpful'];
export const IMPORTANCE = ['low', 'normal', 'high'];
const HM = /^(\d{1,2}):(\d{2})$/;
const hmOk = t => { const m = HM.exec(String(t ?? '').trim()); return !!m && +m[1] < 24 && +m[2] < 60; };
const s = v => (typeof v === 'string' ? v.trim() : '');

/** Every place a cast record names (schedule entries, and the map places a might entry lists). */
export function npcPlaces(rec) {
    const out = [];
    for (const e of rec?.schedule ?? []) {
        if (e?.place) out.push(e.place);
        if (Array.isArray(e?.might)) for (const o of mightShares(e)) if (o.text.includes(':')) out.push(o.text);
    }
    return [...new Set(out)];
}
/** A might entry's options with their percent shares: [{text, share}] (from a loaded entry's table, or worked out from the written list). */
export function mightShares(e) {
    if (Array.isArray(e?.options)) return e.options.map(o => ({ text: o.text, share: o.share ?? 0 }));
    return mightTable((Array.isArray(e?.might) ? e.might : []).map(parseMightOption).filter(Boolean)).options.map(o => ({ text: o.text, share: o.share }));
}
/** "might be at Market Lane 20%, the store 20% (wandering), 10:00–13:00": a might entry for the cast panel (away is left out). */
export function mightText(e, placeName = a => a) {
    const opts = mightShares(e).filter(o => !isNowhere(o.text)).map(o => `${o.text.includes(':') ? placeName(o.text) : o.text} ${o.share}%`);
    return `might be at ${opts.join(', ') || 'nowhere in particular'}${e?.wandering || e?.anywhere ? ` (${[e?.wandering ? 'wandering' : '', e?.anywhere ? 'anywhere' : ''].filter(Boolean).join(', ')})` : ''}, ${e?.from ?? ''}–${e?.to ?? ''}`;
}
const MIGHT_KEYS = ['might', 'activity', 'from', 'to', 'wandering', 'anywhere', 'importance'];
/** A might entry as written (a loaded entry keeps it as `authored`), for the editor to carry through unchanged. */
const writtenMight = e => {
    const src = e?.authored && typeof e.authored === 'object' ? e.authored : e;
    const out = {};
    for (const k of Object.keys(src ?? {})) if (MIGHT_KEYS.includes(k)) out[k] = JSON.parse(JSON.stringify(src[k]));
    return out;
};
/** Does an address sit at or inside a place / subregion (riverton:streets) / region (riverton)? */
export const within = (addr, p) => !!addr && !!p && (addr === p || addr.startsWith(`${p}/`) || (!p.includes(':') && addr.startsWith(`${p}:`)));

/**
 * One list for the browser. `cast` is GET /cast's npcs; `play` the map state's npcs (this chat, or []).
 * Each row: {key, id, name, gist (identity.gist), status: 'cast'|'play'|'broken', rec (cast record or null), play (in-play state or null), places, disposition}.
 */
export function castRows(cast = [], play = []) {
    const byId = new Map((play ?? []).map(n => [n.id, n]));
    const rows = [];
    for (const rec of cast ?? []) {
        const broken = !rec.ok || (rec.schedule ?? []).some(e => e.broken);
        const p = rec.ok ? byId.get(rec.id) ?? null : null;
        rows.push({ key: `file:${rec.file ?? rec.id}`, id: rec.id ?? '', name: rec.name || rec.id || rec.file || '(unnamed)', gist: rec.gist ?? '', role: rec.role ?? '', unknownAs: rec.unknownAs ?? '', status: broken ? 'broken' : 'cast',
            rec, play: p, places: npcPlaces(rec), disposition: (p ? p.relations?.[SELF]?.attitude : rec.relations?.[SELF]?.attitude) || 'unknown', problems: rec.problems ?? [] });
    }
    const castIds = new Set((cast ?? []).filter(r => r.ok).map(r => r.id));
    for (const p of play ?? []) if (!castIds.has(p.id)) rows.push({ key: `play:${p.id}`, id: p.id, name: p.name, gist: p.gist ?? '', role: p.role ?? '', unknownAs: p.unknownAs ?? '', status: 'play', rec: null, play: p,
        places: p.position?.place ? [p.position.place] : [], disposition: p.relations?.[SELF]?.attitude || 'unknown', problems: [] });
    rows.sort((a, b) => a.name.localeCompare(b.name));
    return rows;
}

/** Search (name, id, unknownAs, identity role and gist) and filters: place (a place, subregion or region; schedule, sighting, or where they are now), status, disposition. */
export function filterRows(rows, { q = '', place = '', status = '', disposition = '' } = {}) {
    const words = String(q).toLowerCase().split(/\s+/).filter(Boolean);
    return rows.filter(r => {
        if (status && r.status !== status) return false;
        if (disposition && r.disposition !== disposition) return false;
        if (place && !r.places.some(a => within(a, place)) && !within(r.play?.position?.place, place)) return false;
        const hay = `${r.name} ${r.id} ${r.unknownAs ?? ''} ${r.role ?? ''} ${r.gist}`.toLowerCase();
        return words.every(w => hay.includes(w));
    });
}

/** Map markers: address -> [{id, name, now}]. With a chat, where each person is now; otherwise every scheduled / sighting place. */
export function markersByPlace(rows) {
    const out = new Map();
    const add = (a, r, now) => { if (!a) return; if (!out.has(a)) out.set(a, []); if (!out.get(a).some(x => x.id === r.id)) out.get(a).push({ id: r.id, name: r.name, now }); };
    for (const r of rows) {
        if (r.play) { if (r.play.status !== 'dead' && r.play.status !== 'missing' && r.play.position?.place) add(r.play.position.place, r, true); }
        else if (r.status !== 'play') for (const a of r.places) add(a, r, false);
    }
    return out;
}
/** Markers at a node: a room's own, or an area's (every room inside it). */
export function markersAt(markers, n) {
    const out = [];
    for (const [a, list] of markers) if (n.layer ? within(a, n.layer.level === 'region' ? n.layer.region : `${n.layer.region}:${n.layer.subregion}`) : a === n.id) for (const m of list) if (!out.some(x => x.id === m.id)) out.push(m);
    return out;
}

// ---- The editor form (v2). Lists are arrays; feature, mark, item, relation, secret and fact rows are objects; the schedule keeps its row order.
const isObjF = v => v !== null && typeof v === 'object' && !Array.isArray(v);
/** A cast file (v2) from a load row ({raw}), a v2 file, or a folded record (exported back to the file shape). */
const fileShape = r => {
    if (!r) return {};
    const raw = isObjF(r.raw) ? r.raw : r;
    if (raw.schema === 2 || isObjF(raw.identity)) return raw;
    return exportRecord(raw) ?? {};
};
const ITEM_TEXT = ['garment', 'text', 'color', 'material', 'note', 'where'];
/** An outfit item as a plain row: the text fields, and every other key (id, layer, bare, on, …) carried unchanged. */
const itemRow = x => {
    const row = Object.fromEntries(ITEM_TEXT.map(k => [k, s(x?.[k])]));
    const rest = Object.fromEntries(Object.entries(x ?? {}).filter(([k]) => !ITEM_TEXT.includes(k)).map(([k, v]) => [k, JSON.parse(JSON.stringify(v))]));
    return { ...row, rest, order: Object.keys(x ?? {}) };
};
/** The row back as a file item, its keys in the order the file had them (an unchanged save is byte-identical). */
export const itemFromRow = r => {
    const got = { ...(r?.rest ?? {}) };
    for (const k of ITEM_TEXT) if (s(r?.[k])) got[k] = s(r[k]);
    if (!got.garment && !got.text) return null;
    const out = {};
    for (const k of r?.order ?? ITEM_KEYS) if (k in got) out[k] = got[k]; // a new row: the usual key order (id, garment, …, layer, bare, …)
    return Object.assign(out, got);
};
export const ITEM_FIELDS = ITEM_TEXT;
export function formFromRecord(rec = null) {
    const raw = fileShape(rec);
    const ident = raw.identity ?? {}, app = raw.appearance ?? {}, outfit = raw.outfit ?? {}, per = raw.personality ?? {}, rel = raw.relations ?? {};
    const player = SELF && isObjF(rel[SELF]) ? rel[SELF] : {}; // P1b-2: the fields toward the character the player controls (V)
    return {
        id: s(raw.id) || s(rec?.id), name: s(raw.name), unknownAs: s(raw.unknownAs), aliases: Array.isArray(raw.aliases) ? raw.aliases.map(String).join(', ') : '',
        pronouns: s(raw.pronouns), kind: s(raw.kind), status: NPC_STATUSES.includes(s(raw.status)) ? s(raw.status) : 'alive', statusReason: s(raw.statusReason), role: s(ident.role), gist: s(ident.gist),
        looks: s(app.gist), age: s(app.age), size: s(app.size), height: Number.isInteger(app.height) ? formatHeight(app.height) : s(app.height), build: s(app.build), build_detail: s(app.build_detail), gait: s(app.gait), disguise: s(app.disguise),
        features: Object.entries(isObjF(app.features) ? app.features : {}).map(([key, v]) => ({ key, text: typeof v === 'string' ? v : s(v?.text), ...(isObjF(v) && s(v.at) ? { at: s(v.at) } : {}) })),
        marks: (Array.isArray(app.marks) ? app.marks : []).map(m => ({ id: s(m?.id), at: Array.isArray(m?.at) ? m.at.filter(z => typeof z === 'string' && z.trim()).map(z => z.trim()) : [], text: s(m?.text), ...(s(m?.where) ? { where: s(m.where) } : {}), ...(s(m?.hint) ? { hint: s(m.hint) } : {}) })),
        gistFrom: Array.isArray(app.gistFrom) ? app.gistFrom.map(String) : [],
        body: s(app.notes),
        worn: (Array.isArray(outfit.worn) ? outfit.worn : []).map(itemRow), carried: (Array.isArray(outfit.carried) ? outfit.carried : []).map(itemRow), outfit: s(outfit.note),
        manner: s(per.manner), speech: s(per.speech), says: s(per.says), wants: s(per.wants), agenda: s(per.agenda),
        conditions: (Array.isArray(raw.conditions) ? raw.conditions : []).map(c => (typeof c === 'string' ? { id: condKey({ text: c }), text: c.trim(), cantHear: false, lasts: '' } : { id: s(c?.id) || condKey(c), text: s(c?.text), cantHear: c?.cantHear === true, lasts: c?.lasts ? String(c.lasts) : '' })),
        disposition: s(player.attitude), reason: s(player.reason), playerBond: s(player.bond), playerKnows: typeof player.knows === 'string' && REL_STATES.includes(player.knows) ? player.knows : '',
        relations: Object.entries(rel).filter(([who]) => who !== SELF).map(([who, r]) => ({ who, attitude: s(r?.attitude), reason: s(r?.reason), bond: s(r?.bond), knows: typeof r?.knows === 'string' && REL_STATES.includes(r.knows) ? r.knows : '' })),
        secrets: (Array.isArray(raw.secrets) ? raw.secrets : []).map(x => ({ id: s(x?.id), text: s(x?.text), cover: s(x?.cover) })),
        facts: (Array.isArray(raw.facts) ? raw.facts : []).map(x => (typeof x === 'string' ? { text: x.trim(), core: false } : { text: s(x?.text), core: x?.core === true })),
        memory: Array.isArray(raw.historical) ? raw.historical.map(String) : [],
        unconfirmed: Array.isArray(raw.unconfirmed) ? raw.unconfirmed.map(String) : [],
        extra: Object.fromEntries(['stats', 'image', 'activeEffects'].filter(k => raw[k] !== undefined).map(k => [k, JSON.parse(JSON.stringify(raw[k]))])),
        playable: raw.playable === true, // P1b R1: kept through a save in the cast panel
        // Each row is Is at (kind 'at') or Might be at (kind 'might'). A might row keeps the entry as written (`authored`), so
        // saving a row nobody changed writes it back exactly.
        schedule: (Array.isArray(raw.schedule) ? raw.schedule : []).map(e => (Array.isArray(e?.might) ? mightFormRow(writtenMight(e)) : {
            kind: 'at', place: s(e?.place), offmap: !s(e?.place) && !!(s(e?.activity) || s(e?.where) || s(e?.near)),
            activity: s(e?.activity), where: s(e?.where), near: s(e?.near), from: s(e?.from), to: s(e?.to), importance: s(e?.importance),
        })),
    };
}
/** A might-be-at form row from an entry as written: options as one comma-separated line ("Market Lane, nowhere(80)"). */
export function mightFormRow(m) {
    const list = Array.isArray(m?.might) ? m.might.map(String) : [];
    return { kind: 'might', options: list.join(', '), activity: s(m?.activity), from: s(m?.from), to: s(m?.to), wandering: m?.wandering === true, anywhere: m?.anywhere === true,
        importance: s(m?.importance), authored: JSON.parse(JSON.stringify(m ?? {})) };
}
/** Turn a row to the other kind, keeping what carries over (activity, times, importance; the place becomes the one option). */
export function toggleRowKind(e, kind, resolve = null) {
    if ((e.kind ?? 'at') === kind) return e;
    if (kind === 'might') return { kind: 'might', options: e.offmap ? s(e.where) : s(e.place), activity: s(e.activity), from: s(e.from), to: s(e.to), wandering: false, anywhere: false, importance: s(e.importance) };
    const first = splitOptions(e.options)[0];
    const hit = first?.text && !isNowhere(first.text) ? (resolve ? resolve(first.text) : { address: first.text, kind: first.text.includes(':') ? 'room' : 'text' }) : null;
    const place = hit && hit.kind === 'room' ? hit.address : '';
    return { kind: 'at', place, offmap: !place, activity: s(e.activity), where: place || !first || isNowhere(first.text) ? '' : first.text, near: '', from: s(e.from), to: s(e.to), importance: s(e.importance) };
}
/** "Market Lane, the store(20), nowhere(80)" -> [{raw, text, pct}] (a token that is not "words (N)" has text null). */
export function splitOptions(line) {
    return String(line ?? '').split(',').map(x => x.trim()).filter(Boolean).map(raw => { const o = parseMightOption(raw); return { raw, text: o?.text ?? null, pct: o?.pct ?? null }; });
}
/**
 * The lenient place matcher for typed might options, from the /cast answer: an address as is; else a room, subregion,
 * region or stub whose name matches (case and punctuation ignored); a name two places share is ambiguous; anything else
 * is plain off-map words. -> (text) => {address, kind: 'room'|'area'|'stub'|'text'|'unknown'|'ambiguous', matches?}
 */
export function placeResolver(data, outline = null) {
    const rooms = new Set(data?.places ?? []), areas = new Set([...(data?.subs ?? []), ...(data?.regions ?? [])]);
    const stubs = new Set((data?.elsewhere ?? []).map(x => x.id));
    const regionIds = new Set(data?.regions ?? []);
    const inWorld = new Set([...rooms, ...areas, ...stubs]); // what the world files hold (a room made in play is not here)
    // The editor's outline carries this chat's changes: rooms and areas made in play resolve too, with their names.
    const labels = { ...(data?.place_labels ?? {}) };
    for (const r of outline?.regions ?? []) {
        areas.add(r.id); regionIds.add(r.id); if (r.name) labels[r.id] = r.name;
        for (const sr of r.subregions ?? []) {
            const area = sr.area ?? `${r.id}:${sr.id}`;
            areas.add(area); if (sr.name) labels[area] = sr.name;
            for (const x of sr.rooms ?? []) { rooms.add(x.address); if (x.name) labels[x.address] = x.name; }
        }
    }
    const byName = new Map();
    const add = (name, address) => { const k = normName(name); if (!k) return; const l = byName.get(k) ?? []; if (!l.includes(address)) l.push(address); byName.set(k, l); };
    for (const [a, n] of Object.entries(labels)) add(n, a);
    for (const x of data?.elsewhere ?? []) { add(x.name, x.id); add(x.id, x.id); }
    const kindOf = a => (rooms.has(a) ? 'room' : areas.has(a) ? 'area' : stubs.has(a) ? 'stub' : null);
    const fn = text => {
        const t = String(text ?? '').trim();
        if (kindOf(t)) return { address: t, kind: kindOf(t), ...(kindOf(t) === 'area' ? { level: regionIds.has(t) ? 'region' : 'subregion' } : {}) };
        const hit = byName.get(normName(t)) ?? [];
        if (hit.length === 1) { const k = kindOf(hit[0]) ?? 'room'; return { address: hit[0], kind: k, ...(k === 'area' ? { level: regionIds.has(hit[0]) ? 'region' : 'subregion' } : {}) }; }
        if (hit.length > 1) return { address: t, kind: 'ambiguous', matches: hit };
        return { address: t, kind: t.includes(':') ? 'unknown' : 'text' };
    };
    fn.label = a => labels[a] ?? (data?.elsewhere ?? []).find(x => x.id === a)?.name ?? a;
    fn.nameUnique = a => { const n = fn.label(a); return n !== a && (byName.get(normName(n)) ?? []).length === 1; };
    /** True only when the world files hold the address (false: made in play, so it exists in this chat only). */
    fn.inWorld = a => inWorld.has(a);
    return fn;
}
/** A might row's options line with addresses shown by name where the name is unique (for the editor box). */
export function mightOptionsShown(line, resolve) {
    if (!resolve?.label) return String(line ?? '');
    return splitOptions(line).map(o => (o.text && !isNowhere(o.text) && resolve.nameUnique(o.text) ? `${resolve.label(o.text)}${o.pct != null ? `(${o.pct})` : ''}` : o.raw)).join(', ');
}
/** A might form row back to an entry. An untouched row is its authored entry, unchanged; typed names become addresses. */
function mightFromRow(e, resolve) {
    const opts = splitOptions(e.options).map(o => {
        if (!o.text) return o.raw;
        const t = isNowhere(o.text) ? 'nowhere' : (resolve ? resolve(o.text).address : o.text);
        return `${t}${o.pct != null ? `(${o.pct})` : ''}`;
    });
    const x = { might: opts, activity: s(e.activity), from: s(e.from), to: s(e.to) };
    if (e.wandering) x.wandering = true;
    if (e.anywhere) x.anywhere = true;
    if (s(e.importance)) x.importance = s(e.importance);
    const a = e.authored;
    if (a && JSON.stringify(a.might ?? []) === JSON.stringify(opts) && s(a.activity) === x.activity && s(a.from) === x.from && s(a.to) === x.to
        && (a.wandering === true) === !!e.wandering && (a.anywhere === true) === !!e.anywhere && s(a.importance) === s(e.importance)) return JSON.parse(JSON.stringify(a));
    return x;
}
/** `ctx.resolve`: placeResolver(...) for typed might options (names -> addresses). The form as a v2 cast file, keys in tier order. */
export function recordFromForm(f, ctx = {}) {
    const out = { schema: 2, id: s(f.id), name: s(f.name) };
    const aliases = String(f.aliases ?? '').split(',').map(x => x.trim()).filter(Boolean);
    if (aliases.length) out.aliases = aliases;
    for (const k of ['unknownAs', 'pronouns', 'kind']) if (s(f[k])) out[k] = s(f[k]);
    if (s(f.status) && s(f.status) !== 'alive' && NPC_STATUSES.includes(s(f.status))) {
        out.status = s(f.status);
        if (s(f.statusReason)) out.statusReason = s(f.statusReason);
    }
    out.identity = { ...(s(f.role) ? { role: s(f.role) } : {}), gist: s(f.gist) };
    const app = {};
    if (s(f.looks)) app.gist = s(f.looks);
    for (const k of ['age', 'size']) if (s(f[k])) app[k] = s(f[k]);
    // Height is typed as feet and inches (6'2") or whole inches; the file keeps whole inches.
    if (s(f.height)) app.height = parseHeight(s(f.height)) ?? s(f.height);
    for (const k of ['build', 'build_detail', 'gait', 'disguise']) if (s(f[k])) app[k] = s(f[k]);
    const features = {};
    for (const r of f.features ?? []) if (s(r.key) && s(r.text)) features[s(r.key)] = r.at ? { text: s(r.text), at: s(r.at) } : s(r.text);
    if (Object.keys(features).length) app.features = features;
    const marks = (f.marks ?? []).filter(m => s(m.text)).map(m => ({ ...(s(m.id) ? { id: s(m.id) } : {}), ...((m.at ?? []).length ? { at: [...m.at] } : {}), ...(s(m.where) ? { where: s(m.where) } : {}), text: s(m.text), ...(s(m.hint) ? { hint: s(m.hint) } : {}) }));
    if (marks.length) app.marks = marks;
    // Written from: a renamed or removed feature never leaves its old key behind; a field name (age, notes…) always stays valid.
    const gistFrom = (f.gistFrom ?? []).filter(k => GIST_FIELDS.includes(k) || features[k] !== undefined);
    if (gistFrom.length) app.gistFrom = gistFrom;
    if (s(f.body)) app.notes = s(f.body);
    if (Object.keys(app).length) out.appearance = app;
    const outfit = {};
    const worn = (f.worn ?? []).map(itemFromRow).filter(Boolean), carried = (f.carried ?? []).map(itemFromRow).filter(Boolean);
    if (worn.length) outfit.worn = worn;
    if (carried.length) outfit.carried = carried;
    if (s(f.outfit)) outfit.note = s(f.outfit);
    if (Object.keys(outfit).length) out.outfit = outfit;
    const per = {};
    for (const k of ['manner', 'speech', 'says', 'wants', 'agenda']) if (s(f[k])) per[k] = s(f[k]);
    if (Object.keys(per).length) out.personality = per;
    const rel = {};
    const player = { ...(s(f.disposition) ? { attitude: s(f.disposition) } : {}), ...(s(f.disposition) && s(f.reason) ? { reason: s(f.reason) } : {}), ...(s(f.playerBond) ? { bond: s(f.playerBond) } : {}), ...(s(f.playerKnows) && REL_STATES.includes(s(f.playerKnows)) ? { knows: s(f.playerKnows) } : {}) };
    if (SELF && Object.keys(player).length) rel[SELF] = player;
    for (const r of f.relations ?? []) {
        if (!s(r.who)) continue;
        const x = { ...(s(r.attitude) ? { attitude: s(r.attitude) } : {}), ...(s(r.attitude) && s(r.reason) ? { reason: s(r.reason) } : {}), ...(s(r.bond) ? { bond: s(r.bond) } : {}), ...(s(r.knows) && REL_STATES.includes(s(r.knows)) ? { knows: s(r.knows) } : {}) };
        if (Object.keys(x).length) rel[s(r.who)] = x;
    }
    if (Object.keys(rel).length) out.relations = rel;
    // P5/M6a: every secret is saved with an id (made from its text when the row has none): an npc_reveal stamp names it.
    const secrets = (f.secrets ?? []).filter(x => s(x.text)).map(x => ({ id: secretKey({ id: s(x.id), text: s(x.text) }), text: s(x.text), ...(s(x.cover) ? { cover: s(x.cover) } : {}) }));
    if (secrets.length) out.secrets = secrets;
    const facts = (f.facts ?? []).filter(x => s(x.text)).map(x => (x.core ? { text: s(x.text), core: true } : s(x.text)));
    if (facts.length) out.facts = facts;
    const memory = (f.memory ?? []).map(s).filter(Boolean);
    if (memory.length) out.historical = memory;
    const sched = (f.schedule ?? []).map(e => {
        if (e.kind === 'might') return mightFromRow(e, ctx.resolve);
        const placed = !e.offmap && !!s(e.place);
        const x = { activity: s(e.activity) };
        if (placed) x.place = s(e.place);
        else {
            if (s(e.where)) x.where = s(e.where);
            if (s(e.near)) x.near = s(e.near);
        }
        if (s(e.from)) x.from = s(e.from);
        if (s(e.to)) x.to = s(e.to);
        if (s(e.importance)) x.importance = s(e.importance);
        if (x.place) { const { place, activity, ...rest } = x; return { place, activity, ...rest }; }
        return x;
    }).filter(e => e.activity || (Array.isArray(e.might) && e.might.length));
    if (sched.length) out.schedule = sched;
    const conditions = (f.conditions ?? []).filter(c => s(c?.text)).map(c => {
        const x = { id: condKey({ id: s(c.id), text: s(c.text) }), text: s(c.text) };
        if (c.cantHear === true) x.cantHear = true;
        const mins = Number(c.lasts);
        if (s(c.lasts) && Number.isFinite(mins) && mins > 0) x.lasts = Math.round(mins);
        return x;
    });
    if (conditions.length) out.conditions = conditions;
    const unconfirmed = (f.unconfirmed ?? []).map(s).filter(Boolean);
    if (unconfirmed.length) out.unconfirmed = unconfirmed;
    for (const [k, v] of Object.entries(f.extra ?? {})) out[k] = JSON.parse(JSON.stringify(v)); // stats, image: kept as written (reserved, ignored)
    if (f.playable === true) out.playable = true;
    return out;
}
/** A slug from a name ("Old Tam" -> "old-tam"), made free against `taken`. */
export function slugFor(name, taken = new Set()) {
    const base = String(name ?? '').toLowerCase().normalize('NFKD').replace(/['\u2019\u2018]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'npc';
    let id = base, n = 2;
    while (taken.has(id)) id = `${base}-${n++}`;
    return id;
}

/**
 * Inline problems that block saving: {field: message} with keys like 'id', 'name', 'schedule.0.place', 'schedule.1.options'.
 * `places` is a Set of this world's addresses; `ids` the ids other cast files use (not this one's own); `resolve` the
 * might-option matcher (placeResolver). Warnings that do not block are formWarnings.
 */
export function formProblems(f, { places = null, ids = new Set(), resolve = null } = {}) {
    const p = {};
    const id = s(f.id);
    if (!id) p.id = 'An id is required.';
    else if (!NPC_ID.test(id)) p.id = 'Use lowercase letters, digits, and - or _ between them (like old-tam).';
    else if (ids.has(id)) p.id = `Another cast file already uses the id ${id}.`;
    if (!s(f.name)) p.name = 'A name is required.';
    if (!s(f.gist)) p.gist = 'Who they are in a few words is required (stern, watchful, sharp-tongued).';
    else if (s(f.gist).length > CAPS.gist) p.gist = `At most ${CAPS.gist} characters.`;
    if (s(f.size) && !SIZES.includes(s(f.size))) p.size = `One of ${SIZES.join(', ')}.`;
    if (s(f.build) && !BUILDS.includes(s(f.build))) p.build = `One of ${BUILDS.join(', ')}.`;
    if (s(f.height) && !(parseHeight(s(f.height)) && parseHeight(s(f.height)) <= CAPS.height)) p.height = `Feet and inches, like 5'11", or whole inches.`;
    (f.features ?? []).forEach((r, i) => { if (s(r.text) && !s(r.key)) p[`features.${i}.key`] = 'Which feature (hair, eyes, …)?'; });
    (f.marks ?? []).forEach((m, i) => { if (!s(m.text) && ((m.at ?? []).length || s(m.id) || s(m.where))) p[`marks.${i}.text`] = 'What does the mark look like?'; });
    (f.worn ?? []).forEach((r, i) => { if (!s(r.garment) && !s(r.text) && ['color', 'material', 'note'].some(k => s(r[k]))) p[`worn.${i}.garment`] = 'Name the garment.'; });
    (f.carried ?? []).forEach((r, i) => { if (!s(r.garment) && !s(r.text) && s(r.where)) p[`carried.${i}.text`] = 'What do they carry?'; });
    const seenSecretKeys = new Set();
    (f.secrets ?? []).forEach((x, i) => {
        if (s(x.cover) && !s(x.text)) p[`secrets.${i}.text`] = 'What is the secret?';
        if (s(x.text)) {
            const k = secretKey({ id: s(x.id), text: s(x.text) });
            if (seenSecretKeys.has(k)) p[`secrets.${i}.text`] = `Two secrets share the id "${k}" — give one of them an id.`;
            else seenSecretKeys.add(k);
        }
    });
    (f.relations ?? []).forEach((r, i) => {
        if ((s(r.attitude) || s(r.reason) || s(r.bond) || s(r.knows)) && !s(r.who)) p[`relations.${i}.who`] = 'Who is this about?';
        if (s(r.attitude) && !DISPOSITIONS.includes(s(r.attitude))) p[`relations.${i}.attitude`] = `One of ${DISPOSITIONS.join(', ')}.`;
        if (s(r.knows) && !REL_STATES.includes(s(r.knows))) p[`relations.${i}.knows`] = `One of ${REL_STATES.join(', ')}.`;
    });
    if (s(f.disposition) && !DISPOSITIONS.includes(s(f.disposition))) p.disposition = `One of ${DISPOSITIONS.join(', ')}.`;
    if (s(f.status) && !NPC_STATUSES.includes(s(f.status))) p.status = `One of ${NPC_STATUSES.join(', ')}.`;
    if (s(f.agenda).length > CAPS.agenda) p.agenda = `At most ${CAPS.agenda} characters.`;
    if ((f.conditions ?? []).filter(c => s(c?.text)).length > CAPS.conditions) p.conditions = `At most ${CAPS.conditions} conditions.`;
    (f.conditions ?? []).forEach((c, i) => {
        if (s(c?.text).length > CAPS.condition) p[`conditions.${i}.text`] = `At most ${CAPS.condition} characters.`;
        if (s(c?.lasts) && (!Number.isFinite(Number(c.lasts)) || Number(c.lasts) <= 0 || Number(c.lasts) > CAPS.conditionMinutes)) p[`conditions.${i}.lasts`] = `Minutes between 1 and ${CAPS.conditionMinutes}.`;
    });
    (f.schedule ?? []).forEach((e, i) => {
        if (e.kind === 'might') {
            const opts = splitOptions(e.options);
            if (!opts.length) p[`schedule.${i}.options`] = 'List where they might be, like: Market Lane, General Store, nowhere(80).';
            else if (opts.some(o => !o.text)) p[`schedule.${i}.options`] = `Not an option: ${opts.filter(o => !o.text).map(o => o.raw).join(', ')} (a place, words, or nowhere, with an optional (percent) up to 100).`;
            else {
                const total = opts.reduce((a, o) => a + (o.pct ?? 0), 0);
                const amb = resolve ? opts.filter(o => !isNowhere(o.text) && resolve(o.text).kind === 'ambiguous') : [];
                if (total > 100) p[`schedule.${i}.options`] = `The odds add up to ${total}%, over 100.`;
                else if (amb.length) p[`schedule.${i}.options`] = `${amb.map(o => `"${o.text}" matches ${resolve(o.text).matches.join(', ')}`).join('; ')}. Use the address.`;
            }
            if (!s(e.activity)) p[`schedule.${i}.activity`] = 'What are they doing when they turn up?';
            if (!hmOk(e.from)) p[`schedule.${i}.from`] = s(e.from) ? 'A time like 10:00.' : 'A start time is required.';
            if (!hmOk(e.to)) p[`schedule.${i}.to`] = s(e.to) ? 'A time like 13:00.' : 'An end time is required.';
            if (s(e.importance) && !IMPORTANCE.includes(s(e.importance))) p[`schedule.${i}.importance`] = 'low, normal or high.';
            return;
        }
        if (e.offmap) { /* a placeless entry: off the map, place not required */ }
        else if (!s(e.place)) p[`schedule.${i}.place`] = 'Choose a place on the map, or tick Off the map.';
        else if (places && !places.has(s(e.place))) p[`schedule.${i}.place`] = `${e.place} is not in this world. Choose another place.`;
        if (!s(e.activity)) p[`schedule.${i}.activity`] = e.offmap ? 'What are they doing off the map?' : 'What are they doing there?';
        if (s(e.from) && !hmOk(e.from)) p[`schedule.${i}.from`] = 'A time like 08:00.';
        if (s(e.to) && !hmOk(e.to)) p[`schedule.${i}.to`] = 'A time like 17:00.';
        if (s(e.importance) && !IMPORTANCE.includes(s(e.importance))) p[`schedule.${i}.importance`] = 'low, normal or high.';
    });
    return p;
}
/**
 * Inline warnings that do not block saving (the load notes the server gives too): a might block overlapping another timed
 * row, a might option not on the map yet, a single-word off-map option (probably a typo). {field: message}, keys 'schedule.N.warn'.
 */
export function formWarnings(f, { resolve = null, baseMode = false, catalog = null, anatomy = null, people = [] } = {}) {
    const w = {};
    // M4d: a relation row's who. A cast id is looked up and named through the name portal; a plain name is fed as written, so a cast person's
    // own name or alias there would tell the narrator a name the player may not know yet. Warned, never blocked.
    const relWarn = [];
    for (const r of f.relations ?? []) {
        const who = s(r.who);
        if (!who) continue;
        const hit = people.find(x => normName(x.name) === normName(who) || (x.aliases ?? []).some(a => normName(a) === normName(who)));
        if (SELF && who === SELF) relWarn.push('This is the character you play: their row is the fields above, so this row is not used.');
        else if (s(f.id) && (who === s(f.id) || hit?.id === s(f.id))) relWarn.push('A person\u2019s relation to themselves is never fed.');
        else if (hit && !people.some(x => x.id === who)) relWarn.push(`"${who}" is ${hit.name}\u2019s name. Use their id (${hit.id}) so the narrator is only given the name the player knows.`);
        // P2a (§2.2): warn when both cast files give explicit differing starting knows for this pair.
        const targetRec = people.find(x => x.id === who);
        const revKnows = s(f.id) && targetRec?.relations?.[s(f.id)]?.knows;
        if (typeof revKnows === 'string' && REL_STATES.includes(revKnows) && s(r.knows) && revKnows !== s(r.knows)) {
            relWarn.push(`${targetRec.name || who}'s file sets knows: ${revKnows} toward ${s(f.name) || s(f.id)}, while this row sets ${s(r.knows)}; this row wins for ${s(f.name) || s(f.id)}'s knowledge of ${targetRec.name || who}.`);
        }
    }
    if (relWarn.length) w['relations.warn'] = [...new Set(relWarn)].join(' ');
    // P3b (§2.6): backup check on stored text fields (warning only, never blocks saving, never rewrites).
    if (people.length) {
        const addStore = (key, texts) => {
            const msgs = [];
            // P3b R1: a character's own role/gist may use their own unknownAs; only other people's labels warn there.
            const own = (key === 'role' || key === 'gist') && s(f.id) ? people.filter(p => p?.id !== s(f.id)) : people;
            for (const t of texts) {
                if (!s(t)) continue;
                const r = checkStoredText(t, own, { resolveHandles: false });
                for (const x of r.warnings) msgs.push(`⚠ ${x.message}`);
            }
            if (msgs.length) w[`${key}.warn`] = [...new Set(msgs)].join(' ');
        };
        addStore('role', [f.role]);
        addStore('gist', [f.gist]);
        addStore('wants', [f.wants]);
        addStore('reason', [f.reason]);
        addStore('facts', (f.facts ?? []).map(x => (typeof x === 'string' ? x : x?.text)));
        addStore('memory', f.memory ?? []);
        addStore('secrets', (f.secrets ?? []).map(x => (typeof x === 'string' ? x : x?.text)));
    }
    // M3a: the worn items against this world's catalog (a clash, a strict garment sharing its layer, a layer it cannot take,
    // a garment not in the packs, the Looks line naming a garment): the validator's own sentences, shown before saving.
    if (catalog) {
        const ww = wornWarnings((f.worn ?? []).map(itemFromRow).filter(Boolean), { catalog, anatomy, kind: s(f.kind) || 'human', looks: f.looks });
        const all = [...ww.errors, ...ww.warnings];
        if (all.length) w['worn.warn'] = all.join(' ');
    }
    const rows = f.schedule ?? [];
    const add = (i, m) => { const k = `schedule.${i}.warn`; w[k] = w[k] ? `${w[k]} ${m}` : m; };
    // A feature named like a field (build, age, notes…) wins that name in Written from, which shadows the field; the validator says the same on save.
    const clash = (f.features ?? []).map(r => String(r.key ?? '').trim()).filter(k => RESERVED_FEATURE_KEYS.includes(k));
    if (clash.length) w['features.warn'] = `${[...new Set(clash)].join(', ')} ${new Set(clash).size > 1 ? 'are' : 'is'} also a field name. In Written from the name means the feature, not the field. Rename the feature to keep both.`;
    rows.forEach((e, i) => {
        if (e.kind !== 'might') return;
        const opts = splitOptions(e.options).filter(o => o.text && !isNowhere(o.text));
        if (resolve) {
            const unknown = opts.filter(o => resolve(o.text).kind === 'unknown');
            if (unknown.length && unknown.length === opts.length) add(i, `None of these is on the map yet (${unknown.map(o => o.text).join(', ')}): the whole block is away until one exists.`);
            else for (const o of unknown) add(i, `${o.text} is not on the map yet: that share is away until it exists.`);
            for (const o of opts) if (resolve(o.text).kind === 'text' && !/\s/.test(o.text)) add(i, `"${o.text}" matches no place (a single word; probably a typo), so it reads as off the map.`);
            // A room or area made in play, picked in the cast file editor: the file is read in every chat, where it does not exist.
            if (baseMode && resolve.inWorld) for (const o of opts) { const r = resolve(o.text); if ((r.kind === 'room' || r.kind === 'area') && !resolve.inWorld(r.address)) add(i, `${resolve.label(r.address)} only exists in this chat: save it to the world first, or that share is away in other chats.`); }
        }
        // The same place twice (or a name and its own address, or two nowhere): their shares add up. Warned, never blocked.
        const key = o => (isNowhere(o.text) ? '\u0000nowhere' : resolve ? resolve(o.text).address : normName(o.text));
        const seen = new Set(), twice = new Map();
        for (const o of splitOptions(e.options).filter(x => x.text)) { const k = key(o); if (seen.has(k)) twice.set(k, isNowhere(o.text) ? 'Nowhere' : resolve?.label ? resolve.label(resolve(o.text).address) : o.text); seen.add(k); }
        for (const name of twice.values()) add(i, `${name} is listed twice; their shares add up. Remove one.`);
    });
    const timed = rows.map((e, i) => ({ e, i, a: parseHm(e.from), b: parseHm(e.to) })).filter(x => x.a != null && x.b != null && (x.e.kind === 'might' || s(x.e.activity)));
    for (const x of timed) for (const y of timed) {
        if (y.i <= x.i || !(x.e.kind === 'might' || y.e.kind === 'might')) continue;
        if (windowsOverlap(x.a, x.b, y.a, y.b)) { const m = x.e.kind === 'might' ? x : y, o = m === x ? y : x; add(m.i, `Overlaps entry ${o.i + 1} (${s(o.e.from)}–${s(o.e.to)}); this might-be-at block is used there.`); }
    }
    return w;
}
/** The importance tooltip. Importance is saved with the entry; today it only picks someone's main workplace for the "who is this" line. */
export const IMPORTANCE_HELP = 'How firmly this entry pulls them away. High: insistent, like work. Normal. Low: easygoing, like free time. Blank on Is at: judged from the activity. Blank on Might be at: low. At the moment this is saved with the entry and used to pick the main workplace in the "who is this" line; it does not change where they turn up.';
export const OFFMAP_HELP = 'No place on the map: they are somewhere else, and nobody can meet them here during these hours.';
/** The editor help for might-be-at rows (the authoring note). */
export const MIGHT_HELP = 'Might be at: a time block with places and odds, like "Market Lane, General Store, nowhere(80)". A (number) is a percent; places without one split what is left of 100, and anything under 100 is nowhere. A normal block rolls once when it starts; Wandering moves them every 15 to 60 minutes. Anywhere lets an area option include private rooms too, like Hesk anywhere in the inn. Adjacent rows each roll on their own, so their chances add up: three hourly rows at 20%, 50% and 20% give about a 70% chance of meeting them at some point in those three hours. To make someone likely across a span, write one block with the odds you want.';

const KIND = { follow: 'following', stay: 'staying', might: 'turned up', schedule: 'on schedule', scene: 'here' };
/**
 * Looks, Body and Outfit the cast card shows. In a chat that is the effective appearance
 * (base plus active effects and rebuild caches — the same text the narrator is told).
 * With no chat state it is the cast file. `changed` is true when a chat rewrite differs from the file.
 */
export function cardAppearance(rec, play) {
    const file = rec?.ok ? rec : null;
    const src = play ?? file ?? rec ?? {};
    const looks = src.looks ?? '';
    const body = src.body ?? '';
    const outfit = src.outfit ?? '';
    const changed = !!(file && play && ['looks', 'body', 'outfit'].some(k => (src[k] ?? '') !== (file[k] ?? '')));
    return { looks, body, outfit, changed };
}

const APP = ['looks', 'body', 'outfit'];
// The folded looks/body/outfit are appearance.gist, appearance.notes and outfit.note.
const APP_NAME = { looks: 'Looks', body: 'Notes', outfit: 'Outfit note' };
const APP_FACT = { looks: ['appearance.gist'], body: ['appearance.notes'], outfit: ['outfit.note'] };
const TEXT_FACT = {
    role: ['identity.role'], gist: ['identity.gist'], pronouns: ['pronouns'], kind: ['kind'], unknownAs: ['unknownAs'],
    manner: ['personality.manner'], speech: ['personality.speech'], says: ['personality.says'], wants: ['personality.wants'],
};
const onStamps = play => (play?.stamps ?? []).filter(s => s && !s.off && !s.pending);
const effectKeyOf = s => `${String(s.intent ?? '').trim().toLowerCase()}|${(s.fields ?? APP).slice().sort().join('+')}`;
const activeEffectKeys = play => new Set((play?.effects ?? []).map(effectKeyOf));
/** Join source labels. A value that still equals the cast file keeps that label beside any stamps that also wrote it. */
function fieldSource(play, rec, value, fileValue, extras = []) {
    const fromFile = !!(rec && (rec.ok || rec.file || rec.raw));
    const same = (value ?? '') === (fileValue ?? '');
    const labels = [];
    if (play && same && fromFile) labels.push('cast file');
    for (const x of extras) if (x && !labels.includes(x)) labels.push(x);
    if (!labels.length) {
        if (!play) return 'cast file';
        if (fromFile && same) return 'cast file';
        const created = onStamps(play).find(s => s.type === 'npc_create');
        if (!fromFile && created) return `message #${created.msg}`;
        return fromFile ? 'this chat' : 'created in this chat';
    }
    return labels.join(', ');
}
function factLabels(play, fields) {
    const want = new Set(fields);
    return onStamps(play).filter(s => s.type === 'npc_fact' && want.has(s.field || 'fact')).map(s => `message #${s.msg}`);
}
/** Where a mark is, for reading: its zone ids (a model-written mark has plain words in `where` instead). */
const markWhere = m => (Array.isArray(m?.at) && m.at.length ? m.at.join(', ') : String(m?.where ?? ''));
const stampTarget = s => s.committed?.target || s.target || '';
function targetTouchesField(target, field) {
    const t = String(target ?? '');
    if (t === 'appearance' || t === 'full') return true; // a full-scope rewrite touches every folded field
    if (field === 'looks') return t === 'appearance.gist' || !!gistKeyOfTarget(t); // a feature, or age, build (and its detail), size, gait, marks or notes
    if (field === 'body') return t === 'appearance.notes' || t.startsWith('appearance.');
    if (field === 'outfit') return t === 'outfit.note' || t.startsWith('outfit.');
    return false;
}
/**
 * LD-20 item 5: the owners the live compose credits for a row (its latest replace writer, plus the adds shown on it), or
 * null when the person has no compose sources (then the target decides, as before).
 */
const creditedFor = (play, row) => (play?.sources && typeof play.sources === 'object' ? new Set(play.sources[row] ?? []) : null);
function narrExtras(play, field) {
    const out = factLabels(play, APP_FACT[field]);
    const credited = creditedFor(play, field);
    for (const e of play?.importedEffects ?? []) if (credited ? credited.has(e.owner) : targetTouchesField(e.target, field)) out.push('from the cast file', ...(e.intent ? [`effect: ${e.intent}`] : []));
    for (const s of onStamps(play)) {
        if (s.type !== 'npc_appearance' || s.expiry?.over) continue; // ran out or ended early: not what the row shows now
        const t = stampTarget(s);
        if (credited) { if (!credited.has(s.owner)) continue; }
        else {
            const legacy = !t && (s.fields ?? s.committed?.fields ?? APP).includes?.(field);
            if (!legacy && !targetTouchesField(t, field)) continue;
        }
        out.push(`message #${s.msg}`);
        const intent = s.committed?.intent || s.intent;
        if (intent) out.push(`effect: ${intent}`);
    }
    return out;
}
/** A short Cast-pane label for an appearance target. */
export function targetRowLabel(target) {
    const t = String(target ?? '');
    const now = s => `${s} (now)`;
    if (t === 'appearance.gist') return now('Looks');
    if (t === 'appearance.notes') return now('Notes');
    if (t === 'appearance.age') return now('Age');
    if (t === 'appearance.build') return now('Build');
    if (t === 'outfit.note') return now('Outfit');
    const feat = t.match(/^appearance\.features\.(.+)$/);
    if (feat) return now(feat[1].replace(/_/g, ' '));
    const mark = t.match(/^appearance\.marks\.(.+)$/);
    if (mark) return now(`mark ${mark[1]}`);
    if (t === 'appearance.marks+' || t === 'appearance.marks') return now('Mark');
    const worn = t.match(/^outfit\.(worn|carried)\.(.+)$/);
    if (worn) return now(`${worn[1]} ${worn[2]}`);
    if (t === 'outfit.worn+' || t === 'outfit.worn') return now('Worn');
    if (t === 'outfit.carried+' || t === 'outfit.carried') return now('Carried');
    if (t.endsWith('-')) return now(t.replace(/-$/, ''));
    return now(t || 'change');
}
function modifierRowList(play) {
    return (play?.modifierRows ?? play?.modifiers ?? []).map(m => ({
        key: targetRowLabel(m.target),
        value: m.text || m.intent || m.op,
        source: [m.intent && `effect: ${m.intent}`, m.lasts > 0 ? `temporary` : 'lasting', m.imported && 'from the cast file'].filter(Boolean).join(', ') || 'this chat',
        modifier: true,
        undo: !m.imported && !!(m.identity || m.owner),
        identity: m.identity,
        decisionRev: m.decisionRev,
        owner: m.owner,
        target: m.target,
        op: m.op,
    }));
}
function appearanceRows(rec, play) {
    const file = { looks: rec?.looks ?? '', body: rec?.body ?? '', outfit: rec?.outfit ?? '' };
    if (play?.appearanceHow === 'pending') {
        const why = play.appearanceJob?.reason ? ` — ${play.appearanceJob.reason}` : '';
        const rows = APP.map(k => ({ key: APP_NAME[k], value: 'pending rewrite', source: `pending rewrite${why}`, pending: true, landed: false }));
        const pendingFx = (play.effects ?? []).map(e => (e.intent ? `effect: ${e.intent}` : '')).filter(Boolean);
        for (const row of rows) if (pendingFx.length) row.source = [`pending rewrite${why}`, ...pendingFx].join(', ');
        return rows;
    }
    const eff = play ? { looks: play.looks ?? '', body: play.body ?? '', outfit: play.outfit ?? '' } : file;
    const rows = [];
    for (const k of APP) {
        if (!(eff[k] || file[k])) continue;
        const row = { key: APP_NAME[k], value: eff[k], source: fieldSource(play, rec, eff[k], file[k], play ? narrExtras(play, k) : []), landed: !!play };
        if (k === 'looks' && play?.staleGist) {
            row.stale = true;
            row.rewriteGist = true;
            row.source = [row.source, 'stale gist'].filter(Boolean).join(', ');
        }
        rows.push(row);
    }
    if (play) rows.push(...modifierRowList(play));
    return rows;
}
const dispText = r => (!r?.attitude ? 'unknown' : `${r.attitude}${r.reason ? ` (${r.reason})` : ''}`); // M4b: a relation row
// The plain appearance rows (no per-key stamp source of their own): [key, label].
const PLAIN_ROWS = [['age', 'Age'], ['size', 'Size'], ['height', 'Height'], ['build', 'Build'], ['gait', 'Gait'], ['features', 'Features'], ['marks', 'Marks'], ['worn', 'Worn'], ['carried', 'Carried']];
// M3a: a worn item with its state ("now torn open; hood up").
const itemText = x => itemLabel(x);
/** The plain rows' text for a person or a cast record: {age, size, height, build, gait, features, marks, worn, carried}. */
function plainValues(src) {
    const a = src?.appearance ?? {};
    return {
        age: a.age, size: a.size, height: Number.isInteger(a.height) ? formatHeight(a.height) : a.height != null && a.height !== '' ? String(a.height) : '', build: [a.build, a.build_detail].filter(Boolean).join(', '), gait: a.gait,
        features: Object.entries(a.features ?? {}).map(([k, v]) => `${k}: ${typeof v === 'string' ? v : v?.text ?? ''}`).join('; '),
        marks: (a.marks ?? []).map(m => `${m.text}${markWhere(m) ? ` (${markWhere(m)})` : ''}`).join('; '),
        worn: (src?.worn ?? []).map(itemText).join('; '), carried: (src?.carried ?? []).map(itemText).join('; '),
    };
}
/** Does an appearance target write this plain row? A full rewrite (target appearance) writes all of them. */
function touchesPlain(target, key) {
    const t = String(target ?? '');
    if (t === 'appearance' || t === 'full') return true;
    if (key === 'features' || key === 'marks') return t.startsWith(`appearance.${key}`);
    if (key === 'worn' || key === 'carried') return t.startsWith(`outfit.${key}`);
    return t === `appearance.${key}` || (key === 'build' && t === 'appearance.build_detail');
}
/** Source labels for a plain row: the active (on, committed, not ended) appearance stamps that write it. */
function plainExtras(play, key) {
    const out = [];
    const credited = creditedFor(play, key);
    const writes = (target, op, owner) => (credited ? credited.has(owner) : touchesPlain(target, key) && !(op === 'add' && ['features', 'build', 'age'].includes(key))); // an add shows as a modifier row, not in this value
    // an effect the cast file carried into this chat has no message: it is credited to the file's list
    for (const e of play?.importedEffects ?? []) if (writes(e.target, e.op, e.owner)) out.push('from the cast file', ...(e.intent ? [`effect: ${e.intent}`] : []));
    for (const s of onStamps(play)) {
        if (s.type !== 'npc_appearance' || s.expiry?.over) continue;
        if (!writes(stampTarget(s), s.op, s.owner)) continue;
        out.push(`message #${s.msg}`);
        const intent = s.committed?.intent || s.intent;
        if (intent) out.push(`effect: ${intent}`);
    }
    return out;
}
/**
 * Resolved rows for one person: {key, value, source, landed?, pending?, stale?}.
 * Personality comes from the folded card when a chat is open. Looks/Body/Outfit are the live appearance.
 * While a full-scope rewrite is pending the row says so — cast-file prose is not labeled as narrator text. A stale gist gets a badge; active modifiers get Undo rows.
 * Source labels describe that live row. The file's original text stays on Raw.
 */
export function resolvedCard(rec, play) {
    const file = rec && (rec.ok || rec.file || rec.raw) ? rec : null;
    const rows = [{ key: 'Id', value: play?.id || file?.id || '(none)', source: file ? 'cast file' : 'created in this chat' }];
    const text = (key, label, value, fileValue, factFields) => {
        if (!value) return;
        rows.push({ key: label, value, source: fieldSource(play, file, value, fileValue ?? '', play ? factLabels(play, factFields) : []) });
    };
    const known = play ? (play.unknownAs ?? '') : (file?.unknownAs ?? '');
    text('unknownAs', 'Known as', known, file?.unknownAs ?? '', TEXT_FACT.unknownAs);
    const cur = k => (play ? (play[k] ?? '') : (file?.[k] ?? ''));
    for (const [k, label, f] of [['pronouns', 'Pronouns', 'pronouns'], ['kind', 'Kind', 'npcKind'], ['role', 'Role', 'role']]) text(k, label, cur(f), file?.[f] ?? '', TEXT_FACT[k]);
    rows.push({ key: 'Who', value: cur('gist'), source: fieldSource(play, file, cur('gist'), file?.gist ?? '', play ? factLabels(play, TEXT_FACT.gist) : []) });
    rows.push(...appearanceRows(file, play));
    const src = play ?? file ?? {};
    // The age/size/height/build/gait/features/marks/worn/carried rows: each is compared with the cast file's value, and an
    // active appearance stamp (a full rewrite touches all of them) is credited, so a transformed value is never "cast file".
    const live = plainValues(src), fromFile = file ? plainValues(file) : live;
    for (const [key, label] of PLAIN_ROWS) {
        const value = live[key];
        if (value) rows.push({ key: label, value, source: fieldSource(play, file, value, fromFile[key], play && value !== fromFile[key] ? plainExtras(play, key) : []) });
    }
    for (const [k, label] of [['manner', 'Manner'], ['speech', 'Speech'], ['says', 'Says'], ['wants', 'Wants']]) text(k, label, cur(k), file?.[k] ?? '', TEXT_FACT[k]);
    const bonds = Object.entries(src.relations ?? {}).filter(([, r]) => r?.bond).map(([who, r]) => `${who}: ${r.bond}`).join('; ');
    if (bonds) rows.push({ key: 'Bonds', value: bonds, source: fieldSource(play, file, bonds, Object.entries(file?.relations ?? {}).filter(([, r]) => r?.bond).map(([who, r]) => `${who}: ${r.bond}`).join('; '), play ? onStamps(play).filter(s => s.type === 'npc_bond').map(s => `message #${s.msg}`) : []) });
    const secrets = (src.secrets ?? []).map(x => `${x.text}${x.cover ? ` (cover: ${x.cover})` : ''}`).join('; ');
    if (secrets) rows.push({ key: 'Secrets', value: secrets, source: fieldSource(play, file, secrets, (file?.secrets ?? []).map(x => `${x.text}${x.cover ? ` (cover: ${x.cover})` : ''}`).join('; '), play ? onStamps(play).filter(s => s.type === 'npc_fact' && s.field === 'secrets').map(s => `message #${s.msg}`) : []) });
    const core = new Set(src.core ?? []);
    const facts = (src.facts ?? []).map(t => (core.has(t) ? `${t} (core)` : t));
    if (facts.length) {
        const fileCore = new Set(file?.core ?? []);
        const fileFacts = (file?.facts ?? []).map(t => (fileCore.has(t) ? `${t} (core)` : t)).join('; ');
        const now = facts.join('; ');
        const labels = play ? onStamps(play).filter(s => s.type === 'npc_fact' && (s.field || 'fact') === 'fact').map(s => `message #${s.msg}`) : [];
        rows.push({ key: 'Facts', value: now, source: fieldSource(play, file, now, fileFacts, labels) });
    }
    const dFile = dispText(file?.relations?.[SELF]);
    const dNow = dispText(play?.relations?.[SELF]);
    rows.push({ key: 'Disposition', value: play ? dNow : dFile, source: fieldSource(play, file, play ? dNow : dFile, dFile, onStamps(play).filter(s => s.type === 'npc_disposition').map(s => `message #${s.msg}`)) });
    const unconfirmed = [...(src.unconfirmed ?? [])];
    if (unconfirmed.length) rows.push({ key: 'Unconfirmed', value: unconfirmed.map(x => `⚠ ${x}`).join('; '), source: fieldSource(play, file, unconfirmed.join(), (file?.unconfirmed ?? []).join()) });
    return rows;
}
/**
 * The Edit / Update / Save-as-new seed: base appearance plus lasting chat changes. Not the resolved card. The chat's
 * memories and attitudes come in only with `includePlay` ("Include this playthrough", off by default).
 */
export function editSeed(play, rec = null, { includePlay = false, includeEffects = false, selfPlay = null } = {}) {
    if (!play) return formFromRecord(rec ?? null);
    // "Include active effects" (off by default): the temporary changes in force, as a separate list. The base above stays lasting only.
    const authored = authorRecord(play, { includePlay, effects: includeEffects ? (play.effectsNow ?? []) : null });
    return overlayPlay(formFromRecord(authored ?? play.record ?? play), play, { rows: includePlay, selfPlay });
}
/** Field changes Update would write. Empty when a temporary transformation is the only difference. */
export function authoringChanges(rec, play) {
    if (!rec || !play) return [];
    // A file's own active-effects list is not an authoring change: Update drops it unless Include active effects is ticked.
    const before = recordFromForm(formFromRecord(rec));
    delete before.activeEffects;
    return recordChanges(before, recordFromForm(editSeed(play, rec)));
}

/** The in-play summary rows for one person: [label, text]. */
export function playSummary(play, placeName = a => a, { selfPlay = null } = {}) {
    if (!play) return [];
    const rows = [];
    const pos = play.position;
    const off = play.why?.schedule?.offmap ? play.why.schedule : null;
    rows.push(['Where', off ? `off the map — ${off.activity || 'away'}${off.where ? ` (${off.where})` : ''}` : pos?.place ? `${placeName(pos.place)}${pos.activity ? ` (${pos.activity})` : ''}` : 'off the map right now']);
    rows.push(['Status', play.following ? `following ${play.following.who === SELF ? 'you' : play.following.who}` : play.held ? `staying at ${placeName(play.held.place)}` : KIND[pos?.kind] ?? 'on their own schedule']);
    if (play.present) rows.push(['Scene', 'in your scene now']);
    rows.push(['Toward you', dispText(play.relations?.[SELF])]);
    rows.push(['Knows you', relText(play.relations?.[SELF]?.knows)]);
    if (selfPlay && play.id && play.id !== SELF) rows.push(['You know them', relText(selfPlay.relations?.[play.id]?.knows)]);
    if (play.memory?.length) rows.push(['Remembers', play.memory.slice(-3).join('; ')]);
    return rows;
}
export const REL_SHOWN = { unmet: "hasn't met you", met: "met you, doesn't know your name", named: 'knows your name' };
/** "met you, doesn't know your name (message #4, memory)": the relationship state and the stamp that set it. */
export function relText(r) {
    if (!r?.state) return REL_SHOWN.unmet;
    return `${REL_SHOWN[r.state] ?? r.state}${r.at != null ? ` (message #${r.at}${r.by ? `, ${r.by}` : ''})` : ''}`;
}
/** The in-play changes list, oldest first. Identity and the decision revision stay on the row so Changes can call the same dispatcher as the chat card. */
export const stampRows = play => (play?.stamps ?? []).filter(x => x.type !== 'npc_decline').map(x => ({
    msg: x.msg, type: x.type,
    text: `${x.summary}${x.candidate ? ` (${x.candidate})` : ''}${x.scope ? ` [${x.scope}]` : ''}${x.preview ? `: ${x.preview}` : ''}${x.pending && !x.candidate ? ' (⏳ waiting on you)' : ''}${expiryText(x.expiry)}`,
    off: !!x.off, pending: !!x.pending, identity: x.identity || null, decisionRev: x.decisionRev ?? 1,
    candidate: x.candidate || '', candidateToken: x.candidateToken || '',
    diffs: Array.isArray(x.diffs) ? x.diffs : null,
    scopeLevel: x.scopeLevel || '',
}));
const pad2 = n => String(n).padStart(2, '0');
/** ' (lasting)', ' (until day 3 14:00)', ' (ended day 3 14:00)', ' (for 2h)': when a field change ends. */
export function expiryText(e) {
    if (!e) return '';
    if (e.lasting) return ' (lasting)';
    const u = e.until;
    if (!u) return ` (for ${e.lasts}m)`;
    return ` (${e.over ? 'ended' : 'until'} day ${u.day} ${pad2(u.hour)}:${pad2(u.minute)})`;
}

// ---- Diffs on submit, and "In this chat" edits as stamps.
const show = v => (v === undefined || v === null || v === '' ? '' : typeof v === 'string' ? v : JSON.stringify(v));
/** Field-by-field changes between two cast records: [{field, from, to}]. */
export function recordChanges(a = {}, b = {}) {
    const out = [];
    const SKIP = new Set(['raw', 'ok', 'file', 'problems']);
    const isO = v => v !== null && typeof v === 'object' && !Array.isArray(v);
    // v2 paths: an object block (identity, appearance, outfit, personality, relations) is compared key by key ("identity.gist").
    const walk = (x, y, at) => {
        const keys = [...new Set([...Object.keys(x ?? {}), ...Object.keys(y ?? {})])].filter(k => at || !SKIP.has(k));
        for (const k of keys) {
            const p = at ? `${at}.${k}` : k, u = x?.[k], v = y?.[k];
            if ((isO(u) || u == null) && (isO(v) || v == null) && (isO(u) || isO(v)) && k !== 'stats') walk(u ?? {}, v ?? {}, p);
            else if (JSON.stringify(u ?? null) !== JSON.stringify(v ?? null)) out.push({ field: p, from: show(u), to: show(v) });
        }
    };
    walk(a ?? {}, b ?? {}, '');
    return out;
}
/** The editor field a made-up path (`unconfirmed`) belongs to: 'identity.gist' -> 'gist', 'appearance.features.eyes' -> 'features'; '' when none. */
export function unconfirmedKey(path) {
    const p = String(path ?? '').trim();
    const direct = { 'identity.role': 'role', 'identity.gist': 'gist', 'appearance.gist': 'looks', 'appearance.notes': 'body', 'outfit.note': 'outfit', attitude: 'disposition' };
    if (direct[p]) return direct[p];
    const [a, b] = p.split(/[.[]/);
    if (a === 'appearance' && b) return b === 'features' || b === 'marks' ? b : ['age', 'size', 'height', 'build', 'build_detail', 'gait', 'disguise'].includes(b) ? b : '';
    if (a === 'outfit' && (b === 'worn' || b === 'carried')) return b;
    if (a === 'personality' && b) return b;
    if (a === 'relations') return SELF && b === SELF ? 'disposition' : 'relations';
    if (['pronouns', 'kind', 'unknownAs', 'name', 'aliases', 'secrets', 'facts'].includes(a)) return a;
    if (a === 'memory' || a === 'historical') return 'memory';
    return '';
}
/** Form text fields -> the v2 card path a chat stamp sets (extension/npc.mjs CARD_FIELDS). */
export const FORM_FIELDS = { pronouns: 'pronouns', kind: 'kind', role: 'identity.role', gist: 'identity.gist', unknownAs: 'unknownAs', looks: 'appearance.gist', body: 'appearance.notes', outfit: 'outfit.note',
    manner: 'personality.manner', speech: 'personality.speech', says: 'personality.says', wants: 'personality.wants' };
/** Form parts a chat stamp cannot set yet (a cast file edit only, until the milestone that stamps them). */
const FILE_ONLY = { age: 'age', size: 'size', height: 'height', build: 'build', build_detail: 'build detail', gait: 'gait', features: 'features', marks: 'marks', worn: 'worn items', carried: 'carried items' };
/** npc.mjs JUST_MET: the attitude a first meeting sets (the engine's default, not a relation). */
const JUST_MET = { value: 'indifferent', reason: 'just met' };
/**
 * M4d: this chat's relation state laid over a form: how well they know the player (knows), and with rows, the others' rows as the chat
 * has them now (the play attitude and bond over the file's; a first meeting's default is not an attitude, and a row left with nothing is no row).
 */
function overlayPlay(f, play, { rows = true, selfPlay = null } = {}) {
    f.knows = s(play?.relations?.[SELF]?.knows?.state) || 'unmet';
    f.seesSelf = !!play?.relations?.[SELF]?.sees?.value;
    if (selfPlay && play?.id && play.id !== SELF) {
        f.selfKnows = s(selfPlay.relations?.[play.id]?.knows?.state) || 'unmet';
        f.selfSees = !!selfPlay.relations?.[play.id]?.sees?.value;
    }
    if (!rows) return f;
    // P5/M6a: who knows each secret in this chat (from npc_reveal stamps; the file never stores it).
    for (const row of f.secrets ?? []) {
        const match = (play?.secrets ?? []).find(x => secretKey(x) === secretKey(row));
        row.knownBy = match?.knownBy ? Object.keys(match.knownBy).sort() : [];
    }
    for (const [who, r] of Object.entries(play?.relations ?? {})) {
        if (who === SELF || !r || typeof r !== 'object') continue;
        const att = s(r.attitude) === JUST_MET.value && s(r.reason) === JUST_MET.reason ? '' : s(r.attitude);
        const kn = s(r.knows?.state);
        const sees = !!r.sees?.value;
        let row = f.relations.find(x => x.who === who);
        if (!row && !att && !s(r.bond) && !kn && !sees) continue;
        if (!row) f.relations.push(row = { who, attitude: '', reason: '', bond: '', knows: '' });
        row.attitude = att; row.reason = att ? s(r.reason) : '';
        if (r.bond !== undefined) row.bond = s(r.bond);
        if (kn) row.knows = kn;
        if (sees) row.sees = true; else delete row.sees;
    }
    f.relations = f.relations.filter(r => r.attitude || r.reason || r.bond || r.knows || r.sees);
    return f;
}
/** A form for "In this chat": the person as the chat has them now (their folded state, not the cast file), with this chat's memories and attitude toward the player. */
export function formFromPlay(play, { selfPlay = null } = {}) {
    const f = formFromRecord(play?.record ?? play ?? {});
    const d = play?.relations?.[SELF];
    if (d) { f.disposition = d.attitude ?? ''; f.reason = d.reason ?? ''; }
    overlayPlay(f, play, { selfPlay });
    if (Array.isArray(play?.memory)) f.memory = play.memory.map(String);
    if (play?.status && NPC_STATUSES.includes(play.status)) f.status = play.status;
    if (typeof play?.statusReason === 'string') f.statusReason = play.statusReason;
    if (typeof play?.agenda === 'string') f.agenda = play.agenda;
    if (Array.isArray(play?.conditions)) f.conditions = play.conditions.map(c => ({ id: s(c?.id) || condKey(c), text: s(c?.text), cantHear: c?.cantHear === true, lasts: c?.lasts ? String(c.lasts) : '' }));
    return f;
}
/** A cast editor form (not a play record): relations are rows and disposition is a string. */
const isForm = x => !!x && Array.isArray(x.relations) && typeof x.disposition === 'string' && Array.isArray(x.schedule);
const scheduleJson = (f, ctx = {}) => JSON.stringify(recordFromForm({ id: 'x', name: 'x', gist: 'x', schedule: f?.schedule ?? [] }, ctx).schedule ?? null);
/**
 * The stamps that make the chat match the form, diffed against the opening seed (a form) or, if given a play
 * record, against that record as it is now. Unchanged fields, including appearance the user did not edit, are not stamped.
 * Removals of facts, secrets and memories cannot be stamped; they are reported. A schedule change is one npc_schedule stamp.
 */
/** The form fields each chat editor owns: Edit schedule the schedule, Edit outfit the worn and carried items and the outfit note, Edit everything else. */
export const EDIT_PARTS = { schedule: ['schedule'], outfit: ['worn', 'carried', 'outfit'] };
/** Which chat editor owns a form field or a problem key ('schedule.0.place', 'worn.1.garment', 'gist'): 'schedule', 'outfit' or 'profile'. */
export function editPartOf(key) {
    const head = String(key ?? '').split('.')[0];
    for (const [part, fields] of Object.entries(EDIT_PARTS)) if (fields.includes(head)) return part;
    return 'profile';
}
/**
 * The form one chat editor saves: its own fields from the draft, every other field from the opening seed, so a part
 * editor never stamps a field it does not show. 'all' (a cast file form) is the draft as it is.
 */
export function partForm(seed, f, part = 'all') {
    if (part === 'all') return f;
    const out = {};
    for (const k of new Set([...Object.keys(seed ?? {}), ...Object.keys(f ?? {})])) out[k] = editPartOf(k) === part ? f?.[k] : seed?.[k];
    return out;
}
export function chatStamps(playOrSeed, f, ctx = {}) {
    const base = isForm(playOrSeed) ? playOrSeed : formFromPlay(playOrSeed);
    const stamps = [], cannot = [];
    for (const [k, field] of Object.entries(FORM_FIELDS)) if (s(f[k]) !== s(base[k])) {
        if (k === 'looks') { cannot.push('edit Looks (it is rebuilt from the notes and outfit note)'); continue; }
        if (k === 'body' || k === 'outfit') { if (s(f[k])) stamps.push({ type: 'npc_baseline', field: k, text: s(f[k]) }); else cannot.push(`clear ${field}`); continue; }
        if (s(f[k])) stamps.push({ type: 'npc_fact', field, text: s(f[k]) }); else cannot.push(`clear ${field}`);
    }
    const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
    for (const [k, label] of Object.entries(FILE_ONLY)) if (!same(k in f ? f[k] : null, k in base ? base[k] : null)) cannot.push(`change ${label} in this chat (edit the cast file instead)`);
    const texts = list => (list ?? []).map(x => s(typeof x === 'string' ? x : x?.text)).filter(Boolean);
    const added = (now, was) => texts(now).filter(x => !texts(was).includes(x));
    const removed = (now, was) => texts(was).filter(x => !texts(now).includes(x));
    for (const t of added(f.facts, base.facts)) stamps.push({ type: 'npc_fact', field: 'fact', text: t });
    // P5/M6a: a new secret is stamped with its cover; a new cover on an existing secret restamps its truth; knownBy diffs become npc_reveal stamps.
    // Ast nit: ticking Known on a new secret whose key collides with another secret is refused (applyStamp would suffix _2).
    const existingSecretKeys = new Set((base.secrets ?? []).map(secretKey));
    const addedSecretKeys = new Set();
    for (const row of (f.secrets ?? []).filter(x => s(x.text))) {
        const was = (base.secrets ?? []).find(x => s(x.text) === s(row.text));
        if (!was || (s(row.cover) && s(row.cover) !== s(was.cover))) stamps.push({ type: 'npc_fact', field: 'secrets', text: s(row.text), ...(s(row.cover) ? { cover: s(row.cover) } : {}) });
        else if (!s(row.cover) && s(was.cover)) cannot.push(`clear the cover of the secret "${s(row.text)}"`);
        const wasKnown = new Set(Array.isArray(was?.knownBy) ? was.knownBy : []);
        const nowKnown = new Set((Array.isArray(row.knownBy) ? row.knownBy : []).map(x => s(x)).filter(Boolean));
        const key = secretKey(was ?? { id: s(row.id), text: s(row.text) });
        if (!was && (existingSecretKeys.has(key) || addedSecretKeys.has(key))) {
            if (nowKnown.size) cannot.push(`mark "${s(row.text)}" as known (its secret id "${key}" collides with another secret — save it first or give one of them an id)`);
        } else {
            for (const to of nowKnown) if (!wasKnown.has(to)) stamps.push({ type: 'npc_reveal', secret: key, text: s(row.text), to, known: true });
            for (const to of wasKnown) if (!nowKnown.has(to)) stamps.push({ type: 'npc_reveal', secret: key, text: s(row.text), to, known: false });
        }
        if (!was) addedSecretKeys.add(key);
    }
    for (const t of added(f.memory, base.memory)) stamps.push({ type: 'npc_memory', note: t });
    // M4b (Ast R1): a bond is stamped only when set; clearing one, or dropping or renaming a row that has one, is reported, never dropped silently.
    // M4d: the same for an attitude toward someone else: set, it is one dramatic npc_disposition for that person (it lands as chosen); cleared, it is reported.
    const named = who => bondWho(who, ctx?.nameOf); // the cast person's name, not their id
    const clearBond = who => cannot.push(`clear the bond with ${named(who)} (turn its stamp off in the chat instead)`);
    const clearAttitude = who => cannot.push(`set the attitude toward ${named(who)} back to unknown`);
    const nowRows = (f.relations ?? []).filter(r => s(r.who)), baseRows = base.relations ?? [];
    for (const r of nowRows) {
        const was = baseRows.find(x => x.who === s(r.who));
        if (s(r.attitude) !== s(was?.attitude) || (s(r.attitude) && s(r.reason) !== s(was?.reason))) {
            if (s(r.attitude)) stamps.push({ type: 'npc_disposition', who: s(r.who), value: s(r.attitude), reason: s(r.reason), dramatic: true });
            else clearAttitude(s(r.who));
        }
        if (s(r.knows) !== s(was?.knows) && REL_SHOWN[s(r.knows)]) {
            stamps.push({ type: 'npc_rel', who: s(r.who), state: s(r.knows) });
        }
        if (!!r.sees !== !!was?.sees && s(f.id)) {
            stamps.push({ type: 'npc_unmask', id: s(r.who), who: s(f.id), value: !!r.sees, source: 'edit' });
        }
        if (s(r.bond) === s(was?.bond)) continue;
        if (s(r.bond)) stamps.push({ type: 'npc_bond', who: s(r.who), text: s(r.bond) });
        else clearBond(s(r.who));
    }
    for (const was of baseRows) if (s(was.who) && !nowRows.some(r => s(r.who) === s(was.who))) {
        if (s(was.attitude)) clearAttitude(s(was.who));
        if (s(was.bond)) clearBond(s(was.who));
    }
    if (s(f.playerBond) !== s(base.playerBond)) {
        if (s(f.playerBond)) stamps.push({ type: 'npc_bond', who: SELF, text: s(f.playerBond) });
        else clearBond('you');
    }
    for (const [k, list] of [['facts', 'fact'], ['memory', 'memory'], ['secrets', 'secret']]) for (const t of removed(f[k], base[k])) cannot.push(`remove ${list} "${t}" (turn its stamp off in the chat instead)`);
    const coreNow = (f.facts ?? []).filter(x => x?.core).map(x => s(x.text)), coreWas = (base.facts ?? []).filter(x => x?.core).map(x => s(x.text));
    if (!same(coreNow, coreWas)) cannot.push('change which facts are core in this chat (edit the cast file instead)');
    if (s(f.disposition) !== s(base.disposition) || (s(f.disposition) && s(f.reason) !== s(base.reason))) {
        if (s(f.disposition)) stamps.push({ type: 'npc_disposition', who: SELF, value: s(f.disposition), reason: s(f.reason), dramatic: true });
        else cannot.push('set disposition back to unknown');
    }
    // M4d / P2a: how well they know V (knows) and how well V knows them (selfKnows) are directional npc_rel stamps.
    if (SELF && 'knows' in f && s(f.knows) !== s(base.knows) && REL_SHOWN[s(f.knows)]) stamps.push({ type: 'npc_rel', who: SELF, state: s(f.knows) });
    if (SELF && 'selfKnows' in f && s(f.selfKnows) !== s(base.selfKnows) && REL_SHOWN[s(f.selfKnows)] && s(f.id) && s(f.id) !== SELF) stamps.push({ type: 'npc_rel', id: SELF, who: s(f.id), state: s(f.selfKnows) });
    if (SELF && 'seesSelf' in f && !!f.seesSelf !== !!base.seesSelf && s(f.id) && s(f.id) !== SELF) stamps.push({ type: 'npc_unmask', id: SELF, who: s(f.id), value: !!f.seesSelf, source: 'edit' });
    if (SELF && 'selfSees' in f && !!f.selfSees !== !!base.selfSees && s(f.id) && s(f.id) !== SELF) stamps.push({ type: 'npc_unmask', id: s(f.id), who: SELF, value: !!f.selfSees, source: 'edit' });
    // P6/M6b: status, agenda, and condition diffs become stamps.
    const stNow = s(f.status) || 'alive', stWas = s(base.status) || 'alive';
    const srNow = stNow === 'alive' ? '' : s(f.statusReason), srWas = stWas === 'alive' ? '' : s(base.statusReason);
    if ((stNow !== stWas || srNow !== srWas) && NPC_STATUSES.includes(stNow)) stamps.push({ type: 'npc_status', status: stNow, ...(srNow ? { reason: srNow } : {}) });
    if (s(f.agenda) !== s(base.agenda)) stamps.push({ type: 'npc_agenda', text: s(f.agenda) });
    const cNorm = list => (list ?? []).filter(c => s(c?.text)).map(c => ({ id: condKey({ id: s(c.id), text: s(c.text) }), text: s(c.text), cantHear: c.cantHear === true, lasts: s(c.lasts) && Number(c.lasts) > 0 ? Math.round(Number(c.lasts)) : null }));
    const cNow = cNorm(f.conditions), cWas = cNorm(base.conditions);
    const cNowKeys = new Set(cNow.map(c => c.id));
    for (const c of cWas) if (!cNowKeys.has(c.id)) stamps.push({ type: 'npc_condition_end', condId: c.id, text: c.text });
    for (const c of cNow) {
        const old = cWas.find(x => x.id === c.id);
        if (!old || old.text !== c.text || old.cantHear !== c.cantHear || old.lasts !== c.lasts) {
            stamps.push({ type: 'npc_condition', condId: c.id, text: c.text, ...(c.cantHear ? { cantHear: true } : {}), ...(c.lasts ? { lasts: c.lasts } : {}) });
        }
    }
    // One format: a schedule edit is the full timed entries (never a pick); scene.mjs npcChatEdit stamps it with v: 2.
    if (scheduleJson(f, ctx) !== scheduleJson(base, ctx)) stamps.push({ type: 'npc_schedule', schedule: recordFromForm({ id: 'x', name: 'x', gist: 'x', schedule: f.schedule ?? [] }, ctx).schedule ?? [] });
    return { stamps, cannot };
}
// M4b (Ast R1): a bond names its person as the chat editor shows them (nameOf: cast id -> name), "the player" for the player.
const bondWho = (who, nameOf) => (!who || who === SELF ? 'you' : nameOf?.(who) || who);
const relStampText = (x, nameOf) => (x.id && x.id === SELF && x.who !== SELF ? `you know ${bondWho(x.who, nameOf)}: ${REL_SHOWN[x.state] ?? x.state}` : x.who && x.who !== SELF ? `knows ${bondWho(x.who, nameOf)}: ${REL_SHOWN[x.state] ?? x.state}` : `knows you: ${REL_SHOWN[x.state] ?? x.state}`);
// Ast P3a R1 nit: the disguised person's possessive is "your" when that person is the player character ("Hesk sees through your disguise").
const disguiseOf = (id, nameOf) => (!id || id === SELF ? 'your disguise' : `${bondWho(id, nameOf)}'s disguise`);
const unmaskStampText = (x, nameOf) => (x.who === SELF ? `you ${x.value === false ? 'no longer see' : 'see'} through ${disguiseOf(x.id, nameOf)}` : `${bondWho(x.who, nameOf)} ${x.value === false ? 'no longer sees' : 'sees'} through ${disguiseOf(x.id, nameOf)}`);
const revealStampText = (x, nameOf) => { const label = x.text || x.secret; return x.to === SELF ? `${x.known === false ? 'you no longer know' : 'you know'} the secret "${label}"` : `${bondWho(x.to, nameOf)} ${x.known === false ? 'no longer knows' : 'knows'} the secret "${label}"`; };
const stampText = (x, nameOf) => (x.type === 'npc_status' ? `status: ${x.status}${x.reason ? ` (${x.reason})` : ''}` : x.type === 'npc_agenda' ? (x.text ? `agenda: ${x.text}` : 'agenda cleared') : x.type === 'npc_condition' ? `condition: ${x.text}${x.lasts ? ` (${x.lasts}m)` : ''}` : x.type === 'npc_condition_end' ? `end condition: ${x.text || x.condId}` : x.type === 'npc_memory' ? `memory: ${x.note}` : x.type === 'npc_bond' ? `bond with ${bondWho(x.who, nameOf)}: ${x.text}` : x.type === 'npc_disposition' ? `toward ${bondWho(x.who, nameOf)}: ${x.value}${x.reason ? ` (${x.reason})` : ''}` : x.type === 'npc_rel' ? relStampText(x, nameOf) : x.type === 'npc_reveal' ? revealStampText(x, nameOf) : x.type === 'npc_unmask' ? unmaskStampText(x, nameOf) : x.type === 'npc_schedule' ? `schedule: ${(x.schedule ?? []).map(e => `${Array.isArray(e.might) ? `might be at ${e.might.join(', ')}` : e.place || e.where || 'off the map'} — ${e.activity || ''}`).join('; ') || '(none)'}` : `${x.field === 'fact' ? 'fact' : x.field === 'secrets' ? 'secret' : x.field}: ${x.text}`);
export const chatStampLines = (stamps, nameOf = null) => stamps.map(x => stampText(x, nameOf));

/** Latest found room per `where` label (off stamps are ignored; a later stamp for the same label wins). */
export function activeFounds(play) {
    const map = new Map();
    for (const s of play?.stamps ?? []) {
        if (s?.type !== 'npc_found' || s.off || !s.place) continue;
        map.set(s.where ?? '', { where: s.where ?? '', place: s.place, msg: s.msg });
    }
    return [...map.values()];
}
/**
 * Write a found room into the base schedule: every placeless entry with that `where` label becomes a normal placed entry.
 * Returns {schedule, changed}.
 */
export function permanentSchedule(schedule, where, place) {
    const label = String(where ?? '').trim();
    let changed = 0;
    const out = (schedule ?? []).map(e => {
        if (!e || typeof e !== 'object' || String(e.place ?? '').trim() || Array.isArray(e.might)) return e;
        if (String(e.where ?? '').trim() !== label) return e;
        changed++;
        const x = { place, activity: e.activity ?? '' };
        if (e.from) x.from = e.from;
        if (e.to) x.to = e.to;
        if (e.importance) x.importance = e.importance;
        return x;
    });
    return { schedule: out, changed };
}

/** Inspector rows for one person: [label, text], from npcPlayState's `why`. */
export function whyRows(play, placeName = a => a, { selfPlay = null } = {}) {
    const w = play?.why;
    if (!w) return [];
    const pad = n => String(n ?? 0).padStart(2, '0');
    const rows = [];
    if (w.clock) rows.push(['Game time', `day ${w.clock.day}, ${pad(w.clock.hour)}:${pad(w.clock.minute)}`]);
    const off = w.schedule?.offmap ? w.schedule : null;
    rows.push(['Where', off ? `off the map — ${off.activity || 'away'}${off.where ? ` (${off.where})` : ''}` : w.place ? `${placeName(w.place)}${play.position?.activity ? ` (${play.position.activity})` : ''}` : 'nowhere this hour']);
    if (off) {
        rows.push(['Where hint', off.where || '(no label)']);
        rows.push(['Near', off.near ? `${off.near.kind === 'map' ? 'map' : off.near.kind === 'stub' ? 'stub' : off.near.kind === 'text' ? 'text' : 'none'}: ${off.near.kind === 'text' ? off.near.text : (off.near.name || off.near.address || '')}${off.near.kind === 'map' ? ` (${off.near.address})` : ''}${off.near.about ? ` — ${off.near.about}` : ''}${off.near.kind === 'text' ? ` (${off.near.warn === 'typo' ? 'probably a typo' : 'not in the list'})` : ''}` : 'nowhere named']);
    }
    rows.push(['Why', w.reason || '']);
    rows.push(['Record', `${w.tier}${w.from === 'play' ? ', created in this chat' : ', from the cast file'}`]);
    rows.push(['Following', w.following ? (w.following.who === SELF ? 'you' : w.following.who) : 'no']);
    if (w.held) rows.push(['Staying', `${placeName(w.held.place)} (since #${w.held.at}${w.held.active ? ', still holding' : ', hold over'})`]);
    if (w.schedule) rows.push(['Schedule', w.schedule.might || w.schedule.offmap ? w.schedule.why : w.schedule.entry >= 0 ? `entry ${w.schedule.entry + 1}: ${w.schedule.activity || ''} at ${placeName(w.schedule.address)}${w.schedule.how && w.schedule.how !== 'here' && w.schedule.how !== 'exact' ? ` (${w.schedule.how})` : ''}. ${w.schedule.why}` : w.schedule.why]);
    const founds = activeFounds(play);
    if (founds.length) rows.push(['Found', founds.map(f => `${f.where || '(no label)'} → ${placeName(f.place)} (message #${f.msg})`).join('; ')]);
    if (play.foundAttempts?.length) rows.push(['Found flags', play.foundAttempts.map(a => `${a.ok ? 'accepted' : 'rejected'}${a.source ? ` (${a.source})` : ''}: ${a.reason}${a.detail ? ` (${a.detail})` : ''}`).join(' · ')]);
    if (w.schedule?.might) rows.push(['Turned up', w.schedule.might.stamped ? 'yes, for this block (appearance stamped)' : 'not stamped yet']);
    rows.push(['Toward you', `${w.disposition?.value ?? 'unknown'}${w.disposition?.reason ? ` (${w.disposition.reason})` : ''}`]);
    rows.push(['Knows you', relText(play.relations?.[SELF]?.knows)]);
    if (selfPlay && play.id && play.id !== SELF) rows.push(['You know them', relText(selfPlay.relations?.[play.id]?.knows)]);
    rows.push(['Memory', w.memory?.length ? w.memory.join('; ') : '(none)']);
    if (w.declined) rows.push(['Scene', 'a "no" to remembering them was said in this scene']);
    // M3a: clothes the tracker named that this world's catalog does not have (the outfit action dropped them).
    // M3d: how covered they are (silhouette.mjs concealmentSummary): the level, the body share hidden, the face, the figure
    // label the name portal shows (and whether the covering went on in view), and what reads through (height as T2 says it).
    const c = w.concealment;
    if (c) {
        rows.push(['Concealment', [c.level, c.bodyShare + '% of the body covered', c.faceHidden ? 'face hidden' : 'face shown'].join('; ')]);
        if (c.label) rows.push(['Figure label', c.label + (c.disguise ? ' (disguise)' : '') + (c.inView ? ' (covered in view: a known name stays, with "' + c.word + '")' : '')]);
        else if (c.figureLabel) rows.push(['Figure label', c.figureLabel + ' (not used below full)']);
        const reads = [c.heightText, c.sizeWord, c.build, c.gait].filter(Boolean);
        if (reads.length) rows.push(['Reads through', reads.join('; ')]);
    }
    if (w.droppedGarments?.length) rows.push(['Dropped clothes', w.droppedGarments.map(d => `"${d.name}"${d.op ? ` (${d.op})` : ''}, message #${d.msg}`).join('; ')]);
    return rows;
}

export const CHAT_ONLY_ROOM = 'This room only exists in this chat; save the room to the world first (Save world in the WorldScrawl settings, or /ws-save-world).';
/** Why a found place can't go into the base schedule: it isn't in the world files (only this chat's map has it). '' when fine. */
export function permanentProblem(place, basePlaces) {
    const set = basePlaces instanceof Set ? basePlaces : new Set(basePlaces ?? []);
    return place && !set.has(place) ? CHAT_ONLY_ROOM : '';
}

/**
 * The person's schedule as this chat has it: the card's entries with chat edits folded in (play.record), found
 * placements putting a where-label in a room, and a follow/stay override on top. Each row: {place, activity, where,
 * near, from, to, src: 'card'|'chat', notes: [], current}. `rec` is the card record; null play = the card as is.
 */
export function liveSchedule(rec, play) {
    const key = e => [e?.place ?? '', e?.activity ?? '', e?.where ?? '', e?.near ?? '', e?.from ?? '', e?.to ?? '', JSON.stringify(e?.might ?? null), e?.wandering ? 'w' : '', e?.anywhere ? 'a' : ''].join('|');
    const card = (rec?.schedule ?? []).filter(e => e && !e.broken);
    const cardKeys = new Set(card.map(key));
    const eff = play?.record?.schedule ?? card;
    const founds = new Map(activeFounds(play).map(f => [f.where, f]));
    const cur = play?.why?.schedule;
    const overriding = !!(play?.following || (play?.held && play?.why?.held?.active !== false));
    const rows = eff.map(e => {
        const notes = [];
        if (Array.isArray(e.might)) {
            const src = cardKeys.has(key(e)) ? 'card' : 'chat';
            if (src === 'chat') notes.push('changed in this chat');
            const current = !overriding && !!cur?.might && (cur.activity ?? '') === (e.activity ?? '') && (cur.might.from ?? '') === (e.from ?? '');
            return { place: '', might: e, activity: e.activity ?? '', where: '', near: '', from: e.from ?? '', to: e.to ?? '', importance: e.importance ?? '', src, notes, current };
        }
        const src = cardKeys.has(key(e)) ? 'card' : 'chat';
        if (src === 'chat') notes.push('changed in this chat');
        let place = e.place ?? '';
        const f = !place ? founds.get(e.where ?? '') : null;
        if (f) { place = f.place; notes.push('found here this chat'); }
        const current = !overriding && !!cur && (cur.activity ?? '') === (e.activity ?? '') && (cur.where ?? '') === (e.where ?? '') && (!e.place || cur.address === e.place);
        return { place, activity: e.activity ?? '', where: e.where ?? '', near: e.near ?? '', from: e.from ?? '', to: e.to ?? '', importance: e.importance ?? '', src: f ? 'chat' : src, notes, current };
    });
    if (play?.following) rows.unshift({ place: '', activity: `following ${play.following.who === SELF ? 'you' : play.following.who}`, where: '', near: '', from: '', to: '', importance: '', src: 'chat', notes: ['this chat (overrides the schedule)'], current: true });
    else if (play?.held?.place && play?.why?.held?.active !== false) rows.unshift({ place: play.held.place, activity: 'staying here', where: '', near: '', from: '', to: '', importance: '', src: 'chat', notes: ['this chat (overrides the schedule)'], current: true });
    return rows;
}

// ---- The cast Changes tab: one shared card per stamp (the same adapters as the chat cards).
const NOTE_FIELD = { npc_fact: ['text', 'Fact'], npc_bond: ['text', 'Bond'], npc_memory: ['note', 'Memory'], npc_disposition: ['reason', 'Why'] };
const APPEARANCE = new Set(['npc_appearance', 'npc_baseline']);
/**
 * The card for one npcPlayState stamp row x, or null (a row with no card). o: {who, editing, play (the person's
 * play state, for editor seeds)}. Returns {type ('person'|'personNote'|'found'), desc, ref, seen}: ref finds the stamp
 * in the chat, seen is what the card was drawn from (a click from an older card is stale).
 */
export function stampCard(x, { who = '', editing = false, play = null } = {}) {
    if (!x || x.type === 'npc_appearance_cache' || x.type === 'npc_decline') return null;
    const owner = x.identity?.owner ?? x.owner ?? '';
    const key = `gui|${owner}|${x.msg}|${x.index}`;
    const ref = { msg: x.msg, index: x.index, owner }, seen = { rev: x.decisionRev ?? 1, sig: x.sig };
    const text = `${x.summary ?? ''}${expiryText(x.expiry)}`;
    const lastingRec = play?.lasting ?? play ?? {};
    if (APPEARANCE.has(x.type) && x.candidate) {
        const rows = Array.isArray(x.diffs) ? x.diffs : [];
        const fields = editing && x.candidate === 'review' ? rows.filter(r => r.changed && ['body', 'outfit', 'looks'].includes(r.field)).map(r => ({ key: `${r.part}.${r.field}`, label: r.label, value: r.after ?? '', cls: 'worldscrawl_npc_text', data: { part: r.part, field: r.field } })) : [];
        const scoped = !!x.scopeLevel;
        return { type: 'person', ref, seen, desc: C.personReview({ key, who, phase: x.candidate, field: scoped ? C.personField(x.fields, x.target || x.committed?.target) : '', summary: x.candidate === 'review' ? (x.reviewLines?.length ? x.reviewLines : [text]) : [], panelRows: rows,
            scoped, op: x.op ?? '', heavy: x.scopeLevel === 'heavy', why: String(x.scope ?? '').replace(/^(full rewrite|light touch):? ?/, ''), editing, intent: x.intent ?? '', fields }) };
    }
    if (APPEARANCE.has(x.type)) {
        if (!x.identity) return null;
        const base = !!x.baseField;
        const label = f => (f === 'outfit' ? 'Outfit' : f === 'notes' || f === 'body' ? 'Notes' : f === 'looks' ? 'Looks' : 'Notes');
        const fold = f => (f === 'outfit' ? 'outfit' : f === 'looks' ? 'looks' : 'body');
        const tag = C.personField(base ? [x.baseField] : x.fields, base ? (x.baseField === 'outfit' ? 'outfit.note' : x.baseField === 'looks' ? 'appearance.gist' : 'appearance.notes') : x.target);
        const keys = tag ? [fold(tag)] : ['body', 'outfit'];
        const seed = f => (base || x.lasting ? lastingRec[f] : play?.[f]) ?? '';
        const fields = editing ? keys.map(f => ({ key: f, label: label(f), value: seed(f), cls: 'worldscrawl_npc_text', data: { part: x.lasting || base ? 'lasting' : 'live', field: f } })) : [];
        return { type: 'person', ref, seen, desc: C.personKept({ key, state: x.off ? 'off' : 'kept', text: x.off ? `Character change turned off: ${text}` : `Character changed here: ${text}`, editing, field: tag, intent: x.intent ?? '', hasIntent: !base, fields }) };
    }
    if (x.type === 'npc_found') {
        const title = `${x.where ? `${who}'s "${x.where}" is now ${x.placeName || x.place}` : `${who} is now placed in ${x.placeName || x.place}`}, for the rest of this chat.`;
        return { type: 'found', ref, seen, desc: C.foundKept({ key, state: x.off ? 'off' : 'kept', title, editing: editing && !x.off, place: x.place ?? '' }) };
    }
    const pending = x.pending && !x.off;
    let fields = [], rows = [];
    if (x.type === 'npc_create' && editing) {
        const v = C.rememberValues(play ?? {});
        fields = C.REMEMBER_FIELDS.filter(([k]) => k !== 'starts' && k !== 'memory').map(([k, label, kind]) => ({ key: k, label, value: v[k] ?? '', kind, cls: `worldscrawl_remember_${k}` }));
    } else if (NOTE_FIELD[x.type] && editing) { const [k, label] = NOTE_FIELD[x.type]; fields = [{ key: k, label, value: x[k] ?? '', kind: 'text', cls: 'worldscrawl_note_text' }]; }
    if (pending) rows = [{ field: 'text', label: 'Fact', before: '', after: x.text ?? '' }];
    const title = pending ? `Lasting change for ${who}: ${x.text}` : x.off ? `Character change turned off: ${text}` : `Character changed here: ${text}`;
    const editable = !x.off && (pending || x.type === 'npc_create' || !!NOTE_FIELD[x.type]);
    return { type: 'personNote', ref, seen, desc: C.personNote({ key, state: pending ? 'review' : x.off ? 'off' : 'kept', title, who, editing: editing && editable, editable, fields: x.off ? [] : fields, rows, tag: 'person' }) };
}
