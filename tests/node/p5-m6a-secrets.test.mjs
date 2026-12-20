// Protagonist rework P5 (M6a rebased on P1-P3): secrets with cover stories, per-character npc_reveal (knownBy),
// secret notes in Who knows what (narration.knowledge_secret*), wants, core facts, Q3 named facts with portal gating
// and unrecognised-disguise tagging, tracker reveal (to handle / array / 'here' / default V), Cast chat-edit Known to
// multi-pick & Ast's nits + probes.
import './ststub.mjs';
import './useprompts.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { clientDir, RIVERTON, TAVERN, SQUARE, tmpPath, copytree, write } from './helpers.mjs';
import { person } from './fixtures/hesk.v2.mjs';
import { makeDoc } from './fakedom.mjs';
import * as ext from '../../extension/index.js';
import * as NPC from '../../extension/npc.mjs';
import * as scene from '../../extension/scene.mjs';
import { trackerPeopleLines, readTrackerAnswer } from '../../extension/tracker.mjs';
import { applyTrackerResult } from '../../extension/discovery.mjs';
import { rememberWorlds, loadCalendar } from '../../extension/clock.mjs';
import { validateRecord } from '../../plugin/npc.mjs';
import { exportRecord, secretKey } from '../../plugin/shared/npc.mjs';
import { setSelf, formFromPlay, formFromRecord, formProblems, chatStamps, chatStampLines, recordFromForm } from '../../plugin/ui/castdata.mjs';
import { castPanel } from '../../plugin/ui/castpanel.mjs';

await loadCalendar();

const msg = (is_user, mes, extra = {}) => ({ is_user, mes, swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: 'm' + Math.random().toString(36).slice(2, 7), ...extra } });
const reply = (c, mes, extra = {}) => { c.chat.push(msg(false, mes, extra)); return c.chat.length - 1; };
const user = (c, mes, extra = {}) => { c.chat.push(msg(true, mes, { worldscrawl_intent_checked: true, ...extra })); return c.chat.length - 1; };

async function withCast({
    heskOpts = {}, maraOpts = {}, brynOpts = {},
    brynPlace = TAVERN, viewer = 'mara', extraPeople = [],
} = {}, fn) {
    const d = tmpPath();
    copytree(path.dirname(RIVERTON), d);
    const hesk = person({
        id: 'hesk', name: 'Hesk Varn', pronouns: 'she', role: 'landlady of the Drowned Rat',
        unknownAs: 'the bald smith', aliases: ['Red Hesk'],
        wants: 'keep the inn out of debt',
        secrets: [
            { id: 'debt', text: 'Stole forty silver from the guild chest', cover: 'Settled her debts long ago' },
            { id: 'cellar', text: 'Hides a smuggler hatch behind the ale casks' },
        ],
        facts: [
            { text: 'Widowed eleven years ago', core: true },
            'Bryn owes her six copper for cider',
            'Keeps a spare key under the loose brick',
        ],
        relations: { mara: { attitude: 'friendly', reason: 'regular', knows: 'named' } },
        schedule: [{ place: TAVERN, activity: 'pouring drinks', from: '00:00', to: '23:59' }],
        ...heskOpts,
    });
    const mara = person({
        id: 'mara', name: 'Mara', pronouns: 'she', role: 'courier', unknownAs: 'the courier', playable: true,
        wants: 'deliver the sealed letter before dawn',
        secrets: [{ id: 'letter', text: 'Carries a forged seal from the magistrate', cover: 'Only carries tavern mail' }],
        facts: [
            { text: 'Knows every alley in Riverton', core: true },
            'Mara owes Hesk Varn forty silver',
        ],
        relations: {
            hesk: { attitude: 'friendly', reason: 'old friends', knows: 'named' },
            bryn: { attitude: 'indifferent', reason: 'watchman', knows: 'named' },
        },
        schedule: [{ place: TAVERN, activity: 'nursing cider', from: '00:00', to: '23:59' }],
        ...maraOpts,
    });
    const bryn = person({
        id: 'bryn', name: 'Bryn', pronouns: 'he', role: 'watchman', unknownAs: 'the watchman', playable: true,
        relations: {
            hesk: { attitude: 'unfriendly', reason: 'unpaid fine', knows: 'named' },
            mara: { attitude: 'indifferent', reason: 'seen around', knows: 'named' },
        },
        schedule: [{ place: brynPlace, activity: 'on duty', from: '00:00', to: '23:59' }],
        ...brynOpts,
    });
    for (const p of [hesk, mara, bryn, ...extraPeople]) write(path.join(d, 'riverton', 'cast', p.id + '.json'), JSON.stringify(p));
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
    c.chatId = 'p5-' + Math.random().toString(36).slice(2, 7);
    c.getCurrentChatId = () => c.chatId;
    c.name1 = viewer === 'bryn' ? 'Bryn' : 'Mara';
    c.chatMetadata = { worldscrawl_enabled: true };
    c.saveChat = async () => {};
    c.saveSettingsDebounced = () => {};
    c.updateMessageBlock = () => {};
    c.setExtensionPrompt = (k, t) => { blocks[k] = t; };
    c.generateRaw = async () => '{"place":null,"people":[],"wait":null}';
    ext.settings().flagNpcs = true;
    ext.settings().flagTags = false;
    ext.settings().enabled = true;
    c.chat = [msg(false, 'Opening.', {
        worldscrawl_world: { id: 'riverton', name: 'Riverton' },
        worldscrawl_location: { [viewer]: TAVERN },
        worldscrawl_time: { day: 1, elapsed: 10 * 3600 },
        [NPC.NPC_KEY]: [{ v: 2, type: 'ws_control', control: viewer, swipe: null }],
    })];
    await scene.refreshLivePlaces();
    try {
        return await fn({ c, sv, blocks, hesk, mara, bryn, narrate: async (said, extra = {}) => {
            user(c, said, extra);
            await scene.applyFacts();
            return blocks.worldscrawl_facts ?? '';
        } });
    } finally {
        globalThis.fetch = origFetch;
    }
}

test('P5 secrets, wants, core facts: T2 feeds wants, core facts and cover (never truth); deep focus feeds truth and Who knows what notes', async () => {
    await withCast({}, async ({ narrate }) => {
        const t2 = await narrate('I look at Hesk Varn.');
        assert.match(t2, /Wants: keep the inn out of debt\./);
        assert.match(t2, /Core facts: Widowed eleven years ago\./);
        assert.match(t2, /What they say, not the whole truth: Settled her debts long ago\./);
        assert.doesNotMatch(t2, /Stole forty silver from the guild chest/, 'secret truth must not feed at T2');
        assert.doesNotMatch(t2, /Secrets learned by/, 'old per-person common-ground line is gone');
        assert.match(t2, /Who knows what:/);
        assert.match(t2, /Hesk Varn's secret \(says: "Settled her debts long ago"\): not known to Your character, Bryn\./);
        assert.doesNotMatch(t2, /smuggler hatch/, 'no-cover secret not fed at T2 and unknown to all gets no note');
        assert.match(t2, /Your character's secret \(Carries a forged seal from the magistrate\): not known to Bryn, Hesk Varn\./);

        const deep = await narrate('I ask Hesk Varn why she hides the past.', { worldscrawl_focus: { id: 'hesk', depth: 'deep' } });
        assert.match(deep, /Secrets: Stole forty silver from the guild chest; Hides a smuggler hatch behind the ale casks/);
        assert.match(deep, /Hesk Varn's secret \(Stole forty silver from the guild chest\): not known to Your character, Bryn\./);
        assert.match(deep, /Hesk Varn's secret \(Hides a smuggler hatch behind the ale casks\): not known to Your character, Bryn\./);
        const focusSection = deep.slice(deep.indexOf('More about Hesk Varn'));
        assert.doesNotMatch(focusSection, /Widowed eleven years ago/, 'core fact not duplicated in focus slice');
        assert.match(focusSection, /Keeps a spare key under the loose brick/);
    });
});

test('P5 secrets: background NPC gets no cover, no truth, and no secret note; everyone-knows skips cover and note', async () => {
    await withCast({ brynPlace: SQUARE }, async ({ c, narrate }) => {
        const bg = await narrate('I stare into the fire.');
        assert.doesNotMatch(bg, /Settled her debts long ago/);
        assert.doesNotMatch(bg, /Hesk Varn's secret/);

        c.chat[0].extra[NPC.NPC_KEY].push(
            { v: 2, type: 'npc_reveal', id: 'hesk', secret: 'debt', text: 'Stole forty silver from the guild chest', to: 'mara' },
        );
        const t2 = await narrate('I look at Hesk Varn.');
        assert.doesNotMatch(t2, /Settled her debts long ago/, 'cover skipped when everyone present knows the secret');
        assert.doesNotMatch(t2, /Hesk Varn's secret/, 'secret note skipped when everyone present knows it');
    });
});

test('P5 secrets: partial knowledge (V knows, bystander does not) keeps cover at T2 and splits Who knows what; no-cover secret shows bare note', async () => {
    await withCast({}, async ({ c, narrate }) => {
        c.chat[0].extra[NPC.NPC_KEY].push(
            { v: 2, type: 'npc_reveal', id: 'hesk', secret: 'debt', text: 'Stole forty silver from the guild chest', to: 'mara' },
            { v: 2, type: 'npc_reveal', id: 'hesk', secret: 'cellar', text: 'Hides a smuggler hatch behind the ale casks', to: 'mara' },
        );
        const t2 = await narrate('I look at Hesk Varn.');
        assert.match(t2, /What they say, not the whole truth: Settled her debts long ago\./);
        assert.match(t2, /Hesk Varn's secret \(says: "Settled her debts long ago"\): known to Your character; not known to Bryn\./);
        assert.match(t2, /Hesk Varn's secret: known to Your character; not known to Bryn\./);
        assert.doesNotMatch(t2, /smuggler hatch/, 'no-cover truth must not leak at T2');
    });
});

test('P5 per-character npc_reveal: knownBy is per actor, story cannot undo, editor (by: map) can undo, keeps first, owner always knows, Export drops knownBy', async () => {
    const cast = [
        { ...person({ id: 'hesk', name: 'Hesk', secrets: [{ id: 'debt', text: 'Stole silver', cover: 'Paid up' }] }), ok: true },
        { ...person({ id: 'mara', name: 'Mara' }), ok: true },
        { ...person({ id: 'bryn', name: 'Bryn' }), ok: true },
    ];
    const chat = [
        msg(false, 'm0', { worldscrawl_npc: [
            { v: 2, type: 'npc_reveal', id: 'hesk', secret: 'debt', to: 'bryn', text: 'Stole silver' },
            { v: 2, type: 'npc_reveal', id: 'hesk', secret: 'debt', to: 'missing_actor' },
            { v: 2, type: 'npc_reveal', id: 'hesk', secret: 'no_such', to: 'mara' },
            { v: 2, type: 'npc_reveal', id: 'hesk', secret: 'debt' },
            { v: 2, type: 'npc_reveal', id: 'hesk', secret: 'debt', to: 'hesk' },
        ] }),
        msg(false, 'm1', { worldscrawl_npc: [
            { v: 2, type: 'npc_reveal', id: 'hesk', secret: 'debt', to: 'bryn' },
            { v: 2, type: 'npc_reveal', id: 'hesk', secret: 'debt', to: 'mara' },
            { v: 2, type: 'npc_reveal', id: 'hesk', secret: 'debt', to: 'bryn', known: false },
        ] }),
        msg(false, 'm2', { worldscrawl_npc: [
            { v: 2, type: 'npc_reveal', id: 'hesk', secret: 'debt', to: 'bryn', known: false, by: 'map' },
        ] }),
    ];
    const f0 = NPC.framesOf(chat, 0, cast).at(-1).get('hesk');
    assert.equal(NPC.secretKnown(f0.secrets[0], 'bryn', 'hesk'), true);
    assert.equal(NPC.secretKnown(f0.secrets[0], 'mara', 'hesk'), false, 'known to Bryn is not known to Mara');
    assert.equal(NPC.secretKnown(f0.secrets[0], 'hesk', 'hesk'), true, 'owner always knows');
    assert.equal(NPC.secretKnown(f0.secrets[0], null, 'hesk'), false, 'no default player');
    assert.equal(NPC.secretKnown(f0.secrets[0], undefined, 'hesk'), false, 'undefined knower does not default');
    assert.equal(f0.secrets[0].knownBy.hesk, undefined, 'owner self-reveal is not stored in knownBy');
    assert.equal(f0.secrets[0].knownBy[''], undefined, 'empty to is not stored in knownBy');
    assert.equal(NPC.claimResult(f0, { v: 2, type: 'npc_reveal', id: 'hesk', secret: 'debt', to: 'bryn' }), 'landed');
    assert.equal(NPC.claimResult(f0, { v: 2, type: 'npc_reveal', id: 'hesk', secret: 'debt' }), 'missed');
    assert.equal(NPC.claimResult(f0, { v: 2, type: 'npc_reveal', id: 'hesk', secret: 'no_such', to: 'mara' }), 'missed');

    const f1 = NPC.framesOf(chat, 1, cast).at(-1).get('hesk');
    assert.equal(f1.secrets[0].knownBy.bryn.at, 0, 'later reveal keeps the first');
    assert.equal(NPC.secretKnown(f1.secrets[0], 'bryn', 'hesk'), true, 'story cannot take a reveal back');
    assert.equal(NPC.secretKnown(f1.secrets[0], 'mara', 'hesk'), true);
    assert.equal(NPC.secretKnown(f1.secrets[0], undefined, 'hesk'), false, 'undefined knower does not default to mara');

    const f2 = NPC.framesOf(chat, 2, cast).at(-1).get('hesk');
    assert.equal(NPC.secretKnown(f2.secrets[0], 'bryn', 'hesk'), false, 'map edit takes reveal back');
    assert.equal(NPC.secretKnown(f2.secrets[0], 'mara', 'hesk'), true, 'taking bryn back leaves mara intact');
    assert.equal(NPC.claimResult(f2, { v: 2, type: 'npc_reveal', id: 'hesk', secret: 'debt', to: 'bryn', known: false }), 'landed');

    // Restamping the same secret truth sets its cover (M6a/P5)
    const chatCov = [msg(false, 'm0', { worldscrawl_npc: [{ v: 2, type: 'npc_fact', id: 'hesk', field: 'secrets', text: 'Stole silver', cover: 'Swears she never touched it' }] })];
    const fCov = NPC.framesOf(chatCov, 0, cast).at(-1).get('hesk');
    assert.equal(fCov.secrets[0].cover, 'Swears she never touched it');

    const exp = exportRecord(f1);
    assert.equal(exp.secrets[0].knownBy, undefined);
    assert.deepEqual(exp.secrets[0], { id: 'debt', text: 'Stole silver', cover: 'Paid up' });

    const sum1 = NPC.stampSummary({ v: 2, type: 'npc_reveal', id: 'hesk', secret: 'debt', text: 'Stole silver', to: 'mara' }, 'Hesk', { personName: id => id === 'mara' ? 'Mara' : id });
    assert.equal(sum1, 'Hesk: Mara learned the secret "Stole silver"');
    const sum2 = NPC.stampSummary({ v: 2, type: 'npc_reveal', id: 'hesk', secret: 'debt', text: 'Stole silver', to: 'bryn', known: false }, 'Hesk', { personName: id => id === 'bryn' ? 'Bryn' : id });
    assert.equal(sum2, 'Hesk: Bryn no longer knows the secret "Stole silver"');
});

test('P5 Q3 namedFacts: exact portal trigger, never own name, unknown real name blocked, inspector reason, disguised target tagged (§4.5)', async () => {
    await withCast({
        maraOpts: { relations: { hesk: { attitude: 'friendly', knows: 'named' }, bryn: { attitude: 'indifferent', knows: 'met' } } },
    }, async ({ c, narrate }) => {
        const r1 = await narrate('I ask about Bryn.');
        assert.doesNotMatch(r1, /six copper for cider/, 'unknown real name is not a portal trigger');

        const r2 = await narrate('I ask about the watchman.');
        assert.match(r2, /Also true: The watchman owes her six copper for cider\./, 'unknownAs triggers namedFact and maskText masks Bryn -> the watchman');
        assert.doesNotMatch(r2, /spare key/, 'unrelated non-core fact not pulled');

        const ui = c.chat.length - 1;
        const view = NPC.narratorView(c.chat, ui + 1, [
            { ...person({ id: 'hesk', name: 'Hesk Varn', facts: [{ text: 'Widowed', core: true }, 'Bryn owes her six copper for cider'], schedule: [{ place: TAVERN, activity: 'pouring', from: '00:00', to: '23:59' }] }), ok: true },
            { ...person({ id: 'mara', name: 'Mara', playable: true, relations: { hesk: { knows: 'named' }, bryn: { knows: 'met' } }, schedule: [{ place: TAVERN, activity: 'sitting', from: '00:00', to: '23:59' }] }), ok: true },
            { ...person({ id: 'bryn', name: 'Bryn', unknownAs: 'the watchman', schedule: [{ place: TAVERN, activity: 'on duty', from: '00:00', to: '23:59' }] }), ok: true },
        ], { playerAt: () => TAVERN, exists: () => true, pc: 'Mara', clock: () => ({ elapsed: 10 * 3600, day: 1 }), dayMinutes: 1440, timeAt: () => 10 * 60, dayAt: () => 1 });
        assert.equal(view.listed.find(x => x.id === 'hesk').topical, 'a fact names someone just named');

        const ownFact = NPC.namedFacts(
            { id: 'hesk', name: 'Hesk Varn', facts: ['Hesk Varn keeps a spare key'], core: [] },
            [{ id: 'hesk', name: 'Hesk Varn', relations: {} }, { id: 'mara', name: 'Mara', relations: { hesk: { knows: { state: 'named' } } } }],
            ['I mention Hesk Varn.'],
            'mara'
        );
        assert.deepEqual(ownFact, [], 'own name never triggers own facts');
    });

    await withCast({
        brynOpts: { appearance: { gist: 'tall man', disguise: 'a hooded traveller' } },
    }, async ({ narrate }) => {
        const text = await narrate('Have you seen Bryn around?');
        assert.match(text, /owes her six copper for cider \(doesn't recognise them here\)/);
        assert.doesNotMatch(text, /\(doesn't recognise them here\) \(doesn't recognise them here\)/, 'a named fact tagged in namedFacts is not tagged a second time in npcSlices');
    });
});

test('P5 Ast Probe 1 (§4.4, §7): Hesk unknownAs "the bald smith" + namedFact reads "the bald smith", zero real name outside identity line', async () => {
    await withCast({
        viewer: 'bryn',
        brynOpts: { relations: { mara: { attitude: 'friendly', knows: 'named' }, hesk: { attitude: 'indifferent', knows: 'met' } } },
        heskOpts: { relations: { bryn: { attitude: 'indifferent', knows: 'met' } } },
        maraOpts: {
            facts: [{ text: 'Knows every alley', core: true }, 'Mara owes Hesk Varn forty silver'],
            relations: { bryn: { attitude: 'friendly', knows: 'named' }, hesk: { attitude: 'friendly', knows: 'named' } },
        },
    }, async ({ narrate }) => {
        const text = await narrate('I ask about the bald smith.');
        assert.match(text, /Mara owes the bald smith forty silver/, 'namedFact masked to V label "the bald smith"');
        assert.match(text, /The bald smith is really Hesk Varn, landlady of the Drowned Rat\./, 'identity line carries real name + role');
        assert.match(text, /Name unknown to: Your character\./);
        const stripped = text.split('\n').filter(l => !l.includes('is really Hesk Varn') && !l.includes('their name is Hesk Varn')).join('\n');
        assert.doesNotMatch(stripped, /Hesk Varn/, 'no real name outside the identity line');
    });
});

test('P5 Ast Probe 2 (§4.4, §7): disguised Mara whom V has learned secrets about -> Who knows what note under figure label, no "learned by" line', async () => {
    await withCast({
        viewer: 'bryn',
        brynPlace: TAVERN,
        maraOpts: {
            appearance: { gist: 'wiry woman', disguise: 'a hooded courier' },
            secrets: [{ id: 'letter', text: 'Carries a forged seal', cover: 'Only carries tavern mail' }],
        },
        heskOpts: { schedule: [{ place: SQUARE, activity: 'shopping', from: '00:00', to: '23:59' }] },
    }, async ({ c, narrate }) => {
        c.chat[0].extra[NPC.NPC_KEY].push(
            { v: 2, type: 'npc_reveal', id: 'mara', secret: 'letter', text: 'Carries a forged seal', to: 'bryn' },
        );
        const text = await narrate('I look at the hooded courier.', { worldscrawl_focus: { id: 'mara', depth: 'present' } });
        assert.doesNotMatch(text, /Secrets learned by/, 'no line tying the figure to V knowledge');
        assert.match(text, /Who knows what:/);
        assert.match(text, /A hooded courier is really Mara, courier\./);
        assert.match(text, /A hooded courier's secret \(says: "Only carries tavern mail"\): known to Your character\./);
    });
});

test('P5 tracker: listedPeople lists all secrets with [id]; reveal defaults to V, supports "here" and handles, skips repeat/unknown with secret text', async () => {
    await withCast({}, async ({ c }) => {
        const idx = reply(c, 'Hesk confesses she stole forty silver from the guild chest.');
        const listed = scene.listedPeople(c.chat, idx, TAVERN);
        const heskRow = listed.find(p => p.npcId === 'hesk');
        assert.ok(heskRow.secrets.some(s => s.key === 'debt' && s.text.includes('Stole forty silver')));
        const lines = trackerPeopleLines(listed, 'Mara');
        assert.match(lines, /Secrets: \[debt\] Stole forty silver from the guild chest; \[cellar\] Hides a smuggler hatch/);

        const parsed1 = readTrackerAnswer(JSON.stringify({ place: null, people: [{ id: heskRow.id, action: 'reveal', secret: '  debt  ' }] }));
        assert.equal(parsed1.people.length, 1);
        assert.equal(parsed1.people[0].secret, 'debt');
        await applyTrackerResult(idx, parsed1);
        const stamps1 = (c.chat[idx].extra.worldscrawl_npc ?? []).filter(s => s.type === 'npc_reveal');
        assert.equal(stamps1.length, 1);
        assert.equal(stamps1[0].to, 'mara');
        assert.equal(stamps1[0].text, 'Stole forty silver from the guild chest');

        const idx2 = reply(c, 'She blurts it out in front of Bryn too.');
        const parsed2 = readTrackerAnswer(JSON.stringify({ place: null, people: [
            { id: heskRow.id, action: 'reveal', secret: 'debt', to: 'here' },
            { id: heskRow.id, action: 'reveal', secret: 'nonexistent' },
        ] }));
        await applyTrackerResult(idx2, parsed2);
        const stamps2 = (c.chat[idx2].extra.worldscrawl_npc ?? []).filter(s => s.type === 'npc_reveal');
        assert.equal(stamps2.length, 1, 'only Bryn gets stamped; Mara was already known');
        assert.equal(stamps2[0].to, 'bryn');
        const rawCalls = c.chat[idx2].extra.worldscrawl_calls; const notes = Array.isArray(rawCalls) ? rawCalls : Object.values(rawCalls ?? {}).flat();
        assert.ok(notes.some(n => n.kind === 'npc_reveal' && n.status === 'skipped' && n.reason.includes('Mara already knows') && n.reason.includes('Stole forty silver')));
        assert.ok(notes.some(n => n.kind === 'npc_reveal' && n.status === 'skipped' && n.reason.includes('no such secret "nonexistent"')));

        const parsedEmpty = readTrackerAnswer(JSON.stringify({ place: null, people: [{ id: heskRow.id, action: 'reveal' }] }));
        assert.equal(parsedEmpty.people.length, 0);
    });
});

test('P5 Cast editor & validation: auto-id, duplicate-id message, Known to multi-pick, Ast colliding-key refusal, cover clear reported, tierPreview', async () => {
    const dup = person({ id: 'x', name: 'X', secrets: [{ text: 'Hides a key' }, { text: 'Hides a key!' }] });
    const vDup = validateRecord(dup, 'x.json');
    assert.equal(vDup.ok, false);
    assert.ok((vDup.problems ?? []).some(e => e.includes('give one of them an id')), (vDup.problems ?? []).join('; '));

    const fDup = formFromRecord(dup);
    const probs = formProblems(fDup);
    assert.ok(Object.values(probs).some(m => m.includes('give one of them an id')));

    const auto = recordFromForm(formFromRecord(person({ id: 'y', name: 'Y', secrets: [{ text: 'Stole the kettle', cover: 'Bought it' }] })));
    assert.equal(auto.secrets[0].id, 'stole_the_kettle');
    assert.equal(secretKey({ text: '   ' }), 'secret');

    setSelf('mara');
    const play = {
        id: 'hesk', name: 'Hesk',
        record: person({ id: 'hesk', name: 'Hesk', secrets: [{ id: 'stole_the_kettle', text: 'Stole the kettle', cover: 'Bought it' }] }),
        secrets: [{ id: 'stole_the_kettle', text: 'Stole the kettle', cover: 'Bought it', knownBy: { bryn: { at: 0, by: 'the story' } } }],
        relations: {},
    };
    const seed = formFromPlay(play);
    assert.deepEqual(seed.secrets[0].knownBy, ['bryn']);

    const edited = structuredClone(seed);
    edited.secrets[0].cover = '';
    edited.secrets[0].knownBy = ['mara'];
    edited.secrets.push({ id: '', text: 'Stole the kettle!', cover: 'Borrowed it', knownBy: ['mara'] });
    const { stamps, cannot } = chatStamps(seed, edited, { nameOf: id => ({ mara: 'Mara', bryn: 'Bryn' }[id] || id) });
    assert.ok(cannot.some(c => c.includes('clear the cover')));
    assert.ok(cannot.some(c => c.includes('collides with another secret')), 'Ast nit: colliding new secret refused');
    const reveals = stamps.filter(s => s.type === 'npc_reveal');
    assert.equal(reveals.length, 2);
    assert.ok(reveals.some(s => s.to === 'mara' && s.known === true && s.text === 'Stole the kettle'));
    assert.ok(reveals.some(s => s.to === 'bryn' && s.known === false && s.text === 'Stole the kettle'));
    const lines = chatStampLines(reveals, id => ({ mara: 'Mara', bryn: 'Bryn' }[id] || id));
    assert.ok(lines.includes('you know the secret "Stole the kettle"'), 'shows secret text, not key');
    assert.ok(lines.includes('Bryn no longer knows the secret "Stole the kettle"'));

    await withCast({}, async ({ c }) => {
        const doc = makeDoc(); globalThis.document = doc;
        let sentEdit = null;
        const heskRec = person({ id: 'hesk', name: 'Hesk Varn', secrets: [{ id: 'debt', text: 'Stole forty silver', cover: 'Paid up' }], schedule: [] });
        const playHesk = {
            id: 'hesk', name: 'Hesk Varn', gist: heskRec.identity.gist,
            record: heskRec,
            secrets: [{ id: 'debt', text: 'Stole forty silver', cover: 'Paid up' }],
            relations: {}, stamps: [],
        };
        const playMara = { id: 'mara', name: 'Mara', record: person({ id: 'mara', name: 'Mara' }), relations: {}, stamps: [] };
        const playBryn = { id: 'bryn', name: 'Bryn', record: person({ id: 'bryn', name: 'Bryn' }), relations: {}, stamps: [] };
        const panel = castPanel(doc, {
            load: async () => ({
                world: 'riverton',
                npcs: [
                    { ...playHesk.record, gist: playHesk.record.identity.gist, ok: true, schedule: [] },
                    { ...playMara.record, gist: playMara.record.identity.gist, ok: true, schedule: [] },
                    { ...playBryn.record, gist: playBryn.record.identity.gist, ok: true, schedule: [] },
                ],
            }),
            outline: async () => null,
            play: () => [playHesk, playMara, playBryn],
            placeName: a => a,
            chatAt: () => ({ msg: 0, swipe: 0 }),
            chatEdit: async (id, stamps, at) => { sentEdit = { id, stamps, at }; return { ok: true }; },
        });
        await panel.refresh();
        panel.selectId('hesk');
        await new Promise(r => setTimeout(r, 10));
        const editBtn = [...panel.el.querySelectorAll('button')].find(b => b.textContent.trim() === 'Edit');
        assert.ok(editBtn, 'Edit button present');
        editBtn.click();
        await new Promise(r => setTimeout(r, 10));
        const knowerBoxes = [...panel.el.querySelectorAll('input.cf-secret-knower')];
        assert.equal(knowerBoxes.length, 2, 'Known to checkboxes for Mara and Bryn (not Hesk herself)');
        assert.deepEqual(knowerBoxes.map(b => b.getAttribute('data-who')).sort(), ['bryn', 'mara']);
        const maraBox = knowerBoxes.find(b => b.getAttribute('data-who') === 'mara');
        maraBox.checked = true;
        maraBox.dispatchEvent({ type: 'change', target: maraBox });
        const saveBtn = panel.el.querySelector('.cast-save');
        assert.ok(saveBtn, 'Save in this chat button present');
        if (saveBtn.disabled) throw new Error('saveBtn disabled; bad: ' + [...panel.el.querySelectorAll('.bad')].map(e => e.textContent).join(' || '));
        saveBtn.click();
        await new Promise(r => setTimeout(r, 10));
        const confirmBtn = panel.el.querySelector('.cast-confirm');
        assert.ok(confirmBtn, 'Confirm button shown in review step');
        confirmBtn.click();
        await new Promise(r => setTimeout(r, 10));
        assert.ok(sentEdit, 'chatEdit called');
        assert.ok(sentEdit.stamps.some(s => s.type === 'npc_reveal' && s.secret === 'debt' && s.to === 'mara' && s.known === true));
        // Feed those stamps into the real npcChatEdit handler
        const editRes = await scene.npcChatEdit({ chatId: c.chatId, id: 'hesk', msg: c.chat.length - 1, swipe: 0, stamps: sentEdit.stamps });
        assert.equal(editRes.ok, true, 'npcChatEdit accepts npc_reveal');
        const stamped = (c.chat.at(-1).extra[NPC.NPC_KEY] ?? []).filter(s => s.type === 'npc_reveal');
        assert.ok(stamped.some(s => s.id === 'hesk' && s.secret === 'debt' && s.to === 'mara' && s.by === 'map'));
    });

    const pCast = [
        validateRecord(person({ id: 'hesk', name: 'Hesk', wants: 'stay solvent', facts: [{ text: 'Widowed young', core: true }, 'Keeps a spare key'], secrets: [{ id: 'debt', text: 'Stole silver', cover: 'Paid every copper' }] }), 'hesk.json'),
        validateRecord(person({ id: 'mara', name: 'Mara', relations: { hesk: { knows: 'named' } } }), 'mara.json'),
    ];
    const pFrame = NPC.framesOf([msg(false, 'm0')], 0, pCast).at(-1);
    const previewHesk = NPC.previewPerson(pFrame, 'hesk', 'mara');
    const pv = NPC.tierPreview(previewHesk, { people: [...pFrame.values()], pc: 'Mara', viewer: 'mara' });
    const eng = pv.views.find(v => v.key === 'engaged');
    const dp = pv.views.find(v => v.key === 'deep');
    assert.match(eng.present, /Wants: stay solvent\./);
    assert.match(eng.present, /Core facts: Widowed young\./);
    assert.match(eng.present, /What they say, not the whole truth: Paid every copper\./);
    assert.doesNotMatch(eng.present, /Stole silver/);
    assert.match(dp.focus, /Secrets: Stole silver/);
});

test('P5 knowledgeBlock soft cap: protagonist secret notes are never dropped, NPC secret notes drop at engaged priority', () => {
    const v = {
        id: 'mara', name: 'Mara', role: 'courier',
        secrets: [{ id: 's1', text: 'Carries a forged seal from the magistrate', cover: 'Mail' }],
        relations: {},
    };
    const npcs = [];
    for (let i = 1; i <= 9; i++) {
        npcs.push({
            id: 'n' + i, name: 'Npc' + i, unknownAs: 'stranger ' + i, role: 'guest',
            secrets: [{ id: 'sec' + i, text: 'Secret truth ' + i, cover: 'Cover story ' + i }],
            relations: {},
        });
        v.relations['n' + i] = { knows: { state: 'named' } };
        npcs[i - 1].relations.mara = { knows: { state: 'named' } };
    }
    const tiers = Object.fromEntries(npcs.map(n => [n.id, { tier: 'engaged' }]));
    const dropped = [];
    const block = NPC.knowledgeBlock({
        present: npcs, protagonist: v, viewer: 'mara', people: [v, ...npcs], tiers,
        onDrop: line => dropped.push(line),
    });
    assert.ok(dropped.length >= 2, 'soft cap dropped excess engaged NPC secret notes');
    assert.match(block, /Your character's secret \(Carries a forged seal from the magistrate\)/, 'protagonist secret note is never dropped');
});


const callNotes = m => { const r = m.extra?.worldscrawl_calls; return Array.isArray(r) ? r : Object.values(r ?? {}).flat(); };

test('P5 Ast R1 #1: a fact naming disguised V is tagged (doesn\'t recognise them here) for an unseeing NPC across core, [lore], named, focused and deep; untagged once they see through V', async () => {
    const heskFacts = [
        { text: 'Owes Mara three silver for a delivery', core: true },
        'Mara sleeps in the loft on market nights',
        'Keeps a spare key under the loose brick',
    ];
    const TAG = " (doesn't recognise them here)";
    const unmask = async c => {
        reply(c, 'Hesk pulls back the hood and sees who it is.', { [NPC.NPC_KEY]: [{ v: 2, type: 'npc_unmask', id: 'mara', who: 'hesk', value: true }] });
        await scene.refreshLivePlaces();
    };
    for (const sees of [false, true]) {
        await withCast({
            maraOpts: { appearance: { gist: 'wiry woman', disguise: 'a hooded courier' } },
            heskOpts: { facts: heskFacts },
        }, async ({ c, narrate }) => {
            if (sees) await unmask(c);
            const check = (label, text, fact, where) => {
                const line = text.split('\n').find((l, i, L) => where(l, i, L) && l.includes(fact));
                assert.ok(line, label + ' (sees=' + sees + '): fact "' + fact + '" is fed:\n' + text);
                if (sees) assert.ok(!line.includes(fact + TAG), label + ': untagged once Hesk sees through Mara:\n' + line);
                else assert.ok(line.includes(fact + TAG), label + ': tagged while Hesk does not see through disguised Mara:\n' + line);
                assert.ok(!text.includes(TAG.trim() + ' ' + TAG.trim()), label + ': tag never doubled');
            };
            check('core facts (T2)', await narrate('I ask Hesk about her debts.'), 'Owes Mara three silver for a delivery', l => l.startsWith('Hesk') && l.includes('Core facts:'));
            check('[lore] topical facts', await narrate('I ask Bryn about the weather.', { worldscrawl_lore: [{ swipe: 0, place: 'Hesk', level: '', source: 'bracket' }] }), 'Mara sleeps in the loft on market nights', l => l.startsWith('Hesk') && l.includes('Also true:'));
            check('focused depth', await narrate('I ask Hesk how her day is going.'), 'Mara sleeps in the loft on market nights', (l, i, L) => l.startsWith('Known facts:') && L.slice(0, i).some(x => x.startsWith('More about Hesk')));
            check('deep depth', await narrate("Tell me about Hesk's past."), 'Mara sleeps in the loft on market nights', (l, i, L) => l.startsWith('Known facts:') && L.slice(0, i).some(x => x.startsWith('More about Hesk')) && L.some(x => x.startsWith('Secrets:')));
        });
    }
    // Named facts (Q3): no lore request, Hesk not in focus, the player's line names Mara.
    for (const sees of [false, true]) {
        await withCast({
            maraOpts: { appearance: { gist: 'wiry woman', disguise: 'a hooded courier' } },
            heskOpts: { facts: heskFacts },
        }, async ({ c, narrate }) => {
            if (sees) await unmask(c);
            const text = await narrate('I ask Bryn whether Mara paid her tab.');
            const line = text.split('\n').find(l => l.startsWith('Hesk') && l.includes('Also true'));
            assert.ok(line, 'named facts (sees=' + sees + "): Hesk's named fact is fed:\n" + text);
            assert.ok(line.includes('Mara sleeps in the loft on market nights'), line);
            if (sees) assert.doesNotMatch(line, /doesn't recognise them here/, 'named facts untagged once Hesk sees through Mara: ' + line);
            else assert.match(line, /Mara sleeps in the loft on market nights \(doesn't recognise them here\)/, 'named facts tagged: ' + line);
        });
    }
});

test('P5 Ast R1 #2: same-turn reveals "here" + explicit handle stamp one npc_reveal per (target, secret, knower); an unresolved "to" logs a skipped Activity note', async () => {
    await withCast({}, async ({ c }) => {
        const idx = reply(c, 'Hesk confesses the guild chest theft to everyone, and Bryn hears it too.');
        const listed = scene.listedPeople(c.chat, idx, TAVERN);
        const heskRow = listed.find(p => p.npcId === 'hesk');
        const parsed = readTrackerAnswer(JSON.stringify({ place: null, people: [
            { id: heskRow.id, action: 'reveal', secret: 'debt', to: 'here' },
            { id: heskRow.id, action: 'reveal', secret: 'debt', to: 'bryn' },
            { id: heskRow.id, action: 'reveal', secret: 'debt', to: 'mara' },
        ] }));
        await applyTrackerResult(idx, parsed);
        const stamps = (c.chat[idx].extra.worldscrawl_npc ?? []).filter(s => s.type === 'npc_reveal');
        const keys = stamps.map(s => [s.id, s.secret, s.to].join('|'));
        assert.deepEqual([...keys].sort(), ['hesk|debt|bryn', 'hesk|debt|mara'], 'one stamp per (target, secret, knower): ' + JSON.stringify(keys));
    });
    await withCast({}, async ({ c }) => {
        const idx = reply(c, 'Hesk tells someone about the cellar.');
        const listed = scene.listedPeople(c.chat, idx, TAVERN);
        const heskRow = listed.find(p => p.npcId === 'hesk');
        const parsed = readTrackerAnswer(JSON.stringify({ place: null, people: [
            { id: heskRow.id, action: 'reveal', secret: 'cellar', to: 'you' },
        ] }));
        await applyTrackerResult(idx, parsed);
        const stamps = (c.chat[idx].extra.worldscrawl_npc ?? []).filter(s => s.type === 'npc_reveal');
        const notes = callNotes(c.chat[idx]);
        const unresolved = notes.filter(n => n.kind === 'npc_reveal' && n.status === 'skipped' && /no saved person matched "you" \(to\)/.test(n.reason));
        assert.equal(stamps.length, 0, 'unresolved "you" stamps nothing');
        assert.equal(unresolved.length, 1, 'unresolved "you" is logged as skipped: ' + JSON.stringify(notes));
    });
});
