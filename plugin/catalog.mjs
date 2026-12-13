// The garment catalog, read from the packs a world names, then the world's own catalog (LD-7 M3a, M3b slice 1). Server only:
// the pure helpers are in shared/outfit.mjs (garments, zones) and shared/outfit-roller.mjs (tags, palettes, styles, roller).
// A world picks its packs in world.json ("catalog_packs": ["core"]); nothing here assumes any pack by name. Each pack is
// plugin/catalog/packs/<pack>/ with garments/<category>.json (one file per category), materials.json, colors.json,
// palettes.json, style_presets.json and presets.json, all plain JSON keyed by id. Later packs override earlier ones by id, and the world's
// own catalog (worlds/<w>/catalog/, the same layout) overrides them all: that is where custom garments are saved
// (saveGarment / deleteGarment, through POST /catalog/save and /catalog/delete). Files are read in sorted order, so the merge
// never depends on the directory listing. The zone-word table is engine data (plugin/catalog/zone_words.json); a world adds
// or overrides words and parts in worlds/<w>/catalog/zone_words.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkCatalog, checkGarment, normName } from './shared/outfit.mjs';
import { checkPalette, checkPreset, checkStyle, checkTags } from './shared/outfit-roller.mjs';
import { ANATOMY } from './anatomy.mjs';
import { checkSilhouette } from './shared/silhouette.mjs';

export const PACKS_DIR = fileURLToPath(new URL('./catalog/packs/', import.meta.url));
/** The silhouette and concealment table (M3d, §7.4b): sizes, height defaults, build words, thresholds and zone weights. */
export const SILHOUETTE_FILE = fileURLToPath(new URL('./catalog/silhouette.json', import.meta.url));
/** Read and check a silhouette table against the anatomy. Throws a message naming the file and the first problems. */
export function loadSilhouette(file = SILHOUETTE_FILE, anatomy = ANATOMY) {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    const bad = checkSilhouette(data, anatomy);
    if (bad.length) throw new Error(file + ': ' + bad.slice(0, 3).join('; '));
    return data;
}
/** The engine's silhouette table, read once (sent with the anatomy: /worlds, /cast and /catalog). */
export const SILHOUETTE = loadSilhouette();
export const ZONE_WORDS_FILE = fileURLToPath(new URL('./catalog/zone_words.json', import.meta.url));
/** The source name of the world's own catalog in data.sources. */
export const WORLD_SOURCE = 'world';
const PACK_ID = /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/;
/** A garment category (its file name): lowercase words joined by _. */
export const CATEGORY_ID = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const readJson = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const TABLES = [['materials', 'materials.json'], ['colors', 'colors.json'], ['palettes', 'palettes.json'], ['styles', 'style_presets.json'], ['presets', 'presets.json']];

/** The pack list a world.json names: "catalog_packs", a list of pack ids. [] when the key is absent. */
export function packsOf(worldJson) {
    const v = worldJson?.catalog_packs;
    return Array.isArray(v) ? v.filter(p => typeof p === 'string' && p.trim()).map(p => p.trim()) : [];
}
/** The world's own catalog folder. */
export const worldCatalogDir = root => path.join(root, 'catalog');
/** Every file of the world's own catalog (for the map version), sorted. */
export function worldCatalogFiles(root) {
    const dir = worldCatalogDir(root), out = [];
    if (!fs.existsSync(dir)) return out;
    for (const f of fs.readdirSync(dir).sort()) if (f.endsWith('.json')) out.push(path.join(dir, f));
    const g = path.join(dir, 'garments');
    if (fs.existsSync(g)) for (const f of fs.readdirSync(g).sort()) if (f.endsWith('.json')) out.push(path.join(g, f));
    return out;
}

/**
 * The world's catalog: {data: {packs, garments, categories, sources, overridden, materials, colors, palettes, styles, presets, words,
 * parts}, problems, warnings}. categories maps a garment id to its category (its file name); sources maps a garment id to the
 * pack or "world" it came from; overridden maps a world garment that replaces a pack garment by id to {pack, garment}: the pack
 * entry it hides (it shows again when the world entry is deleted or renamed). Never throws: a missing pack, a bad file or a bad entry is a problem, and a bad entry is left out.
 */
export function loadCatalog(root, { packsDir = PACKS_DIR, anatomy = ANATOMY, worldJson = null } = {}) {
    const problems = [], warnings = [];
    let wj = worldJson;
    if (!wj) { try { wj = readJson(path.join(root, 'world.json')); } catch { wj = {}; } }
    const packs = packsOf(wj);
    if (wj?.catalog_packs !== undefined && !Array.isArray(wj.catalog_packs)) problems.push('world.json: "catalog_packs" must be a list of pack names');
    const data = { packs: [], garments: {}, categories: {}, sources: {}, overridden: {}, materials: {}, colors: {}, palettes: {}, styles: {}, presets: {}, words: {}, parts: {} };
    const readObj = (file, label) => {
        let obj;
        try { obj = readJson(file); } catch (e) { problems.push(label + ': ' + e.message); return null; }
        if (!isObj(obj)) { problems.push(label + ': must be an object keyed by id'); return null; }
        return obj;
    };
    const loadDir = (dir, source) => {
        const gdir = path.join(dir, 'garments');
        const files = fs.existsSync(gdir) ? fs.readdirSync(gdir).filter(f => f.endsWith('.json')).sort() : [];
        for (const f of files) {
            const cat = f.slice(0, -5);
            if (!CATEGORY_ID.test(cat)) { problems.push(source + '/garments/' + f + ': not a category name'); continue; }
            const obj = readObj(path.join(gdir, f), source + '/garments/' + f);
            if (obj) for (const [id, e] of Object.entries(obj)) {
                if (source === WORLD_SOURCE && data.sources[id] && data.sources[id] !== WORLD_SOURCE) data.overridden[id] = { pack: data.sources[id], garment: data.garments[id] };
                data.garments[id] = e; data.categories[id] = cat; data.sources[id] = source;
            }
        }
        for (const [k, f] of TABLES) if (fs.existsSync(path.join(dir, f))) { const obj = readObj(path.join(dir, f), source + '/' + f); if (obj) Object.assign(data[k], obj); }
    };
    for (const pack of packs) {
        if (!PACK_ID.test(pack)) { problems.push('catalog pack "' + pack + '": not a pack name'); continue; }
        const dir = path.join(packsDir, pack);
        if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) { problems.push('catalog pack "' + pack + '" is not in ' + packsDir); continue; }
        data.packs.push(pack);
        loadDir(dir, pack);
    }
    if (root && fs.existsSync(worldCatalogDir(root))) loadDir(worldCatalogDir(root), WORLD_SOURCE);
    const tables = [ZONE_WORDS_FILE, path.join(root ?? '', 'catalog', 'zone_words.json')];
    for (const f of tables) {
        if (!root && f !== ZONE_WORDS_FILE) continue;
        if (!fs.existsSync(f)) continue;
        try {
            const t = readJson(f);
            if (isObj(t.words)) Object.assign(data.words, t.words);
            if (isObj(t.parts)) Object.assign(data.parts, t.parts);
        } catch (e) { problems.push(path.basename(path.dirname(f)) + '/zone_words.json: ' + e.message); }
    }
    // An entry with problems is left out (and listed); the rest of the catalog loads.
    const bad = [...checkCatalog(data, anatomy)];
    for (const kind of ['garments', 'materials', 'colors']) for (const [id, e] of Object.entries(data[kind])) {
        const word = kind === 'garments' ? 'garment' : kind === 'materials' ? 'material' : 'color';
        bad.push(...checkTags(e?.tags, word + ' "' + id + '"'));
    }
    for (const p of bad) problems.push('catalog: ' + p);
    for (const kind of ['garments', 'materials', 'colors']) for (const id of Object.keys(data[kind])) {
        const word = kind === 'garments' ? 'garment' : kind === 'materials' ? 'material' : 'color';
        if (bad.some(p => p.startsWith(word + ' "' + id + '"'))) { delete data[kind][id]; delete data.categories[id]; delete data.sources[id]; delete data.overridden[id]; }
    }
    for (const [id, p] of Object.entries(data.palettes)) { const b = checkPalette(id, p, data.colors); if (b.length) { problems.push(...b.map(x => 'catalog: ' + x)); delete data.palettes[id]; } }
    for (const [id, s] of Object.entries(data.styles)) {
        const { errors, warnings: w } = checkStyle(id, s, anatomy, data.garments);
        warnings.push(...w.map(x => 'catalog: ' + x));
        if (errors.length) { problems.push(...errors.map(x => 'catalog: ' + x)); delete data.styles[id]; }
    }
    // A preset names garments, materials, colors and a palette that must survive the checks above.
    const { garments, categories, materials, colors, palettes } = data;
    for (const [id, p] of Object.entries(data.presets)) { const b = checkPreset(id, p, { garments, categories, materials, colors, palettes }); if (b.length) { problems.push(...b.map(x => 'catalog: ' + x)); delete data.presets[id]; } }
    return { data, problems, warnings };
}

/** A save or delete the catalog refuses: status (409 taken, 404 missing, 422 invalid) and the problems. */
export class CatalogError extends Error {
    constructor(status, error, problems) { super(problems.join('; ')); this.status = status; this.error = error; this.problems = problems; }
}

/**
 * The problems with a garment the wizard is about to save as "id" in "category", against the merged catalog (empty when it
 * can be saved). "original": the id it had before a rename (its own names never collide with itself). Renaming a world
 * override brings the pack garment it hid back under its own id, so the new names are checked against that pack entry.
 */
export function checkCustomGarment(catalog, { id, category, garment, original = null }, anatomy = ANATOMY) {
    const p = [];
    if (typeof id !== 'string' || !id) return ['"id" is required'];
    if (typeof category !== 'string' || !CATEGORY_ID.test(category)) p.push('"category" must be lowercase words joined by _ (a garment file name such as "tops")');
    p.push(...checkGarment(id, garment, anatomy), ...checkTags(garment?.tags, 'garment "' + id + '"').filter(x => !/must be a list of words/.test(x)));
    if (!isObj(garment)) return p;
    const forms = new Set([id, garment.name, ...(Array.isArray(garment.aliases) ? garment.aliases : [])].filter(x => typeof x === 'string').map(normName).filter(Boolean));
    for (const [other, g] of Object.entries(catalog?.garments ?? {}).sort(([a], [b]) => (a < b ? -1 : 1))) {
        if (other === id) continue;
        let entry = g;
        if (other === original) { entry = catalog?.overridden?.[original]?.garment; if (!isObj(entry)) continue; }
        const theirs = [other, entry?.name, ...(Array.isArray(entry?.aliases) ? entry.aliases : [])].filter(x => typeof x === 'string').map(normName);
        const hit = theirs.find(f => forms.has(f));
        if (hit) p.push(other === original ? 'garment "' + other + '" from the pack "' + catalog.overridden[original].pack + '" comes back when this override is renamed, and it already answers to "' + hit + '"' : 'garment "' + other + '" already answers to "' + hit + '"');
    }
    return p;
}

const writeAtomic = (file, data) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
    fs.renameSync(tmp, file);
};
const readGarmentFile = file => { if (!fs.existsSync(file)) return {}; const o = readJson(file); return isObj(o) ? o : {}; };
/** Find a world garment's file: {category, file} or null. */
function worldGarmentFile(root, id) {
    const g = path.join(worldCatalogDir(root), 'garments');
    if (!fs.existsSync(g)) return null;
    for (const f of fs.readdirSync(g).filter(f => f.endsWith('.json')).sort()) {
        const file = path.join(g, f);
        if (Object.prototype.hasOwnProperty.call(readGarmentFile(file), id)) return { category: f.slice(0, -5), file };
    }
    return null;
}

/**
 * Save a custom garment into the world's own catalog (worlds/<w>/catalog/garments/<category>.json). Rules: a new id must be
 * free unless "update" (a world garment) or "override" (a pack garment replaced by id for this world); "original" renames or
 * moves a world garment (its old entry goes). Throws CatalogError; returns {id, category, garment, created, overrides}.
 */
export function saveGarment(root, catalog, { id, category, garment, original = null, update = false, override = false }, anatomy = ANATOMY) {
    const problems = checkCustomGarment(catalog, { id, category, garment, original }, anatomy);
    if (problems.length) throw new CatalogError(422, 'invalid_garment', problems);
    const source = catalog?.sources?.[id] ?? null;
    if (original && original !== id && source) throw new CatalogError(409, 'garment_exists', ['garment "' + id + '" already exists']);
    if (original && catalog?.sources?.[original] !== WORLD_SOURCE) throw new CatalogError(404, 'garment_not_found', ['garment "' + original + '" is not in this world\'s catalog']);
    if (!original && source === WORLD_SOURCE && !update) throw new CatalogError(409, 'garment_exists', ['garment "' + id + '" already exists in this world (save with update)']);
    if (!original && source && source !== WORLD_SOURCE && !override) throw new CatalogError(409, 'garment_in_pack', ['garment "' + id + '" comes from the pack "' + source + '" (save with override to replace it in this world)']);
    const was = worldGarmentFile(root, original || id);
    if (was) { const obj = readGarmentFile(was.file); delete obj[original || id]; if (Object.keys(obj).length) writeAtomic(was.file, obj); else fs.rmSync(was.file); }
    const file = path.join(worldCatalogDir(root), 'garments', category + '.json');
    const obj = readGarmentFile(file);
    obj[id] = garment;
    writeAtomic(file, Object.fromEntries(Object.keys(obj).sort().map(k => [k, obj[k]])));
    return { id, category, garment, created: !was, overrides: source && source !== WORLD_SOURCE ? source : null };
}

/** Delete a custom garment from the world's own catalog (a world override goes, and the pack entry shows again). Pack
 *  garments cannot be deleted. Throws CatalogError; returns {id, category, restored: the pack it falls back to, or null}. */
export function deleteGarment(root, id) {
    const was = typeof id === 'string' && id ? worldGarmentFile(root, id) : null;
    if (!was) throw new CatalogError(404, 'garment_not_found', ['garment "' + id + '" is not in this world\'s catalog (pack garments cannot be deleted)']);
    const obj = readGarmentFile(was.file);
    delete obj[id];
    if (Object.keys(obj).length) writeAtomic(was.file, obj); else fs.rmSync(was.file);
    return { id, category: was.category };
}
