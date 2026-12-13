// Silhouette and concealment (LD-7 M3d, proposal §7.4b). Pure: no DOM, Node or fetch; the silhouette table
// (plugin/catalog/silhouette.json), the catalog and the outfit view (shared/outfit.mjs outfitView) are passed in.
// Shared by the server (the table's checks) and the extension (the Looks line). Every word this module puts in a prompt comes
// from the table (or the caller's prompt pieces through say); a zone id never does.
import { LAYERS, TIGHTNESS, stackAt, itemWords } from './outfit.mjs';
import { BUILDS, SIZES, formatHeight } from './npc.mjs';
import { anatomyFor } from './zones.mjs';

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = v => typeof v === 'string';
const topOf = it => Math.max(-1, ...(it.layers ?? []).map(l => LAYERS.indexOf(l)));
const REGIONS = ['torso', 'arms', 'legs'];
/** build_detail blurred by a loose garment: only its first clause, up to the first comma, semicolon or full stop ("raw-boned"). */
export const blurClause = text => String(text ?? '').split(/[,;.…]/)[0].trim();
/** The silhouette table's top-level keys. */
export const SILHOUETTE_KEYS = ['schema', 'sizes', 'size_words', 'height_defaults', 'height_thresholds', 'height_words', 'builds', 'plain_words', 'coarse_words', 'concealment_thresholds', 'face_zones', 'zone_groups', 'age_zones', 'region_zones', 'zone_weights', 'default_figure_word', 'words'];

/** A list of zones and zone_groups keys, expanded to plain zones (in order, no repeats). */
export function expandZones(list, data) {
    const out = [];
    for (const z of Array.isArray(list) ? list : []) for (const x of isObj(data?.zone_groups) && Array.isArray(data.zone_groups[z]) ? data.zone_groups[z] : [z]) if (!out.includes(x)) out.push(x);
    return out;
}

/** The table's own checks against the anatomy file (the server's load and a test run them). Returns the problems (empty when fine). */
export function checkSilhouette(data, anatomy) {
    if (!isObj(data)) return ['silhouette data is not an object'];
    const p = [];
    for (const k of Object.keys(data)) if (!SILHOUETTE_KEYS.includes(k)) p.push('unknown key "' + k + '"');
    if (JSON.stringify(data.sizes) !== JSON.stringify(SIZES)) p.push('"sizes" must be ' + SIZES.join(', ') + ', in that order');
    if (JSON.stringify(data.builds) !== JSON.stringify(BUILDS)) p.push('"builds" must be ' + BUILDS.join(', ') + ', in that order');
    const words = (key, keys) => {
        const o = data[key];
        if (!isObj(o)) { p.push('"' + key + '" must be an object'); return; }
        for (const [k, v] of Object.entries(o)) { if (!keys.includes(k)) p.push('"' + key + '" has an unknown key "' + k + '"'); if (!isStr(v)) p.push('"' + key + '.' + k + '" must be text'); }
        for (const k of keys) if (!(k in o)) p.push('"' + key + '" has no "' + k + '"');
    };
    words('size_words', SIZES.filter(s => s !== 'small' && s !== 'medium'));
    words('plain_words', BUILDS);
    words('coarse_words', BUILDS);
    words('height_words', ['short', 'tall', 'towering']);
    const hd = data.height_defaults;
    const inches = v => Number.isFinite(v) && v > 0;
    if (!isObj(hd) || !isObj(hd.sizes)) p.push('"height_defaults.sizes" must give inches for every size');
    else for (const s of SIZES) if (!inches(hd.sizes[s])) p.push('"height_defaults.sizes.' + s + '" must be inches above 0');
    if (isObj(hd) && hd.kinds !== undefined) {
        if (!isObj(hd.kinds)) p.push('"height_defaults.kinds" must be an object keyed by kind');
        else for (const [k, v] of Object.entries(hd.kinds)) if (!isObj(v) || !SIZES.includes(v.size) || !inches(v.height)) p.push('"height_defaults.kinds.' + k + '" must be {size, height}');
    }
    const frac = v => Number.isFinite(v) && v > 0 && v < 1;
    const ht = data.height_thresholds;
    for (const k of ['short_below', 'tall_above', 'towering_above']) if (!frac(ht?.[k])) p.push('"height_thresholds.' + k + '" must be a fraction between 0 and 1');
    if (frac(ht?.tall_above) && frac(ht?.towering_above) && ht.towering_above <= ht.tall_above) p.push('"height_thresholds.towering_above" must be above "tall_above"');
    const ct = data.concealment_thresholds;
    for (const k of ['heavy', 'full']) if (!frac(ct?.[k])) p.push('"concealment_thresholds.' + k + '" must be a fraction between 0 and 1');
    if (frac(ct?.heavy) && frac(ct?.full) && ct.full <= ct.heavy) p.push('"concealment_thresholds.full" must be above "heavy"');
    const an = anatomy ? anatomyFor(anatomy, 'human') : null;
    const zoneList = (list, label) => {
        if (!Array.isArray(list) || !list.length || list.some(z => !isStr(z))) { p.push('"' + label + '" must be a list of zones'); return; }
        if (an) { const bad = list.filter(z => !an.byId.has(z)); if (bad.length) p.push('"' + label + '" has unknown zones ' + bad.join(', ')); }
    };
    zoneList(data.face_zones, 'face_zones');
    if (data.zone_groups !== undefined) { if (!isObj(data.zone_groups)) p.push('"zone_groups" must be an object'); else for (const [k, v] of Object.entries(data.zone_groups)) zoneList(v, 'zone_groups.' + k); }
    if (!Array.isArray(data.age_zones) || !data.age_zones.length) p.push('"age_zones" must be a list of zones or zone groups');
    else zoneList(expandZones(data.age_zones, data), 'age_zones');
    if (!isObj(data.region_zones)) p.push('"region_zones" must be an object');
    else for (const r of REGIONS) zoneList(data.region_zones[r], 'region_zones.' + r);
    if (!isObj(data.zone_weights)) p.push('"zone_weights" must be an object keyed by zone');
    else {
        for (const [z, w] of Object.entries(data.zone_weights)) { if (!(Number.isFinite(w) && w > 0)) p.push('"zone_weights.' + z + '" must be a number above 0'); if (an && !an.byId.has(z)) p.push('"zone_weights" has an unknown zone "' + z + '"'); }
        for (const aid of Object.keys(anatomy?.anatomies ?? {})) for (const z of anatomyFor({ ...anatomy, default: aid, kinds: {} }, null)?.ids ?? []) if (!(z in data.zone_weights)) p.push('"zone_weights" has no weight for "' + z + '" (' + aid + ')');
    }
    if (!isStr(data.default_figure_word) || !data.default_figure_word.trim()) p.push('"default_figure_word" must be text');
    const w = data.words;
    if (!isObj(w)) p.push('"words" must be an object');
    else {
        for (const k of ['figure', 'uncertain_age', 'height_about']) if (!isStr(w[k]) || !w[k].trim()) p.push('"words.' + k + '" must be text');
        if (!isObj(w.person) || !isStr(w.person.default) || !w.person.default.trim() || Object.values(w.person).some(v => !isStr(v))) p.push('"words.person" must map pronouns to a noun, with a "default"');
        if (!isObj(w.kinds) || Object.values(w.kinds).some(v => !isStr(v) || !v.trim())) p.push('"words.kinds" must map kinds to the noun people read');
        if (!isStr(w.disguised) || !w.disguised.trim()) p.push('"words.disguised" must be text');
    }
    return p;
}

// ------------------------------------------------------------------ size and height
/** The real size moved by bulk steps, clamped to the enum (the real size never changes). */
export function shownSize(size, bulk = 0) {
    const i = SIZES.indexOf(size);
    if (i < 0) return null;
    return SIZES[Math.max(0, Math.min(SIZES.length - 1, i + (Number.isInteger(bulk) ? bulk : 0)))];
}
/** The size a kind has when the record gives none (the table's kind entry), else medium. */
export const kindSize = (kind, data) => data?.height_defaults?.kinds?.[String(kind ?? '').trim().toLowerCase()]?.size ?? 'medium';
/** The typical height (inches) at a size for a kind: the kind's own entry when it is that size, else the size's default. */
export function typicalHeight(size, kind, data) {
    const k = data?.height_defaults?.kinds?.[String(kind ?? '').trim().toLowerCase()];
    if (k && k.size === size) return k.height;
    return data?.height_defaults?.sizes?.[size] ?? null;
}
/** 'short' | 'tall' | 'towering' | '' for a height against a typical height. */
export function heightClass(height, typical, data) {
    if (!(height > 0) || !(typical > 0)) return '';
    const t = data?.height_thresholds ?? {};
    const r = (height - typical) / typical;
    if (r >= t.towering_above) return 'towering';
    if (r >= t.tall_above) return 'tall';
    if (-r >= t.short_below) return 'short';
    return '';
}
/** The plain size word: medium and small from the height against the kind's typical height; other sizes from size_words (large may read "towering"). */
export function sizeWord(size, height, kind, data) {
    if (!SIZES.includes(size)) return '';
    const cls = heightClass(height, typicalHeight(size, kind, data), data);
    if (size === 'medium' || size === 'small') return cls ? String(data?.height_words?.[cls] ?? '') : '';
    if (size === 'large' && cls !== '' && cls !== 'short') return String(data?.height_words?.towering ?? '');
    return String(data?.size_words?.[size] ?? '');
}

// ------------------------------------------------------------------ shape and concealment
const looser = (a, b) => (TIGHTNESS.indexOf(a) >= TIGHTNESS.indexOf(b) ? a : b);
/**
 * Shape tightness of a region: the fewest outermost entries (the largest first, the looser first on a tie) that together hold
 * at least half the region's zones, and the loosest of them. A bare zone reads skin_tight; transparency never enters it.
 */
export function regionTightness(layout, zones) {
    const zs = (zones ?? []).filter(z => !layout?.an || layout.an.byId.has(z));
    if (!zs.length) return 'skin_tight';
    const counts = new Map();
    for (const z of zs) { const top = stackAt(layout, z)[0]; const key = top ? top : 'bare'; counts.set(key, (counts.get(key) ?? 0) + 1); }
    const tight = k => (k === 'bare' ? 'skin_tight' : k.tightness);
    const list = [...counts].sort((a, b) => b[1] - a[1] || TIGHTNESS.indexOf(tight(b[0])) - TIGHTNESS.indexOf(tight(a[0])));
    let got = 0, out = 'skin_tight';
    for (const [k, n] of list) { out = looser(out, tight(k)); got += n; if (got * 2 >= zs.length) break; }
    return out;
}
const conceals = it => it.known && it.tightness === 'obscuring' && it.transparency !== 'sheer';
/** {bodyShare, faceHidden, level} from a layout (§7.4b 2). */
export function concealment(layout, data) {
    const ids = layout?.an?.ids ?? [];
    let all = 0, hidden = 0;
    for (const z of ids) {
        const w = Number(data?.zone_weights?.[z] ?? 0);
        all += w;
        if (stackAt(layout, z).some(conceals)) hidden += w;
    }
    const bodyShare = all > 0 ? hidden / all : 0;
    const face = (data?.face_zones ?? []).filter(z => layout?.an?.byId.has(z));
    const faceHidden = face.length > 0 && face.every(z => stackAt(layout, z).some(it => it.transparency === 'opaque'));
    const t = data?.concealment_thresholds ?? {};
    const level = bodyShare >= t.full && faceHidden ? 'full' : bodyShare >= t.heavy ? 'heavy' : bodyShare > 0 || faceHidden ? 'partial' : 'none';
    return { bodyShare, faceHidden, level };
}
const article = words => (words ? (/^[aeiou]/i.test(words) ? 'an ' : 'a ') + words : '');
/** "a short, thin cloaked figure": at most two adjectives (size word first), empty words skipped, then the figure word. */
export function figureLabel(sizeW, coarseW, figureW, data) {
    const adj = [sizeW, coarseW].filter(Boolean).slice(0, 2).join(', ');
    return article([adj, figureW, String(data?.words?.figure ?? 'figure')].filter(Boolean).join(' '));
}

/**
 * Everything the silhouette shows of a person through what they wear (§7.4b), from {appearance, npcKind, pronouns} and their
 * outfit view: {size, shownSize, sizeWord, height, shownHeight, heightText, shape, tightness {torso, arms, legs}, build,
 * coarseBuild, buildDetail, gait, age {mode, text}, bodyShare, faceHidden, level, figureItem, figureWord, figureLabel}.
 */
export function silhouetteOf(person, view, { catalog = null, data = null } = {}) {
    const a = person?.appearance ?? {};
    const kind = person?.npcKind || person?.kind || 'human';
    const layout = view?.layout ?? { items: [], an: null };
    const defOf = it => (it.garmentId ? catalog?.garments?.[it.garmentId] : it.inline ? it.raw : null) ?? {};
    const worn = layout.items.filter(it => it.known);
    const bulk = worn.reduce((n, it) => n + (Number.isInteger(defOf(it).bulk) ? defOf(it).bulk : 0), 0);
    const heightAdd = worn.reduce((n, it) => n + (Number.isFinite(defOf(it).height_add) ? defOf(it).height_add : 0), 0);
    const size = SIZES.includes(a.size) ? a.size : kindSize(kind, data);
    const shown = shownSize(size, bulk);
    const height = Number.isInteger(a.height) && a.height > 0 ? a.height : null;
    const shownHeight = height ? height + heightAdd : null;
    const tightness = {};
    for (const r of REGIONS) tightness[r] = regionTightness(layout, data?.region_zones?.[r] ?? []);
    const shape = REGIONS.reduce((s, r) => looser(s, tightness[r]), 'skin_tight');
    const b = BUILDS.includes(a.build) ? a.build : '';
    const coarseBuild = b ? String(data?.coarse_words?.[b] ?? '') : '';
    const build = b ? (shape === 'obscuring' ? coarseBuild : String(data?.plain_words?.[b] ?? '')) : '';
    const detail = String(a.build_detail ?? '').trim();
    const buildDetail = shape === 'skin_tight' ? detail : shape === 'loose' ? blurClause(detail) : '';
    // Gait: an obscuring item over the legs with its own gait replaces the person's (the outermost first).
    const legs = new Set(data?.region_zones?.legs ?? []);
    const gaitBy = worn.filter(it => it.tightness === 'obscuring' && [...it.covers].some(z => legs.has(z)) && isStr(defOf(it).gait) && defOf(it).gait.trim())
        .sort((x, y) => topOf(y) - topOf(x) || y.covers.size - x.covers.size || y.order - x.order)[0];
    const gait = gaitBy ? defOf(gaitBy).gait.trim() : String(a.gait ?? '').trim();
    // Age: any visible face, scalp or hand zone; only through something translucent, a hint; else dropped.
    // A zone the kind's anatomy does not have is skipped (a kind with no face or hands keeps its age unless what it has is hidden).
    const ageZones = expandZones(data?.age_zones, data).filter(z => !layout.an || layout.an.byId.has(z));
    let ageMode = ageZones.length ? 'none' : 'full';
    for (const z of ageZones) {
        const m = view?.zones?.get?.(z)?.skin?.mode ?? (layout.an ? 'none' : 'full');
        if (m === 'full') { ageMode = 'full'; break; }
        if (m === 'hint') ageMode = 'hint';
    }
    const ageText = String(a.age ?? '').trim();
    const age = { mode: ageMode, text: !ageText ? '' : ageMode === 'full' ? ageText : ageMode === 'hint' ? String(data?.words?.uncertain_age ?? '') : '' };
    const c = concealment(layout, data);
    const figureItem = worn.filter(conceals).sort((x, y) => topOf(y) - topOf(x) || y.covers.size - x.covers.size || y.order - x.order)[0] ?? null;
    const fw = figureItem && isStr(defOf(figureItem).figure) && defOf(figureItem).figure.trim() ? defOf(figureItem).figure.trim() : String(data?.default_figure_word ?? '');
    const sw = sizeWord(shown, shownHeight, kind, data);
    return {
        size, shownSize: shown, sizeWord: sw, height, shownHeight, heightText: shownHeight ? formatHeight(shownHeight) : '',
        tightness, shape, build, coarseBuild, buildDetail, gait, age, ...c, figureItem, figureWord: fw,
        figureLabel: c.level === 'full' ? figureLabel(sw, coarseBuild, fw, data) : '',
    };
}

/** The noun people read for a kind: the table's words.kinds entry, else the id with its underscores as spaces ("half orc"). */
export const kindNoun = (kind, data) => { const k = String(kind ?? '').trim().toLowerCase(); return String(data?.words?.kinds?.[k] ?? k.replace(/_/g, ' ')).trim(); };
const pct = x => Math.round((Number(x) || 0) * 100);
/**
 * The inspector's concealment readout (plain data, no item objects): level, body share (a whole percent), face hidden, the
 * figure label and word, the label the portal uses and its word ("label", "word": a disguise reads "disguised"), the T2 height phrase ("about 6'2\""), shape per region and
 * the silhouette fields as they read through the clothes.
 */
export function concealmentSummary(sil, { data = null, label = '', word = '', disguise = '', inView = false } = {}) {
    if (!sil) return null;
    return {
        level: sil.level, bodyShare: pct(sil.bodyShare), faceHidden: !!sil.faceHidden, figureLabel: sil.figureLabel, figureWord: sil.figureWord, label: String(label ?? ''), word: String(word ?? ''), disguise: String(disguise ?? ''), inView: !!inView,
        heightText: sil.heightText ? String(data?.words?.height_about ?? '{height}').replace('{height}', sil.heightText) : '',
        sizeWord: sil.sizeWord, shownSize: sil.shownSize, tightness: { ...sil.tightness }, build: sil.build, buildDetail: sil.buildDetail, gait: sil.gait, age: sil.age.mode,
    };
}

/**
 * The Looks line under heavy or full concealment (null otherwise: the caller keeps its normal line). Full: silhouette only
 * (the figure label and the gait: "a large armoured figure, moves heavily"). Heavy: the silhouette leads ("a tall, bulky woman in a grey
 * cloak"), then the normal looks (what still shows) and the rest of the outermost clothing. say renders prompt pieces.
 */
export function concealedLooks(person, sil, { looks = '', clothing = '', say, data = null } = {}) {
    if (!sil || (sil.level !== 'full' && sil.level !== 'heavy')) return null;
    const outer = sil.figureItem ? say('npc.outfit_brief', { clothes: article(itemWords(sil.figureItem, { material: false })) }) : '';
    if (sil.level === 'full') return [sil.figureLabel, sil.gait].filter(Boolean).join(', ');
    const pron = String(person?.pronouns ?? '').trim().toLowerCase().split('/')[0];
    const kind = String(person?.npcKind ?? person?.kind ?? '').trim().toLowerCase();
    const nouns = data?.words?.person ?? {};
    const noun = kind && kind !== 'human' && kind !== 'humanoid' ? kindNoun(kind, data) : String(nouns[pron] ?? nouns.default ?? '');
    const adj = [sil.sizeWord, sil.build].filter(Boolean).slice(0, 2).join(', ');
    const lead = [article([adj, noun].filter(Boolean).join(' ')), outer].filter(Boolean).join(' ');
    return [lead, looks, clothing].filter(Boolean).join(', ');
}
