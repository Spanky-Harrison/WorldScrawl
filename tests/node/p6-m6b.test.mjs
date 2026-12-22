// Protagonist rework P6 (M6b): status (alive/dead/missing), temporary conditions with clock expiry,
// short-term agenda (T2 + protagonist + T1 for disguised people), and the #11 hearing gate for name crediting.
import './ststub.mjs';
import './useprompts.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { clientDir, RIVERTON, TAVERN, SQUARE, tmpPath, copytree, write } from './helpers.mjs';
import { person } from './fixtures/hesk.v2.mjs';
import * as ext from '../../extension/index.js';
import * as NPC from '../../extension/npc.mjs';
import * as scene from '../../extension/scene.mjs';
import { canHear, configureNames, handleOf, judgeLearn, knows } from '../../extension/names.mjs';
import { trackerPeopleLines, readTrackerAnswer } from '../../extension/tracker.mjs';
import { applyTrackerResult } from '../../extension/discovery.mjs';
import { rememberWorlds, loadCalendar } from '../../extension/clock.mjs';
import { validateRecord } from '../../plugin/npc.mjs';
import { CAPS, NPC_STATUSES, authorRecord, conditionBlocksHearing, condKey, exportRecord } from '../../plugin/shared/npc.mjs';
import { setSelf, formFromPlay, formFromRecord, formProblems, chatStamps, chatStampLines, markersByPlace, recordFromForm } from '../../plugin/ui/castdata.mjs';

await loadCalendar();

const msg = (is_user, mes, extra = {}) => ({ is_user, mes, swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: 'm' + Math.random().toString(36).slice(2, 7), ...extra } });
const reply = (c, mes, extra = {}) => { c.chat.push(msg(false, mes, extra)); return c.chat.length - 1; };
const user = (c, mes, extra = {}) => { c.chat.push(msg(true, mes, { worldscrawl_intent_checked: true, ...extra })); return c.chat.length - 1; };

async function withCast({
    heskOpts = {}, maraOpts = {}, brynOpts = {},
    brynPlace = TAVERN, viewer = 'mara',
} = {}, fn) {
    const d = tmpPath();
    copytree(path.dirname(RIVERTON), d);
    const mergeNpc = (base, opts) => ({ ...base, ...opts, ...(opts.personality ? { personality: { ...(base.personality ?? {}), ...opts.personality } } : {}) });
    const hesk = mergeNpc(person({
        id: 'hesk', name: 'Hesk Varn', pronouns: 'she', role: 'landlady of the Drowned Rat',
        unknownAs: 'the bald smith', aliases: ['Red Hesk'],
        wants: 'keep the inn out of debt',
        schedule: [{ place: TAVERN, activity: 'wiping the bar', from: '00:00', to: '23:59' }],
    }), heskOpts);
    const mara = mergeNpc(person({
        id: 'mara', name: 'Mara Kell', pronouns: 'she', role: 'traveller',
        unknownAs: 'the hooded courier', playable: true,
        schedule: [{ place: TAVERN, activity: 'sitting by the hearth', from: '00:00', to: '23:59' }],
    }), maraOpts);
    const bryn = mergeNpc(person({
        id: 'bryn', name: 'Bryn Cole', pronouns: 'he', role: 'regular',
        unknownAs: 'the quiet regular',
        schedule: [{ place: brynPlace, activity: 'nursing an ale', from: '00:00', to: '23:59' }],
    }), brynOpts);
    const castDir = path.join(d, 'riverton', 'cast');
    write(path.join(castDir, 'hesk.json'), JSON.stringify(hesk, null, 2));
    write(path.join(castDir, 'mara.json'), JSON.stringify(mara, null, 2));
    write(path.join(castDir, 'bryn.json'), JSON.stringify(bryn, null, 2));
    const sv = clientDir(d);
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url, opt = {}) => {
        const u = String(url).replace(/^\/api\/plugins\/worldscrawl/, '');
        const r = opt.method === 'POST' ? sv.post(u, opt.body ? JSON.parse(opt.body) : {}) : sv.get(u);
        return { ok: r.status_code < 400, status: r.status_code, headers: { get: k => r.headers.get(k) }, json: async () => r.json() };
    };
    rememberWorlds(sv.get('/worlds').json());
    const c = globalThis.SillyTavern.getContext();
    const blocks = {};
    c.chatId = 'p6-' + Math.random().toString(36).slice(2, 7);
    c.getCurrentChatId = () => c.chatId;
    c.name1 = 'Mara';
    c.chatMetadata = { worldscrawl_enabled: true };
    c.saveChat = async () => {};
    c.saveSettingsDebounced = () => {};
    c.updateMessageBlock = () => {};
    c.setExtensionPrompt = (k, t) => { blocks[k] = t; };
    c.generateRaw = async () => '{"place":null,"people":[],"wait":null}';
    ext.settings().flagNpcs = true;
    ext.settings().flagTags = false;
    ext.settings().enabled = true;
    c.chat = [msg(false, 'The fire crackles in the Common Room.', {
        worldscrawl_world: { id: 'riverton', name: 'Riverton' },
        worldscrawl_location: { ...(viewer && viewer !== false ? { [viewer]: TAVERN } : {}), hesk: TAVERN, mara: TAVERN, bryn: brynPlace },
        worldscrawl_time: { day: 1, elapsed: 10 * 3600 },
        [NPC.NPC_KEY]: [{ v: 2, type: 'ws_control', control: viewer === false ? null : viewer, swipe: null }],
    })];
    await scene.refreshLivePlaces();
    try {
        await fn(c, blocks);
    } finally {
        globalThis.fetch = origFetch;
    }
}

// 1. Shared schema, validation, export, and hearing helpers
test('P6 schema: validateRecord accepts status, statusReason, personality.agenda, conditions and rejects invalid values', () => {
    const ok = validateRecord({
        ...person({ id: 'hesk', name: 'Hesk Varn' }),
        status: 'missing',
        statusReason: 'vanished from the smithy',
        personality: { wants: 'survive', agenda: 'slip out before dawn' },
        conditions: [
            'sprained ankle',
            { id: 'earplugs', text: 'wearing wax earplugs', cantHear: true, lasts: 45 },
        ],
    }, { file: 'hesk.json' });
    assert.equal(ok.ok, true, ok.problems.join('; '));
    assert.equal(ok.status, 'missing');
    assert.equal(ok.statusReason, 'vanished from the smithy');
    assert.equal(ok.agenda, 'slip out before dawn');
    assert.equal(ok.conditions.length, 2);
    assert.equal(ok.conditions[0].id, 'sprained-ankle');
    assert.equal(ok.conditions[1].cantHear, true);
    assert.equal(ok.conditions[1].lasts, 45);

    const badStatus = validateRecord({ ...person({ id: 'hesk', name: 'Hesk' }), status: 'ghost' }, { file: 'hesk.json' });
    assert.equal(badStatus.ok, false);
    assert.ok(badStatus.problems.some(p => p.includes('status must be one of')));

    const badAgenda = validateRecord({ ...person({ id: 'hesk', name: 'Hesk' }), personality: { agenda: 'x'.repeat(CAPS.agenda + 1) } }, { file: 'hesk.json' });
    assert.equal(badAgenda.ok, false);

    const badCondLasts = validateRecord({ ...person({ id: 'hesk', name: 'Hesk' }), conditions: [{ text: 'asleep', lasts: -5 }] }, { file: 'hesk.json' });
    assert.equal(badCondLasts.ok, false);

    const emptyCond = validateRecord({ ...person({ id: 'hesk', name: 'Hesk' }), conditions: [''] }, { file: 'hesk.json' });
    assert.equal(emptyCond.ok, false);
});

test('P6 exportRecord & authorRecord: omit alive status, keep authored vs play-time with includePlay', () => {
    const folded = {
        id: 'hesk', name: 'Hesk Varn', gist: 'stern',
        status: 'dead', baseStatus: 'alive', statusReason: 'fell in battle', baseStatusReason: '',
        agenda: 'escape the cellar', baseAgenda: 'guard the ledger',
        conditions: [{ id: 'unconscious', text: 'unconscious', lasts: 30 }],
        baseConditions: [],
        facts: [], secrets: [], relations: {}, castRelations: {}, schedule: [],
    };
    const authored = exportRecord(folded, { includePlay: false });
    assert.equal(authored.status, undefined, 'play-time death does not leak without includePlay');
    assert.equal(authored.personality?.agenda, 'guard the ledger', 'keeps baseAgenda without includePlay');
    assert.equal(authored.conditions, undefined, 'play-time conditions stay out without includePlay');

    const withPlay = exportRecord(folded, { includePlay: true });
    assert.equal(withPlay.status, 'dead');
    assert.equal(withPlay.statusReason, 'fell in battle');
    assert.equal(withPlay.personality?.agenda, 'escape the cellar');
    assert.equal(withPlay.conditions?.length, 1);
    assert.equal(withPlay.conditions[0].text, 'unconscious');

    // Authored missing status round-trips even without includePlay
    const authoredMissing = authorRecord({ ...folded, status: 'missing', baseStatus: 'missing', statusReason: 'gone', baseStatusReason: 'gone' }, { includePlay: false });
    assert.equal(authoredMissing.status, 'missing');
    assert.equal(authoredMissing.statusReason, 'gone');
});

test('P6 canHear & conditionBlocksHearing: detects hearing blockers, respects cantHear override, blocks dead/missing', () => {
    for (const phrase of ['unconscious', 'asleep', 'sleeping', 'knocked out', 'out cold', 'passed out', 'deaf', 'deafened by the blast', 'gagged', 'too far to hear', 'out of earshot']) {
        assert.equal(conditionBlocksHearing({ text: phrase }), true, `expected "${phrase}" to block hearing`);
        assert.equal(canHear({ status: 'alive', conditions: [{ text: phrase }] }), false);
    }
    for (const benign of ['sprained ankle', 'drunk', 'bound to a chair', 'bleeding shoulder']) {
        assert.equal(conditionBlocksHearing({ text: benign }), false, `expected "${benign}" NOT to block hearing`);
        assert.equal(canHear({ status: 'alive', conditions: [{ text: benign }] }), true);
    }
    assert.equal(canHear({ status: 'alive', conditions: [{ text: 'wearing wax earplugs', cantHear: true }] }), false);
    assert.equal(canHear({ status: 'alive', conditions: [{ text: 'gagged', cantHear: false }] }), true);
    assert.equal(canHear({ status: 'dead', conditions: [] }), false);
    assert.equal(canHear({ status: 'missing', conditions: [] }), false);
    assert.equal(canHear({ status: 'alive', conditions: [] }), true);
});

// 2. Stamps, folding, expiry, and summaries
test('P6 stamps & folding: npc_status, npc_agenda, npc_condition, npc_condition_end, timed expiry, and stampSummary', () => {
    const rec = validateRecord(person({ id: 'hesk', name: 'Hesk Varn', schedule: [{ place: TAVERN, activity: 'wiping', from: '00:00', to: '23:59' }] }), { file: 'hesk.json' });
    const chat = [
        msg(false, 'Start.'),
        msg(false, 'Turn 1.', {
            worldscrawl_npc: [
                { v: 2, type: 'npc_follow', id: 'hesk', who: 'mara' },
                { v: 2, type: 'npc_agenda', id: 'hesk', text: 'find the brass key' },
                { v: 2, type: 'npc_condition', id: 'hesk', text: 'unconscious', lasts: 30 },
                { v: 2, type: 'npc_condition', id: 'hesk', text: 'sprained ankle' },
            ],
        }),
        msg(false, 'Turn 2 (after 29m).'),
        msg(false, 'Turn 3 (after 30m: unconscious expires).'),
        msg(false, 'Turn 4 (end sprained ankle, clear agenda).', {
            worldscrawl_npc: [
                { v: 2, type: 'npc_condition_end', id: 'hesk', text: 'sprained' },
                { v: 2, type: 'npc_agenda', id: 'hesk', text: '' },
            ],
        }),
        msg(false, 'Turn 5 (status dead clears follow).', {
            worldscrawl_npc: [
                { v: 2, type: 'npc_follow', id: 'hesk', who: 'mara' },
                { v: 2, type: 'npc_status', id: 'hesk', status: 'dead', reason: 'collapsed in the fire' },
            ],
        }),
    ];
    const times = [0, 0, 1740, 1800, 1860, 1920];
    const frames = NPC.framesOf(chat, chat.length - 1, [rec], i => ({ elapsed: times[i] }));

    // Turn 1: agenda set, 2 conditions active, following mara
    const f1 = frames[1].get('hesk');
    assert.equal(f1.agenda, 'find the brass key');
    assert.equal(f1.conditions.length, 2);
    assert.equal(f1.following?.who, 'mara');

    // Turn 2 (29m): timed condition still active
    assert.equal(frames[2].get('hesk').conditions.length, 2);

    // Turn 3 (30m): timed condition expired, untimed sprained ankle stays
    const f3 = frames[3].get('hesk');
    assert.deepEqual(f3.conditions.map(c => c.text), ['sprained ankle']);

    // Turn 4: sprained ankle cleared by substring, agenda cleared
    const f4 = frames[4].get('hesk');
    assert.equal(f4.conditions.length, 0);
    assert.equal(f4.agenda, '');

    // Turn 5: dead clears following
    const f5 = frames[5].get('hesk');
    assert.equal(f5.status, 'dead');
    assert.equal(f5.statusReason, 'collapsed in the fire');
    assert.equal(f5.following, null);

    // Wildcard condition_end clears all
    const chatAll = [
        msg(false, 'Start', { worldscrawl_npc: [{ v: 2, type: 'npc_condition', id: 'hesk', text: 'asleep' }, { v: 2, type: 'npc_condition', id: 'hesk', text: 'bound' }] }),
        msg(false, 'Clear all', { worldscrawl_npc: [{ v: 2, type: 'npc_condition_end', id: 'hesk', condId: '*' }] }),
    ];
    assert.equal(NPC.framesOf(chatAll, 1, [rec]).at(-1).get('hesk').conditions.length, 0);

    // stampSummary
    assert.match(NPC.stampSummary({ v: 2, type: 'npc_status', id: 'hesk', status: 'missing', reason: 'vanished' }, 'Hesk'), /status — missing \(vanished\)/);
    assert.match(NPC.stampSummary({ v: 2, type: 'npc_agenda', id: 'hesk', text: 'steal the map' }, 'Hesk'), /agenda — steal the map/);
    assert.match(NPC.stampSummary({ v: 2, type: 'npc_agenda', id: 'hesk', text: '' }, 'Hesk'), /agenda cleared/);
    assert.match(NPC.stampSummary({ v: 2, type: 'npc_condition', id: 'hesk', text: 'unconscious', lasts: 30 }, 'Hesk'), /condition — unconscious \(for 30m\)/);
    assert.match(NPC.stampSummary({ v: 2, type: 'npc_condition_end', id: 'hesk', text: 'unconscious' }, 'Hesk'), /condition ended — unconscious/);
    assert.match(NPC.stampSummary({ v: 2, type: 'npc_condition_end', id: 'hesk', condId: '*' }, 'Hesk'), /all conditions cleared/);
});

// 3. Presence, absence, followers, and [find] for dead/missing NPCs
test('P6 status presence: dead/missing NPCs leave presentAt & followersAt, fail judgeFound, and show status line in absentAt', () => {
    const hesk = validateRecord(person({ id: 'hesk', name: 'Hesk Varn', schedule: [{ place: TAVERN, activity: 'wiping', from: '00:00', to: '23:59' }] }), { file: 'hesk.json' });
    const mara = validateRecord(person({ id: 'mara', name: 'Mara Kell', schedule: [{ place: TAVERN, activity: 'sitting', from: '00:00', to: '23:59' }] }), { file: 'mara.json' });
    const chat = [
        msg(false, 'Greeting.', { worldscrawl_control: 'mara' }),
        msg(false, 'Hesk joins.', { worldscrawl_npc: [{ v: 2, type: 'npc_follow', id: 'hesk', who: 'mara' }] }),
        msg(false, 'Hesk vanishes.', { worldscrawl_npc: [{ v: 2, type: 'npc_status', id: 'hesk', status: 'missing', reason: 'taken in the night' }] }),
    ];
    const env = { playerAt: () => TAVERN, actorAt: () => TAVERN, clock: () => ({ minutes: 600, elapsed: 0, day: 1 }), exists: () => true, names: a => a };

    // Before status change: Hesk is present and following
    assert.ok(NPC.presentAt(chat, 1, [hesk, mara], env).some(p => p.id === 'hesk'));
    assert.equal(NPC.followersAt(chat, 1, [hesk, mara]).length, 1);

    // After status change: Hesk is excluded from presentAt and followersAt, appears in absentAt with status line
    const present = NPC.presentAt(chat, 2, [hesk, mara], env);
    assert.equal(present.some(p => p.id === 'hesk'), false);
    assert.equal(NPC.followersAt(chat, 2, [hesk, mara]).length, 0);

    const absent = NPC.absentAt(chat, 2, [hesk, mara], env, { present });
    assert.ok(absent.some(line => /Hesk Varn is missing \(taken in the night\)\./.test(line)), `got absent: ${absent.join(' | ')}`);

    // judgeFound refuses dead/missing
    const liveHesk = NPC.npcAt(chat, 2, [hesk, mara], 'hesk');
    const jf = NPC.judgeFound(liveHesk, { minutes: 600, elapsed: 0, day: 1 }, TAVERN, env, { at: 2 });
    assert.equal(jf.ok, false);
    assert.match(jf.reason, /missing/);
});

// 4. Narration feeding: T1 conditions, T2 agenda, disguised T1 agenda, protagonistEntry, Director mode
test('P6 narration: T1 feeds conditions, T2 feeds agenda, disguised T1 feeds agenda once, protagonistEntry feeds status/conditions/agenda', () => {
    const hesk = {
        id: 'hesk', name: 'Hesk Varn', unknownAs: 'the bald smith', gist: 'stern', looks: 'broad',
        status: 'alive', agenda: 'slip the ledger out before dusk', wants: 'keep the inn',
        conditions: [{ id: 'limping', text: 'limping badly' }],
        relations: {}, secrets: [], facts: [], core: [], memory: [],
    };
    const spy = {
        id: 'spy', name: 'Sera Vane', unknownAs: 'the pale woman', gist: 'cautious', looks: 'hooded',
        status: 'alive', agenda: 'eavesdrop on the captain', appearance: { disguise: 'a kitchen maid' },
        conditions: [], relations: {}, secrets: [], facts: [], core: [], memory: [],
    };
    configureNames({
        self: () => 'mara', director: () => false,
        figure: (p) => (p?.appearance?.disguise ? { label: p.appearance.disguise, word: 'disguise', inView: false } : null),
    });
    try {
        // Undisguised Hesk at T1: gets Conditions, does NOT get Agenda
        const t1 = NPC.npcSlices([hesk, spy], {}, {
            tiers: { hesk: { tier: 'present' }, spy: { tier: 'present' } },
            people: [hesk, spy], viewer: 'mara',
        });
        assert.match(t1.npcs_present, /Conditions: limping badly./);
        assert.doesNotMatch(t1.npcs_present, /Current agenda: slip the ledger out before dusk./);
        // Disguised Spy at T1: DOES get Agenda as the likely "why"
        assert.match(t1.npcs_present, /Current agenda: eavesdrop on the captain./);

        // Engaged (T2): both get Agenda exactly once
        const t2 = NPC.npcSlices([hesk, spy], { id: 'spy', depth: 'focused' }, {
            tiers: { hesk: { tier: 'engaged' }, spy: { tier: 'engaged' } },
            people: [hesk, spy], viewer: 'mara',
        });
        assert.match(t2.npcs_present, /Current agenda: slip the ledger out before dusk./);
        assert.equal((t2.npcs_present.match(/eavesdrop on the captain/g) ?? []).length, 1, 'disguised T2 agenda is not duplicated');

        // Director mode: real names + conditions + agenda
        const dir = NPC.npcSlices([hesk, spy], {}, {
            tiers: { hesk: { tier: 'engaged' }, spy: { tier: 'present' } },
            people: [hesk, spy], viewer: false,
        });
        assert.match(dir.npcs_present, /Hesk Varn:.*Conditions: limping badly..*Current agenda: slip the ledger out before dusk./);
        assert.match(dir.npcs_present, /Sera Vane \(disguised as a kitchen maid\):.*Current agenda: eavesdrop on the captain\./);

        // protagonistEntry: status (only when non-alive), conditions, agenda
        const pcAlive = NPC.protagonistEntry({ ...hesk, status: 'alive' }, { present: [spy], people: [hesk, spy] });
        assert.doesNotMatch(pcAlive, /Status:/);
        assert.match(pcAlive, /Conditions: limping badly./);
        assert.match(pcAlive, /Current agenda: slip the ledger out before dusk./);

        const pcMissing = NPC.protagonistEntry({ ...hesk, status: 'missing', statusReason: 'locked in the cellar' }, { present: [], people: [hesk] });
        assert.match(pcMissing, /Status: missing \(locked in the cellar\)\./);
    } finally {
        configureNames({ self: () => null, director: () => false, figure: () => null });
    }
});

// 5. Hearing gate #11: judgeLearn + real handler learnSaidNames / learnName
test('P6 hearing gate (#11): judgeLearn blocks unconscious/asleep/deafened/dead listeners but allows conscious ones & V own-line', () => {
    const hesk = { id: 'hesk', name: 'Hesk Varn', unknownAs: 'the bald smith', status: 'alive', conditions: [], relations: {} };
    const mara = { id: 'mara', name: 'Mara Kell', status: 'alive', conditions: [], relations: {} };
    const bryn = { id: 'bryn', name: 'Bryn Cole', status: 'alive', conditions: [{ text: 'unconscious' }], relations: {} };
    const people = [hesk, mara, bryn];

    // Conscious Mara hears Hesk's name in dialogue
    assert.equal(judgeLearn({ person: hesk, learner: 'mara', v: 'mara', people, present: people, heard: 'Hesk Varn', story: '"I am Hesk Varn," she said.' }).ok, true);

    // Unconscious Bryn does NOT hear Hesk's name in dialogue
    const bRes = judgeLearn({ person: hesk, learner: 'bryn', v: 'mara', people, present: people, heard: 'Hesk Varn', story: '"I am Hesk Varn," she said.' });
    assert.equal(bRes.ok, false);
    assert.match(bRes.reason, /cannot hear/);

    // Unconscious Bryn does NOT hear V's quoted speech either
    const bQuote = judgeLearn({ person: hesk, learner: 'bryn', v: 'mara', people, present: people, heard: 'Hesk Varn', said: '"Hello, Hesk Varn."', saidOnly: true });
    assert.equal(bQuote.ok, false);
    assert.match(bQuote.reason, /cannot hear/);

    // Target being unconscious does NOT prevent conscious Mara from learning target's name
    const heskAsleep = { ...hesk, conditions: [{ text: 'asleep' }] };
    assert.equal(judgeLearn({ person: heskAsleep, learner: 'mara', v: 'mara', people: [heskAsleep, mara], present: [heskAsleep, mara], heard: 'Hesk Varn', story: '"That is Hesk Varn," the guard whispered.' }).ok, true);

    // V who is deafened cannot hear dialogue (!saidOnly), but CAN still be credited for typing a name in V's own line (saidOnly)
    const maraDeaf = { ...mara, conditions: [{ text: 'deafened' }] };
    assert.equal(judgeLearn({ person: hesk, learner: 'mara', v: 'mara', people: [hesk, maraDeaf], present: [hesk, maraDeaf], heard: 'Hesk Varn', story: '"I am Hesk Varn," she said.', saidOnly: false }).ok, false);
    assert.equal(judgeLearn({ person: hesk, learner: 'mara', v: 'mara', people: [hesk, maraDeaf], present: [hesk, maraDeaf], heard: 'Hesk Varn', said: 'I look at Hesk Varn.', saidOnly: true }).ok, true);

    // Dead V cannot learn even on saidOnly
    const maraDead = { ...mara, status: 'dead' };
    assert.equal(judgeLearn({ person: hesk, learner: 'mara', v: 'mara', people: [hesk, maraDead], present: [hesk, maraDead], heard: 'Hesk Varn', said: 'Hesk Varn', saidOnly: true }).ok, false);
});

test('P6 hearing gate real handler: learnSaidNames skips sleeping listener while awake listener learns, and tracker name respects canHear', async () => {
    await withCast({
        maraOpts: { relations: { hesk: { knows: 'named' } } },
        brynOpts: { conditions: [{ id: 'asleep', text: 'asleep' }] },
    }, async (c) => {
        // Mara already knows Hesk; Bryn is asleep. Mara says "Hello, Hesk Varn." in quotes.
        user(c, '"Hello, Hesk Varn," I say.');
        const r1 = reply(c, 'Hesk nods from behind the bar.');
        await scene.learnSaidNames(r1);
        const f1 = NPC.framesOf(c.chat, r1, scene.castPack().npcs).at(-1);
        assert.equal(knows(f1.get('hesk'), 'bryn', [...f1.values()]).known, false, 'sleeping Bryn must not learn Hesk from quoted speech');

        // Wake Bryn up via npc_condition_end, then Mara speaks again -> Bryn learns Hesk!
        scene.addNpcStamp(c.chat[r1], { v: 2, type: 'npc_condition_end', id: 'bryn', condId: 'asleep' });
        user(c, '"Hesk Varn, another ale please."');
        const r2 = reply(c, 'Hesk pours one.');
        await scene.learnSaidNames(r2);
        const f2 = NPC.framesOf(c.chat, r2, scene.castPack().npcs).at(-1);
        assert.equal(knows(f2.get('hesk'), 'bryn', [...f2.values()]).known, true, 'awake Bryn learns Hesk from quoted speech');
    });
});

// 6. Tracker & Discovery real handler end-to-end
test('P6 tracker real handler: listedPeople + withEffectRefs + parseTracker + applyTrackerResult for status, agenda, condition, condition_end', async () => {
    await withCast({
        heskOpts: { personality: { agenda: 'count the silver' }, conditions: [{ id: 'dizzy', text: 'dizzy', lasts: 60 }] },
    }, async (c) => {
        user(c, 'I check on the bald smith.');
        const r1 = reply(c, 'The bald smith steadies herself, rubs her eyes, and decides to lock the cellar.');

        // listedPeople + withEffectRefs + trackerPeopleLines
        const listed = scene.listedPeople(c.chat, r1, { address: TAVERN });
        const { rows, refs } = scene.withEffectRefs(c.chat, r1, listed);
        const heskRow = rows.find(r => r.npcId === 'hesk');
        assert.equal(heskRow.agenda, 'count the silver');
        assert.equal(heskRow.conditions.length, 1);
        const cRef = heskRow.conditions[0].ref;
        assert.match(cRef, /^c\d+$/);
        assert.equal(refs[cRef].condId, 'dizzy');

        const lines = trackerPeopleLines(rows, 'Mara Kell');
        assert.match(lines, /Agenda: count the silver./);
        assert.match(lines, new RegExp(`Conditions: \\[${cRef}\\] dizzy`));

        // Parse and apply tracker JSON: end [c1], add new condition, update agenda, mark bryn missing
        const hHesk = handleOf('hesk');
        const hBryn = handleOf('bryn');
        const parsed = readTrackerAnswer(JSON.stringify({
            place: null,
            people: [
                { id: hHesk, action: 'condition_end', ref: cRef },
                { id: hHesk, action: 'condition', text: 'bruised ribs', lasts: '2h' },
                { id: hHesk, action: 'agenda', text: 'lock the cellar door' },
                { id: hBryn, action: 'status', status: 'missing', reason: 'slipped out the back' },
            ],
            wait: null,
        }));
        assert.equal(parsed.people.length, 4);
        await applyTrackerResult(r1, parsed, { refs });

        const f = NPC.framesOf(c.chat, r1, scene.castPack().npcs).at(-1);
        assert.deepEqual(f.get('hesk').conditions.map(x => x.text), ['bruised ribs']);
        assert.equal(f.get('hesk').conditions[0].lasts, 120);
        assert.equal(f.get('hesk').agenda, 'lock the cellar door');
        assert.equal(f.get('bryn').status, 'missing');
        assert.equal(f.get('bryn').statusReason, 'slipped out the back');
    });
});

// 7. Cast UI data (castdata.mjs)
test('P6 castdata: form round-trip, validation, chatStamps diffing, and markersByPlace status hiding', () => {
    setSelf('mara');
    const rec = {
        ...person({ id: 'hesk', name: 'Hesk Varn' }),
        status: 'missing', statusReason: 'vanished',
        personality: { wants: 'survive', agenda: 'reach the river' },
        conditions: [{ id: 'gagged', text: 'gagged', cantHear: true, lasts: 60 }],
    };
    const f = formFromRecord(rec);
    assert.equal(f.status, 'missing');
    assert.equal(f.statusReason, 'vanished');
    assert.equal(f.agenda, 'reach the river');
    assert.equal(f.conditions.length, 1);
    assert.equal(f.conditions[0].cantHear, true);
    assert.equal(f.conditions[0].lasts, '60');
    assert.deepEqual(formProblems(f), {});

    const back = recordFromForm(f);
    assert.equal(back.status, 'missing');
    assert.equal(back.statusReason, 'vanished');
    assert.equal(back.personality.agenda, 'reach the river');
    assert.equal(back.conditions[0].text, 'gagged');
    assert.equal(back.conditions[0].cantHear, true);
    assert.equal(back.conditions[0].lasts, 60);

    // Validation catches bad status, over-cap agenda, bad lasts
    const probs = formProblems({ ...f, status: 'undead', agenda: 'a'.repeat(CAPS.agenda + 1), conditions: [{ id: 'x', text: 'ok', lasts: '0' }] });
    assert.ok(probs.status);
    assert.ok(probs.agenda);
    assert.ok(probs['conditions.0.lasts']);

    // chatStamps diffs status, agenda, condition add & remove
    const seed = formFromPlay({ id: 'hesk', name: 'Hesk Varn', gist: 'stern', status: 'alive', statusReason: '', agenda: 'old plan', conditions: [{ id: 'asleep', text: 'asleep' }] });
    const edited = { ...seed, status: 'dead', statusReason: 'poisoned', agenda: 'new plan', conditions: [{ id: '', text: 'deafened', cantHear: true, lasts: '30' }] };
    const { stamps } = chatStamps(seed, edited);
    assert.ok(stamps.some(s => s.type === 'npc_status' && s.status === 'dead' && s.reason === 'poisoned'));
    assert.ok(stamps.some(s => s.type === 'npc_agenda' && s.text === 'new plan'));
    assert.ok(stamps.some(s => s.type === 'npc_condition_end' && s.condId === 'asleep'));
    assert.ok(stamps.some(s => s.type === 'npc_condition' && s.text === 'deafened' && s.cantHear === true && s.lasts === 30));
    const lines = chatStampLines(stamps);
    assert.ok(lines.some(l => l.includes('status: dead (poisoned)')));
    assert.ok(lines.some(l => l.includes('agenda: new plan')));
    assert.ok(lines.some(l => l.includes('end condition: asleep')));
    assert.ok(lines.some(l => l.includes('condition: deafened (30m)')));

    // markersByPlace hides dead and missing in play mode
    const markers = markersByPlace([
        { id: 'hesk', name: 'Hesk', status: 'cast', places: [TAVERN], play: { status: 'alive', position: { place: TAVERN } } },
        { id: 'bryn', name: 'Bryn', status: 'cast', places: [TAVERN], play: { status: 'dead', position: { place: TAVERN } } },
        { id: 'mara', name: 'Mara', status: 'cast', places: [TAVERN], play: { status: 'missing', position: { place: TAVERN } } },
    ]);
    assert.deepEqual((markers.get(TAVERN) ?? []).map(m => m.id), ['hesk']);
});

// 8. Mutation gate: targeted kills for surviving Node mutants
const fold = (chat, cast) => NPC.framesOf(chat, chat.length - 1, cast).at(-1);
const heskRec = (opts = {}) => validateRecord(person({ id: 'hesk', name: 'Hesk Varn', schedule: [{ place: TAVERN, activity: 'wiping', from: '00:00', to: '23:59' }], ...opts }), { file: 'hesk.json' });

test('P6 mutants S*: schema keys, condKey id, string conditions, caps, rounding, export base reason and cantHear', () => {
    // S03/S04: status, statusReason, conditions are known file keys (no "unknown field" warning)
    const known = validateRecord({ ...person({ id: 'hesk', name: 'Hesk Varn' }), status: 'dead', statusReason: 'fell', conditions: ['bound'] }, { file: 'hesk.json' });
    assert.equal(known.ok, true, known.problems.join('; '));
    assert.deepEqual((known.warnings ?? []).filter(w => /unknown field/.test(w)), []);
    // S07: condKey prefers the condition's own id
    assert.equal(condKey({ id: 'custom-id', text: 'asleep' }), 'custom-id');
    assert.equal(condKey({ condId: 'cid', text: 'asleep' }), 'cid');
    // S08: a bare string condition is matched against the hearing regex
    assert.equal(conditionBlocksHearing('asleep'), true);
    assert.equal(conditionBlocksHearing('sprained ankle'), false);
    assert.equal(canHear({ status: 'alive', conditions: ['unconscious'] }), false);
    // S16: an over-long condition is rejected with a problem
    const long = validateRecord({ ...person({ id: 'hesk', name: 'Hesk' }), conditions: ['x'.repeat(CAPS.condition + 1)] }, { file: 'hesk.json' });
    assert.equal(long.ok, false);
    assert.ok(long.problems.some(p => /at most/.test(p)), long.problems.join('; '));
    const longObj = validateRecord({ ...person({ id: 'hesk', name: 'Hesk' }), conditions: [{ text: 'y'.repeat(CAPS.condition + 1) }] }, { file: 'hesk.json' });
    assert.equal(longObj.ok, false);
    // S19: fractional lasts are rounded
    const frac = validateRecord({ ...person({ id: 'hesk', name: 'Hesk' }), conditions: [{ text: 'asleep', lasts: 30.6 }] }, { file: 'hesk.json' });
    assert.equal(frac.ok, true, frac.problems.join('; '));
    assert.equal(frac.conditions[0].lasts, 31);
    // S22: without includePlay the base status reason is exported, not the play-time one
    const folded = { id: 'hesk', name: 'Hesk Varn', gist: 'stern', status: 'dead', baseStatus: 'dead', statusReason: 'play-time reason', baseStatusReason: 'authored reason',
        conditions: [{ id: 'gagged', text: 'gagged', cantHear: true }, { id: 'calm', text: 'calm', cantHear: false }], baseConditions: [{ id: 'gagged', text: 'gagged', cantHear: true }, { id: 'calm', text: 'calm', cantHear: false }],
        facts: [], secrets: [], relations: {}, castRelations: {}, schedule: [] };
    const authored = exportRecord(folded, { includePlay: false });
    assert.equal(authored.status, 'dead');
    assert.equal(authored.statusReason, 'authored reason');
    // S26: cantHear survives export
    assert.equal(authored.conditions.find(c => c.id === 'gagged').cantHear, true);
    assert.equal(exportRecord(folded, { includePlay: true }).conditions.find(c => c.id === 'gagged').cantHear, true);
});

test('P6 mutants P*: stamp folding edge cases, authored status, snapshot, presence and revival', () => {
    const rec = heskRec();
    // P01: an unknown status is ignored; P02: back to alive clears the reason
    let chat = [msg(false, 'S', { worldscrawl_npc: [{ v: 2, type: 'npc_status', id: 'hesk', status: 'missing', reason: 'gone' }] }),
        msg(false, 'A', { worldscrawl_npc: [{ v: 2, type: 'npc_status', id: 'hesk', status: 'ghost' }] })];
    let h = fold(chat, [rec]).get('hesk');
    assert.equal(h.status, 'missing');
    assert.equal(h.statusReason, 'gone');
    chat.push(msg(false, 'B', { worldscrawl_npc: [{ v: 2, type: 'npc_status', id: 'hesk', status: 'alive', reason: 'back again' }] }));
    h = fold(chat, [rec]).get('hesk');
    assert.equal(h.status, 'alive');
    assert.equal(h.statusReason, '');

    // P05: an empty condition is not stored; P09: cantHear is kept; P06: condId names the condition
    chat = [msg(false, 'S', { worldscrawl_npc: [
        { v: 2, type: 'npc_condition', id: 'hesk', text: '' },
        { v: 2, type: 'npc_condition', id: 'hesk', text: 'wax plugs', cantHear: true },
        { v: 2, type: 'npc_condition', id: 'hesk', text: 'drowsy', condId: 'sleepy-1' },
    ] })];
    h = fold(chat, [rec]).get('hesk');
    assert.deepEqual(h.conditions.map(c => c.text), ['wax plugs', 'drowsy']);
    assert.equal(h.conditions[0].cantHear, true);
    assert.equal(canHear(h), false);
    assert.equal(h.conditions[1].id, 'sleepy-1');
    // P10: re-stamping the same condition replaces it (upsert), no duplicate
    chat.push(msg(false, 'U', { worldscrawl_npc: [{ v: 2, type: 'npc_condition', id: 'hesk', text: 'wide awake', condId: 'sleepy-1' }, { v: 2, type: 'npc_condition', id: 'hesk', text: 'Wax plugs' }] }));
    h = fold(chat, [rec]).get('hesk');
    assert.deepEqual(h.conditions.map(c => c.text).sort(), ['Wax plugs', 'wide awake']);

    // P07: numeric lasts above the cap are capped
    chat = [msg(false, 'S', { worldscrawl_npc: [{ v: 2, type: 'npc_condition', id: 'hesk', text: 'bound', lasts: CAPS.conditionMinutes + 5000 }] })];
    assert.equal(fold(chat, [rec]).get('hesk').conditions[0].lasts, CAPS.conditionMinutes);

    // P08: an explicit start on the stamp is used for expiry
    chat = [msg(false, 'S', { worldscrawl_npc: [{ v: 2, type: 'npc_condition', id: 'hesk', text: 'asleep', lasts: 10, start: 0 }] }), msg(false, 'later')];
    assert.equal(NPC.framesOf(chat, 1, [rec], i => ({ elapsed: [3600, 3600][i] })).at(-1).get('hesk').conditions.length, 0, 'started at 0, 10 minutes long, now 3600s: expired');

    // P11: conditions are capped at CAPS.conditions (oldest dropped)
    const many = Array.from({ length: CAPS.conditions + 2 }, (_, k) => ({ v: 2, type: 'npc_condition', id: 'hesk', text: 'bruise ' + k }));
    chat = [msg(false, 'S', { worldscrawl_npc: many })];
    h = fold(chat, [rec]).get('hesk');
    assert.equal(h.conditions.length, CAPS.conditions);
    assert.equal(h.conditions[0].text, 'bruise 2');

    // P13: text "all" clears every condition
    chat = [msg(false, 'S', { worldscrawl_npc: [{ v: 2, type: 'npc_condition', id: 'hesk', text: 'asleep' }, { v: 2, type: 'npc_condition', id: 'hesk', text: 'bound' }] }),
        msg(false, 'E', { worldscrawl_npc: [{ v: 2, type: 'npc_condition_end', id: 'hesk', text: 'all' }] })];
    assert.equal(fold(chat, [rec]).get('hesk').conditions.length, 0);

    // P36: an authored dead/missing status from the cast file is kept
    const deadRec = heskRec({ raw: { status: 'dead', statusReason: 'slain' } });
    assert.equal(deadRec.ok, true, deadRec.problems.join('; '));
    h = fold([msg(false, 'S')], [deadRec]).get('hesk');
    assert.equal(h.status, 'dead');

    // P39: snapshot keeps conditions across frames (conditions from the file survive later messages)
    const condRec = heskRec({ raw: { conditions: [{ id: 'bound', text: 'bound' }] } });
    chat = [msg(false, 'S'), msg(false, 'T1'), msg(false, 'T2')];
    assert.deepEqual(fold(chat, [condRec]).get('hesk').conditions.map(c => c.text), ['bound']);
});

test('P6 mutants P21/P22/P26: missing people are not due anywhere, followers exclude them, revival does not restore the old scene', () => {
    const rec = heskRec();
    const mara = validateRecord(person({ id: 'mara', name: 'Mara Kell', schedule: [{ place: TAVERN, activity: 'sitting', from: '00:00', to: '23:59' }] }), { file: 'mara.json' });
    const env = { playerAt: () => TAVERN, actorAt: () => TAVERN, clock: () => ({ minutes: 600, elapsed: 0, day: 1 }), exists: () => true, names: a => a };
    // P26: a file-authored missing person who is stamped following is not a follower
    const missRec = heskRec({ raw: { status: 'missing' } });
    const chatF = [msg(false, 'S', { worldscrawl_control: 'mara' }), msg(false, 'F', { worldscrawl_npc: [{ v: 2, type: 'npc_follow', id: 'hesk', who: 'mara' }] })];
    assert.equal(NPC.followersAt(chatF, 1, [missRec, mara]).length, 0);
    assert.equal(NPC.followersAt(chatF, 1, [rec, mara]).length, 1);
    // P21: duePlace is null for a missing person (map position null)
    const chatM = [msg(false, 'S', { worldscrawl_control: 'mara' }), msg(false, 'M', { worldscrawl_npc: [{ v: 2, type: 'npc_status', id: 'hesk', status: 'missing' }] })];
    const play = NPC.npcPlayState(chatM, [rec, mara], env).find(p => p.id === 'hesk');
    assert.equal(play.position, null, JSON.stringify(play.position));
    const play0 = NPC.npcPlayState([chatM[0]], [rec, mara], env).find(p => p.id === 'hesk');
    assert.ok(play0.position, 'alive Hesk has a position');
    // P22: missing during the scene, then alive again: not back in the scene without a new arrival
    const chatR = [msg(false, 'S', { worldscrawl_control: 'mara' }),
        msg(false, 'M', { worldscrawl_npc: [{ v: 2, type: 'npc_status', id: 'hesk', status: 'missing' }] }),
        msg(false, 'R', { worldscrawl_npc: [{ v: 2, type: 'npc_status', id: 'hesk', status: 'alive' }] })];
    assert.ok(NPC.presentAt(chatR, 0, [rec, mara], env).some(p => p.id === 'hesk'));
    assert.equal(NPC.presentAt(chatR, 2, [rec, mara], env).some(p => p.id === 'hesk'), false);
});

test('P6 mutants N05: learnSaidNames skips a sleeping listener without a skipped-learn note', async () => {
    await withCast({ maraOpts: { relations: { hesk: { knows: 'named' } } }, brynOpts: { conditions: [{ id: 'asleep', text: 'asleep' }] } }, async (c) => {
        user(c, '"Hello, Hesk Varn," I say.');
        const r1 = reply(c, 'Hesk nods from behind the bar.');
        await scene.learnSaidNames(r1);
        const calls = JSON.stringify(c.chat[r1].extra?.worldscrawl_calls ?? {});
        assert.ok(!/cannot hear/.test(calls), 'sleeping listener should be skipped before learnName: ' + calls);
    });
});

test('P6 mutants C*: condition refs time left, chat edit types and start, tool stamp mapping', async () => {
    await withCast({ heskOpts: { conditions: [{ id: 'asleep', text: 'asleep', lasts: 60, start: 10 * 3600 }] } }, async (c) => {
        user(c, 'I check on the bald smith.');
        const r1 = reply(c, 'The bald smith dozes.', { worldscrawl_npc: [{ v: 2, type: 'npc_condition', id: 'hesk', text: 'drowsy', lasts: 90, start: 10 * 3600 - 600 }] });
        const listed = scene.listedPeople(c.chat, r1, { address: TAVERN });
        const { rows } = scene.withEffectRefs(c.chat, r1, listed);
        const hc = rows.find(r => r.npcId === 'hesk').conditions.find(c => c.text === 'drowsy');
        assert.ok(hc.left, 'C04: timed condition shows time left: ' + JSON.stringify(hc));
        assert.match(trackerPeopleLines(rows, 'Mara Kell'), /drowsy \(/);

        // C08/C10/C12/C13: tool stamp mapping
        assert.equal(scene.toolNpcStamp({ action: 'status', id: 'hesk', status: 'ghost' }), null);
        assert.deepEqual(scene.toolNpcStamp({ action: 'status', id: 'hesk', status: 'Dead' }), { type: 'npc_status', id: 'hesk', status: 'dead' });
        assert.deepEqual(scene.toolNpcStamp({ action: 'agenda', id: 'hesk', text: '' }), { type: 'npc_agenda', id: 'hesk', text: '' });
        assert.deepEqual(scene.toolNpcStamp({ action: 'condition_end', id: 'hesk', text: 'asleep' }), { type: 'npc_condition_end', id: 'hesk', text: 'asleep' });
        assert.equal(scene.toolNpcStamp({ action: 'condition_end', id: 'hesk' }), null);
        assert.deepEqual(scene.toolNpcStamp({ action: 'condition', id: 'hesk', text: 'wax plugs', cantHear: true }), { type: 'npc_condition', id: 'hesk', text: 'wax plugs', cantHear: true });

        // C06/C07: chat edit accepts P6 stamps and stamps the clock start on conditions
        const at = { chatId: c.chatId, id: 'hesk', msg: r1, swipe: 0, stamps: [
            { type: 'npc_status', status: 'missing', reason: 'out' }, { type: 'npc_agenda', text: 'lock up' }, { type: 'npc_condition', condId: 'bound', text: 'bound', lasts: 20 },
        ] };
        const res = await scene.npcChatEdit(at);
        assert.equal(res.ok, true, JSON.stringify(res));
        const st = (c.chat[r1].extra.worldscrawl_npc ?? []).filter(s => ['npc_status', 'npc_agenda', 'npc_condition'].includes(s.type));
        assert.deepEqual(st.map(s => s.type).sort(), ['npc_agenda', 'npc_condition', 'npc_condition', 'npc_status']);
        assert.ok(Number.isFinite(st.find(s => s.type === 'npc_condition' && s.text === 'bound').start), 'C07: condition start stamped from the clock');
    });
});

test('P6 mutants T*: tracker parsing of status, agenda clearing, and cantHear', () => {
    const h = handleOf('hesk');
    const parsed = readTrackerAnswer(JSON.stringify({ place: null, wait: null, people: [
        { id: h, action: 'status', status: 'ghost' },
        { id: h, action: 'agenda', text: '' },
        { id: h, action: 'condition', text: 'wax plugs', cantHear: true },
        { id: h, action: 'condition', text: 'calm', cantHear: false },
    ] }));
    assert.equal(parsed.people.some(p => p.action === 'status'), false, 'T05: invalid status dropped');
    assert.ok(parsed.people.some(p => p.action === 'agenda' && p.text === ''), 'T07: empty agenda text clears the agenda');
    assert.equal(parsed.people.find(p => p.text === 'wax plugs')?.cantHear, true, 'T09');
    assert.equal(parsed.people.find(p => p.text === 'calm')?.cantHear, false, 'T09');
});

test('P6 mutants D*: tracker condition_end by stored ref, condition start, agenda store check', async () => {
    await withCast({ heskOpts: { conditions: [{ id: 'dizzy', text: 'dizzy' }] } }, async (c) => {
        user(c, 'I check on the bald smith.');
        const r1 = reply(c, 'The bald smith shakes it off and plans to lock up.');
        const listed = scene.listedPeople(c.chat, r1, { address: TAVERN });
        const { rows, refs } = scene.withEffectRefs(c.chat, r1, listed);
        const cRef = rows.find(r => r.npcId === 'hesk').conditions[0].ref;
        // D05: refs stored on the tracked mark are used when the caller passes none
        c.chat[r1].extra.worldscrawl_tracked = { swipe: 0, status: 'ok', refs };
        const h = handleOf('hesk');
        const parsed = readTrackerAnswer(JSON.stringify({ place: null, wait: null, people: [{ id: h, action: 'condition_end', ref: cRef }] }));
        await applyTrackerResult(r1, parsed, {});
        let f = fold(c.chat, scene.castPack().npcs);
        assert.deepEqual(f.get('hesk').conditions.map(x => x.text), [], 'condition ended through the stored ref');

        // D03: tracker conditions get the clock start so they expire
        const p2 = readTrackerAnswer(JSON.stringify({ place: null, wait: null, people: [{ id: h, action: 'condition', text: 'stunned', lasts: '5m' }] }));
        await applyTrackerResult(r1, p2, { refs });
        const st = c.chat[r1].extra.worldscrawl_npc.find(s => s.type === 'npc_condition' && s.text === 'stunned');
        assert.ok(Number.isFinite(st?.start), 'D03: start stamped ' + JSON.stringify(st));
    });
});

test('P6 mutants U12-U20: castdata validation and chat-edit diffs', () => {
    setSelf('mara');
    // U12: over-long condition text is a form problem
    const probs = formProblems({ ...formFromRecord(person({ id: 'hesk', name: 'Hesk', gist: 'stern' })), conditions: [{ id: '', text: 'z'.repeat(CAPS.condition + 1), cantHear: false, lasts: '' }] });
    assert.ok(probs['conditions.0.text'], JSON.stringify(probs));
    // U13-U15: formFromPlay takes status, agenda, conditions from the play state
    const fp = formFromPlay({ id: 'hesk', name: 'Hesk Varn', status: 'missing', statusReason: 'gone', agenda: 'hide', conditions: [{ id: 'bound', text: 'bound', lasts: 5 }], record: { schema: 2, id: 'hesk', name: 'Hesk Varn', identity: { gist: 'stern' } } });
    assert.equal(fp.status, 'missing');
    assert.equal(fp.agenda, 'hide');
    assert.deepEqual(fp.conditions.map(c => [c.text, c.lasts]), [['bound', '5']]);
    // U16: status reason change alone stamps npc_status
    const seed = formFromPlay({ id: 'hesk', name: 'Hesk Varn', gist: 'stern', status: 'dead', statusReason: 'old reason', agenda: 'plan', conditions: [{ id: 'bound', text: 'bound', lasts: 5 }] });
    let s = chatStamps(seed, { ...seed, statusReason: 'new reason' }).stamps;
    assert.ok(s.some(x => x.type === 'npc_status' && x.status === 'dead' && x.reason === 'new reason'), JSON.stringify(s));
    // U17: clearing the agenda stamps an empty npc_agenda
    s = chatStamps(seed, { ...seed, agenda: '' }).stamps;
    assert.ok(s.some(x => x.type === 'npc_agenda' && x.text === ''), JSON.stringify(s));
    // U19: changing only cantHear or only lasts re-stamps the condition
    s = chatStamps(seed, { ...seed, conditions: [{ ...seed.conditions[0], cantHear: true }] }).stamps;
    assert.ok(s.some(x => x.type === 'npc_condition' && x.condId === 'bound' && x.cantHear === true), JSON.stringify(s));
    s = chatStamps(seed, { ...seed, conditions: [{ ...seed.conditions[0], lasts: '9' }] }).stamps;
    assert.equal(s.filter(x => x.type === 'npc_condition').length, 1, JSON.stringify(s));
    // U20: an unchanged condition is not re-stamped
    s = chatStamps(seed, { ...seed, agenda: 'other' }).stamps;
    assert.equal(s.some(x => x.type === 'npc_condition'), false, JSON.stringify(s));
});

test('P6 mutants D02/D04: condition_end by ref falls back to the ref text; tracker agenda goes through the store check', async () => {
    await withCast({}, async (c) => {
        user(c, 'I check on the bald smith.');
        const r1 = reply(c, 'The bald smith yawns.', { worldscrawl_npc: [{ v: 2, type: 'npc_condition', id: 'hesk', text: 'yawning' }] });
        // D02: a ref whose stored condId is empty ends the condition by its text
        const refs = { c9: { npc: 'hesk', condId: '', text: 'yawning' } };
        const h = handleOf('hesk');
        const parsed = readTrackerAnswer(JSON.stringify({ place: null, wait: null, people: [{ id: h, action: 'condition_end', ref: 'c9' }] }));
        await applyTrackerResult(r1, parsed, { refs });
        // D04: an agenda naming a disguised figure label is flagged by the store check
        const p2 = readTrackerAnswer(JSON.stringify({ place: null, wait: null, people: [{ id: h, action: 'agenda', text: 'follow the hooded courier to the docks' }] }));
        await applyTrackerResult(r1, p2, { refs });
        const ag = c.chat[r1].extra.worldscrawl_npc.find(x => x.type === 'npc_agenda');
        const calls = JSON.stringify(c.chat[r1].extra?.worldscrawl_calls ?? {});
        assert.ok(ag, 'agenda stamped');
        assert.ok(ag.storeWarn || /agenda: /.test(calls), 'D04: store check ran on the agenda: ' + JSON.stringify(ag) + ' ' + calls);
    });
});

test('P6 mutant D02: a condition_end by ref carries the ref text onto the stamp', async () => {
    await withCast({}, async (c) => {
        user(c, 'I check on the bald smith.');
        const r1 = reply(c, 'The bald smith yawns.', { worldscrawl_npc: [{ v: 2, type: 'npc_condition', id: 'hesk', text: 'yawning' }] });
        const refs = { c1: { npc: 'hesk', condId: 'yawning', text: 'yawning' } };
        const parsed = readTrackerAnswer(JSON.stringify({ place: null, wait: null, people: [{ id: handleOf('hesk'), action: 'condition_end', ref: 'c1' }] }));
        await applyTrackerResult(r1, parsed, { refs });
        const end = c.chat[r1].extra.worldscrawl_npc.find(x => x.type === 'npc_condition_end');
        assert.ok(end, 'condition_end stamped: ' + JSON.stringify(c.chat[r1].extra.worldscrawl_npc));
        assert.equal(end.condId, 'yawning');
        assert.equal(end.text, 'yawning', 'the ref text is kept on the stamp: ' + JSON.stringify(end));
        assert.match(NPC.stampSummary(end, 'Hesk'), /condition ended — yawning/);
    });
});

// 9. Ast R1 review fixes
test('P6 Ast R1: a cast-file condition with lasts and no start stays until lasts*60 and expires from chat start', () => {
    const rec = validateRecord({
        ...person({ id: 'hesk', name: 'Hesk Varn', schedule: [{ place: TAVERN, activity: 'wiping', from: '00:00', to: '23:59' }] }),
        conditions: [{ id: 'asleep', text: 'asleep', lasts: 30 }, { id: 'limp', text: 'limp' }],
    }, { file: 'hesk.json' });
    assert.equal(rec.ok, true, JSON.stringify(rec));
    const authored = rec.conditions.find(c => c.text === 'asleep');
    assert.equal(authored.lasts, 30);
    assert.equal(Number.isFinite(authored.start), false, 'cast-file conditions carry no start: ' + JSON.stringify(authored));
    const chat = [msg(false, 'Start.'), msg(false, 'After 29m.'), msg(false, 'After 30m.'), msg(false, 'After 2h.')];
    const times = [0, 29 * 60, 30 * 60, 7200];
    const frames = NPC.framesOf(chat, chat.length - 1, [rec], i => ({ elapsed: times[i] }));
    assert.deepEqual(frames[0].get('hesk').conditions.map(c => c.text).sort(), ['asleep', 'limp'], 'active at chat start');
    assert.deepEqual(frames[1].get('hesk').conditions.map(c => c.text).sort(), ['asleep', 'limp'], 'still active at 29m');
    assert.deepEqual(frames[2].get('hesk').conditions.map(c => c.text), ['limp'], 'timed authored condition expires at 30m');
    assert.deepEqual(frames[3].get('hesk').conditions.map(c => c.text), ['limp'], 'untimed authored condition stays');

    // A live stamp with its own start still counts from that start, not from 0.
    const chat2 = [
        msg(false, 'Start.'),
        msg(false, 'Stamped at 1h.', { worldscrawl_npc: [{ v: 2, type: 'npc_condition', id: 'hesk', text: 'drowsy', lasts: 30, start: 3600 }] }),
        msg(false, 'At 1h29m.'),
        msg(false, 'At 1h30m.'),
    ];
    const t2 = [0, 3600, 3600 + 29 * 60, 3600 + 30 * 60];
    const plain = validateRecord(person({ id: 'hesk', name: 'Hesk Varn', schedule: [{ place: TAVERN, activity: 'wiping', from: '00:00', to: '23:59' }] }), { file: 'hesk.json' });
    const f2 = NPC.framesOf(chat2, chat2.length - 1, [plain], i => ({ elapsed: t2[i] }));
    assert.deepEqual(f2[2].get('hesk').conditions.map(c => c.text), ['drowsy'], 'stamped condition active before its own 30m');
    assert.deepEqual(f2[3].get('hesk').conditions.map(c => c.text), [], 'stamped condition expires 30m after its start');
});

test('P6 Ast R1: tracker reveal to "here" skips present listeners who cannot hear and credits those who can', async () => {
    await withCast({
        heskOpts: { secrets: [{ id: 'debt', text: 'Stole forty silver from the guild chest', cover: 'Settled her debts long ago' }] },
        brynOpts: { conditions: [{ id: 'asleep', text: 'asleep' }] },
    }, async (c) => {
        const idx = reply(c, 'Hesk tells everyone in the room about the guild chest.');
        const listed = scene.listedPeople(c.chat, idx, { address: TAVERN });
        const heskRow = listed.find(p => p.npcId === 'hesk');
        assert.ok(heskRow, 'hesk is listed: ' + JSON.stringify(listed.map(p => p.npcId)));
        const parsed = readTrackerAnswer(JSON.stringify({ place: null, people: [
            { id: heskRow.id, action: 'reveal', secret: 'debt', to: 'here' },
        ] }));
        await applyTrackerResult(idx, parsed);
        const tos = (c.chat[idx].extra.worldscrawl_npc ?? []).filter(s => s.type === 'npc_reveal').map(s => s.to).sort();
        assert.ok(tos.includes('mara'), 'awake Mara hears the spoken secret: ' + JSON.stringify(tos));
        assert.ok(!tos.includes('bryn'), 'sleeping Bryn must not be credited with the spoken "here" secret: ' + JSON.stringify(tos));
    });
    await withCast({
        heskOpts: { secrets: [{ id: 'debt', text: 'Stole forty silver from the guild chest', cover: 'Settled her debts long ago' }] },
        brynOpts: { conditions: [{ id: 'plugs', text: 'wearing wax earplugs', cantHear: true }] },
    }, async (c) => {
        const idx = reply(c, 'Hesk tells everyone in the room about the guild chest.');
        const heskRow = scene.listedPeople(c.chat, idx, { address: TAVERN }).find(p => p.npcId === 'hesk');
        const parsed = readTrackerAnswer(JSON.stringify({ place: null, people: [
            { id: heskRow.id, action: 'reveal', secret: 'debt', to: 'here' },
        ] }));
        await applyTrackerResult(idx, parsed);
        const tos = (c.chat[idx].extra.worldscrawl_npc ?? []).filter(s => s.type === 'npc_reveal').map(s => s.to).sort();
        assert.ok(tos.includes('mara'), 'awake Mara hears the spoken secret: ' + JSON.stringify(tos));
        assert.ok(!tos.includes('bryn'), 'Bryn with cantHear must not be credited: ' + JSON.stringify(tos));
    });
    await withCast({
        heskOpts: { secrets: [{ id: 'debt', text: 'Stole forty silver from the guild chest', cover: 'Settled her debts long ago' }] },
    }, async (c) => {
        const idx = reply(c, 'Hesk tells everyone in the room about the guild chest.');
        const heskRow = scene.listedPeople(c.chat, idx, { address: TAVERN }).find(p => p.npcId === 'hesk');
        const parsed = readTrackerAnswer(JSON.stringify({ place: null, people: [
            { id: heskRow.id, action: 'reveal', secret: 'debt', to: 'here' },
        ] }));
        await applyTrackerResult(idx, parsed);
        const tos = (c.chat[idx].extra.worldscrawl_npc ?? []).filter(s => s.type === 'npc_reveal').map(s => s.to).sort();
        assert.deepEqual(tos, ['bryn', 'mara'], 'everyone awake here is credited: ' + JSON.stringify(tos));
    });
});
