// M2 appearance: a target is a key path; set/add/remove/full compose in the engine.
// Looks is assembled from the gist (or stale-gist fallback) plus modifier phrases.
// The looks_summary path is gone. npc_appearance_cache is only for a full-scope rewrite.

import { npc } from './shared.mjs';

export const APPEARANCE_FIELDS = ['looks', 'body', 'outfit'];

/** True when `text` is already Known, already in Looks/Body/Outfit, or matches an active effect intent. */
export function alreadyShown(npc, text) {
    const t = String(text ?? '').trim().toLowerCase();
    if (!t || !npc) return false;
    if ((npc.facts ?? []).some(f => String(f).trim().toLowerCase() === t)) return true;
    for (const f of APPEARANCE_FIELDS) {
        const v = String(npc[f] ?? '').trim().toLowerCase();
        if (v && v === t) return true;
    }
    if ((npc.effects ?? []).some(e => String(e.intent ?? '').trim().toLowerCase() === t)) return true;
    return false;
}

/**
 * Empty, or only "looks" / "appeared" (any case, light punctuation, a short filler in front).
 * A longer note ("soaked from the rain", "walks in soaked") is a real intent.
 */
const JUNK_APPEARANCE = /^(?:(?:a|an|the|her|his|their|its|she|he|they|just|now|only)\s+)*(?:looks?|looking|appear(?:ed|s|ing)?|appearance)$/;
export function junkAppearanceIntent(intent) {
    const t = String(intent ?? '').trim().toLowerCase().replace(/\s+/g, ' ').replace(/^['"`(\[]+/, '').replace(/['"`)\].!,;:]+$/, '').trim();
    return !t || JUNK_APPEARANCE.test(t);
}

/** A passing moment (holding, glancing, a blush) is not an appearance change. The narrator already has it. */
const PASSING_MOMENT = /\b(holding|held|glancing|gesturing|gesture|posture|blush(?:ing|ed)?|frown(?:ing|ed)?|mood)\b/;
export function passingMomentIntent(intent) {
    return PASSING_MOMENT.test(String(intent ?? '').toLowerCase());
}


const fieldText = (stamp, f) => {
    const direct = stamp?.[f];
    if (typeof direct === 'string' && direct.trim()) return direct.trim();
    const nested = stamp?.text?.[f];
    return typeof nested === 'string' && nested.trim() ? nested.trim() : '';
};

/** True when the stamp carries Looks, Body or Outfit text that is not what is already listed. */
export function appearanceFieldsChanged(npc, stamp) {
    for (const f of APPEARANCE_FIELDS) {
        const next = fieldText(stamp, f);
        if (next && next !== String(npc?.[f] ?? '').trim()) return true;
    }
    return false;
}

/**
 * No-op appearance: the intent says nothing (empty, "looks", "appeared") and no field text changed.
 * A real field change, or any other intent, is not a no-op — including a change that happens on arrival.
 */
export function noopAppearance(npc, stamp) {
    if (!stamp || (stamp.type && stamp.type !== 'npc_appearance')) return false;
    if (!junkAppearanceIntent(stamp.intent)) return false;
    return !appearanceFieldsChanged(npc, stamp);
}

/**
 * What to do with an appearance stamp. 'reject' is a no-op: do not stamp it and do not rebuild. 'apply' is a real change.
 */
export function judgeAppearance(npc, stamp) {
    if (!stamp || stamp.type !== 'npc_appearance') return 'apply';
    if (noopAppearance(npc, stamp)) return 'reject';
    return 'apply';
}

/**
 * 5A (Ast call 5): "did not change", judged for one field of a tracker appearance item. True when the item carries text
 * for `field` equal to the person's current text (trimmed, exact), or carries none for it and its intent says nothing.
 */
export function fieldUnchanged(npc, item, field) {
    const next = fieldText(item, field);
    if (next) return next === String(npc?.[field] ?? '').trim();
    return junkAppearanceIntent(item?.intent);
}

/** Intent to store. An empty intent with new field text uses that text so the effect is kept. */
export function appearanceIntent(stamp) {
    const intent = String(stamp?.intent ?? '').trim();
    if (intent) return intent.slice(0, 240);
    for (const f of APPEARANCE_FIELDS) {
        const next = fieldText(stamp, f);
        if (next) return next.slice(0, 240);
    }
    return '';
}

/** Parsed model rewrite: only non-empty looks/body/outfit strings. null when unusable. */
export function readAppearanceAnswer(ans) {
    if (!ans || typeof ans !== 'object' || Array.isArray(ans)) return null;
    const out = {};
    for (const f of APPEARANCE_FIELDS) {
        if (typeof ans[f] === 'string' && ans[f].trim()) out[f] = ans[f].trim();
    }
    if (typeof ans.notes === 'string' && ans.notes.trim()) {
        out.notes = ans.notes.trim();
        if (!out.body) out.body = out.notes;
    }
    return Object.keys(out).length ? out : null;
}

/** True when two appearance bases match field-for-field (empty and missing count the same). */
export function sameAppearanceBase(a = {}, b = {}) {
    return APPEARANCE_FIELDS.every(f => String(a[f] ?? '') === String(b[f] ?? ''));
}

/** First JSON object in a model answer. `truncated` when a `{` never closes. */
function readFirstJsonObject(text) {
    const t = String(text ?? '').replace(/```(?:json)?/gi, '');
    let sawOpen = false;
    for (let i = t.indexOf('{'); i >= 0; i = t.indexOf('{', i + 1)) {
        sawOpen = true;
        let depth = 0, inStr = false, esc = false, closed = false;
        for (let j = i; j < t.length; j++) {
            const ch = t[j];
            if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
            if (ch === '"') inStr = true;
            else if (ch === '{') depth++;
            else if (ch === '}' && --depth === 0) { closed = true; try { return { value: JSON.parse(t.slice(i, j + 1)), truncated: false }; } catch { break; } }
        }
        if (!closed) return { value: null, truncated: true };
    }
    return { value: null, truncated: false, sawOpen };
}

const REFUSAL_RE = /^(?:i\s+(?:can(?:not|'t)|won(?:not|'t)|am unable|must refuse)|sorry\b|as an ai\b)/i;

/**
 * What a rebuild reply is, before any stamp is written.
 * kind: empty | refusal | truncated | malformed | partial | ok.
 * partial carries the parsed fields but must not be cached.
 */
export function classifyAppearanceReply(raw, fields = []) {
    const text = String(raw ?? '').trim();
    if (!text) return { kind: 'empty', answer: null, reason: 'empty answer' };
    const obj = readFirstJsonObject(text);
    if (obj.truncated) return { kind: 'truncated', answer: null, reason: 'the answer was cut off before the JSON closed' };
    if (!obj.value || typeof obj.value !== 'object' || Array.isArray(obj.value)) {
        if (REFUSAL_RE.test(text)) return { kind: 'refusal', answer: null, reason: 'the model refused' };
        return { kind: 'malformed', answer: null, reason: 'the answer was not JSON' };
    }
    const got = readAppearanceAnswer(obj.value);
    if (!got) return { kind: 'malformed', answer: null, reason: 'the JSON had no appearance text' };
    const need = (fields ?? []).filter(f => APPEARANCE_FIELDS.includes(f));
    const missing = need.filter(f => !got[f]);
    if (missing.length) return { kind: 'partial', answer: got, missing, reason: `missing ${missing.join(', ')}` };
    return { kind: 'ok', answer: got, reason: '' };
}

/** How hard the rewrite may rework the description: 'light' edits only what the change names; 'heavy' reworks anything it affects. Light unless clearly heavy. */
export function appearanceScope(v) {
    return /^\s*(heavy|full|rewrite|re-write|transform|major|big)/i.test(String(v ?? '')) ? 'heavy' : 'light';
}


// —— M2: per-key set/add/remove/full composer (proposal §4.2). Looks is engine-assembled; the
// looks_summary path is not used. npc_appearance_cache is only consulted for a full-scope rewrite.

export const APPEARANCE_OPS = ['set', 'add', 'remove', 'full'];

const TARGET_ALIAS = {
    gist: 'appearance.gist', looks: 'appearance.gist', summary: 'appearance.gist',
    notes: 'appearance.notes', body: 'appearance.notes',
    age: 'appearance.age', size: 'appearance.size', build: 'appearance.build',
    build_detail: 'appearance.build_detail', height: 'appearance.height', gait: 'appearance.gait',
    'outfit.note': 'outfit.note', note: 'outfit.note', outfit: 'outfit.note', wearing: 'outfit.note',
    'marks+': 'appearance.marks+', 'worn+': 'outfit.worn+', 'worn-': 'outfit.worn-',
    'carried+': 'outfit.carried+', 'carried-': 'outfit.carried-',
};

const STOP_WORDS = new Set(['a', 'an', 'the', 'and', 'or', 'of', 'in', 'on', 'with', 'her', 'his', 'their', 'its', 'she', 'he', 'they', 'from', 'to', 'at', 'as', 'by', 'for']);

const cloneOf = v => (v == null ? v : JSON.parse(JSON.stringify(v)));
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
export const featureText = v => (typeof v === 'string' ? v : String(v?.text ?? '')).trim();

/** The first clause of a prose value (up to the first period, semicolon or ellipsis). */
export function firstClause(text) {
    const t = String(text ?? '').trim();
    if (!t) return '';
    const cut = t.search(/[.;…]|\.\.\./);
    return (cut < 0 ? t : t.slice(0, cut)).replace(/[,]+$/, '').trim();
}

/** Content words for gistFrom overlap: lowercased, stop words and single letters dropped. */
export function contentWords(text) {
    return new Set(String(text ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/).filter(w => w.length > 1 && !STOP_WORDS.has(w)));
}

/** Suggest appearance.gistFrom (feature keys and the age/build/size/gait/marks fields by shared words, and notes always): plugin/shared/npc.mjs. */
export const suggestGistFrom = (...args) => npc.suggestGistFrom(...args);

/**
 * A target string to a canonical path. An unknown name falls back to appearance.notes and a warning
 * (the tracker is given the person's key list; a typo must not invent a key). With `op: 'full'` the bare
 * target `appearance` is the whole-appearance remake the tracker prompt names, so it is kept as it is.
 */
export function resolveTarget(raw, person, { op = '' } = {}) {
    const input = String(raw ?? '').trim();
    if (!input) return { target: 'appearance.notes', warning: 'missing target; fell back to appearance.notes' };
    if (op === 'full' && input.toLowerCase() === 'appearance') return { target: 'appearance' };
    let t = input.replace(/^features\./i, 'appearance.features.');
    const aliased = TARGET_ALIAS[t] || TARGET_ALIAS[t.toLowerCase()];
    if (aliased) return { target: aliased };
    if (/^(appearance|outfit)\./i.test(t)) return { target: t.replace(/^(appearance|outfit)\./, s => s.toLowerCase()) };
    const features = person?.appearance?.features ?? {};
    if (features[t] != null || features[t.toLowerCase()] != null) {
        const k = features[t] != null ? t : t.toLowerCase();
        return { target: `appearance.features.${k}` };
    }
    return { target: 'appearance.notes', warning: `unknown target "${input}"; fell back to appearance.notes` };
}

/** True while a lasting op, or a temporary one whose window still includes `elapsed` (exact on the end second). */
/**
 * A tracker (or tool) appearance item as {op, target, text, intent}.
 * Accepts the M2 shape and leftover fields/scope answers (body → notes, outfit → outfit.note, scope full → full).
 * When text is missing, a real change intent is used as the phrase so a lasts window still lands.
 */
export function normalizeAppearanceItem(args = {}) {
    const intent = String(args.intent ?? '').trim();
    const scope = String(args.scope ?? '').trim().toLowerCase();
    let op = String(args.op ?? '').trim().toLowerCase();
    if (!op) {
        if (scope === 'full' || scope === 'heavy') op = 'full';
        else op = 'add'; // a leftover fields+intent phrase appends; only an explicit op: set replaces the key
    }
    let target = String(args.target ?? args.item ?? '').trim();
    if (!target && args.fields) {
        const f = String(args.fields).split(/[,|]/)[0].trim().toLowerCase();
        if (f === 'outfit' || f === 'wearing') target = 'outfit.note';
        else if (f === 'looks' || f === 'gist' || f === 'summary') target = 'appearance.gist';
        else if (f === 'body' || f === 'notes' || f === 'appearance' || f === 'all') target = op === 'full' ? 'appearance' : 'appearance.notes';
        else if (f) target = f;
    }
    if (!target && op === 'full') target = 'appearance';
    let text = String(args.text ?? '').trim();
    if (!text && op !== 'full' && op !== 'remove' && intent && !junkAppearanceIntent(intent) && !passingMomentIntent(intent)) text = intent;
    return { ...args, op, target, text, intent: intent || text };
}


export function opActive(op, elapsed = null) {
    if (!op || op.off === true) return false;
    const lasts = Number(op.lasts);
    if (!Number.isFinite(lasts) || lasts <= 0) return true;
    if (!Number.isFinite(elapsed)) return true;
    const start = Number(op.start);
    if (!Number.isFinite(start)) return true;
    return elapsed < start + lasts * 60;
}

/** The words a full op is asked for: its intent, plus its descriptive text when that says more ("transformation: a dragon-taur ..."). */
export function fullChangeText(o) {
    const intent = String(o?.intent ?? '').trim();
    const text = typeof o?.text === 'string' && !o.text.trim().startsWith('{') ? o.text.trim() : '';
    if (intent && text && intent.toLowerCase() !== text.toLowerCase()) return `${intent}: ${text}`;
    return intent || text;
}
const isTemp = o => Number(o?.lasts) > 0;
const fullKey = list => list.filter(o => o && o.op === 'full').map(o => fullChangeText(o).toLowerCase()).filter(Boolean).join('||');

/**
 * The cache keys of a person's full rewrites, in two layers. The lasting fulls rewrite the pinned base (key = their
 * changes). The temporary fulls are an overlay on that result, so their key also names the lasting key they sit on.
 * Sets, adds and removes are applied by the engine on top of both and are never part of a key.
 */
export function fullStageKeys(ops) {
    const fulls = (ops ?? []).filter(o => o && o.op === 'full');
    const lasting = fullKey(fulls.filter(o => !isTemp(o)));
    const temp = fullKey(fulls.filter(isTemp));
    return { lasting, temp: temp ? (lasting ? `${temp} over ${lasting}` : temp) : '' };
}
/** The key for all the active fulls together: the top layer's. */
export function fullSetKey(ops) {
    const k = fullStageKeys(ops);
    return k.temp || k.lasting;
}

/** Looks: the gist (or fallback) plus up to 3 modifier phrases. No model call. */
export function assembleLooks(gist, phrases) {
    const g = String(gist ?? '').trim();
    const mods = (phrases ?? []).map(p => String(p ?? '').trim()).filter(Boolean).slice(0, 3);
    if (!mods.length) return g;
    return g ? `${g} (now ${mods.join(', ')})` : `now ${mods.join(', ')}`;
}

/** A base value with its active add phrases: "two copper braids (now soaked, plastered to her neck)". */
export function renderValue(base, phrases) {
    const b = String(base ?? '').trim();
    const mods = (phrases ?? []).map(p => String(p ?? '').trim()).filter(Boolean);
    if (!mods.length) return b;
    return b ? `${b} (now ${mods.join(', ')})` : mods.join(', ');
}

/**
 * Fallback Looks when the authored gist is stale: the first clause of each gistFrom key's text (a feature, or age, build, size,
 * gait, marks, notes) + modifiers. No model. `appearance` is the person's appearance as composed so far.
 */
export function fallbackLooks(appearance, gistFrom, phrases) {
    const clauses = (gistFrom ?? []).map(k => npc.gistFieldText(appearance, k, firstClause)).filter(Boolean);
    return assembleLooks(clauses.join(', '), phrases);
}

function listOf(v) {
    return Array.isArray(v) ? v.map(x => cloneOf(x)).filter(Boolean) : [];
}
function itemId(item, fallback) {
    const id = String(item?.id ?? '').trim();
    return id || fallback;
}
function asItem(text, id) {
    if (isObj(text)) return { ...cloneOf(text), id: itemId(text, id) };
    return { id, text: String(text ?? '').trim() };
}
function scalarOf(appearance, outfitNote, target) {
    if (target === 'outfit.note') return outfitNote ?? '';
    if (target === 'appearance.gist') return appearance.gist ?? '';
    if (target === 'appearance.notes') return appearance.notes ?? '';
    if (target.startsWith('appearance.features.')) return featureText(appearance.features?.[target.slice('appearance.features.'.length)]);
    const simple = target.startsWith('appearance.') ? target.slice('appearance.'.length) : '';
    if (simple && !simple.includes('.') && !simple.endsWith('+') && simple !== 'features' && simple !== 'marks') return String(appearance[simple] ?? '');
    return '';
}
function writeScalar(appearance, outfit, target, value) {
    if (target === 'outfit.note') { outfit.note = value; return; }
    if (target === 'appearance.gist') { appearance.gist = value; return; }
    if (target === 'appearance.notes') { appearance.notes = value; return; }
    if (target.startsWith('appearance.features.')) {
        const k = target.slice('appearance.features.'.length);
        appearance.features = appearance.features ?? {};
        const cur = appearance.features[k];
        appearance.features[k] = isObj(cur) ? { ...cur, text: value } : value;
        return;
    }
    const simple = target.startsWith('appearance.') ? target.slice('appearance.'.length) : '';
    if (simple && !simple.includes('.') && !simple.endsWith('+')) appearance[simple] = value;
}

/**
 * Current appearance from the file base plus active ops.
 * Set stacks per key (latest active wins; a temp on top of a lasting or earlier temp); add phrases
 * render in start order and expire exactly. A full-scope rewrite is the only pending/model path,
 * and only when its effect-set has no cache.
 */

/** Cast-pane rows: the winning set per target, every add, and removes. Looks still uses `modifiers` (add phrases only). */
function paneModifierRows(active) {
    const rows = [];
    const sets = new Map();
    for (const o of active ?? []) {
        if (!o || o.op === 'full') continue;
        const text = typeof o.text === 'string' ? o.text : (isObj(o.text) ? String(o.text.text ?? o.text.garment ?? '').trim() : '');
        const row = { target: o.target, text, start: Number(o.start) || 0, lasts: o.lasts, op: o.op, owner: o.owner, identity: o.identity, decisionRev: o.decisionRev, intent: o.intent, ...(o.imported ? { imported: true } : {}) };
        if (o.op === 'set') sets.set(o.target, row);
        else rows.push(row);
    }
    return [...sets.values(), ...rows];
}

export function composeAppearance(base, ops, { elapsed = null, caches = {}, person = null } = {}) {
    const appearance = cloneOf(base?.appearance ?? {}) ?? {};
    const outfit = { note: base?.outfitNote ?? base?.outfit?.note ?? '', worn: listOf(base?.worn ?? base?.outfit?.worn), carried: listOf(base?.carried ?? base?.outfit?.carried) };
    const warnings = [];
    const resolved = [];
    for (const raw of ops ?? []) {
        if (!raw || raw.off === true) continue;
        const op = raw.op === 'full' ? 'full' : raw.op;
        if (!APPEARANCE_OPS.includes(op) && op !== 'full') continue;
        if (op === 'full') { resolved.push({ ...raw, op: 'full', target: 'appearance' }); continue; }
        const r = resolveTarget(raw.target, person ?? base);
        if (r.warning) warnings.push(r.warning);
        resolved.push({ ...raw, op, target: r.target });
    }
    const active = resolved.filter(o => opActive(o, elapsed));
    if (!active.length && !(ops ?? []).some(o => o && o.op === 'full')) {
        const looks = assembleLooks(appearance.gist ?? '', []);
        return { appearance, worn: outfit.worn, carried: outfit.carried, outfitNote: outfit.note, looks, modifiers: [], modifierRows: [], staleGist: false, fallback: false, how: 'base', needsModel: false, key: '', warnings };
    }

    const fulls = active.filter(o => o.op === 'full');
    const stages = fullStageKeys(active);
    let key = fullSetKey(active);
    let how = 'engine';
    let needsModel = false;
    // One layer of full rewrites: its cached (or stored) payload replaces the appearance it sits on. false: no payload yet.
    const applyStage = (list, k) => {
        if (!list.length) return true;
        const hit = k && caches[k];
        const fromOp = [...list].reverse().find(o => isObj(o.result) || isObj(o.text) || (typeof o.text === 'string' && o.text.trim().startsWith('{')));
        const payload = hit || (fromOp && (isObj(fromOp.result) ? fromOp.result : isObj(fromOp.text) ? fromOp.text : null));
        if (hit) how = 'reuse';
        if (!payload) { needsModel = true; how = 'pending'; key = k; return false; }
        const app = (payload.appearance && isObj(payload.appearance)) ? payload.appearance
            : (payload.gist || payload.notes || payload.features || payload.marks) ? payload : null;
        if (app) {
            // The model never saw `at` or `gistFrom`: marks are matched back by id (an existing mark keeps its zones, a new one is `where` only),
            // and Written from stays as it was, less any key the rewrite no longer has. Each stage restores against the appearance it sits on.
            const baseMarks = appearance.marks, baseGistFrom = appearance.gistFrom;
            Object.assign(appearance, cloneOf(app));
            if (app.marks !== undefined) appearance.marks = npc.mergeFullMarks(baseMarks, app.marks);
            if (baseGistFrom !== undefined) appearance.gistFrom = baseGistFrom; else delete appearance.gistFrom;
            if (Array.isArray(appearance.gistFrom)) appearance.gistFrom = appearance.gistFrom.filter(k => npc.GIST_FIELDS.includes(k) || Object.prototype.hasOwnProperty.call(appearance.features ?? {}, k));
        }
        if (payload.outfit && isObj(payload.outfit)) {
            if (payload.outfit.note != null) outfit.note = payload.outfit.note;
            if (payload.outfit.worn) outfit.worn = listOf(payload.outfit.worn);
            if (payload.outfit.carried) outfit.carried = listOf(payload.outfit.carried);
        }
        if (payload.worn) outfit.worn = listOf(payload.worn);
        if (payload.carried) outfit.carried = listOf(payload.carried);
        if (payload.outfitNote != null) outfit.note = payload.outfitNote;
        return true;
    };
    // Lasting fulls rewrite the base; the temporary ones overlay that result and wait for it.
    if (applyStage(fulls.filter(o => !isTemp(o)), stages.lasting)) applyStage(fulls.filter(isTemp), stages.temp);

    // A set on appearance.notes with no text is the only remaining light-edit model path.
    if (active.some(o => o.op === 'set' && o.target === 'appearance.notes' && !String(o.text ?? '').trim())) {
        needsModel = true;
        if (how !== 'reuse') how = 'pending';
    }

    const byTarget = new Map();
    const modifiers = [];
    const nextId = prefix => `${prefix}${Math.abs(hashStr(`${prefix}|${elapsed}|${modifiers.length}`)).toString(36)}`;
    for (const o of active) {
        if (o.op === 'full') continue;
        const t = o.target;
        if (o.op === 'add' && !t.endsWith('+') && !t.endsWith('-') && !/^appearance\.marks\./.test(t) && !/^outfit\.(worn|carried)\./.test(t)) {
            modifiers.push({ target: t, text: String(o.text ?? '').trim(), start: Number(o.start) || 0, lasts: o.lasts, op: 'add', owner: o.owner, identity: o.identity, decisionRev: o.decisionRev, intent: o.intent, ...(o.imported ? { imported: true } : {}) });
            if (!byTarget.has(t)) byTarget.set(t, { sets: [], adds: [] });
            byTarget.get(t).adds.push(o);
            continue;
        }
        if (o.op === 'set') {
            if (!byTarget.has(t)) byTarget.set(t, { sets: [], adds: [] });
            byTarget.get(t).sets.push(o);
            continue;
        }
        if (t === 'appearance.marks+' || (o.op === 'add' && t === 'appearance.marks')) {
            appearance.marks = appearance.marks ?? [];
            const id = itemId(isObj(o.text) ? o.text : { id: o.markId }, o.markId || nextId('mk_'));
            if (!appearance.marks.some(m => m.id === id)) {
                const where = String(o.where ?? (isObj(o.text) ? (o.text.where ?? '') : '') ?? '').trim();
                const text = isObj(o.text) ? String(o.text.text ?? '').trim() : String(o.text ?? '').trim();
                appearance.marks.push({ id, text, ...(where ? { where } : {}) }); // plain words from the model; `at` is zones only (picked in the editor)
            }
            continue;
        }
        if (o.op === 'remove' && /^appearance\.marks\./.test(t)) {
            const id = t.slice('appearance.marks.'.length);
            appearance.marks = (appearance.marks ?? []).filter(m => m.id !== id);
            continue;
        }
        if (t === 'outfit.worn+' || t === 'outfit.carried+' ) {
            const list = t.startsWith('outfit.worn') ? 'worn' : 'carried';
            const item = asItem(o.text, itemId(o.text, o.itemId || nextId('it_')));
            if (!outfit[list].some(x => x.id === item.id)) outfit[list].push(item);
            continue;
        }
        if (o.op === 'remove' || t === 'outfit.worn-' || t === 'outfit.carried-') {
            const list = t.includes('carried') ? 'carried' : 'worn';
            const id = t.startsWith('outfit.worn.') ? t.slice('outfit.worn.'.length)
                : t.startsWith('outfit.carried.') ? t.slice('outfit.carried.'.length)
                : String(o.itemId ?? o.text ?? '').trim();
            if (id) outfit[list] = outfit[list].filter(x => x.id !== id && String(x.garment ?? x.text ?? '') !== id);
            continue;
        }
    }

    for (const [t, { sets, adds }] of byTarget) {
        // Latest-wins: the last active set in start order (then insertion) is the visible text.
        if (sets.length) {
            const ordered = sets.slice().sort((a, b) => (Number(a.start) || 0) - (Number(b.start) || 0));
            const latest = ordered[ordered.length - 1];
            const text = String(latest.text ?? '').trim();
            // An empty set on notes waits for the light-edit call; do not wipe the base.
            if (text || t !== 'appearance.notes') writeScalar(appearance, outfit, t, text);
        }
    }

    const gistFrom = Array.isArray(appearance.gistFrom) ? appearance.gistFrom.map(String) : [];
    const lastIndex = pred => { let i = -1; active.forEach((o, idx) => { if (pred(o)) i = idx; }); return i; };
    const isGistFromTarget = t => { const key = npc.gistKeyOfTarget(t); return !!key && gistFrom.includes(key); };
    // A lasting change: a set that does not run out, or (marks have no set) a mark added or removed for good.
    const markEdit = o => (o.op === 'add' || o.op === 'remove') && npc.gistKeyOfTarget(o.target) === 'marks';
    const lastingSet = o => (o.op === 'set' || markEdit(o)) && !(Number(o.lasts) > 0);
    // A later lasting set on the gist itself (Rewrite gist) clears stale until another gistFrom key changes after it.
    const lastingSetOnGistFrom = lastIndex(o => lastingSet(o) && isGistFromTarget(o.target)) > lastIndex(o => o.op === 'set' && !(Number(o.lasts) > 0) && o.target === 'appearance.gist');
    const tempSetOnGistFrom = active.some(o => (o.op === 'set' || markEdit(o)) && Number(o.lasts) > 0 && isGistFromTarget(o.target));
    const phrases = modifiers.map(m => m.text).filter(Boolean);
    const useFallback = !needsModel && (lastingSetOnGistFrom || tempSetOnGistFrom);
    const looks = useFallback ? fallbackLooks(appearance, gistFrom, phrases) : assembleLooks(appearance.gist ?? '', phrases);
    // Folded notes / outfit.note include add phrases; feature keys stay the base (featureList applies renderValue).
    const phraseOf = target => modifiers.filter(m => m.target === target).map(m => m.text);
    const notes = renderValue(appearance.notes, phraseOf('appearance.notes'));
    const outfitNote = renderValue(outfit.note, phraseOf('outfit.note'));
    return {
        appearance: { ...appearance, notes }, worn: outfit.worn, carried: outfit.carried, outfitNote,
        looks, modifiers, modifierRows: paneModifierRows(active), staleGist: lastingSetOnGistFrom, fallback: useFallback,
        how, needsModel, key, warnings,
    };
}

function hashStr(s) {
    let h = 5381;
    const t = String(s);
    for (let i = 0; i < t.length; i++) h = Math.imul(h, 33) ^ t.charCodeAt(i);
    return h >>> 0;
}


/** A full-scope rewrite answer: `{appearance: {...}}` or a bare appearance object (gist / features / notes). */
export function readFullAppearanceAnswer(ans) {
    if (!ans || typeof ans !== 'object' || Array.isArray(ans)) return null;
    if (ans.appearance && typeof ans.appearance === 'object' && !Array.isArray(ans.appearance)) return ans.appearance;
    if (ans.gist || ans.features || ans.notes || ans.marks) return ans;
    return null;
}

/** What a full-scope rewrite reply is, before any cache is written. */
export function classifyFullReply(raw) {
    const text = String(raw ?? '').trim();
    if (!text) return { kind: 'empty', answer: null, reason: 'empty answer' };
    const obj = readFirstJsonObject(text);
    if (obj.truncated) return { kind: 'truncated', answer: null, reason: 'the answer was cut off before the JSON closed' };
    if (!obj.value || typeof obj.value !== 'object' || Array.isArray(obj.value)) {
        if (REFUSAL_RE.test(text)) return { kind: 'refusal', answer: null, reason: 'the model refused' };
        return { kind: 'malformed', answer: null, reason: 'the answer was not JSON' };
    }
    const got = readFullAppearanceAnswer(obj.value);
    if (!got) return { kind: 'malformed', answer: null, reason: 'the JSON had no appearance object' };
    return { kind: 'ok', answer: got, outfit: obj.value.outfit, reason: '' };
}

/** A gist-rewrite answer: `{gist}` or `{looks}`. */
export function readGistRewriteAnswer(ans) {
    if (!ans || typeof ans !== 'object' || Array.isArray(ans)) return null;
    const gist = String(ans.gist ?? ans.looks ?? '').trim();
    return gist || null;
}

/** What a stale-gist rewrite reply is. */
export function classifyGistRewriteReply(raw) {
    const text = String(raw ?? '').trim();
    if (!text) return { kind: 'empty', answer: null, reason: 'empty answer' };
    const obj = readFirstJsonObject(text);
    if (obj.truncated) return { kind: 'truncated', answer: null, reason: 'the answer was cut off before the JSON closed' };
    if (!obj.value || typeof obj.value !== 'object' || Array.isArray(obj.value)) {
        if (REFUSAL_RE.test(text)) return { kind: 'refusal', answer: null, reason: 'the model refused' };
        return { kind: 'malformed', answer: null, reason: 'the answer was not JSON' };
    }
    const gist = readGistRewriteAnswer(obj.value);
    if (!gist) return { kind: 'malformed', answer: null, reason: 'the JSON had no gist' };
    return { kind: 'ok', answer: gist, reason: '' };
}

/** A Split-into-features answer: `{features: {hair: "..."}, notes?: "..."}` or bare feature keys plus optional notes. */
export function readSplitAnswer(ans) {
    if (!ans || typeof ans !== 'object' || Array.isArray(ans)) return null;
    const features = {};
    const src = ans.features && typeof ans.features === 'object' && !Array.isArray(ans.features) ? ans.features : ans;
    for (const [k, v] of Object.entries(src)) {
        if (k === 'notes' || k === 'remainder' || k === 'gist' || k === 'looks') continue;
        const text = typeof v === 'string' ? v.trim() : String(v?.text ?? '').trim();
        const key = String(k).trim().toLowerCase().replace(/\s+/g, '_');
        if (key && text) features[key] = text;
    }
    if (!Object.keys(features).length) return null;
    const notes = String(ans.notes ?? ans.remainder ?? '').trim();
    return { features, notes };
}

/** What a Split-into-features reply is. */
export function classifySplitReply(raw) {
    const text = String(raw ?? '').trim();
    if (!text) return { kind: 'empty', answer: null, reason: 'empty answer' };
    const obj = readFirstJsonObject(text);
    if (obj.truncated) return { kind: 'truncated', answer: null, reason: 'the answer was cut off before the JSON closed' };
    if (!obj.value || typeof obj.value !== 'object' || Array.isArray(obj.value)) {
        if (REFUSAL_RE.test(text)) return { kind: 'refusal', answer: null, reason: 'the model refused' };
        return { kind: 'malformed', answer: null, reason: 'the answer was not JSON' };
    }
    const got = readSplitAnswer(obj.value);
    if (!got) return { kind: 'malformed', answer: null, reason: 'the JSON had no feature keys' };
    return { kind: 'ok', answer: got, reason: '' };
}
