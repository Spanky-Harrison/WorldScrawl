// Catalog rules and the outfit roller (LD-7 M3b slice 1, proposal §7.9–7.12). Pure: no DOM, Node or fetch; the catalog, the
// anatomy and the random source are passed in. Shared by the server (catalog checks, POST /catalog/roll) and later the
// Tools-menu garment wizard (slice 2) and off-screen redressing (slice 3).
// - Tags are flat words with an optional facet prefix ("class:peasant", "climate:cold", "waterproof").
// - Palettes ({tags, base, accent, under?}) colour a roll; style presets ({modesty: {cover_opaque, feet: {cover, unless}},
//   fallbacks}) are a world's modesty floor for rolls only (never for the player or the editor).
// - The roller is deterministic for a seed: every candidate list is sorted by catalog key before it is scored and picked.
import { anatomyFor } from './zones.mjs';
import { LAYERS } from './outfit.mjs';

/** The tag facets (§7.9). A tag with a colon must use one of these; a tag with none is a free tag. */
export const TAG_FACETS = ['class', 'role', 'climate', 'era', 'genre', 'formality', 'cost', 'cut', 'faction', 'region', 'family', 'style'];
/** Social class, lowest first ("at or above merchant" works by rank). */
export const CLASS_ORDER = ['destitute', 'peasant', 'commoner', 'merchant', 'noble', 'royal'];
/** Cost words, cheapest first. */
export const COST_ORDER = ['cheap', 'common', 'dear', 'luxury'];
/** Soft weights for a matching context tag (§7.10 step 3). */
export const TAG_WEIGHTS = { role: 3, class: 3, formality: 2, faction: 2, region: 2, style: 2, climate: 1, cut: 1 };
/** A free tag that keeps a garment for the roles it names ("uniform": armour, livery): it rolls only for a matching role:. */
export const UNIFORM_TAG = 'uniform';
/** Group names that are not allowed in a modesty list, with the plain zones to write instead (Knarfy t509u). */
export const COMPOSITE_ZONES = {
    crotch: ['groin', 'privates', 'anus'], bust: ['breasts', 'nipples'], feet_all: ['foot_l', 'foot_r', 'toe_l', 'toe_r'],
    torso: ['upper_chest', 'chest', 'breasts', 'nipples', 'abdomen'], chest_all: ['upper_chest', 'chest', 'breasts', 'nipples'],
};
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const strs = v => (Array.isArray(v) ? v.filter(x => typeof x === 'string' && x.trim()).map(x => x.trim()) : []);
const TAG = /^(?:([a-z]+):)?([a-z0-9]+(?:[-_][a-z0-9]+)*)$/;

// ------------------------------------------------------------------ tags
/** {facet, value} of a tag ("class:noble" -> {facet: 'class', value: 'noble'}; "waterproof" -> {facet: '', value: 'waterproof'}). */
export function parseTag(tag) {
    const m = TAG.exec(String(tag ?? '').trim());
    return m ? { facet: m[1] ?? '', value: m[2] } : null;
}
/** The problems with a tag list (empty when fine): lowercase words, a known facet before any colon. */
export function checkTags(tags, label) {
    if (tags === undefined) return [];
    if (!Array.isArray(tags) || tags.some(t => typeof t !== 'string')) return [label + ': "tags" must be a list of words'];
    const p = [];
    for (const t of tags) {
        const pt = parseTag(t);
        if (!pt) p.push(label + ': tag "' + t + '" must be lowercase words, with an optional facet ("class:noble")');
        else if (pt.facet && !TAG_FACETS.includes(pt.facet)) p.push(label + ': tag "' + t + '" has an unknown facet "' + pt.facet + '" (' + TAG_FACETS.join(', ') + ')');
    }
    return p;
}
/** The values of one facet in a tag list. */
export const facetValues = (tags, facet) => strs(tags).map(parseTag).filter(t => t && t.facet === facet).map(t => t.value);
const classRank = v => CLASS_ORDER.indexOf(v);
/** The context's class rank (the highest class: tag it has), or -1 when it names none. */
export const classOf = tags => Math.max(-1, ...facetValues(tags, 'class').map(classRank));

/**
 * May an entry with these tags roll for a context with those tags? Hard rules only: era and genre must match when the entry
 * names one (an entry without any is genre-neutral); class no more than one step away; a "uniform" entry needs one of its
 * roles; any tag in "exclude" rules it out.
 */
export function allowedFor(tags, ctx, exclude = []) {
    const t = strs(tags), c = strs(ctx);
    if (strs(exclude).some(x => t.includes(x))) return false;
    for (const f of ['era', 'genre']) { const mine = facetValues(t, f); if (mine.length && !mine.some(v => facetValues(c, f).includes(v))) return false; }
    const cls = classOf(c), mine = facetValues(t, 'class').map(classRank).filter(r => r >= 0);
    if (cls >= 0 && mine.length && !mine.some(r => Math.abs(r - cls) <= 1)) return false;
    if (t.includes(UNIFORM_TAG) && !facetValues(t, 'role').some(r => facetValues(c, 'role').includes(r))) return false;
    return true;
}
/** Soft score: 1 + the weights of the facet tags the entry shares with the context (+1 per shared free tag). */
export function tagScore(tags, ctx) {
    const c = new Set(strs(ctx));
    let s = 1;
    for (const t of new Set(strs(tags))) { if (!c.has(t)) continue; const pt = parseTag(t); s += pt?.facet ? (TAG_WEIGHTS[pt.facet] ?? 1) : 1; }
    return s;
}

// ------------------------------------------------------------------ the random source
/** A 32-bit FNV-1a hash of a string. */
export function hashString(s) {
    let h = 0x811c9dc5;
    for (const ch of String(s)) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
    return h >>> 0;
}
/** A seeded random source (mulberry32): a function returning [0, 1). The same seed gives the same sequence everywhere. */
export function seededRng(seed) {
    let a = (typeof seed === 'number' ? seed : hashString(seed)) >>> 0;
    return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
/** The seed of an NPC's outfit (§7.10 step 1): world, NPC id and reroll count. */
export const outfitSeed = (world, npcId, rerolls = 0) => [String(world ?? ''), String(npcId ?? ''), 'outfit', String(rerolls | 0)].join('\u0000');
/** One of a key-sorted list of {key, weight}, picked by weight; null when none has weight. */
export function pickWeighted(rng, list) {
    const live = list.filter(x => x.weight > 0);
    const total = live.reduce((n, x) => n + x.weight, 0);
    if (!total) return null;
    let r = rng() * total;
    for (const x of live) { r -= x.weight; if (r < 0) return x; }
    return live[live.length - 1];
}
const byKey = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// ------------------------------------------------------------------ palettes
export const PALETTE_KEYS = ['name', 'about', 'tags', 'base', 'accent', 'under'];
/** The problems with one palette entry; its colors must be catalog colors when the color table is given. */
export function checkPalette(id, p, colors = null) {
    const at = 'palette "' + id + '"';
    if (!isObj(p)) return [at + ' must be an object'];
    const out = [];
    for (const k of Object.keys(p)) if (!PALETTE_KEYS.includes(k)) out.push(at + ': unknown key "' + k + '"');
    if (!Array.isArray(p.base) || !strs(p.base).length) out.push(at + ': "base" must be a list of colors');
    for (const k of ['base', 'accent', 'under']) {
        if (p[k] === undefined) continue;
        if (!Array.isArray(p[k]) || p[k].some(c => typeof c !== 'string')) { out.push(at + ': "' + k + '" must be a list of colors'); continue; }
        if (colors) for (const c of p[k]) if (!Object.prototype.hasOwnProperty.call(colors, c)) out.push(at + ': "' + k + '" names the unknown color "' + c + '"');
    }
    out.push(...checkTags(p.tags, at));
    return out;
}
const PALETTE_FACETS = [['faction', 5], ['region', 4], ['role', 3], ['class', 2]];
/** The palette for a context (§7.11): the most specific tag match wins (faction, region, role, class), else one tagged
 *  "default"; ties are broken by the random source over the key-sorted list. {id, palette} or null. */
export function choosePalette(palettes, ctx, rng) {
    const c = strs(ctx);
    let best = 0, top = [];
    for (const id of Object.keys(isObj(palettes) ? palettes : {}).sort(byKey)) {
        const p = palettes[id];
        if (!isObj(p)) continue;
        let s = 0;
        for (const [f, w] of PALETTE_FACETS) if (facetValues(p.tags, f).some(v => facetValues(c, f).includes(v))) s = Math.max(s, w);
        if (!s && strs(p.tags).includes('default')) s = 1;
        if (!s) continue;
        if (s > best) { best = s; top = [id]; } else if (s === best) top.push(id);
    }
    if (!top.length) return null;
    const id = top.length === 1 ? top[0] : top[Math.floor(rng() * top.length)];
    return { id, palette: palettes[id] };
}

// ------------------------------------------------------------------ style presets (world modesty)
export const STYLE_KEYS = ['name', 'about', 'modesty', 'fallbacks'];
/** The style a world uses: world.json "outfit_style", else "default". */
export const styleOf = worldJson => (typeof worldJson?.outfit_style === 'string' && worldJson.outfit_style.trim() ? worldJson.outfit_style.trim() : 'default');
/** A modesty list entry as zones: a zone id, or the plural name of a sided pair ("feet" = foot_l + foot_r); else null. */
export function expandModesty(an, entry) {
    const e = String(entry ?? '').trim();
    if (!an || !e) return null;
    if (an.byId.has(e)) return [e];
    const pair = an.ids.filter(z => String(an.byId.get(z)?.pair ?? '').toLowerCase() === e.toLowerCase());
    return pair.length ? pair : null;
}
const FEETISH = new Set(['foot_l', 'foot_r', 'toe_l', 'toe_r']);
/**
 * The checks on one style preset (§7.12, t509u): {errors, warnings}. A modesty entry must be a zone or a sided-pair plural; a
 * composite group (crotch, feet_all, a region heading…) is an error naming the zones to write; a feet or toe zone in
 * cover_opaque is a warning (feet belong in the feet rule, which honours "unless"). Fallbacks name catalog garments when given.
 */
export function checkStyle(id, s, anatomy, garments = null) {
    const at = 'style preset "' + id + '"', errors = [], warnings = [];
    if (!isObj(s)) return { errors: [at + ' must be an object'], warnings };
    const an = anatomyFor(anatomy, 'human');
    for (const k of Object.keys(s)) if (!STYLE_KEYS.includes(k)) errors.push(at + ': unknown key "' + k + '"');
    const m = s.modesty ?? {};
    if (!isObj(m)) { errors.push(at + ': "modesty" must be an object'); return { errors, warnings }; }
    const list = (v, label) => {
        if (v === undefined) return;
        if (!Array.isArray(v) || v.some(x => typeof x !== 'string')) { errors.push(at + ': ' + label + ' must be a list of zones'); return; }
        for (const e of v) {
            if (expandModesty(an, e)) continue;
            const region = an?.regions.find(r => r.id === e);
            const zones = COMPOSITE_ZONES[e] ?? region?.zones.map(z => z.id);
            errors.push(at + ': ' + label + ' has "' + e + '"' + (zones ? ', a group: write its zones instead (' + zones.join(', ') + ')' : ', which is not a zone'));
        }
    };
    list(m.cover_opaque, '"cover_opaque"');
    for (const e of strs(m.cover_opaque)) if ((expandModesty(an, e) ?? []).some(z => FEETISH.has(z))) warnings.push(at + ': "' + e + '" in "cover_opaque": feet and toes belong in the feet rule, which honours "unless"');
    if (m.feet !== undefined) {
        if (!isObj(m.feet)) errors.push(at + ': "feet" must be {cover, unless}');
        else { list(m.feet.cover, 'the feet rule'); errors.push(...checkTags(m.feet.unless, at + ' feet rule')); }
    }
    if (s.fallbacks !== undefined) {
        if (!isObj(s.fallbacks)) errors.push(at + ': "fallbacks" must map a zone to an item');
        else for (const [z, f] of Object.entries(s.fallbacks)) {
            if (!expandModesty(an, z)) errors.push(at + ': fallback "' + z + '" is not a zone');
            if (!isObj(f) || typeof f.garment !== 'string') errors.push(at + ': fallback "' + z + '" needs a "garment"');
            else if (garments && !Object.prototype.hasOwnProperty.call(garments, f.garment)) errors.push(at + ': fallback "' + z + '" names the unknown garment "' + f.garment + '"');
        }
    }
    return { errors, warnings };
}
/** The zones a style requires for a context, in anatomy order: cover_opaque, plus the feet rule unless a context tag is in its
 *  "unless". Zones this anatomy does not have are left out (a body without feet needs no shoes). */
export function requiredZones(style, an, ctx = []) {
    const m = isObj(style?.modesty) ? style.modesty : {};
    const want = new Set();
    for (const e of strs(m.cover_opaque)) for (const z of expandModesty(an, e) ?? []) want.add(z);
    const feet = isObj(m.feet) ? m.feet : null;
    if (feet && !strs(feet.unless).some(t => strs(ctx).includes(t))) for (const e of strs(feet.cover)) for (const z of expandModesty(an, e) ?? []) want.add(z);
    return (an?.ids ?? []).filter(z => want.has(z));
}
/** The fallback item for a zone: keyed by the zone, else by its sided-pair plural ("feet" for foot_l). */
export function fallbackFor(style, an, zone) {
    const f = isObj(style?.fallbacks) ? style.fallbacks : {};
    if (isObj(f[zone])) return f[zone];
    const pair = String(an?.byId.get(zone)?.pair ?? '').toLowerCase();
    return pair && isObj(f[pair]) ? f[pair] : null;
}

// ------------------------------------------------------------------ outfit presets (§7.10)
export const PRESET_KEYS = ['name', 'about', 'tags', 'palette', 'slots'];
export const SLOT_KEYS = ['garment', 'material', 'color', 'layer', 'query', 'chance'];
export const QUERY_KEYS = ['category', 'tags'];
/** The garments a slot query names, sorted by key: those in the category (a garment file) that carry every tag asked for. */
export function queryMatches(garments, categories, query) {
    const want = strs(query?.tags);
    return Object.keys(isObj(garments) ? garments : {}).sort(byKey).filter(id => categories?.[id] === query?.category && isObj(garments[id]) && want.every(t => strs(garments[id].tags).includes(t)));
}
/**
 * The problems with one outfit preset (empty when fine): {name, about?, tags?, palette?, slots}. A slot is a fixed item
 * ({garment, material?, color?, layer?, chance?}) or a tag query ({query: {category, tags?}, chance?}); chance is a percent.
 * With the catalog tables given, garments, materials (that suit the garment's category), colors (that the material takes),
 * the palette and the layer must exist, and a query must match at least one garment, so a preset never names nothing.
 */
export function checkPreset(id, p, { garments = null, categories = null, materials = null, colors = null, palettes = null } = {}) {
    const at = 'preset "' + id + '"';
    if (!isObj(p)) return [at + ' must be an object'];
    const out = [];
    const has = (tbl, k) => Object.prototype.hasOwnProperty.call(tbl, k);
    for (const k of Object.keys(p)) if (!PRESET_KEYS.includes(k)) out.push(at + ': unknown key "' + k + '"');
    if (typeof p.name !== 'string' || !p.name.trim()) out.push(at + ': "name" is required');
    if (p.about !== undefined && typeof p.about !== 'string') out.push(at + ': "about" must be text');
    out.push(...checkTags(p.tags, at));
    if (p.palette !== undefined) {
        if (typeof p.palette !== 'string') out.push(at + ': "palette" must be a palette id');
        else if (palettes && !has(palettes, p.palette)) out.push(at + ': names the unknown palette "' + p.palette + '"');
    }
    if (!Array.isArray(p.slots) || !p.slots.length) return [...out, at + ': "slots" must be a list of items or tag queries'];
    p.slots.forEach((s, i) => {
        const sl = at + ' slot ' + (i + 1);
        if (!isObj(s)) { out.push(sl + ' must be an object'); return; }
        for (const k of Object.keys(s)) if (!SLOT_KEYS.includes(k)) out.push(sl + ': unknown key "' + k + '"');
        if (s.chance !== undefined && (typeof s.chance !== 'number' || !(s.chance >= 0 && s.chance <= 100))) out.push(sl + ': "chance" must be a percent from 0 to 100');
        if ((s.garment === undefined) === (s.query === undefined)) { out.push(sl + ': give exactly one of "garment" or "query"'); return; }
        if (s.query !== undefined) {
            for (const k of ['material', 'color', 'layer']) if (s[k] !== undefined) out.push(sl + ': a query takes no "' + k + '" (only a chance)');
            const q = s.query;
            if (!isObj(q)) { out.push(sl + ': "query" must be {category, tags?}'); return; }
            for (const k of Object.keys(q)) if (!QUERY_KEYS.includes(k)) out.push(sl + ': the query has the unknown key "' + k + '"');
            if (typeof q.category !== 'string' || !q.category) { out.push(sl + ': the query needs a "category"'); return; }
            const bad = checkTags(q.tags, sl + ' query');
            out.push(...bad);
            if (!bad.length && garments && categories && !queryMatches(garments, categories, q).length) out.push(sl + ': the query matches no garment (' + q.category + (strs(q.tags).length ? ': ' + strs(q.tags).join(', ') : '') + ')');
            return;
        }
        if (typeof s.garment !== 'string' || !s.garment) { out.push(sl + ': "garment" must be a garment id'); return; }
        const g = garments && has(garments, s.garment) ? garments[s.garment] : null;
        if (garments && !g) { out.push(sl + ': names the unknown garment "' + s.garment + '"'); return; }
        const mat = typeof s.material === 'string' && materials && has(materials, s.material) ? materials[s.material] : null;
        if (s.material !== undefined) {
            if (typeof s.material !== 'string') out.push(sl + ': "material" must be a material id');
            else if (materials && !mat) out.push(sl + ': names the unknown material "' + s.material + '"');
            else if (mat && categories && strs(mat.categories).length && !strs(mat.categories).includes(categories[s.garment])) out.push(sl + ': the material "' + s.material + '" does not suit ' + s.garment + ' (' + categories[s.garment] + ')');
        }
        if (s.color !== undefined) {
            if (typeof s.color !== 'string') out.push(sl + ': "color" must be a color id');
            else if (colors && !has(colors, s.color)) out.push(sl + ': names the unknown color "' + s.color + '"');
            else if (mat && strs(mat.colors).length && !strs(mat.colors).includes(s.color)) out.push(sl + ': the material "' + s.material + '" does not take the color "' + s.color + '"');
        }
        if (s.layer !== undefined && (typeof s.layer !== 'string' || !LAYERS.includes(s.layer) || (g && !(Array.isArray(g.layers) && g.layers.includes(s.layer))))) out.push(sl + ': "layer" must be one of the layers ' + s.garment + ' may take');
    });
    return out;
}
const PRESET_MATCH_FACETS = ['role', 'class', 'formality', 'faction', 'region'];
/** The preset for a context (§7.10 step 3): its hard tags must not contradict the context (era, genre, class within one step,
 *  "exclude"), and it must share a role, class, formality, faction or region tag; picked by score from the top five over the
 *  key-sorted list. {id, preset} or null. */
export function choosePreset(presets, ctx, rng, exclude = []) {
    const c = strs(ctx), scored = [];
    for (const id of Object.keys(isObj(presets) ? presets : {}).sort(byKey)) {
        const p = presets[id];
        if (!isObj(p) || !allowedFor(p.tags, c, exclude)) continue;
        if (!strs(p.tags).some(t => c.includes(t) && PRESET_MATCH_FACETS.includes(parseTag(t)?.facet))) continue;
        scored.push({ key: id, weight: tagScore(p.tags, c) });
    }
    scored.sort((a, b) => b.weight - a.weight || byKey(a.key, b.key));
    const hit = pickWeighted(rng, scored.slice(0, 5));
    return hit ? { id: hit.key, preset: presets[hit.key] } : null;
}
// ------------------------------------------------------------------ the roller
/** The generic slot order (§7.10 step 4). "fills": the zones a slot is for (skipped once they are all covered); "chance" in
 *  percent, replaced by a "climate" entry when the context names that climate. */
export const DEFAULT_TEMPLATE = [
    { id: 'under_pelvis', categories: ['underwear'], fills: ['groin', 'privates', 'anus', 'buttocks'], chance: 100 },
    { id: 'under_chest', categories: ['underwear'], fills: ['nipples'], chance: 70 },
    { id: 'top', categories: ['tops', 'dresses'], fills: ['chest', 'abdomen'], chance: 100 },
    { id: 'legs', categories: ['legwear'], fills: ['upper_thigh_l', 'upper_thigh_r'], chance: 100 },
    { id: 'feet', categories: ['footwear'], fills: ['foot_l', 'foot_r'], chance: 85 },
    { id: 'armour', categories: ['armour'], chance: 70 }, // only uniform wearers and their era reach it (allowedFor)
    { id: 'outer', categories: ['outerwear'], chance: 30, climate: { cold: 80, wet: 50, hot: 10 } },
    { id: 'drape', categories: ['drapes'], chance: 20, climate: { cold: 70, wet: 60, hot: 5 } },
    { id: 'head', categories: ['headwear'], chance: 25, climate: { hot: 50, cold: 50 } },
    { id: 'accessory', categories: ['accessories'], chance: 40, count: 2 },
];
const zonesOf = g => [...strs(g?.covers), ...strs(g?.at), ...Object.values(isObj(g?.toggles) ? g.toggles : {}).flatMap(strs)];
/** Does a garment fit this anatomy (every zone it covers, sits at or toggles on is one of the anatomy's)? */
export const fitsAnatomy = (g, an) => !!an && zonesOf(g).every(z => an.byId.has(z));

/**
 * Roll an outfit (§7.10). Pure and deterministic: the same inputs and seed give the same result.
 * Input: {catalog ({garments, categories, materials, colors, palettes, styles}), anatomy (the anatomy file's data), kind,
 *   style (a style preset object or an id in catalog.styles; default "default"), tags (context tags: class:, role:, climate:,
 *   era:, cut:…), exclude (tags that rule a garment out), palette (an id, an object, null to choose by tags, false for none),
 *   template, preset (null: roll slot by slot from the template; a preset id or object of catalog.presets: its slots are placed
 *   in its order instead, then the modesty floor runs as usual; "auto": the best preset for the tags, else the template), seed
 *   (string or number) or rng (a function returning [0,1))}.
 * Output: {worn: [{id, garment, material?, color?, layer?}], palette, style, preset (the preset id used, "custom" for an object, or null), required, uncovered, fallbacks, notes, seed}.
 * worn is the normal worn list (shared/outfit.mjs layoutOutfit reads it with no clash); modesty zones are covered by opaque
 * items, by an extra pick or the style's fallback; uncovered lists any zone even the fallback could not cover.
 */
export function rollOutfit({ catalog, anatomy, kind = 'human', style = 'default', tags = [], exclude = [], palette = null, template = DEFAULT_TEMPLATE, preset = null, seed = 0, rng = null } = {}) {
    const R = typeof rng === 'function' ? rng : seededRng(seed);
    const an = anatomyFor(anatomy, kind);
    const ctx = strs(tags), notes = [];
    const garments = isObj(catalog?.garments) ? catalog.garments : {};
    const cats = isObj(catalog?.categories) ? catalog.categories : {};
    const materials = isObj(catalog?.materials) ? catalog.materials : {};
    const colors = isObj(catalog?.colors) ? catalog.colors : {};
    const styleId = typeof style === 'string' ? style : (isObj(style) ? 'custom' : 'default');
    const st = isObj(style) ? style : (catalog?.styles?.[styleId] ?? null);
    if (!st) notes.push('no style preset "' + styleId + '": nothing is required');
    const required = requiredZones(st, an, ctx);
    const req = new Set(required);
    const climates = facetValues(ctx, 'climate');
    const cls = classOf(ctx);
    const placed = [];
    const keys = Object.keys(garments).sort(byKey).filter(id => isObj(garments[id]) && fitsAnatomy(garments[id], an) && allowedFor(garments[id].tags, ctx, exclude));

    // The materials that suit a garment's category and the context (dear cloth for merchant and above), opaque when it must be.
    const materialChoices = (gid, opaqueOnly) => Object.keys(materials).sort(byKey).filter(m => {
        const e = materials[m];
        if (!isObj(e) || !strs(e.categories).includes(cats[gid])) return false;
        if (opaqueOnly && (e.transparency ?? 'opaque') !== 'opaque') return false;
        const cost = Math.max(-1, ...facetValues(e.tags, 'cost').map(c => COST_ORDER.indexOf(c)));
        if (cost >= 2 && cls >= 0 && cls < classRank('merchant')) return false;
        return allowedFor(e.tags, ctx);
    });
    const coversOf = g => new Set(strs(g.covers));
    const touchesReq = g => strs(g.covers).some(z => req.has(z));
    const canOpaque = gid => (garments[gid].transparency ?? 'opaque') === 'opaque' && (!materialChoices(gid, false).length || materialChoices(gid, true).length > 0);
    const layerFor = (g, cv, want = '') => {
        const free = l => !placed.some(p => p.layers.includes(l) && [...p.covers].some(z => cv.has(z)));
        if (Array.isArray(g.occupies)) return g.occupies.every(free) ? { layers: [...g.occupies], layer: '' } : null;
        const ls = strs(g.layers).filter(l => LAYERS.includes(l));
        const l = (want && ls.includes(want) ? [want] : ls).find(free);
        return l ? { layers: [l], layer: ls.length > 1 ? l : '' } : null;
    };
    const place = (gid, why, want = '') => {
        const g = garments[gid], cv = coversOf(g);
        const spot = layerFor(g, cv, want);
        if (!spot) return null;
        const p = { id: gid, gid, g, covers: cv, layers: spot.layers, layer: spot.layer, opaque: touchesReq(g), why };
        let n = 2;
        while (placed.some(x => x.id === p.id)) p.id = gid + '-' + n++;
        placed.push(p);
        return p;
    };
    const candidates = (cat, extra) => keys.filter(gid => cat.includes(cats[gid]) && !placed.some(p => p.gid === gid) && extra(gid)
        && layerFor(garments[gid], coversOf(garments[gid])) && (!touchesReq(garments[gid]) || canOpaque(gid)));
    const pick = list => pickWeighted(R, list.map(gid => ({ key: gid, weight: tagScore(garments[gid].tags, ctx) })))?.key ?? null;
    const covered = z => placed.some(p => p.covers.has(z));

    // A preset (§7.10 step 3) replaces the template: its slots in order (a fixed item, or a seeded pick among the garments a tag
    // query names; each at its own chance); the modesty floor below still runs.
    let pre = null, presetId = null;
    if (isObj(preset)) { pre = preset; presetId = 'custom'; }
    else if (preset === 'auto') { const hit = choosePreset(catalog?.presets, ctx, R, exclude); if (hit) { pre = hit.preset; presetId = hit.id; } else notes.push('no preset matches: rolled from the template'); }
    else if (typeof preset === 'string') { if (isObj(catalog?.presets?.[preset])) { pre = catalog.presets[preset]; presetId = preset; } else notes.push('no preset "' + preset + '"'); }
    const matOpaque = m => (materials[m]?.transparency ?? 'opaque') === 'opaque';
    for (const slot of pre && Array.isArray(pre.slots) ? pre.slots : []) {
        if (R() * 100 >= Number(slot.chance ?? 100)) continue;
        if (isObj(slot.query)) {
            const want = strs(slot.query.tags);
            const gid = pick(candidates([slot.query.category], g => want.every(t => strs(garments[g].tags).includes(t))));
            if (gid) place(gid, 'preset'); else notes.push('preset slot (' + slot.query.category + ') had no garment to pick');
            continue;
        }
        const g = garments[slot.garment];
        if (!isObj(g) || !fitsAnatomy(g, an)) { notes.push('preset garment "' + slot.garment + '" is not in the catalog or does not fit'); continue; }
        const got = placed.some(p => p.gid === slot.garment) ? null : place(slot.garment, 'preset', slot.layer);
        if (!got) { notes.push('preset garment "' + slot.garment + '" was skipped: its layer is taken'); continue; }
        got.slot = slot;
        got.opaque = touchesReq(g) && (g.transparency ?? 'opaque') === 'opaque' && (!slot.material || matOpaque(slot.material));
    }
    for (const slot of pre ? [] : Array.isArray(template) ? template : []) {
        let chance = Number(slot.chance ?? 100);
        for (const c of climates) if (isObj(slot.climate) && typeof slot.climate[c] === 'number') chance = slot.climate[c];
        const want = strs(slot.fills);
        for (let i = 0; i < Math.max(1, slot.count | 0); i++) {
            const fills = want.filter(z => an?.byId.has(z));
            if (want.length && (!fills.length || fills.every(covered))) break; // nothing left for this slot to do
            if (R() * 100 >= chance) continue;
            const gid = pick(candidates(strs(slot.categories), g => !fills.length || strs(garments[g].covers).some(z => fills.includes(z) && !covered(z))));
            if (gid) place(gid, slot.id);
        }
    }
    // The modesty floor (§7.10 step 6): each required zone without an opaque item gets one more pick, then the fallback.
    const uncovered = [], fallbacks = [];
    const opaqueAt = z => placed.some(p => p.covers.has(z) && p.opaque);
    const allCats = [...new Set(Object.values(cats))];
    for (const z of required) {
        if (opaqueAt(z)) continue;
        const gid = pick(candidates(allCats, g => strs(garments[g].covers).includes(z)));
        if (gid) { place(gid, 'modesty'); continue; }
        const fb = fallbackFor(st, an, z);
        const fg = fb && isObj(garments[fb.garment]) && fitsAnatomy(garments[fb.garment], an) ? fb.garment : null;
        let got = fg ? place(fg, 'fallback') : null;
        if (fg && !got) { // the floor wins: what holds the fallback's layer on its zones comes off (sandals give way to shoes)
            const g = garments[fg], cv = coversOf(g), want = Array.isArray(g.occupies) ? g.occupies : strs(g.layers).slice(0, 1);
            const off = placed.filter(p => p.layers.some(l => want.includes(l)) && [...p.covers].some(x => cv.has(x)));
            for (const p of off) { placed.splice(placed.indexOf(p), 1); notes.push('took off ' + p.gid + ' for the ' + fg + ' fallback'); }
            got = place(fg, 'fallback');
        }
        if (got) { got.fixed = fb; got.opaque = true; fallbacks.push(z); notes.push('fallback for ' + z + ': ' + fg); continue; }
        uncovered.push(z);
        notes.push('nothing could cover ' + z + (fb ? ' (the fallback "' + fb.garment + '" ' + 'is not in the catalog or does not fit' + ')' : ' (no fallback)'));
    }

    // Materials, then colors from the palette (§7.11).
    if (palette === null && typeof pre?.palette === 'string') palette = pre.palette;
    const pal = palette === false ? null : isObj(palette) ? { id: 'custom', palette } : typeof palette === 'string' ? (isObj(catalog?.palettes?.[palette]) ? { id: palette, palette: catalog.palettes[palette] } : null) : choosePalette(catalog?.palettes, ctx, R);
    if (typeof palette === 'string' && !pal) notes.push('no palette "' + palette + '"');
    const P = pal?.palette ?? null;
    const known = c => Object.prototype.hasOwnProperty.call(colors, c);
    const listed = new Set([...strs(P?.base), ...strs(P?.accent), ...strs(P?.under)]);
    const costOk = c => listed.has(c) || !(cls >= 0 && cls < classRank('merchant') && facetValues(colors[c]?.tags, 'cost').some(x => COST_ORDER.indexOf(x) >= 2));
    let accentUsed = false;
    const top = p => Math.max(...p.layers.map(l => LAYERS.indexOf(l)));
    const outermost = [...placed].filter(p => p.covers.size).sort((a, b) => top(b) - top(a) || b.covers.size - a.covers.size)[0];
    const monochrome = strs(P?.tags).includes('monochrome');
    for (const p of placed) {
        if (p.fixed) { p.material = p.fixed.material ?? ''; p.color = p.fixed.color ?? ''; continue; }
        const mats = materialChoices(p.gid, p.opaque);
        p.material = p.slot?.material ?? pickWeighted(R, mats.map(m => ({ key: m, weight: tagScore(materials[m].tags, ctx) })))?.key ?? '';
        const mat = materials[p.material];
        if (p.slot?.color) { p.color = p.slot.color; continue; }
        let pool;
        if (strs(mat?.natural).length) pool = strs(mat.natural).filter(known); // rule 3: natural tones
        else if (cats[p.gid] === 'underwear') pool = (strs(P?.under).length ? strs(P.under) : ['undyed', 'white']).filter(known); // rule 1
        else {
            const accentOk = !accentUsed && strs(P?.accent).length > 0 && (p === outermost || cats[p.gid] === 'accessories' || cats[p.gid] === 'headwear') && R() < 0.35;
            pool = (accentOk ? strs(P.accent) : P ? strs(P.base) : Object.keys(colors).sort(byKey)).filter(c => known(c) && costOk(c)); // rules 2 and 4
            if (accentOk && pool.length) accentUsed = true;
        }
        if (strs(mat?.colors).length) { const lim = pool.filter(c => strs(mat.colors).includes(c)); pool = lim.length ? lim : strs(mat.colors).filter(known); } // rule 5
        if (!monochrome) { // rule 6: an item sharing a zone with a colored one takes another color when the pool allows
            const near = new Set(placed.filter(o => o !== p && o.color && [...o.covers].some(z => p.covers.has(z))).map(o => o.color));
            const other = pool.filter(c => !near.has(c));
            if (other.length) pool = other;
        }
        p.color = pool.length ? pool[Math.floor(R() * pool.length)] : '';
    }
    const worn = placed.map(p => ({ id: p.id, garment: p.gid, ...(p.material ? { material: p.material } : {}), ...(p.color ? { color: p.color } : {}), ...(p.layer ? { layer: p.layer } : {}) }));
    return { worn, palette: pal?.id ?? null, style: st ? styleId : null, preset: presetId, required, uncovered, fallbacks, notes, seed: typeof rng === 'function' ? null : seed };
}
