// One dispatcher for NPC decisions. Appearance uses committed + candidate.
// Other types keep their own stamp fields. Composition jobs are not owners.
import { FOUND_KEY, liveNpcStamps } from './npc.mjs';
import { appearanceScope, classifyAppearanceReply, classifyFullReply, classifyGistRewriteReply, classifySplitReply, composeAppearance, fullChangeText, resolveTarget } from './npceffects.mjs';
import { render as P, text as textLib, npc as npcShared } from './shared.mjs';
import { maskForModel } from './names.mjs';
import { withWork } from './work.mjs';
import { timeoutText } from './ownedcall.mjs';

async function model() {
    return import('./dig.mjs');
}
import { redressCutOf, redressed } from './replay.mjs';
import { COMPOSE_KEY, appearanceBaseOf, cachesOf, composeRecords, contentIdOf, explicitResult, fieldKeyOf, findCompose, importedOwners, isOwnerStamp, liveOps, messageKey, ownerToOp, previewOps, readBaselineMap } from './replay.mjs';

const APPEARANCE_TRIES = 2;
const epochs = new WeakMap();
export function bumpEpoch(msg) {
    if (!msg) return 0;
    const n = (epochs.get(msg) ?? 0) + 1;
    epochs.set(msg, n);
    return n;
}
export const epochOf = msg => epochs.get(msg) ?? 0;

/** The cancel key of a no-timeout rebuild: the card's job (id, key) names it. */
export const rebuildKey = (id, key) => `rebuild:${id}:${key}`;
const newToken = () => `t_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;

export function makeOwner({ type = 'npc_appearance', kind = 'appearance', id, op = '', target = '', intent = '', fields = '', layer = {}, field = '', text = '', where = '', lasts = null, start = 0, chatId = '', message = '', swipe = 0, source = '', scope = 'light', why = '' }) {
    // A field-rewrite caller (layer/fields, no op) is a set on notes or the outfit note: one owner, one target.
    let resolvedOp = op || (kind === 'baseline' ? 'set' : '');
    let resolvedTarget = target;
    let resolvedText = text;
    if (!resolvedOp) {
        resolvedOp = 'set';
        const hasOutfit = !!(layer?.outfit || /outfit/i.test(String(fields)));
        const hasBody = !!(layer?.body || /body/i.test(String(fields)));
        resolvedTarget = resolvedTarget || (hasOutfit && !hasBody ? 'outfit.note' : 'appearance.notes');
        resolvedText = resolvedText || layer?.body || layer?.outfit || '';
    }
    if (!resolvedTarget) resolvedTarget = field === 'outfit' ? 'outfit.note' : field === 'looks' ? 'appearance.gist' : 'appearance.notes';
    // Clothes are on or off: a worn-item change never has a duration, whatever asked for one (the tracker, an edit, a caller).
    if (/^outfit\.worn/.test(String(resolvedTarget))) lasts = null;
    const owner = `o_${hash(`${id}|${resolvedOp}|${resolvedTarget}|${intent}|${start}|${Math.random()}`)}`;
    return {
        type, kind, id, owner, intent, source, swipe, op: resolvedOp, target: resolvedTarget, text: resolvedText, where,
        identity: { chat: chatId, message, swipe, domain: kind, npc: id, owner },
        contentId: null, decisionRev: 1, off: false, start, lasts,
        committed: null,
        candidate: {
            token: newToken(), epoch: 0, proposedLasts: lasts, kind, op: resolvedOp, target: resolvedTarget, text: resolvedText, where, intent, field, scope: appearanceScope(scope), why,
            phase: 'working', lastingKey: '', liveKey: '', lastingPreview: null, livePreview: null,
        },
    };
}
function hash(s) {
    let h = 5381;
    const t = String(s);
    for (let i = 0; i < t.length; i++) h = Math.imul(h, 33) ^ t.charCodeAt(i);
    return (h >>> 0).toString(36);
}

export function findStamp(chat, identity) {
    if (!identity?.owner || !identity?.message) return null;
    for (let i = 0; i < (chat?.length ?? 0); i++) {
        const msg = chat[i];
        if (!msg || messageKey(msg) !== identity.message) continue;
        if ((msg.swipe_id ?? 0) !== (identity.swipe ?? 0)) return null;
        const list = msg.extra?.worldscrawl_npc;
        if (!Array.isArray(list)) continue;
        const stamp = list.find(s => s && (s.owner === identity.owner || s.identity?.owner === identity.owner));
        if (stamp) return { msg, index: i, stamp };
    }
    return null;
}

function swipeOk(msg, identity) {
    return (msg.swipe_id ?? 0) === (identity.swipe ?? msg.swipe_id ?? 0);
}

export function policyFor(type) {
    // A kept npc_schedule has no Edit (LD-7 M1): its entries are edited in the Cast pane grid only.
    const edit = ['npc_fact', 'npc_bond', 'npc_memory', 'npc_disposition', 'npc_create', 'npc_found', 'npc_appearance', 'npc_baseline'];
    const approve = ['npc_fact', 'npc_appearance', 'npc_baseline'];
    return {
        approve: approve.includes(type),
        discard: approve.includes(type),
        undo: type !== 'npc_decline' && type !== 'npc_appearance_cache',
        off: type !== 'npc_decline' && type !== 'npc_appearance_cache',
        on: type !== 'npc_decline' && type !== 'npc_appearance_cache',
        edit: edit.includes(type),
        retry: type === 'npc_appearance' || type === 'npc_baseline',
    };
}

function writeCompose(msg, swipe, record) {
    msg.extra = msg.extra ?? {};
    const cur = msg.extra[COMPOSE_KEY];
    const records = (cur && (cur.swipe ?? 0) === swipe && Array.isArray(cur.records)) ? cur.records.slice() : [];
    const i = records.findIndex(r => r.key === record.key && r.npc === record.npc);
    if (i >= 0) records[i] = record; else records.push(record);
    msg.extra[COMPOSE_KEY] = { swipe, records };
}
/** Drop this person's cached full-rewrite results so Check again / a scope switch asks the model again. */
function clearCompose(msg, swipe, npc) {
    const cur = msg?.extra?.[COMPOSE_KEY];
    if (!cur || (cur.swipe ?? 0) !== swipe || !Array.isArray(cur.records)) return;
    const records = cur.records.filter(r => r.npc !== npc);
    if (records.length) msg.extra[COMPOSE_KEY] = { swipe, records };
    else delete msg.extra[COMPOSE_KEY];
}

function jobBlock(msg, swipe) {
    const b = msg.extra?.worldscrawl_appearance;
    if (!b || (b.swipe ?? 0) !== swipe) return [];
    return Array.isArray(b.jobs) ? b.jobs.slice() : [];
}
function setJob(msg, swipe, job) {
    msg.extra = msg.extra ?? {};
    const jobs = jobBlock(msg, swipe).filter(j => !(j.npc === job.npc && j.key === job.key && j.part === job.part));
    jobs.push({ id: job.npc, ...job });
    msg.extra.worldscrawl_appearance = { swipe, jobs };
}
function clearJob(msg, swipe, npc, key, part) {
    const jobs = jobBlock(msg, swipe).filter(j => !(j.npc === npc && j.key === key && j.part === part));
    if (jobs.length) msg.extra.worldscrawl_appearance = { swipe, jobs };
    else delete msg.extra.worldscrawl_appearance;
}
/** A failed job for these exact inputs, on the message swipe that still shows it. */
function exhausted(chat, npc, key, part) {
    for (const m of chat ?? []) {
        const active = m?.swipe_id ?? 0;
        const block = m?.extra?.worldscrawl_appearance;
        if (!block || (block.swipe ?? 0) !== active) continue;
        if ((block.jobs ?? []).some(j => (j.npc === npc || j.id === npc) && j.key === key && j.part === part && j.status === 'failed')) return true;
    }
    return false;
}

/**
 * One model side call with the appearance tries and timeout (shared with the place revert rebuild, placerevert.mjs).
 * read(raw) -> {ok: true, ...} or {kind, reason}; returns the first ok read, else {ok: false, kind, reason} of the last try.
 */
/** `timeout` null: the "Model call timeout" setting (dig.mjs); 0: no timer. */
export async function askTried(kind, args, { timeout = null, read, note = true, at, cancelKey = null } = {}) {
    let last = { kind: 'malformed', reason: 'no answer' };
    // LD-19: these card-shown calls are logged in the Activity log like every other model call (ok with the answer, failed with
    // the reason), on message `at`. gen notes the request itself (ok, error, timeout, cancel, empty); an answer gen noted ok but that could not be read is marked
    // failed here with why.
    const unusable = async r => { if (note) (await model()).markLast(at, kind, 'failed', r?.reason || 'the answer was not usable'); };
    for (let attempt = 0; attempt < APPEARANCE_TRIES; attempt++) {
        let raw, ms = timeout;
        try {
            const { gen, callTimeoutMs } = await model();
            ms = timeout ?? callTimeoutMs();
            raw = await gen(kind, args, { retry: attempt > 0, note, timeout: ms, at, cancelKey, shown: 'card' }); // its rebuild shows on a card (withWork / beginWork)
        } catch (e) {
            // A timeout or a cancel ends it: a model too slow for one try is too slow for the next (which would also queue behind it).
            if (e?.code === 'timeout') {
                return { ok: false, kind: 'timeout', reason: `The model didn't answer within ${timeoutText(e.ms ?? ms)} (timed out).` };
            }
            if (e?.code === 'cancelled') {
                return { ok: false, kind: 'cancelled', reason: 'You cancelled the request.' };
            }
            last = { kind: 'application', reason: e?.message || String(e) }; continue;
        }
        const r = read(raw);
        if (r?.ok) return r;
        await unusable(r);
        last = r ?? last;
    }
    return { ok: false, ...last };
}

/** A set on appearance.notes with no explicit text: one light-edit call, notes-only, with the keep check. */
async function askLightNotes(name, baseline, ops, timeout, cancelKey = null, at = null) {
    const baseObj = appearanceBaseOf(baseline);
    const mapped = (ops ?? []).map(o => ownerToOp(o) || o).filter(Boolean);
    const prior = mapped.filter(o => !(o.op === 'set' && (o.target === 'appearance.notes' || o.target === 'body') && !String(o.text ?? '').trim()));
    const baseNotes = composeAppearance(baseObj, prior, {}).appearance?.notes ?? baseObj.appearance?.notes ?? baseObj.body ?? '';
    const intents = (ops ?? []).map((o, i) => {
        const c = o.committed ?? o;
        const mapped = ownerToOp(o) || o;
        return `${i + 1}. ${c.intent || mapped.text || 'change'}`;
    }).join('\n') || '(none)';
    const { baseReply } = await model();
    const ask = retry => askTried('appearance notes light-edit', {
        prompt: maskForModel(P('npc.appearance_edit_light', { name: name || 'them', base: baseNotes, intents }) + (retry ? `\n${P('npc.appearance_edit_light_retry')}` : '')),
        systemPrompt: P('npc.appearance_edit_light_system', { reply: baseReply('json'), rules: P('npc.appearance_rules') }),
        responseLength: 500,
    }, { timeout, cancelKey, at, read: raw => {
        const classified = classifyAppearanceReply(raw, ['body']);
        if (classified.kind !== 'ok') return classified;
        const notes = String(classified.answer?.notes ?? classified.answer?.body ?? '').trim();
        if (!notes) return { kind: 'partial', reason: 'the answer did not cover the notes' };
        return { ok: true, notes, body: notes, outfit: baseObj.outfit ?? baseObj.outfitNote ?? '' };
    } });
    const first = await ask(false);
    if (!first.ok) return first;
    if (textLib.keepShare(baseNotes, first.notes) >= textLib.KEEP_MIN) return first;
    const again = await ask(true);
    if (!again.ok) return again;
    if (textLib.keepShare(baseNotes, again.notes) < textLib.KEEP_MIN)
        return { ok: false, kind: 'dropped', reason: 'the light touch changed more than half of the notes' };
    return again;
}

function textOf(baseline, ops, records, elapsed = null) {
    const base = appearanceBaseOf(baseline);
    const key = fieldKeyOf(base, ops);
    const mapped = (ops ?? []).map(o => ownerToOp(o) || o).filter(Boolean);
    const caches = {};
    for (const r of records ?? []) if (r?.key && (r.appearance || r.result)) caches[r.key] = r.outfit ? { appearance: (r.appearance ?? r.result)?.appearance ?? (r.appearance ?? r.result), outfit: r.outfit, result: r.result } : (r.appearance ?? r.result);
    if (!mapped.length) {
        const composed = composeAppearance(base, [], { elapsed, caches });
        return { body: composed.appearance?.notes ?? base.body ?? '', outfit: composed.outfitNote ?? base.outfit ?? '', looks: composed.looks, appearance: composed.appearance, worn: composed.worn, carried: composed.carried, unresolved: false, key };
    }
    const composed = composeAppearance(base, mapped, { elapsed, caches });
    if (composed.needsModel) return { body: '', outfit: '', looks: '', appearance: composed.appearance, unresolved: true, needsModel: true, key };
    return { body: composed.appearance?.notes ?? '', outfit: composed.outfitNote ?? '', looks: composed.looks, appearance: composed.appearance, worn: composed.worn, carried: composed.carried, staleGist: composed.staleGist, fallback: composed.fallback, modifiers: composed.modifiers, unresolved: false, key };
}

/**
 * Fill the candidate's read-only previews. Both must be valid before phase is review.
 * A late answer is dropped when the token, epoch, or decision revision moved.
 */
export async function fillCandidate(chat, identity, { baseline, name, elapsed = null, timeout = null } = {}) {
    const found = findStamp(chat, identity);
    if (!found?.stamp?.candidate) return { ok: false, error: 'no candidate' };
    const stamp = found.stamp;
    const token = stamp.candidate.token;
    const epoch = stamp.candidate.epoch;
    const rev = stamp.decisionRev;
    const start = stamp.start;
    const ordered = personOps(chat, identity.npc);
    const mine = ordered.filter(s => s.committed && s.owner !== stamp.owner);
    const { lastingWith, liveWith } = previewOps(ordered, stamp.candidate, stamp.owner, start, elapsed);
    const base = baseline ?? readBaselineMap(chat)[identity.npc] ?? { body: '', outfit: '' };
    const records = composeRecords(chat);
    const lasting = textOf(base, lastingWith, records, elapsed);
    const live = textOf(base, liveWith, records, elapsed);
    let lastingBody = lasting, liveBody = live;
    // The proposal card that asked shows the call working (job.owner), never a second card.
    const working = key => ({ id: identity.npc, npc: identity.npc, key, part: 'fields', name: name || '', owner: stamp.owner });
    const packAsked = (asked, key) => {
        if (asked.appearance)
            return { body: asked.appearance.notes ?? '', outfit: asked.outfit?.note ?? asked.outfit ?? '', looks: asked.appearance.gist ?? '', appearance: asked.appearance, worn: asked.outfit?.worn, carried: asked.outfit?.carried, unresolved: false, key };
        const baseApp = appearanceBaseOf(base).appearance ?? {};
        const notes = asked.notes ?? asked.body ?? '';
        return { body: notes, outfit: asked.outfit ?? appearanceBaseOf(base).outfit ?? '', looks: baseApp.gist ?? '', appearance: { ...baseApp, notes }, worn: appearanceBaseOf(base).worn, carried: appearanceBaseOf(base).carried, unresolved: false, key };
    };
    const writeFull = asked => {
        if (!asked?.ok || !asked.appearance || !asked.key) return;
        writeCompose(found.msg, found.stamp.swipe ?? 0, { npc: identity.npc, kind: 'full', key: asked.key, inputsKey: asked.key, appearance: asked.appearance, result: asked.appearance, outfit: asked.outfit });
    };
    // LD-20: one call per waiting run of full rewrites, in time order (each answer is the next run's input), then the light edit.
    const resolve = async (ops, view0) => {
        let view = view0;
        for (let i = 0; view.unresolved && i <= (ops ?? []).length; i++) {
            const asked = await withWork(found.msg, working(view0.key), () => askPending(name, base, timeout, ops, composeRecords(chat), null, found.index));
            if (!still(found, token, epoch, rev)) return { stale: true };
            if (!asked.ok) return { failed: asked };
            if (!asked.full) return { view: packAsked(asked, view0.key) };
            writeFull(asked);
            const next = textOf(base, ops, composeRecords(chat), elapsed);
            view = next.unresolved && i === (ops ?? []).length ? packAsked(asked, view0.key) : next;
        }
        return { view };
    };
    if (lasting.unresolved) {
        const r = await resolve(lastingWith, lasting);
        if (r.stale) return { ok: false, stale: true };
        if (r.failed) return failCandidate(found, 'fields', lasting.key, r.failed, name);
        lastingBody = r.view;
    }
    // Re-read live against a cache the lasting ask may have just written.
    liveBody = textOf(base, liveWith, composeRecords(chat), elapsed);
    if (liveBody.unresolved && !lastingBody.unresolved && live.key === lasting.key) liveBody = { ...lastingBody, key: live.key };
    else if (liveBody.unresolved) {
        const r = await resolve(liveWith, liveBody);
        if (r.stale) return { ok: false, stale: true };
        if (r.failed) return failCandidate(found, 'fields', live.key, r.failed, name);
        liveBody = r.view;
    }
    if (!still(found, token, epoch, rev)) return { ok: false, stale: true };
    const committedOnly = liveOps(mine, elapsed);
    const lastingBefore = textOf(base, committedOnly.filter(o => !(o.lasts > 0)), records, elapsed);
    const liveBefore = textOf(base, committedOnly, records, elapsed);
    const lasts = stamp.candidate.proposedLasts;
    if (lasts > 0 && Number.isFinite(start) && Number.isFinite(elapsed) && elapsed >= start + lasts * 60) {
        stamp.candidate.phase = 'failed';
        return { ok: false, error: 'expired' };
    }
    stamp.candidate.phase = 'review';
    stamp.candidate.baseline = appearanceBaseOf(base);
    stamp.candidate.lastingKey = lastingBody.key;
    stamp.candidate.liveKey = liveBody.key;
    const pack = v => ({ body: v.body ?? '', outfit: v.outfit ?? '', looks: v.looks ?? '', appearance: v.appearance, worn: v.worn, carried: v.carried, unresolved: !!v.unresolved });
    stamp.candidate.lastingPreview = pack(lastingBody);
    stamp.candidate.livePreview = pack(liveBody);
    stamp.candidate.lastingBefore = pack(lastingBefore);
    stamp.candidate.liveBefore = pack(liveBefore);
    return { ok: true, lasting: stamp.candidate.lastingPreview, live: stamp.candidate.livePreview };
}

function still(found, token, epoch, rev) {
    const s = found.stamp;
    return s.candidate && s.candidate.token === token && s.candidate.epoch === epoch && s.decisionRev === rev && epochOf(found.msg) === epoch;
}

function failCandidate(found, part, key, asked, name = '') {
    found.stamp.candidate.phase = 'failed';
    setJob(found.msg, found.stamp.swipe ?? 0, { npc: found.stamp.id, key, part, name: name || '', owner: found.stamp.owner, status: 'failed', kind: asked.kind || 'malformed', reason: asked.reason || 'the answer was not usable' });
    return { ok: false, error: asked.reason || 'failed' };
}

/** Owners on each message's own active swipe. A later message's swipe does not drop an earlier one. */
function personOps(chat, npc) {
    const out = [...importedOwners(chat, npc)]; // what the cast file brought in comes first: it starts with the chat
    const cut = redressCutOf(chat, npc); // M3b slice 3: scene clothing changes before an off-screen redress are gone
    (chat ?? []).forEach((m, k) => {
        const active = m?.swipe_id ?? 0;
        for (const s of liveNpcStamps(m, active, { off: true })) { // D3: a v1 owner is never replayed into a preview
            if (s.id === npc && isOwnerStamp(s) && (s.swipe ?? 0) === active && !redressed(s, k, cut)) out.push(s);
        }
    });
    return out;
}

function replayKeys(chat, stamp, candidate, elapsed) {
    const ordered = personOps(chat, stamp.id);
    const { lastingWith, liveWith } = previewOps(ordered, candidate, stamp.owner, stamp.start, elapsed);
    // The review was keyed against the baseline fill stored; a pin written later (first Cast view)
    // must not make Approve stale.
    const pin = candidate?.baseline ?? readBaselineMap(chat)[stamp.id] ?? { body: '', outfit: '' };
    const records = composeRecords(chat);
    return { lasting: textOf(pin, lastingWith, records, elapsed).key, live: textOf(pin, liveWith, records, elapsed).key };
}

/**
 * 5A: after one of a person's cards is decided (approve, discard, off, on, undo), their other pending one-field cards
 * (on this message or any other, on each message's active swipe) are brought up to date so a preview never shows a text
 * that is gone. A card whose keys still match is left alone. One whose own field's input is unchanged is rebased (the
 * other field's current text, no model call). Either way that moved, its decisionRev is bumped, so an Approve drawn
 * before the refresh is stale (the card redraws). One that is really stale (an earlier kept change to its own field was
 * undone, say) goes to "working" and is returned for a refill (fillCandidate), like a stale Approve. Each card is keyed
 * at its own message's time (`elapsedAt(index)`, Ast round 3), never the decided card's: a lasting change can be in force
 * on one message and over on the other. Returns {refill: [{identity, index, elapsed}], touched: messages changed}.
 */
export function refreshSiblings(chat, identity, elapsedAt) {
    const refill = [], touched = new Set();
    if (!identity?.npc || typeof elapsedAt !== 'function') return { refill, touched };
    for (const [index, m] of (chat ?? []).entries()) {
        const active = m?.swipe_id ?? 0;
        for (const s of liveNpcStamps(m, active, { off: true })) {
            if (!s || s.id !== identity.npc || !isOwnerStamp(s) || s.off === true || (s.owner || s.identity?.owner) === identity.owner) continue;
            if ((s.swipe ?? 0) !== active) continue;
            const c = s.candidate;
            if (!c || c.phase !== 'review' || !c.lastingKey || !c.liveKey) continue;
            const elapsed = elapsedAt(index);
            if (!Number.isFinite(elapsed)) continue;
            const now = replayKeys(chat, s, c, elapsed);
            if (now.lasting === c.lastingKey && now.live === c.liveKey) continue;
            s.decisionRev += 1;
            touched.add(m);
            s.candidate = { ...c, phase: 'working', lastingPreview: null, livePreview: null, lastingKey: '', liveKey: '' };
            refill.push({ identity: s.identity ?? { owner: s.owner, npc: s.id, message: messageKey(m), swipe: s.swipe ?? 0, domain: 'appearance' }, index, elapsed });
        }
    }
    return { refill, touched };
}

/**
 * The only mutator. Checks identity and decisionRev, then writes before any await.
 * Appearance approve persists the reviewed previews and does not call the model.
 */
export function decideNpc(chat, identity, decisionRev, action, payload = {}) {
    if (!identity?.owner) return { ok: false, error: 'missing owner' };
    const found = findStamp(chat, identity);
    if (!found) return { ok: false, stale: true, error: 'That change is gone.' };
    const { msg, stamp } = found;
        if (identity.chat && stamp.identity?.chat && identity.chat !== stamp.identity.chat) return { ok: false, stale: true };
        if (identity.domain && stamp.identity?.domain && identity.domain !== stamp.identity.domain) return { ok: false, stale: true };
        if (identity.npc && stamp.identity?.npc && identity.npc !== stamp.identity.npc) return { ok: false, stale: true };
        if (!swipeOk(msg, identity)) return { ok: false, stale: true };
    if (stamp.decisionRev !== decisionRev) return { ok: false, stale: true };
    const policy = policyFor(stamp.type);
    if (!policy[action] && action !== 'check') return { ok: false, error: `${action} is not available for ${stamp.type}` };
    if (action === 'approve' && isOwnerStamp(stamp)) {
        let c = stamp.candidate;
        if (!c || c.phase !== 'review' || !c.lastingPreview || !c.livePreview || !c.lastingKey || !c.liveKey) return { ok: false, error: 'not reviewable' };
        if (c.token !== payload.token) return { ok: false, stale: true };
        if (epochOf(msg) !== c.epoch) return { ok: false, stale: true };
        const lasts = c.proposedLasts ?? null;
        if (!Number.isFinite(payload.elapsed)) {
            c.clockError = 'The game clock is not available, so this approval cannot check expiry. Approve again once the clock is loaded.';
            return { ok: false, error: c.clockError };
        }
        delete c.clockError;
        if (lasts > 0 && Number.isFinite(stamp.start) && payload.elapsed >= stamp.start + lasts * 60) {
            return { ok: false, error: 'expired' };
        }
        const now = replayKeys(chat, stamp, c, payload.elapsed);
        if (now.lasting !== c.lastingKey || now.live !== c.liveKey) {
            stamp.decisionRev += 1;
            stamp.candidate = { ...c, phase: 'working', lastingPreview: null, livePreview: null, lastingKey: '', liveKey: '' };
            return { ok: false, stale: true, refill: true };
        }
        if (payload.edited) {
            const ed = editedCandidate(chat, stamp, c, payload.edited, payload.elapsed);
            if (ed.error) return { ok: false, error: ed.error };
            c = ed.candidate;
        }
        stamp.decisionRev += 1;
        stamp.committed = c.kind === 'baseline' || stamp.kind === 'baseline'
            ? { kind: 'baseline', field: c.field, text: c.text ?? '', op: 'set', target: c.target || (c.field === 'outfit' ? 'outfit.note' : 'appearance.notes') }
            : { kind: 'appearance', op: c.op || stamp.op || 'set', target: c.target || stamp.target || 'appearance.notes', text: (c.text || stamp.text || ((c.op || stamp.op || 'set') === 'set' && /notes$|outfit\.note/.test(c.target || stamp.target || 'appearance.notes') ? (c.target?.includes('outfit') || stamp.target?.includes('outfit') ? (c.livePreview?.outfit ?? c.lastingPreview?.outfit ?? '') : (c.lastingPreview?.body ?? c.livePreview?.body ?? c.lastingPreview?.appearance?.notes ?? '')) : '')), where: c.where ?? stamp.where ?? '', intent: c.intent ?? '', result: c.result, why: c.why || '', scope: c.scope, ...(c.edited ? { edited: true } : {}), ...(c.endsOwner ? { endsOwner: c.endsOwner } : {}) };
        if (c.edited) stamp.by = 'player';
        stamp.kind = stamp.committed.kind;
        stamp.lasts = lasts;
        stamp.contentId = contentIdOf(stamp.committed, stamp.start, stamp.lasts);
        stamp.candidate = null;
        const swipe = msg.swipe_id ?? stamp.swipe ?? 0;
        if (c.op === 'full' || stamp.op === 'full') {
            const pack = prev => ({ appearance: prev.appearance, result: prev.appearance, outfit: { note: prev.outfit ?? '', worn: prev.worn, carried: prev.carried } });
            writeCompose(msg, swipe, { npc: stamp.id, kind: 'full', key: c.lastingKey, inputsKey: c.lastingKey, ...pack(c.lastingPreview) });
            if (c.liveKey !== c.lastingKey) writeCompose(msg, swipe, { npc: stamp.id, kind: 'full', key: c.liveKey, inputsKey: c.liveKey, ...pack(c.livePreview) });
        }
        clearJob(msg, swipe, stamp.id, c.liveKey, 'fields');
        return { ok: true, rev: stamp.decisionRev, compose: true };
    }
    if (action === 'discard' && isOwnerStamp(stamp)) {
        stamp.decisionRev += 1;
        stamp.candidate = null;
        return { ok: true, rev: stamp.decisionRev };
    }
    if (action === 'undo') {
        stamp.decisionRev += 1;
        if (stamp.type === 'npc_found' && Array.isArray(msg.extra[FOUND_KEY])) {
            msg.extra[FOUND_KEY] = msg.extra[FOUND_KEY].filter(x => !(x && x.id === stamp.id && (x.where ?? '') === (stamp.where ?? '') && (x.swipe ?? 0) === (stamp.swipe ?? 0)));
            if (!msg.extra[FOUND_KEY].length) delete msg.extra[FOUND_KEY];
        }
        msg.extra.worldscrawl_npc = (msg.extra.worldscrawl_npc ?? []).filter(s => s !== stamp);
        if (!msg.extra.worldscrawl_npc.length) delete msg.extra.worldscrawl_npc;
        return { ok: true, removed: true };
    }
    if (action === 'off') {
        stamp.decisionRev += 1;
        stamp.off = true;
        return { ok: true, rev: stamp.decisionRev, off: true };
    }
    if (action === 'on') {
        if (stamp.lasts > 0 && Number.isFinite(stamp.start) && Number.isFinite(payload.elapsed) && payload.elapsed >= stamp.start + stamp.lasts * 60) {
            return { ok: false, error: 'expired' };
        }
        stamp.decisionRev += 1;
        stamp.off = false;
        return { ok: true, rev: stamp.decisionRev, off: false };
    }
    if (action === 'approve' && stamp.pending === true) {
        stamp.decisionRev += 1;
        delete stamp.pending;
        return { ok: true, rev: stamp.decisionRev };
    }
    if (action === 'discard' && stamp.pending === true) {
        stamp.decisionRev += 1;
        msg.extra.worldscrawl_npc = (msg.extra.worldscrawl_npc ?? []).filter(s => s !== stamp);
        if (!msg.extra.worldscrawl_npc.length) delete msg.extra.worldscrawl_npc;
        return { ok: true, removed: true };
    }
    if (action === 'edit') {
        stamp.decisionRev += 1;
        if (isOwnerStamp(stamp) || stamp.type === 'npc_appearance' || stamp.type === 'npc_baseline') {
            const prev = stamp.candidate ?? {};
            clearCompose(msg, stamp.swipe ?? 0, stamp.id);
            stamp.candidate = {
                token: newToken(),
                epoch: epochOf(msg),
                proposedLasts: payload.lasts !== undefined ? payload.lasts : (prev.proposedLasts ?? stamp.lasts ?? null),
                kind: stamp.kind || stamp.committed?.kind || 'appearance',
                op: payload.op ?? prev.op ?? stamp.committed?.op ?? stamp.op ?? 'set',
                target: payload.target ?? prev.target ?? stamp.committed?.target ?? stamp.target ?? 'appearance.notes',
                intent: payload.intent ?? prev.intent ?? stamp.committed?.intent ?? stamp.intent ?? '',
                scope: appearanceScope(payload.scope ?? prev.scope ?? stamp.committed?.scope),
                why: payload.scope && payload.scope !== (prev.scope ?? stamp.committed?.scope) ? 'set by you' : (prev.why ?? stamp.committed?.why ?? ''),
                field: payload.field ?? prev.field ?? stamp.committed?.field,
                text: payload.text ?? prev.text ?? stamp.committed?.text ?? stamp.text ?? '',
                where: payload.where ?? prev.where ?? stamp.committed?.where ?? stamp.where ?? '',
                phase: 'working',
                lastingKey: '', liveKey: '', lastingPreview: null, livePreview: null,
            };
            return { ok: true, rev: stamp.decisionRev, refill: true };
        }
        if (stamp.type === 'npc_memory' && payload.note) stamp.note = payload.note;
        else if (stamp.type === 'npc_disposition' && payload.reason != null) stamp.reason = payload.reason;
        else if ((stamp.type === 'npc_fact' || stamp.type === 'npc_bond') && payload.text) stamp.text = payload.text;
        else if (stamp.type === 'npc_create' && payload.record) stamp.record = payload.record; // the remembered person's v2 record, edited on its card
        else if (stamp.type === 'npc_found' && payload.place) stamp.place = payload.place;
        return { ok: true, rev: stamp.decisionRev };
    }
    return { ok: false, error: 'unsupported' };
}

/**
 * Approve edited: the player's own Body/Outfit text becomes this change. The text replaces the fields this change
 * alters as an explicit layer, and the reviewed results are the typed text, so approving it needs no model call.
 * `edited` is {lasting: {body, outfit}, live: {body, outfit}}; a temporary change edits only live.
 */
function editedCandidate(chat, stamp, c, edited, elapsed) {
    if (c.kind === 'baseline' || stamp.kind === 'baseline') return { error: 'A base text change is edited as text already.' };
    const temp = c.proposedLasts > 0;
    const pick = (row, fb) => ({ body: String(row?.body ?? fb?.body ?? ''), outfit: String(row?.outfit ?? fb?.outfit ?? '') });
    const sameKey = c.liveKey === c.lastingKey;
    const own = temp ? pick(edited.live, c.livePreview) : pick(edited.lasting, c.lastingPreview);
    const before = temp ? (c.liveBefore ?? {}) : (c.lastingBefore ?? {});
    const touched = ['body', 'outfit'].filter(f => own[f].trim() && own[f].trim() !== String(before[f] ?? '').trim());
    if (!touched.length) return { error: 'The edited text is the same as now. Discard the change instead.' };
    const layer = Object.fromEntries(touched.map(f => [f, own[f].trim()]));
    const target = touched.length === 1 && touched[0] === 'outfit' ? 'outfit.note' : (c.target || 'appearance.notes');
    const text = target === 'outfit.note' ? own.outfit.trim() : own.body.trim();
    const next = { ...c, op: 'set', target, text, fields: touched.join(','), layer, why: 'text edited by you', edited: true };
    const keys = replayKeys(chat, stamp, next, elapsed);
    const lastingPreview = temp ? { ...c.lastingPreview } : { body: own.body.trim() || String(before.body ?? ''), outfit: own.outfit.trim() || String(before.outfit ?? '') };
    const livePreview = temp ? { body: own.body.trim() || String(before.body ?? ''), outfit: own.outfit.trim() || String(before.outfit ?? '') }
        : keys.live === keys.lasting || sameKey ? { ...lastingPreview } : pick(edited.live, c.livePreview);
    return { candidate: { ...next, lastingKey: keys.lasting, liveKey: keys.live, lastingPreview, livePreview } };
}

/**
 * A candidate whose result is text the player typed, reviewed without a model call: the before values are this
 * person's committed replay, and the typed Body/Outfit go through the same Approve-edited rules (editedCandidate).
 * Used by the expiry notice's Edit and a kept change's Edit (a temporary change's typed text is its live text).
 * Refuses while another temporary change sits on top, so "now" is one text.
 */
export function reviewTyped(chat, identity, typed, { baseline = null, elapsed = null } = {}) {
    const found = findStamp(chat, identity);
    if (!found?.stamp?.candidate) return { ok: false, error: 'no candidate' };
    const stamp = found.stamp;
    const base = baseline ?? readBaselineMap(chat)[identity.npc] ?? { body: '', outfit: '' };
    const records = composeRecords(chat);
    const others = liveOps(personOps(chat, identity.npc).filter(s => s.committed && s.owner !== stamp.owner), elapsed);
    const lastingBefore = textOf(base, others.filter(o => !(o.lasts > 0)), records);
    const liveBefore = textOf(base, others, records);
    if (lastingBefore.unresolved || liveBefore.unresolved) return { ok: false, error: 'How they look now is still being worked out. Try again in a moment.' };
    if (lastingBefore.key !== liveBefore.key) return { ok: false, error: 'Another temporary change is still on them. Edit after it ends.' };
    const now = { body: lastingBefore.body, outfit: lastingBefore.outfit };
    const seeded = { ...stamp.candidate, phase: 'review', baseline: { body: base.body ?? '', outfit: base.outfit ?? '' },
        lastingKey: lastingBefore.key, liveKey: liveBefore.key, lastingPreview: { ...now }, livePreview: { ...now },
        lastingBefore: { ...now, unresolved: false }, liveBefore: { ...now, unresolved: false } };
    const ed = editedCandidate(chat, stamp, seeded, { lasting: typed, live: typed }, elapsed);
    if (ed.error) return { ok: false, error: ed.error };
    stamp.candidate = ed.candidate;
    return { ok: true, candidate: ed.candidate };
}

export function beginCandidate(stamp, msg) {
    stamp.candidate = {
        ...(stamp.candidate ?? {}),
        token: stamp.candidate?.token || newToken(),
        epoch: epochOf(msg),
        phase: 'working',
        proposedLasts: stamp.candidate?.proposedLasts ?? stamp.lasts ?? null,
        lastingPreview: null,
        livePreview: null,
    };
    return stamp;
}

const opsOf = ops => (ops ?? []).map(o => ownerToOp(o) || o).filter(Boolean);
const isObject = v => !!v && typeof v === 'object' && !Array.isArray(v);
/** The first run of full rewrites that has no answer yet (composeAppearance's pendingRun), or null. */
function pendingRunOf(baseline, ops, records) {
    return composeAppearance(appearanceBaseOf(baseline), opsOf(ops), { caches: cachesOf(records) }).pendingRun;
}
/** What is waiting: the first run of full rewrites (askFull), else the light edit on notes. */
async function askPending(name, baseline, timeout, ops, records, cancelKey = null, at = null) {
    return pendingRunOf(baseline, ops, records)
        ? askFull(name, baseline, timeout, ops, records, cancelKey, at)
        : askLightNotes(name, baseline, ops, timeout, cancelKey, at);
}

/**
 * LD-20: ask for the first run of full rewrites that has no answer (composeAppearance's pendingRun). Its input is the pinned
 * base plus the replace layers before it in time (never the add phrases). When a cached answer exists for a larger run on
 * the same input (one or more of its full rewrites since ended or expired), the removal call takes just those out of that
 * answer (item 4); otherwise the rebuild writes the run on its input. The answer's key is the run's own key. Writes nothing.
 */
async function askFull(name, baseline, timeout, ops = [], records = [], cancelKey = null, at = null) {
    const { baseReply } = await model();
    const run = pendingRunOf(baseline, ops, records);
    if (!run) return { ok: false, kind: 'malformed', reason: 'no full rewrite is waiting' };
    const read = raw => {
        const classified = classifyFullReply(raw);
        if (classified.kind !== 'ok') return classified;
        return { ok: true, appearance: classified.answer, outfit: classified.outfit };
    };
    // No zone ids (marks[].at) and no gistFrom: the model never sees them.
    // M3a: nor a worn item's zones (bare, cover) or layout data.
    const shown = from => JSON.stringify({ appearance: npcShared.promptAppearance(from.appearance ?? {}), worn: npcShared.promptWorn(from.worn), carried: from.carried, outfitNote: from.outfitNote }, null, 2);
    const sup = run.superset;
    const nl = String.fromCharCode(10);
    let asked;
    if (sup) {
        const was = sup.payload ?? {};
        const app = isObject(was.appearance) ? was.appearance : was;
        const of = isObject(was.outfit) ? was.outfit : {};
        asked = await askTried('appearance remove', {
            prompt: maskForModel(P('npc.appearance_remove', { name: name || 'them', base: shown({ appearance: app, worn: of.worn, carried: of.carried, outfitNote: of.note }), removed: sup.dropped.join(nl), kept: run.texts.join(nl), reply: baseReply('json') })),
            systemPrompt: P('npc.appearance_remove_system', { reply: baseReply('json') }),
            responseLength: 800,
        }, { timeout, cancelKey, at, read });
    } else {
        asked = await askTried('appearance full', {
            prompt: maskForModel(P('npc.appearance_rebuild', { name: name || 'them', fields: 'appearance', base: shown(run.input), intents: ['full-scope rewrite'].concat(run.list.map(fullChangeText).filter(Boolean)).join(nl), reply: baseReply('json') })),
            systemPrompt: P('npc.appearance_rebuild_system', { reply: baseReply('json'), fields: 'appearance', rules: P('npc.appearance_rules') }),
            responseLength: 800,
        }, { timeout, cancelKey, at, read });
    }
    return asked.ok ? { ...asked, key: run.key, full: true, ...(sup ? { removal: true } : {}) } : asked;
}

/** `noTimeout`: waits with no timer (timeout 0) and can be cancelled from its card (cancelKey `rebuild:<npc>:<key>`, dig.mjs cancelCall). */
export async function recompose(chat, { npc, at = null, baseline, name, elapsed, timeout = null, noTimeout = false } = {}) {
    const ops = liveOps(personOps(chat, npc), elapsed);
    const base = appearanceBaseOf(baseline);
    const key = fieldKeyOf(base, ops);
    let view = textOf(base, ops, composeRecords(chat), elapsed);
    const msg = Number.isInteger(at) && chat?.[at] ? chat[at] : chat?.at?.(-1);
    if (!msg) return { ok: false, error: 'no message' };
    const hostSwipe = msg.swipe_id ?? 0;
    const jobKey = view.key || key;
    if (!ops.length || !view.unresolved) return { ok: true, key: jobKey, called: false, msg };
    if (exhausted(chat, npc, jobKey, 'fields')) return { ok: false, key: jobKey, error: 'failed', skipped: true, msg };
    const cancelKey = noTimeout ? rebuildKey(npc, jobKey) : null;
    // LD-20: each waiting run of full rewrites in time order (each answer is the next one's input), then the light edit.
    const asked = await withWork(msg, { id: npc, npc, key: jobKey, part: 'fields', name: name || '', ...(cancelKey ? { cancelKey } : {}) }, async () => {
        let last = { ok: true };
        for (let i = 0; view.unresolved && i <= ops.length; i++) {
            last = await askPending(name, base, noTimeout ? 0 : timeout, ops, composeRecords(chat), cancelKey, chat.indexOf(msg));
            if (!last.ok) return last;
            if (last.full) {
                writeCompose(msg, hostSwipe, { npc, kind: 'full', key: last.key, inputsKey: last.key, appearance: last.appearance, result: last.appearance, outfit: last.outfit });
            } else {
                // Light-edit: stamp the notes text onto any empty set on appearance.notes so replay does not call again.
                if (last.notes || last.body) for (const o of ops ?? []) {
                    const c = o.committed;
                    if (c && c.op === 'set' && (c.target === 'appearance.notes' || c.target === 'notes') && !String(c.text ?? '').trim())
                        c.text = last.notes ?? last.body;
                }
                break;
            }
            view = textOf(base, ops, composeRecords(chat), elapsed);
        }
        return last;
    });
    if (!asked.ok) {
        setJob(msg, hostSwipe, { npc, key: jobKey, part: 'fields', name: name || '', status: 'failed', kind: asked.kind || 'malformed', reason: asked.reason || 'the answer was not usable' });
        return { ok: false, key: jobKey, error: asked.reason, msg };
    }
    clearJob(msg, hostSwipe, npc, jobKey, 'fields');
    return { ok: true, key: asked.full ? asked.key : jobKey, called: true, msg };
}


/** One small model call: a new Looks line from the current features (stale-gist rewrite). */
export async function askRewriteGist(name, { gist = '', features = {}, notes = '' } = {}, timeout = null) {
    const { baseReply } = await model();
    const feat = Object.entries(features ?? {}).map(([k, v]) => `${k}: ${typeof v === 'string' ? v : (v?.text ?? '')}`).filter(s => !s.endsWith(': ')).join('\n');
    return askTried('rewrite gist', {
        prompt: maskForModel(P('npc.gist_rewrite', { name: name || 'them', gist: gist || '(empty)', features: feat || '(none)', notes: notes || '(none)', reply: baseReply('json') })),
        systemPrompt: P('npc.gist_rewrite_system', { reply: baseReply('json') }),
        responseLength: 200,
    }, { timeout, read: raw => {
        const classified = classifyGistRewriteReply(raw);
        if (classified.kind !== 'ok') return classified;
        return { ok: true, gist: classified.answer };
    } });
}

/** One optional model call: turn prose notes into feature keys. Writes nothing; the caller shows Approve. */
export async function askSplitFeatures({ name = '', notes = '', features = {} } = {}, timeout = null) {
    const { baseReply } = await model();
    const feat = Object.entries(features ?? {}).map(([k, v]) => `${k}: ${typeof v === 'string' ? v : (v?.text ?? '')}`).filter(s => !s.endsWith(': ')).join('\n');
    return askTried('split features', {
        prompt: maskForModel(P('npc.split_features', { name: name || 'them', notes: notes || '(empty)', features: feat || '(none)', reply: baseReply('json') })),
        systemPrompt: P('npc.split_features_system', { reply: baseReply('json') }),
        responseLength: 400,
    }, { timeout, read: raw => {
        const classified = classifySplitReply(raw);
        if (classified.kind !== 'ok') return classified;
        return { ok: true, features: classified.answer.features, notes: classified.answer.notes ?? '' };
    } });
}


/**
 * The temporary appearance changes in force for a person at `elapsed` (chat-local seconds), as a cast file's `activeEffects`:
 * [{op, target, text?, where?, intent?, lasts, remaining (game minutes left, rounded up), result?}]. Lasting changes are never
 * listed (they are part of the base), nor are ones that already ran out. The temporary full rewrite's rewritten appearance is
 * stored as `result` on its effect, so reading it back needs no model call. {ok: false, error} when that rewrite is not written yet.
 */
export function activeEffects(chat, npc, elapsed) {
    const live = liveOps([...personOps(chat, npc)], elapsed).map(o => ({ o, op: ownerToOp(o) })).filter(x => x.op);
    const temps = live.filter(x => Number(x.o.lasts) > 0);
    if (!temps.length) return { ok: true, effects: [] };
    const tempFulls = temps.filter(x => x.op.op === 'full');
    let payload = null, lastFull = null, runKey = '';
    if (tempFulls.length) {
        // LD-20: the last run of full rewrites with a temporary one in it; its answer is stored on its last full.
        const composed = composeAppearance(appearanceBaseOf(readBaselineMap(chat)[npc] ?? {}), live.map(x => x.op), { elapsed, caches: cachesOf(composeRecords(chat)) });
        const run = [...(composed.runs ?? [])].reverse().find(r => r.temp);
        payload = run?.payload ?? null;
        runKey = run?.key ?? '';
        if (!payload) return { ok: false, error: 'A temporary rewrite is still being written. Export again once it is done.' };
        lastFull = [...tempFulls].reverse().find(x => run.owners.includes(x.o.owner)) ?? tempFulls[tempFulls.length - 1];
    }
    const effects = temps.map(x => {
        const { op, o } = x;
        const remaining = Number.isFinite(elapsed) && Number.isFinite(o.start) ? Math.max(1, Math.ceil((o.start + o.lasts * 60 - elapsed) / 60)) : o.lasts;
        return {
            op: op.op, target: op.target,
            ...(op.text !== '' && op.text != null ? { text: op.text } : {}),
            ...(op.where ? { where: op.where } : {}), ...(op.intent ? { intent: op.intent } : {}),
            ...(op.itemId ? { itemId: op.itemId } : {}), ...(op.markId ? { markId: op.markId } : {}),
            lasts: o.lasts, remaining,
            // LD-20 r1 blocker 1: resultKey is the key of the run this answer was written for, so a fresh chat uses it only for that run.
            ...(x === lastFull ? { result: JSON.parse(JSON.stringify(payload)), resultKey: runKey } : {}),
        };
    });
    return { ok: true, effects };
}

export { personOps, writeCompose, setJob, clearJob, exhausted };
