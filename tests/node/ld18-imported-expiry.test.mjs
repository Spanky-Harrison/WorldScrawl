// LD-18: an effect a cast file carried into a chat (Include active effects) ends with the same notice and card as a native
// temporary change: the "[Engine: ...]" notice and its card (Edit; Check again when the rebuild after it fails), the narrator's
// note, the tracker's "already done" lines and a wait's list, once each. Through the production paths: scene.exportNpc ->
// POST /cast/export -> the cast file -> a fresh chat, the generation interceptor, the after-reply hook, the card layer's buttons.
import './ststub.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { client, copytree, RIVERTON, SQUARE, TAVERN, tmpPath, isTrackerCall, pickPc } from './helpers.mjs';
import { hesk, v2 } from './fixtures/hesk.v2.mjs';
import { makeDoc } from './fakedom.mjs';
const { composeAppearance } = await import('../../extension/npceffects.mjs');
const { appearanceBaseOf } = await import('../../extension/replay.mjs');

const ext = await import('../../extension/index.js');
const scene = await import('../../extension/scene.mjs');
const { renderPatchCards } = await import('../../extension/waits.mjs');
const { NPC_KEY, npcAt, comingsAndGoings, framesOfStats, resetFramesOfStats, presentAt } = await import('../../extension/npc.mjs');
const { EXPIRED_KIND, personExpiriesBetween, effectWhat } = await import('../../extension/npcexpiry.mjs');
const { exitsCache } = await import('../../extension/footer.mjs');
const { importedOwners } = await import('../../extension/replay.mjs');
const { rememberWorlds, loadCalendar } = await import('../../extension/clock.mjs');
await loadCalendar();
const PROMPTS = JSON.parse(fs.readFileSync(new URL('../../plugin/prompts/default.json', import.meta.url), 'utf8'));
ext.setPrompts(PROMPTS);

const flush = (ms = 20) => new Promise(r => setTimeout(r, ms));
const MIN = 60;
let chats = 0;
/** A temp Riverton served by the real plugin routes (the extension's fetch goes to them), a stubbed model, the facts block captured. */
function world() {
    const dir = tmpPath();
    copytree(RIVERTON, dir);
    let srv = client(dir);
    globalThis.fetch = async (url, opts = {}) => {
        const u = new URL(String(url), 'http://x');
        u.searchParams.delete('world');
        const route = u.pathname.replace(/^\/api\/plugins\/worldscrawl/, '').replace(/^.*?(?=\/(?:cast|worlds|location|prompts)\b)/, '') + u.search;
        const body = opts.body ? JSON.parse(opts.body) : undefined;
        const r = srv.request(opts.method ?? 'GET', route, { json: body });
        return { ok: r.status_code < 400, status: r.status_code, headers: { get: k => r.headers.get(k) }, json: async () => r.json() };
    };
    const castRows = () => srv.get('/cast').json().npcs;
    const reopen = () => { srv = client(dir); }; // the plugin keeps the cast it loaded: a file written behind its back needs a new server
    const refresh = () => rememberWorlds(srv.get('/worlds').json()); // packed places + start_date, so a schedule can put someone in the scene
    refresh();
    const c = SillyTavern.getContext();
    const id = `ld18-${++chats}`;
    exitsCache.clear();
    const blocks = {}, model = { calls: 0, fail: false, answer: '{"appearance":{"gist":"a scarred landlady","notes":"sturdy, a scar across her cheek"},"outfit":{"note":"wool"}}' };
    Object.assign(c, { chatId: id, getCurrentChatId: () => id, chatMetadata: { worldscrawl_enabled: true }, saveChat: async () => {}, saveSettingsDebounced: () => {}, updateMessageBlock: () => {}, addOneMessage: () => {},
        setExtensionPrompt: (k, t) => { blocks[k] = String(t ?? ''); },
        generateRaw: async a => { if (isTrackerCall(a)) return '{"place": null, "people": [], "wait": null}'; model.calls++; if (model.fail) throw new Error('backend down'); return model.answer; } });
    Object.assign(ext.settings(), { flagNpcs: true, flagTags: true, autoKeepWaits: false });
    const file = id => JSON.parse(fs.readFileSync(path.join(dir, 'cast', `${id}.json`), 'utf8'));
    const write = (id, rec) => { fs.writeFileSync(path.join(dir, 'cast', `${id}.json`), JSON.stringify(rec)); reopen(); refresh(); };
    return { dir, c, castRows, refresh, file, write, blocks, model };
}
const bot = stamps => ({ mes: 'x', is_user: false, swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: 'm', [NPC_KEY]: stamps } });
const reply = mes => ({ is_user: false, mes, swipe_id: 0, swipes: [mes], swipe_info: [{ extra: {} }], extra: {} });
const wait = seconds => ({ mes: 'Time passes.', is_user: false, swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: 'w', worldscrawl_wait: { seconds } } });
const user = (mes, extra = {}) => ({ is_user: true, mes, swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_intent_checked: true, ...extra } });
const userWait = minutes => user(`I [wait] ${minutes}m.`, { worldscrawl_wait: { seconds: minutes * MIN } });
let n = 0;
/** A committed appearance owner stamp, as Approve leaves it. */
function owner(op, target, text, { lasts = null, intent = '', id = 'hesk' } = {}) {
    const o = `o${++n}`;
    const committed = { kind: 'appearance', op, target, text, where: '', intent };
    return v2({ type: 'npc_appearance', id, owner: o, swipe: 0, start: 0, lasts, candidate: null, off: false, decisionRev: 1, contentId: `c_${o}`, op, target, text, intent,
        identity: { owner: o, message: 'm', swipe: 0, npc: id, domain: 'appearance', chat: 'c1' }, committed });
}
const TEMP = () => [
    owner('set', 'appearance.features.hair', 'soaked and plastered to her neck', { lasts: 60, intent: 'caught in the rain' }),
    owner('add', 'outfit.worn+', { id: 'shawl', garment: 'wet shawl' }, { lasts: 60 }),
    owner('add', 'outfit.carried+', { id: 'umb', text: 'a dripping umbrella' }, { lasts: 60 }),
    owner('add', 'appearance.marks+', { id: 'hand', text: 'a red handprint', at: 'cheek' }, { lasts: 90 }),
];
/** The cast file with these active effects (as Include active effects writes them). */
const withEffects = (effects, over = {}) => hesk({ activeEffects: effects, ...over });
const narrate = () => globalThis.worldscrawlInterceptor([], 0, () => {}, 'normal');
const notices = c => c.chat.map((m, i) => ({ m, i })).filter(x => x.m.extra?.worldscrawl_notice_kind === EXPIRED_KIND);
const draw = c => { const doc = makeDoc(c.chat.map((_, i) => i)); globalThis.document = doc; renderPatchCards(); return doc; };
const mesEl = (doc, id) => doc.querySelectorAll('.mes').find(m => m.getAttribute('mesid') === String(id));
const btns = root => root.querySelectorAll('.worldscrawl_card_btn').map(b => b.textContent);
const byText = (root, t) => root.querySelectorAll('.worldscrawl_card_btn').find(b => b.textContent === t);
const keysOf = c => notices(c).flatMap(x => x.m.extra.worldscrawl_notice_people.map(p => p.key));
/** A story message that already has Hesk in play (a follow stamp), so an imported expiry can be announced. */
const seen = (stamps = []) => bot([{ swipe: 0, v: 2, who: 'pc', type: 'npc_follow', id: 'hesk' }, ...stamps]);


/** The file a source chat exports with Include active effects: Hesk in the rain, 25 minutes in (35 left on three, 65 on the mark). */
async function exportedFile(w) {
    w.c.chat = pickPc([bot(TEMP()), wait(25 * MIN)]);
    const r = await scene.exportNpc('hesk', { update: true, includeEffects: true });
    assert.equal(r?.ok, true, r?.error);
    w.refresh();
    return w.file('hesk');
}

test('A. a fresh chat from an exported file: the effects end with one notice each time, named, with the card; never announced twice', async () => {
    const w = world(), { c } = w;
    const f = await exportedFile(w);
    assert.deepEqual(f.activeEffects.map(e => e.remaining), [35, 35, 35, 65]);
    c.chat = pickPc([seen(), userWait(30)]);
    await narrate();
    assert.equal(notices(c).length, 0, '30 minutes: nothing has ended yet');
    c.chat.push(userWait(10));
    await narrate();
    const first = notices(c);
    assert.equal(first.length, 1, 'one notice for what ended');
    const people = first[0].m.extra.worldscrawl_notice_people;
    assert.deepEqual(people.map(p => [p.key, p.id, p.kind, p.what]), [
        ['imp:hesk:0', 'hesk', 'appearance', 'caught in the rain'],
        ['imp:hesk:1', 'hesk', 'appearance', 'wet shawl'],
        ['imp:hesk:2', 'hesk', 'appearance', 'a dripping umbrella'],
    ]);
    assert.equal(first[0].i, c.chat.length - 1, 'the notice sits right after the player message');
    assert.match(first[0].m.mes, /^\[Engine: /);
    assert.match(first[0].m.mes, /"caught in the rain" ran out/);
    assert.match(first[0].m.mes, /Looks now: /);
    assert.doesNotMatch(first[0].m.mes, /object Object/);
    const doc = draw(c);
    const card = mesEl(doc, first[0].i).querySelector('.worldscrawl_npcexpired');
    assert.ok(card, 'the expiry card is drawn');
    assert.match(card.textContent, /A temporary change ran out|ran out/);
    assert.deepEqual(btns(card), ['Edit']);
    // the same turn again, and the same notice after a reload of the chat: nothing new
    await narrate();
    assert.equal(await scene.postExpiryNotices(), null);
    assert.equal(notices(c).length, 1);
    // the mark runs out later: its own notice, only the mark
    c.chat.push(userWait(30));
    await narrate();
    assert.equal(notices(c).length, 2);
    assert.deepEqual(notices(c)[1].m.extra.worldscrawl_notice_people.map(p => [p.key, p.what]), [['imp:hesk:3', 'a red handprint']]);
    assert.deepEqual(keysOf(c), ['imp:hesk:0', 'imp:hesk:1', 'imp:hesk:2', 'imp:hesk:3']);
    // and the person really is back to the file's Hesk
    const now = npcAt(c.chat, c.chat.length - 1, w.castRows(), 'hesk', i => scene.npcClock(c.chat, i));
    assert.doesNotMatch(JSON.stringify(now.appearance), /soaked|handprint/);
});

test('B. the window: an end before the last story reply is old news; one on the player\'s wait reaches the narrator, the tracker and the wait summary once', async () => {
    const w = world(), { c, blocks } = w;
    await exportedFile(w);
    // ended while the story was already being told: nothing new
    c.chat = pickPc([seen(), userWait(40), reply('She dries off by the fire.'), user('I look at her.')]);
    await narrate();
    assert.equal(notices(c).length, 0, 'the narrator already spoke after it ended');
    assert.deepEqual(scene.freshPersonExpiries(c.chat, c.chat.length - 1), []);
    // ended on the wait just asked
    c.chat = pickPc([seen(), reply('Rain.'), userWait(40)]);
    const fresh = scene.freshPersonExpiries(c.chat, c.chat.length - 1);
    assert.deepEqual(fresh.map(x => x.key), ['imp:hesk:0', 'imp:hesk:1', 'imp:hesk:2']);
    assert.equal(fresh[0].shown, 'the landlady', 'named the way the player knows her');
    // the wait's list (waits.mjs asks personExpiriesIn the same way)
    const inWait = scene.personExpiriesIn(c.chat, 30 * MIN, 40 * MIN, 'you');
    assert.deepEqual(inWait.map(x => x.what), ['caught in the rain', 'wet shawl', 'a dripping umbrella']);
    // the narrator note, once
    await scene.postExpiryNotices();
    await scene.applyFacts();
    assert.match(blocks.worldscrawl_facts ?? '', /^These people are as they were before:$/m);
    assert.match(blocks.worldscrawl_facts, /- The landlady: "caught in the rain" has worn off/);
    assert.doesNotMatch(blocks.worldscrawl_facts, /^- Hesk:/m, 'the wore-off lines use the name the player knows, not her real name');
    // the tracker is told what the engine already did
    const prompts = [];
    const gen = c.generateRaw;
    c.generateRaw = async a => { if (isTrackerCall(a)) prompts.push(String(a.prompt ?? '') + String(a.systemPrompt ?? '')); return gen(a); };
    c.chat.push(reply('Hesk wrings out her shawl.'));
    await (await import('../../extension/discovery.mjs')).onReplyForFlags(c.chat.length - 1);
    await flush(30);
    assert.ok(prompts.some(t => /caught in the rain/.test(t)), 'the tracker\'s "already done" lines name it');
});

test('C. a temporary full rewrite that came with the file ends with the notice and no model call; she is the file\'s Hesk again', async () => {
    const w = world(), { c, model } = w;
    const gnoll = { appearance: { gist: 'a hulking gnoll with a spotted pelt', notes: 'hyena-headed, spotted fur' }, outfit: { note: 'a dusty pelt' } };
    // LD-20 r1 blocker 1: the result says which run it was written for (its run key on this file's base).
    const fileBase = appearanceBaseOf(w.file('hesk'));
    const resultKey = composeAppearance(fileBase, [{ op: 'full', target: 'appearance', intent: 'turned into a gnoll', start: 0, lasts: 20 }], { elapsed: 0 }).runs[0].key;
    w.write('hesk', withEffects([{ op: 'full', target: 'appearance', remaining: 20, intent: 'turned into a gnoll', result: gnoll, resultKey }]));
    c.chat = pickPc([seen(), userWait(10)]);
    const before = npcAt(c.chat, 1, w.castRows(), 'hesk', i => scene.npcClock(c.chat, i));
    assert.equal(before.appearance.gist, gnoll.appearance.gist);
    await narrate();
    assert.equal(notices(c).length, 0);
    c.chat.push(userWait(15));
    await narrate();
    assert.equal(notices(c).length, 1);
    assert.deepEqual(notices(c)[0].m.extra.worldscrawl_notice_people.map(p => [p.key, p.what]), [['imp:hesk:0', 'turned into a gnoll']]);
    assert.match(notices(c)[0].m.mes, /Looks now: /);
    assert.doesNotMatch(notices(c)[0].m.mes, /gnoll"? ran out\. Looks now: a hulking/);
    assert.equal(model.calls, 0, 'no model call');
    assert.equal(npcAt(c.chat, c.chat.length - 1, w.castRows(), 'hesk', i => scene.npcClock(c.chat, i)).appearance.gist, hesk().appearance.gist);
});

test('D. a failed rebuild after an imported effect ends: the notice shows the failure and Check again; one call per click; the failure clears', async () => {
    const w = world(), { c, model, blocks } = w;
    w.write('hesk', withEffects([{ op: 'set', target: 'appearance.notes', text: 'a gnoll frame', remaining: 60, intent: 'turned into a gnoll' }]));
    // a lasting full rewrite with no cache sits under it: the end of the effect needs the model once
    const scar = owner('full', 'appearance', '', { intent: 'a scar across her cheek' });
    c.chat = pickPc([bot([scar]), userWait(120)]);
    model.fail = true;
    await narrate();
    const [notice] = notices(c);
    assert.ok(notice, 'the notice');
    assert.deepEqual(notice.m.extra.worldscrawl_notice_people.map(p => p.key), ['imp:hesk:0']);
    assert.equal(model.calls, 2, 'the rebuild was asked (two tries) and failed');
    const host = notice.i - 1, job = scene.appearJobs(c.chat[host]).find(j => j.id === 'hesk');
    assert.equal(job?.status, 'failed');
    let doc = draw(c);
    const card = mesEl(doc, notice.i).querySelector('.worldscrawl_npcexpired');
    assert.match(card.textContent, /Appearance rebuild for Hesk failed\. backend down/);
    assert.deepEqual(btns(card), ['Check again', 'Edit']);
    assert.equal(mesEl(doc, host).querySelector('.worldscrawl_appearpending'), null, 'no second card on the player message');
    // Check again, double clicked: one more call
    model.fail = false;
    const b = byText(card, 'Check again');
    b.click(); b.click();
    for (let i = 0; i < 50 && scene.appearJobs(c.chat[host]).length; i++) await flush(10);
    await flush(30);
    assert.equal(model.calls, 3, 'one more call, not two');
    assert.equal(scene.appearJobs(c.chat[host]).length, 0, 'the failure is cleared');
    assert.equal(npcAt(c.chat, c.chat.length - 1, w.castRows(), 'hesk', i => scene.npcClock(c.chat, i)).body, 'sturdy, a scar across her cheek');
    doc = draw(c);
    const after = mesEl(doc, notice.i).querySelector('.worldscrawl_npcexpired');
    assert.doesNotMatch(after.textContent, /failed/);
    assert.deepEqual(btns(after), ['Edit']);
    assert.equal(notices(c).length, 1, 'still one notice');
});

test('E. an unmet person\'s imported effects lapse quietly: no notice, no narrator line, no tracker line; the first meeting shows the reverted look', async () => {
    const w = world(), { c, blocks } = w;
    w.write('hesk', withEffects([{ op: 'set', target: 'appearance.features.hair', text: 'wet', remaining: 5, intent: 'caught in the rain' }]));
    // The player is on the square, off-screen from Hesk, and has never met her.
    c.chat = pickPc([user('I stand in the square.', { worldscrawl_move: { to: SQUARE } }), bot([]), userWait(10)]);
    assert.equal(c.chat[0].extra.worldscrawl_npc_baseline, undefined, 'nothing has replayed her yet');
    assert.equal(await scene.postExpiryNotices(), null, 'no notice: she has not been in play');
    assert.equal(c.chat[0].extra.worldscrawl_npc_baseline, undefined, 'an unmet person is not pinned just to look for expiries');
    await narrate();
    assert.equal(notices(c).length, 0, 'no notice after the turn either');
    await scene.applyFacts();
    assert.doesNotMatch(blocks.worldscrawl_facts ?? '', /wore off|caught in the rain/, 'no narrator line');
    const prompts = [];
    const gen = c.generateRaw;
    c.generateRaw = async a => { if (isTrackerCall(a)) prompts.push(String(a.prompt ?? '') + String(a.systemPrompt ?? '')); return gen(a); };
    c.chat.push(reply('The common room is quiet.'));
    await (await import('../../extension/discovery.mjs')).onReplyForFlags(c.chat.length - 1);
    await flush(30);
    assert.equal(prompts.some(t => /caught in the rain|wore off|ran out/.test(t)), false, 'the tracker is not told');
    assert.equal(notices(c).length, 0);
    // first meeting: the look has reverted, and the lapse is still not announced
    c.chat.push(user('I step into the inn.', { worldscrawl_move: { to: TAVERN } }), reply('Hesk looks up from the bar.'));
    await narrate();
    assert.equal(notices(c).length, 0, 'the lapse is not announced on first meeting either');
    const now = npcAt(c.chat, c.chat.length - 1, w.castRows(), 'hesk', i => scene.npcClock(c.chat, i));
    assert.doesNotMatch(JSON.stringify(now.appearance ?? {}), /wet/, 'first replay shows the reverted look');
});

test('F. one native and several imported effects: distinct keys, ordered by end; one person is one card; an end at another time is another notice', async () => {
    const w = world(), { c } = w;
    w.write('hesk', withEffects([
        { op: 'set', target: 'appearance.features.hair', text: 'wet', remaining: 30, intent: 'caught in the rain' },
        { op: 'set', target: 'appearance.features.eyes', text: 'red', remaining: 20, intent: 'a red glare' },
        { op: 'add', target: 'appearance.marks+', text: { id: 'hand', text: 'a red handprint', at: 'cheek' }, remaining: 90 },
    ]));
    const native = owner('set', 'appearance.features.build', 'hunched', { lasts: 25, intent: 'a hunch' });
    c.chat = pickPc([bot([native]), userWait(40)]);
    await narrate();
    const [one] = notices(c);
    assert.deepEqual(one.m.extra.worldscrawl_notice_people.map(p => p.key), ['imp:hesk:1', `own:${native.owner}`, 'imp:hesk:0'], 'in the order they ended');
    const doc = draw(c);
    assert.equal(mesEl(doc, one.i).querySelectorAll('.worldscrawl_npcexpired').length, 1, 'one card for the person');
    c.chat.push(userWait(60));
    await narrate();
    assert.equal(notices(c).length, 2);
    assert.deepEqual(notices(c)[1].m.extra.worldscrawl_notice_people.map(p => [p.key, p.what]), [['imp:hesk:2', 'a red handprint']], 'an item text is named by its text, not [object Object]');
    assert.equal(new Set(keysOf(c)).size, 4);
});

test('G. an imported effect that ends while she stays in the scene: one "fades" line, and not for one still on', async () => {
    const w = world(), { c } = w;
    w.write('hesk', withEffects([
        { op: 'set', target: 'appearance.features.hair', text: 'wet', remaining: 10, intent: 'caught in the rain' },
        { op: 'set', target: 'appearance.features.eyes', text: 'red', remaining: 60, intent: 'a red glare' },
    ]));
    c.chat = pickPc([bot([{ swipe: 0, v: 2, who: 'pc', type: 'npc_follow', id: 'hesk' }]), user('I step into the inn.', { worldscrawl_move: { to: TAVERN } }), reply('Hesk looks up from the bar.'), userWait(15)]);
    const cast = w.castRows(), clock = i => scene.npcClock(c.chat, i);
    const a = npcAt(c.chat, 2, cast, 'hesk', clock), b = npcAt(c.chat, 3, cast, 'hesk', clock);
    assert.deepEqual(a.liveOps.map(o => o.owner), ['imp:hesk:0', 'imp:hesk:1'], 'each imported effect has its own owner');
    assert.deepEqual(b.liveOps.map(o => o.owner), ['imp:hesk:1']);
    const env = scene.npcEnv(c.chat, { address: TAVERN });
    const fades = comingsAndGoings(c.chat, 3, cast, env).filter(l => /fades/.test(l));
    assert.equal(fades.length, 1, 'one line, for the one that ended');
    assert.match(fades[0], /caught in the rain/);
    assert.doesNotMatch(fades[0], /red glare/);
});

test('H. Edit on an imported expiry notice writes a normal lasting change on the notice; deleting the notice removes it; the effect does not come back', async () => {
    const w = world(), { c } = w;
    w.write('hesk', withEffects([{ op: 'set', target: 'appearance.features.hair', text: 'wet', remaining: 5, intent: 'caught in the rain' }]));
    c.chat = pickPc([seen(), userWait(10)]);
    await narrate();
    const [notice] = notices(c);
    assert.ok(notice);
    const res = await scene.editExpiryRevert(notice.i, 'hesk', { body: 'sturdy, dried by the fire' });
    assert.equal(res?.ok, true, res?.error);
    const live = () => npcAt(c.chat, c.chat.length - 1, w.castRows(), 'hesk', i => scene.npcClock(c.chat, i));
    assert.match(live().body, /dried by the fire/);
    assert.equal((c.chat[notice.i].extra[NPC_KEY] ?? []).length, 1, 'a normal owner on the notice');
    c.chat.splice(notice.i, 1);
    assert.doesNotMatch(live().body, /dried by the fire/, 'deleting the notice removes it');
    assert.doesNotMatch(JSON.stringify(live().appearance), /wet/, 'the ended effect does not come back');
});

test('I. an export after the effect ended carries no activeEffects; the file\'s own base is untouched', async () => {
    const w = world(), { c } = w;
    const f = await exportedFile(w);
    assert.equal(f.activeEffects.length, 4);
    w.write('hesk', f);
    c.chat = pickPc([bot([]), userWait(70)]);
    await narrate();
    const r = await scene.exportNpc('hesk', { update: true, includeEffects: true });
    assert.equal(r?.ok, true, r?.error);
    assert.equal(w.file('hesk').activeEffects, undefined, 'all ended: nothing to list');
    assert.doesNotMatch(JSON.stringify(w.file('hesk')), /soaked|wet shawl|dripping|handprint/);
});

test('unit: personExpiriesBetween windows, keys and labels for imported owners; effectWhat never prints an object', () => {
    const chat = pickPc([bot([])]);
    chat[0].extra.worldscrawl_npc_baseline = { hesk: { effects: [
        { op: 'set', target: 'appearance.features.hair', text: 'wet', remaining: 10, intent: 'rain' },
        { op: 'add', target: 'outfit.worn+', text: { id: 's', garment: 'wet shawl' }, remaining: 20 },
        { op: 'set', target: 'appearance.features.eyes', text: '', remaining: 30 },
    ] } };
    assert.deepEqual(importedOwners(chat, 'hesk').map(o => o.owner), ['imp:hesk:0', 'imp:hesk:1', 'imp:hesk:2']);
    const at = (b, a) => personExpiriesBetween(chat, b, a).map(x => [x.key, x.what, x.ends]);
    assert.deepEqual(at(0, 600), [['imp:hesk:0', 'rain', 600]], 'ends on the boundary is in');
    assert.deepEqual(at(600, 1200), [['imp:hesk:1', 'wet shawl', 1200]], 'and out of the next window');
    assert.deepEqual(at(1200, 1800), [['imp:hesk:2', 'a change to eyes', 1800]]);
    assert.deepEqual(at(-Infinity, NaN), []);
    assert.equal(effectWhat({ text: { id: 'x', text: 'a lantern' } }), 'a lantern');
    assert.equal(effectWhat({ text: { id: 'x' } }), 'x');
    assert.equal(effectWhat({ intent: 'i', text: 'cloak' }), 'i');
    assert.equal(effectWhat({}), 'a change to how they look');
});

test('a long chat with an unmet NPC caps framesOf calls across later turns (memo resumes; no second walk)', async () => {
    const w = world(), { c } = w;
    w.write('hesk', withEffects([{ op: 'set', target: 'appearance.features.hair', text: 'wet', remaining: 5000, intent: 'caught in the rain' }]));
    const N = 300, MORE = 10;
    c.chat = pickPc([user('I stand in the square.', { worldscrawl_move: { to: SQUARE } })]);
    for (let i = 1; i < N; i++) c.chat.push(i % 2 ? user('I wait here.') : reply('The square is quiet.'));
    assert.equal(c.chat.length, N);
    const look = () => scene.personExpiriesIn(c.chat, 0, 1e9, 'you');
    resetFramesOfStats();
    assert.deepEqual(look(), []);
    const first = framesOfStats.calls;
    resetFramesOfStats();
    for (let k = 0; k < MORE; k++) { c.chat.push(reply(`Still quiet ${k}.`)); look(); }
    const later = framesOfStats.calls;
    const withoutMemo = (N + (N + MORE - 1)) * (1 + MORE) / 2; // 0..n-1 presentAt on every turn, no resume
    console.log(`LD18 framesOf: first turn ${first} on ${N} msgs; next ${MORE} turns ${later}; without memo/resume ~${withoutMemo}`);
    assert.equal(first, N, 'the first look walks each message once (one presentAt / framesOf per message), not twice');
    assert.ok(later <= MORE * 2, `later turns resume: ${later} framesOf for ${MORE} new messages, not a rescan of the prefix`);
    assert.ok(later < withoutMemo / 10, 'an order of magnitude below a no-resume walk');
    assert.equal(c.chat[0].extra.worldscrawl_npc_baseline, undefined, 'still unmet, still unpinned');
});

test('the in-play memo rewinds when an earlier message is edited: a new stamp is seen, a deleted stamp is not kept', async () => {
    const w = world(), { c } = w;
    w.write('hesk', withEffects([{ op: 'set', target: 'appearance.features.hair', text: 'wet', remaining: 5, intent: 'caught in the rain' }]));
    c.chat = pickPc([user('I stand in the square.', { worldscrawl_move: { to: SQUARE } }), bot([]), userWait(10)]);
    assert.equal(await scene.postExpiryNotices(), null, 'unmet: nothing announced');
    // edit the empty story message: she has been with the player since the start (clock 0, before the effect ended)
    c.chat[1].extra[NPC_KEY] = [{ swipe: 0, v: 2, who: 'pc', type: 'npc_follow', id: 'hesk' }];
    const posted = await scene.postExpiryNotices();
    assert.ok(posted, 'the memo rewound and saw the new stamp');
    assert.deepEqual(posted.extra.worldscrawl_notice_people.map(p => p.key), ['imp:hesk:0']);
    // delete the stamp again: the memo must not keep a stale "in play"
    c.chat[1].extra[NPC_KEY] = [];
    c.chat = c.chat.filter(m => m.extra?.worldscrawl_notice_kind !== EXPIRED_KIND);
    assert.equal(await scene.postExpiryNotices(), null, 'the deleted stamp is not kept as in-play');
});

const LOC = 'worldscrawl_location';
const at = (mes, address, extra = {}) => user(mes, { worldscrawl_move: { to: address }, [LOC]: { pc: address }, ...extra });
const heskHere = (c, w, i) => {
    const rec = scene.castPack()?.npcs?.find(n => n.id === 'hesk') ?? w.castRows().find(n => n.id === 'hesk');
    const env = { ...scene.npcEnv(c.chat, null), pin: false };
    return presentAt(c.chat, i, [rec], env).some(p => p.id === 'hesk');
};
function swipeAway(msg, mes, extra) {
    msg.swipe_info = [{ extra: JSON.parse(JSON.stringify(msg.extra ?? {})) }, { extra: { worldscrawl_intent_checked: true, ...extra } }];
    msg.swipes = [msg.mes, mes];
    msg.mes = mes;
    msg.swipe_id = 1;
    msg.extra = msg.swipe_info[1].extra;
}
async function noExpiryTold(c, blocks, label) {
    assert.equal(await scene.postExpiryNotices(), null, `${label}: no notice`);
    await scene.applyFacts();
    assert.doesNotMatch(blocks.worldscrawl_facts ?? '', /wore off|caught in the rain/, `${label}: no narrator line`);
    const prompts = [];
    const gen = c.generateRaw;
    c.generateRaw = async a => { if (isTrackerCall(a)) prompts.push(String(a.prompt ?? '') + String(a.systemPrompt ?? '')); return gen(a); };
    c.chat.push(reply('Time has passed.'));
    await (await import('../../extension/discovery.mjs')).onReplyForFlags(c.chat.length - 1);
    await flush(30);
    c.generateRaw = gen;
    assert.equal(prompts.some(t => /caught in the rain|wore off|ran out/.test(t)), false, `${label}: the tracker is not told`);
    assert.equal(notices(c).length, 0, `${label}: still no notice`);
}

/** Meet her at the tavern at 16:00 by walking in (presence, no person stamp). Effect lasts 10 hours. */
function meetByPresence(w) {
    w.write('hesk', withEffects([{ op: 'set', target: 'appearance.features.hair', text: 'wet', remaining: 600, intent: 'caught in the rain' }]));
    const { c } = w;
    c.chat = pickPc([
        at('I stand in the square.', SQUARE),
        userWait(8 * 60), // 16:00, still on the square: she is pouring drinks at the inn
        at('I go into the inn.', TAVERN),
    ]);
    return c.chat.length - 1; // k
}

test('swiping away the presence-only meeting: the imported effect ends with no notice, narrator line, or tracker line', async () => {
    const w = world(), { c, blocks } = w;
    const k = meetByPresence(w);
    assert.equal(heskHere(c, w, k), true, 'she is in the scene at k (no person stamp)');
    assert.equal((c.chat[k].extra[NPC_KEY] ?? []).length, 0, 'no person stamp on k');
    assert.deepEqual(scene.personExpiriesIn(c.chat, 0, scene.npcClock(c.chat, k).elapsed, 'you'), [], 'memo fills; nothing has ended yet (8h of 10h)');
    swipeAway(c.chat[k], 'I stay in the square.', { worldscrawl_move: { to: SQUARE }, [LOC]: { pc: SQUARE } });
    assert.equal(heskHere(c, w, k), false, 'after the swipe she is no longer in the scene at k');
    c.chat.push(userWait(3 * 60)); // 11h: the effect has ended
    await noExpiryTold(c, blocks, 'swipe');
});

test('deleting the presence-only meeting: the imported effect ends with no notice, narrator line, or tracker line', async () => {
    const w = world(), { c, blocks } = w;
    const k = meetByPresence(w);
    assert.equal(heskHere(c, w, k), true, 'she is in the scene at k');
    assert.deepEqual(scene.personExpiriesIn(c.chat, 0, scene.npcClock(c.chat, k).elapsed, 'you'), []);
    c.chat.splice(k, 1);
    c.chat.push(userWait(3 * 60));
    await noExpiryTold(c, blocks, 'delete');
});

test('the in-play memo does not leak into a new chat spliced into the same array', async () => {
    const w = world(), { c, blocks } = w;
    w.write('hesk', withEffects([{ op: 'set', target: 'appearance.features.hair', text: 'wet', remaining: 600, intent: 'caught in the rain' }]));
    let chatId = 'chat-A';
    c.chatId = chatId;
    c.getCurrentChatId = () => chatId;
    // At 16:00 in the tavern on message 0: she is in the scene (no person stamp).
    c.chat = pickPc([at('Evening in the common room.', TAVERN, { worldscrawl_wait: { seconds: 8 * 3600 } })]);
    assert.equal(heskHere(c, w, 0), true, 'present at msg 0 in chat A');
    assert.deepEqual(scene.personExpiriesIn(c.chat, 0, scene.npcClock(c.chat, 0).elapsed, 'you'), [], 'memo fills in chat A');
    // SillyTavern reuses the same array: splice in a new chat where she is unmet.
    chatId = 'chat-B';
    c.chatId = chatId;
    c.chat.splice(0, c.chat.length, at('Hello.', SQUARE), userWait(11 * 60));
    assert.equal(heskHere(c, w, 0), false, 'unmet in chat B');
    await noExpiryTold(c, blocks, 'chat switch');
});

test('the in-play memo does not leak into a new chat when the messages sign the same', async () => {
    const w = world(), { c, blocks } = w;
    w.write('hesk', withEffects([{ op: 'set', target: 'appearance.features.hair', text: 'wet', remaining: 600, intent: 'caught in the rain' }]));
    let chatId = 'chat-A';
    c.chatId = chatId;
    c.getCurrentChatId = () => chatId;
    const evening = at('Evening in the common room.', TAVERN, { worldscrawl_wait: { seconds: 8 * 3600 } });
    c.chat = pickPc([evening]);
    assert.equal(heskHere(c, w, 0), true, 'present at msg 0 in chat A');
    assert.deepEqual(scene.personExpiriesIn(c.chat, 0, scene.npcClock(c.chat, 0).elapsed, 'you'), [], 'memo fills in chat A');
    // Same message signature in chat B, but her schedule no longer puts her here (cast-pack
    // mutate, not rememberWorlds: the generation must stay put so only the chat-id key isolates the memo).
    const rec = scene.castPack().npcs.find(n => n.id === 'hesk');
    rec.schedule = [];
    chatId = 'chat-B';
    c.chatId = chatId;
    c.chat.splice(0, c.chat.length, { ...evening, extra: { ...evening.extra } }, userWait(3 * 60));
    assert.equal(heskHere(c, w, 0), false, 'unmet in chat B (same greeting, empty schedule)');
    await noExpiryTold(c, blocks, 'chat switch, same signature');
});
