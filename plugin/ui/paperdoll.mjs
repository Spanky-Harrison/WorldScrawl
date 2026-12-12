// The paper-doll area picker: a front and a back figure drawn as SVG, one clickable shape per body zone, left and right
// drawn separately. It stores plain zone ids only. A region heading (Head, Arms…) is a button that picks all its zones, and
// the Symmetrical checkbox (on by default) makes a click on a sided zone pick or clear its mirror too; neither is stored.
//   paperDoll(doc, { anatomy, value, onChange(list), symmetrical = true, multi = true, empty = 'Anywhere', only = null })
//     -> { el, get(), set(list), symmetrical(), setSymmetrical(on) }
// `only` (a list of zone ids) limits what can be picked (a garment's bare zones): the other zones are drawn greyed and ignore
// clicks, and a region heading or a mirrored side picks only the allowed ones.
// Inspect mode (M3a, the outfit stack view): paperDoll(doc, { anatomy, inspect: { stateOf(zone) -> 'clash'|'covered'|'hint'|'bare'|'',
// titleOf(zone) -> text, onPick(zone) } }) -> { el, refresh(), selected(), select(zone) }. A click selects one zone and calls
// onPick; nothing is stored. Each zone is painted with its state (pd-st-<state>), refreshed by refresh().
// `anatomy` is zones.anatomyFor(...). The figure below is the humanoid one; any other anatomy gets the region buttons and the
// zone list only. `multi: false` is single-select (a click picks that one zone; the same click again clears it).
import { describeZones, labelOf, normalizeZones, regionHeadings, toggleRegion, toggleZone } from '../shared/zones.mjs';

const SVG = 'http://www.w3.org/2000/svg';
export const FIGURE_W = 120, FIGURE_H = 276;

/** A shape for the character's viewer-left side (front: the character's right; back: their left); mirrored for the other. */
const mirrorX = (x, w) => FIGURE_W - x - w;
const R = (x, y, w, h, rx = 2) => ({ t: 'rect', x, y, width: w, height: h, rx });
const E = (cx, cy, rx, ry) => ({ t: 'ellipse', cx, cy, rx, ry });
const C = (cx, cy, r) => ({ t: 'circle', cx, cy, r });
const mirrorShape = s => (s.t === 'rect' ? { ...s, x: mirrorX(s.x, s.width) } : { ...s, cx: FIGURE_W - s.cx });

/** The humanoid figure: per view, a list of [zone, [shapes]]. Built from viewer-left shapes for the sided zones. */
function buildFigure() {
    const views = { front: [], back: [] };
    const mid = (view, zone, ...shapes) => views[view].push([zone, shapes]);
    // viewer-left side of the figure is the character's right in the front view and their left in the back view
    const side = (view, base, ...shapes) => {
        const [a, b] = view === 'front' ? ['_r', '_l'] : ['_l', '_r'];
        views[view].push([base + a, shapes], [base + b, shapes.map(mirrorShape)]);
    };
    for (const view of ['front', 'back']) {
        side(view, 'ear', E(44, 24, 3, 5));
        side(view, 'shoulder', R(26, 54, 14, 16, 5));
        side(view, 'bicep', R(24, 70, 13, 26));
        side(view, 'elbow', R(23, 96, 13, 10, 4));
        side(view, 'forearm', R(21, 106, 12, 28));
        side(view, 'hand', R(19, 134, 12, 14, 4));
        side(view, 'finger', R(18, 148, 13, 14, 3));
        side(view, 'upper_thigh', R(42, 134, 17, 28));
        side(view, 'lower_thigh', R(42, 162, 16, 24));
        side(view, 'knee', R(42, 186, 15, 12, 4));
        side(view, 'shin', R(43, 198, 14, 40));
        side(view, 'ankle', R(44, 238, 12, 10, 3));
        side(view, 'foot', R(42, 248, 16, 12, 4));
        side(view, 'toe', R(42, 260, 16, 8, 3));
    }
    // front only
    mid('front', 'scalp', R(46, 4, 28, 12, 7));
    mid('front', 'forehead', R(47, 17, 26, 7));
    side('front', 'eye', E(53, 28, 5, 3));
    mid('front', 'nose', R(58, 31, 4, 8, 1));
    mid('front', 'lower_face', R(49, 40, 22, 9, 4));
    mid('front', 'neck_front', R(54, 50, 12, 6));
    mid('front', 'upper_chest', R(42, 56, 36, 10));
    mid('front', 'chest', R(41, 66, 38, 26));
    mid('front', 'breasts', R(46, 69, 28, 14, 5));
    mid('front', 'nipples', C(52, 76, 2), C(68, 76, 2));
    mid('front', 'abdomen', R(44, 92, 32, 26));
    mid('front', 'groin', R(47, 118, 26, 14, 4));
    mid('front', 'privates', C(60, 126, 4));
    // back only
    mid('back', 'scalp', E(60, 22, 14, 17));
    mid('back', 'neck_back', R(54, 41, 12, 14));
    mid('back', 'upper_back', R(41, 56, 38, 18));
    mid('back', 'mid_back', R(42, 74, 36, 20));
    mid('back', 'lower_back', R(44, 94, 32, 24));
    mid('back', 'buttocks', R(42, 118, 36, 16, 6));
    mid('back', 'anus', C(60, 124, 2));
    return views;
}
export const FIGURE = buildFigure();
/** Every zone id the figure draws in at least one view. */
export const figureZones = () => new Set([...FIGURE.front, ...FIGURE.back].map(([z]) => z));

export function paperDoll(doc, { anatomy, value = [], onChange = () => {}, symmetrical = true, multi = true, empty = 'Anywhere', only = null, inspect = null } = {}) {
    const mk = (tag, attrs = {}, ...kids) => {
        const e = doc.createElement(tag);
        for (const [k, v] of Object.entries(attrs)) { if (k === 'class') e.setAttribute('class', v); else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v); }
        for (const kid of kids) if (kid != null) e.append(kid);
        return e;
    };
    const svg = (tag, attrs = {}) => {
        const e = doc.createElementNS ? doc.createElementNS(SVG, tag) : doc.createElement(tag);
        for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
        return e;
    };
    let list = normalizeZones(anatomy, value);
    let sym = !!symmetrical;
    const allowed = Array.isArray(only) ? new Set(only) : null;
    const can = z => !allowed || allowed.has(z);
    let picked = null; // inspect mode: the zone whose stack is shown
    const root = mk('div', { class: inspect ? 'paperdoll pd-inspect' : 'paperdoll', 'data-multi': multi ? '1' : '0' });
    const shapesByZone = new Map(); // zone id -> [shape elements]
    const regionBtns = new Map();
    const summary = mk('div', { class: 'pd-summary muted' });
    const figures = mk('div', { class: 'pd-figures' });
    const humanoid = anatomy?.id === 'humanoid';

    const STATES = ['clash', 'covered', 'hint', 'bare'];
    const paintInspect = () => {
        for (const [z, els] of shapesByZone) {
            const st = inspect.stateOf?.(z) ?? '';
            for (const el of els) {
                for (const x of STATES) el.classList.toggle(`pd-st-${x}`, st === x);
                el.classList.toggle('on', z === picked);
                el.setAttribute('aria-pressed', z === picked ? 'true' : 'false');
                el.setAttribute('data-state', st);
                const t = el.querySelector?.('title'); const tip = inspect.titleOf?.(z);
                if (t && tip) t.textContent = tip;
            }
        }
        summary.textContent = picked ? labelOf(anatomy, picked) : 'Click a zone to see what is stacked there';
    };
    const paint = () => {
        if (inspect) return paintInspect();
        const on = new Set(list);
        for (const [z, els] of shapesByZone) for (const el of els) { el.classList.toggle('on', on.has(z)); el.setAttribute('aria-pressed', on.has(z) ? 'true' : 'false'); }
        for (const [id, b] of regionBtns) {
            const zs = (regionHeadings(anatomy).find(r => r.id === id)?.zones ?? []).filter(can); // only the zones this picker can pick
            const n = zs.filter(z => on.has(z)).length;
            b.classList.toggle('on', n > 0 && n === zs.length);
            b.classList.toggle('some', n > 0 && n < zs.length);
        }
        summary.textContent = describeZones(anatomy, list, empty);
    };
    const commit = next => { list = allowed ? next.filter(can) : next; paint(); onChange([...list]); };
    const pickZone = zone => {
        if (inspect) { picked = zone; paint(); inspect.onPick?.(zone); return; }
        if (!can(zone)) return;
        commit(multi ? toggleZone(anatomy, list, zone, { symmetrical: sym }) : (list.length === 1 && list[0] === zone ? [] : [zone]));
    };

    if (humanoid) {
        for (const [view, title] of [['front', 'Front'], ['back', 'Back']]) {
            const s = svg('svg', { viewBox: `0 0 ${FIGURE_W} ${FIGURE_H}`, class: `pd-figure pd-${view}`, role: 'group', 'aria-label': `${title} view`, width: 120, height: FIGURE_H });
            // a plain body outline behind the zones, so gaps read as the figure
            s.append(svg('rect', { class: 'pd-bg', x: 0, y: 0, width: FIGURE_W, height: FIGURE_H, fill: 'none' }));
            for (const [zone, shapes] of FIGURE[view]) {
                const g = svg('g', { class: can(zone) ? 'pd-zone' : 'pd-zone pd-na', 'data-zone': zone, tabindex: '0', role: 'button', 'aria-label': labelOf(anatomy, zone), 'aria-pressed': 'false', ...(can(zone) ? {} : { 'aria-disabled': 'true' }) });
                const t = svg('title'); t.textContent = labelOf(anatomy, zone); g.append(t);
                for (const sh of shapes) { const { t: tag, ...attrs } = sh; g.append(svg(tag, attrs)); }
                g.addEventListener('click', ev => { ev?.stopPropagation?.(); pickZone(zone); });
                g.addEventListener('keydown', ev => { if (ev?.key === 'Enter' || ev?.key === ' ') { ev.preventDefault?.(); pickZone(zone); } });
                (shapesByZone.get(zone) ?? shapesByZone.set(zone, []).get(zone)).push(g);
                s.append(g);
            }
            figures.append(mk('div', { class: 'pd-view' }, mk('div', { class: 'pd-viewname muted' }, title), s));
        }
    }
    const regionRow = mk('div', { class: 'pd-regions' });
    if (multi && !inspect) for (const r of regionHeadings(anatomy)) {
        if (allowed && !r.zones.some(can)) continue;
        const b = mk('button', { type: 'button', class: 'crumb pd-region', 'data-region': r.id, title: `Pick or clear every ${r.label.toLowerCase()} zone` }, r.label);
        b.addEventListener('click', ev => { ev?.stopPropagation?.(); commit(toggleRegion(anatomy, list, r.id, can)); });
        regionBtns.set(r.id, b); regionRow.append(b);
    }
    const symBox = mk('input', { type: 'checkbox', class: 'pd-sym' });
    symBox.checked = sym;
    symBox.addEventListener('change', () => { sym = !!symBox.checked; });
    const clear = mk('button', { type: 'button', class: 'crumb pd-clear' }, 'Clear');
    clear.addEventListener('click', ev => { ev?.stopPropagation?.(); commit([]); });
    // Without a figure (another anatomy) every zone is a checkbox-like button, grouped under its region.
    const zoneList = mk('div', { class: 'pd-zonelist' });
    if (!humanoid) for (const r of anatomy?.regions ?? []) {
        zoneList.append(mk('div', { class: 'pd-zonegroup' }, mk('b', {}, r.label), ...r.zones.map(z => {
            const b = mk('button', { type: 'button', class: can(z.id) ? 'crumb pd-zone' : 'crumb pd-zone pd-na', 'data-zone': z.id, 'aria-pressed': 'false', ...(can(z.id) ? {} : { 'aria-disabled': 'true' }) }, z.label);
            b.addEventListener('click', ev => { ev?.stopPropagation?.(); pickZone(z.id); });
            (shapesByZone.get(z.id) ?? shapesByZone.set(z.id, []).get(z.id)).push(b);
            return b;
        })));
    }
    if (inspect) {
        const legend = mk('div', { class: 'pd-legend muted' }, ...[['covered', 'covered'], ['hint', 'shows through'], ['bare', 'skin shows'], ['clash', 'clash']].map(([st, txt]) => mk('span', { class: `pd-key pd-st-${st}` }, txt)));
        root.append(figures, zoneList, legend, summary);
        paint();
        return { el: root, refresh: () => paint(), selected: () => picked, select: z => { picked = z; paint(); } };
    }
    root.append(regionRow, figures, zoneList,
        mk('div', { class: 'pd-bar' }, multi ? mk('label', { class: 'cf-check pd-symlabel', title: 'A click on a left or right zone also picks the other side' }, symBox, ' Symmetrical') : null, clear), summary);
    paint();
    return {
        el: root,
        get: () => [...list],
        set: next => { list = normalizeZones(anatomy, next); paint(); },
        symmetrical: () => sym,
        setSymmetrical: on => { sym = !!on; symBox.checked = sym; },
    };
}
