// M3a: the tracker's outfit action, read into one appearance item for the M2 composer (no model call, no fuzzy match).
//   {op: add | remove | change | toggle, item, color, material, text, uncovers, transparency, tightness, toggle}; no duration (clothes are on or off)
// add puts a catalog garment on (outfit.worn+, the item as an object); remove takes a worn item off (outfit.worn.<id>);
// change and toggle are the item's state (outfit.worn.<id> with an object text the composer merges onto the item).
// The model only names catalog garments: a name the catalog does not have is dropped (the caller logs it, and the
// inspector lists it). A strict garment refuses anything else on its layer.
import { outfit as O } from './shared.mjs';

export const OUTFIT_OPS = ['add', 'remove', 'change', 'toggle'];
const str = v => String(v ?? '').trim();
const nameOf = (x, catalog) => {
    const g = x?.garment ? catalog?.garments?.[x.garment] : null;
    return [x?.color, g?.name ?? (x?.garment ? String(x.garment).replace(/_/g, ' ') : x?.text)].filter(Boolean).join(' ');
};

/** The worn item a name means: its id, its garment (by catalog name or alias, with colour or material words), or its own text. */
export function wornNamed(name, worn, catalog) {
    const list = Array.isArray(worn) ? worn : [];
    const raw = str(name);
    if (!raw) return null;
    const byId = list.find(x => x?.id === raw);
    if (byId) return byId;
    const g = catalog && O?.readGarmentName ? O.readGarmentName(raw, catalog) : null;
    if (g) {
        const same = list.filter(x => x?.garment === g.garment);
        const exact = same.find(x => (!g.color || str(x.color).toLowerCase() === g.color) && (!g.material || str(x.material).toLowerCase() === g.material));
        if (exact || same.length) return exact ?? same[0];
    }
    const form = O?.normName ? O.normName(raw) : raw.toLowerCase();
    return list.find(x => [x?.text, nameOf(x, catalog)].some(n => n && (O?.normName ? O.normName(n) : String(n).toLowerCase()) === form)) ?? null;
}

/**
 * One outfit action against a person (folded: {worn, carried, npcKind}). {ok: true, item: {op, target, text, intent},
 * notes: [call-log lines]} or {ok: false, reason, dropped (the garment name, when the catalog has no such garment)}.
 * `taken`: item ids already put on by earlier actions on this message (so two cloaks get two ids).
 */
export function readOutfitAction(a, person, { catalog = null, anatomy = null, taken = new Set() } = {}) {
    const op = str(a?.op).toLowerCase();
    const item = str(a?.item);
    const notes = [];
    if (!OUTFIT_OPS.includes(op)) return { ok: false, reason: `outfit op "${op || '(none)'}" is not one of ${OUTFIT_OPS.join(', ')}` };
    if (!item) return { ok: false, reason: 'outfit item named no garment' };
    const worn = Array.isArray(person?.worn) ? person.worn : [];
    const kind = person?.npcKind || 'human';
    const intentOf = what => str(a?.intent) || what;
    if (op === 'add') {
        const g = catalog && O?.readGarmentName ? O.readGarmentName(item, catalog, { color: str(a.color), material: str(a.material) }) : null;
        if (!g) return { ok: false, reason: `"${item}" is not a garment in this world's catalog; dropped`, dropped: item };
        const ids = new Set([...worn.map(x => x?.id), ...taken]);
        let id = g.garment;
        for (let k = 2; ids.has(id); k++) id = `${g.garment}_${k}`;
        const next = { id, garment: g.garment, ...(g.color ? { color: g.color } : {}), ...(g.material ? { material: g.material } : {}), ...(str(a.text) ? { note: str(a.text) } : {}) };
        const layout = O.layoutOutfit([...worn, next], { catalog, anatomy, kind });
        const mine = layout.clashes.filter(c => c.a === id || c.b === id);
        const strict = mine.find(c => c.strict);
        const label = x => nameOf(layout.byId.get(x)?.raw ?? {}, catalog) || x;
        if (strict) {
            const other = strict.a === id ? strict.b : strict.a;
            const rigid = layout.byId.get(other)?.strict ? other : id;
            return { ok: false, reason: `can't put the ${label(id)} on with the ${label(other)}: the ${label(rigid)} leaves no room on that layer` };
        }
        for (const c of mine) notes.push(`the ${label(id)} and the ${label(c.a === id ? c.b : c.a)} share a layer; the one covering more goes on top`);
        return { ok: true, item: { op: 'add', target: 'outfit.worn+', text: next, intent: intentOf(`put on ${nameOf(next, catalog)}`) }, notes, id };
    }
    const x = wornNamed(item, worn, catalog);
    if (!x?.id) return { ok: false, reason: `not wearing "${item}"; dropped`, dropped: item };
    const label = nameOf(x, catalog) || x.id;
    if (op === 'remove') {
        const hung = [...worn, ...(person?.carried ?? [])].filter(y => y?.on === x.id).map(y => nameOf(y, catalog) || y.id);
        if (hung.length) notes.push(`${hung.join(', ')} came off with the ${label}`);
        return { ok: true, item: { op: 'remove', target: `outfit.worn.${x.id}`, text: '', intent: intentOf(`took off ${label}`) }, notes };
    }
    const g = x.garment ? catalog?.garments?.[x.garment] : null;
    if (op === 'toggle') {
        const toggles = Object.keys(g?.toggles ?? x.toggles ?? {});
        const want = str(a.toggle).toLowerCase();
        const name = want ? toggles.find(t => t.toLowerCase() === want) : toggles.length === 1 ? toggles[0] : '';
        if (!name) return { ok: false, reason: `the ${label} has no ${want || 'single'} toggle${toggles.length ? ` (it has ${toggles.join(', ')})` : ''}` };
        const on = (Array.isArray(x.toggled) ? x.toggled : []).includes(name);
        const to = typeof a.on === 'boolean' ? a.on : !on;
        return { ok: true, item: { op: 'add', target: `outfit.worn.${x.id}`, text: { text: str(a.text), toggle: { [name]: to } }, intent: intentOf(`${name} ${to ? 'up' : 'down'} on ${label}`) }, notes };
    }
    // change: a phrase, the places it now leaves bare, and the item's own see-through and fit.
    const state = {};
    if (str(a.text)) state.text = str(a.text);
    if (str(a.uncovers)) {
        const z = O.zonesFor(str(a.uncovers), catalog?.words);
        if (z.unmapped) notes.push(`"${str(a.uncovers)}" names no body area the game knows; kept as words only`);
        else state.bare = z.zones;
        if (!state.text) state.text = `open at ${str(a.uncovers)}`;
    }
    const tr = str(a.transparency).toLowerCase(), ti = str(a.tightness).toLowerCase().replace(/[\s-]+/g, '_');
    if (tr) { if (O.TRANSPARENCY.includes(tr)) state.transparency = tr; else notes.push(`transparency "${tr}" is not one of ${O.TRANSPARENCY.join(', ')}`); }
    if (ti) { if (O.TIGHTNESS.includes(ti)) state.tightness = ti; else notes.push(`tightness "${ti}" is not one of ${O.TIGHTNESS.join(', ')}`); }
    if (str(a.color)) state.color = str(a.color).toLowerCase();
    if (str(a.material)) state.material = str(a.material).toLowerCase();
    if (!Object.keys(state).length) return { ok: false, reason: `nothing to change on the ${label}` };
    return { ok: true, item: { op: 'add', target: `outfit.worn.${x.id}`, text: state, intent: intentOf(`${label}: ${state.text ?? 'changed'}`) }, notes };
}
