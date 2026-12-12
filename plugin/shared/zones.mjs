// Body zones: the pure helpers over plugin/catalog/anatomy.json (the data is passed in; nothing here reads a file).
// Zones are for the engine, the files and the editor: a zone name never goes into a prompt. A file holds plain zone ids
// (`eye_l`, `forearm_r`), never a shorthand group such as `feet_all`. Region headings (Head, Arms…) are a UI convenience
// only: clicking one picks its zones, and what is stored is those plain zones.

/** The anatomy a `kind` uses: `data.kinds[kind]` (case and spacing ignored), else `data.default`. */
export function anatomyIdFor(data, kind) {
    const k = String(kind ?? '').trim().toLowerCase();
    const id = (k && data?.kinds?.[k]) || data?.default;
    return data?.anatomies?.[id] ? id : data?.default;
}

/**
 * One anatomy, indexed: {id, label, regions: [{id, label, zones: [{id, label, mirror?, pair?}]}], ids (every zone id in order),
 * byId (Map), regionOf (zone id -> region id)}. Null when the data has no such anatomy.
 */
export function anatomyFor(data, kind) {
    const id = anatomyIdFor(data, kind);
    const raw = data?.anatomies?.[id];
    if (!raw) return null;
    const byId = new Map(), regionOf = new Map(), ids = [];
    for (const r of raw.regions ?? []) for (const z of r.zones ?? []) { byId.set(z.id, z); regionOf.set(z.id, r.id); ids.push(z.id); }
    return { id, label: raw.label ?? id, regions: raw.regions ?? [], ids, byId, regionOf };
}

/** Is `zone` one of this anatomy's zone ids (exact: no groups, no plurals, no case folding)? */
export const isZone = (anatomy, zone) => !!anatomy && typeof zone === 'string' && anatomy.byId.has(zone);

/** The zones in `list` that this anatomy does not have (a group name such as `feet_all` or `forearms` counts as unknown). */
export const unknownZones = (anatomy, list) => (Array.isArray(list) ? list : []).filter(z => !isZone(anatomy, z));

/** The other side of a sided zone (`eye_l` -> `eye_r`); null for a midline zone or an unknown one. */
export const mirrorOf = (anatomy, zone) => anatomy?.byId.get(zone)?.mirror ?? null;

/** A zone's label; the id itself when unknown. */
export const labelOf = (anatomy, zone) => anatomy?.byId.get(zone)?.label ?? String(zone);

/** The region headings for a picker: [{id, label, zones: [ids]}]. */
export const regionHeadings = anatomy => (anatomy?.regions ?? []).map(r => ({ id: r.id, label: r.label, zones: r.zones.map(z => z.id) }));

/**
 * `list` as stored: only strings, trimmed, no repeats, known zones in the anatomy's order, then anything unknown in the order
 * given (so a hand-written typo is kept for the validator to warn about, never silently dropped).
 */
export function normalizeZones(anatomy, list) {
    const seen = new Set(), got = [];
    for (const z of Array.isArray(list) ? list : []) { const t = typeof z === 'string' ? z.trim() : ''; if (t && !seen.has(t)) { seen.add(t); got.push(t); } }
    const known = (anatomy?.ids ?? []).filter(z => seen.has(z));
    return [...known, ...got.filter(z => !isZone(anatomy, z))];
}

/** Toggle one zone in a list. With `symmetrical`, a sided zone and its mirror go together (both on if the clicked one was off). */
export function toggleZone(anatomy, list, zone, { symmetrical = false } = {}) {
    const cur = new Set(Array.isArray(list) ? list : []);
    const group = [zone];
    const m = symmetrical ? mirrorOf(anatomy, zone) : null;
    if (m) group.push(m);
    const turnOn = !cur.has(zone);
    for (const z of group) { if (turnOn) cur.add(z); else cur.delete(z); }
    return normalizeZones(anatomy, [...cur]);
}

/** Toggle a whole region heading: all its zones on unless they all already are. */
export function toggleRegion(anatomy, list, regionId, can = null) {
    const region = anatomy?.regions.find(r => r.id === regionId);
    if (!region) return normalizeZones(anatomy, list);
    const cur = new Set(Array.isArray(list) ? list : []);
    // `can`: only these zones count (a picker limited to some zones: a second click clears the zones it could pick, never waits on ones it cannot)
    const zones = typeof can === 'function' ? region.zones.filter(z => can(z.id)) : region.zones;
    const all = zones.length > 0 && zones.every(z => cur.has(z.id));
    for (const z of zones) { if (all) cur.delete(z.id); else cur.add(z.id); }
    return normalizeZones(anatomy, [...cur]);
}

/** A short phrase for a list: both sides of a pair read as its plural ("Eyes"), everything else by label; "Anywhere" when empty. */
export function describeZones(anatomy, list, empty = 'Anywhere') {
    const zs = normalizeZones(anatomy, list);
    if (!zs.length) return empty;
    const set = new Set(zs), done = new Set(), out = [];
    for (const z of zs) {
        if (done.has(z)) continue;
        const info = anatomy?.byId.get(z);
        const m = info?.mirror;
        if (m && set.has(m) && info.pair) { done.add(z); done.add(m); out.push(info.pair); continue; }
        done.add(z);
        out.push(info?.label ?? z);
    }
    return out.join(', ');
}

/**
 * The anatomy file's own checks (a test and the server's load run it): 48 or more zones, ids unique and lowercase, every
 * `mirror` is a zone whose mirror points back, a sided id ends in `_l` or `_r` and has a mirror, the default and every kind
 * point at a real anatomy. Returns the list of problems (empty when fine).
 */
export function checkAnatomy(data) {
    const bad = [];
    if (!data || typeof data !== 'object') return ['anatomy data is not an object'];
    if (!data.anatomies || !data.anatomies[data.default]) bad.push(`default anatomy "${data.default}" is missing`);
    for (const [k, v] of Object.entries(data.kinds ?? {})) if (!data.anatomies?.[v]) bad.push(`kind "${k}" points at the missing anatomy "${v}"`);
    for (const [aid, a] of Object.entries(data.anatomies ?? {})) {
        const ids = new Map();
        for (const r of a.regions ?? []) for (const z of r.zones ?? []) {
            if (!/^[a-z]+(?:_[a-z]+)*$/.test(z.id ?? '')) bad.push(`${aid}: zone id "${z.id}" must be lowercase words joined by _`);
            if (ids.has(z.id)) bad.push(`${aid}: zone "${z.id}" is listed twice`);
            ids.set(z.id, z);
            if (!z.label) bad.push(`${aid}: zone "${z.id}" has no label`);
        }
        for (const [id, z] of ids) {
            const sided = /_[lr]$/.test(id);
            if (sided && !z.mirror) bad.push(`${aid}: sided zone "${id}" has no mirror`);
            if (z.mirror) {
                const other = ids.get(z.mirror);
                if (!other) bad.push(`${aid}: "${id}" mirrors the missing zone "${z.mirror}"`);
                else if (other.mirror !== id) bad.push(`${aid}: "${id}" and "${z.mirror}" do not mirror each other`);
                if (!z.pair) bad.push(`${aid}: sided zone "${id}" has no pair label`);
            }
        }
    }
    return bad;
}
