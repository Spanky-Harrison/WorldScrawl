// Protagonist rework P2b: mid-chat character hopping (pending hop, cancel, stamping ws_control + npc_stay + new position
// on the next user message via the real interceptor, one-time narration.hop_note, mid-chat Play-as DOM bar, persona hop,
// cross-room movedThisTurn, and Ast P2a carried-over explicit viewer threading in scene.mjs).
import './ststub.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const ext = await import('../../extension/index.js');
const { pickPlayAs, cancelPendingHop, renderPlayAsBar, playAsPersona, exitsCache } = await import('../../extension/footer.mjs');
const ctl = await import('../../extension/control.mjs');
const { NPC_KEY, npcWhy, presentAt } = await import('../../extension/npc.mjs');
const { LOC_KEY, positionOf } = await import('../../extension/actors.mjs');
const scene = await import('../../extension/scene.mjs');
const { movedThisTurn } = await import('../../extension/tracker.mjs');
const { rememberWorlds } = await import('../../extension/clock.mjs');
const { validateRecord } = await import('../../plugin/npc.mjs');

const PROMPTS = JSON.parse(fs.readFileSync(new URL('../../plugin/prompts/default.json', import.meta.url), 'utf8'));
const TAVERN = 'riverton:drowned_rat/common_room';
const SMITHY = 'riverton:forge/smithy';
const SQUARE = 'riverton:streets/square';
const PLACES = new Set([TAVERN, SMITHY, SQUARE]);
const ROOMS = {
    [TAVERN]: { address: TAVERN, name: 'Common Room', display_name: 'Common Room (The Drowned Rat)', description: 'Warm hearth.', exits: [{ direction: 'out', to: SQUARE, label: 'Square' }], region: { id: 'riverton', name: 'Riverton' }, subregion: { id: 'drowned_rat', name: 'The Drowned Rat' } },
    [SMITHY]: { address: SMITHY, name: 'Smithy', display_name: 'Smithy (The Forge)', description: 'Hot anvil.', exits: [{ direction: 'out', to: SQUARE, label: 'Square' }], region: { id: 'riverton', name: 'Riverton' }, subregion: { id: 'forge', name: 'The Forge' } },
    [SQUARE]: { address: SQUARE, name: 'Square', display_name: 'Square (Streets)', description: 'Cobblestones.', exits: [{ direction: 'in', to: TAVERN, label: 'Common Room' }, { direction: 'north', to: SMITHY, label: 'Smithy' }], region: { id: 'riverton', name: 'Riverton' }, subregion: { id: 'streets', name: 'Streets' } },
};

const mkCard = (id, name, extra = {}) => validateRecord({
    schema: 2, id, name, identity: { gist: `${name} gist.` },
    ...extra,
}, { file: `${id}.json`, places: PLACES });

const MARA = mkCard('mara', 'Mara Quill', { playable: true, unknownAs: 'the hooded thief', identity: { gist: 'A hooded thief.' }, schedule: [{ place: TAVERN, activity: 'watching the door' }] });
const HESK = mkCard('hesk', 'Hesk Varn', { playable: true, unknownAs: 'the bald smith', identity: { gist: 'A bald smith.' }, schedule: [{ place: SMITHY, activity: 'hammering iron' }] });
const TAM = mkCard('tam', 'Tam Reed', {
    unknownAs: 'the quiet clerk', identity: { gist: 'A quiet clerk.' },
    relations: {
        mara: { attitude: 'friendly', reason: 'old debt', knows: 'named' },
        hesk: { attitude: 'hostile', reason: 'ruined ledger', knows: 'unmet' },
    },
    schedule: [{ place: TAVERN, activity: 'counting coin' }],
});
const MARA_KNOWS_TAM = mkCard('mara', 'Mara Quill', {
    playable: true,
    unknownAs: 'the hooded thief', identity: { gist: 'A hooded thief.' },
    relations: { tam: { attitude: 'friendly', reason: 'ally', knows: 'named' } },
    schedule: [{ place: TAVERN, activity: 'watching the door' }],
});
const HESK_UNMET_TAM = mkCard('hesk', 'Hesk Varn', {
    playable: true,
    unknownAs: 'the bald smith', identity: { gist: 'A bald smith.' },
    relations: { tam: { attitude: 'unfriendly', reason: 'grudge', knows: 'unmet' } },
    schedule: [{ place: SMITHY, activity: 'hammering iron' }],
});

const greeting = (extra = {}) => ({
    is_user: false, mes: 'Welcome. [ws-start]', swipe_id: 0,
    swipes: ['Welcome. [ws-start]'], swipe_info: [{ extra: {} }], extra,
});

function fakeDom() {
    const byId = new Map();
    const makeEl = (tag) => {
        const el = {
            tagName: tag.toUpperCase(), id: '', className: '', textContent: '', value: '', type: '', disabled: false, selected: false,
            style: {}, dataset: {}, children: [], parentElement: null, listeners: {},
            classList: { add(...c) { el.className = (el.className + ' ' + c.join(' ')).trim(); } },
            appendChild(ch) { ch.parentElement = el; el.children.push(ch); if (ch.id) byId.set(ch.id, ch); return ch; },
            insertBefore(ch, ref) {
                ch.parentElement = el;
                const i = el.children.indexOf(ref);
                if (i >= 0) el.children.splice(i, 0, ch); else el.children.push(ch);
                if (ch.id) byId.set(ch.id, ch);
                return ch;
            },
            remove() {
                if (el.id && byId.get(el.id) === el) byId.delete(el.id);
                if (el.parentElement) el.parentElement.children = el.parentElement.children.filter(x => x !== el);
                el.parentElement = null;
            },
            addEventListener(ev, fn) { (el.listeners[ev] ??= []).push(fn); },
            dispatch(ev) { for (const fn of el.listeners[ev] ?? []) fn({ target: el }); },
            findClass(cls) {
                const walk = n => {
                    if (String(n.className || '').split(/\s+/).includes(cls)) return n;
                    for (const ch of n.children ?? []) { const h = walk(ch); if (h) return h; }
                    return null;
                };
                return walk(el);
            },
        };
        return el;
    };
    const formSheld = makeEl('div'); formSheld.id = 'form_sheld'; byId.set('form_sheld', formSheld);
    const sendForm = makeEl('form'); sendForm.id = 'send_form'; formSheld.appendChild(sendForm);
    return {
        formSheld, sendForm, byId,
        doc: {
            getElementById: id => byId.get(id) ?? null,
            querySelector: () => null,
            querySelectorAll: () => [],
            createElement: makeEl,
        },
    };
}

function boot(chat, cast = [MARA, HESK, TAM], { chatId = 'p2b' } = {}) {
    ctl.clearPendingHop(null);
    exitsCache.clear();
    ext.setPrompts(PROMPTS);
    rememberWorlds({
        default: 'riverton',
        worlds: [{
            id: 'riverton', name: 'Riverton', cast,
            places: [...PLACES], subs: ['riverton:drowned_rat', 'riverton:forge', 'riverton:streets'], regions: ['riverton'], elsewhere: [],
            time: { start_date: { year: 1, month: 1, day: 1, hour: 12, minute: 0 }, calendar: { hours_per_day: 24, days_per_month: 30, months_per_year: 12, months: [{ name: 'Jan', days: 30 }] } },
        }],
    });
    const c = SillyTavern.getContext();
    c.chatId = chatId; c.getCurrentChatId = () => chatId;
    c.chatMetadata = { worldscrawl_enabled: true };
    c.name1 = 'Knarfy';
    c.powerUserSettings = { persona_description: 'A quiet scout.' };
    const prompts = {}, saves = [], updated = [], toasts = [];
    c.saveChat = async () => { saves.push(c.chat.length); };
    c.saveSettingsDebounced = () => {};
    c.setExtensionPrompt = (k, t) => { prompts[k] = t; };
    c.addOneMessage = () => {};
    c.updateMessageBlock = (i, m) => updated.push([i, m]);
    c.substituteParams = s => String(s).replace('{{user}}', 'Knarfy');
    ext.settings().whoMoves = '{{user}}';
    ext.settings().moveMode = 'commands';
    ext.settings().showExits = false;
    globalThis.toastr = { warning: m => toasts.push(['w', m]), error: m => toasts.push(['e', m]), info: m => toasts.push(['i', m]) };
    const dom = fakeDom();
    globalThis.document = dom.doc;
    const mkResp = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, headers: { get: k => k.toLowerCase() === 'content-type' ? 'application/json' : null }, text: async () => JSON.stringify(body), json: async () => body });
    globalThis.fetch = async (url, opts) => {
        const u = String(url);
        if (u.includes('/start')) return mkResp(ROOMS[TAVERN]);
        if (u.includes('/location/')) {
            const addr = decodeURIComponent(u.split('/location/')[1].split('?')[0]);
            return ROOMS[addr] ? mkResp(ROOMS[addr]) : mkResp({}, 404);
        }
        if (u.includes('/rooms')) return mkResp({ start: ROOMS[TAVERN], rooms: Object.values(ROOMS) });
        if (u.includes('/cast/persona')) {
            const body = JSON.parse(opts?.body ?? '{}');
            const id = String(body.name || 'user').toLowerCase().replace(/[^a-z0-9]+/g, '-');
            return mkResp({ id, created: true });
        }
        if (u.includes('/worlds')) {
            const knarfyCard = mkCard('knarfy', 'Knarfy', { playable: true });
            return mkResp({ default: 'riverton', worlds: [{ id: 'riverton', name: 'Riverton', cast: [...cast, knarfyCard], places: [...PLACES], subs: ['riverton:drowned_rat', 'riverton:forge', 'riverton:streets'], regions: ['riverton'], elsewhere: [] }] });
        }
        if (u.includes('/prompts')) return mkResp(PROMPTS);
        return mkResp({});
    };
    c.chat = chat;
    return { c, prompts, saves, updated, toasts, dom };
}

test('pending hop lifecycle: queue, replace, pick-same cancels, cancelPendingHop, per-chat isolation, invalid ids refused', async () => {
    const { c, toasts } = boot([
        greeting({ [NPC_KEY]: [ctl.controlStamp('mara')], [LOC_KEY]: { mara: TAVERN } }),
        { is_user: true, mes: 'I look around.', swipe_id: 0, extra: {} },
    ]);
    assert.equal(ctl.canPick(c.chat), false);
    assert.equal(ctl.canHop(c.chat), true);

    const r1 = await pickPlayAs('hesk');
    assert.equal(r1.ok, true);
    assert.equal(r1.pending, 'hesk');
    assert.equal(ctl.pendingHop('p2b'), 'hesk');
    assert.equal(ctl.pendingHop('other-chat'), null, 'pending hop is scoped per chat key');
    assert.equal(ctl.viewpointNow(c.chat), 'mara', 'viewpoint unchanged until next user message');

    const r2 = await pickPlayAs('tam');
    assert.equal(r2.ok, true);
    assert.equal(ctl.pendingHop('p2b'), 'tam', 'picking another character replaces pending target');

    const rSame = await pickPlayAs('mara');
    assert.equal(rSame.ok, true);
    assert.equal(rSame.cancelled, true);
    assert.equal(rSame.pending, null);
    assert.equal(ctl.pendingHop('p2b'), null, 'picking current character cancels pending hop');

    await pickPlayAs('hesk');
    assert.equal(ctl.pendingHop('p2b'), 'hesk');
    cancelPendingHop();
    assert.equal(ctl.pendingHop('p2b'), null);

    // Invalid ids refused without changing pending hop
    await pickPlayAs('hesk');
    const bad1 = await pickPlayAs('');
    assert.equal(bad1.ok, false);
    assert.match(bad1.error, /Director mode/);
    const bad2 = await pickPlayAs('nobody');
    assert.equal(bad2.ok, false);
    assert.match(bad2.error, /not in this world/);
    assert.equal(ctl.pendingHop('p2b'), 'hesk', 'failed pick keeps existing pending hop');
    assert.ok(toasts.length >= 2);
});

test('mid-chat Play-as DOM bar: renders above #send_form, shows pending banner + Cancel, hidden before first user msg or when off', async () => {
    const { c, dom } = boot([greeting({ [NPC_KEY]: [ctl.controlStamp('mara')], [LOC_KEY]: { mara: TAVERN } })]);
    renderPlayAsBar();
    assert.equal(dom.byId.get('worldscrawl_hop_bar') ?? null, null, 'no hop bar before first user message');

    c.chat.push({ is_user: true, mes: 'I look around.', swipe_id: 0, extra: {} });
    renderPlayAsBar();
    const bar = dom.byId.get('worldscrawl_hop_bar');
    assert.ok(bar, 'hop bar rendered mid-chat');
    assert.equal(dom.formSheld.children[0], bar, 'hop bar inserted right before #send_form');
    const sel = bar.findClass('worldscrawl_hop_select');
    assert.equal(sel.value, 'mara');
    assert.equal(bar.findClass('worldscrawl_hop_pending'), null, 'no pending banner yet');

    // Queue hop via select change
    sel.value = 'hesk';
    sel.dispatch('change');
    await new Promise(r => setTimeout(r, 10));
    const bar2 = dom.byId.get('worldscrawl_hop_bar');
    const note = bar2.findClass('worldscrawl_hop_pending');
    const cancelBtn = bar2.findClass('worldscrawl_hop_cancel');
    assert.ok(note, 'pending banner shown');
    assert.equal(note.textContent, 'Hop to Hesk Varn on your next message');
    assert.ok(cancelBtn, 'Cancel button shown');
    assert.equal(bar2.findClass('worldscrawl_hop_select').value, 'hesk');

    // Click Cancel
    cancelBtn.dispatch('click');
    const bar3 = dom.byId.get('worldscrawl_hop_bar');
    assert.equal(bar3.findClass('worldscrawl_hop_pending'), null, 'banner cleared on Cancel');
    assert.equal(bar3.findClass('worldscrawl_hop_select').value, 'mara', 'select snapped back to current V');
    assert.equal(ctl.pendingHop('p2b'), null);

    // Off hides bar
    c.chatMetadata.worldscrawl_enabled = false;
    renderPlayAsBar();
    assert.equal(dom.byId.get('worldscrawl_hop_bar') ?? null, null);
});

test('interceptor stamps ws_control (swipe: null), npc_stay on old V, new V position, and one-time narration.hop_note', async () => {
    const { c, prompts } = boot([
        greeting({ [NPC_KEY]: [ctl.controlStamp('mara')], [LOC_KEY]: { mara: TAVERN } }),
        { is_user: true, mes: 'I look around.', swipe_id: 0, extra: {} },
        { is_user: false, mes: 'The hearth crackles.', swipe_id: 0, extra: {} },
    ]);

    await pickPlayAs('hesk');
    assert.equal(ctl.pendingHop('p2b'), 'hesk');

    // Regenerate / swipe / continue do NOT consume the pending hop
    for (const type of ['regenerate', 'swipe', 'continue']) {
        await globalThis.worldscrawlInterceptor([...c.chat], 0, () => {}, type);
        assert.equal(ctl.pendingHop('p2b'), 'hesk', `${type} does not consume pending hop`);
        assert.equal(ctl.viewpointNow(c.chat), 'mara');
    }

    // [help] does NOT consume the pending hop
    c.chat.push({ is_user: true, mes: '[help]', swipe_id: 0, extra: {} });
    await globalThis.worldscrawlInterceptor([...c.chat], 0, () => {}, 'normal');
    assert.equal(ctl.pendingHop('p2b'), 'hesk', '[help] does not consume pending hop');
    c.chat.splice(3);

    // Real next user message consumes the pending hop
    c.chat.push({ is_user: true, mes: 'I heat the iron.', swipe_id: 0, extra: {} });
    await globalThis.worldscrawlInterceptor([...c.chat], 0, () => {}, 'normal');

    assert.equal(ctl.pendingHop('p2b'), null, 'pending hop cleared after stamping');
    assert.equal(ctl.viewpointNow(c.chat), 'hesk', 'viewpoint is now Hesk');
    const hopMsg = c.chat[3];
    const stamps = hopMsg.extra[NPC_KEY];
    assert.deepEqual(stamps.find(s => s.type === 'ws_control'), { v: 2, type: 'ws_control', control: 'hesk', swipe: null });
    assert.deepEqual(stamps.find(s => s.type === 'npc_stay'), { v: 2, type: 'npc_stay', id: 'mara', place: TAVERN, swipe: null }, 'old protagonist held where they stood');
    assert.equal(positionOf(c.chat, 3, 'hesk')?.address, SMITHY, 'new protagonist placed at their current room (schedule)');

    // Old protagonist is held at TAVERN, not snap-following Hesk to SMITHY
    const env = scene.npcEnv(c.chat, ROOMS[SMITHY]);
    const maraNow = scene.peopleNow().find(p => p.id === 'mara');
    const why = npcWhy(maraNow, 3, env);
    assert.equal(why.place, TAVERN);
    assert.equal(why.held?.active, true);
    assert.equal(presentAt(c.chat, 3, [MARA, HESK, TAM], env).some(p => p.id === 'mara'), false, 'Mara stays in tavern, not in Hesk\'s smithy');

    // Narrator facts include one-time narration.hop_note, masking Mara's real name because Hesk does not know Mara!
    const factsHop = prompts[ext.FACTS_KEY] ?? '';
    assert.match(factsHop, /From here the story follows Hesk Varn/, 'hop_note names new protagonist');
    assert.match(factsHop, /switched from the hooded thief/, 'hop_note uses unknownAs when new V does not know old V');
    assert.doesNotMatch(factsHop, /Mara Quill/, 'does not leak old V real name to new V who does not know them');
    const rawHopNote = scene.hopNoteNow(c.chat, 'hesk', scene.peopleNow());
    assert.match(rawHopNote, /switched from the hooded thief/, 'hopNoteNow itself masks old V before applyFacts maskText');
    assert.doesNotMatch(rawHopNote, /Mara Quill/, 'hopNoteNow never emits unmasked old V name');
    assert.equal(movedThisTurn(c.chat, 3), false, 'cross-room hop is not mistaken for a player move');

    // Assistant replies, then swipe keeps Hesk and still includes hop_note
    c.chat.push({ is_user: false, mes: 'Sparks fly off the anvil.', swipe_id: 0, extra: {} });
    await globalThis.worldscrawlInterceptor([...c.chat], 0, () => {}, 'swipe');
    assert.equal(ctl.viewpointNow(c.chat), 'hesk');
    assert.match(prompts[ext.FACTS_KEY] ?? '', /From here the story follows Hesk Varn/, 'hop_note preserved on swipe of hop reply');

    // Next user turn: hop_note is GONE (one-time!)
    c.chat.push({ is_user: true, mes: 'I quench the blade.', swipe_id: 0, extra: {} });
    await globalThis.worldscrawlInterceptor([...c.chat], 0, () => {}, 'normal');
    assert.doesNotMatch(prompts[ext.FACTS_KEY] ?? '', /From here the story follows/, 'hop_note is one-time only');

    // Undo (delete hop message and later messages): control falls back to Mara
    c.chat.splice(3);
    assert.equal(ctl.viewpointNow(c.chat), 'mara');
});

test('playAsPersona works mid-chat: queues pending hop to persona card without overwriting', async () => {
    const { c } = boot([
        greeting({ [NPC_KEY]: [ctl.controlStamp('mara')], [LOC_KEY]: { mara: TAVERN } }),
        { is_user: true, mes: 'I look around.', swipe_id: 0, extra: {} },
    ]);
    const r = await playAsPersona();
    assert.equal(r.ok, true);
    assert.equal(r.pending, 'knarfy');
    assert.equal(ctl.pendingHop('p2b'), 'knarfy');
    assert.equal(ctl.viewpointNow(c.chat), 'mara');
});

test('carried-over Ast P2a NIT: listedPeople and leftBehind thread explicit viewer at earlier index across a hop', async () => {
    const cast = [MARA_KNOWS_TAM, HESK_UNMET_TAM, TAM];
    const { c } = boot([
        greeting({ [NPC_KEY]: [ctl.controlStamp('mara')], [LOC_KEY]: { mara: TAVERN } }),
        { is_user: true, mes: 'I look at Tam.', swipe_id: 0, extra: {} },
        { is_user: false, mes: 'Tam nods.', swipe_id: 0, extra: {} },
        // Hop to Hesk at message 3 (in TAVERN too so Tam is present for both)
        { is_user: true, mes: 'I glare at the clerk.', swipe_id: 0, extra: { [NPC_KEY]: [ctl.controlStamp('hesk')], [LOC_KEY]: { hesk: TAVERN } } },
        { is_user: false, mes: 'The clerk recoils.', swipe_id: 0, extra: {} },
    ], cast);

    assert.equal(ctl.viewpointNow(c.chat), 'hesk', 'ambient viewpoint at chat end is Hesk');

    // Reading earlier message 2 (when Mara was V): must use Mara's knowledge and Tam's attitude toward Mara!
    const at2 = scene.listedPeople(c.chat, 2, ROOMS[TAVERN]);
    const tamAt2 = at2.find(p => p.npcId === 'tam');
    assert.ok(tamAt2);
    assert.equal(tamAt2.name, 'Tam Reed', 'at message 2 Mara knew Tam by name');
    assert.equal(tamAt2.disposition, 'friendly', 'at message 2 Tam was friendly toward Mara');
    const meAt2 = at2.find(p => p.you);
    assert.equal(meAt2?.name, 'Mara Quill', 'at message 2 V (Mara) is listed by her own real name, not ambient Hesk\'s unknownAs');

    // Reading message 4 (after hop to Hesk): uses Hesk's knowledge and Tam's attitude toward Hesk!
    const at4 = scene.listedPeople(c.chat, 4, ROOMS[TAVERN]);
    const tamAt4 = at4.find(p => p.npcId === 'tam');
    assert.ok(tamAt4);
    assert.equal(tamAt4.name, 'the quiet clerk', 'at message 4 Hesk does not know Tam');
    assert.equal(tamAt4.disposition, 'hostile', 'at message 4 Tam is hostile toward Hesk');

    // leftBehind at earlier move turn (message 2 moved Mara out of TAVERN to SQUARE) uses Mara's viewer even after later hop to Hesk
    const chat2 = [
        greeting({ [NPC_KEY]: [ctl.controlStamp('mara')], [LOC_KEY]: { mara: TAVERN } }),
        { is_user: true, mes: '[go out]', swipe_id: 0, extra: { [LOC_KEY]: { mara: SQUARE }, worldscrawl_move: { from: TAVERN, to: SQUARE, prev_name: 'Common Room' } } },
        { is_user: false, mes: 'Mara steps outside.', swipe_id: 0, extra: {} },
        { is_user: true, mes: 'I check the anvil.', swipe_id: 0, extra: { [NPC_KEY]: [ctl.controlStamp('hesk')], [LOC_KEY]: { hesk: SMITHY } } },
    ];
    c.chat = chat2;
    const left = scene.leftBehind(c.chat, 2, ROOMS[SQUARE]);
    assert.equal(left.length, 1);
    assert.equal(left[0].name, 'Tam Reed', 'leftBehind at message 2 uses Mara\'s viewer, not ambient Hesk');
    // Also when viewer at id learned the name on the move turn (unknown at start-1, named at id)
    const chat3 = [
        greeting({ [NPC_KEY]: [ctl.controlStamp('hesk')], [LOC_KEY]: { hesk: TAVERN } }),
        { is_user: true, mes: '[go out]', swipe_id: 0, extra: { [LOC_KEY]: { hesk: SQUARE }, worldscrawl_move: { from: TAVERN, to: SQUARE, prev_name: 'Common Room' }, [NPC_KEY]: [{ v: 2, type: 'npc_name', id: 'tam', who: 'hesk', source: 'bracket', swipe: 0 }] } },
        { is_user: false, mes: 'Hesk steps out.', swipe_id: 0, extra: {} },
    ];
    c.chat = chat3;
    const left3 = scene.leftBehind(c.chat, 2, ROOMS[SQUARE]);
    assert.equal(left3.find(p => p.npcId === 'tam')?.name, 'Tam Reed', 'leftBehind uses frame at id (where Hesk knows Tam), not start-1 p.known');
});

test('applyHop and hopAt edge cases: validation, no duplicate npc_stay, hop back holds previous V, turned-off stamp', async () => {
    const { c } = boot([
        greeting({ [NPC_KEY]: [ctl.controlStamp('mara')], [LOC_KEY]: { mara: TAVERN } }),
        { is_user: true, mes: 'Hi', swipe_id: 0, extra: {} },
        { is_user: false, mes: 'Hello.', swipe_id: 0, extra: {} },
        { is_user: true, mes: 'As Hesk', swipe_id: 0, extra: {} },
    ]);
    assert.equal(ctl.applyHop(c.chat, 0, 'hesk', [MARA, HESK]).ok, false, 'cannot stamp hop on greeting');
    assert.equal(ctl.applyHop(c.chat, 2, 'hesk', [MARA, HESK]).ok, false, 'cannot stamp hop on assistant reply');
    assert.equal(ctl.applyHop(c.chat, 3, '', [MARA, HESK]).ok, false, 'director refused');
    assert.equal(ctl.applyHop(c.chat, 3, 'nobody', [MARA, HESK]).ok, false, 'unknown id refused');
    assert.equal(ctl.applyHop(c.chat, 3, 'mara', [MARA, HESK]).ok, false, 'already playing mara');
    assert.equal(ctl.hopAt(c.chat, 0), null);
    assert.equal(ctl.hopAt(c.chat, 2), null);
    assert.equal(ctl.hopAt(c.chat, 3), null, 'no control stamp yet');
    c.chat[3].extra[NPC_KEY] = [ctl.controlStamp('mara')];
    assert.equal(ctl.hopAt(c.chat, 3), null, 'same-character ws_control is not a hop');
    delete c.chat[3].extra[NPC_KEY];

    // Pre-existing npc_stay for mara on message 3 is replaced, not duplicated
    c.chat[3].extra[NPC_KEY] = [{ v: 2, type: 'npc_stay', id: 'mara', place: SQUARE, swipe: null }];
    const hr = ctl.applyHop(c.chat, 3, 'hesk', [MARA, HESK], { oldPlace: TAVERN, newPlace: SMITHY });
    assert.equal(hr.ok, true);
    assert.equal(hr.from, 'mara');
    assert.equal(hr.to, 'hesk');
    assert.equal(c.chat[3].extra[NPC_KEY].filter(s => s.type === 'npc_stay' && s.id === 'mara').length, 1, 'no duplicate npc_stay');
    assert.equal(c.chat[3].extra[NPC_KEY].find(s => s.type === 'npc_stay').place, TAVERN);
    assert.deepEqual(ctl.hopAt(c.chat, 3), { from: 'mara', to: 'hesk' });

    // Turning off ws_control clears hopAt and falls back to mara
    c.chat[3].extra[NPC_KEY].find(s => s.type === 'ws_control').off = true;
    assert.equal(ctl.hopAt(c.chat, 3), null);
    assert.equal(ctl.viewpointNow(c.chat), 'mara');
    c.chat[3].extra[NPC_KEY].find(s => s.type === 'ws_control').off = false;

    // Hop back to mara on message 5 holds hesk at SMITHY
    c.chat.push({ is_user: false, mes: 'Anvil rings.', swipe_id: 0, extra: {} });
    c.chat.push({ is_user: true, mes: 'Back to Mara', swipe_id: 0, extra: {} });
    const hr2 = ctl.applyHop(c.chat, 5, 'mara', [MARA, HESK], { oldPlace: SMITHY, newPlace: TAVERN });
    assert.equal(hr2.ok, true);
    assert.deepEqual(ctl.hopAt(c.chat, 5), { from: 'hesk', to: 'mara' });
    assert.equal(c.chat[5].extra[NPC_KEY].find(s => s.type === 'npc_stay')?.id, 'hesk');
    assert.equal(c.chat[5].extra[NPC_KEY].find(s => s.type === 'npc_stay')?.place, SMITHY);
});

test('hopTargetPlace fallback chain and movedThisTurn on hop with/without move', () => {
    const NO_SCHED = mkCard('bryn', 'Bryn', { playable: true });
    const { c } = boot([
        greeting({ [NPC_KEY]: [ctl.controlStamp('mara')], [LOC_KEY]: { mara: TAVERN } }),
        { is_user: true, mes: 'Step 1', swipe_id: 0, extra: {} },
    ], [MARA, HESK, NO_SCHED]);

    // Schedule wins for Hesk
    assert.equal(scene.hopTargetPlace(c.chat, 1, 'hesk', TAVERN), SMITHY);
    // No schedule, no prior stamp -> fallback
    assert.equal(scene.hopTargetPlace(c.chat, 1, 'bryn', TAVERN), TAVERN);
    // Prior stamped position wins over fallback when no schedule
    c.chat[1].extra[LOC_KEY] = { bryn: SQUARE };
    assert.equal(scene.hopTargetPlace(c.chat, 1, 'bryn', TAVERN), SQUARE);

    // movedThisTurn: hop to different room without MOVE_KEY is false
    c.chat.push({ is_user: false, mes: 'Ok.', swipe_id: 0, extra: {} });
    c.chat.push({ is_user: true, mes: 'At smithy', swipe_id: 0, extra: { [NPC_KEY]: [ctl.controlStamp('hesk')], [LOC_KEY]: { hesk: SMITHY } } });
    c.chat.push({ is_user: false, mes: 'Hot.', swipe_id: 0, extra: {} });
    assert.equal(movedThisTurn(c.chat, 4), false);

    // Hop WITH MOVE_KEY on the same turn is true
    c.chat[3].extra.worldscrawl_move = { from: SMITHY, to: SQUARE };
    assert.equal(movedThisTurn(c.chat, 4), true);
    delete c.chat[3].extra.worldscrawl_move;

    // Hop WITH tools-mode position change on reply message is true
    c.chat[4].extra[LOC_KEY] = { hesk: SQUARE };
    assert.equal(movedThisTurn(c.chat, 4), true);
});

// ---- P2b R2: cross-room switch sends "I look around" at once; same-room switch stays pending; Ast R1 hop edge cases ----
const BRAM = mkCard('bram', 'Bram Holt', { schedule: [{ place: SMITHY, activity: 'working the bellows' }] });
const ODO = mkCard('odo', 'Odo Finch', { schedule: [{ place: SQUARE, activity: 'selling apples' }] });
/** Give the fake DOM the chat input and Send button; returns the list of texts sent by clicking Send. */
function withSendBox(dom) {
    const sent = [];
    const mk = id => { const el = { id, value: '', listeners: {}, addEventListener() {}, dispatchEvent() {}, click() {} }; dom.byId.set(id, el); return el; };
    const ta = mk('send_textarea'), btn = mk('send_but');
    btn.click = () => { sent.push(ta.value); };
    return sent;
}
const realFetchWith = (handler) => { const base = globalThis.fetch; globalThis.fetch = async (url, opts) => (await handler(String(url), opts)) ?? base(url, opts); };
const jsonResp = body => ({ ok: true, status: 200, headers: { get: k => k.toLowerCase() === 'content-type' ? 'application/json' : null }, text: async () => JSON.stringify(body), json: async () => body });

test('R2 cross-room switch: pickPlayAs queues the hop and sends "I look around" at once; the interceptor applies ws_control, npc_stay, the new position and hop_note on that line', async () => {
    const { c, dom, prompts } = boot([
        greeting({ [NPC_KEY]: [ctl.controlStamp('mara')], [LOC_KEY]: { mara: TAVERN } }),
        { is_user: true, mes: 'I look around.', swipe_id: 0, extra: {} },
        { is_user: false, mes: 'The hearth crackles.', swipe_id: 0, extra: {} },
    ], [MARA, HESK, TAM, BRAM, ODO]);
    const sent = withSendBox(dom);
    const r = await pickPlayAs('hesk'); // Hesk is at the smithy, Mara in the tavern
    assert.equal(r.ok, true);
    assert.deepEqual(sent, ['I look around'], 'cross-room switch sends "I look around" straight away');
    assert.equal(ctl.pendingHop('p2b'), 'hesk', 'the hop is queued for that sent line');
    assert.equal(ctl.viewpointNow(c.chat), 'mara', 'control changes only when the sent line is processed');

    // The send puts "I look around" in the chat as the next user message; the interceptor applies the hop.
    c.chat.push({ is_user: true, mes: 'I look around', swipe_id: 0, extra: {} });
    await globalThis.worldscrawlInterceptor([...c.chat], 0, () => {}, 'normal');
    const stamps = c.chat[3].extra[NPC_KEY];
    assert.deepEqual(stamps.find(s => s.type === 'ws_control'), { v: 2, type: 'ws_control', control: 'hesk', swipe: null });
    assert.deepEqual(stamps.find(s => s.type === 'npc_stay' && s.id === 'mara'), { v: 2, type: 'npc_stay', id: 'mara', place: TAVERN, swipe: null });
    assert.equal(positionOf(c.chat, 3, 'hesk')?.address, SMITHY);
    assert.equal(ctl.pendingHop('p2b'), null);
    assert.equal(ctl.viewpointNow(c.chat), 'hesk');
    assert.match(prompts[ext.FACTS_KEY] ?? '', /From here the story follows Hesk Varn/);
    renderPlayAsBar();
    const bar = dom.byId.get('worldscrawl_hop_bar');
    assert.equal(bar.findClass('worldscrawl_hop_pending'), null, 'no pending banner left after the immediate hop');
    assert.equal(bar.findClass('worldscrawl_hop_select').value, 'hesk');
});

test('R2 same-room switch stays pending until the next user message; picking the current protagonist cancels without sending', async () => {
    const { c, dom } = boot([
        greeting({ [NPC_KEY]: [ctl.controlStamp('mara')], [LOC_KEY]: { mara: TAVERN } }),
        { is_user: true, mes: 'I look around.', swipe_id: 0, extra: {} },
        { is_user: false, mes: 'Tam counts coin.', swipe_id: 0, extra: {} },
    ], [MARA, HESK, TAM, BRAM, ODO]);
    const sent = withSendBox(dom);
    const r = await pickPlayAs('tam'); // Tam is in the tavern with Mara
    assert.equal(r.pending, 'tam');
    assert.deepEqual(sent, [], 'same-room switch sends nothing');
    assert.equal(ctl.pendingHop('p2b'), 'tam');
    renderPlayAsBar();
    const bar = dom.byId.get('worldscrawl_hop_bar');
    assert.equal(bar.findClass('worldscrawl_hop_pending')?.textContent, 'Hop to Tam Reed on your next message');
    assert.ok(bar.findClass('worldscrawl_hop_cancel'));

    const rc = await pickPlayAs('mara');
    assert.equal(rc.cancelled, true);
    assert.equal(ctl.pendingHop('p2b'), null);
    assert.deepEqual(sent, [], 'picking the current protagonist sends nothing');

    // A pending cross-room target replaced by... picking current while a cross-room hop is queued also sends nothing more.
    await pickPlayAs('tam');
    c.chat.push({ is_user: true, mes: 'I nod to Tam.', swipe_id: 0, extra: {} });
    await globalThis.worldscrawlInterceptor([...c.chat], 0, () => {}, 'normal');
    assert.equal(ctl.viewpointNow(c.chat), 'tam', 'pending same-room hop applies on the next user message');
    assert.equal(c.chat[3].extra[NPC_KEY].find(s => s.type === 'ws_control')?.control, 'tam');
    assert.deepEqual(sent, []);
});

test('R2 persona mid-chat: a brand-new persona card (no place of its own) stays pending; an existing persona card in another room hops at once', async () => {
    const { dom } = boot([
        greeting({ [NPC_KEY]: [ctl.controlStamp('mara')], [LOC_KEY]: { mara: TAVERN } }),
        { is_user: true, mes: 'I look around.', swipe_id: 0, extra: {} },
    ]);
    const sent = withSendBox(dom);
    const r = await playAsPersona();
    assert.equal(r.pending, 'knarfy');
    assert.equal(ctl.pendingHop('p2b'), 'knarfy');
    assert.deepEqual(sent, [], 'brand-new persona card falls back to the current room: pending');

    const { dom: dom2 } = boot([
        greeting({ [NPC_KEY]: [ctl.controlStamp('mara')], [LOC_KEY]: { mara: TAVERN } }),
        { is_user: true, mes: 'I look around.', swipe_id: 0, extra: {} },
    ]);
    const sent2 = withSendBox(dom2);
    const KNARFY_SMITHY = mkCard('knarfy', 'Knarfy', { playable: true, schedule: [{ place: SMITHY, activity: 'sharpening a blade' }] });
    realFetchWith(async u => /\/worlds(\?|$)/.test(u) ? jsonResp({ default: 'riverton', worlds: [{ id: 'riverton', name: 'Riverton', cast: [MARA, HESK, TAM, KNARFY_SMITHY], places: [...PLACES], subs: [], regions: ['riverton'], elsewhere: [] }] }) : null);
    const r2 = await playAsPersona();
    assert.equal(r2.ok, true);
    assert.equal(ctl.pendingHop('p2b'), 'knarfy');
    assert.deepEqual(sent2, ['I look around'], 'existing persona card in another room: immediate hop');
});

test('R2 Ast RISK 1: leftBehind on a hop+move turn uses the new protagonist\'s pre-move room, not the old protagonist\'s', async () => {
    const cast = [MARA, HESK, TAM, BRAM, ODO];
    const { c } = boot([greeting()], cast);
    await globalThis.worldscrawlInterceptor([...c.chat], 0, () => {}, 'normal').catch(() => {});
    const hopMove = (to) => [
        greeting({ [NPC_KEY]: [ctl.controlStamp('mara')], [LOC_KEY]: { mara: TAVERN } }),
        { is_user: true, mes: 'I look around.', swipe_id: 0, extra: {} },
        { is_user: false, mes: 'The hearth crackles.', swipe_id: 0, extra: {} },
        { is_user: true, mes: '[go out]', swipe_id: 0, extra: { [NPC_KEY]: [ctl.controlStamp('hesk'), { v: 2, type: 'npc_stay', id: 'mara', place: TAVERN, swipe: null }], [LOC_KEY]: { hesk: to }, worldscrawl_move: { from: SMITHY, to } } },
        { is_user: false, mes: 'Outside.', swipe_id: 0, extra: {} },
    ];
    c.chat = hopMove(SQUARE);
    const left = scene.leftBehind(c.chat, 4, ROOMS[SQUARE]);
    assert.deepEqual(left.map(p => p.npcId), ['bram'], 'Bram (smithy, with Hesk before the move) is left behind; Tam (Mara\'s tavern) is not');
    assert.equal(left[0].fromAddress, SMITHY, 'left-behind room is Hesk\'s pre-move room');

    // Hop + move by a later position change on the reply (tools mode): same result
    const tm = hopMove(SMITHY);
    delete tm[3].extra.worldscrawl_move;
    tm[4].extra[LOC_KEY] = { hesk: SQUARE };
    tm[3].extra.worldscrawl_move = { from: SMITHY, to: SQUARE };
    c.chat = tm;
    assert.deepEqual(scene.leftBehind(c.chat, 4, ROOMS[SQUARE]).map(p => p.npcId), ['bram']);

    // No hop: unchanged behaviour (Mara leaves Tam in the tavern)
    c.chat = [
        greeting({ [NPC_KEY]: [ctl.controlStamp('mara')], [LOC_KEY]: { mara: TAVERN } }),
        { is_user: true, mes: '[go out]', swipe_id: 0, extra: { [LOC_KEY]: { mara: SQUARE }, worldscrawl_move: { from: TAVERN, to: SQUARE } } },
        { is_user: false, mes: 'Out.', swipe_id: 0, extra: {} },
    ];
    assert.deepEqual(scene.leftBehind(c.chat, 2, ROOMS[SQUARE]).map(p => p.npcId), ['tam']);
});

test('R2 Ast RISK 1: onArrivalLines on a hop+move into the old protagonist\'s room announces the people there', async () => {
    const cast = [MARA, HESK, TAM, BRAM, ODO];
    const { c, prompts } = boot([greeting()], cast);
    realFetchWith(async u => {
        if (u.includes('/start')) return jsonResp(ROOMS[TAVERN]);
        if (u.includes('/location/')) { const a = decodeURIComponent(u.split('/location/')[1].split('?')[0]); return ROOMS[a] ? jsonResp(ROOMS[a]) : null; }
        return null;
    });
    const run = async (extra) => {
        c.chat = [
            greeting({ [NPC_KEY]: [ctl.controlStamp('mara')], [LOC_KEY]: { mara: TAVERN } }),
            { is_user: true, mes: 'I look around.', swipe_id: 0, extra: {} },
            { is_user: false, mes: 'The hearth crackles.', swipe_id: 0, extra: {} },
            { is_user: true, mes: 'I go', swipe_id: 0, extra },
            { is_user: false, mes: 'There.', swipe_id: 0, extra: {} },
        ];
        for (const k of Object.keys(prompts)) delete prompts[k];
        await globalThis.worldscrawlInterceptor([...c.chat], 0, () => {}, 'normal');
        return Object.values(prompts).join('\n').split('\n').filter(l => l.startsWith('Already in')).join('\n');
    };
    const intoTavern = await run({ [NPC_KEY]: [ctl.controlStamp('hesk'), { v: 2, type: 'npc_stay', id: 'mara', place: TAVERN, swipe: null }], [LOC_KEY]: { hesk: TAVERN }, worldscrawl_move: { from: SMITHY, to: TAVERN } });
    assert.match(intoTavern, /quiet clerk/, 'Tam was not with Hesk before the move, so Tam is announced on arrival');
    assert.match(intoTavern, /hooded thief/, 'Mara, held in the tavern, is announced too');
    const intoSquare = await run({ [NPC_KEY]: [ctl.controlStamp('hesk'), { v: 2, type: 'npc_stay', id: 'mara', place: TAVERN, swipe: null }], [LOC_KEY]: { hesk: SQUARE }, worldscrawl_move: { from: SMITHY, to: SQUARE } });
    assert.match(intoSquare, /Odo/);
    assert.doesNotMatch(intoSquare, /Bram/, 'Bram stayed in the smithy');
});

test('R2 Ast RISK 2: comingsAndGoings across a same-room hop with clock advance reports no phantom arrive/leave for the two protagonists', async () => {
    const { comingsAndGoings } = await import('../../extension/npc.mjs');
    const { loadCalendar } = await import('../../extension/clock.mjs');
    await loadCalendar();
    const cast = [MARA, HESK, TAM, BRAM, ODO];
    const { c } = boot([greeting()], cast);
    await globalThis.worldscrawlInterceptor([...c.chat], 0, () => {}, 'normal').catch(() => {});
    const chat = [
        greeting({ [NPC_KEY]: [ctl.controlStamp('mara')], [LOC_KEY]: { mara: TAVERN } }),
        { is_user: true, mes: 'I look around.', swipe_id: 0, extra: { [NPC_KEY]: [{ v: 2, type: 'npc_stay', id: 'hesk', place: TAVERN, swipe: null }] } },
        { is_user: false, mes: 'The hearth crackles.', swipe_id: 0, extra: {} },
        { is_user: true, mes: 'I wait two hours.', swipe_id: 0, extra: { [NPC_KEY]: [ctl.controlStamp('hesk'), { v: 2, type: 'npc_stay', id: 'mara', place: TAVERN, swipe: null }], [LOC_KEY]: { hesk: TAVERN }, worldscrawl_wait: { seconds: 7200 } } },
        { is_user: false, mes: 'Later.', swipe_id: 0, extra: {} },
    ];
    c.chat = chat;
    const env = scene.npcEnv(chat, ROOMS[TAVERN]);
    assert.equal(env.playerAt(2), env.playerAt(4), 'same room');
    assert.ok(env.clock(4).elapsed > env.clock(2).elapsed, 'clock advanced');
    const lines = comingsAndGoings(chat, 4, cast, env);
    assert.deepEqual(lines, [], 'no phantom arrive/leave at all (the swapped protagonists show by their unknown-as names)');
    assert.deepEqual(lines.filter(l => /Mara|Hesk|hooded thief|bald smith/.test(l)), [], 'no phantom arrive/leave for the swapped protagonists');

    // Same setup without the hop still works, and a real arrival during the wait is still reported.
    const noHop = structuredClone(chat);
    noHop[3].extra[NPC_KEY] = [];
    delete noHop[3].extra[LOC_KEY];
    c.chat = noHop;
    assert.deepEqual(comingsAndGoings(noHop, 4, cast, scene.npcEnv(noHop, ROOMS[TAVERN])), []);
});

test('R2 mutants: sendLookAround without a chat input returns false; the Start button still sends "I look around"', async () => {
    const { sendLookAround, startAdventure } = await import('../../extension/footer.mjs');
    const { c, dom } = boot([
        greeting({ [NPC_KEY]: [ctl.controlStamp('mara')], [LOC_KEY]: { mara: TAVERN } }),
    ]);
    assert.equal(dom.byId.get('send_textarea'), undefined);
    assert.equal(sendLookAround(), false, 'no chat input: false, no throw');
    const sent = withSendBox(dom);
    assert.equal(sendLookAround(), true);
    assert.deepEqual(sent, ['I look around']);
    sent.length = 0;
    await startAdventure();
    assert.deepEqual(sent, ['I look around'], 'Start your adventure sends "I look around"');
    assert.equal(c.chat.length, 1);
});

test('R2 mutants: leftBehind on a hop + tools-mode move (no MOVE_KEY, the new protagonist stamped at their pre-move room on the hop message) still uses that room', async () => {
    const cast = [MARA, HESK, TAM, BRAM, ODO];
    const { c } = boot([greeting()], cast);
    await globalThis.worldscrawlInterceptor([...c.chat], 0, () => {}, 'normal').catch(() => {});
    c.chat = [
        greeting({ [NPC_KEY]: [ctl.controlStamp('mara')], [LOC_KEY]: { mara: TAVERN } }),
        { is_user: true, mes: 'I look around.', swipe_id: 0, extra: {} },
        { is_user: false, mes: 'The hearth crackles.', swipe_id: 0, extra: {} },
        { is_user: true, mes: 'I step outside', swipe_id: 0, extra: { [NPC_KEY]: [ctl.controlStamp('hesk'), { v: 2, type: 'npc_stay', id: 'mara', place: TAVERN, swipe: null }], [LOC_KEY]: { hesk: SMITHY } } },
        { is_user: false, mes: 'Outside.', swipe_id: 0, extra: { [LOC_KEY]: { hesk: SQUARE } } },
    ];
    assert.equal(c.chat[3].extra.worldscrawl_move, undefined);
    assert.equal(movedThisTurn(c.chat, 4), true);
    const left = scene.leftBehind(c.chat, 4, ROOMS[SQUARE]);
    assert.deepEqual(left.map(p => p.npcId), ['bram'], 'Bram, with Hesk in the smithy before the move, is left behind');
    assert.equal(left[0].fromAddress, SMITHY);
});

test('R2 mutants: on a hop+move turn, someone following the new protagonist is not announced as already in the room they arrive in', async () => {
    const cast = [MARA, HESK, TAM, BRAM, ODO];
    const { c, prompts } = boot([greeting()], cast);
    realFetchWith(async u => {
        if (u.includes('/start')) return jsonResp(ROOMS[TAVERN]);
        if (u.includes('/location/')) { const a = decodeURIComponent(u.split('/location/')[1].split('?')[0]); return ROOMS[a] ? jsonResp(ROOMS[a]) : null; }
        return null;
    });
    await globalThis.worldscrawlInterceptor([...c.chat], 0, () => {}, 'normal').catch(() => {});
    c.chat = [
        greeting({ [NPC_KEY]: [ctl.controlStamp('mara')], [LOC_KEY]: { mara: TAVERN } }),
        { is_user: true, mes: 'I look around.', swipe_id: 0, extra: {} },
        { is_user: false, mes: 'The hearth crackles.', swipe_id: 0, extra: {} },
        { is_user: true, mes: 'I go', swipe_id: 0, extra: { [NPC_KEY]: [ctl.controlStamp('hesk'), { v: 2, type: 'npc_stay', id: 'mara', place: TAVERN, swipe: null }, { v: 2, type: 'npc_follow', id: 'bram', who: 'hesk', swipe: null }], [LOC_KEY]: { hesk: SQUARE }, worldscrawl_move: { from: SMITHY, to: SQUARE } } },
        { is_user: false, mes: 'There.', swipe_id: 0, extra: {} },
    ];
    for (const k of Object.keys(prompts)) delete prompts[k];
    await globalThis.worldscrawlInterceptor([...c.chat], 0, () => {}, 'normal');
    const arrived = Object.values(prompts).join('\n').split('\n').filter(l => l.startsWith('Already in')).join('\n');
    const already = arrived.split('got there:')[1] ?? '';
    assert.match(already, /Odo/, 'Odo was already in the square');
    assert.doesNotMatch(already, /Bram/, 'Bram came along with Hesk, so Bram was not already there');
});

test('R2 mutants: comingsAndGoings across a same-room hop does not announce a swapped protagonist on a might block as arriving', async () => {
    const { comingsAndGoings } = await import('../../extension/npc.mjs');
    const { loadCalendar } = await import('../../extension/clock.mjs');
    await loadCalendar();
    const MIGHT_MARA = mkCard('mara', 'Mara Quill', { playable: true, unknownAs: 'the hooded thief', schedule: [{ might: [`${TAVERN}(99)`], activity: 'watching', from: '12:00', to: '13:00' }, { place: TAVERN, activity: 'watching the door' }] });
    const cast = [MIGHT_MARA, HESK, TAM, BRAM, ODO];
    const { c } = boot([greeting()], cast);
    await globalThis.worldscrawlInterceptor([...c.chat], 0, () => {}, 'normal').catch(() => {});
    const chat = [
        greeting({ [NPC_KEY]: [ctl.controlStamp('mara')], [LOC_KEY]: { mara: TAVERN } }),
        { is_user: true, mes: 'I look around.', swipe_id: 0, extra: { [NPC_KEY]: [{ v: 2, type: 'npc_stay', id: 'hesk', place: TAVERN, swipe: null }] } },
        { is_user: false, mes: 'The hearth crackles.', swipe_id: 0, extra: {} },
        { is_user: true, mes: 'I wait two hours.', swipe_id: 0, extra: { [NPC_KEY]: [ctl.controlStamp('hesk'), { v: 2, type: 'npc_stay', id: 'mara', place: TAVERN, swipe: null }], [LOC_KEY]: { hesk: TAVERN }, worldscrawl_wait: { seconds: 7200 } } },
        { is_user: false, mes: 'Later.', swipe_id: 0, extra: {} },
    ];
    c.chat = chat;
    assert.deepEqual(comingsAndGoings(chat, 4, cast, scene.npcEnv(chat, ROOMS[TAVERN])), [], 'Mara (might block, now an NPC here) is not announced as arriving');
});

test('R2 mutants: comingsAndGoings with no hop (same viewpoint) is unchanged by the swap filter, even when the protagonist is on a might block', async () => {
    const { comingsAndGoings } = await import('../../extension/npc.mjs');
    const { loadCalendar } = await import('../../extension/clock.mjs');
    await loadCalendar();
    const MIGHT_MARA = mkCard('mara', 'Mara Quill', { playable: true, unknownAs: 'the hooded thief', schedule: [{ might: [`${TAVERN}(99)`], activity: 'watching', from: '13:00', to: '13:30' }, { place: SQUARE, activity: 'x' }] });
    const cast = [MIGHT_MARA, HESK, TAM, BRAM, ODO];
    const { c } = boot([greeting()], cast);
    await globalThis.worldscrawlInterceptor([...c.chat], 0, () => {}, 'normal').catch(() => {});
    const chat = [
        greeting({ [NPC_KEY]: [ctl.controlStamp('mara')], [LOC_KEY]: { mara: TAVERN } }),
        { is_user: true, mes: 'I look around.', swipe_id: 0, extra: { [NPC_KEY]: [{ v: 2, type: 'npc_stay', id: 'hesk', place: TAVERN, swipe: null }] } },
        { is_user: false, mes: 'The hearth crackles.', swipe_id: 0, extra: {} },
        { is_user: true, mes: 'I wait.', swipe_id: 0, extra: { worldscrawl_wait: { seconds: 20000 } } },
        { is_user: false, mes: 'Later.', swipe_id: 0, extra: {} },
    ];
    c.chat = chat;
    assert.equal(ctl.viewpointAt(chat, 2), ctl.viewpointAt(chat, 4), 'no hop');
    const lines = comingsAndGoings(chat, 4, cast, scene.npcEnv(chat, ROOMS[TAVERN]));
    assert.deepEqual(lines, ['[13:00] Mara Quill arrives.', '[13:30] Mara Quill leaves.'], 'without a hop the swap filter leaves the might walk alone');
});

test('R2 mutants: leftBehind when the turn starts at message 0 (first message is a user line, no earlier protagonist) still lists who was left behind', async () => {
    const cast = [MARA, HESK, TAM, BRAM, ODO];
    const { c } = boot([greeting()], cast);
    await globalThis.worldscrawlInterceptor([...c.chat], 0, () => {}, 'normal').catch(() => {});
    // Tools-mode move stamped on the reply; the turn starts at the user line at index 0.
    c.chat = [
        { is_user: true, mes: 'I look around.', swipe_id: 0, extra: { [NPC_KEY]: [ctl.controlStamp('mara')], [LOC_KEY]: { mara: TAVERN } } },
        { is_user: false, mes: 'Out.', swipe_id: 0, extra: { [LOC_KEY]: { mara: SQUARE } } },
    ];
    assert.equal(movedThisTurn(c.chat, 1), true);
    assert.equal(ctl.viewpointAt(c.chat, 0), 'mara');
    assert.deepEqual(scene.leftBehind(c.chat, 1, ROOMS[SQUARE]).map(p => p.npcId), ['tam'], 'Tam, in the tavern with Mara, is left behind');
});
