// Card descriptors: the only per-type card code that decides what a card shows. Pure (no DOM): the chat and the map
// window build the same card from the same plain data, and plugin/ui/card.mjs draws it. Each adapter declares its
// allowed actions from ACTIONS below (the card shows exactly those, in its own fixed order and labels).

/** The action matrix: which actions each card type may offer in each state. An adapter's list is filtered through it. */
export const ACTIONS = {
    place: { working: ['again', 'discard'], review: ['again', 'edit', 'close', 'scope', 'extra:newroom', 'rewrite', 'approve', 'discard'], failed: ['again', 'discard'], kept: ['edit', 'close', 'save', 'off', 'undo'], off: ['on', 'undo'], info: ['again', 'discard'] },
    // A person change whose rewrite failed keeps Edit and the scope switch: the Change box is how it is asked again.
    person: { working: ['again', 'discard'], review: ['again', 'edit', 'close', 'scope', 'rewrite', 'approve', 'discard'], failed: ['again', 'edit', 'close', 'scope', 'rewrite', 'discard'], kept: ['edit', 'close', 'save', 'end', 'unend', 'off', 'undo'], off: ['on', 'undo'], info: [] },
    // A failed rebuild for what the change went back to adds the job card's Check again (the same action and handler).
    expiry: { info: ['cancel', 'again', 'edit', 'close', 'save'] },
    // Approve while it is still preparing saves the card as soon as it is ready (the call in flight, never a second one).
    // extra:schedule is Check schedule again: it asks only the daily pattern question again. Cancel shows only while a
    // Retry with no timeout runs (it kills that request).
    remember: { working: ['cancel', 'approve', 'discard'], review: ['again', 'edit', 'close', 'extra:schedule', 'rewrite', 'approve', 'discard'], failed: ['again', 'discard'] },
    fact: { review: ['edit', 'close', 'approve', 'discard'], kept: ['edit', 'close', 'save', 'off', 'undo'], off: ['on', 'undo'] },
    found: { kept: ['edit', 'close', 'save', 'off', 'undo'], off: ['on', 'undo'] },
    wait: { review: ['edit', 'close', 'approve', 'discard'] },
    // Cancel shows only while a Retry with no timeout runs (it kills that request).
    job: { working: ['cancel'], failed: ['again'] },
    // The after-reply check that failed: Retry (labelled so on the card) reads the reply once more.
    track: { working: ['cancel'], failed: ['again'] },
};
/** The actions a type may offer in a state. */
export const allowedActions = (type, state) => ACTIONS[type]?.[state] ?? [];
/** Keep only what the matrix allows (an adapter can't add a button the matrix doesn't have). */
export function within(type, state, actions) {
    const ok = new Set(allowedActions(type, state));
    return actions.filter(a => a && ok.has(a.id));
}
const act = (id, title, decides = false, more = {}) => ({ id, title, decides, ...more });
/** Cancel: stop our wait (the late answer is dropped). If this is the only WorldScrawl call waiting, SillyTavern is also
 *  told to stop its raw generation, which may stop group auto-mode. */
export const cancelTitle = what => `Stop the request to the model. ${what} goes back to failed, and you can retry. If nothing else is waiting on the model, this also stops SillyTavern's raw generation, which may stop group auto-mode.`;
/** A failure reason as a sentence on a card: first letter up, a full stop at the end. */
export const failureText = r => { const t = String(r ?? '').trim(); return t ? `${t[0].toUpperCase()}${t.slice(1)}${/[.!?]$/.test(t) ? '' : '.'}` : ''; };

/**
 * A proposed map change (area flag in review). v: {key, invalid, summary, relocateTo, busy ('light'|'full'|''), scoped,
 * full, why, rewriteError, preview, editing, intent, unmerged, mergedNames}.
 */
export function placeReview(v) {
    const state = v.busy ? 'working' : 'review';
    const notes = [];
    if (v.relocateTo) notes.push({ text: `The party will be moved to ${v.relocateTo}.`, tone: 'info', cls: 'worldscrawl_relocate' });
    if (v.busy) notes.push({ text: `🗺 Rewriting the text as ${v.busy === 'full' ? 'a full rewrite' : 'a light touch'}…`, tone: 'busy', cls: 'worldscrawl_rewriting' });
    else if (v.scoped) notes.push({ text: `${v.full ? 'Full rewrite' : 'Light touch'}${v.why ? `: ${v.why}` : ''}`, tone: 'scope', cls: 'worldscrawl_scope' });
    if (v.rewriteError && !v.busy) notes.push({ text: `⚠ ${v.rewriteError}`, tone: 'error', cls: 'worldscrawl_rewrite_error' });
    const actions = v.busy
        ? [act('again', 'Ask again with this story range', true), act('discard', 'Leave the map as it is', true)]
        : [act('again', 'Ask again with this story range', true),
            v.editing ? act('close', 'Forget the edits and keep the suggestion as it was') : act('edit', 'Change, add or remove parts of this change before approving it'),
            v.scoped ? act('scope', v.full ? 'Rewrite the text again, changing only what this names (exits, rooms and durations stay as they are)' : 'Rewrite the text again so it fits what the place is now (exits, rooms and durations stay as they are)', true, { to: v.full ? 'light' : 'full' }) : null,
            !v.editing && v.unmerged ? act('extra:newroom', `Add a separate new room instead of connecting to ${(v.mergedNames ?? []).join(', ')}`) : null,
            v.editing ? act('rewrite', 'Work out the map change again from the edited Change line', true) : null,
            act('approve', 'Put this change on the map', true),
            act('discard', 'Leave the map as it is', true)];
    return {
        key: v.key, type: 'place', state, pending: true, cls: 'worldscrawl_flagreview',
        title: v.invalid ? "🗺 The suggested change didn't fit the map. Press Edit to fix it (Approve opens the editor):" : '🗺 Proposed map change:',
        summary: v.summary ?? [], notes,
        panel: { type: 'place', preview: v.preview },
        editor: v.editing ? { key: v.key, intent: { label: 'Change:', value: v.intent ?? '', cls: 'worldscrawl_flag_intent' }, fields: [], form: 'patch' } : null,
        actions: within('place', state, actions),
    };
}

/**
 * A proposed person (appearance) change. v: {key, who, phase ('working'|'review'|'failed'), summary, panelRows, scoped,
 * heavy, why, clockError, failReason, editing, intent, fields: [{key, label, value, data}]}.
 */
/** 4-G: the one field a person change card is about ('body' or 'outfit'), or '' for a change to both. */
/** A short card label for an appearance change: a target key, or a leftover body/outfit field. */
export function personField(fields, target = '') {
    const t = String(target ?? '').trim();
    if (t === 'appearance' || t === 'full') return 'appearance';
    if (t === 'appearance.notes' || t === 'notes' || t === 'body') return 'notes';
    if (t === 'outfit.note' || t === 'outfit' || t === 'note') return 'outfit';
    if (t === 'appearance.gist' || t === 'looks' || t === 'gist') return 'looks';
    if (t.startsWith('appearance.features.')) return t.slice('appearance.features.'.length).replace(/_/g, ' ');
    if (t.startsWith('outfit.worn')) return 'worn';
    if (t.startsWith('outfit.carried')) return 'carried';
    if (t.startsWith('appearance.marks')) return 'marks';
    const own = [...new Set((Array.isArray(fields) ? fields : String(fields ?? '').split(/[+,|/]/)).map(f => String(f ?? '').trim().toLowerCase()).filter(f => f === 'body' || f === 'outfit' || f === 'notes'))];
    if (own.length === 1) return own[0] === 'body' ? 'notes' : own[0];
    return '';
}
/** The why a person change carries when the tracker gave no pick for it (extension/scene.mjs stamps it). */
export const SCOPE_NOT_JUDGED = 'not judged, so the default';
/** LD-12: an add / set / remove the engine composed itself (no model rewrite ran, and none was asked for) has no light/full pick worth showing. */
export const engineComposed = v => !!v && v.scoped === true && !v.heavy && !!v.op && v.op !== 'full' && v.op !== 'end' && (!v.why || v.why === SCOPE_NOT_JUDGED);
export function personReview(v) {
    const phase = v.phase || 'working';
    const notes = [];
    if (v.clockError) notes.push({ text: v.clockError, tone: 'error', cls: 'worldscrawl_clock_error' });
    // Its rewrite failed: the reason here, not on a second (job) card.
    if (phase === 'failed' && v.failReason) notes.push({ text: `⚠ ${v.failReason}`, tone: 'error', cls: 'worldscrawl_remember_failed' });
    if (v.scoped && !engineComposed(v)) notes.push({ text: `${v.heavy ? 'Full rewrite' : 'Light touch'}${v.why ? `: ${v.why}` : ''}`, tone: 'scope', cls: 'worldscrawl_scope' });
    const labelOf = f => f === 'notes' || f === 'body' ? 'Notes' : f === 'outfit' ? 'Outfit' : f === 'looks' ? 'Looks' : f === 'appearance' ? 'Appearance' : f ? f[0].toUpperCase() + f.slice(1) : '';
    const what = labelOf(v.field).toLowerCase() || 'appearance';
    const head = labelOf(v.field) ? `${labelOf(v.field)}: ` : '';
    const summary = phase === 'review' ? (v.summary?.length ? v.summary : [`${v.who}: no change to ${v.field ? what : 'appearance'}`]) : [];
    const actions = [act('again', `Ask again for this ${what}`, true)];
    if (phase !== 'working') actions.push(v.editing ? act('close', 'Forget the edits and keep the suggestion as it was') : act('edit', 'Change what this does before approving it'));
    if (v.scoped && phase !== 'working') actions.push(act('scope', v.heavy ? 'Rewrite again, changing only what this names' : 'Rewrite again, reworking anything this change affects', true, { to: v.heavy ? 'light' : 'heavy' }));
    if (v.editing) actions.push(act('rewrite', `Rewrite the ${what} for the edited change`, true));
    if (phase === 'review') actions.push(act('approve', v.editing ? `Apply the ${what} exactly as typed in the boxes` : `Apply the reviewed ${what}`, true));
    actions.push(act('discard', 'Do not change this person', true));
    return {
        key: v.key, type: 'person', state: phase, pending: true, cls: 'worldscrawl_npcpending',
        title: `👤 ${head}${phase === 'failed' ? `Appearance for ${v.who} did not resolve.` : phase === 'review' ? 'Proposed person change:' : `Preparing a change to ${v.who}…`}`,
        summary, notes,
        // A one-field card's panel shows its own field (the other one only if it changed).
        panel: phase === 'review' ? { type: 'fields', title: v.who, tag: 'person', rows: (v.panelRows ?? []).filter(r => !v.field || r.field === v.field || r.changed) } : null,
        editor: v.editing ? { key: v.key, intent: { label: 'Change:', value: v.intent ?? '', cls: 'worldscrawl_npc_intent' }, fields: phase === 'review' ? (v.fields ?? []) : [] } : null,
        actions: within('person', phase, actions),
    };
}

/**
 * A kept person (appearance) change on its message. v: {key, state ('kept'|'off'), text, editing, intent, hasIntent,
 * field ('body'|'outfit' for a one-field change), fields: [{key, label, value, data}]}. Edit opens the same Change: + Body/Outfit editor as the review card.
 * LD-20 item 9: canEnd (a temporary change still in force) adds End now; endedAt ({time, message}) says where it was ended
 * early and offers Undo end; endStamp (the end itself, on the message where it was ended) has Undo only.
 */
export function personKept(v) {
    const state = v.state === 'off' ? 'off' : 'kept';
    // 5A: a one-field kept change (v.field 'body' or 'outfit') names its own field, like the review card.
    const what = v.field === 'body' || v.field === 'outfit' ? v.field : 'body and outfit';
    const notes = v.endedAt ? [{ text: `Ended at ${v.endedAt.time} (message #${v.endedAt.message})`, tone: 'scope', cls: 'worldscrawl_npc_ended' }] : [];
    const actions = v.endStamp
        ? [act('undo', 'Take the end back: the change is in force again until it runs out', true)]
        : state === 'off'
        ? [act('on', 'Use this change again', true), act('undo', 'Remove this change (deleting the message does the same)', true)]
        : [v.editing ? act('close', 'Forget the edits') : act('edit', `Change the words or the ${what} text of this change`),
            v.editing ? act('save', `Keep the ${what} exactly as typed (or ask again for an edited Change line)`, true) : null,
            v.canEnd && !v.endedAt ? act('end', 'Stop this temporary change now; it stays in force before this point', true) : null,
            v.endedAt ? act('unend', 'Take the early end back: the change runs until its own end', true) : null,
            act('off', 'Keep the change here but stop using it', true),
            act('undo', 'Remove this change (deleting the message does the same)', true)];
    return {
        key: v.key, type: 'person', state, pending: false, cls: 'worldscrawl_npcchange',
        title: v.text, summary: [], notes, panel: null,
        editor: v.editing ? { key: v.key, intent: v.hasIntent === false ? null : { label: 'Change:', value: v.intent ?? '', cls: 'worldscrawl_npc_intent' }, fields: v.fields ?? [] } : null,
        actions: within('person', state, actions),
    };
}

/**
 * The rebuild of what an expiry went back to, on the expiry card itself (the job card's line and its Check again, not
 * a second card). jobs: [{name, status ('working'|'failed'), reason, domain}]. Shared by the person and place expiry cards.
 */
function expiryJobs(key, jobs, editing) {
    const notes = [], actions = [];
    const list = (jobs ?? []).map(j => appearJob({ key, name: j.name, status: j.status, reason: j.reason ?? '', domain: j.domain, part: j.part, kind: j.kind, cancelKey: j.cancelKey }));
    for (const job of list) notes.push(job.state === 'failed' ? { text: `⚠ ${job.title}`, tone: 'error', cls: 'worldscrawl_remember_failed' } : { text: job.title, tone: 'busy', cls: 'worldscrawl_rebuilding' });
    if (!editing) {
        const cancel = (jobs ?? []).some(j => j.status !== 'failed' && j.cancelKey);
        if (cancel) actions.push(jobCancel());
        const failed = (jobs ?? []).filter(j => j.status === 'failed');
        if (failed.length) actions.push(jobAgain({ ...failed[0], kind: failed.some(jobNeedsPatience) ? 'timeout' : failed[0].kind })); // one retry asks again for every failed rebuild on the card
    }
    return { notes, actions };
}

/**
 * The collapse rule for expiry cards (people and places alike): expiries one rebuild covers are ONE card. `keysOf(item)`
 * gives what the rebuild is for (a person: their id; a place: the texts the change wrote); items sharing any key, directly
 * or through another item, are one group. Groups keep the order of their first item. Returns [[item, ...], ...].
 */
export function groupExpiries(items, keysOf) {
    const groups = [];
    for (const it of items ?? []) {
        const keys = new Set(keysOf(it) ?? []);
        const hit = groups.filter(g => [...keys].some(k => g.keys.has(k)));
        const into = hit[0] ?? { items: [], keys: new Set() };
        if (!hit.length) groups.push(into);
        for (const g of hit.slice(1)) { into.items.push(...g.items); for (const k of g.keys) into.keys.add(k); groups.splice(groups.indexOf(g), 1); }
        into.items.push(it);
        for (const k of keys) into.keys.add(k);
    }
    return groups.map(g => g.items);
}
const ranOut = (who, whats) => whats.map(w => (who ? `${who}: "${w}" ran out` : `"${w}" ran out`));

/**
 * A person's temporary change ran out (info, already applied). v: {key, who, what (or whats: several changes one
 * rebuild covers, one card), rows (before = while it lasted, after = now), editing, fields, edited, jobs?: [{name,
 * status, reason, part}] (the appearance rebuild after it: working, or failed with Check again)}. Edit opens
 * Body/Outfit; Approve edited writes a new kept change.
 */
export function personExpiry(v) {
    const actions = v.edited ? [] : v.editing
        ? [act('close', 'Forget the edits'), act('save', `Keep ${v.who}'s body and outfit exactly as typed in the boxes`, true)]
        : [act('edit', `Change what ${v.who} went back to`)];
    const jobs = expiryJobs(v.key, v.jobs ?? (v.failed ? [{ name: v.who, status: 'failed', reason: v.failed.reason ?? '' }] : []), v.editing);
    actions.unshift(...jobs.actions);
    return {
        key: v.key, type: 'expiry', state: 'info', pending: false, cls: 'worldscrawl_npcexpired',
        title: '👤 A temporary change ran out:', summary: ranOut(v.who, v.whats ?? [v.what]), notes: jobs.notes,
        panel: v.rows?.length ? { type: 'fields', title: v.who, tag: 'ran out', rows: v.rows } : null,
        editor: v.editing ? { key: v.key, intent: null, fields: v.fields ?? [] } : null,
        actions: within('expiry', 'info', actions),
    };
}

/**
 * A temporary map change ran out: the room the party was in (the passage sealed), or a timed change to a place's text
 * (smoke filling a room), or both when one change made the room and rewrote text elsewhere (room: the room's name; one
 * card for the whole change). v: {key, name, room?, what? (or whats: several changes to the same text, one card), preview (before = with the temporary change, after = now) or null while
 * it loads, loadError, editing, intent, edited, jobs?: [{name, status, reason}] (the place text rebuild after it:
 * working, or failed with Check again)}. Edit opens the map form and Change:; Approve edited stamps a new kept map change
 * on the notice.
 */
export function placeExpiry(v) {
    const actions = v.edited ? [] : v.editing
        ? [act('close', 'Forget the edits'), act('save', 'Put the edited change on the map, for good, from this notice on', true)]
        : [act('edit', 'Change what the place went back to (starts from the change that ran out, kept for good)')];
    const notes = [];
    if (!v.preview && !v.edited) notes.push({ text: v.loadError ? `⚠ ${v.loadError}` : 'Working out what changed…', tone: v.loadError ? 'error' : 'muted', cls: 'worldscrawl_expiry_loading' });
    const jobs = expiryJobs(v.key, (v.jobs ?? []).map(j => ({ ...j, domain: 'place' })), v.editing);
    notes.push(...jobs.notes);
    actions.unshift(...jobs.actions);
    const whats = v.whats ?? (v.what ? [v.what] : []);
    return {
        key: v.key, type: 'expiry', state: 'info', pending: false, cls: 'worldscrawl_placeexpired',
        title: '🗺 A temporary map change ran out:', summary: whats.length ? [...(v.room ? [`${v.room} ran out`] : []), ...ranOut(v.name, whats)] : [`${v.name} ran out`], notes,
        panel: v.preview ? { type: 'place', preview: v.preview } : null,
        editor: v.editing ? { key: v.key, intent: { label: 'Change:', value: v.intent ?? '', cls: 'worldscrawl_flag_intent' }, fields: [], form: 'patch' } : null,
        actions: within('expiry', 'info', actions),
    };
}

/**
 * The Remember card's fields, in order: [key, label, kind], the v2 record's paths in tier order (identity, Looks,
 * engaged detail). `starts` is the attitude toward the player ("friendly — why"); `features` is one "key: text" per line.
 */
export const REMEMBER_FIELDS = [['name', 'Name', 'text'], ['pronouns', 'Pronouns', 'text'], ['role', 'Role', 'text'], ['gist', 'Who', 'text'], ['looks', 'Looks', 'textarea'],
    ['features', 'Features', 'list'], ['body', 'Notes', 'textarea'], ['outfit', 'Wearing', 'textarea'], ['manner', 'Manner', 'textarea'], ['speech', 'Speech', 'textarea'],
    ['says', 'Says', 'text'], ['wants', 'Wants', 'text'], ['starts', 'Starts', 'text'], ['facts', 'Facts', 'list'], ['memory', 'Memory', 'list']];
/** A parsed remember answer as editor text: {name, pronouns, role, gist, …, features (key: text per line), starts, facts and memory (one per line)}. */
export function rememberValues(got = {}) {
    const d = got.disposition;
    return { name: got.name ?? '', pronouns: got.pronouns ?? '', role: got.role ?? '', gist: got.gist ?? '', looks: got.looks ?? '',
        features: Object.entries(got.features ?? got.appearance?.features ?? {}).map(([k, v]) => `${k}: ${typeof v === 'string' ? v : v?.text ?? ''}`).join('\n'), body: got.body ?? '', outfit: got.outfit ?? '',
        manner: got.manner ?? '', speech: got.speech ?? '', says: got.says ?? '', wants: got.wants ?? '',
        starts: d?.value ? `${d.value}${d.reason ? ` — ${d.reason}` : ''}` : '', facts: (got.facts ?? []).join('\n'), memory: (got.memory ?? []).join('\n') };
}
/** The card field a made-up path (Remember's `unconfirmed`) sits in; '' when none. */
export function unconfirmedField(path) {
    const p = String(path ?? '').trim();
    const map = { 'identity.role': 'role', 'identity.gist': 'gist', 'appearance.gist': 'looks', 'appearance.notes': 'body', 'outfit.note': 'outfit', pronouns: 'pronouns',
        'personality.manner': 'manner', 'personality.speech': 'speech', 'personality.says': 'says', 'personality.wants': 'wants', attitude: 'starts', 'relations.player': 'starts' };
    if (map[p]) return map[p];
    if (/^appearance\.features(\.|$)/.test(p)) return 'features';
    if (/^facts(\[|\.|$)/.test(p)) return 'facts';
    if (/^memory(\[|\.|$)/.test(p)) return 'memory';
    return '';
}
/** Which fields hold each made-up path: {fields: {key: [paths]}, loose: [paths in no field]}. */
export function inventedFields(got = {}) {
    const fields = {}, loose = [];
    for (const x of got.unconfirmed ?? []) {
        const k = unconfirmedField(x);
        if (!k) loose.push(x);
        else (fields[k] ??= []).push(x);
    }
    return { fields, loose };
}
/** The made-up paths left after the player changed `changed` fields: a changed field's marks go, the rest stay. */
export function inventedAfter(got = {}, changed = []) {
    const { fields } = inventedFields(got), gone = new Set(changed.flatMap(k => fields[k] ?? []));
    return (got.unconfirmed ?? []).filter(x => !gone.has(x));
}

/**
 * The Remember card. v: {key, name, suggested, phase ('working'|'review'|'failed'), saving, got, editing, values, intent,
 * schedule: {phase ('working'|'ok'|'failed'), text, reason} | null, scheduleFields: [editor boxes], scheduleError, scheduleWarning}.
 * The panel is a new person (empty befores); made-up details are marked ⚠ on their fields. The schedule line is the
 * daily pattern question: working, the pick, or passing through; Edit adds its Pattern / Job / Home / Favorites boxes.
 */
export function rememberReview(v) {
    const phase = v.saving ? 'working' : v.phase || 'working', got = v.got;
    const notes = [];
    if (v.saving) notes.push({ text: 'Saving…', tone: 'muted', cls: 'worldscrawl_remember_preparing' });
    else if (phase === 'working') notes.push({ text: 'Preparing…', tone: 'muted', cls: 'worldscrawl_remember_preparing' });
    else if (phase === 'failed') notes.push({ text: `Could not prepare the card.${v.failure?.reason ? ` ${failureText(v.failure.reason)}` : ''}`, tone: 'error', cls: 'worldscrawl_remember_failed' });
    let summary = [], panel = null;
    if (phase === 'review' && got) {
        summary = [`New person: ${got.name} — ${[got.role, got.gist].filter(Boolean).join('; ')}`, ...(got.unknownAs ? [`Shown as "${got.unknownAs}" until the name is learned`] : [])];
        const vals = rememberValues(got), inv = inventedFields(got);
        panel = { type: 'fields', title: got.name, tag: 'new person', rows: REMEMBER_FIELDS.filter(([k]) => k !== 'name').map(([k, label]) => ({ field: k, label: `${label}${inv.fields[k] ? ` ⚠ made up: ${inv.fields[k].join('; ')}` : ''}`, before: '', after: vals[k] })) };
        if (got.unconfirmed?.length) notes.push({ text: `Made up to fill gaps (not in the story): ${got.unconfirmed.map(x => `⚠ ${x}`).join('; ')}`, tone: 'warn', cls: 'worldscrawl_invented' });
    }
    const sch = v.schedule;
    if (sch) notes.push(sch.phase === 'working' ? { text: sch.text, tone: 'busy', cls: 'worldscrawl_schedule_working' }
        : sch.phase === 'failed' ? { text: `Schedule: ${sch.text}${sch.reason ? ` (${sch.reason})` : ''}`, tone: 'warn', cls: 'worldscrawl_schedule_failed' }
        : { text: `Schedule: ${sch.text}`, tone: 'info', cls: 'worldscrawl_schedule' });
    if (v.scheduleError) notes.push({ text: `⚠ ${v.scheduleError}`, tone: 'error', cls: 'worldscrawl_schedule_error' });
    else if (v.scheduleWarning) notes.push({ text: `Schedule: ${v.scheduleWarning}`, tone: 'warn', cls: 'worldscrawl_schedule_warning' });
    const actions = [];
    if (phase === 'working' && v.cancelable && !v.saving) actions.push(act('cancel', cancelTitle('The card')));
    if (phase === 'review') actions.push(act('again', 'Ask the model again', true));
    else if (phase === 'failed') actions.push(v.failure?.timedOut || v.failure?.cancelled
        ? act('again', 'Ask the model again and wait for the answer however long it takes (Cancel stops it)', true, { label: 'Retry with no timeout' })
        : act('again', 'Ask the model again', true));
    if (phase === 'review') actions.push(v.editing ? act('close', 'Forget the edits') : act('edit', 'Change any part of this card before saving it'));
    if (phase === 'review' && sch && sch.phase !== 'working') actions.push(act('extra:schedule', 'Ask again only for the daily pattern (job, home and favorite spots)'));
    if (phase === 'review' && v.editing) actions.push(act('rewrite', 'Ask again with the Change note: every field you typed stays as you typed it, the model fills only the rest', true));
    if (phase !== 'failed') actions.push(act('approve', phase === 'working' ? `Remember ${v.name} (saves the card as soon as it is ready)` : v.editing ? 'Save the card exactly as typed in the boxes' : `Save ${got?.name ?? v.name} as shown`, true));
    actions.push(act('discard', 'Not this scene. You can be asked again after the scene changes.', true));
    const vals = v.values ?? rememberValues(got ?? {});
    return {
        key: v.key, type: 'remember', state: phase, pending: true, cls: 'worldscrawl_remembercard', locked: !!v.saving,
        title: v.suggested ? `Remember ${v.name}? They have come up a few times.` : `Remember ${v.name}?`,
        summary, notes, panel,
        editor: v.editing && phase === 'review' ? { key: v.key, intent: { label: 'Change:', value: v.intent ?? '', cls: 'worldscrawl_remember_intent', title: 'A note for Rewrite with this, e.g. "older, and she runs the ferry"' },
            fields: [...REMEMBER_FIELDS.map(([k, label, kind]) => ({ key: k, label, value: vals[k] ?? '', kind, cls: `worldscrawl_remember_${k}`, ...(k === 'starts' ? { placeholder: 'hostile, unfriendly, indifferent, friendly or helpful — why' } : {}) })), ...(v.scheduleFields ?? [])] } : null,
        actions: within('remember', phase, actions),
    };
}

/**
 * A kept (or turned off) map change. v: {key, state ('kept'|'off'), what, editing, intent, preview (while editing),
 * inactive, cantApply}. Edit opens the same in-card editor as the review card (map form + Change:).
 */
export function placeKept(v) {
    const state = v.state === 'off' ? 'off' : 'kept';
    const notes = [];
    if (v.inactive) notes.push({ text: v.inactive, tone: 'muted', cls: 'worldscrawl_inactive' });
    else if (v.cantApply) notes.push({ text: `⚠ can't apply: ${v.cantApply}`, tone: 'error', cls: 'worldscrawl_cant_apply' });
    const actions = state === 'off'
        ? [act('on', 'Put this change back on the map', true), act('undo', 'Remove this change (deleting the message does the same)', true)]
        : [v.editing ? act('close', 'Forget the edits') : act('edit', 'Change this kept change here; it stays on this message'),
            v.editing ? act('save', 'Put the edited change on the map in place of this one', true) : null,
            v.inactive ? null : act('off', 'Take this change off the map for now (it stays here; turn it on again any time)', true),
            act('undo', 'Remove this change (deleting the message does the same)', true)];
    return {
        key: v.key, type: 'place', state, pending: false, cls: state === 'off' ? 'worldscrawl_change_off' : 'worldscrawl_change_kept',
        title: state === 'off' ? `🗺 Map change turned off: ${v.what}` : `🗺 Map changed here: ${v.what}`, summary: [], notes,
        panel: v.editing ? { type: 'place', preview: v.preview ?? null } : null,
        editor: v.editing ? { key: v.key, intent: { label: 'Change:', value: v.intent ?? '', cls: 'worldscrawl_flag_intent' }, fields: [], form: 'patch' } : null,
        actions: within('place', state, actions),
    };
}

/**
 * A person note (fact, memory, disposition, a remembered person, and the automatic rows: follow, name, schedule…).
 * v: {key, state ('review' for a pending lasting fact | 'kept' | 'off'), title, editing, editable, fields: [{key, label, value, kind}]
 * (the editor's boxes), rows (a panel, e.g. a remembered person's), tag, invented}.
 */
export function personNote(v) {
    const state = v.state === 'review' ? 'review' : v.state === 'off' ? 'off' : 'kept';
    const editable = v.editable ?? (v.fields ?? []).length > 0;
    const notes = [
        ...(v.invented ? [{ text: v.invented, tone: 'warn', cls: 'worldscrawl_invented' }] : []),
        ...((v.warnings ?? []).map(w => ({ text: `⚠ ${w}`, tone: 'warn', cls: 'worldscrawl_store_warn' }))),
    ];
    const actions = state === 'review'
        ? [v.editing ? act('close', 'Forget the edits') : act('edit', 'Change the words before approving'), act('approve', v.editing ? 'Add this to them for good, exactly as typed' : 'Add this to them for good', true), act('discard', 'Do not change this person', true)]
        : state === 'off'
            ? [act('on', 'Use this note again', true), act('undo', 'Remove this note (deleting the message does the same)', true)]
            : [editable ? (v.editing ? act('close', 'Forget the edits') : act('edit', 'Edit this note')) : null, editable && v.editing ? act('save', 'Keep the note exactly as typed', true) : null,
                act('off', 'Keep the note here but stop using it', true), act('undo', 'Remove this note (deleting the message does the same)', true)];
    return {
        key: v.key, type: 'fact', state, pending: state === 'review', cls: state === 'review' ? 'worldscrawl_npcpending' : 'worldscrawl_npcchange',
        title: v.title, summary: [], notes,
        panel: v.rows?.length ? { type: 'fields', title: v.who ?? '', tag: v.tag ?? 'person', rows: v.rows } : null,
        editor: v.editing && editable ? { key: v.key, intent: null, fields: v.fields } : null,
        actions: within('fact', state, actions),
    };
}

/** A person found at a place ("her 'the bar' is now …"). v: {key, state, title, editing, place}. */
export function foundKept(v) {
    const state = v.state === 'off' ? 'off' : 'kept';
    const actions = state === 'off'
        ? [act('on', 'Use this find again', true), act('undo', 'Remove this find (deleting the message does the same)', true)]
        : [v.editing ? act('close', 'Forget the edits') : act('edit', 'Change the room this where-label resolves to'), v.editing ? act('save', 'Use the room in the box', true) : null,
            act('off', 'Stop using this find', true), act('undo', 'Remove this find (deleting the message does the same)', true)];
    return {
        key: v.key, type: 'found', state, pending: false, cls: 'worldscrawl_found', title: v.title, summary: [], notes: [], panel: null,
        editor: v.editing ? { key: v.key, intent: null, fields: [{ key: 'place', label: 'Room', value: v.place ?? '', kind: 'place', cls: 'worldscrawl_found_place', placeholder: 'a room address or its name' }] } : null,
        actions: within('found', state, actions),
    };
}

/**
 * An area flag that is not a proposal (yet): the player's own message, checking, nothing found, can't be shown, failed.
 * v: {key, status ('user'|'working'|'nothing'|'cant'|'error'|other), text}. Check again re-reads the story range in the
 * card's range picker; Dismiss closes an info notice; Discard drops a failed one.
 */
export function placeStatus(v) {
    const state = v.status === 'working' ? 'working' : v.status === 'user' || v.status === 'nothing' ? 'info' : 'failed';
    const again = v.status === 'user' ? null : act('again', 'Ask again with this story range', true);
    const actions = state === 'working' ? [] : [again, act('discard', state === 'info' ? 'Dismiss this notice' : 'Leave the map as it is', true)];
    return {
        key: v.key, type: 'place', state, pending: false, cls: 'worldscrawl_flagstatus', title: v.text, titleCls: `worldscrawl_flag_${v.status}`,
        summary: [], notes: [], panel: null, editor: null,
        actions: within('place', state, actions),
    };
}

/**
 * A narrator wait for the player to approve. v: {key, label, amount, reason, before, after (clock text, '' if unknown),
 * editing}. Edit opens the amount; Approve (edited) lets that time pass; Discard lets none pass.
 */
export function waitReview(v) {
    const actions = [v.editing ? act('close', 'Forget the edits') : act('edit', 'Change how much time passes'),
        act('approve', v.editing ? 'Let the amount in the box pass instead' : `Let ${v.amount} pass`, true), act('discard', 'No time passes', true)];
    const notes = [];
    if (v.reason) notes.push({ text: `Why: ${v.reason}`, tone: 'info', cls: 'worldscrawl_wait_reason' });
    notes.push({ text: 'A shortened or discarded wait may disagree with the story text; swipe the reply to fix that.', tone: 'muted', cls: 'worldscrawl_wait_note' });
    return {
        key: v.key, type: 'wait', state: 'review', pending: true, cls: 'worldscrawl_waitcard',
        title: `⏳ The narrator passed time: ${v.label}.`, summary: [], notes,
        panel: { type: 'fields', title: '', tag: 'time', rows: [{ field: 'time', part: 'lasting', label: 'Time passes', before: v.before || 'now', after: v.after || v.label, changed: true }] },
        editor: v.editing ? { key: v.key, intent: null, fields: [{ key: 'amount', label: 'Amount', value: v.amount ?? '', kind: 'text', cls: 'worldscrawl_wait_amount', placeholder: 'e.g. 45m, 2h, 1h30m, until dawn' }] } : null,
        actions: within('wait', 'review', actions),
    };
}

/** What a rebuild job is, for its title: never a raw id (no name: a plain generic phrase). */
export function jobWhat(v) {
    const name = String(v?.name ?? '').trim();
    if (v?.domain === 'place') return name ? `Rebuild of ${name}` : 'Rebuild of a place text';
    if (v?.part === 'looks') return name ? `Looks line for ${name}` : 'Looks line';
    return name ? `Appearance rebuild for ${name}` : 'Appearance rebuild';
}
/**
 * A rebuild in flight or failed: a person's appearance (part 'looks': its Looks line), or a place text after a
 * temporary change ran out (domain 'place'). v: {key, name, status ('working'|'failed'), reason, domain?, part?}.
 */
export function appearJob(v) {
    const state = v.status === 'failed' ? 'failed' : 'working';
    const what = jobWhat(v);
    return {
        key: v.key, type: 'job', state, pending: state === 'failed', cls: 'worldscrawl_appearpending',
        title: state === 'failed' ? `${what} failed.${v.reason ? ` ${v.reason}` : ''}` : `${what}: working…`,
        titleCls: state === 'failed' ? 'worldscrawl_remember_failed' : '',
        summary: [], notes: [], panel: null, editor: null,
        actions: within('job', state, state === 'failed' ? [jobAgain(v)] : v.cancelKey ? [jobCancel()] : []),
    };
}
/** A rebuild that timed out (or that you cancelled) is retried with no timeout; any other failure is plainly asked again. */
export const jobNeedsPatience = v => v?.kind === 'timeout' || v?.kind === 'cancelled';
const jobAgain = v => (jobNeedsPatience(v)
    ? act('again', 'Ask the model again and wait for the answer however long it takes (Cancel stops it)', true, { label: 'Retry with no timeout' })
    : act('again', v.domain === 'place' ? 'Ask the model again to rebuild the text' : 'Ask the model again to rewrite the appearance', true));
const jobCancel = () => act('cancel', cancelTitle('The rebuild'));

/**
 * The after-reply check failed. v: {key, tries, unreadable (its answer could not be read), reason (anything else: a model or
 * network error, a timeout, a cancel), timedOut, cancelled}. Retry reads the reply once more; after a timeout or a cancel
 * it reads "Retry with no timeout".
 */
export function trackFailed(v) {
    const tries = Number(v.tries) > 1 ? ` (${v.tries} tries)` : '';
    const patient = !!(v.timedOut || v.cancelled);
    const title = v.unreadable || !v.reason ? `tracking failed: the answer could not be read${tries}. Nothing was added.` : `tracking failed: ${v.reason}${/[.!?]$/.test(v.reason) ? '' : '.'}`;
    return {
        key: v.key, type: 'track', state: 'failed', pending: false, cls: 'worldscrawl_trackfailed',
        title, titleCls: 'worldscrawl_remember_failed',
        summary: [], notes: [], panel: null, editor: null,
        actions: within('track', 'failed', [patient
            ? act('again', 'Read this reply again for changes and wait for the answer however long it takes (Cancel stops it)', true, { label: 'Retry with no timeout' })
            : act('again', 'Read this reply again for changes', true)]),
    };
}
/** The after-reply check running with no timeout (a Retry with no timeout): Cancel kills the request. */
export function trackWorking(v) {
    return {
        key: v.key, type: 'track', state: 'working', pending: false, cls: 'worldscrawl_trackworking',
        title: 'tracking… (no timeout)', titleCls: '', summary: [], notes: [], panel: null, editor: null,
        actions: within('track', 'working', [act('cancel', cancelTitle('The check'))]),
    };
}
/** The line a decided card leaves ("✓ Approved: …"). d: the stored decision {action, text}. */
export function resolvedText(d) {
    const verb = { approve: 'Approved', adjust: 'Approved (edited)', discard: 'Discarded' }[d?.action] ?? 'Done';
    return `✓ ${verb}${d?.text ? `: ${d.text}` : ''}`;
}
/** A decided card, kept as one dim line. */
export function resolvedNote(d) {
    return { key: '', type: 'resolved', state: 'resolved', pending: false, cls: 'worldscrawl_notice worldscrawl_resolved', title: resolvedText(d), summary: [], notes: [], panel: null, editor: null, actions: [] };
}
/** A warning about a change (an npc warning, a place's person warning): one "⚠" note. */
export function warnNote(text) {
    return { key: '', type: 'warn', state: 'info', pending: false, cls: 'worldscrawl_npcwarn', title: '', summary: [], notes: [{ text: `⚠ ${text}`, tone: 'warn', cls: 'worldscrawl_warn_text' }], panel: null, editor: null, actions: [] };
}
