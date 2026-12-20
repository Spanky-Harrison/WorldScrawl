// Protagonist rework P3a (rev 4.2): per-character disguises & concealment, npc_unmask + sees, per-character in-view,
// Who knows what block (narration.knowledge) with identity lines, symmetric V disguise, 8-line soft cap & drop logging,
// labels everywhere (maskText/nameLeaks covering unknownAs on disguised people), relations toward disguised people (§4.5),
// and Cast chat-edit sees toggles (never exported).
import './ststub.mjs';
import './useprompts.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { clientDir, RIVERTON, TAVERN, SQUARE, tmpPath, copytree, write } from './helpers.mjs';
import { person } from './fixtures/hesk.v2.mjs';
import * as ext from '../../extension/index.js';
import * as NPC from '../../extension/npc.mjs';
import * as N from '../../extension/names.mjs';
import * as scene from '../../extension/scene.mjs';
import { readTrackerAnswer } from '../../extension/tracker.mjs';
import { applyTrackerResult } from '../../extension/discovery.mjs';
import { rememberWorlds, loadCalendar } from '../../extension/clock.mjs';
import { setSelf, formFromPlay, chatStamps, chatStampLines, recordFromForm } from '../../plugin/ui/castdata.mjs';

await loadCalendar();

const msg = (is_user, mes, extra = {}) => ({ is_user, mes, swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: 'm' + Math.random().toString(36).slice(2, 7), ...extra } });
const reply = (c, mes, extra = {}) => { c.chat.push(msg(false, mes, extra)); return c.chat.length - 1; };
const user = (c, mes, extra = {}) => { c.chat.push(msg(true, mes, { worldscrawl_intent_checked: true, ...extra })); return c.chat.length - 1; };

async function withCast({ heskDisguise = '', maraDisguise = '', brynPlace = TAVERN, viewer = 'mara' } = {}, fn) {
    const d = tmpPath();
    copytree(path.dirname(RIVERTON), d);
    const hesk = person({
        id: 'hesk', name: 'Hesk', pronouns: 'she', role: 'landlady of the Drowned Rat',
        unknownAs: 'the bald smith', aliases: ['Red Hesk', 'Redfang'],
        appearance: { gist: 'big woman, copper braids', ...(heskDisguise ? { disguise: heskDisguise } : {}) },
        relations: {},
        schedule: [{ place: TAVERN, activity: 'pouring drinks', from: '00:00', to: '23:59' }],
    });
    const mara = person({
        id: 'mara', name: 'Mara', pronouns: 'she', role: 'courier', unknownAs: 'the courier', playable: true,
        appearance: { gist: 'wiry woman in travel boots', ...(maraDisguise ? { disguise: maraDisguise } : {}) },
        relations: { hesk: { attitude: 'friendly', reason: 'old friends', knows: 'named' } },
        schedule: [{ place: TAVERN, activity: 'nursing cider', from: '00:00', to: '23:59' }],
    });
    const bryn = person({
        id: 'bryn', name: 'Bryn', pronouns: 'he', role: 'watchman', unknownAs: 'the watchman', playable: true,
        appearance: { gist: 'tall man with a lantern' },
        relations: { hesk: { attitude: 'unfriendly', reason: 'unpaid fine', knows: 'named' } },
        schedule: [{ place: brynPlace, activity: 'on duty', from: '00:00', to: '23:59' }],
    });
    for (const p of [hesk, mara, bryn]) write(path.join(d, 'riverton', 'cast', p.id + '.json'), JSON.stringify(p));
    const sv = clientDir(d);

    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url, opt = {}) => {
        const u = String(url).replace(/^\/api\/plugins\/worldscrawl/, '');
        const r = opt.method === 'POST' ? sv.post(u, opt.body ? JSON.parse(opt.body) : {}) : sv.get(u);
        return { ok: r.status_code < 400, status: r.status_code, headers: { get: k => r.headers.get(k) }, json: async () => r.json() };
    };
    rememberWorlds(sv.get('/worlds').json());
    const c = SillyTavern.getContext();
    const blocks = {};
    c.chatId = 'p3a-' + Math.random().toString(36).slice(2, 7);
    c.getCurrentChatId = () => c.chatId;
    c.name1 = viewer === 'bryn' ? 'Bryn' : 'Mara';
    c.chatMetadata = { worldscrawl_enabled: true };
    c.saveChat = async () => {};
    c.saveSettingsDebounced = () => {};
    c.updateMessageBlock = () => {};
    c.setExtensionPrompt = (k, t) => { blocks[k] = t; };
    c.generateRaw = async () => '{"place":null,"people":[],"wait":null}';
    ext.settings().flagNpcs = true;
    c.chat = [
        msg(false, 'Welcome.', {
            worldscrawl_world: { id: 'riverton', name: 'Riverton' },
            worldscrawl_location: { [viewer]: TAVERN },
            worldscrawl_time: { day: 1, elapsed: 10 * 3600 },
            [NPC.NPC_KEY]: [{ v: 2, type: 'ws_control', control: viewer, swipe: null }],
        }),
    ];
    await scene.refreshLivePlaces();
    try {
        return await fn({ c, blocks });
    } finally {
        globalThis.fetch = origFetch;
    }
}

test('npc_unmask + sees: tracker unmask with "here" lifts disguise for everyone present; single handle lifts for only that person', async () => {
    await withCast({ heskDisguise: 'a grey pilgrim' }, async ({ c }) => {
        const i = reply(c, 'The grey pilgrim lowers her hood for Bryn alone.');
        const people = scene.peopleNow();
        const hesk = people.find(p => p.id === 'hesk');
        assert.equal(N.isFigureMasked(hesk, 'mara', people), true);
        assert.equal(N.isFigureMasked(hesk, 'bryn', people), true);

        // 1. Single-handle unmask: only Bryn sees through Hesk's disguise
        const parsedOne = readTrackerAnswer(JSON.stringify({ place: null, people: [{ id: N.handleOf('hesk'), action: 'unmask', who: N.handleOf('bryn') }], wait: null }));
        assert.equal(parsedOne.people[0].action, 'unmask');
        await applyTrackerResult(i, parsedOne);
        const afterOne = scene.peopleNow();
        const hesk1 = afterOne.find(p => p.id === 'hesk');
        assert.equal(N.hasSeenThrough(hesk1, 'bryn', afterOne), true);
        assert.equal(N.hasSeenThrough(hesk1, 'mara', afterOne), false);
        assert.equal(N.isFigureMasked(hesk1, 'bryn', afterOne), false);
        assert.equal(N.isFigureMasked(hesk1, 'mara', afterOne), true);
        assert.equal(N.shownName(hesk1, 'bryn', afterOne), 'Hesk, disguised');
        assert.equal(N.shownName(hesk1, 'mara', afterOne), 'a grey pilgrim');

        // 2. "here" unmask: lifts for Mara (V) too, skips redundant Bryn stamp, never stamps Hesk on herself
        const i2 = reply(c, 'The grey pilgrim pulls off the cloak entirely.');
        const parsedHere = readTrackerAnswer(JSON.stringify({ place: null, people: [{ id: N.handleOf('hesk'), action: 'unmask', who: 'here' }], wait: null }));
        await applyTrackerResult(i2, parsedHere);
        const afterHere = scene.peopleNow();
        const hesk2 = afterHere.find(p => p.id === 'hesk');
        assert.equal(N.hasSeenThrough(hesk2, 'mara', afterHere), true);
        assert.equal(N.isFigureMasked(hesk2, 'mara', afterHere), false);
        assert.equal(N.shownName(hesk2, 'mara', afterHere), 'Hesk, disguised');
        assert.equal(N.hasSeenThrough(hesk2, 'hesk', afterHere), true, 'a person always sees through their own disguise');

        // 3. Undo via npc_unmask value: false
        (c.chat[i2].extra[NPC.NPC_KEY] ??= []).push({ swipe: 0, type: 'npc_unmask', v: 2, id: 'hesk', who: 'mara', value: false, source: 'edit' });
        const afterUndo = scene.peopleNow();
        assert.equal(N.isFigureMasked(afterUndo.find(p => p.id === 'hesk'), 'mara', afterUndo), true);
    });
});

test('stampSummary formats npc_unmask for both true and false', () => {
    const names = id => ({ hesk: 'Hesk', mara: 'Mara' }[id] || id);
    assert.equal(NPC.stampSummary({ type: 'npc_unmask', id: 'hesk', who: 'mara' }, 'Hesk', { personName: names }), "Mara saw through Hesk's disguise");
    assert.equal(NPC.stampSummary({ type: 'npc_unmask', id: 'hesk', who: 'mara', value: false }, 'Hesk', { personName: names }), "Mara no longer sees through Hesk's disguise");
});

test('sees lifts figure label even when name is unknown (falls back to unknownAs, disguised)', async () => {
    await withCast({ heskDisguise: 'a grey pilgrim' }, async ({ c }) => {
        const i = reply(c, 'Her hood slips.');
        (c.chat[i].extra[NPC.NPC_KEY] ??= []).push(
            { swipe: 0, type: 'npc_rel', v: 2, id: 'mara', who: 'hesk', state: 'met' },
            { swipe: 0, type: 'npc_unmask', v: 2, id: 'hesk', who: 'mara', source: 'tracker' },
        );
        const people = scene.peopleNow();
        const hesk = people.find(p => p.id === 'hesk');
        assert.equal(N.isFigureMasked(hesk, 'mara', people), false);
        assert.equal(N.maskedAs(hesk, 'mara', people), 'the bald smith');
        assert.equal(N.shownName(hesk, 'mara', people), 'the bald smith, disguised');
    });
});

test('per-character witnessed (inView): Mara in the room witnesses veil, Bryn in another room does not, including after a hop to Bryn', async () => {
    await withCast({ brynPlace: SQUARE, viewer: 'mara' }, async ({ c }) => {
        const i = reply(c, 'Hesk pulls on a black full veil robe and blindfold.');
        // Apply full-concealment outfit change through real tracker handler
        for (const item of ['black full veil robe', 'blindfold']) {
            const parsed = readTrackerAnswer(JSON.stringify({ place: null, people: [{ id: N.handleOf('hesk'), action: 'outfit', op: 'add', item }], wait: null }));
            await applyTrackerResult(i, parsed);
            const s = (c.chat[i].extra[NPC.NPC_KEY] ?? []).find(x => x.type === 'npc_appearance' && x.candidate && !x.committed);
            assert.ok(s, 'review proposal created for ' + item);
            const res = scene.decideNpc(c.chat, s.identity, s.decisionRev, 'approve', { token: s.candidate.token, elapsed: scene.npcClock(c.chat, i).elapsed });
            assert.equal(res.ok, true, JSON.stringify(res));
        }
        const people = scene.peopleNow();
        const hesk = people.find(p => p.id === 'hesk');
        assert.equal(N.isFigureMasked(hesk, 'mara', people), false, 'Mara was in TAVERN and witnessed the veil');
        assert.equal(N.isFigureMasked(hesk, 'bryn', people), true, 'Bryn was in SQUARE and did not witness the veil');

        // Hop to Bryn and place Bryn in TAVERN: Bryn still did not witness the veil!
        user(c, 'I enter the inn.', {
            worldscrawl_location: { bryn: TAVERN },
            [NPC.NPC_KEY]: [{ v: 2, type: 'ws_control', control: 'bryn', swipe: null }],
        });
        const afterHop = scene.peopleNow();
        const heskAfter = afterHop.find(p => p.id === 'hesk');
        assert.equal(N.isFigureMasked(heskAfter, 'bryn', afterHop), true, 'after hopping to Bryn, Hesk is still figure-masked to Bryn');
        assert.equal(N.isFigureMasked(heskAfter, 'mara', afterHop), false, 'Mara still remembers witnessing the veil');
    });
});

test('maskText and nameLeaks (§4.4): a figure-masked person masks and flags real name, aliases, AND unknownAs', async () => {
    await withCast({ heskDisguise: 'a grey pilgrim' }, async ({ c }) => {
        const people = scene.peopleNow();
        const masked = N.maskText('Hesk spoke to Red Hesk and the bald smith.', people, { viewer: 'mara' });
        assert.equal(masked, 'A grey pilgrim spoke to a grey pilgrim and a grey pilgrim.');
        assert.deepEqual(N.nameLeaks('The bald smith waited.', people, { viewer: 'mara' }), [{ id: 'hesk', name: 'the bald smith' }]);
        assert.deepEqual(N.nameLeaks('Redfang waited.', people, { viewer: 'mara' }), [{ id: 'hesk', name: 'Redfang' }]);
        assert.deepEqual(N.nameLeaks('A grey pilgrim waited.', people, { viewer: 'mara' }), []);

        // Once Mara sees through the disguise (while still not knowing Hesk's name), unknownAs is no longer a leak
        const i = reply(c, 'Mask off.');
        (c.chat[i].extra[NPC.NPC_KEY] ??= []).push(
            { swipe: 0, type: 'npc_rel', v: 2, id: 'mara', who: 'hesk', state: 'met' },
            { swipe: 0, type: 'npc_unmask', v: 2, id: 'hesk', who: 'mara', source: 'tracker' },
        );
        const people2 = scene.peopleNow();
        assert.deepEqual(N.nameLeaks('The bald smith waited.', people2, { viewer: 'mara' }), []);
        assert.deepEqual(N.nameLeaks('Hesk waited.', people2, { viewer: 'mara' }), [{ id: 'hesk', name: 'Hesk' }]);
    });
});

test('knowledgeBlock & applyFacts: identity lines, symmetric V disguise, bystander notes, and zero false name-leak warnings', async () => {
    await withCast({ heskDisguise: 'a grey pilgrim', maraDisguise: 'a hooded traveler' }, async ({ c, blocks }) => {
        const i = reply(c, 'Bryn spots a tell on the pilgrim.');
        (c.chat[i].extra[NPC.NPC_KEY] ??= []).push({ swipe: 0, type: 'npc_unmask', v: 2, id: 'hesk', who: 'bryn', source: 'tracker' });
        user(c, 'I glance across the room.');
        const warns = [];
        const origWarn = console.warn;
        console.warn = (...a) => warns.push(a.join(' '));
        try { await scene.applyFacts(); } finally { console.warn = origWarn; }
        const facts = Object.values(blocks).join('\n');

        assert.ok(facts.indexOf('Who knows what:') > facts.indexOf("Mara (the player's character"), 'Who knows what follows protagonist block');
        assert.match(facts, /- A grey pilgrim is really Hesk, landlady of the Drowned Rat\. Not recognised by: Your character\. Recognised by: The watchman\./);
        assert.match(facts, /- Your character is really Mara to the narrator only\. A hooded traveler is not recognised by: The watchman, A grey pilgrim\./);
        assert.match(facts, /- The watchman is really Bryn, watchman\. Name unknown to: Your character/);
        assert.deepEqual(warns.filter(w => /name leak/.test(w)), []);
    });
});

test('knowledgeBlock: when V sees through a disguise that bystanders do not, and when V knows a name bystanders do not', async () => {
    await withCast({ heskDisguise: 'a grey pilgrim' }, async ({ c }) => {
        const i = reply(c, 'Mara recognises Hesk.');
        (c.chat[i].extra[NPC.NPC_KEY] ??= []).push(
            { swipe: 0, type: 'npc_unmask', v: 2, id: 'hesk', who: 'mara', source: 'tracker' },
            { swipe: 0, type: 'npc_name', v: 2, id: 'bryn', who: 'mara', source: 'bracket' },
            { swipe: 0, type: 'npc_rel', v: 2, id: 'hesk', who: 'bryn', state: 'met' },
        );
        const people = scene.peopleNow();
        const mara = people.find(p => p.id === 'mara');
        const hesk = people.find(p => p.id === 'hesk');
        const bryn = people.find(p => p.id === 'bryn');
        const kb = NPC.knowledgeBlock({ present: [hesk, bryn], protagonist: mara, viewer: 'mara', people });
        assert.match(kb, /- Your character \(Mara\) is not known by name to: Bryn\./);
        assert.match(kb, /- A grey pilgrim \(Hesk, disguised\) is not recognised by: Bryn\./);
        assert.match(kb, /- Bryn's name is not known to: Hesk, disguised\./);
    });
});

test('knowledgeBlock soft cap (Ast R1 #10): caps at 8 lines, drops background before engaged, never drops identity/V/disguise, calls onDrop', () => {
    const v = { id: 'v', name: 'Mara', unknownAs: 'the courier', relations: {} };
    const npcs = Array.from({ length: 10 }, (_, idx) => {
        const id = 'n' + idx;
        v.relations[id] = { knows: { state: 'named', at: 0, by: 'cast' } };
        return { id, name: 'Npc' + idx, unknownAs: 'stranger ' + idx, relations: { v: { knows: { state: 'named', at: 0, by: 'cast' } } } };
    });
    const tiers = Object.fromEntries(npcs.map((p, idx) => [p.id, { tier: idx < 3 ? 'engaged' : 'present' }]));
    const dropped = [];
    const kb = NPC.knowledgeBlock({ present: npcs, protagonist: v, viewer: 'v', people: [v, ...npcs], tiers, onDrop: l => dropped.push(l) });
    const bulletLines = kb.split('\n').filter(l => l.startsWith('- '));
    assert.equal(bulletLines.length, NPC.KNOWLEDGE_CAP, 'capped at 8 lines');
    assert.equal(dropped.length, 2, '2 lowest-tier background lines dropped');
    assert.ok(dropped.every(d => /Npc[89]/.test(d)), 'dropped background lines from the end: ' + dropped.join(' | '));
});

test('relations toward a disguised person (§4.5): excluded from T2 until unmasked, tagged "(doesn\'t recognise them here)" at deep focus or named, and protagonistEntry matches', async () => {
    await withCast({ heskDisguise: 'a grey pilgrim' }, async ({ c }) => {
        const people = scene.peopleNow();
        const mara = people.find(p => p.id === 'mara');
        const hesk = people.find(p => p.id === 'hesk');
        const bryn = people.find(p => p.id === 'bryn');

        const t1 = NPC.npcTiers([hesk, bryn], { id: 'bryn', depth: 'focused' }, { said: '', chat: c.chat, index: c.chat.length - 1, people, viewer: 'mara' });
        assert.deepEqual(t1.bryn.relations.present, [], 'disguised Hesk excluded from Bryn T2 present relations');
        const deep = NPC.npcSlices([hesk, bryn], { id: 'bryn', depth: 'deep' }, { tiers: t1, people, viewer: 'mara' }).npc_focus;
        assert.match(deep, /a grey pilgrim: unfriendly \(unpaid fine\) \(doesn't recognise them here\)/);

        const protBefore = NPC.protagonistEntry(mara, { present: [hesk, bryn], people });
        assert.doesNotMatch(protBefore, /old friends/);

        const i = reply(c, 'Mask drops.');
        (c.chat[i].extra[NPC.NPC_KEY] ??= []).push(
            { swipe: 0, type: 'npc_unmask', v: 2, id: 'hesk', who: 'bryn', source: 'tracker' },
            { swipe: 0, type: 'npc_unmask', v: 2, id: 'hesk', who: 'mara', source: 'tracker' },
        );
        const people2 = scene.peopleNow();
        const mara2 = people2.find(p => p.id === 'mara');
        const hesk2 = people2.find(p => p.id === 'hesk');
        const bryn2 = people2.find(p => p.id === 'bryn');
        const t2 = NPC.npcTiers([hesk2, bryn2], { id: 'bryn', depth: 'focused' }, { said: '', chat: c.chat, index: c.chat.length - 1, people: people2, viewer: 'mara' });
        assert.deepEqual(t2.bryn.relations.present, ['hesk'], 'once unmasked, Hesk returns to Bryn T2 present relations');
        const engaged = NPC.npcSlices([hesk2, bryn2], { id: 'bryn', depth: 'focused' }, { tiers: t2, people: people2, viewer: 'mara' }).npcs_present;
        assert.match(engaged, /Hesk, disguised: unfriendly \(unpaid fine\)/);
        assert.doesNotMatch(engaged, /doesn't recognise them here/);
        const protAfter = NPC.protagonistEntry(mara2, { present: [hesk2, bryn2], people: people2 });
        assert.match(protAfter, /Hesk, disguised: friendly \(old friends\)/);
    });
});

test('Cast chat-edit sees toggle (castdata + npcChatEdit): emits npc_unmask stamps, applies both directions, and never exports to cast file', async () => {
    await withCast({ heskDisguise: 'a grey pilgrim' }, async ({ c }) => {
        setSelf('mara');
        try {
            const people = scene.peopleNow();
            const hesk = people.find(p => p.id === 'hesk');
            const mara = people.find(p => p.id === 'mara');
            const seed = formFromPlay(hesk, { selfPlay: mara });
            assert.equal(seed.selfSees, false);
            assert.equal(seed.seesSelf, false);

            const edited = structuredClone(seed);
            edited.selfSees = true;
            edited.seesSelf = true;
            edited.relations.push({ who: 'bryn', attitude: '', reason: '', bond: '', knows: '', sees: true });

            const { stamps, cannot } = chatStamps(seed, edited, { nameOf: id => ({ hesk: 'Hesk', mara: 'Mara', bryn: 'Bryn' }[id] || id) });
            assert.deepEqual(cannot, []);
            assert.equal(stamps.filter(s => s.type === 'npc_unmask').length, 3);
            const lines = chatStampLines(stamps, id => ({ hesk: 'Hesk', mara: 'Mara', bryn: 'Bryn' }[id] || id));
            assert.ok(lines.some(l => /you see through Hesk's disguise/.test(l)));
            assert.ok(lines.some(l => /Hesk sees through your disguise/.test(l)));
            assert.ok(lines.some(l => /Hesk sees through Bryn's disguise/.test(l)));

            // Never exported to cast file
            const exported = recordFromForm(edited);
            assert.equal(exported.relations?.bryn?.sees, undefined, 'sees is play-time only and never exported');

            // Apply through real npcChatEdit handler
            const res = await scene.npcChatEdit({ chatId: c.chatId, id: 'hesk', msg: c.chat.length - 1, swipe: c.chat.at(-1).swipe_id ?? 0, stamps });
            assert.equal(res.ok, true);
            const after = scene.peopleNow();
            assert.equal(N.hasSeenThrough(after.find(p => p.id === 'hesk'), 'mara', after), true);
            assert.equal(N.hasSeenThrough(after.find(p => p.id === 'mara'), 'hesk', after), true);
            assert.equal(N.hasSeenThrough(after.find(p => p.id === 'bryn'), 'hesk', after), true);
        } finally {
            setSelf('');
        }
    });
});

// ---- P3a mutant follow-ups (survivors of the first unit-mutant run), all through real handlers / exported engine entry points.

test('P3a mutants: secretIdentity is null for a viewer who saw through the disguise; figure-masked unknownAs is masked case-insensitively', async () => {
    await withCast({ heskDisguise: 'a grey pilgrim' }, async ({ c }) => {
        const i = reply(c, 'Bryn recognises the pilgrim.');
        const p0 = scene.peopleNow();
        assert.equal(N.maskText('The Bald Smith waits. THE BALD SMITH nods.', p0, { viewer: 'mara' }), 'A grey pilgrim waits. A grey pilgrim nods.', 'unknownAs in any letter case is masked behind the figure label');
        (c.chat[i].extra[NPC.NPC_KEY] ??= []).push({ swipe: 0, type: 'npc_unmask', v: 2, id: 'hesk', who: 'bryn', source: 'tracker' });
        const p1 = scene.peopleNow();
        const hesk = p1.find(p => p.id === 'hesk');
        assert.equal(N.secretIdentity(hesk, 'bryn', p1), null, 'Bryn saw through it: no secret identity for Bryn');
        assert.deepEqual(N.secretIdentity(hesk, 'mara', p1), { as: 'a grey pilgrim', who: 'Hesk', real: true }, 'Mara has not: still secret for Mara');
    });
});

test('P3a mutants: an uncarded viewer reads sees from the target seenBy; a self npc_unmask (who === id) is ignored', async () => {
    await withCast({ heskDisguise: 'a grey pilgrim', viewer: 'ghost' }, async ({ c }) => {
        const i = reply(c, 'The pilgrim nods.');
        (c.chat[i].extra[NPC.NPC_KEY] ??= []).push({ swipe: 0, type: 'npc_unmask', v: 2, id: 'hesk', who: 'ghost', source: 'tracker' });
        const people = scene.peopleNow();
        const hesk = people.find(p => p.id === 'hesk');
        assert.equal(people.some(p => p.id === 'ghost'), false, 'ghost is not a carded person');
        assert.equal(hesk.seenBy?.ghost?.value, true);
        assert.equal(N.hasSeenThrough(hesk, 'ghost', people), true, 'uncarded viewer ghost saw through Hesk');
        assert.equal(N.isFigureMasked(hesk, 'ghost', people), false);
    });
    await withCast({ heskDisguise: 'a grey pilgrim' }, async ({ c }) => {
        const i = reply(c, 'x');
        (c.chat[i].extra[NPC.NPC_KEY] ??= []).push({ swipe: 0, type: 'npc_unmask', v: 2, id: 'hesk', who: 'hesk', source: 'edit' });
        const people = scene.peopleNow();
        const hesk = people.find(p => p.id === 'hesk');
        assert.equal(hesk.relations?.hesk?.sees, undefined, 'no self sees row is folded');
        setSelf('mara');
        try {
            assert.equal(formFromPlay(hesk, { selfPlay: people.find(p => p.id === 'mara') }).relations.some(r => r.who === 'hesk'), false, 'no self relation row in the Cast chat editor');
        } finally { setSelf(''); }
    });
});

test('P3a mutants: a non-protagonist viewer in the same room witnesses full concealment begin (inView for that viewer)', async () => {
    await withCast({ viewer: 'mara' }, async ({ c }) => {
        const i = reply(c, 'Hesk pulls on a black full veil robe and blindfold.');
        for (const item of ['black full veil robe', 'blindfold']) {
            const parsed = readTrackerAnswer(JSON.stringify({ place: null, people: [{ id: N.handleOf('hesk'), action: 'outfit', op: 'add', item }], wait: null }));
            await applyTrackerResult(i, parsed);
            const s = (c.chat[i].extra[NPC.NPC_KEY] ?? []).find(x => x.type === 'npc_appearance' && x.candidate && !x.committed);
            assert.ok(s, 'review proposal created for ' + item);
            assert.equal(scene.decideNpc(c.chat, s.identity, s.decisionRev, 'approve', { token: s.candidate.token, elapsed: scene.npcClock(c.chat, i).elapsed }).ok, true);
        }
        const people = scene.peopleNow();
        const hesk = people.find(p => p.id === 'hesk');
        assert.equal(N.isFigureMasked(hesk, 'mara', people), false, 'Mara (V) witnessed it');
        assert.equal(N.isFigureMasked(hesk, 'bryn', people), false, 'Bryn, in the same room as Hesk while Mara is V, witnessed it too');
        assert.equal(N.shownName(hesk, 'bryn', people), 'Hesk, shrouded');
    });
});

test('P3a mutants: identity line of an unknownAs-masked person lists who present knows the name', async () => {
    await withCast({}, async ({ c }) => {
        reply(c, 'x');
        const people = scene.peopleNow();
        const [mara, hesk, bryn] = ['mara', 'hesk', 'bryn'].map(id => people.find(p => p.id === id));
        assert.equal(N.knows(bryn, 'mara', people).known, false);
        assert.equal(N.knows(bryn, 'hesk', people).known, true);
        const kb = NPC.knowledgeBlock({ present: [hesk, bryn], protagonist: mara, viewer: 'mara', people });
        assert.match(kb, /- The watchman is really Bryn, watchman\. Name unknown to: Your character\. Name known to: Hesk\./);
    });
});

test('P3a mutants: soft cap never drops identity lines, and drops background lines before engaged ones', () => {
    const v = { id: 'v', name: 'Mara', unknownAs: 'the courier', relations: {} };
    const dis = Array.from({ length: 10 }, (_, k) => ({ id: 'd' + k, name: 'Dis' + k, unknownAs: 'stranger ' + k, appearance: { disguise: 'a hooded figure ' + k }, relations: {} }));
    const dropped = [];
    const kb = NPC.knowledgeBlock({ present: dis, protagonist: v, viewer: 'v', people: [v, ...dis], onDrop: l => dropped.push(l) });
    assert.equal(kb.split('\n').filter(l => l.startsWith('- ')).length, 11, 'over the cap: nothing droppable, so every never-drop line stays');
    assert.equal(dropped.length, 0);

    const v2 = { id: 'v', name: 'Mara', relations: {} };
    const eng = Array.from({ length: 3 }, (_, k) => ({ id: 'e' + k, name: 'Eng' + k, unknownAs: 'guard ' + k, relations: {} }));
    const bg = Array.from({ length: 8 }, (_, k) => ({ id: 'b' + k, name: 'Bg' + k, unknownAs: 'patron ' + k, relations: {} }));
    for (const p of eng) for (const q of [...eng, ...bg]) if (q !== p) p.relations[q.id] = { knows: { state: 'named', at: 0, by: 'cast' } };
    for (const p of [...eng, ...bg]) { p.relations.v = { knows: { state: 'named', at: 0, by: 'cast' } }; v2.relations[p.id] = { knows: { state: 'named', at: 0, by: 'cast' } }; }
    const all = [...eng, ...bg];
    const tiers = Object.fromEntries(all.map(p => [p.id, { tier: p.id[0] === 'e' ? 'engaged' : 'present' }]));
    const d2 = [];
    const kb2 = NPC.knowledgeBlock({ present: all, protagonist: v2, viewer: 'v', people: [v2, ...all], tiers, onDrop: l => d2.push(l) });
    for (const e of eng) assert.match(kb2, new RegExp(`- ${e.name}'s name is not known to:`), e.name + ' (engaged) line kept');
    assert.equal(d2.length, 3);
    assert.ok(d2.every(d => /Bg\d/.test(d)), 'only background lines dropped: ' + d2.join(' | '));
});

test('P3a mutants: tracker unmask "here" again on a later reply adds no duplicate npc_unmask for those who already see through', async () => {
    await withCast({ heskDisguise: 'a grey pilgrim' }, async ({ c }) => {
        const i = reply(c, 'a');
        const one = () => readTrackerAnswer(JSON.stringify({ place: null, people: [{ id: N.handleOf('hesk'), action: 'unmask', who: N.handleOf('bryn') }], wait: null }));
        await applyTrackerResult(i, one());
        const i2 = reply(c, 'b');
        await applyTrackerResult(i2, one());
        const st = c.chat.flatMap(m => (m.extra[NPC.NPC_KEY] ?? [])).filter(s => s.type === 'npc_unmask');
        assert.equal(st.length, 1, 'the repeated unmask for Bryn is not stamped again');
    });
});

test('P3a mutants: Cast chat-edit form reads persisted seesSelf/selfSees, and saving a change stamps each direction', async () => {
    await withCast({ heskDisguise: 'a grey pilgrim' }, async ({ c }) => {
        const i = reply(c, 'x');
        (c.chat[i].extra[NPC.NPC_KEY] ??= []).push(
            { swipe: 0, type: 'npc_unmask', v: 2, id: 'mara', who: 'hesk', source: 'edit' },
            { swipe: 0, type: 'npc_unmask', v: 2, id: 'hesk', who: 'mara', source: 'edit' },
        );
        const people = scene.peopleNow();
        const hesk = people.find(p => p.id === 'hesk');
        const mara = people.find(p => p.id === 'mara');
        setSelf('mara');
        try {
            const seed = formFromPlay(hesk, { selfPlay: mara });
            assert.equal(seed.seesSelf, true, 'Hesk sees through Mara (seesSelf read from Hesk relations[SELF].sees)');
            assert.equal(seed.selfSees, true, 'Mara sees through Hesk (selfSees read from Mara relations[hesk].sees)');
            const off = structuredClone(seed);
            off.seesSelf = false;
            const s1 = chatStamps(seed, off, {}).stamps.filter(s => s.type === 'npc_unmask');
            assert.deepEqual(s1.map(s => [s.id, s.who, s.value]), [['mara', 'hesk', false]], 'clearing seesSelf stamps Hesk no longer sees through Mara');
            const off2 = structuredClone(seed);
            off2.selfSees = false;
            const s2 = chatStamps(seed, off2, {}).stamps.filter(s => s.type === 'npc_unmask');
            assert.deepEqual(s2.map(s => [s.id, s.who, s.value]), [['hesk', 'mara', false]], 'clearing selfSees stamps Mara no longer sees through Hesk');
        } finally { setSelf(''); }
    });
});

// ---- Ast P3a R1 fixes.

test('Ast P3a R1 #1: disguised V in a mixed room: who does not see through V, and who sees through V but does not know V\'s name, are both listed', async () => {
    await withCast({ maraDisguise: 'a hooded traveler' }, async ({ c }) => {
        const i = reply(c, 'The hooded traveler lets Bryn see her face.');
        (c.chat[i].extra[NPC.NPC_KEY] ??= []).push({ swipe: 0, type: 'npc_unmask', v: 2, id: 'mara', who: 'bryn', source: 'tracker' });
        const people = scene.peopleNow();
        const mara = people.find(p => p.id === 'mara');
        const hesk = people.find(p => p.id === 'hesk');
        const bryn = people.find(p => p.id === 'bryn');
        assert.equal(N.isFigureMasked(mara, 'hesk', people), true, 'Hesk does not see through Mara');
        assert.equal(N.isFigureMasked(mara, 'bryn', people), false, 'Bryn sees through Mara');
        assert.equal(N.knows(mara, 'bryn', people).known, false, 'Bryn does not know Mara by name');
        const kb = NPC.knowledgeBlock({ present: [hesk, bryn], protagonist: mara, viewer: 'mara', people });
        assert.match(kb, /- Your character is really Mara to the narrator only\. A hooded traveler is not recognised by: Hesk\./);
        assert.match(kb, /- Your character \(Mara\) is not known by name to: The watchman\./, 'Bryn sees through the disguise but does not know the name: ' + kb);

        // Once Bryn knows Mara's name, the unknown-name note goes away and the disguise note stays.
        const i2 = reply(c, 'Bryn learns her name.');
        (c.chat[i2].extra[NPC.NPC_KEY] ??= []).push({ swipe: 0, type: 'npc_rel', v: 2, id: 'bryn', who: 'mara', state: 'named' });
        const p2 = scene.peopleNow();
        assert.equal(N.knows(p2.find(p => p.id === 'mara'), 'bryn', p2).known, true);
        const kb2 = NPC.knowledgeBlock({ present: [p2.find(p => p.id === 'hesk'), p2.find(p => p.id === 'bryn')], protagonist: p2.find(p => p.id === 'mara'), viewer: 'mara', people: p2 });
        assert.match(kb2, /A hooded traveler is not recognised by: Hesk\./);
        assert.doesNotMatch(kb2, /not known by name to/);
    });
});

test('Ast P3a R1 #1: disguised V that nobody present sees through lists only the disguise note (no unknown-name note for those who do not see through)', async () => {
    await withCast({ maraDisguise: 'a hooded traveler' }, async ({ c }) => {
        const people = scene.peopleNow();
        const kb = NPC.knowledgeBlock({ present: [people.find(p => p.id === 'hesk'), people.find(p => p.id === 'bryn')], protagonist: people.find(p => p.id === 'mara'), viewer: 'mara', people });
        assert.match(kb, /A hooded traveler is not recognised by: /);
        assert.doesNotMatch(kb, /not known by name to/, kb);
    });
});

test('Ast P3a R1 #2: an engaged NPC who does not see through disguised V gets "(doesn\'t recognise them here)" on its attitude and knows-V lines; one who sees through does not', async () => {
    await withCast({ maraDisguise: 'a hooded traveler' }, async ({ c }) => {
        const i = reply(c, 'Bryn eyes the hooded traveler.');
        (c.chat[i].extra[NPC.NPC_KEY] ??= []).push(
            { swipe: 0, type: 'npc_disposition', v: 2, id: 'bryn', who: 'mara', value: 'unfriendly', reason: 'owes the watch coin' },
            { swipe: 0, type: 'npc_disposition', v: 2, id: 'hesk', who: 'mara', value: 'friendly', reason: 'a regular' },
        );
        const slice = (focus) => {
            const people = scene.peopleNow();
            const present = [people.find(p => p.id === 'hesk'), people.find(p => p.id === 'bryn')];
            const tiers = NPC.npcTiers(present, focus, { said: '', chat: c.chat, index: c.chat.length - 1, people, viewer: 'mara' });
            return NPC.npcSlices(present, focus, { tiers, pc: 'Mara', people, viewer: 'mara' });
        };
        const lineOf = (text, label) => text.split('\n').find(l => l.startsWith(label + ':')) ?? '';

        let out = slice({ id: 'bryn', depth: 'focused' });
        let bryn = lineOf(out.npcs_present, 'The watchman');
        assert.match(bryn, /Attitude toward Mara: unfriendly \(owes the watch coin\)\. \(doesn't recognise them here\)/, bryn);
        assert.match(bryn, /(Knows Mara by name|Met Mara but doesn't know Mara by name|Has not met Mara before)\. \(doesn't recognise them here\)/, bryn);
        assert.match(out.npc_focus, /(Knows Mara by name|Met Mara but doesn't know Mara by name|Has not met Mara before)\. \(doesn't recognise them here\)/, 'focus slice: ' + out.npc_focus);

        // Hesk sees through Mara's disguise: Hesk's lines stay untagged while Bryn's are still tagged.
        const i2 = reply(c, 'Hesk knows the hood.');
        (c.chat[i2].extra[NPC.NPC_KEY] ??= []).push({ swipe: 0, type: 'npc_unmask', v: 2, id: 'mara', who: 'hesk', source: 'tracker' });
        out = slice({ id: 'hesk', depth: 'focused' });
        const hesk = lineOf(out.npcs_present, 'Hesk');
        assert.match(hesk, /Attitude toward Mara: friendly \(a regular\)\./, hesk);
        assert.doesNotMatch(hesk, /doesn't recognise them here/, hesk);
        assert.doesNotMatch(out.npc_focus, /doesn't recognise them here/, out.npc_focus);
        out = slice({ id: 'bryn', depth: 'focused' });
        bryn = lineOf(out.npcs_present, 'The watchman');
        assert.match(bryn, /\(doesn't recognise them here\)/, bryn);

        // Bryn sees through too: no tag anywhere.
        const i3 = reply(c, 'Bryn knows the hood.');
        (c.chat[i3].extra[NPC.NPC_KEY] ??= []).push({ swipe: 0, type: 'npc_unmask', v: 2, id: 'mara', who: 'bryn', source: 'tracker' });
        out = slice({ id: 'bryn', depth: 'focused' });
        assert.match(out.npcs_present, /Attitude toward Mara: /);
        assert.doesNotMatch(out.npcs_present + out.npc_focus, /doesn't recognise them here/);
    });
});

test('Ast P3a R1 #2: with V not disguised, engaged attitude and knows-V lines carry no unrecognised tag', async () => {
    await withCast({}, async ({ c }) => {
        const i = reply(c, 'Bryn eyes Mara.');
        (c.chat[i].extra[NPC.NPC_KEY] ??= []).push({ swipe: 0, type: 'npc_disposition', v: 2, id: 'bryn', who: 'mara', value: 'unfriendly', reason: 'owes the watch coin' });
        const people = scene.peopleNow();
        const present = [people.find(p => p.id === 'hesk'), people.find(p => p.id === 'bryn')];
        const focus = { id: 'bryn', depth: 'focused' };
        const tiers = NPC.npcTiers(present, focus, { said: '', chat: c.chat, index: c.chat.length - 1, people, viewer: 'mara' });
        const out = NPC.npcSlices(present, focus, { tiers, pc: 'Mara', people, viewer: 'mara' });
        assert.match(out.npcs_present, /Attitude toward Mara: unfriendly \(owes the watch coin\)\./);
        assert.doesNotMatch(out.npcs_present + out.npc_focus, /doesn't recognise them here/);
    });
});

test('Ast P3a R1 nit: Cast chat-edit unmask stamp text says "your disguise" when the disguised person is the player character', async () => {
    await withCast({ maraDisguise: 'a hooded traveler', heskDisguise: 'a grey pilgrim' }, async ({ c }) => {
        setSelf('mara');
        try {
            const people = scene.peopleNow();
            const hesk = people.find(p => p.id === 'hesk');
            const mara = people.find(p => p.id === 'mara');
            const seed = formFromPlay(hesk, { selfPlay: mara });
            const edited = structuredClone(seed);
            edited.seesSelf = true;
            const nameOf = id => ({ hesk: 'Hesk', mara: 'Mara', bryn: 'Bryn' }[id] || id);
            const { stamps } = chatStamps(seed, edited, { nameOf });
            assert.deepEqual(stamps.filter(s => s.type === 'npc_unmask').map(s => [s.id, s.who, s.value]), [['mara', 'hesk', true]]);
            assert.deepEqual(chatStampLines(stamps, nameOf), ['Hesk sees through your disguise']);

            // Saved through the real handler, then cleared: "no longer sees through your disguise".
            const res = await scene.npcChatEdit({ chatId: c.chatId, id: 'hesk', msg: c.chat.length - 1, swipe: c.chat.at(-1).swipe_id ?? 0, stamps });
            assert.equal(res.ok, true);
            const after = scene.peopleNow();
            const seed2 = formFromPlay(after.find(p => p.id === 'hesk'), { selfPlay: after.find(p => p.id === 'mara') });
            assert.equal(seed2.seesSelf, true);
            const off = structuredClone(seed2);
            off.seesSelf = false;
            const s2 = chatStamps(seed2, off, { nameOf }).stamps;
            assert.deepEqual(chatStampLines(s2, nameOf), ['Hesk no longer sees through your disguise']);

            // The other direction keeps the NPC's possessive, and NPC-to-NPC wording is unchanged.
            const other = structuredClone(seed);
            other.selfSees = true;
            assert.deepEqual(chatStampLines(chatStamps(seed, other, { nameOf }).stamps, nameOf), ["you see through Hesk's disguise"]);
            assert.deepEqual(chatStampLines([{ type: 'npc_unmask', id: 'hesk', who: 'bryn', value: true }], nameOf), ["Bryn sees through Hesk's disguise"]);
            assert.deepEqual(chatStampLines([{ type: 'npc_unmask', id: 'mara', who: 'bryn', value: false }], nameOf), ['Bryn no longer sees through your disguise']);
        } finally { setSelf(''); }
    });
});
