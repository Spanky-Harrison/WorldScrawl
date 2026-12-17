// LD-7 M1 (§A.3, D3): one live-stamp predicate. A person stamp without `v: 2` (an old chat) is not there for any
// reader: the fold, the inspector, the wore-off notices, the cards and the cards' names. Each case runs the same chat
// with `v: 2` first (the control), so a pass means the v1 copy was skipped, not that the reader saw nothing anyway.
import './ststub.mjs';
import { pickPc } from './helpers.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeDoc } from './fakedom.mjs';
import { createStamp, hesk } from './fixtures/hesk.v2.mjs';

const ext = await import('../../extension/index.js');
const { renderPatchCards } = await import('../../extension/waits.mjs');
const { APPEAR_KEY } = await import('../../extension/scene.mjs');
const { NPC_KEY, framesOf, liveNpcStamps, npcAt, npcPlayState, stampsOn } = await import('../../extension/npc.mjs');
const { personExpiriesBetween } = await import('../../extension/npcexpiry.mjs');
const { validateRecord } = await import('../../plugin/npc.mjs');
const { rememberWorlds, loadCalendar } = await import('../../extension/clock.mjs');
await loadCalendar();
ext.setPrompts(JSON.parse(fs.readFileSync(new URL('../../plugin/prompts/default.json', import.meta.url), 'utf8')));

const BAR = 'riverton:drowned_rat/common_room';
const places = new Set([BAR]);
const HESK = validateRecord(hesk({ schedule: [{ place: BAR, activity: 'pouring drinks' }] }), { file: 'hesk.json', places });
const env = { exists: a => places.has(a), relocate: {}, names: a => a, playerAt: () => BAR, clock: () => ({ day: 1, hour: 18, minute: 0, minutes: 1080, elapsed: 0 }) };
const v1 = s => { const { v, ...rest } = s; return rest; };
const bot = (stamps, extra = {}) => ({ mes: 'x', is_user: false, swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: 'm', [NPC_KEY]: stamps, ...extra } });
const both = (make, check) => { check(make(s => s), 'v2'); check(make(v1), 'v1'); };

const FACT = { type: 'npc_fact', v: 2, id: 'hesk', field: 'identity.gist', text: 'jumpy tonight', swipe: 0 };
const MEMORY = { who: 'pc', type: 'npc_memory', v: 2, id: 'hesk', note: 'Mara paid in silver.', swipe: 0 };
const MAREN = createStamp('maren', { name: 'Maren', gist: 'a knife-grinder' }, { swipe: 0 });
const OWNER = { type: 'npc_appearance', v: 2, id: 'hesk', intent: 'soaked', owner: 'ow', start: 0, lasts: 60, contentId: 'cw', candidate: null,
    identity: { owner: 'ow', message: 'm', swipe: 0, npc: 'hesk', domain: 'appearance', chat: 'c' }, committed: { kind: 'appearance', intent: 'soaked to the skin', fields: 'outfit', layer: { outfit: 'dripping wool' } } };

test('the predicate: v: 2 only (off ones only when asked), of the swipe', () => {
    const msg = bot([FACT, v1(FACT), { ...FACT, off: true }, { ...FACT, swipe: 1 }, null, 'x']);
    assert.deepEqual(liveNpcStamps(msg, 0), [FACT]);
    assert.deepEqual(liveNpcStamps(msg, 0, { off: true }), [FACT, { ...FACT, off: true }]);
    assert.deepEqual(stampsOn(msg, 0), [FACT]);
    assert.deepEqual(liveNpcStamps({ extra: { [NPC_KEY]: [{ ...FACT, v: 1 }, { ...FACT, v: '2' }] } }), []);
});

test('fold (stampsOn): a v1 fact, memory or npc_create folds as if it were not there', () => {
    both(f => [bot([f(FACT), f(MEMORY), f(MAREN)])], (chat, label) => {
        const frame = framesOf(chat, 0, [HESK])[0];
        const h = frame.get('hesk');
        if (label === 'v2') {
            assert.equal(h.gist, 'jumpy tonight');
            assert.deepEqual(h.memory, ['Mara paid in silver.']);
            assert.equal(frame.get('maren')?.name, 'Maren');
        } else {
            assert.equal(h.gist, HESK.gist);
            assert.deepEqual(h.memory, []);
            assert.equal(frame.get('maren'), undefined, 'a v1 npc_create makes no person');
            assert.equal(npcAt(chat, 0, [HESK], 'hesk').gist, HESK.gist);
        }
    });
});

test('inspector (npcPlayState): v1 stamps are not listed', () => {
    both(f => [bot([f(FACT), f(MEMORY)])], (chat, label) => {
        const h = npcPlayState(chat, [HESK], env).find(n => n.id === 'hesk');
        const listed = (h?.stamps ?? []).map(s => s.type);
        if (label === 'v2') assert.deepEqual(listed.sort(), ['npc_fact', 'npc_memory']);
        else assert.deepEqual(listed, []);
    });
});

test('wore-off notices (npcexpiry): a v1 npc_appearance with lasts gives no notice after time passes', () => {
    both(f => [bot([f(OWNER)])], (chat, label) => {
        const gone = personExpiriesBetween(chat, 0, 2 * 3600);
        assert.equal(gone.length, label === 'v2' ? 1 : 0, label);
    });
});

function boot(chat) {
    rememberWorlds({ default: 'riverton', worlds: [{ id: 'riverton', name: 'Riverton', cast: [HESK] }] });
    const c = SillyTavern.getContext();
    Object.assign(c, { chatId: 'st1', getCurrentChatId: () => 'st1', chatMetadata: { worldscrawl_enabled: true }, saveChat: async () => {}, updateMessageBlock: () => {}, setExtensionPrompt: () => {} });
    c.chat = pickPc(chat);
    const doc = makeDoc(chat.map((_, i) => i));
    globalThis.document = doc;
    renderPatchCards();
    return doc;
}

test('cards (renderPatchCards): v1 stamps draw no card', () => {
    both(f => [bot([f(FACT), f(MEMORY)])], (chat, label) => {
        const doc = boot(chat);
        const text = doc.querySelectorAll('.worldscrawl_card').map(e => e.textContent).join('\n');
        if (label === 'v2') assert.match(text, /jumpy tonight|Mara paid/);
        else assert.doesNotMatch(text, /jumpy tonight|Mara paid/);
    });
});

test('card names (personNames): a v1 npc_create name never labels a card', () => {
    const job = { id: 'maren', key: 'body', name: 'maren', status: 'failed', reason: 'the model timed out.' };
    both(f => [bot([f(MAREN)], { [APPEAR_KEY]: { swipe: 0, jobs: [job] } })], (chat, label) => {
        const doc = boot(chat);
        const text = doc.querySelectorAll('.worldscrawl_appearpending').map(e => e.textContent).join('\n');
        assert.match(text, /Appearance rebuild/, label);
        if (label === 'v2') assert.match(text, /for Maren/);
        else assert.doesNotMatch(text, /Maren/);
    });
});
