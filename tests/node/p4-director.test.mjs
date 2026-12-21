// Protagonist rework P4: Director mode (no controlled character) — proposal rev 4.2 §3, §5, §6.1, §6.4, §9 N7.
// Covers: narration.director, real names throughout, disguised headers, relations both ways, knowledgeBlock director wording,
// Director: labels in narrator & tracker, no first-meeting disposition, npc.who_director, Remember unknown attitude (N7),
// moves & [name] requiring who, {{party}} = named movers, directorPositionAt map centring, quoted-speech crediting,
// mid-chat hops to/from Director, and tierPreview with Director viewer.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as H from './ld20-harness.mjs';
import { isTrackerCall } from './helpers.mjs';

const { worldCasts } = await import('../../extension/clock.mjs');
const ctl = await import('../../extension/control.mjs');
const N = await import('../../extension/names.mjs');
const NPC = await import('../../extension/npc.mjs');
const mov = await import('../../extension/movement.mjs');
const brk = await import('../../extension/brackets.mjs');
const doors = await import('../../extension/doors.mjs');
const NPC_KEY = H.NPC_KEY;
const LOC_KEY = 'worldscrawl_location';
const MOVE_KEY = 'worldscrawl_move';

const MARA = ({ knowsHesk = 'unmet' } = {}) => ({
    ...H.rec(),
    id: 'mara', name: 'Mara Quill', aliases: [], file: 'mara.json', unknownAs: 'the thief',
    gist: 'a wiry thief with quick hands',
    appearance: { ...H.rec().appearance, gist: 'a wiry woman with cropped black hair' },
    looks: 'a wiry woman with cropped black hair', manner: 'watchful.', speech: 'clipped.',
    wants: 'to clear her brother\'s name',
    facts: ['grew up on the docks'], core: [],
    secrets: [{ id: 'ledger', text: 'stole the guild ledger', cover: 'just passing through' }],
    memory: [], historical: [],
    relations: { hesk: { attitude: 'wary', reason: 'an old debt', bond: '', knows: knowsHesk } },
});

const HESK = ({ disguised = true } = {}) => ({
    ...H.rec(),
    id: 'hesk', name: 'Hesk Varn', file: 'hesk.json', unknownAs: 'the bald smith',
    gist: 'the stern smith of Riverton',
    appearance: { ...H.rec().appearance, gist: 'a broad smith with copper braids', ...(disguised ? { disguise: 'a bulky shrouded figure' } : {}) },
    looks: 'a broad smith with copper braids', manner: 'blunt.', speech: 'gruff.',
    wants: 'to track down the missing silver',
    facts: ['forged the gate iron'], core: [],
    secrets: [{ id: 'debt', text: 'owes the guild forty crowns', cover: 'settled his debts long ago' }],
    memory: [], historical: [],
    relations: { mara: { attitude: 'friendly', reason: 'helped at the forge', bond: '', knows: 'named' } },
});

function directorInn({ disguised = true, knowsHesk = 'unmet', extra = [] } = {}) {
    const h = H.inn();
    const cast = worldCasts.get('riverton');
    cast.npcs = [HESK({ disguised }), MARA({ knowsHesk }), ...extra];
    // Keep only the greeting (message 0) with no control stamp = Director mode
    h.c.chat = [h.c.chat[0]];
    h.c.chat[0].is_user = false;
    h.c.chat[0].extra[NPC_KEY] = (h.c.chat[0].extra[NPC_KEY] ?? []).filter(s => s?.type !== 'ws_control');
    delete h.c.chat[0].extra[LOC_KEY];
    return h;
}

const user = (c, mes) => {
    const m = { is_user: true, mes, name: 'Knarfy', swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: 'u' + c.chat.length, worldscrawl_intent_checked: true } };
    c.chat.push(m);
    return m;
};
const reply = (c, mes) => {
    c.chat.push({ is_user: false, mes, swipe_id: 0, swipes: [mes], swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: 'r' + c.chat.length } });
    return c.chat.length - 1;
};
const block = h => Object.values(h.blocks).join('\n');

test('Director mode narrator block: narration.director, real names, disguised header, relations both ways, knowledge_director without Your character', async () => {
    const h = directorInn({ disguised: true });
    user(h.c, 'Mara and Hesk eye each other across the taproom.');
    await H.scene.applyFacts();
    const text = block(h);

    assert.match(text, /Director mode: the player controls no character\. Narrate the scene as a whole, from outside any one character\./);
    assert.doesNotMatch(text, /the player's character, whose words and actions the player decides/, 'no protagonist block in director mode');
    assert.match(text, /Hesk Varn \(disguised as a bulky shrouded figure\):/, 'disguised header uses real name + disguised as figure');
    assert.match(text, /Mara Quill:/, 'real name used even with unknownAs');
    assert.doesNotMatch(text, /Attitude toward /, 'no Attitude toward {pc} line in director mode');
    assert.doesNotMatch(text, /Knows .* by name\.|Met .* but doesn't know|Has not met .* before\./, 'no relLine toward {pc} in director mode');
    // Who knows what uses director wording, no Your character, no identity lines
    assert.match(text, /Who knows what:/);
    assert.match(text, /Use each person's real name in narration; characters themselves use only the names or labels they know\./);
    assert.doesNotMatch(text, /Your character/, 'no Your character in director knowledge block');
    assert.doesNotMatch(text, /is really Hesk Varn/, 'no identity lines in director mode');
    assert.match(text, /A bulky shrouded figure \(Hesk Varn\) is not recognised by: Mara Quill\./, 'per-character disguise note emitted');

    // Undisguised & engaged: relations feed in BOTH directions (Mara -> Hesk and Hesk -> Mara)
    const h2 = directorInn({ disguised: false });
    const uA = user(h2.c, '"Mara Quill, speak up!"');
    uA.extra.worldscrawl_focus = { id: 'mara', depth: 'focused' };
    await H.scene.applyFacts();
    const textA = block(h2);
    assert.match(textA, /Mara Quill:[^\n]*Relationships: Hesk Varn: wary \(an old debt\)/, 'Mara relation toward Hesk feeds');
    assert.match(textA, /Hesk Varn's name is not known to: Mara Quill\./, 'per-character unknown-name note emitted');
    reply(h2.c, 'Mara Quill glares back.');
    const uB = user(h2.c, '"Hesk Varn, answer her."');
    uB.extra.worldscrawl_focus = { id: 'hesk', depth: 'focused' };
    await H.scene.applyFacts();
    const textB = block(h2);
    assert.match(textB, /Hesk Varn:[^\n]*Relationships: Mara Quill: friendly \(helped at the forge\)/, 'Hesk relation toward Mara feeds');
});

test('Director mode moves: require naming who; named movers stamp LOC_KEY + npc_stay + MOVE_KEY.movers; {{party}} = movers; map centres on last move', async () => {
    const h = directorInn();
    // 1. Bare [move] out with no character named is refused
    const uBad = user(h.c, '[move] out');
    delete uBad.extra.worldscrawl_intent_checked;
    const rBad = await brk.bracketIntent(uBad, brk.parseBracket(uBad.mes));
    assert.equal(rBad.kind, 'bracket_failed');
    assert.match(rBad.note, /In director mode, name who is moving/);
    assert.equal(uBad.extra[MOVE_KEY], undefined, 'failed director move stamps nothing');

    // 2. Named mover: "Mara goes [move] out"
    const uOk = user(h.c, 'Mara goes [move] out');
    delete uOk.extra.worldscrawl_intent_checked;
    const rOk = await brk.bracketIntent(uOk, brk.parseBracket(uOk.mes));
    assert.equal(rOk.kind, 'move');
    assert.equal(rOk.loc.address, 'riverton:streets/square');
    assert.deepEqual(uOk.extra[MOVE_KEY].movers, ['mara']);
    assert.equal(uOk.extra[LOC_KEY].mara, 'riverton:streets/square');
    assert.ok((uOk.extra[NPC_KEY] ?? []).some(s => s.type === 'npc_stay' && s.id === 'mara' && s.place === 'riverton:streets/square'), 'mover gets npc_stay at destination');
    assert.equal(mov.partyText(), 'Mara Quill', '{{party}} is the named mover');
    assert.deepEqual(ctl.directorPositionAt(h.c.chat, h.c.chat.length - 1), { address: 'riverton:streets/square', index: h.c.chat.length - 1 });
    assert.equal((await doors.currentLocation()).address, 'riverton:streets/square', 'map/scene centres on the place of the last story move');

    // 3. moversInLine ignores place names and bracket contents, preserves mention order
    const found = mov.moversInLine('Hesk and Mara walk to Hesk\'s Forge [travel] square', [MARA(), HESK()], { places: ["Hesk's Forge"] });
    assert.deepEqual(found.map(p => p.id), ['hesk', 'mara']);
    const onlyPlace = mov.moversInLine('Someone walks into Hesk\'s Forge [move] north', [MARA(), HESK()], { places: ["Hesk's Forge"] });
    assert.deepEqual(onlyPlace, [], 'place name containing a character name does not count as a mover');
});

test('Director mode [name]: bare [name] Hesk rejected; "[name] Mara learns Hesk" and "[name] Mara | Hesk" credit Mara', async () => {
    const h = directorInn({ disguised: false });
    assert.deepEqual(H.scene.parseNameArg('Mara learns Hesk'), { who: 'Mara', target: 'Hesk' });
    assert.deepEqual(H.scene.parseNameArg('Mara knows Hesk'), { who: 'Mara', target: 'Hesk' });
    assert.deepEqual(H.scene.parseNameArg('Mara | Hesk'), { who: 'Mara', target: 'Hesk' });
    assert.deepEqual(H.scene.parseNameArg('Hesk'), { who: '', target: 'Hesk' });

    // Bare [name] Hesk rejected in director mode
    const uBad = user(h.c, '[name] Hesk');
    delete uBad.extra.worldscrawl_intent_checked;
    const rBad = await brk.bracketIntent(uBad, brk.parseBracket(uBad.mes));
    assert.equal(rBad.kind, 'bracket_failed');
    assert.match(rBad.note, /In director mode, say who learned the name/);

    // Named learner [name] Mara learns Hesk succeeds
    const uOk = user(h.c, '[name] Mara learns Hesk');
    delete uOk.extra.worldscrawl_intent_checked;
    const rOk = await brk.bracketIntent(uOk, brk.parseBracket(uOk.mes));
    assert.equal(rOk.kind, 'name', rOk.note);
    const stamps = (uOk.extra[NPC_KEY] ?? []).filter(s => s.type === 'npc_name');
    assert.equal(stamps.length, 1);
    assert.equal(stamps[0].id, 'hesk');
    assert.equal(stamps[0].who, 'mara');

    // Unknown learner rejected
    const uUnk = user(h.c, '[name] Nobody learns Hesk');
    delete uUnk.extra.worldscrawl_intent_checked;
    const rUnk = await brk.bracketIntent(uUnk, brk.parseBracket(uUnk.mes));
    assert.equal(rUnk.kind, 'bracket_failed');
    assert.match(rUnk.note, /No saved person is called "Nobody"/);
});

test('Director mode dialogue name learning: quoted speech credits present characters; unquoted director prose does not', async () => {
    const h = directorInn({ disguised: false, knowsHesk: 'unmet' });
    const cast = worldCasts.get('riverton').npcs;
    const hesk = cast.find(p => p.id === 'hesk');

    // judgeLearn with v: null (director) requires quoted speech for Mara
    const unquoted = N.judgeLearn({ person: hesk, learner: 'mara', v: null, people: cast, present: cast, heard: 'Hesk Varn', said: 'Hesk Varn pours an ale.', story: '' });
    assert.equal(unquoted.ok, false, 'unquoted director prose does not credit Mara');
    const quoted = N.judgeLearn({ person: hesk, learner: 'mara', v: null, people: cast, present: cast, heard: 'Hesk Varn', said: '"Hesk Varn, pour an ale!"', story: '' });
    assert.equal(quoted.ok, true, 'quoted director speech credits Mara');

    // Through real learnSaidNames handler (runs on assistant reply): unquoted prose stamps nothing; quoted speech stamps npc_name for Mara
    user(h.c, 'Hesk Varn wipes down the counter.');
    const r1 = reply(h.c, 'The mugs clink.');
    await H.scene.learnSaidNames(r1);
    assert.equal((h.c.chat[r1].extra[NPC_KEY] ?? []).filter(s => s.type === 'npc_name').length, 0);

    user(h.c, '"Hesk Varn, pour us two ales," calls the stranger.');
    const r2 = reply(h.c, 'Two mugs slide across the oak.');
    await H.scene.learnSaidNames(r2);
    const ns = (h.c.chat[r2].extra[NPC_KEY] ?? []).filter(s => s.type === 'npc_name');
    assert.equal(ns.length, 1);
    assert.equal(ns[0].id, 'hesk');
    assert.equal(ns[0].who, 'mara');
});

test('Director mode: no first-meeting disposition, npc.who_director, tracker Director: label, Remember leaves attitude unknown (N7)', async () => {
    const h = directorInn({ disguised: false });
    const u = user(h.c, '"Where is the key?" she asks.');
    await H.scene.prepareNpcs(u);
    assert.equal(h.calls.some(x => x.kind === 'pick: disposition' || /attitude toward/i.test(x.prompt)), false, 'no first-meeting disposition question in director mode');
    const whoCall = h.calls.find(x => /Who is the message about\?/.test(x.prompt));
    assert.ok(whoCall, 'npc.who_director is asked when focus is ambiguous');
    assert.doesNotMatch(whoCall.prompt, /addressing or looking at\?/);

    // Tracker in director mode
    const ri = reply(h.c, 'Hesk Varn sets down a heavy mug.');
    await H.discovery.runTracker(ri);
    const trk = h.calls.filter(x => isTrackerCall(x)).at(-1)?.prompt ?? '';
    assert.match(trk, /\nDirector: "Where is the key\?" she asks\.\nNarrator: /);
    assert.match(trk, /The player directs the scene; every character is listed\./);
    assert.doesNotMatch(trk, /\nYou: /);
    assert.match(trk, /Hesk Varn \[p[0-9a-z]+\]/, 'real name in tracker people lines');

    // Remember in director mode: uses npc.remember_system_director and leaves starting attitude unknown (no npc_disposition stamp)
    h.c.generateRaw = async ({ systemPrompt, prompt }) => {
        h.calls.push({ kind: 'remember', sys: systemPrompt, prompt });
        return JSON.stringify({
            name: 'Tamsin', unknownAs: 'the courier', pronouns: 'she', kind: 'human',
            identity: { role: 'courier', gist: 'a quick-footed messenger' },
            appearance: { gist: 'wiry with a satchel', features: { hair: 'brown' }, notes: 'Lean and sunburned.' },
            outfit: { note: 'leather boots and a cloak', dress_as: 'a courier', wearing: [] },
            personality: { manner: 'brisk', speech: 'fast', says: '', wants: 'to deliver her letter' },
            facts: ['rides between Riverton and the coast'], memory: [], unconfirmed: [],
        });
    };
    const remMsg = h.c.chat[ri];
    await H.scene.offerRemember(remMsg, 'Tamsin');
    await H.scene.keepRemember(ri);
    const remCall = h.calls.find(x => x.kind === 'remember');
    assert.ok(remCall, 'remember call ran');
    assert.doesNotMatch(remCall.sys, /toward .* the character the player controls/, 'director remember system prompt omits protagonist attitude');
    const created = (remMsg.extra[NPC_KEY] ?? []).find(s => s.type === 'npc_create');
    assert.ok(created, 'npc_create stamped');
    const dispos = (remMsg.extra[NPC_KEY] ?? []).filter(s => s.type === 'npc_disposition' && s.id === created.id);
    assert.equal(dispos.length, 0, 'N7: Remember in director mode leaves starting attitude unknown (no npc_disposition stamp)');
});

test('Mid-chat hops to and from Director mode + hopNoteNow + interceptor Director label', async () => {
    const h = directorInn({ disguised: false });
    const cast = worldCasts.get('riverton').npcs;
    const r0 = ctl.pickControl(h.c.chat, 'mara', cast);
    assert.equal(r0.ok, true, JSON.stringify(r0));
    user(h.c, 'Mara looks around.');
    reply(h.c, 'The room is warm.');

    // Hop to Director
    const q1 = ctl.queueHop(h.c.chat, ctl.DIRECTOR, cast, 'chat-dir');
    assert.equal(q1.ok, true);
    assert.equal(q1.pending, ctl.DIRECTOR);
    const uDir = user(h.c, 'Meanwhile, across the room...');
    const idxDir = h.c.chat.length - 1;
    const a1 = ctl.applyHop(h.c.chat, idxDir, ctl.DIRECTOR, cast, { oldPlace: 'riverton:drowned_rat/common_room' });
    assert.equal(a1.ok, true);
    assert.equal(a1.from, 'mara');
    assert.equal(a1.to, null);
    assert.equal(ctl.viewpointNow(h.c.chat), null);
    assert.deepEqual(ctl.hopAt(h.c.chat, idxDir), { from: 'mara', to: null });
    assert.equal(H.scene.hopNoteNow(h.c.chat), '', 'no hop_note when switching to Director (narration.director covers it)');
    assert.ok((uDir.extra[NPC_KEY] ?? []).some(s => s.type === 'npc_stay' && s.id === 'mara'), 'old protagonist held in place');

    // Interceptor labels user messages in director mode as "Director" on the narrator copy only
    const copy = structuredClone(h.c.chat);
    const aborts = [];
    await globalThis.worldscrawlInterceptor(copy, 0, v => aborts.push(v), 'normal');
    assert.equal(aborts.includes(true), false);
    assert.equal(copy[1].name, 'Knarfy', 'earlier protagonist turn keeps original name');
    assert.equal(copy[idxDir].name, 'Director', 'director turn labelled Director in narrator copy');
    assert.equal(h.c.chat[idxDir].name, 'Knarfy', 'saved chat message is not mutated');

    // Hop from Director -> Hesk
    reply(h.c, 'Hesk leans over the bar.');
    user(h.c, 'I check the ledger.');
    const idxHesk = h.c.chat.length - 1;
    const a2 = ctl.applyHop(h.c.chat, idxHesk, 'hesk', cast, { newPlace: 'riverton:drowned_rat/common_room' });
    assert.equal(a2.ok, true);
    assert.equal(a2.from, null);
    assert.equal(a2.to, 'hesk');
    assert.deepEqual(ctl.hopAt(h.c.chat, idxHesk), { from: null, to: 'hesk' });
    assert.match(H.scene.hopNoteNow(h.c.chat), /From here the story follows Hesk Varn \(switched from director mode\)/);
    ctl.clearPendingHop(null);
});

test('tierPreview with Director viewer shows real names, disguised header, no protagonist attitude/relLine, and no secretIdentity', async () => {
    const h = directorInn({ disguised: true });
    ctl.pickControl(h.c.chat, 'mara', worldCasts.get('riverton').npcs);
    const state = NPC.previewState(h.c.chat, worldCasts.get('riverton').npcs);
    const hesk = NPC.previewPerson(state, 'hesk', false);
    const prev = NPC.tierPreview(hesk, { people: [...state.values()], pc: 'Mara Quill', nameKnown: 'unknown', viewer: ctl.DIRECTOR });
    assert.equal(prev.viewer, ctl.DIRECTOR);
    assert.equal(prev.concealment.shownAs, 'Hesk Varn (disguised as a bulky shrouded figure)');
    assert.equal(prev.concealment.secretIdentity, null);
    assert.equal(prev.concealment.line, '');
    const engaged = prev.views.find(v => v.key === 'engaged');
    assert.match(engaged.present, /^Hesk Varn \(disguised as a bulky shrouded figure\):/);
    assert.doesNotMatch(engaged.present, /Attitude toward /);
    assert.doesNotMatch(engaged.present, /Knows .* by name\.|Met .* but doesn't know|Has not met .* before\./);
    const deep = prev.views.find(v => v.key === 'deep');
    assert.doesNotMatch(deep.focus, /Knows .* by name\.|Met .* but doesn't know|Has not met .* before\./);
    assert.match(deep.focus, /owes the guild forty crowns/, 'deep focus feeds secrets');
});

test('Director mode helpers: moversInLine edge cases, goAction refusal, listedPeople real names without disposition', async () => {
    const mov = await import('../../extension/movement.mjs');
    const people = [
        { id: 'hesk', name: 'Hesk Varn', aliases: ['the smith'], unknownAs: 'a bulky shrouded figure' },
        { id: 'mara', name: 'Mara Quill', aliases: ['Quickhand'], unknownAs: 'the thief' },
        { id: 'jon1', name: 'Jon Hale', aliases: [] },
        { id: 'jon2', name: 'Jon Reed', aliases: [] },
        { id: 'al', name: 'Al Stone', aliases: [] },
    ];
    // Full name + unique first name (>= 3 chars) in mention order
    assert.deepEqual(mov.moversInLine('[move] out — Mara and Hesk Varn head outside.', people, { places: ['Village Square'] }).map(p => p.id), ['mara', 'hesk']);
    // Bracket text & place names stripped before matching
    assert.deepEqual(mov.moversInLine('[move to Hesk]', people, { places: [] }), []);
    assert.deepEqual(mov.moversInLine('They head toward Hesk Hall.', people, { places: ['Hesk Hall'] }), []);
    // Alias match works; ambiguous first name ("Jon") and short first name (< 3 chars, "Al") do not match alone
    assert.deepEqual(mov.moversInLine('Quickhand slips out while Jon and Al wait.', people, { places: [] }).map(p => p.id), ['mara']);
    assert.deepEqual(mov.moversInLine('Jon Reed leaves.', people, { places: [] }).map(p => p.id), ['jon2']);

    // listedPeople in Director mode: real names, no protagonist disposition, nameKnown: true
    const h = directorInn({ disguised: true });
    user(h.c, 'Look around.');
    const listed = H.scene.listedPeople(h.c.chat, h.c.chat.length - 1, h.loc);
    const heskRow = listed.find(x => x.npcId === 'hesk');
    assert.ok(heskRow, 'hesk in listedPeople');
    assert.equal(heskRow.nameKnown, true, 'nameKnown true in Director mode');
    assert.equal(heskRow.disposition, '', 'no protagonist disposition in Director mode');
    assert.equal(heskRow.name, 'Hesk Varn', 'shown name uses real name in Director mode');

    // goAction refuses in Director mode (must name who moves)
    let warned = '';
    const prevToastr = globalThis.toastr;
    globalThis.toastr = { warning: m => { warned = String(m); }, info: () => {}, error: () => {} };
    try {
        const res = await mov.goAction({ direction: 'out' });
        assert.equal(res, '', 'goAction returns empty string in Director mode');
        assert.match(warned, /Director mode/i, 'goAction explains Director mode refusal');
    } finally {
        globalThis.toastr = prevToastr;
    }

    // control helpers
    assert.equal(ctl.noPickReason(h.c.chat, [HESK(), MARA()]), '', 'noPickReason is empty now that Director mode is live');
    assert.equal(ctl.canHop(h.c.chat), true, 'canHop is true once a user message exists, even in Director mode');
    const fresh = [{ is_user: false, mes: 'Welcome.', extra: {} }];
    assert.equal(ctl.canPick(fresh), true);
    assert.equal(ctl.canHop(fresh), false);
    const picked = ctl.pickControl(fresh, ctl.DIRECTOR, [HESK()]);
    assert.equal(picked.ok, true);
    assert.equal(ctl.viewpointNow(fresh), null);
    assert.equal(ctl.controlOn(fresh, 0)?.control, null);
});

// ---- P4 mutant hardening: targeted checks for Director-mode branches the first test pass left unexercised ----
const look = await import('../../extension/looking.mjs');
const doorsMod = await import('../../extension/doors.mjs');
const TAVERN_ADDR = 'riverton:drowned_rat/common_room';
const SQUARE_ADDR = 'riverton:streets/square';
const FLAG_KEY = 'worldscrawl_npc_flags';

function dirCast({ disguised = true } = {}) {
    const cast = worldCasts.get('riverton');
    const hesk = { ...HESK({ disguised }), relations: { mara: { attitude: 'friendly', reason: 'helped at the forge', bond: '', knows: 'named' } } };
    const mara = { ...MARA({ knowsHesk: 'unmet' }), relations: { hesk: { attitude: 'wary', reason: 'an old debt', bond: '', knows: 'unmet' } } };
    cast.npcs = [hesk, mara];
    return cast.npcs;
}
function hopTo(c, id) {
    const m = { is_user: true, mes: 'I sit.', swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_intent_checked: true } };
    c.chat.push(m);
    const r = ctl.applyHop(c.chat, c.chat.length - 1, id, worldCasts.get('riverton').npcs);
    if (!r.ok) throw new Error(r.error);
    return m;
}
function freshDirector(opts) {
    const h = H.inn();
    const cast = dirCast(opts);
    h.c.chat = [{ is_user: false, mes: 'Welcome.', swipe_id: 0, swipe_info: [{ extra: {} }], extra: {} }];
    return { h, cast };
}
const listed = async (chat, i) => H.scene.listedPeople(chat, i, await doorsMod.currentLocation());

test('P4 mutants C03/C04: directorPositionAt honours the message index and trims the stored destination', async () => {
    freshDirector();
    const chat = [
        { is_user: false, mes: 'Welcome.', extra: {} },
        { is_user: true, mes: 'Look.', extra: {} },
        { is_user: false, mes: 'Ok.', extra: {} },
        { is_user: true, mes: 'Mara goes out.', extra: { worldscrawl_move: { to: `  ${SQUARE_ADDR}  ` } } },
    ];
    assert.equal(ctl.directorPositionAt(chat, 1), null, 'before the move there is no story move yet');
    assert.equal(ctl.directorPositionAt(chat, 2), null, 'before the move there is no story move yet');
    assert.deepEqual(ctl.directorPositionAt(chat, 3), { address: SQUARE_ADDR, index: 3 }, 'destination is trimmed');
    assert.deepEqual(ctl.directorPositionAt(chat), { address: SQUARE_ADDR, index: 3 });
    assert.deepEqual(ctl.scenePositionOf(chat, 0), null);
});

test('P4 mutants C10-C13: greeting picks after the story starts, Director re-pick drops the old start place, re-picking Director cancels a pending hop, Director-to-Director hop refused', async () => {
    const cast = dirCast();
    // C10: a started Director story refuses a greeting pick
    const started = [{ is_user: false, mes: 'Welcome.', extra: {} }, { is_user: true, mes: 'Hi.', extra: {} }];
    const c10 = ctl.pickControl(started, 'mara', cast);
    assert.equal(c10.ok, false, 'pickControl refused once the story has started, even in Director mode');
    assert.match(c10.error, /mid-chat hop/);
    assert.equal(ctl.controlOn(started, 0), undefined, 'nothing stamped on the greeting');

    // C11: greeting pick Mara (start place keyed by Mara), then Director: Mara's start place is dropped
    const g = [{ is_user: false, mes: 'Welcome.', swipe_id: 0, swipe_info: [{ extra: { [LOC_KEY]: { mara: TAVERN_ADDR, hesk: SQUARE_ADDR } } }], extra: { [LOC_KEY]: { mara: TAVERN_ADDR, hesk: SQUARE_ADDR } } }];
    assert.equal(ctl.pickControl(g, 'mara', cast).ok, true);
    assert.equal(ctl.pickControl(g, ctl.DIRECTOR, cast).ok, true);
    assert.equal(ctl.viewpointNow(g), null);
    assert.deepEqual(g[0].extra[LOC_KEY], { hesk: SQUARE_ADDR }, 'switching the greeting pick to Director drops the old character start place');
    assert.deepEqual(g[0].swipe_info[0].extra[LOC_KEY], { hesk: SQUARE_ADDR }, 'same on the greeting swipe');
    const g2 = [{ is_user: false, mes: 'Welcome.', extra: { [LOC_KEY]: { mara: TAVERN_ADDR } } }];
    ctl.pickControl(g2, 'mara', cast);
    ctl.pickControl(g2, ctl.DIRECTOR, cast);
    assert.equal(g2[0].extra[LOC_KEY], undefined, 'a start stamp holding only the old character is removed');

    // C12: in Director mode, queue a hop to Mara, then pick Director again: the pending hop is cancelled
    ctl.clearPendingHop(null);
    const mid = [{ is_user: false, mes: 'Welcome.', extra: {} }, { is_user: true, mes: 'Hi.', extra: {} }];
    assert.equal(ctl.viewpointNow(mid), null);
    assert.equal(ctl.queueHop(mid, 'mara', cast, 'k12').pending, 'mara');
    const again = ctl.queueHop(mid, ctl.DIRECTOR, cast, 'k12');
    assert.equal(again.ok, true);
    assert.equal(again.cancelled, true, 'picking Director while already in Director mode cancels the pending hop');
    assert.equal(ctl.pendingHop('k12'), null);
    assert.equal(ctl.queueHop(mid, null, cast, 'k12').cancelled, true, 'null target is Director too');
    ctl.clearPendingHop(null);

    // C13: stamping a hop to Director on a user message that is already in Director mode is refused
    const u = { is_user: true, mes: 'x', extra: {} };
    mid.push(u);
    const c13 = ctl.applyHop(mid, mid.length - 1, null, cast);
    assert.equal(c13.ok, false);
    assert.equal(c13.error, 'Already in director mode.');
    assert.equal(u.extra[NPC_KEY], undefined, 'no ws_control stamped');
    const c13b = ctl.applyHop(mid, mid.length - 1, ctl.DIRECTOR, cast);
    assert.equal(c13b.ok, false);
    assert.equal(c13b.error, 'Already in director mode.');
});

test('P4 mutants L01-L03: typed director moves (incl. leaving a building from an inner room) need a named mover and stamp the movers', async () => {
    const { h } = freshDirector();
    h.c.generateRaw = async (a) => { h.calls.push({ prompt: String(a.prompt), sys: String(a.systemPrompt) }); return 'elsewhere'; };
    // Upstairs (only exit: down to the Common Room); "leaves the Drowned Rat" routes out through visited rooms
    const up = user(h.c, 'Mara goes [move] up');
    delete up.extra.worldscrawl_intent_checked;
    assert.equal((await brk.bracketIntent(up, brk.parseBracket(up.mes))).kind, 'move');
    assert.equal((await doorsMod.currentLocation()).address, 'riverton:drowned_rat/upstairs');
    reply(h.c, 'Upstairs is quiet.');

    const bad = user(h.c, 'Someone leaves the Drowned Rat.');
    delete bad.extra.worldscrawl_intent_checked;
    const rBad = await look.parseIntent(bad);
    assert.equal(rBad.kind, 'bracket_failed', 'L01: unnamed leaver refused');
    assert.match(rBad.note, /In director mode, name who is moving/);
    assert.equal(bad.extra[MOVE_KEY], undefined);
    assert.equal((await doorsMod.currentLocation()).address, 'riverton:drowned_rat/upstairs');

    const ok = user(h.c, 'Mara leaves the Drowned Rat.');
    delete ok.extra.worldscrawl_intent_checked;
    const rOk = await look.parseIntent(ok);
    assert.equal(rOk.kind, 'move', rOk.note);
    assert.equal(rOk.loc.address, SQUARE_ADDR);
    assert.deepEqual(ok.extra[MOVE_KEY].movers, ['mara'], 'L01 path records the mover');
    assert.equal(ok.extra[LOC_KEY].mara, SQUARE_ADDR);
    reply(h.c, 'The square is busy.');

    // L02/L03: plain typed move ("Mara leaves" back into... use typed exit "out")
    h.c.generateRaw = async () => 'in';
    const t0 = user(h.c, 'Mara goes in.');
    delete t0.extra.worldscrawl_intent_checked;
    assert.equal((await look.parseIntent(t0)).kind, 'move');
    reply(h.c, 'Back inside.');
    h.c.generateRaw = async () => 'out';
    const tBad = user(h.c, 'Someone goes out.');
    delete tBad.extra.worldscrawl_intent_checked;
    const rt = await look.parseIntent(tBad);
    assert.equal(rt.kind, 'bracket_failed', 'L02: typed move naming nobody refused');
    assert.match(rt.note, /In director mode, name who is moving/);
    assert.equal(tBad.extra[MOVE_KEY], undefined);

    const tOk = user(h.c, 'Mara goes out.');
    delete tOk.extra.worldscrawl_intent_checked;
    const rt2 = await look.parseIntent(tOk);
    assert.equal(rt2.kind, 'move', rt2.note);
    assert.deepEqual(tOk.extra[MOVE_KEY].movers, ['mara'], 'L03: typed move records the movers');
    assert.equal(tOk.extra[LOC_KEY].mara, SQUARE_ADDR);
    assert.ok((tOk.extra[NPC_KEY] ?? []).some(s => s.type === 'npc_stay' && s.id === 'mara' && s.place === SQUARE_ADDR));
});

test('P4 mutants M09-M11: {{party}} in Director mode = stamped movers, else movers named in the line, plus whoever follows a mover', async () => {
    const { h } = freshDirector();
    h.c.chat[0].extra[NPC_KEY] = [{ v: 2, type: 'npc_follow', id: 'hesk', who: 'mara', swipe: 0 }];
    const u = user(h.c, 'Mara goes [move] out');
    delete u.extra.worldscrawl_intent_checked;
    assert.equal((await brk.bracketIntent(u, brk.parseBracket(u.mes))).kind, 'move');
    assert.equal(mov.partyText(), 'Mara Quill and Hesk Varn', 'M11: a follower of the mover joins {{party}}');
    u.mes = 'They look around.';
    assert.equal(mov.partyText(), 'Mara Quill and Hesk Varn', 'M09: stamped movers are used even when the line no longer names them');
    u.mes = 'Mara goes out.';
    u.extra[MOVE_KEY] = { ...u.extra[MOVE_KEY], movers: undefined };
    delete u.extra[MOVE_KEY].movers;
    assert.equal(mov.partyText(), 'Mara Quill and Hesk Varn', 'M10: without stamped movers, the movers named in the line are used');
    u.mes = 'Nobody in particular.';
    assert.equal(mov.partyText(), 'You', 'no mover named: no party');
});

test('P4 mutant N04: the Director sees through disguises (hasSeenThrough), including stored [id|disguised] memory markers', async () => {
    const { h, cast } = freshDirector();
    const hesk = cast.find(p => p.id === 'hesk');
    for (const vw of [false, ctl.DIRECTOR, null]) {
        assert.equal(N.hasSeenThrough(hesk, vw, cast), true, `director viewer ${vw} sees through`);
        assert.equal(N.isFigureMasked(hesk, vw, cast), false);
        assert.equal(N.secretIdentity(hesk, vw, cast), null);
        assert.equal(N.renderDisguisedMemory('saw [hesk|disguised]', null, cast, { viewer: vw }), 'saw Hesk Varn');
    }
    assert.equal(N.hasSeenThrough(hesk, 'mara', cast), false, 'Mara has not seen through Hesk');
    void h;
});

test('P4 mutants S06/S14/S16/S18/S19: earlier Director turns read as Director after a later hop; explicit Director preview; flagged scene split at a Director move', async () => {
    // S06: quoted speech in a Director turn credits present characters even if the narrator never wrote the name,
    // also when the reply is processed after a later hop to Mara (who does not know Hesk).
    {
        const { h } = freshDirector({ disguised: false });
        user(h.c, '"Hesk Varn!" shouts someone.');
        const r1 = reply(h.c, 'A mug slides over.');
        reply(h.c, 'Quiet.');
        hopTo(h.c, 'mara');
        assert.equal(ctl.viewpointNow(h.c.chat), 'mara');
        await H.scene.learnSaidNames(r1);
        const ns = (h.c.chat[r1].extra[NPC_KEY] ?? []).filter(s => s.type === 'npc_name');
        assert.deepEqual(ns.map(s => [s.id, s.who]), [['hesk', 'mara']], 'Director-turn quoted speech credits Mara');
    }
    // S14: npcPreview with viewer Director while playing Mara is the Director view
    {
        const { h, cast } = freshDirector();
        ctl.pickControl(h.c.chat, 'mara', cast);
        const pv = await H.scene.npcPreview({ chatId: h.c.chatId, id: 'hesk', viewer: ctl.DIRECTOR });
        assert.equal(pv.ok, true, pv.error);
        assert.equal(pv.viewer, ctl.DIRECTOR);
        assert.equal(pv.concealment.shownAs, 'Hesk Varn (disguised as a bulky shrouded figure)');
        assert.equal(pv.concealment.secretIdentity, null);
        const pvFalse = await H.scene.npcPreview({ chatId: h.c.chatId, id: 'hesk', viewer: false });
        assert.equal(pvFalse.viewer, ctl.DIRECTOR, 'viewer false is Director too');
        const pvMara = await H.scene.npcPreview({ chatId: h.c.chatId, id: 'hesk' });
        assert.equal(pvMara.viewer, 'mara', 'default preview is the current viewpoint');
    }
    // S18/S19: listedPeople for an earlier Director message after a hop to Mara
    {
        const { h } = freshDirector();
        user(h.c, 'Look around.');
        reply(h.c, 'The room hums.');
        const before = await listed(h.c.chat, 1);
        assert.equal(before.find(x => x.npcId === 'hesk').nameKnown, true);
        hopTo(h.c, 'mara');
        reply(h.c, 'Seated.');
        const early = (await listed(h.c.chat, 1)).find(x => x.npcId === 'hesk');
        assert.equal(early.nameKnown, true, 'S18: Director-turn row keeps nameKnown true after a later hop');
        assert.equal(early.disposition, '', 'S19: Director-turn row carries no attitude after a later hop');
        assert.equal(early.name, 'Hesk Varn');
        const now = (await listed(h.c.chat, h.c.chat.length - 1)).find(x => x.npcId === 'hesk');
        assert.equal(now.nameKnown, false, 'Mara view: Hesk unknown');
        assert.equal(now.disposition, 'friendly', 'Mara view: Hesk attitude toward Mara');
    }
    // S16: in Director mode a move starts a new scene, so flags from before the move are not counted
    {
        const { h } = freshDirector();
        h.c.chat[0].extra[FLAG_KEY] = [{ swipe: 0, names: ['Tamsin'] }];
        h.c.chat[reply(h.c, 'The courier, Tamsin, waits.')].extra[FLAG_KEY] = [{ swipe: 0, names: ['Tamsin'] }];
        const u = user(h.c, 'Mara goes [move] out');
        delete u.extra.worldscrawl_intent_checked;
        assert.equal((await brk.bracketIntent(u, brk.parseBracket(u.mes))).kind, 'move');
        h.c.chat[reply(h.c, 'The square is busy.')].extra[FLAG_KEY] = [{ swipe: 0, names: ['Tamsin'] }];
        const fl = H.scene.flaggedInScene(h.c.chat, h.c.chat.length - 1);
        assert.deepEqual(fl.map(f => [f.key, f.count]), [['tamsin', 1]], 'only flags since the Director move count');
    }
});

test('P4 mutant C15: a hop into Director mode never writes the location stamp, even when a newPlace is passed', async () => {
    const { h } = freshDirector();
    const cast = worldCasts.get('riverton').npcs;
    // playing Hesk, then hop to Director with a newPlace given and an existing (non-canonical) location stamp on the message
    h.c.chat[0].extra[NPC_KEY] = [{ v: 2, type: 'ws_control', control: 'hesk', swipe: null }];
    assert.equal(ctl.viewpointNow(h.c.chat), 'hesk');
    const odd = { zz: SQUARE_ADDR, aa: TAVERN_ADDR, junk: 5 };
    const u = { is_user: true, mes: 'Meanwhile', swipe_id: 0, swipe_info: [{ extra: {} }], extra: { [LOC_KEY]: structuredClone(odd) } };
    h.c.chat.push(u);
    const r = ctl.applyHop(h.c.chat, h.c.chat.length - 1, ctl.DIRECTOR, cast, { oldPlace: TAVERN_ADDR, newPlace: SQUARE_ADDR });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.to, null);
    assert.deepEqual(u.extra[LOC_KEY], odd, 'Director hop leaves the message location stamp untouched');
    // no stamp at all: none is created
    reply(h.c, 'Quiet.');
    hopTo(h.c, 'hesk');
    reply(h.c, 'Back.');
    const u2 = { is_user: true, mes: 'Meanwhile', swipe_id: 0, swipe_info: [{ extra: {} }], extra: {} };
    h.c.chat.push(u2);
    assert.equal(ctl.applyHop(h.c.chat, h.c.chat.length - 1, null, cast, { oldPlace: TAVERN_ADDR, newPlace: SQUARE_ADDR }).ok, true);
    assert.equal(u2.extra[LOC_KEY], undefined, 'Director hop creates no location stamp');
});

test('P4 mutant P04: Director viewer given as __director__ keeps every present person, including one whose cast id is __director__', async () => {
    const { cast } = freshDirector();
    const odd = { ...H.rec(), id: '__director__', name: 'Odd One', unknownAs: 'the odd one', appearance: { ...H.rec().appearance, disguise: 'a cloaked one' } };
    const people = [...cast, odd];
    for (const vw of [false, ctl.DIRECTOR, null]) {
        const kb = NPC.knowledgeBlock({ present: people, viewer: vw, people });
        assert.match(kb, /cloaked one \(Odd One\)/, 'viewer ' + String(vw) + ': the __director__ cast member is listed in director mode');
    }
});

// ---- P4 R2 (Ast R1): hop-turn Director label, Director-mode scene positions, Director -> character hop before any move ----
const TRK = await import('../../extension/tracker.mjs');
const footerMod = await import('../../extension/footer.mjs');
const NPCMOD = await import('../../extension/npc.mjs');
const nameCopy = async (c, type = 'normal') => { const copy = structuredClone(c.chat); const aborts = []; await globalThis.worldscrawlInterceptor(copy, 0, v => aborts.push(v), type); return { names: copy.map(m => (m.is_user ? m.name : null)), aborts }; };

test('P4 R2: a hop turn is labelled by the viewpoint after the hop (Character -> Director is Director, Director -> Character keeps the persona name)', async () => {
    const { h, cast } = freshDirector({ disguised: false });
    const c = h.c, key = String(c.chatId);
    ctl.pickControl(c.chat, 'mara', cast);
    user(c, 'Mara looks around.');
    reply(c, 'The room is warm.');
    // Character -> Director: the interceptor stamps the pending hop, then labels the turn
    assert.equal(ctl.queueHop(c.chat, ctl.DIRECTOR, cast, key).ok, true);
    const d = user(c, 'Meanwhile, across the room...');
    const iD = c.chat.length - 1;
    const a = await nameCopy(c);
    assert.equal(a.aborts.includes(true), false);
    assert.equal(ctl.viewpointAt(c.chat, iD), null, 'hop to Director stamped on the turn');
    assert.equal(a.names[iD], 'Director', 'Character -> Director hop turn is sent as Director');
    assert.equal(a.names[1], 'Knarfy', 'earlier Mara turn keeps the persona name');
    assert.equal(d.name, 'Knarfy', 'saved chat message is not mutated');
    reply(c, 'Hesk leans over the bar.');
    // Director -> Character
    assert.equal(ctl.queueHop(c.chat, 'hesk', cast, key).ok, true);
    user(c, 'I check the ledger.');
    const iH = c.chat.length - 1;
    const b = await nameCopy(c);
    assert.equal(ctl.viewpointAt(c.chat, iH), 'hesk', 'hop to Hesk stamped on the turn');
    assert.equal(b.names[iH], 'Knarfy', 'Director -> Character hop turn keeps the persona name');
    assert.equal(b.names[iD], 'Director', 'the earlier Director turn stays Director');
    // quiet generations apply no hop and still label Director turns
    const q = await nameCopy(c, 'quiet');
    assert.deepEqual(q.names, b.names, 'quiet generation labels the same way');
    ctl.clearPendingHop(null);
});

async function directorMoveOut(c) {
    const m = user(c, 'Mara goes [move] out');
    delete m.extra.worldscrawl_intent_checked;
    const r = await brk.bracketIntent(m, brk.parseBracket(m.mes));
    assert.equal(r.kind, 'move', JSON.stringify(r));
    return m;
}

test('P4 R2: Director moves count as moves: movedThisTurn, placeDropReason, leftBehind, alongScopeOf, lore scenes, npc_along and npc_stay places', async () => {
    const { h } = freshDirector({ disguised: false });
    const c = h.c;
    dirCast({ disguised: false });
    worldCasts.get('riverton').npcs.find(n => n.id === 'hesk').schedule = [{ place: TAVERN_ADDR, activity: 'pouring ale' }];
    user(c, 'I look around.');
    const r0 = reply(c, 'Hesk is behind the bar.');
    const l0 = await doorsMod.currentLocation();
    assert.equal(l0.address, TAVERN_ADDR);
    NPCMOD.addLoreRequest(c.chat[r0], { place: 'The Drowned Rat', level: 'subregion', address: '', source: 'flag' });
    assert.deepEqual(H.scene.fedLore(l0).map(x => x.level), ['subregion'], 'lore asked in the common room is fed there');
    // first Director move, out of the starting room
    await directorMoveOut(c);
    const r1 = reply(c, 'Hesk Varn follows out into the square.');
    const l1 = await doorsMod.currentLocation();
    assert.equal(l1.address, SQUARE_ADDR);
    assert.equal(TRK.movedThisTurn(c.chat, r1), true, 'the first Director move counts as a move');
    assert.match(TRK.placeDropReason(c.chat, r1, { kind: 'discover', note: 'a square' }), /arrival by an exit/, 'discover place change on a Director move is dropped');
    assert.deepEqual(H.scene.leftBehind(c.chat, r1, l1).map(p => [p.npcId, p.fromAddress]), [['hesk', TAVERN_ADDR]], 'leftBehind lists who stayed in the common room');
    assert.deepEqual(H.scene.alongScopeOf(c.chat, r1), [2, { from: TAVERN_ADDR }], 'came_along scope is the room left');
    assert.deepEqual(H.scene.fedLore(l1), [], 'lore asked in the common room is not fed after the Director move');
    await H.discovery.applyTrackerResult(r1, { place: null, wait: null, people: [{ id: 'hesk', action: 'came_along' }] });
    const along = (c.chat[r1].extra[NPC_KEY] ?? []).filter(s => s.type === 'npc_along');
    assert.deepEqual(along.map(s => [s.id, s.place, s.from]), [['hesk', SQUARE_ADDR, TAVERN_ADDR]], 'npc_along holds Hesk where the Director scene is now');
    // second Director move, back in
    const m2 = user(c, 'Mara goes [move] in');
    delete m2.extra.worldscrawl_intent_checked;
    assert.equal((await brk.bracketIntent(m2, brk.parseBracket(m2.mes))).kind, 'move');
    const r2 = reply(c, 'Back inside.');
    assert.equal(TRK.movedThisTurn(c.chat, r2), true, 'a later Director move counts too');
    assert.deepEqual(H.scene.alongScopeOf(c.chat, r2), [4, { from: SQUARE_ADDR }]);
    await H.discovery.applyTrackerResult(r2, { place: null, wait: null, people: [{ id: 'mara', action: 'stay' }] });
    const stay = (c.chat[r2].extra[NPC_KEY] ?? []).filter(s => s.type === 'npc_stay' && s.id === 'mara' && s.source === 'tracker');
    assert.deepEqual(stay.map(s => s.place), [TAVERN_ADDR], 'npc_stay without a place is stamped at the Director scene');
    // a Director turn without a move is not a move
    user(c, 'Mara hums.');
    const r3 = reply(c, 'Quiet.');
    assert.equal(TRK.movedThisTurn(c.chat, r3), false);
});

test('P4 R2: hopping from Director mode to a character in the starting room before any story move stays pending; to another room sends "I look around"', async () => {
    const els = {};
    const sent = [];
    const mk = id => (els[id] = { id, value: '', addEventListener() {}, dispatchEvent() {}, click() {} });
    const ta = mk('send_textarea'), btn = mk('send_but');
    btn.click = () => { sent.push(ta.value); };
    const prevDoc = globalThis.document;
    globalThis.document = { getElementById: id => els[id] ?? null, querySelector: () => null, querySelectorAll: () => [] };
    try {
        const setup = () => {
            const { h, cast } = freshDirector({ disguised: false });
            cast.find(n => n.id === 'hesk').schedule = [{ place: SQUARE_ADDR, activity: 'waiting' }];
            cast.find(n => n.id === 'mara').schedule = [{ place: TAVERN_ADDR, activity: 'waiting' }];
            user(h.c, 'I look around.');
            reply(h.c, 'The room is warm.');
            ctl.clearPendingHop(null);
            sent.length = 0;
            return h.c;
        };
        let c = setup();
        assert.equal(ctl.scenePositionOf(c.chat, c.chat.length - 1), null, 'precondition: no story move yet in Director mode');
        const r1 = await footerMod.pickPlayAs('mara');
        assert.equal(r1.pending, 'mara');
        assert.deepEqual(sent, [], 'Mara is in the starting room: no "I look around", the hop stays pending');
        assert.equal(ctl.pendingHop(String(c.chatId)), 'mara');
        c = setup();
        const r2 = await footerMod.pickPlayAs('hesk');
        assert.equal(r2.pending, 'hesk');
        assert.deepEqual(sent, ['I look around'], 'Hesk is in the square: "I look around" is sent at once');
    } finally { globalThis.document = prevDoc; ctl.clearPendingHop(null); }
});

test('P4 R2: sceneAddressAt never looks ahead for a controlled character with no stamped place', async () => {
    const chat = [
        { is_user: false, mes: 'Welcome.', extra: { [NPC_KEY]: [{ v: 2, type: 'ws_control', control: 'mara', swipe: null }] } },
        { is_user: true, mes: 'I go out.', extra: { [MOVE_KEY]: { from: TAVERN_ADDR, to: SQUARE_ADDR }, [LOC_KEY]: { mara: SQUARE_ADDR } } },
        { is_user: false, mes: 'The square.', extra: {} },
    ];
    assert.equal(ctl.scenePositionOf(chat, 0), null, 'precondition: Mara has no stamped place on the greeting');
    assert.equal(ctl.sceneAddressAt(chat, 0), '', 'a controlled character with no place stays unknown (no look-ahead to the next move)');
    const dir = structuredClone(chat);
    dir[0].extra[NPC_KEY] = [];
    assert.equal(ctl.sceneAddressAt(dir, 0), TAVERN_ADDR, 'in Director mode before the first move it is where that move started');
});
