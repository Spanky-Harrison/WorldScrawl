// LD-7 M3a slice 1: a zone id (marks[].at) and gistFrom never go into a prompt, and a full rewrite's reply cannot overwrite them.
// Drives the real handlers (applyTrackerResult -> askFull, decideNpc, npcAt, askRewriteGist, askSplitFeatures, npcSlices) with Hesk's shipped file.
import { pickPc } from './helpers.mjs';
import './ststub.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ANATOMY } from '../../plugin/anatomy.mjs';
import { anatomyFor } from '../../plugin/shared/zones.mjs';
import { mergeFullMarks, promptAppearance, RESERVED_FEATURE_KEYS } from '../../plugin/shared/npc.mjs';
import { validateRecord } from '../../plugin/npc.mjs';
import { formFromRecord, formWarnings } from '../../plugin/ui/castdata.mjs';
import { hesk } from './fixtures/hesk.v2.mjs';
import { targetIndex, npcSlices } from '../../extension/npc.mjs';

const ext = await import('../../extension/index.js');
const { trackerPeopleLines } = await import('../../extension/tracker.mjs');
const { NPC_KEY } = await import('../../extension/npc.mjs');
const { applyTrackerResult } = await import('../../extension/discovery.mjs');
const { decideNpc } = await import('../../extension/scene.mjs');
const { askRewriteGist, askSplitFeatures } = await import('../../extension/owners.mjs');
const { loadCalendar, rememberWorlds } = await import('../../extension/clock.mjs');
const { npcAt } = await import('../../extension/npc.mjs');
await loadCalendar();

const PROMPTS = JSON.parse(fs.readFileSync(new URL('../../plugin/prompts/default.json', import.meta.url), 'utf8'));
const ZONE_IDS = anatomyFor(ANATOMY, 'human').regions.flatMap(r => r.zones.map(z => z.id));
/** The prompt-wide guard: no anatomy zone id as a word, and no gistFrom key. */
const leaks = text => [...ZONE_IDS.filter(id => new RegExp(`(^|[^a-z_])${id}($|[^a-z_])`).test(text)), ...(/gistFrom/.test(text) ? ['gistFrom'] : [])];
const textOfCall = a => `${a.prompt ?? ''}\n${a.systemPrompt ?? ''}\n${JSON.stringify(a.messages ?? '')}`;

const HESK = hesk({ appearance: { notes: 'Tall and raw-boned.' }, outfit: { note: 'Black widow weeds.' } });
const rec = () => ({ ok: true, ...HESK, looks: HESK.appearance.gist, body: HESK.appearance.notes, outfit: HESK.outfit.note, worn: HESK.outfit.worn ?? [], carried: HESK.outfit.carried ?? [] });

function boot(reply) {
    ext.setPrompts(PROMPTS);
    rememberWorlds({ default: 'riverton', worlds: [{ id: 'riverton', name: 'Riverton', cast: [rec()] }] });
    const c = SillyTavern.getContext();
    c.chatId = 'm3a1'; c.getCurrentChatId = () => 'm3a1';
    c.chatMetadata = { worldscrawl_enabled: true };
    c.saveChat = async () => {}; c.saveSettingsDebounced = () => {}; c.updateMessageBlock = () => {}; c.setExtensionPrompt = () => {};
    const calls = [];
    c.generateRaw = async args => { calls.push(args); return reply; };
    Object.assign(ext.settings(), { flagNpcs: true, flagTags: true });
    c.chat = pickPc([{ mes: 'The landlady is at the bar.', is_user: false, swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: 'm3a1' } }]);
    return { c, calls };
}
const GNOLL = JSON.stringify({ appearance: {
    gist: 'a hyena-headed woman', notes: 'a furred gnoll', gistFrom: ['nonsense'],
    features: { hair: 'a dark mane', eyes: 'amber' },
    marks: [
        { id: 'brow-scar', at: 'left eyebrow', text: 'a pale scar through the fur over her left eye' },
        { id: 'anchor', at: ['eye_r', 'neck_front'], where: 'over her heart', text: 'a faded anchor tattoo' },
        { id: 'fresh', at: ['hand_l'], where: 'her right cheek', text: 'a fresh burn' },
    ] }, outfit: { note: 'a dusty pelt' } });

test('a full rewrite of Hesk: the rendered rebuild prompt has no zone id and no gistFrom, and each mark is its text plus where', async () => {
    const { c, calls } = boot(GNOLL);
    await applyTrackerResult(0, { place: null, wait: null, people: [{ id: 'hesk', action: 'appearance', op: 'full', target: 'appearance', intent: 'turned into a gnoll' }] });
    const asked = calls.filter(a => /full-scope rewrite/.test(String(a.prompt ?? '')));
    assert.equal(asked.length, 1);
    const sent = textOfCall(asked[0]);
    assert.deepEqual(leaks(sent), [], 'no zone id or gistFrom in the rebuild prompt');
    assert.match(sent, /a thin white scar through her left eyebrow/, 'the mark text is sent');
    assert.match(sent, /a faded anchor tattoo over her heart/);
    assert.doesNotMatch(sent, /"at"/, 'no at key in the base JSON');
    assert.match(sent, /\{\s*"id": "brow-scar",\s*"text": "a thin white scar through her left eyebrow"\s*\}/, 'a mark is sent as {id, text} (where when it has one)');
    assert.match(sent, /"where":"\.\.\."/, 'the reply format asks for where, not at');
    assert.ok(c.chat[0].extra[NPC_KEY]?.length);
});

test('a full rewrite leaves her two marks\' at unchanged, a model-made mark is where only, and gistFrom is not the model\'s', async () => {
    const { c } = boot(GNOLL);
    await applyTrackerResult(0, { place: null, wait: null, people: [{ id: 'hesk', action: 'appearance', op: 'full', target: 'appearance', intent: 'turned into a gnoll' }] });
    const owner = (c.chat[0].extra[NPC_KEY] ?? []).find(s => s.type === 'npc_appearance' && s.candidate);
    assert.ok(decideNpc(c.chat, owner.identity, owner.decisionRev, 'approve', { token: owner.candidate.token, elapsed: 0 }).ok);
    const now = npcAt(c.chat, 0, [rec()], 'hesk', () => ({ elapsed: 0 }));
    const marks = now.appearance.marks;
    assert.equal(now.appearance.gist, 'a hyena-headed woman', 'the rewrite landed');
    assert.deepEqual(marks.map(m => m.id), ['brow-scar', 'anchor', 'fresh']);
    assert.deepEqual(marks[0].at, ['eye_l'], 'the model wrote at: "left eyebrow"; her zones stay');
    assert.deepEqual(marks[1].at, ['chest'], 'the model wrote other zones for the tattoo; hers stay');
    assert.equal(marks[1].where, 'over her heart');
    assert.equal(marks[2].at, undefined, 'a mark the model made up has no at');
    assert.equal(marks[2].where, 'her right cheek');
    assert.equal(marks[0].text, 'a pale scar through the fur over her left eye', 'the text is the model\'s');
    assert.deepEqual(now.appearance.gistFrom, ['build', 'hair', 'notes'], 'the model\'s gistFrom ("nonsense") is ignored; hers stays');
});

test('mergeFullMarks and promptAppearance, directly', () => {
    const old = [{ id: 'a', at: ['eye_l'], text: 'x', hint: 'h' }, { id: 'b', at: ['chest'], where: 'heart', text: 'y' }];
    const p = promptAppearance({ gist: 'g', gistFrom: ['hair'], marks: old, features: { hair: 'red' } });
    assert.deepEqual(p, { gist: 'g', marks: [{ id: 'a', text: 'x' }, { id: 'b', text: 'y', where: 'heart' }], features: { hair: 'red' } });
    assert.deepEqual(old[0].at, ['eye_l'], 'the source is not touched');
    const m = mergeFullMarks(old, [{ id: 'b', at: 'foo', text: 'y2' }, { text: 'new', at: ['hand_l'], where: 'palm' }, { id: 'a', text: '', }, { id: 'b', text: 'dup' }]);
    assert.deepEqual(m.map(x => x.id), ['b', 'mk_2', 'mk_3']);
    assert.deepEqual(m[0], { id: 'b', at: ['chest'], where: 'heart', text: 'y2' });
    assert.deepEqual(m[1], { id: 'mk_2', where: 'palm', text: 'new' });
    assert.equal(m[2].at, undefined, 'a repeated id is a new mark, not the old one\'s zones twice');
    assert.deepEqual(mergeFullMarks(old, undefined), old);
});

test('prompt-wide: tracker lines, engaged slices, light edit, gist rewrite and split carry no zone id and no gistFrom', async () => {
    const { c, calls } = boot('{"appearance":{"notes":"Tall, a little bent."}}');
    // the tracker's people line and target index
    const person = { id: 'hesk', name: 'Hesk', looks: HESK.appearance.gist, appearance: HESK.appearance, worn: [], carried: [], modifiers: [] };
    const idx = targetIndex(person);
    assert.match(idx, /marks: a thin white scar/);
    assert.deepEqual(leaks(trackerPeopleLines([{ id: 'hesk', name: 'Hesk', looks: person.looks, body: HESK.appearance.notes, targets: idx }])), []);
    // the engaged slices the narrator reads
    const slices = npcSlices([person], { id: 'hesk', depth: 'engaged' }, { tiers: { hesk: { tier: 'engaged', why: 'looked at' } }, lines: { said: 'I look at her' } });
    assert.deepEqual(leaks(JSON.stringify(slices)), []);
    // a light edit (a set on notes with no text), a gist rewrite and a split
    await applyTrackerResult(0, { place: null, wait: null, people: [{ id: 'hesk', action: 'appearance', op: 'set', target: 'appearance.notes', intent: 'she is hunched now' }] });
    await askRewriteGist('Hesk', { gist: HESK.appearance.gist, features: HESK.appearance.features, notes: HESK.appearance.notes });
    await askSplitFeatures({ name: 'Hesk', notes: HESK.appearance.notes, features: HESK.appearance.features });
    assert.ok(calls.length >= 3, `the light edit, the gist rewrite and the split all asked (${calls.length})`);
    for (const a of calls) assert.deepEqual(leaks(textOfCall(a)), [], `no leak in: ${String(a.prompt).slice(0, 60)}`);
    assert.ok(c.chat.length);
});

test('a feature key that is a field name warns in the validator and in the editor; the feature still wins', () => {
    assert.deepEqual(RESERVED_FEATURE_KEYS, ['age', 'size', 'height', 'build', 'build_detail', 'gait', 'disguise', 'notes', 'marks', 'gist', 'gistFrom']);
    const raw = { schema: 2, id: 'wren', name: 'Wren', identity: { gist: 'a ferry hand' }, appearance: { features: { hair: 'red', build: 'a big, raw-boned frame', marks: 'freckles' } } };
    const res = validateRecord(raw);
    assert.equal(res.ok, true, JSON.stringify(res.problems));
    const w = (res.warnings ?? []).filter(x => /has the name of the field/.test(x));
    assert.equal(w.length, 2, JSON.stringify(res.warnings));
    assert.match(w[0], /features\.build/);
    assert.match(w[1], /features\.marks/);
    assert.equal(res.appearance.features.build, 'a big, raw-boned frame', 'kept: the precedence rule is unchanged');
    const cleanRaw = { schema: 2, id: 'wren', name: 'Wren', identity: { gist: 'x' }, appearance: { features: { hair: 'red', frame: 'big' } } };
    const clean = validateRecord(cleanRaw);
    assert.equal((clean.warnings ?? []).filter(x => /has the name of the field/.test(x)).length, 0);
    const fw = formWarnings(formFromRecord(raw));
    assert.match(fw['features.warn'], /build, marks are also a field name/);
    assert.equal(formWarnings(formFromRecord(cleanRaw))['features.warn'], undefined);
});
