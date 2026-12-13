// Worn items and what shows (LD-7 M3a, proposal §7). Pure: no DOM, Node or fetch; the catalog and the anatomy are passed in.
// Shared by the server (catalog checks, the cast validator) and the extension (the narrator and tracker lines, the composer).
// Zones are for the engine, the files and the editor only: nothing this module renders for a prompt carries a zone id. The
// player-facing words for a body area ("the throat", "the bust") come from the zone-word table's `parts` (data), and every
// sentence around them is a prompt piece (the `say` function the caller passes: shared/prompts.mjs render).
import { anatomyFor } from './zones.mjs';

/** The five fixed layers, innermost first (Knarfy t469u). */
export const LAYERS = ['skin', 'inner', 'middle', 'outer', 'drape'];
/** What shows through an item, least to most opaque. */
export const TRANSPARENCY = ['sheer', 'translucent', 'opaque'];
/** How an item sits on the body (shape only; §7.4b). */
export const TIGHTNESS = ['skin_tight', 'loose', 'obscuring'];
/**
 * The frozen catalog garment entry (§7.8 step 1). Every key but `name` and one of `layers` / `occupies` is optional.
 * covers and at are lists of plain zones (never a group: Knarfy t516u); toggles maps a toggle name to the plain zones it
 * adds while on; transparency is the garment's cap; figure, bulk, height_add and gait are read from M3d on (stored now).
 */
export const GARMENT_KEYS = ['name', 'aliases', 'about', 'covers', 'layers', 'occupies', 'strict', 'toggles', 'tightness', 'transparency', 'figure', 'bulk', 'height_add', 'gait', 'tags', 'at', 'where'];
export const MATERIAL_KEYS = ['name', 'about', 'transparency', 'tags', 'categories', 'natural', 'colors']; // categories: the garment files it suits; natural: its natural tones; colors: the only colors it takes (§7.11)
export const COLOR_KEYS = ['name', 'about', 'tags'];
/** The keys a worn item may carry (file or composed): what it is, and its own state over the garment. */
export const ITEM_KEYS = ['id', 'garment', 'text', 'color', 'material', 'layer', 'bare', 'cover', 'toggled', 'transparency', 'tightness', 'note', 'where', 'on', 'above', 'mods',
    // An inline garment (written by hand or by the garment wizard, never by the model) carries its own coverage.
    'covers', 'layers', 'occupies', 'at', 'strict', 'hidden'];

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const strs = v => (Array.isArray(v) ? v.filter(x => typeof x === 'string' && x.trim()).map(x => x.trim()) : []);
const rank = (list, v) => list.indexOf(v);
/** The less opaque of two transparency values (either may be missing). */
export const lessOpaque = (a, b) => { const ra = rank(TRANSPARENCY, a), rb = rank(TRANSPARENCY, b); if (ra < 0) return rb < 0 ? null : b; if (rb < 0) return a; return ra <= rb ? a : b; };

// ------------------------------------------------------------------ words
const ARTICLES = new Set(['a', 'an', 'the', 'her', 'his', 'their', 'its', 'some', 'pair', 'of']);
/** The plain singular of a word (the LD-21 rule): "frocks" -> "frock", "dresses" -> "dress", "shoes" -> "shoe". */
export const singular = w => w.replace(/ies$/, 'y').replace(/(ch|sh|ss|x|z)es$/, '$1').replace(/([^s])s$/, '$1');
/** Words as compared: lowercase, punctuation and apostrophes gone, articles and possessives dropped, each word singular. */
export function normTokens(text, { keepArticles = false } = {}) {
    return String(text ?? '').toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/).filter(Boolean)
        .filter(w => keepArticles || !ARTICLES.has(w)).map(singular);
}
/** A garment name, alias or id in its compared form ("The T-shirts" -> "t shirt", "peasant_dress" -> "peasant dress"). */
export const normName = text => normTokens(String(text ?? '').replace(/_/g, ' ')).join(' ');

const indexCache = new WeakMap();
/** {garments: Map form -> id, materials: Map form -> id, colors: Map form -> id} for a catalog (cached per catalog object). */
export function catalogIndex(catalog) {
    if (!isObj(catalog)) return { garments: new Map(), materials: new Map(), colors: new Map() };
    const hit = indexCache.get(catalog);
    if (hit) return hit;
    const build = (entries, withAliases) => {
        const m = new Map();
        for (const [id, e] of Object.entries(entries ?? {})) {
            const forms = [id, e?.name, ...(withAliases ? strs(e?.aliases) : [])].map(normName).filter(Boolean);
            for (const f of forms) if (!m.has(f)) m.set(f, id);
        }
        return m;
    };
    const idx = { garments: build(catalog.garments, true), materials: build(catalog.materials, false), colors: build(catalog.colors, false) };
    indexCache.set(catalog, idx);
    return idx;
}
/** The catalog garment a word names: its normalized name, an alias or the id, exactly. No fuzzy matching; null when none. */
export function matchGarment(word, catalog) {
    const f = normName(word);
    return f ? catalogIndex(catalog).garments.get(f) ?? null : null;
}
/** The material or color entry a plain word names (exact, in the compared form), or null. A word not in the list is just text. */
export const materialOf = (word, catalog) => { const id = catalogIndex(catalog).materials.get(normName(word)); return id ? { id, ...catalog.materials[id] } : null; };
export const colorOf = (word, catalog) => { const id = catalogIndex(catalog).colors.get(normName(word)); return id ? { id, ...catalog.colors[id] } : null; };
/**
 * A garment as a story names it, with color and material words in front ("a red wool cloak"): {garment, color, material} or
 * null. The whole name is tried first; then leading words that are exactly a catalog color or material are taken off one by
 * one (at most three) and the rest must match a garment exactly. Color and material are kept as the words given.
 */
export function readGarmentName(text, catalog, { color = '', material = '' } = {}) {
    const whole = matchGarment(text, catalog);
    if (whole) return { garment: whole, color: String(color ?? '').trim(), material: String(material ?? '').trim() };
    const words = String(text ?? '').trim().split(/\s+/).filter(w => !ARTICLES.has(w.toLowerCase().replace(/[^a-z]/g, '')));
    // An explicit colour or material wins; a leading catalog word in the name is peeled once each, and used only when none was given
    // ("black cloak" with color "black" is a black cloak, not an unknown garment).
    const c0 = String(color ?? '').trim(), m0 = String(material ?? '').trim();
    let c = c0, m = m0, peeledColor = false, peeledMaterial = false;
    for (let i = 0; i < Math.min(3, words.length - 1); i++) {
        const w = words[i];
        if (!peeledColor && colorOf(w, catalog)) { peeledColor = true; if (!c0) c = w.toLowerCase(); }
        else if (!peeledMaterial && materialOf(w, catalog)) { peeledMaterial = true; if (!m0) m = w.toLowerCase(); }
        else return null;
        const g = matchGarment(words.slice(i + 1).join(' '), catalog);
        if (g) return { garment: g, color: c, material: m };
    }
    return null;
}

// ------------------------------------------------------------------ the zone-word table (data: plugin/catalog/zone_words.json, per world extendable)
const tableCache = new WeakMap();
/** The table's phrases as token lists, longest first. */
function tableOf(words) {
    if (!isObj(words)) return [];
    const hit = tableCache.get(words);
    if (hit) return hit;
    const rows = Object.entries(words).map(([k, zs]) => ({ toks: normTokens(k, { keepArticles: true }), zones: strs(zs) })).filter(r => r.toks.length && r.zones.length).sort((a, b) => b.toks.length - a.toks.length);
    tableCache.set(words, rows);
    return rows;
}
/**
 * Plain words to zones through the table ("torn open at her left forearm" -> ["forearm_l"]). Each table phrase is matched as
 * whole words, longest first. A side word ("left" / "right", maybe after "her") picks that side of a sided zone; with none,
 * both sides. Returns {zones, unmapped: true when nothing matched}.
 */
export function zonesFor(text, words) {
    const toks = normTokens(text, { keepArticles: true });
    const rows = tableOf(words);
    const out = [];
    for (let i = 0; i < toks.length;) {
        const row = rows.find(r => r.toks.every((t, j) => toks[i + j] === t));
        if (!row) { i++; continue; }
        let side = '';
        for (const back of [1, 2]) { const w = toks[i - back]; if (w === 'left' || w === 'right') { side = w === 'left' ? 'l' : 'r'; break; } if (!['her', 'his', 'their', 'the', 'its'].includes(w)) break; }
        const sided = side ? row.zones.filter(z => !/_[lr]$/.test(z) || z.endsWith(`_${side}`)) : row.zones;
        for (const z of sided.length ? sided : row.zones) if (!out.includes(z)) out.push(z);
        i += row.toks.length;
    }
    return { zones: out, unmapped: !out.length };
}

// ------------------------------------------------------------------ catalog checks (the frozen entry schema)
const zoneProblems = (an, list, label) => {
    if (list === undefined) return [];
    if (!Array.isArray(list) || list.some(z => typeof z !== 'string')) return [`${label} must be a list of body zones`];
    if (!an) return [];
    const bad = list.filter(z => !an.byId.has(z));
    return bad.length ? [`${label} has ${bad.length > 1 ? 'unknown zones' : 'an unknown zone'} ${bad.map(z => `"${z}"`).join(', ')} (plain zones only; groups are not allowed)`] : [];
};
/** The problems with one garment entry (empty when fine). `anatomy` is the anatomy file's data (zones are checked when given). */
export function checkGarment(id, g, anatomy = null, { inline = false } = {}) {
    const p = [];
    const an = anatomy ? anatomyFor(anatomy, 'human') : null;
    const at = `garment "${id}"`;
    if (!isObj(g)) return [`${at} must be an object`];
    if (!inline) {
        if (!/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/.test(id)) p.push(`${at}: the id must be lowercase words joined by _`);
        for (const k of Object.keys(g)) if (!GARMENT_KEYS.includes(k)) p.push(`${at}: unknown key "${k}"`);
        if (typeof g.name !== 'string' || !g.name.trim()) p.push(`${at}: "name" is required`);
        if (g.aliases !== undefined && (!Array.isArray(g.aliases) || g.aliases.some(a => typeof a !== 'string' || !a.trim()))) p.push(`${at}: "aliases" must be a list of names`);
    }
    const hasL = g.layers !== undefined, hasO = g.occupies !== undefined;
    if (hasL === hasO) p.push(`${at}: give exactly one of "layers" (alternatives) or "occupies" (held at once)`);
    for (const k of ['layers', 'occupies']) if (g[k] !== undefined && (!Array.isArray(g[k]) || !g[k].length || g[k].some(l => !LAYERS.includes(l)))) p.push(`${at}: "${k}" must be a list of layers (${LAYERS.join(', ')})`);
    if (inline && !Array.isArray(g.covers)) p.push(`${at}: an inline garment needs "covers"`);
    p.push(...zoneProblems(an, g.covers, `${at}: "covers"`), ...zoneProblems(an, g.at, `${at}: "at"`));
    if (g.toggles !== undefined) {
        if (!isObj(g.toggles)) p.push(`${at}: "toggles" must map a toggle name to its zones`);
        else for (const [t, zs] of Object.entries(g.toggles)) p.push(...zoneProblems(an, zs, `${at}: toggle "${t}"`));
    }
    if (g.strict !== undefined && typeof g.strict !== 'boolean') p.push(`${at}: "strict" must be true or false`);
    if (g.tightness !== undefined && !TIGHTNESS.includes(g.tightness)) p.push(`${at}: "tightness" must be one of ${TIGHTNESS.join(', ')}`);
    if (g.transparency !== undefined && !TRANSPARENCY.includes(g.transparency)) p.push(`${at}: "transparency" must be one of ${TRANSPARENCY.join(', ')}`);
    if (g.bulk !== undefined && !Number.isInteger(g.bulk)) p.push(`${at}: "bulk" must be a whole number of size steps`);
    if (g.height_add !== undefined && typeof g.height_add !== 'number') p.push(`${at}: "height_add" must be inches`);
    for (const k of ['about', 'figure', 'gait', 'where']) if (g[k] !== undefined && typeof g[k] !== 'string') p.push(`${at}: "${k}" must be text`);
    if (g.tags !== undefined && (!Array.isArray(g.tags) || g.tags.some(t => typeof t !== 'string'))) p.push(`${at}: "tags" must be a list of words`);
    return p;
}
/** The problems with one material or color entry. */
export function checkEntry(kind, id, e) {
    const keys = kind === 'material' ? MATERIAL_KEYS : COLOR_KEYS;
    if (!isObj(e)) return [`${kind} "${id}" must be an object`];
    const p = [];
    for (const k of Object.keys(e)) if (!keys.includes(k)) p.push(`${kind} "${id}": unknown key "${k}"`);
    if (e.transparency !== undefined && !TRANSPARENCY.includes(e.transparency)) p.push(`${kind} "${id}": "transparency" must be one of ${TRANSPARENCY.join(', ')}`);
    for (const k of ['name', 'about']) if (e[k] !== undefined && typeof e[k] !== 'string') p.push(`${kind} "${id}": "${k}" must be text`);
    return p;
}
/** Every problem in a merged catalog, plus names or aliases two garments share (the batch validator's collision check). */
export function checkCatalog(catalog, anatomy = null) {
    const p = [];
    for (const [id, g] of Object.entries(catalog?.garments ?? {})) p.push(...checkGarment(id, g, anatomy));
    for (const [id, e] of Object.entries(catalog?.materials ?? {})) p.push(...checkEntry('material', id, e));
    for (const [id, e] of Object.entries(catalog?.colors ?? {})) p.push(...checkEntry('color', id, e));
    const seen = new Map();
    for (const [id, g] of Object.entries(catalog?.garments ?? {})) {
        for (const f of new Set([id, g?.name, ...strs(g?.aliases)].map(normName).filter(Boolean))) {
            if (seen.has(f) && seen.get(f) !== id) p.push(`garments "${seen.get(f)}" and "${id}" both answer to "${f}"`);
            else seen.set(f, id);
        }
    }
    return p;
}

// ------------------------------------------------------------------ resolving and laying out what someone wears
const nameOfId = id => String(id ?? '').replace(/_/g, ' ');
/**
 * One worn item resolved against the catalog: {id, order, raw, known, inline, garmentId, name, color, material, covers (Set),
 * allowed, occupies, strict, toggles, at, transparency, tightness, accessory, mods, note, where, on, above}. An item whose
 * garment is not in the catalog (or a plain {text} item) is `known: false`: it covers nothing and is always shown by name.
 */
export function resolveItem(raw, order, catalog, an) {
    const valid = list => strs(list).filter(z => !an || an.byId.has(z));
    const gid = typeof raw?.garment === 'string' ? raw.garment : null;
    const g = gid && isObj(catalog?.garments?.[gid]) ? catalog.garments[gid] : null;
    const inline = !gid && Array.isArray(raw?.covers) && (Array.isArray(raw?.layers) || Array.isArray(raw?.occupies));
    const def = g ?? (inline ? raw : null);
    const toggles = isObj(def?.toggles) ? def.toggles : {};
    const toggled = strs(raw?.toggled).filter(t => Object.prototype.hasOwnProperty.call(toggles, t));
    const covers = new Set(valid(def?.covers));
    const baseCount = covers.size;
    for (const t of toggled) for (const z of valid(toggles[t])) covers.add(z);
    for (const z of valid(raw?.cover)) if (def) covers.add(z);
    for (const z of valid(raw?.bare)) covers.delete(z);
    const material0 = String(raw?.material ?? '').trim(), color0 = String(raw?.color ?? '').trim();
    const mat = material0 ? materialOf(material0, catalog) : null;
    // Shown by the catalog's own name when the word is a catalog entry ("star_cloth" -> "star cloth"), else as written.
    const material = mat ? String(mat.name ?? nameOfId(mat.id)) : material0;
    const colEntry = color0 ? colorOf(color0, catalog) : null;
    const color = colEntry ? String(colEntry.name ?? nameOfId(colEntry.id)) : color0;
    const transparency = TRANSPARENCY.includes(raw?.transparency) ? raw.transparency : (lessOpaque(def?.transparency, mat?.transparency) ?? 'opaque');
    const tightness = TIGHTNESS.includes(raw?.tightness) ? raw.tightness : TIGHTNESS.includes(def?.tightness) ? def.tightness : 'loose';
    const name = g ? (String(g.name ?? '').trim() || nameOfId(gid)) : String(raw?.text ?? nameOfId(gid) ?? '').trim();
    return {
        id: String(raw?.id ?? gid ?? `item${order}`), order, raw, known: !!def, inline, garmentId: g ? gid : null, name, color, material,
        covers, baseCount, toggled, allowed: def && Array.isArray(def.layers) ? def.layers.filter(l => LAYERS.includes(l)) : null,
        occupies: def && Array.isArray(def.occupies) ? def.occupies.filter(l => LAYERS.includes(l)) : null,
        strict: def?.strict === true, at: valid(def?.at ?? raw?.at), transparency, tightness,
        accessory: !!def && baseCount === 0 && !toggled.length,
        mods: strs(raw?.mods), note: String(raw?.note ?? '').trim(), where: String(raw?.where ?? def?.where ?? '').trim(),
        on: typeof raw?.on === 'string' ? raw.on : '', above: typeof raw?.above === 'string' ? raw.above : '',
    };
}
const overlap = (a, b) => { for (const z of a) if (b.has(z)) return true; return false; };
const topOf = it => Math.max(-1, ...it.layers.map(l => rank(LAYERS, l)));
/**
 * Lay out a worn list (in its order: file order, then stamp order in play). Each known item gets `layers`: its `occupies`, its
 * written `layer`, or the first of its alternatives free on every zone it covers (else the first listed). Returns
 * {items, byId, clashes: [{a, b, layer, zones, strict}]}: two items holding one layer on one zone (an accessory never clashes).
 */
export function layoutOutfit(worn, { catalog = null, anatomy = null, kind = 'human' } = {}) {
    const an = anatomy ? anatomyFor(anatomy, kind) : null;
    const items = (Array.isArray(worn) ? worn : []).filter(isObj).map((w, i) => resolveItem(w, i, catalog, an));
    const placed = [];
    for (const it of items) {
        it.layers = [];
        if (!it.known) continue;
        if (it.occupies?.length) it.layers = [...it.occupies];
        else if (it.allowed?.length) {
            const written = typeof it.raw?.layer === 'string' && it.allowed.includes(it.raw.layer) ? it.raw.layer : '';
            const free = l => !placed.some(p => p.layers.includes(l) && overlap(p.covers, it.covers));
            it.layers = [written || it.allowed.find(free) || it.allowed[0]];
            it.autoPicked = !written;
        }
        placed.push(it);
    }
    const clashes = [];
    for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) {
        const a = placed[i], b = placed[j];
        const layer = a.layers.find(l => b.layers.includes(l));
        if (!layer) continue;
        const zones = [...a.covers].filter(z => b.covers.has(z));
        if (zones.length) clashes.push({ a: a.id, b: b.id, layer, zones, strict: a.strict || b.strict });
    }
    return { items, byId: new Map(items.map(it => [it.id, it])), clashes, an };
}
/** The items covering `zone`, outermost first: layer (drape -> skin), then more coverage on top, newer on top; `above` overrides. */
export function stackAt(layout, zone) {
    const list = layout.items.filter(it => it.known && it.covers.has(zone));
    list.sort((a, b) => topOf(b) - topOf(a) || b.covers.size - a.covers.size || b.order - a.order);
    for (const it of [...list]) {
        if (!it.above) continue;
        const at = list.indexOf(it), under = list.findIndex(x => x.id === it.above);
        if (under < 0 || at < under || topOf(list[under]) !== topOf(it)) continue;
        list.splice(at, 1);
        list.splice(under, 0, it);
    }
    return list;
}
/**
 * The transparency walk at one zone (§7.4): [{item, mode, by}] for each item seen, outermost first, and what reaches the skin.
 * mode: 'full'; 'hint' (under something translucent); 'colour' / 'outline' (under an obscuring translucent / sheer item).
 * opaque stops the walk. skin: {mode: 'full' | 'hint' | 'none', by (the translucent item), sheer (the sheer item above)}.
 * Under an obscuring item marks and skin detail never show, whatever its transparency.
 */
export function walkZone(stack) {
    const seen = [];
    let hintBy = null, sheerBy = null, obsc = null, obscBy = null;
    for (const it of stack) {
        const mode = obsc ? (obsc === 'translucent' ? 'colour' : 'outline') : hintBy ? 'hint' : 'full';
        seen.push({ item: it, mode, by: obsc ? obscBy : hintBy || sheerBy });
        if (it.transparency === 'opaque') return { seen, skin: { mode: 'none' } };
        if (it.tightness === 'obscuring') { if (obsc !== 'translucent') obsc = it.transparency === 'translucent' ? 'translucent' : 'sheer'; obscBy = obscBy || it; }
        else if (it.transparency === 'translucent') hintBy = hintBy || it;
        else sheerBy = sheerBy || it;
    }
    if (obsc) return { seen, skin: { mode: 'none' } };
    return { seen, skin: hintBy ? { mode: 'hint', by: hintBy } : { mode: 'full', sheer: sheerBy } };
}

const DEFAULT_FEATURE_AT = { hair: ['scalp'], eyes: ['eye_l', 'eye_r'], eye: ['eye_l', 'eye_r'], nose: ['nose'], face: ['forehead', 'eye_l', 'eye_r', 'nose', 'lower_face'], hands: ['hand_l', 'hand_r', 'finger_l', 'finger_r'] };
const TORSO_LEGS = ['torso_front', 'back', 'pelvis', 'legs'];
const T1_AREAS = [['torso_front', 'back'], ['pelvis', 'legs'], ['head', 'neck']];
const MODE_RANK = { full: 3, hint: 2, outline: 1, colour: 0 };

/** The zones a feature reads from: its own `at` (a zone, or words through the table), the default for its key, or words in its key. */
function featureZones(key, v, words, an) {
    const at = isObj(v) && typeof v.at === 'string' ? v.at.trim() : Array.isArray(v?.at) ? v.at : '';
    if (Array.isArray(at)) return strs(at).filter(z => an?.byId.has(z));
    if (at) return an?.byId.has(at) ? [at] : zonesFor(at, words).zones;
    if (key === 'skin') return null; // anywhere visible
    if (DEFAULT_FEATURE_AT[key]) return DEFAULT_FEATURE_AT[key];
    return zonesFor(String(key).replace(/_/g, ' '), words).zones;
}

/**
 * What anyone looking at the person can see (§7.4), from {appearance, worn, carried, npcKind}: {layout, zones: Map zone ->
 * walk, items: [{item, visible, mode, by, shownZones, showingAt}], carried: [{item, visible, detached}], marks: [{id, text,
 * hint, mode, zones, by}], features: {key: {visible, mode, by}}, t1: [item…], clashes, strict}. Not per viewer.
 */
export function outfitView(person, { catalog = null, anatomy = null } = {}) {
    const kind = person?.npcKind || person?.kind || 'human';
    const layout = layoutOutfit(person?.worn, { catalog, anatomy, kind });
    const an = layout.an;
    const words = catalog?.words ?? null;
    const zoneIds = an ? an.ids : [...new Set(layout.items.flatMap(it => [...it.covers]))];
    const zones = new Map(zoneIds.map(z => [z, walkZone(stackAt(layout, z))]));
    const items = layout.items.map(it => {
        if (!it.known) return { item: it, visible: true, mode: 'full', by: null, shownZones: [], showingAt: [] };
        if (it.accessory) {
            const higherOpaque = z => stackAt(layout, z).some(x => topOf(x) > topOf(it) && x.transparency === 'opaque');
            const visible = !it.at.length || it.at.some(z => !higherOpaque(z));
            return { item: it, visible, mode: 'full', by: null, shownZones: [], showingAt: [] };
        }
        const shown = [];
        let best = null;
        for (const z of it.covers) {
            const e = zones.get(z)?.seen.find(s => s.item === it);
            if (!e) continue;
            shown.push(z);
            if (!best || MODE_RANK[e.mode] > MODE_RANK[best.mode]) best = e;
        }
        const partial = shown.length > 0 && shown.length * 2 < it.covers.size;
        return { item: it, visible: shown.length > 0, mode: best?.mode ?? 'none', by: best?.by ?? null, shownZones: shown, showingAt: partial ? shown : [] };
    });
    const vis = new Map(items.map(v => [v.item.id, v]));
    // Attached items follow their host (keys on the belt); a host that is gone leaves them plain carried.
    const linked = it => { const host = it.on ? vis.get(it.on) : null; return it.on ? (host ? { visible: host.visible, detached: false } : { visible: true, detached: true }) : null; };
    for (const v of items) { const l = linked(v.item); if (l) { v.visible = l.visible && v.visible; v.detached = l.detached; } }
    const carried = (Array.isArray(person?.carried) ? person.carried : []).filter(isObj).map((c, i) => {
        const it = { id: String(c.id ?? `carried${i}`), raw: c, name: String(c.text ?? nameOfId(c.garment) ?? '').trim(), on: typeof c.on === 'string' ? c.on : '' };
        const l = linked(it);
        return { item: it, visible: c.hidden !== true && (l ? l.visible : true), detached: l?.detached ?? false };
    });
    const skinAt = z => zones.get(z)?.skin ?? { mode: 'full' };
    const bestSkin = zs => { let best = null; for (const z of zs) { const s = skinAt(z); if (s.mode === 'none') continue; if (!best || (best.skin.mode === 'hint' && s.mode === 'full')) best = { zone: z, skin: s }; } return best; };
    const opaqueOnTorsoOrLegs = an ? an.regions.filter(r => TORSO_LEGS.includes(r.id)).flatMap(r => r.zones.map(z => z.id)).some(z => layout.items.some(it => it.known && it.covers.has(z) && it.transparency === 'opaque')) : false;
    const marks = (person?.appearance?.marks ?? []).filter(isObj).map(m => {
        let zs = strs(m.at).filter(z => !an || an.byId.has(z));
        if (!zs.length && m.where) zs = zonesFor(m.where, words).zones;
        if (!zs.length) return { id: m.id, text: m.text, hint: m.hint, mode: opaqueOnTorsoOrLegs ? 'none' : 'full', zones: [], by: null, unplaced: true };
        const b = bestSkin(zs);
        return { id: m.id, text: m.text, hint: m.hint, mode: b ? b.skin.mode : 'none', zones: zs, hintZones: b?.skin.mode === 'hint' ? zs.filter(z => skinAt(z).mode === 'hint') : [], by: b?.skin.by ?? b?.skin.sheer ?? null };
    });
    const features = {};
    for (const [k, v] of Object.entries(person?.appearance?.features ?? {})) {
        const zs = featureZones(k, v, words, an);
        if (zs === null || !zs.length || !an) { features[k] = { visible: true, mode: 'full', by: null, zones: [] }; continue; }
        const b = bestSkin(zs);
        features[k] = { visible: !!b, mode: b ? b.skin.mode : 'none', by: b?.skin.by ?? b?.skin.sheer ?? null, zones: zs };
    }
    // T1 (§7.5): the outermost item at each of the torso, legs and head areas, by name with colour; at most three.
    const t1 = [];
    if (an) {
        for (const regions of T1_AREAS) {
            const zs = an.regions.filter(r => regions.includes(r.id)).flatMap(r => r.zones.map(z => z.id));
            const tops = new Map();
            for (const z of zs) { const top = zones.get(z)?.seen[0]; if (top && top.mode === 'full') tops.set(top.item, (tops.get(top.item) ?? 0) + 1); }
            for (const [it] of [...tops].sort((a, b) => b[1] - a[1]).slice(0, 2)) if (!t1.includes(it)) t1.push(it);
        }
        t1.sort((a, b) => b.covers.size - a.covers.size || a.order - b.order);
    }
    const clashes = layout.clashes;
    return { layout, zones, items, carried, marks, features, t1: t1.slice(0, 3), clashes, strict: clashes.filter(c => c.strict) };
}

// ------------------------------------------------------------------ rendering (prompt pieces through `say`)
/** The words of a body area, from the table's `parts` (zone -> word): never a zone id. Deduped, in zone order. */
export function partWords(zones, catalog) {
    const parts = isObj(catalog?.parts) ? catalog.parts : {};
    const out = [];
    for (const z of zones ?? []) { const w = String(parts[z] ?? '').trim(); if (w && !out.includes(w)) out.push(w); }
    return out;
}
const joinAnd = list => (list.length <= 1 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`);
// A plural garment name ("boots", "trousers") takes no article; "dress" (-ss) and "-us" words are singular.
const article = words => (/[^su]s$/i.test(words.split(' ').at(-1) ?? '') ? words : `${/^[aeiou]/i.test(words) ? 'an' : 'a'} ${words}`);
/** An item's words: color, material (T2 only) and name ("black wool peasant dress"). */
export const itemWords = (it, { material = true } = {}) => [it.color, material ? it.material : '', it.name].filter(Boolean).join(' ');
/** The word an over-item is called by in "through the …" / "under sheer …": its material, else its name. */
const overWord = it => (it?.material || it?.name || '').toLowerCase();
const partsPhrase = (zones, catalog, say) => joinAnd(partWords(zones, catalog).slice(0, 2).map(part => say('npc.outfit_part', { body_part: part })));

/** T1's clothing phrase ("in a black peasant dress and a brown apron"); '' when nothing shows. */
export function clothingPhrase(view, say) {
    const list = (view?.t1 ?? []).map(it => article(itemWords(it, { material: false })));
    return list.length ? say('npc.outfit_brief', { clothes: joinAnd(list) }) : '';
}
/**
 * T2's worn items as the "Wearing:" text: every visible item, outermost first, with its note, its modifiers ("(now torn open)"),
 * "showing at …", "through the lace" / "under sheer gauze", or only a colour or an outline under an obscuring item; then the
 * visible carried items. Hidden items are not sent at all.
 */
export function wearingText(view, { catalog = null, say }) {
    const out = [];
    const items = (view?.items ?? []).filter(v => v.visible).sort((a, b) => (b.item.layers?.length ? topOf(b.item) : -1) - (a.item.layers?.length ? topOf(a.item) : -1) || b.item.covers.size - a.item.covers.size || a.item.order - b.item.order);
    for (const v of items) {
        const it = v.item;
        if (v.mode === 'colour') { if (it.color) out.push(say('npc.outfit_colour_hint', { color: it.color, over: overWord(v.by) })); continue; }
        if (v.mode === 'outline') { out.push(say('npc.outfit_outline', { item: article(itemWords(it, { material: false })), over: overWord(v.by) })); continue; }
        let t = itemWords(it);
        if (it.note) t += `, ${it.note}`;
        if (it.where && it.accessory) t += ` ${it.where}`;
        const now = [...it.mods, ...it.toggled.map(tg => say('npc.outfit_toggled', { toggle: tg.replace(/_/g, ' ') }))];
        if (now.length) t += ` ${say('npc.outfit_now', { mods: now.join(', ') })}`;
        if (v.showingAt.length) t += `, ${say('npc.outfit_showing_at', { parts: partsPhrase(v.showingAt, catalog, say) })}`;
        if (v.mode === 'hint' && v.by) t += `, ${say('npc.outfit_through', { item: overWord(v.by) })}`;
        else if (v.by && v.by.transparency === 'sheer' && v.by !== it) t += `, ${say('npc.outfit_under_sheer', { item: overWord(v.by) })}`;
        out.push(t.trim());
    }
    // A carried item whose host is gone (keys on a belt taken off) loses its "hanging from her belt".
    for (const c of view?.carried ?? []) if (c.visible && c.item.name) out.push(c.item.raw?.where && !c.detached ? `${c.item.name} ${c.item.raw.where}` : c.item.name);
    return out.join('; ');
}
/** T2's visible marks: full text, or a hint plus the area through something translucent; `lookZones`: the full text there. */
export function marksText(view, { catalog = null, say, lookZones = [] }) {
    const look = new Set(lookZones ?? []);
    const out = [];
    for (const m of view?.marks ?? []) {
        if (m.mode === 'none' || !m.text) continue;
        const looked = m.zones.some(z => look.has(z));
        if (m.mode === 'hint' && !looked) {
            out.push(say('npc.outfit_mark_hint_at', { mark_hint: m.hint || say('npc.outfit_mark_hint'), parts: partsPhrase(m.hintZones.length ? m.hintZones : m.zones, catalog, say), through: say('npc.outfit_through', { item: overWord(m.by) }) }));
        } else out.push(m.mode === 'hint' ? `${m.text}, ${say('npc.outfit_through', { item: overWord(m.by) })}` : m.text);
    }
    return out.join('; ');
}
/** The glossary line's entries for the visible items of everyone listed: "Star cloth: …" once each, for entries with an `about`. */
export function glossaryEntries(views, catalog) {
    const out = new Map();
    const add = (label, about) => { const a = String(about ?? '').trim(); const l = String(label ?? '').trim(); if (a && l && !out.has(l.toLowerCase())) out.set(l.toLowerCase(), `${l[0].toUpperCase()}${l.slice(1)}: ${a}`); };
    for (const view of views ?? []) for (const v of view?.items ?? []) {
        if (!v.visible) continue;
        const it = v.item;
        if (it.garmentId) add(it.name, catalog?.garments?.[it.garmentId]?.about);
        if (it.material) add(it.material, materialOf(it.material, catalog)?.about);
        if (it.color) add(it.color, colorOf(it.color, catalog)?.about);
    }
    return [...out.values()];
}
/** The zones a player's look names ("[look] at her left forearm"), through the word table. */
export const lookZones = (said, catalog) => zonesFor(said, catalog?.words).zones;

/** A worn item as the Cast pane and the change cards write it: "black wool peasant dress (sleeves rolled) (now torn open; bare: …)". */
export function itemLabel(x) {
    if (!isObj(x)) return '';
    const state = [];
    if (strs(x.mods).length) state.push(`now ${strs(x.mods).join(', ')}`);
    if (strs(x.bare).length) state.push(`bare: ${strs(x.bare).join(', ')}`);
    if (strs(x.toggled).length) state.push(`${strs(x.toggled).join(', ')} up`);
    if (x.transparency) state.push(x.transparency);
    if (x.tightness) state.push(x.tightness.replace(/_/g, '-'));
    return [x.color, x.material, x.garment ? nameOfId(x.garment) : x.text].filter(Boolean).join(' ') + (x.note ? ` (${x.note})` : '') + (x.where ? ` ${x.where}` : '') + (state.length ? ` [${state.join('; ')}]` : '');
}
