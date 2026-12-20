// The name portal (extension/names.mjs), and the canary: a cast person with a made-up name the model must never be fed
// until the player learns it, driven through the real handlers (applyFacts, onReplyForFlags -> the tracker, brackets).
import './ststub.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { RIVERTON, TAVERN, copytree, tmpPath, write, clientDir, isTrackerCall, pickPc } from './helpers.mjs';
import { person } from './fixtures/hesk.v2.mjs';

const ext = await import('../../extension/index.js');
const N = await import('../../extension/names.mjs');
const { NPC_KEY, npcAt, stampSummary } = await import('../../extension/npc.mjs');
const { onReplyForFlags } = await import('../../extension/discovery.mjs');
const scene = await import('../../extension/scene.mjs');
const { bracketIntent, parseBracket } = await import('../../extension/brackets.mjs');
const { exitsCache } = await import('../../extension/footer.mjs');
const { rememberWorlds, loadCalendar } = await import('../../extension/clock.mjs');
await loadCalendar();

const PROMPTS = JSON.parse(fs.readFileSync(new URL('../../plugin/prompts/default.json', import.meta.url), 'utf8'));

// ---- The canary: Hesk's card with a name that cannot occur by chance, in the common room all day.
export const CANARY = 'Zqxhesk', CANARY_ALIAS = 'Zqxie';
const CANARY_CARD = person({
    id: 'hesk', name: CANARY, aliases: [CANARY_ALIAS], unknownAs: 'the landlady', pronouns: 'she',
    gist: `${CANARY}'s inn: stern, watchful, sharp-tongued.`, manner: 'Watches the room.', speech: 'Low and quick.',
    looks: 'a big woman with copper braids', notes: 'Tall and raw-boned.', outfit: 'Widow\'s black and an apron.',
    // The old history is a non-core fact now: fed when a lore request names her (D6).
    facts: [`${CANARY} came to Riverton as a bargeman's daughter; ${CANARY_ALIAS} to her friends.`],
    historical: [`${CANARY} threw a drunk out last week.`],
    schedule: [{ place: TAVERN, activity: 'pouring drinks', from: '00:00', to: '23:59', importance: 'high' }],
});
// The same card asleep off the map near the Drowned Rat all day: the "Hesk remains asleep" leak path (absentAt).
const ASLEEP_CARD = { ...CANARY_CARD, schedule: [{ activity: 'asleep', where: 'her own room', near: 'riverton:drowned_rat' }] };
const servers = new Map();
function serverFor(card, more = []) {
    if (servers.has(card)) return servers.get(card);
    const d = tmpPath();
    copytree(path.dirname(RIVERTON), d);
    write(path.join(d, 'riverton', 'cast', 'hesk.json'), JSON.stringify(card));
    for (const m of more) write(path.join(d, 'riverton', 'cast', `${m.id}.json`), JSON.stringify(m));
    // The tavern lore names her by token and in plain text (with the alias).
    const rf = path.join(d, 'riverton', 'regions', 'riverton.json');
    write(rf, fs.readFileSync(rf, 'utf8').replace('{{npc:hesk}}.', `{{npc:hesk}}. ${CANARY} keeps a cudgel under the bar; regulars call her ${CANARY_ALIAS}.`));
    const sv = clientDir(d);
    servers.set(card, sv);
    return sv;
}

/** A fresh chat in the common room with the canary cast; every model call and every injected block is recorded. */
function boot({ tracker = () => '{"place": null, "people": [], "wait": null}', card = CANARY_CARD, more = [] } = {}) {
    exitsCache.clear();
    const server = serverFor(card, more);
    globalThis.BroadcastChannel = undefined; // no map window
    globalThis.document = { querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, createElement: () => ({ style: {}, append() {}, appendChild() {} }), body: {}, documentElement: {} };
    globalThis.fetch = async (url, opts = {}) => {
        const u = new URL(String(url), 'http://local');
        const r = server.request(opts.method || 'GET', u.pathname.replace(/^\/api\/plugins\/worldscrawl/, '') + u.search, { json: opts.body ? JSON.parse(opts.body) : undefined });
        return { ok: r.status_code < 400, status: r.status_code, headers: { get: k => r.headers.get(k) }, json: async () => r.json() };
    };
    ext.setPrompts(PROMPTS);
    rememberWorlds(server.get('/worlds').json());
    const c = SillyTavern.getContext();
    c.chatId = 'canary'; c.getCurrentChatId = () => 'canary';
    c.chatMetadata = { worldscrawl_enabled: true };
    c.saveChat = async () => {}; c.saveSettingsDebounced = () => {}; c.updateMessageBlock = () => {};
    const calls = [], blocks = {};
    c.setExtensionPrompt = (key, text) => { blocks[key] = String(text ?? ''); };
    const tools = {};
    c.registerFunctionTool = t => { tools[t.name] = t; }; c.unregisterFunctionTool = () => {};
    c.generateRaw = async args => {
        const prompt = String(args?.prompt ?? ''), sys = String(args?.systemPrompt ?? '');
        calls.push({ prompt, sys });
        if (isTrackerCall(args)) return tracker(prompt);
        return '';
    };
    Object.assign(ext.settings(), { flagNpcs: true, flagTags: true, autoKeep: false });
    c.chat = pickPc([{ is_user: false, mes: 'Welcome.', swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_world: { id: 'riverton', name: 'Riverton' }, worldscrawl_location: { pc: TAVERN } } }]);
    return { c, calls, blocks, tools };
}
const say = (c, text) => { const m = { is_user: true, mes: text, swipe_id: 0, extra: {} }; c.chat.push(m); return m; };
const reply = (c, text) => { const m = { is_user: false, mes: text, swipe_id: 0, swipes: [text], swipe_info: [{ extra: {} }], extra: {} }; c.chat.push(m); return c.chat.length - 1; };
const nameStamps = m => (m.extra?.[NPC_KEY] ?? []).filter(s => s.type === 'npc_name');
const known = c => N.knows(npcAt(c.chat, c.chat.length - 1, scene.castPack().npcs, 'hesk')).known;
const callNotes = m => Object.values(m.extra?.worldscrawl_calls ?? {}).flat();
const handle = () => N.handleOf('hesk');
const nameItem = (id, name = CANARY) => () => JSON.stringify({ place: null, people: [{ id, action: 'name', name }], wait: null });

// ---- The portal itself.
const P = { id: 'hesk', name: 'Hesk', aliases: ['Hessy'], unknownAs: 'the landlady', relations: {} };
const named = { ...P, knownBy: { pc: { state: 'named', at: 1, by: 'name bracket' } } };

test('portal: knows and shownName read the rel record; no unknownAs counts as known', () => {
    SillyTavern.getContext().chat = pickPc([{ is_user: false, mes: 'Evening.', extra: {} }]); // P1b-2: knowledge is the controlled character's ('pc')
    assert.deepEqual(N.knows(P), { known: false, reason: 'not known: shown as "the landlady"' });
    assert.deepEqual(N.knows(named), { known: true, reason: 'known: name bracket' });
    assert.equal(N.knows({ id: 'tam', name: 'Tam' }).known, true);
    assert.equal(N.shownName(P), 'the landlady');
    assert.equal(N.shownName(named), 'Hesk');
    assert.equal(N.shownName({ ...P, known: { known: true } }), 'Hesk', 'a presentAt row carries its own known');
});

test('portal: handles are stable per chat, differ between chats, and never carry the cast id', () => {
    N.configureNames({ salt: () => 'chat-a' });
    const a = N.handleOf('hesk');
    assert.match(a, /^p[0-9a-z]{1,4}$/);
    assert.doesNotMatch(a, /hesk/);
    assert.equal(N.handleOf('hesk'), a);
    N.configureNames({ salt: () => 'chat-b' });
    assert.notEqual(N.handleOf('hesk'), a);
    assert.equal(N.labelOf(P), `the landlady [${N.handleOf('hesk')}]`);
});

test('portal: findPerson takes a handle, id, name, alias or unknownAs; an invented id is text; several is nobody', () => {
    const tam = { id: 'tam', name: 'Old Tam', unknownAs: 'the old man' };
    const list = [P, tam];
    assert.equal(N.findPerson(N.handleOf('hesk'), list)?.id, 'hesk');
    assert.equal(N.findPerson('hesk', list)?.id, 'hesk');
    assert.equal(N.findPerson('Hessy', list)?.id, 'hesk');
    assert.equal(N.findPerson('the landlady', list)?.id, 'hesk');
    assert.equal(N.findPerson('landlady', list)?.id, 'hesk');
    assert.equal(N.findPerson('old-tam', list)?.id, 'tam');
    assert.equal(N.findPerson('mo-ran', list), null, 'the player is nobody on the cast');
    assert.equal(N.findPerson('elara', list), null);
    const guards = [{ id: 'g1', name: 'Bors', unknownAs: 'the old guard' }, { id: 'g2', name: 'Ulf', unknownAs: 'the gate guard' }];
    assert.equal(N.findPerson('guard', guards), null);
});

test('portal: judgeLearn wants a present, unnamed person whose name was spoken in quotes or by the player', () => {
    SillyTavern.getContext().chat = pickPc([{ is_user: false, mes: 'Evening.', extra: {} }]); // P1b-2: knowledge is the controlled character's ('pc')
    const base = { person: P, present: [P], heard: 'Hesk', said: 'Hello.' };
    assert.equal(N.judgeLearn({ ...base, story: 'She wipes the bar. "Name\'s Hesk," she says.' }).ok, true);
    assert.equal(N.judgeLearn({ ...base, story: '“Hessy, another round!” a docker calls.', heard: 'Hessy' }).ok, true);
    assert.equal(N.judgeLearn({ ...base, said: 'Are you Hesk?', story: 'She nods.' }).ok, true, 'the player\'s own line counts');
    assert.match(N.judgeLearn({ ...base, story: 'Hesk wipes the bar.' }).reason, /not said in dialogue/);
    assert.match(N.judgeLearn({ ...base, present: [], story: '"I\'m Hesk."' }).reason, /not here/);
    assert.match(N.judgeLearn({ ...base, person: named, present: [named], story: '"I\'m Hesk."' }).reason, /already knows/);
    assert.match(N.judgeLearn({ ...base, heard: 'Marta', story: '"I\'m Marta."' }).reason, /not Hesk's name/);
    assert.match(N.judgeLearn({ ...base, person: null }).reason, /no saved person/);
});

test('portal: maskText masks unknown names and aliases, keeps places and other words, renders tokens', () => {
    SillyTavern.getContext().chat = pickPc([{ is_user: false, mes: 'Evening.', extra: {} }]); // P1b-2: knowledge is the controlled character's ('pc')
    N.configureNames({ places: () => ["Hesk's Room"] });
    const t = N.maskText("Hesk is asleep. Ask Hesk's cook in Hesk's Room; Heskett and hesk stay. {{npc:hesk}}, {{npc:nobody}}, {{npc!:hesk}}. Hessy!", [P]);
    assert.equal(t, "The landlady is asleep. Ask the landlady's cook in Hesk's Room; Heskett and hesk stay. the landlady, nobody, Hesk. The landlady!");
    assert.equal(N.maskText('Hesk is here. {{npc:hesk}}', [named]), 'Hesk is here. Hesk');
    assert.deepEqual(N.nameLeaks('the landlady and Hesk', [P]), [{ id: 'hesk', name: 'Hesk' }]);
    assert.deepEqual(N.nameLeaks('Hesk is here', [named]), []);
    N.configureNames({ places: () => [] });
});

// ---- The canary through the real handlers.
test('canary inbound: a tracker name item on the player\'s made-up id stamps nobody (no name-only fallback)', async () => {
    const { c } = boot({ tracker: nameItem('mo-ran') });
    say(c, 'I look around.');
    const id = reply(c, `The landlady pours a drink. "${CANARY}, another!" a docker shouts.`);
    await onReplyForFlags(id);
    assert.deepEqual(nameStamps(c.chat[id]), []);
    assert.equal(known(c), false);
    assert.ok(callNotes(c.chat[id]).some(n => n.kind === 'name learn' && /tracker: No saved person/.test(n.reason)));
});

test('canary inbound: the tracker\'s handle learns the name only when it was said in dialogue', async () => {
    let r = boot({ tracker: () => nameItem(handle())() });
    say(r.c, 'I look around.');
    let id = reply(r.c, `${CANARY} pours a drink.`);
    await onReplyForFlags(id);
    assert.deepEqual(nameStamps(r.c.chat[id]), [], 'narration alone is not an introduction');
    assert.ok(callNotes(r.c.chat[id]).some(n => n.kind === 'name learn' && /not said in dialogue/.test(n.reason)));
    r = boot({ tracker: () => nameItem(handle())() });
    say(r.c, 'I ask her name.');
    id = reply(r.c, `She sets down the jug. "${CANARY}," she says. "And you're dripping on my floor."`);
    await onReplyForFlags(id);
    assert.deepEqual(nameStamps(r.c.chat[id]).map(s => [s.id, s.source, s.override]), [['hesk', 'tracker', undefined]]);
    assert.equal(known(r.c), true);
    // Turn off and Undo take the name back at once (read from the stamps, never stored).
    nameStamps(r.c.chat[id])[0].off = true;
    assert.equal(known(r.c), false);
    r.c.chat[id].extra[NPC_KEY] = r.c.chat[id].extra[NPC_KEY].filter(s => s.type !== 'npc_name');
    assert.equal(known(r.c), false);
});

test('canary inbound: an alias said in dialogue counts; someone not in the scene is not learned', async () => {
    let r = boot({ tracker: () => nameItem(handle(), CANARY_ALIAS)() });
    say(r.c, 'Hello.');
    let id = reply(r.c, `"${CANARY_ALIAS}! Ale!" someone yells, and the landlady scowls.`);
    await onReplyForFlags(id);
    assert.equal(nameStamps(r.c.chat[id]).length, 1);
    // Upstairs, she is not here: the same dialogue learns nothing.
    r = boot({ tracker: () => nameItem(handle())() });
    r.c.chat[0].extra.worldscrawl_location = { pc: 'riverton:drowned_rat/upstairs' };
    say(r.c, 'Hello.');
    id = reply(r.c, `"${CANARY} is downstairs," a guest says.`);
    await onReplyForFlags(id);
    assert.deepEqual(nameStamps(r.c.chat[id]), []);
    assert.ok(callNotes(r.c.chat[id]).some(n => n.kind === 'name learn' && /is not here/.test(n.reason)));
});

test('canary inbound: the narrator\'s name flag follows the same rules', async () => {
    let r = boot();
    say(r.c, 'Hello.');
    let id = reply(r.c, `The landlady nods. [ws_flag: name | ${CANARY}]`);
    await onReplyForFlags(id);
    assert.deepEqual(nameStamps(r.c.chat[id]), []);
    assert.doesNotMatch(r.c.chat[id].mes, /ws_flag/, 'the tag is still taken out of the text');
    r = boot();
    say(r.c, 'Hello.');
    id = reply(r.c, `"Call me ${CANARY}." [ws_flag: name | ${CANARY}]`);
    await onReplyForFlags(id);
    assert.deepEqual(nameStamps(r.c.chat[id]).map(s => s.source), ['flag']);
});

test('canary inbound: the player\'s [name] always lands, and the skipped rule is kept as an override', async () => {
    const { c } = boot();
    c.chat[0].extra.worldscrawl_location = { pc: 'riverton:drowned_rat/upstairs' };
    const user = say(c, `I [name] ${CANARY}`);
    const r = await bracketIntent(user, parseBracket(user.mes));
    assert.equal(r.kind, 'name');
    const [s] = nameStamps(user);
    assert.equal(s.source, 'bracket');
    assert.match(s.override, /not here/);
    assert.match(stampSummary(s, CANARY), /player override: .*not here/);
    assert.equal(known(c), true);
    const nobody = say(c, 'I [name] Elara');
    assert.match((await scene.learnNameOn(nobody, 'Elara')).reason, /No saved person is called "Elara"/);
});

test('canary inbound: found and named in one tracker answer: found applies first, so the name is learned', async () => {
    const { c } = boot({ card: ASLEEP_CARD, tracker: () => JSON.stringify({ place: null, people: [{ id: handle(), action: 'found', name: 'the landlady' }, { id: handle(), action: 'name', name: CANARY }], wait: null }) });
    say(c, 'I knock on her door.');
    const id = reply(c, `The landlady opens up, bleary-eyed. "${CANARY}. And it's the middle of the night."`);
    await onReplyForFlags(id);
    assert.ok((c.chat[id].extra[NPC_KEY] ?? []).some(s => s.type === 'npc_found' && s.id === 'hesk'), JSON.stringify(callNotes(c.chat[id])));
    assert.deepEqual(nameStamps(c.chat[id]).map(s => s.id), ['hesk'], JSON.stringify(callNotes(c.chat[id])));
});

// B7: a name the narrator only mentioned in plain text is learned once the player says it (the player's line counts).
test('canary inbound: the player says a name the narrator only mentioned: learned (present)', async () => {
    const { c, blocks } = boot({ tracker: () => nameItem(handle())() });
    say(c, 'I look around.');
    reply(c, `${CANARY} wipes down the bar and eyes the door.`); // the narrator let the name slip, outside dialogue
    say(c, `Evening, ${CANARY}. A room for the night?`);
    const id = reply(c, 'The landlady grunts and slides a key across the bar.');
    await onReplyForFlags(id);
    // P1: the player's line learns it first (she is here, no tracker needed); the tracker's name item is then moot.
    assert.deepEqual(nameStamps(c.chat[id]).map(s => [s.id, s.source]), [['hesk', 'player line']], JSON.stringify(callNotes(c.chat[id])));
    assert.ok(callNotes(c.chat[id]).some(n => n.kind === 'name learn' && /tracker: .*already knows/.test(n.reason)), 'the tracker item is skipped, not stamped twice');
    assert.equal(known(c), true);
    say(c, 'I take the key.');
    assert.match(await facts(blocks), new RegExp(`^${CANARY}:`, 'm'), 'the narrator now gets her name (R5 N4: no handle)');
});

test('canary inbound: the player says a name the narrator only mentioned: learned (off the map, found by that line)', async () => {
    const { c } = boot({ card: ASLEEP_CARD, tracker: () => JSON.stringify({ place: null, people: [{ id: CANARY, action: 'found', name: CANARY }, { id: CANARY, action: 'name', name: CANARY }], wait: null }) });
    say(c, 'I ask the cook where the landlady is.');
    reply(c, `"Asleep," the cook says. ${CANARY} keeps late hours.`); // the name slips in narration, not dialogue
    say(c, `I bang on the door upstairs. "${CANARY}! Wake up!"`);
    const id = reply(c, 'The landlady stumbles out, scowling, a shawl round her shoulders.');
    await onReplyForFlags(id);
    assert.ok((c.chat[id].extra[NPC_KEY] ?? []).some(s => s.type === 'npc_found' && s.id === 'hesk'), JSON.stringify(callNotes(c.chat[id])));
    // N1: she was off the map when the line was read, so the player's line learns it first; the tracker's item is then moot.
    assert.deepEqual(nameStamps(c.chat[id]).map(s => [s.id, s.source]), [['hesk', 'player line']], JSON.stringify(callNotes(c.chat[id])));
    assert.equal(known(c), true);
});

// N1: someone off the map, not found in that exchange: the player saying the name the narrator gave learns it.
const EMPTY = () => '{"place": null, "people": [], "wait": null}';
test('canary inbound N1: off the map and not found, the player says the name the narrator wrote in plain text: learned', async () => {
    const { c, blocks } = boot({ card: ASLEEP_CARD, tracker: EMPTY });
    say(c, 'I ask the cook where the landlady is.');
    reply(c, `"Asleep," the cook says. ${CANARY} keeps late hours.`); // the narrator lets the name slip, outside dialogue
    say(c, `Is ${CANARY} always this lazy?`);
    const id = reply(c, 'The cook shrugs and goes back to his pots.');
    await onReplyForFlags(id);
    assert.ok(!(c.chat[id].extra[NPC_KEY] ?? []).some(s => s.type === 'npc_found'), 'nobody was found');
    const [s, ...more] = nameStamps(c.chat[id]);
    assert.deepEqual([s?.id, s?.source, s?.override, more.length], ['hesk', 'player line', undefined, 0], JSON.stringify(callNotes(c.chat[id])));
    assert.equal(known(c), true);
    assert.match(stampSummary(s, CANARY), new RegExp(`learned ${CANARY}'s name$`));
    assert.equal(npcAt(c.chat, id, scene.castPack().npcs, 'hesk').knownBy.pc.by, 'said by the player');
    say(c, 'I wait for her.');
    const f = await facts(blocks);
    assert.match(f, new RegExp(`${CANARY}: asleep, elsewhere`), 'the narrator now gets her name, still elsewhere');
});

test('canary inbound N1: a name the narrator gave in dialogue, said back by the player (any case, an alias): learned', async () => {
    let r = boot({ card: ASLEEP_CARD, tracker: EMPTY });
    say(r.c, 'Who runs this place?');
    reply(r.c, `"${CANARY} does," the cook says. "She's abed."`);
    say(r.c, `tell ${CANARY.toLowerCase()} I asked after her.`);
    let id = reply(r.c, 'The cook nods.');
    await onReplyForFlags(id);
    assert.deepEqual(nameStamps(r.c.chat[id]).map(s => [s.id, s.source]), [['hesk', 'player line']]);
    r = boot({ card: ASLEEP_CARD, tracker: EMPTY });
    say(r.c, 'Who runs this place?');
    reply(r.c, `The cook jerks a thumb upstairs. Everyone calls her ${CANARY_ALIAS}.`);
    say(r.c, `Is ${CANARY_ALIAS} up yet?`);
    id = reply(r.c, 'The cook shakes his head.');
    await onReplyForFlags(id);
    assert.deepEqual(nameStamps(r.c.chat[id]).map(s => [s.id, s.source]), [['hesk', 'player line']]);
});

test('canary inbound N1: not learned: the narrator\'s plain text alone, a name the narrator never wrote, the name in a later reply only, or People changes off', async () => {
    // The narrator names her in plain text; the player never says it.
    let r = boot({ card: ASLEEP_CARD, tracker: EMPTY });
    say(r.c, 'I ask the cook where the landlady is.');
    reply(r.c, `"Asleep," the cook says. ${CANARY} keeps late hours.`);
    say(r.c, 'I sit down and wait.');
    let id = reply(r.c, `The fire crackles. ${CANARY} does not come down.`);
    await onReplyForFlags(id);
    assert.deepEqual(nameStamps(r.c.chat[id]), []);
    assert.equal(known(r.c), false);
    // The player says a name the narrator never wrote (read off the card): not learned.
    r = boot({ card: ASLEEP_CARD, tracker: EMPTY });
    say(r.c, `Is ${CANARY} awake?`);
    id = reply(r.c, 'The cook shrugs.');
    await onReplyForFlags(id);
    assert.deepEqual(nameStamps(r.c.chat[id]), []);
    // The narrator writes it only in the reply after the player's line: the player's line came first, nothing learned.
    r = boot({ card: ASLEEP_CARD, tracker: EMPTY });
    say(r.c, `Is ${CANARY} awake?`);
    id = reply(r.c, `"${CANARY}? Asleep," the cook says.`);
    await onReplyForFlags(id);
    assert.deepEqual(nameStamps(r.c.chat[id]).filter(s => s.source === 'player line'), []);
    // People changes off: no player-line learn.
    r = boot({ card: ASLEEP_CARD, tracker: EMPTY });
    ext.settings().flagNpcs = false;
    say(r.c, 'Who runs this place?');
    reply(r.c, `${CANARY} runs it, the cook says.`);
    say(r.c, `Is ${CANARY} up?`);
    id = reply(r.c, 'The cook shakes his head.');
    await onReplyForFlags(id);
    assert.deepEqual(nameStamps(r.c.chat[id]), []);
    ext.settings().flagNpcs = true;
});

// P1: someone here: the player's line learns the name the narrator wrote, without the tracker.
test('canary inbound P1: present, the player says the name the narrator wrote: learned from the line, no tracker needed', async () => {
    const { c, blocks, calls } = boot({ tracker: EMPTY }); // the tracker names no one
    say(c, 'I look around.');
    reply(c, `${CANARY} wipes down the bar.`); // plain text, not dialogue
    say(c, `Evening, ${CANARY}.`);
    const id = reply(c, 'The landlady grunts.');
    assert.ok(scene.castPack().npcs.some(p => p.id === 'hesk'));
    await onReplyForFlags(id);
    const [s, ...more] = nameStamps(c.chat[id]);
    assert.deepEqual([s?.id, s?.source, s?.override, more.length], ['hesk', 'player line', undefined, 0], JSON.stringify(callNotes(c.chat[id])));
    assert.equal(known(c), true);
    assert.equal(npcAt(c.chat, id, scene.castPack().npcs, 'hesk').knownBy.pc.by, 'said by the player');
    assert.ok(calls.some(x => isTrackerCall(x)), 'the tracker still ran (and named no one)');
    say(c, 'I order an ale.');
    assert.match(await facts(blocks), new RegExp(`^${CANARY}:`, 'm'), 'the narrator now gets her name (R5 N4: no handle)');
    // The same reply read again (a re-run on that swipe): still one stamp.
    await onReplyForFlags(id);
    assert.equal(nameStamps(c.chat[id]).length, 1);
});

test('canary inbound P1: present, an alias the narrator gave in dialogue, said back in any case: learned from the line', async () => {
    const { c } = boot({ tracker: EMPTY });
    say(c, 'Who runs this place?');
    reply(c, `"${CANARY_ALIAS} does," a docker says, nodding at the landlady.`);
    say(c, `${CANARY_ALIAS.toLowerCase()}, a room please.`);
    const id = reply(c, 'The landlady slides a key across.');
    await onReplyForFlags(id);
    assert.deepEqual(nameStamps(c.chat[id]).map(s => [s.id, s.source]), [['hesk', 'player line']]);
});

test('canary inbound P1: present, not learned: a name the narrator never wrote, only lowercased, only after the line, the narrator\'s text alone, or People changes off', async () => {
    // The player types the card's name; the narrator never wrote it.
    let r = boot({ tracker: EMPTY });
    say(r.c, `Evening, ${CANARY}.`);
    let id = reply(r.c, 'The landlady grunts.');
    await onReplyForFlags(id);
    assert.deepEqual(nameStamps(r.c.chat[id]), []);
    // The narrator wrote it only lowercased (not as a name).
    r = boot({ tracker: EMPTY });
    say(r.c, 'I look around.');
    reply(r.c, `A sign reads ${CANARY.toLowerCase()} ales.`);
    say(r.c, `Evening, ${CANARY}.`);
    id = reply(r.c, 'The landlady grunts.');
    await onReplyForFlags(id);
    assert.deepEqual(nameStamps(r.c.chat[id]), []);
    // The narrator writes it only in the reply after the player's line (plain text, so the tracker path has nothing either).
    r = boot({ tracker: EMPTY });
    say(r.c, `Evening, ${CANARY}.`);
    id = reply(r.c, `${CANARY} grunts.`);
    await onReplyForFlags(id);
    assert.deepEqual(nameStamps(r.c.chat[id]), []);
    // The narrator names her; the player never says it.
    r = boot({ tracker: EMPTY });
    say(r.c, 'I look around.');
    reply(r.c, `${CANARY} wipes down the bar.`);
    say(r.c, 'I order an ale.');
    id = reply(r.c, 'The landlady pours.');
    await onReplyForFlags(id);
    assert.deepEqual(nameStamps(r.c.chat[id]), []);
    assert.equal(known(r.c), false);
    // People changes off.
    r = boot({ tracker: EMPTY });
    ext.settings().flagNpcs = false;
    say(r.c, 'I look around.');
    reply(r.c, `${CANARY} wipes down the bar.`);
    say(r.c, `Evening, ${CANARY}.`);
    id = reply(r.c, 'The landlady grunts.');
    await onReplyForFlags(id);
    assert.deepEqual(nameStamps(r.c.chat[id]), []);
    ext.settings().flagNpcs = true;
    say(r.c, 'I order an ale.');
    assert.match(await facts(r.blocks), /^The landlady:/m, 'still masked');
});

test('canary inbound P1: present, a name said only in dialogue (not by the player) still comes from the tracker', async () => {
    const r = boot({ tracker: () => nameItem(handle())() });
    say(r.c, 'I ask her name.');
    const id = reply(r.c, `"${CANARY}," she says.`);
    await onReplyForFlags(id);
    assert.deepEqual(nameStamps(r.c.chat[id]).map(s => [s.id, s.source]), [['hesk', 'tracker']]);
});

test('portal N1: judgeLearn saidOnly needs no presence and counts only the player\'s line; saidNameOf wants the narrator\'s exact case', () => {
    const base = { person: P, present: [], heard: 'Hesk' };
    assert.equal(N.judgeLearn({ ...base, saidOnly: true, said: 'Where is Hesk?' }).ok, true);
    assert.match(N.judgeLearn({ ...base, saidOnly: true, said: 'Hello.', story: '"I\'m Hesk."' }).reason, /player did not say/);
    assert.match(N.judgeLearn({ ...base, said: 'Where is Hesk?' }).reason, /not here/, 'other sources still need presence');
    assert.equal(N.saidNameOf(P, 'where is hesk', ['Hesk sleeps.']), 'Hesk');
    assert.equal(N.saidNameOf(P, 'Is Hessy up?', ['"Hessy!" a docker yells.']), 'Hessy');
    assert.equal(N.saidNameOf(P, 'where is hesk', ['the hesk of the river']), '', 'not as the narrator wrote a name');
    assert.equal(N.saidNameOf(P, 'Where is Hesk?', []), '');
    assert.equal(N.saidNameOf(named, 'Where is Hesk?', ['Hesk sleeps.']), '', 'already known');
});

// ---- Narrator outbound (S2): the facts block is the prompt choke point.
const GATE = new RegExp(`^.*If the landlady is introduced or called by name in spoken dialogue, their name is ${CANARY}\\..*$`, 'm');
const ID_LINE = new RegExp(`^- The landlady is really ${CANARY}(?:, [^.]*)?\\..*$`, 'm');
const leaks = text => [CANARY, CANARY_ALIAS, '[hesk]', '(hesk)'].filter(w => text.includes(w));
const facts = async blocks => { await scene.applyFacts(); return blocks[ext.FACTS_KEY ?? 'worldscrawl_facts'] ?? Object.values(blocks).find(t => /People here/.test(t)) ?? ''; };

test('canary narrator: present and unknown, she is "the landlady [handle]", with the gated name line and nothing else', async () => {
    const { c, blocks } = boot();
    say(c, 'I look around.');
    const f = await facts(blocks);
    assert.match(f, /^The landlady:/m);
    assert.doesNotMatch(f, new RegExp(`\\[${handle()}\\]`), 'R5 N4: no handle in the facts block');
    assert.match(f, GATE, 'the one gated line while she is here');
    assert.match(f, ID_LINE, 'P3a N5: one identity line in Who knows what');
    assert.equal(f.match(new RegExp(CANARY, 'g')).length, 2, 'only the gated name line and Who knows what identity line');
    assert.deepEqual(leaks(f.replace(GATE, '').replace(ID_LINE, '')), [], 'demeanor, memory and everything else are masked; no cast id');
    assert.match(f, /The landlady's inn: stern/);
});

test('canary narrator: once [name] lands she is named, and the gated line goes away', async () => {
    const { c, blocks } = boot();
    const m = say(c, `I [name] ${CANARY}`);
    await bracketIntent(m, parseBracket(m.mes));
    const f = await facts(blocks);
    assert.match(f, new RegExp(`^${CANARY}:`, 'm'));
    assert.doesNotMatch(f, GATE);
});

test('canary narrator: asleep off the map, fed lore with her token and her plain name: never the name (the Hesk leak)', async () => {
    const { c, blocks } = boot({ card: ASLEEP_CARD });
    const m = say(c, '[lore] The Drowned Rat');
    await bracketIntent(m, parseBracket(m.mes));
    const f = await facts(blocks);
    assert.match(f, /The landlady: asleep, elsewhere/);
    assert.match(f, /run by its sharp-tongued landlady, the landlady\. The landlady keeps a cudgel under the bar; regulars call her the landlady\./);
    assert.doesNotMatch(f, GATE, 'no gated line while she is not here');
    assert.deepEqual(leaks(f), []);
});

test('canary tracker: a person item by her handle lands on her; a reply [ws_npc] tag by her handle is removed and ignored (5C B7)', async () => {
    const { c } = boot({ tracker: () => JSON.stringify({ place: null, people: [{ id: handle(), action: 'fact', text: 'a scar on her knuckle' }], wait: null }) });
    say(c, 'I look at the landlady.');
    const id = reply(c, 'She glares, and you see a scar on her knuckle.');
    await onReplyForFlags(id);
    assert.ok((c.chat[id].extra[NPC_KEY] ?? []).some(s => s.type === 'npc_fact' && s.id === 'hesk'), 'stored under the cast id');
    const { c: c2 } = boot();
    say(c2, 'I look at the landlady.');
    const t = reply(c2, `She glares. [ws_npc: fact | ${handle()} | a scar on her knuckle]`);
    await onReplyForFlags(t);
    assert.ok(!(c2.chat[t].extra[NPC_KEY] ?? []).some(s => s.type === 'npc_fact'), 'the reply tag never stamps');
    assert.doesNotMatch(c2.chat[t].mes, /ws_npc/);
});

// ---- Side calls (S3): every model call but the narrator's sees the same view; the story and player line are theirs.
const engineOnly = (call, ...theirs) => theirs.reduce((t, x) => t.split(x).join(''), `${call.sys}\n${call.prompt}`);

test('canary side calls: the tracker lists her as "the landlady [handle]"; after [name], by name', async () => {
    const { c, calls } = boot();
    say(c, 'I nod to the woman at the bar.');
    let id = reply(c, 'The landlady wipes a mug and says nothing.');
    await onReplyForFlags(id);
    let t = calls.find(x => isTrackerCall(x));
    assert.ok(t, 'the tracker ran');
    assert.match(t.prompt, new RegExp(`the landlady \\[${handle()}\\]`));
    assert.deepEqual(leaks(t.prompt), [], 'not her name, alias, or cast id; her memory and demeanor are masked');
    const m = say(c, `I [name] ${CANARY}`);
    await bracketIntent(m, parseBracket(m.mes));
    calls.length = 0;
    id = reply(c, 'She nods.');
    await onReplyForFlags(id);
    t = calls.find(x => isTrackerCall(x));
    assert.match(t.prompt, new RegExp(`${CANARY} \\[${handle()}\\]`));
});

test('canary side calls: first-meeting disposition and the appearance rebuild never see her name', async () => {
    let item = null;
    const { c, calls } = boot({ tracker: () => JSON.stringify({ place: null, people: item ? [item] : [], wait: null }) });
    const said = 'I wave at everyone in the room.';
    const user = say(c, said);
    await scene.prepareNpcs(user);
    const dispo = calls.find(x => /friendly/.test(x.prompt) && /indifferent/.test(x.prompt));
    assert.ok(dispo, 'the disposition question ran');
    assert.match(dispo.prompt, /the landlady/i);
    assert.deepEqual(leaks(engineOnly(dispo, said)), []);
    calls.length = 0;
    item = { id: handle(), action: 'appearance', intent: 'hair turned white', op: 'full', target: 'appearance', lasts: '1h' }; // the tracker, by her handle (5C B7: no reply tag)
    const id = reply(c, 'Her braids turn white.');
    await onReplyForFlags(id);
    const rebuild = calls.filter(x => /full-scope rewrite/.test(x.prompt) && !isTrackerCall(x));
    assert.ok(rebuild.length, 'the full-scope rewrite ran');
    for (const r of rebuild) assert.deepEqual(leaks(engineOnly(r)), [], r.prompt);
    assert.ok(rebuild.some(r => /the landlady/i.test(r.prompt)));
});

// ---- The guard (S4): the choke-point check on every injected block, and the .name scan hint.
const peopleNow = () => scene.peopleNow();
const blockLeaks = blocks => Object.entries(blocks).flatMap(([k, t]) => N.nameLeaks(t.replace(GATE, '').replace(ID_LINE, ''), peopleNow()).map(l => `${k}: ${l.name}`));

test('canary guard: no injected block names her before she is learned, in any of the narrator scenes', async () => {
    for (const card of [CANARY_CARD, ASLEEP_CARD]) {
        const { c, blocks } = boot({ card });
        const m = say(c, '[lore] The Drowned Rat');
        await bracketIntent(m, parseBracket(m.mes));
        await scene.applyFacts();
        assert.ok(Object.keys(blocks).length, 'blocks were injected');
        assert.deepEqual(blockLeaks(blocks), []);
        assert.equal(callNotes(c.chat.at(-1)).some(n => n.kind === 'name leak'), false);
    }
});

test('canary guard: a name left in the block after masking is logged as a name leak, and the turn goes on', async () => {
    const { c, blocks } = boot({ card: ASLEEP_CARD });
    const m = say(c, '[lore] The Drowned Rat');
    await bracketIntent(m, parseBracket(m.mes));
    // An author misusing the portal's own escape in lore: the only way past the mask.
    const { currentLocation } = await import('../../extension/doors.mjs');
    const entry = scene.loreChain(await currentLocation())[0], text = entry.text;
    entry.text += ' Ask for {{npc!:hesk}} at the bar.';
    try {
        await scene.applyFacts();
        const f = blocks[ext.FACTS_KEY ?? 'worldscrawl_facts'] ?? '';
        assert.match(f, new RegExp(`Ask for ${CANARY} at the bar`), 'the check never blocks the turn');
        const note = callNotes(c.chat.at(-1)).find(n => n.kind === 'name leak');
        assert.ok(note, 'noted in the model-call log');
        assert.match(note.reason, new RegExp(`"${CANARY}"`));
    } finally { entry.text = text; }
});

test('guard hint: prompt-building modules never read a person\'s .name without a name-ok reason', () => {
    const files = ['extension/npc.mjs', 'extension/scene.mjs', 'extension/brackets.mjs', 'extension/discovery.mjs', 'extension/tracker.mjs', 'extension/owners.mjs', 'extension/npcexpiry.mjs', 'extension/expiry.mjs', 'plugin/shared/npc.mjs'];
    const re = /\b(n|npc|p|who|now|live|person|row|s)\.name\b/;
    const bad = [];
    for (const f of files) fs.readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8').split('\n').forEach((l, i) => {
        if (/\/\/ name-ok: \S/.test(l)) return;
        const code = l.replace(/\/\/.*$/, '').replace(/^\s*\*.*$/, '').replace(/\/\*.*?\*\//g, '');
        if (re.test(code)) bad.push(`${f}:${i + 1}: ${l.trim().slice(0, 120)}`);
    });
    assert.deepEqual(bad, [], 'use shownName / labelOf for model text, or add // name-ok: <reason>');
});

// ---- Debug switches (S5): per chat, read when used; off is exactly the state before.
test('Reveal names: the narrator and the tracker see her real name, with no gated line; off masks her again', async () => {
    const { c, blocks, calls } = boot();
    say(c, 'I look around.');
    assert.match(await ext.revealPlaces('names'), /Reveal names is on/);
    assert.equal(c.chatMetadata.worldscrawl_reveal_names, true);
    let f = await facts(blocks);
    assert.match(f, new RegExp(`^${CANARY}:`, 'm'));
    assert.doesNotMatch(f, GATE);
    const id = reply(c, 'She wipes the bar.');
    await onReplyForFlags(id);
    assert.match(calls.find(x => isTrackerCall(x)).prompt, new RegExp(`${CANARY} \\[${handle()}\\]`));
    assert.equal(nameStamps(c.chat[id]).length, 0, 'nothing is stamped');
    assert.match(await ext.revealPlaces('names off'), /Reveal names is off/);
    assert.equal('worldscrawl_reveal_names' in c.chatMetadata, false);
    f = await facts(blocks);
    assert.match(f, /^The landlady:/m);
    assert.doesNotMatch(f, new RegExp(`\\[${handle()}\\]`), 'R5 N4: no handle in the facts block');
    assert.match(f, GATE);
});

test('Reveal names does not block a real learn: the stamp lands, and stays when the switch goes off', async () => {
    const { c } = boot({ tracker: () => JSON.stringify({ place: null, people: [{ id: N.handleOf('hesk'), action: 'name', name: CANARY }], wait: null }) });
    await ext.revealPlaces('names');
    say(c, 'Who are you?');
    const id = reply(c, `"Name's ${CANARY}," she says.`);
    await onReplyForFlags(id);
    assert.equal(nameStamps(c.chat[id]).length, 1);
    await ext.revealPlaces('names off');
    assert.equal(known(c), true);
});

test('Reveal map: /ws-reveal sets the switch (nothing stamped), every place counts as visited, off is the state before', async () => {
    const { c } = boot();
    const known0 = await ext.knownText(), n0 = c.chat.length;
    const t = await ext.revealPlaces('all');
    assert.match(t, /^WorldScrawl: Reveal map is on \(all: \d+ places count as visited\)/);
    assert.deepEqual(c.chatMetadata.worldscrawl_reveal_map, { what: 'all', here: TAVERN });
    assert.equal(c.chat.length, n0, 'no message');
    const been = s => s.split('. Seen')[0].split(',').length;
    const known1 = await ext.knownText();
    assert.ok(been(known1) > been(known0) + 5, known1);
    assert.equal(c.chat.some(m => m.extra?.worldscrawl_reveal), false);
    assert.match(await ext.revealPlaces('off'), /Reveal map is off/);
    assert.equal('worldscrawl_reveal_map' in c.chatMetadata, false);
    assert.equal(await ext.knownText(), known0, 'exactly as before');
    assert.match(await ext.revealPlaces('off'), /already off/);
    await assert.rejects(ext.revealPlaces('nowhere:at_all'), /nothing matches/);
    assert.equal('worldscrawl_reveal_map' in c.chatMetadata, false);
});

test('Reveal map by scope: the subregion you stand in only', async () => {
    const { c } = boot();
    const t = await ext.revealPlaces('subregion');
    const n = Number(t.match(/subregion: (\d+) place/)[1]);
    assert.ok(n > 1 && n < 20, t);
    assert.deepEqual(c.chatMetadata.worldscrawl_reveal_map, { what: 'subregion', here: TAVERN });
    await ext.revealPlaces('off');
});

// ---- LD-7 M1 feeds: [lore] <person> pulls their non-core facts (D6); says is fed at T2 only; the tracker line carries pronouns.
// A second person at the bar, so nobody is in focus until the player looks at someone (one person alone is the focus).
const TAM = person({ id: 'tam', name: 'Old Tam', gist: 'a red-nosed drunk', schedule: [{ place: TAVERN, activity: 'drinking', from: '00:00', to: '23:59', importance: 'high' }] });
const PAIR_CARD = { ...CANARY_CARD };
// D6 through the player's [lore] the landlady (LD-10: the bracket form now keeps a request that names a person), sent
// through the generation interceptor as SillyTavern calls it.
async function intercept(c) {
    let aborted = 0;
    const core = c.chat.filter(m => !m.is_system).map(m => ({ ...m }));
    await globalThis.worldscrawlInterceptor(core, 0, () => { aborted++; }, 'normal');
    return aborted;
}
test('D6: a lore request naming her feeds her non-core facts (masked); no lore request, or place lore, does not', async () => {
    const boot2 = () => boot({ card: PAIR_CARD, more: [TAM] });
    {
        const { c, blocks } = boot2();
        say(c, 'I look around.');
        assert.doesNotMatch(await facts(blocks), /bargeman/, 'no request: no topical facts');
    }
    {
        const { c, blocks } = boot2();
        const m = say(c, '[lore] the landlady');
        assert.equal(await intercept(c), 0, 'not refused: the narrator still replies');
        assert.ok((m.extra.worldscrawl_lore ?? []).some(r => r.place === 'the landlady' && !r.level && r.source === 'bracket'), JSON.stringify(m.extra));
        say(c, 'I look around.');
        const f = await facts(blocks);
        assert.match(f, /Also true: The landlady came to Riverton as a bargeman's daughter/);
        assert.equal(f.match(new RegExp(CANARY, 'g')).length, 2, 'only the gated line and Who knows what identity line name her');
        assert.deepEqual(leaks(f.replace(`If the landlady is introduced or called by name in spoken dialogue, their name is ${CANARY}.`, '').replace(ID_LINE, '')), [], 'her name and alias are masked in the fed fact');
    }
    {
        const { c, blocks } = boot2();
        const m = say(c, '[lore] The Drowned Rat');
        await bracketIntent(m, parseBracket(m.mes));
        assert.doesNotMatch(await facts(blocks), /bargeman/, 'place lore is unchanged: it does not pull a person\'s facts');
    }
});

const SAYS_CARD = { ...CANARY_CARD, personality: { ...CANARY_CARD.personality, says: '"Coin on the bar first."' } };
const bootSays = () => boot({ card: SAYS_CARD, more: [TAM] });
test('says is fed at T2 (engaged) only, never in the background line', async () => {
    {
        const { c, blocks } = bootSays();
        await scene.prepareNpcs(say(c, 'I look around.'));
        assert.doesNotMatch(await facts(blocks), /Coin on the bar first/);
    }
    {
        const { c, blocks } = bootSays();
        // Two people and no name said: the who call picks her (her handle), as the turn's own pass does.
        const asked = c.generateRaw;
        c.generateRaw = async args => (!isTrackerCall(args) && String(args?.prompt ?? '').includes(handle()) ? handle() : asked(args));
        const m = say(c, 'I look at the landlady.');
        await scene.prepareNpcs(m);
        assert.equal(Object.values(m.extra).find(v => v?.depth)?.id, 'hesk', 'in focus');
        const f = await facts(blocks);
        assert.match(f, /Coin on the bar first/);
        assert.match(f, /Speech: Low and quick\./, 'fed with the other T2 bits');
    }
});

test('the tracker line lists her pronouns after her handle', async () => {
    const { c, calls } = boot();
    say(c, 'I nod to the woman at the bar.');
    const id = reply(c, 'The landlady wipes a mug and says nothing.');
    await onReplyForFlags(id);
    const t = calls.find(x => isTrackerCall(x));
    assert.match(t.prompt, new RegExp(`the landlady \\[${handle()}\\][^\\n]*\\(she\\)\\. Looks:`));
});
