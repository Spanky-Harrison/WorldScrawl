// LD-19: the pending appearance review card lists EVERY resolved row the approve would change (QA 17: a temporary gnoll
// full rewrite also changed Height, Features and Marks, which the card did not show). Through the real handlers:
// applyTrackerResult -> the card (chat card in waits.mjs, Cast pane card via npcPlayState diffs) -> decideNpc approve -> npcAt.
import { pickPc } from './helpers.mjs';
import './ststub.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { hesk } from './fixtures/hesk.v2.mjs';
import { makeDoc } from './fakedom.mjs';

const ext = await import('../../extension/index.js');
const { NPC_KEY, npcAt, npcPlayState } = await import('../../extension/npc.mjs');
const { applyTrackerResult } = await import('../../extension/discovery.mjs');
const { decideNpc } = await import('../../extension/scene.mjs');
const { renderPatchCards } = await import('../../extension/waits.mjs');
const { openCardEditor } = await import('../../plugin/ui/cardedit.mjs');
const { stampCard } = await import('../../plugin/ui/castdata.mjs');
const { loadCalendar, rememberWorlds } = await import('../../extension/clock.mjs');
await loadCalendar();

const PROMPTS = JSON.parse(fs.readFileSync(new URL('../../plugin/prompts/default.json', import.meta.url), 'utf8'));
// The cast-file Hesk (height 71 in, copper braids, a brow scar and an anchor tattoo).
const rec = () => { const D = hesk(); return { ok: true, ...D, looks: D.appearance.gist, body: D.appearance.notes, outfit: D.outfit?.note, worn: D.outfit?.worn, carried: D.outfit?.carried, file: 'hesk.json' }; };

// QA 17's gnoll answer: new Looks, Notes, outfit note, height 72, new features, and only the brow mark.
const GNOLL = {
    appearance: {
        gist: 'a towering, tawny-furred gnoll with predatory features',
        notes: 'the beast stands six feet tall, its frame muscular and digitigrade',
        height: 72,
        features: { hair: 'coarse mane of copper fur along the spine and neck', face: 'a long, lupine snout with a black nose and sharp teeth', eyes: 'piercing yellow' },
        marks: [{ id: 'brow-scar', text: 'a thin white scar through the fur of her brow', where: 'eye_l' }],
    },
    outfit: { note: 'the garments are stretched taut across a powerful, canine frame' },
};

function boot(reply = () => JSON.stringify(GNOLL)) {
    ext.setPrompts(PROMPTS);
    rememberWorlds({ default: 'riverton', worlds: [{ id: 'riverton', name: 'Riverton', cast: [rec()] }] });
    const c = SillyTavern.getContext();
    c.chatId = 'ld19'; c.getCurrentChatId = () => 'ld19';
    c.chatMetadata = { worldscrawl_enabled: true };
    c.saveChat = async () => {}; c.saveSettingsDebounced = () => {}; c.updateMessageBlock = () => {}; c.setExtensionPrompt = () => {};
    const calls = [];
    c.generateRaw = async args => { const p = String(args.prompt ?? ''); calls.push(p); return reply(p); };
    Object.assign(ext.settings(), { flagNpcs: true, flagTags: true });
    c.chat = pickPc([{ mes: 'The landlady is at the bar.', is_user: false, swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: 'm0' } }]);
    return { c, calls };
}
const push = (c, n) => { c.chat.push({ mes: 'Time passes.', is_user: false, swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: `m${n}` } }); return c.chat.length - 1; };
const ownerOn = (c, i = 0) => (c.chat[i].extra[NPC_KEY] ?? []).find(s => (s.type === 'npc_appearance' || s.type === 'npc_baseline') && s.candidate);
const track = (i, ...people) => applyTrackerResult(i, { place: null, wait: null, people });
const gnoll = (over = {}) => ({ id: 'hesk', action: 'appearance', op: 'full', target: 'appearance', intent: 'turned into a gnoll', lasts: '30m', ...over });

function draw(ids = [0, 1]) {
    const doc = makeDoc(ids);
    globalThis.document = doc;
    renderPatchCards();
    return doc;
}
const card = doc => doc.querySelector('.worldscrawl_npcpending');
const summaryOf = el => el.querySelectorAll('li').map(li => li.textContent);
/** The text of the panel row with this label (the red/green diff after the label). */
function rowText(el, label) {
    const labels = el.querySelectorAll('.wsdiff-label');
    const i = labels.findIndex(l => l.textContent === label);
    assert.ok(i >= 0, `a panel row "${label}"`);
    const texts = el.querySelectorAll('.wsdiff-text');
    return texts[i]?.textContent ?? '';
}
const panelLabels = el => [...new Set(el.querySelectorAll('.wsdiff-label').map(l => l.textContent.replace(/ \(unchanged\)$/, '')))];
const skipped = c => JSON.stringify(c.chat[0].extra.worldscrawl_calls ?? {}).includes('no change: the result matches');

// ------------------------------------------------------------------ the gnoll full rewrite (QA 17)
test('QA 17: the temporary gnoll full rewrite card lists Notes, Outfit note, Looks, Height, Features and Marks, in the summary and the panel', async () => {
    const { c } = boot();
    await track(0, gnoll());
    const el = card(draw());
    assert.ok(el, 'a pending person card');
    assert.deepEqual(summaryOf(el), [
        'Hesk: Notes rewritten (for 30m)', 'Hesk: Outfit note rewritten (for 30m)', 'Hesk: Looks rewritten (for 30m)',
        'Hesk: Height rewritten (for 30m)', 'Hesk: Features rewritten (for 30m)', 'Hesk: Marks rewritten (for 30m)',
    ]);
    assert.deepEqual(panelLabels(el), ['Notes (for now)', 'Outfit note (for now)', 'Looks (for now)', 'Height (for now)', 'Features (for now)', 'Marks (for now)']);
    const height = rowText(el, 'Height (for now)');
    assert.match(height, /71 in/); assert.match(height, /72 in/);
    const features = rowText(el, 'Features (for now)');
    assert.match(features, /hair: two thick copper braids/); assert.match(features, /hair: coarse mane of copper fur/);
    assert.match(features, /eyes: pale grey/); assert.match(features, /eyes: piercing yellow/);
    const marks = rowText(el, 'Marks (for now)');
    assert.match(marks, /faded anchor tattoo/); assert.match(marks, /through the fur of her brow/);
});

test('QA 17: every row the card lists is a row the approve changes, and every row the approve changes is listed', async () => {
    const { c } = boot();
    await track(0, gnoll());
    const listed = panelLabels(card(draw())).map(l => l.replace(/ \(for now\)| \(lasting\)$/, ''));
    const o = ownerOn(c);
    assert.ok(decideNpc(c.chat, o.identity, o.decisionRev, 'approve', { token: o.candidate.token, elapsed: 0 }).ok);
    const live = npcAt(c.chat, 0, [rec()], 'hesk', () => ({ elapsed: 60 }));
    const base = rec();
    const a = live.appearance, b = base.appearance;
    const changed = [];
    if ((live.body ?? '') !== (base.body ?? '')) changed.push('Notes');
    if ((live.outfit ?? '') !== (base.outfit ?? '')) changed.push('Outfit note');
    if ((live.looks ?? '') !== (base.looks ?? '')) changed.push('Looks');
    for (const [k, label] of [['age', 'Age'], ['size', 'Size'], ['height', 'Height'], ['gait', 'Gait']]) if (String(a[k] ?? '') !== String(b[k] ?? '')) changed.push(label);
    if ([a.build, a.build_detail].join() !== [b.build, b.build_detail].join()) changed.push('Build');
    if (JSON.stringify(a.features) !== JSON.stringify(b.features)) changed.push('Features');
    if (JSON.stringify((a.marks ?? []).map(m => m.text)) !== JSON.stringify((b.marks ?? []).map(m => m.text))) changed.push('Marks');
    if (JSON.stringify(live.worn) !== JSON.stringify(base.worn)) changed.push('Worn');
    if (JSON.stringify(live.carried) !== JSON.stringify(base.carried)) changed.push('Carried');
    assert.deepEqual([...listed].sort(), [...changed].sort());
    assert.ok(changed.includes('Height') && changed.includes('Features') && changed.includes('Marks'));
});

test('the Cast pane review card shows the same rows (its diffs come from the same review rows)', async () => {
    const { c } = boot();
    await track(0, gnoll());
    const play = npcPlayState(c.chat, [rec()], { clock: () => ({ elapsed: 0 }) }).find(n => n.id === 'hesk');
    const x = play.stamps.find(s => s.candidate === 'review');
    assert.ok(x, 'a pending stamp row');
    const built = stampCard(x, { who: 'Hesk', play });
    const labels = built.desc.panel.rows.filter(r => r.changed).map(r => r.label);
    assert.deepEqual(labels, ['Notes (for now)', 'Outfit note (for now)', 'Looks (for now)', 'Height (for now)', 'Features (for now)', 'Marks (for now)']);
});

test('the in-card editor keeps boxes only for the text rows it can write (Notes, Outfit note, Looks)', async () => {
    const { c } = boot();
    await track(0, gnoll());
    const o = ownerOn(c);
    openCardEditor(`${o.identity?.owner}|npcedit`);
    const el = card(draw());
    const boxes = el.querySelectorAll('textarea').map(t => t.value);
    assert.equal(boxes.length, 3, JSON.stringify(boxes));
    assert.ok(boxes.some(v => v.startsWith('the beast stands')));
    assert.ok(boxes.some(v => v.startsWith('the garments are stretched')));
    assert.ok(boxes.some(v => v.startsWith('a towering, tawny-furred gnoll')));
    assert.ok(!boxes.some(v => /72|piercing yellow|anchor/.test(v)), 'no box for Height, Features or Marks');
});

// ------------------------------------------------------------------ one-target ops that used to be dropped as "no change"
for (const [name, item, label, after] of [
    ['a lasting height set', { op: 'set', target: 'height', text: '80' }, 'Height', /80 in/],
    ['a mark added', { op: 'add', target: 'appearance.marks+', text: 'a fresh cut on her cheek', where: 'cheek' }, 'Marks', /a fresh cut on her cheek \(cheek\)/],
    ['a mark removed', { op: 'remove', target: 'appearance.marks.anchor' }, 'Marks', null],
    ['a worn item removed', { op: 'remove', target: 'outfit.worn.apron' }, 'Worn', null],
    ['a temporary age set', { op: 'set', target: 'age', text: 'seventy', lasts: '1h' }, 'Age (for now)', /seventy/],
]) {
    test(`${name} is kept for review (not dropped as "no change") and its card shows the ${label.replace(' (for now)', '')} row`, async () => {
        const { c } = boot();
        await track(0, { id: 'hesk', action: 'appearance', ...item });
        const o = ownerOn(c);
        assert.ok(o, 'the proposal is still on the message');
        assert.equal(o.candidate.phase, 'review');
        assert.equal(skipped(c), false, 'not logged as no change');
        const el = card(draw());
        const labels = panelLabels(el);
        assert.ok(labels.includes(label), `panel rows ${JSON.stringify(labels)}`);
        const sum = summaryOf(el);
        assert.ok(sum.some(s => s.toLowerCase().includes(label.replace(' (for now)', '').toLowerCase())), `summary ${JSON.stringify(sum)}`);
        if (after) assert.match(rowText(el, label), after);
        if (name === 'a mark removed') { const t = rowText(el, 'Marks'); assert.equal(t.split('a faded anchor tattoo over her heart (chest)').length, 2, `the anchor is on the before side only: ${t}`); }
    });
}

test('a lasting build set shows the Build row with its build detail', async () => {
    const { c } = boot();
    await track(0, { id: 'hesk', action: 'appearance', op: 'set', target: 'build', text: 'lean' });
    const el = card(draw());
    const t = rowText(el, 'Build');
    assert.match(t, /heavy, raw-boned, broad through the shoulders/);
    assert.match(t, /lean, raw-boned, broad through the shoulders/);
    assert.ok(summaryOf(el).includes('Hesk: build changed'), JSON.stringify(summaryOf(el)));
});

test('the Cast pane review card editor also offers boxes only for Notes, Outfit note and Looks', async () => {
    const { c } = boot();
    await track(0, gnoll());
    const play = npcPlayState(c.chat, [rec()], { clock: () => ({ elapsed: 0 }) }).find(n => n.id === 'hesk');
    const x = play.stamps.find(s => s.candidate === 'review');
    const built = stampCard(x, { who: 'Hesk', editing: true, play });
    assert.deepEqual(built.desc.editor.fields.map(f => f.data.field), ['body', 'outfit', 'looks']);
});

test('a one-target change names its target and every other row it changed', async () => {
    const { c } = boot();
    await track(0, { id: 'hesk', action: 'appearance', op: 'set', target: 'hair', text: 'soaked and plastered', lasts: '2h' });
    const el = card(draw());
    assert.deepEqual(summaryOf(el), ['Hesk: hair changed (for 2h)', 'Hesk: Looks changed (for 2h)']);
    assert.deepEqual(panelLabels(el), ['Looks (for now)', 'Features (for now)']);
});

test('an add modifier that only shows in Looks names its target, then Looks', async () => {
    const { c } = boot();
    await track(0, { id: 'hesk', action: 'appearance', op: 'add', target: 'appearance.features.face', text: 'flushed', lasts: '1h' });
    const el = card(draw());
    assert.deepEqual(summaryOf(el), ['Hesk: face changed (for 1h)', 'Hesk: Looks changed (for 1h)']);
    assert.deepEqual(panelLabels(el), ['Looks (for now)']);
});

test('a proposal that changes nothing at all is still dropped as no change', async () => {
    const { c } = boot();
    await track(0, { id: 'hesk', action: 'appearance', op: 'set', target: 'appearance.notes', text: '' , intent: 'nothing really' });
    // a set to the same height as now
    const { c: c2 } = boot();
    await track(0, { id: 'hesk', action: 'appearance', op: 'set', target: 'height', text: '71' });
    assert.equal(ownerOn(c2), undefined, 'same height: no card');
    assert.equal(skipped(c2), true);
});

// ------------------------------------------------------------------ lasting and temporary layers on one card
const TAUR = { appearance: { gist: 'a dragon-taur, scaled and winged', notes: 'a dragon from the waist down, six legs, a long tail', height: 96, features: { hair: 'copper braids' } }, outfit: { note: 'scale barding' } };
// LD-20 item 8 (intended change): the card compares the live view before and with the change, so the separate "(lasting)"
// and "(for now)" rows of a lasting change under a temporary layer are one set of plain rows.
test('a lasting full rewrite proposed under an active temporary gnoll: one set of plain rows, from the live view', async () => {
    const { c } = boot(p => JSON.stringify(/dragon-taur/.test(p.split('Reply with')[0]) ? TAUR : GNOLL));
    await track(0, gnoll({ lasts: '10m' }));
    const g = ownerOn(c);
    assert.ok(decideNpc(c.chat, g.identity, g.decisionRev, 'approve', { token: g.candidate.token, elapsed: 0 }).ok);
    const i = push(c, 1);
    await track(i, { id: 'hesk', action: 'appearance', op: 'full', target: 'appearance', intent: 'transformation', text: 'a dragon-taur, scaled and winged' });
    const t = ownerOn(c, i);
    assert.equal(t.candidate.phase, 'review');
    const doc = draw();
    const el = doc.querySelectorAll('.mes').find(m => m.getAttribute('mesid') === '1').querySelector('.worldscrawl_npcpending');
    const labels = panelLabels(el);
    assert.deepEqual(labels, ['Notes', 'Outfit note', 'Looks', 'Height', 'Features', 'Marks']);
    // The summary names each changed row once.
    assert.deepEqual(summaryOf(el), ['Hesk: Notes rewritten', 'Hesk: Outfit note rewritten', 'Hesk: Looks rewritten', 'Hesk: Height rewritten', 'Hesk: Features rewritten', 'Hesk: Marks rewritten']);
});

// ------------------------------------------------------------------ LD-19 addition: card-shown model calls in the Activity log
const callsOn = (c, i) => Object.values(c.chat[i].extra.worldscrawl_calls ?? {}).flat();
test('the appearance full rewrite call is logged in the Activity log: ok with the answer, on the card\'s message', async () => {
    const { c } = boot();
    await track(0, gnoll());
    const full = callsOn(c, 0).filter(n => n.kind === 'appearance full');
    assert.equal(full.length, 1, JSON.stringify(callsOn(c, 0)));
    assert.equal(full[0].status, 'ok');
    assert.match(full[0].answer ?? '', /gnoll/);
});

test('a failed appearance full rewrite is logged as failed with the reason; its retry merges into one entry', async () => {
    const { c } = boot(() => 'I cannot do that.');
    await track(0, gnoll());
    const full = callsOn(c, 0).filter(n => n.kind === 'appearance full');
    assert.equal(full.length, 1, JSON.stringify(callsOn(c, 0)));
    assert.equal(full[0].status, 'failed');
    assert.ok(full[0].reason, 'a reason');
    assert.equal(ownerOn(c).candidate.phase, 'failed');
});

test('a model error on the appearance full rewrite is logged once as failed', async () => {
    const { c } = boot(() => { throw new Error('backend down'); });
    await track(0, gnoll());
    const full = callsOn(c, 0).filter(n => n.kind === 'appearance full');
    assert.equal(full.length, 1, JSON.stringify(callsOn(c, 0)));
    assert.equal(full[0].status, 'failed');
    assert.match(full[0].reason ?? '', /backend down/);
});

test('the appearance full rewrite call is logged on the card\'s message, not on a later message', async () => {
    const { c } = boot();
    push(c, 1);
    await track(0, gnoll());
    assert.equal(callsOn(c, 0).filter(n => n.kind === 'appearance full').length, 1, JSON.stringify(c.chat[0].extra.worldscrawl_calls));
    assert.equal(callsOn(c, 1).filter(n => n.kind === 'appearance full').length, 0, JSON.stringify(c.chat[1].extra.worldscrawl_calls));
});

// ------------------------------------------------------------------ Ast r1 RISK: an unresolved before
/** A committed lasting (or temporary) full rewrite whose compose record is gone: how she looks now cannot be resolved. */
async function uncachedFull(lasts = null) {
    const { c } = boot(() => JSON.stringify({ appearance: { gist: 'a hulking gnoll', notes: 'hyena-headed', height: 80 } }));
    await track(0, { id: 'hesk', action: 'appearance', op: 'full', target: 'appearance', intent: 'turned into a gnoll', ...(lasts ? { lasts } : {}) });
    const g = ownerOn(c, 0);
    assert.ok(decideNpc(c.chat, g.identity, g.decisionRev, 'approve', { token: g.candidate.token, elapsed: 0 }).ok);
    for (const m of c.chat) { delete m.extra.worldscrawl_compose; for (const si of m.swipe_info ?? []) if (si?.extra) delete si.extra.worldscrawl_compose; }
    push(c, 1);
    return { c };
}
const pendingOn = (doc, id) => doc.querySelectorAll('.mes').find(m => m.getAttribute('mesid') === String(id))?.querySelector('.worldscrawl_npcpending');

test('an unresolved before marks only Notes, Outfit note and Looks "(before unresolved)"; Age, Height, Features... are not shown as changed', async () => {
    const { c } = await uncachedFull();
    await track(1, { id: 'hesk', action: 'appearance', op: 'set', target: 'height', text: '75' });
    const o = ownerOn(c, 1);
    assert.equal(o?.candidate?.phase, 'review');
    assert.equal(o.candidate.lastingBefore.unresolved, true, 'the before is unresolved');
    const el = pendingOn(draw(), 1);
    assert.ok(el, 'a pending card on message 1');
    const sum = summaryOf(el);
    // The first bullet names the proposal's own target (lower case); no other non-text row gets a bullet.
    assert.deepEqual(sum, ['Hesk: height changed', 'Hesk: Notes changed', 'Hesk: Outfit note changed', 'Hesk: Looks changed']);
    const labels = panelLabels(el);
    assert.deepEqual(labels.filter(l => !/\(unchanged\)/.test(l)).sort(), ['Looks (before unresolved)', 'Notes (before unresolved)', 'Outfit note (before unresolved)']);
});

test('an unresolved live before under a resolved lasting before: other rows compare with the lasting before', async () => {
    const { c } = await uncachedFull('600m');
    await track(1, { id: 'hesk', action: 'appearance', op: 'set', target: 'height', text: '75' });
    const o = ownerOn(c, 1);
    assert.equal(o?.candidate?.phase, 'review');
    assert.equal(o.candidate.liveBefore.unresolved, true);
    assert.equal(o.candidate.lastingBefore.unresolved, false);
    const el = pendingOn(draw(), 1);
    const labels = panelLabels(el);
    // LD-20 item 8 (intended change): the row is the live row, plain-labelled (no "(lasting)").
    assert.ok(labels.includes('Height'), JSON.stringify(labels));
    assert.ok(!labels.some(l => /\(lasting\)/.test(l)), JSON.stringify(labels));
    assert.ok(!labels.some(l => /^(Age|Size|Build|Gait|Features|Marks|Worn|Carried)/.test(l)), JSON.stringify(labels));
    assert.match(rowText(el, 'Height'), /71 in/);
    assert.match(rowText(el, 'Height'), /75 in/);
});
