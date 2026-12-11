// Appearance replay. The pinned baseline is the cast template copied once per person for this chat.
// The lasting result is one ordered replay of committed lasting operations. The live result adds
// surviving temporary owners. Composition keys are those inputs, never the decision counter.
import { appearanceScope, composeAppearance, resolveTarget } from './npceffects.mjs';
import { outfit as O } from './shared.mjs';
import { outfitData } from './outfitdata.mjs';

export const BASELINE_KEY = 'worldscrawl_npc_baseline';
export const COMPOSE_KEY = 'worldscrawl_compose';
export const MID_KEY = 'worldscrawl_mid';

/** Short stable hash (compose keys). Shared with the place revert keys (arearewrite.mjs). */
export const hash = s => {
    let h = 5381;
    const t = String(s);
    for (let i = 0; i < t.length; i++) h = Math.imul(h, 33) ^ t.charCodeAt(i);
    return (h >>> 0).toString(36);
};

export function messageKey(msg) {
    if (!msg) return '';
    msg.extra = msg.extra ?? {};
    if (!msg.extra[MID_KEY]) msg.extra[MID_KEY] = `m_${hash(`${Date.now()}:${Math.random()}`)}`;
    return msg.extra[MID_KEY];
}

/** Short label for a canonical target ("appearance.features.hair" → "Hair"). */
export function targetLabel(target) {
    const t = String(target ?? '');
    if (t === 'appearance.notes') return 'Notes';
    if (t === 'appearance.gist') return 'Looks gist';
    if (t === 'outfit.note') return 'Outfit note';
    if (t.startsWith('appearance.features.')) return t.slice('appearance.features.'.length).replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
    if (t === 'appearance.marks+' || t.startsWith('appearance.marks.')) return 'Marks';
    if (t.startsWith('outfit.worn')) return 'Worn';
    if (t.startsWith('outfit.carried')) return 'Carried';
    const tail = t.split('.').pop() || t;
    return tail.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

/** Where a mark is, for reading: its zone ids (a model-written mark has plain words in `where` instead). Same as the Cast resolved view. */
const markWhere = m => (Array.isArray(m?.at) && m.at.length ? m.at.join(', ') : String(m?.where ?? ''));
// M3a: a worn item with its state ("now torn open; hood up"), as the Cast pane writes it.
const itemText = x => (O?.itemLabel ? O.itemLabel(x) : [x.color, x.material, x.garment ?? x.text].filter(Boolean).join(' '));
/**
 * The rows a person review card diffs, in the Cast resolved view's order: [row key, label, text of a preview].
 * The preview is a packed composed result ({body, outfit, looks, appearance, worn, carried}).
 */
export const REVIEW_ROWS = [
    ['body', 'Notes', v => v?.body ?? ''],
    ['outfit', 'Outfit note', v => v?.outfit ?? ''],
    ['looks', 'Looks', v => v?.looks ?? ''],
    ['age', 'Age', v => v?.appearance?.age ?? ''],
    ['size', 'Size', v => v?.appearance?.size ?? ''],
    ['height', 'Height', v => (v?.appearance?.height != null && v.appearance.height !== '' ? `${v.appearance.height} in` : '')],
    ['build', 'Build', v => [v?.appearance?.build, v?.appearance?.build_detail].filter(Boolean).join(', ')],
    ['gait', 'Gait', v => v?.appearance?.gait ?? ''],
    ['features', 'Features', v => Object.entries(v?.appearance?.features ?? {}).map(([k, x]) => `${k}: ${typeof x === 'string' ? x : x?.text ?? ''}`).join('; ')],
    ['marks', 'Marks', v => (v?.appearance?.marks ?? []).map(m => `${m.text}${markWhere(m) ? ` (${markWhere(m)})` : ''}`).join('; ')],
    ['worn', 'Worn', v => (v?.worn ?? []).map(itemText).join('; ')],
    ['carried', 'Carried', v => (v?.carried ?? []).map(itemText).join('; ')],
];
/** The rows the in-card editor can edit (Approve edited writes Notes and the outfit note only). */
export const EDITOR_FIELDS = ['body', 'outfit', 'looks'];

/**
 * The rows an appearance review should show (LD-20): every row of the resolved appearance and outfit that differs between
 * how the person looks now (live, without the candidate) and how they would look with it in its time position (live, with
 * it). One row per field; a temporary change's rows say " (for now)". A change that shows nothing now because a later
 * temporary change covers it (an imported or same-second one: rare) shows its lasting rows instead, marked `later`
 * ("applies later"). With `all`, unchanged rows come too (the panel hides them behind "Show unchanged").
 * `part` is the preview the in-card editor edits: the live one for a temporary change, the lasting one otherwise.
 */
export function reviewFields(c, { all = false } = {}) {
    if (!c?.lastingPreview || !c?.livePreview) return [];
    const lb = c.lastingBefore || {}, vb = c.liveBefore || {};
    const temp = Number(c.proposedLasts) > 0;
    const part = temp ? 'live' : 'lasting';
    const text = (v, f) => String(f[2](v) ?? '');
    // The unresolved fallback ("(before unresolved)") is for the three text rows only, as before LD-19. The other rows
    // compare against the lasting before, and only when it is resolved: if no before resolves, they are not shown as changed.
    const textRow = row => EDITOR_FIELDS.includes(row[0]);
    const rowOf = (row, before, after, { suffix = '', later = false } = {}) => {
        const a = text(after, row);
        let b = text(before, row), changed, unresolvedLabel = false;
        if (textRow(row)) {
            changed = !!before?.unresolved || b !== a;
            unresolvedLabel = !!before?.unresolved;
        } else if (before?.unresolved) {
            b = text(lb, row);
            changed = !lb?.unresolved && b !== a;
        } else changed = b !== a;
        return { field: row[0], part, label: `${row[1]}${suffix}${unresolvedLabel ? ' (before unresolved)' : ''}`, before: b, after: a, changed, ...(later ? { later: true } : {}) };
    };
    const live = REVIEW_ROWS.map(f => rowOf(f, vb, c.livePreview, { suffix: temp ? ' (for now)' : '' }));
    if (live.some(r => r.changed)) return all ? live : live.filter(r => r.changed);
    const later = temp ? [] : REVIEW_ROWS.map(f => rowOf(f, lb, c.lastingPreview, { suffix: ' (applies later)', later: true }));
    if (later.some(r => r.changed)) return all ? later : later.filter(r => r.changed);
    return all ? live : [];
}

export function contentIdOf(committed, start, lasts) {
    const c = committed ?? {};
    return `c_${hash(JSON.stringify({
        kind: c.kind || '',
        op: c.op || '',
        target: c.target || '',
        intent: c.intent || '',
        text: c.text || '',
        where: c.where || '',
        field: c.field || '',
        ...(c.endsOwner ? { endsOwner: c.endsOwner } : {}),
        ...(c.op === 'full' || appearanceScope(c.scope) === 'heavy' ? { scope: 'full' } : {}),
        start: Number.isFinite(start) ? start : 0,
        lasts: lasts ?? null,
    }))}`;
}

export function fieldKeyOf(baseline, ops) {
    return `ops:${hash(JSON.stringify({
        notes: baseline?.appearance?.notes ?? baseline?.body ?? '',
        gist: baseline?.appearance?.gist ?? '',
        outfit: baseline?.outfitNote ?? baseline?.outfit ?? '',
        ops: (ops ?? []).map(o => o.contentId || o),
    }))}`;
}

/** A committed (or preview-ghost) owner as a composer op. */
export function ownerToOp(s) {
    if (!s) return null;
    const c = s.committed ?? {};
    const lasts = s.lasts ?? null;
    const start = s.start;
    const meta = { lasts, start, off: s.off, owner: s.owner, identity: s.identity, decisionRev: s.decisionRev, intent: c.intent ?? s.intent ?? '', ...(s.imported ? { imported: true } : {}) };
    if (c.op || s.op) {
        return { op: c.op || s.op, target: c.target || s.target, text: c.text ?? s.text ?? '', where: c.where ?? s.where ?? '', result: c.result ?? s.result, resultKey: c.resultKey ?? s.resultKey, itemId: c.itemId ?? s.itemId, markId: c.markId ?? s.markId, ...(c.endsOwner ? { endsOwner: c.endsOwner } : {}), ...meta };
    }
    if (c.kind === 'baseline' || s.kind === 'baseline') {
        const field = c.field || s.field || 'body';
        const target = field === 'outfit' ? 'outfit.note' : field === 'looks' ? 'appearance.gist' : 'appearance.notes';
        return { op: 'set', target, text: c.text ?? s.text ?? '', ...meta };
    }
    // A pre-M2 committed layer is one set on notes or the outfit note (tests and any leftover stamp).
    if (c.layer && (c.layer.body || c.layer.outfit)) {
        const target = c.layer.outfit && !c.layer.body ? 'outfit.note' : 'appearance.notes';
        return { op: 'set', target, text: c.layer.body || c.layer.outfit, ...meta };
    }
    return null;
}

export function cachesOf(records) {
    const out = {};
    for (const r of records ?? []) {
        if (!r?.key) continue;
        if (r.appearance || r.result) {
            const payload = r.appearance ?? r.result;
            out[r.key] = r.outfit ? { appearance: payload.appearance ?? payload, outfit: r.outfit, result: r.result } : payload;
        }
    }
    return out;
}

function packView(composed, key) {
    const body = composed.appearance?.notes ?? '';
    const outfit = composed.outfitNote ?? '';
    return {
        body, outfit, looks: composed.looks ?? '',
        appearance: composed.appearance, worn: composed.worn, carried: composed.carried, outfitNote: outfit,
        how: composed.how, looksHow: composed.fallback ? 'fallback' : (composed.how === 'pending' ? 'pending' : composed.how),
        unresolved: !!composed.needsModel, needsModel: !!composed.needsModel, key: key || composed.key || '',
        staleGist: !!composed.staleGist, fallback: !!composed.fallback, modifiers: composed.modifiers ?? [], modifierRows: composed.modifierRows ?? [], warnings: composed.warnings ?? [],
        sources: composed.sources ?? {}, // LD-20 item 5: row -> the owners that wrote what it shows
        held: [],
    };
}

function resultFor(baseline, ops, records, elapsed, person) {
    const key = fieldKeyOf(baseline, ops);
    if (!ops.length) {
        const composed = composeAppearance(baseline, [], { elapsed, caches: cachesOf(records), person });
        return packView(composed, key);
    }
    const composed = composeAppearance(baseline, ops.map(o => ownerToOp(o) || o).filter(Boolean), { elapsed, caches: cachesOf(records), person });
    composed.key = composed.key || key;
    const view = packView(composed, composed.needsModel ? (composed.key || key) : key);
    return view;
}

/**
 * The temporary effects a cast file carried into this chat (`activeEffects`, pinned with the base the first time the person
 * is replayed), as committed owners that start with the chat and last the minutes the file said were left. They are
 * temporary layers only: never merged into the base, gone when they run out, and with no message to undo.
 * Each has a stable `owner` (`imp:<id>:<index>`, no `identity.owner`, so no chat stamp is ever looked up by it): the expiry notice's key.
 * The key is index-based and fresh-chat-only: reordering `activeEffects` mid-chat would re-key.
 */
export function importedOwners(chat, id) {
    const list = readBaselineMap(chat)[id]?.effects;
    if (!Array.isArray(list)) return [];
    return list.map((e, i) => {
        const committed = { kind: 'appearance', op: e.op, target: e.target, text: e.text ?? '', where: e.where ?? '', intent: e.intent ?? '', ...(e.result ? { result: e.result } : {}), ...(e.resultKey ? { resultKey: e.resultKey } : {}), ...(e.itemId ? { itemId: e.itemId } : {}), ...(e.markId ? { markId: e.markId } : {}) };
        return { type: 'npc_appearance', v: 2, id, owner: `imp:${id}:${i}`, imported: true, swipe: 0, kind: 'appearance', op: e.op, target: e.target, off: false, decisionRev: 1, start: 0, lasts: e.remaining,
            identity: { npc: id, domain: 'appearance', imported: true, index: i }, committed, contentId: contentIdOf(committed, 0, e.remaining) };
    });
}

export function isOwnerStamp(s) {
    return !!s && (s.type === 'npc_appearance' || s.type === 'npc_baseline') && s.identity && (s.committed || s.candidate);
}

export function readBaselineMap(chat) {
    const raw = chat?.[0]?.extra?.[BASELINE_KEY];
    return raw && typeof raw === 'object' ? raw : {};
}

/** Copy the cast template the first time this person is replayed. Never overwritten by export. */
export function appearanceBaseOf(person = {}, body, outfit) {
    if (person && typeof person === 'object' && (person.appearance || person.worn || person.outfitNote != null || person.outfit && typeof person.outfit === 'object')) {
        const app = person.appearance ? JSON.parse(JSON.stringify(person.appearance)) : {};
        if (app.notes == null && (person.body || body)) app.notes = person.body ?? body ?? '';
        if (app.gist == null && person.looks) app.gist = person.looks;
        return {
            appearance: app,
            ...(Array.isArray(person.effects) && person.effects.length ? { effects: JSON.parse(JSON.stringify(person.effects)) } : {}),
            worn: Array.isArray(person.worn) ? JSON.parse(JSON.stringify(person.worn)) : (person.outfit?.worn ?? []),
            carried: Array.isArray(person.carried) ? JSON.parse(JSON.stringify(person.carried)) : (person.outfit?.carried ?? []),
            outfitNote: person.outfitNote ?? person.outfit?.note ?? (typeof person.outfit === 'string' ? person.outfit : '') ?? outfit ?? '',
            body: app.notes ?? person.body ?? body ?? '',
            outfit: person.outfitNote ?? person.outfit?.note ?? (typeof person.outfit === 'string' ? person.outfit : '') ?? outfit ?? '',
        };
    }
    const notes = body ?? (typeof person === 'string' ? person : (person.body ?? ''));
    const outf = outfit ?? (typeof person === 'object' && person && typeof person.outfit === 'string' ? person.outfit : '') ?? '';
    const gist = typeof person === 'object' && person ? (person.looks ?? person.gist ?? '') : '';
    return { appearance: { notes, ...(gist ? { gist } : {}) }, worn: [], carried: [], outfitNote: outf, body: notes, outfit: outf };
}

export function pinBaseline(chat, id, body, outfit) {
    const snap = appearanceBaseOf(typeof body === 'object' && body ? body : {}, typeof body === 'string' ? body : undefined, outfit);
    if (!chat?.[0] || !id) return snap;
    const msg = chat[0];
    msg.extra = msg.extra ?? {};
    const map = { ...(msg.extra[BASELINE_KEY] ?? {}) };
    if (!map[id]) map[id] = snap;
    msg.extra[BASELINE_KEY] = map;
    for (const si of msg.swipe_info ?? []) {
        if (!si) continue;
        si.extra = si.extra ?? {};
        const sm = { ...(si.extra[BASELINE_KEY] ?? {}) };
        if (!sm[id]) sm[id] = map[id];
        si.extra[BASELINE_KEY] = sm;
    }
    return map[id];
}

/**
 * Compose records through message `end` (the whole chat when omitted).
 * Each message contributes only the block for its own active swipe. A later
 * message on swipe 1 does not hide an earlier message that is still on swipe 0.
 */
export function composeRecords(chat, end = null) {
    const last = end == null ? (chat?.length ?? 0) - 1 : end;
    const out = [];
    for (let i = 0; i <= last && i < (chat?.length ?? 0); i++) {
        const m = chat[i];
        const active = m?.swipe_id ?? 0;
        const block = m?.extra?.[COMPOSE_KEY];
        if (!block || (block.swipe ?? 0) !== active) continue;
        for (const r of block.records ?? []) if (r?.key) out.push(r);
    }
    return out;
}

export function findCompose(records, key) {
    if (!key) return null;
    for (let i = records.length - 1; i >= 0; i--) if (records[i].key === key) return records[i];
    return null;
}

const expired = (op, elapsed) => op.lasts > 0 && Number.isFinite(op.start) && Number.isFinite(elapsed) && elapsed >= op.start + op.lasts * 60;

/**
 * LD-20 item 9: the owners an approved (or End now) end stops as of `elapsed`: owner id -> the end stamp. An end counts from
 * its own start on, so replay before it still sees the effect; turning the end off or undoing it brings the effect back.
 */
export function endsOf(stamps, elapsed) {
    const out = new Map();
    for (const s of stamps ?? []) {
        if (!isOwnerStamp(s) || !s.committed || s.off === true || s.committed.op !== 'end' || !s.committed.endsOwner) continue;
        if (Number.isFinite(elapsed) && Number.isFinite(s.start) && s.start > elapsed) continue;
        const had = out.get(s.committed.endsOwner);
        if (!had || Number(had.start) > Number(s.start)) out.set(s.committed.endsOwner, s);
    }
    return out;
}

/** Committed, on, not expired and not ended (item 9). Order is the order supplied (message, then stamp). An end itself is never an op. */
export function liveOps(stamps, elapsed) {
    const out = [];
    const ended = endsOf(stamps, elapsed);
    for (const s of stamps ?? []) {
        if (!isOwnerStamp(s) || !s.committed || s.off === true) continue;
        if (s.committed.op === 'end' || ended.has(s.owner)) continue;
        const lasts = s.lasts ?? null;
        const start = s.start;
        if (expired({ lasts, start }, elapsed)) continue;
        const contentId = s.contentId || contentIdOf(s.committed, start, lasts);
        out.push({ ...s, contentId, lasts, start });
    }
    return out;
}

/**
 * Explicit text is always replayable for set/add/remove (the composer is the engine).
 * A full-scope rewrite without a cache returns null (unknown until the model answers).
 */
export function explicitResult(baseline, ops) {
    const ops2 = (ops ?? []).map(o => ownerToOp(o) || o).filter(Boolean);
    if (ops2.some(o => o.op === 'full')) {
        // A result already stored on the op is enough; otherwise the caller must look at caches.
        if (!ops2.some(o => o.result || o.text && typeof o.text === 'object')) return null;
    }
    const composed = composeAppearance(baseline, ops2, {});
    if (composed.needsModel) return null;
    return { body: composed.appearance?.notes ?? '', outfit: composed.outfitNote ?? '', looks: composed.looks, appearance: composed.appearance, worn: composed.worn, carried: composed.carried };
}

/**
 * Project one person. Displayed looks/notes/outfit are the live composed result. `lasting` is the export text.
 */
export function projectAppearance(person, owners0, records, elapsed) {
    const baseline = appearanceBaseOf(person.pinned ?? person, person.body, person.outfit);
    // M3a expiry clash: a worn item whose temporary removal ran out stays off (for good) when it would come back into a
    // layer something put on since holds. The expiry card offers "Put it back".
    const held = heldRemoves(baseline, owners0, records, elapsed, person);
    const owners = held.length ? owners0.map(s => (held.some(h => h.owner === s.owner) ? { ...s, lasts: null, heldFrom: s.lasts } : s)) : owners0;
    const ops = liveOps(owners, elapsed);
    const lastingOps = ops.filter(o => !(o.lasts > 0));
    const lasting = resultFor(baseline, lastingOps, records, elapsed, person);
    const live = resultFor(baseline, ops, records, elapsed, person);
    if (held.length) live.held = held;
    return {
        pinned: baseline,
        lasting,
        live,
    };
}

const WORN_ID = /^outfit\.worn\.([^.]+)$/;
/**
 * M3a: the temporary worn-item removals that ran out by `elapsed` but stay in force: the item would come back into a layer
 * (on a zone) that an item put on during the removal now holds. [{owner, itemId, by (the item in the way), item (as it was)}].
 * Without the catalog nothing is laid out, so nothing is held.
 */
export function heldRemoves(baseline, owners, records, elapsed, person) {
    const d = outfitData();
    if (!d.catalog || !O?.layoutOutfit || !Number.isFinite(elapsed)) return [];
    const ended = endsOf(owners, elapsed);
    const ranOut = (owners ?? []).filter(s => isOwnerStamp(s) && s.committed && s.off !== true && !ended.has(s.owner) && s.committed.op === 'remove'
        && WORN_ID.test(String(s.committed.target ?? '')) && expired(s, elapsed));
    const out = [];
    for (const r of ranOut) {
        const itemId = WORN_ID.exec(r.committed.target)[1];
        const end = r.start + r.lasts * 60;
        const without = resultFor(baseline, liveOps(owners.filter(s => s.owner !== r.owner), elapsed), records, elapsed, person);
        const item = (without.worn ?? []).find(x => x.id === itemId);
        if (!item) continue;
        // Put on during the removal: after it starts, or in the same second when it comes after it in the order (one reply
        // that takes the cloak off and then puts a tabard on); one listed before it (the tabard first) does not count.
        const at = (owners ?? []).indexOf(r);
        const putOn = new Set((owners ?? []).filter((s, k) => isOwnerStamp(s) && s.committed && s.off !== true && !ended.has(s.owner)
            && s.committed.target === 'outfit.worn+' && (Number(s.start) > Number(r.start) || (Number(s.start) === Number(r.start) && k > at)) && Number(s.start) <= end)
            .map(s => (s.committed.text && typeof s.committed.text === 'object' ? String(s.committed.text.id ?? '') : '') || s.committed.itemId).filter(Boolean));
        if (!putOn.size) continue;
        const layout = O.layoutOutfit(without.worn, { catalog: d.catalog, anatomy: d.anatomy, kind: person?.npcKind || 'human' });
        const clash = layout.clashes.find(c => (c.a === itemId && putOn.has(c.b)) || (c.b === itemId && putOn.has(c.a)));
        if (clash) out.push({ owner: r.owner, itemId, by: clash.a === itemId ? clash.b : clash.a, item });
    }
    return out;
}

/** A candidate standing in its owner's replay position. Not a committed stamp. */
export function previewOps(ordered, candidate, ownerId, start, elapsed = null) {
    const lasts = candidate?.proposedLasts ?? null;
    const committed = candidate?.kind === 'baseline'
        ? { kind: 'baseline', field: candidate.field, text: candidate.text ?? '', op: 'set', target: candidate.target || (candidate.field === 'outfit' ? 'outfit.note' : 'appearance.notes') }
        : { kind: 'appearance', op: candidate?.op || 'set', target: candidate?.target || 'appearance.notes', text: candidate?.text ?? '', where: candidate?.where ?? '', intent: candidate?.intent ?? '', result: candidate?.result, scope: appearanceScope(candidate?.scope), ...(candidate?.endsOwner ? { endsOwner: candidate.endsOwner } : {}) };
    const ghost = {
        type: candidate?.kind === 'baseline' ? 'npc_baseline' : 'npc_appearance',
        identity: { owner: ownerId },
        owner: ownerId,
        committed,
        lasts,
        start,
        off: false,
        contentId: contentIdOf(committed, start, lasts),
    };
    const replaced = [];
    let seen = false;
    for (const s of ordered ?? []) {
        if ((s?.owner || s?.identity?.owner) === ownerId) { replaced.push(ghost); seen = true; }
        else replaced.push(s);
    }
    if (!seen) replaced.push(ghost);
    const liveWith = liveOps(replaced, elapsed);
    return { lastingWith: liveWith.filter(o => !(o.lasts > 0)), liveWith, ghost };
}
