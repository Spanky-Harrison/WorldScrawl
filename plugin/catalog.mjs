// The garment catalog, read from the packs a world names (LD-7 M3a). Server only: the pure helpers are in shared/outfit.mjs.
// A world picks its packs in world.json ("catalog_packs": ["core"]); nothing here assumes any pack by name. Each pack is
// plugin/catalog/packs/<pack>/ with garments/<category>.json (one file per category), materials.json and colors.json, all
// plain JSON keyed by id. Later packs override earlier ones by id. The zone-word table is engine data
// (plugin/catalog/zone_words.json); a world adds or overrides words and parts in worlds/<w>/catalog/zone_words.json.
// World catalog overrides by id (worlds/<w>/catalog/garments) come in M3b-1.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkCatalog } from './shared/outfit.mjs';
import { ANATOMY } from './anatomy.mjs';

export const PACKS_DIR = fileURLToPath(new URL('./catalog/packs/', import.meta.url));
export const ZONE_WORDS_FILE = fileURLToPath(new URL('./catalog/zone_words.json', import.meta.url));
const PACK_ID = /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/;
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const readJson = f => JSON.parse(fs.readFileSync(f, 'utf8'));

/** The pack list a world.json names: `catalog_packs`, a list of pack ids. [] when the key is absent. */
export function packsOf(worldJson) {
    const v = worldJson?.catalog_packs;
    return Array.isArray(v) ? v.filter(p => typeof p === 'string' && p.trim()).map(p => p.trim()) : [];
}

/**
 * The world's catalog: {data: {packs, garments, materials, colors, words, parts}, problems}. `root` is the world folder (its
 * world.json names the packs). Never throws: a missing pack, a bad file or a bad entry is a problem, and a bad entry is left out.
 */
export function loadCatalog(root, { packsDir = PACKS_DIR, anatomy = ANATOMY, worldJson = null } = {}) {
    const problems = [];
    let wj = worldJson;
    if (!wj) { try { wj = readJson(path.join(root, 'world.json')); } catch { wj = {}; } }
    const packs = packsOf(wj);
    if (wj?.catalog_packs !== undefined && !Array.isArray(wj.catalog_packs)) problems.push('world.json: "catalog_packs" must be a list of pack names');
    const data = { packs: [], garments: {}, materials: {}, colors: {}, words: {}, parts: {} };
    const merge = (into, file, label) => {
        let obj;
        try { obj = readJson(file); } catch (e) { problems.push(`${label}: ${e.message}`); return; }
        if (!isObj(obj)) { problems.push(`${label}: must be an object keyed by id`); return; }
        for (const [id, e] of Object.entries(obj)) into[id] = e;
    };
    for (const pack of packs) {
        if (!PACK_ID.test(pack)) { problems.push(`catalog pack "${pack}": not a pack name`); continue; }
        const dir = path.join(packsDir, pack);
        if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) { problems.push(`catalog pack "${pack}" is not in ${packsDir}`); continue; }
        data.packs.push(pack);
        const gdir = path.join(dir, 'garments');
        const files = fs.existsSync(gdir) ? fs.readdirSync(gdir).filter(f => f.endsWith('.json')).sort() : [];
        for (const f of files) merge(data.garments, path.join(gdir, f), `${pack}/garments/${f}`);
        for (const [k, f] of [['materials', 'materials.json'], ['colors', 'colors.json']]) if (fs.existsSync(path.join(dir, f))) merge(data[k], path.join(dir, f), `${pack}/${f}`);
    }
    const tables = [ZONE_WORDS_FILE, path.join(root ?? '', 'catalog', 'zone_words.json')];
    for (const f of tables) {
        if (!root && f !== ZONE_WORDS_FILE) continue;
        if (!fs.existsSync(f)) continue;
        try {
            const t = readJson(f);
            if (isObj(t.words)) Object.assign(data.words, t.words);
            if (isObj(t.parts)) Object.assign(data.parts, t.parts);
        } catch (e) { problems.push(`${path.basename(path.dirname(f))}/zone_words.json: ${e.message}`); }
    }
    // An entry with problems is left out (and listed); the rest of the catalog loads.
    const bad = checkCatalog(data, anatomy);
    for (const p of bad) problems.push(`catalog: ${p}`);
    for (const kind of ['garments', 'materials', 'colors']) for (const id of Object.keys(data[kind])) {
        const word = kind === 'garments' ? 'garment' : kind === 'materials' ? 'material' : 'color';
        if (bad.some(p => p.startsWith(`${word} "${id}"`))) delete data[kind][id];
    }
    return { data, problems };
}
