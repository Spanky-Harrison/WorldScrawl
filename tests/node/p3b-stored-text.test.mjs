// Protagonist rework P3b (rev 4.2): stored-text real-name rules, storeCheck backup check (optional [h] handle
// resolution, ⚠ warnings + Activity log on known figure labels & distinctive unknownAs, no label rewrite, bare common
// nouns left alone), [id|disguised] memory markers on write & render, and wiring across Remember, tracker, and Cast editor.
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
import * as C from '../../plugin/shared/cards.mjs';
import { readTrackerAnswer, trackerPrompt } from '../../extension/tracker.mjs';
import { applyTrackerResult } from '../../extension/discovery.mjs';
import { callNotes } from '../../extension/calllog.mjs';
import { rememberWorlds, loadCalendar } from '../../extension/clock.mjs';
import { render as P } from '../../extension/shared.mjs';
import { setSelf, formWarnings, formProblems, unconfirmedKey } from '../../plugin/ui/castdata.mjs';
import { makeDoc } from './fakedom.mjs';
import { renderPatchCards } from '../../extension/waits.mjs';
// x '../../extension/cardacts.mjs';

await loadCalendar();

const msg = (is_user, mes, extra = {}) => ({ is_user, mes, swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: 'm' + Math.random().toString(36).slice(2, 7), ...extra } });
const reply = (c, mes, extra = {}) => { c.chat.push(msg(false, mes, extra)); return c.chat.length - 1; };
const user = (c, mes, extra = {}) => { c.chat.push(msg(true, mes, { worldscrawl_intent_checked: true, ...extra })); return c.chat.length - 1; };

async function withCast({ heskDisguise = 'a bulky shrouded figure', maraKnowsHesk = true, maraSeesHesk = false, brynSeesHesk = false } = {}, fn) {
    const d = tmpPath();
    copytree(path.dirname(RIVERTON), d);
    const hesk = person({
        id: 'hesk', name: 'Hesk', pronouns: 'she', role: 'landlady of the Drowned Rat',
        unknownAs: 'the bald smith', aliases: ['Red Hesk'],
        appearance: { gist: 'big woman, copper braids', ...(heskDisguise ? { disguise: heskDisguise } : {}) },
        relations: {},
        schedule: [{ place: TAVERN, activity: 'pouring drinks', from: '00:00', to: '23:59' }],
    });
    const mara = person({
        id: 'mara', name: 'Mara', pronouns: 'she', role: 'courier', unknownAs: 'the guard', playable: true,
        appearance: { gist: 'wiry woman in travel boots' },
        relations: { hesk: { attitude: 'friendly', reason: 'old friends', knows: maraKnowsHesk ? 'named' : 'met' } },
        schedule: [{ place: TAVERN, activity: 'nursing cider', from: '00:00', to: '23:59' }],
    });
    const bryn = person({
        id: 'bryn', name: 'Bryn', pronouns: 'he', role: 'watchman', unknownAs: 'the woman', playable: true,
        appearance: { gist: 'tall man with a lantern' },
        relations: { hesk: { attitude: 'unfriendly', reason: 'unpaid fine', knows: 'named' } },
        schedule: [{ place: TAVERN, activity: 'on duty', from: '00:00', to: '23:59' }],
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
    c.chatId = 'p3b-' + Math.random().toString(36).slice(2, 7);
    c.getCurrentChatId = () => c.chatId;
    c.name1 = 'Mara';
    c.chatMetadata = { worldscrawl_enabled: true };
    c.saveChat = async () => {};
    c.saveSettingsDebounced = () => {};
    c.updateMessageBlock = () => {};
    c.setExtensionPrompt = (k, t) => { blocks[k] = t; };
    c.generateRaw = async () => '{"place":null,"people":[],"wait":null}';
    ext.settings().flagNpcs = true;
    const initStamps = [{ v: 2, type: 'ws_control', control: 'mara', swipe: null }];
    if (maraSeesHesk) initStamps.push({ v: 2, type: 'npc_unmask', id: 'hesk', who: 'mara', value: true });
    if (brynSeesHesk) initStamps.push({ v: 2, type: 'npc_unmask', id: 'hesk', who: 'bryn', value: true });
    c.chat = [
        msg(false, 'Welcome.', {
            worldscrawl_world: { id: 'riverton', name: 'Riverton' },
            worldscrawl_location: { mara: TAVERN },
            worldscrawl_time: { day: 1, elapsed: 10 * 3600 },
            [NPC.NPC_KEY]: initStamps,
        }),
    ];
    await scene.refreshLivePlaces();
    try {
        return await fn({ c, blocks, sv });
    } finally {
        globalThis.fetch = origFetch;
        setSelf(null);
    }
}

test('P3b prompts: fact_rules, memory_rules, remember_system, and remember instruct real names', () => {
    assert.match(P('npc.fact_rules'), /Always write people by their real name in facts/);
    assert.match(P('npc.memory_rules'), /Always write people by their real name in memories/);
    assert.doesNotMatch(P('npc.memory_rules'), /Call people by the names the story or this prompt gives them/);
    assert.match(P('npc.remember_system', { reply: 'JSON', pc: 'Mara', fact_rules: P('npc.fact_rules'), memory_rules: P('npc.memory_rules'), garments: '' }), /Always write people by their real name/);
    assert.match(P('npc.remember', { name: 'Orin', place: 'Common Room', story: 'Met Orin.' }), /Always write people by their real name/);
    const tp = trackerPrompt({ scrap: 'People here: Hesk', player: 'hi', story: 'hi', pc: 'Mara' });
    assert.match(tp, /Always write people by their real name in facts/);
    assert.match(tp, /Always write people by their real name in memories/);
});

test('P3b isDistinctiveUnknownAs & storeCheck: distinctive unknownAs and figure labels flagged without rewriting; bare nouns left alone', async () => {
    assert.equal(N.isDistinctiveUnknownAs('the bald smith'), true);
    assert.equal(N.isDistinctiveUnknownAs('the tall woman in red'), true);
    assert.equal(N.isDistinctiveUnknownAs('the one-eyed baker'), true);
    assert.equal(N.isDistinctiveUnknownAs('the guard'), false);
    assert.equal(N.isDistinctiveUnknownAs('the woman'), false);
    assert.equal(N.isDistinctiveUnknownAs('a merchant'), false);
    assert.equal(N.isDistinctiveUnknownAs('the landlady'), false);
    assert.equal(N.isDistinctiveUnknownAs(''), false);

    await withCast({}, async ({ c }) => {
        const folded = [...NPC.framesOf(c.chat, 0, scene.castPack().npcs).at(-1).values()];
        const hHesk = N.handleOf('hesk');

        // 1. Optional [h] handle resolves to real name (standalone, after real name, and after label)
        const r1 = N.storeCheck(`[${hHesk}] handed over a key.`, folded);
        assert.equal(r1.text, 'Hesk handed over a key.');
        assert.equal(r1.flagged, false);
        assert.equal(r1.resolved.length, 1);
        assert.equal(r1.resolved[0].id, 'hesk');

        const r2 = N.storeCheck(`Hesk [${hHesk}] paid the tab.`, folded);
        assert.equal(r2.text, 'Hesk paid the tab.');
        assert.equal(r2.flagged, false);

        const r3 = N.storeCheck(`Saw the bald smith [${hHesk}] near the bar.`, folded);
        assert.equal(r3.text, 'Saw Hesk near the bar.');
        assert.equal(r3.flagged, false);

        // 2. Distinctive unknownAs -> flagged, NEVER rewritten
        const r4 = N.storeCheck('Owes a debt to the bald smith.', folded);
        assert.equal(r4.text, 'Owes a debt to the bald smith.');
        assert.equal(r4.flagged, true);
        assert.equal(r4.warnings.length, 1);
        assert.equal(r4.warnings[0].id, 'hesk');
        assert.equal(r4.warnings[0].kind, 'unknownAs');

        // 3. Known figure label (with flexible article "the" vs "a") -> flagged, NEVER rewritten
        const r5 = N.storeCheck('Spoke quietly with the bulky shrouded figure.', folded);
        assert.equal(r5.text, 'Spoke quietly with the bulky shrouded figure.');
        assert.equal(r5.flagged, true);
        assert.equal(r5.warnings[0].id, 'hesk');
        assert.equal(r5.warnings[0].kind, 'figure');

        // 4. Bare common noun phrases ("the guard", "the woman") -> left alone, NO flag
        const r6 = N.storeCheck('Argued with the guard and the woman outside.', folded);
        assert.equal(r6.text, 'Argued with the guard and the woman outside.');
        assert.equal(r6.flagged, false);
        assert.equal(r6.warnings.length, 0);

        // 5. Real name & alias -> stay as written, NO flag
        const r7 = N.storeCheck('Hesk and Red Hesk run the tavern.', folded);
        assert.equal(r7.text, 'Hesk and Red Hesk run the tavern.');
        assert.equal(r7.flagged, false);

        // 5b. appearance.disguise alone (no figureOf wiring) still flags without rewriting
        const r5b = N.storeCheck('Saw the grey pilgrim by the gate.', [{ id: 'x', name: 'Xan', appearance: { disguise: 'a grey pilgrim' } }], { figureOf: () => null });
        assert.equal(r5b.text, 'Saw the grey pilgrim by the gate.');
        assert.equal(r5b.flagged, true);
        assert.equal(r5b.warnings[0].kind, 'figure');

        // 6. resolveHandles: false keeps even [h] verbatim (for user edits)
        const r8 = N.storeCheck(`Met [${hHesk}] and the bald smith.`, folded, { resolveHandles: false });
        assert.equal(r8.text, `Met [${hHesk}] and the bald smith.`);
        assert.equal(r8.flagged, true);
        assert.equal(r8.resolved.length, 0);
    });
});

test('P3b [id|disguised] memory markers: markDisguisedMemory, renderDisguisedMemory, and maskText safety', async () => {
    await withCast({ heskDisguise: 'a bulky shrouded figure', maraKnowsHesk: true, maraSeesHesk: true, brynSeesHesk: false }, async ({ c }) => {
        const folded = [...NPC.framesOf(c.chat, 0, scene.castPack().npcs).at(-1).values()];
        const bryn = folded.find(p => p.id === 'bryn');
        const mara = folded.find(p => p.id === 'mara');
        const hesk = folded.find(p => p.id === 'hesk');

        // Bryn has NOT seen through Hesk -> Hesk and alias Red Hesk become [hesk|disguised]
        const marked = N.markDisguisedMemory('Hesk gave Bryn a coin; Red Hesk smiled.', bryn, folded);
        assert.equal(marked, '[hesk|disguised] gave Bryn a coin; [hesk|disguised] smiled.');

        // Mara HAS seen through Hesk -> real name stays Hesk (no disguise marker)
        const markedMara = N.markDisguisedMemory('Hesk gave Mara a coin.', mara, folded);
        assert.equal(markedMara, 'Hesk gave Mara a coin.');

        // Hesk's own memory never marks herself
        const markedSelf = N.markDisguisedMemory('Hesk locked the cellar.', hesk, folded);
        assert.equal(markedSelf, 'Hesk locked the cellar.');

        // Rendering for Bryn (has not seen through Hesk) -> figure label, capitalized at sentence start
        const renderedBefore = N.renderDisguisedMemory(marked, bryn, folded, { viewer: 'mara' });
        assert.equal(renderedBefore, 'A bulky shrouded figure gave Bryn a coin; a bulky shrouded figure smiled.');
        assert.doesNotMatch(renderedBefore, /\|disguised\]/);

        // Once Bryn sees through Hesk -> renders as viewer's label for Hesk ('Hesk' for Mara who knows & sees through Hesk)
        const brynUnmasked = { ...bryn, relations: { ...bryn.relations, hesk: { ...bryn.relations.hesk, sees: { value: true, at: 1, by: 'unmask' } } } };
        const foldedAfter = folded.map(p => (p.id === 'bryn' ? brynUnmasked : p));
        const renderedAfter = N.renderDisguisedMemory(marked, brynUnmasked, foldedAfter, { viewer: 'mara' });
        assert.equal(renderedAfter, 'Hesk gave Bryn a coin; Hesk smiled.');

        // maskText never leaks raw [id|disguised] even if called directly without pre-rendering
        const maskedDirect = N.maskText('[hesk|disguised] slipped out.', folded, { viewer: 'bryn', holder: bryn });
        assert.equal(maskedDirect, 'A bulky shrouded figure slipped out.');
        assert.doesNotMatch(maskedDirect, /\|disguised\]/);
    });
});

test('P3b tracker real handler: npc_fact & npc_memory storeCheck, Activity log, ⚠ cards, and [id|disguised] rendering', async () => {
    await withCast({ heskDisguise: 'a bulky shrouded figure', maraKnowsHesk: true, maraSeesHesk: true, brynSeesHesk: false }, async ({ c }) => {
        const ui = user(c, 'Bryn watches closely.');
        const ri = reply(c, 'The shrouded figure hands Bryn a sealed letter.');
        const hBryn = N.handleOf('bryn');
        const hHesk = N.handleOf('hesk');

        // Apply tracker result with:
        // 1) flagged npc_fact (distinctive unknownAs "the bald smith")
        // 2) npc_fact with [h] handle (should resolve to Hesk, no flag)
        // 3) npc_fact with bare common noun ("the guard", no flag)
        // 4) npc_memory naming disguised Hesk (should store [hesk|disguised] for Bryn)
        // 5) flagged npc_memory naming "the bald smith" (stored verbatim with ⚠ + Activity log)
        const ans = readTrackerAnswer(JSON.stringify({
            place: null,
            people: [
                { id: hBryn, action: 'fact', text: 'Suspects the bald smith of smuggling.' },
                { id: hBryn, action: 'fact', text: `Reports to [${hHesk}] on Tuesdays.` },
                { id: hBryn, action: 'fact', text: 'Works alongside the guard at the gate.' },
                { id: hBryn, action: 'memory', text: 'Hesk handed Bryn a sealed letter.' },
                { id: hBryn, action: 'memory', text: 'Saw the bald smith near the cellar.' },
            ],
            wait: null,
        }));
        await applyTrackerResult(ri, ans);

        const stamps = c.chat[ri].extra[NPC.NPC_KEY] ?? [];
        const facts = stamps.filter(s => s.type === 'npc_fact');
        const mems = stamps.filter(s => s.type === 'npc_memory');
        assert.equal(facts.length, 3);
        assert.equal(mems.length, 2);

        // Flagged fact: verbatim text (no rewrite), pending review card, storeWarn present, stampSummary shows ⚠
        assert.equal(facts[0].text, 'Suspects the bald smith of smuggling.');
        assert.equal(facts[0].pending, true);
        assert.ok(facts[0].storeWarn?.length >= 1);
        assert.match(NPC.stampSummary(facts[0], 'Bryn'), /⚠/);
        const cardDesc = C.personNote({ key: 'k', state: 'review', title: 'Lasting change for Bryn: ' + facts[0].text + ' ⚠', who: 'Bryn', warnings: facts[0].storeWarn });
        assert.ok(cardDesc.notes.some(n => n.cls === 'worldscrawl_store_warn' && n.text.includes('⚠')));

        // Handle-resolved fact: [h] -> Hesk, no storeWarn
        assert.equal(facts[1].text, 'Reports to Hesk on Tuesdays.');
        assert.equal(facts[1].storeWarn, undefined);

        // Bare noun fact: no storeWarn
        assert.equal(facts[2].text, 'Works alongside the guard at the gate.');
        assert.equal(facts[2].storeWarn, undefined);

        // Disguised memory: stored with [hesk|disguised] for Bryn, claimResult === 'landed'
        assert.equal(mems[0].note, '[hesk|disguised] handed Bryn a sealed letter.');
        assert.equal(mems[0].storeWarn, undefined);
        const liveBryn = NPC.npcAt(c.chat, ri, scene.castPack().npcs, 'bryn');
        assert.equal(NPC.claimResult(liveBryn, mems[0]), 'landed');

        // Flagged memory: stored verbatim (not rewritten), storeWarn present, stampSummary shows ⚠
        assert.equal(mems[1].note, 'Saw the bald smith near the cellar.');
        assert.ok(mems[1].storeWarn?.length >= 1);
        assert.match(NPC.stampSummary(mems[1], 'Bryn'), /⚠/);

        // Activity log recorded both store check warnings
        const notes = callNotes(c.chat[ri]).filter(n => n.kind === 'store check');
        assert.equal(notes.length, 2);
        assert.ok(notes.every(n => n.status === 'warn' && n.reason.includes('⚠')));

        // Narrator slices and tracker listedPeople NEVER show raw [hesk|disguised]
        const env = scene.npcEnv(c.chat, { address: TAVERN });
        const present = NPC.presentAt(c.chat, ri, scene.castPack().npcs, env);
        const everyone = [...NPC.framesOf(c.chat, ri, scene.castPack().npcs).at(-1).values()];
        const slicesBefore = NPC.npcSlices(present, { id: 'bryn', depth: 'focused' }, { pc: 'Mara', people: everyone, viewer: 'mara' });
        assert.doesNotMatch(slicesBefore.npc_focus, /\|disguised\]/);
        assert.match(slicesBefore.npc_focus, /A bulky shrouded figure handed Bryn a sealed letter/);

        const listedBefore = scene.listedPeople(c.chat, ri, { address: TAVERN });
        const brynListed = listedBefore.find(x => x.npcId === 'bryn');
        assert.ok(brynListed.memory.some(m => m.includes('A bulky shrouded figure handed Bryn a sealed letter')));
        assert.ok(brynListed.memory.every(m => !m.includes('|disguised]')));

        // Now Bryn unmasks Hesk -> Bryn's memory renders with Mara's (V's) label ('Hesk')!
        const r2 = reply(c, 'Hesk pulls back the hood.');
        await applyTrackerResult(r2, readTrackerAnswer(JSON.stringify({ place: null, people: [{ id: hHesk, action: 'unmask', who: hBryn }], wait: null })));
        const presentAfter = NPC.presentAt(c.chat, r2, scene.castPack().npcs, env);
        const everyoneAfter = [...NPC.framesOf(c.chat, r2, scene.castPack().npcs).at(-1).values()];
        const slicesAfter = NPC.npcSlices(presentAfter, { id: 'bryn', depth: 'focused' }, { pc: 'Mara', people: everyoneAfter, viewer: 'mara' });
        assert.match(slicesAfter.npc_focus, /Hesk handed Bryn a sealed letter/);
        assert.doesNotMatch(slicesAfter.npc_focus, /\|disguised\]/);
    });
});

test('P3b Remember real handlers: checkRememberCard, rememberWith (Approve edited), and keepRemember [id|disguised]', async () => {
    await withCast({ heskDisguise: 'a bulky shrouded figure', maraKnowsHesk: true, maraSeesHesk: true }, async ({ c }) => {
        const folded = [...NPC.framesOf(c.chat, 0, scene.castPack().npcs).at(-1).values()];
        const hHesk = N.handleOf('hesk');

        // 1. checkRememberCard (model output): resolves [h], flags distinctive unknownAs & figure label, adds memory[0] to unconfirmed
        const rawGot = NPC.readRememberAnswer({
            name: 'Orin',
            identity: { role: 'helper of the bald smith', gist: `Works for [${hHesk}] in the cellar.` },
            personality: { wants: 'Impress the guard' },
            attitude: { value: 'friendly', reason: 'Saw a bulky shrouded figure vouch for Mara.' },
            facts: ['Keeps ledgers for the bald smith'],
            memory: ['Hesk paid Orin two silver.', 'Spoke with the bald smith at dawn.'],
            unconfirmed: [],
        });
        const checked = scene.checkRememberCard(rawGot, folded, { resolveHandles: true });
        assert.equal(checked.got.role, 'helper of the bald smith'); // NOT rewritten
        assert.equal(checked.got.gist, 'Works for Hesk in the cellar.'); // [h] resolved
        assert.ok(checked.got.unconfirmed.includes('identity.role'));
        assert.ok(checked.got.unconfirmed.includes('attitude'));
        assert.ok(checked.got.unconfirmed.includes('facts[0]'));
        assert.ok(checked.got.unconfirmed.includes('memory[1]'));
        assert.ok(!checked.got.unconfirmed.includes('personality.wants'), 'bare noun "the guard" is not flagged');
        assert.ok(!checked.got.unconfirmed.includes('identity.gist'), 'resolved handle is not flagged');
        assert.equal(C.unconfirmedField('memory[1]'), 'memory');
        assert.equal(unconfirmedKey('memory[1]'), 'memory');

        // rememberReview shows ⚠ on Memory row
        const rev = C.rememberReview({ key: '0|remember', name: 'Orin', phase: 'review', got: checked.got });
        const memRow = rev.panel.rows.find(r => r.field === 'memory');
        assert.match(memRow.label, /⚠/);

        // 2. rememberWith (Approve edited): user text kept verbatim (no handle rewrite), backup check flags ⚠
        const edited = scene.rememberWith(rawGot, { role: `friend of [${hHesk}] and the bald smith`, memory: 'Hesk handed Orin a lantern.' }, ['role', 'memory'], { people: folded });
        assert.equal(edited.got.role, `friend of [${hHesk}] and the bald smith`);
        assert.ok(edited.got.unconfirmed.includes('identity.role'));
        assert.ok(edited.storeWarnings?.length >= 1);

        // 3. keepRemember: writes npc_memory with [hesk|disguised] since newly remembered Orin has not seen through Hesk
        const ri = reply(c, 'Orin nods and wipes his hands.');
        c.chat[ri].extra[scene.REMEMBER_KEY] = { nid: 'rem1', name: 'Orin', status: 'review', proposal: { name: 'Orin', got: edited.got }, schedule: { status: 'ok', pick: { pattern: 'passing through', job: null, job_activity: null, home: null, favorites: [] } } };
        await scene.keepRemember(ri, { card: edited.got, storeWarnings: edited.storeWarnings });

        const memStamps = (c.chat[ri].extra[NPC.NPC_KEY] ?? []).filter(s => s.type === 'npc_memory');
        assert.equal(memStamps.length, 1);
        assert.equal(memStamps[0].note, '[hesk|disguised] handed Orin a lantern.');
        assert.ok(callNotes(c.chat[ri]).some(n => n.kind === 'store check' && n.status === 'warn'));
    });
});

test('P3b Cast editor: formWarnings flags distinctive unknownAs & figure labels without blocking Save, and npcChatEdit stamps [id|disguised]', async () => {
    await withCast({ heskDisguise: 'a bulky shrouded figure', maraKnowsHesk: true, maraSeesHesk: true, brynSeesHesk: false }, async ({ c }) => {
        const people = [
            { id: 'hesk', name: 'Hesk', aliases: ['Red Hesk'], unknownAs: 'the bald smith', disguise: 'a bulky shrouded figure', figureLabel: 'a bulky shrouded figure' },
            { id: 'mara', name: 'Mara', aliases: [], unknownAs: 'the guard', disguise: '', figureLabel: '' },
        ];
        const form = {
            id: 'bryn', name: 'Bryn', gist: 'Watches the bald smith closely', role: 'watchman',
            wants: 'Catch the bulky shrouded figure', reason: 'Argues with the guard',
            facts: [{ text: 'Owes the bald smith money', core: false }],
            memory: ['Saw a bulky shrouded figure leave.'],
            secrets: [{ text: 'Works for the bald smith', cover: '' }],
            relations: [], schedule: [], features: [], worn: [],
        };
        const w = formWarnings(form, { people });
        assert.match(w['gist.warn'], /⚠.*bald smith/);
        assert.match(w['wants.warn'], /⚠.*bulky shrouded figure/);
        assert.match(w['facts.warn'], /⚠.*bald smith/);
        assert.match(w['memory.warn'], /⚠.*bulky shrouded figure/);
        assert.match(w['secrets.warn'], /⚠.*bald smith/);
        assert.equal(w['reason.warn'], undefined, 'bare noun "the guard" does not warn');
        assert.equal(w['role.warn'], undefined);
        // Never blocks Save
        assert.deepEqual(formProblems(form), {});

        // npcChatEdit: stamps [hesk|disguised] on Bryn's new memory and logs storeWarn without rewriting text
        const ri = reply(c, 'Quiet evening.');
        const res = await scene.npcChatEdit({
            chatId: c.chatId, msg: ri, swipe: 0, id: 'bryn',
            stamps: [
                { type: 'npc_memory', note: 'Hesk warned Bryn at the door.' },
                { type: 'npc_fact', field: 'fact', text: 'Fears the bald smith.' },
            ],
        });
        assert.equal(res.ok, true);
        const stamps = c.chat[ri].extra[NPC.NPC_KEY] ?? [];
        const mem = stamps.find(s => s.type === 'npc_memory');
        const fact = stamps.find(s => s.type === 'npc_fact');
        assert.equal(mem.note, '[hesk|disguised] warned Bryn at the door.');
        assert.equal(fact.text, 'Fears the bald smith.'); // never rewritten
        assert.ok(fact.storeWarn?.length >= 1);
        assert.ok(callNotes(c.chat[ri]).some(n => n.kind === 'store check' && n.status === 'warn'));
    });
});

// ---- Coverage for the remaining P3b output / card / wiring paths (unit-mutant follow-ups).
const flush = (ms = 40) => new Promise(r => setTimeout(r, ms));
function drawAll(c) { const doc = makeDoc(c.chat.map((_, i) => i)); globalThis.document = doc; renderPatchCards(); return doc; }
const byText = (root, t) => root.querySelectorAll('.worldscrawl_card_btn').find(b => b.textContent === t);

test('P3b output paths: narratorView inspector memories and the engaged "Remembers" line render [id|disguised], never raw', async () => {
    await withCast({ heskDisguise: 'a bulky shrouded figure', maraKnowsHesk: true, maraSeesHesk: true, brynSeesHesk: false }, async ({ c }) => {
        const ui = user(c, 'Bryn watches closely.');
        const ri = reply(c, 'The shrouded figure hands Bryn a sealed letter.');
        await applyTrackerResult(ri, readTrackerAnswer(JSON.stringify({ place: null, people: [{ id: N.handleOf('bryn'), action: 'memory', text: 'Hesk handed Bryn a sealed letter.' }], wait: null })));
        const mems = (c.chat[ri].extra[NPC.NPC_KEY] ?? []).filter(s => s.type === 'npc_memory');
        assert.equal(mems[0].note, '[hesk|disguised] handed Bryn a sealed letter.');

        // Engaged "Remembers:" line on Bryn's present entry while someone else (Mara) is the focus
        const env = scene.npcEnv(c.chat, { address: TAVERN });
        const present = NPC.presentAt(c.chat, ri, scene.castPack().npcs, env);
        const everyone = [...NPC.framesOf(c.chat, ri, scene.castPack().npcs).at(-1).values()];
        const tiers = { bryn: { tier: 'engaged' }, mara: { tier: 'engaged' }, hesk: { tier: 'engaged' } };
        const slices = NPC.npcSlices(present, { id: 'mara', depth: 'focused' }, { tiers, pc: 'Mara', people: everyone, viewer: 'mara' });
        assert.match(slices.npcs_present, /Remembers: A bulky shrouded figure handed Bryn a sealed letter/);
        assert.doesNotMatch(slices.npcs_present, /\|disguised\]/);

        // Narrator preview inspector: the next reply's user line focuses Bryn deeply
        user(c, 'I look at Bryn.', { worldscrawl_focus: { id: 'bryn', depth: 'focused' } });
        const rNext = reply(c, 'Bryn nods.');
        const view = NPC.narratorView(c.chat, rNext, scene.castPack().npcs, env);
        const brynRow = view.listed.find(x => x.id === 'bryn');
        assert.ok(brynRow, JSON.stringify(view.listed));
        assert.ok(brynRow.memories.length >= 1, JSON.stringify(brynRow));
        assert.ok(brynRow.memories.some(m => m.includes('A bulky shrouded figure handed Bryn a sealed letter')), JSON.stringify(brynRow.memories));
        assert.ok(brynRow.memories.every(m => !m.includes('|disguised]')));
    });
});

test('P3b cards: pending fact and kept memory cards show the store-check ⚠ in the title and the warning text', async () => {
    await withCast({ heskDisguise: 'a bulky shrouded figure' }, async ({ c }) => {
        globalThis.toastr = { info() {}, success() {}, warning() {}, error() {} };
        user(c, 'Bryn watches closely.');
        const ri = reply(c, 'Bryn frowns.');
        const hBryn = N.handleOf('bryn');
        await applyTrackerResult(ri, readTrackerAnswer(JSON.stringify({ place: null, people: [
            { id: hBryn, action: 'fact', text: 'Suspects the bald smith of smuggling.' },
            { id: hBryn, action: 'memory', text: 'Saw the bald smith near the cellar.' },
            { id: hBryn, action: 'fact', text: 'Works alongside the guard at the gate.' },
        ], wait: null })));
        const doc = drawAll(c);
        const cards = [...doc.querySelectorAll('.worldscrawl_card_fact')].map(e => e.textContent);
        const all = cards.join(' | ');
        const fact = cards.find(t => t.includes('Suspects the bald smith of smuggling.'));
        assert.ok(fact, all);
        assert.match(fact, /Lasting change for Bryn: Suspects the bald smith of smuggling\. ⚠/);
        const mem = cards.find(t => t.includes('Saw the bald smith near the cellar.'));
        assert.ok(mem, all);
        assert.match(mem, /⚠/);
        const plain = cards.find(t => t.includes('Works alongside the guard at the gate.'));
        assert.ok(plain, all);
        assert.doesNotMatch(plain, /⚠/);
        const warnEls = [...doc.querySelectorAll('.worldscrawl_store_warn')].map(e => e.textContent);
        assert.ok(warnEls.length >= 2, JSON.stringify(warnEls) + ' :: ' + all);
        assert.ok(warnEls.every(t => /bald smith/.test(t) && t.startsWith('⚠')), JSON.stringify(warnEls));
    });
});

test('P3b storeCheck: place names are left alone, short labels and labels equal to a real name are not flagged, each label source flags', async () => {
    await withCast({ heskDisguise: 'a bulky shrouded figure' }, async ({ c }) => {
        const folded = [...NPC.framesOf(c.chat, 0, scene.castPack().npcs).at(-1).values()];
        // Place names: a label that is part of a map place name (\"Bald Smith Lane\") is not flagged there ...
        N.configureNames({ places: () => ['Bald Smith Lane', 'Common Room'] });
        try {
            const rp = N.storeCheck('Waited on Bald Smith Lane for Mara.', folded);
            assert.equal(rp.warnings.length, 0, JSON.stringify(rp.warnings));
            assert.equal(N.storeCheck('Waited for the bald smith.', folded).flagged, true, 'outside the place name the label is flagged');
            // ... and a real name inside a place name is not turned into a marker on write.
            N.configureNames({ places: () => ["Hesk's Room", 'Common Room'] });
            const bryn = folded.find(p => p.id === 'bryn');
            assert.equal(N.markDisguisedMemory("Bryn saw Hesk in Hesk's Room.", bryn, folded), "Bryn saw [hesk|disguised] in Hesk's Room.");
        } finally {
            await scene.refreshLivePlaces();
            N.configureNames({ places: () => scene.castPack()?.names ?? [] });
        }

        // Labels shorter than 3 characters are never flagged
        const rs = N.storeCheck('Saw Bo run.', [{ id: 'bo', name: 'Boren', appearance: { disguise: 'Bo' } }], { figureOf: () => null });
        assert.equal(rs.flagged, false);
        // A label identical to the person's own real name or alias is not flagged
        const rn = N.storeCheck('Hesk poured ale.', [{ id: 'h2', name: 'Hesk', appearance: { disguise: 'Hesk' } }], { figureOf: () => null });
        assert.equal(rn.flagged, false);

        // Each label source alone: top-level disguise, figureLabel, and the live figure label
        const d1 = N.storeCheck('Saw the grey pilgrim.', [{ id: 'x', name: 'Xan', disguise: 'a grey pilgrim' }], { figureOf: () => null });
        assert.equal(d1.flagged, true);
        const d2 = N.storeCheck('Saw the hooded monk.', [{ id: 'y', name: 'Yara', figureLabel: 'a hooded monk' }], { figureOf: () => null });
        assert.equal(d2.flagged, true);
        const d3 = N.storeCheck('Saw the veiled nun.', [{ id: 'z', name: 'Zed' }], { figureOf: () => ({ label: 'a veiled nun' }) });
        assert.equal(d3.flagged, true);

        // "Alias [h]": the handle is dropped, the alias stays
        const hHesk = N.handleOf('hesk');
        const ra = N.storeCheck(`Red Hesk [${hHesk}] paid the tab.`, folded);
        assert.equal(ra.text, 'Red Hesk paid the tab.');
        // an alias that does not end in the real name: "Redfang [h]" keeps the alias and drops the handle
        const rf = N.storeCheck(`Redfang [${hHesk}] paid the tab.`, [...folded.filter(p => p.id !== 'hesk'), { ...folded.find(p => p.id === 'hesk'), aliases: ['Red Hesk', 'Redfang'] }]);
        assert.equal(rf.text, 'Redfang paid the tab.');
    });
});

test('P3b [id|disguised]: existing markers survive a re-mark, in-view witnessing counts as seen through, viewer false gives the real name', async () => {
    await withCast({ heskDisguise: 'a bulky shrouded figure', maraKnowsHesk: true, maraSeesHesk: true, brynSeesHesk: false }, async ({ c }) => {
        const folded = [...NPC.framesOf(c.chat, 0, scene.castPack().npcs).at(-1).values()];
        const bryn = folded.find(p => p.id === 'bryn');
        const again = N.markDisguisedMemory('[hesk|disguised] waved at Bryn. Hesk left.', bryn, folded);
        assert.equal(again, '[hesk|disguised] waved at Bryn. [hesk|disguised] left.');
        // a marker whose id equals that person's name in the same case is kept whole on a re-mark
        const pip = { id: 'pip', name: 'pip', appearance: { disguise: 'a small shadow' }, relations: {} };
        assert.equal(N.markDisguisedMemory('[pip|disguised] waved at Bryn. pip left.', bryn, [...folded, pip]), '[pip|disguised] waved at Bryn. [pip|disguised] left.');

        // Holder Bryn saw through Hesk, but viewer Mara does not know Hesk's name: viewer false -> real name
        const brynSees = { ...bryn, relations: { ...bryn.relations, hesk: { ...bryn.relations.hesk, sees: { value: true, at: 1, by: 'unmask' } } } };
        const maraNo = folded.map(p => (p.id === 'bryn' ? brynSees : p.id === 'mara' ? { ...p, relations: { ...p.relations, hesk: { ...p.relations.hesk, knows: { state: 'met' }, sees: { value: false } } } } : p));
        const asMara = N.renderDisguisedMemory('[hesk|disguised] left.', brynSees, maraNo, { viewer: 'mara' });
        const asReal = N.renderDisguisedMemory('[hesk|disguised] left.', brynSees, maraNo, { viewer: false });
        assert.equal(asReal, 'Hesk left.');
        assert.notEqual(asMara, asReal, 'Mara does not know the name, so her label differs from the real name');
    });

    // Full concealment witnessed in view by the holder: no marker on write, and an old marker renders as the viewer's label
    await withCast({ heskDisguise: '', maraKnowsHesk: true, maraSeesHesk: false, brynSeesHesk: false }, async ({ c }) => {
        const i = reply(c, 'Hesk pulls on a black full veil robe and blindfold.');
        for (const item of ['black full veil robe', 'blindfold']) {
            await applyTrackerResult(i, readTrackerAnswer(JSON.stringify({ place: null, people: [{ id: N.handleOf('hesk'), action: 'outfit', op: 'add', item }], wait: null })));
            const s = (c.chat[i].extra[NPC.NPC_KEY] ?? []).find(x => x.type === 'npc_appearance' && x.candidate && !x.committed);
            assert.ok(s, 'review proposal created for ' + item);
            assert.equal(scene.decideNpc(c.chat, s.identity, s.decisionRev, 'approve', { token: s.candidate.token, elapsed: scene.npcClock(c.chat, i).elapsed }).ok, true);
        }
        const folded = [...NPC.framesOf(c.chat, i, scene.castPack().npcs).at(-1).values()];
        const mara = folded.find(p => p.id === 'mara');
        assert.equal(N.isFigureMasked(folded.find(p => p.id === 'hesk'), 'mara', folded), false, 'Mara witnessed the veil');
        assert.equal(N.markDisguisedMemory('Hesk pulled on the veil.', mara, folded), 'Hesk pulled on the veil.');
        const rendered = N.renderDisguisedMemory('[hesk|disguised] pulled on the veil.', mara, folded, { viewer: 'mara' });
        assert.match(rendered, /^Hesk/);
    });
});

test('P3b Remember real model path: offerRemember + prefetch checks the parsed card (⚠ unconfirmed + Activity log); Approve edited through the card passes its store warnings on', async () => {
    await withCast({ heskDisguise: 'a bulky shrouded figure', maraKnowsHesk: true, maraSeesHesk: true }, async ({ c }) => {
        globalThis.toastr = { info() {}, success() {}, warning() {}, error() {} };
        const answer = { name: 'Orin', pronouns: 'he', identity: { role: 'helper of the bald smith', gist: 'A quiet cellar hand.' }, personality: { manner: 'Quiet.', speech: 'Low.', wants: 'Keep his job' },
            appearance: { gist: 'thin man', notes: 'Thin.' }, outfit: { note: 'A stained apron.' }, attitude: { value: 'friendly', reason: 'You tipped him.' }, facts: ['Works in the cellar'], memory: ['Met Mara at the bar.'], unconfirmed: [] };
        c.generateRaw = async args => (/Remember this person/.test(String(args?.prompt ?? '')) ? JSON.stringify(answer) : '{}');
        const ri = reply(c, 'Orin nods and wipes his hands.');
        assert.equal((await scene.offerRemember(c.chat[ri], 'Orin')).ok, true);
        drawAll(c); // drawing the card starts the Remember call
        await flush(150);
        const card = c.chat[ri].extra[scene.REMEMBER_KEY];
        assert.ok(card.proposal?.got, JSON.stringify(card));
        assert.ok(card.proposal.got.unconfirmed.includes('identity.role'), JSON.stringify(card.proposal.got.unconfirmed));
        assert.ok(callNotes(c.chat[ri]).some(n => n.kind === 'store check' && /Remember Orin/.test(n.reason)), JSON.stringify(callNotes(c.chat[ri])));

        // Approve edited on the drawn card, typing a memory that names a label
        const doc = drawAll(c);
        const remEl = () => doc.querySelector('.worldscrawl_remembercard');
        let el = remEl();
        assert.ok(el, 'remember card drawn');
        byText(el, 'Edit').click();
        await flush(20);
        const memBox = remEl().querySelector('.worldscrawl_remember_memory');
        assert.ok(memBox, 'memory box');
        memBox.value = 'Saw the bald smith at dawn.'; memBox.dispatchEvent({ type: 'input' });
        const before = callNotes(c.chat[ri]).filter(n => n.kind === 'store check').length;
        byText(remEl(), 'Approve edited').click();
        await flush(120);
        const after = callNotes(c.chat[ri]).filter(n => n.kind === 'store check');
        assert.ok((c.chat[ri].extra[NPC.NPC_KEY] ?? []).some(s => s.type === 'npc_create'), 'remembered');
        assert.ok(after.length > before, 'Approve edited logs its store-check warning: ' + JSON.stringify(after));
        const kept = (c.chat[ri].extra[NPC.NPC_KEY] ?? []).filter(s => s.type === 'npc_memory');
        assert.ok(kept.some(s => s.note === 'Saw the bald smith at dawn.'), JSON.stringify(kept));
    });
});

test('P3b Cast editor data: mapNpcs carries the live figure label, and formWarnings flags role and gist labels', async () => {
    await withCast({ heskDisguise: 'a bulky shrouded figure' }, async ({ c }) => {
        reply(c, 'Evening.');
        const row = scene.mapNpcs(c.chat, { address: TAVERN }).find(n => n.id === 'hesk');
        assert.ok(row, 'hesk row');
        assert.match(row.figureLabel, /bulky shrouded figure/);
        const people = [{ id: 'hesk', name: 'Hesk', aliases: ['Red Hesk'], unknownAs: 'the bald smith', disguise: 'a bulky shrouded figure', figureLabel: 'a bulky shrouded figure' }];
        const w = formWarnings({ id: 'orin', name: 'Orin', role: 'helper of the bald smith', gist: 'Quiet.', facts: [], memory: [], secrets: [], relations: [] }, { people });
        assert.match(w['role.warn'] ?? '', /⚠.*bald smith/);
    });
});

// ---- P3b R1: card edits refresh storeWarn / [id|disguised]; Cast editor role/gist skip the character's own unknownAs.
const noteEl = (doc, re) => [...doc.querySelectorAll('.worldscrawl_card_fact')].find(e => re.test(e.textContent));
async function editNote(c, re, typed) {
    let doc = drawAll(c);
    const el0 = noteEl(doc, re);
    assert.ok(el0, 'card ' + re);
    byText(el0, 'Edit').click();
    await flush(20);
    doc = drawAll(c) && doc;
    const el = noteEl(doc, re);
    const box = el.querySelector('.worldscrawl_note_text');
    assert.ok(box, 'note box');
    box.value = typed; box.dispatchEvent({ type: 'input' });
    byText(el, 'Approve edited').click();
    await flush(60);
    return doc;
}
const storeNotes = (m) => callNotes(m).filter(n => n.kind === 'store check');

test('P3b R1 card edits: editing a ⚠ npc_fact card (Approve edited on a pending one, Save on a kept one) clears storeWarn when fixed and updates it when still flagged', async () => {
    await withCast({ heskDisguise: 'a bulky shrouded figure' }, async ({ c }) => {
        globalThis.toastr = { info() {}, success() {}, warning() {}, error() {} };
        user(c, 'Bryn watches closely.');
        const ri = reply(c, 'Bryn frowns.');
        const hBryn = N.handleOf('bryn');
        await applyTrackerResult(ri, readTrackerAnswer(JSON.stringify({ place: null, people: [
            { id: hBryn, action: 'fact', text: 'Suspects the bald smith of smuggling.' },
            { id: hBryn, action: 'fact', text: 'Fears the bald smith.' },
        ], wait: null })));
        const facts = () => (c.chat[ri].extra[NPC.NPC_KEY] ?? []).filter(s => s.type === 'npc_fact');
        const [pend, kept] = facts();
        assert.ok(pend.pending && pend.storeWarn?.length >= 1 && kept.storeWarn?.length >= 1);
        // Kept fact first (Save): fix the label -> storeWarn cleared, no new warning logged.
        delete kept.pending;
        let n0 = storeNotes(c.chat[ri]).length;
        await editNote(c, /Fears the bald smith\./, 'Fears Hesk.');
        assert.equal(kept.text, 'Fears Hesk.');
        assert.equal(kept.storeWarn, undefined, 'kept fact fixed: ' + JSON.stringify(kept));
        assert.equal(storeNotes(c.chat[ri]).length, n0, 'clearing logs nothing new');
        // Pending fact (Approve edited): still flagged with a different label -> storeWarn updated and logged.
        await editNote(c, /Suspects the bald smith of smuggling\./, 'Suspects a bulky shrouded figure of smuggling.');
        assert.equal(pend.text, 'Suspects a bulky shrouded figure of smuggling.');
        assert.equal(pend.pending, undefined);
        assert.ok(pend.storeWarn?.length >= 1, 'still flagged');
        assert.match(pend.storeWarn.join(' '), /bulky shrouded figure/);
        assert.doesNotMatch(pend.storeWarn.join(' '), /bald smith/);
        assert.ok(storeNotes(c.chat[ri]).length > n0, 'changed warning logged');
        // Pending fact fixed through Approve edited clears.
        scene.addNpcStamp(c.chat[ri], { ...structuredClone(pend), text: 'Owes the bald smith coin.', pending: true, storeWarn: pend.storeWarn, decisionRev: 1 });
        const third = facts().find(s => s.text === 'Owes the bald smith coin.');
        await editNote(c, /Owes the bald smith coin\./, 'Owes Hesk coin.');
        assert.equal(third.text, 'Owes Hesk coin.');
        assert.equal(third.pending, undefined);
        assert.equal(third.storeWarn, undefined, 'pending fact fixed: ' + JSON.stringify(third));
        const doc = drawAll(c);
        assert.doesNotMatch(noteEl(doc, /Owes Hesk coin\./).textContent, /⚠/);
        assert.doesNotMatch(noteEl(doc, /Fears Hesk\./).textContent, /⚠/);
        assert.match(noteEl(doc, /bulky shrouded figure of smuggling/).textContent, /⚠/);
    });
});

test('P3b R1 card edits: editing an npc_memory card clears storeWarn and re-runs markDisguisedMemory ([hesk|disguised] when the holder has not seen through)', async () => {
    await withCast({ heskDisguise: 'a bulky shrouded figure', maraKnowsHesk: true, maraSeesHesk: true, brynSeesHesk: false }, async ({ c }) => {
        globalThis.toastr = { info() {}, success() {}, warning() {}, error() {} };
        user(c, 'Bryn watches closely.');
        const ri = reply(c, 'Bryn frowns.');
        const hBryn = N.handleOf('bryn');
        await applyTrackerResult(ri, readTrackerAnswer(JSON.stringify({ place: null, people: [
            { id: hBryn, action: 'memory', text: 'Saw the bald smith near the cellar.' },
            { id: hBryn, action: 'memory', text: 'Saw the hooded figure near the well.' },
        ], wait: null })));
        const mems = (c.chat[ri].extra[NPC.NPC_KEY] ?? []).filter(s => s.type === 'npc_memory');
        const [flagged, plain] = mems;
        assert.ok(flagged.storeWarn?.length >= 1);
        await editNote(c, /Saw the bald smith near the cellar\./, 'Saw Hesk near the cellar.');
        assert.equal(flagged.storeWarn, undefined, 'memory fixed: ' + JSON.stringify(flagged));
        assert.equal(flagged.note, 'Saw [hesk|disguised] near the cellar.', 'edited memory re-marked for Bryn: ' + flagged.note);
        // Still flagged after an edit: warning stays (updated), label kept verbatim.
        await editNote(c, /Saw the hooded figure near the well\./, 'Saw the bald smith near the well.');
        assert.equal(plain.note, 'Saw the bald smith near the well.');
        assert.ok(plain.storeWarn?.length >= 1);
        assert.match(plain.storeWarn.join(' '), /bald smith/);
    });
    await withCast({ heskDisguise: 'a bulky shrouded figure', maraKnowsHesk: true, maraSeesHesk: true, brynSeesHesk: true }, async ({ c }) => {
        globalThis.toastr = { info() {}, success() {}, warning() {}, error() {} };
        user(c, 'Bryn watches closely.');
        const ri = reply(c, 'Bryn frowns.');
        const hBryn = N.handleOf('bryn');
        await applyTrackerResult(ri, readTrackerAnswer(JSON.stringify({ place: null, people: [
            { id: hBryn, action: 'memory', text: 'Saw the bald smith near the cellar.' },
        ], wait: null })));
        const m = (c.chat[ri].extra[NPC.NPC_KEY] ?? []).find(s => s.type === 'npc_memory');
        await editNote(c, /Saw the bald smith near the cellar\./, 'Saw Hesk near the cellar.');
        assert.equal(m.note, 'Saw Hesk near the cellar.', 'holder saw through: no marker');
        assert.equal(m.storeWarn, undefined);
    });
});

test('P3b R1 Cast editor: formWarnings does not self-warn on a character\'s own role/gist with a 2+ word unknownAs, but still warns about other characters\' labels', async () => {
    const people = [
        { id: 'hesk', name: 'Hesk', aliases: ['Red Hesk'], unknownAs: 'the bald smith', disguise: 'a bulky shrouded figure', figureLabel: 'a bulky shrouded figure' },
        { id: 'orin', name: 'Orin', aliases: [], unknownAs: 'the quiet cellar hand', disguise: '', figureLabel: '' },
    ];
    const self = formWarnings({ id: 'hesk', name: 'Hesk', role: 'the bald smith of Riverton', gist: 'Everyone calls the bald smith stubborn.', wants: '', reason: '', facts: [], memory: [], secrets: [], relations: [] }, { people });
    assert.equal(self['role.warn'], undefined, JSON.stringify(self));
    assert.equal(self['gist.warn'], undefined, JSON.stringify(self));
    const other = formWarnings({ id: 'hesk', name: 'Hesk', role: 'friend of the quiet cellar hand', gist: 'Quiet.', wants: '', reason: '', facts: [], memory: [], secrets: [], relations: [] }, { people });
    assert.match(other['role.warn'] ?? '', /⚠.*quiet cellar hand/);
    const orin = formWarnings({ id: 'orin', name: 'Orin', role: 'helper of the bald smith', gist: 'Quiet.', wants: '', reason: '', facts: [], memory: [], secrets: [], relations: [] }, { people });
    assert.match(orin['role.warn'] ?? '', /⚠.*bald smith/);
    // Own memory/facts/secrets/wants still checked as before (only role/gist skip self).
    const mem = formWarnings({ id: 'hesk', name: 'Hesk', role: '', gist: '', wants: 'Fool the bald smith', reason: '', facts: [{ text: 'Owes the bald smith coin', core: false }], memory: ['Saw the bald smith at dawn.'], secrets: [{ text: 'Is the bald smith', cover: '' }], relations: [] }, { people });
    for (const k of ['wants', 'facts', 'memory', 'secrets']) assert.match(mem[k + '.warn'] ?? '', /⚠.*bald smith/, k + ' still checks the character themself: ' + JSON.stringify(mem));
});
