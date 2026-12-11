// The card action layer: one table of handlers per card type, and the stale check every async action passes through.
// A card's ticket is taken when the card is drawn (what the player saw); an async action (again, scope, rewrite,
// approve, save) without one is refused, and a ticket that no longer matches writes nothing. Handlers re-check the
// ticket after their own awaits where the engine call below them does not already (carriers' flag tickets, the person
// candidate's token/epoch/revision).
import { once } from './notices.mjs';
import { cancelCall } from './dig.mjs';
import { editLib } from './cardlib.mjs';
import { NPC_KEY, foundEditOk, gotFromRecord, npcAt, rememberRecord, stampSig } from './npc.mjs';
import { normName } from './shared.mjs';
import { decideNpc } from './owners.mjs';
import { currentLocation } from './doors.mjs';
import { FLAG_KEY, PATCH_KEY, WAITCARD_KEY, broadcastMapState, ctx, hooks } from './index.js';
import { analyzeFlag, isCarrier, removeFromCard, swapRewrite } from './carriers.mjs';
import { discardWait, keepWait, renderPatchCards } from './waits.mjs';
import { discardFlag, keepFlag, runTracker, syncSwipeExtra, undoFlag, unmergeFlag } from './discovery.mjs';
import { TRACKED_KEY, trackFailure, trackMark, trackerKey } from './tracker.mjs';
import { retryPlaceRebuild } from './placerevert.mjs';
import { isPlaceExpiryNotice, keepExpiryEdit, keptForGood, openEditor, openForms, saveKeptEdit, toggleFromCard } from './patches.mjs';
import { getStoredLocation } from './doors.mjs';
import { REMEMBER_KEY, appearJobs, applyFacts, castPack, npcClock, npcEnv, refreshLivePlaces, discardRemember, editExpiryRevert, putBackHeld, editKeptAppearance, endEffectNow, undoEffectEnd, keepRemember, rememberWith, retryAppearance, retryRemember, cancelRemember, settleNpc } from './scene.mjs';
import { isPersonExpiryNotice } from './npcexpiry.mjs';
import { npc as Npc } from './shared.mjs';
import { retrySchedule, scheduleErrors, scheduleWarnings, scheduleWith } from './schedulepick.mjs';

/** Actions that ask the model or write a decision: each must carry its card's ticket. */
export const ASYNC_ACTIONS = new Set(['again', 'scope', 'rewrite', 'approve', 'save', 'cancel']);
const swipeOf = m => m?.swipe_id ?? 0;
const E = () => editLib();
/** The card's editor: the chat card's open editor, or the values a map-window card sent with its click. */
const vals = t => t.values ?? E()?.editorValues(t.key) ?? { intent: '', fields: {}, dirty: [] };
const isOpen = t => (t.values ? true : !!E()?.editorOpen(t.key));

const stampTicket = (type, id, msg, s, key) => {
    const swipe = swipeOf(msg), rev = s.decisionRev ?? 1, off = s.off === true, sig = JSON.stringify([s.text, s.note, s.reason, s.line, s.place, s.pending]);
    return { type, id, msg, s, key, rev,
        still: () => ctx().chat?.[id] === msg && (msg.extra?.[NPC_KEY] ?? []).includes(s) && swipeOf(msg) === swipe && (s.decisionRev ?? 1) === rev && (s.off === true) === off && JSON.stringify([s.text, s.note, s.reason, s.line, s.place, s.pending]) === sig };
};
/** What makes each type's card current. ctx: what the card was drawn from. */
const TICKETS = {
    place({ id }) {
        const msg = ctx().chat?.[id], f = msg?.extra?.[FLAG_KEY], swipe = swipeOf(msg), pr = f?.proposal ?? null;
        // Stale once the proposal it was drawn for is replaced (a switch, Check again, Rewrite with this): a click on an older
        // drawing must not approve or switch text the player has not seen.
        return { type: 'place', id, msg, f, key: `${id}|flag`, still: () => ctx().chat?.[id] === msg && msg?.extra?.[FLAG_KEY] === f && !!f && swipeOf(msg) === swipe && f.status !== 'kept' && f.status !== 'discarded' && (f.proposal ?? null) === pr };
    },
    person({ msg, s, who }) {
        const rev = s.decisionRev ?? 1, token = s.candidate?.token ?? null, swipe = swipeOf(msg);
        return { type: 'person', msg, s, who, rev, token, identity: s.identity, key: `${s.identity?.owner}|npcedit`,
            still: () => (msg.extra?.[NPC_KEY] ?? []).includes(s) && (s.decisionRev ?? 1) === rev && swipeOf(msg) === swipe && (s.candidate?.token ?? null) === token };
    },
    /** A Remember card: current while it is the same card, still in review on the same swipe, showing the same proposal. */
    remember({ id, msg, card }) {
        const swipe = swipeOf(msg), proposal = card.proposal ?? null;
        return { type: 'remember', id, msg, card, proposal, key: `${id}|remember`,
            still: () => ctx().chat?.[id] === msg && msg.extra?.[REMEMBER_KEY] === card && card.status === 'review' && swipeOf(msg) === swipe && (card.proposal ?? null) === proposal };
    },
    /** A kept map change: current while it is still on its message, same swipe, unedited and on/off as drawn. */
    placeKept({ id, msg, p }) {
        const swipe = swipeOf(msg), sig = JSON.stringify(p.ops ?? []), off = p.off === true;
        return { type: 'placeKept', id, msg, p, key: `${id}|${p.id}`,
            still: () => ctx().chat?.[id] === msg && (msg.extra?.[PATCH_KEY] ?? []).includes(p) && swipeOf(msg) === swipe && JSON.stringify(p.ops ?? []) === sig && (p.off === true) === off };
    },
    /** A person note or a found row: current while the stamp is still on its message, same swipe, same revision and on/off. */
    personNote({ id, msg, s, key }) { return stampTicket('personNote', id, msg, s, key); },
    found({ id, msg, s, key }) { return stampTicket('found', id, msg, s, key); },
    /** A narrator wait card: current while that card is still on its message, on the same swipe. */
    wait({ id, msg }) {
        const wc = msg?.extra?.[WAITCARD_KEY], swipe = swipeOf(msg);
        return { type: 'wait', id, msg, wc, key: `${id}|wait`, still: () => ctx().chat?.[id] === msg && msg.extra?.[WAITCARD_KEY] === wc && !!wc && swipeOf(msg) === swipe };
    },
    /** An appearance rebuild job: current while the same job is still failed on that message and swipe. */
    job({ id, msg, job }) {
        const swipe = swipeOf(msg), same = j => j.id === job.id && j.key === job.key && j.status === job.status && (j.token ?? null) === (job.token ?? null);
        // A working job (a no-timeout run: only Cancel, which asks the call itself) is current while its message is.
        return { type: 'job', id, msg, job, key: `${id}|job|${job.id}|${job.key}`, still: () => ctx().chat?.[id] === msg && swipeOf(msg) === swipe && (job.status === 'working' || appearJobs(msg).some(same)) };
    },
    /** The failed after-reply check (its answer could not be read): current while that failed read is still the one shown. */
    track({ id, msg, working = false }) {
        const swipe = swipeOf(msg), mark = msg?.extra?.[TRACKED_KEY] ?? null;
        return { type: 'track', id, msg, mark, swipe, key: `${id}|track`, still: () => ctx().chat?.[id] === msg && swipeOf(msg) === swipe && (working ? trackMark(msg) === 'tracking' : !!mark && trackFailure(msg) === mark) };
    },
    /** An expiry notice: current while that notice is still at its place in the chat, on the same swipe. */
    expiry({ id, msg, key, kind, person = null, got = null, host = null, job = null, jobs = null, cancels = [], held = [] }) {
        const swipe = swipeOf(msg);
        const here = () => ctx().chat?.[id] === msg && swipeOf(msg) === swipe;
        // With failed rebuilds on it (Check again): also current only while those jobs are still failed on their message.
        const list = jobs ?? (job ? [job] : []);
        const hostMsg = host != null ? ctx().chat?.[host] : null;
        const failing = () => !list.length || (ctx().chat?.[host] === hostMsg && list.some(f => appearJobs(hostMsg).some(j => j.id === f.id && j.key === f.key && j.status === 'failed')));
        return { type: 'expiry', id, msg, key, kind, person, got, host, job, jobs: list, cancels, held,
            still: kind === 'person' ? () => here() && isPersonExpiryNotice(msg) && failing() : () => here() && isPlaceExpiryNotice(msg) && failing() };
    },
};
/** The ticket for a card of `type`, taken as it is drawn. */
export function ticketFor(type, c) { return TICKETS[type]?.(c) ?? null; }

/** A hand edit in an open editor that a scope switch would drop: changed boxes, or a changed map form. */
export function handEdited(key, form = null) {
    const typed = E()?.dirtyFields?.(key)?.length > 0;
    const ops = !!form && form.startOps != null && JSON.stringify(form.getOps()) !== form.startOps;
    return typed || ops;
}

// ---- place (area flag) cards
async function switchRewrite(t, to) {
    const { id, key } = t, form = openForms.get(key);
    if (handEdited(key, form) && !(await hooks.confirm(`Switch to ${to === 'full' ? 'a full rewrite' : 'a light touch'}? It rewrites the suggested change's text and drops the edits you made in the editor.`))) return 'cancelled';
    openForms.delete(key); E()?.closeCardEditor(key);
    return once(`flag-rewrite:${id}`, () => swapRewrite(id, to));
}
const closePlace = t => { openForms.delete(t.key); E()?.closeCardEditor(t.key); };
const place = {
    again: t => once(`flag-retry:${t.id}`, () => { closePlace(t); return analyzeFlag(t.id); }),
    edit: t => openEditor(t.key, t.f.proposal.ops, { loc: Object.keys(t.f.proposal.before ?? {})[0] ?? getStoredLocation() ?? '' }),
    close: t => { closePlace(t); renderPatchCards(); },
    scope: (t, a) => switchRewrite(t, a.to),
    'extra:newroom': t => unmergeFlag(t.id),
    rewrite: t => { const note = String(vals(t).intent ?? '').trim(); closePlace(t); return once(`flag-retry:${t.id}`, () => analyzeFlag(t.id, { note })); },
    approve: async t => { await keepFlag(t.id); if (t.f.status === 'kept') E()?.closeCardEditor(t.key); },
    discard: t => { closePlace(t); return discardFlag(t.id); },
};

// ---- person (appearance) cards
const chat = () => ctx().chat ?? [];
async function personDone(msg, facts = false) { syncSwipeExtra(msg); await ctx().saveChat?.(); if (facts) await applyFacts(); renderPatchCards(); broadcastMapState(); }
/** Check again, the scope switch and Rewrite with this: the same change asked again, through settleNpc like every
 *  person action (the edit, then a refill from the pinned baseline at the current clock). */
const askAgain = (t, key, over = {}) => once(`${key}:${t.identity?.owner}`, async () => {
    const c = t.s.candidate;
    const res = await settleNpc(chat(), t.identity, t.rev, 'edit', { intent: c?.intent, layer: c?.layer, fields: c?.fields, lasts: c?.proposedLasts, scope: c?.scope, ...over });
    syncSwipeExtra(t.msg);
    return res;
});
/** The person scope switch: hand-typed text in the open editor would be replaced, so ask first (then it goes). */
async function personScope(t, to) {
    if (handEdited(t.key) && !(await hooks.confirm(`Switch to ${to === 'heavy' ? 'a full rewrite' : 'a light touch'}? It rewrites the ${/^\s*(body|outfit)\s*$/i.test(t.s.candidate?.fields ?? '') ? t.s.candidate.fields.trim().toLowerCase() : 'body and outfit'} again and drops the text you typed in the editor.`))) return 'cancelled';
    E()?.closeCardEditor(t.key);
    return askAgain(t, 'own-scope', { scope: to });
}
const person = {
    again: t => askAgain(t, 'own-re'),
    edit: t => { E()?.openCardEditor(t.key); renderPatchCards(); },
    close: t => { E()?.closeCardEditor(t.key); renderPatchCards(); },
    scope: (t, a) => personScope(t, a.to),
    rewrite: t => { const intent = String(vals(t).intent ?? '').trim() || t.s.candidate?.intent; E()?.closeCardEditor(t.key); return askAgain(t, 'own-edit', { intent }); },
    approve: t => once(`own-ok:${t.identity?.owner}`, async () => {
        const open = isOpen(t);
        let edited = null;
        if (open) {
            const v = vals(t).fields;
            edited = { lasting: {}, live: {} };
            for (const [k, val] of Object.entries(v)) { const [part, field] = k.split('.'); if (edited[part]) edited[part][field] = val; }
        }
        const res = await settleNpc(chat(), t.identity, t.rev, 'approve', { token: t.token, ...(edited ? { edited } : {}) });
        if (res?.ok) E()?.closeCardEditor(t.key);
        else if (res?.error && edited) toastr.warning(`WorldScrawl: ${res.error}`);
        await personDone(t.msg, true);
        return res;
    }),
    discard: t => once(`own-no:${t.identity?.owner}`, async () => {
        E()?.closeCardEditor(t.key);
        await settleNpc(chat(), t.identity, t.rev, 'discard', {});
        await personDone(t.msg, true);
    }),
    // A kept change: Approve edited saves the typed Notes/Outfit (no model call). An intent-only edit updates the label, not a rewrite.
    save: t => once(`own-save:${t.identity?.owner}`, async () => {
        const s = t.s, v = vals(t) ?? { intent: '', fields: {}, dirty: [] }, dirty = new Set(v.dirty);
        let res;
        if (s.type === 'npc_baseline' || s.committed?.kind === 'baseline') {
            const field = s.committed?.field || 'body', text = String(v.fields[field] ?? '').trim();
            res = dirty.has(field) && text ? await settleNpc(chat(), t.identity, t.rev, 'edit', { field, text, lasts: s.lasts }) : { ok: false, error: 'Nothing changed. Type in the box, or press Close editor.' };
        } else {
            const typed = Object.fromEntries(['body', 'outfit'].filter(f => dirty.has(f)).map(f => [f, String(v.fields[f] ?? '')]));
            const intent = dirty.has('_intent') ? String(v.intent ?? '').trim() : '';
            res = Object.keys(typed).length ? await editKeptAppearance(chat(), t.identity, t.rev, { intent, typed })
                : intent ? await editKeptAppearance(chat(), t.identity, t.rev, { intent })
                : { ok: false, error: 'Nothing changed. Type in a box, or press Close editor.' };
        }
        if (res?.ok) E()?.closeCardEditor(t.key);
        else if (res?.error) toastr.warning(`WorldScrawl: ${res.error}`);
        await personDone(t.msg, true);
        return res;
    }),
    // LD-20 item 9: End now stops a temporary change at the latest message; Undo end takes that end back.
    end: t => once(`npc-end:${t.identity?.owner}`, () => endEffectNow(chat(), t.identity)),
    unend: t => once(`npc-unend:${t.identity?.owner}`, () => undoEffectEnd(chat(), t.identity)),
    off: t => once(`npc-off:${t.identity?.owner}`, () => settleNpc(chat(), t.identity, t.rev, 'off', {})),
    on: t => once(`npc-on:${t.identity?.owner}`, () => settleNpc(chat(), t.identity, t.rev, 'on', {})),
    undo: t => once(`npc-undo:${t.identity?.owner}`, () => { E()?.closeCardEditor(t.key); return settleNpc(chat(), t.identity, t.rev, 'undo', {}); }),
};

// ---- expiry notices (a person's or a place's temporary change ran out)
const expiry = {
    // A failed rebuild of what it went back to: the job card's Check again, on the message the rebuild ran on.
    // Several failed place texts on one card: one Check again asks again for each, one after another.
    again: async t => { let r = null; const noTimeout = t.jobs.some(patient); for (const j of t.jobs) r = await againJob(t.host, j, noTimeout); return r; },
    cancel: async t => { for (const k of t.cancels ?? []) await cancelCall(k); },
    edit: t => {
        if (t.kind === 'person') { E()?.openCardEditor(t.key); renderPatchCards(); return; }
        return openEditor(t.key, keptForGood(t.got?.ran), { loc: t.got?.address ?? '' });
    },
    close: t => { openForms.delete(t.key); E()?.closeCardEditor(t.key); renderPatchCards(); },
    // M3a: Put it back: the worn items this notice kept off go back on, for good, from the notice on (over what is there now).
    'extra:putback': t => once(`expiry-putback:${t.key}`, async () => {
        const res = await putBackHeld(chat().indexOf(t.msg), t.person?.id, t.held ?? []);
        if (res?.error) toastr.warning(`WorldScrawl: ${res.error}`);
        await personDone(t.msg, true);
        return res;
    }),
    save: t => once(`expiry-ok:${t.key}`, async () => {
        const note = String(vals(t).intent ?? '').trim();
        if (t.kind === 'place') {
            const res = await keepExpiryEdit(t.id, t.key, note, t.still, t.got?.item ?? null);
            if (res?.ok) E()?.closeCardEditor(t.key);
            else if (res?.error) toastr.warning(`WorldScrawl: ${res.error}`);
            return res;
        }
        const v = vals(t).fields ?? {};
        const res = await editExpiryRevert(chat().indexOf(t.msg), t.person.id, { body: v.body, outfit: v.outfit });
        if (res?.ok) E()?.closeCardEditor(t.key);
        else if (res?.error) toastr.warning(`WorldScrawl: ${res.error}`);
        await personDone(t.msg, true);
        return res;
    }),
};

// ---- the Remember card
const remember = {
    // A failed card that timed out (or that you cancelled) is asked again with no timeout; the call runs on and the card shows Cancel.
    again: t => once(`remember-retry:${t.id}`, async () => { E()?.closeCardEditor(t.key); retryRemember(t.id, { noTimeout: !!(t.card.proposal?.timedOut || t.card.proposal?.cancelled) }); }),
    cancel: t => once(`remember-cancel:${t.id}`, () => cancelRemember(t.id)),
    edit: t => { E()?.openCardEditor(t.key); renderPatchCards(); },
    close: t => { E()?.closeCardEditor(t.key); renderPatchCards(); },
    // Rewrite with this: the Change note, and every field the player typed stays exactly; the model fills only the rest.
    rewrite: t => once(`remember-retry:${t.id}`, async () => {
        const v = vals(t) ?? { intent: '', fields: {}, dirty: [] };
        const keep = Object.fromEntries(v.dirty.filter(k => k !== '_intent' && !isScheduleBox(k)).map(k => [k, v.fields[k]]));
        E()?.closeCardEditor(t.key);
        await retryRemember(t.id, { hint: String(v.intent ?? '').trim(), keep });
    }),
    // Check schedule again: only the daily pattern question, asked again (the open editor's clean boxes follow the answer).
    'extra:schedule': t => once(`remember-sched:${t.id}`, async () => { await retrySchedule(t.id); }),
    approve: async t => {
        if (!isOpen(t)) return keepRemember(t.id);
        const v = vals(t);
        const built = t.proposal?.got ? rememberWith(t.proposal.got, v.fields, v.dirty) : { error: 'The card is not ready yet.' };
        if (built.error) { toastr.warning(`WorldScrawl: ${built.error}`); return { ok: false, error: built.error }; }
        // Typed schedule boxes: read against the live map with no model call; a bad name stays on the card, nothing is saved.
        const boxes = v.dirty.filter(isScheduleBox);
        const sched = boxes.length ? scheduleWith(t.card.schedule?.pick ?? null, v.fields, boxes) : null;
        if (sched?.error) { scheduleErrors.set(t.key, sched.error); toastr.warning(`WorldScrawl: ${sched.error}`); renderPatchCards(); return { ok: false, error: sched.error }; }
        scheduleErrors.delete(t.key);
        scheduleWarnings.delete(t.key);
        if (sched?.warnings?.length) { scheduleWarnings.set(t.key, sched.warnings.join('; ')); toastr.warning(`WorldScrawl: Schedule: ${sched.warnings.join('; ')}`); }
        E().closeCardEditor(t.key);
        return keepRemember(t.id, { card: built.got, ...(sched ? { schedule: sched.pick } : {}) });
    },
    discard: t => { E()?.closeCardEditor(t.key); return discardRemember(t.id); },
};

const isScheduleBox = k => Npc.SCHEDULE_FIELDS.some(([f]) => f === k);

// ---- kept map changes (Edit opens the same map form + Change: as the review card; no editor tab)
const closeKept = t => { openForms.delete(t.key); E()?.closeCardEditor(t.key); };
const placeKept = {
    edit: t => openEditor(t.key, t.p.ops, { loc: '' }),
    close: t => { closeKept(t); renderPatchCards(); },
    save: t => once(`map-save:${t.key}`, async () => {
        const form = openForms.get(t.key);
        if (!form) return { ok: false };
        const note = String(vals(t).intent ?? '').trim();
        const r = await saveKeptEdit(t.id, t.p.id, form, { note: note !== String(t.p.note ?? '') ? note : '', still: t.still });
        if (r?.ok) E()?.closeCardEditor(t.key);
        return r;
    }),
    off: t => once(`map-off:${t.id}:${t.p.id}`, () => toggleFromCard(t.id, t.p.id)),
    on: t => once(`map-on:${t.id}:${t.p.id}`, () => toggleFromCard(t.id, t.p.id)),
    undo: t => once(`map-undo:${t.id}:${t.p.id}`, () => {
        closeKept(t);
        if (isCarrier(t.msg)) return removeFromCard(t.id, t.p.id);
        const f = t.msg.extra?.[FLAG_KEY];
        if (f) f.patch = t.p.id; else t.msg.extra[FLAG_KEY] = { patch: t.p.id };
        return undoFlag(t.id);
    }),
};

// ---- person notes (fact, memory, disposition, a remembered person, automatic rows) and a pending fact
async function noteDone(msg) { syncSwipeExtra(msg); await ctx().saveChat?.(); await applyFacts(); renderPatchCards(); broadcastMapState(); }
const NOTE_KEYS = { npc_fact: 'text', npc_memory: 'note', npc_disposition: 'reason' };
/** off / on / undo through settleNpc (a stamp from before owners has no identity: changed in place). */
const settleNote = (t, action) => once(`npc-${action}:${t.key}`, async () => {
    const s = t.s, msg = t.msg;
    E()?.closeCardEditor(t.key);
    const res = s.identity ? await settleNpc(chat(), s.identity, t.rev, action, { elapsed: npcClock(chat(), Math.max(0, chat().length - 1)).elapsed }) : { ok: false };
    if (!res.ok && !s.identity && action === 'undo') {
        msg.extra[NPC_KEY] = (msg.extra[NPC_KEY] ?? []).filter(x => x !== s);
        if (!msg.extra[NPC_KEY].length) delete msg.extra[NPC_KEY];
    } else if (!res.ok && !s.identity && (action === 'off' || action === 'on')) s.off = action === 'off';
    await noteDone(msg);
    return res;
});
/** The note's typed edit: {payload for decideNpc 'edit'} or {error}. */
function noteEdit(s, v) {
    if (s.type === 'npc_create') {
        const built = rememberWith(gotFromRecord(s.record), v.fields, v.dirty);
        if (built.error) return { error: built.error };
        return { payload: { record: rememberRecord(built.got) } };
    }
    const k = NOTE_KEYS[s.type], text = String(v.fields[k] ?? '').trim();
    if (!k) return { error: 'This note has nothing to edit.' };
    if (!text && s.type !== 'npc_disposition') return { error: 'Type the note, or press Undo to remove it.' };
    return { payload: { [k]: text } };
}
const personNote = {
    edit: t => { E()?.openCardEditor(t.key); renderPatchCards(); },
    close: t => { E()?.closeCardEditor(t.key); renderPatchCards(); },
    save: t => once(`npc-save:${t.key}`, async () => {
        const v = vals(t) ?? { fields: {}, dirty: [] };
        if (!v.dirty.length) { E()?.closeCardEditor(t.key); renderPatchCards(); return { ok: true, same: true }; }
        const ed = noteEdit(t.s, v);
        if (ed.error) { toastr.warning(`WorldScrawl: ${ed.error}`); return { ok: false, error: ed.error }; }
        if (t.s.type === 'npc_fact') delete t.s.lasts; // a fact has no end: an edit never keeps a duration
        const res = t.s.identity ? decideNpc(chat(), t.s.identity, t.rev, 'edit', ed.payload) : applyNote(t.s, ed.payload);
        if (res?.ok) E()?.closeCardEditor(t.key);
        await noteDone(t.msg);
        return res;
    }),
    // A pending fact: Approve (edited) adds it for good with the words in the box; Discard drops it. Facts have no end.
    approve: t => once(`npc-ok:${t.key}`, async () => {
        const s = t.s;
        if (s.type === 'npc_fact') delete s.lasts;
        if (isOpen(t)) {
            const v = vals(t), k = NOTE_KEYS[s.type] ?? 'text', text = String(v.fields[k] ?? '').trim();
            if (text) s[k] = text;
            E().closeCardEditor(t.key);
        }
        delete s.pending;
        s.decisionRev = (s.decisionRev ?? 1) + 1;
        await noteDone(t.msg);
        return { ok: true };
    }),
    discard: t => once(`npc-no:${t.key}`, async () => {
        E()?.closeCardEditor(t.key);
        t.msg.extra[NPC_KEY] = (t.msg.extra[NPC_KEY] ?? []).filter(x => x !== t.s);
        if (!t.msg.extra[NPC_KEY].length) delete t.msg.extra[NPC_KEY];
        await noteDone(t.msg);
        return { ok: true };
    }),
    off: t => settleNote(t, 'off'),
    on: t => settleNote(t, 'on'),
    undo: t => settleNote(t, 'undo'),
};
/** A stamp from before owners (no identity): the edit is written on it directly. */
function applyNote(s, payload) {
    if (payload.card) Object.assign(s, payload.card);
    else Object.assign(s, payload);
    return { ok: true };
}

// ---- a found row: Edit is the room box (an address, or a room's name on the live map)
const found = {
    edit: t => { E()?.openCardEditor(t.key); renderPatchCards(); },
    close: t => { E()?.closeCardEditor(t.key); renderPatchCards(); },
    save: t => once(`found-save:${t.key}`, async () => {
        const s = t.s, typed = String(vals(t).fields.place ?? '').trim();
        await refreshLivePlaces();
        const loc = await currentLocation();
        if (!t.still()) { renderPatchCards(); return { ok: false, stale: true }; }
        const env = npcEnv(chat(), loc), n = npcAt(chat(), t.id, castPack()?.npcs ?? [], s.id), pk = castPack();
        const cands = pk?.places?.has(typed) ? [typed] : [...(pk?.places ?? [])].filter(a => normName(pk.labels?.[a] ?? '') === normName(typed));
        const tries = (cands.length ? cands : [typed]).map(a => foundEditOk(n, s.where ?? '', a, env));
        const j = tries.find(x => x.ok) ?? tries[0];
        if (!j.ok) { toastr.warning(`WorldScrawl: ${j.reason}`); return { ok: false, error: j.reason }; }
        const res = s.identity ? decideNpc(chat(), s.identity, t.rev, 'edit', { place: j.place }) : applyNote(s, { place: j.place });
        if (res?.ok) E()?.closeCardEditor(t.key);
        await noteDone(t.msg);
        return res;
    }),
    off: t => settleNote(t, 'off'),
    on: t => settleNote(t, 'on'),
    undo: t => settleNote(t, 'undo'),
};

// ---- a narrator wait: Edit opens the amount; Approve (edited) lets it pass; Discard lets none pass
const wait = {
    edit: t => { E()?.openCardEditor(t.key); renderPatchCards(); },
    close: t => { E()?.closeCardEditor(t.key); renderPatchCards(); },
    approve: async t => {
        const typed = isOpen(t) ? String(vals(t).fields.amount ?? '').trim() : '';
        const r = await keepWait(t.id, typed || null);
        if (!r) E()?.closeCardEditor(t.key);
        return r;
    },
    discard: t => { E()?.closeCardEditor(t.key); return discardWait(t.id); },
};
// ---- a rebuild job (a person's appearance, or a place text after a temporary change ran out): Check again asks again
// A job that timed out (or that was cancelled) is asked again with no timeout; the call runs on and the card shows Cancel.
const patient = j => j?.kind === 'timeout' || j?.kind === 'cancelled';
const againJob = (id, j, noTimeout = patient(j)) => (j.domain === 'place' ? retryPlaceRebuild(id, j.id, j.key, { noTimeout }) : retryAppearance(id, j.id, j.key, { noTimeout }));
const job = {
    again: t => againJob(t.id, t.job),
    cancel: t => (t.job.cancelKey ? cancelCall(t.job.cancelKey) : { ok: false }),
};

// ---- the failed after-reply check: Retry reads the reply once more (one call, shown on the marker as the next try)
const track = {
    // A Retry is one more read of that reply; after a timeout (or a cancel) it waits with no timeout and the card shows Cancel.
    again: t => once(`track-retry:${t.id}`, () => runTracker(t.id, { attempt: (t.mark?.tries ?? 1) + 1, noTimeout: !!(t.mark?.timedOut || t.mark?.cancelled) })),
    cancel: t => cancelCall(trackerKey(t.id, t.swipe)),
};

/** The handlers: the only per-type card code that acts. */
export const HANDLERS = { place, person, expiry, remember, placeKept, personNote, found, wait, job, track };

/**
 * Run a card action. Refuses an action the type does not have, an async action without a ticket, and any action whose
 * ticket went stale since the card was drawn (it writes nothing and returns {stale: true}).
 */
export async function runCardAction(type, id, ticket, action = {}) {
    const h = HANDLERS[type]?.[id];
    if (!h) return { ok: false, error: `${id} is not an action of ${type} cards` };
    if (ASYNC_ACTIONS.has(id) && typeof ticket?.still !== 'function') return { ok: false, error: 'no ticket' };
    if (ticket?.still && !ticket.still()) { renderPatchCards(); return { ok: false, stale: true }; }
    return h(ticket, action);
}

/**
 * A click on a map-window card (cast Changes): the same handler as the chat card, with the GUI's editor values.
 * d: {card ('person'|'personNote'|'found'), action, ref: {msg, index, owner}, seen: {rev, sig}, values, to}. A card drawn
 * before the stamp changed (another revision, edited, turned off, a new candidate) is stale and writes nothing.
 */
export async function runGuiCardAction(d) {
    const ch = ctx().chat ?? [], id = Number(d?.ref?.msg), msg = ch[id];
    const s = (msg?.extra?.[NPC_KEY] ?? [])[Number(d?.ref?.index)];
    if (!s || (s.identity?.owner ?? s.owner ?? '') !== (d.ref?.owner ?? '')) { broadcastMapState(); return { ok: false, stale: true, error: 'That change is no longer there.' }; }
    if ((d.seen?.rev ?? null) !== (s.decisionRev ?? 1) || d.seen?.sig !== stampSig(s)) { broadcastMapState(); return { ok: false, stale: true, error: 'That change moved on since the card was drawn.' }; }
    const type = d.card;
    if (!['person', 'personNote', 'found'].includes(type)) return { ok: false, error: `${type} cards are not in the map window` };
    const who = npcAt(ch, id, castPack()?.npcs ?? [], s.id)?.name || s.name || s.id;
    const key = `gui|${s.identity?.owner ?? s.owner ?? ''}`;
    const t = TICKETS[type](type === 'person' ? { msg, s, who } : { id, msg, s, key });
    if (d.values) t.values = { intent: String(d.values.intent ?? ''), fields: d.values.fields ?? {}, dirty: Array.isArray(d.values.dirty) ? d.values.dirty : [] };
    const res = await runCardAction(type, String(d.action ?? ''), t, d.to ? { to: d.to } : {});
    broadcastMapState();
    return res ?? { ok: true };
}
