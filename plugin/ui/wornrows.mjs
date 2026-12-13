// The Cast editor's worn-item rows and the paper-doll stack view (LD-7 M3a): pure helpers over the form's `worn` rows
// (castdata.mjs formFromRecord: {garment, text, color, material, note, where, rest: {id, layer, bare, toggled, transparency,
// tightness, above, …}, order}) and the world's catalog (GET /cast `catalog`, the packs world.json names; nothing here names a
// pack). The layout, the stacking and the transparency walk are plugin/shared/outfit.mjs, the same code the narrator uses.
// Clothes are on or off: nothing here has a duration.
import { ITEM_KEYS, LAYERS, TRANSPARENCY, TIGHTNESS, layoutOutfit, outfitView, stackAt } from '../shared/outfit.mjs';
import { anatomyFor, labelOf, normalizeZones } from '../shared/zones.mjs';
import { itemFromRow } from './castdata.mjs';

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const s = v => (typeof v === 'string' ? v.trim() : '');
const nameOfId = id => String(id ?? '').replace(/_/g, ' ');
export const LAYER_LABEL = { skin: 'Skin', inner: 'Inner', middle: 'Middle', outer: 'Outer', drape: 'Drape' };
export { LAYERS, TRANSPARENCY, TIGHTNESS };

/** A catalog entry's shown name: its `name`, else the id in words. */
const entryName = (id, e) => s(e?.name) || nameOfId(id);
/** The world's garments for the picker, by name: [{id, name, aliases, layers, occupies, strict, toggles, covers}]. */
export function garmentOptions(catalog) {
    const g = isObj(catalog?.garments) ? catalog.garments : {};
    return Object.entries(g).filter(([, e]) => isObj(e)).map(([id, e]) => ({
        id, name: entryName(id, e), aliases: Array.isArray(e.aliases) ? e.aliases.map(String) : [],
        layers: Array.isArray(e.layers) ? e.layers.filter(l => LAYERS.includes(l)) : null,
        occupies: Array.isArray(e.occupies) ? e.occupies.filter(l => LAYERS.includes(l)) : null,
        strict: e.strict === true, toggles: isObj(e.toggles) ? Object.keys(e.toggles) : [], covers: Array.isArray(e.covers) ? [...e.covers] : [],
    })).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}
/** The picker's search: a garment whose name, alias or id contains every typed word (a list filter, not the tracker's exact match). */
export function searchGarments(catalog, query) {
    const words = String(query ?? '').toLowerCase().replace(/_/g, ' ').split(/\s+/).filter(Boolean);
    const all = garmentOptions(catalog);
    if (!words.length) return all;
    return all.filter(o => { const hay = [o.name, o.id.replace(/_/g, ' '), ...o.aliases].join(' | ').toLowerCase(); return words.every(w => hay.includes(w)); });
}
/** Suggestions for the colour and material boxes: the catalog's names. */
export const colorWords = catalog => Object.entries(isObj(catalog?.colors) ? catalog.colors : {}).map(([id, e]) => entryName(id, e)).sort();
export const materialWords = catalog => Object.entries(isObj(catalog?.materials) ? catalog.materials : {}).map(([id, e]) => entryName(id, e)).sort();

/** The catalog garment a row names, or null (a plain text item, an inline garment, or an id this world's packs lack). */
export const garmentOf = (row, catalog) => { const id = s(row?.garment); return id && isObj(catalog?.garments?.[id]) ? catalog.garments[id] : null; };
/** What the row's garment is: 'catalog', 'unknown' (an id the packs lack: kept as written), 'inline' (covers in the row) or 'text'. */
export function rowKind(row, catalog) {
    if (garmentOf(row, catalog)) return 'catalog';
    if (s(row?.garment)) return 'unknown';
    if (Array.isArray(row?.rest?.covers)) return 'inline';
    return 'text';
}
/** Set (or clear, with an empty value) one of the row's extra keys; an empty list or blank text is removed, never written. */
export function setRest(row, key, value) {
    row.rest ??= {};
    const empty = value === undefined || value === null || value === '' || (Array.isArray(value) && !value.length);
    if (empty) delete row.rest[key]; else row.rest[key] = value;
    return row;
}
/** The zones a garment can leave bare: what it covers plus its toggles' zones (a hood), in body order. */
export function coverableZones(row, catalog, anatomy, kind = 'human') {
    const g = garmentOf(row, catalog) ?? (rowKind(row, catalog) === 'inline' ? row.rest : null);
    if (!g) return [];
    const an = anatomy ? anatomyFor(anatomy, kind) : null;
    const zs = [...(Array.isArray(g.covers) ? g.covers : []), ...Object.values(isObj(g.toggles) ? g.toggles : {}).flat()].filter(z => typeof z === 'string');
    return an ? normalizeZones(an, zs).filter(z => an.byId.has(z)) : [...new Set(zs)];
}
/**
 * The layer choice for a row: {fixed: [layers] | null, options: [layers], value}. A garment with `occupies` (armour) or a
 * single allowed layer is fixed; otherwise the select offers its `layers`, and '' is "pick for me" (auto). Unknown and text
 * items have no layer.
 */
export function layerChoice(row, catalog) {
    const g = garmentOf(row, catalog) ?? (rowKind(row, catalog) === 'inline' ? row.rest : null);
    if (!g) return { fixed: null, options: [], value: '' };
    if (Array.isArray(g.occupies) && g.occupies.length) return { fixed: g.occupies.filter(l => LAYERS.includes(l)), options: [], value: '' };
    const options = (Array.isArray(g.layers) ? g.layers : []).filter(l => LAYERS.includes(l));
    if (options.length <= 1) return { fixed: options, options: [], value: '' };
    const v = s(row.rest?.layer);
    return { fixed: null, options, value: options.includes(v) ? v : '' };
}
/** Pick a layer for the row: only one its garment allows; '' (or a fixed garment) writes nothing (auto). */
export function setRowLayer(row, layer, catalog) {
    const c = layerChoice(row, catalog);
    return setRest(row, 'layer', c.options.includes(layer) ? layer : '');
}
/** Turn a garment toggle (hood) on or off: `toggled` lists the ones that are on; only the garment's own toggles are kept. */
export function setRowToggle(row, name, on, catalog) {
    const g = garmentOf(row, catalog);
    const own = isObj(g?.toggles) ? Object.keys(g.toggles) : [];
    const now = (Array.isArray(row.rest?.toggled) ? row.rest.toggled : []).filter(t => own.includes(t) && t !== name);
    if (on && own.includes(name)) now.push(name);
    return setRest(row, 'toggled', own.filter(t => now.includes(t)));
}
/** The `bare` zones: plain zone ids the garment covers (or a toggle adds), in body order. Anything else is dropped. */
export function setRowBare(row, zones, catalog, anatomy, kind = 'human') {
    const ok = new Set(coverableZones(row, catalog, anatomy, kind));
    const an = anatomy ? anatomyFor(anatomy, kind) : null;
    const list = (Array.isArray(zones) ? zones : []).filter(z => typeof z === 'string' && ok.has(z));
    return setRest(row, 'bare', an ? normalizeZones(an, list) : [...new Set(list)]);
}
/**
 * Pick a catalog garment for the row. The row keeps its colour, material and note; a written layer the new garment cannot
 * take, toggles it does not have and bare zones it does not cover are dropped. A plain text name is cleared (the garment names it).
 */
export function setRowGarment(row, id, catalog, anatomy, kind = 'human') {
    const g = isObj(catalog?.garments?.[id]) ? catalog.garments[id] : null;
    if (!g) return row;
    row.garment = id;
    row.text = '';
    if (!(Array.isArray(g.layers) && g.layers.includes(row.rest?.layer))) setRest(row, 'layer', '');
    setRowToggle(row, '\u0000', false, catalog);
    setRowBare(row, row.rest?.bare ?? [], catalog, anatomy, kind);
    return row;
}

/** The form's rows as worn items, one per row (a blank row is an empty object), so layout order and row index agree. */
export const rowItems = rows => (rows ?? []).map(r => itemFromRow(r) ?? {});
/** The layout of the form's rows (plugin/shared/outfit.mjs layoutOutfit), row index = item order. */
export const rowLayout = (rows, { catalog = null, anatomy = null, kind = 'human' } = {}) => layoutOutfit(rowItems(rows), { catalog, anatomy, kind });
const topOf = it => Math.max(-1, ...(it.layers ?? []).map(l => LAYERS.indexOf(l)));
/**
 * The rows grouped by layer, outermost layer first: [{layer, label, also: [other layers held], rows: [index…] top first}], then
 * {layer: '', rows} for items with no layer (text, unknown). Inside a layer: more coverage on top, newer on top, `above` wins,
 * the same order as plugin/shared/outfit.mjs stackAt.
 */
export function layerGroups(rows, ctx = {}) {
    const layout = rowLayout(rows, ctx);
    const out = [];
    for (const layer of [...LAYERS].reverse()) {
        const list = layout.items.filter(it => it.known && it.layers.length && LAYERS[topOf(it)] === layer && isObj(rows[it.order]));
        if (!list.length) continue;
        list.sort((a, b) => b.covers.size - a.covers.size || b.order - a.order);
        for (const it of [...list]) {
            if (!it.above) continue;
            const at = list.indexOf(it), under = list.findIndex(x => x.id === it.above);
            if (under < 0 || at < under) continue;
            list.splice(at, 1);
            list.splice(under, 0, it);
        }
        out.push({ layer, label: LAYER_LABEL[layer], also: [...new Set(list.flatMap(it => it.layers.filter(l => l !== layer)))], rows: list.map(it => it.order) });
    }
    // text items, ids the packs lack and rows still being filled in (no garment yet), in row order
    const other = layout.items.filter(it => !(it.known && it.layers.length)).map(it => it.order);
    if (other.length) out.push({ layer: '', label: 'No layer (text, not in the catalog, or not picked yet)', also: [], rows: other });
    return out;
}
/** The id an item is known by in `above` (its own id, else the garment id, as plugin/shared/outfit.mjs resolveItem). */
const idOf = (row, i) => s(row?.rest?.id) || s(row?.garment) || `item${i}`;
/** Give the row a written id if it has none ("cloak", "cloak-2"), first in its key order, so an `above` can name it. */
export function ensureRowId(rows, i) {
    const row = rows[i];
    if (s(row?.rest?.id)) return row.rest.id;
    const taken = new Set(rows.map((r, j) => (j === i ? '' : idOf(r, j))));
    const base = (s(row.garment) || s(row.text) || 'item').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'item';
    let id = base, n = 2;
    while (taken.has(id)) id = `${base}-${n++}`;
    setRest(row, 'id', id);
    row.order = ['id', ...(row.order ?? ITEM_KEYS).filter(k => k !== 'id')];
    return id;
}
/**
 * Put row `i` directly on top of row `j` (same layer): writes i's `above: <j's id>`, and drops j's `above` if it pointed at i
 * (the old override would fight the new one). Returns false when they are not in one layer group.
 */
export function placeAbove(rows, i, j, ctx = {}) {
    if (i === j) return false;
    const group = layerGroups(rows, ctx).find(g => g.layer && g.rows.includes(i) && g.rows.includes(j));
    if (!group) return false;
    const ji = ensureRowId(rows, j), ii = ensureRowId(rows, i);
    setRest(rows[i], 'above', ji);
    if (s(rows[j].rest?.above) === ii) setRest(rows[j], 'above', '');
    return true;
}
/** Move row `i` one place up (dir -1) or down (dir 1) inside its layer: up sits it above the one over it; down puts the one under it on top. */
export function moveInLayer(rows, i, dir, ctx = {}) {
    const group = layerGroups(rows, ctx).find(g => g.layer && g.rows.includes(i));
    if (!group) return false;
    const at = group.rows.indexOf(i), other = group.rows[at + (dir < 0 ? -1 : 1)];
    if (other === undefined) return false;
    return dir < 0 ? placeAbove(rows, i, other, ctx) : placeAbove(rows, other, i, ctx);
}
/** A drag inside a layer: row `from` dropped on row `to` takes its place (on top of it when it was under, under it when it was over). */
export function dropOn(rows, from, to, ctx = {}) {
    const group = layerGroups(rows, ctx).find(g => g.layer && g.rows.includes(from) && g.rows.includes(to));
    if (!group || from === to) return false;
    return group.rows.indexOf(from) > group.rows.indexOf(to) ? placeAbove(rows, from, to, ctx) : placeAbove(rows, to, from, ctx);
}

/** Per-row notes for the editor: {index: [text…]}: not in the catalog, a layer it cannot take, a clash (strict or not). */
export function rowNotes(rows, ctx = {}) {
    const { catalog = null } = ctx;
    const layout = rowLayout(rows, ctx);
    const notes = {};
    const add = (i, t) => { (notes[i] ??= []).push(t); };
    (rows ?? []).forEach((r, i) => {
        const k = rowKind(r, catalog);
        if (k === 'unknown') add(i, `"${s(r.garment)}" is not in this world's catalog (packs: ${(catalog?.packs ?? []).join(', ') || 'none'}); kept as written`);
        const g = garmentOf(r, catalog);
        const l = s(r.rest?.layer);
        if (g && l && !(Array.isArray(g.layers) && g.layers.includes(l))) add(i, `the ${l} layer is not one it can take`);
    });
    const name = id => layout.byId.get(id)?.name || id;
    for (const c of layout.clashes) {
        const a = layout.byId.get(c.a), b = layout.byId.get(c.b);
        const t = n => (c.strict ? `${LAYER_LABEL[c.layer]} layer shared with the ${n}, and ${(a?.strict ? a : b)?.name ?? ''} allows nothing else there (strict)` : `clashes with the ${n} on the ${c.layer} layer (${c.zones.length} zone${c.zones.length === 1 ? '' : 's'}); the one covering more goes on top`);
        if (a) add(a.order, t(name(c.b)));
        if (b) add(b.order, t(name(c.a)));
    }
    return notes;
}

/** The person the form describes, for outfitView: the appearance and outfit the form would save. */
const personOf = (rows, appearance, kind) => ({ appearance: appearance ?? {}, worn: rowItems(rows), kind: kind || 'human' });
const itemWordsOf = it => [it.color, it.material, it.name].filter(Boolean).join(' ');
/**
 * The outfit as the paper doll shows it, worked out once per draw: {view, states, stack(zone), title(zone)}. `states` paints each
 * zone: 'clash' (two items on one layer there), 'covered' (nothing reaches the skin: opaque or obscuring), 'hint' (skin shows
 * through something translucent) or 'bare' (skin shows: no item, a sheer one, or a `bare` override).
 * stack(zone): {zone, label, state, items: [{row, id, name, layer, layers, transparency, tightness, seen, mode, by}] skin -> drape,
 * bared: [{row, name}], skin: 'full' | 'hint' | 'none', marks: [{id, text, shows}], features: [{key, shows}], clashes: [{a, b,
 * layer, strict}]}. `shows` is 'visible', 'hinted' or 'hidden' at that zone.
 */
export function outfitPicture(rows, { catalog = null, anatomy = null, kind = 'human', appearance = {} } = {}) {
    const view = outfitView(personOf(rows, appearance, kind), { catalog, anatomy });
    const an = view.layout.an;
    const clashZones = new Set(view.layout.clashes.flatMap(c => c.zones));
    const states = {};
    for (const [z, w] of view.zones) states[z] = clashZones.has(z) ? 'clash' : w.skin?.mode === 'none' ? 'covered' : w.skin?.mode === 'hint' ? 'hint' : 'bare';
    const shows = m => (m === 'full' ? 'visible' : m === 'hint' ? 'hinted' : 'hidden');
    const stack = zone => {
        const walk = view.zones.get(zone) ?? { seen: [], skin: { mode: 'full' } };
        const items = [...stackAt(view.layout, zone)].reverse().map(it => {
            const e = walk.seen.find(x => x.item === it);
            return { row: it.order, id: it.id, name: itemWordsOf(it), layer: LAYERS[topOf(it)], layers: [...it.layers], transparency: it.transparency, tightness: it.tightness,
                seen: !!e, mode: e ? e.mode : 'hidden', by: e?.by ? itemWordsOf(e.by) : '' };
        });
        const bared = view.layout.items.filter(it => it.known && Array.isArray(it.raw?.bare) && it.raw.bare.includes(zone)).map(it => ({ row: it.order, name: itemWordsOf(it) }));
        const skin = walk.skin?.mode ?? 'full';
        const marks = view.marks.filter(m => (m.zones ?? []).includes(zone)).map(m => ({ id: m.id ?? '', text: m.text ?? '', shows: shows(skin) }));
        const features = Object.entries(view.features).filter(([, f]) => (f.zones ?? []).includes(zone)).map(([key]) => ({ key, shows: shows(skin) }));
        const clashes = view.layout.clashes.filter(c => c.zones.includes(zone)).map(c => ({ a: view.layout.byId.get(c.a)?.name ?? c.a, b: view.layout.byId.get(c.b)?.name ?? c.b, layer: c.layer, strict: c.strict }));
        return { zone, label: an ? labelOf(an, zone) : zone, state: states[zone] ?? 'bare', items, bared, skin, marks, features, clashes };
    };
    const STATE_WORDS = { clash: 'clash', covered: 'covered', hint: 'skin shows through', bare: 'skin shows' };
    const title = zone => {
        const top = stackAt(view.layout, zone)[0];
        return `${an ? labelOf(an, zone) : zone}: ${STATE_WORDS[states[zone]] ?? 'skin shows'}${top ? ` (top: ${itemWordsOf(top)})` : ''}`;
    };
    return { view, states, stack, title };
}
/** One zone's stack (outfitPicture(...).stack(zone)). */
export const zoneStack = (rows, zone, ctx = {}) => outfitPicture(rows, ctx).stack(zone);
/** Every zone's paint state (outfitPicture(...).states). */
export const zoneStates = (rows, ctx = {}) => outfitPicture(rows, ctx).states;
const MODE_WORDS = { full: 'seen', hint: 'hinted through', colour: 'colours only through', outline: 'outline only under' };
/** One line for a stack entry: "Middle · black wool peasant dress (opaque) — seen". */
export function stackLine(e) {
    const how = e.mode === 'hidden' ? 'hidden' : e.mode === 'full' ? 'seen' : `${MODE_WORDS[e.mode]} ${e.by}`;
    const props = [e.transparency, e.tightness !== 'loose' ? e.tightness.replace(/_/g, '-') : ''].filter(Boolean).join(', ');
    return `${LAYER_LABEL[e.layer] ?? e.layer}${e.layers.length > 1 ? ` (+${e.layers.length - 1})` : ''} · ${e.name}${props ? ` (${props})` : ''} — ${how}`;
}

// ---- M3b slice 3: Roll outfit (POST /catalog/roll) into the form's worn rows. Pure; castpanel.mjs does the call.
const ROLL_TEXT = ['garment', 'text', 'color', 'material', 'note', 'where'];
/** A rolled worn list as form rows (the same shape castdata.mjs reads a file's items into; other keys ride in rest). */
export function rolledRows(worn) {
    return (Array.isArray(worn) ? worn : []).filter(x => x && typeof x === 'object').map(x => ({
        ...Object.fromEntries(ROLL_TEXT.map(k => [k, String(x[k] ?? '').trim()])),
        rest: Object.fromEntries(Object.entries(x).filter(([k]) => !ROLL_TEXT.includes(k)).map(([k, v]) => [k, JSON.parse(JSON.stringify(v))])),
        order: Object.keys(x),
    }));
}
/** The roll's request: this person's id (the seed), the reroll count, their kind and the typed tags (space or comma separated). */
export function rollBody({ npc = '', rerolls = 0, kind = '', tags = '' } = {}) {
    const list = String(tags ?? '').split(/[\s,]+/).map(t => t.trim()).filter(Boolean);
    return { ...(String(npc).trim() ? { npc: String(npc).trim() } : {}), rerolls: Math.max(0, Math.floor(Number(rerolls) || 0)), ...(String(kind).trim() ? { kind: String(kind).trim() } : {}), ...(list.length ? { tags: list } : {}) };
}
/** The line under Roll outfit after an answer: what was rolled, from which style and palette, and that nothing is saved yet. */
export function rollLine(res) {
    const n = Array.isArray(res?.worn) ? res.worn.length : 0;
    if (!n) return "The roll found nothing this person can wear in this world's catalog; the worn items are unchanged.";
    const bits = [res.style ? `style ${res.style}` : '', res.palette ? `palette ${res.palette}` : ''].filter(Boolean).join(', ');
    const bare = Array.isArray(res.uncovered) && res.uncovered.length ? ` Still bare where the style wants cover: ${res.uncovered.join(', ')}.` : '';
    return `Rolled ${n} item${n === 1 ? '' : 's'}${bits ? ` (${bits})` : ''}.${bare} Not saved: edit the pieces, Roll again, or Cancel.`;
}
/** A refused or failed roll, in words (the server's problems when it gave any). */
export function rollError(e) {
    const p = e?.detail?.problems;
    return `Roll failed: ${Array.isArray(p) && p.length ? p.join('; ') : (e?.message || 'no answer')}. The worn items are unchanged.`;
}
