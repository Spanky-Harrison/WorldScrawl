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
    // LD-20 item 1: clothing condition words land on the outfit note (worn+/worn- still add or take off an item).
    worn: 'outfit.note', clothes: 'outfit.note', clothing: 'outfit.note',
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

// —— LD-21: a target that names a body part the person does not have becomes a new feature (appearance.features.<key>).
/** A feature key from a tracker name: lowercase snake_case ("Dorsal Fins" → "dorsal_fins"); '' when nothing is left. */
export const featureKeyOf = raw => String(raw ?? '').trim().toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
/** A key a new feature may have: starts with a letter, letters, digits and single underscores, at most 40 characters. */
export const validFeatureKey = k => /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/.test(k) && k.length <= 40;
/** The plain singular of a key's last word ("tails" → "tail", "eyelashes" → "eyelash", "bodies" → "body"; "glass" stays). */
const singular = w => w.replace(/ies$/, 'y').replace(/(ch|sh|ss|x|z)es$/, '$1').replace(/([^s])s$/, '$1');
/** The form two names are compared in: underscores, hyphens and spaces gone, last word singular ("Dorsal-Fins" → "dorsalfin"). */
export const nameForm = raw => singular(featureKeyOf(raw)).replace(/_/g, '');
/**
 * The existing feature key a name means (LD-21 near-duplicate rule), or null. When in doubt the name is a new feature
 * (no typo matching; LD-22 adds rule 3, the explicit sure-shot synonym list, after these two).
 * 1. The same key, ignoring case. 2. The same name form: case, underscores, hyphens and spaces ignored, and the last word
 * singular ("Tails", "tail", "TAIL" and "dorsal-fins" / "dorsal_fin" are one name).
 */
export function existingFeatureKey(raw, features) {
    const keys = Object.keys(features ?? {});
    const low = String(raw ?? '').trim().toLowerCase();
    const exact = keys.find(k => k === raw) ?? keys.find(k => k.toLowerCase() === low);
    if (exact) return exact;
    const f = nameForm(raw);
    if (!f) return null;
    return keys.find(k => nameForm(k) === f) ?? null;
}
/**
 * LD-22: rule 3, the explicit synonym list (plugin/shared/feature-synonyms.mjs, sure shots only). Runs after rules 1 and 2.
 * The name and each group word are compared in the same name form. It maps only onto a key the person already has:
 * - null: the name is in no group, or the person has no key from its group (the name is then a new feature under its own key);
 * - {key}: the person has exactly one key from the group;
 * - {keys}: the person has two or more keys from the group (don't guess).
 */
export function synonymFeatureKey(raw, features) {
    const f = nameForm(raw);
    if (!f) return null;
    const groups = Array.isArray(npc.FEATURE_SYNONYM_GROUPS) ? npc.FEATURE_SYNONYM_GROUPS : [];
    const group = groups.find(g => Array.isArray(g) && g.some(w => nameForm(w) === f));
    if (!group) return null;
    const forms = new Set(group.map(nameForm));
    const keys = Object.keys(features ?? {}).filter(k => forms.has(nameForm(k)));
    if (!keys.length) return null;
    return keys.length === 1 ? { key: keys[0] } : { keys };
}
/** The words of a body-part name as the card shows them ("features.Belly-Button" → "belly button"). */
const shownWords = raw => String(raw ?? '').trim().replace(/^(?:appearance\.)?features\./i, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
/** Names a new feature may not take: the cast record's reserved feature names and every other appearance or outfit field word. */
const FIELD_WORDS = new Set([...(npc.RESERVED_FEATURE_KEYS ?? []), 'features', 'feature', 'appearance', 'outfit', 'worn', 'carried', 'looks', 'body', 'summary', 'note',
    'clothes', 'clothing', 'wearing', 'item', 'items', 'mark', 'kind', 'pronouns', 'name', 'role'].map(nameForm));
/** The appearance.* paths the composer writes (besides features.<key> and marks.<id>), and the outfit.* ones (besides worn.<id> / carried.<id>). */
const APPEARANCE_PATHS = new Set(['notes', 'gist', 'age', 'size', 'build', 'build_detail', 'height', 'gait', 'marks', 'marks+']);
const OUTFIT_PATHS = new Set(['note', 'worn+', 'worn-', 'carried+', 'carried-']);
const NOTES = 'appearance.notes';
const fellBack = (input, why) => ({ target: NOTES, warning: `unknown target "${input}"${why ? ` (${why})` : ''}; fell back to ${NOTES}` });
const itemsOf = (person, list) => { const v = person?.[list] ?? person?.outfit?.[list]; return Array.isArray(v) ? v : []; };
/** A worn or carried item a name means (its id, garment or text): ['worn' | 'carried', id] or null. */
function itemNamed(raw, person) {
    const f = nameForm(raw);
    if (!f) return null;
    for (const list of ['worn', 'carried']) {
        for (const x of itemsOf(person, list)) {
            if (!x?.id) continue;
            if ([x.id, x.garment, x.text].some(n => n && nameForm(n) === f)) return [list, x.id];
        }
    }
    return null;
}
const markNamed = (raw, person) => { const k = String(raw ?? '').trim(); return (person?.appearance?.marks ?? []).find(m => m?.id && (m.id === k || nameForm(m.id) === nameForm(k)))?.id ?? null; };

/**
 * A target string to a canonical path {target, warning?, newFeature?}.
 * - op full: the bare target `appearance` (a full rewrite remakes the whole appearance, whatever key it named).
 * - An alias (notes, looks, worn, outfit.note, worn+ …) or a known appearance.* / outfit.* path is kept (appearance.looks →
 *   appearance.gist; outfit.worn / outfit.carried take an item on with add and off with remove, else the outfit note).
 * - A worn or carried item's name: remove takes it off (outfit.worn.<id>); any other op is the clothing's condition (outfit.note).
 *   A mark's id with remove takes the mark off.
 * - A body part, plain ("fins") or prefixed ("features.fins", "appearance.features.fins", "appearance.fins"): an existing feature
 *   (or its near-duplicate, existingFeatureKey) is that feature. LD-21: with set or add, a part the person does not have becomes
 *   a new feature `appearance.features.<featureKeyOf(name)>` ({newFeature: true}), unless the name is a field word (reserved),
 *   not a valid key, or the person already has CAPS.features features; those fall back to appearance.notes with a warning
 *   naming why, as does an unknown appearance.* / outfit.* path. `stored`: the target was resolved when the change was made
 *   (the composer replaying it), so the feature limit is not counted again.
 * - LD-22: after rules 1 and 2, a sure-shot synonym (synonymFeatureKey) of exactly one key the person has is that key, and the
 *   result says so ({synonym: {from, to}}, for the card). Two or more keys of the group: notes with a warning. Stored replays
 *   do not run rule 3.
 */
export function resolveTarget(raw, person, { op = '', stored = false } = {}) {
    const input = String(raw ?? '').trim();
    if (!input) return { target: NOTES, warning: `missing target; fell back to ${NOTES}` };
    if (op === 'full') return { target: 'appearance' };
    // Ast r1 blocker: a stored target was resolved when the change was made. A canonical feature path is kept as it is, even
    // when the person the walk replays on (the pinned base) does not have that feature yet (an earlier op in the same walk
    // made it): no near-duplicate or synonym matching, no remove-existence check, no feature limit.
    const canon = stored ? /^appearance\.features\.([a-z][a-z0-9]*(?:_[a-z0-9]+)*)$/.exec(input) : null;
    if (canon && validFeatureKey(canon[1])) return { target: input };
    const lower = input.toLowerCase();
    const alias = TARGET_ALIAS[input] || TARGET_ALIAS[lower];
    if (alias) return { target: alias };
    const features = person?.appearance?.features ?? {};
    // LD-22 rule 3: a sure-shot synonym of a key the person has. Not on a stored replay (the target was resolved when the
    // change was made). {hit} the one key; {ambiguous} two or more keys of the group; null none.
    const synonym = name => {
        if (stored) return null;
        const syn = synonymFeatureKey(name, features);
        if (!syn) return null;
        if (syn.keys) return { ambiguous: fellBack(input, `"${shownWords(name)}" is a synonym of more than one of their features: ${syn.keys.join(', ')}`) };
        const from = shownWords(name), to = shownWords(syn.key);
        return { hit: { target: `appearance.features.${syn.key}`, ...(from !== to ? { synonym: { from, to } } : {}) } };
    };
    const asFeature = (name, shown) => {
        const had = existingFeatureKey(name, features);
        if (typeof had === 'string') return { target: `appearance.features.${had}` };
        const syn = synonym(name);
        if (syn?.hit) return syn.hit;
        if (syn?.ambiguous) return syn.ambiguous;
        if (op === 'remove') return fellBack(shown, 'no such feature to remove');
        const key = featureKeyOf(name);
        if (!key) return fellBack(shown, 'no feature name');
        if (FIELD_WORDS.has(nameForm(key))) return fellBack(shown, `"${key}" is a reserved name`);
        if (!validFeatureKey(key)) return fellBack(shown, `"${key}" is not a valid feature name`);
        const cap = npc.CAPS?.features ?? 12;
        if (!stored && Object.keys(features).length >= cap) return fellBack(shown, `already ${cap} features, the limit`);
        return { target: `appearance.features.${key}`, newFeature: true };
    };
    const m = /^(?:appearance\.)?features\.(.*)$/i.exec(input);
    if (m) return asFeature(m[1], input);
    const path = /^(appearance|outfit)\.(.+)$/i.exec(input);
    if (path) {
        const [, root0, rest] = path;
        const root = root0.toLowerCase();
        const sub = TARGET_ALIAS[rest] || TARGET_ALIAS[rest.toLowerCase()];
        if (root === 'appearance') {
            if (APPEARANCE_PATHS.has(rest)) return { target: `appearance.${rest}` };
            if (/^marks\.[^.]+$/.test(rest)) return { target: `appearance.${rest}` };
            if (sub && sub.startsWith('appearance.')) return { target: sub };
            const had = existingFeatureKey(rest, features);
            if (typeof had === 'string') return { target: `appearance.features.${had}` };
            const syn = synonym(rest);
            if (syn?.hit) return syn.hit;
            if (syn?.ambiguous) return syn.ambiguous;
            return fellBack(input, 'not a known field');
        }
        if (OUTFIT_PATHS.has(rest) || /^(worn|carried)\.[^.]+$/.test(rest)) return { target: `outfit.${rest}` };
        if (rest === 'worn' || rest === 'carried') return { target: op === 'add' ? `outfit.${rest}+` : op === 'remove' ? `outfit.${rest}-` : 'outfit.note' };
        if (sub && sub.startsWith('outfit.')) return { target: sub };
        return fellBack(input, 'not a known field');
    }
    const item = itemNamed(input, person);
    if (item) return { target: op === 'remove' ? `outfit.${item[0]}.${item[1]}` : 'outfit.note' };
    if (op === 'remove') { const mk = markNamed(input, person); if (mk) return { target: `appearance.marks.${mk}` }; }
    if (lower === 'marks' || lower === 'mark') return op === 'add' ? { target: 'appearance.marks+' } : fellBack(input, 'marks take add, or remove with a mark id');
    if (lower === 'carried') return op === 'add' ? { target: 'outfit.carried+' } : op === 'remove' ? { target: 'outfit.carried-' } : fellBack(input, 'carried takes add or remove');
    return asFeature(input, input);
}

/** LD-21: the op a change on a new feature is stored as. A new part has no text to add a phrase to, so `add` is its first text (`set`). */
export const opForTarget = (op, resolved) => (resolved?.newFeature && op === 'add' ? 'set' : op);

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
    // M3a: an item's state rides as an object (normalized by the outfit action); it is kept as it is.
    if (isObj(args.text)) return { ...args, op, target, text: cloneOf(args.text), intent: intent || String(args.text.text ?? '').trim() };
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
/** The words of a run of full rewrites, in time order, as one key part ("transformation: …||massive breasts …"). */
export const fullRunText = list => (list ?? []).filter(o => o && o.op === 'full').map(o => fullChangeText(o).toLowerCase()).filter(Boolean).join('||');
const IN_SEP = ' @in:';
/**
 * The cache key of a run of consecutive full rewrites (LD-20): its texts in time order, then the fingerprint of the
 * appearance it is written on (the pinned base plus the replace layers earlier in time; add phrases never count).
 */
export const fullRunKey = (list, fingerprint) => `${fullRunText(list)}${IN_SEP}${fingerprint}`;
/** {texts: [...], fingerprint} of a run key, or null when the key is not one. */
export function readRunKey(key) {
    const k = String(key ?? '');
    const at = k.lastIndexOf(IN_SEP);
    if (at < 0) return null;
    return { texts: k.slice(0, at).split('||').filter(Boolean), fingerprint: k.slice(at + IN_SEP.length) };
}
/**
 * A cached answer for a superset of this run on the same input (LD-20 item 4): the same run with one or more of its
 * full rewrites still in it, written on the same fingerprint. {key, payload, dropped: [texts]} with the fewest extra
 * changes, or null. `texts` are the run's own texts in order; the superset must contain them in the same order.
 */
export function supersetRun(caches, texts, fingerprint) {
    let best = null;
    for (const [k, payload] of Object.entries(caches ?? {})) {
        const r = readRunKey(k);
        if (!r || r.fingerprint !== fingerprint || r.texts.length <= texts.length || !payload) continue;
        const dropped = [];
        let i = 0;
        for (const t of r.texts) { if (i < texts.length && t === texts[i]) i++; else dropped.push(t); }
        if (i !== texts.length) continue;
        if (!best || dropped.length < best.dropped.length) best = { key: k, payload, dropped };
    }
    return best;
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
/**
 * M3a: one item-state change onto a worn item. `state` is {text (a phrase: "torn open"), bare (plain zones it uncovers),
 * transparency, tightness, toggle ({hood: true}), color, material}, or a plain phrase. Phrases are kept in order as `mods`
 * ("now torn open"); bare zones are added; the overrides replace the item's own; a toggle turns its zones on or off.
 */
export function applyItemState(item, state) {
    const out = cloneOf(item) ?? {};
    const st = isObj(state) ? state : { text: String(state ?? '') };
    const phrase = String(st.text ?? '').trim();
    if (phrase && !(out.mods ?? []).includes(phrase)) out.mods = [...(Array.isArray(out.mods) ? out.mods : []), phrase];
    if (Array.isArray(st.bare) && st.bare.length) out.bare = [...new Set([...(Array.isArray(out.bare) ? out.bare : []), ...st.bare.map(String)])];
    for (const k of ['transparency', 'tightness', 'color', 'material']) if (typeof st[k] === 'string' && st[k].trim()) out[k] = st[k].trim();
    if (isObj(st.toggle)) {
        const on = new Set(Array.isArray(out.toggled) ? out.toggled : []);
        for (const [name, v] of Object.entries(st.toggle)) { if (v) on.add(name); else on.delete(name); }
        if (on.size) out.toggled = [...on]; else delete out.toggled;
    }
    return out;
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

/** A phrase add: it renders as "(now …)" on its field. Item ops (marks+, worn+/-, carried+/-, an item's own key) are not. */
export const isPhraseAdd = o => {
    const t = String(o?.target ?? '');
    return o?.op === 'add' && !t.endsWith('+') && !t.endsWith('-') && !/^appearance\.marks\./.test(t) && !/^outfit\.(worn|carried)\./.test(t);
};
/** The resolved row a target writes (REVIEW_ROWS keys: body, outfit, looks, age, size, height, build, gait, features, marks, worn, carried). */
export function rowOfTarget(target) {
    const t = String(target ?? '');
    if (t === 'appearance.notes') return 'body';
    if (t === 'outfit.note') return 'outfit';
    if (t === 'appearance.gist') return 'looks';
    if (t.startsWith('appearance.features.')) return 'features';
    if (t === 'appearance.marks' || t === 'appearance.marks+' || t.startsWith('appearance.marks.')) return 'marks';
    if (t.startsWith('outfit.worn')) return 'worn';
    if (t.startsWith('outfit.carried')) return 'carried';
    if (t === 'appearance.build_detail') return 'build';
    const k = t.startsWith('appearance.') ? t.slice('appearance.'.length) : '';
    return ['age', 'size', 'height', 'build', 'gait'].includes(k) ? k : '';
}
/** The rows a full rewrite's payload writes: every key it carries. */
function payloadRows(payload) {
    const app = isObj(payload?.appearance) ? payload.appearance : payload ?? {};
    const rows = new Set();
    if (app.gist !== undefined) rows.add('looks');
    if (app.notes !== undefined) rows.add('body');
    for (const k of ['age', 'size', 'height', 'gait']) if (app[k] !== undefined) rows.add(k);
    if (app.build !== undefined || app.build_detail !== undefined) rows.add('build');
    if (app.features !== undefined) rows.add('features');
    if (app.marks !== undefined) rows.add('marks');
    const of = isObj(payload?.outfit) ? payload.outfit : {};
    if (of.note != null || payload?.outfitNote != null) rows.add('outfit');
    if (of.worn || payload?.worn) rows.add('worn');
    if (of.carried || payload?.carried) rows.add('carried');
    return rows;
}
/** A value with sorted keys and no empty parts ('' / null / [] / {}), so two copies of one look fingerprint the same. */
function canonical(v) {
    if (Array.isArray(v)) return v.map(canonical);
    if (!isObj(v)) return v;
    const out = {};
    for (const k of Object.keys(v).sort()) {
        const x = canonical(v[k]);
        if (x === '' || x == null || (Array.isArray(x) && !x.length) || (isObj(x) && !Object.keys(x).length)) continue;
        out[k] = x;
    }
    return out;
}
/** What makes a replace layer this layer (its words and its time), for a later full rewrite's fingerprint. */
const layerSig = o => o?.contentId || `l${Math.abs(hashStr(JSON.stringify([o?.op, o?.target, o?.text ?? '', o?.where ?? '', o?.itemId ?? '', o?.markId ?? '', Number(o?.start) || 0, o?.lasts ?? null]))).toString(36)}`;
/**
 * LD-20 r1 blocker 2: the id of a mark or item whose op names none. Derived from the op itself (its owner, contentId, or
 * its own words and start), never from elapsed or a counter, so the id in appearance.marks / worn is the same on every
 * turn and in every chat, and a later full rewrite's fingerprint does not move.
 */
const stableId = (prefix, o) => `${prefix}${Math.abs(hashStr(`${prefix}|${o?.owner || layerSig(o)}`)).toString(36)}`;
/** The owners a committed "end" op stops (LD-20 item 9), as of `elapsed`: an end counts from its own start on. */
export function endedOwners(ops, elapsed = null) {
    const out = new Map();
    for (const o of ops ?? []) {
        if (!o || o.off === true || o.op !== 'end' || !o.endsOwner) continue;
        const at = Number(o.start);
        if (Number.isFinite(elapsed) && Number.isFinite(at) && at > elapsed) continue;
        if (!out.has(o.endsOwner) || Number(out.get(o.endsOwner).start) > at) out.set(o.endsOwner, o);
    }
    return out;
}

/**
 * Current appearance from the file base plus active ops (LD-20): one walk in time order (start, then the order supplied:
 * imported effects, then chat message and stamp order). Each replace layer (set, item op, a run of full rewrites) writes
 * the fields it carries over what came before it; a later layer wins only where it writes. Add phrases are their own
 * layer: every active one renders on its field, over whatever replace wrote it, whenever it came. A run of consecutive
 * full rewrites is one model answer, cached under its texts plus the fingerprint of the replace-only appearance it is
 * written on; adds are never in that input, so an add starting or ending never asks the model again.
 */
/** The answer an op carries: its `result` (a cast file's active effect), or a JSON object in `text`. */
const ownResult = o => (isObj(o?.result) ? o.result : isObj(o?.text) ? o.text : null);
const carriesResult = o => o?.op === 'full' && !!ownResult(o);
/**
 * LD-20 r1 blocker 1: an op result whose run key (resultKey, stored with it) is not a run of this walk is a cached answer
 * for a larger run (one of its fulls has since expired or ended): offer it to supersetRun so the removal call takes just
 * the dropped texts out. One already used as its own run's answer (its key is one of `runs`) is left alone.
 */
function withOpResults(caches, ops, runs) {
    const extra = {};
    const known = new Set((runs ?? []).map(r => r.key));
    for (const o of ops ?? []) {
        if (!carriesResult(o) || typeof o.resultKey !== 'string' || !readRunKey(o.resultKey) || caches?.[o.resultKey] || known.has(o.resultKey)) continue;
        extra[o.resultKey] = ownResult(o);
    }
    return Object.keys(extra).length ? { ...(caches ?? {}), ...extra } : caches;
}

export function composeAppearance(base, ops, { elapsed = null, caches = {}, person = null } = {}) {
    const appearance = cloneOf(base?.appearance ?? {}) ?? {};
    const outfit = { note: base?.outfitNote ?? base?.outfit?.note ?? '', worn: listOf(base?.worn ?? base?.outfit?.worn), carried: listOf(base?.carried ?? base?.outfit?.carried) };
    const warnings = [];
    const resolved = [];
    const ended = endedOwners(ops, elapsed);
    for (const raw of ops ?? []) {
        if (!raw || raw.off === true || raw.op === 'end') continue;
        if (raw.owner && ended.has(raw.owner)) continue;
        const op = raw.op;
        if (!APPEARANCE_OPS.includes(op)) continue;
        if (op === 'full') { resolved.push({ ...raw, op: 'full', target: 'appearance' }); continue; }
        const r = resolveTarget(raw.target, person ?? base, { op, stored: true });
        if (r.warning) warnings.push(r.warning);
        resolved.push({ ...raw, op, target: r.target }); // the op as stored: a new feature's add became a set when it was made (opForTarget)
    }
    // Time order. Array sort is stable, so ops that start in the same second keep the order they were supplied in.
    const active = resolved.filter(o => opActive(o, elapsed)).sort((a, b) => (Number(a.start) || 0) - (Number(b.start) || 0));
    if (!active.length) {
        const looks = assembleLooks(appearance.gist ?? '', []);
        return { appearance, worn: outfit.worn, carried: outfit.carried, outfitNote: outfit.note, looks, modifiers: [], modifierRows: [], staleGist: false, fallback: false, how: 'base', needsModel: false, key: '', warnings, runs: [], pendingRun: null, sources: {} };
    }

    let key = '';
    let how = 'engine';
    let needsModel = false;
    let pendingRun = null;
    const runs = [];
    const sigs = []; // the replace layers applied so far (a later full's fingerprint)
    const writers = {}; // row -> the owners of its latest replace writer
    const write = (row, owners) => { if (row) writers[row] = owners; };
    const modifiers = [];
    let gistFullAt = -1; // index (in `active`) of the last full run that wrote the gist
    const applyPayload = payload => {
        const app = (payload.appearance && isObj(payload.appearance)) ? payload.appearance
            : (payload.gist || payload.notes || payload.features || payload.marks) ? payload : null;
        if (app) {
            // The model never saw `at` or `gistFrom`: marks are matched back by id (an existing mark keeps its zones, a new one is `where` only),
            // and Written from stays as it was, less any key the rewrite no longer has.
            const baseMarks = appearance.marks, baseGistFrom = appearance.gistFrom;
            Object.assign(appearance, cloneOf(app));
            if (app.marks !== undefined) appearance.marks = npc.mergeFullMarks(baseMarks, app.marks);
            if (baseGistFrom !== undefined) appearance.gistFrom = baseGistFrom; else delete appearance.gistFrom;
            if (Array.isArray(appearance.gistFrom)) appearance.gistFrom = appearance.gistFrom.filter(k => npc.GIST_FIELDS.includes(k) || Object.prototype.hasOwnProperty.call(appearance.features ?? {}, k));
        }
        if (payload.outfit && isObj(payload.outfit)) {
            if (payload.outfit.note != null) outfit.note = payload.outfit.note;
            if (payload.outfit.worn) outfit.worn = npc.mergeFullWorn(outfit.worn, listOf(payload.outfit.worn)); // M3a: a kept item keeps its zones
            if (payload.outfit.carried) outfit.carried = listOf(payload.outfit.carried);
        }
        if (payload.worn) outfit.worn = npc.mergeFullWorn(outfit.worn, listOf(payload.worn));
        if (payload.carried) outfit.carried = listOf(payload.carried);
        if (payload.outfitNote != null) outfit.note = payload.outfitNote;
    };
    const fingerprint = () => `f${Math.abs(hashStr(JSON.stringify(canonical({ a: appearance, o: outfit, s: sigs })))).toString(36)}`;
    let run = [], runEnd = -1;
    const flush = () => {
        if (!run.length) return;
        const fp = fingerprint();
        const k = fullRunKey(run, fp);
        const owners = run.map(o => o.owner).filter(Boolean);
        let payload = null;
        if (!pendingRun) {
            payload = caches[k] || null;
            if (payload) how = 'reuse';
            // An answer an op carries (a cast file's effect) is its own answer only for the run it was written for:
            // its resultKey must be this run's key (a combined A‖B result never stands in for B alone).
            if (!payload) {
                const fromOp = [...run].reverse().find(o => carriesResult(o) && o.resultKey === k);
                payload = fromOp ? ownResult(fromOp) : null;
            }
        }
        if (payload) {
            applyPayload(payload);
            for (const row of payloadRows(payload)) write(row, owners);
            if (payloadRows(payload).has('looks')) gistFullAt = runEnd;
        } else {
            needsModel = true;
            how = 'pending';
            if (!pendingRun) {
                const texts = (readRunKey(k)?.texts) ?? [];
                pendingRun = { list: run.slice(), key: k, fingerprint: fp, texts,
                    input: { appearance: cloneOf(appearance), worn: cloneOf(outfit.worn), carried: cloneOf(outfit.carried), outfitNote: outfit.note },
                    superset: supersetRun(caches, texts, fp) };
                key = k;
            }
        }
        runs.push({ owners, key: k, temp: run.some(isTemp), payload: payload ? cloneOf(payload) : null });
        for (const o of run) sigs.push(layerSig(o));
        run = [];
    };
    // An empty set on appearance.notes waits for the light-edit call; do not wipe what is under it.
    const lightNotes = o => o.op === 'set' && o.target === 'appearance.notes' && !String(o.text ?? '').trim();
    active.forEach((o, idx) => {
        const t = o.target;
        if (o.op === 'full') { run.push(o); runEnd = idx; return; }
        if (isPhraseAdd(o)) {
            // An add is its own layer: it never splits a run of full rewrites and is never in their input.
            modifiers.push({ target: t, text: String(o.text ?? '').trim(), start: Number(o.start) || 0, lasts: o.lasts, op: 'add', owner: o.owner, identity: o.identity, decisionRev: o.decisionRev, intent: o.intent, ...(o.imported ? { imported: true } : {}) });
            return;
        }
        flush();
        if (o.op === 'set') {
            if (!lightNotes(o)) { writeScalar(appearance, outfit, t, String(o.text ?? '').trim()); write(rowOfTarget(t), [o.owner].filter(Boolean)); }
        } else if (t === 'appearance.marks+' || (o.op === 'add' && t === 'appearance.marks')) {
            appearance.marks = appearance.marks ?? [];
            const id = itemId(isObj(o.text) ? o.text : { id: o.markId }, o.markId || stableId('mk_', o));
            if (!appearance.marks.some(m => m.id === id)) {
                const where = String(o.where ?? (isObj(o.text) ? (o.text.where ?? '') : '') ?? '').trim();
                const text = isObj(o.text) ? String(o.text.text ?? '').trim() : String(o.text ?? '').trim();
                appearance.marks.push({ id, text, ...(where ? { where } : {}) }); // plain words from the model; `at` is zones only (picked in the editor)
            }
            write('marks', [o.owner].filter(Boolean));
        } else if (o.op === 'remove' && /^appearance\.marks\./.test(t)) {
            const id = t.slice('appearance.marks.'.length);
            appearance.marks = (appearance.marks ?? []).filter(m => m.id !== id);
            write('marks', [o.owner].filter(Boolean));
        } else if (t === 'outfit.worn+' || t === 'outfit.carried+') {
            const list = t.startsWith('outfit.worn') ? 'worn' : 'carried';
            const item = asItem(o.text, itemId(o.text, o.itemId || stableId('it_', o)));
            if (!outfit[list].some(x => x.id === item.id)) outfit[list].push(item);
            write(list, [o.owner].filter(Boolean));
        } else if (o.op !== 'remove' && /^outfit\.(worn|carried)\.[^.]+$/.test(t)) {
            // M3a: a worn item's state (torn open, hood up, see-through now): merged onto the item it names, never a new item.
            const list = t.startsWith('outfit.worn.') ? 'worn' : 'carried';
            const id = t.slice(`outfit.${list}.`.length);
            const at = outfit[list].findIndex(x => x.id === id);
            if (at >= 0) outfit[list][at] = applyItemState(outfit[list][at], o.text);
            write(list, [o.owner].filter(Boolean));
        } else if (o.op === 'remove' || t === 'outfit.worn-' || t === 'outfit.carried-') {
            const list = t.includes('carried') ? 'carried' : 'worn';
            const id = t.startsWith('outfit.worn.') ? t.slice('outfit.worn.'.length)
                : t.startsWith('outfit.carried.') ? t.slice('outfit.carried.'.length)
                : String(o.itemId ?? o.text ?? '').trim();
            if (id) outfit[list] = outfit[list].filter(x => x.id !== id && String(x.garment ?? x.text ?? '') !== id);
            write(list, [o.owner].filter(Boolean));
        }
        sigs.push(layerSig(o)); // item ops and sets are replace layers: in a later full rewrite's input
    });
    flush();
    if (!key && runs.length) key = runs[runs.length - 1].key;
    // A waiting run whose larger run's answer rides on an op (an imported effect) gets it as its superset: removal call, not rebuild.
    if (pendingRun && !pendingRun.superset) pendingRun.superset = supersetRun(withOpResults(caches, resolved, runs), pendingRun.texts, pendingRun.fingerprint);

    // A set on appearance.notes with no text is the only remaining light-edit model path.
    if (active.some(lightNotes)) {
        needsModel = true;
        if (how !== 'reuse') how = 'pending';
    }

    const gistFrom = Array.isArray(appearance.gistFrom) ? appearance.gistFrom.map(String) : [];
    const lastIndex = pred => { let i = -1; active.forEach((o, idx) => { if (pred(o)) i = idx; }); return i; };
    const isGistFromTarget = t => { const k = npc.gistKeyOfTarget(t); return !!k && gistFrom.includes(k); };
    // A lasting change: a set that does not run out, or (marks have no set) a mark added or removed for good.
    const markEdit = o => (o.op === 'add' || o.op === 'remove') && npc.gistKeyOfTarget(o.target) === 'marks';
    const lastingSet = o => (o.op === 'set' || markEdit(o)) && !(Number(o.lasts) > 0);
    // The gist is written last by a lasting set on it (Rewrite gist) or by a full rewrite that carried one; a set on a key
    // it is written from that comes after that leaves it stale (lasting) or shown from the keys for now (temporary).
    const gistWrittenAt = Math.max(gistFullAt, lastIndex(o => o.op === 'set' && !(Number(o.lasts) > 0) && o.target === 'appearance.gist'));
    const lastingSetOnGistFrom = lastIndex(o => lastingSet(o) && isGistFromTarget(o.target)) > gistWrittenAt;
    const tempSetOnGistFrom = active.some((o, idx) => idx > gistFullAt && (o.op === 'set' || markEdit(o)) && Number(o.lasts) > 0 && isGistFromTarget(o.target));
    const phrases = modifiers.map(m => m.text).filter(Boolean);
    const useFallback = !needsModel && (lastingSetOnGistFrom || tempSetOnGistFrom);
    const looks = useFallback ? fallbackLooks(appearance, gistFrom, phrases) : assembleLooks(appearance.gist ?? '', phrases);
    // Folded notes / outfit.note include add phrases; feature keys stay the base (featureList applies renderValue).
    const phraseOf = target => modifiers.filter(m => m.target === target).map(m => m.text);
    const notes = renderValue(appearance.notes, phraseOf('appearance.notes'));
    const outfitNote = renderValue(outfit.note, phraseOf('outfit.note'));
    // Which changes the resolved rows show (the Cast view's sources): each row's latest replace writer, plus the adds on it.
    const addOwners = pred => modifiers.filter(pred).map(m => m.owner).filter(Boolean);
    const sources = {};
    for (const [row, owners] of Object.entries(writers)) sources[row] = [...owners];
    const gistKeys = useFallback ? gistFrom.map(k => (npc.GIST_FIELDS.includes(k) ? (k === 'notes' ? 'body' : k) : 'features')) : [];
    sources.looks = [...new Set([...(useFallback ? gistKeys.flatMap(r => writers[r] ?? []) : (writers.looks ?? [])), ...addOwners(() => true)])];
    sources.body = [...new Set([...(writers.body ?? []), ...addOwners(m => m.target === 'appearance.notes')])];
    sources.outfit = [...new Set([...(writers.outfit ?? []), ...addOwners(m => m.target === 'outfit.note')])];
    return {
        appearance: { ...appearance, notes }, worn: outfit.worn, carried: outfit.carried, outfitNote,
        looks, modifiers, modifierRows: paneModifierRows(active), staleGist: lastingSetOnGistFrom, fallback: useFallback,
        how, needsModel, key, warnings, runs, pendingRun, sources,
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
