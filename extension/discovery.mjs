// Moved out of index.js unchanged (see docs/CODEMAP.md).
import { castRecName, scenePositionOf, viewpointAt } from './control.mjs';
import { WAIT_TAG, parseWaitTag, normalizeWsTags, unreadTags } from './words.mjs';
import { DECIDED_KEY, noticeIdOf, markDecided } from './notices.mjs';
import { narratorNote } from './calllog.mjs';
import { render as P } from './shared.mjs';
import { NPC_KEY, NPC_WARN_KEY, FOUND_KEY, secretKey, secretKnown, factHasEnd, presentAt, framesOf, takeNameFlags, takeFoundFlags, lastsMinutes, takeNpcTags, NPC_FLAG_KEY, takeNpcFlags, takeLoreFlags, LORE_KEY, alreadyShown, appearanceIntent, judgeAppearance, npcAt, claimWarnings, OUTFIT_DROPPED_KEY } from './npc.mjs';
import { outfitData } from './outfitdata.mjs';
import { readOutfitAction } from './outfitaction.mjs';
import { USER_FLAG_NOTE, analyzeFlag, askModel, clip, loadPatchLib, parseJsonAnswer, replyAfter, storyText, suggestStart } from './carriers.mjs';
import { calendarLib, chatChanges, chatElapsed, gameDateAt, placeWeatherNow, worldCalendar } from './clock.mjs';
import { timeoutText } from './ownedcall.mjs';
import { baseReply, callTimeoutMs, duplicatePlace, gen, nearbyRooms, noteCall } from './dig.mjs';
import { api, currentLocation, ensurePrompts, getStoredLocation } from './doors.mjs';
import { chatKey } from './expiry.mjs';
import { exitsCache, exitsText, locationAt, renderAllExits, renderExitsFrom } from './footer.mjs';
import { FLAG_KEY, PATCH_KEY, WAIT_KEY, WAITCARD_KEY, broadcastMapState, ctx, isOn, lookAction, moveAction, settings } from './index.js';
import { roomOptions } from './looking.mjs';
import { matchKey, optionLines, stamp } from './movement.mjs';
import { FLAG_TAG, mapCtx, openEditor, openForms, previewOps, swipeOf } from './patches.mjs';
import { APPEAR_KEY, REMEMBER_KEY, alongScopeOf, resolveAt, addNpcStamp, applyFacts, applyFound, castPack, ensureAppearanceRebuilds, freshPersonExpiries, personExpiryTurn, invalidateAppearance, learnName, learnSaidNames, leftBehind, listedPeople, maybeSuggest, npcClock, npcEnv, refreshLivePlaces, requestLore, toolNpcStamp, withEffectRefs } from './scene.mjs';
import { decideNpc, epochOf, fillCandidate, findStamp, makeOwner, personOps } from './owners.mjs';
import { appearanceScope, fieldUnchanged, junkAppearanceIntent, normalizeAppearanceItem, opForTarget, resolveTarget } from './npceffects.mjs';
import { liveOps, messageKey, pinBaseline, readBaselineMap, reviewFields } from './replay.mjs';
import { effectWhat, trackerExpiryLines } from './npcexpiry.mjs';
import { canHear, findPerson, handleOf, markDisguisedMemory, maskForModel, shownName, storeCheck } from './names.mjs';
import { REWRITE_NOT_JUDGED, judgeRewrite } from './arearewrite.mjs';
import { withWait } from './work.mjs';
import { placeName } from './schedulepick.mjs';
import { TRACKED_KEY, TRACKER_SOURCE, alongCheck, bumpTracker, ownerCheck, trackerLeftBehind, hasTrackerCard, markTracked, markTracking, trackerKey, dropTrackerMarks, gateTracker, newSwipePending, placeDropReason, playerLineBefore, readTrackerAnswer, shouldTrackReply, trackerGen, trackerPeopleLines, trackerPrompt, trackerScrap, trackerSys } from './tracker.mjs';
import { narratorWaitAction, planWait, proposeWait, renderPatchCards, stampWait } from './waits.mjs';

/** The narrator's only tools are the movement ones (ws_look, ws_move), when moveMode is 'tools'. The after-reply tracker reports changes. */
export function toolsToRegister(s = {}, on = true) {
    if (!on) return [];
    const names = [];
    if (s.moveMode === 'tools') names.push('ws_look', 'ws_move');
    return names;
}

function registerTools(want) {
    const { registerFunctionTool } = ctx();
    const use = name => !want || want.has(name);
    if (use('ws_look')) registerFunctionTool({
        name: 'ws_look',
        displayName: 'WorldScrawl: Look',
        description: 'Get the characters\' current location in the world map: its name, description and the exits leading out of it. Use this before describing where the characters are or where they can go.',
        parameters: { $schema: 'http://json-schema.org/draft-04/schema#', type: 'object', properties: {}, required: [] },
        action: lookAction,
        formatMessage: () => 'Looking around...',
    });
    if (use('ws_move')) registerFunctionTool({
        name: 'ws_move',
        displayName: 'WorldScrawl: Move',
        description: 'Move the characters through one of the current location\'s exits when the characters travel there. Returns the new location. If the direction is not valid, returns an error with the valid directions.',
        parameters: {
            $schema: 'http://json-schema.org/draft-04/schema#',
            type: 'object',
            properties: { direction: { type: 'string', description: 'The exit direction exactly as listed by ws_look, e.g. "north" or "out".' } },
            required: ['direction'],
        },
        action: moveAction,
        formatMessage: ({ direction } = {}) => `Moving ${direction ?? ''}...`,
    });
}
let pendingWait = null; // a wait read from a reply's tag: proposed once the reply's tags are read
let pendingUserFlag = null;

// ---- Discovery rooms: a door that the room description only mentions (set dressing) is opened in the story, and the
// room behind it is added as if it had always been there: one story-made create_place (a new room with an engine-made
// id and one door pair). No lore, no rewrite of the room it opens from. Kept at once when the player or the narrator asked
// (button, /ws-change, tag, tool, [open]); a tracker discovery waits on its card for Approve unless Auto-keep is on.
export const discoverSys = () => P('discover.system', { reply: baseReply('json'), style: P('discover.style', { timeless: P('change.timeless') }) });
export const discoverPrompt = (k, { exits, near, story, start, id, note, err, existing = [] }) => P('discover.question', { existing: existing.length ? P('discover.existing', { places: optionLines(existing) }) : '', region_name: k.region_name, region_notes: k.region_notes, area_name: k.area_name, area_notes: k.area_notes,
    name: k.name, address: k.location, description: k.description, exits, near, start, end: id, story, door: note ? P('discover.door', { note: clip(note, 200) }) + '\n' : '', retry: err ? P('discover.retry', { error: err }) + '\n' : '' });
/** A discovery answer naming an existing place: one door pair (add_exit) to it. null when the answer is a new room. */
export function existingDiscovery(a, existing, from) {
    if (a?.existing == null || a.existing === '') return null;
    const key = matchKey(String(a.existing), existing.map(o => o.key));
    if (key == null) return { error: `"existing" must be one of the place keys: ${existing.map(o => o.key).join(', ') || '(none): describe a new room'}` };
    const t = x => (typeof a[x] === 'string' && a[x].trim() ? a[x].trim() : undefined);
    if (!t('direction')) return { error: '"direction" is needed' };
    return { op: { op: 'add_exit', loc: from, to: existing.find(o => o.key === key).room.address, direction: t('direction'), return_direction: t('return_direction') ?? 'out', door: a.door !== false, description: t('exit_description'), return_description: t('return_description') } };
}
async function analyzeDiscovery(id) {
    await ensurePrompts();
    const c = ctx(), chat = c.chat ?? [], msg = chat[id], f = msg?.extra?.[FLAG_KEY];
    if (f.start == null || f.start === '' || !Number.isFinite(Number(f.start))) f.start = suggestStart(chat, id, f.loc);
    f.status = 'working'; f.error = ''; delete f.proposal;
    renderPatchCards();
    try {
        const r0 = await api('/discover/context', { method: 'POST', body: JSON.stringify({ location: f.loc, ...mapCtx() }) });
        if (!r0.ok) throw new Error(r0.body?.detail?.error ?? r0.body?.detail ?? `map server answered ${r0.status}`);
        const k = r0.body;
        if (!k.expandable) { f.status = 'error'; f.error = `${k.name} can't have new rooms (it is marked "expandable": false).`; return; }
        const exits = k.exits.map(x => `${x.direction} -> ${x.to}${x.description ? `: ${x.description}` : ''}`).join('\n') || 'none';
        const near = k.neighbors.map(n => `${n.name} (${n.address}): ${clip(n.description, 300)}`).join('\n') || 'none'; // name-ok: place names
        const story = clip(storyText(chat, f.start, id), 4000);
        // Places nearby that are not connected here yet: the door may lead to one of them instead of a new room.
        const linked = new Set([k.location, ...k.neighbors.map(n => n.address), ...k.exits.map(x => x.to)]);
        const nearAll = await nearbyRooms({ address: k.location });
        const existing = roomOptions(nearAll.filter(r => !linked.has(r.address)));
        const q = err => discoverPrompt(k, { exits, near, story, start: f.start, id, note: f.note, err, existing });
        let preview = null, ops = null, err = '';
        for (let tries = 0; tries < 2 && !preview; tries++) {
            const a = parseJsonAnswer(await askModel(c, 'discovery', { prompt: q(err), systemPrompt: discoverSys(), responseLength: 500 }));
            if (!a || typeof a !== 'object') { err = 'the answer was not JSON'; continue; }
            if (a.none === true) { f.status = 'nothing'; f.error = 'the story opens no new door here'; return; }
            let ex = existingDiscovery(a, existing, k.location);
            if (ex?.error) { err = ex.error; continue; }
            const dup = !ex && typeof a.name === 'string' ? duplicatePlace(a.name, [...nearAll, ...k.neighbors.map(n => ({ address: n.address, name: n.name, steps: 1 }))], { not: [k.location] }) : null; // name-ok: place names
            if (dup && linked.has(dup.address)) { f.status = 'nothing'; f.error = `${dup.name} is already connected here, so no new room was added`; return; }
            if (dup) { const o = existing.find(e => e.room.address === dup.address); if (o) { ex = existingDiscovery({ ...a, existing: o.key }, existing, k.location); if (ex?.error) ex = null; else console.log(`[WorldScrawl] discovery: "${a.name}" is ${dup.name}, already on the map: connecting it`); } }
            // The same create_place the editor and the change call use (engine-made id, one door pair back to this room).
            ops = ex ? [ex.op] : [(await loadPatchLib()).discoverToCreate({ loc: k.location, ...Object.fromEntries(['name', 'description', 'direction', 'return_direction', 'exit_description', 'return_description'].filter(x => typeof a[x] === 'string' && a[x].trim()).map(x => [x, a[x].trim()])), ...(a.door === false ? { door: false } : {}) })];
            const r = await api('/patch/preview', { method: 'POST', body: JSON.stringify({ patch: { ops }, ...mapCtx() }) });
            if (r.ok) { preview = r.body; ops = r.body.ops ?? ops; } else err = r.body?.detail?.error ?? JSON.stringify(r.body?.detail ?? r.status);
        }
        if (!preview) { f.status = 'error'; f.error = `The new room didn't fit the map: ${err}`; return; }
        f.note = f.note || clip(preview.summary[0], 120);
        f.proposal = { ops, summary: preview.summary, relocate: preview.relocate ?? {}, inherit: preview.inherit ?? {}, names: preview.names ?? {}, before: preview.before, after: preview.after };
        f.status = 'review';
        // Asked for (button, tag, tool, [open]): added at once; its 'Map changed here' bar offers Edit / Turn off / Undo.
        // The tracker's own discovery waits for Approve on its card, unless Auto-keep is on.
        if (f.source !== TRACKER_SOURCE || settings().autoKeep) await keepFlag(id, { quiet: true });
    } catch (e) {
        f.status = 'error'; f.error = e.message;
    } finally {
        await c.saveChat?.();
        renderPatchCards();
        broadcastMapState();
    }
}

/**
 * The duplicate-room guard's "Make it a new room instead": drop the merge and put back the change's own create_place
 * ops (checked by the same preview), so a separate new room is made. Returns '' or the reason it could not.
 */
export async function unmergeFlag(id) {
    const c = ctx(), msg = c.chat?.[id], f = msg?.extra?.[FLAG_KEY], pr = f?.proposal;
    if (!pr?.unmerged?.length) return 'nothing was merged';
    const r = await api('/patch/preview', { method: 'POST', body: JSON.stringify({ patch: { ops: pr.unmerged }, ...mapCtx() }) });
    if (!r.ok) { const e = r.body?.detail?.error ?? JSON.stringify(r.body?.detail ?? r.status); toastr.warning(`WorldScrawl: the new room didn't fit the map: ${e}`); return e; }
    const b = r.body;
    f.proposal = { ops: b.ops ?? pr.unmerged, summary: [...b.summary, ...pr.merged.map(m => `Added as a new room "${m.name}" (not ${m.to_name}, which is ${m.steps} step${m.steps === 1 ? '' : 's'} away).`)], relocate: b.relocate, inherit: b.inherit ?? {}, names: b.names ?? {}, before: b.before, after: b.after, newRoom: pr.merged.map(m => m.name) };
    openForms.delete(`${id}|flag`);
    noteCall(id, { kind: 'duplicate-room guard', status: 'ok', reason: `player chose a new room instead of ${pr.merged.map(m => m.to_name).join(', ')}` });
    await c.saveChat?.(); renderPatchCards();
    return '';
}

/**
 * Flag message `id` as the place where a map change settled, and start the review. The one door for every trigger
 * (button, tool, tag, /ws-change, and future engine actions): opts {note, hint, start, source}.
 */
export async function flagMessage(id, { note = '', hint = '', start = null, source = 'button', kind = '', rewrite = '', why = '', raw = null } = {}) {
    if (!isOn()) return 'WorldScrawl is off in this chat.';
    const c = ctx(), chat = c.chat ?? [];
    id = Number(id);
    const msg = chat[id];
    if (!msg || (msg.is_system && !msg.extra?.worldscrawl_notice)) return 'Pick a story message to flag.';
    msg.extra = msg.extra ?? {};
    if (msg.is_user && source === 'button') { // the change call reads the story up to the narrator's reply: flag that reply, from this message on
        const r = replyAfter(chat, id);
        if (r >= 0) return flagMessage(r, { note, hint, start: id, source, kind });
        msg.extra[FLAG_KEY] = { swipe: swipeOf(msg), loc: locationAt(id) ?? null, source, start: id, status: 'user' };
        pendingUserFlag = { chat: chatKey(), start: id, note, hint };
        renderPatchCards();
        return USER_FLAG_NOTE;
    }
    let loc = null, err = '';
    try { await loadPatchLib(); loc = locationAt(id) ?? (await currentLocation())?.address ?? null; } catch (e) { console.error('[WorldScrawl] map flag', e); err = e?.message || String(e); }
    msg.extra[FLAG_KEY] = { swipe: swipeOf(msg), loc, note: clip(note, 200), hint: clip(hint, 80), source, start: start ?? suggestStart(chat, id, loc), status: err ? 'error' : 'working', ...(err ? { error: err } : {}), ...(kind === 'discover' ? { kind } : flagRewrite(source, rewrite, why)), ...(raw && source === TRACKER_SOURCE ? { trackerPlace: raw } : {}) };
    try { await c.saveChat?.(); } catch (e) { console.error('[WorldScrawl] save', e); }
    if (err) { renderPatchCards(); return `Map change failed: ${err}`; }
    analyzeFlag(id).catch(e => { const f = msg.extra?.[FLAG_KEY]; if (f) { f.status = 'error'; f.error = e?.message || String(e); } console.error('[WorldScrawl] map flag', e); renderPatchCards(); });
    return kind === 'discover' ? 'Adding the room behind that door…' : 'Checking what changed on the map…';
}
globalThis.worldscrawlFlag = flagMessage;
/** Light touch or full rewrite for a new place flag: the tracker's pick, else light. A tracker answer without a clear one
 *  says it was not judged (the change is still made as a light touch, the default, and the switch offers a full rewrite);
 *  a flag the player or narrator raised (button, /ws-change, tag, tool) is a plain light touch. */
function flagRewrite(source, rewrite, why) {
    const j = judgeRewrite(rewrite, why);
    if (j.rewrite) return { rewrite: j.rewrite, ...(j.why ? { why: clip(j.why, 200) } : {}) };
    return { rewrite: 'light', ...(source === TRACKER_SOURCE ? { why: REWRITE_NOT_JUDGED } : {}) };
}

/** Keep: stamp the proposed patch on the message (the only thing that changes the map). */
async function keepFlag(id, { quiet = false } = {}) {
    const c = ctx(), chat = c.chat ?? [], msg = chat[id], f = msg?.extra?.[FLAG_KEY];
    if (!f?.proposal) return;
    const form = openForms.get(`${id}|flag`);
    if (f.proposal.invalid && !form) { openEditor(`${id}|flag`, f.proposal.ops, { loc: f.loc ?? getStoredLocation() ?? '' }); return; } // fix it in the editor first
    if (form) {
        const ops = form.getOps();
        if (!ops.length) { form.setErrors([{ i: null, error: 'Nothing to keep: add a change, or press Discard.' }]); return; }
        const r = await previewOps(ops, { changes: chatChanges(chat.slice(0, id + 1)), now: chatElapsed(chat.slice(0, id + 1)) });
        if (!r.ok) { form.setErrors(r.errors); return; }
        f.proposal = { ...f.proposal, ops: r.preview.ops ?? ops, summary: r.preview.summary, relocate: r.preview.relocate ?? {}, inherit: r.preview.inherit ?? {}, names: r.preview.names ?? {} };
        openForms.delete(`${id}|flag`);
    }
    if (!markDecided(msg, noticeIdOf(f, 'flag'), form ? 'adjust' : 'approve', { swipe: swipeOf(msg), text: clip((f.proposal.summary ?? []).join('; '), 160) })) return; // already decided
    const p = { type: 'patch', id: `p_${Date.now().toString(36)}`, note: f.note || clip(f.proposal.summary[0], 120), at: chatElapsed(chat.slice(0, id + 1)),
        ops: f.proposal.ops, relocate: f.proposal.relocate ?? {}, inherit: f.proposal.inherit ?? {}, names: f.proposal.names ?? {}, summary: f.proposal.summary, range: { start: f.start, end: id }, swipe: swipeOf(msg), ...(f.source ? { source: f.source } : {}), ...(f.rewrite ? { rewrite: f.rewrite } : {}) };
    msg.extra[PATCH_KEY] = [...(msg.extra[PATCH_KEY] ?? []), p];
    syncSwipeExtra(msg);
    f.status = 'kept'; f.patch = p.id;
    delete f.proposal.before; delete f.proposal.after;
    await c.saveChat?.();
    exitsCache.clear();
    if (!quiet) toastr.success('WorldScrawl: map changed. Delete this message (or press Undo) to undo it.');
    await applyFacts();
    renderAllExits();
}
/** SillyTavern keeps each swipe's extra in swipe_info: mirror the patches there so swiping away and back keeps them. */
function syncSwipeExtra(msg) {
    const si = msg?.swipe_info?.[swipeOf(msg)];
    if (!si) return;
    si.extra = si.extra ?? {};
    if (msg.extra[PATCH_KEY]) si.extra[PATCH_KEY] = msg.extra[PATCH_KEY]; else delete si.extra[PATCH_KEY];
    if (msg.extra[NPC_KEY]) si.extra[NPC_KEY] = msg.extra[NPC_KEY]; else delete si.extra[NPC_KEY];
    if (msg.extra[NPC_WARN_KEY]) si.extra[NPC_WARN_KEY] = msg.extra[NPC_WARN_KEY]; else delete si.extra[NPC_WARN_KEY];
    if (msg.extra[FOUND_KEY]) si.extra[FOUND_KEY] = msg.extra[FOUND_KEY]; else delete si.extra[FOUND_KEY];
    if (msg.extra[OUTFIT_DROPPED_KEY]) si.extra[OUTFIT_DROPPED_KEY] = msg.extra[OUTFIT_DROPPED_KEY]; else delete si.extra[OUTFIT_DROPPED_KEY];
    if (msg.extra[REMEMBER_KEY]) si.extra[REMEMBER_KEY] = msg.extra[REMEMBER_KEY]; else delete si.extra[REMEMBER_KEY];
    if (msg.extra[DECIDED_KEY]) si.extra[DECIDED_KEY] = msg.extra[DECIDED_KEY]; else delete si.extra[DECIDED_KEY];
    if (msg.extra[APPEAR_KEY]) si.extra[APPEAR_KEY] = msg.extra[APPEAR_KEY]; else delete si.extra[APPEAR_KEY];
    if (msg.extra.worldscrawl_compose) si.extra.worldscrawl_compose = msg.extra.worldscrawl_compose; else delete si.extra.worldscrawl_compose;
    if (msg.extra.worldscrawl_npc_baseline) si.extra.worldscrawl_npc_baseline = msg.extra.worldscrawl_npc_baseline;
    if (msg.extra.worldscrawl_mid) si.extra.worldscrawl_mid = msg.extra.worldscrawl_mid;
    if (msg.extra[TRACKED_KEY]) si.extra[TRACKED_KEY] = msg.extra[TRACKED_KEY]; else delete si.extra[TRACKED_KEY];
}
async function undoFlag(id) {
    const c = ctx(), msg = c.chat?.[id], f = msg?.extra?.[FLAG_KEY];
    if (!msg) return;
    msg.extra[PATCH_KEY] = (msg.extra[PATCH_KEY] ?? []).filter(p => p.id !== f?.patch);
    if (!msg.extra[PATCH_KEY].length) delete msg.extra[PATCH_KEY];
    delete msg.extra[FLAG_KEY];
    syncSwipeExtra(msg);
    await c.saveChat?.();
    exitsCache.clear();
    await applyFacts();
    renderAllExits();
}
async function discardFlag(id) {
    const c = ctx(), msg = c.chat?.[id];
    const f0 = msg?.extra?.[FLAG_KEY];
    if (f0?.status === 'review' && f0.proposal && !markDecided(msg, noticeIdOf(f0, 'flag'), 'discard', { swipe: swipeOf(msg), text: clip((f0.proposal.summary ?? []).join('; '), 160) || 'map change' })) return;
    if (msg?.extra) delete msg.extra[FLAG_KEY];
    await c.saveChat?.();
    renderPatchCards();
}

/** The same wait rules a tag uses: short and explicit waits are ignored; otherwise a card, or a stamp when auto-keep is on. */
async function applyProposedWait(id, w, source = '') {
    const c = ctx(), msg = c.chat?.[id];
    if (!msg || !w) return;
    const what = narratorWaitAction(c.chat.slice(0, id), w, !!settings().autoKeepWaits);
    if (what !== 'card' && what !== 'keep') { console.log(`[WorldScrawl] narrator wait ignored (${what}): ${w.label}`); noteCall(id, { kind: `narrator wait ${w.label}`, status: 'skipped', reason: `${w.passed ? w.label.replace(/^no time \((.*)\)$/, '$1') : what}${w.reason ? `; why: ${w.reason}` : ''}` }); return; }
    if (what === 'keep') {
        noteCall(id, { kind: `narrator wait ${w.label}`, status: 'ok', reason: `kept (Auto-keep waits); why: ${w.reason || '(no reason given)'}` });
        stampWait(msg, w);
        if (source) { msg.extra[WAIT_KEY].source = source; msg.extra[WAIT_KEY].swipe = swipeOf(msg); }
        await c.saveChat?.(); { const host = c.chat.length - 1; await personExpiryTurn(host); await (await import('./placerevert.mjs')).placeExpiryTurn(host); } await applyFacts(); renderAllExits(); broadcastMapState();
    } else {
        noteCall(id, { kind: `narrator wait ${w.label}`, status: 'ok', reason: `proposed; why: ${w.reason || '(no reason given)'}` });
        proposeWait(msg, w);
        if (source && msg.extra?.[WAITCARD_KEY]) msg.extra[WAITCARD_KEY].source = source;
        await c.saveChat?.(); renderPatchCards();
    }
}
/** A warning line on the message's cards (NPC_WARN_KEY), once per text, swipe and source. */
function noteNpcWarning(id, text, source = '') {
    const msg = ctx().chat?.[id];
    if (!msg) return;
    msg.extra = msg.extra ?? {};
    const swipe = swipeOf(msg);
    const list = Array.isArray(msg.extra[NPC_WARN_KEY]) ? msg.extra[NPC_WARN_KEY] : [];
    if (list.some(w => w?.text === text && (w?.swipe ?? 0) === swipe && (w?.source ?? '') === source)) return;
    msg.extra[NPC_WARN_KEY] = [...list, { swipe, text, ...(source ? { source } : {}) }]; // the Activity log lists it as a warning; it is not a model call, so no call note
}
/**
 * 4-G: two tracker appearance items for one person and one field on one message are one change: the intents joined
 * with "; ", full if either is full (with the full one's why), and the longer lasts (permanent if either is).
 */
export function mergeFieldItems(a, b) {
    // One card per person per target: set keeps the later text; add phrases join; a full op wins; the longer lasts (permanent if either is).
    const intents = [a.intent, b.intent].map(x => String(x ?? '').trim()).filter(Boolean);
    const la = lastsMinutes(a.lasts), lb = lastsMinutes(b.lasts);
    const lasts = la == null || lb == null ? '' : `${Math.max(la, lb)}m`;
    const op = a.op === 'full' || b.op === 'full' ? 'full' : (a.op === 'set' || b.op === 'set' ? 'set' : (a.op || b.op || 'add'));
    const text = op === 'add' ? [a.text, b.text].map(x => String(x ?? '').trim()).filter(Boolean).join(', ') : String((b.text || a.text) ?? '').trim();
    return {
        ...a, ...b,
        op, target: op === 'full' ? 'appearance' : (b.target || a.target), // a full wins, and remakes the whole appearance (LD-20 item 3)
        text, intent: [...new Set(intents)].join('; '),
        lasts,
        where: b.where || a.where || '',
    };
}
/** Today's person apply: no-op appearance (empty, "looks", "appeared") warns and does not stamp or rebuild. */
async function applyPersonStamps(id, stamped) {
    const c = ctx(), msg = c.chat?.[id];
    if (!msg || !stamped?.length) return;
    const clock = npcClock(c.chat, id);
    const folded = [...(framesOf(c.chat, id, castPack()?.npcs ?? []).at(-1)?.values() ?? [])];
    const applied = [];
    const toFill = [];
    let along = null;
    const warn = (text, source = '') => noteNpcWarning(id, text, source);
    const fieldItems = new Map(); // 4-G: "person|field" -> the merged tracker appearance item for that field
    const newFeatures = new Map(); // LD-21: person -> the new feature keys proposed on this message
    const outfitTaken = new Map(); // M3a: person -> item ids put on by earlier outfit actions on this message
    const droppedGarments = []; // M3a: garment names the catalog lacks (the inspector lists them)
    const appearanceOwner = (s0, cur, synonym = null) => {
        const s = normalizeAppearanceItem(s0);
        const pin = readBaselineMap(c.chat)[s.id] || pinBaseline(c.chat, s.id, { appearance: cur?.appearance, worn: cur?.worn, carried: cur?.carried, outfitNote: cur?.outfit, body: cur?.body, looks: cur?.looks });
        const resolved = resolveTarget(s.target, cur, { op: s.op });
        if (resolved.warning) warn(`Warning: ${cur?.name || s.id}: ${resolved.warning}`, s.source === TRACKER_SOURCE ? TRACKER_SOURCE : '');
        const owner = makeOwner({
            id: s.id, op: opForTarget(s.op || 'set', resolved), target: resolved.target, text: s.text || '', where: s.where || '',
            intent: s.intent || s.text || '', why: s.why || '',
            lasts: lastsMinutes(s.lasts), start: Number.isFinite(clock.elapsed) ? clock.elapsed : 0,
            chatId: c.chatId ?? c.getCurrentChatId?.() ?? '', message: messageKey(msg), swipe: swipeOf(msg), source: s.source || '',
            scope: s.op === 'full' ? 'full' : (s.scope || 'light'),
        });
        owner.candidate.epoch = epochOf(msg);
        // LD-22: a synonym redirect ("bust" → breasts), for the card only. The tracker path resolved the target earlier (with
        // this message's new features counted) and passes it in; another source is resolved just above.
        if (synonym ?? resolved.synonym) owner.candidate.synonym = synonym ?? resolved.synonym;
        addNpcStamp(msg, owner);
        applied.push(owner);
        toFill.push({ owner, pin, name: cur?.name || s.id });
    };
    for (const s0 of stamped) {
        const warnFrom = s0.source === TRACKER_SOURCE ? TRACKER_SOURCE : '';
        // R7: a label that fits several people is read by the scope ladder at this reply. came_along is read from the
        // room the party just left (its candidates were there), at the message before the move.
        const [scopeAt, scopeOpts] = s0.type === 'npc_along' ? alongScopeOf(c.chat, id) : [id, {}];
        const hit = resolveAt(c.chat, scopeAt, s0.id, folded, { ...scopeOpts, noteAt: id });
        const t = hit.person?.id ?? null;
        if (!t && hit.tie.length) { warn(`Warning: a person update did not land: "${s0.id}" matches ${hit.tie.length} saved people ${LEVEL_WHERE[hit.level] ?? 'here'}; not applied.`, warnFrom); continue; }
        if (!t) { warn(`Warning: a person update did not land: no saved person has the id "${s0.id}".`, warnFrom); continue; }
        let s = t === s0.id ? s0 : { ...s0, id: t };
        const cur = folded.find(n => n.id === t) || npcAt(c.chat, id, castPack()?.npcs ?? [], t);
        if (s.type === 'npc_fact' && alreadyShown(cur, s.text)) { noteCall(id, { kind: 'npc_fact', status: 'skipped', reason: 'already known' }); continue; }
        if (s.type === 'npc_appearance' && s.outfit) {
            // M3a: the outfit action. One card per action (never merged); a garment the catalog lacks is dropped and listed.
            const d = outfitData();
            const taken = outfitTaken.get(t) ?? new Set();
            const r = readOutfitAction(s.outfit, cur, { catalog: d.catalog ?? null, anatomy: d.anatomy ?? null, taken });
            const who = cur?.name || t;
            if (!r.ok) {
                noteCall(id, { kind: 'npc_outfit', status: 'skipped', reason: `${who}: ${r.reason}` }); // name-ok: call log
                if (r.dropped) droppedGarments.push({ id: t, op: String(s.outfit.op ?? ''), name: r.dropped });
                continue;
            }
            for (const n of r.notes) noteCall(id, { kind: 'npc_outfit', status: 'ok', reason: `${who}: ${n}` }); // name-ok: call log
            if (r.id) outfitTaken.set(t, new Set([...taken, r.id]));
            appearanceOwner({ ...s, ...r.item, intent: s.intent || r.item.intent, outfit: undefined }, cur);
            continue;
        }
        if (s.type === 'npc_appearance') {
            const withIntent = x => { const intent = appearanceIntent(x); return intent && intent !== x.intent ? { ...x, intent } : x; };
            if (s.source === 'tracker') {
                // One card per person per target. Items for the same person and target on this message merge.
                const who = cur?.name || t;
                s = normalizeAppearanceItem(s);
                // LD-21: new features already proposed on this message count toward the feature limit.
                const pending = newFeatures.get(t) ?? new Set();
                const withPending = pending.size ? { ...cur, appearance: { ...(cur?.appearance ?? {}), features: { ...(cur?.appearance?.features ?? {}), ...Object.fromEntries([...pending].map(k => [k, '…'])) } } } : cur;
                const resolved = resolveTarget(s.target, withPending, { op: s.op });
                if (resolved.warning) warn(`Warning: ${who}: ${resolved.warning}`, warnFrom);
                if (resolved.newFeature) newFeatures.set(t, new Set([...pending, resolved.target.slice('appearance.features.'.length)]));
                const op = s.op || 'set';
                const text = String(s.text ?? '').trim();
                const lightNotes = op === 'set' && resolved.target === 'appearance.notes' && !text;
                if (!text && op !== 'full' && op !== 'remove' && !lightNotes) {
                    if (junkAppearanceIntent(s.intent)) warn(`Warning: a person update for ${who} did not land: appearance did not change.`, warnFrom);
                    else noteCall(id, { kind: 'npc_appearance', status: 'skipped', reason: 'appearance did not change' });
                    continue;
                }
                // LD-22: a synonym redirect ("bust" → breasts) rides on the item so the card can say so.
                const one = withIntent({ ...s, op, target: resolved.target, text, ...(resolved.synonym ? { synonym: resolved.synonym } : {}) });
                const k = `${t}|${resolved.target}`;
                const had = fieldItems.get(k);
                fieldItems.set(k, had ? { ...had, s: mergeFieldItems(had.s, one) } : { s: one, cur });
                continue;
            }
            if (judgeAppearance(cur, s) === 'reject') {
                warn(`Warning: a person update for ${cur?.name || t} did not land: appearance did not change.`, warnFrom);
                continue;
            }
            appearanceOwner(withIntent(s), cur);
            continue;
        }
        let stamp = s;
        if (s.type === 'npc_along') {
            // 4-NF: only someone just left behind, named in the reply, comes along; held where the player is now.
            along ??= alongContext(c.chat, id);
            const r = alongCheck({ action: 'came_along', id: s.id, label: cur ? shownName(cur) : s.id }, along.candidates, along.listed, msg.mes ?? '');
            if (r.verdict !== 'keep') { noteCall(id, { kind: 'came_along', status: 'skipped', reason: r.reason }); continue; }
            const place = scenePositionOf(c.chat, id)?.address || '';
            if (!place) { noteCall(id, { kind: 'came_along', status: 'skipped', reason: 'came_along dropped: the player\'s place is unknown' }); continue; }
            stamp = { ...s, place, from: r.person.fromAddress || '', where: placeName(place) };
        }
        if (s.type === 'npc_fact') {
            // P3b (§2.6): resolve optional [h] handles, flag known figure labels / distinctive unknownAs with ⚠ + Activity log, never rewrite labels.
            const chk = storeCheck(s.text, folded);
            const storeWarn = chk.flagged ? chk.warnings.map(w => w.message) : null;
            if (storeWarn) noteCall(id, { kind: 'store check', status: 'warn', reason: `⚠ ${cur?.name || t} fact: ${storeWarn.join(' ')}` });
            stamp = { ...s, text: chk.text, pending: true, ...(storeWarn ? { storeWarn } : {}) }; // every model fact is a review card (facts have no end, so never a lasts to skip it)
        }
        if (s.type === 'npc_memory') {
            // P3b (§2.6): storeCheck (resolve [h], flag labels with ⚠ + Activity log, no label rewrite) + [id|disguised] marker from folded sees/inView.
            const chk = storeCheck(s.note, folded);
            const storeWarn = chk.flagged ? chk.warnings.map(w => w.message) : null;
            if (storeWarn) noteCall(id, { kind: 'store check', status: 'warn', reason: `⚠ ${cur?.name || t} memory: ${storeWarn.join(' ')}` });
            const note = markDisguisedMemory(chk.text, cur ?? { id: t, relations: {} }, folded);
            stamp = { ...s, note, ...(storeWarn ? { storeWarn } : {}) };
        }
        if (s.type === 'npc_condition') {
            const chk = storeCheck(s.text, folded);
            const storeWarn = chk.flagged ? chk.warnings.map(w => w.message) : null;
            if (storeWarn) noteCall(id, { kind: 'store check', status: 'warn', reason: `⚠ ${cur?.name || t} condition: ${storeWarn.join(' ')}` });
            stamp = { ...s, text: chk.text, ...(Number.isFinite(s.start) ? {} : Number.isFinite(clock.elapsed) ? { start: clock.elapsed } : {}), ...(storeWarn ? { storeWarn } : {}) };
        }
        if (s.type === 'npc_agenda' && s.text) {
            const chk = storeCheck(s.text, folded);
            const storeWarn = chk.flagged ? chk.warnings.map(w => w.message) : null;
            if (storeWarn) noteCall(id, { kind: 'store check', status: 'warn', reason: `⚠ ${cur?.name || t} agenda: ${storeWarn.join(' ')}` });
            stamp = { ...s, text: chk.text, ...(storeWarn ? { storeWarn } : {}) };
        }
        if (s.type === 'npc_staying') stamp = { ...s, elapsed: s.elapsed ?? clock.elapsed };
        else if (s.type === 'npc_stay' && !s.place) {
            const place = scenePositionOf(c.chat, id)?.address || '';
            if (place) stamp = { ...s, place };
        }
        applied.push(addNpcStamp(msg, stamp)); // the stored row: claimResult reads what the fold did with this very object
    }
    for (const { s, cur } of fieldItems.values()) appearanceOwner(s, cur, s.synonym ?? null);
    if (droppedGarments.length) msg.extra = { ...(msg.extra ?? {}), [OUTFIT_DROPPED_KEY]: [...(msg.extra?.[OUTFIT_DROPPED_KEY] ?? []), ...droppedGarments] };
    const seen = new Set();
    for (const s of applied) {
        if (s.pending === true || seen.has(s.id)) continue;
        seen.add(s.id);
        const live = npcAt(c.chat, id, castPack()?.npcs ?? [], s.id);
        for (const w of claimWarnings(live, applied.filter(x => x.id === s.id && x.pending !== true))) warn(w, s.source === TRACKER_SOURCE ? TRACKER_SOURCE : '');
    }
    syncSwipeExtra(msg);
    await c.saveChat?.();
    for (const row of toFill) {
        const filled = await fillCandidate(c.chat, row.owner.identity, { baseline: row.pin, name: row.name, elapsed: clock.elapsed }).catch(e => { console.warn('[WorldScrawl] appearance fill', e); return null; }); // name-ok: masked in the owners prompt builder
        if (filled?.ok) dropNoopProposal(c.chat, row.owner.identity, id, row.name); // name-ok: inspector note
    }
    syncSwipeExtra(msg);
    await c.saveChat?.();
}
/**
 * A proposal whose reviewed result is exactly how the person looks now (often the story narrating an expiry the
 * engine already applied) asks the player nothing: it is discarded through decideNpc, then the never-committed
 * stamp is taken off the message, and the call log says why.
 */
function dropNoopProposal(chat, identity, at, name) {
    const found = findStamp(chat, identity);
    const s = found?.stamp, cand = s?.candidate;
    if (!cand || cand.phase !== 'review' || s.committed || reviewFields(cand).length) return false;
    const res = decideNpc(chat, identity, s.decisionRev, 'discard', {});
    if (!res?.ok) return false;
    const list = found.msg.extra?.[NPC_KEY];
    if (Array.isArray(list)) { found.msg.extra[NPC_KEY] = list.filter(x => x !== s); if (!found.msg.extra[NPC_KEY].length) delete found.msg.extra[NPC_KEY]; }
    noteCall(at, { kind: 'npc_appearance', status: 'skipped', reason: `no change: the result matches how ${name || identity.npc} looks now` });
    return true;
}
function trackerPayloads(people) {
    const stamps = [], found = [], names = [], unmasks = [], reveals = [], dropped = [];
    for (const p of people ?? []) {
        if (p.action === 'found') { found.push(p.name || p.id); continue; } // name-ok: inbound (tracker answer)
        if (p.action === 'name') { names.push({ id: p.id, name: p.name || '' }); continue; } // name-ok: inbound (tracker answer)
        if (p.action === 'unmask') { unmasks.push({ id: p.id, who: p.who ?? 'here' }); continue; } // name-ok: inbound (tracker answer)
        if (p.action === 'reveal') { reveals.push({ id: p.id, secret: p.secret, to: p.to ?? null }); continue; } // name-ok: inbound (tracker answer)
        const stamp = toolNpcStamp({ ...p, id: p.id || p.name }); // name-ok: inbound (tracker answer)
        if (stamp?.dropped) { dropped.push(stamp); continue; } // a fact with a duration: nothing stamped, and nothing made in its place
        if (stamp) stamps.push({ ...stamp, source: TRACKER_SOURCE });
    }
    return { stamps, found, names, unmasks, reveals, dropped };
}
/** The Activity note for a model fact that came with a duration: "a fact has no end: dropped (drunk, 3h)". */
const noteDroppedFacts = (id, kind, dropped) => { for (const d of dropped ?? []) noteCall(id, { kind, status: 'skipped', reason: `${d.dropped}: dropped (${[d.text, d.lasts].filter(Boolean).join(', ')})` }); };
/** Tracker name items: the item's handle (or id) says who, its name is what was heard. No name-only fallback. */
async function applyLearnedNames(id, learned, source) {
    const c = ctx(), msg = c.chat?.[id];
    if (!msg || !learned?.length) return;
    const done = new Set();
    for (const row of learned) {
        if (!row?.id) { noteCall(id, { kind: 'name learn', status: 'skipped', reason: `${source}: the name item named nobody (no id)` }); continue; }
        if (done.has(row.id)) continue;
        done.add(row.id);
        await learnName(msg, { target: row.id, heard: row.name, source }); // name-ok: inbound (what was heard)
    }
    await c.saveChat?.();
}
/** P3a (§5.3): tracker unmask items — resolves the disguised person and who saw through them ("here" = everyone present including V, else handle/name list), and stamps npc_unmask. */
async function applyUnmasks(id, unmasks, source, present = null) {
    const c = ctx(), msg = c.chat?.[id];
    if (!msg || !unmasks?.length) return;
    const cast = castPack()?.npcs ?? [];
    const env = npcEnv(c.chat, null);
    const frame = framesOf(c.chat, id, cast).at(-1);
    const folded = frame ? [...frame.values()] : [];
    const hereNpcs = present ?? presentAt(c.chat, id, cast, env);
    const v = viewpointAt(c.chat, id);
    const vRec = v ? folded.find(p => p.id === v) ?? null : null;
    const everyoneHere = [...(vRec ? [vRec] : []), ...hereNpcs].filter((p, i, a) => p?.id && a.findIndex(q => q?.id === p.id) === i);
    let changed = false;
    for (const row of unmasks) {
        if (!row?.id) continue;
        const target = resolveAt(c.chat, id, row.id, folded, { noteAt: id }).person;
        if (!target) { noteCall(id, { kind: 'npc_unmask', status: 'skipped', reason: `${source}: no saved person matched "${row.id}"` }); continue; }
        const rawList = Array.isArray(row.who) ? row.who : String(row.who ?? 'here').split(',').map(x => x.trim()).filter(Boolean);
        const seers = new Set();
        for (const token of rawList.length ? rawList : ['here']) {
            if (token.toLowerCase() === 'here') { for (const p of everyoneHere) if (p.id !== target.id) seers.add(p.id); continue; }
            const hit = resolveAt(c.chat, id, token, folded, { noteAt: id }).person;
            if (hit && hit.id !== target.id) seers.add(hit.id);
        }
        for (const seerId of seers) {
            const seer = folded.find(p => p.id === seerId);
            if (seer?.relations?.[target.id]?.sees?.value === true) continue;
            addNpcStamp(msg, { type: 'npc_unmask', id: target.id, who: seerId, source });
            changed = true;
        }
    }
    if (changed) { syncSwipeExtra(msg); await c.saveChat?.(); }
}
/** P5/M6a (§5.3): tracker reveal items — resolves secret owner, secret key, and recipient(s) ("here" = everyone present including V, default = V), and stamps npc_reveal. */
async function applyReveals(id, reveals, source, present = null) {
    const c = ctx(), msg = c.chat?.[id];
    if (!msg || !reveals?.length) return;
    const cast = castPack()?.npcs ?? [];
    const env = npcEnv(c.chat, null);
    const frame = framesOf(c.chat, id, cast).at(-1);
    const folded = frame ? [...frame.values()] : [];
    const hereNpcs = present ?? presentAt(c.chat, id, cast, env);
    const v = viewpointAt(c.chat, id);
    const vRec = v ? folded.find(p => p.id === v) ?? null : null;
    const everyoneHere = [...(vRec ? [vRec] : []), ...hereNpcs].filter((p, i, a) => p?.id && a.findIndex(q => q?.id === p.id) === i);
    let changed = false;
    const stamped = new Set(); // Ast P5 R1 #2: one npc_reveal per (target, secret, knower) in this turn
    for (const row of reveals) {
        if (!row?.id || !row?.secret) continue;
        const target = resolveAt(c.chat, id, row.id, folded, { noteAt: id }).person;
        if (!target) { noteCall(id, { kind: 'npc_reveal', status: 'skipped', reason: `${source}: no saved person matched "${row.id}"` }); continue; }
        const key = String(row.secret).trim();
        const x = (target.secrets ?? []).find(y => secretKey(y) === key);
        if (!x) { noteCall(id, { kind: 'npc_reveal', status: 'skipped', reason: `${target.name || target.id}: no such secret "${key}"` }); continue; } // name-ok: call log
        const rawList = row.to == null ? (v ? [v] : []) : Array.isArray(row.to) ? row.to : String(row.to).split(',').map(t => t.trim()).filter(Boolean);
        const recipients = new Set();
        for (const token of rawList) {
            if (token.toLowerCase() === 'here') { for (const p of everyoneHere) if (p.id !== target.id && canHear(p)) recipients.add(p.id); continue; } // Ast P6 R1: a spoken "here" secret only reaches listeners who can hear
            const hit = resolveAt(c.chat, id, token, folded, { noteAt: id }).person;
            if (!hit) { noteCall(id, { kind: 'npc_reveal', status: 'skipped', reason: `${target.name || target.id}: no saved person matched "${token}" (to)` }); continue; } // name-ok: call log
            if (hit.id !== target.id) recipients.add(hit.id);
        }
        for (const knowerId of recipients) {
            const trip = JSON.stringify([target.id, secretKey(x), knowerId]);
            if (stamped.has(trip)) continue;
            if (secretKnown(x, knowerId, target.id)) {
                const knowerName = folded.find(p => p.id === knowerId)?.name || knowerId;
                noteCall(id, { kind: 'npc_reveal', status: 'skipped', reason: `${target.name || target.id}: ${knowerName} already knows "${x.text}"` }); // name-ok: call log
                continue;
            }
            addNpcStamp(msg, { type: 'npc_reveal', id: target.id, secret: secretKey(x), text: x.text, to: knowerId, source });
            stamped.add(trip);
            changed = true;
        }
    }
    if (changed) { syncSwipeExtra(msg); await c.saveChat?.(); }
}
/**
 * T2b, the ownership guard: an appearance or fact item about someone the exchange never names is checked against the
 * other people in it (ownerCheck, no model call). Drop: noted in the Activity log, nothing stamped. Warn: kept, with a
 * warning line on its card. Other actions (memory, disposition, name, found, leave…) are not about the person's own
 * body or record and pass as they are. `present`: the people here (presentAt), else worked out from the chat.
 */
function guardOwners(id, people, present = null) {
    const c = ctx(), chat = c.chat ?? [], msg = chat[id];
    const items = (people ?? []).filter(p => (p.action === 'appearance' || p.action === 'outfit' || p.action === 'fact') && !(p.action === 'fact' && factHasEnd(p.lasts)));
    if (!items.length) return people;
    let here = present;
    if (!here) { try { here = presentAt(chat, id, castPack()?.npcs ?? [], npcEnv(chat, null)); } catch { here = []; } }
    const shape = p => ({ name: p.name, aliases: p.aliases, unknownAs: p.unknownAs, nameKnown: shownName(p) === (p.name || 'someone'), label: shownName(p) }); // name-ok: inbound (matching the story text); the card text uses shownName
    const text = `${playerLineBefore(chat, id)}\n${msg?.mes ?? ''}`;
    const out = [];
    for (const item of people) {
        const person = items.includes(item) ? findPerson(item.id || item.name, here) : null; // name-ok: inbound (tracker answer)
        if (!person) { out.push(item); continue; }
        const r = ownerCheck(item, shape(person), text, here.filter(p => p !== person).map(shape));
        if (r.verdict === 'drop') { noteCall(id, { kind: 'tracker owner', status: 'skipped', reason: r.reason }); continue; }
        if (r.verdict === 'warn') noteNpcWarning(id, r.reason, TRACKER_SOURCE);
        out.push(item);
    }
    return out;
}
/** Where the tied people of a person update are, by their ladder level (the R7 warning). */
const LEVEL_WHERE = ['here', 'in this area', 'in this region', 'elsewhere'];
/** The people just left behind and the people here, in alongCheck's shape, for the reply at `id`. */
function alongContext(chat, id, loc = null) {
    const shape = p => ({ id: handleOf(p.id), npcId: p.id, name: shownName(p), label: shownName(p), aliases: [...(p.aliases ?? [])], unknownAs: p.unknownAs || '', nameKnown: p.known?.known !== false });
    let listed = [];
    try { listed = presentAt(chat, id, castPack()?.npcs ?? [], npcEnv(chat, loc)).map(shape); } catch { listed = []; }
    return { candidates: leftBehind(chat, id, loc), listed };
}
/**
 * 4-NF: tracker items about someone just left behind, and the tracker's old follow. An appearance or fact item for them is dropped (they are not here),
 * noted in the Activity log; memory, disposition and name items are kept (a goodbye is a real memory). came_along items
 * go on to applyPersonStamps, which checks them (the tracker is the only source: reply ws_npc tags are stripped, 5C B7).
 */
function guardLeftBehind(id, people, candidates) {
    // came_along replaces the tracker's follow (no following state from the tracker; reply ws_npc tags are ignored, 5C B7).
    people = (people ?? []).filter(item => {
        if (item.action !== 'follow') return true;
        noteCall(id, { kind: 'tracker follow', status: 'skipped', reason: 'follow is not a tracker action (came_along replaces it): dropped' });
        return false;
    });
    if (!candidates?.length) return people;
    return people.filter(item => {
        if (item.action === 'came_along') return true;
        const r = alongCheck(item, candidates, [], '');
        if (r.verdict === 'drop') noteCall(id, { kind: 'tracker owner', status: 'skipped', reason: r.reason });
        return r.verdict !== 'drop';
    });
}
/**
 * How far apart two "HH:MM" times are in minutes on this world's day (`cal`, GREGORIAN when none), the short way round
 * midnight. Infinity when either is not a time that day has, so an impossible time is never within the slack.
 */
export function clockGap(a, b, cal = calendarLib?.GREGORIAN) {
    let x, y;
    try { x = calendarLib.parseClock(a, cal) / 60; y = calendarLib.parseClock(b, cal) / 60; } catch { return Infinity; }
    const day = cal.hours_per_day * 60, d = Math.abs(x - y);
    return Math.min(d, day - d);
}
/** The story's clock time may correct the tracker's by at most this many minutes. */
export const STORY_CLOCK_SLACK = 30;
/**
 * The clock time a tracker wait should run until instead of the tracker's own reading, and where it came from:
 * a clock time on the player's line ("I wait until half past five") always wins; else the reply's one until-clock time
 * when it is within STORY_CLOCK_SLACK minutes of the tracker's clock time (two or more in the reply: the tracker's stands;
 * a day-part word is not adjusted). An hour with two readings takes the next one after the reply's game time.
 * An impossible time on the player's line only reaches here when the verb check judged the line not a wait ("the shop
 * is open until 11 pm"): a wait with one fails there, with no reply and no tracker (5D). The reply and the tracker's own
 * until are the model-only guards.
 */
function waitClockOverride(chat, id, msg, wait) {
    if (!calendarLib?.untilClocksRead) return { said: null, from: '' };
    let sod = null;
    try { const d = gameDateAt(id, chat); if (d) sod = d.hour * 3600 + d.minute * 60; } catch {}
    const cal = worldCalendar();
    const read = text => calendarLib.untilClocksRead(text, cal, { now: sod });
    // A time this world's day can't have ("11 pm" on a 20-hour day): a failed note, never an override, never wrapped.
    const impossible = r => { const x = r.impossible[0]; if (!x) return false; noteCall(id, { kind: 'story clock', status: 'failed', reason: `"${x.said}" is ${x.why}` }); return true; };
    const player = read(playerLineBefore(chat, id));
    if (impossible(player)) return { said: null, from: '' };
    if (player.clocks[0]) return { said: player.clocks[0], from: "the player's line" };
    const tracker = wait.until ? read(`until ${wait.until}`).clocks[0] : null;
    if (!tracker) return { said: null, from: '' };
    const reply = read(msg?.mes ?? '');
    if (impossible(reply)) return { said: null, from: '' };
    const told = reply.clocks;
    if (told.length === 1 && told[0] !== tracker && clockGap(told[0], tracker, cal) <= STORY_CLOCK_SLACK) return { said: told[0], from: 'the reply' };
    return { said: null, from: '' };
}
/** Feed a tracker answer into the place rewrite and the person apply. No third apply path. */
export async function applyTrackerResult(id, parsed, { present = null, behind = null, refs = null } = {}) {
    const c = ctx(), msg = c.chat?.[id];
    if (!msg) return;
    const gated = gateTracker(parsed, { places: settings().flagTags !== false, people: settings().flagNpcs !== false });
    // LD-20 item 9: end items go their own way (a ref into the list the prompt was built with, RISK 3).
    const endItems = gated.people.filter(p => p.action === 'end');
    gated.people = gated.people.filter(p => p.action !== 'end');
    gated.people = guardLeftBehind(id, gated.people, behind ?? leftBehind(c.chat, id, null));
    gated.people = guardOwners(id, gated.people, present);
    const mark = msg.extra?.[TRACKED_KEY];
    const activeRefs = refs ?? (mark && (mark.swipe ?? 0) === swipeOf(msg) ? mark.refs : null) ?? {};
    const resolvedPeople = (gated.people ?? []).map(p => {
        if (p?.action === 'condition_end' && p.ref && activeRefs[p.ref]?.condId) {
            const r = activeRefs[p.ref];
            return { ...p, condId: p.condId || r.condId, text: p.text || r.text };
        }
        return p;
    });
    const { stamps, found, names, unmasks, reveals, dropped: noEnd } = trackerPayloads(resolvedPeople);
    noteDroppedFacts(id, 'tracker fact', noEnd);
    if (stamps.length) await applyPersonStamps(id, stamps);
    if (found.length) await applyFound(msg, found, TRACKER_SOURCE); // found first: someone found here can then learn their name
    if (names.length) await applyLearnedNames(id, names, TRACKER_SOURCE);
    if (unmasks.length) await applyUnmasks(id, unmasks, TRACKER_SOURCE, present);
    if (reveals.length) await applyReveals(id, reveals, TRACKER_SOURCE, present);
    if (endItems.length) {
        await applyEndItems(id, endItems, activeRefs);
    }
    const existing = msg.extra?.[FLAG_KEY];
    const taggedPlace = existing && (existing.swipe ?? 0) === swipeOf(msg) && existing.source !== TRACKER_SOURCE;
    const dropped = placeDropReason(c.chat, id, gated.place);
    if (dropped) { noteCall(id, { kind: 'tracker place', status: 'skipped', reason: dropped }); gated.place = null; }
    if (gated.place && !taggedPlace) await flagMessage(id, { note: gated.place.note, hint: gated.place.hint ?? '', kind: gated.place.kind === 'discover' ? 'discover' : '', source: TRACKER_SOURCE, rewrite: gated.place.rewrite ?? '', why: gated.place.why ?? '', raw: gated.place.raw ?? null });
    if (gated.wait) {
        const { said, from } = waitClockOverride(c.chat, id, msg, gated.wait);
        if (said && (gated.wait.until || '').trim() !== said) noteCall(id, { kind: 'tracker wait', status: 'ok', reason: `until ${said} from ${from} (the tracker read ${gated.wait.until ? `until ${gated.wait.until}` : gated.wait.duration})` });
        const args = said ? `until ${said}` : gated.wait.until ? `until ${gated.wait.until}` : gated.wait.duration;
        const w = await planWait(args, gated.wait.sleep, gated.wait.reason, { narrator: true });
        if (w.error) noteCall(id, { kind: 'tracker wait', status: 'failed', reason: w.error });
        else await applyProposedWait(id, w, TRACKER_SOURCE);
    }
    syncSwipeExtra(msg);
    renderPatchCards();
}
/**
 * LD-20 item 9: the tracker's "end" items. Each names a ref ([e1]) from the list the prompt was built with (`refs`, RISK 3);
 * the ref is read from that map only, never renumbered against what is in force now. A ref not on the list warns; one whose
 * change is gone, off, expired or already ended by now is dropped with an Activity note. Each one left is a review card
 * ("… ends now"): its own owner (op end), filled like any other card (a model call only when a full rewrite's input changed).
 */
async function applyEndItems(id, items, refs) {
    const c = ctx(), chat = c.chat ?? [], msg = chat[id];
    if (!msg || !items?.length) return;
    const elapsed = npcClock(chat, id).elapsed;
    const made = [];
    for (const it of items) {
        const ref = String(it.effect ?? '').trim().replace(/^\[|\]$/g, '').toLowerCase();
        const hit = ref ? refs?.[ref] : null;
        if (!hit) { noteNpcWarning(id, `Warning: an end item did not land: "${it.effect ?? ''}" is not one of the temporary changes listed for ${it.id || 'them'}.`, TRACKER_SOURCE); continue; }
        const target = liveOps(personOps(chat, hit.npc), elapsed).find(s => s.owner === hit.owner && Number(s.lasts) > 0);
        if (!target) { noteCall(id, { kind: 'tracker end', status: 'skipped', reason: `end: effect ${ref} is no longer active` }); continue; }
        if (made.some(o => o.endsOwner === hit.owner)) continue;
        const owner = makeOwner({ id: hit.npc, op: 'end', target: target.committed?.target || 'appearance', intent: effectWhat(target.committed, target.intent), why: String(it.why ?? '').trim(),
            start: Number.isFinite(elapsed) ? elapsed : 0, chatId: c.chatId ?? c.getCurrentChatId?.() ?? '', message: messageKey(msg), swipe: swipeOf(msg), source: TRACKER_SOURCE });
        owner.endsOwner = hit.owner;
        owner.candidate.endsOwner = hit.owner;
        owner.candidate.epoch = epochOf(msg);
        addNpcStamp(msg, owner);
        made.push(owner);
    }
    if (!made.length) return;
    syncSwipeExtra(msg);
    for (const o of made) {
        const live = npcAt(chat, id, castPack()?.npcs ?? [], o.id, i => npcClock(chat, i));
        await fillCandidate(chat, o.identity, { baseline: readBaselineMap(chat)[o.id] ?? live?.pinned, name: live?.name || o.id, elapsed }).catch(e => { console.warn('[WorldScrawl] end fill', e); return null; }); // name-ok: masked in the owners prompt builder
    }
    syncSwipeExtra(msg);
}
const trackerRuns = new Map(); // reply message -> its running tracker read
/** The next turn waits this long at most for the last reply's tracker (ms). An object so tests can shorten it. */
export const TRACKER_WAIT = { cap: 25000 };
export const TRACKER_WAIT_LABEL = "finishing the last reply's check";
let stopWaiting = null;
/** Stop pressed: the turn stops waiting for the tracker (the interceptor then does nothing more). */
export function stopTrackerWait() { stopWaiting?.(); }
/**
 * Before a turn is built: wait (at most TRACKER_WAIT.cap, shown on the busy line) for the tracker reads of replies before
 * message `before` (the turn's player line), so the turn sees their results. Never a reply after it: the one a
 * regenerate or swipe throws away is not waited for, and its late answer is dropped by the tracker's own stale check.
 * Returns 'none' (nothing running), 'done', 'cap' (went ahead without it; noted on that reply) or 'stopped'.
 */
export async function trackerSettled(before, cap = TRACKER_WAIT.cap) {
    const chat = ctx().chat ?? [];
    const runs = [...trackerRuns].filter(([m]) => { const i = chat.indexOf(m); return i >= 0 && i < before; });
    if (!runs.length) return 'none';
    let timer = null;
    const r = await withWait(TRACKER_WAIT_LABEL, () => Promise.race([
        Promise.allSettled(runs.map(([, p]) => p)).then(() => 'done'),
        new Promise(res => { timer = setTimeout(() => res('cap'), cap); }),
        new Promise(res => { stopWaiting = () => res('stopped'); }),
    ]));
    clearTimeout(timer); stopWaiting = null;
    if (r === 'cap') for (const [m] of runs) if (trackerRuns.has(m)) noteCall(chat.indexOf(m), { kind: 'tracker', status: 'skipped', reason: 'tracker still running; the reply went ahead without it' });
    return r;
}
/** When the tracker's answer can't be read at all: 'ask' (the failed card offers Retry; the default) or 'auto' (up to
 *  trackerRetryCount more tries, each shown on the marker, then Retry as in ask). Anything else is ask. */
export const trackerRetryMode = () => (settings().trackerRetry === 'auto' ? 'auto' : 'ask');
/** How many more tries auto makes: 1-3. */
export const trackerRetryCount = () => Math.min(3, Math.max(1, Math.round(Number(settings().trackerRetryCount)) || 1));
/** Hit 3. A small question, not the narrator, and not the narrator's chat. Story is already on screen.
 *  attempt: which try this read starts on (a Retry click on a failed read is the next one). */
export async function runTracker(id, { attempt = 1, noTimeout = false } = {}) {
    const msg = ctx().chat?.[id];
    const p = trackReply(id, { attempt, noTimeout });
    if (msg) { trackerRuns.set(msg, p); p.finally(() => { if (trackerRuns.get(msg) === p) trackerRuns.delete(msg); }).catch(() => {}); }
    return p;
}
async function trackReply(id, { attempt: first = 1, noTimeout = false } = {}) {
    if (!isOn()) return;
    const c = ctx(), chat = c.chat ?? [], msg = chat[id];
    if (!shouldTrackReply(msg, chat, id)) return;
    const genNo = bumpTracker(msg);
    if (first > 1) dropTrackerMarks(msg); // a Retry is a clean re-read: whatever the failed read left half applied goes, so nothing lands twice
    const swipe = swipeOf(msg), story = msg.mes ?? '';
    let status = null; // what the marker ends on (null: skipped or stale, nothing shown for this read)
    let personChanged = false, tries = first, unreadable = false, timedOut = false, cancelled = false, reason = '', effectRefs = null;
    try {
        await ensurePrompts();
        let loc = null;
        try { loc = await currentLocation(); } catch { loc = null; }
        // Without the place and the cards, a look or an entrance is too easy to mistake for a change.
        if (!loc?.name && !loc?.address) { noteCall(id, { kind: 'tracker', status: 'skipped', reason: 'place unavailable' }); return; }
        // auto: up to trackerRetryCount more tries on an unreadable answer only. A Retry click (first > 1) is one try.
        const last = first === 1 && trackerRetryMode() === 'auto' ? 1 + trackerRetryCount() : first;
        const of = first === 1 ? last : 0; // a Retry click has no fixed number of tries: "try 2"
        markTracking(msg, genNo, { attempt: first, of, noTimeout });
        renderPatchCards();
        const weather = placeWeatherNow(loc)?.line ?? '';
        const date = gameDateAt(id, chat); // the reply's own clock: a later [wait] has not happened yet for this exchange
        const { rows: people, refs } = withEffectRefs(chat, id, listedPeople(chat, id, loc)); // LD-20 item 9: refs fixed now (RISK 3)
        effectRefs = refs;
        let present = null;
        try { present = presentAt(chat, id, castPack()?.npcs ?? [], npcEnv(chat, loc)); } catch { present = null; }
        const engineLines = trackerExpiryLines(freshPersonExpiries(chat, id));
        const behind = leftBehind(chat, id, loc); // 4-NF: on a move, who was just left behind (the came_along candidates)
        // Every line of the scrap is engine text (the story and the player's line are not in it): masked as a whole.
        const v = viewpointAt(chat, id);
        const pc = v ? castRecName(castPack()?.npcs ?? [], v) : '';
        const pcLabel = pc || String(ctx().name1 ?? '').trim() || 'You';
        const scrap = maskForModel(trackerScrap({ placeName: loc?.name || '', displayName: loc?.display_name || '', placeDescription: loc?.description || '', exits: exitsText(loc).replace(/^Exits: /, ''), time: date ? { part: date.part, time: date.time } : null, weather, peopleLines: trackerPeopleLines(people, pcLabel), leftBehind: trackerLeftBehind(behind, pcLabel), engineLines }));
        const prompt = trackerPrompt({ scrap, player: playerLineBefore(chat, id), story: msg.mes ?? '', pc });
        let parsed = null;
        for (let attempt = first; attempt <= last; attempt++) {
            tries = attempt;
            if (attempt > first) { markTracking(msg, genNo, { attempt, of }); renderPatchCards(); } // "tracking… (try 2 of 3)"
            const raw = await gen('tracker', { prompt, systemPrompt: trackerSys(), responseLength: 700 }, { at: id, shown: 'marker', timeout: noTimeout ? 0 : callTimeoutMs(), cancelKey: noTimeout ? trackerKey(id, swipe) : null }); // "tracking…"
            // Stale: another read started, the swipe changed, or the text it read is no longer the story shown.
            if (trackerGen(msg) !== genNo || swipeOf(msg) !== swipe || ctx().chat?.[id] !== msg || (msg.mes ?? '') !== story || newSwipePending(msg)) return;
            parsed = readTrackerAnswer(parseJsonAnswer(raw) ?? raw);
            if (!parsed.unreadable) break;
            // Empty, prose, or cut off mid-object: this try failed. It is never "nothing changed", and nothing is applied.
            noteCall(id, { kind: 'tracker', status: 'failed', reason: `the answer was not JSON${last > 1 || first > 1 ? ` (try ${attempt}${of ? ` of ${of}` : ''})` : ''}` });
        }
        if (parsed.unreadable) { status = 'failed'; unreadable = true; return; }
        const n = (parsed.place ? 1 : 0) + parsed.people.length + (parsed.wait ? 1 : 0);
        noteCall(id, { kind: 'tracker', status: 'ok', reason: n ? `${n} change${n === 1 ? '' : 's'}` : 'nothing changed' });
        const before = (msg.extra?.[NPC_KEY] ?? []).length;
        await applyTrackerResult(id, parsed, { present, behind, refs });
        personChanged = (msg.extra?.[NPC_KEY] ?? []).length !== before; // a person stamp landed: the Cast pane needs the new state
        if (trackerGen(msg) === genNo && swipeOf(msg) === swipe) status = hasTrackerCard(msg) ? 'carded' : 'tracked';
    } catch (e) {
        console.warn('[WorldScrawl] tracker', e?.message || e);
        // A timeout or a cancel was already noted by the call itself (its words say which); no second try follows a timeout.
        if (e?.code === 'timeout') { timedOut = true; reason = `the model didn't answer within ${timeoutText(e.ms ?? callTimeoutMs())} (timed out)`; }
        else if (e?.code === 'cancelled') { cancelled = true; reason = 'you cancelled the request'; }
        else { reason = e?.message || String(e); noteCall(id, { kind: 'tracker', status: 'failed', reason }); }
        if (trackerGen(msg) === genNo && swipeOf(msg) === swipe) status = 'failed';
    } finally {
        markTracked(msg, genNo, status, { tries, unreadable, timedOut, cancelled, reason, refs: effectRefs });
        if (status) { syncSwipeExtra(msg); try { await ctx().saveChat?.(); } catch (e) { console.warn('[WorldScrawl] save', e?.message || e); } }
        renderPatchCards();
        // The footer's "Named NPCs present" reads the same stamps: redraw this reply's footer (and any after it) too.
        if (status === 'carded' || status === 'tracked') await renderExitsFrom(id).catch(e => console.warn('[WorldScrawl] exits', e?.message || e));
        if (personChanged) try { broadcastMapState(); } catch { /* map window may not be open */ } // debounced: one post per tick
    }
}
/** A swipe drops the tracker stamps of the story just left, then reads the swipe now showing. A swipe that is still
 *  being written is read when its reply arrives (onReplyForFlags), not now: mes still holds the old text. */
export async function onStorySwipe(id) {
    if (!isOn()) return;
    const msg = ctx().chat?.[Number(id)];
    if (!msg || msg.is_user || msg.is_system) return;
    dropTrackerMarks(msg);
    bumpTracker(msg);
    invalidateAppearance(msg);
    syncSwipeExtra(msg);
    await runTracker(Number(id));
    await ensureAppearanceRebuilds(Number(id)).catch(e => console.warn('[WorldScrawl] appearance rebuild', e));
}

/** A reply arrived: a pasted [ws_flag: ...] tag is still read. The narrator is not told to write one. */
export async function onReplyForFlags(id) {
    if (!isOn()) return;
    const c = ctx(), msg = c.chat?.[id];
    if (!msg || msg.is_user || msg.is_system) return;
    await refreshLivePlaces();
    let flag = null;
    const emitted = [];
    const norm = normalizeWsTags(msg.mes ?? '');
    if (norm !== (msg.mes ?? '')) { msg.mes = norm; if (Array.isArray(msg.swipes) && msg.swipes[swipeOf(msg)] !== undefined) msg.swipes[swipeOf(msg)] = msg.mes; }
    if (pendingUserFlag) {
        const u = pendingUserFlag; pendingUserFlag = null;
        const um = c.chat?.[u.start];
        if (u.chat === chatKey() && um?.extra?.[FLAG_KEY]?.status === 'user' && replyAfter(c.chat, u.start) === id) { delete um.extra[FLAG_KEY]; flag ??= { note: u.note, hint: u.hint, start: u.start, source: 'button' }; renderPatchCards(); }
    }
    const lf = takeLoreFlags(msg.mes ?? ''), lorePlaces = lf.places;
    if (lf.text !== (msg.mes ?? '')) {
        msg.mes = lf.text.trimEnd();
        if (Array.isArray(msg.swipes) && msg.swipes[swipeOf(msg)] !== undefined) msg.swipes[swipeOf(msg)] = msg.mes;
        try { c.updateMessageBlock?.(id, msg); } catch {}
    }
    if (lorePlaces.length) {
        try {
            const loc = await currentLocation();
            msg.extra = msg.extra ?? {};
            msg.extra[LORE_KEY] = (msg.extra[LORE_KEY] ?? []).filter(r => (r?.swipe ?? 0) !== swipeOf(msg));
            for (const pl of new Set(lorePlaces)) requestLore(msg, loc, pl, 'flag');
            await c.saveChat?.();
        } catch (e) { console.warn('[WorldScrawl] lore flag', e.message); }
    }
    const ff = takeFoundFlags(msg.mes ?? ''), foundNames = ff.names;
    if (ff.text !== (msg.mes ?? '')) {
        msg.mes = ff.text.trimEnd();
        if (Array.isArray(msg.swipes) && msg.swipes[swipeOf(msg)] !== undefined) msg.swipes[swipeOf(msg)] = msg.mes;
        try { c.updateMessageBlock?.(id, msg); } catch {}
    }
    if (foundNames.length) await applyFound(msg, foundNames, 'flag');
    const kf = takeNameFlags(msg.mes ?? ''), learned = kf.names;
    if (kf.text !== (msg.mes ?? '')) {
        msg.mes = kf.text.trimEnd();
        if (Array.isArray(msg.swipes) && msg.swipes[swipeOf(msg)] !== undefined) msg.swipes[swipeOf(msg)] = msg.mes;
        try { c.updateMessageBlock?.(id, msg); } catch {}
    }
    if (learned.length) {
        msg.extra = msg.extra ?? {};
        msg.extra[NPC_KEY] = (msg.extra[NPC_KEY] ?? []).filter(s => !(s?.type === 'npc_name' && s.source === 'flag' && (s.swipe ?? 0) === swipeOf(msg)));
        for (const nm of new Set(learned)) await learnName(msg, { target: nm, heard: nm, source: 'flag' });
        await c.saveChat?.();
    }
    const nf = takeNpcFlags(msg.mes ?? ''), npcNames = nf.names;
    if (nf.text !== (msg.mes ?? '')) {
        msg.mes = nf.text.trimEnd();
        if (Array.isArray(msg.swipes) && msg.swipes[swipeOf(msg)] !== undefined) msg.swipes[swipeOf(msg)] = msg.mes;
        try { c.updateMessageBlock?.(id, msg); } catch {}
    }
    if (npcNames.length) {
        msg.extra = msg.extra ?? {};
        msg.extra[NPC_FLAG_KEY] = [...(msg.extra[NPC_FLAG_KEY] ?? []).filter(f => (f?.swipe ?? 0) !== swipeOf(msg)), { swipe: swipeOf(msg), names: [...new Set(npcNames)] }];
        await c.saveChat?.();
    }
    const m = FLAG_TAG.exec(msg.mes ?? '');
    if (m) {
        msg.mes = msg.mes.replace(FLAG_TAG, '').trimEnd();
        if (Array.isArray(msg.swipes) && msg.swipes[swipeOf(msg)] !== undefined) msg.swipes[swipeOf(msg)] = msg.mes;
        try { c.updateMessageBlock?.(id, msg); } catch {}
        const [hint, ...rest] = m[1].split('|');
        const kind = hint.trim().toLowerCase();
        emitted.push(`ws_flag ${kind}`);
        if ((kind === 'wait' || kind === 'sleep') && !pendingWait) {
            const tg = parseWaitTag(rest.join('|')); const w = await planWait(tg.args, kind === 'sleep' || tg.sleep, tg.reason, { narrator: true });
            if (!w.error) pendingWait = w; else { console.warn('[WorldScrawl] wait tag:', w.error); noteCall(id, { kind: `ws_flag ${kind}`, status: 'failed', reason: w.error }); }
        } else if (kind === 'discover') flag ??= { kind: 'discover', hint: '', note: rest.join('|').trim(), source: 'tag' };
        else flag ??= { hint: rest.length ? hint.trim() : '', note: (rest.length ? rest.join('|') : hint).trim(), source: 'tag' };
        await c.saveChat?.();
    }
    const wt = WAIT_TAG.exec(msg.mes ?? '');
    if (wt) {
        emitted.push('wait tag');
        msg.mes = msg.mes.replace(WAIT_TAG, '').trimEnd();
        if (Array.isArray(msg.swipes) && msg.swipes[swipeOf(msg)] !== undefined) msg.swipes[swipeOf(msg)] = msg.mes;
        try { c.updateMessageBlock?.(id, msg); } catch {}
        if (!pendingWait) { const tg = parseWaitTag(wt[1]); const w = await planWait(tg.args, tg.sleep, tg.reason, { narrator: true }); if (!w.error) pendingWait = w; else { console.warn('[WorldScrawl] wait tag:', w.error); noteCall(id, { kind: 'wait tag', status: 'failed', reason: w.error }); } }
        await c.saveChat?.();
    }
    if (pendingWait) { const w = pendingWait; pendingWait = null; await applyProposedWait(id, w); }
    if (flag && flag.kind !== 'wait' && digFailedBefore(c.chat, id)) { console.log('[WorldScrawl] map flag ignored: breaking through failed on this turn, so nothing new opened'); noteCall(id, { kind: `ws_flag ${flag.kind ?? ''}`.trim(), status: 'skipped', reason: 'breaking through failed on this turn' }); flag = null; }
    if (flag) await flagMessage(id, flag);
    // 5C B7: the narrator only narrates. [ws_npc: …] tags in a story reply (the lenient forms too, normalized above) are
    // removed and ignored: no stamp, no note, no warning. Person changes come from the after-reply tracker.
    const taken = takeNpcTags(msg.mes ?? '');
    noteCall(id, narratorNote(emitted));
    if (taken.text !== (msg.mes ?? '')) {
        msg.mes = taken.text;
        if (Array.isArray(msg.swipes) && msg.swipes[swipeOf(msg)] !== undefined) msg.swipes[swipeOf(msg)] = msg.mes;
        try { c.updateMessageBlock?.(id, msg); } catch {}
    }
    const bad = unreadTags(msg.mes ?? '');
    msg.extra = msg.extra ?? {};
    const keepBad = (msg.extra[BADTAG_KEY] ?? []).filter(b => (b?.swipe ?? 0) !== swipeOf(msg));
    if (bad.length || keepBad.length !== (msg.extra[BADTAG_KEY] ?? []).length) {
        msg.extra[BADTAG_KEY] = bad.length ? [...keepBad, { swipe: swipeOf(msg), tags: bad }] : keepBad;
        for (const t of bad) { console.warn('[WorldScrawl] unreadable tag:', t); noteCall(id, { kind: 'warning', status: 'failed', reason: `unreadable tag: ${t}` }); }
        await c.saveChat?.();
    }
    markUnreadTags();
    // An unknown person (here or not) whose name the player just used, as the narrator gave it earlier: learned before the tracker runs.
    if (settings().flagNpcs !== false) { try { if ((await learnSaidNames(id)).some(r => r?.ok)) await c.saveChat?.(); } catch (e) { console.warn('[WorldScrawl] player-line name', e?.message || e); } }
    await runTracker(id);
    maybeSuggest(id);
        if (msg.extra?.[REMEMBER_KEY] || (msg.extra?.[NPC_KEY] ?? []).length || (msg.extra?.[FOUND_KEY] ?? []).length || (msg.extra?.[NPC_WARN_KEY] ?? []).length) { await c.saveChat?.(); renderPatchCards(); }
}
const BADTAG_KEY = 'worldscrawl_badtags';
export const BADTAG_TITLE = "WorldScrawl couldn't read this tag";
/** Unread [ws_...] tags stay in the message, wrapped in a visible warning marker. */
export function markUnreadTags(root = globalThis.document) {
    if (!root?.querySelectorAll) return;
    for (const el of root.querySelectorAll('.mes_text')) {
        const walker = el.ownerDocument.createTreeWalker(el, 4);
        const hits = [];
        for (let n = walker.nextNode(); n; n = walker.nextNode()) if (/\[\s*ws[_ ]/i.test(n.nodeValue) && !n.parentElement?.closest('.worldscrawl_badtag')) hits.push(n);
        for (const n of hits) {
            const frag = el.ownerDocument.createDocumentFragment();
            let last = 0; const txt = n.nodeValue;
            for (const m of txt.matchAll(/\[\s*ws[_ ][^\]]{0,300}\]/gi)) {
                frag.append(txt.slice(last, m.index));
                const sp = el.ownerDocument.createElement('span');
                sp.className = 'worldscrawl_badtag'; sp.title = BADTAG_TITLE; sp.style.cssText = 'color:#b8860b;background:rgba(255,200,0,.15);border:1px dashed #b8860b;border-radius:3px;padding:0 2px;cursor:help'; sp.textContent = `⚠ ${m[0]}`;
                frag.append(sp); last = m.index + m[0].length;
            }
            if (!last) continue;
            frag.append(txt.slice(last)); n.replaceWith(frag);
        }
    }
}
/** Did the player's turn just before reply `id` fail to break through? Then the reply must not add a room or passage. */
export function digFailedBefore(chat, id) {
    for (let i = id - 1; i >= 0; i--) { const m = chat[i]; if (m?.is_user) return !!m.extra?.worldscrawl_dig_failed; if (m && !m.is_system) return false; }
    return false;
}

export { analyzeDiscovery, discardFlag, keepFlag, registerTools, syncSwipeExtra, undoFlag };
