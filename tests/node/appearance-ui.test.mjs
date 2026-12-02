// LD-7 M2: stale-gist UI, Split into features, and Cast-pane modifier Undo (real buttons, click guards).
import './ststub.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDoc } from './fakedom.mjs';
import { suggestGistFrom } from '../../plugin/shared/npc.mjs';
import { resolvedCard } from '../../plugin/ui/castdata.mjs';
import { castPanel } from '../../plugin/ui/castpanel.mjs';
import { readRememberAnswer, rememberRecord } from '../../extension/npc.mjs';
import { readSplitAnswer, classifySplitReply, classifyGistRewriteReply, composeAppearance } from '../../extension/npceffects.mjs';
import { HESK_FILE } from './fixtures/hesk.v2.mjs';

test('suggestGistFrom: overlapping content words pick feature keys, no model', () => {
    const keys = suggestGistFrom('big woman with copper braids, in plain work clothes', {
        hair: 'two thick copper braids',
        eyes: 'pale and watchful',
        build: 'a big, raw-boned woman',
    });
    assert.deepEqual(keys.sort(), ['build', 'hair', 'notes']);
});

test('Remember: a model answer without gistFrom is suggested from Looks and features, and rememberRecord keeps it', () => {
    const got = readRememberAnswer({
        name: 'Hesk',
        identity: { gist: 'stern landlady' },
        appearance: { gist: 'big woman with copper braids', features: { hair: 'two copper braids', eyes: 'pale' }, notes: 'raw-boned' },
        personality: {},
        outfit: {},
        facts: [], memory: [], unconfirmed: [],
    });
    assert.ok(got.gistFrom.includes('hair'));
    assert.ok(!got.gistFrom.includes('eyes'));
    const rec = rememberRecord(got);
    assert.ok(rec.appearance.gistFrom.includes('hair'));
});

test('Remember: an explicit gistFrom on the answer is kept as written', () => {
    const got = readRememberAnswer({
        name: 'Hesk',
        identity: { gist: 'stern' },
        appearance: { gist: 'big woman with copper braids', features: { hair: 'copper braids', build: 'big' }, gistFrom: ['build'] },
        personality: {}, outfit: {}, facts: [], memory: [], unconfirmed: [],
    });
    assert.deepEqual(got.gistFrom, ['build']);
});

test('resolvedCard: a stale gist gets a badge and Rewrite gist; Looks is assembled, never a pending summary', () => {
    const rec = { ...HESK_FILE, ok: true, looks: HESK_FILE.appearance?.gist ?? '', body: HESK_FILE.appearance?.notes ?? '', outfit: HESK_FILE.outfit?.note ?? '' };
    const play = {
        id: 'hesk', looks: 'a big, raw-boned woman; hair cropped close', body: '', outfit: rec.outfit,
        appearanceHow: 'engine', looksHow: 'fallback', staleGist: true,
        appearance: { ...(HESK_FILE.appearance || {}), features: { ...(HESK_FILE.appearance?.features || {}), hair: 'cropped close' } },
        stamps: [],
    };
    const rows = resolvedCard(rec, play);
    const looks = rows.find(r => r.key === 'Looks');
    assert.equal(looks.value, play.looks);
    assert.equal(looks.stale, true);
    assert.equal(looks.rewriteGist, true);
    assert.match(looks.source, /stale gist/);
    assert.equal(rows.some(r => r.value === 'pending summary'), false);
});

test('resolvedCard: modifier rows carry Undo identity', () => {
    const identity = { owner: 'o-rain', message: 'm0', swipe: 0, npc: 'hesk', domain: 'appearance', chat: 'c' };
    const rec = { ...HESK_FILE, ok: true, looks: 'braids', body: '', outfit: '' };
    const play = {
        id: 'hesk', looks: 'braids, soaked', body: '', outfit: '',
        appearanceHow: 'engine', staleGist: false, stamps: [],
        modifierRows: [{ target: 'appearance.features.hair', text: 'soaked', op: 'add', intent: 'rain', lasts: 120, owner: 'o-rain', identity, decisionRev: 1 }],
    };
    const row = resolvedCard(rec, play).find(r => r.modifier && r.target === 'appearance.features.hair');
    assert.equal(row.value, 'soaked');
    assert.equal(row.undo, true);
    assert.equal(row.identity.owner, 'o-rain');
    assert.match(row.key, /hair \(now\)/i);
});

test('readSplitAnswer / classify: features plus leftover notes; empty or refusal is not ok', () => {
    const got = readSplitAnswer({ features: { hair: 'copper braids', eyes: 'pale' }, notes: 'a raw-boned frame' });
    assert.deepEqual(got.features, { hair: 'copper braids', eyes: 'pale' });
    assert.equal(got.notes, 'a raw-boned frame');
    const ok = classifySplitReply('{"features":{"hair":"copper braids"},"notes":""}');
    assert.equal(ok.kind, 'ok');
    assert.equal(ok.answer.features.hair, 'copper braids');
    assert.equal(classifySplitReply('').kind, 'empty');
    assert.equal(classifySplitReply('I cannot do that').kind, 'refusal');
    assert.equal(classifySplitReply('hello there, no json').kind, 'malformed');
    const gist = classifyGistRewriteReply('{"gist":"big woman, hair cropped close"}');
    assert.equal(gist.kind, 'ok');
    assert.equal(gist.answer, 'big woman, hair cropped close');
});

function heskRec() {
    const rec = structuredClone(HESK_FILE);
    rec.ok = true;
    rec.looks = rec.appearance?.gist ?? '';
    rec.body = rec.appearance?.notes ?? '';
    rec.outfit = rec.outfit?.note ?? '';
    rec.file = 'hesk.json';
    return rec;
}

test('Cast pane: modifier Undo goes through cardButton; a detail-2 click is dropped; a locked row ignores a second click', async () => {
    const identity = { owner: 'o-rain', message: 'm0', swipe: 0, npc: 'hesk', domain: 'appearance', chat: 'c' };
    const rec = heskRec();
    const play = {
        id: 'hesk', name: rec.name, looks: rec.looks, body: rec.body, outfit: rec.outfit,
        appearanceHow: 'engine', staleGist: false, stamps: [],
        modifierRows: [{ target: 'appearance.features.hair', text: 'soaked', op: 'add', intent: 'rain', lasts: 120, owner: 'o-rain', identity, decisionRev: 1 }],
    };
    const decided = [];
    const doc = makeDoc();
    const panel = castPanel(doc, {
        load: async () => ({ npcs: [rec] }),
        outline: async () => null,
        play: () => [play],
        placeName: a => a,
        decideNpc: async spec => { decided.push(spec); return { ok: true }; },
    });
    await panel.refresh();
    panel.selectId('hesk', 'resolved');
    const undo = panel.el.querySelector('.worldscrawl_card_btn');
    assert.ok(undo, 'the modifier row draws an Undo button');
    assert.equal(undo.textContent, 'Undo');
    undo.click(2);
    assert.equal(decided.length, 0, 'the tail of a double-click does not Undo');
    undo.click(1);
    await new Promise(r => setTimeout(r, 10));
    assert.equal(decided.length, 1);
    assert.equal(decided[0].action, 'undo');
    assert.equal(decided[0].identity.owner, 'o-rain');
    assert.equal(decided[0].decisionRev, 1);
    undo.click(1);
    await new Promise(r => setTimeout(r, 10));
    assert.equal(decided.length, 1, 'a second click on the locked row is ignored');
    const row = undo.closest('.worldscrawl_notice_row');
    assert.equal(row.dataset.locked, '1');
    assert.match(row.textContent, /Saving/);
});

test('Cast pane: Rewrite gist is offered on a stale Looks row; Split into features Approve writes the form only', async () => {
    const rec = heskRec();
    rec.appearance = { ...(rec.appearance || {}), notes: 'two thick copper braids; pale watchful eyes; a raw-boned frame' };
    rec.body = rec.appearance.notes;
    const play = {
        id: 'hesk', name: rec.name, looks: 'a big, raw-boned woman; hair cropped close', body: rec.body, outfit: rec.outfit,
        appearanceHow: 'engine', staleGist: true, stamps: [], appearance: rec.appearance,
    };
    const rewrites = [];
    const doc = makeDoc();
    const panel = castPanel(doc, {
        load: async () => ({ npcs: [rec] }),
        outline: async () => null,
        play: () => [play],
        placeName: a => a,
        rewriteGist: async spec => { rewrites.push(spec); return { ok: true, gist: 'big woman, hair cropped close' }; },
        splitFeatures: async () => ({ ok: true, features: { hair: 'two thick copper braids', eyes: 'pale and watchful' }, notes: 'a raw-boned frame' }),
    });
    await panel.refresh();
    panel.selectId('hesk', 'resolved');
    const rewrite = panel.el.querySelector('.cast-rewrite-gist');
    assert.ok(rewrite, 'stale Looks offers Rewrite gist');
    assert.ok(panel.el.querySelector('.cast-stale'), 'the stale badge is on the Looks row');
    rewrite.click();
    assert.deepEqual(rewrites, [{ id: 'hesk' }]);

    const saveAs = panel.el.querySelector('.cast-saveas');
    assert.ok(saveAs, 'Save as new NPC opens the authoring form');
    saveAs.click();
    const splitBtn = panel.el.querySelector('.cf-splitbtn');
    assert.ok(splitBtn, 'the authoring form has Split into features');
    assert.ok(panel.el.querySelector('[data-field="gistFrom"]'), 'the authoring form has Written from');
    splitBtn.click();
    await new Promise(r => setTimeout(r, 20));
    assert.match(panel.el.querySelector('.cf-split-preview')?.textContent ?? '', /hair: two thick copper braids/);
    // Discard writes nothing.
    panel.el.querySelector('.cf-split-discard').click();
    assert.equal((panel.el.querySelector('.cf-split-preview')?.textContent ?? '').includes('hair:'), false);
    splitBtn.click();
    await new Promise(r => setTimeout(r, 20));
    panel.el.querySelector('.cf-split-approve').click();
    await new Promise(r => setTimeout(r, 20));
    // After Approve the form is rebuilt; features should include the proposed keys.
    // fakedom querySelectorAll does not support comma selectors.
    const values = [...panel.el.querySelectorAll('.cf-features-key'), ...panel.el.querySelectorAll('.cf-features-text')].map(i => i.value);
    assert.ok(values.includes('hair') && values.includes('two thick copper braids'), values.join(','));
    assert.ok(values.includes('eyes') && values.includes('pale and watchful'), values.join(','));
});
