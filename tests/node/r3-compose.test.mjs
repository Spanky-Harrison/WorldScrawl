// R3 prompt wording under M2: light-edit is notes-only; full rewrite is a whole appearance JSON;
// Looks is assembled (no looks_summary side call); the narrator people block still says Wearing.
import { pickPc } from './helpers.mjs';
import './ststub.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { hesk } from './fixtures/hesk.v2.mjs';

const ext = await import('../../extension/index.js');
const scene = await import('../../extension/scene.mjs');
const { NPC_KEY, npcSlices } = await import('../../extension/npc.mjs');
const { applyTrackerResult } = await import('../../extension/discovery.mjs');
const { loadCalendar, rememberWorlds } = await import('../../extension/clock.mjs');
await loadCalendar();

const PROMPTS = JSON.parse(fs.readFileSync(new URL('../../plugin/prompts/default.json', import.meta.url), 'utf8'));
const TEXT = Object.fromEntries(PROMPTS.prompts.map(e => [e.id, e.text]));
const NOTES = 'A tall, raw-boned woman in her late forties. Two thick copper braids hang to her waist. Her face is weathered, with pale grey eyes.';
const OUTFIT = "Widow's black wool under a stained leather apron, and a ring of keys at her belt.";
const TIED = NOTES.replace(/Two thick copper braids[^.]*\./, 'Her copper braids are tied back in a knot for work.');
const OLD_BAN = /doorways, weather|Describe how they look, not what they are doing/;
const DRESSED = hesk({
    appearance: { gist: 'big woman, copper braids', gistFrom: ['build', 'hair'], features: { build: 'a big, raw-boned woman', hair: 'two copper braids wound tight at the crown' }, notes: NOTES },
    outfit: { note: OUTFIT, worn: [{ id: 'dress', garment: 'peasant_dress' }], carried: [] },
});

function boot(answer = () => JSON.stringify({ notes: TIED })) {
    ext.setPrompts(PROMPTS);
    const rec = { ok: true, ...DRESSED, looks: DRESSED.appearance.gist, body: NOTES, outfit: OUTFIT, worn: DRESSED.outfit.worn, carried: [] };
    rememberWorlds({ default: 'riverton', worlds: [{ id: 'riverton', name: 'Riverton', cast: [rec] }] });
    const c = SillyTavern.getContext();
    c.chatId = 'r3'; c.getCurrentChatId = () => 'r3';
    c.chatMetadata = { worldscrawl_enabled: true };
    c.saveChat = async () => {}; c.saveSettingsDebounced = () => {}; c.updateMessageBlock = () => {}; c.setExtensionPrompt = () => {};
    const calls = [];
    c.generateRaw = async args => {
        const prompt = String(args?.prompt ?? ''), system = String(args?.systemPrompt ?? '');
        calls.push({ system, prompt });
        return answer(prompt, system);
    };
    Object.assign(ext.settings(), { flagNpcs: true, flagTags: true });
    c.chat = pickPc([{ mes: 'The landlady comes in from the courtyard.', is_user: false, swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: 'm1' } }]);
    return { c, calls };
}
const ownerOn = (c, i = 0) => (c.chat[i].extra[NPC_KEY] ?? []).filter(s => s.type === 'npc_appearance').at(-1);

test('A1 + A3: the notes light-edit is a procedure with the shared rules; the old ban list is gone', async () => {
    const { c, calls } = boot();
    await applyTrackerResult(0, { place: null, wait: null, people: [{ id: 'hesk', action: 'appearance', op: 'set', target: 'appearance.notes' }] });
    assert.equal(calls.length, 1);
    assert.match(calls[0].system, /You make a small edit to a person's appearance notes/);
    assert.match(calls[0].system, /For each change, find the one phrase in the base it affects/);
    assert.match(calls[0].system, /as a portrait would show them/);
    assert.doesNotMatch(calls[0].system, OLD_BAN);
    assert.match(calls[0].prompt, /Edit the notes for /);
    assert.equal(ownerOn(c).candidate.phase, 'review');
});

test('A1: a notes light-edit that rewrites everything is asked once more with the retry line, then fails visibly', async () => {
    const REWRITTEN = 'A gaunt woman with cropped black hair. Her face is smooth and young. She has dark eyes.';
    const { c, calls } = boot(() => JSON.stringify({ notes: REWRITTEN }));
    await applyTrackerResult(0, { place: null, wait: null, people: [{ id: 'hesk', action: 'appearance', op: 'set', target: 'appearance.notes' }] });
    assert.equal(calls.length, 2);
    assert.match(calls[1].prompt, /Your last answer changed most of the base notes/);
    assert.equal(ownerOn(c).candidate.phase, 'failed');
});

test('A3: the full rewrite takes the same shared rules and does not keep the base sentences', async () => {
    const { c, calls } = boot(() => JSON.stringify({ appearance: { gist: 'a grey gnoll', notes: 'A hulking grey gnoll.' } }));
    await applyTrackerResult(0, { place: null, wait: null, people: [{ id: 'hesk', action: 'appearance', intent: 'turned into a gnoll', fields: 'body', scope: 'heavy' }] });
    assert.equal(calls.length, 1);
    assert.match(calls[0].system, /You rewrite a person's whole appearance as JSON/);
    assert.match(calls[0].system, /Do not keep the base's sentences/);
    assert.match(calls[0].system, /as a portrait would show them/);
    assert.doesNotMatch(calls[0].system, OLD_BAN);
    assert.match(calls[0].prompt, /Rewrite the whole appearance for /);
    assert.equal(ownerOn(c).candidate.phase, 'review');
});

test('A2: a leftover fields+intent item is engine-composed; there is no compose intent line to format', async () => {
    const { c, calls } = boot();
    await applyTrackerResult(0, { place: null, wait: null, people: [{ id: 'hesk', action: 'appearance', intent: 'hem damp', fields: 'outfit', scope: 'light' }] });
    assert.equal(calls.length, 0);
    const o = ownerOn(c);
    assert.equal(o.candidate.phase, 'review');
    assert.match(o.candidate.lastingPreview.outfit, /now hem damp/);
});

test('A4: Looks is assembled on approve (no looks_summary call); the narrator people block keeps Wearing:', async () => {
    const { c, calls } = boot();
    await applyTrackerResult(0, { place: null, wait: null, people: [{ id: 'hesk', action: 'appearance', intent: 'hem damp', fields: 'outfit', scope: 'light' }] });
    const o = ownerOn(c);
    assert.ok(scene.decideNpc(c.chat, o.identity, o.decisionRev, 'approve', { token: o.candidate.token, elapsed: 0 }).ok);
    assert.equal(calls.length, 0, 'deleted: approving does not re-summarize Looks');
    const p = { id: 'hesk', name: 'Hesk', line: 'stern', looks: 'copper braids', body: 'Tall.', outfit: "Widow's black.", manner: 'Brisk.', voice: 'Low.' };
    const s = npcSlices([p], { id: 'hesk', depth: 'focused' }, { tiers: { hesk: { tier: 'engaged', why: 'x' } } }).npcs_present;
    assert.match(s, /Wearing: Widow's black\./);
    assert.doesNotMatch(s, /Outfit:/);
});
