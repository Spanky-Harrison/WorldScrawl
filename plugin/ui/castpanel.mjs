// The Cast panel in the map window's side pane: browse worlds/<world>/cast/ and the people created in this chat,
// filter them, see where they are and what changed in play. The open person uses the same tabs as the place inspector.
// Edit, Edit schedule and Edit outfit stamp this chat, each from its own form (the profile, the schedule, the outfit).
// Update, Save as new and New person write a cast file from one whole authoring form
// seeded with the base plus lasting changes (not a temporary transformation). Places are always picked on the map.
// io: { load() -> GET /cast, outline() -> POST /edit/outline, save(npc, original, originalFile), del({id, file}),
//       play() -> this chat's npcs (map state) or null, placeName(a), showPlace(a), showMessage(i), exportNpc(id, update), changed(),
//       inspect() -> map state's npc_inspect {who, narrator, unsaved, threshold}, chatAt() -> {msg, swipe} of the latest message, chatEdit(id, stamps, at) -> {ok, error}, highlight(addresses),
//       decideNpc({identity, decisionRev, action, card, ref, seen, values, to}) -> {ok, error, stale} (a Changes card click, or a modifier-row Undo, run by the chat's card handler),
//       rewriteGist({id}) -> {ok, error} (one model call, then an Approve card), splitFeatures({name, notes, features}) -> {ok, features, notes, error} }
import { BUILDS, NPC_STATUSES, SIZES } from '../shared/npc.mjs';
import { GIST_FIELDS, renameGistKey, suggestGistFrom } from '../shared/npc.mjs';
import { anatomyFor, describeZones } from '../shared/zones.mjs';
import { paperDoll } from './paperdoll.mjs';
import { LAYER_LABEL, TIGHTNESS, TRANSPARENCY, colorWords, coverableZones, dropOn, garmentOf, layerChoice, layerGroups, materialWords, moveInLayer, outfitPicture, rowKind, rowLayout, rollBody, rollError, rollLine, rolledRows, rowNotes, searchGarments, setRest, setRowBare, setRowGarment, setRowLayer, setRowToggle, stackLine } from './wornrows.mjs';
import { unconfirmedKey, permanentProblem, liveSchedule, mightText, placeResolver, mightOptionsShown, toggleRowKind, formWarnings, MIGHT_HELP, IMPORTANCE_HELP, OFFMAP_HELP } from './castdata.mjs';
import { REL_SHOWN, selfFieldLabels, selfOf, castRows, filterRows, formFromRecord, recordFromForm, formProblems, slugFor, playSummary, stampRows, DISPOSITIONS, IMPORTANCE, recordChanges, chatStamps, chatStampLines, whyRows, activeFounds, permanentSchedule, cardAppearance, resolvedCard, editSeed, authoringChanges, editPartOf, partForm } from './castdata.mjs';
import { pickField, pickList, pathOf } from './picker.mjs';
import { stampCard } from './castdata.mjs';
import { renderCard, cardButton, noticeRow } from './card.mjs';
import { openCardEditor, closeCardEditor, editorOpen, editorValues } from './cardedit.mjs';

const s = v => (typeof v === 'string' ? v.trim() : '');
/** The mouseover on a fact's core box: what a core fact is, as the narrator feed treats it (npc-design.md, Feeding tiers). */
export const CORE_HELP = "Core fact: an essential fact about this person. Core facts are kept short (240 characters in all) and are not added again when a [lore] request names them; the non-core facts are the extras that [lore] pulls in. Every fact, core or not, is fed when they are the focus.";

export function castPanel(doc, io) {
    // Native append/replaceChildren write a null, undefined or false child as the text "null": every child list goes through `kept` first.
    const kept = (...xs) => xs.flat().filter(x => x !== null && x !== undefined && x !== false);
    const $ = (tag, attrs = {}, ...kids) => { const e = doc.createElement(tag); for (const [k, v] of Object.entries(attrs)) { if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (v !== false && v !== null && v !== undefined) e.setAttribute(k, v === true ? '' : v); } e.append(...kept(kids)); return e; };
    let data = null, outline = null, rows = [], selKey = null, tab = 'resolved', editing = null, view = 'people', narrSel = null;
    const drafts = new Map(); // personKey:mode -> {f, seed, el}. Closing a tab keeps the draft; Cancel drops it.
    const filt = { q: '', place: '', status: '', disposition: '' };
    const root = $('div', { class: 'castpanel' });
    const msg = $('div', { class: 'cast-msg muted' });
    const q = $('input', { type: 'search', class: 'cast-q', placeholder: 'Search the cast…', autocomplete: 'off', oninput: () => { filt.q = q.value; drawList(); } });
    const status = $('select', { class: 'cast-status', onchange: () => { filt.status = status.value; drawList(); } },
        $('option', { value: '' }, 'Any status'), $('option', { value: 'cast' }, 'Cast file'), $('option', { value: 'play' }, 'Created in play'), $('option', { value: 'broken' }, 'Broken'));
    const disp = $('select', { class: 'cast-disp', onchange: () => { filt.disposition = disp.value; drawList(); } },
        $('option', { value: '' }, 'Any disposition'), ...['unknown', ...DISPOSITIONS].map(d => $('option', { value: d }, d)));
    const placeBox = $('span', { class: 'cast-place' });
    const list = $('ul', { class: 'cast-list' });
    const detail = $('div', { class: 'cast-detail' });
    const who = $('div', { class: 'cast-who' });
    const peopleBox = $('div', { class: 'cast-people' });
    const viewBox = $('div', { class: 'cast-view' });
    const VIEWS = [['people', 'People'], ['offmap', 'Off the map'], ['narrator', 'What the narrator was told'], ['unsaved', 'Not saved yet']];
    const viewBar = $('div', { class: 'tabs cast-views' });
    const drawViews = () => viewBar.replaceChildren(...VIEWS.map(([k, l]) => $('button', { type: 'button', class: `tab${k === view ? ' active' : ''}`, 'data-view': k, onclick: () => { view = k; drawViews(); drawView(); } }, l)));
    peopleBox.append($('div', { class: 'cast-filters' }, q, $('div', {}, status, ' ', disp), placeBox), who, list, detail);
    root.append($('div', { class: 'cast-head' }, $('h3', {}, 'Cast'), $('button', { type: 'button', class: 'crumb cast-new', title: 'Write a new cast file. This does not stamp the chat.', onclick: () => { view = 'people'; drawViews(); drawView(); openDraft(null, 'new'); } }, 'New person')),
        viewBar, msg, peopleBox, viewBox);
    drawViews();
    const say = (t, bad = false) => { msg.textContent = t ?? ''; msg.classList.toggle('bad', bad); };
    const placeName = a => io.placeName?.(a) ?? pathOf(outline, 'room', a) ?? a;
    function placeFilterField() {
        const f = pickField(doc, { kind: 'room', title: 'place to filter by', outline, value: filt.place, clearable: true, empty: 'Any place' });
        f.classList.add('cast-placefilter');
        f.addEventListener('change', () => { filt.place = f.value; drawList(); });
        placeBox.replaceChildren($('span', { class: 'muted' }, 'Place: '), f);
    }
    function drawView() {
        peopleBox.hidden = view !== 'people'; viewBox.hidden = view === 'people';
        if (view === 'offmap') drawOffmap();
        if (view === 'narrator') drawNarrator();
        if (view === 'unsaved') drawUnsaved();
    }
    function drawOffmap() {
        const report = insp()?.offmap;
        const stubs = report?.stubs ?? data?.elsewhere ?? [];
        if (!stubs.length && !report?.people?.length) { viewBox.replaceChildren($('p', { class: 'muted' }, 'This world has no stub regions, and nobody is off the map.')); return; }
        const whoLine = p => (p.activity || 'away') + (p.where ? ' (' + p.where + ')' : '');
        const jump = (id, name) => $('button', { type: 'button', class: 'linkish', onclick: () => api.selectId(id, 'state') }, name);
        const kids = [$('p', { class: 'muted' }, 'Stub regions are places in the fiction that are not on the map yet. A real region with the same id takes over, and nothing is rewritten.')];
        for (const s of stubs) {
            const who = s.who?.length ? s.who.map(w => $('li', { 'data-id': w.id }, jump(w.id, w.name), ' — ' + whoLine(w))) : [$('li', { class: 'muted' }, 'Nobody is off in here right now.')];
            kids.push($('div', { class: 'cast-stub', 'data-stub': s.id }, $('b', {}, s.name), s.shadowed ? ' (on the map now)' : '', $('div', { class: 'muted' }, s.about || ''), s.lore ? $('div', { class: 'muted' }, 'Lore on file (ask with [lore]).') : null, $('ul', {}, ...who)));
        }
        const others = (report?.people ?? []).filter(p => p.near?.kind !== 'stub');
        if (others.length) kids.push($('div', {}, $('b', {}, 'Off the map, not in a stub'), $('ul', {}, ...others.map(p => $('li', { 'data-id': p.id }, jump(p.id, p.name), ' — ' + whoLine(p), $('div', { class: 'muted' }, p.how || ''))))));
        if (report?.found?.length) kids.push($('div', {}, $('b', {}, 'Found flags'), $('ul', { class: 'cast-foundflags' }, ...report.found.map(f => $('li', { class: f.ok ? 'ok' : 'bad', 'data-id': f.id }, (f.name || '') + ': ' + (f.ok ? 'accepted' : 'rejected') + (f.source ? ' (' + f.source + ')' : '') + ' — ' + (f.reason || ''))))));
        viewBox.replaceChildren(...kids);
    }
    const insp = () => io.inspect?.() ?? null;
    function drawWho() {
        const list = filt.place ? insp()?.who?.[filt.place] : null;
        if (!filt.place) { who.replaceChildren(); return; }
        who.replaceChildren($('b', {}, `Who's here: ${placeName(filt.place)}`), !list ? $('p', { class: 'muted' }, 'Open a chat to see who is here right now.')
            : !list.length ? $('p', { class: 'muted' }, 'Nobody is due here, and no schedule points here.')
                : $('ul', { class: 'cast-wholist' }, ...list.map(x => $('li', { class: x.here ? 'here' : 'away', 'data-id': x.id },
                    $('button', { type: 'button', class: 'linkish', onclick: () => api.selectId(x.id, 'state') }, x.name), ' ',
                    $('span', { class: `cast-badge ${x.here ? 'here' : 'away'}` }, x.here ? (x.inScene ? 'here, in your scene' : 'here') : 'not here'),
                    x.activity ? ` ${x.activity}` : '', $('div', { class: 'muted' }, x.reason)))));
    }
    function drawNarrator() {
        const views = insp()?.narrator ?? [];
        if (!views.length) { viewBox.replaceChildren($('p', { class: 'muted' }, 'No replies with a scene yet. Open a chat and play a turn.')); return; }
        const v = views.find(x => x.reply === narrSel) ?? views[0];
        const sel = $('select', { class: 'pf-input cast-narrsel', onchange: () => { narrSel = Number(sel.value); drawNarrator(); } }, ...views.map(x => $('option', { value: x.reply }, `Reply #${x.reply}${x === views[0] ? ' (latest)' : ''}`)));
        sel.value = String(v.reply);
        const block = (label, text) => [$('b', {}, label), $('pre', { class: 'raw cast-slice' }, text || '(empty)')];
        viewBox.replaceChildren($('p', { class: 'muted' }, 'Recomputed from the chat: what {{npcs_present}} and {{npc_focus}} held when this reply was written.'), sel,
            $('button', { type: 'button', class: 'linkish cast-msglink', onclick: () => io.showMessage?.(v.reply) }, ` show #${v.reply}`),
            v.error ? $('p', { class: 'bad' }, v.error) : $('div', {},
                $('table', { class: 'resolved cast-listed' }, $('tr', {}, $('th', {}, 'Person'), $('th', {}, 'Tier'), $('th', {}, 'Name'), $('th', {}, 'Detail'), $('th', {}, 'Memories included')),
                    ...(v.listed.length ? v.listed.map(x => $('tr', { 'data-id': x.id }, $('td', {}, x.shownAs && x.shownAs !== x.name ? `${x.shownAs} (${x.name})` : x.name),
                        $('td', { class: 'cast-tier' }, `${x.tier}: ${x.why}${x.topical ? `; + facts (${x.topical})` : ''}`),
                        $('td', { class: 'cast-name' }, x.nameWhy), $('td', {}, x.depth), $('td', {}, x.memories.length ? x.memories.join('; ') : '—'))) : [$('tr', {}, $('td', { colspan: 5, class: 'muted' }, 'Nobody was listed.'))])),
                $('p', { class: 'muted' }, v.focus?.id ? `Focus: ${v.focus.id} (${v.focus.depth}${v.focus.stored ? ', from the stored focus' : ', from the focus rules'})` : 'No focus: nobody was named or addressed.'),
                ...block('Came and went since the last reply (sent with {{npcs_present}})', (v.comings ?? []).join('\n') || '(nobody)'),
                ...block('{{npcs_present}}', v.npcs_present), ...block('{{npc_focus}}', v.npc_focus)));
    }
    function drawUnsaved() {
        const i = insp(), rowsU = i?.unsaved ?? [];
        viewBox.replaceChildren($('p', { class: 'muted' }, `People the narrator flagged in this scene that nobody has saved. A Remember card is offered after ${i?.threshold ?? 3} replies.`),
            !rowsU.length ? $('p', { class: 'muted' }, i ? 'Nobody unsaved is being tracked.' : 'Open a chat to see this.')
                : $('table', { class: 'resolved cast-unsaved' }, $('tr', {}, $('th', {}, 'Name'), $('th', {}, 'Replies'), $('th', {}, 'Status')),
                    ...rowsU.map(x => $('tr', {}, $('td', {}, x.name), $('td', {}, `${x.count} / ${x.threshold}`),
                        $('td', {}, x.declined ? 'a "no" was said for them in this scene' : x.card ? `Remember card: ${x.card || 'offered'}` : x.ready ? 'ready for a Remember card' : 'counting')))));
    }
    function drawList() {
        drawWho();
        const shown = filterRows(rows, filt);
        list.replaceChildren(...shown.map(r => $('li', { class: `cast-row ${r.status}${r.key === selKey ? ' selected' : ''}`, 'data-id': r.id, 'data-key': r.key, 'data-status': r.status, onclick: () => select(r.key) },
            $('b', {}, r.name), ' ', $('span', { class: `cast-badge ${r.status}` }, r.status === 'cast' ? 'cast' : r.status === 'play' ? 'in play' : 'broken'),
            r.play?.present ? $('span', { class: 'cast-badge here' }, 'here') : null,
            $('div', { class: 'muted' }, r.gist.length > 90 ? `${r.gist.slice(0, 89)}…` : r.gist))));
        if (!shown.length) list.append($('li', { class: 'muted' }, rows.length ? 'Nobody matches.' : 'No cast yet. New person adds one.'));
    }
    const row = () => rows.find(r => r.key === selKey) ?? null;
    const TABS = ['resolved', 'raw', 'state', 'preview', 'warnings', 'changes'];
    const liveChat = () => { const at = io.chatAt?.(); return !!(at && at.msg >= 0); };
    function select(key, t = null) {
        selKey = key; editing = null;
        if (t && TABS.includes(t)) tab = t;
        drawList(); drawDetail();
        const r = row(), at = r?.play?.position?.place ?? r?.places?.[0];
        if (at) io.showPlace?.(at);
        io.highlight?.([...new Set([r?.play?.position?.place, ...(r?.places ?? [])].filter(Boolean))], r?.play?.position?.place ?? null);
    }
    function tabLabel(r, k) {
        if (k === 'warnings') return `Warnings${r.problems?.length ? ` (${r.problems.length})` : ''}`;
        if (k === 'changes') { const n = r.play ? stampRows(r.play).length : 0; return `Changes${n ? ` (${n})` : ''}`; }
        return { resolved: 'Resolved', raw: 'Raw', state: 'State', preview: 'Narrator preview' }[k];
    }
    function placeLink(a, broken = false, label = null) {
        return $('button', { type: 'button', class: `linkish cast-placelink${broken ? ' broken' : ''}`, 'data-place': a, title: broken ? 'Not in this world' : 'Show on the map', onclick: () => io.showPlace?.(a) }, label ?? placeName(a));
    }
    function sourcedTable(cardRows, { cls = '' } = {}) {
        const tbl = $('table', { class: `resolved${cls ? ` ${cls}` : ''}` });
        for (const row of cardRows) {
            const changed = /message #|effect:|this chat|created in this chat/.test(row.source ?? '');
            const acts = [];
            if (row.rewriteGist) {
                acts.push($('button', { type: 'button', class: 'crumb cast-rewrite-gist', title: 'Ask for a new Looks line from the current features, then Approve it', onclick: () => { const who = rows.find(x => x.key === selKey); return io.rewriteGist?.({ id: who?.id || who?.play?.id }); } }, 'Rewrite gist'));
            }
            if (row.undo && row.identity) {
                acts.push(noticeRow(doc, [cardButton(doc, 'Undo', () => io.decideNpc?.({ identity: row.identity, decisionRev: row.decisionRev, action: 'undo' }), 'Undo this appearance change', true, { after: () => io.changed?.() })]));
            }
            tbl.append($('tr', { 'data-key': row.key, ...(row.modifier ? { 'data-modifier': row.target || '1', 'data-op': row.op || '' } : {}) }, $('th', {}, row.key), $('td', {},
                $('div', { class: 'val' }, row.value ?? '', row.stale ? $('span', { class: 'cast-stale', title: 'A lasting change made the authored gist out of date' }, ' stale') : null),
                row.source ? $('div', { class: `src${row.source === 'cast file' ? ' own' : ''}${row.stale ? ' stale' : ''}${row.pending ? ' pending' : ''}` }, ...(changed ? [$('span', { class: 'patchmark', title: 'changed in this chat' })] : []), row.source) : null,
                ...acts)));
        }
        return tbl;
    }
    function scheduleBlock(r) {
        const places = r.play ? liveSchedule(r.rec?.ok ? r.rec : null, r.play).map(e => $('li', { class: `cast-schedrow src-${e.src}${e.current ? ' current' : ''}` }, e.might ? $('span', { class: 'cast-might' }, mightText(e.might, placeName)) : e.place ? placeLink(e.place, false) : $('span', { class: 'muted' }, 'off the map'),
            e.might ? ` · ${e.activity}${e.importance ? ` · ${e.importance}` : ''}` : ` ${e.activity}${e.where ? ` (${e.where})` : ''}${e.near && !e.place ? ` near ${e.near}` : ''}${e.from || e.to ? ` ${e.from}–${e.to}` : ''}${e.importance ? ` · ${e.importance}` : ''}`,
            ...e.notes.map(n => $('span', { class: 'cast-schednote' }, ` · ${n}`)), e.current ? $('b', { class: 'cast-schednow' }, ' ← now') : '', $('span', { class: 'muted' }, e.src === 'card' ? ' (card)' : ''))) : (r.rec?.schedule ?? []).map(e => Array.isArray(e.might) ? $('li', {}, $('span', { class: 'cast-might' }, mightText(e, placeName)), ` · ${e.activity}${e.broken ? ` (${e.problem})` : ''}`) : $('li', {}, e.place ? placeLink(e.place, e.broken) : $('span', { class: 'muted' }, 'off the map'),
            ` ${e.activity}${e.where ? ` (${e.where})` : ''}${e.near ? ` near ${e.near}` : ''}${e.nearNote ? ` · ${e.nearNote}` : ''}${e.from || e.to ? ` ${e.from ?? ''}–${e.to ?? ''}` : ''}${e.importance ? ` · ${e.importance}` : ''}${e.broken ? ` (${e.problem})` : ''}`));
        return places.length ? [$('b', {}, 'Schedule'), $('ul', { class: 'cast-sched' }, ...places)] : [];
    }
    function appearanceRetry(play) {
        if (!play || (play.appearanceHow !== 'pending' && play.appearanceHow !== 'failed')) return null;
        const job = play.appearanceJob;
        const working = job?.status === 'working';
        const why = job?.reason ? $('div', { class: 'cast-pending' }, job.reason) : null;
        let btn;
        btn = $('button', { type: 'button', class: 'crumb cast-retry', ...(working ? { disabled: '' } : {}), onclick: () => {
            if (btn.disabled) return;
            btn.disabled = true;
            const at = io.chatAt?.();
            io.retryAppearance?.({ id: play.id, msg: job?.msg ?? at?.msg, key: job?.key || '' });
        } }, working ? 'Rewriting…' : 'Retry rewrite');
        return $('div', { class: 'cast-appearretry' }, why, btn);
    }
    function drawResolved(r, pane) {
        const app = cardAppearance(r.rec, r.play);
        const landedLooks = ['Looks', app.looks];
        const card = resolvedCard(r.rec, r.play).map(row => row.key === 'Looks' && row.landed ? { ...row, value: landedLooks[1] } : row);
        pane.append(...kept(sourcedTable(card), appearanceRetry(r.play), ...scheduleBlock(r)));
    }
    function paintEffective(box, play, rec) {
        if (!play) { box.hidden = true; box.replaceChildren(); return; }
        box.hidden = false;
        const app = cardAppearance(rec, play);
        const pending = play.appearanceHow === 'pending';
        const line = (label, text) => $('div', {}, $('b', {}, label), ' ', pending ? 'pending rewrite' : (text || '—'), label === 'Looks' && play.staleGist && !pending ? $('span', { class: 'cast-stale' }, ' stale') : null);
        box.replaceChildren(...kept($('b', {}, 'Narrator now (read-only)'), line('Looks', app.looks), line('Notes', app.body), line('Outfit', app.outfit),
            pending ? $('div', { class: 'cast-pending' }, 'pending rewrite — not narrator text yet') : null,
            appearanceRetry(play),
            play.staleGist && !pending ? $('button', { type: 'button', class: 'crumb cast-rewrite-gist', onclick: () => io.rewriteGist?.({ id: play.id }) }, 'Rewrite gist') : null));
    }
    function permanentBox(r) {
        const founds = r.play ? activeFounds(r.play) : [];
        if (!r.rec?.ok || !founds.length) return null;
        const perm = $('div', { class: 'cast-permanent' });
        for (const f of founds) perm.append($('button', { type: 'button', class: 'crumb cast-makepermanent', 'data-where': f.where, onclick: () => makePermanent(r, f, perm) },
            `Make this permanent${f.where ? ` (${f.where})` : ''}: ${placeName(f.place)}`));
        return perm;
    }
    const selfPlayOf = () => { const sid = selfOf(); return sid ? (rows.find(x => x.id === sid)?.play ?? null) : null; };
    function statePane(r) {
        if (!r.play) return [$('p', { class: 'muted' }, 'Open a chat to see where they are and why.')];
        const sp = selfPlayOf();
        const why = whyRows(r.play, placeName, { selfPlay: sp });
        const chat = playSummary(r.play, placeName, { selfPlay: sp }).map(([k, v]) => ({ key: k, value: k === 'Where' && r.play.position?.place ? placeLink(r.play.position.place, false, v) : v }));
        return [why.length ? $('b', {}, 'Right now') : null, why.length ? $('table', { class: 'resolved cast-why' }, ...why.map(([k, v]) => $('tr', { 'data-row': k }, $('th', {}, k), $('td', {}, v)))) : null,
            $('b', {}, 'In this chat'), sourcedTable(chat, { cls: 'cast-inchat' }), permanentBox(r)].filter(Boolean);
    }
    // M4d: what the narrator is given for this person at each tier (present / engaged / in focus / deep focus), and how concealment
    // and the secret-identity line change it. Read from the open chat by the same code that feeds the narrator; shows, never changes.
    // The token counts are a rough estimate for information only.
    let previewKnown = 'chat';
    let previewViewer = '';
    function previewPane(r) {
        if (!r.play || !io.preview) return [$('p', { class: 'muted' }, 'Open a chat to see what the narrator is given for them.')];
        const body = $('div', { class: 'cast-preview-body' }, $('p', { class: 'muted' }, 'Loading…'));
        const sel = $('select', { class: 'pf-input cast-preview-known' }, ...[['chat', "the name as this chat has it"], ['known', 'as if the viewer knows their name'], ['unknown', 'as if the viewer does not know their name']].map(([v, t]) => $('option', { value: v }, t)));
        sel.value = previewKnown;
        const vOpts = [['', 'Viewer: current viewpoint'], ['__director__', 'Viewer: Director'], ...rows.filter(x => x.play && x.id).map(x => [x.id, `Viewer: ${x.name || x.id}`])];
        const viewerSel = $('select', { class: 'pf-input cast-preview-viewer' }, ...vOpts.map(([v, t]) => $('option', { value: v }, t)));
        if (!vOpts.some(([v]) => v === previewViewer)) previewViewer = '';
        viewerSel.value = previewViewer;
        const draw = res => {
            if (!res?.ok) return [$('p', { class: 'muted' }, res?.error ?? 'No answer from SillyTavern. Is the chat open in a tab?')];
            const c = res.concealment ?? {};
            const rows = [['Shown as', c.shownAs], ['Secret identity', c.secretIdentity ? `${c.secretIdentity.as} is really ${c.secretIdentity.who}` : 'none'], ['Secret-identity line', c.line || '(none)']];
            return [$('table', { class: 'resolved cast-preview-conceal' }, ...rows.map(([k, v]) => $('tr', { 'data-row': k }, $('th', {}, k), $('td', {}, v)))),
                ...res.views.map(v => $('div', { class: 'cast-preview-view', 'data-view': v.key },
                    $('b', {}, v.label), $('span', { class: 'muted cast-preview-tokens' }, ` ~${v.tokens} tokens`), $('div', { class: 'muted' }, v.about),
                    $('pre', { class: 'raw cast-preview-text' }, [v.present, v.focus].filter(Boolean).join('\n\n') || '(nothing)'))),
                $('p', { class: 'muted cast-preview-note' }, 'Token counts are a rough estimate (characters ÷ 4), for information only: nothing here is trimmed or capped, and the narrator is given all of it. Names go through the name portal when it is sent. Their activity is the first schedule entry; relations to people in the cast count as people who are here.')];
        };
        const load = async () => {
            const res = previewViewer ? await io.preview(r.id, previewKnown, previewViewer) : await io.preview(r.id, previewKnown);
            if (row() === r && tab === 'preview' && !editing) body.replaceChildren(...draw(res));
        };
        sel.addEventListener('change', () => { previewKnown = sel.value; body.replaceChildren($('p', { class: 'muted' }, 'Loading…')); load(); });
        viewerSel.addEventListener('change', () => { previewViewer = viewerSel.value; body.replaceChildren($('p', { class: 'muted' }, 'Loading…')); load(); });
        load();
        return [$('p', { class: 'muted' }, 'What the narrator is given for this person at each level, from this chat as it stands. It shows only; it changes nothing that is sent.'), $('div', { class: 'cast-preview-controls' }, sel, viewerSel), body];
    }
    // Changes: the same cards as the chat (plugin/shared/cards.mjs), collapsed to their title until opened.
    const openCards = new Set();
    function changesPane(r) {
        if (!r.play) return [$('p', { class: 'muted' }, 'Open a chat to see what changed.')];
        const who = r.name || r.id || '';
        const cards = (r.play.stamps ?? []).map(x => ({ x, c: stampCard(x, { who, play: r.play }) })).filter(o => o.c);
        const act = async (x, c, id, a) => {
            const key = c.desc.key;
            if (id === 'edit') { openCards.add(key); openCardEditor(key); drawDetail(); return; }
            if (id === 'close') { closeCardEditor(key); drawDetail(); return; }
            const values = editorOpen(key) ? editorValues(key) : null;
            const res = await io.decideNpc?.({ identity: x.identity, decisionRev: x.decisionRev ?? 1, action: id, card: c.type, ref: c.ref, seen: c.seen, ...(values ? { values } : {}), ...(a?.to ? { to: a.to } : {}) });
            if (res?.ok) closeCardEditor(key);
            msg.textContent = res?.stale ? 'That change moved on since this card was drawn; it shows what it is now.' : res && res.ok === false && res.error ? res.error : '';
            if (!res || res.ok || res.stale) drawDetail();
        };
        const cardEl = ({ x }) => {
            const c = stampCard(x, { who, play: r.play, editing: editorOpen(`gui|${x.identity?.owner ?? x.owner ?? ''}|${x.msg}|${x.index}`) });
            const det = $('details', { class: 'cast-card', 'data-type': x.type, 'data-card': c.desc.key });
            if (openCards.has(c.desc.key)) det.open = true;
            det.addEventListener('toggle', () => { if (det.open) openCards.add(c.desc.key); else openCards.delete(c.desc.key); });
            const head = [c.desc.title, ...(c.desc.summary ?? [])].filter(Boolean).join(' — ');
            det.append($('summary', { class: 'cast-card-sum' }, $('button', { type: 'button', class: 'linkish cast-msglink', 'data-msg': x.msg, title: 'Show this message in SillyTavern', onclick: e => { e.preventDefault(); e.stopPropagation(); io.showMessage?.(x.msg); } }, `#${x.msg}`), ' ', head),
                renderCard(doc, { ...c.desc, title: '', summary: [] }, (id, a) => act(x, c, id, a))); // the title line is the summary above
            return det;
        };
        return [cards.length ? $('div', { class: 'cast-stamps' }, ...cards.map(cardEl)) : $('p', { class: 'muted' }, 'Nothing has changed for them in this chat.'), permanentBox(r)].filter(Boolean);
    }
    function warnPane(r) {
        return r.problems?.length ? [$('ul', { class: 'warnings' }, ...r.problems.map(p => $('li', {}, p)))] : [$('p', { class: 'muted' }, 'No loader warnings for this.')];
    }
    function rawPane(r) {
        const hasFile = !!r.rec;
        const label = hasFile ? `cast/${r.rec.file ?? `${r.id}.json`}` : "Not in a cast file (this chat's played record).";
        const body = hasFile ? (r.rec.raw ?? r.rec) : (r.play?.record ?? {});
        const pin = r.play?.pinned;
        const fileBody = r.rec?.body ?? '';
        const fileOutfit = r.rec?.outfit ?? '';
        const differs = pin && (pin.body !== fileBody || pin.outfit !== fileOutfit);
        return [$('p', { class: 'muted' }, label), differs ? $('p', { class: 'muted' }, `Replay baseline for this chat: body “${pin.body}”, outfit “${pin.outfit}”. The file above can change on export; this chat keeps replaying from the baseline.`) : null, $('pre', { class: 'raw' }, JSON.stringify(body, null, 2))].filter(Boolean);
    }
    function fileActs(r) {
        const live = liveChat() && !!r.play;
        const box = $('div', { class: 'area cast-fileacts' });
        box.append($('span', { class: 'muted' }, r.status === 'play' ? 'in this chat' : r.status === 'broken' ? 'broken cast file' : 'cast file'),
            $('button', { type: 'button', class: 'crumb editlive cast-edit', title: live ? 'Change this in this chat only. It is stamped on the latest message. The cast file is not touched.' : 'Open a WorldScrawl chat to edit', ...(live ? {} : { disabled: '' }), onclick: () => openDraft(r, 'chat', 'profile') }, 'Edit'),
            $('button', { type: 'button', class: 'crumb editlive cast-editsched', title: live ? 'Change the schedule in this chat only. It is stamped on the latest message. The cast file is not touched.' : 'Open a WorldScrawl chat to edit', ...(live ? {} : { disabled: '' }), onclick: () => openDraft(r, 'chat', 'schedule') }, 'Edit schedule'),
            $('button', { type: 'button', class: 'crumb editlive cast-editoutfit', title: live ? 'Change what they wear and carry in this chat only. It is stamped on the latest message. The cast file is not touched.' : 'Open a WorldScrawl chat to edit', ...(live ? {} : { disabled: '' }), onclick: () => openDraft(r, 'chat', 'outfit') }, 'Edit outfit'),
            $('button', { type: 'button', class: 'crumb cast-saveas', title: 'Write a new cast file from the base plus lasting chat changes. A temporary transformation is not included.', onclick: () => openDraft(r, 'saveas') }, 'Save as new NPC'));
        if (r.rec && r.play && authoringChanges(r.rec, r.play).length) box.append($('button', { type: 'button', class: 'crumb cast-update', title: 'Open the authoring form. Confirm shows exactly what will be written to the cast file.', onclick: () => openDraft(r, 'update') }, `Update ${r.name}`));
        if (r.rec) box.append($('button', { type: 'button', class: 'crumb cast-del', onclick: () => confirmDelete(r, box) }, 'Delete'));
        return box;
    }
    function drawDetail() {
        const r = row();
        if (!r && !editing) { detail.replaceChildren($('p', { class: 'muted' }, 'Pick someone to see them. Click a place on the map to see who is there.')); return; }
        if (!r) { detail.replaceChildren($('h3', {}, editing.title || 'New person'), $('div', { class: 'tabpane cast-edit' }, editing.el)); return; }
        if (!TABS.includes(tab)) tab = 'resolved';
        const bar = $('div', { class: 'tabs' }, ...TABS.map(k => $('button', { type: 'button', class: `tab${k === tab && !editing ? ' active' : ''}`, 'data-tab': k, onclick: () => { editing = null; tab = k; drawDetail(); } }, tabLabel(r, k))));
        const pane = $('div', { class: `tabpane cast-${editing ? 'edit' : tab}` });
        if (editing) {
            if (!editing.el) editing.el = buildForm(editing);
            pane.append(editing.el);
            const box = editing.el.querySelector('.cf-effective');
            if (box) paintEffective(box, r.play, r.rec);
        } else if (tab === 'resolved') drawResolved(r, pane);
        else if (tab === 'raw') pane.append(...rawPane(r));
        else if (tab === 'state') pane.append(...statePane(r));
        else if (tab === 'preview') pane.append(...previewPane(r));
        else if (tab === 'warnings') pane.append(...warnPane(r));
        else pane.append(...changesPane(r));
        detail.replaceChildren($('h3', {}, r.name), fileActs(r), bar, pane);
    }
    async function makePermanent(r, found, box) {
        const raw = r.rec?.raw ?? r.rec;
        if (!raw) return;
        const next = permanentSchedule(raw.schedule ?? r.rec.schedule ?? [], found.where, found.place);
        let basePlaces = null; try { basePlaces = (await io.load())?.places ?? null; } catch { /* checked below */ }
        const why = basePlaces ? permanentProblem(found.place, basePlaces) : 'Could not check the world files; try again.';
        if (why) { say(why, true); return; }
        if (!next.changed) { say('Nothing to write: no off-map entry uses that where.', true); return; }
        box.querySelectorAll('button').forEach(b => { b.disabled = true; });
        try {
            const res = await io.save({ ...raw, schedule: next.schedule }, r.id, r.rec.file);
            say(`Saved cast/${res.file}: ${found.where || 'that where'} is now ${placeName(found.place)}.`);
            await refresh(`file:${res.file}`);
        } catch (e) { say(`Not saved: ${e.message}`, true); box.querySelectorAll('button').forEach(b => { b.disabled = false; }); }
    }
    function confirmDelete(r, acts) {
        acts.querySelector('.cast-confirmdel')?.remove();
        const file = r.rec?.file ?? `${r.id}.json`;
        acts.append($('div', { class: 'cast-confirmdel' }, `Delete cast/${file}? The file is removed. Chats keep their stamps.`, ' ',
            $('button', { type: 'button', class: 'crumb cast-delyes', onclick: async () => {
                try { await io.del(r.rec?.ok ? { id: r.id } : { file }); } catch (e) { return say(`Delete failed: ${e.message}`, true); }
                for (const k of [...drafts.keys()]) if (k.startsWith(`${r.key}:`)) drafts.delete(k);
                say(`Deleted cast/${file}.`); editing = null; selKey = null; await refresh();
            } }, 'Yes, delete'), $('button', { type: 'button', class: 'crumb cast-delno', onclick: ev => ev.target.closest('.cast-confirmdel').remove() }, 'No')));
    }
    const takenIds = own => new Set(rows.filter(x => x.rec && x.id && x.id !== own).map(x => x.id).concat(rows.filter(x => x.rec?.file && x.id !== own).map(x => x.rec.file.replace(/\.json$/, ''))));

    // A chat form is one part of the person: 'profile' (Edit), 'schedule' (Edit schedule) or 'outfit' (Edit outfit). The cast file forms are whole ('all').
    function openDraft(r, mode, part = 'all') {
        if (r) selKey = r.key; else selKey = null;
        const key = `${r?.key ?? 'new'}:${mode}${part === 'all' ? '' : `:${part}`}`;
        if (!drafts.has(key)) {
            // In this chat: the chat's memories and attitudes are part of the person; a file write leaves them out unless "Include this playthrough" is ticked.
            const seed = mode === 'new' ? formFromRecord(null) : editSeed(r?.play, r?.rec ?? null, { includePlay: mode === 'chat', selfPlay: mode === 'chat' ? selfPlayOf() : null });
            const f = structuredClone(seed);
            if (mode === 'saveas') {
                f.name = `${String(f.name || r?.name || 'Someone').replace(/ \(copy\)$/, '')} (copy)`;
                f.id = slugFor(f.id || f.name, takenIds(null));
            }
            drafts.set(key, {
                key, mode, part, f, seed: structuredClone(f), el: null,
                personKey: r?.key ?? null, personId: r?.id ?? null,
                original: mode === 'update' && r?.rec?.ok ? r.id : null,
                originalFile: mode === 'update' && r?.rec && !r.rec.ok ? r.rec.file : null,
                title: mode === 'new' ? 'New person' : mode === 'saveas' ? `Save ${r?.name ?? f.name} as new` : mode === 'update' ? `Update ${r?.name ?? f.name}` : part === 'schedule' ? `Edit ${r?.name ?? f.name}'s schedule` : part === 'outfit' ? `Edit ${r?.name ?? f.name}'s outfit` : `Edit ${r?.name ?? f.name}`,
            });
        }
        editing = drafts.get(key);
        if (!editing.el) editing.el = buildForm(editing);
        if (view !== 'people') { view = 'people'; drawViews(); drawView(); }
        drawList(); drawDetail();
    }
    // The live Edit form and the file authoring form. The DOM node is kept on the draft, so switching tabs does not drop what was typed.
    function buildForm(ed) {
        const chatMode = ed.mode === 'chat';
        const part = ed.part ?? 'all';
        const shows = k => part === 'all' || part === k;
        const f = ed.f;
        const current = () => rows.find(x => x.key === ed.personKey) ?? null;
        const ownId = () => (ed.mode === 'update' ? (ed.original ?? (ed.originalFile ? ed.originalFile.replace(/\.json$/, '') : null)) : null);
        let idTouched = ed.mode !== 'new';
        const form = $('div', { class: `castform castform-${ed.mode}${part === 'all' ? '' : ` castform-${part}`}`, 'data-mode': ed.mode, 'data-part': part });
        const errs = new Map();
        const err = key => { const e = $('div', { class: 'cf-err', 'data-for': key }); errs.set(key, e); return e; };
        const warns = new Map();
        const warnEl = key => { const e = $('div', { class: 'cf-warn muted', 'data-for': key }); warns.set(key, e); return e; };
        const fieldRow = (key, label, input, help = null) => $('div', { class: 'cf-row', 'data-field': key }, $('label', { class: 'pf-label' }, label, badge(key)), input, help ? $('div', { class: 'muted' }, help) : null, err(key), warnEl(`${key}.warn`));
        // P1b R1: the Playable checkbox (playable: true in the cast file).
        const playableBox = () => { const cb = $('input', { type: 'checkbox', class: 'cf-playable' }); cb.checked = f.playable === true; cb.addEventListener('change', () => { f.playable = cb.checked; check(); }); return cb; };
        const text = (key, { area = false, ph = '' } = {}) => {
            const i = $(area ? 'textarea' : 'input', { ...(area ? { rows: 2 } : { type: 'text' }), class: 'pf-input', placeholder: ph });
            i.value = f[key] ?? '';
            i.addEventListener('input', () => { f[key] = i.value; if (key === 'name' && !idTouched) { f.id = slugFor(i.value, takenIds(ownId())); idIn.value = f.id; } check(); });
            return i;
        };
        const lines = key => { const i = $('textarea', { rows: 3, class: 'pf-input' }); i.value = (f[key] ?? []).join('\n'); i.addEventListener('input', () => { f[key] = i.value.split('\n'); check(); }); return i; };
        const idIn = $('input', { type: 'text', class: 'pf-input', spellcheck: 'false' }); idIn.value = f.id;
        idIn.addEventListener('input', () => { idTouched = true; f.id = idIn.value; check(); });
        const effBox = $('div', { class: 'cf-effective' });
        // ⚠ badges: a field the Remember card made up (the record's `unconfirmed` paths). Confirm clears it (written on save; a file form only).
        const badges = new Map();
        const badge = key => {
            const paths = () => (f.unconfirmed ?? []).filter(p => unconfirmedKey(p) === key);
            const el = $('span', { class: 'cf-badge', 'data-for': key });
            const paint = () => {
                const ps = paths();
                el.replaceChildren(...(ps.length ? [$('span', { class: 'cf-unconfirmed', title: `Made up when remembered (not in the story): ${ps.join(', ')}` }, ' ⚠'),
                    chatMode ? null : $('button', { type: 'button', class: 'linkish cf-confirm', title: 'Keep it as written: this clears the made-up mark', onclick: () => { f.unconfirmed = (f.unconfirmed ?? []).filter(p => unconfirmedKey(p) !== key); paint(); check(); } }, ' Confirm')] : []).filter(Boolean));
            };
            paint(); badges.set(key, el);
            return el;
        };
        const section = (key, title, fed) => $('div', { class: 'cf-section', 'data-section': key }, $('b', {}, title), $('div', { class: 'muted cf-fed' }, fed));
        const sel = (key, options, blank) => {
            const e = $('select', { class: `pf-input cf-${key}` }, $('option', { value: '' }, blank), ...options.map(o => $('option', { value: o }, o)));
            e.value = f[key] ?? ''; e.addEventListener('change', () => { f[key] = e.value; check(); });
            return e;
        };
        /** A list of body zones picked on the paper doll: a button saying where, and the doll opens under it. Stores plain zone ids. */
        const zonesCell = (r, c, key) => {
            const wrap = $('div', { class: `cf-zones cf-${key}-${c.k}` });
            const btn = $('button', { type: 'button', class: 'crumb cf-zones-btn', title: c.title ?? 'Pick the body zones on the paper doll' });
            const holder = $('div', { class: 'cf-zones-doll' });
            holder.hidden = true;
            let doll = null;
            const label = () => { btn.textContent = `${c.label ?? 'Where'}: ${describeZones(anatomyFor(data?.anatomy, f.kind), r[c.k], c.empty ?? 'anywhere')} ▾`; };
            btn.addEventListener('click', () => {
                const an = anatomyFor(data?.anatomy, f.kind);
                if (!an) { holder.hidden = false; holder.replaceChildren($('div', { class: 'muted' }, 'The body-zone list did not load; reload the cast.')); return; }
                if (holder.hidden) {
                    doll = paperDoll(doc, { anatomy: an, value: r[c.k] ?? [], onChange: zs => { r[c.k] = zs; label(); check(); } });
                    holder.replaceChildren(doll.el); holder.hidden = false;
                } else { holder.hidden = true; holder.replaceChildren(); doll = null; }
            });
            label();
            wrap.append(btn, holder);
            return wrap;
        };
        /** Plain rows for a list of objects (features, marks, items, relations, secrets, facts): one input per column, ✕ to remove, Add. */
        const rowList = (key, cols, blank, addLabel) => {
            const box = $('div', { class: `cf-rows cf-${key}` });
            const cell = (r, c) => {
                if (c.kind === 'check') { const cb = $('input', { type: 'checkbox', class: `cf-${key}-${c.k}`, title: c.title ?? '' }); cb.checked = !!r[c.k]; cb.addEventListener('change', () => { r[c.k] = cb.checked; check(); }); return $('label', { class: 'cf-check', title: c.title ?? '' }, cb, ` ${c.label}`); }
                if (c.kind === 'select') { const e = $('select', { class: `pf-input cf-${key}-${c.k}` }, ...c.options.map(o => $('option', { value: o }, o || c.blank))); e.value = r[c.k] ?? ''; e.addEventListener('change', () => { r[c.k] = e.value; check(); }); return e; }
                if (c.kind === 'zones') return zonesCell(r, c, key);
                if (c.kind === 'knownBy') {
                    const others = (rows ?? []).filter(p => p?.id && p.id !== f.id);
                    const wrap = $('div', { class: `cf-${key}-${c.k}`, title: c.title ?? '' });
                    if (!others.length) return wrap;
                    wrap.append($('span', { class: 'muted' }, 'Known to: '));
                    const cur = new Set(Array.isArray(r[c.k]) ? r[c.k] : []);
                    for (const p of others) {
                        const cb = $('input', { type: 'checkbox', class: 'cf-secret-knower', 'data-who': p.id });
                        cb.checked = cur.has(p.id);
                        cb.addEventListener('change', () => { if (cb.checked) cur.add(p.id); else cur.delete(p.id); r[c.k] = [...cur].sort(); check(); });
                        wrap.append($('label', { class: 'cf-check' }, cb, ` ${p.name || p.id}`));
                    }
                    return wrap;
                }
                const i = $('input', { type: 'text', class: `pf-input cf-${key}-${c.k}`, ...(c.list ? { list: c.list } : {}), placeholder: c.ph ?? '', title: c.title ?? c.ph ?? '' }); i.value = r[c.k] ?? ''; i.addEventListener('input', () => { c.onEdit?.(r, i.value); r[c.k] = i.value; check(); }); return i;
            };
            // One line per entry: the ✕ leads, then any checkbox (core), then the text boxes; the errors drop under the line.
            const draw = () => box.replaceChildren(...(f[key] ?? []).map((r, i) => $('div', { class: `cf-item cf-listrow cf-${key}row`, 'data-i': i },
                $('button', { type: 'button', class: 'pf-x cf-rowx', title: 'Remove', onclick: () => { f[key].splice(i, 1); draw(); check(); } }, '✕'),
                ...cols.filter(c => c.kind === 'check').map(c => cell(r, c)), ...cols.filter(c => c.kind !== 'check').map(c => cell(r, c)),
                ...cols.map(c => err(`${key}.${i}.${c.k}`)))),
            $('button', { type: 'button', class: `crumb cf-add${key}`, onclick: () => { (f[key] ??= []).push(structuredClone(blank)); draw(); check(); } }, addLabel));
            draw();
            return box;
        };

        let gistFromDirty = (f.gistFrom ?? []).length > 0;
        let gistFromDraw = () => {};
        const featuresObj = () => Object.fromEntries((f.features ?? []).filter(r => r.key && r.text).map(r => [String(r.key).trim(), r.text]));
        /** The rest of the appearance as the form has it, for the suggester: age, build, size, gait and marks. */
        const appearanceNow = () => ({ age: f.age, build: f.build, build_detail: f.build_detail, size: f.size, gait: f.gait, marks: (f.marks ?? []).map(m => ({ text: m.text })), notes: f.body });
        // A renamed feature key moves its Written-from entry with it (the last non-empty key a row had is the one that is renamed).
        const lastKey = new WeakMap();
        const renameFeatureKey = (row, next) => {
            const was = lastKey.has(row) ? lastKey.get(row) : String(row.key ?? '').trim();
            const now = String(next ?? '').trim();
            if (!now) { lastKey.set(row, was); return; }
            if (was && was !== now && (f.gistFrom ?? []).includes(was)) f.gistFrom = renameGistKey(f.gistFrom, was, now);
            lastKey.set(row, now);
        };
        const gistFromRow = () => {
            const box = $('div', { class: 'cf-gistfrom' });
            gistFromDraw = () => {
                const keys = [...new Set([...(f.features ?? []).map(r => String(r.key || '').trim()).filter(k => k && !GIST_FIELDS.includes(k))])];
                if (!gistFromDirty) f.gistFrom = suggestGistFrom(f.looks, featuresObj(), appearanceNow());
                const selected = new Set((f.gistFrom ?? []).map(String));
                const all = [...keys, ...GIST_FIELDS];
                box.replaceChildren($('div', { class: 'muted' }, 'What the Looks line is written from: feature keys, and age, build, size, gait, marks and notes. Suggested from overlapping words (notes is always on); you can change it. A lasting change to one of these marks the gist stale.'),
                    ...all.map(k => {
                        const cb = $('input', { type: 'checkbox', 'data-key': k, class: `cf-gistfrom-cb cf-gistfrom-${k}` });
                        cb.checked = selected.has(k);
                        cb.addEventListener('change', () => {
                            gistFromDirty = true;
                            f.gistFrom = [...box.querySelectorAll('.cf-gistfrom-cb')].filter(x => x.checked).map(x => x.getAttribute('data-key'));
                            check();
                        });
                        return $('label', { class: 'cf-check cf-gistfrom-key' }, cb, ` ${k}`);
                    }));
            };
            gistFromDraw();
            return $('div', { class: 'cf-row', 'data-field': 'gistFrom' }, $('label', { class: 'pf-label' }, 'Written from'), box);
        };
        const splitFeaturesRow = () => {
            const preview = $('div', { class: 'cf-split-preview' });
            const btn = $('button', { type: 'button', class: 'crumb cf-splitbtn', title: 'One model call that turns prose notes into feature keys. Nothing is written until you Approve.' }, 'Split into features');
            btn.addEventListener('click', async () => {
                if (btn.disabled) return;
                btn.disabled = true; btn.textContent = 'Splitting…';
                try {
                    const res = await io.splitFeatures?.({ name: f.name, notes: f.body, features: featuresObj() });
                    if (!res?.ok) { preview.replaceChildren($('div', { class: 'muted' }, res?.error || 'Open a chat in SillyTavern to split notes with the model.')); return; }
                    const proposed = { ...(res.features ?? {}) };
                    let remainder = res.notes ?? '';
                    const render = (editing = false) => {
                        const body = editing
                            ? $('textarea', { class: 'pf-input cf-split-edit', rows: '6' }, Object.entries(proposed).map(([k, v]) => `${k}: ${v}`).join('\n') + (remainder ? `\nnotes: ${remainder}` : ''))
                            : $('pre', { class: 'cf-split-text' }, Object.entries(proposed).map(([k, v]) => `${k}: ${v}`).join('\n') + (remainder ? `\n\nRemaining notes:\n${remainder}` : ''));
                        const apply = () => {
                            if (editing) {
                                const text = preview.querySelector('textarea')?.value ?? '';
                                Object.keys(proposed).forEach(k => delete proposed[k]);
                                remainder = '';
                                for (const line of text.split('\n')) {
                                    const m = /^([^:]+):\s*(.*)$/.exec(line);
                                    if (!m) continue;
                                    const k = m[1].trim(), v = m[2].trim();
                                    if (!k) continue;
                                    if (k === 'notes') remainder = v;
                                    else proposed[k] = v;
                                }
                            }
                            for (const [k, v] of Object.entries(proposed)) {
                                const row = (f.features ??= []).find(r => r.key === k);
                                if (row) row.text = v; else f.features.push({ key: k, text: v });
                            }
                            if (remainder !== undefined && remainder !== null) f.body = remainder;
                            preview.replaceChildren();
                            gistFromDirty = false;
                            ed.el = buildForm(ed); drawDetail();
                        };
                        preview.replaceChildren(...kept(
                            $('div', { class: 'muted' }, 'Proposed feature keys (nothing is written until you approve):'), body,
                            $('button', { type: 'button', class: 'crumb cf-split-approve', onclick: apply }, 'Approve'),
                            editing ? null : $('button', { type: 'button', class: 'crumb cf-split-adjust', onclick: () => render(true) }, 'Adjust'),
                            $('button', { type: 'button', class: 'crumb cf-split-discard', onclick: () => preview.replaceChildren() }, 'Discard')));
                    };
                    render(false);
                } finally { btn.disabled = false; btn.textContent = 'Split into features'; }
            });
            return $('div', { class: 'cf-row cf-split', 'data-field': 'split' }, $('label', { class: 'pf-label' }, 'Split'), $('div', {}, $('div', { class: 'muted' }, 'Turn prose notes into feature keys. The model suggests; Approve writes them into this form, not the file, until you save.'), btn, preview));
        };
        // ---- M3a: worn items as structured rows (garment from the world's catalog, colour, material, layer, toggles, bare zones,
        // overrides), grouped by layer with the top item first; ▲▼ or a drag inside a layer writes `above`. Clothes are on or off.
        const wctx = () => ({ catalog: data?.catalog ?? null, anatomy: data?.anatomy ?? null, kind: s(f.kind) || 'human' });
        const formAppearance = () => recordFromForm({ ...f, schedule: [] }).appearance ?? {};
        let outfitDraw = () => {};
        let wornNoteEls = new Map();
        const wornBox = $('div', { class: 'cf-rows cf-worn' });
        const listId = `cf-dl-${Math.random().toString(36).slice(2, 8)}`;
        const colorList = $('datalist', { id: `${listId}-color`, class: 'cf-colorlist' });
        const materialList = $('datalist', { id: `${listId}-material`, class: 'cf-materiallist' });
        let dragFrom = null;
        // a garment saved or deleted in Tools > Garment wizard: the open rows pick from the fresh catalog (castPanel refresh)
        ed.catalogChanged = () => { if (shows('outfit')) { drawWorn(); check(); } };
        function drawWorn() {
            const ctx = wctx(), cat = ctx.catalog;
            colorList.replaceChildren(...colorWords(cat).map(w => $('option', { value: w })));
            materialList.replaceChildren(...materialWords(cat).map(w => $('option', { value: w })));
            const rows = (f.worn ??= []);
            const layout = rowLayout(rows, ctx);
            const groups = layerGroups(rows, ctx);
            wornNoteEls = new Map();
            const again = () => { drawWorn(); check(); };
            const rowEl = (i, group) => {
                const r = rows[i];
                const kind = rowKind(r, cat);
                const g = garmentOf(r, cat);
                const pos = group.layer ? group.rows.indexOf(i) : -1;
                // the garment picker: a search box filtering the world's garments, and the list itself
                const gq = $('input', { type: 'search', class: 'pf-input cf-worn-gsearch', placeholder: 'Find a garment…', title: 'Search the garments in this world\'s catalog packs by name or alias' });
                const gsel = $('select', { class: 'pf-input cf-worn-garment', title: 'The garment, from this world\'s catalog packs' });
                const fillGarments = () => {
                    const found = searchGarments(cat, gq.value);
                    const cur = s(r.garment);
                    const opts = [$('option', { value: '' }, kind === 'text' && s(r.text) ? '(plain text item)' : '(pick a garment)')];
                    if (kind === 'unknown') opts.push($('option', { value: cur }, `${cur} (not in this world's catalog)`));
                    if (g && !found.some(o => o.id === cur)) opts.push($('option', { value: cur }, `${s(g.name) || cur}`));
                    for (const o of found) opts.push($('option', { value: o.id }, o.aliases.length ? `${o.name} (${o.aliases.slice(0, 2).join(', ')})` : o.name));
                    gsel.replaceChildren(...opts);
                    gsel.value = kind === 'catalog' || kind === 'unknown' ? cur : '';
                };
                fillGarments();
                gq.addEventListener('input', fillGarments);
                gsel.addEventListener('change', () => { if (gsel.value && cat?.garments?.[gsel.value]) { setRowGarment(r, gsel.value, cat, ctx.anatomy, ctx.kind); again(); } });
                const textIn = (k, ph, extra = {}) => { const i2 = $('input', { type: 'text', class: `pf-input cf-worn-${k}`, placeholder: ph, ...extra }); i2.value = r[k] ?? ''; i2.addEventListener('input', () => { r[k] = i2.value; check(); }); return i2; };
                const garmentCell = $('div', { class: 'cf-worn-gcell' }, gq, gsel,
                    kind === 'text' && s(r.text) ? $('span', { class: 'muted cf-worn-textonly' }, `“${s(r.text)}” (pick the garment it is)`) : null,
                    kind === 'inline' ? $('span', { class: 'muted cf-worn-inline' }, `made for this person: ${s(r.text) || s(r.rest?.id) || 'inline garment'}`) : null);
                // layer: fixed for armour (occupies) and one-layer garments, else a select limited to the garment's `layers`
                const lc = layerChoice(r, cat);
                const it = layout.items[i];
                let layerCell = null;
                if (lc.fixed?.length) layerCell = $('span', { class: 'cf-worn-layerfixed muted', title: lc.fixed.length > 1 ? 'This garment holds all of these layers at once' : 'This garment takes only this layer' }, `${lc.fixed.length > 1 ? 'Layers' : 'Layer'}: ${lc.fixed.map(l => LAYER_LABEL[l]).join(' + ')}`);
                else if (lc.options.length) {
                    const ls = $('select', { class: 'pf-input cf-worn-layer', title: 'Which of the layers this garment allows it is worn on' },
                        $('option', { value: '' }, `Auto (${LAYER_LABEL[it?.layers?.[0]] ?? '—'})`), ...lc.options.map(l => $('option', { value: l }, LAYER_LABEL[l])));
                    ls.value = lc.value;
                    ls.addEventListener('change', () => { setRowLayer(r, ls.value, cat); again(); });
                    layerCell = ls;
                }
                const toggles = g && g.toggles && typeof g.toggles === 'object' ? Object.keys(g.toggles) : [];
                const toggleCells = toggles.map(t => {
                    const cb = $('input', { type: 'checkbox', class: 'cf-worn-toggle', 'data-toggle': t });
                    cb.checked = (r.rest?.toggled ?? []).includes(t);
                    cb.addEventListener('change', () => { setRowToggle(r, t, cb.checked, cat); again(); });
                    return $('label', { class: 'cf-check cf-worn-togglelabel' }, cb, ` ${t.replace(/_/g, ' ')} up`);
                });
                // bare: zones this wearing leaves uncovered, picked on the paper doll from the zones the garment covers
                let bareCell = null;
                const coverable = coverableZones(r, cat, ctx.anatomy, ctx.kind);
                if (coverable.length) {
                    const an = anatomyFor(ctx.anatomy, ctx.kind);
                    const btn = $('button', { type: 'button', class: 'crumb cf-worn-bare', title: 'Zones this wearing leaves uncovered (rolled sleeves, an open collar). Only zones the garment covers can be picked.' });
                    const holder = $('div', { class: 'cf-worn-baredoll' });
                    holder.hidden = true;
                    const label = () => { btn.textContent = `Bare: ${describeZones(an, r.rest?.bare ?? [], 'none')} ▾`; };
                    btn.addEventListener('click', () => {
                        if (!an) return;
                        if (holder.hidden) {
                            const doll = paperDoll(doc, { anatomy: an, value: r.rest?.bare ?? [], only: coverable, empty: 'None', onChange: zs => { setRowBare(r, zs, cat, ctx.anatomy, ctx.kind); label(); check(); } });
                            holder.replaceChildren(doll.el); holder.hidden = false;
                        } else { holder.hidden = true; holder.replaceChildren(); }
                    });
                    label();
                    bareCell = $('div', { class: 'cf-worn-barecell' }, btn, holder);
                }
                // overrides, tucked away: transparency, tightness, where, the id
                const ov = (k, opts, blank) => {
                    const e = $('select', { class: `pf-input cf-worn-${k}` }, $('option', { value: '' }, blank), ...opts.map(o => $('option', { value: o }, o.replace(/_/g, '-'))));
                    e.value = s(r.rest?.[k]);
                    e.addEventListener('change', () => { setRest(r, k, e.value); again(); });
                    return $('label', { class: 'cf-worn-ov' }, `${k[0].toUpperCase()}${k.slice(1)} `, e);
                };
                const more = kind === 'catalog' || kind === 'inline' ? $('details', { class: 'cf-worn-more' }, $('summary', {}, 'More'),
                    ov('transparency', TRANSPARENCY, '(from the material)'), ov('tightness', TIGHTNESS, '(from the garment)'),
                    $('label', { class: 'cf-worn-ov' }, 'Where ', textIn('where', 'at her waist')),
                    s(r.rest?.id) ? $('span', { class: 'muted cf-worn-id' }, ` id: ${r.rest.id}`) : null) : null;
                const up = $('button', { type: 'button', class: 'pf-x cf-worn-up', title: 'Put it over the item above it in this layer' }, '▲');
                const down = $('button', { type: 'button', class: 'pf-x cf-worn-down', title: 'Put the item under it on top' }, '▼');
                up.disabled = !(pos > 0); down.disabled = !(pos >= 0 && pos < group.rows.length - 1);
                up.addEventListener('click', () => { if (moveInLayer(rows, i, -1, wctx())) again(); });
                down.addEventListener('click', () => { if (moveInLayer(rows, i, 1, wctx())) again(); });
                const x = $('button', { type: 'button', class: 'pf-x cf-worn-x', title: 'Remove', onclick: () => {
                    const gone = s(rows[i]?.rest?.id);
                    rows.splice(i, 1);
                    if (gone) for (const o of rows) if (s(o.rest?.above) === gone) setRest(o, 'above', '');
                    again();
                } }, '✕');
                const warn = $('div', { class: 'cf-worn-warn muted' });
                wornNoteEls.set(i, warn);
                // only the grip drags (the row's text boxes stay selectable); any row of the same layer takes the drop
                const grip = group.layer ? $('span', { class: 'cf-worn-grip', draggable: 'true', title: 'Drag onto another item in this layer to choose which sits on top' }, '⠿') : null;
                const el = $('div', { class: 'cf-item cf-wornrow', 'data-i': i, 'data-layer': group.layer || '' },
                    $('div', { class: 'cf-worn-line' }, x, grip,
                        garmentCell, textIn('color', 'color', { list: colorList.id }), textIn('material', 'material', { list: materialList.id }), up, down),
                    $('div', { class: 'cf-worn-line' }, layerCell, ...toggleCells, bareCell, textIn('note', 'note (sleeves rolled to the elbow)'), more),
                    warn, err(`worn.${i}.garment`));
                if (group.layer) {
                    grip.addEventListener('dragstart', ev => { dragFrom = i; try { ev.dataTransfer?.setData('text/plain', String(i)); ev.dataTransfer.effectAllowed = 'move'; } catch { /* fine */ } });
                    grip.addEventListener('dragend', () => { dragFrom = null; });
                    // dragenter must be cancelled too, or a quick drop right after the pointer enters a text box in the row is refused
                    const takes = ev => { if (dragFrom !== null && dragFrom !== i && rows[dragFrom] && group.rows.includes(dragFrom)) ev.preventDefault?.(); };
                    el.addEventListener('dragenter', takes); el.addEventListener('dragover', takes);
                    el.addEventListener('drop', ev => { ev.preventDefault?.(); const from = dragFrom; dragFrom = null; if (from !== null && dropOn(rows, from, i, wctx())) again(); });
                }
                return el;
            };
            wornBox.replaceChildren(...kept(colorList, materialList,
                ...groups.flatMap(gr => [$('div', { class: 'cf-worn-layerhead muted', 'data-layer': gr.layer }, gr.layer ? `${gr.label}${gr.also.length ? ` (also ${gr.also.map(l => LAYER_LABEL[l].toLowerCase()).join(', ')})` : ''}` : gr.label), ...gr.rows.map(i => rowEl(i, gr))]),
                !cat ? $('div', { class: 'muted' }, 'The garment catalog did not load; reload the cast.') : null,
                $('button', { type: 'button', class: 'crumb cf-addworn', onclick: () => { rows.push({ garment: '', text: '', color: '', material: '', note: '', where: '', rest: {} }); again(); } }, 'Add worn item')));
        }
        /** The paper doll's stack view: each zone painted covered / shows through / bare / clash; a click lists what is stacked there. */
        const outfitViewRow = () => {
            const box = $('div', { class: 'cf-outfitview' });
            box.hidden = true;
            const readout = $('div', { class: 'cf-zonestack' });
            let doll = null, pic = null;
            const open = $('button', { type: 'button', class: 'crumb cf-outfitview-btn', title: 'Show the paper doll with what the worn items cover' }, 'Show on the paper doll ▾');
            open.addEventListener('click', () => {
                box.hidden = !box.hidden;
                open.textContent = box.hidden ? 'Show on the paper doll ▾' : 'Hide the paper doll ▴';
                if (box.hidden) { doll = null; box.replaceChildren(); } else outfitDraw();
            });
            const paintReadout = () => {
                const z = doll?.selected();
                if (!z || !pic) { readout.replaceChildren($('div', { class: 'muted' }, 'Click a zone to see its stack, skin to drape, and which marks show.')); return; }
                const st = pic.stack(z);
                const SKIN = { full: 'skin shows', hint: 'skin shows through, as a hint', none: 'skin hidden' };
                readout.replaceChildren(
                    $('b', { class: 'cf-stackzone', 'data-zone': z }, st.label), ' ', $('span', { class: 'muted cf-stackstate', 'data-state': st.state }, `(${SKIN[st.skin] ?? st.skin})`),
                    st.items.length ? $('ol', { class: 'cf-stackitems', title: 'Skin first, drape last' }, ...st.items.map(e => $('li', { class: 'cf-stackitem', 'data-row': e.row, 'data-layer': e.layer, 'data-mode': e.mode }, stackLine(e))))
                        : $('div', { class: 'muted cf-stacknone' }, 'Nothing worn here.'),
                    ...st.bared.map(b => $('div', { class: 'cf-stackbare', 'data-row': b.row }, `Left bare by the ${b.name}`)),
                    ...st.marks.map(m => $('div', { class: 'cf-stackmark', 'data-shows': m.shows, 'data-id': m.id }, `Mark: ${m.text} — ${m.shows}`)),
                    ...st.features.map(x => $('div', { class: 'cf-stackfeature', 'data-shows': x.shows }, `Feature: ${x.key} — ${x.shows}`)),
                    ...st.clashes.map(c => $('div', { class: 'cf-stackclash cf-warn' }, c.strict ? `⚠ ${c.a} and ${c.b} share the ${c.layer} layer here, and one allows nothing else (strict)` : `⚠ ${c.a} and ${c.b} both take the ${c.layer} layer here; the one covering more goes on top`)));
            };
            outfitDraw = () => {
                const ctx = wctx();
                const notes = rowNotes(f.worn ?? [], ctx);
                for (const [i, el] of wornNoteEls) el.textContent = (notes[i] ?? []).map(t => `⚠ ${t}`).join(' ');
                if (box.hidden) return;
                const an = ctx.anatomy ? anatomyFor(ctx.anatomy, ctx.kind) : null;
                if (!an) { box.replaceChildren($('div', { class: 'muted' }, 'The body-zone list did not load; reload the cast.')); return; }
                pic = outfitPicture(f.worn ?? [], { ...ctx, appearance: formAppearance() });
                if (!doll) {
                    doll = paperDoll(doc, { anatomy: an, inspect: { stateOf: z => pic?.states[z] ?? '', titleOf: z => pic?.title(z) ?? '', onPick: () => paintReadout() } });
                    box.replaceChildren(doll.el, readout);
                }
                doll.refresh();
                paintReadout();
            };
            return $('div', { class: 'cf-row', 'data-field': 'outfitview' }, $('label', { class: 'pf-label' }, 'On the body'),
                $('div', {}, $('div', { class: 'muted' }, 'What the worn items cover, computed the same way as for the narrator. Covered zones hide marks; a zone that shows through gives only a hint.'), open, box));
        };
        // M3b slice 3: Roll outfit (cast file forms). POST /catalog/roll fills the worn rows; nothing is saved until Save. The
        // first roll is this person's own seed (world + id), each click after it a reroll; the tags box adds context tags.
        let rolls = 0;
        const rollRow = () => {
            const tagsIn = $('input', { type: 'text', class: 'pf-input cf-roll-tags', placeholder: 'tags (optional): class:noble climate:cold', title: "Context tags for the roll, added to the world's outfit_tags" });
            const msg = $('div', { class: 'muted cf-roll-msg' });
            const btn = $('button', { type: 'button', class: 'crumb cf-roll', title: "Roll a whole outfit from this world's catalog and style preset into the worn items below. Nothing is saved until you save the form." }, 'Roll outfit');
            btn.addEventListener('click', async () => {
                btn.disabled = true;
                msg.textContent = 'Rolling…';
                try {
                    const res = await io.roll(rollBody({ npc: s(f.id) || ed.personId || s(f.name), rerolls: rolls, kind: s(f.kind), tags: tagsIn.value }));
                    msg.textContent = rollLine(res);
                    if (Array.isArray(res?.worn) && res.worn.length) {
                        rolls++;
                        btn.textContent = 'Roll again';
                        f.worn = rolledRows(res.worn);
                        drawWorn(); check(); outfitDraw();
                    }
                } catch (e) { msg.textContent = rollError(e); } finally { btn.disabled = false; }
            });
            return $('div', { class: 'cf-row cf-rollrow', 'data-field': 'roll' }, $('label', { class: 'pf-label' }, 'Roll'), $('div', { class: 'cf-roll-box' }, $('div', { class: 'cf-roll-line' }, btn, tagsIn), msg));
        };
        const labelled = (key, label, box) => $('div', { class: 'cf-row', 'data-field': key }, $('label', { class: 'pf-label' }, label, badge(key)), box);
        // The outfit part: worn items (rows, paper doll), carried items and the outfit note. Inside Engaged detail in a whole form; its own form under Edit outfit.
        const outfitRows = () => { drawWorn(); return [
                !chatMode && io.roll ? rollRow() : null,
                labelled('worn', 'Worn', $('div', {}, $('div', { class: 'muted' }, 'Top layer first. ▲▼ or drag inside a layer to choose which item sits on top. Clothes are on or off.'), wornBox, warnEl('worn.warn'))),
                outfitViewRow(),
                labelled('carried', 'Carried', rowList('carried', [{ k: 'text', ph: 'a ring of iron keys' }, { k: 'where', ph: 'hanging from her belt' }], { garment: '', text: '', color: '', material: '', note: '', where: '', rest: {} }, 'Add carried item')),
                fieldRow('outfit', 'Outfit note', text('outfit', { area: true, ph: 'What they usually wear and carry, in a sentence' })),
            ].filter(Boolean); };
        if (shows('profile')) form.append(section('identity', 'Identity', 'Always fed while they are here: the name the player knows them by, pronouns, kind (when not human), role and who they are.'),
            fieldRow('name', 'Name', text('name')), fieldRow('id', 'Id', idIn, 'The cast file name. Lowercase, like old-tam.'),
            fieldRow('unknownAs', 'Known as (before the name)', text('unknownAs', { ph: 'the landlady' }), 'What the player calls them until they learn the name. Empty: the name is used from the start.'),
            fieldRow('playable', 'Playable', playableBox(), 'Listed first in the chat\'s Play-as picker. Any cast character can be picked.'),

            fieldRow('aliases', 'Other names', text('aliases', { ph: 'Hessy, Mistress Hesk' }), 'Nicknames or short forms, comma separated. Hidden from the narrator like the name until it is learned.'),
            fieldRow('pronouns', 'Pronouns', text('pronouns', { ph: 'she' })), fieldRow('kind', 'Kind', text('kind', { ph: 'human' }), 'Fed only when not human.'),
            fieldRow('status', 'Status', sel('status', NPC_STATUSES), 'alive (default), dead, or missing. Dead and missing people are never scheduled as present.'),
            fieldRow('statusReason', 'Status note', text('statusReason', { ph: 'killed in the ambush / vanished from town' }), 'Optional short reason shown when dead or missing.'),
            fieldRow('role', 'Role', text('role', { ph: 'landlady of the Drowned Rat' }), 'Their job or place in the world; the "who is this" line uses it.'),
            fieldRow('gist', 'Who (required)', text('gist', { ph: 'stern, watchful, sharp-tongued' }), 'A few words on who they are.'),
            section('looks', 'Looks', 'Fed while they are here and can be seen.'), effBox,
            $('p', { class: 'muted' }, chatMode
                ? 'These fields start from the base (the file plus lasting changes). The narrator text above is not copied into a fact unless you change a field.'
                : 'These fields are what will be written. They start from the base plus lasting chat changes, not from a temporary transformation.'),
            fieldRow('looks', 'Looks', text('looks', { ph: 'big woman with copper braids, in plain work clothes' }), 'A short first impression.'),
            section('engaged', 'Engaged detail', 'Fed when the player looks at or deals with them: features, notes, what they wear, manner, speech and what they say. Age, size, height, build, gait and marks are saved; size, height, build and gait read through clothes as the silhouette.'),
            fieldRow('age', 'Age', text('age', { ph: 'late forties' })), fieldRow('size', 'Size', sel('size', SIZES, '(not set)')),
            fieldRow('height', 'Height', text('height', { ph: `5'11"` }), 'Feet and inches, or whole inches.'), fieldRow('build', 'Build', sel('build', BUILDS, '(not set)')),
            fieldRow('build_detail', 'Build detail', text('build_detail', { ph: 'broad through the shoulders' })), fieldRow('gait', 'Gait', text('gait', { ph: 'a heavy, unhurried walk' })),
            fieldRow('disguise', 'Disguise', text('disguise', { ph: 'a palace guard' }), 'Set, this is the figure label shown instead of the name.'),
            labelled('features', 'Features', $('div', {}, rowList('features', [{ k: 'key', ph: 'hair', onEdit: renameFeatureKey }, { k: 'text', ph: 'two thick copper braids' }], { key: '', text: '' }, 'Add feature'), warnEl('features.warn'))),
            gistFromRow(),
            labelled('marks', 'Marks', rowList('marks', [{ k: 'at', kind: 'zones', label: 'Where', empty: 'anywhere', title: 'Pick where on the body on the paper doll (left and right are separate zones)' }, { k: 'text', ph: 'a thin white scar' }], { id: '', at: [], text: '' }, 'Add mark')),
            fieldRow('body', 'Notes', text('body', { area: true, ph: 'Anything physical no other field covers: a missing arm, a hunched back, a burn' })),
            splitFeaturesRow(),
            ...(part === 'all' ? outfitRows() : []),
            fieldRow('manner', 'Manner', text('manner', { area: true })), fieldRow('speech', 'Speech', text('speech')), fieldRow('says', 'Says', text('says', { ph: '"Two coppers."' })),
            section('background', 'Background', 'Wants and current agenda are fed when engaged (agenda also feeds at T1 for disguised people). Memories from before the game are fed like memories when the player deals with them.'),
            fieldRow('wants', 'Wants', text('wants')),
            fieldRow('agenda', 'Current agenda', text('agenda', { ph: 'what they are actively trying to do right now' }), 'Short-term scene goal; fed at T2 and for disguised people as the likely why.'),
            labelled('conditions', 'Conditions', $('div', {}, rowList('conditions', [{ k: 'text', ph: 'unconscious, asleep, deafened, bound, injured…' }, { k: 'cantHear', kind: 'check', label: "can't hear", title: 'Blocks hearing spoken names even if the wording is unusual' }, { k: 'lasts', ph: 'min (opt)' }], { id: '', text: '', cantHear: false, lasts: '' }, 'Add condition'), warnEl('conditions.warn'))),
            ...(chatMode ? [] : [fieldRow('memory', 'Before the game (one memory per line)', lines('memory'))]));
        if (part === 'outfit') form.append(section('outfit', 'Outfit', 'Fed when the player looks at or deals with them: what they wear and carry.'), ...outfitRows());
        const knowsSel = $('select', { class: 'pf-input cf-knows' }, ...Object.entries(REL_SHOWN).map(([v, t]) => $('option', { value: v }, t)));
        knowsSel.value = f.knows || 'unmet'; knowsSel.addEventListener('change', () => { f.knows = knowsSel.value; check(); });
        const selfKnowsSel = $('select', { class: 'pf-input cf-self-knows' }, ...Object.entries(REL_SHOWN).map(([v, t]) => $('option', { value: v }, t)));
        selfKnowsSel.value = f.selfKnows || 'unmet'; selfKnowsSel.addEventListener('change', () => { f.selfKnows = selfKnowsSel.value; check(); });
        // P2a R1 (Ast): file-edit mode can set this person's starting knows toward V (relations[V].knows).
        const playerKnowsSel = $('select', { class: 'pf-input cf-player-knows' }, ...['', 'unmet', 'met', 'named'].map(v => $('option', { value: v }, v || '(knows)')));
        playerKnowsSel.value = ['unmet', 'met', 'named'].includes(f.playerKnows) ? f.playerKnows : ''; playerKnowsSel.addEventListener('change', () => { f.playerKnows = playerKnowsSel.value; check(); });
        const castList = () => $('datalist', { id: 'cf-cast-people' }, ...rows.filter(x => x.id).map(x => $('option', { value: x.id }, x.name)));
        const dsel = $('select', { class: 'pf-input' }, $('option', { value: '' }, 'unknown'), ...DISPOSITIONS.map(d => $('option', { value: d }, d)));
        dsel.value = f.disposition; dsel.addEventListener('change', () => { f.disposition = dsel.value; check(); });
        const includeBox = ed.mode === 'update' ? (() => {
            const cb = $('input', { type: 'checkbox', class: 'cf-includeplay' }); cb.checked = !!ed.includePlay;
            cb.addEventListener('change', () => {
                // Off by default: this chat's memories and attitudes stay in the chat. On: they are written to the file too.
                ed.includePlay = cb.checked;
                const sd = editSeed(current()?.play, current()?.rec ?? null, { includePlay: cb.checked });
                f.memory = sd.memory; f.disposition = sd.disposition; f.reason = sd.reason;
                for (const r of sd.relations) { const row = f.relations.find(x => x.who === r.who); if (row) { row.attitude = r.attitude; row.reason = r.reason; } else f.relations.push(r); }
                if (!cb.checked) for (const row of f.relations) { const was = sd.relations.find(x => x.who === row.who); if (!was) { row.attitude = ''; row.reason = ''; } }
                ed.el = buildForm(ed); drawDetail();
            });
            return $('label', { class: 'cf-check cf-include', title: "Write this chat's memories and attitudes into the cast file too" }, cb, ' Include this playthrough (memories and attitudes)');
        })() : null;
        // Include active effects (off by default): the temporary changes in force now are written as their own list, never into the base.
        const effectsBox = ed.mode === 'update' ? (() => {
            const cb = $('input', { type: 'checkbox', class: 'cf-includeeffects' }); cb.checked = !!ed.includeEffects;
            const n = (current()?.play?.effectsNow ?? []).length;
            cb.addEventListener('change', () => {
                ed.includeEffects = cb.checked;
                const sd = editSeed(current()?.play, current()?.rec ?? null, { includePlay: !!ed.includePlay, includeEffects: cb.checked });
                f.extra = { ...(f.extra ?? {}) };
                if (cb.checked && sd.extra?.activeEffects) f.extra.activeEffects = sd.extra.activeEffects; else delete f.extra.activeEffects;
                ed.el = buildForm(ed); drawDetail();
            });
            return $('label', { class: 'cf-check cf-include', title: 'Write the temporary changes in force now, with the time they have left, as a separate list. The base stays as it is.' }, cb, ` Include active effects (${n ? `${n} temporary change${n === 1 ? '' : 's'} now` : 'none right now'})`);
        })() : null;
        // P1c: the fields toward V are named after V, and hidden with no V (no chat, or no Play-as pick): they are V's row.
        const selfL = selfFieldLabels(chatMode, id => rows.find(r => r.id === id)?.name);
        if (shows('profile')) form.append(...kept(section('relations', 'Relations', (chatMode ? 'This chat as it stands. An attitude you change is stamped as a dramatic change (it lands as chosen); clearing one or a bond cannot be stamped. Setting an attitude marks them as having met.' : selfL ? 'Toward ' + selfL.name + ' is fed while they are here; bonds are fed when they are the focus of a deep question.' : 'Bonds are fed when they are the focus of a deep question.') + (selfL ? '' : ' Pick who you play in a chat to set how they feel toward your character.')),
            ...(selfL ? [fieldRow('disposition', selfL.disposition, dsel), fieldRow('reason', selfL.reason, text('reason')), fieldRow('playerBond', selfL.bond, text('playerBond')), ...(!chatMode ? [fieldRow('playerKnows', 'Knows ' + selfL.name, playerKnowsSel)] : [])] : []),
            labelled('relations', 'Others', $('div', {}, rowList('relations', [{ k: 'who', ph: 'who (a cast id, or a name)', list: 'cf-cast-people', title: 'A cast id is named only as the player knows them. A plain name is fed as written.' }, { k: 'attitude', kind: 'select', options: ['', ...DISPOSITIONS], blank: '(attitude)' }, { k: 'reason', ph: 'because' }, { k: 'bond', ph: 'bond (late husband…)' }, { k: 'knows', kind: 'select', options: ['', 'unmet', 'met', 'named'], blank: '(knows)' }, ...(chatMode ? [{ k: 'sees', kind: 'check', label: 'sees through', title: 'Sees through this person\'s disguise or concealment in this chat.' }] : [])], { who: '', attitude: '', reason: '', bond: '', knows: '', ...(chatMode ? { sees: false } : {}) }, 'Add relation'), warnEl('relations.warn'), castList())), ...(chatMode ? [fieldRow('knows', 'Knows you', knowsSel), ...(selfL && f.id !== selfOf() ? [fieldRow('selfKnows', `${selfL.name} knows them`, selfKnowsSel), fieldRow('seesSelf', `Sees through ${selfL.name}`, (() => { const cb = $('input', { type: 'checkbox', class: 'cf-sees-self' }); cb.checked = !!f.seesSelf; cb.addEventListener('change', () => { f.seesSelf = cb.checked; check(); }); return $('label', { class: 'cf-check' }, cb, ' sees through disguise'); })()), fieldRow('selfSees', `${selfL.name} sees through them`, (() => { const cb = $('input', { type: 'checkbox', class: 'cf-self-sees' }); cb.checked = !!f.selfSees; cb.addEventListener('change', () => { f.selfSees = cb.checked; check(); }); return $('label', { class: 'cf-check' }, cb, ' sees through disguise'); })())] : [])] : []),
            section('secrets', 'Secrets', chatMode ? 'The cover is fed while they are engaged; the truth only when they are the focus of a deep question. Known to: which characters have learned this secret in this chat (noted in Who knows what). The story can only reveal a secret; unticking someone here is the way back.' : 'The cover (what they say instead) is fed while they are engaged; the truth only when they are the focus of a deep question.'),
            labelled('secrets', 'Secrets', $('div', {}, rowList('secrets', [{ k: 'text', ph: 'the truth' }, { k: 'cover', ph: 'what they say instead' }, ...(chatMode ? [{ k: 'knownBy', kind: 'knownBy', title: 'Characters who know this secret in this chat (npc_reveal stamps)' }] : [])], { id: '', text: '', cover: '', ...(chatMode ? { knownBy: [] } : {}) }, 'Add secret'), warnEl('secrets.warn'))),
            section('facts', 'Facts', 'Core facts are fed whenever they are engaged. The rest are fed when they are the focus, when a lore request names them ([lore] Hesk), or when the exchange names someone a fact names.'),
            labelled('facts', 'Facts', $('div', {}, rowList('facts', [{ k: 'text', ph: 'a fact with no end date' }, { k: 'core', kind: 'check', label: 'core', title: CORE_HELP }], { text: '', core: false }, 'Add fact'), warnEl('facts.warn'))),
            includeBox, effectsBox)); // includeBox and effectsBox are null outside Update
        const schedBox = $('div', { class: 'cf-schedule' });
        // The resolver knows the world files (data) and this chat's changes (outline); rebuilt whenever either is reloaded.
        let rcMade = null, rcFn = null;
        const rctx = { get resolve() { if (!rcFn || rcMade.d !== data || rcMade.o !== outline) { rcFn = placeResolver(data, outline); rcMade = { d: data, o: outline }; } return rcFn; }, nameOf: id => rows.find(r => r.id === id)?.name };
        const kindSel = (e, i) => {
            const k = $('select', { class: 'pf-input cf-kind', title: 'Is at: one place for the hours. Might be at: places with odds.' }, $('option', { value: 'at' }, 'Is at'), $('option', { value: 'might' }, 'Might be at'));
            k.value = e.kind === 'might' ? 'might' : 'at';
            k.addEventListener('change', () => { f.schedule[i] = toggleRowKind(e, k.value, rctx.resolve); drawSched(); check(); });
            return k;
        };
        const capped = (text, ctl, cls = '') => $('label', { class: `cf-capped ${cls}`.trim() }, $('span', { class: 'cf-cap' }, text), ctl);
        const tm = (e, k) => {
            const might = e.kind === 'might';
            const title = k === 'from'
                ? `Start of the block (24-hour, like 08:00). ${might ? 'Required.' : 'Empty: from the end of the one before.'}`
                : `End of the block (24-hour, like 17:00). ${might ? 'Required.' : 'Empty: until the end of the day.'}`;
            const t = $('input', { type: 'time', class: `pf-input cf-${k}`, title }); t.value = e[k]; t.addEventListener('input', () => { e[k] = t.value; check(); }); t.addEventListener('change', () => { e[k] = t.value; check(); }); return t;
        };
        const impSel = e => {
            const blank = e.kind === 'might' ? '(low)' : '(judge from activity)';
            const imp = $('select', { class: 'pf-input cf-importance', title: IMPORTANCE_HELP }, $('option', { value: '' }, blank), ...IMPORTANCE.map(x => $('option', { value: x }, x)));
            imp.value = e.importance; imp.addEventListener('change', () => { e.importance = imp.value; check(); }); return imp;
        };
        const xBtn = i => $('button', { type: 'button', class: 'pf-x cf-schedx', title: 'Remove this entry', onclick: () => { f.schedule.splice(i, 1); drawSched(); check(); } }, '✕');
        const flagBox = (cls, label, title, on, set) => {
            const c = $('input', { type: 'checkbox', class: cls, title }); c.checked = !!on; c.addEventListener('change', () => { set(c.checked); check(); });
            return $('label', { class: 'cf-wandlabel', title }, c, ` ${label}`);
        };
        /** The one entry layout both kinds share: kind line, the where slot, activity, times and importance, flags (might), errors. */
        const entryShell = (e, i, { mid = null, slot, errKey, flags = null }) => {
            const act = $('input', { type: 'text', class: 'pf-input cf-activity', placeholder: 'What they are doing', title: 'What they are doing during these hours.' });
            act.value = e.activity; act.addEventListener('input', () => { e.activity = act.value; check(); });
            return $('div', { class: `cf-sched${e.kind === 'might' ? ' cf-might' : ''}`, 'data-i': i },
                $('div', { class: 'cf-line1' }, xBtn(i), kindSel(e, i), mid ?? $('span', { class: 'cf-line1gap' })),
                $('div', { class: 'cf-slot' }, ...slot), err(errKey),
                $('div', { class: 'cf-line3' }, act), err(`schedule.${i}.activity`),
                $('div', { class: 'cf-line4' }, capped('From', tm(e, 'from')), capped('To', tm(e, 'to')), capped('Importance', impSel(e))),
                err(`schedule.${i}.from`), err(`schedule.${i}.to`), err(`schedule.${i}.importance`),
                flags ? $('div', { class: 'cf-flags' }, ...flags) : null,
                warnEl(`schedule.${i}.warn`));
        };
        const drawSched = () => {
            schedBox.replaceChildren(...(f.schedule ?? []).map((e, i) => {
                if (e.kind === 'might') {
                    // Shown by name where the name is unique; typed names are matched back to addresses on save.
                    if (!e.shown) { e.options = mightOptionsShown(e.options, rctx.resolve); e.shown = true; }
                    const pl = pickList(doc, { get resolve() { return rctx.resolve; }, get outline() { return outline; }, get elsewhere() { return data?.elsewhere ?? []; }, value: e.options, title: `places for ${e.activity || 'this entry'}`, onChange: v => { e.options = v; check(); } });
                    return entryShell(e, i, {
                        slot: [$('div', { class: 'cf-field' }, $('span', { class: 'cf-cap' }, 'Places and odds'), pl)], errKey: `schedule.${i}.options`,
                        flags: [flagBox('cf-wandering', 'Wandering', 'Moves among the places every 15 to 60 minutes', e.wandering, v => { e.wandering = v; }),
                            flagBox('cf-anywhere', 'Anywhere', 'Area options include private rooms too', e.anywhere, v => { e.anywhere = v; })],
                    });
                }
                // One where slot: the chooser on the map; off the map the chooser is not drawn at all, and the name and near boxes take its place.
                const off = $('input', { type: 'checkbox', class: 'cf-offmap', title: OFFMAP_HELP }); off.checked = !!e.offmap;
                off.addEventListener('change', () => { e.offmap = off.checked; if (off.checked) e.place = ''; drawSched(); check(); });
                let slot;
                if (e.offmap) {
                    const wh = $('input', { type: 'text', class: 'pf-input cf-where', placeholder: 'Off-map place name', title: 'A short name for where they are, like "her own room" or "at the fishing camp". Shown to the narrator.' }); wh.value = e.where; wh.addEventListener('input', () => { e.where = wh.value; check(); });
                    const nr = $('input', { type: 'text', class: 'pf-input cf-near', placeholder: 'Near area', title: 'Where that is: a map place or area id, a place from the world\'s off-map list, or plain words. Free text.' }); nr.value = e.near; nr.addEventListener('input', () => { e.near = nr.value; check(); });
                    slot = [$('div', { class: 'cf-offgrid' }, capped('Off-map place name', wh), capped('Near area', nr))];
                } else {
                    const pk = pickField(doc, { kind: 'room', title: `place for ${e.activity || 'this entry'}`, outline, value: e.place, label: 'nameId', nameOf: a => data?.place_labels?.[a] });
                    pk.addEventListener('change', () => { e.place = pk.value; drawSched(); check(); });
                    slot = [$('div', { class: 'cf-field' }, $('span', { class: 'cf-cap' }, 'Place'), pk)];
                }
                return entryShell(e, i, { mid: $('label', { class: 'cf-offlabel', title: OFFMAP_HELP }, off, ' Off the map'), slot, errKey: `schedule.${i}.place` });
            }), $('button', { type: 'button', class: 'crumb cf-addsched', title: 'Add another schedule entry', onclick: () => { f.schedule.push({ kind: 'at', place: '', offmap: false, activity: '', where: '', near: '', from: '', to: '', importance: '' }); drawSched(); check(); } }, 'Add schedule entry'));
        };
        if (shows('schedule')) drawSched();
        if (shows('schedule')) form.append($('b', {}, 'Schedule'), $('div', { class: 'muted' }, chatMode
            ? 'A change here is stamped on the latest message and applies only in this chat. It is not written to the cast file.'
            : 'Entries are checked in order; one with no times fills the rest of the day. Off the map: no place on the map, an activity, and optionally an off-map place name and the area it is near.'),
            $('details', { class: 'cf-mighthelp' }, $('summary', {}, 'About Might be at'), $('p', { class: 'muted' }, MIGHT_HELP)), schedBox);
        if (chatMode && shows('profile')) form.append($('b', {}, 'Memories'), $('div', { class: 'muted cf-fed' }, 'This chat\'s memories: the last few are fed when the player deals with them, all of them when they are the focus.'), fieldRow('memory', 'Memories (one per line)', lines('memory')));
        const fileName = () => ed.originalFile ?? `${recordFromForm(f).id || 'new'}.json`;
        if (chatMode) { form.querySelector('[data-field="id"]')?.remove(); form.prepend($('p', { class: 'muted cf-modenote' }, `Stamps the latest message of this chat. The cast file is not touched. ${part === 'schedule' ? 'Only the schedule is changed here, and it stays in this chat.' : part === 'outfit' ? 'Only the outfit is changed here.' : 'The schedule and the outfit have their own buttons.'}`)); }
        else form.prepend($('p', { class: 'muted cf-modenote' }, `Writes cast/${fileName()}. A temporary transformation is not copied in. Chats keep their stamps.`));
        const save = $('button', { type: 'button', class: 'crumb cast-save', onclick: () => review() }, chatMode ? 'Save in this chat' : ed.mode === 'update' ? 'Update' : 'Create');
        const cancel = $('button', { type: 'button', class: 'crumb cast-cancel', onclick: () => { drafts.delete(ed.key); if (editing === ed) editing = null; tab = 'resolved'; drawDetail(); } }, 'Cancel');
        const raw = $('pre', { class: 'raw cf-raw' });
        const reviewBox = $('div', { class: 'cast-review' });
        form.append($('div', { class: 'cast-acts' }, save, cancel), reviewBox, ...(chatMode ? [] : [$('details', { class: 'cf-advanced' }, $('summary', {}, 'Advanced: raw JSON'), raw)]));
        function review() {
            if (Object.keys(check()).length) return;
            let lines = [], notes = [];
            if (chatMode) { const c = chatStamps(ed.seed, partForm(ed.seed, f, part), rctx); ed.stamps = c.stamps; lines = chatStampLines(c.stamps, rctx.nameOf); notes = c.cannot.map(x => `Can't ${x}.`); }
            else {
                const before = ed.mode === 'update' && current()?.rec ? recordFromForm(formFromRecord(current().rec)) : recordFromForm(formFromRecord(null));
                lines = recordChanges(before, recordFromForm(f, rctx)).map(x => `${x.field}: ${x.from || '(none)'} → ${x.to || '(none)'}`);
            }
            reviewBox.replaceChildren($('div', { class: 'cast-diff' }, $('b', {}, chatMode ? 'Stamps to add in this chat' : `This will be written to cast/${fileName()}`),
                lines.length ? $('ul', {}, ...lines.map(l => $('li', {}, l))) : $('p', { class: 'muted' }, 'Nothing changed.'),
                notes.length ? $('ul', { class: 'warnings' }, ...notes.map(l => $('li', {}, l))) : null,
                lines.length ? $('button', { type: 'button', class: 'crumb cast-confirm', onclick: () => doSave() }, 'Confirm') : null,
                $('button', { type: 'button', class: 'crumb', onclick: () => reviewBox.replaceChildren() }, 'Back')));
        }
        function check() {
            gistFromDraw?.();
            outfitDraw?.();
            reviewBox.replaceChildren();
            const places = chatMode ? null : new Set(data?.places ?? []);
            const ids = chatMode ? new Set() : takenIds(ownId());
            // A part form is checked on its own fields only: a problem in a field it does not show never blocks its Save.
            const p = Object.fromEntries(Object.entries(formProblems(f, { places, ids, resolve: rctx.resolve })).filter(([k]) => part === 'all' || editPartOf(k) === part));
            for (const [k, e] of errs) e.textContent = p[k] ?? '';
            // Warnings (overlap, not on the map yet, a probable typo) are shown but never block saving.
            const w = formWarnings(f, { resolve: rctx.resolve, baseMode: !chatMode, catalog: data?.catalog ?? null, anatomy: data?.anatomy ?? null, people: rows.filter(x => x.id).map(x => ({ id: x.id, name: x.name, aliases: x.rec?.aliases ?? x.play?.aliases ?? [], unknownAs: x.rec?.unknownAs ?? x.play?.unknownAs ?? '', disguise: x.rec?.appearance?.disguise ?? x.play?.appearance?.disguise ?? '', figureLabel: x.play?.figureLabel ?? '', relations: x.rec?.relations ?? x.play?.record?.relations ?? {} })) });
            for (const [k, e] of warns) e.textContent = w[k] ?? '';
            form.querySelectorAll('.cf-row, .cf-sched').forEach(x => x.classList.remove('bad'));
            for (const k of Object.keys(p)) errs.get(k)?.parentElement?.classList.add('bad');
            save.disabled = Object.keys(p).length > 0;
            raw.textContent = JSON.stringify(recordFromForm(f, rctx), null, 2);
            return p;
        }
        async function doSave() {
            if (Object.keys(check()).length) return;
            save.disabled = true;
            if (chatMode) {
                const at = io.chatAt?.();
                if (!at || at.msg < 0) { say('Open the chat in SillyTavern first.', true); save.disabled = false; return; }
                const res = await io.chatEdit?.(current()?.id ?? ed.personId, ed.stamps ?? [], at);
                if (!res?.ok) { say(`Not saved: ${res?.error ?? 'SillyTavern did not answer.'}`, true); save.disabled = false; return; }
                say(`Saved ${res.count} change${res.count === 1 ? '' : 's'} on message #${res.msg}.`);
                drafts.delete(ed.key); if (editing === ed) editing = null; tab = 'changes'; drawDetail();
                return;
            }
            try {
                const res = await io.save(recordFromForm(f, rctx), ed.original, ed.originalFile);
                say(`Saved cast/${res.file}.${res.warnings?.length ? ` Notes: ${res.warnings.join(' ')}` : ''}`);
                drafts.delete(ed.key); if (editing === ed) editing = null; tab = 'resolved';
                await refresh(`file:${res.file}`);
            } catch (e) { say(`Not saved: ${e.message}`, true); save.disabled = false; }
        }
        check();
        return form;
    }

    async function refresh(selectKey) {
        try { data = await io.load(); } catch (e) { say(`Could not load the cast: ${e.message}`, true); return; }
        if (!outline) try { outline = await io.outline(); } catch { outline = null; }
        rows = castRows(data.npcs ?? [], io.play?.() ?? []);
        for (const d of new Set([editing, ...drafts.values()])) d?.catalogChanged?.(); // open forms read the fresh catalog
        placeFilterField();
        if (selectKey !== undefined) { selKey = selectKey && rows.some(r => r.key === selectKey) ? selectKey : null; editing = null; }
        drawList(); drawDetail();
        io.changed?.();
    }
    /** New map state (a chat turn): redraw the open person. An open form keeps its draft; only the read-only narrator text updates. */
    function setPlay() {
        if (!data) return;
        rows = castRows(data.npcs ?? [], io.play?.() ?? []);
        drawList();
        const box = editing?.el?.querySelector?.('.cf-effective');
        if (box) { const r = rows.find(x => x.key === editing.personKey); paintEffective(box, r?.play, r?.rec); }
        if (!editing) drawDetail();
        if (view !== 'people') drawView();
    }
    /** A place clicked on the map: filter by it, and select the one person there if there is just one. */
    function selectPlace(addr) {
        filt.place = addr ?? '';
        placeFilterField();
        const shown = filterRows(rows, filt);
        if (shown.length === 1 && !editing) { selKey = shown[0].key; drawDetail(); }
        drawList();
    }
    const api = { el: root, refresh, setPlay, selectPlace, rows: () => rows, resetOutline: () => { outline = null; }, isEditing: () => !!editing, selectId: (id, t) => { const r = rows.find(x => x.id === id); if (r) select(r.key, t); }, setView: v => { view = v; drawViews(); drawView(); } };
    return api;
}
