// Light-touch and full appearance edits through the real handlers (applyTrackerResult → makeOwner → fillCandidate).
// M2: a set/add with explicit text (including a leftover fields+intent, whose intent becomes text) is engine-composed
// with no model call. The only model paths are an uncached full-scope rewrite, and a set on appearance.notes with
// no explicit text (notes-only light-edit, with the keep check).
import { pickPc } from './helpers.mjs';
import './ststub.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { hesk } from './fixtures/hesk.v2.mjs';

const ext = await import('../../extension/index.js');
const scene = await import('../../extension/scene.mjs');
const { NPC_KEY } = await import('../../extension/npc.mjs');
const { applyTrackerResult } = await import('../../extension/discovery.mjs');
const { loadCalendar, rememberWorlds } = await import('../../extension/clock.mjs');
await loadCalendar();

const PROMPTS = JSON.parse(fs.readFileSync(new URL('../../plugin/prompts/default.json', import.meta.url), 'utf8'));
const promptText = id => PROMPTS.prompts.find(p => p.id === id)?.text ?? '';

const NOTES = 'A tall, raw-boned woman in her late forties, broad through the shoulders from years of hauling casks. Two thick copper braids, threaded with grey at the temples, hang to her waist. Her face is weathered and freckled, with a hard jaw, pale grey eyes and a thin white scar through her left eyebrow.';
const OUTFIT = "Widow's black wool under a stained leather apron, sleeves rolled to the elbow, and a ring of keys at her belt.";
const TIED = NOTES.replace(/Two thick copper braids[^.]*\./, 'Her copper braids are tied back in a knot for work.');
const REWRITTEN = 'A gaunt woman with cropped black hair. Her face is smooth and young. She has dark eyes.';
const LIGHT_SYS = /^You make a small edit to a person's appearance notes/;
const FULL_SYS = /^You rewrite a person's whole appearance as JSON/;
const RETRY = /Your last answer changed most of the base notes/;

const DRESSED = hesk({
    appearance: {
        gist: 'big woman, copper braids',
        gistFrom: ['build', 'hair'],
        features: { build: 'a big, raw-boned woman', hair: 'two copper braids wound tight at the crown', eyes: 'pale and watchful' },
        notes: NOTES,
    },
    outfit: { note: OUTFIT, worn: [{ id: 'dress', garment: 'peasant_dress', color: 'black' }, { id: 'apron', garment: 'apron', color: 'brown' }], carried: [{ id: 'keys', text: 'a ring of keys' }] },
});

function boot(answer = () => JSON.stringify({ notes: TIED })) {
    ext.setPrompts(PROMPTS);
    const rec = { ok: true, ...DRESSED, looks: DRESSED.appearance.gist, body: DRESSED.appearance.notes, outfit: DRESSED.outfit.note, worn: DRESSED.outfit.worn, carried: DRESSED.outfit.carried };
    rememberWorlds({ default: 'riverton', worlds: [{ id: 'riverton', name: 'Riverton', cast: [rec] }] });
    const c = SillyTavern.getContext();
    c.chatId = 'lt'; c.getCurrentChatId = () => 'lt';
    c.chatMetadata = { worldscrawl_enabled: true };
    c.saveChat = async () => {}; c.saveSettingsDebounced = () => {}; c.updateMessageBlock = () => {}; c.setExtensionPrompt = () => {};
    const calls = [];
    c.generateRaw = async args => {
        const prompt = String(args?.prompt ?? ''), system = String(args?.systemPrompt ?? '');
        calls.push({ system, prompt });
        return answer(prompt, system);
    };
    Object.assign(ext.settings(), { flagNpcs: true, flagTags: true });
    c.chat = pickPc([{ mes: 'The landlady comes in from the courtyard.', is_user: false, swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: 'm4' } }]);
    return { c, calls };
}
const ownerOn = (c, i = 0) => (c.chat[i].extra[NPC_KEY] ?? []).filter(s => s.type === 'npc_appearance').at(-1);

test('the Hesk case: a leftover light outfit change is an add on outfit.note, with no model call; Looks is assembled', async () => {
    const { c, calls } = boot();
    await applyTrackerResult(0, { place: null, wait: null, people: [{ id: 'hesk', action: 'appearance', intent: 'apron wet and stained from the bucket', fields: 'outfit', scope: 'light', why: 'one detail changed' }] });
    const o = ownerOn(c);
    assert.equal(o.candidate.op, 'add');
    assert.equal(o.candidate.target, 'outfit.note');
    assert.equal(o.candidate.phase, 'review');
    assert.equal(calls.length, 0, 'set/add with text is engine-composed; no light-edit call');
    assert.match(o.candidate.lastingPreview.outfit, /Widow's black wool/);
    assert.match(o.candidate.lastingPreview.outfit, /now apron wet and stained from the bucket/);
    assert.equal(o.candidate.lastingPreview.body, NOTES, 'notes are the base, word for word');
    assert.deepEqual(o.candidate.livePreview.outfit, o.candidate.lastingPreview.outfit);
    assert.equal(o.candidate.liveKey, o.candidate.lastingKey);
});

test('4-G is deleted: a leftover light change that names two fields is one card on the first field, with no model call', async () => {
    const { c, calls } = boot();
    await applyTrackerResult(0, { place: null, wait: null, people: [{ id: 'hesk', action: 'appearance', intent: 'braids tied back, hem damp', fields: 'body,outfit', scope: 'light', why: 'two details' }] });
    const os = (c.chat[0].extra[NPC_KEY] ?? []).filter(s => s.type === 'npc_appearance');
    assert.equal(os.length, 1, 'one card per person per target, not one per leftover field');
    assert.equal(os[0].candidate.op, 'add');
    assert.equal(os[0].candidate.target, 'appearance.notes');
    assert.equal(os[0].candidate.phase, 'review');
    assert.equal(calls.length, 0);
    assert.match(os[0].candidate.lastingPreview.body, /now braids tied back, hem damp/);
    assert.equal(os[0].candidate.lastingPreview.outfit, OUTFIT);
});

test('a leftover body-only light change does not call the model and does not rewrite the outfit', async () => {
    const { c, calls } = boot();
    await applyTrackerResult(0, { place: null, wait: null, people: [{ id: 'hesk', action: 'appearance', intent: 'braids tied back', fields: 'body', scope: 'light' }] });
    const o = ownerOn(c);
    assert.equal(o.candidate.phase, 'review');
    assert.equal(calls.length, 0);
    assert.equal(o.candidate.target, 'appearance.notes');
    assert.equal(o.candidate.lastingPreview.outfit, OUTFIT);
    assert.match(o.candidate.lastingPreview.body, /now braids tied back/);
});

test('a full Body change, then a leftover light Outfit add: the add is engine-composed on top of the kept rewrite', async () => {
    const { c, calls } = boot(() => JSON.stringify({ appearance: { gist: 'a furred gnoll', notes: 'a furred gnoll' }, outfit: { note: OUTFIT } }));
    await applyTrackerResult(0, { place: null, wait: null, people: [{ id: 'hesk', action: 'appearance', intent: 'turned into a gnoll', fields: 'body', scope: 'heavy', why: 'whole body' }] });
    const gnoll = ownerOn(c);
    assert.equal(gnoll.candidate.phase, 'review');
    assert.equal(gnoll.candidate.op, 'full');
    assert.equal(calls.length, 1);
    assert.match(calls[0].system, FULL_SYS);
    assert.ok(scene.decideNpc(c.chat, gnoll.identity, gnoll.decisionRev, 'approve', { token: gnoll.candidate.token, elapsed: 0 }).ok);
    c.chat.push({ mes: 'She sets the bucket down.', is_user: false, swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: 'm5' } });
    calls.length = 0;
    await applyTrackerResult(1, { place: null, wait: null, people: [{ id: 'hesk', action: 'appearance', intent: 'hem damp', fields: 'outfit', scope: 'light' }] });
    const hem = ownerOn(c, 1);
    assert.equal(hem.candidate.phase, 'review');
    assert.equal(calls.length, 0, 'the leftover outfit item is an add with text');
    assert.equal(hem.candidate.op, 'add');
    assert.equal(hem.candidate.target, 'outfit.note');
    assert.match(hem.candidate.lastingPreview.body, /furred gnoll/, 'notes are the kept gnoll rewrite');
    assert.match(hem.candidate.lastingPreview.outfit, /now hem damp/);
});

test('a temporary leftover change: lasting is the base (no call); live includes the add phrase', async () => {
    const { c, calls } = boot();
    await applyTrackerResult(0, { place: null, wait: null, people: [{ id: 'hesk', action: 'appearance', intent: 'hem damp', fields: 'outfit', lasts: '2 hours', scope: 'light' }] });
    const o = ownerOn(c);
    assert.equal(o.candidate.phase, 'review');
    assert.equal(calls.length, 0);
    assert.notEqual(o.candidate.liveKey, o.candidate.lastingKey);
    assert.equal(o.candidate.lastingPreview.outfit, OUTFIT);
    assert.match(o.candidate.livePreview.outfit, /now hem damp/);
});

test('prompts: light edit is notes-only; both rewrite prompts describe the look, not the moment; the tracker uses op, target and text', () => {
    const light = PROMPTS.prompts.find(p => p.id === 'npc.appearance_edit_light_system');
    assert.ok(light.locked && light.title && /^Step 1 of 1/.test(light.description));
    assert.match(light.text, /For each change, find the one phrase in the base it affects \(for "braids tied back", the phrase about the hair\) and replace only that phrase\. If no phrase covers it, add one short clause to the sentence it fits best\. Copy every other sentence exactly as written, in the same order\./);
    assert.doesNotMatch(light.text, /change only the words that the active intents name/);
    assert.doesNotMatch(light.text, /A field no intent touches comes back exactly as the base/, 'deleted: light-edit is notes-only');
    for (const id of ['npc.appearance_edit_light_system', 'npc.appearance_rebuild_system'])
        assert.match(promptText(id), /\{\{rules\}\}/, id);
    assert.match(promptText('npc.appearance_rules'), /^Write how they look in third person \(she, he, they\), as a portrait would show them: no actions, poses or setting\./);
    const tracker = promptText('npc.tracker');
    assert.match(tracker, /intent names only the change \("braids tied back", "hem soaked from the river"\), not how they arrived or what they did\./);
    assert.match(tracker, /op is set \(replace that key's text\), add/);
    assert.match(tracker, /If the change will pass on its own \(soaked, muddy, bruised\), set lasts to a duration such as "2h"/);
});

test('a set on appearance.notes with no text is a notes-only light-edit; a keep-check retry is used, then the second answer', async () => {
    let n = 0;
    const { c, calls } = boot(() => JSON.stringify({ notes: ++n === 1 ? REWRITTEN : TIED }));
    await applyTrackerResult(0, { place: null, wait: null, people: [{ id: 'hesk', action: 'appearance', op: 'set', target: 'appearance.notes' }] });
    const o = ownerOn(c);
    assert.equal(calls.length, 2, 'one retry');
    assert.match(calls[0].system, LIGHT_SYS);
    assert.match(calls[0].prompt, /^Edit the notes for /);
    assert.doesNotMatch(calls[0].prompt, RETRY);
    assert.match(calls[1].prompt, RETRY);
    assert.match(calls[1].system, LIGHT_SYS);
    assert.equal(o.candidate.phase, 'review');
    assert.equal(o.candidate.lastingPreview.body, TIED);
    assert.equal(o.candidate.lastingPreview.outfit, OUTFIT, 'outfit is not asked for');
});

test('a set on notes with no text that keeps less than half twice fails on the card with the reason (nothing stored)', async () => {
    const { c, calls } = boot(() => JSON.stringify({ notes: REWRITTEN }));
    await applyTrackerResult(0, { place: null, wait: null, people: [{ id: 'hesk', action: 'appearance', op: 'set', target: 'appearance.notes' }] });
    const o = ownerOn(c);
    assert.equal(calls.length, 2);
    assert.equal(o.candidate.phase, 'failed');
    assert.ok(!o.candidate.lastingPreview, 'no rewritten text kept');
    assert.match(JSON.stringify(c.chat[0].extra), /the light touch changed more than half of the notes/);
    const { makeDoc } = await import('./fakedom.mjs');
    const { renderPatchCards } = await import('../../extension/waits.mjs');
    const doc = makeDoc();
    globalThis.document = doc;
    renderPatchCards();
    assert.match(doc.querySelector('.worldscrawl_npcpending')?.textContent ?? '', /the light touch changed more than half of the notes/, 'the card says why');
});

test('a full rewrite is never held to the keep check; a leftover outfit add with text is not a light-edit call', async () => {
    let r = boot(() => JSON.stringify({ appearance: { gist: 'someone else', notes: REWRITTEN } }));
    await applyTrackerResult(0, { place: null, wait: null, people: [{ id: 'hesk', action: 'appearance', intent: 'turned into someone else', fields: 'body', scope: 'heavy' }] });
    assert.equal(r.calls.length, 1);
    assert.equal(ownerOn(r.c).candidate.phase, 'review');
    assert.match(r.calls[0].system, FULL_SYS);
    assert.match(r.calls[0].prompt, /^Rewrite the whole appearance for /);
    r = boot();
    await applyTrackerResult(0, { place: null, wait: null, people: [{ id: 'hesk', action: 'appearance', intent: 'apron off', fields: 'outfit', scope: 'light' }] });
    assert.equal(r.calls.length, 0, 'deleted: a one-sentence outfit field is no longer a light-edit keep check');
    assert.equal(ownerOn(r.c).candidate.phase, 'review');
    assert.match(ownerOn(r.c).candidate.lastingPreview.outfit, /now apron off/);
});

test('a set on notes that already has text does not call the model', async () => {
    const { c, calls } = boot();
    await applyTrackerResult(0, { place: null, wait: null, people: [{ id: 'hesk', action: 'appearance', op: 'set', target: 'appearance.notes', text: TIED }] });
    const o = ownerOn(c);
    assert.equal(calls.length, 0);
    assert.equal(o.candidate.phase, 'review');
    assert.equal(o.candidate.lastingPreview.body, TIED);
});

// The light-touch edit question is its own prompt manager entry; a saved profile reaches the notes-only
// light-edit path (a set on notes with no text), and the rebuild override stays with full rewrites.
test('prompt manager: the notes light-touch question is its own entry; a saved profile edits it for notes light-edits only, the rebuild override for full rewrites only', async () => {
    const os = await import('node:os'), path = await import('node:path');
    const { handlePrompts } = await import('../../plugin/prompts.mjs');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wsn2-'));
    const editor = handlePrompts('GET', '/prompts', null, root).body;
    const light = editor.prompts.find(e => e.id === 'npc.appearance_edit_light'), rebuild = editor.prompts.find(e => e.id === 'npc.appearance_rebuild');
    assert.equal(light?.title, 'People: appearance notes light-touch edit question');
    assert.equal(light.group, 'npc');
    assert.match(light.description, /used only when a set on appearance\.notes has no explicit text/);
    assert.equal(rebuild?.title, 'People: full appearance rewrite question');
    assert.match(rebuild.description, /full-scope change/);
    assert.equal(editor.prompts.filter(e => e.title === light.title).length, 1, 'one entry with that title');
    assert.deepEqual(light.placeholders.map(p => p.name), rebuild.placeholders.map(p => p.name));
    assert.equal(handlePrompts('POST', '/prompts/profile', { action: 'new', name: 'Mine' }, root).status, 200);
    const MY_LIGHT = 'Touch up the notes for {{name}} (MY LIGHT): keep the base, change only what the intents name.\nBase notes:\n{{base}}\nActive intents (oldest first):\n{{intents}}\nReply with JSON: {"notes":"..."}.';
    const MY_FULL = 'Redo the appearance for {{name}} (MY FULL).\nBase:\n{{base}}\nActive intents (oldest first):\n{{intents}}\nReply with the appearance JSON object.';
    const saved = handlePrompts('POST', '/prompts/override', { profile: 'Mine', id: 'npc.appearance_edit_light', text: MY_LIGHT }, root);
    assert.ok(saved.body.profiles.Mine.overrides['npc.appearance_edit_light'], 'saved in the profile');
    handlePrompts('POST', '/prompts/override', { profile: 'Mine', id: 'npc.appearance_rebuild', text: MY_FULL }, root);
    const active = handlePrompts('GET', '/prompts/active', null, root).body;
    assert.equal(active.profile, 'Mine');
    let r = boot(() => JSON.stringify({ notes: TIED }));
    ext.setPrompts(active.prompts);
    await applyTrackerResult(0, { place: null, wait: null, people: [{ id: 'hesk', action: 'appearance', op: 'set', target: 'appearance.notes' }] });
    assert.equal(r.calls.length, 1);
    assert.match(r.calls[0].prompt, /^Touch up the notes for .+ \(MY LIGHT\)/);
    assert.doesNotMatch(r.calls[0].prompt, /MY FULL|^Edit /);
    assert.match(r.calls[0].system, LIGHT_SYS);
    assert.equal(ownerOn(r.c).candidate.phase, 'review');
    r = boot(() => JSON.stringify({ appearance: { gist: 'someone else', notes: REWRITTEN } }));
    ext.setPrompts(active.prompts);
    await applyTrackerResult(0, { place: null, wait: null, people: [{ id: 'hesk', action: 'appearance', intent: 'turned into someone else', fields: 'body', scope: 'heavy' }] });
    assert.equal(r.calls.length, 1);
    assert.match(r.calls[0].prompt, /^Redo the appearance for .+ \(MY FULL\)/);
    assert.doesNotMatch(r.calls[0].prompt, /MY LIGHT/);
    assert.match(r.calls[0].system, FULL_SYS);
    handlePrompts('POST', '/prompts/reset', { profile: 'Mine', id: 'npc.appearance_edit_light' }, root);
    r = boot(() => JSON.stringify({ notes: TIED }));
    ext.setPrompts(handlePrompts('GET', '/prompts/active', null, root).body.prompts);
    await applyTrackerResult(0, { place: null, wait: null, people: [{ id: 'hesk', action: 'appearance', op: 'set', target: 'appearance.notes' }] });
    assert.match(r.calls[0].prompt, /^Edit the notes for .+: replace only the phrase each intent affects and copy every other sentence as written\./);
    ext.setPrompts(PROMPTS);
});
