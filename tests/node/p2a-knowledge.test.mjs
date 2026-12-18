import './ststub.mjs';
import './useprompts.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { makeDoc } from './fakedom.mjs';
import { clientDir, RIVERTON, TAVERN, SQUARE, tmpPath, copytree, write } from './helpers.mjs';
import { person } from './fixtures/hesk.v2.mjs';
import * as ext from '../../extension/index.js';
import * as NPC from '../../extension/npc.mjs';
import * as N from '../../extension/names.mjs';
import * as scene from '../../extension/scene.mjs';
import { narratedView } from '../../extension/expiry.mjs';
import { onReplyForFlags } from '../../extension/discovery.mjs';
import { readRecordFields, exportRecord, REL_STATES } from '../../plugin/shared/npc.mjs';
import { rememberWorlds } from '../../extension/clock.mjs';
import { setSelf, formFromRecord, formProblems, formWarnings, formFromPlay, chatStamps, playSummary, whyRows } from '../../plugin/ui/castdata.mjs';
import { castPanel } from '../../plugin/ui/castpanel.mjs';

const msg = (is_user, mes, extra = {}) => ({ is_user, mes, swipe_id: 0, swipe_info: [{ extra: {} }], extra: { ...extra } });
const stampMsg = (stamps, extra = {}) => msg(false, 'x', { [NPC.NPC_KEY]: stamps.map(s => ({ swipe: 0, v: 2, ...s })), ...extra });

// ---- 1. Starting knowledge precedence (Ast R2 #3) & export (§5.6)
test('P2a starting knowledge: all 5 precedence levels (Ast R2 #3)', () => {
    const mara = person({
        id: 'mara', name: 'Mara', unknownAs: 'a young woman',
        relations: {
            hesk: { attitude: 'warm', reason: 'works for her' }, // own row present, no explicit knows -> implied named
            brask: { attitude: 'indifferent', knows: 'met' },    // own explicit knows -> met (beats reverse)
            tom: { attitude: 'unfriendly', knows: 'unmet' },     // own explicit unmet -> unmet (beats reverse named)
        },
    });
    const hesk = person({
        id: 'hesk', name: 'Hesk', unknownAs: 'the landlady',
        relations: {
            mara: { attitude: 'friendly', knows: 'unmet' },      // reverse explicit unmet; Mara's own row still wins for Mara->Hesk
            brask: { attitude: 'friendly' },                     // Hesk->Brask own row -> named; Brask has no row -> reverse implies named
        },
    });
    const brask = person({
        id: 'brask', name: 'Brask', unknownAs: 'a smith',
        relations: {
            mara: { attitude: 'friendly', knows: 'named' },      // reverse of mara->brask, beaten by mara's explicit met
        },
    });
    const tom = person({
        id: 'tom', name: 'Tom', unknownAs: 'an old farmer',
        relations: {
            mara: { attitude: 'friendly', knows: 'named' },      // reverse of mara->tom, beaten by mara's explicit unmet
            bryn: { attitude: 'indifferent', knows: 'met' },     // Bryn has no row -> Bryn->Tom gets reverse explicit met
        },
    });
    const bryn = person({ id: 'bryn', name: 'Bryn', unknownAs: 'a carter' });

    const cast = [mara, hesk, brask, tom, bryn].map(r => ({ ...r, ok: true }));
    const chat = [msg(false, 'Start', { [NPC.NPC_KEY]: [{ v: 2, type: 'ws_control', control: 'mara', swipe: null }] })];
    const state = NPC.framesOf(chat, 0, cast).at(-1);
    const people = [...state.values()];

    // Level 1: own explicit knows wins over reverse
    assert.equal(state.get('mara').relations.brask.knows.state, 'met');
    assert.equal(state.get('mara').relations.tom.knows.state, 'unmet');
    assert.equal(state.get('hesk').relations.mara.knows.state, 'unmet');
    // Level 2: own row without explicit knows implies named, even when reverse sets knows: 'unmet' (Ast R2 #3 Mara/Hesk)
    assert.equal(state.get('mara').relations.hesk.knows.state, 'named');
    assert.equal(N.knows(state.get('hesk'), 'mara', people).known, true);
    assert.equal(N.knows(state.get('mara'), 'hesk', people).known, false);
    // Level 3: no own row -> reverse explicit knows
    assert.equal(state.get('bryn').relations.tom.knows.state, 'met');
    assert.equal(N.knows(state.get('tom'), 'bryn', people).known, false);
    // Level 4: no own row -> reverse row without explicit knows implies named
    assert.equal(state.get('brask').relations.hesk.knows.state, 'named');
    assert.equal(N.knows(state.get('hesk'), 'brask', people).known, true);
    // Level 5: neither row -> unmet
    assert.equal(state.get('bryn').relations.hesk?.knows?.state ?? 'unmet', 'unmet');
    assert.equal(N.knows(state.get('hesk'), 'bryn', people).known, false);
});

test('P2a schema & export: validates knows, exports authored starting knows, never play-time knows objects', () => {
    assert.deepEqual(REL_STATES, ['unmet', 'met', 'named']);
    const badProbs = [];
    readRecordFields({ schema: 2, id: 'x', name: 'X', identity: { gist: 'g' }, relations: { a: { knows: 'bogus' } } }, { fail: m => badProbs.push(m) });
    assert.ok(badProbs.some(p => p.includes('knows')), JSON.stringify(badProbs));
    const goodProbs = [];
    const good = readRecordFields({ schema: 2, id: 'x', name: 'X', identity: { gist: 'g' }, relations: { a: { knows: 'met' } } }, { fail: m => goodProbs.push(m) });
    assert.deepEqual(goodProbs, []);
    assert.equal(good.relations.a.knows, 'met');

    const cast = [
        { ...person({ id: 'x', name: 'X', relations: { a: { attitude: 'friendly', knows: 'unmet' }, b: { attitude: 'warm' } } }), ok: true },
        { ...person({ id: 'a', name: 'A' }), ok: true },
        { ...person({ id: 'b', name: 'B' }), ok: true },
    ];
    const chat = [stampMsg([{ type: 'ws_control', control: 'a', swipe: null }, { type: 'npc_rel', id: 'x', who: 'a', state: 'named' }, { type: 'npc_memory', id: 'x', who: 'b', note: 'met' }])];
    const x = NPC.npcAt(chat, 0, cast, 'x');
    const exp = exportRecord(x, { includePlay: true });
    assert.equal(exp.relations.a.knows, 'unmet', 'authored starting knows preserved');
    assert.equal(exp.relations.b.knows, undefined, 'play-time knows object never exported');
});

test('P2a Cast form conflict warning: warns when both files set differing explicit knows, silent when matching or one-sided', () => {
    setSelf('mara');
    const cast = [
        { id: 'mara', name: 'Mara', ok: true, relations: { hesk: { knows: 'named' } } },
        { id: 'hesk', name: 'Hesk', ok: true, relations: { mara: { knows: 'unmet' } } },
        { id: 'bryn', name: 'Bryn', ok: true, relations: { mara: { knows: 'named' } } },
    ];
    const f = formFromRecord(cast[0]);
    const w = formWarnings(f, { people: cast });
    assert.ok(String(w['relations.warn'] ?? '').includes("Hesk's file sets knows: unmet") && String(w['relations.warn'] ?? '').includes('this row wins'), JSON.stringify(w));
    f.relations = [{ who: 'bryn', attitude: '', reason: '', bond: '', knows: 'named' }];
    assert.equal(formWarnings(f, { people: cast })['relations.warn'] ?? '', '');
    f.relations = [{ who: 'bryn', attitude: '', reason: '', bond: '', knows: 'stranger' }];
    assert.ok(formProblems(f)['relations.0.knows']);
});

// ---- 2. Directional knows split & explicit viewer (Ast P1b-1 NIT)
test('P2a directional knows & explicit viewer: A knowing B is independent of B knowing A, and npcSlices/maskText/nameLeaks obey explicit viewer', () => {
    const mara = { ...person({ id: 'mara', name: 'Mara', unknownAs: 'a young woman' }), ok: true };
    const hesk = { ...person({ id: 'hesk', name: 'Hesk', unknownAs: 'the landlady' }), ok: true };
    const bryn = { ...person({ id: 'bryn', name: 'Bryn', unknownAs: 'a carter' }), ok: true };
    const cast = [mara, hesk, bryn];
    const chat = [stampMsg([
        { type: 'ws_control', control: 'mara', swipe: null },
        { type: 'npc_name', id: 'hesk', who: 'mara', source: 'bracket' },
        { type: 'npc_rel', id: 'bryn', who: 'hesk', state: 'met' },
        { type: 'npc_rel', id: 'hesk', who: 'bryn', state: 'named' },
    ])];
    const state = NPC.framesOf(chat, 0, cast).at(-1);
    const people = [...state.values()];
    const h = state.get('hesk');

    assert.equal(N.knows(h, 'mara', people).known, true);
    assert.equal(NPC.relOf(h, 'mara').state, 'unmet');
    assert.equal(NPC.relLine(h, 'Mara', 'mara'), 'Has not met Mara before.');
    assert.equal(N.knows(h, 'bryn', people).known, false);
    assert.equal(NPC.relOf(h, 'bryn').state, 'named');
    assert.equal(NPC.relLine(h, 'Bryn', 'bryn'), 'Knows Bryn by name.');

    const asMara = NPC.npcSlices([h], { id: 'hesk', depth: 'focus' }, { pc: 'Mara', people, viewer: 'mara' });
    const asBryn = NPC.npcSlices([h], { id: 'hesk', depth: 'focus' }, { pc: 'Bryn', people, viewer: 'bryn' });
    assert.match(asMara.npc_focus, /^More about Hesk:/);
    assert.match(asMara.npc_focus, /Has not met Mara before\./);
    assert.match(asBryn.npc_focus, /^More about the landlady:/);
    assert.match(asBryn.npc_focus, /Knows Bryn by name\./);

    assert.equal(N.maskText('Hesk pours ale.', people, { viewer: 'mara' }), 'Hesk pours ale.');
    assert.equal(N.maskText('Hesk pours ale.', people, { viewer: 'bryn' }), 'The landlady pours ale.');
    assert.deepEqual(N.nameLeaks('Hesk pours ale.', people, { viewer: 'mara' }), []);
    assert.deepEqual(N.nameLeaks('Hesk pours ale.', people, { viewer: 'bryn' }), [{ id: 'hesk', name: 'Hesk' }]);

    const prevBryn = NPC.tierPreview(NPC.previewPerson(state, 'hesk', 'bryn'), { people, pc: 'Mara', viewer: 'bryn' });
    assert.equal(prevBryn.viewer, 'bryn');
    assert.equal(prevBryn.concealment.shownAs, 'the landlady');
    assert.match(prevBryn.views[1].present, /Knows Bryn by name\./);
});

// ---- 3. Quoted-speech & room-present name crediting (§2.4 Ast R1 #6)
test('P2a spokenParts: straight quotes, curly quotes, unclosed to EOL, ignores single quotes & apostrophes', () => {
    assert.deepEqual(N.spokenParts('She says "Hello Hesk" and leaves.'), ['Hello Hesk']);
    assert.deepEqual(N.spokenParts('She says “Hello Hesk” and leaves.'), ['Hello Hesk']);
    assert.deepEqual(N.spokenParts('She says "Hello Hesk\nNext line Hesk'), ['Hello Hesk']);
    assert.deepEqual(N.spokenParts("It's Hesk's inn, 'Hesk' she muttered."), []);
});

test('P2a judgeLearn: V learns from anywhere in player line; other present learners require quoted speech', () => {
    const hesk = { id: 'hesk', name: 'Hesk', unknownAs: 'the landlady', relations: {} };
    const mara = { id: 'mara', name: 'Mara', relations: {} };
    const bryn = { id: 'bryn', name: 'Bryn', relations: {} };
    const people = [hesk, mara, bryn];

    assert.equal(N.judgeLearn({ person: hesk, learner: 'mara', v: 'mara', people, present: [hesk, mara, bryn], heard: 'Hesk', said: 'I nod at Hesk.' }).ok, true);
    assert.equal(N.judgeLearn({ person: hesk, learner: 'bryn', v: 'mara', people, present: [hesk, mara, bryn], heard: 'Hesk', said: 'I nod at Hesk.' }).ok, false);
    assert.equal(N.judgeLearn({ person: hesk, learner: 'bryn', v: 'mara', people, present: [hesk, mara, bryn], heard: 'Hesk', said: 'I call out, "Evening, Hesk!"' }).ok, true);
    assert.equal(N.judgeLearn({ person: hesk, learner: 'bryn', v: 'mara', people, present: [hesk, mara, bryn], heard: 'Hesk', story: '“Hesk,” she says.' }).ok, true);
    assert.equal(N.judgeLearn({ person: hesk, learner: 'bryn', v: 'mara', people, present: [hesk, mara], heard: 'Hesk', story: '“Hesk,” she says.' }).ok, false);
});

test('P2a real-handler crediting: quoted speech credits everyone present, unquoted credits V only, /ws-know A knows B', async () => {
    const d = tmpPath();
    copytree(path.dirname(RIVERTON), d);
    const mara = person({ id: 'mara', name: 'Mara', unknownAs: 'a young woman', schedule: [{ place: TAVERN, activity: 'sitting', from: '00:00', to: '23:59' }] });
    const hesk = person({ id: 'hesk', name: 'Zqxhesk', unknownAs: 'the landlady', schedule: [{ place: TAVERN, activity: 'pouring', from: '00:00', to: '23:59' }] });
    const bryn = person({ id: 'bryn', name: 'Bryn', unknownAs: 'a carter', schedule: [{ place: TAVERN, activity: 'drinking', from: '00:00', to: '23:59' }] });
    const tom = person({ id: 'tom', name: 'Tom', unknownAs: 'an old farmer', schedule: [{ place: SQUARE, activity: 'sweeping', from: '00:00', to: '23:59' }] });
    for (const p of [mara, hesk, bryn, tom]) write(path.join(d, 'riverton', 'cast', p.id + '.json'), JSON.stringify(p));
    const sv = clientDir(d);

    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url, opt = {}) => {
        const u = String(url).replace(/^\/api\/plugins\/worldscrawl/, '');
        const r = opt.method === 'POST' ? sv.post(u, opt.body ? JSON.parse(opt.body) : {}) : sv.get(u);
        return { ok: r.status_code < 400, status: r.status_code, headers: { get: k => r.headers.get(k) }, json: async () => r.json() };
    };
    rememberWorlds(sv.get('/worlds').json());
    const c = SillyTavern.getContext();
    c.chatId = 'p2a-credit'; c.getCurrentChatId = () => 'p2a-credit'; c.name1 = 'Mara';
    c.chatMetadata = { worldscrawl_enabled: true };
    c.saveChat = async () => {}; c.saveSettingsDebounced = () => {}; c.updateMessageBlock = () => {};
    c.generateRaw = async () => '{"place":null,"people":[],"wait":null}';
    ext.settings().flagNpcs = true;
    c.chat = [
        msg(false, 'Welcome.', {
            worldscrawl_world: { id: 'riverton', name: 'Riverton' },
            worldscrawl_location: { mara: TAVERN },
            worldscrawl_time: { day: 1, elapsed: 10 * 3600 },
            [NPC.NPC_KEY]: [{ v: 2, type: 'ws_control', control: 'mara', swipe: null }],
        }),
    ];

    try {
        // 1. Narrator slips Zqxhesk in narration; player says Zqxhesk UNQUOTED -> only Mara learns, Bryn does NOT
        c.chat.push(msg(true, 'I look around.'));
        c.chat.push(msg(false, 'Zqxhesk wipes the bar.'));
        c.chat.push(msg(true, 'I watch Zqxhesk wipe the bar.'));
        const r1 = c.chat.push(msg(false, 'The landlady pours ale.')) - 1;
        await onReplyForFlags(r1);
        const s1 = NPC.framesOf(c.chat, r1, scene.castPack().npcs).at(-1);
        assert.equal(N.knows(s1.get('hesk'), 'mara', [...s1.values()]).known, true, 'Mara learned from unquoted player line');
        assert.equal(N.knows(s1.get('hesk'), 'bryn', [...s1.values()]).known, false, 'Bryn did NOT learn from unquoted player line');

        // 2. Now Mara says Zqxhesk ALOUD IN QUOTES -> Bryn (present) learns, Tom (at Square) does NOT!
        c.chat.push(msg(true, 'I call out, "Zqxhesk, two ales!"'));
        const r2 = c.chat.push(msg(false, 'She nods and reaches for the tap.')) - 1;
        await onReplyForFlags(r2);
        const s2 = NPC.framesOf(c.chat, r2, scene.castPack().npcs).at(-1);
        assert.equal(N.knows(s2.get('hesk'), 'bryn', [...s2.values()]).known, true, 'Bryn learned from quoted player line');
        assert.equal(N.knows(s2.get('hesk'), 'tom', [...s2.values()]).known, false, 'Tom (in Square) did NOT learn');

        // 3. /ws-know A knows B | state sets directional knowledge for arbitrary pair
        const k = c.chat.push(msg(true, '/ws-know Tom knows Zqxhesk | named')) - 1;
        const res = await scene.setRelOn(c.chat[k], 'Tom knows Zqxhesk | named');
        assert.equal(res.ok, true, res.reason);
        const s3 = NPC.framesOf(c.chat, k, scene.castPack().npcs).at(-1);
        assert.equal(N.knows(s3.get('hesk'), 'tom', [...s3.values()]).known, true);
        assert.equal(N.knows(s3.get('tom'), 'hesk', [...s3.values()]).known, false);
    } finally {
        globalThis.fetch = origFetch;
    }
});

// ---- 4. Carried-over P1b-2 NIT: narratedView after a hop
test('P2a carried-over P1b-2 NIT: narratedView walks back for V at L, never inheriting previous viewpoint room', () => {
    const chat = [
        msg(false, 'Start', { worldscrawl_location: { mara: TAVERN }, [NPC.NPC_KEY]: [{ v: 2, type: 'ws_control', control: 'mara', swipe: null }] }),
        msg(true, 'Switch to Bryn', { [NPC.NPC_KEY]: [{ v: 2, type: 'ws_control', control: 'bryn', swipe: null }] }),
        msg(false, 'Bryn blinks.'),
    ];
    assert.equal(narratedView(chat), null);
    chat[1].extra.worldscrawl_location = { bryn: SQUARE };
    assert.equal(narratedView(chat)?.address, SQUARE);
    assert.equal(narratedView(chat.slice(0, 1))?.address, TAVERN);
});

// ---- 5. Cast pane knowledge pairs & Narrator preview viewer picker
test('P2a Cast pane: playSummary/whyRows show You know them, chatStamps emits selfKnows with explicit id, preview viewer picker passes viewer', async () => {
    setSelf('mara');
    const heskPlay = {
        id: 'hesk', name: 'Hesk', unknownAs: 'the landlady',
        record: person({ id: 'hesk', name: 'Hesk', unknownAs: 'the landlady' }),
        relations: { mara: { knows: { state: 'met', at: 1, by: 'memory' } } },
        known: { known: true, reason: 'known: heard in dialogue' },
        position: { place: TAVERN, why: 'schedule' }, why: { schedule: { activity: 'pouring' } },
        stamps: [],
    };
    const maraPlay = {
        id: 'mara', name: 'Mara',
        record: person({ id: 'mara', name: 'Mara' }),
        relations: { hesk: { knows: { state: 'named', at: 2, by: 'heard in dialogue' } } },
        stamps: [],
    };
    const sum = playSummary(heskPlay, a => a, { selfPlay: maraPlay });
    assert.deepEqual(sum.find(r => r[0] === 'Knows you'), ['Knows you', "met you, doesn't know your name (message #1, memory)"]);
    assert.deepEqual(sum.find(r => r[0] === 'You know them'), ['You know them', 'knows your name (message #2, heard in dialogue)']);
    const why = whyRows(heskPlay, a => a, { selfPlay: maraPlay });
    assert.ok(why.some(r => r[0] === 'You know them' && r[1].includes('knows your name')), JSON.stringify(why));

    const f = formFromPlay(heskPlay, { selfPlay: maraPlay });
    assert.equal(f.selfKnows, 'named');
    f.selfKnows = 'met';
    const cs = chatStamps(heskPlay, f, { selfPlay: maraPlay });
    assert.deepEqual(cs.stamps, [{ type: 'npc_rel', id: 'mara', who: 'hesk', state: 'met' }]);

    const doc = makeDoc(); globalThis.document = doc;
    const calls = [];
    const brynPlay = { id: 'bryn', name: 'Bryn', record: person({ id: 'bryn', name: 'Bryn' }), relations: {}, stamps: [] };
    const panel = castPanel(doc, {
        load: async () => ({
            world: 'riverton',
            npcs: [
                { id: 'hesk', name: 'Hesk', ok: true, record: heskPlay.record, schedule: [] },
                { id: 'mara', name: 'Mara', ok: true, record: maraPlay.record, schedule: [] },
                { id: 'bryn', name: 'Bryn', ok: true, record: brynPlay.record, schedule: [] },
            ],
        }),
        outline: async () => null,
        play: () => [heskPlay, maraPlay, brynPlay],
        placeName: a => a,
        preview: async (id, known, viewer) => {
            calls.push({ id, known, viewer });
            return { id, name: 'Hesk', nameKnown: known, viewer: viewer || 'mara', concealment: { shownAs: viewer === 'bryn' ? 'the landlady' : 'Hesk', secretIdentity: null, line: '' }, views: [{ key: 'present', label: 'Present', about: '', present: 'line', focus: '', tokens: 5 }], tokens: { present: 5 } };
        },
    });
    await panel.refresh();
    panel.selectId('hesk', 'preview');
    await new Promise(r => setTimeout(r, 10));
    const sel = panel.el.querySelector('.cast-preview-viewer');
    assert.ok(sel, 'viewer picker rendered');
    sel.value = 'bryn';
    sel.dispatchEvent({ type: 'change', target: sel });
    await new Promise(r => setTimeout(r, 10));
    assert.equal(calls.at(-1).viewer, 'bryn');
});
