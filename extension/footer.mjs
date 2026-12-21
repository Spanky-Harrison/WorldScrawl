// Moved out of index.js unchanged (see docs/CODEMAP.md).
import { timeLabel } from './timelabels.mjs';
import { presentAt } from './npc.mjs';
import { applyChanges, calendarLib, chatChanges, clockAt, defaultWorldId, gameDate, loadCalendar, placeWeatherNow, rememberWorlds, worldTimes } from './clock.mjs';
import { api, currentLocation, roomTokens } from './doors.mjs';
import { WORLD_KEY, activeWorld, broadcastMapState, ctx, goTarget, isOn, moveChatToWorld, settings, syncWorld } from './index.js';
import { applyReveals, chatAddresses, exitLabels, placeLabel, syncDoors } from './movement.mjs';
import { mapCtx, patchSig, relocateFrom } from './patches.mjs';
import { applyFacts, castPack, hopTargetPlace, npcEnv } from './scene.mjs';
import { DIRECTOR, canHop, canPick, castName, clearPendingHop, controlOn, noPickReason, pendingHop, pickControl, pickable, queueHop, scenePositionOf, viewpointNow } from './control.mjs';
import { ensureStartStamp } from './expiry.mjs';
import { renderPatchCards } from './waits.mjs';

// ---- Exits footer: display-only (DOM), never written into message.mes, so the model never sees it.
const exitsCache = new Map(); // "world|address" -> Promise<location|null> (never shared between worlds)
/** Cache key: the world the request goes to plus the address ("(start)" for the start room). */
const ck = (a, w = activeWorld || defaultWorldId || '', sig = patchSig()) => `${w}|${sig}${a ?? '(start)'}`;

/** /move returns the full new location: remember it so the next lookup needs no request. */
function primeCache(loc, w) { if (loc?.room_token) roomTokens.set(loc.address, loc.room_token); const k = ck(loc?.address, w); if (loc?.address && !exitsCache.has(k)) exitsCache.set(k, Promise.resolve(loc)); }

/**
 * Make sure these rooms (and the start room) are remembered, fetching all missing ones in ONE request
 * (GET /rooms). Used when rebuilding after a reload, instead of one /location request per room.
 */
function warmRooms(addresses) {
    const w = activeWorld || defaultWorldId || '';
    const missing = [...new Set(addresses)].filter(a => a && !exitsCache.has(ck(a, w)));
    const needStart = !exitsCache.has(ck(null, w));
    if (!missing.length) return needStart ? fetchLocationCached(null) : Promise.resolve();
    const batch = (async () => {
        try { const r = patchSig() ? await api('/rooms', { method: 'POST', body: JSON.stringify({ addresses: missing, ...mapCtx() }) }) : await api(`/rooms?addresses=${encodeURIComponent(missing.join(','))}`); return r.ok ? r.body : null; } catch { return null; }
    })();
    const remember = (key, p) => { exitsCache.set(key, p); p.then(v => { if (v?.room_token) roomTokens.set(v.address, v.room_token); if (!v && exitsCache.get(key) === p) exitsCache.delete(key); }); };
    for (const a of missing) remember(ck(a, w), batch.then(b => b?.rooms?.find(x => x.address === a) ?? null));
    if (needStart) remember(ck(null, w), batch.then(b => { if (b?.start) primeCache(b.start, w); return b?.start ?? null; }));
    return batch;
}

function fetchLocationCached(address) { return fetchRaw(address).then(l => { if (l?.room_token) roomTokens.set(l.address, l.room_token); return l ?? newRoom(address); }).then(applyReveals).then(applyChanges); }
/** A room this chat created (add_room change), built locally: the server only knows it per request (with changes). */
async function newRoom(address) {
    const ch = address && chatChanges().find(c => c.type === 'add_room' && c.address === address);
    if (!ch) return null;
    const near = ch.from ? await fetchRaw(ch.from) : null;
    const sub = near?.subregion ?? {};
    return { address, name: ch.name, display_name: placeLabel(ch.name, sub.name), description: ch.description, exits: [],
        region: near?.region ?? {}, subregion: sub, effective_lore: near?.effective_lore ?? {}, new_room: true };
}
function fetchRaw(address) {
    const w = activeWorld || defaultWorldId || '';
    const key = ck(address, w);
    if (!exitsCache.has(key)) {
        const p = (async () => {
            try {
                if (patchSig()) { // this chat changed the map: rooms come from the patched world
                    const r = await api('/rooms', { method: 'POST', body: JSON.stringify({ addresses: address ? [address] : [], ...mapCtx() }) });
                    return r.ok ? (address ? r.body.rooms?.[0] ?? null : r.body.start) : null;
                }
                const r = await api(address ? `/location/${encodeURIComponent(address)}` : '/start');
                if (r.ok && !address) primeCache(r.body, w);
                return r.ok ? r.body : null;
            } catch { return null; }
        })();
        p.then(v => { if (v?.room_token) roomTokens.set(v.address, v.room_token); if (!v) exitsCache.delete(key); }); // don't cache failures (server down)
        exitsCache.set(key, p);
    }
    return exitsCache.get(key);
}

/** The player's location in effect at message `id`: latest stamp at or before it, else null (= start). */
function locationAt(id) {
    const chat = ctx().chat ?? [];
    const p = scenePositionOf(chat, id);
    return p ? relocateFrom(p.address, p.index, chat.slice(0, id + 1)) : null;
}

export function exitsText(loc) {
    const exits = loc?.exits ?? [];
    return 'Exits: ' + (exits.length ? exitLabels(exits).join(', ') : 'none');
}

async function renderExits(id) {
    if (!isOn()) return;
    id = Number(id);
    const el = document.querySelector(`#chat .mes[mesid="${id}"]`);
    if (!el) return;
    el.querySelector('.worldscrawl_exits')?.remove();
    const msg = ctx().chat?.[id];
    if (!settings().showExits || !msg || msg.is_user || msg.is_system) return;
    const loc = await fetchLocationCached(locationAt(id));
    const fresh = document.querySelector(`#chat .mes[mesid="${id}"]`);
    if (!loc || !fresh || !settings().showExits) return;
    fresh.querySelector('.worldscrawl_exits')?.remove();
    const div = document.createElement('div');
    div.className = 'worldscrawl_exits';
    div.style.cssText = 'opacity:0.75;font-size:0.9em;margin-top:4px;font-style:italic;';
    const ch = ctx().chat ?? [];
    let lastReal = ch.length - 1;
    while (lastReal >= 0 && ch[lastReal]?.extra?.worldscrawl_notice) lastReal--;
    const isLast = id === lastReal;
    if (!isLast || !loc.exits?.length) div.textContent = exitsText(loc);
    else appendExitButtons(div, loc);
    if (isLast) { await loadCalendar(); const d = gameDate(ch.slice(0, id + 1)); if (d) { const t = document.createElement('div'); t.className = 'worldscrawl_clock'; const wx = placeWeatherNow(loc, ch.slice(0, id + 1)); t.textContent = calendarLib.shortDate(d) + (wx?.short ? ` · ${wx.short}` : ''); div.appendChild(t); } }
    const who = namedNpcsAt(ch, id, loc);
    if (who.length) { const n = document.createElement('div'); n.className = 'worldscrawl_npcs_here'; n.textContent = `Named NPCs present: ${who.join(', ')}`; div.append(n); }
    (fresh.querySelector('.mes_block') ?? fresh).appendChild(div);
}
/**
 * Display only (the exits footer, never the prompt): the carded people the engine places with the player at message
 * `id` (same presentAt as the people-here block, followers included), by the name the player knows or unknownAs.
 */
export function namedNpcsAt(chat, id, loc) {
    const pack = castPack();
    if (!pack?.npcs?.length || !calendarLib || !chat?.[id]) return [];
    try {
        return presentAt(chat, id, pack.npcs, npcEnv(chat, loc)).map(p => (p.known?.known === false && p.unknownAs ? p.unknownAs : p.name)).filter(Boolean);
    } catch (e) { console.warn('[WorldScrawl] npcs footer', e.message); return []; }
}

/** "Exits: " followed by one clickable entry per exit (shared by the footer and the can't-get-there message). */
function makeButton(label, title, onClick) {
    const b = document.createElement('span');
    b.className = 'worldscrawl_exit';
    b.title = title;
    b.style.cssText = 'cursor:pointer;text-decoration:underline;font-style:normal;';
    b.textContent = label;
    b.addEventListener('click', onClick);
    return b;
}

function appendExitButtons(el, loc) {
    el.append('Exits: ');
    const labels = exitLabels(loc.exits);
    loc.exits.forEach((e, i) => {
        if (i) el.append(', ');
        const b = makeButton(labels[i], `Go ${e.direction}`, () => goTarget({ direction: e.direction }));
        b.dataset.direction = e.direction;
        el.appendChild(b);
    });
}

function appendCandidateButtons(el, cands) {
    cands.forEach((x, i) => {
        if (i) el.append(', ');
        const b = makeButton(x.label, `Go to ${x.label}`, () => goTarget(x));
        b.classList.add('worldscrawl_candidate');
        b.dataset.address = x.address;
        el.appendChild(b);
    });
}

/** The latest can't-get-there message gets clickable exits (rebuilt from stored data, so it survives reloads). */
async function renderNotices() {
    const ch = ctx().chat ?? [];
    const last = ch.length - 1;
    for (const el of document.querySelectorAll('#chat .mes[mesid]')) {
        const id = Number(el.getAttribute('mesid'));
        const msg = ch[id];
        if (!msg?.extra?.worldscrawl_notice) continue;
        const text = el.querySelector('.mes_text');
        if (!text) continue;
        if (msg.extra.worldscrawl_notice_kind === 'missing_world') {
            const ws = msg.extra[WORLD_KEY] ? [] : msg.extra.worldscrawl_notice_worlds ?? [];
            if (!ws.length) { if (text.querySelector('.worldscrawl_exit')) text.textContent = msg.mes; continue; }
            text.textContent = '';
            text.append(msg.extra.worldscrawl_notice_prefix + ' ');
            ws.forEach((w, i) => { if (i) text.append(', '); const b = makeButton(w.name, `Move this chat to ${w.name}`, () => moveChatToWorld(w.id, id)); b.classList.add('worldscrawl_world_button'); b.dataset.world = w.id; text.appendChild(b); });
            text.append(']');
            continue;
        }
        if (msg.extra.worldscrawl_notice_kind === 'text') continue;
        const cands = msg.extra.worldscrawl_notice_kind === 'which' ? msg.extra.worldscrawl_notice_candidates ?? [] : null;
        const addr = msg.extra.worldscrawl_notice_loc;
        const loc = id === last && addr && !cands ? await fetchLocationCached(addr) : null;
        const isLatest = id === (ctx().chat?.length ?? 0) - 1;
        if (!isLatest || (cands ? !cands.length : !loc?.exits?.length)) {
            if (text.querySelector('.worldscrawl_exit')) text.textContent = msg.mes;
            continue;
        }
        text.textContent = '';
        text.append((msg.extra.worldscrawl_notice_prefix ?? "You can't get there from here.") + ' ');
        if (cands) appendCandidateButtons(text, cands); else appendExitButtons(text, loc);
    }
}

// ---- "Start your adventure": a [ws-start] marker in the greeting becomes a button (display only; message text untouched).
export const START_MARKER = '[ws-start]';
function renderStartButton() {
    renderPlayAsBar();
    const el = document.querySelector('#chat .mes[mesid="0"] .mes_text');
    if (!el) return;
    renderPlayAs(el);
    const active = isOn() && (ctx().chat?.length ?? 0) <= 1;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const nodes = []; for (let n; (n = walker.nextNode());) if (n.nodeValue.includes(START_MARKER)) nodes.push(n);
    for (const n of nodes) {
        const parts = n.nodeValue.split(START_MARKER);
        const frag = document.createDocumentFragment();
        parts.forEach((t, i) => {
            if (i) { const b = document.createElement('span'); b.className = 'worldscrawl_start'; frag.appendChild(b); }
            if (t) frag.append(t);
        });
        n.replaceWith(frag);
    }
    for (const b of el.querySelectorAll('.worldscrawl_start')) {
        b.textContent = '';
        if (!active) { b.style.display = 'none'; continue; }
        b.style.display = '';
        const btn = makeButton('Start your adventure', 'Choose who you play, then send "I look around"', () => { startAdventure().catch(e => console.error('[WorldScrawl] start', e)); });
        btn.classList.add('worldscrawl_start_button', 'menu_button');
        btn.style.cssText = 'cursor:pointer;display:inline-block;width:auto;white-space:nowrap;padding:4px 10px;';
        b.appendChild(btn);
    }
}
// ---- "Play as" (protagonist rework P1): before the first user message, pick which cast character the player drives.
// P1b-2: a story needs a pick (no turn runs without one: the interceptor refuses). Director mode and hops come later.
function renderPlayAs(el) {
    el.querySelectorAll('.worldscrawl_play_as').forEach(n => n.remove());
    const chat = ctx().chat ?? [];
    const people = isOn() ? pickable(castPack()?.npcs ?? []) : [];
    if (!people.length || !canPick(chat)) return;
    const box = document.createElement('div');
    box.className = 'worldscrawl_play_as';
    box.style.cssText = 'margin-top:6px;display:flex;gap:6px;align-items:center;flex-wrap:wrap;';
    const label = document.createElement('label');
    label.textContent = 'Play as:';
    const sel = document.createElement('select');
    sel.className = 'worldscrawl_play_as_select text_pole';
    sel.style.cssText = 'width:auto;';
    const now = viewpointNow(chat);
    const picked = controlOn(chat, 0);
    const chosen = now || (picked ? DIRECTOR : '');
    const opt = (value, text, disabled = false) => { const o = document.createElement('option'); o.value = value; o.textContent = text; o.disabled = disabled; if (value === chosen) o.selected = true; sel.appendChild(o); };
    opt('', 'Choose who to play…', true);
    opt(DIRECTOR, 'Director');
    for (const p of people) opt(p.id, p.name);
    sel.value = chosen;
    sel.addEventListener('change', () => { pickPlayAs(sel.value).catch(e => console.error('[WorldScrawl] play as', e)); });
    label.appendChild(sel);
    box.appendChild(label);
    el.appendChild(box);
}
const hopChatKey = () => String(ctx().getCurrentChatId?.() ?? ctx().chatId ?? '');

/** Cancel a pending mid-chat hop and redraw the Play-as bar. */
export function cancelPendingHop() {
    clearPendingHop(hopChatKey());
    renderPlayAsBar();
}

/** P2b: mid-chat Play-as bar above #send_form: shows who you play, lets you pick another character (or persona) to hop to,
 *  and shows "Hop to <Name> on your next message" with a Cancel button while a hop is pending. */
export function renderPlayAsBar() {
    if (typeof document === 'undefined') return;
    document.getElementById?.('worldscrawl_hop_bar')?.remove();
    const chat = ctx().chat ?? [];
    const cast = castPack()?.npcs ?? [];
    const people = isOn() ? pickable(cast) : [];
    if (!people.length || !canHop(chat)) return;
    const sendForm = document.getElementById?.('send_form');
    const host = sendForm?.parentElement ?? document.getElementById?.('form_sheld');
    if (!host) return;
    const bar = document.createElement('div');
    bar.id = 'worldscrawl_hop_bar';
    bar.className = 'worldscrawl_hop_bar';
    bar.style.cssText = 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:4px 8px;font-size:0.9em;';
    const label = document.createElement('label');
    label.style.cssText = 'display:inline-flex;gap:6px;align-items:center;margin:0;';
    label.textContent = 'Play as:';
    const sel = document.createElement('select');
    sel.className = 'worldscrawl_hop_select text_pole';
    sel.style.cssText = 'width:auto;margin:0;';
    const now = viewpointNow(chat);
    const pend = pendingHop(hopChatKey());
    const shown = pend && (pend === DIRECTOR || people.some(p => p.id === pend)) ? pend : (now || DIRECTOR);
    const opt = (value, text, disabled = false) => {
        const o = document.createElement('option');
        o.value = value;
        o.textContent = text;
        o.disabled = disabled;
        if (value === shown) o.selected = true;
        sel.appendChild(o);
    };
    opt(DIRECTOR, 'Director');
    for (const p of people) opt(p.id, p.name);
    const pn = personaNow().name || 'User';
    opt('__persona__', `Play as my persona (${pn})`);
    sel.value = shown;
    sel.addEventListener('change', () => {
        const val = sel.value;
        (val === '__persona__' ? playAsPersona() : pickPlayAs(val)).catch(e => console.error('[WorldScrawl] hop', e));
    });
    label.appendChild(sel);
    bar.appendChild(label);
    if (pend && pend !== (now || DIRECTOR)) {
        const note = document.createElement('span');
        note.className = 'worldscrawl_hop_pending';
        note.style.cssText = 'opacity:0.85;font-style:italic;';
        note.textContent = pend === DIRECTOR ? 'Switch to Director mode on your next message' : `Hop to ${castName(cast, pend)} on your next message`;
        const cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.className = 'menu_button worldscrawl_hop_cancel';
        cancel.style.cssText = 'width:auto;padding:2px 8px;margin:0;';
        cancel.textContent = 'Cancel';
        cancel.addEventListener('click', () => cancelPendingHop());
        bar.appendChild(note);
        bar.appendChild(cancel);
    }
    if (sendForm && sendForm.parentElement === host) host.insertBefore(bar, sendForm);
    else host.appendChild(bar);
}

/** Send "I look around" the way the [ws-start] Start button does: fill the chat input and click Send. */
export function sendLookAround() {
    const ta = document.getElementById('send_textarea');
    if (!ta) return false;
    ta.value = 'I look around';
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('send_but')?.click();
    return true;
}
/** The picker's handler: before the first user message (or with no pick), stamp ws_control on the greeting (message 0);
 *  mid-chat (P2b), queue a hop. If the chosen character is in another room, send "I look around" straight away so the
 *  interceptor applies the hop on that line and the new scene is established (like [ws-start]). If they are in the same
 *  room, the hop stays pending ("Hop to <Name> on your next message") until the next user message. Picking the current
 *  protagonist cancels a pending hop and sends nothing. */
export async function pickPlayAs(id) {
    const c = ctx(), chat = c.chat ?? [], cast = castPack()?.npcs ?? [];
    if (canHop(chat)) {
        const r = queueHop(chat, id || null, cast, hopChatKey());
        if (!r.ok) globalThis.toastr?.warning?.(r.error);
        renderPlayAsBar();
        if (r.ok && r.pending && r.pending !== DIRECTOR) {
            const at = chat.length - 1;
            // P4 R2: in Director mode before any story move the scene has no stamped place yet; it is the starting room (the displayed place).
            const oldPlace = scenePositionOf(chat, at)?.address || (await currentLocation().catch(() => null))?.address || '';
            const newPlace = hopTargetPlace(chat, at, r.pending, oldPlace);
            if (newPlace && newPlace !== oldPlace) sendLookAround();
        }
        return r;
    }
    const r = pickControl(chat, id || null, cast);
    if (!r.ok) { globalThis.toastr?.warning?.(r.error); renderStartButton(); return r; }
    await ensureStartStamp(); // P1b-2: the start position is keyed by the picked character, so it is stamped once there is one
    c.updateMessageBlock?.(0, r.msg);
    await c.saveChat?.();
    await applyFacts();
    renderStartButton();
    return r;
}
/** The Start button (P1c): with a pick already made (the Play-as select), send "I look around"; with none, ask "Who are you
 *  playing?" first. Picking a cast character picks it, then sends; picking the persona makes its cast card (id from the persona's
 *  name) if the world has none, or uses the existing one untouched, picks it, then sends. Closing the popup sends nothing and leaves the button. */
export async function startAdventure() {
    if ((ctx().chat?.length ?? 0) > 1) return renderStartButton();
    const chat = ctx().chat ?? [];
    if (!viewpointNow(chat) && !controlOn(chat, 0)) {
        const choice = await askWhoToPlay();
        if (!choice) return; // cancelled: nothing sent, the button stays
        const r = choice.persona ? await playAsPersona() : choice.director ? await pickPlayAs(DIRECTOR) : await pickPlayAs(choice.id);
        if (!r?.ok) return;
    }
    const why = noPickReason(ctx().chat ?? [], castPack()?.npcs ?? []);
    if (why) { globalThis.toastr?.warning?.(`WorldScrawl: ${why}`); return; } // P1b-2: no story without a pick
    sendLookAround();
}
/** The SillyTavern persona: {name, description}. */
export function personaNow() {
    const c = ctx();
    return { name: String(c.name1 ?? '').trim(), description: String(c.powerUserSettings?.persona_description ?? '') };
}
/** "Play as my persona": find or make the persona's cast card in this chat's world (POST /cast/persona; an existing card is left
 *  as it is), reload the cast, then pick it like any cast character. A blank persona name is "User", as the popup button says. */
export async function playAsPersona() {
    const p = personaNow();
    const r = await api('/cast/persona', { method: 'POST', body: JSON.stringify({ ...p, name: p.name || 'User' }) }).catch(e => ({ ok: false, body: { detail: e.message } }));
    if (!r?.ok) { const d = r?.body?.detail; globalThis.toastr?.error?.(`WorldScrawl could not make your persona's cast card: ${typeof d === 'string' ? d : d?.error ?? r?.status ?? 'no answer'}`); renderPlayAsBar(); return { ok: false }; }
    rememberWorlds((await api('/worlds').catch(() => null))?.body);
    return pickPlayAs(r.body.id);
}
/** The "Who are you playing?" popup: the world's cast characters (playable first) and "Play as my persona (<name>)".
 *  Resolves {id} or {persona: true}, or null when closed (Cancel, Escape, a click outside). Director comes later. */
export function askWhoToPlay() {
    document.querySelectorAll('.worldscrawl_who').forEach(n => n.remove());
    return new Promise(resolve => {
        const back = document.createElement('div');
        back.className = 'worldscrawl_who';
        back.style.cssText = 'position:fixed;inset:0;z-index:10000;background:rgba(0,0,0,0.5);display:flex;align-items:center;justify-content:center;';
        const box = document.createElement('div');
        box.className = 'worldscrawl_who_box';
        box.setAttribute('role', 'dialog');
        box.style.cssText = 'background:var(--SmartThemeBlurTintColor,#222);color:var(--SmartThemeBodyColor,#ddd);border:1px solid var(--SmartThemeBorderColor,#555);border-radius:8px;padding:14px;min-width:260px;max-width:90vw;display:flex;flex-direction:column;gap:6px;';
        const h = document.createElement('h3');
        h.textContent = 'Who are you playing?';
        h.style.margin = '0 0 6px';
        box.appendChild(h);
        let done = false;
        const finish = v => { if (done) return; done = true; document.removeEventListener('keydown', onKey, true); back.remove(); resolve(v); };
        const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); finish(null); } };
        const btn = (cls, text, v) => { const b = document.createElement('div'); b.className = `menu_button ${cls}`; b.textContent = text; b.style.cssText = 'width:auto;text-align:left;padding:6px 10px;'; b.addEventListener('click', () => finish(v)); box.appendChild(b); return b; };
        for (const p of pickable(castPack()?.npcs ?? [])) btn('worldscrawl_who_pick', p.name, { id: p.id }).dataset.id = p.id;
        const pn = personaNow().name || 'User'; // playAsPersona uses the same 'User' fallback
        btn('worldscrawl_who_persona', `Play as my persona (${pn})`, { persona: true });
        btn('worldscrawl_who_director', 'Director (control no character)', { director: true });
        btn('worldscrawl_who_cancel', 'Cancel', null).style.opacity = '0.75';
        back.addEventListener('click', e => { if (e.target === back) finish(null); });
        document.addEventListener('keydown', onKey, true);
        back.appendChild(box);
        document.body.appendChild(back);
    });
}
/** Game-time labels on every narrator message: live from clockAt, never stored. */
async function renderTimeLabels() {
    document.querySelectorAll('#chat .worldscrawl_time').forEach(e => e.remove());
    if (!isOn() || settings().showTimes === false) return;
    await loadCalendar();
    const chat = ctx().chat ?? [], t = worldTimes.get(activeWorld || defaultWorldId);
    if (!calendarLib || !t || !chat.length) return;
    let startDay;
    try { startDay = calendarLib.dateAt(0, t.start_date, t.calendar).day_number; } catch { return; }
    const hpd = t.calendar?.hours_per_day ?? 24;
    const date = s => calendarLib.dateAt(s, t.start_date, t.calendar);
    for (const el of document.querySelectorAll('#chat .mes[mesid]')) {
        const i = Number(el.getAttribute('mesid'));
        let l = null; try { l = timeLabel(chat, i, { clock: j => clockAt(j, chat), date, startDay, hoursPerDay: hpd }); } catch { l = null; }
        if (!l) continue;
        const span = document.createElement('small');
        span.className = 'worldscrawl_time'; span.title = 'Game time at this message (from the waits and moves before it)';
        span.style.cssText = 'opacity:0.7;margin-left:6px;font-style:italic;';
        span.textContent = l.text;
        const host = el.querySelector('.ch_name .flex-container') ?? el.querySelector('.ch_name') ?? el.querySelector('.mes_block') ?? el;
        host.appendChild(span);
    }
}
async function renderAllExits() {
    broadcastMapState();
    renderTimeLabels().catch(e => console.warn('[WorldScrawl] time labels', e));
    renderStartButton();
    if (!isOn()) { // off: strip footers and notice buttons, no server calls
        document.querySelectorAll('#chat .worldscrawl_exits').forEach(e => e.remove());
        for (const el of document.querySelectorAll('#chat .mes[mesid]')) {
            const msg = ctx().chat?.[Number(el.getAttribute('mesid'))];
            const text = el.querySelector('.mes_text');
            if (msg?.extra?.worldscrawl_notice && text?.querySelector('.worldscrawl_exit')) text.textContent = msg.mes;
        }
        return;
    }
    syncWorld();
    if (ctx().chat?.length) await warmRooms(chatAddresses()); // after a reload: one batch request instead of one per message
    await syncDoors();
    renderNotices();
    renderPatchCards();
    document.querySelectorAll('#chat .worldscrawl_exits').forEach(e => e.remove());
    if (!settings().showExits) return;
    document.querySelectorAll('#chat .mes[mesid]').forEach(el => renderExits(el.getAttribute('mesid')));
}

/** Redraw the exits footers of messages `from`..end (display only; the cached rooms, no door sync): after the
 *  after-reply tracker applied stamps, so "Named NPCs present" shows who it just placed. */
async function renderExitsFrom(from) {
    const n = ctx().chat?.length ?? 0;
    for (let i = Math.max(0, Number(from) || 0); i < n; i++) await renderExits(i);
}

export { exitsCache, fetchLocationCached, fetchRaw, locationAt, newRoom, primeCache, renderAllExits, renderExitsFrom, renderStartButton, warmRooms };
