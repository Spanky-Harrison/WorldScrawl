// LD-7 M4d: the Cast pane's relation rows (a cast-id picker, warnings, this chat's attitudes edited as dramatic npc_disposition
// stamps, Knows you as npc_rel) and the per-tier narrator preview (tierPreview over the real npcSlices, token counts for
// information only; it reads and changes nothing that is fed). Through the real handlers: npcPreview and npcChatEdit, the
// narrator block (applyFacts), and the real Cast pane on fakedom.
import './ststub.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeDoc } from './fakedom.mjs';
import { TAVERN, clientDir, pickPc } from './helpers.mjs';
import * as H from './ld20-harness.mjs';
import { hesk, person, worldsWith } from './fixtures/hesk.v2.mjs';
(await import('../../plugin/ui/castdata.mjs')).setSelf('pc'); // P1b-2: the Cast pane's "you" is the fixture protagonist

const ext = await import('../../extension/index.js');
const scene = await import('../../extension/scene.mjs');
const NPC = await import('../../extension/npc.mjs');
const { knows } = await import('../../extension/names.mjs');
const { exportRecord } = await import('../../plugin/shared/npc.mjs');
const { castPanel } = await import('../../plugin/ui/castpanel.mjs');
const { renderPatchCards } = await import('../../extension/waits.mjs');
const { editSeed, recordFromForm, REL_SHOWN, formWarnings, chatStamps, formFromPlay, playSummary, resolvedCard, castRows, chatStampLines, stampCard, whyRows } = await import('../../plugin/ui/castdata.mjs');
const { createStamp } = await import('./fixtures/hesk.v2.mjs');
const { exitsCache } = await import('../../extension/footer.mjs');
const { rememberWorlds, loadCalendar } = await import('../../extension/clock.mjs');
await loadCalendar();
const PROMPTS = JSON.parse(fs.readFileSync(new URL('../../plugin/prompts/default.json', import.meta.url), 'utf8'));

const HESK_REL = hesk({ relations: { 'old-tom': { attitude: 'unfriendly', reason: 'he never pays', bond: 'owes him money; avoids him' } } });
const TOM = person({ id: 'old-tom', name: 'Old Tom', unknownAs: 'the old farmer', pronouns: 'he', role: 'farmer', gist: 'a stooped farmer who never stops complaining about the river',
    schedule: [{ place: TAVERN, activity: 'nursing an ale' }] });
const HERE = clientDir(worldsWith({ 'hesk.json': HESK_REL, 'old-tom.json': TOM }));
const COLD = clientDir(worldsWith({ 'hesk.json': hesk({ relations: { pc: null } }), 'old-tom.json': TOM })); // no starting attitude toward the player

let n = 0;
function boot(server) {
    exitsCache.clear();
    globalThis.fetch = async (url, opts = {}) => {
        const u = new URL(String(url), 'http://local');
        const r = server.request(opts.method || 'GET', u.pathname.replace(/^\/api\/plugins\/worldscrawl/, '') + u.search, { json: opts.body ? JSON.parse(opts.body) : undefined });
        return { ok: r.status_code < 400, status: r.status_code, headers: { get: k => r.headers.get(k) }, json: async () => r.json() };
    };
    ext.setPrompts(PROMPTS);
    const worlds = server.get('/worlds').json();
    for (const w of worlds.worlds) w.start_date = { ...w.start_date, time: '17:00' };
    rememberWorlds(worlds);
    const c = SillyTavern.getContext(), id = 'm4d' + (++n);
    c.chatId = id; c.getCurrentChatId = () => id;
    c.chatMetadata = { worldscrawl_enabled: true };
    c.saveChat = async () => {}; c.saveSettingsDebounced = () => {}; c.updateMessageBlock = () => {}; c.addOneMessage = () => {};
    const blocks = {};
    c.setExtensionPrompt = (key, text) => { blocks[key] = String(text ?? ''); };
    c.generateRaw = async () => '{"place": null, "people": [], "wait": null}';
    Object.assign(ext.settings(), { flagNpcs: true, flagTags: true, autoKeep: false });
    c.chat = pickPc([{ is_user: false, mes: 'Evening in the common room. The landlady pours ale.', swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_world: { id: 'riverton', name: 'Riverton' }, worldscrawl_location: { pc: TAVERN } } }]);
    return { c, text: () => Object.values(blocks).join('\n') };
}
async function narrate(h, said) {
    h.c.chat.push({ is_user: true, mes: said, swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_intent_checked: true } });
    await scene.applyFacts();
    return h.text();
}
const stamp = (h, s) => { const m = h.c.chat[0]; m.extra[NPC.NPC_KEY] = [...(m.extra[NPC.NPC_KEY] ?? []), { swipe: 0, v: 2, id: 'hesk', ...s }]; return m.extra[NPC.NPC_KEY].at(-1); };
const her = h => NPC.npcAt(h.c.chat, h.c.chat.length - 1, scene.castPack().npcs, 'hesk');
const herLine = text => (text.split('\n').find(l => /^(The landlady|Hesk)\b.*:/.test(l)) ?? '');


const preview = (h, id = 'hesk', nameKnown) => scene.npcPreview({ chatId: h.c.chatId, id, ...(nameKnown ? { nameKnown } : {}) });
const view = (r, k) => r.views.find(v => v.key === k);
const ATT = who => 'set the attitude toward ' + who + ' back to unknown';

test('the preview handler: the open chat only, a person in it, four views in order, token counts are chars/4 and are information only', async () => {
    const h = boot(HERE);
    assert.deepEqual(await scene.npcPreview({ chatId: 'elsewhere', id: 'hesk' }), { ok: false, error: 'That chat is not open in SillyTavern any more.' });
    assert.deepEqual(await preview(h, 'nobody'), { ok: false, error: 'That person is not in this chat.' });
    const r = await preview(h);
    assert.equal(r.ok, true);
    assert.deepEqual(r.views.map(v => [v.key, v.tier, v.depth]), [['present', 'present', 'present'], ['engaged', 'engaged', 'present'], ['focus', 'engaged', 'focused'], ['deep', 'engaged', 'deep']]);
    assert.equal(r.name, 'Hesk');
    assert.equal(r.nameKnown, 'chat');
    for (const v of r.views) {
        assert.equal(v.tokens, Math.ceil([v.present, v.focus].filter(Boolean).join('\n').length / 4), v.key + ' is chars / 4, rounded up');
        assert.equal(r.tokens[v.key], v.tokens);
        assert.ok(v.about.length > 10);
    }
    assert.ok(view(r, 'present').tokens < view(r, 'engaged').tokens && view(r, 'engaged').tokens < view(r, 'focus').tokens && view(r, 'focus').tokens <= view(r, 'deep').tokens + view(r, 'focus').tokens);
    assert.equal(NPC.estimateTokens(''), 0);
    assert.equal(NPC.estimateTokens('abcd'), 1);
    assert.equal(NPC.estimateTokens('abcde'), 2);
    assert.equal(NPC.estimateTokens(null), 0);
});

test('what each tier holds: present is the first lines; engaged adds detail, the attitude and the relations to cast people here; focus adds facts; deep adds the secrets and every relation', async () => {
    const h = boot(HERE);
    const r = await preview(h);
    const p = view(r, 'present'), e = view(r, 'engaged'), f = view(r, 'focus'), d = view(r, 'deep');
    assert.match(p.present, /^The landlady: Pronouns: she\. Role: landlady/);
    assert.doesNotMatch(p.present, /Features:|Manner:|Attitude toward|Relationships:/);
    assert.equal(p.focus, '');
    assert.match(e.present, /Features: hair: .*Manner: .*Speech: .*Attitude toward You: indifferent \(Strangers are customers until they make trouble\.\)\..*Relationships: the old farmer: unfriendly \(he never pays\), owes him money; avoids him/);
    assert.doesNotMatch(e.present, /Corran:/, 'a plain-name relation is not fed to an engaged person until it is named');
    assert.equal(e.focus, '');
    assert.equal(f.present, e.present, 'in focus the entry is the engaged one');
    assert.match(f.focus, /^More about the landlady:/);
    assert.match(f.focus, /Known facts: .*Knows the old river-smuggling routes/);
    assert.doesNotMatch(f.focus, /Secrets:|Relationships:/);
    assert.doesNotMatch(d.present, /Relationships:/, 'at deep focus the relations are in the focus slice only');
    assert.match(d.focus, /Secrets: still fences goods for the Kettle crew/);
    assert.match(d.focus, /Relationships: Corran: late husband.*; the old farmer: unfriendly \(he never pays\), owes him money; avoids him/);
});

test('the preview shows what the live feed sends: the engaged entry is the one the narrator is given when the player looks at her (less the portal\'s name-gate sentence)', async () => {
    const h = boot(HERE);
    const first = await preview(h); // before the live fold has run (no baseline pinned yet): the same entry
    assert.equal(h.c.chat[0].swipe_info[0].extra.worldscrawl_npc_baseline, undefined, 'the preview pinned nothing');
    assert.match(view(first, 'engaged').present, /Looks: a big, raw-boned woman.*Features: hair: .*Wearing: /);
    const live = herLine(await narrate(h, 'I look at Hesk.')).replace(/ ?If the landlady is introduced or called by name in spoken dialogue, their name is Hesk\./, '');
    const r = await preview(h);
    assert.equal(live.trim(), view(r, 'engaged').present.trim());
    assert.equal(view(first, 'engaged').present, view(r, 'engaged').present, 'the same before and after the live fold pinned her');
    // the focus slice of a deep question is the deep focus view
    const at = await narrate(h, 'I ask Hesk about her past and her secrets.');
    const focus = at.split('\n').filter(l => /^(More about|Has not met|Known facts|Secrets|Relationships)/.test(l));
    if (focus.length) assert.match(view(await preview(h), 'deep').focus, /Secrets:/);
});

test('the preview reads only: it stamps nothing, changes nothing the chat holds, and the feed is the same with or without it (nothing is capped or trimmed)', async () => {
    const h = boot(HERE);
    for (let i = 0; i < 40; i++) stamp(h, { type: 'npc_fact', field: 'fact', text: 'fact number ' + i + ' about her cellar' });
    let prompts = 0;
    const set = h.c.setExtensionPrompt;
    h.c.setExtensionPrompt = (...a) => { prompts++; return set(...a); };
    const before = JSON.stringify(h.c.chat);
    const r = await preview(h);
    await preview(h, 'old-tom', 'known');
    assert.equal(JSON.stringify(h.c.chat), before, 'no stamp, no change to any message');
    assert.equal(prompts, 0, 'nothing is sent to the narrator');
    const focus = view(r, 'focus').focus;
    for (let i = 0; i < 40; i++) assert.match(focus, new RegExp('fact number ' + i + ' about her cellar'), 'every fact is listed: nothing is trimmed');
    // the live feed lists them all too, with and without a preview in between
    const a = await narrate(h, 'I ask Hesk about her cellar.');
    await preview(h);
    const b = await narrate(h, 'I ask Hesk about her cellar.');
    const count = t => (t.match(/fact number \d+ about her cellar/g) ?? []).length;
    assert.equal(count(a), count(b));
    assert.ok(count(b) >= 1);
    assert.equal(a.length, b.length, 'the same block, a preview in between or not');
});

test('the name view: the chat\'s own, or as if the player knows or does not know the name; the relations and the rest do not move', async () => {
    const h = boot(HERE);
    const chat = await preview(h, 'old-tom'), known = await preview(h, 'old-tom', 'known'), unknown = await preview(h, 'old-tom', 'unknown');
    assert.equal(chat.concealment.shownAs, 'the old farmer');
    assert.equal(known.concealment.shownAs, 'Old Tom');
    assert.equal(unknown.concealment.shownAs, 'the old farmer');
    assert.equal(known.nameKnown, 'known');
    assert.match(view(known, 'engaged').present, /^Old Tom: /);
    assert.match(view(unknown, 'engaged').present, /^The old farmer: /);
    assert.match(view(known, 'engaged').present, /Has not met You before\./);
    assert.match(view(unknown, 'engaged').present, /Has not met You before\./);
    assert.equal((await preview(h, 'old-tom', 'bogus')).nameKnown, 'chat', 'anything else is the chat\'s own');
    assert.deepEqual(chat.concealment.secretIdentity, null);
    assert.equal(chat.concealment.line, '');
});

test('concealment: a veiled stranger shows the figure label, the secret identity and the line; known and unseen the line carries the real name', async () => {
    const h = H.inn();
    h.c.chat[0].extra.worldscrawl_location = { pc: TAVERN };
    const i = h.c.chat.push({ is_user: false, mes: 'Hesk veils herself, robe and blindfold.', swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: 'r1' } }) - 1;
    await H.kept(h.c, i, { action: 'outfit', op: 'add', item: 'black full veil robe' });
    await H.kept(h.c, i, { action: 'outfit', op: 'add', item: 'blindfold' });
    const r = await H.scene.npcPreview({ chatId: h.c.chatId, id: 'hesk' });
    assert.match(r.concealment.shownAs, /^a [a-z ]*shrouded figure$/i);
    assert.match(r.concealment.secretIdentity.as, /shrouded figure/);
    assert.equal(r.concealment.secretIdentity.who, 'the landlady', 'the alias, never the real name, while the name is unknown');
    assert.match(r.concealment.line, /^Secret identity: A [a-z ]*shrouded figure is really the landlady\. You cannot tell who this is\. Do not reveal or hint at it/i);
    for (const k of ['present', 'engaged', 'focus', 'deep']) assert.match(view(r, k).present, /Secret identity: .*really the landlady/, k + ': the line is in the entry');
    assert.doesNotMatch(view(r, 'deep').focus, /Secret identity/, 'once: not repeated in the focus slice');
    assert.doesNotMatch(r.views.map(v => v.present + v.focus).join('\n'), /Hesk[^]*Do not reveal/, 'the real name is not in it');
    // Known and the veil not seen going on: the line carries the real name.
    for (const s of h.c.chat[i].extra.worldscrawl_npc) if (s.committed) s.source = 'map';
    (h.c.chat[i].extra.worldscrawl_npc ??= []).push({ swipe: 0, type: 'npc_name', v: 2, id: 'hesk', who: 'pc', source: 'bracket' });
    const k = await H.scene.npcPreview({ chatId: h.c.chatId, id: 'hesk' });
    assert.equal(k.concealment.secretIdentity.who, 'Hesk');
    assert.match(k.concealment.line, /is really Hesk\./);
    // As if unknown: back to the alias.
    const u = await H.scene.npcPreview({ chatId: h.c.chatId, id: 'hesk', nameKnown: 'unknown' });
    assert.equal(u.concealment.secretIdentity.who, 'the landlady');
    // Not concealed: no secret line in any view.
    const plain = await preview(boot(HERE));
    assert.equal(plain.concealment.secretIdentity, null);
    assert.doesNotMatch(plain.views.map(v => v.present).join('\n'), /Secret identity/);
});

test('formFromPlay: the others\' rows are the chat\'s attitudes and bonds (a first meeting\'s default is not a row); Knows you is the player\'s state', async () => {
    const h = boot(HERE);
    stamp(h, { type: 'npc_disposition', who: 'old-tom', value: 'friendly', reason: 'he paid at last', dramatic: true });
    stamp(h, { type: 'npc_disposition', who: 'bryn', value: 'wary-not-a-rung', reason: 'x' }); // an invalid rung is dropped by the fold
    stamp(h, { type: 'npc_name', who: 'pc', source: 'bracket' });
    const p = her(h), play = { ...p, record: exportRecord(p) };
    const f = formFromPlay(play);
    const tom = f.relations.find(r => r.who === 'old-tom');
    assert.deepEqual(tom, { who: 'old-tom', attitude: 'friendly', reason: 'he paid at last', bond: 'owes him money; avoids him', knows: 'named' }, 'the play attitude over the file\'s, the file\'s bond');
    assert.equal(f.knows, 'unmet');
    assert.ok(f.relations.find(r => r.who === 'Corran'), 'a file row with only a bond stays');
    assert.equal(f.relations.some(r => r.who === 'pc'), false, 'the protagonist row is the fields above');
    // First meeting: the engine's default (indifferent, just met) is not a row and not an attitude.
    const cold = boot(COLD);
    stamp(cold, { who: 'pc', type: 'npc_memory', note: 'met a stranger' });
    const cp = her(cold), cf = formFromPlay({ ...cp, record: exportRecord(cp) });
    assert.equal(cp.relations.pc.attitude, 'indifferent');
    assert.equal(cf.knows, 'met');
    stamp(cold, { type: 'npc_disposition', who: 'bryn', value: 'indifferent', reason: 'just met' });
    const cp2 = her(cold);
    assert.equal(formFromPlay({ ...cp2, record: exportRecord(cp2) }).relations.find(r => r.who === 'bryn')?.attitude ?? '', '', 'just met is not an attitude');
    stamp(cold, { type: 'npc_disposition', who: 'bryn', value: 'indifferent', reason: 'she is fine' });
    const cp3 = her(cold);
    assert.equal(formFromPlay({ ...cp3, record: exportRecord(cp3) }).relations.find(r => r.who === 'bryn').attitude, 'indifferent', 'the same rung with another reason is a row');
    // A person with no play state at all: the file's rows, unmet.
    const fr = formFromPlay({ record: exportRecord(her(boot(HERE))) });
    assert.equal(fr.knows, 'unmet');
});

test('chatStamps: an attitude toward someone else is one dramatic npc_disposition with who; Knows you is an npc_rel; clearing is reported; nothing unchanged is stamped', async () => {
    const h = boot(HERE);
    const p = her(h), play = { ...p, record: exportRecord(p) };
    const edit = fn => { const f = formFromPlay(play); fn(f); return chatStamps(play, f); };
    const tom = (f, patch) => { f.relations = f.relations.map(r => (r.who === 'old-tom' ? { ...r, ...patch } : r)); };
    assert.deepEqual(edit(() => {}), { stamps: [], cannot: [] });
    assert.deepEqual(edit(f => tom(f, { attitude: 'helpful', reason: 'saved her cellar' })), { stamps: [{ type: 'npc_disposition', who: 'old-tom', value: 'helpful', reason: 'saved her cellar', dramatic: true }], cannot: [] });
    assert.deepEqual(edit(f => tom(f, { reason: 'he paid something' })), { stamps: [{ type: 'npc_disposition', who: 'old-tom', value: 'unfriendly', reason: 'he paid something', dramatic: true }], cannot: [] }, 'a new reason alone is a change');
    assert.deepEqual(edit(f => tom(f, { attitude: '' })), { stamps: [], cannot: [ATT('old-tom')] });
    assert.deepEqual(edit(f => { f.relations.push({ who: 'bryn', attitude: 'hostile', reason: 'owes her', bond: 'her sister' }); }), { stamps: [{ type: 'npc_disposition', who: 'bryn', value: 'hostile', reason: 'owes her', dramatic: true }, { type: 'npc_bond', who: 'bryn', text: 'her sister' }], cannot: [] }, 'a new row: the attitude, then the bond');
    assert.deepEqual(edit(f => { f.relations.push({ who: '', attitude: 'hostile', reason: '', bond: '' }); }), { stamps: [], cannot: [] }, 'a row without a who is nothing');
    assert.deepEqual(edit(f => { f.knows = 'named'; }), { stamps: [{ type: 'npc_rel', who: 'pc', state: 'named' }], cannot: [] });
    assert.deepEqual(edit(f => { f.knows = 'bogus'; }), { stamps: [], cannot: [] });
    // A form without the field (a part form, an old seed) never stamps it.
    const noKnows = formFromPlay(play); delete noKnows.knows;
    assert.deepEqual(chatStamps(play, noKnows), { stamps: [], cannot: [] });
    // With a name lookup (the Cast pane's) the report names the person, not their id; the player stays "the player".
    const named = { nameOf: id => ({ 'old-tom': 'Old Tom' })[id] };
    assert.deepEqual(chatStamps(play, (() => { const g = formFromPlay(play); tom(g, { attitude: '', bond: '' }); g.playerBond = ''; return g; })(), named).cannot,
        ['set the attitude toward Old Tom back to unknown', 'clear the bond with Old Tom (turn its stamp off in the chat instead)']);
    assert.deepEqual(edit(f => tom(f, { attitude: '' })).cannot, [ATT('old-tom')], 'without a lookup the id');
    // The stamps land through the real handler as chosen, not one ladder step, and name who.
    const f = formFromPlay(play); tom(f, { attitude: 'helpful', reason: 'saved her cellar' }); f.knows = 'named';
    const res = await scene.npcChatEdit({ chatId: h.c.chatId, msg: 0, swipe: 0, id: 'hesk', stamps: chatStamps(play, f).stamps });
    assert.equal(res.ok, true, JSON.stringify(res));
    const now = her(h);
    assert.deepEqual([now.relations['old-tom'].attitude, now.relations['old-tom'].reason], ['helpful', 'saved her cellar'], 'unfriendly to helpful in one edit (dramatic)');
    assert.equal(now.relations['old-tom'].bond, 'owes him money; avoids him', 'the bond is untouched');
    assert.equal(NPC.relOf(now).state, 'named');
    assert.equal(now.relations.pc.attitude, 'indifferent', 'the player\'s attitude is untouched');
    assert.deepEqual(knows(now), { known: false, reason: 'not known: shown as "the landlady"' });
    // npc_rel is a player edit: it can go back.
    const f2 = formFromPlay({ ...now, record: exportRecord(now) }); assert.equal(f2.knows, 'named'); f2.knows = 'met';
    assert.equal((await scene.npcChatEdit({ chatId: h.c.chatId, msg: 0, swipe: 0, id: 'hesk', stamps: chatStamps({ ...now, record: exportRecord(now) }, f2).stamps })).ok, true);
    assert.equal(NPC.relOf(her(h)).state, 'met');
    // The narrator is told it.
    const text = await narrate(h, 'I look at Hesk.');
    assert.match(herLine(text), /Relationships: the old farmer: helpful \(saved her cellar\)/);
});

test('the chat editor summary: an attitude toward someone is named by display name; Knows you reads as words', () => {
    const nameOf = id => ({ 'old-tom': 'Old Tom' })[id];
    assert.deepEqual(chatStampLines([{ type: 'npc_disposition', who: 'old-tom', value: 'friendly', reason: 'paid' }, { type: 'npc_disposition', who: 'pc', value: 'wary', reason: '' }, { type: 'npc_disposition', value: 'hostile', reason: 'r' }, { type: 'npc_disposition', who: 'zed', value: 'friendly', reason: '' }], nameOf),
        ['toward Old Tom: friendly (paid)', 'toward you: wary', 'toward you: hostile (r)', 'toward zed: friendly']);
    assert.deepEqual(chatStampLines([{ type: 'npc_rel', who: 'pc', state: 'named' }, { type: 'npc_rel', who: 'pc', state: 'met' }, { type: 'npc_rel', who: 'pc', state: 'unmet' }, { type: 'npc_rel', who: 'pc', state: 'odd' }]),
        ['knows you: knows your name', "knows you: met you, doesn't know your name", "knows you: hasn't met you", 'knows you: odd']);
    assert.deepEqual(REL_SHOWN, { unmet: "hasn't met you", met: "met you, doesn't know your name", named: 'knows your name' });
});

test('formWarnings: a relation row named like a cast person, the person themselves, or player is warned, never blocked; a cast id is clean', () => {
    const people = [{ id: 'old-tom', name: 'Old Tom', aliases: ['Tom Fisher'] }, { id: 'hesk', name: 'Hesk', aliases: [] }];
    const w = rows => formWarnings({ id: 'hesk', relations: rows.map(who => ({ who, attitude: '', reason: '', bond: '' })), schedule: [] }, { people })['relations.warn'];
    assert.equal(w(['old-tom']), undefined);
    assert.equal(w(['Corran']), undefined);
    assert.equal(w([]), undefined);
    assert.equal(w(['']), undefined);
    assert.equal(w(['Old Tom']), '"Old Tom" is Old Tom\u2019s name. Use their id (old-tom) so the narrator is only given the name the player knows.');
    assert.equal(w(['  old tom ']), '"old tom" is Old Tom\u2019s name. Use their id (old-tom) so the narrator is only given the name the player knows.'.replace('"old tom"', '"old tom"'));
    assert.match(w(['Tom Fisher']), /^"Tom Fisher" is Old Tom\u2019s name\. Use their id \(old-tom\)/);
    assert.equal(w(['hesk']), 'A person\u2019s relation to themselves is never fed.');
    assert.equal(w(['pc']), 'This is the character you play: their row is the fields above, so this row is not used.'); // P1b-2: the controlled character, not a 'player' row
    assert.equal(w(['player']), undefined, 'P1b-2: player is no special id any more');
    assert.equal(w(['Old Tom', 'Tom Fisher', 'Old Tom']).split('" is').length, 3, 'one sentence per row, a repeat once');
    assert.equal(formWarnings({ relations: [{ who: 'Old Tom' }], schedule: [] })['relations.warn'], undefined, 'with no cast list there is nothing to compare');
    assert.equal(formWarnings({ relations: [{ who: 'Old Tom' }], schedule: [] }, { people: [{ id: 'Old Tom', name: 'Old Tom' }] })['relations.warn'], undefined, 'an id that is spelled like a name is an id');
});

test('the real Cast pane, In this chat: the others\' rows show this chat\'s attitudes; a changed attitude and Knows you are reviewed by name and stamped; the who box lists the cast', async () => {
    const h = boot(HERE);
    const doc = makeDoc();
    globalThis.document = doc;
    const panel = castPanel(doc, {
        load: async () => HERE.get('/cast?world=riverton').json(), outline: async () => null, play: () => scene.mapNpcs(h.c.chat, { address: TAVERN }), placeName: a => a,
        chatAt: () => ({ msg: h.c.chat.length - 1, swipe: h.c.chat.at(-1).swipe_id ?? null }),
        chatEdit: async (id, stamps, at) => ({ ...(await scene.npcChatEdit({ chatId: h.c.chatId, msg: at.msg, swipe: at.swipe, id, stamps })), count: stamps.length }),
    });
    await panel.refresh();
    panel.selectId('hesk', 'resolved');
    const q = sel => panel.el.querySelectorAll(sel);
    const input = (el, v) => { el.value = v; el.dispatchEvent({ type: 'input' }); };
    const change = (el, v) => { el.value = v; el.dispatchEvent({ type: 'change' }); };
    q('.cast-edit')[0].click();
    const rowOf = who => [...q('.cf-relationsrow')].find(r => r.querySelector('.cf-relations-who').value === who);
    const tom = rowOf('old-tom');
    assert.equal(tom.querySelector('.cf-relations-attitude').value, 'unfriendly');
    assert.equal(tom.querySelector('.cf-relations-who').getAttribute('list'), 'cf-cast-people');
    const opts = [...q('datalist option')].map(o => o.getAttribute('value'));
    assert.ok(opts.includes('old-tom') && opts.includes('hesk'), JSON.stringify(opts));
    assert.equal(q('.cf-knows')[0].value, 'unmet');
    assert.equal(q('.cf-knows')[0].children.length, 3);
    change(tom.querySelector('.cf-relations-attitude'), 'friendly');
    input(tom.querySelector('.cf-relations-reason'), 'he paid at last');
    change(q('.cf-knows')[0], 'named');
    q('.castform .cast-save')[0].click();
    const review = q('.cast-review')[0].textContent;
    assert.match(review, /toward Old Tom: friendly \(he paid at last\)/);
    assert.match(review, /knows you: knows your name/);
    assert.doesNotMatch(review, /old-tom/, 'named, not the id');
    assert.doesNotMatch(review, /Can't/, 'nothing it cannot do');
    q('.cast-confirm')[0].click();
    await new Promise(r => setTimeout(r, 80));
    const now = her(h);
    assert.deepEqual([now.relations['old-tom'].attitude, now.relations['old-tom'].reason], ['friendly', 'he paid at last']);
    assert.equal(NPC.relOf(now).state, 'named');
    // Reopened: the rows are this chat's now; clearing the attitude is reported, not dropped.
    await panel.refresh();
    panel.selectId('hesk', 'resolved');
    q('.cast-edit')[0].click();
    assert.equal(rowOf('old-tom').querySelector('.cf-relations-attitude').value, 'friendly');
    assert.equal(q('.cf-knows')[0].value, 'named');
    change(rowOf('old-tom').querySelector('.cf-relations-attitude'), '');
    q('.castform .cast-save')[0].click();
    assert.match(q('.cast-review')[0].textContent, /Can't set the attitude toward Old Tom back to unknown\./);
});

test('the real Cast pane, a cast file form: the who box lists the cast, a name that is a cast person\'s is warned, an id is not, and there is no Knows you', async () => {
    const h = boot(HERE);
    const doc = makeDoc();
    globalThis.document = doc;
    const panel = castPanel(doc, { load: async () => HERE.get('/cast?world=riverton').json(), outline: async () => null, play: () => scene.mapNpcs(h.c.chat, { address: TAVERN }), placeName: a => a, chatAt: () => null, save: async () => ({ ok: true }) });
    await panel.refresh();
    const q = sel => panel.el.querySelectorAll(sel);
    const input = (el, v) => { el.value = v; el.dispatchEvent({ type: 'input' }); };
    panel.selectId('hesk', 'resolved');
    q('.cast-saveas')[0].click();
    assert.equal(q('.castform')[0].getAttribute('data-mode'), 'saveas');
    assert.equal(q('.cf-knows').length, 0, 'Knows you is runtime: not in a file form');
    assert.ok([...q('datalist option')].length >= 2);
    const warn = () => q('.cf-warn[data-for="relations.warn"]')[0].textContent;
    const row = [...q('.cf-relationsrow')].find(r => r.querySelector('.cf-relations-who').value === 'old-tom');
    input(row.querySelector('.cf-relations-who'), 'Old Tom');
    assert.match(warn(), /^"Old Tom" is Old Tom\u2019s name\. Use their id \(old-tom\)/);
    input(row.querySelector('.cf-relations-who'), 'old-tom');
    assert.equal(warn(), '');
    input(row.querySelector('.cf-relations-who'), 'pc');
    assert.match(warn(), /the character you play/);
    assert.equal(q('.castform .cast-save')[0].disabled, false, 'a warning never blocks saving');
});

test('the real Cast pane, Narrator preview: four views with token counts for information only; the name view reloads; no chat, no preview', async () => {
    const h = boot(HERE);
    const doc = makeDoc();
    globalThis.document = doc;
    const asked = [];
    let live = true;
    const panel = castPanel(doc, {
        load: async () => HERE.get('/cast?world=riverton').json(), outline: async () => null, play: () => scene.mapNpcs(h.c.chat, { address: TAVERN }), placeName: a => a, chatAt: () => null,
        preview: async (id, nameKnown = 'chat') => { asked.push([id, nameKnown]); return live ? scene.npcPreview({ chatId: h.c.chatId, id, nameKnown }) : { ok: false, error: 'Open the chat in SillyTavern first.' }; },
    });
    await panel.refresh();
    const q = sel => panel.el.querySelectorAll(sel);
    const tick = () => new Promise(r => setTimeout(r, 30));
    panel.selectId('old-tom', 'preview');
    await tick();
    assert.deepEqual(asked, [['old-tom', 'chat']]);
    assert.ok([...q('.tabs button')].some(b => b.textContent === 'Narrator preview'));
    const views = [...q('.cast-preview-view')];
    assert.deepEqual(views.map(v => v.getAttribute('data-view')), ['present', 'engaged', 'focus', 'deep']);
    const want = await preview(h, 'old-tom');
    views.forEach((v, i) => {
        assert.match(v.textContent, new RegExp(' ~' + want.views[i].tokens + ' tokens'));
        assert.equal(v.querySelector('.cast-preview-text').textContent, [want.views[i].present, want.views[i].focus].filter(Boolean).join('\n\n') || '(nothing)');
    });
    assert.match(q('.cast-preview-note')[0].textContent, /for information only: nothing here is trimmed or capped/);
    const conceal = q('.cast-preview-conceal')[0].textContent;
    assert.match(conceal, /Shown asthe old farmer/);
    assert.match(conceal, /Secret identitynone/);
    // The name view reloads the same person as if the player knew the name.
    const sel = q('.cast-preview-known')[0];
    sel.value = 'known'; sel.dispatchEvent({ type: 'change' });
    await tick();
    assert.deepEqual(asked.at(-1), ['old-tom', 'known']);
    assert.match(q('.cast-preview-conceal')[0].textContent, /Shown asOld Tom/);
    assert.match(q('.cast-preview-view')[1].textContent, /Old Tom: /);
    // No answer: the error shows, nothing else.
    live = false;
    panel.selectId('hesk', 'preview');
    await tick();
    assert.equal(q('.cast-preview-view').length, 0);
    assert.match(q('.tabpane')[0].textContent, /Open the chat in SillyTavern first\./);
    // A person who is not in the chat has no preview.
    const p2 = castPanel(doc, { load: async () => HERE.get('/cast?world=riverton').json(), outline: async () => null, play: () => null, placeName: a => a, chatAt: () => null, preview: async () => { throw new Error('not asked'); } });
    await p2.refresh();
    p2.selectId('hesk', 'preview');
    assert.match(p2.el.querySelectorAll('.tabpane')[0].textContent, /Open a chat to see what the narrator is given for them\./);
});

test('editSeed: the chat form carries Knows you and this chat\'s attitudes; a cast file form keeps the file\'s start rows; knows is never written to a file', async () => {
    const h = boot(HERE);
    stamp(h, { type: 'npc_disposition', who: 'old-tom', value: 'friendly', reason: 'he paid at last', dramatic: true });
    stamp(h, { type: 'npc_rel', who: 'pc', state: 'named' });
    const p = her(h), play = { ...p, record: exportRecord(p) }, rec = hesk({ relations: { 'old-tom': { attitude: 'unfriendly', reason: 'he never pays', bond: 'owes him money; avoids him' } } });
    const row = f => f.relations.find(r => r.who === 'old-tom');
    const chat = editSeed(play, rec, { includePlay: true });
    assert.deepEqual([row(chat).attitude, row(chat).reason, chat.knows], ['friendly', 'he paid at last', 'named']);
    const file = editSeed(play, rec, { includePlay: false });
    assert.deepEqual([row(file).attitude, row(file).reason, file.knows], ['unfriendly', 'he never pays', 'named'], 'the file start without the playthrough');
    assert.equal(editSeed(null, rec).knows, undefined, 'no chat, no Knows you');
    assert.equal(recordFromForm(file).relations?.['old-tom']?.knows, undefined, 'file form without authored knows stays without knows');
    assert.equal(exportRecord(p, { includePlay: true }).relations?.pc?.knows, 'unmet', 'authored starting knows exported; play-time knows object never exported');
    assert.equal(typeof exportRecord(p, { includePlay: true }).relations?.['old-tom']?.knows, 'undefined');
    // A first meeting's default toward someone else is not a row (no attitude, no bond): left out of the chat form.
    stamp(h, { type: 'npc_follow', who: 'bryn' });
    const b2 = her(h);
    assert.deepEqual([b2.relations.bryn.attitude, b2.relations.bryn.reason], ['indifferent', 'just met'], 'meeting someone sets the engine\'s default');
});

test('the map channel: npc_preview is answered with npc_preview_result and the request id; other request types are not answered as a preview; a bad id is an error', async () => {
    const h = boot(HERE);
    const { openMapChannel } = await import('../../extension/mapwindow.mjs');
    class FakeChan {
        static all = [];
        constructor(name) { this.name = name; this.listeners = []; FakeChan.all.push(this); }
        addEventListener(type, fn) { if (type === 'message') this.listeners.push(fn); }
        removeEventListener(type, fn) { this.listeners = this.listeners.filter(f => f !== fn); }
        postMessage(data) { for (const ch of FakeChan.all) if (ch !== this && ch.name === this.name) for (const fn of [...ch.listeners]) fn({ data }); }
        close() {}
    }
    FakeChan.all = [];
    globalThis.BroadcastChannel = FakeChan;
    globalThis.getComputedStyle = () => ({ getPropertyValue: () => '', backgroundColor: '' });
    openMapChannel();
    const gui = new FakeChan('worldscrawl');
    const seen = [];
    gui.addEventListener('message', ev => seen.push(ev.data));
    gui.postMessage({ type: 'npc_preview', req: 'r1', chatId: h.c.chatId, id: 'old-tom' });
    await new Promise(r => setTimeout(r, 60));
    const res = seen.filter(d => d?.type === 'npc_preview_result');
    assert.equal(res.length, 1, JSON.stringify(seen.map(d => d?.type)));
    assert.equal(res[0].req, 'r1');
    assert.equal(res[0].ok, true);
    assert.equal(res[0].id, 'old-tom');
    assert.deepEqual(res[0].views.map(v => v.key), ['present', 'engaged', 'focus', 'deep']);
    gui.postMessage({ type: 'npc_preview', req: 'r2', chatId: h.c.chatId, id: 'nobody', nameKnown: 'known' });
    await new Promise(r => setTimeout(r, 60));
    assert.deepEqual(seen.filter(d => d?.type === 'npc_preview_result').at(-1), { type: 'npc_preview_result', req: 'r2', ok: false, error: 'That person is not in this chat.' });
    const before = seen.length;
    gui.postMessage({ type: 'nothing_of_the_sort', req: 'r3', chatId: h.c.chatId, id: 'hesk' });
    await new Promise(r => setTimeout(r, 60));
    assert.equal(seen.filter(d => d?.type === 'npc_preview_result').length, 2, 'an unrelated request is not answered as a preview');
    assert.ok(before >= 2);
});

test('previewPerson: the activity is the first schedule entry that is there, not broken and has an activity; none gives an empty one', async () => {
    const h = boot(HERE);
    const st = NPC.previewState(h.c.chat, scene.castPack().npcs);
    const withSched = sched => { const m = new Map(st); m.set('hesk', { ...st.get('hesk'), schedule: sched }); return NPC.previewPerson(m, 'hesk').activity; };
    assert.equal(NPC.previewPerson(st, 'hesk').activity, 'pouring drinks');
    assert.equal(withSched([null, { broken: true, activity: 'broken one' }, { activity: '' }, { activity: 'first good' }, { activity: 'second' }]), 'first good');
    assert.equal(withSched([{ broken: true, activity: 'x' }, { activity: 'ok' }]), 'ok');
    assert.equal(withSched([{ activity: '' }]), '');
    assert.equal(withSched([]), '');
    assert.equal(NPC.previewPerson(st, 'nobody'), null);
});

test('previewState: an empty chat and a missing chat fold to an empty map; the preview of a chat reads the end of it', () => {
    assert.equal(NPC.previewState([], []).size, 0);
    assert.equal(NPC.previewState(null, []).size, 0);
    assert.equal(NPC.previewState(undefined, undefined).size, 0);
});

test('overlayPlay: a relation row that is null or not an object is skipped; a play bond of empty text clears the row\'s bond; a row with no play attitude keeps none', async () => {
    const h = boot(HERE);
    const p = her(h), play = { ...p, record: exportRecord(p) };
    const odd = { ...play, relations: { ...play.relations, bryn: null, gwen: 'text', mo: { bond: 'a friend' }, kit: { attitude: '', bond: '' } } };
    const f = formFromPlay(odd);
    assert.equal(f.relations.some(r => r.who === 'bryn' || r.who === 'gwen' || r.who === 'kit'), false);
    assert.deepEqual(f.relations.find(r => r.who === 'mo'), { who: 'mo', attitude: '', reason: '', bond: 'a friend', knows: '' });
    const clearedBond = { ...play, relations: { ...play.relations, 'old-tom': { ...play.relations['old-tom'], bond: '' } } };
    const g = formFromPlay(clearedBond).relations.find(r => r.who === 'old-tom');
    assert.equal(g.bond, '');
    assert.equal(g.attitude, 'unfriendly');
});

test('the real Cast pane: the secret-identity line reads (none) when there is none; a preview answer that arrives after the author moved on is dropped', async () => {
    const h = boot(HERE);
    const doc = makeDoc();
    globalThis.document = doc;
    const pending = [];
    const panel = castPanel(doc, {
        load: async () => HERE.get('/cast?world=riverton').json(), outline: async () => null, play: () => scene.mapNpcs(h.c.chat, { address: TAVERN }), placeName: a => a, chatAt: () => null,
        preview: (id, nameKnown = 'chat') => new Promise(res => pending.push(() => scene.npcPreview({ chatId: h.c.chatId, id, nameKnown }).then(res))),
    });
    await panel.refresh();
    const q = sel => panel.el.querySelectorAll(sel);
    const tick = () => new Promise(r => setTimeout(r, 30));
    panel.selectId('hesk', 'preview');
    await tick();
    assert.equal(pending.length, 1);
    await pending.shift()();
    await tick();
    assert.match(q('.cast-preview-conceal')[0].textContent, /Secret-identity line\(none\)/);
    // Ask again, then leave the tab before the answer comes: the late answer does not paint over the other tab.
    q('.cast-preview-known')[0].dispatchEvent({ type: 'change' });
    await tick();
    panel.selectId('hesk', 'resolved');
    const resolved = q('.tabpane')[0].textContent;
    await pending.shift()();
    await tick();
    assert.equal(q('.cast-preview-view').length, 0);
    assert.equal(q('.tabpane')[0].textContent, resolved);
    // Another person selected while the answer is on its way: dropped too.
    panel.selectId('hesk', 'preview');
    await tick();
    panel.selectId('old-tom', 'preview');
    await tick();
    const late = pending.shift();
    await late();
    await tick();
    assert.equal(q('.cast-preview-view').length, 0, 'Hesk\'s answer is not shown for Old Tom');
    await pending.shift()();
    await tick();
    assert.equal(q('.cast-preview-view').length, 4);
    assert.match(q('.cast-preview-view')[0].textContent, /old farmer/);
});

test('chatStamps, the player\'s own attitude (old logic): a new attitude is stamped, a new reason alone is stamped with the same attitude, clearing it is reported', async () => {
    const h = boot(HERE);
    const p = her(h), play = { ...p, record: exportRecord(p) };
    const edit = fn => { const f = formFromPlay(play); fn(f); return chatStamps(play, f); };
    assert.equal(formFromPlay(play).disposition, 'indifferent');
    assert.deepEqual(edit(f => { f.disposition = 'friendly'; }), { stamps: [{ type: 'npc_disposition', who: 'pc', value: 'friendly', reason: 'Strangers are customers until they make trouble.', dramatic: true }], cannot: [] });
    assert.deepEqual(edit(f => { f.reason = 'she likes them'; }), { stamps: [{ type: 'npc_disposition', who: 'pc', value: 'indifferent', reason: 'she likes them', dramatic: true }], cannot: [] });
    assert.deepEqual(edit(f => { f.disposition = ''; }), { stamps: [], cannot: ['set disposition back to unknown'] });
    assert.deepEqual(edit(() => {}), { stamps: [], cannot: [] });
});

test('Ast R1: a disposition summary says who the attitude is toward: "toward the player", or "toward <display name>" for someone else (the id when no name is known)', async () => {
    const h = boot(HERE);
    const nm = id => ({ 'old-tom': 'Old Tom' })[id] ?? '';
    assert.equal(NPC.stampSummary({ type: 'npc_disposition', value: 'wary', reason: 'debt' }, 'Mara'), 'Mara: toward someone: wary (debt)'); // P1b-2: who is always written; a who-less one names nobody
    assert.equal(NPC.stampSummary({ type: 'npc_disposition', who: 'pc', value: 'wary' }, 'Mara', { personName: id => ({ pc: 'Joe' })[id] }), 'Mara: toward Joe: wary');
    assert.equal(NPC.stampSummary({ type: 'npc_disposition', who: 'old-tom', value: 'wary', reason: 'debt' }, 'Mara', { personName: nm }), 'Mara: toward Old Tom: wary (debt)');
    assert.equal(NPC.stampSummary({ type: 'npc_disposition', who: 'old-tom', value: 'wary', reason: 'debt' }, 'Mara'), 'Mara: toward old-tom: wary (debt)', 'no lookup: the id');
    assert.equal(NPC.stampSummary({ type: 'npc_disposition', who: 'zed', value: 'friendly' }, 'Mara', { personName: nm }), 'Mara: toward zed: friendly', 'a plain name stays as written');
    // The Cast pane's Changes rows (play state summaries) name the person.
    stamp(h, { type: 'npc_disposition', who: 'old-tom', value: 'friendly', reason: 'he paid at last', dramatic: true });
    stamp(h, { type: 'npc_disposition', who: 'pc', value: 'friendly', reason: 'paid her tab', dramatic: true });
    const play = scene.mapNpcs(h.c.chat, { address: TAVERN }).find(n => n.id === 'hesk');
    const sums = play.stamps.filter(x => x.type === 'npc_disposition').map(x => x.summary);
    assert.ok(sums.includes('Hesk: toward Old Tom: friendly (he paid at last)'), JSON.stringify(sums));
    assert.ok(sums.includes('Hesk: toward pc: friendly (paid her tab)'), JSON.stringify(sums)); // the uncarded fixture protagonist shows by id
});

test('Ast R1: a ladder-cut disposition says who it is toward too', async () => {
    const h = boot(HERE);
    // Hesk starts indifferent toward the player; a non-dramatic hostile is cut to one step.
    stamp(h, { type: 'npc_disposition', who: 'pc', value: 'hostile', reason: 'rude' });
    const play = scene.mapNpcs(h.c.chat, { address: TAVERN }).find(n => n.id === 'hesk');
    const sums = play.stamps.filter(x => x.type === 'npc_disposition').map(x => x.summary);
    assert.ok(sums.some(t => /^Hesk: toward pc: moved one step to unfriendly \(asked for hostile: rude\)$/.test(t)), JSON.stringify(sums));
});

test('Ast R1: typing the person\'s own name or alias as a relation who gives the "never fed" self sentence, not "use their id"', () => {
    const people = [{ id: 'mara', name: 'Mara', aliases: ['the Red'] }, { id: 'old-tom', name: 'Old Tom', aliases: [] }];
    const w = (who, id = 'mara') => formWarnings({ id, relations: [{ who, attitude: '', reason: '', bond: '' }], schedule: [] }, { people })['relations.warn'];
    assert.equal(w('Mara'), 'A person\u2019s relation to themselves is never fed.');
    assert.equal(w('mara'), 'A person\u2019s relation to themselves is never fed.');
    assert.equal(w('the Red'), 'A person\u2019s relation to themselves is never fed.');
    assert.equal(w('  mara '), 'A person\u2019s relation to themselves is never fed.');
    assert.equal(w('Old Tom'), '"Old Tom" is Old Tom\u2019s name. Use their id (old-tom) so the narrator is only given the name the player knows.');
    assert.equal(w('Mara', 'old-tom'), '"Mara" is Mara\u2019s name. Use their id (mara) so the narrator is only given the name the player knows.', 'someone else\'s form: the id hint');
});

test('Ast R1: the chat Edit hint says that setting an attitude marks them as having met; a disposition toward someone else does mark them met', async () => {
    const h = boot(HERE);
    const doc = makeDoc();
    globalThis.document = doc;
    const panel = castPanel(doc, {
        load: async () => HERE.get('/cast?world=riverton').json(), outline: async () => null, play: () => scene.mapNpcs(h.c.chat, { address: TAVERN }), placeName: a => a,
        chatAt: () => ({ msg: h.c.chat.length - 1, swipe: h.c.chat.at(-1).swipe_id ?? null }),
        chatEdit: async (id, stamps, at) => ({ ...(await scene.npcChatEdit({ chatId: h.c.chatId, msg: at.msg, swipe: at.swipe, id, stamps })), count: stamps.length }),
    });
    await panel.refresh();
    panel.selectId('hesk', 'resolved');
    panel.el.querySelectorAll('.cast-edit')[0].click();
    const hint = [...panel.el.querySelectorAll('.cf-section[data-section="relations"] .cf-fed')].map(e => e.textContent).join(' ');
    assert.match(hint, /Setting an attitude marks them as having met\./);
    // The behaviour the hint describes.
    const before = her(h).relations['bryn']?.knows?.state ?? 'unmet';
    assert.equal(before, 'unmet');
    const res = await scene.npcChatEdit({ chatId: h.c.chatId, msg: 0, swipe: 0, id: 'hesk', stamps: [{ type: 'npc_disposition', who: 'bryn', value: 'friendly', reason: 'kind', dramatic: true }] });
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.equal(her(h).relations.bryn.knows.state, 'met');
});

test('Ast R1: the chat cards (note card and kept card) say who a disposition is toward, by display name', async () => {
    const h = boot(HERE);
    const res = await scene.npcChatEdit({ chatId: h.c.chatId, msg: 0, swipe: 0, id: 'hesk', stamps: [{ type: 'npc_disposition', who: 'old-tom', value: 'friendly', reason: 'he paid at last', dramatic: true }, { type: 'npc_disposition', who: 'pc', value: 'friendly', reason: 'paid her tab', dramatic: true }] });
    assert.equal(res.ok, true, JSON.stringify(res));
    const doc = makeDoc(h.c.chat.map((_, i) => i));
    globalThis.document = doc;
    renderPatchCards();
    const text = doc.querySelectorAll('.worldscrawl_card_fact').map(e => e.textContent).join(' | ');
    assert.match(text, /Hesk: toward Old Tom: friendly \(he paid at last\)/, text);
    assert.match(text, /Hesk: toward pc: friendly \(paid her tab\)/, text);
    assert.doesNotMatch(text, /toward old-tom/, 'the display name, not the id');
});
