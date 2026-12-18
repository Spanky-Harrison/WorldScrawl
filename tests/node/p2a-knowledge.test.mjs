import './ststub.mjs';
import './useprompts.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { makeDoc } from './fakedom.mjs';
import { clientDir, RIVERTON, TAVERN, SQUARE, tmpPath, copytree, write } from './helpers.mjs';
import { person } from './fixtures/hesk.v2.mjs';
import { NPC_FLAG_KEY } from '../../extension/npc.mjs';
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

// ---- 6. P2a mutant follow-up: folded stamps, real handlers, Cast pane controls
const stateOf = (chat, cast) => NPC.framesOf(chat, chat.length - 1, cast).at(-1);
const ctlMara = { type: 'ws_control', control: 'mara', swipe: null };
const kOf = (s, a, b) => s.get(a)?.relations?.[b]?.knows?.state ?? 'unmet';

test('P2a mutant follow-up: starting knowledge for uncarded ids, self rows never seeded', () => {
    const cast = [
        { ...person({ id: 'mara', name: 'Mara', unknownAs: 'a young woman', relations: { pc: { attitude: 'warm' }, mara: { attitude: 'warm' } } }), ok: true },
        { ...person({ id: 'hesk', name: 'Hesk', unknownAs: 'the landlady', relations: { pc: { knows: 'met' } } }), ok: true },
    ];
    const s = stateOf([stampMsg([ctlMara])], cast);
    const people = [...s.values()];
    // An authored row toward an id with no card (pc) seeds that id's knowledge on knownBy.
    assert.equal(s.get('mara').knownBy?.pc?.state, 'named', 'uncarded pc: row without knows implies named');
    assert.equal(s.get('hesk').knownBy?.pc?.state, 'met', 'uncarded pc: authored knows kept');
    assert.equal(N.knows(s.get('mara'), 'pc', people).known, true);
    assert.equal(N.knows(s.get('hesk'), 'pc', people).known, false);
    // A row toward oneself is never seeded with a starting knows.
    assert.equal(s.get('mara').relations.mara?.knows, undefined, JSON.stringify(s.get('mara').relations.mara));
});

test('P2a mutant follow-up: meetings mark both directions; nobody meets themselves; uncarded ids recorded on knownBy', () => {
    const cast = ['mara', 'hesk', 'bryn'].map(id => ({ ...person({ id, name: id, unknownAs: 'a ' + id }), ok: true }));
    let s = stateOf([stampMsg([ctlMara, { type: 'npc_disposition', id: 'hesk', who: 'bryn', value: 'warm' }])], cast);
    assert.equal(kOf(s, 'hesk', 'bryn'), 'met'); assert.equal(kOf(s, 'bryn', 'hesk'), 'met', 'disposition: both directions');
    s = stateOf([stampMsg([ctlMara, { type: 'npc_follow', id: 'hesk', who: 'bryn' }])], cast);
    assert.equal(kOf(s, 'hesk', 'bryn'), 'met'); assert.equal(kOf(s, 'bryn', 'hesk'), 'met', 'follow: both directions');
    s = stateOf([stampMsg([ctlMara, { type: 'npc_memory', id: 'hesk', who: 'pc', note: 'met a stranger' }])], cast);
    assert.equal(s.get('hesk').knownBy?.pc?.state, 'met', 'uncarded pc meeting hesk recorded on hesk.knownBy');
    s = stateOf([stampMsg([ctlMara, { type: 'npc_disposition', id: 'hesk', who: 'hesk', value: 'warm' }])], cast);
    assert.equal(s.get('hesk').relations.hesk?.knows, undefined, 'relUp never writes a self knows');
    s = stateOf([stampMsg([ctlMara, { type: 'npc_memory', id: 'hesk', who: 'hesk', note: 'x' }])], cast);
    assert.equal(s.get('hesk').relations.hesk?.knows, undefined, 'meetBoth never writes a self knows');
    assert.equal(s.get('hesk').knownBy?.hesk, undefined);
    // Flags: co-flagged people meet each other, and V meets a flagged person both ways.
    const flagged = msg(false, 'x', { [NPC.NPC_KEY]: [{ swipe: 0, v: 2, ...ctlMara }], [NPC_FLAG_KEY]: [{ swipe: 0, names: ['hesk', 'bryn'] }] });
    s = stateOf([flagged], cast);
    assert.equal(kOf(s, 'hesk', 'bryn'), 'met', 'co-flagged hesk knows bryn met'); assert.equal(kOf(s, 'bryn', 'hesk'), 'met', 'co-flagged bryn knows hesk met');
    assert.equal(kOf(s, 'mara', 'hesk'), 'met', 'V met flagged hesk'); assert.equal(kOf(s, 'hesk', 'mara'), 'met');
    assert.equal(kOf(s, 'mara', 'bryn'), 'met', 'V met flagged bryn');
});

test('P2a mutant follow-up: npc_create, the rememberer learns the new name; self npc_name writes nothing', () => {
    const createStamp = (id, flat, extra) => ({ type: 'npc_create', id, v: 2, record: (({ schedule, ...r }) => r)(person({ id, ...flat })), ...extra });
    const cast = ['mara', 'hesk'].map(id => ({ ...person({ id, name: id, unknownAs: 'a ' + id }), ok: true }));
    const s = stateOf([stampMsg([ctlMara, { ...createStamp('nell', { name: 'Nell', unknownAs: 'a stranger' }), knownBy: 'mara' }])], cast);
    assert.equal(kOf(s, 'mara', 'nell'), 'named', 'the rememberer knows the new name');
    assert.equal(kOf(s, 'nell', 'mara'), 'met', 'the new person has met the rememberer');
    const s2 = stateOf([stampMsg([ctlMara, { type: 'npc_name', id: 'hesk', who: 'hesk', source: 'bracket' }])], cast);
    assert.equal(s2.get('hesk').relations.hesk?.knows, undefined);
    assert.equal(s2.get('hesk').knownBy?.hesk, undefined);
});

test('P2a mutant follow-up: viewer resolution (object viewer, stamped known only for the default viewer)', () => {
    const hesk = { id: 'hesk', name: 'Hesk', unknownAs: 'the landlady', relations: {}, known: { known: true, reason: 'known: stamped for V' } };
    const bryn = { id: 'bryn', name: 'Bryn', relations: {} };
    const mara = { id: 'mara', name: 'Mara', relations: { hesk: { knows: { state: 'named', at: 1, by: 'x' } } } };
    const people = [hesk, bryn, mara];
    assert.equal(N.shownName(hesk, { id: 'mara', relations: mara.relations }, []), 'Hesk', 'an object viewer is read as a carded record');
    assert.equal(N.shownName(hesk, { id: 'bryn', relations: {} }, []), 'the landlady');
    assert.equal(N.shownName(hesk), 'Hesk', 'default viewer uses the stamped known');
    assert.equal(N.shownName(hesk, 'bryn', people), 'the landlady', "another viewer's knowledge is not the stamped one");
    assert.equal(N.shownName(hesk, 'mara', people), 'Hesk');
    assert.deepEqual(N.spokenParts('“Hello\nHesk” said'), ['Hello'], 'curly quotes do not cross lines');
    const j = N.judgeLearn({ person: hesk, learner: 'hesk', v: 'mara', people, present: people, heard: 'Hesk', said: '"Hesk"' });
    assert.equal(j.ok, false); assert.match(j.reason, /their own name/);
});

test('P2a mutant follow-up: real handlers, dialogue credits everyone present with a learner on each stamp, listeners hear quoted names V knows, /ws-know refuses self, preview viewer', async () => {
    const d = tmpPath();
    copytree(path.dirname(RIVERTON), d);
    const all = [{ place: TAVERN, activity: 'x', from: '00:00', to: '23:59' }];
    const cast = [
        person({ id: 'mara', name: 'Mara', unknownAs: 'a young woman', schedule: all }),
        person({ id: 'hesk', name: 'Zqxhesk', unknownAs: 'the landlady', schedule: all }),
        person({ id: 'bryn', name: 'Bryn', unknownAs: 'a carter', schedule: all }),
    ];
    for (const p of cast) write(path.join(d, 'riverton', 'cast', p.id + '.json'), JSON.stringify(p));
    const sv = clientDir(d);
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url, opt = {}) => {
        const u = String(url).replace(/^\/api\/plugins\/worldscrawl/, '');
        const r = opt.method === 'POST' ? sv.post(u, opt.body ? JSON.parse(opt.body) : {}) : sv.get(u);
        return { ok: r.status_code < 400, status: r.status_code, headers: { get: k => r.headers.get(k) }, json: async () => r.json() };
    };
    rememberWorlds(sv.get('/worlds').json());
    const c = SillyTavern.getContext();
    c.chatId = 'p2a-mut'; c.getCurrentChatId = () => 'p2a-mut'; c.name1 = 'Mara';
    c.chatMetadata = { worldscrawl_enabled: true };
    c.saveChat = async () => {}; c.saveSettingsDebounced = () => {}; c.updateMessageBlock = () => {};
    c.generateRaw = async () => '{"place":null,"people":[],"wait":null}';
    ext.settings().flagNpcs = true;
    const reset = () => {
        c.chat = [msg(false, 'Welcome.', {
            worldscrawl_world: { id: 'riverton', name: 'Riverton' },
            worldscrawl_location: { mara: TAVERN },
            worldscrawl_time: { day: 1, elapsed: 10 * 3600 },
            [NPC.NPC_KEY]: [{ v: 2, type: 'ws_control', control: 'mara', swipe: null }],
        })];
    };
    const now = () => NPC.framesOf(c.chat, c.chat.length - 1, scene.castPack().npcs).at(-1);
    const knowsAs = (s, n, v) => N.knows(s.get(n), v, [...s.values()]).known;
    const nameStamps = i => (c.chat[i].extra?.[NPC.NPC_KEY] ?? []).filter(s => s.type === 'npc_name');
    try {
        // Dialogue (tracker and flag) credits V and everyone present, each stamp naming its learner.
        for (const source of ['tracker', 'flag']) {
            reset();
            c.chat.push(msg(true, 'I look around.'));
            const i = c.chat.push(msg(false, '“Zqxhesk,” says the carter.')) - 1;
            const r = await scene.learnName(c.chat[i], { target: 'hesk', heard: 'Zqxhesk', source });
            assert.equal(r.ok, true, `${source}: ${r.reason}`);
            assert.deepEqual(nameStamps(i).map(s => s.who).sort(), ['bryn', 'mara'], `${source}: one stamp per learner, with who`);
            const s = now();
            assert.equal(knowsAs(s, 'hesk', 'mara'), true, `${source}: Mara learned`);
            assert.equal(knowsAs(s, 'hesk', 'bryn'), true, `${source}: Bryn (present) learned`);
            assert.equal(s.get('hesk').relations.hesk?.knows, undefined, 'the person is never credited with their own name');
        }
        // Listeners present hear a quoted name even when V already knows it and no earlier story reply wrote it.
        reset();
        c.chat.push(msg(true, 'I look around.'));
        c.chat.push(stampMsg([{ type: 'npc_name', id: 'hesk', who: 'mara', source: 'bracket' }], {}));
        c.chat[c.chat.length - 1].mes = 'The landlady pours.';
        c.chat.push(msg(true, 'I say, "Zqxhesk, two ales!"'));
        let i = c.chat.push(msg(false, 'She nods.')) - 1;
        await onReplyForFlags(i);
        assert.equal(knowsAs(now(), 'hesk', 'bryn'), true, 'Bryn heard the quoted name V already knew');
        // Unquoted, the listeners do not learn it.
        reset();
        c.chat.push(msg(true, 'I look around.'));
        c.chat.push(stampMsg([{ type: 'npc_name', id: 'hesk', who: 'mara', source: 'bracket' }], {}));
        c.chat[c.chat.length - 1].mes = 'The landlady pours.';
        c.chat.push(msg(true, 'I wave at Zqxhesk.'));
        i = c.chat.push(msg(false, 'She nods.')) - 1;
        await onReplyForFlags(i);
        assert.equal(knowsAs(now(), 'hesk', 'bryn'), false, 'Bryn did not hear an unquoted name');

        // /ws-know refuses a person knowing themselves.
        const k = c.chat.push(msg(true, 'x')) - 1;
        const self = await scene.setRelOn(c.chat[k], 'Zqxhesk knows Zqxhesk | named');
        assert.equal(self.ok, false); assert.match(self.reason, /always knows their own name/);
        assert.equal((c.chat[k].extra?.[NPC.NPC_KEY] ?? []).filter(s => s.type === 'npc_rel').length, 0);

        // Narrator preview: viewer picks whose knowledge is shown; an unknown viewer falls back to V; known/unknown override the chosen viewer.
        reset();
        c.chat.push(msg(true, 'I look around.'));
        c.chat.push(stampMsg([{ type: 'npc_name', id: 'hesk', who: 'mara', source: 'bracket' }]));
        const pv = (viewer, nameKnown) => scene.npcPreview({ chatId: 'p2a-mut', id: 'hesk', viewer, nameKnown });
        let p = await pv(undefined, 'chat');
        assert.equal(p.viewer, 'mara'); assert.equal(p.concealment.shownAs, 'Zqxhesk');
        p = await pv('bryn', 'chat');
        assert.equal(p.viewer, 'bryn'); assert.equal(p.concealment.shownAs, 'the landlady', 'Bryn does not know the name');
        p = await pv('nosuch', 'chat');
        assert.equal(p.viewer, 'mara', 'unknown viewer falls back to V'); assert.equal(p.concealment.shownAs, 'Zqxhesk');
        p = await pv('bryn', 'known');
        assert.equal(p.concealment.shownAs, 'Zqxhesk', 'known override applies to the chosen viewer');
        p = await pv('mara', 'unknown');
        assert.equal(p.concealment.shownAs, 'the landlady', 'unknown override applies to V');
    } finally {
        globalThis.fetch = origFetch;
    }
});

test('P2a mutant follow-up: Cast pane saves authored knows on rows, chat edit shows knows-only rows, editor shows selfKnows and the knows column', async () => {
    setSelf('mara');
    const heskRec = person({ id: 'hesk', name: 'Hesk', unknownAs: 'the landlady', relations: { mara: { attitude: 'warm' }, bryn: { knows: 'met' } } });
    const f = formFromRecord(heskRec);
    assert.equal(f.relations.find(r => r.who === 'bryn')?.knows, 'met');
    f.relations = [{ who: 'bryn', attitude: '', reason: '', bond: '', knows: 'named' }, { who: 'tom', attitude: '', reason: '', bond: '', knows: 'met' }];
    const { recordFromForm } = await import('../../plugin/ui/castdata.mjs');
    const rec = recordFromForm(f);
    assert.equal(rec.relations.bryn.knows, 'named', 'row knows saved');
    assert.equal(rec.relations.tom.knows, 'met', 'knows-only row saved');

    const heskPlay = { id: 'hesk', name: 'Hesk', record: heskRec, relations: { mara: { knows: { state: 'met' } }, nell: { knows: { state: 'met', at: 3, by: 'memory' } } }, stamps: [] };
    const maraPlay = { id: 'mara', name: 'Mara', record: person({ id: 'mara', name: 'Mara' }), relations: {}, stamps: [] };
    const pf = formFromPlay(heskPlay, { selfPlay: maraPlay });
    assert.equal(pf.relations.find(r => r.who === 'nell')?.knows, 'met', 'chat overlay keeps a knows-only row');

    const doc = makeDoc(); globalThis.document = doc;
    const brynPlay = { id: 'bryn', name: 'Bryn', record: person({ id: 'bryn', name: 'Bryn' }), relations: {}, stamps: [] };
    const panel = castPanel(doc, {
        load: async () => ({ world: 'riverton', npcs: [
            { id: 'hesk', name: 'Hesk', ok: true, record: heskRec, schedule: [] },
            { id: 'mara', name: 'Mara', ok: true, record: maraPlay.record, schedule: [] },
            { id: 'bryn', name: 'Bryn', ok: true, record: brynPlay.record, schedule: [] },
        ] }),
        outline: async () => null,
        play: () => [heskPlay, maraPlay, brynPlay],
        placeName: a => a,
        preview: async () => ({ ok: true }),
    });
    await panel.refresh();
    panel.selectId('hesk', 'state');
    panel.el.querySelectorAll('.cast-edit')[0].click();
    assert.equal(panel.el.querySelectorAll('.cf-self-knows').length, 1, 'selfKnows select shown for another person');
    const opts = [...panel.el.querySelectorAll('.cf-relations-knows option')].map(o => o.getAttribute('value')).join();
    assert.equal(opts, ',unmet,met,named', 'relation knows column');
    panel.el.querySelectorAll('.cast-cancel')[0]?.click();
    panel.selectId('mara', 'state');
    panel.el.querySelectorAll('.cast-edit')[0].click();
    assert.equal(panel.el.querySelectorAll('.cf-self-knows').length, 0, 'no selfKnows when editing V themself');
});

// ---- P2a R1 (Ast): room listeners learn a spoken name only for someone who is here
test('P2a R1: a room listener is not credited with an absent person\'s name spoken by V, but is when that person is present', async () => {
    const run = async (heskPlace, vKnows = true) => {
        const d = tmpPath();
        copytree(path.dirname(RIVERTON), d);
        const all = place => [{ place, activity: 'x', from: '00:00', to: '23:59' }];
        const cast = [
            person({ id: 'mara', name: 'Mara', unknownAs: 'a young woman', schedule: all(TAVERN) }),
            person({ id: 'hesk', name: 'Zqxhesk', unknownAs: 'the landlady', schedule: all(heskPlace) }),
            person({ id: 'bryn', name: 'Bryn', unknownAs: 'a carter', schedule: all(TAVERN) }),
        ];
        for (const p of cast) write(path.join(d, 'riverton', 'cast', p.id + '.json'), JSON.stringify(p));
        const sv = clientDir(d);
        const origFetch = globalThis.fetch;
        globalThis.fetch = async (url, opt = {}) => {
            const u = String(url).replace(/^\/api\/plugins\/worldscrawl/, '');
            const r = opt.method === 'POST' ? sv.post(u, opt.body ? JSON.parse(opt.body) : {}) : sv.get(u);
            return { ok: r.status_code < 400, status: r.status_code, headers: { get: k => r.headers.get(k) }, json: async () => r.json() };
        };
        rememberWorlds(sv.get('/worlds').json());
        const c = SillyTavern.getContext();
        c.chatId = 'p2a-r1-' + heskPlace; c.getCurrentChatId = () => c.chatId; c.name1 = 'Mara';
        c.chatMetadata = { worldscrawl_enabled: true };
        c.saveChat = async () => {}; c.saveSettingsDebounced = () => {}; c.updateMessageBlock = () => {};
        c.generateRaw = async () => '{"place":null,"people":[],"wait":null}';
        ext.settings().flagNpcs = true;
        try {
            // V (Mara) already knows Zqxhesk; Bryn does not.
            c.chat = [msg(false, 'Welcome.', {
                worldscrawl_world: { id: 'riverton', name: 'Riverton' },
                worldscrawl_location: { mara: TAVERN },
                worldscrawl_time: { day: 1, elapsed: 10 * 3600 },
                [NPC.NPC_KEY]: [{ v: 2, type: 'ws_control', control: 'mara', swipe: null }, ...(vKnows ? [{ v: 2, type: 'npc_name', id: 'hesk', who: 'mara', source: 'bracket', swipe: 0 }] : [])],
            })];
            c.chat.push(msg(true, 'I look around.'));
            c.chat.push(msg(false, vKnows ? 'The carter drinks quietly.' : 'Zqxhesk is mentioned by the carter.'));
            c.chat.push(msg(true, 'I tell the carter, "Zqxhesk owes me silver."'));
            const i = c.chat.push(msg(false, 'The carter raises an eyebrow.')) - 1;
            await onReplyForFlags(i);
            const s = NPC.framesOf(c.chat, i, scene.castPack().npcs).at(-1);
            const stamps = (c.chat[i].extra?.[NPC.NPC_KEY] ?? []).filter(x => x.type === 'npc_name' && x.id === 'hesk');
            return { bryn: N.knows(s.get('hesk'), 'bryn', [...s.values()]).known, mara: N.knows(s.get('hesk'), 'mara', [...s.values()]).known, brynStamps: stamps.filter(x => x.who === 'bryn').length };
        } finally {
            globalThis.fetch = origFetch;
        }
    };
    const absent = await run(SQUARE);
    assert.equal(absent.mara, true, 'V still knows Zqxhesk');
    assert.equal(absent.bryn, false, 'Bryn did not get Zqxhesk bound to a face while Zqxhesk was away');
    assert.equal(absent.brynStamps, 0, 'no npc_name stamp for Bryn on absent Zqxhesk');
    // V does not know the absent Zqxhesk yet: V still learns it from V's own line, the listener still does not.
    const vNew = await run(SQUARE, false);
    assert.equal(vNew.mara, true, 'V learns an absent person\'s name from V\'s own line');
    assert.equal(vNew.bryn, false, 'Bryn still not credited with the absent Zqxhesk');
    const here = await run(TAVERN);
    assert.equal(here.bryn, true, 'Bryn heard the quoted name when Zqxhesk was in the room');
    assert.equal(here.brynStamps, 1, 'one npc_name stamp for Bryn on present Zqxhesk');
});

// ---- P2a R1 (Ast): file-edit mode shows the starting knows toward V
test('P2a R1: Cast file-edit form (Save as new) shows the playerKnows select toward V and saves it to relations[V].knows', async () => {
    setSelf('mara');
    const heskRec = person({ id: 'hesk', name: 'Hesk', unknownAs: 'the landlady', relations: { mara: { attitude: 'friendly', knows: 'met' } } });
    const doc = makeDoc(); globalThis.document = doc;
    const saved = [];
    const panel = castPanel(doc, {
        load: async () => ({ world: 'riverton', npcs: [
            { ...heskRec, ok: true },
            { ...person({ id: 'mara', name: 'Mara' }), ok: true },
        ] }),
        outline: async () => null,
        play: () => null,
        placeName: a => a,
        preview: async () => ({ ok: true }),
        save: async npc => { saved.push(npc); return { ok: true }; },
    });
    await panel.refresh();
    const q = sel => panel.el.querySelectorAll(sel);
    panel.selectId('hesk', 'resolved');
    q('.cast-saveas')[0].click();
    assert.equal(q('.castform')[0].getAttribute('data-mode'), 'saveas');
    const sel = q('.castform .cf-player-knows');
    assert.equal(sel.length, 1, 'file-edit form shows the playerKnows select while a chat has V set');
    assert.equal([...sel[0].querySelectorAll('option')].map(o => o.getAttribute('value')).join(), ',unmet,met,named');
    assert.equal(sel[0].value, 'met', 'seeded from relations[V].knows');
    sel[0].value = 'named'; sel[0].dispatchEvent({ type: 'change' });
    const idIn = q('.castform [data-field="id"] input')[0];
    if (idIn) { idIn.value = 'hesk-copy'; idIn.dispatchEvent({ type: 'input' }); }
    q('.castform .cast-save')[0].click();
    q('.castform .cast-confirm')[0]?.click();
    await new Promise(res => setTimeout(res, 40));
    assert.equal(saved.length, 1, 'saved');
    assert.equal(saved[0].relations?.mara?.knows, 'named', 'playerKnows written to relations[V].knows');
    assert.equal(saved[0].relations?.mara?.attitude, 'friendly', 'other fields toward V kept');
    // Chat-edit mode keeps its own runtime knows selects and does not add the file one.
    panel.selectId('hesk', 'state');
    q('.cast-edit')[0].click();
    assert.equal(q('.castform .cf-player-knows').length, 0, 'no file playerKnows select in chat-edit mode');
    setSelf(null);
});
