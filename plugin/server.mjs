// WorldScrawl API: stateless, read-only maps (one per world folder). Framework-free: handle() takes a method,
// URL and parsed JSON body and returns {status, headers, body}; index.mjs mounts it on SillyTavern's router.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { apply_changes } from './changes.mjs';
import { SnapshotCache, stable as stableJson } from './snapcache.mjs';
import { activeChanges, applyPatch, PatchError, getRoom, normalizeRefs, neighborsOf, mentionsOf } from './shared/patches.mjs';
import { inspect, inspectIndex } from './inspect.mjs';
import { inheritNotes, moveNames } from './movenotes.mjs';
import { editContext, outline, aiContext } from './editctx.mjs';
import { resolvePosition, relocateMap } from './position.mjs';
import { ANATOMY } from './anatomy.mjs';
import { CatalogError, SILHOUETTE, checkCustomGarment, deleteGarment, loadCatalog, saveGarment, worldCatalogFiles } from './catalog.mjs';
import { LAYERS, TIGHTNESS, TRANSPARENCY } from './shared/outfit.mjs';
import { CLASS_ORDER, TAG_FACETS, outfitSeed, rollOutfit, styleOf } from './shared/outfit-roller.mjs';
import { castFiles, deleteCastNpc, loadCast, saveCastNpc, savePersonaCard, worldPlaces, writeCastNpc } from './cast.mjs';
import { nearIndexFrom } from './npc.mjs';
import { GREGORIAN, advanceStart, checkCalendar, checkStart, dateAt, shortDate } from './shared/calendar.mjs';
import { opActive, parseLasts } from './shared/patches.mjs';
import { slug } from './shared/ids.mjs';
import { World, WorldError, attachElsewhere, build_world, has, isDir, isFile, isObj, log, read_world_raw, regionFiles, repr, strip } from './world.mjs';

export const DEFAULT_WORLD_ID = 'riverton';
export const VERSION_HEADER = 'X-WorldScrawl-Map-Version';
const WORLD_ID = /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/; // world ids = folder names: letters, digits, dashes

export class HttpError extends Error {
    constructor(status, detail) { super(typeof detail === 'string' ? detail : JSON.stringify(detail)); this.status = status; this.detail = detail; }
}

/** Short hash of world.json + every region file. Changes whenever the map files change. */
export function map_version(root) {
    const h = crypto.createHash('sha256');
    const elsewhere = path.join(root, 'elsewhere.json');
    for (const p of [path.join(root, 'world.json'), ...(isFile(elsewhere) ? [elsewhere] : []), ...regionFiles(root), ...castFiles(root), ...worldCatalogFiles(root)]) {
        h.update(Buffer.from(path.basename(p), 'utf8'));
        h.update(fs.readFileSync(p));
    }
    return h.digest('hex').slice(0, 12);
}

/** Readable folder id from a name: "Riverton - Desirae - Oct 19" -> "riverton-desirae-oct-19". */
export const slugify = text => slug(text, { max: 48, fallback: 'world' });

export const valid_world_id = wid => typeof wid === 'string' && wid.length <= 64 && WORLD_ID.test(wid);

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** strftime('%b %d, %I:%M %p').replace(' 0', ' ') in local time, e.g. "Oct 5, 4:07 PM". */
export function autoStamp(d = new Date()) {
    const p2 = n => String(n).padStart(2, '0');
    const h = d.getHours() % 12 || 12;
    return `${MONTHS[d.getMonth()]} ${p2(d.getDate())}, ${p2(h)}:${p2(d.getMinutes())} ${d.getHours() < 12 ? 'AM' : 'PM'}`.replaceAll(' 0', ' ');
}

const writeJson = (file, data) => fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n', 'utf8');
const stable = v => JSON.stringify(v, (k, x) => (isObj(x) ? Object.fromEntries(Object.keys(x).sort().map(key => [key, x[key]])) : x));

export function clean_knowledge(k, world) {
    if (!isObj(k)) throw new WorldError('knowledge must be an object');
    const list = v => (Array.isArray(v) ? v : typeof v === 'string' ? [...v] : isObj(v) ? Object.keys(v) : []);
    const addrs = key => [...new Set(list(has(k, key) ? k[key] : null))].filter(a => typeof a === 'string' && world.get(a));
    const doors = new Set();
    for (const l of world.locations.values()) for (const e of l.exits) if (e.door) doors.add(e.door);
    const loc = has(k, 'location') ? k.location : null;
    return { location: typeof loc === 'string' && world.get(loc) ? loc : null, stood: addrs('stood'), seen: addrs('seen'),
        doors: [...new Set(list(has(k, 'doors') ? k.doors : null))].filter(d => typeof d === 'string' && doors.has(d)) };
}

class LoadedWorld {
    constructor(wid, root) {
        this.id = wid; this.root = root;
        this.raw = read_world_raw(root);
        this.world = attachElsewhere(build_world(...this.raw), root);
        this.version = map_version(root);
        this.name = typeof this.raw[0].name === 'string' && has(this.raw[0], 'name') ? this.raw[0].name : wid;
        this.living = this.raw[0].living === true; // living saves may be saved over; missing/false = protected
        this.knowledge = null;
        const kf = path.join(root, 'knowledge.json');
        if (isFile(kf)) {
            try { this.knowledge = clean_knowledge(JSON.parse(fs.readFileSync(kf, 'utf8')), this.world); } catch (e) { log.warning(`world ${wid}: ignoring knowledge.json (${e.message})`); }
        }
        this.catalog = loadCatalog(root, { worldJson: this.raw[0] }); // the packs world.json names (M3a); problems are listed, never fatal
        for (const p of [...this.catalog.problems, ...this.catalog.warnings]) log.warning(`world ${wid}: ${p}`);
        this.outfitStyle = styleOf(this.raw[0]); // world.json "outfit_style" (M3b): the modesty floor of rolled outfits
        this.cast = loadCast(root, this.world); // bad cast files are listed, never fatal
        for (const p of this.cast.problems) log.warning(`world ${wid}: ${p}`);
    }
    info() {
        const places = worldPlaces(this.world);
        return { id: this.id, name: this.name, start_region: this.world.start.split(':')[0], start: this.world.start,
            map_version: this.version, has_knowledge: this.knowledge !== null, living: this.living, ...this.time(),
            cast: this.cast.npcs, cast_problems: this.cast.problems, places: [...places.addresses], place_names: places.names, place_labels: places.labels,
            subs: places.subs, regions: places.regions, elsewhere: places.elsewhere, private_places: places.privates,
            catalog: this.catalog.data, anatomy: ANATOMY, silhouette: SILHOUETTE };
    }
    /** The world's calendar (default Gregorian) and start_date (missing fields filled in). */
    time() {
        const calendar = this.raw[0].calendar ?? GREGORIAN;
        const s = checkStart(this.raw[0].start_date, checkCalendar(calendar));
        return { calendar, start_date: advanceStart({ year: s.year, month: calendar.months[s.mi].name, day: s.day, time: '00:00' }, s.secs, calendar), weather: this.world.weather };
    }
}

// ---- request bodies (the same rules as the Python server's pydantic models; failures are 422 like FastAPI)
const TYPES = { 'Field required': 'missing', 'Input should be a valid string': 'string_type', 'Input should be a valid dictionary': 'dict_type',
    'Input should be a valid boolean': 'bool_type', 'Input should be a valid integer': 'int_type', 'Input should be a valid list': 'list_type' };
const bad = (field, msg, input) => { throw new HttpError(422, [{ type: TYPES[msg] ?? 'value_error', loc: ['body', ...(field ? [field] : [])], msg, input }]); };
function field(body, key, kind, dflt) {
    if (!has(body, key)) {
        if (dflt === undefined) bad(key, 'Field required', body);
        return dflt;
    }
    const v = body[key];
    switch (kind) {
        case 'str': if (typeof v !== 'string') bad(key, 'Input should be a valid string', v); return v;
        case 'str?': if (v !== null && typeof v !== 'string') bad(key, 'Input should be a valid string', v); return v;
        case 'list': if (!Array.isArray(v)) bad(key, 'Input should be a valid list', v); return v;
        case 'strs': if (!Array.isArray(v) || !v.every(x => typeof x === 'string')) bad(key, 'Input should be a list of strings', v); return v;
        case 'dict?': if (v !== null && !isObj(v)) bad(key, 'Input should be a valid dictionary', v); return v;
        case 'bool': {
            if (typeof v === 'boolean') return v;
            if (v === 0 || v === 1) return v === 1;
            const s = typeof v === 'string' ? v.toLowerCase() : null;
            if (['true', 't', 'yes', 'y', 'on', '1'].includes(s)) return true;
            if (['false', 'f', 'no', 'n', 'off', '0'].includes(s)) return false;
            return bad(key, 'Input should be a valid boolean', v);
        }
        default: { // int with bounds: [lo, hi]
            const n = typeof v === 'string' && /^\s*-?\d+\s*$/.test(v) ? Number(v) : v;
            if (typeof n !== 'number' || !Number.isInteger(n)) bad(key, 'Input should be a valid integer', v);
            if (n < kind[0]) bad(key, `Input should be greater than or equal to ${kind[0]}`, v);
            if (n > kind[1]) bad(key, `Input should be less than or equal to ${kind[1]}`, v);
            return n;
        }
    }
}
/** The catalog as GET /catalog returns it: the merged entries, where each garment came from (overrides: a world garment that
 *  replaces a pack garment by id -> that pack), the world's style, and the rule lists the Tools-menu garment wizard offers
 *  (layers, transparency, tightness, tag facets, class order). */
function catalogInfo(lw) {
    const d = lw.catalog.data;
    return { world: lw.id, packs: d.packs, garments: d.garments, categories: d.categories, sources: d.sources,
        overrides: Object.fromEntries(Object.entries(d.overridden ?? {}).map(([id, o]) => [id, o.pack])), materials: d.materials, colors: d.colors,
        palettes: d.palettes, styles: d.styles, presets: d.presets, outfit_style: lw.outfitStyle, anatomy: ANATOMY, silhouette: SILHOUETTE, layers: LAYERS, transparency: TRANSPARENCY, tightness: TIGHTNESS,
        facets: TAG_FACETS, class_order: CLASS_ORDER, problems: lw.catalog.problems, warnings: lw.catalog.warnings, map_version: lw.version };
}
/** {id, category, garment, original} from a save or check body. */
function garmentReq(body) {
    const id = field(body, 'id', 'str');
    const category = field(body, 'category', 'str');
    if (!isObj(body.garment)) bad('garment', 'Input should be a valid dictionary', body.garment ?? null);
    const original = typeof body.original === 'string' && body.original ? body.original : null;
    return { id, category, garment: body.garment, original };
}
const catalogHttp = e => (e instanceof CatalogError ? new HttpError(e.status, { error: e.error, problems: e.problems }) : e);
const nowOf = body => (isObj(body) && typeof body.now === 'number' && Number.isFinite(body.now) ? body.now : null);
const needBody = body => { if (!isObj(body)) bad(null, body === undefined ? 'Field required' : 'Input should be a valid dictionary', body ?? null); return body; };

/**
 * Serve every world folder in `worldsDir`. `worldDir` (or WORLDSCRAWL_WORLD_DIR) instead serves that single folder
 * as world "default" (tests, old setups). Throws WorldError when there is nothing to serve or a world is broken.
 */
export function createServer({ worldDir = null, worldsDir = null, env = process.env, defaultWorldsDir = null } = {}) {
    const single = worldDir || env.WORLDSCRAWL_WORLD_DIR;
    const worlds = new Map();
    let rootDir = null, defaultId;
    if (single) {
        worlds.set('default', new LoadedWorld('default', path.resolve(single)));
        defaultId = 'default';
    } else {
        rootDir = path.resolve(worldsDir || env.WORLDSCRAWL_WORLDS_DIR || defaultWorldsDir);
        for (const name of isDir(rootDir) ? fs.readdirSync(rootDir).sort() : []) {
            const d = path.join(rootDir, name);
            if (name.startsWith('.') || !isFile(path.join(d, 'world.json'))) continue; // .backups, temp folders
            if (!valid_world_id(name)) { log.warning(`worlds: skipping folder ${repr(name)} (world ids are letters, digits and dashes)`); continue; }
            worlds.set(name, new LoadedWorld(name, d)); // a broken world fails loudly at startup, like before
        }
        if (!worlds.size) throw new WorldError(`no worlds found in ${rootDir}`);
        const want = env.WORLDSCRAWL_DEFAULT_WORLD || DEFAULT_WORLD_ID;
        defaultId = worlds.has(want) ? want : worlds.keys().next().value;
    }

    function rescan() {
        if (rootDir === null) return;
        const seen = new Set();
        for (const name of isDir(rootDir) ? fs.readdirSync(rootDir).sort() : []) {
            const d = path.join(rootDir, name);
            if (name.startsWith('.') || !isFile(path.join(d, 'world.json')) || !valid_world_id(name)) continue;
            seen.add(name);
            try {
                if (!worlds.has(name) || worlds.get(name).version !== map_version(d)) {
                    worlds.set(name, new LoadedWorld(name, d));
                    log.info(`worlds: loaded ${name}`);
                }
            } catch (e) { log.warning(`worlds: skipping ${name} (${e.message})`); }
        }
        for (const wid of [...worlds.keys()].filter(w => !seen.has(w) && w !== defaultId)) {
            log.info(`worlds: ${wid} is gone`);
            worlds.delete(wid);
        }
    }

    function get_world(wid) {
        if (wid === null || wid === undefined || wid === '') return worlds.get(defaultId);
        if (!valid_world_id(wid)) throw new HttpError(400, `Invalid world id ${repr(wid)} (letters, digits and dashes only).`);
        if (!worlds.has(wid)) rescan();
        if (!worlds.has(wid)) throw new HttpError(404, { error: 'world_not_found', world: wid, message: `World ${repr(wid)} not found (its folder may have been deleted or renamed).` });
        return worlds.get(wid);
    }

    const changedCache = new Map(); // LRU of built worlds, keyed by the snapshot key (world + version + active changes)
    const explained = new Map(); // (changes, now) -> failed list with inactive notes
    const snapshots = new SnapshotCache(); // throwaway checkpoints of the replay (plugin/snapcache.mjs)
    /** The world with a chat's changes applied ({w, worldJson, raw, info}); expired patch ops (game time `now`) left out. */
    function changed_for(wid, changesIn, now = null, explain = true) {
        const lw = get_world(wid);
        const changes = activeChanges(changesIn, now);
        if (!changes.length) return { w: lw.world, worldJson: lw.raw[0], raw: lw.raw[1], info: { patches: [] } };
        let e;
        try {
            const s = snapshots.build(`${lw.id}\u0000${lw.version}`, ...lw.raw, changes, now);
            e = changedCache.get(s.key);
            if (e === undefined) {
                e = { w: build_world(s.wj, s.raw), worldJson: s.wj, raw: s.raw, info: s.info, key: s.key, expires: s.expires };
            }
            changedCache.delete(s.key);
            changedCache.set(s.key, e);
            if (explain && e.info.failed?.length) {
                // Why each skipped change is inactive depends on the full list and the clock (an off change and an expired
                // one can leave the same active list), so it's worked out per (changes, now), on a copy.
                const xk = `${s.key}\u0000${now}\u0000${crypto.createHash('sha1').update(stableJson(changesIn)).digest('base64url')}`;
                let failed = explained.get(xk);
                if (!failed) { failed = e.info.failed.map(f => ({ ...f })); explainInactive(wid, changesIn, now, { failed }); explained.set(xk, failed); while (explained.size > 64) explained.delete(explained.keys().next().value); }
                e = { ...e, info: { ...e.info, failed } };
            }
        } catch (err) {
            if (err instanceof WorldError) throw new HttpError(400, { error: err.message });
            throw err;
        }
        while (changedCache.size > 32) changedCache.delete(changedCache.keys().next().value);
        return e;
    }
    /** The game date `t` seconds in, for notes ("Tue 12 Apr 1247, 08:00 (morning)"). */
    const gameDate = (wid, t) => { try { const tm = get_world(wid).time(); return shortDate(dateAt(t, tm.start_date, tm.calendar)); } catch { return `${t}s`; } };
    const msgRef = c => (c?._msg === null || c?._msg === undefined ? 'a patch' : `message #${c._msg}`);
    /** What a temporary op was about ("Guest Room 1"), by name. */
    const opSubject = (wid, op) => {
        if (op?.name && (op.op === 'create_place' || op.op === 'create_subregion' || op.op === 'create_region')) return op.name;
        const a = op?.loc ?? op?.into ?? op?.area ?? (Array.isArray(op?.locs) ? op.locs[0] : null);
        if (typeof a === 'string') { try { const w = changed_for(wid, [], null, false).w, l = w.locations.get(a); if (l) return World.place_label(l.name, w.sub_of(l).name); } catch { /* the address then */ } return a; }
        return 'a temporary change';
    };
    /** A change whose ops ran out at `now`: {text, lasted}, or null. text is the bookkeeping line for the log, cards and
     *  Activity ("Guest Room 1 expired at <date> (lasted 1h, from message #5)"); lasted is how long it was set to last, in
     *  seconds. The model never gets text: the client words the plain fact from lasted (narration.ended). */
    function expiredInfo(wid, c, now) {
        if (now === null || c?.type !== 'patch' || !Array.isArray(c.ops)) return null;
        const op = c.ops.find(o => !opActive(o, c, now));
        if (!op) return null;
        let lasted; try { lasted = parseLasts(op.lasts); } catch { return null; }
        const end = Number(c.at) + lasted;
        return { text: `${opSubject(wid, op)} expired at ${gameDate(wid, end)} (lasted ${op.lasts}, from ${msgRef(c)})`, lasted };
    }
    const expiredText = (wid, c, now) => expiredInfo(wid, c, now)?.text ?? null;
    /** Changes the replay skipped because something they built on is inactive (expired, turned off, or itself skipped):
     *  marked `inactive` with a plain note naming the cause, nearest first. Ones that fail on their own keep the raw error. */
    function explainInactive(wid, changesIn, now, info) {
        const all = changesIn.map(c => (c?.off === true ? { ...c, off: false } : c));
        const keyOf = c => `${c?._msg ?? null}\u0000${c?.id ?? null}`;
        const fails = list => { try { return new Set((changed_for(wid, list, null, false).info.failed ?? []).map(f => `${f.msg ?? null}\u0000${f.id ?? null}`)); } catch { return null; } };
        const own = fails(all);
        if (!own) return;
        const pos = new Map(changesIn.map((c, i) => [keyOf(c), i]));
        const notes = new Map(); // changesIn index -> note, for the chain
        const sorted = [...info.failed].sort((x, y) => (pos.get(`${x.msg ?? null}\u0000${x.id ?? null}`) ?? 0) - (pos.get(`${y.msg ?? null}\u0000${y.id ?? null}`) ?? 0));
        for (const f of sorted) {
            const k = `${f.msg ?? null}\u0000${f.id ?? null}`, i = pos.get(k);
            if (i === undefined || own.has(k)) continue;
            const without = (j, c) => fails(all.map((x, n) => (n === j ? c : x)))?.has(k);
            let note = null;
            for (let j = i - 1; j >= 0 && !note; j--) {
                const c = changesIn[j];
                if (notes.has(j) && without(j, { ...all[j], off: true })) note = `depends on ${msgRef(c)}`;
                else if (c?.off === true && without(j, { ...all[j], off: true })) note = `depends on ${msgRef(c)}, which is turned off`;
                else if (now !== null && c?.type === 'patch' && Array.isArray(c.ops) && c.ops.some(o => !opActive(o, c, now))) {
                    const ops = c.ops.filter(o => opActive(o, c, now));
                    if (without(j, ops.length ? { ...all[j], ops } : { ...all[j], off: true })) note = `depends on ${expiredText(wid, c, now).replace(' expired at ', ', which expired at ')}`;
                }
            }
            if (!note) continue;
            notes.set(i, note);
            Object.assign(f, { inactive: `Inactive: ${note}`, ...(now !== null && /expired at/.test(note) ? { expired_dependency: true } : {}) });
        }
    }
    const world_for = (wid, changes, now = null) => changed_for(wid, changes, now).w;

    const step = (world, loc, direction) => {
        const wanted = strip(direction).toLowerCase();
        const e = loc.exits.find(x => x.direction.toLowerCase() === wanted);
        return e && !e.blocked ? world.get(e.to) : null;
    };
    const exitAt = (loc, direction) => loc.exits.find(x => x.direction.toLowerCase() === strip(direction).toLowerCase()) ?? null;
    const blockedError = (loc, e) => `The ${e.direction} exit from ${loc.name} is ${e.barrier.openable ? 'locked' : 'blocked'}.`;
    const stepSeconds = (world, loc, direction) => {
        const wanted = strip(direction).toLowerCase();
        const e = loc.exits.find(x => x.direction.toLowerCase() === wanted);
        return e ? world.travel_seconds(e, loc) : 0;
    };
    const find = (world, address) => {
        const loc = world.get(address);
        if (loc === null) throw new HttpError(404, `Unknown location ${repr(address)}. Addresses look like 'region:subregion/location'.`);
        return loc;
    };

    /** Open a folder in the system file browser (WORLDSCRAWL_NO_OPEN=1 skips it, for tests). */
    function openPath(p) {
        if (env.WORLDSCRAWL_NO_OPEN) return;
        const cmd = process.platform === 'win32' ? 'explorer' : process.platform === 'darwin' ? 'open' : 'xdg-open';
        try {
            const child = spawn(cmd, [p], { detached: true, stdio: 'ignore', windowsHide: false });
            child.on('error', e => log.warning(`open-folder: could not start ${cmd} (${e.message})`));
            child.unref();
        } catch (e) { log.warning(`open-folder: could not start ${cmd} (${e.message})`); }
    }
    const state = { worlds, defaultId, openPath, rootDir };

    const routes = {
        'GET /health': ({ q }) => {
            const lw = get_world(q('world')), w = lw.world;
            return { ok: true, world: lw.id, map_version: lw.version, regions: w.regions.size, locations: w.locations.size, subregions: w.subregions.size, start: w.start };
        },
        'GET /cache': () => ({ ...snapshots.info(), built: changedCache.size }),
        'POST /cache/clear': () => { const checkpoints = snapshots.clear(), built = changedCache.size; changedCache.clear(); explained.clear(); return { cleared: true, checkpoints, built }; },
        'POST /open-folder': ({ q }) => {
            if (rootDir === null) throw new HttpError(400, 'No worlds folder (single WORLDSCRAWL_WORLD_DIR mode).');
            const base = fs.realpathSync(rootDir), world = q('world');
            const p = world === null || world === '' ? base : fs.realpathSync(get_world(world).root);
            const rel = path.relative(base, p);
            if (p !== base && (!rel || rel.startsWith('..') || path.isAbsolute(rel))) throw new HttpError(400, 'Refusing to open a folder outside worlds/.');
            state.openPath(p);
            return { opened: p };
        },
        'GET /worlds': () => {
            rescan(); // folders added/removed by hand show up without a restart
            return { default: defaultId, worlds: [...worlds.values()].map(lw => lw.info()) };
        },
        'GET /cast': ({ q }) => {
            const lw = get_world(q('world'));
            const places = worldPlaces(lw.world);
            return { world: lw.id, npcs: lw.cast.npcs, problems: lw.cast.problems, places: [...places.addresses], place_names: places.names, place_labels: places.labels, subs: places.subs, regions: places.regions, elsewhere: places.elsewhere, private_places: places.privates, anatomy: ANATOMY, silhouette: SILHOUETTE, catalog: lw.catalog.data, catalog_problems: lw.catalog.problems };
        },
        'POST /cast/places': ({ q, body }) => { // the live map's places: the world with this chat's changes applied
            needBody(body);
            const places = worldPlaces(world_for(q('world'), field(body, 'changes', 'list', []), nowOf(body)));
            return { places: [...places.addresses], place_names: places.names, place_labels: places.labels, subs: places.subs, regions: places.regions, elsewhere: places.elsewhere, private_places: places.privates };
        },
        'POST /cast/export': ({ q, body }) => {
            needBody(body);
            const lw = get_world(q('world'));
            const npc = isObj(body.npc) ? body.npc : body.record;
            if (!isObj(npc)) bad('npc', 'Input should be a valid dictionary', npc ?? null);
            let wrote;
            try { wrote = writeCastNpc(lw.root, npc, { update: body.update === true }); } catch (e) { throw new HttpError(422, e.message); }
            const fresh = new LoadedWorld(lw.id, lw.root);
            worlds.set(lw.id, fresh);
            return { ok: true, id: wrote.id, file: wrote.file, renamed: wrote.renamed, updated: wrote.updated, record: wrote.record, map_version: fresh.version };
        },
        // The cast editor (phase 1.5): stateless saves of one cast file each. Places are checked against the base world.
        'POST /cast/save': ({ q, body }) => {
            needBody(body);
            const lw = get_world(q('world'));
            if (!isObj(body.npc)) bad('npc', 'Input should be a valid dictionary', body.npc ?? null);
            const original = typeof body.original === 'string' && body.original ? body.original : null;
            const originalFile = typeof body.original_file === 'string' && body.original_file ? body.original_file : null;
            let wrote;
            try { wrote = saveCastNpc(lw.root, body.npc, { original, originalFile, places: worldPlaces(lw.world).addresses, nearIndex: nearIndexFrom(lw.world) }); } catch (e) { throw new HttpError(422, e.message); }
            const fresh = new LoadedWorld(lw.id, lw.root);
            worlds.set(lw.id, fresh);
            return { ok: true, id: wrote.id, file: wrote.file, record: wrote.record, warnings: wrote.warnings ?? [], map_version: fresh.version };
        },
        // P1c: "Play as my persona" (the Start button's popup): the persona's cast card, whose id is the persona's name slugged,
        // from the SillyTavern persona's name and description. An existing card with that id is returned untouched, never edited.
        // A saved world with no cast folder gets one.
        'POST /cast/persona': ({ q, body }) => {
            needBody(body);
            const lw = get_world(q('world'));
            let wrote;
            try { wrote = savePersonaCard(lw.root, { name: typeof body.name === 'string' ? body.name : '', description: typeof body.description === 'string' ? body.description : '' }, { places: worldPlaces(lw.world).addresses, nearIndex: nearIndexFrom(lw.world) }); } catch (e) { throw new HttpError(422, e.message); }
            const fresh = new LoadedWorld(lw.id, lw.root);
            worlds.set(lw.id, fresh);
            return { ok: true, id: wrote.id, file: wrote.file, created: wrote.created, record: wrote.record, map_version: fresh.version };
        },
        'POST /cast/delete': ({ q, body }) => {
            needBody(body);
            const lw = get_world(q('world'));
            let gone;
            try { gone = deleteCastNpc(lw.root, { id: typeof body.id === 'string' ? body.id : null, file: typeof body.file === 'string' ? body.file : null }); } catch (e) { throw new HttpError(404, e.message); }
            const fresh = new LoadedWorld(lw.id, lw.root);
            worlds.set(lw.id, fresh);
            return { ok: true, file: gone.file, map_version: fresh.version };
        },
        // The garment catalog (LD-7 M3b slice 1): the merged catalog, and custom garments saved to the world's own catalog
        // (worlds/<w>/catalog/garments/<category>.json). The Tools-menu garment wizard (slice 2, plugin/ui/garmentwizard.mjs) and off-screen redressing
        // (slice 3) call these. Problems come back as {detail: {error, problems}}: 422 invalid, 409 taken, 404 missing.
        'GET /catalog': ({ q }) => catalogInfo(get_world(q('world'))),
        'POST /catalog/check': ({ q, body }) => {
            needBody(body);
            const lw = get_world(q('world'));
            const problems = checkCustomGarment(lw.catalog.data, garmentReq(body));
            return { ok: !problems.length, problems };
        },
        'POST /catalog/save': ({ q, body }) => {
            needBody(body);
            const lw = get_world(q('world'));
            let saved;
            try { saved = saveGarment(lw.root, lw.catalog.data, { ...garmentReq(body), update: body.update === true, override: body.override === true }); } catch (e) { throw catalogHttp(e); }
            const fresh = new LoadedWorld(lw.id, lw.root);
            worlds.set(lw.id, fresh);
            return { ok: true, ...saved, source: fresh.catalog.data.sources[saved.id] ?? null, map_version: fresh.version };
        },
        'POST /catalog/delete': ({ q, body }) => {
            needBody(body);
            const lw = get_world(q('world'));
            let gone;
            try { gone = deleteGarment(lw.root, typeof body.id === 'string' ? body.id : ''); } catch (e) { throw catalogHttp(e); }
            const fresh = new LoadedWorld(lw.id, lw.root);
            worlds.set(lw.id, fresh);
            return { ok: true, ...gone, restored: fresh.catalog.data.sources[gone.id] ?? null, map_version: fresh.version };
        },
        'POST /catalog/roll': ({ q, body }) => {
            needBody(body);
            const lw = get_world(q('world'));
            const tags = [...field(body, 'tags', 'strs', []), ...(Array.isArray(lw.raw[0].outfit_tags) ? lw.raw[0].outfit_tags.filter(t => typeof t === 'string') : [])];
            const style = field(body, 'style', 'str?', null) ?? lw.outfitStyle;
            const palette = has(body, 'palette') ? (body.palette === false ? false : field(body, 'palette', 'str?', null)) : null;
            const preset = field(body, 'preset', 'str?', null);
            const rerolls = field(body, 'rerolls', [0, 1e6], 0);
            const npcId = field(body, 'npc', 'str?', null);
            const seed = has(body, 'seed') && body.seed !== null ? String(field(body, 'seed', 'str')) : outfitSeed(lw.id, npcId ?? '', rerolls);
            if (typeof style === 'string' && !lw.catalog.data.styles[style]) throw new HttpError(422, { error: 'unknown_style', problems: ['no style preset "' + style + '" (' + Object.keys(lw.catalog.data.styles).join(', ') + ')'] });
            if (typeof palette === 'string' && !lw.catalog.data.palettes[palette]) throw new HttpError(422, { error: 'unknown_palette', problems: ['no palette "' + palette + '"'] });
            if (preset !== null && preset !== 'auto' && !lw.catalog.data.presets[preset]) throw new HttpError(422, { error: 'unknown_preset', problems: ['no outfit preset "' + preset + '" (' + Object.keys(lw.catalog.data.presets).join(', ') + ', or "auto")'] });
            const out = rollOutfit({ catalog: lw.catalog.data, anatomy: ANATOMY, silhouette: SILHOUETTE, kind: field(body, 'kind', 'str?', null) ?? 'human', style, tags, exclude: field(body, 'exclude', 'strs', []), palette, preset, seed });
            return { ok: true, world: lw.id, rerolls, ...out };
        },
        'GET /start': ({ q }) => { const w = get_world(q('world')).world; return w.to_dict(w.get(w.start)); },
        'GET /rooms': ({ q }) => {
            const w = get_world(q('world')).world;
            const wanted = [...new Set((q('addresses') ?? '').split(',').map(strip).filter(Boolean))];
            const found = wanted.map(a => [a, w.get(a)]);
            return { start: w.to_dict(w.get(w.start)), rooms: found.filter(([, l]) => l !== null).map(([, l]) => w.to_dict(l)), unknown: found.filter(([, l]) => l === null).map(([a]) => a) };
        },
        'POST /rooms': ({ q, body }) => { // the same, with this chat's changes (map patches) applied
            needBody(body);
            const w = world_for(q('world'), field(body, 'changes', 'list', []), nowOf(body));
            const wanted = [...new Set(field(body, 'addresses', 'strs', []).map(strip).filter(Boolean))];
            const found = wanted.map(a => [a, w.get(a)]);
            return { start: w.to_dict(w.get(w.start)), rooms: found.filter(([, l]) => l !== null).map(([, l]) => w.to_dict(l)), unknown: found.filter(([, l]) => l === null).map(([a]) => a) };
        },
        // Map patches. context: what the model needs to write one; preview: check one (never stamped by the server).
        'POST /patch/context': ({ q, body }) => {
            needBody(body);
            const e = changed_for(q('world'), field(body, 'changes', 'list', []), nowOf(body));
            const at = field(body, 'location', 'str'), wanted = field(body, 'rooms', 'strs', []);
            const loc = find(e.w, at), sub = e.w.sub_of(loc);
            const inSub = [...e.w.locations.values()].filter(l => e.w.sub_of(l) === sub);
            const near = new Set(inSub.map(l => l.address));
            for (const l of inSub) for (const x of l.exits) near.add(x.to);
            const outline = [...near].map(a => e.w.get(a)).filter(Boolean).map(l => ({ address: l.address, name: l.name, area: `${l.address.split('/')[0]}`, area_name: e.w.sub_of(l).name,
                exits: l.exits.map(x => ({ direction: x.direction, to: x.to, ...(x.barrier ? { door: x.blocked ? 'blocked' : x.barrier.locked ? 'locked' : 'door' } : {}) })) }));
            const raw = structuredClone(e.raw); normalizeRefs(raw);
            const rooms = {};
            for (const a of wanted) { const r = getRoom(raw, a); if (r) rooms[a] = r; }
            // One step beyond the change: neighbors of every changed room, and of every room in a changed area.
            const affected = [...e.w.locations.keys()].filter(a => wanted.includes(a) || wanted.some(x => !x.includes('/') && (a.startsWith(`${x}/`) || (!x.includes(':') && a.startsWith(`${x}:`)))));
            const neighbors = neighborsOf(e.w, affected);
            // Old-name search: the changed places' names anywhere else in the world's text (rooms, areas, NPCs...).
            const areaName = x => { const [r0, s0] = x.split(':'); return (s0 ? e.raw[r0]?.subregions?.[s0] : e.raw[r0])?.name; };
            const names = [...affected.filter(a => wanted.includes(a)).map(a => e.w.get(a)?.name), ...wanted.filter(x => !x.includes('/')).map(areaName)].filter(Boolean);
            const mentions = mentionsOf(e.raw, names, new Set([...affected, ...wanted]));
            return { location: loc.address, area: loc.address.split('/')[0], area_name: sub.name, region_name: e.w.regions.get(loc.address.split(':')[0])?.name ?? '', outline, rooms, neighbors, mentions,
                areas: Object.fromEntries(wanted.filter(a => !a.includes('/')).map(a => { const [r, s2] = a.split(':'); const o = s2 ? raw[r]?.subregions?.[s2] : raw[r]; return [a, o ? { name: o.name, lore: o.lore ?? '' } : null]; })) };
        },
        // A discovery (a room behind a door the description only mentions): the room, its neighbors one step out, and
        // the subregion and region notes, for the model call that writes the new room.
        'POST /discover/context': ({ q, body }) => {
            needBody(body);
            const e = changed_for(q('world'), field(body, 'changes', 'list', []), nowOf(body));
            const loc = find(e.w, field(body, 'location', 'str')), sub = e.w.sub_of(loc), [rid, sid] = loc.address.split(/[:/]/);
            const reg = e.raw[rid] ?? {}, subRaw = reg.subregions?.[sid] ?? {};
            return { location: loc.address, name: loc.name, description: loc.description ?? '', expandable: loc.expandable !== false,
                exits: loc.exits.map(x => ({ direction: x.direction, to: x.to, ...(x.description ? { description: x.description } : {}) })),
                neighbors: neighborsOf(e.w, [loc.address]), area: `${rid}:${sid}`, area_name: sub.name, area_notes: subRaw.lore ?? '',
                region: rid, region_name: reg.name ?? rid, region_notes: reg.lore ?? '' };
        },
        'POST /patch/preview': ({ q, body }) => {
            needBody(body);
            const e = changed_for(q('world'), field(body, 'changes', 'list', []), nowOf(body));
            const patch = field(body, 'patch', 'dict?');
            if (!patch) bad('patch', 'Input should be a valid dictionary', patch);
            const raw = structuredClone(e.raw);
            let r, wa;
            try { r = applyPatch(raw, { ...patch, at: nowOf(body) ?? 0 }, { now: null, where: 'patch', dropNoops: true, world: e.worldJson }); wa = build_world(e.worldJson, raw); } catch (err) {
                if (err instanceof PatchError || err instanceof WorldError) throw new HttpError(400, { error: err.message, ...(err.choices ? { choices: err.choices, key: err.key } : {}), ...(err.clash ? { clash: err.clash } : {}) });
                throw err;
            }
            const before = structuredClone(e.raw); normalizeRefs(before);
            const touched = [...new Set(r.touched)];
            const areaOf = (src, a) => { const [rid, sid] = a.split(':'); const o = sid ? src[rid]?.subregions?.[sid] : src[rid]; return o ? { name: o.name ?? a, lore: o.lore ?? '', area: true } : null; };
            const pick = src => Object.fromEntries(touched.map(a => [a, a.includes('/') ? getRoom(src, a) : areaOf(src, a)]));
            return { ok: true, ops: r.ops, noops: r.noops, summary: r.summary, relocate: r.relocate, inherit: inheritNotes(e.w, wa, r.relocate), names: moveNames(e.w, wa, r.relocate), touched: [...new Set(r.touched)], before: pick(before), after: pick(raw) };
        },
        'POST /changes/status': ({ q, body }) => {
            // Which stored changes can't apply any more (skipped one by one in the replay; the map never breaks).
            needBody(body);
            const e = changed_for(q('world'), field(body, 'changes', 'list', []), nowOf(body));
            return { failed: e.info.failed ?? [] };
        },
        'POST /changes/dependents': ({ q, body }) => {
            // Before turning change #index off: later changes that would fail without it (hard), and later ones that
            // touched the same rooms/areas/exits (overlaps: "may depend on").
            needBody(body);
            const wid = q('world'), changes = field(body, 'changes', 'list', []), now = nowOf(body);
            const index = body.index;
            if (!Number.isInteger(index) || index < 0 || index >= changes.length) throw new HttpError(400, { error: '"index" must point at a change' });
            const run = list => { const info = { patches: [] }; apply_changes(...get_world(wid).raw, list, { now, info, lenient: true }); return info; };
            const base = run(changes);
            const without = run(changes.map((c, i) => (i === index ? { ...c, off: true } : c)));
            const failedBefore = new Set((base.failed ?? []).map(f => f.index));
            const ref = (c, i) => ({ index: i, msg: c?._msg ?? null, id: c?.id ?? null, note: c?.note ?? '', summary: c?.summary ?? [] });
            const hard = (without.failed ?? []).filter(f => f.index > index && !failedBefore.has(f.index)).map(f => ({ ...ref(changes[f.index], f.index), error: f.error }));
            const keysOf = c => { const out = new Set(); for (const o of c?.ops ?? []) { for (const a of [o.loc, o.into, o.area, o.to, ...(Array.isArray(o.locs) ? o.locs : [])]) if (typeof a === 'string' && a) out.add(a);
                if (o.loc && o.direction) out.add(`${o.loc}|${String(o.direction).toLowerCase()}`); }
                for (const a of [c?.from, c?.to, c?.address]) if (typeof a === 'string') out.add(a);
                if (c?.from && c?.direction) out.add(`${c.from}|${String(c.direction).toLowerCase()}`);
                for (const p of base.patches.filter(p => p.index === changes.indexOf(c))) for (const t of p.touched ?? []) out.add(t);
                return out; };
            const mine = keysOf(changes[index]), hardIdx = new Set(hard.map(h => h.index));
            const overlaps = changes.map((c, i) => [c, i]).filter(([c, i]) => i > index && c?.off !== true && !hardIdx.has(i) && [...keysOf(c)].some(k => mine.has(k))).map(([c, i]) => ref(c, i));
            return { hard, overlaps };
        },
        'POST /aftermath': ({ q, body }) => {
            // The one-time "what just happened" facts: the room the narrator last described (the map as it saw it) against
            // the map now. Data only (R5 N7): the extension words the line from its narration.aftermath_* prompts.
            // { kind: 'none' } when nothing changed around the party without narration. Derived, never stored.
            needBody(body);
            const wid = q('world'), then = isObj(body.then) ? body.then : {};
            const thenChanges = Array.isArray(then.changes) ? then.changes : [], thenNow = typeof then.now === 'number' ? then.now : null;
            const was = typeof then.address === 'string' ? then.address : null, at = field(body, 'address', 'str');
            const now = nowOf(body), changes = field(body, 'changes', 'list', []);
            if (!was) return { kind: 'none' };
            let wThen, wNow;
            try { wThen = changed_for(wid, thenChanges, thenNow, false).w; wNow = changed_for(wid, changes, now).w; } catch { return { kind: 'none' }; }
            const old = wThen.locations.get(was), here = wNow.locations.get(at);
            if (!old || !here) return { kind: 'none' };
            const label = (w, l) => World.place_label(l.name, w.sub_of(l).name);
            let why = 'a map change was turned off or undone';
            try { if (now !== null && changed_for(wid, changes, null, false).w.locations.has(was) && !wNow.locations.has(was)) why = 'a temporary change ended'; } catch { /* keep */ }
            const nowRoom = wNow.locations.get(was);
            if (!nowRoom) {
                if (now !== null) try { if (changed_for(wid, changes, null, false).w.locations.has(was)) why = 'a temporary change ended'; } catch { /* keep */ }
                return { kind: 'gone', gone: was, gone_name: label(wThen, old), place_name: label(wNow, here), why };
            }
            if (was !== at) return { kind: 'none' };
            const keep = new Set(nowRoom.exits.map(x => x.direction.toLowerCase()));
            const lost = old.exits.filter(x => !keep.has(x.direction.toLowerCase())).map(x => x.direction);
            if (!lost.length) return { kind: 'none' };
            if (now !== null) try { const nc = changed_for(wid, changes, null, false).w.locations.get(was); if (nc && lost.every(d => nc.exits.some(x => x.direction.toLowerCase() === d.toLowerCase()))) why = 'a temporary change ended'; } catch { /* keep */ }
            return { kind: 'lost_exits', lost, place_name: label(wNow, nowRoom), why };
        },
        'POST /resolve': ({ q, body }) => {
            // Blanket position resolver: any stored location -> a real room of the effective map.
            // One address (the player, as every existing caller sends) or `actors`: {actorId: address}, all against
            // the same built world. The snapshot cache makes that one world; a second actor does not replay it.
            needBody(body);
            const wid = q('world'), changes = field(body, 'changes', 'list', []), now = nowOf(body);
            const histOf = list => (Array.isArray(list) ? list.filter(h => typeof h === 'string').slice(0, 200) : []);
            const e = changed_for(wid, changes, now);
            const all = changed_for(wid, changes, null);
            const before = a => {
                if (now !== null && all.w.locations.has(a)) return all.w; // a temporary change ran out: the room as it was before
                // Turned-off changes count here: a room made by a change that is now off (a discovery) still had real exits.
                const onAgain = changes.map(c => (c?.off ? { ...c, off: false } : c));
                for (let k = changes.length - (changes.some(c => c?.off) ? 0 : 1); k >= 0; k--) { let pw; try { pw = changed_for(wid, onAgain.slice(0, k), null).w; } catch { continue; } if (pw.locations.has(a)) return pw; }
                return null;
            };
            const one = (address, since, history) => {
                const r = resolvePosition(e.w, address, { relocate: { ...relocateMap(e.info.patches), ...relocateMap(e.info.patches, since) }, // every active move applies forward, whenever the position was stamped (a moved place is the same place)
                    allRelocate: relocateMap(changes.map((c, i) => all.info.patches.find(p => p.index === i) ?? (c?.type === 'patch' && c.relocate && typeof c.relocate === 'object' ? { relocate: c.relocate } : null)).filter(Boolean)), before, history });
                const loc = e.w.locations.get(r.address);
                // A temporary change ran out under this actor (the room exists with no clock): "the passage seals behind you".
                if (r.moved && now !== null && all.w.locations.has(address)) r.expired = true;
                if (r.expired) {
                    // For the narrated exit: the room that ran out (name, description), the change that made it, and the places
                    // its exits still reach now (the way they came in first: the default).
                    const old = all.w.locations.get(address);
                    const made = changes.map((c, i) => [c, i]).reverse().find(([c]) => c?.type === 'patch' && Array.isArray(c.ops) && c.ops.some(o => !opActive(o, c, now)
                        && (o.op === 'create_place' ? `${o.area}/${o.id}` === address || address.endsWith(`/${o.id}`) : [o.loc, o.into, ...(Array.isArray(o.locs) ? o.locs : [])].includes(address))));
                    r.expired_room = { address, name: old ? World.place_label(old.name, all.w.sub_of(old).name) : address, description: old?.description ?? '',
                        ...(made ? { change: { msg: made[0]._msg ?? null, note: made[0].note ?? '', summary: made[0].summary ?? (all.info.patches ?? []).filter(p => p.msg === (made[0]._msg ?? null) && p.id === (made[0].id ?? null)).flatMap(p => p.summary ?? []), ...(expiredInfo(wid, made[0], now) ? { ended: expiredInfo(wid, made[0], now).text, lasted: expiredInfo(wid, made[0], now).lasted } : {}) } } : {}) };
                    const seen = new Set();
                    r.options = (old?.exits ?? []).filter(x => e.w.locations.has(x.to) && !seen.has(x.to) && seen.add(x.to))
                        .map(x => { const l = e.w.locations.get(x.to); return { address: x.to, direction: x.direction, name: World.place_label(l.name, e.w.sub_of(l).name) }; })
                        .sort((x, y) => (x.address === r.address ? -1 : y.address === r.address ? 1 : 0));
                }
                return { ...r, name: loc?.name ?? r.address, display_name: loc ? World.place_label(loc.name, e.w.sub_of(loc).name) : r.address };
            };
            if (isObj(body.actors)) {
                const sinceOf = id => (isObj(body.sinces) && typeof body.sinces[id] === 'number' ? body.sinces[id] : (typeof body.since === 'number' ? body.since : null));
                const actors = {};
                for (const [id, address] of Object.entries(body.actors)) {
                    if (typeof id !== 'string' || !id || typeof address !== 'string' || !address) continue;
                    const history = histOf(isObj(body.histories) ? body.histories[id] : []); // P1b-2: actors are cast ids; no 'player' actor
                    actors[id] = one(address, sinceOf(id), history);
                }
                return { actors };
            }
            const address = field(body, 'address', 'str');
            const since = typeof body.since === 'number' ? body.since : null;
            return one(address, since, histOf(body.history));
        },
        'POST /move': ({ q, body }) => {
            needBody(body);
            const from = field(body, 'from', 'str'), direction = field(body, 'direction', 'str'), changes = field(body, 'changes', 'list', []);
            const w = world_for(q('world'), changes, nowOf(body));
            const loc = find(w, from), to = step(w, loc, direction);
            if (to !== null) { log.info(`move ${loc.address} -${strip(direction)}-> ${to.address}`); const tr = exitAt(loc, direction)?.traversal; return { ...w.to_dict(to), travel_seconds: stepSeconds(w, loc, direction), ...(tr ? { traversal: tr } : {}) }; }
            const be = exitAt(loc, direction);
            if (be?.blocked) { log.info(`move ${loc.address} -${strip(direction)}-> refused (blocked)`); throw new HttpError(400, { error: blockedError(loc, be), blocked: true, valid_directions: loc.exits.filter(x => !x.blocked).map(x => x.direction) }); }
            log.info(`move ${loc.address} -${strip(direction)}-> refused (no such exit)`);
            throw new HttpError(400, { error: `There is no exit ${repr(direction)} from ${loc.name}.`, valid_directions: loc.exits.map(e => e.direction) });
        },
        'POST /nearby': ({ q, body }) => {
            needBody(body);
            const from = field(body, 'from', 'str'), depth = field(body, 'depth', [1, 6], 3), limit = field(body, 'limit', [1, 40], 12), changes = field(body, 'changes', 'list', []);
            const w = world_for(q('world'), changes, nowOf(body));
            const start = find(w, from);
            const dist = new Map([[start.address, 0]]);
            let frontier = [start];
            for (let d = 1; d <= depth; d++) {
                const nxt = [];
                for (const loc of frontier) for (const e of loc.exits) if (!dist.has(e.to) && w.get(e.to) !== null) { dist.set(e.to, d); nxt.push(w.get(e.to)); }
                frontier = nxt;
            }
            const out = [];
            for (const [a, d] of [...dist].sort((x, y) => x[1] - y[1])) {
                if (d === 0) continue;
                const loc = w.get(a), sub = w.sub_of(loc);
                out.push({ address: a, name: loc.name, area: sub.name, display_name: World.place_label(loc.name, sub.name), summary: World.summary(loc), steps: d });
            }
            return { rooms: out.slice(0, limit) };
        },
        // Read-only inspector (Editor mode in the map window): never writes.
        'GET /inspect/index': ({ q }) => { const lw = get_world(q('world')); return { world: lw.id, map_version: lw.version, ...inspectIndex(lw.world) }; },
        'GET /inspect': ({ q }) => {
            const lw = get_world(q('world')), r = inspect(lw.world, lw.raw, q('target') ?? 'world');
            if (!r) throw new HttpError(404, `Nothing to inspect at ${repr(q('target'))}.`);
            return r;
        },
        'POST /edit/context': ({ q, body }) => { // the map's Edit place / subregion / region form: own values, inherited ones, exits, dropdown lists
            needBody(body);
            const e = changed_for(q('world'), field(body, 'changes', 'list', []), nowOf(body));
            const raw = structuredClone(e.raw); normalizeRefs(raw);
            const r = editContext(e.w, e.worldJson, raw, field(body, 'target', 'str', ''));
            if (!r) throw new HttpError(404, `Nothing to edit at ${repr(field(body, 'target', 'str', ''))}.`);
            return r;
        },
        'POST /edit/outline': ({ q, body }) => { // the wizards' and Move / Delete dialogs' lists, with this chat's changes
            needBody(body);
            const e = changed_for(q('world'), field(body, 'changes', 'list', []), nowOf(body));
            return { regions: outline(e.raw), start_region: e.worldJson?.start_region ?? null };
        },
        'POST /edit/ai-context': ({ q, body }) => { // "Expand with AI": parent notes and the exits' neighbors only
            needBody(body);
            const e = changed_for(q('world'), field(body, 'changes', 'list', []), nowOf(body));
            const raw = structuredClone(e.raw); normalizeRefs(raw);
            return aiContext(raw, field(body, 'area', 'str', ''), field(body, 'rooms', 'list', []).filter(x => typeof x === 'string'));
        },
        'POST /inspect/index': ({ q, body }) => { needBody(body); const lw = get_world(q('world')), e = changed_for(q('world'), field(body, 'changes', 'list', []), nowOf(body)); return { world: lw.id, map_version: lw.version, ...inspectIndex(e.w) }; },
        'POST /inspect': ({ q, body }) => { // with this chat's changes: patched rooms show which message changed them
            needBody(body);
            const now = nowOf(body), e = changed_for(q('world'), field(body, 'changes', 'list', []), now);
            const target = field(body, 'target', 'str', 'world');
            const lw = get_world(q('world'));
            const r = inspect(e.w, [e.worldJson, e.raw], target, e.info.patches, { w: lw.world, raw: lw.raw });
            if (!r) throw new HttpError(404, `Nothing to inspect at ${repr(target)}.`);
            // Turned-off changes and ones that can't apply never touched the map, but stay listed (so they can be turned on
            // again): all of them on the 'changes' view, those whose ops name this place elsewhere.
            const all = field(body, 'changes', 'list', []);
            const names = c => (c?.ops ?? []).some(o => [o.loc, o.area, o.into, ...(Array.isArray(o.locs) ? o.locs : [])].some(a => typeof a === 'string' && (a === target || target.startsWith(`${a}/`) || target.startsWith(`${a}:`) || a.startsWith(`${target}:`) || a.startsWith(`${target}/`))));
            const extra = [];
            for (const c of all) {
                if (c?.type !== 'patch' || !(target === 'changes' || r.kind === 'world' || names(c))) continue;
                const failed = (e.info.failed ?? []).find(f => f.msg === (c._msg ?? null) && f.id === (c.id ?? null));
                if (c.off === true) extra.push({ msg: c._msg ?? null, note: c.note ?? '', id: c.id ?? null, summary: c.summary ?? [], touched: [], relocate: {}, off: true });
                else if (failed) extra.push({ msg: c._msg ?? null, note: c.note ?? '', id: c.id ?? null, summary: c.summary ?? [], touched: [], relocate: {}, failed: failed.error, ...(failed.inactive ? { inactive: failed.inactive } : {}) });
                else if (Array.isArray(c.ops) && c.ops.length && now !== null && c.ops.every(o => !opActive(o, c, now))) extra.push({ msg: c._msg ?? null, note: c.note ?? '', id: c.id ?? null, summary: c.summary ?? [], touched: [], relocate: {}, inactive: `Inactive: ${expiredText(q('world'), c, now)}` });
            }
            if (extra.length) r.changes = [...(r.changes ?? []), ...extra].sort((a, b) => (a.msg ?? -1) - (b.msg ?? -1));
            return r;
        },
        'POST /doors': ({ q, body }) => { // with this chat's changes, so doors on places a change made are found too
            needBody(body); const doors = field(body, 'doors', 'strs'), changes = field(body, 'changes', 'list', []);
            const w = changes.length ? world_for(q('world'), changes, nowOf(body)) : get_world(q('world')).world;
            return { exits: w.door_reveals(doors) };
        },
        'POST /travel': ({ q, body }) => {
            needBody(body);
            const from = field(body, 'from', 'str'), steps = field(body, 'steps', 'strs'), changes = field(body, 'changes', 'list', []);
            const w = world_for(q('world'), changes, nowOf(body));
            let at = find(w, from), stopped = false, reason = null, error = null;
            const pathOut = [], stepTimes = [], traversal = [];
            for (const direction of steps) {
                const nxt = step(w, at, direction);
                if (nxt === null) { stopped = true; reason = 'blocked'; const be = exitAt(at, direction); error = be?.blocked ? blockedError(at, be) : `There is no exit ${repr(direction)} from ${at.name}.`; break; }
                stepTimes.push(stepSeconds(w, at, direction));
                traversal.push(exitAt(at, direction)?.traversal ?? null);
                at = nxt;
                pathOut.push(w.to_dict(at));
            }
            log.info(`travel ${from} steps=${repr(steps)} -> ${at.address} (${pathOut.length}/${steps.length} steps${stopped ? `, stopped: ${reason}` : ''})`);
            return { location: w.to_dict(at), path: pathOut, steps_completed: pathOut.length, steps_requested: steps.length, step_seconds: stepTimes, travel_seconds: stepTimes.reduce((a, b) => a + b, 0), step_traversal: traversal, stopped, reason, ...(error ? { error } : {}) };
        },
        'POST /worlds/render': ({ body }) => render(needBody(body)),
    };

    function render(body) {
        const req = {
            base: field(body, 'base', 'str?', null), id: field(body, 'id', 'str?', null), id_hint: field(body, 'id_hint', 'str?', null),
            name: field(body, 'name', 'str?', null), auto: field(body, 'auto', 'bool', false), overwrite: field(body, 'overwrite', 'bool', false),
            changes: field(body, 'changes', 'list', []), knowledge: field(body, 'knowledge', 'dict?', null),
            elapsed: field(body, 'elapsed', [0, Number.MAX_SAFE_INTEGER], 0), // game seconds since the base world's start_date
        };
        if (rootDir === null) throw new HttpError(400, 'Saving worlds needs a worlds folder (not a single WORLDSCRAWL_WORLD_DIR).');
        const base = get_world(req.base);
        const names = new Set([...worlds.values()].map(lw => strip(lw.name).toLowerCase()));
        let name = strip(req.name || '');
        let over = null, wid;
        if (!name || req.auto) {
            const auto = name || `${base.name} - ${autoStamp()}`;
            name = auto;
            for (let n = 1; names.has(name.toLowerCase());) { n += 1; name = `${auto} (${n})`; }
        } else if (names.has(name.toLowerCase())) {
            over = [...worlds.values()].find(lw => strip(lw.name).toLowerCase() === name.toLowerCase());
            if (!over.living) throw new HttpError(409, `A world named ${repr(name)} already exists and is protected (not a living save). Pick another name.`);
        }
        const taken = new Set([...worlds.keys(), ...fs.readdirSync(rootDir)].map(w => w.toLowerCase()));
        if (over !== null && over.id !== base.id && !req.overwrite) {
            throw new HttpError(409, { error: 'needs_overwrite', world: over.id, name: over.name, message: `A world named ${repr(over.name)} already exists. Add overwrite=true to save over it.` });
        }
        if (over !== null) {
            wid = over.id; name = over.name;
        } else if (req.id !== null) {
            if (!valid_world_id(req.id)) throw new HttpError(400, `Invalid world id ${repr(req.id)} (letters, digits and dashes only).`);
            const existing = [...worlds.values()].find(lw => lw.id.toLowerCase() === req.id.toLowerCase()) ?? null;
            if (existing !== null && existing.living) {
                if (existing.id !== base.id && !req.overwrite) {
                    throw new HttpError(409, { error: 'needs_overwrite', world: existing.id, name: existing.name, message: `World ${repr(existing.id)} already exists. Add overwrite=true to save over it.` });
                }
                over = existing; wid = existing.id; name = existing.name;
            } else if (taken.has(req.id.toLowerCase())) {
                throw new HttpError(409, `World ${repr(req.id)} already exists and is protected (not a living save). Pick another name.`);
            } else {
                wid = req.id;
            }
        } else {
            const stem = slugify(req.id_hint || name);
            wid = stem;
            for (let n = 1; taken.has(wid.toLowerCase());) { n += 1; wid = `${stem}-${n}`; }
        }
        const target = path.join(rootDir, wid);
        let wj, raw, know;
        try {
            [wj, raw] = apply_changes(...base.raw, activeChanges(req.changes, typeof req.now === 'number' ? req.now : (typeof req.elapsed === 'number' ? req.elapsed : null)), { lenient: true });
            wj.name = name;
            wj.living = true; // saves are living: they can be saved over later
            // Bake the clock in the same write as the changes: the saved world starts when this chat's clock is now.
            const { calendar, start_date } = base.time();
            wj.start_date = advanceStart(start_date, req.elapsed, calendar);
            wj.weather_seed = base.world.weather.seed; // a renamed save keeps the same skies
            const newWorld = build_world(wj, raw); // validate before writing anything
            know = req.knowledge !== null ? clean_knowledge(req.knowledge, newWorld) : null;
        } catch (e) {
            if (e instanceof WorldError) throw new HttpError(400, { error: e.message });
            throw e;
        }
        const tmp = fs.mkdtempSync(path.join(rootDir, `.${wid}-`));
        try {
            fs.mkdirSync(path.join(tmp, 'regions'));
            writeJson(path.join(tmp, 'world.json'), wj);
            for (const [rid, data] of Object.entries(raw)) writeJson(path.join(tmp, 'regions', `${rid}.json`), data);
            if (know !== null) writeJson(path.join(tmp, 'knowledge.json'), know);
            const elsewhereFile = path.join(base.root, 'elsewhere.json');
            if (isFile(elsewhereFile)) fs.copyFileSync(elsewhereFile, path.join(tmp, 'elsewhere.json'));
            if (over === null) {
                if (fs.existsSync(target)) throw new HttpError(409, `World ${repr(wid)} already exists.`);
                fs.renameSync(tmp, target);
            } else { // swap: the previous version becomes the one backup in .backups/<id>
                const backups = path.join(rootDir, '.backups');
                fs.mkdirSync(backups, { recursive: true });
                const old = path.join(backups, wid);
                if (fs.existsSync(old)) fs.rmSync(old, { recursive: true, force: true });
                fs.renameSync(target, old);
                try { fs.renameSync(tmp, target); } catch (e) { fs.renameSync(old, target); throw e; } // put the previous version back
            }
        } finally {
            if (fs.existsSync(tmp)) fs.rmSync(tmp, { recursive: true, force: true });
        }
        worlds.set(wid, new LoadedWorld(wid, target));
        for (const k of [...changedCache.keys()]) if (k.split('\u0000')[0] === wid) changedCache.delete(k);
        log.info(`render world ${base.id} -> ${wid} (${req.changes.length} changes${over ? ', saved over the previous version' : ''})`);
        return { ...worlds.get(wid).info(), overwritten: over !== null };
    }

    /** One request. url: path + query relative to the mount point. body: parsed JSON, or undefined when none was sent. */
    function handle(method, url, body) {
        const u = new URL(url, 'http://x');
        const q = k => { const all = u.searchParams.getAll(k); return all.length ? all[all.length - 1] : null; };
        let status = 200, out;
        try {
            let p;
            try { p = decodeURIComponent(u.pathname); } catch { throw new HttpError(400, 'Bad request path.'); }
            p = p.replace(/\/+$/, '') || '/';
            let route = routes[`${method} ${p}`], params = {};
            const m = /^\/location\/(.+)$/.exec(p) ?? null, k = /^\/worlds\/([^/]+)\/knowledge$/.exec(p) ?? null;
            if (!route && m && method === 'GET') { route = ({ q }) => { const w = get_world(q('world')).world; return w.to_dict(find(w, params.address)); }; params.address = m[1]; }
            if (!route && k && method === 'GET') { route = () => ({ knowledge: get_world(params.wid).knowledge }); params.wid = k[1]; }
            if (!route) {
                const known = Object.keys(routes).some(r => r.split(' ')[1] === p) || m || k;
                throw new HttpError(known ? 405 : 404, known ? 'Method Not Allowed' : 'Not Found');
            }
            out = route({ q, body });
        } catch (e) {
            if (e instanceof HttpError) { status = e.status; out = { detail: e.detail }; } else { log.warning(`error: ${e.stack || e}`); status = 500; out = { detail: 'Internal Server Error' }; }
        }
        const headers = {};
        const wid = q('world');
        const lw = wid ? worlds.get(wid) : worlds.get(defaultId);
        if (lw) headers[VERSION_HEADER] = lw.version;
        return { status, headers, body: out };
    }

    return { handle, state, get worlds() { return worlds; }, defaultId };
}
