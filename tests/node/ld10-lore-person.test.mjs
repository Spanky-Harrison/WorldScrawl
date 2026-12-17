// LD-10: the player's [lore] <person> (name, saved alias, or how they are known: "the landlady") keeps a lore request when no
// place lore matches, so the person's non-core facts are fed (D6), like a narrator [ws_flag: lore | ...] tag.
// Through the real handlers: the generation interceptor as SillyTavern calls it (with a fake abort), onReplyForFlags for
// narrator tags, applyFacts for the facts block the narrator gets, and the real world server behind the fetch shim.
import './ststub.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { RIVERTON, TAVERN, copytree, tmpPath, write, clientDir, isTrackerCall, pickPc } from './helpers.mjs';
import { person } from './fixtures/hesk.v2.mjs';

const ext = await import('../../extension/index.js');
const scene = await import('../../extension/scene.mjs');
const { onReplyForFlags } = await import('../../extension/discovery.mjs');
const { exitsCache } = await import('../../extension/footer.mjs');
const { rememberWorlds, loadCalendar } = await import('../../extension/clock.mjs');
await loadCalendar();
const { CMD_KEY } = ext;
const PROMPTS = JSON.parse(fs.readFileSync(new URL('../../plugin/prompts/default.json', import.meta.url), 'utf8'));

// Hesk's own card (name Hesk, alias Mistress Hesk, unknownAs "the landlady"), in the common room all day. Two more people
// so she is not the focus (the focus slice lists every fact, which hides the topical line).
const ALL_DAY = [{ place: TAVERN, activity: 'pouring drinks', from: '00:00', to: '23:59', importance: 'high' }];
const HESK = person({
    id: 'hesk', name: 'Hesk', aliases: ['Mistress Hesk'], unknownAs: 'the landlady', pronouns: 'she',
    facts: [{ text: "a bargeman's daughter, widowed when the river took her husband Corran", core: true }, 'Knows the old river-smuggling routes around Riverton.', 'The scar through her eyebrow is from the one night she let a fight run too long.'],
    schedule: ALL_DAY,
});
const TAM = person({ id: 'tam', name: 'Old Tam', gist: 'a red-nosed drunk', schedule: [{ place: TAVERN, activity: 'drinking', from: '00:00', to: '23:59', importance: 'high' }] });
const GUARD_A = person({ id: 'guard_dora', name: 'Dora', unknownAs: 'the guard', schedule: [{ place: TAVERN, activity: 'watching', from: '00:00', to: '23:59', importance: 'high' }] });
const GUARD_B = person({ id: 'guard_pell', name: 'Pell', unknownAs: 'the guard', schedule: [{ place: TAVERN, activity: 'watching', from: '00:00', to: '23:59', importance: 'high' }] });

const servers = new Map();
function serverFor(more, hesk = HESK) {
    const key = [more.map(m => m.id).join(','), hesk === HESK ? '' : 'away'].join('|');
    if (servers.has(key)) return servers.get(key);
    const d = tmpPath();
    copytree(path.dirname(RIVERTON), d);
    write(path.join(d, 'riverton', 'cast', 'hesk.json'), JSON.stringify(hesk));
    for (const m of more) write(path.join(d, 'riverton', 'cast', `${m.id}.json`), JSON.stringify(m));
    const sv = clientDir(d);
    servers.set(key, sv);
    return sv;
}
let n = 0;
function boot(more = [TAM], hesk = HESK) {
    exitsCache.clear();
    const server = serverFor(more, hesk);
    globalThis.BroadcastChannel = undefined;
    globalThis.document = { querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, createElement: () => ({ style: {}, append() {}, appendChild() {} }), body: {}, documentElement: {} };
    globalThis.fetch = async (url, opts = {}) => {
        const u = new URL(String(url), 'http://local');
        const r = server.request(opts.method || 'GET', u.pathname.replace(/^\/api\/plugins\/worldscrawl/, '') + u.search, { json: opts.body ? JSON.parse(opts.body) : undefined });
        return { ok: r.status_code < 400, status: r.status_code, headers: { get: k => r.headers.get(k) }, json: async () => r.json() };
    };
    ext.setPrompts(PROMPTS);
    rememberWorlds(server.get('/worlds').json());
    const c = SillyTavern.getContext(), id = `ld10-${++n}`;
    c.chatId = id; c.getCurrentChatId = () => id;
    c.chatMetadata = { worldscrawl_enabled: true };
    const rec = { blocks: {}, slash: [] };
    c.saveChat = async () => {}; c.saveSettingsDebounced = () => {}; c.updateMessageBlock = () => {}; c.addOneMessage = () => {};
    c.setExtensionPrompt = (key, text) => { rec.blocks[key] = String(text ?? ''); };
    c.generateRaw = async args => (isTrackerCall(args) ? '{"place": null, "people": [], "wait": null}' : '');
    c.executeSlashCommandsWithOptions = async cmd => {
        rec.slash.push(cmd);
        const m = /^\/(un)?hide (\d+)$/.exec(cmd);
        if (m) c.chat[Number(m[2])].is_system = !m[1];
    };
    globalThis.toastr = { info() {}, success() {}, warning() {}, error() {} };
    Object.assign(ext.settings(), { flagNpcs: true, flagTags: true, autoKeep: false });
    c.chat = pickPc([{ is_user: false, mes: 'Welcome.', swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_world: { id: 'riverton', name: 'Riverton' }, worldscrawl_location: { pc: TAVERN } } }]);
    return { c, rec };
}
const say = (c, text) => { c.chat.push({ is_user: true, mes: text, swipe_id: 0, extra: {} }); return c.chat.length - 1; };
const reply = (c, text) => { c.chat.push({ is_user: false, mes: text, swipe_id: 0, swipes: [text], swipe_info: [{ extra: {} }], extra: {} }); return c.chat.length - 1; };
async function intercept(c) {
    let aborted = 0;
    const core = c.chat.filter(m => !m.is_system).map(m => ({ ...m }));
    await globalThis.worldscrawlInterceptor(core, 0, () => { aborted++; }, 'normal');
    return aborted;
}
const loreOf = c => c.chat.flatMap(x => x.extra?.worldscrawl_lore ?? []).map(r => ({ place: r.place, level: r.level, source: r.source }));
const notices = c => c.chat.filter(m => m.extra?.worldscrawl_notice).map(m => m.mes);
const facts = async rec => { await scene.applyFacts(); return rec.blocks[ext.FACTS_KEY ?? 'worldscrawl_facts'] ?? ''; };
const TOPICAL = /Also true: [^\n]*river-smuggling routes/;

/** The player types `text`; returns what happened on that line and the facts block of the next turn. */
async function playerLore(text, more) {
    const { c, rec } = boot(more);
    const at = say(c, text);
    const aborted = await intercept(c);
    const m = c.chat[at];
    const out = { aborted, hidden: m.is_system === true, cmd: m.extra[CMD_KEY] ?? null, lore: loreOf(c), notices: notices(c) };
    say(c, 'I look around.');
    await intercept(c);
    out.facts = await facts(rec);
    return out;
}

for (const text of ['[lore] Hesk', '[lore] the landlady', '[lore] Mistress Hesk', 'I wonder about her. [lore] the landlady', '[lore] the landlady behind the bar']) {
    test(`LD-10 "${text}": not refused, a person lore request is stamped (bracket, level ''), her non-core facts are fed`, async () => {
        const r = await playerLore(text);
        assert.equal(r.aborted, 0, 'the narrator still replies');
        assert.equal(r.hidden, false, 'the player line is not hidden');
        assert.equal(r.lore.length, 1, JSON.stringify(r.lore));
        assert.equal(r.lore[0].level, '');
        assert.equal(r.lore[0].source, 'bracket');
        assert.deepEqual(r.notices, []);
        assert.match(r.facts, TOPICAL);
    });
}

test('LD-10 "[lore] landlady" (no article): stamped with the name she is shown as, "the landlady", so the feed-time match reaches her', async () => {
    const r = await playerLore('[lore] landlady');
    assert.equal(r.aborted, 0);
    assert.deepEqual(r.lore, [{ place: 'the landlady', level: '', source: 'bracket' }]);
    assert.match(r.facts, TOPICAL);
});

test('LD-10 "[lore] the landlady": the stamp keeps the words as typed, leading "the" included', async () => {
    const r = await playerLore('[lore] the landlady');
    assert.deepEqual(r.lore, [{ place: 'the landlady', level: '', source: 'bracket' }]);
});

test('LD-10 place lore is unchanged: [lore] The Drowned Rat feeds place lore, [lore] feeds all lore here, no person facts', async () => {
    const a = await playerLore('[lore] The Drowned Rat');
    assert.equal(a.aborted, 0);
    assert.deepEqual(a.lore.map(r => [r.place, r.level]), [['The Drowned Rat', 'subregion']]);
    assert.match(a.facts, /Background knowledge \(lore\)/);
    assert.doesNotMatch(a.facts, TOPICAL);
    const b = await playerLore('[lore]');
    assert.equal(b.aborted, 0);
    assert.ok(b.lore.length >= 2 && b.lore.every(r => r.level), JSON.stringify(b.lore));
});

test('LD-10 unknown name: refused as before, hidden, one notice listing the lore on file, no request kept', async () => {
    const r = await playerLore('[lore] zzyzx');
    assert.equal(r.aborted, 1);
    assert.equal(r.hidden, true);
    assert.equal(r.cmd?.failed, true);
    assert.deepEqual(r.lore, []);
    assert.equal(r.notices.length, 1);
    assert.match(r.notices[0], /^\[lore\] zzyzx: lore on file: /);
});

test('LD-10 several people match equally ("the guard"): refused with "Which one?", no request kept, no reply', async () => {
    const r = await playerLore('[lore] the guard', [TAM, GUARD_A, GUARD_B]);
    assert.equal(r.aborted, 1);
    assert.deepEqual(r.lore, []);
    assert.equal(r.notices.length, 1);
    assert.match(r.notices[0], /^\[lore\] the guard: Which one\? the guard \(Common Room\)/);
});

test('LD-10 a narrator [ws_flag: lore | the landlady] tag still makes the same request (flag)', async () => {
    const { c, rec } = boot();
    say(c, 'I ask about the landlady.');
    const id = reply(c, 'The drunk shrugs. [ws_flag: lore | the landlady]');
    await onReplyForFlags(id);
    assert.deepEqual(loreOf(c), [{ place: 'the landlady', level: '', source: 'flag' }]);
    say(c, 'I look around.');
    await intercept(c);
    assert.match(await facts(rec), TOPICAL);
});

test('LD-10 a [ws_flag: lore | ...] tag on the player\'s own line is not read: no lore request', async () => {
    const r = await playerLore('[ws_flag: lore | the landlady]');
    assert.equal(r.aborted, 0);
    assert.deepEqual(r.lore, []);
    assert.doesNotMatch(r.facts, TOPICAL);
});

// A person whose name is also a place with lore here.
const RIVERMAN = person({ id: 'riverman', name: 'Riverton', unknownAs: 'the riverman', facts: ['Ferried smugglers across the river as a boy.'], schedule: [{ place: TAVERN, activity: 'drinking', from: '00:00', to: '23:59', importance: 'high' }] });
test('LD-10 a name that is both a place with lore and a person: the place wins (place lore fed, no person request)', async () => {
    const r = await playerLore('[lore] Riverton', [TAM, RIVERMAN]);
    assert.equal(r.aborted, 0);
    assert.deepEqual(r.lore.map(x => [x.place, x.level]), [['Riverton', 'region']]);
    assert.match(r.facts, /Background knowledge \(lore\)/);
    assert.doesNotMatch(r.facts, /Ferried smugglers/);
    const p = await playerLore('[lore] the riverman', [TAM, RIVERMAN]);
    assert.equal(p.aborted, 0);
    assert.deepEqual(p.lore, [{ place: 'the riverman', level: '', source: 'bracket' }]);
    assert.match(p.facts, /Also true: [^\n]*Ferried smugglers/);
});

// Hesk away in the morning (asleep in her room), behind the bar from 16:00. The chat starts at 08:00.
const HESK_AWAY = { ...HESK, schedule: [
    { activity: 'asleep', where: 'her own room', near: 'riverton:drowned_rat', from: '00:00', to: '16:00' },
    { place: TAVERN, activity: 'pouring drinks', from: '16:00', to: '23:59', importance: 'high' },
] };
const loreActivity = async (msg, at) => (await import('../../extension/activity.mjs')).messageActivity(msg, at).filter(e => e.kind === 'lore').map(e => [e.label, e.text].filter(Boolean).join(': '));

test('LD-10 absent person: [lore] Hesk is accepted, the Activity log says it waits until she is here, nothing is fed while she is away, her facts are fed once she is here', async () => {
    const { c, rec } = boot([TAM], HESK_AWAY);
    const at = say(c, '[lore] Hesk');
    assert.equal(await intercept(c), 0, 'accepted: the narrator replies');
    assert.equal(c.chat[at].is_system === true, false, 'not hidden');
    assert.deepEqual(loreOf(c), [{ place: 'Hesk', level: '', source: 'bracket' }]);
    assert.deepEqual(await loreActivity(c.chat[at], at), ['lore requested ([lore]): Hesk', "lore on the landlady waiting until she's here this scene"]);
    reply(c, 'Old Tam snores in the corner.');
    say(c, 'I look around.');
    await intercept(c);
    assert.doesNotMatch(await facts(rec), TOPICAL, 'away: nothing fed');
    // Later that day she is behind the bar.
    say(c, '[wait] until 18:00');
    await intercept(c);
    reply(c, 'The hours pass. The landlady comes down and takes her place behind the bar.');
    say(c, 'I look around.');
    await intercept(c);
    assert.match(await facts(rec), TOPICAL, 'here: her non-core facts are fed');
});


test('LD-10 scene change drops the held request: [lore] Hesk while away, leave and come back, then she arrives: her facts are not fed from the old request', async () => {
    const { c, rec } = boot([TAM], HESK_AWAY);
    const at = say(c, '[lore] Hesk');
    assert.equal(await intercept(c), 0);
    assert.deepEqual(await loreActivity(c.chat[at], at), ['lore requested ([lore]): Hesk', "lore on the landlady waiting until she's here this scene"]);
    reply(c, 'Old Tam snores in the corner.');
    // Scene change: out to the courtyard and back.
    say(c, 'I [move] back');
    await intercept(c);
    reply(c, 'You step out into the courtyard.');
    say(c, 'I [move] in');
    await intercept(c);
    reply(c, 'You come back into the common room.');
    const moves = c.chat.map(m => m.extra?.worldscrawl_move).filter(Boolean).map(v => v.to);
    assert.deepEqual(moves, ['riverton:drowned_rat/courtyard', 'riverton:drowned_rat/common_room'], 'the player left and came back');
    // Later that day she is behind the bar.
    say(c, '[wait] until 18:00');
    await intercept(c);
    reply(c, 'The hours pass. The landlady comes down and takes her place behind the bar.');
    say(c, 'I look around.');
    await intercept(c);
    const f = await facts(rec);
    assert.match(f, /The landlady:/, 'she is present');
    assert.doesNotMatch(f, TOPICAL, 'the old request was dropped by the scene change');
});

test('LD-10 present person: no "waiting until she is here" line', async () => {
    const { c } = boot();
    const at = say(c, '[lore] Hesk');
    await intercept(c);
    assert.deepEqual(await loreActivity(c.chat[at], at), ['lore requested ([lore]): Hesk']);
});
