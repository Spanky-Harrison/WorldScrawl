// Tools > Garment wizard (LD-7 M3b slice 2): the world's garment catalog as its own tool, apart from the Cast editor. Browse every
// garment the world has (pack, world custom, world override of a pack garment), search and filter them, and add, edit, override,
// rename, copy or delete one in a structured form: names, category, layers, transparency, tightness, the zones it covers picked
// on the paper doll (plain zones only), and tags by facet. Every edit is checked live (POST /catalog/check); Save goes through
// POST /catalog/save and Delete through POST /catalog/delete, both into the world's own catalog (worlds/<w>/catalog/); a pack's
// files are never written. After a save or delete io.changed() refreshes the cached catalog the Cast pane's outfit rows use.
//   garmentWizard(doc, body, io) -> { el, refresh(), open(id|null), draft(), dirty(), onClose() }
//   io: { load() -> GET /catalog, check(body) -> {ok, problems}, save(body), del({id}) (both throw an Error whose .detail is
//         {error, problems} on a refusal), changed(), choose(message, buttons) -> the button clicked }
// Clothes are on or off: nothing here has a duration.
import { GARMENT_KEYS, LAYERS, TIGHTNESS, TRANSPARENCY } from '../shared/outfit.mjs';
import { CLASS_ORDER, COST_ORDER, TAG_FACETS, parseTag } from '../shared/outfit-roller.mjs';
import { anatomyFor } from '../shared/zones.mjs';
import { paperDoll } from './paperdoll.mjs';

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const s = v => (typeof v === 'string' ? v.trim() : '');
const strs = v => (Array.isArray(v) ? v.filter(x => typeof x === 'string' && x.trim()).map(x => x.trim()) : []);
const uniq = list => [...new Set(list)];
/** The keys the form edits; every other garment key (toggles, at, figure, bulk…) is kept as it was. */
const FORM_KEYS = ['name', 'aliases', 'about', 'covers', 'layers', 'occupies', 'strict', 'tightness', 'transparency', 'tags'];
export const KIND_LABEL = { pack: 'pack', world: 'world', override: 'world override' };
export const FACET_LABEL = { class: 'Class', role: 'Role', climate: 'Climate', era: 'Era', genre: 'Genre', formality: 'Formality', cost: 'Cost', cut: 'Cut', faction: 'Faction', region: 'Region', family: 'Family', style: 'Style' };

/** Where a garment comes from: 'pack', 'world' (a custom garment), 'override' (a world garment replacing a pack one), or null. */
export function sourceKind(info, id) {
    const src = info?.sources?.[id];
    if (!src) return null;
    if (src !== 'world') return 'pack';
    return info?.overrides?.[id] ? 'override' : 'world';
}
/** The browse list: [{id, name, aliases, category, kind, source, pack}] by name, then id. pack: the pack it comes from or replaces. */
export function garmentList(info) {
    const g = isObj(info?.garments) ? info.garments : {};
    return Object.entries(g).filter(([, e]) => isObj(e)).map(([id, e]) => {
        const kind = sourceKind(info, id);
        return { id, name: s(e.name) || id.replace(/_/g, ' '), aliases: strs(e.aliases), category: info?.categories?.[id] ?? '', kind, source: info?.sources?.[id] ?? null,
            pack: kind === 'pack' ? info.sources[id] : kind === 'override' ? info.overrides[id] : null };
    }).sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
/** The list filtered: every typed word in the name, an alias, the id or the category; kind and category exact when set. */
export function filterGarmentList(list, { q = '', kind = '', category = '' } = {}) {
    const words = String(q ?? '').toLowerCase().replace(/_/g, ' ').split(/\s+/).filter(Boolean);
    return list.filter(r => (!kind || r.kind === kind) && (!category || r.category === category)
        && words.every(w => [r.name, r.id.replace(/_/g, ' '), ...r.aliases, r.category.replace(/_/g, ' ')].join(' | ').toLowerCase().includes(w)));
}
/** A garment id from a name: lowercase words joined by _ ("Straw Hat" -> "straw_hat"); a leading digit gets "g_" before it. */
export function garmentSlug(name) {
    const id = String(name ?? '').toLowerCase().replace(/['\u2019\u2018]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    return /^[0-9]/.test(id) ? 'g_' + id : id;
}
/** The garment categories this world has (its garment file names), sorted. */
export const categoriesOf = info => uniq(Object.values(info?.categories ?? {}).filter(c => typeof c === 'string')).sort();

/** A tag list by facet: {facets: {class: [...], ...} (every facet, maybe empty), free: [...] (tags with no facet)}. Unreadable
 *  tags are kept as free text so the live check names them. */
export function splitTags(tags) {
    const facets = Object.fromEntries(TAG_FACETS.map(f => [f, []])), free = [];
    for (const t of strs(tags)) {
        const p = parseTag(t);
        if (p && p.facet && facets[p.facet]) { if (!facets[p.facet].includes(p.value)) facets[p.facet].push(p.value); }
        else if (!free.includes(t)) free.push(t);
    }
    return { facets, free };
}
/** The tag list back: the free tags, then each facet in TAG_FACETS order ("class:noble"). */
export const joinTags = ({ facets = {}, free = [] } = {}) => uniq([...strs(free), ...TAG_FACETS.flatMap(f => strs(facets[f]).map(v => f + ':' + v))]);
/** A tag value as typed: lowercase, spaces to _ ("Hot Climate" -> "hot_climate"). */
export const tagValue = v => String(v ?? '').trim().toLowerCase().replace(/\s+/g, '_');
/** The values a facet already has in this world (garments, materials, colors, palettes), with the class and cost ladders. */
export function facetSuggestions(info, facet) {
    const out = new Set(facet === 'class' ? CLASS_ORDER : facet === 'cost' ? COST_ORDER : []);
    for (const kind of ['garments', 'materials', 'colors', 'palettes']) for (const e of Object.values(info?.[kind] ?? {})) for (const t of strs(e?.tags)) {
        const p = parseTag(t);
        if (p && (p.facet || '') === (facet || '')) out.add(p.value);
    }
    return [...out].sort();
}

/** A blank draft for a new garment. */
export const newDraft = () => ({ id: '', idTouched: false, name: '', aliases: [], category: '', about: '', mode: 'layers', layers: [], strict: false,
    transparency: '', tightness: '', covers: [], tags: splitTags([]), rest: {}, origin: null });
/** A draft from a catalog garment: origin {id, kind, pack, category} says what Save does (update, override or rename). */
export function draftFrom(info, id) {
    const g = info?.garments?.[id];
    if (!isObj(g)) return null;
    const kind = sourceKind(info, id);
    const rest = Object.fromEntries(Object.entries(g).filter(([k]) => !FORM_KEYS.includes(k)));
    return { id, idTouched: true, name: s(g.name), aliases: strs(g.aliases), category: info?.categories?.[id] ?? '', about: typeof g.about === 'string' ? g.about : '',
        mode: Array.isArray(g.occupies) ? 'occupies' : 'layers', layers: (Array.isArray(g.occupies) ? g.occupies : Array.isArray(g.layers) ? g.layers : []).filter(l => typeof l === 'string'),
        strict: g.strict === true, transparency: typeof g.transparency === 'string' ? g.transparency : '', tightness: typeof g.tightness === 'string' ? g.tightness : '',
        covers: strs(g.covers), tags: splitTags(g.tags), rest, origin: { id, kind, pack: kind === 'pack' ? info.sources[id] : kind === 'override' ? info.overrides[id] : null, category: info?.categories?.[id] ?? '' } };
}
/** A copy of a garment as a new one (a world garment of its own, the original untouched): "<id>_copy", "<name> (copy)". */
export function copyDraft(d) {
    return { ...structuredClone(d), id: d.id ? d.id + '_copy' : '', idTouched: true, name: d.name ? d.name + ' (copy)' : '', aliases: [], origin: null };
}
/** The garment entry a draft saves (the catalog's key order; empty optional fields left out; untouched keys kept). */
export function garmentFromDraft(d) {
    const g = { ...d.rest };
    g.name = s(d.name);
    const aliases = uniq(strs(d.aliases));
    if (aliases.length) g.aliases = aliases;
    if (s(d.about)) g.about = s(d.about);
    g.covers = uniq(strs(d.covers));
    const layers = LAYERS.filter(l => d.layers.includes(l)).concat(d.layers.filter(l => !LAYERS.includes(l)));
    g[d.mode === 'occupies' ? 'occupies' : 'layers'] = layers;
    if (d.strict) g.strict = true;
    if (d.tightness) g.tightness = d.tightness;
    if (d.transparency) g.transparency = d.transparency;
    const tags = joinTags(d.tags);
    if (tags.length) g.tags = tags;
    const order = [...GARMENT_KEYS, ...Object.keys(g).filter(k => !GARMENT_KEYS.includes(k))];
    return Object.fromEntries(order.filter(k => g[k] !== undefined).map(k => [k, g[k]]));
}
/** What Save does with a draft: 'new' | 'update' (a world garment, same id) | 'override' (a pack garment, same id) | 'rename'. */
export function saveAction(d) {
    const o = d.origin;
    if (!o) return 'new';
    if (s(d.id) !== o.id) return o.kind === 'pack' ? 'new' : 'rename';
    return o.kind === 'pack' ? 'override' : 'update';
}
/** The POST /catalog/check body (original only on a rename). */
export function checkBody(d) {
    const a = saveAction(d);
    return { id: s(d.id), category: s(d.category), garment: garmentFromDraft(d), ...(a === 'rename' ? { original: d.origin.id } : {}) };
}
/** The POST /catalog/save body: update for a world garment, override for a pack garment, original for a rename. */
export function saveBody(d) {
    const a = saveAction(d);
    return { ...checkBody(d), ...(a === 'update' ? { update: true } : a === 'override' ? { override: true } : {}) };
}
export const SAVE_LABEL = { new: 'Save new garment', update: 'Save changes', override: 'Save as world override', rename: 'Save and rename' };
/** The line after a save. */
export function savedLine(res, action) {
    const name = s(res?.garment?.name) || res?.id;
    if (action === 'override' || res?.overrides) return 'Saved "' + name + '" as this world\'s override of the ' + (res.overrides ?? 'pack') + ' pack garment. The pack file is unchanged.';
    if (action === 'rename') return 'Saved "' + name + '" as ' + res.id + ' (renamed).';
    return 'Saved "' + name + '" to this world\'s catalog (' + res.category + ').';
}
/** The line after a delete: a world override's pack garment shows again. */
export const deletedLine = (res, name) => (res?.restored && res.restored !== 'world'
    ? 'Deleted this world\'s "' + name + '". The ' + res.restored + ' pack garment ' + res.id + ' is back.'
    : 'Deleted "' + name + '" from this world\'s catalog.');
/** The problems from a refused request (Error.detail {error, problems}) or the message. */
export const errorProblems = e => (Array.isArray(e?.detail?.problems) && e.detail.problems.length ? e.detail.problems.map(String) : [String(e?.message ?? e)]);

let lists = 0;
export function garmentWizard(doc, body, io) {
    const kept = (...xs) => xs.flat(Infinity).filter(x => x !== null && x !== undefined && x !== false);
    const $ = (tag, attrs = {}, ...kids) => { const e = doc.createElement(tag); for (const [k, v] of Object.entries(attrs)) { if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (v !== false && v !== null && v !== undefined) e.setAttribute(k, v === true ? '' : v); } e.append(...kept(kids)); return e; };
    const uid = 'gw' + (++lists);
    let info = null, rows = [], draft = null, base = '', checkSeq = 0, checkTimer = null, problems = [], checking = false, busy = false;
    const filt = { q: '', kind: '', category: '' };
    const root = $('div', { class: 'gw' });
    const msg = $('div', { class: 'gw-msg muted', role: 'status' });
    const q = $('input', { type: 'search', class: 'pf-input gw-q', placeholder: 'Find a garment…', autocomplete: 'off', title: 'Search by name, alias, id or category' });
    q.addEventListener('input', () => { filt.q = q.value; drawList(); });
    const kindSel = $('select', { class: 'pf-input gw-kind', title: 'Where the garment comes from' },
        $('option', { value: '' }, 'Any source'), $('option', { value: 'pack' }, 'Pack'), $('option', { value: 'world' }, 'World custom'), $('option', { value: 'override' }, 'World override'));
    kindSel.addEventListener('change', () => { filt.kind = kindSel.value; drawList(); });
    const catSel = $('select', { class: 'pf-input gw-cat', title: 'Garment category' });
    catSel.addEventListener('change', () => { filt.category = catSel.value; drawList(); });
    const newBtn = $('button', { type: 'button', class: 'crumb gw-new', title: 'Add a garment to this world\'s catalog' }, 'New garment');
    newBtn.addEventListener('click', () => { pick(null); });
    const count = $('div', { class: 'gw-count muted' });
    const list = $('ul', { class: 'gw-list' });
    const browse = $('section', { class: 'gw-browse' }, $('div', { class: 'gw-filters' }, q, kindSel, catSel, newBtn), count, list);
    const editor = $('section', { class: 'gw-editor' });
    root.append(msg, $('div', { class: 'gw-cols' }, browse, editor));
    body.append(root);
    const say = (t, bad = false) => { msg.textContent = t ?? ''; msg.classList.toggle('bad', bad); };

    function drawList() {
        const cats = categoriesOf(info);
        catSel.replaceChildren($('option', { value: '' }, 'Any category'), ...cats.map(c => $('option', { value: c }, c.replace(/_/g, ' '))));
        catSel.value = cats.includes(filt.category) ? filt.category : '';
        const shown = filterGarmentList(rows, filt);
        count.textContent = shown.length + ' of ' + rows.length + ' garments';
        list.replaceChildren(...shown.map(r => $('li', { class: 'gw-row' + (draft?.origin?.id === r.id ? ' active' : ''), 'data-id': r.id, 'data-kind': r.kind },
            $('button', { type: 'button', class: 'gw-pick', title: r.id + (r.aliases.length ? ' · also ' + r.aliases.join(', ') : ''), onclick: () => pick(r.id) },
                $('span', { class: 'gw-rowname' }, r.name),
                $('span', { class: 'gw-src gw-src-' + r.kind }, r.kind === 'override' ? 'override of ' + r.pack : r.kind === 'pack' ? r.pack : 'world'),
                r.category ? $('span', { class: 'gw-rowcat muted' }, r.category.replace(/_/g, ' ')) : null))));
    }
    async function pick(id) { if (await leaveDraft()) open(id); }
    /** Asks before dropping unsaved edits; true when the draft may go. */
    async function leaveDraft() {
        if (!dirty()) return true;
        const b = await io.choose?.('Discard unsaved garment edits?', ['Discard', 'Stay']) ?? 'Discard';
        return b === 'Discard';
    }
    const dirty = () => !!draft && JSON.stringify(saveBody(draft)) !== base;

    /** Open the editor on a garment (null: a new one). */
    function open(id, keep = null) {
        draft = keep ?? (id ? draftFrom(info, id) : newDraft());
        if (!draft) { say('No garment "' + id + '" in this world\'s catalog.', true); draft = null; drawEditor(); drawList(); return; }
        problems = []; drawEditor(); drawList();
        if (!keep) base = JSON.stringify(saveBody(draft)); // after the paper doll put the zones in its order: opening is not an edit
        scheduleCheck(0);
    }
    function close() { draft = null; base = ''; problems = []; drawEditor(); drawList(); }

    // ---- the editor
    let probBox = null, saveBtn = null, actionNote = null, idIn = null;
    function drawEditor() {
        if (!draft) { editor.replaceChildren($('p', { class: 'muted gw-empty' }, 'Pick a garment to edit it, or add a New garment.')); return; }
        const d = draft;
        const an = info?.anatomy ? anatomyFor(info.anatomy, 'human') : null;
        const changed = () => { syncActions(); scheduleCheck(); };
        const field = (label, el, hint = null, cls = '') => $('label', { class: 'gw-field ' + cls }, $('span', { class: 'gw-label' }, label), el, hint ? $('span', { class: 'gw-hint muted' }, hint) : null);
        const nameIn = $('input', { type: 'text', class: 'pf-input gw-name', placeholder: 'straw hat' }); nameIn.value = d.name;
        idIn = $('input', { type: 'text', class: 'pf-input gw-id', placeholder: 'straw_hat', spellcheck: 'false' }); idIn.value = d.id;
        nameIn.addEventListener('input', () => { d.name = nameIn.value; if (!d.idTouched) { d.id = garmentSlug(d.name); idIn.value = d.id; } changed(); });
        idIn.addEventListener('input', () => { d.id = idIn.value.trim(); d.idTouched = !!d.id; changed(); });
        const aliasIn = $('input', { type: 'text', class: 'pf-input gw-aliases', placeholder: 'sun hat, farmer\'s hat' }); aliasIn.value = d.aliases.join(', ');
        aliasIn.addEventListener('input', () => { d.aliases = aliasIn.value.split(',').map(x => x.trim()).filter(Boolean); changed(); });
        const catList = $('datalist', { id: uid + '-cats' }, ...categoriesOf(info).map(c => $('option', { value: c })));
        const catIn = $('input', { type: 'text', class: 'pf-input gw-category', list: uid + '-cats', placeholder: 'headwear', spellcheck: 'false' }); catIn.value = d.category;
        catIn.addEventListener('input', () => { d.category = catIn.value.trim(); changed(); });
        const aboutIn = $('textarea', { class: 'pf-input gw-about', rows: '2', placeholder: 'A short note for the world author (optional)' }); aboutIn.value = d.about;
        aboutIn.addEventListener('input', () => { d.about = aboutIn.value; changed(); });
        const origin = d.origin;
        const head = $('div', { class: 'gw-head' }, $('h3', {}, origin ? (d.name || origin.id) : 'New garment'),
            origin ? $('span', { class: 'gw-src gw-src-' + origin.kind }, origin.kind === 'override' ? 'world override of ' + origin.pack : origin.kind === 'pack' ? 'from the ' + origin.pack + ' pack' : 'world custom') : null);
        const basics = $('fieldset', { class: 'gw-sec gw-basics' }, $('legend', {}, 'Garment'),
            field('Name', nameIn), field('Id', idIn, origin ? 'Changing it renames the garment.' : 'Made from the name until you change it.'),
            field('Aliases', aliasIn, 'Other names, comma separated.'), field('Category', catIn, 'The garment file it goes in.'), catList, field('About', aboutIn));
        // layers: one of them (layers), or all of them at once (occupies, e.g. a full armour)
        const modeSel = $('select', { class: 'pf-input gw-mode' }, $('option', { value: 'layers' }, 'Worn at one of these layers'), $('option', { value: 'occupies' }, 'Takes all these layers at once'));
        modeSel.value = d.mode;
        modeSel.addEventListener('change', () => { d.mode = modeSel.value === 'occupies' ? 'occupies' : 'layers'; changed(); });
        const layerBoxes = (info?.layers ?? LAYERS).map(l => {
            const cb = $('input', { type: 'checkbox', class: 'gw-layer', 'data-layer': l }); cb.checked = d.layers.includes(l);
            cb.addEventListener('change', () => { d.layers = cb.checked ? uniq([...d.layers, l]) : d.layers.filter(x => x !== l); changed(); });
            return $('label', { class: 'cf-check gw-layerlabel' }, cb, ' ' + l);
        });
        const strictBox = $('input', { type: 'checkbox', class: 'gw-strict' }); strictBox.checked = d.strict;
        strictBox.addEventListener('change', () => { d.strict = !!strictBox.checked; changed(); });
        const pickOf = (cls, vals, cur, onPick) => {
            const sel = $('select', { class: 'pf-input ' + cls }, $('option', { value: '' }, '(not set)'), ...vals.map(v => $('option', { value: v }, v.replace(/_/g, ' '))));
            sel.value = vals.includes(cur) ? cur : '';
            sel.addEventListener('change', () => { onPick(sel.value); changed(); });
            return sel;
        };
        const wear = $('fieldset', { class: 'gw-sec gw-wear' }, $('legend', {}, 'How it is worn'),
            field('Layers', $('div', { class: 'gw-layers' }, modeSel, $('div', { class: 'gw-layerboxes' }, ...layerBoxes))),
            $('label', { class: 'cf-check gw-strictlabel', title: 'Strict: nothing else may share its layer on the zones it covers' }, strictBox, ' Strict (nothing else at its layer there)'),
            field('Transparency', pickOf('gw-transparency', info?.transparency ?? TRANSPARENCY, d.transparency, v => { d.transparency = v; })),
            field('Tightness', pickOf('gw-tightness', info?.tightness ?? TIGHTNESS, d.tightness, v => { d.tightness = v; })));
        // coverage: the real paper doll, plain zones only
        const doll = an ? paperDoll(doc, { anatomy: an, value: d.covers, empty: 'Covers nothing yet', onChange: zs => { d.covers = zs; changed(); } }) : null;
        if (doll) d.covers = doll.get();
        const cover = $('fieldset', { class: 'gw-sec gw-cover' }, $('legend', {}, 'Covers'),
            doll ? doll.el : $('div', { class: 'muted' }, 'The body-zone list did not load; close and reopen the Garment wizard.'));
        // tags: one row per facet plus the free tags; values are picked from what the world already uses, or typed
        const tagRow = facet => {
            const vals = () => (facet ? d.tags.facets[facet] : d.tags.free);
            const set = v => { if (facet) d.tags.facets[facet] = v; else d.tags.free = v; };
            const chips = $('span', { class: 'gw-chips' });
            const drawChips = () => chips.replaceChildren(...vals().map(v => $('span', { class: 'cf-chip gw-chip', 'data-tag': v }, v.replace(/_/g, ' '),
                $('button', { type: 'button', class: 'pf-x gw-chipx', title: 'Remove ' + v, onclick: () => { set(vals().filter(x => x !== v)); drawChips(); changed(); } }, '✕'))));
            const dl = $('datalist', { id: uid + '-f-' + (facet || 'free') }, ...facetSuggestions(info, facet).map(v => $('option', { value: v })));
            const inp = $('input', { type: 'text', class: 'pf-input gw-tagin', list: uid + '-f-' + (facet || 'free'), placeholder: facet ? 'add ' + facet : 'add a tag', spellcheck: 'false' });
            const add = () => { const v = tagValue(inp.value); if (v && !vals().includes(v)) { set([...vals(), v]); drawChips(); changed(); } inp.value = ''; };
            inp.addEventListener('keydown', ev => { if (ev?.key === 'Enter') { ev.preventDefault?.(); add(); } });
            inp.addEventListener('change', add);
            drawChips();
            return $('div', { class: 'gw-facet', 'data-facet': facet || 'free' }, $('span', { class: 'gw-label' }, facet ? FACET_LABEL[facet] ?? facet : 'Other tags'), chips, inp, dl);
        };
        const facets = Array.isArray(info?.facets) ? info.facets : TAG_FACETS;
        const tags = $('fieldset', { class: 'gw-sec gw-tags' }, $('legend', {}, 'Tags'), $('p', { class: 'gw-hint muted' }, 'The outfit roller picks by these. Press Enter to add one.'),
            ...facets.map(tagRow), tagRow(''));
        probBox = $('div', { class: 'gw-problems', role: 'status' });
        actionNote = $('p', { class: 'gw-note muted' });
        saveBtn = $('button', { type: 'button', class: 'topbutton gw-save' }, 'Save');
        saveBtn.addEventListener('click', () => save());
        const delBtn = origin && origin.kind !== 'pack' ? $('button', { type: 'button', class: 'topbutton gw-delete' }, origin.kind === 'override' ? 'Delete override (restore pack)' : 'Delete') : null;
        delBtn?.addEventListener('click', () => remove());
        const copyBtn = origin ? $('button', { type: 'button', class: 'topbutton gw-copy', title: 'Start a new garment from this one; this one stays as it is' }, 'Copy as new') : null;
        copyBtn?.addEventListener('click', async () => { if (!(await leaveDraft())) return; const c = copyDraft(draftFrom(info, origin.id)); base = JSON.stringify(saveBody(newDraft())); open(null, c); });
        const cancel = $('button', { type: 'button', class: 'topbutton gw-cancel' }, 'Cancel');
        cancel.addEventListener('click', async () => { if (await leaveDraft()) close(); });
        editor.replaceChildren(head, basics, wear, cover, tags, probBox, actionNote, $('div', { class: 'gw-buttons' }, kept(saveBtn, copyBtn, delBtn, cancel)));
        syncActions(); drawProblems();
    }
    function syncActions() {
        if (!draft || !saveBtn) return;
        const a = saveAction(draft);
        saveBtn.textContent = SAVE_LABEL[a];
        saveBtn.setAttribute('data-action', a);
        saveBtn.disabled = busy || checking || problems.length > 0;
        const o = draft.origin;
        actionNote.textContent = a === 'override' ? 'This garment comes from the ' + o.pack + ' pack. Saving keeps your version in this world\'s catalog as an override; the pack file is not changed, and deleting the override brings the pack garment back.'
            : a === 'rename' ? 'Saving renames ' + o.id + ' to ' + draft.id + '.' + (o.kind === 'override' ? ' The ' + o.pack + ' pack garment ' + o.id + ' comes back under its own name.' : '')
            : a === 'new' && o?.kind === 'pack' ? 'A new id makes a new world garment; the ' + o.pack + ' pack garment ' + o.id + ' stays.'
            : a === 'new' ? 'Saved to this world\'s own catalog.' : '';
    }
    function drawProblems() {
        if (!probBox) return;
        probBox.classList.toggle('bad', problems.length > 0);
        probBox.replaceChildren(...(problems.length ? [$('b', {}, 'Fix before saving:'), $('ul', {}, ...problems.map(p => $('li', { class: 'gw-problem' }, p)))]
            : [$('span', { class: 'muted gw-ok' }, checking ? 'Checking…' : 'Ready to save.')]));
        syncActions();
    }
    /** The live check: POST /catalog/check after a short pause; an older answer than the newest request is dropped. */
    function scheduleCheck(ms = 250) {
        if (!draft) return;
        clearTimeout(checkTimer);
        checking = true; drawProblems();
        checkTimer = setTimeout(() => runCheck(), ms);
    }
    async function runCheck() {
        if (!draft) return;
        const seq = ++checkSeq, d = draft;
        let res;
        try { res = await io.check(checkBody(d)); } catch (e) { res = { ok: false, problems: errorProblems(e) }; }
        if (seq !== checkSeq || d !== draft) return;
        checking = false;
        problems = Array.isArray(res?.problems) ? res.problems.map(String) : [];
        drawProblems();
    }
    async function save() {
        if (!draft || busy) return;
        const d = draft, a = saveAction(d);
        busy = true; syncActions();
        try {
            const res = await io.save(saveBody(d));
            await reload();
            open(res.id);
            say(savedLine(res, a));
            io.changed?.();
        } catch (e) {
            problems = errorProblems(e); say('Not saved.', true); drawProblems();
        } finally { busy = false; syncActions(); }
    }
    async function remove() {
        if (!draft?.origin || draft.origin.kind === 'pack' || busy) return;
        const o = draft.origin, name = draft.name || o.id;
        const q2 = o.kind === 'override' ? 'Delete this world\'s override of "' + name + '"? The ' + o.pack + ' pack garment comes back.' : 'Delete "' + name + '" from this world\'s catalog?';
        if ((await io.choose?.(q2, ['Delete', 'Cancel']) ?? 'Delete') !== 'Delete') return;
        busy = true; syncActions();
        try {
            const res = await io.del({ id: o.id });
            await reload();
            if (res.restored && res.restored !== 'world') open(res.id); else close();
            say(deletedLine(res, name));
            io.changed?.();
        } catch (e) { problems = errorProblems(e); say('Not deleted.', true); drawProblems(); }
        finally { busy = false; syncActions(); }
    }
    async function reload() {
        info = await io.load();
        rows = garmentList(info);
        drawList();
    }
    async function refresh() {
        try { await reload(); } catch (e) { say('Could not load the garment catalog: ' + e.message, true); return; }
        if (info?.problems?.length) say('The catalog has problems (those entries are left out): ' + info.problems.slice(0, 3).join('; ') + (info.problems.length > 3 ? ' …' : ''), true);
        if (!draft) drawEditor();
    }
    drawEditor();
    const ready = refresh();
    return {
        el: root, ready, refresh, open: id => open(id), draft: () => draft, dirty, problems: () => [...problems],
        checkNow: () => { clearTimeout(checkTimer); return runCheck(); },
        onClose: async () => { if (!dirty()) return true; return (await io.choose?.('Discard unsaved garment edits?', ['Discard', 'Stay']) ?? 'Discard') === 'Discard'; },
    };
}
