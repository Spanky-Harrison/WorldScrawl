import './useprompts.mjs';
// LD-7 M3a slice 2, the prompt guard: no body zone id (eye_l, upper_back, chest, ...) and no region id with an underscore
// (torso_front) ever reaches a model prompt. Zone ids are the game's own keys; the model sees body words from the word
// table ("forearms", "bust"). Scans default.json, the prompt snapshot and the e2e golden, the word table's part words, and
// every prompt a played outfit scene sends (narrator block, tracker, Looks rebuild, Remember) through the real handlers.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as H from './ld20-harness.mjs';
import { ANATOMY } from '../../plugin/anatomy.mjs';
import { anatomyFor } from '../../plugin/shared/zones.mjs';
import { loadCatalog } from '../../plugin/catalog.mjs';
import { RIVERTON } from './helpers.mjs';
const { render: P } = await import('../../extension/shared.mjs');
const { trackerPrompt } = await import('../../extension/tracker.mjs');
const { garmentList } = await import('../../extension/outfitdata.mjs');

const human = anatomyFor(ANATOMY, 'human');
const IDS = [...human.regions.flatMap(r => r.zones.map(z => z.id)), ...human.regions.map(r => r.id).filter(id => id.includes('_'))];
const leaks = text => IDS.filter(id => new RegExp(`(^|[^a-z_])${id}($|[^a-z_])`).test(String(text)));
const none = (what, text) => assert.deepEqual(leaks(text), [], `${what} names a zone id`);
const read = u => JSON.parse(fs.readFileSync(new URL(u, import.meta.url), 'utf8'));

test('the guard knows the zone ids (and torso_front), and catches one', () => {
    for (const id of ['eye_l', 'upper_back', 'chest', 'forearm_r', 'torso_front', 'toe_l']) assert.ok(IDS.includes(id), id);
    assert.deepEqual(leaks('bare at forearm_l.'), ['forearm_l']);
    assert.deepEqual(leaks('a chest of drawers'), ['chest'], 'a plain-word id counts too: prompt pieces never use these words');
    assert.deepEqual(leaks('the upper_backs'), []);
});
test('default.json, the prompt snapshot and the e2e golden carry no zone id; neither do the word table part words', () => {
    for (const e of read('../../plugin/prompts/default.json').prompts) none(e.id, e.text);
    for (const [k, v] of Object.entries(read('./fixtures/prompts.snapshot.json'))) none(`snapshot ${k}`, typeof v === 'string' ? v : JSON.stringify(v));
    none('e2e golden', JSON.stringify(read('../e2e/prompts.golden.json')));
    for (const [z, w] of Object.entries(read('../../plugin/catalog/zone_words.json').parts)) none(`part word for ${z}`, w);
    // The garments the model is offered are names, never ids with zones in them.
    const cat = loadCatalog(RIVERTON).data;
    for (const g of Object.values(cat.garments)) none(`garment ${g.name}`, [g.name, ...(g.aliases ?? []), g.about ?? ''].join(' '));
});
test('a played outfit scene: the narrator block, the tracker, the Looks rebuild and Remember never name a zone', async () => {
    const h = H.inn();
    const kept = async (i, item) => {
        await H.track(i, { id: 'hesk', action: 'outfit', ...item });
        const o = H.ownerOn(h.c, i);
        assert.ok(o, JSON.stringify(h.c.chat[i].extra.worldscrawl_calls ?? null));
        const r = await H.scene.settleNpc(h.c.chat, o.identity, o.decisionRev, 'approve', { token: o.candidate.token, elapsed: H.elapsedAt(h.c, i) });
        assert.ok(r?.ok, JSON.stringify(r));
    };
    await kept(H.after(h.c, 1), { op: 'change', item: 'dress', text: 'torn', uncovers: 'her left thigh and her belly', transparency: 'translucent' });
    await kept(H.after(h.c, 1), { op: 'remove', item: 'apron' });
    await kept(H.after(h.c, 1), { op: 'add', item: 'grey gauze veil' });
    await kept(H.after(h.c, 1), { op: 'add', item: 'black cloak' });
    await kept(H.after(h.c, 1), { op: 'toggle', item: 'cloak', toggle: 'hood' });
    // A full rewrite (a model call that is shown the worn list) after the outfit changes.
    await H.kept(h.c, H.after(h.c, 1), { op: 'full', target: 'appearance', intent: 'turned into a gnoll', lasts: '2h' });
    h.c.chat.push({ is_user: true, mes: 'I [look] at her left forearm and her back.', swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_intent_checked: true } });
    await H.scene.applyFacts();
    const block = Object.values(h.blocks).join('\n');
    assert.match(block, /Wearing: /, 'the block was built');
    none('narrator block', block);
    none('tracker prompt', trackerPrompt({ scrap: block, player: 'I look at her.', story: 'She pulls her hood up.' }));
    none('Remember system prompt', P('npc.remember_system', { reply: '', fact_rules: '', memory_rules: '', garments: garmentList() }));
    assert.ok(h.calls.some(x => H.isRebuild(x.prompt) && /cloak/.test(x.prompt)), 'a Looks rebuild was asked, shown the worn list');
    for (const [n, x] of h.calls.entries()) { none(`model call ${n} prompt`, x.prompt); none(`model call ${n} system`, x.sys); }
});
