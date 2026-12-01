// One dispatcher for NPC decisions. Appearance uses committed + candidate.
// Other types keep their own stamp fields. Composition jobs are not owners.
import { FOUND_KEY, liveNpcStamps } from './npc.mjs';
import { appearanceScope, classifyAppearanceReply, classifyFullReply, classifyGistRewriteReply, classifySplitReply, composeAppearance, fullSetKey, resolveTarget } from './npceffects.mjs';
import { render as P, text as textLib } from './shared.mjs';
import { maskForModel } from './names.mjs';
import { withWork } from './work.mjs';

async function model() {
    return import('./dig.mjs');
}
import { COMPOSE_KEY, appearanceBaseOf, composeRecords, contentIdOf, explicitResult, fieldKeyOf, findCompose, isOwnerStamp, liveOps, messageKey, ownerToOp, previewOps, readBaselineMap } from './replay.mjs';

const APPEARANCE_TRIES = 2;
const FILL_TIMEOUT_MS = 45000;
const epochs = new WeakMap();
export function bumpEpoch(msg) {
    if (!msg) return 0;
    const n = (epochs.get(msg) ?? 0) + 1;
    epochs.set(msg, n);
    return n;
}
export const epochOf = msg => epochs.get(msg) ?? 0;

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
    const edit = ['npc_fact', 'npc_memory', 'npc_disposition', 'npc_create', 'npc_found', 'npc_appearance', 'npc_baseline'];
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

const BODY_OUTFIT = ['body', 'outfit'];
/** The fields an op writes: a baseline replaces its one field; an appearance op the body/outfit it names. */
function opFields(op) {
    const c = op?.committed ?? {};
    if (c.kind === 'baseline') return BODY_OUTFIT.includes(c.field) ? [c.field] : [];
    return effectFields(c.fields || 'body,outfit').filter(f => BODY_OUTFIT.includes(f));
}
/**
 * What one compose call asks for: only the fields the ops name (a field no op touches stays the base), and the
 * light-only edit prompts ("Edit ...") when no appearance op is a full rewrite. Any full rewrite keeps the mixed rewrite
 * prompts ("Rewrite ..."). `replaced`: fields a baseline op replaces with the player's text (no keep check on them).
 */
export function composePlan(ops) {
    const list = ops ?? [];
    const named = new Set(list.flatMap(opFields));
    const fields = BODY_OUTFIT.filter(f => named.has(f));
    const heavy = list.some(o => (o.committed?.kind ?? 'appearance') !== 'baseline' && appearanceScope(o.committed?.scope) === 'heavy');
    const replaced = BODY_OUTFIT.filter(f => list.some(o => o.committed?.kind === 'baseline' && o.committed.field === f));
    return { fields: fields.length ? fields : BODY_OUTFIT.slice(), system: heavy ? 'npc.appearance_rebuild_system' : 'npc.appearance_edit_light_system',
        prompt: heavy ? 'npc.appearance_rebuild' : 'npc.appearance_edit_light', light: !heavy, replaced };
}
/**
 * A light compose answer that kept less than half of a field's base (the shared keep check, plugin/shared/text.mjs):
 * that field's name, or '' when every asked field kept enough.
 */
export function lightDropped(plan, baseline, answer) {
    if (!plan?.light) return '';
    return plan.fields.find(f => !plan.replaced?.includes(f) && textLib.keepShare(baseline?.[f] ?? '', answer?.[f] ?? '') < textLib.KEEP_MIN) ?? '';
}

/**
 * One model side call with the appearance tries and timeout (shared with the place revert rebuild, placerevert.mjs).
 * read(raw) -> {ok: true, ...} or {kind, reason}; returns the first ok read, else {ok: false, kind, reason} of the last try.
 */
export async function askTried(kind, args, { timeout = FILL_TIMEOUT_MS, timeoutReason = 'the rewrite did not answer in time', read, note = false, at } = {}) {
    let last = { kind: 'malformed', reason: 'no answer' };
    for (let attempt = 0; attempt < APPEARANCE_TRIES; attempt++) {
        let raw;
        try {
            const { gen } = await model();
            raw = await gen(kind, args, { retry: attempt > 0, note, timeout, at, shown: 'card' }); // its rebuild shows on a card (withWork / beginWork)
        } catch (e) {
            if (e?.code === 'timeout') { last = { kind: 'timeout', reason: timeoutReason }; continue; }
            last = { kind: 'application', reason: e?.message || String(e) }; continue;
        }
        const r = read(raw);
        if (r?.ok) return r;
        last = r ?? last;
    }
    return { ok: false, ...last };
}

/**
 * R3 A2: one active change in the compose question, from its prompt pieces. A baseline is the player's replacement text
 * (npc.appearance_intent_replace); an appearance change names its field and light/full (npc.appearance_intent_line),
 * plus the player's own text for that field when they edited it on the card (npc.appearance_intent_written), once per edited field, naming it.
 */
export function intentLine(c, n) {
    if (c.kind === 'baseline') return P('npc.appearance_intent_replace', { n, fields: c.field, written_text: c.text ?? '' });
    const written = BODY_OUTFIT.filter(f => c.layer?.[f]).map(f => ` ${P('npc.appearance_intent_written', { fields: f, written_text: c.layer[f] })}`).join('');
    return P('npc.appearance_intent_line', { n, intent: c.intent || 'change', fields: c.fields || 'body,outfit', how: appearanceScope(c.scope) === 'heavy' ? 'full rewrite' : 'light touch', written });
}
async function askFields(name, baseline, ops, timeout, other = null) {
    const plan = composePlan(ops);
    const intents = (ops ?? []).map((o, i) => intentLine(o.committed ?? {}, i + 1)).join('\n') || '(none)';
    const base = plan.fields.map(f => `- ${f}: ${baseline[f] || '(empty)'}`).join('\n');
    const { baseReply } = await model();
    // 5A (R3 per field): a one-field card's question shows the other field as it is now, for reference only (`other`).
    const ref = other?.field && plan.fields.length === 1 && !plan.fields.includes(other.field) ? `\n${P('npc.appearance_other_field', { other: other.field, other_text: other.text || '(empty)' })}` : '';
    const ask = retry => askTried('appearance compose', {
        prompt: maskForModel(P(plan.prompt, { name: name || 'them', fields: plan.fields.join(', '), base, intents }) + ref + (retry ? `\n${P('npc.appearance_edit_light_retry')}` : '')),
        systemPrompt: P(plan.system, { reply: baseReply('json'), fields: plan.fields.join(', '), rules: P('npc.appearance_rules') }),
        responseLength: 500,
    }, { timeout, read: raw => {
        const classified = classifyAppearanceReply(raw, plan.fields);
        if (classified.kind !== 'ok') return classified;
        // A field that was not asked for stays the base, whatever the answer says.
        const out = {};
        for (const f of BODY_OUTFIT) out[f] = plan.fields.includes(f) ? classified.answer?.[f] : (baseline[f] ?? '');
        if (plan.fields.some(f => !out[f])) return { kind: 'partial', reason: 'the answer did not cover every field' };
        return { ok: true, body: out.body, outfit: out.outfit };
    } });
    const first = await ask(false);
    // A light touch must keep at least half of the base: once more with a stricter line, then a visible failure.
    const dropped = first.ok ? lightDropped(plan, baseline, first) : '';
    if (!dropped) return first;
    const again = await ask(true);
    if (!again.ok) return again;
    const still = lightDropped(plan, baseline, again);
    return still ? { ok: false, kind: 'dropped', reason: `the light touch changed more than half of the ${still}` } : again;
}

/** A set on appearance.notes with no explicit text: one light-edit call, notes-only, with the keep check. */
async function askLightNotes(name, baseline, ops, timeout) {
    const baseObj = appearanceBaseOf(baseline);
    const baseNotes = baseObj.appearance?.notes ?? baseObj.body ?? '';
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
    }, { timeout, read: raw => {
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

async function askLooks(name, body, outfit, timeout) {
    const { baseReply } = await model();
    return askTried('looks summary', {
        prompt: maskForModel(P('npc.looks_summary', { name: name || 'them', body: body || '(empty)', outfit: outfit || '(empty)', reply: baseReply('json') })),
        systemPrompt: P('npc.looks_summary_system', { reply: baseReply('json') }),
        responseLength: 120,
    }, { timeout, timeoutReason: 'the summary did not answer in time', read: raw => {
        const classified = classifyAppearanceReply(raw, ['looks']);
        if (classified.kind !== 'ok' || !classified.answer?.looks) return classified.kind === 'ok' ? { kind: 'partial', reason: 'no looks line' } : classified;
        return { ok: true, looks: classified.answer.looks };
    } });
}

function textOf(baseline, ops, records, elapsed = null) {
    const base = appearanceBaseOf(baseline);
    const key = fieldKeyOf(base, ops);
    const mapped = (ops ?? []).map(o => ownerToOp(o) || o).filter(Boolean);
    const caches = {};
    for (const r of records ?? []) if (r?.key && (r.appearance || r.result)) caches[r.key] = r.appearance ?? r.result;
    if (!mapped.length) {
        const composed = composeAppearance(base, [], { elapsed, caches });
        return { body: composed.appearance?.notes ?? base.body ?? '', outfit: composed.outfitNote ?? base.outfit ?? '', looks: composed.looks, appearance: composed.appearance, worn: composed.worn, carried: composed.carried, unresolved: false, key };
    }
    const composed = composeAppearance(base, mapped, { elapsed, caches });
    if (composed.needsModel) return { body: '', outfit: '', looks: '', appearance: composed.appearance, unresolved: true, needsModel: true, key };
    return { body: composed.appearance?.notes ?? '', outfit: composed.outfitNote ?? '', looks: composed.looks, appearance: composed.appearance, worn: composed.worn, carried: composed.carried, staleGist: composed.staleGist, fallback: composed.fallback, modifiers: composed.modifiers, unresolved: false, key };
}

/**
 * 4-G: what a pending card's compose call is asked. An appearance change to one field (one card per person per field)
 * is asked on top of the text without it: the base is the other changes' result (already composed, through textOf),
 * the only change is this card's, so the call asks for this card's field alone, with its own light/full scope, and the
 * other field stays as it is. When that text is not known yet (a combination never composed), the whole replay is
 * asked as before. Returns [baseline, ops, other] for askFields; `other` (5A) is the other field as it is now, shown to
 * the one-field call for reference only (not part of any key, so it never makes the card stale).
 */
function ownFieldAsk(stamp, base, ops, records) {
    const cand = stamp.candidate;
    if (!cand || (cand.kind ?? 'appearance') !== 'appearance' || stamp.kind === 'baseline') return [base, ops];
    const own = effectFields(cand.fields || 'body,outfit').filter(f => BODY_OUTFIT.includes(f));
    if (own.length !== 1) return [base, ops];
    const mine = ops.filter(o => (o.owner || o.identity?.owner) === stamp.owner);
    const prior = textOf(base, ops.filter(o => (o.owner || o.identity?.owner) !== stamp.owner), records);
    if (mine.length !== 1 || prior.unresolved) return [base, ops];
    const otherField = BODY_OUTFIT.find(f => f !== own[0]);
    return [{ body: prior.body, outfit: prior.outfit }, mine, { field: otherField, text: prior[otherField] ?? '' }];
}

/**
 * 4-G review round 1: a one-field card goes stale only when its own field's input changed. When other changes moved
 * since it was composed (keeping the person's other card, say), but the text its own field was composed on is the same,
 * the reviewed own-field text still holds: the previews take the other field's current text and the current keys, with
 * no compose call. Returns the rebased candidate (also stored on the stamp), or null when it is really stale.
 */
function ownFieldRebase(chat, stamp, c, elapsed) {
    if (!c || (c.kind ?? 'appearance') !== 'appearance' || stamp.kind === 'baseline') return null;
    // M2 cards are keyed by target, not body/outfit fields; the 4-G rebase does not apply.
    if (c.op || c.target) return null;
    const own = effectFields(c.fields || 'body,outfit').filter(f => BODY_OUTFIT.includes(f));
    if (own.length !== 1) return null;
    const f = own[0];
    const { lastingWith, liveWith } = previewOps(personOps(chat, stamp.id), c, stamp.owner, stamp.start, elapsed);
    const base = readBaselineMap(chat)[stamp.id] ?? c.baseline ?? { body: '', outfit: '' };
    const records = composeRecords(chat);
    const part = (ops, before, preview) => {
        const prior = textOf(base, ops.filter(o => (o.owner || o.identity?.owner) !== stamp.owner), records);
        if (prior.unresolved || !before || before.unresolved || (before[f] ?? '') !== (prior[f] ?? '')) return null;
        const mine = ops.some(o => (o.owner || o.identity?.owner) === stamp.owner);
        return { key: fieldKeyOf(base, ops), before: { body: prior.body, outfit: prior.outfit, unresolved: false }, preview: { body: prior.body, outfit: prior.outfit, [f]: mine ? preview?.[f] ?? '' : prior[f] } };
    };
    const lasting = part(lastingWith, c.lastingBefore, c.lastingPreview), live = part(liveWith, c.liveBefore, c.livePreview);
    if (!lasting || !live) return null;
    stamp.candidate = { ...c, lastingKey: lasting.key, liveKey: live.key, lastingPreview: lasting.preview, livePreview: live.preview, lastingBefore: lasting.before, liveBefore: live.before };
    return stamp.candidate;
}

/**
 * Fill the candidate's read-only previews. Both must be valid before phase is review.
 * A late answer is dropped when the token, epoch, or decision revision moved.
 */
export async function fillCandidate(chat, identity, { baseline, name, elapsed = null, timeout = FILL_TIMEOUT_MS } = {}) {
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
    const isFull = ops => (ops ?? []).some(o => (ownerToOp(o) || o)?.op === 'full');
    const packAsked = (asked, key) => {
        if (asked.appearance)
            return { body: asked.appearance.notes ?? '', outfit: asked.outfit?.note ?? asked.outfit ?? '', looks: asked.appearance.gist ?? '', appearance: asked.appearance, worn: asked.outfit?.worn, carried: asked.outfit?.carried, unresolved: false, key };
        const baseApp = appearanceBaseOf(base).appearance ?? {};
        const notes = asked.notes ?? asked.body ?? '';
        return { body: notes, outfit: asked.outfit ?? appearanceBaseOf(base).outfit ?? '', looks: baseApp.gist ?? '', appearance: { ...baseApp, notes }, worn: appearanceBaseOf(base).worn, carried: appearanceBaseOf(base).carried, unresolved: false, key };
    };
    const askOps = async (ops, key) => {
        if (isFull(ops)) {
            const asked = await askFull(name, appearanceBaseOf(base), timeout);
            if (asked.ok && asked.appearance) {
                const cacheKey = fullSetKey((ops ?? []).map(o => ownerToOp(o) || o).filter(Boolean)) || key;
                writeCompose(found.msg, found.stamp.swipe ?? 0, { npc: identity.npc, kind: 'full', key: cacheKey, inputsKey: cacheKey, appearance: asked.appearance, result: asked.appearance, outfit: asked.outfit });
            }
            return asked;
        }
        return askLightNotes(name, base, ops, timeout);
    };
    if (lasting.unresolved) {
        const asked = await withWork(found.msg, working(lasting.key), () => askOps(lastingWith, lasting.key));
        if (!still(found, token, epoch, rev)) return { ok: false, stale: true };
        if (!asked.ok) return failCandidate(found, 'fields', lasting.key, asked, name);
        lastingBody = packAsked(asked, lasting.key);
    }
    // Identical inputs (no lasts, nothing expiring): one call, the same text for both.
    if (live.unresolved && live.key === lasting.key) liveBody = { ...lastingBody, key: live.key };
    else if (live.unresolved) {
        const asked = await withWork(found.msg, working(live.key), () => askOps(liveWith, live.key));
        if (!still(found, token, epoch, rev)) return { ok: false, stale: true };
        if (!asked.ok) return failCandidate(found, 'fields', live.key, asked, name);
        liveBody = packAsked(asked, live.key);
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
    const out = [];
    for (const m of chat ?? []) {
        const active = m?.swipe_id ?? 0;
        for (const s of liveNpcStamps(m, active, { off: true })) { // D3: a v1 owner is never replayed into a preview
            if (s.id === npc && isOwnerStamp(s) && (s.swipe ?? 0) === active) out.push(s);
        }
    }
    return out;
}

function replayKeys(chat, stamp, candidate, elapsed) {
    const ordered = personOps(chat, stamp.id);
    const { lastingWith, liveWith } = previewOps(ordered, candidate, stamp.owner, stamp.start, elapsed);
    const pin = readBaselineMap(chat)[stamp.id] ?? candidate?.baseline ?? { body: '', outfit: '' };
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
            let now = replayKeys(chat, s, c, elapsed);
            if (now.lasting === c.lastingKey && now.live === c.liveKey) continue;
            s.decisionRev += 1;
            touched.add(m);
            const rebased = ownFieldRebase(chat, s, c, elapsed);
            if (rebased) { now = replayKeys(chat, s, rebased, elapsed); if (now.lasting === rebased.lastingKey && now.live === rebased.liveKey) continue; }
            s.candidate = { ...(rebased ?? c), phase: 'working', lastingPreview: null, livePreview: null, lastingKey: '', liveKey: '' };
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
        if (now.lasting !== c.lastingKey || now.live !== c.liveKey) c = ownFieldRebase(chat, stamp, c, payload.elapsed) ?? c;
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
            : { kind: 'appearance', op: c.op || stamp.op || 'set', target: c.target || stamp.target || 'appearance.notes', text: (c.text ?? stamp.text ?? '') || ((c.op || stamp.op || 'set') === 'set' && (c.target || stamp.target || 'appearance.notes') === 'appearance.notes' ? (c.lastingPreview?.body ?? c.lastingPreview?.appearance?.notes ?? '') : ''), where: c.where ?? stamp.where ?? '', intent: c.intent ?? '', result: c.result, why: c.why || '', ...(c.edited ? { edited: true } : {}) };
        if (c.edited) stamp.by = 'player';
        stamp.kind = stamp.committed.kind;
        stamp.lasts = lasts;
        stamp.contentId = contentIdOf(stamp.committed, stamp.start, stamp.lasts);
        stamp.candidate = null;
        const swipe = msg.swipe_id ?? stamp.swipe ?? 0;
        if (c.op === 'full' || stamp.op === 'full') {
            writeCompose(msg, swipe, { npc: stamp.id, kind: 'full', key: c.lastingKey, inputsKey: c.lastingKey, appearance: c.lastingPreview.appearance, result: c.lastingPreview.appearance });
            if (c.liveKey !== c.lastingKey) writeCompose(msg, swipe, { npc: stamp.id, kind: 'full', key: c.liveKey, inputsKey: c.liveKey, appearance: c.livePreview.appearance, result: c.livePreview.appearance });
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
        else if (stamp.type === 'npc_fact' && payload.text) stamp.text = payload.text;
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
    const next = { ...c, fields: touched.join(','), layer, why: 'text edited by you', edited: true };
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

/**
 * After the surviving set changes, store a compose record for an unknown combination.
 * Does not create an owner. A known key is left alone.
 */
async function askFull(name, baseline, timeout) {
    const { baseReply } = await model();
    const base = JSON.stringify({
        appearance: appearanceBaseOf(baseline).appearance,
        worn: appearanceBaseOf(baseline).worn,
        carried: appearanceBaseOf(baseline).carried,
        outfitNote: appearanceBaseOf(baseline).outfitNote,
    }, null, 2);
    return askTried('appearance full', {
        prompt: maskForModel(P('npc.appearance_rebuild', { name: name || 'them', fields: 'appearance', base, intents: 'full-scope rewrite', reply: baseReply('json') })),
        systemPrompt: P('npc.appearance_rebuild_system', { reply: baseReply('json'), fields: 'appearance', rules: P('npc.appearance_rules') }),
        responseLength: 800,
    }, { timeout, read: raw => {
        const classified = classifyFullReply(raw);
        if (classified.kind !== 'ok') return classified;
        return { ok: true, appearance: classified.answer, outfit: classified.outfit };
    } });
}

export async function recompose(chat, { npc, at = null, baseline, name, elapsed, timeout = FILL_TIMEOUT_MS } = {}) {
    const ops = liveOps(personOps(chat, npc), elapsed);
    const base = appearanceBaseOf(baseline);
    const key = fieldKeyOf(base, ops);
    const records = composeRecords(chat);
    const view = textOf(base, ops, records, elapsed);
    const msg = Number.isInteger(at) && chat?.[at] ? chat[at] : chat?.at?.(-1);
    if (!msg) return { ok: false, error: 'no message' };
    const hostSwipe = msg.swipe_id ?? 0;
    if (!ops.length || !view.unresolved) return { ok: true, key: view.key || key, called: false, msg };
    if (exhausted(chat, npc, view.key || key, 'fields')) return { ok: false, key: view.key || key, error: 'failed', skipped: true, msg };
    const isFull = (ops ?? []).some(o => (ownerToOp(o) || o)?.op === 'full');
    const asked = await withWork(msg, { id: npc, npc, key: view.key || key, part: 'fields', name: name || '' }, () => isFull ? askFull(name, base, timeout) : askLightNotes(name, base, ops, timeout));
    if (!asked.ok) {
        setJob(msg, hostSwipe, { npc, key: view.key || key, part: 'fields', name: name || '', status: 'failed', kind: asked.kind || 'malformed', reason: asked.reason || 'the answer was not usable' });
        return { ok: false, key: view.key || key, error: asked.reason, msg };
    }
    if (isFull) {
        const appearance = asked.appearance ?? { gist: asked.looks, notes: asked.body, ...(asked.appearance || {}) };
        const cacheKey = fullSetKey((ops ?? []).map(o => ownerToOp(o) || o).filter(Boolean)) || (view.key || key);
        writeCompose(msg, hostSwipe, { npc, kind: 'full', key: cacheKey, inputsKey: cacheKey, appearance, result: appearance, outfit: asked.outfit });
    } else if (asked.notes || asked.body) {
        // Light-edit: stamp the notes text onto any empty set on appearance.notes so replay does not call again.
        for (const o of ops ?? []) {
            const c = o.committed;
            if (c && c.op === 'set' && (c.target === 'appearance.notes' || c.target === 'notes') && !String(c.text ?? '').trim())
                c.text = asked.notes ?? asked.body;
        }
    }
    clearJob(msg, hostSwipe, npc, view.key || key, 'fields');
    return { ok: true, key: isFull ? (fullSetKey((ops ?? []).map(o => ownerToOp(o) || o).filter(Boolean)) || (view.key || key)) : (view.key || key), called: true, msg };
}


/** One small model call: a new Looks line from the current features (stale-gist rewrite). */
export async function askRewriteGist(name, { gist = '', features = {}, notes = '' } = {}, timeout = FILL_TIMEOUT_MS) {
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
export async function askSplitFeatures({ name = '', notes = '', features = {} } = {}, timeout = FILL_TIMEOUT_MS) {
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

/** Looks is engine-assembled (M2); there is no looks_summary call. */
async function ensureLooks() {}


export { personOps, askFields, askLooks, writeCompose, setJob, clearJob, exhausted };
