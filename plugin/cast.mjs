// Cast files: worlds/<world>/cast/<id>.json, one NPC each. A bad file or a bad entry is recorded
// and skipped. The world still loads.
import fs from 'node:fs';
import path from 'node:path';
import { slug } from './shared/ids.mjs';
import { CAPS, NPC_ID, NPC_TOKEN, exportRecord, freeId, nameIn, npcTokenIds } from './shared/npc.mjs';
import { nearIndexFrom, validateRecord } from './npc.mjs';
import { loadCatalog } from './catalog.mjs';
import { isDir, isFile, isObj, loadJson } from './world.mjs';

export function castFiles(root) {
    const dir = path.join(root, 'cast');
    if (!isDir(dir)) return [];
    return fs.readdirSync(dir).filter(n => n.endsWith('.json') && isFile(path.join(dir, n))).sort().map(n => path.join(dir, n));
}

/** Names and addresses the cast is checked against. */
export function worldPlaces(world) {
    const addresses = new Set(world?.locations?.keys?.() ?? []);
    const names = [];
    const labels = {};
    for (const r of world?.regions?.values?.() ?? []) if (r?.name) names.push(r.name);
    for (const s of world?.subregions?.values?.() ?? []) if (s?.name) names.push(s.name);
    for (const l of world?.locations?.values?.() ?? []) {
        if (l?.name) names.push(l.name);
        if (l?.address && l?.name) labels[l.address] = l.name;
    }
    const subs = [];
    for (const [id, s] of world?.subregions?.entries?.() ?? []) { subs.push(id); if (s?.name) { names.push(s.name); labels[id] = s.name; } }
    const regions = [];
    for (const [id, r] of world?.regions?.entries?.() ?? []) { regions.push(id); if (r?.name) { names.push(r.name); labels[id] = r.name; } }
    // Private rooms: an area pick never lands there (a schedule must name the room).
    const privates = [...(world?.locations?.values?.() ?? [])].filter(l => l?.private === true).map(l => l.address);
    const elsewhere = [...(world?.elsewhere?.values?.() ?? [])].map(s => ({ id: s.id, name: s.name, about: s.about ?? '', ...(s.lore ? { lore: s.lore } : {}), shadowed: !!world?.regions?.has?.(s.id) }));
    return { addresses, names: [...new Set(names)], labels, subs, regions, elsewhere, privates };
}

/**
 * Load warnings for place text (lore and descriptions): a cast name or alias written as plain text ("did you mean
 * {{npc:hesk}}?"), and a {{npc:id}} token whose id is not in the cast. Aliases come from the cast file's "aliases" list.
 */
export function castNameWarnings(world, npcs) {
    const out = [];
    const ok = (npcs ?? []).filter(n => n?.ok && n.id);
    const ids = new Set(ok.map(n => String(n.id).toLowerCase()));
    const groups = [world?.regions, world?.subregions, world?.locations];
    for (const map of groups) for (const [key, r] of map?.entries?.() ?? []) {
        for (const [f, label] of [['notes', 'lore'], ['description', 'description']]) {
            const text = typeof r?.[f] === 'string' ? r[f] : '';
            if (!text) continue;
            const plain = text.replace(NPC_TOKEN, ' ');
            for (const n of ok) {
                const names = [n.name, ...(Array.isArray(n.raw?.aliases) ? n.raw.aliases : [])].filter(a => typeof a === 'string' && a.trim());
                const hit = names.find(a => nameIn(plain, a));
                if (hit) out.push(`${r.name ?? key} ${label} names cast NPC ${hit} in plain text; did you mean {{npc:${n.id}}}?`);
            }
            for (const id of npcTokenIds(text)) if (!ids.has(id)) out.push(`${r.name ?? key} ${label} has {{npc:${id}}}, but no cast NPC has the id "${id}"; it shows as "${id || 'someone'}".`);
        }
    }
    return out;
}

/**
 * Load every cast file. Never throws. `npcs` includes broken records (ok: false) so an editor can show them.
 * Play uses only ok records.
 */
export function loadCast(root, world = null) {
    const problems = [];
    const npcs = [];
    const seen = new Set();
    const { addresses, names } = worldPlaces(world);
    const catalog = loadCatalog(root).data; // garment ids resolve against the packs world.json names (M3a)
    let files = [];
    try { files = castFiles(root); } catch (e) { return { npcs, problems: [`cast: ${e.message}`], names }; }
    for (const file of files) {
        const base = path.basename(file);
        let raw;
        try { raw = loadJson(file); } catch (e) { problems.push(e.message); continue; }
        if (!isObj(raw)) { problems.push(`${base}: not an object`); continue; }
        const rec = validateRecord(raw, { file: base, places: addresses, nearIndex: world ? nearIndexFrom(world) : null, catalog });
        rec.file = base;
        rec.raw = raw;
        if (rec.id && seen.has(rec.id)) {
            const prev = npcs.find(n => n.id === rec.id && n.ok);
            const prevMatch = prev?.file === `${rec.id}.json`;
            if (prev && !prevMatch && base === `${rec.id}.json`) {
                prev.ok = false;
                prev.problems = [...prev.problems, `${prev.file}: duplicate id ${rec.id}`];
            } else {
                rec.ok = false;
                rec.problems = [...rec.problems, `${base}: duplicate id ${rec.id}`];
            }
        }
        if (rec.id && rec.ok) seen.add(rec.id);
        for (const p of rec.problems) if (!problems.includes(p)) problems.push(p);
        npcs.push(rec);
    }
    if (world) for (const w of castNameWarnings(world, npcs)) problems.push(w);
    return { npcs, problems, names };
}

/**
 * Write one NPC into cast/.
 * `update` overwrites the file that already has this same id (a person who came from that cast file).
 * Otherwise an id that is already taken gets a new id (`id-2`), and the old file is kept.
 * Returns the record that was written (re-validated). Throws when the record itself is not usable.
 */
export function writeCastNpc(root, npc, { update = false } = {}) {
    // A file-shaped record (a v2 file: "schema" and an identity block) is written as it is; a folded chat NPC is exported first.
    const record = isObj(npc?.identity) && 'schema' in npc ? npc : exportRecord(npc) ?? (isObj(npc) ? npc : null);
    if (!record) throw new Error('nothing to export');
    const taken = new Set();
    const byId = new Map();
    const dir = path.join(root, 'cast');
    fs.mkdirSync(dir, { recursive: true });
    for (const f of castFiles(root)) {
        const base = path.basename(f, '.json');
        taken.add(base);
        try {
            const raw = loadJson(f);
            if (isObj(raw) && typeof raw.id === 'string') {
                taken.add(raw.id);
                if (!byId.has(raw.id)) byId.set(raw.id, f);
            }
        } catch { /* a broken file still occupies its name */ }
    }
    let id = NPC_ID.test(record.id ?? '') ? record.id : freeId(record.name, taken);
    const existing = byId.get(id);
    const updated = !!(update && existing);
    if (!updated && taken.has(id)) id = freeId(id, taken);
    const out = { ...record, id };
    const checked = validateRecord(out, { file: `${id}.json`, places: null, catalog: loadCatalog(root).data });
    if (!checked.ok) throw new Error(checked.problems.join('; ') || 'the NPC record is not valid');
    const file = updated ? existing : path.join(dir, `${id}.json`);
    fs.writeFileSync(file, JSON.stringify(out, null, 2) + '\n');
    return { id, file: path.basename(file), renamed: id !== record.id, updated, record: out };
}

/** Cast file names and the ids inside them: {byId: Map id -> file, taken: Set of ids and file bases}. */
function castIndex(root) {
    const taken = new Set(), byId = new Map();
    for (const f of castFiles(root)) {
        taken.add(path.basename(f, '.json'));
        try {
            const raw = loadJson(f);
            if (isObj(raw) && typeof raw.id === 'string') { taken.add(raw.id); if (!byId.has(raw.id)) byId.set(raw.id, f); }
        } catch { /* a broken file still occupies its name */ }
    }
    return { taken, byId };
}

const castFile = (root, name) => {
    const base = typeof name === 'string' ? path.basename(name) : '';
    if (!base || base !== name || !base.endsWith('.json')) return null;
    const f = path.join(root, 'cast', base);
    return isFile(f) ? f : null;
};

const FILE_ORDER = ['schema', 'id', 'name', 'aliases', 'unknownAs', 'pronouns', 'kind', 'identity', 'appearance', 'outfit', 'personality', 'relations', 'secrets', 'facts', 'historical', 'schedule', 'unconfirmed', 'activeEffects', 'stats', 'image'];
const SUB_ORDER = {
    identity: ['role', 'gist'],
    appearance: ['gist', 'age', 'size', 'height', 'build', 'build_detail', 'gait', 'disguise', 'features', 'marks', 'gistFrom', 'notes'],
    outfit: ['worn', 'carried', 'note'],
    personality: ['manner', 'speech', 'says', 'wants'],
};
/** A value with its empty parts dropped (blank strings, empty lists and objects), strings trimmed; undefined when nothing is left. */
function tidyValue(v) {
    if (typeof v === 'string') { const t = v.trim(); return t ? t : undefined; }
    if (Array.isArray(v)) { const l = v.map(tidyValue).filter(x => x !== undefined); return l.length ? l : undefined; }
    if (isObj(v)) {
        const o = {};
        for (const [k, x] of Object.entries(v)) { const t = tidyValue(x); if (t !== undefined) o[k] = t; }
        return Object.keys(o).length ? o : undefined;
    }
    return v === null ? undefined : v;
}
const SCHEDULE_ORDER = ['place', 'might', 'activity', 'where', 'near', 'from', 'to', 'importance', 'wandering', 'anywhere'];
/**
 * Drop empty fields so an editor save writes a tidy v2 cast file, keys in tier order (the same shape as a hand-written
 * one). `schema` is kept as given (a v1 save is rejected by the validator, never upgraded), and keys the file may not hold
 * (a pattern key, a v1 key) are kept too, so the validator names them instead of a save dropping them silently.
 */
/** A might-be-at entry as written (its key order), with blank options dropped and only boolean flags kept. */
function tidyMight(e) {
    const x = {};
    for (const k of Object.keys(e)) {
        if (k === 'might') x.might = e.might.filter(o => typeof o === 'string').map(o => o.trim()).filter(Boolean);
        else if (['activity', 'from', 'to', 'importance'].includes(k)) { if (typeof e[k] === 'string' && e[k].trim()) x[k] = e[k].trim(); }
        else if (k === 'wandering' || k === 'anywhere') { if (typeof e[k] === 'boolean') x[k] = e[k]; }
        else x[k] = e[k];
    }
    return x;
}
export function tidyRecord(raw) {
    const out = {};
    const ordered = [...FILE_ORDER, ...Object.keys(raw ?? {}).filter(k => !FILE_ORDER.includes(k))];
    for (const k of ordered) {
        if (!(k in (raw ?? {}))) continue;
        if (k === 'stats' || k === 'schema') { if (raw[k] !== undefined) out[k] = raw[k]; continue; } // stats: kept as written (reserved, ignored)
        let v = tidyValue(raw[k]);
        if (v === undefined) continue;
        if (SUB_ORDER[k] && isObj(v)) v = Object.fromEntries([...SUB_ORDER[k], ...Object.keys(v).filter(x => !SUB_ORDER[k].includes(x))].filter(x => x in v).map(x => [x, v[x]]));
        if (k === 'schedule' && Array.isArray(v)) {
            v = v.filter(isObj).map(e => (Array.isArray(e.might) ? tidyMight(e) // a might-be-at entry is kept as written
                : Object.fromEntries([...SCHEDULE_ORDER, ...Object.keys(e).filter(x => !SCHEDULE_ORDER.includes(x))].filter(x => x in e).map(x => [x, e[x]]))));
            if (!v.length) continue;
        }
        out[k] = v;
    }
    return out;
}

/**
 * Save one NPC from the cast editor. `original` is the id (or file name, for a broken file) being edited; null creates.
 * The id must be free (other than the NPC's own), the record must validate, and every place must be in this world.
 * A rename writes <new id>.json and removes the old file. Returns {id, file, record}.
 */
export function saveCastNpc(root, raw, { original = null, originalFile = null, places = null, nearIndex = null } = {}) {
    if (!isObj(raw)) throw new Error('nothing to save');
    const record = tidyRecord(raw);
    if (!NPC_ID.test(record.id ?? '')) throw new Error('id must be a short slug: lowercase letters, digits, - or _');
    const { taken, byId } = castIndex(root);
    const oldFile = (originalFile && castFile(root, originalFile)) || (original ? byId.get(original) ?? null : null);
    if (original && !oldFile) throw new Error(`no cast file for ${original}`);
    const ownBase = oldFile ? path.basename(oldFile, '.json') : null;
    if (record.id !== original && taken.has(record.id) && record.id !== ownBase) throw new Error(`id ${record.id} is already taken`);
    const checked = validateRecord(record, { file: `${record.id}.json`, places, nearIndex, catalog: loadCatalog(root).data });
    // Only real errors block a save; warnings (an overlap, a single-word off-map name, a place not on the map yet) do not.
    const warnings = new Set(checked.warnings ?? []);
    const problems = checked.problems.filter(p => !warnings.has(p));
    if (!checked.ok || problems.length) throw new Error(problems.join('; ') || 'the NPC record is not valid');
    const dir = path.join(root, 'cast');
    fs.mkdirSync(dir, { recursive: true });
    const keepName = oldFile && (path.basename(oldFile) === `${record.id}.json` || record.id === original);
    const file = keepName ? oldFile : path.join(dir, `${record.id}.json`);
    fs.writeFileSync(file, JSON.stringify(record, null, 2) + '\n');
    if (oldFile && oldFile !== file) fs.rmSync(oldFile);
    return { id: record.id, file: path.basename(file), record, warnings: [...warnings] };
}

// P1c (R2): the player's persona as a cast card. The card's id is the persona's name slugged the way every cast id made from a
// name is (freeId's base slug). Once made, the card is an ordinary character of the world: a later "Play as my persona" with the
// same name finds it and leaves it completely untouched. A different persona name makes its own, separate card.
/** The cast id for a persona name: lowercase, apostrophes dropped, other runs one "-", at most 48; 'npc' if nothing is left. */
export function personaCardId(name) {
    const id = slug(name, { max: 48, fallback: 'npc' });
    return NPC_ID.test(id) ? id : 'npc';
}
const clip = (t, n) => (t.length <= n ? t : t.slice(0, n - 1).trimEnd() + '…');
/** The persona card's new record: id from the name, the persona's name, playable. The description's first sentence is the gist;
 *  the description, sentence by sentence, is the facts. No description (or one with no sentence, like "...") gets the default
 *  gist. {{user}} becomes the name. */
export function personaRecord({ name, description } = {}) {
    const nm = String(name ?? '').replace(/\s+/g, ' ').trim();
    if (!nm) throw new Error('the persona has no name');
    const desc = String(description ?? '').replace(/\{\{user\}\}/gi, nm).replace(/\s+/g, ' ').trim();
    const out = { schema: 2, id: personaCardId(nm), name: clip(nm, 80), playable: true };
    const identity = {};
    if (desc) {
        const sentences = (desc.match(/[^.!?]+[.!?]*/g) ?? []).map(x => x.trim()).filter(Boolean);
        if (sentences.length) {
            identity.gist = clip(sentences[0], CAPS.gist);
            out.facts = sentences.slice(0, CAPS.facts).map(x => clip(x, CAPS.fact));
        }
    }
    if (typeof identity.gist !== 'string' || !identity.gist.trim()) identity.gist = 'the player\'s own character';
    out.identity = identity;
    return out;
}
/** P1c: find the persona's card (by its name's id) in this world, or create it when none exists. An existing card is never
 *  edited or rewritten. Saved worlds with no cast folder get one. Returns {id, file, record, created}. */
export function savePersonaCard(root, persona, opts = {}) {
    const record = personaRecord(persona);
    const id = record.id;
    const idx = castIndex(root);
    const named = path.join(root, 'cast', id + '.json');
    const f = idx.byId.get(id) ?? (isFile(named) ? named : null);
    if (f) {
        let old;
        try { old = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { throw new Error('the cast file ' + path.basename(f) + ' for id ' + id + ' is not valid JSON; fix or delete it first'); }
        const oid = isObj(old) && typeof old.id === 'string' && old.id ? old.id : id; // a file <id>.json may hold another id
        return { id: oid, file: path.basename(f), record: old, created: false };
    }
    const wrote = saveCastNpc(root, record, { ...opts, original: null, originalFile: null });
    return { ...wrote, created: true };
}

/** Delete one cast file, by the id inside it or (for a broken file) by its file name. */
export function deleteCastNpc(root, { id = null, file = null } = {}) {
    const f = (file && castFile(root, file)) || (id ? castIndex(root).byId.get(id) ?? null : null);
    if (!f) throw new Error(`no cast file for ${id ?? file}`);
    fs.rmSync(f);
    return { file: path.basename(f) };
}
