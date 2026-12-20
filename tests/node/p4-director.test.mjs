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
