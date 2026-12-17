// LD-7 M4 (Knarfy, Dec 13): a concealed person (full covering or an explicit disguise) the player has not seen through keeps
// their full entry under the figure label, plus a secret-identity line telling the narrator who they really are (the real name
// only if the player knows it, else the alias) and not to reveal it. Through the real handlers: the tracker cards for the outfit
// changes (H.kept), the narrator block (applyFacts), the name portal's choke point and leak check, narratorView.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as H from './ld20-harness.mjs';
import { TAVERN } from './helpers.mjs';
const N = await import('../../extension/names.mjs');
const NPC = H.npcMod;
const { positionOf } = await import('../../extension/actors.mjs');

const reply = (c, mes, extra = {}) => { c.chat.push({ is_user: false, mes, swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: 'r' + c.chat.length, ...extra } }); return c.chat.length - 1; };
const user = (c, mes) => { c.chat.push({ is_user: true, mes, swipe_id: 0, swipe_info: [{ extra: {} }], extra: { worldscrawl_mid: 'u' + c.chat.length, worldscrawl_intent_checked: true } }); };
const inn = () => { const h = H.inn(); h.c.chat[0].extra.worldscrawl_location = { pc: TAVERN }; return h; };
const add = item => ({ action: 'outfit', op: 'add', item });
const block = h => Object.values(h.blocks).join('\n');
const herEntry = h => block(h).split('\n').find(l => /^(Hesk|The landlady|A [^:]*figure|A [^:]*pilgrim|[A-Za-z ,]+): .*Pronouns: she/.test(l)) ?? '';
const nameStamp = (h, i) => { (h.c.chat[i].extra.worldscrawl_npc ??= []).push({ swipe: 0, type: 'npc_name', v: 2, id: 'hesk', who: 'pc', source: 'bracket' }); };
async function veil(h) {
    const i = reply(h.c, 'Hesk veils herself, robe and blindfold.');
    await H.kept(h.c, i, add('black full veil robe'));
    await H.kept(h.c, i, add('blindfold'));
    return i;
}
async function narrate(h, said = 'I watch the room.') { user(h.c, said); await H.scene.applyFacts(); return block(h); }

test('a concealed stranger: the entry stays under the figure label, plus the secret line with the alias (never the real name) and the order not to reveal', async () => {
    const h = inn();
    await veil(h);
    const text = await narrate(h);
    const e = herEntry(h);
    assert.match(e, /^A [a-z ]*shrouded figure: /i);
    assert.match(e, /Pronouns: she\..*Looks: a bulky shrouded figure.*Wearing: black full veil robe/, 'the full entry is kept');
    assert.match(e, /Secret identity: A [a-z ]*shrouded figure is really the landlady\. You cannot tell who this is\. Do not reveal or hint at it, and keep calling them a [a-z ]*shrouded figure\./i);
    assert.doesNotMatch(e, /secret identity[^]*Hesk[^]*Do not reveal/i, 'the alias, not the real name');
    // the existing gate line is the only place the real name rides, and it is unchanged
    assert.equal((text.match(/Hesk/g) ?? []).length, 1);
    assert.match(text, /If a [a-z ]*shrouded figure is introduced or called by name in spoken dialogue, their name is Hesk\./);
});

test('a concealed person the player knows (and did not see conceal): the secret line carries the real name, and only that line does', async () => {
    const h = inn();
    const i = await veil(h);
    // she was veiled before the player learned her name, so the figure is not "in view"
    nameStamp(h, i);
    h.c.chat[i].extra.worldscrawl_npc = [...h.c.chat[i].extra.worldscrawl_npc];
    // the veil was put on out of the player's sight: the concealment is not a witnessed one (the stamp is dropped from the scene walk)
    for (const s of h.c.chat[i].extra.worldscrawl_npc) if (s.committed) s.source = 'map';
    const text = await narrate(h);
    const e = herEntry(h);
    assert.match(e, /^A [a-z ]*shrouded figure: /i);
    assert.match(e, /Secret identity: A [a-z ]*shrouded figure is really Hesk\. You cannot tell who this is\./i);
    const lines = text.split('\n').map(l => l.replace(/Secret identity: [^.]*\./g, ''));
    assert.doesNotMatch(lines.join('\n'), /Hesk/, 'the real name appears in the secret lines only');
    assert.ok(/really Hesk/.test(text));
    assert.doesNotMatch(text, /introduced or called by name/, 'no name gate for someone whose name is known');
});

test('a person the player knows who concealed in view keeps "Name, word" and gets no secret line', async () => {
    const h = inn();
    const i0 = h.c.chat.length - 1;
    nameStamp(h, i0);
    await veil(h);
    const text = await narrate(h);
    assert.match(text, /Hesk, shrouded: /);
    assert.doesNotMatch(text, /Secret identity/);
});

test('an explicit disguise: the entry is under the disguise label and the secret line names her (alias while the name is unknown)', async () => {
    const was = H.HESK.appearance.disguise;
    H.HESK.appearance.disguise = 'a pilgrim in grey';
    try {
        const h = inn();
        const text = await narrate(h);
        const e = text.split('\n').find(l => /^A pilgrim in grey: /i.test(l)) ?? '';
        assert.ok(e, text);
        assert.match(e, /Secret identity: A pilgrim in grey is really the landlady\. You cannot tell who this is\./i);
        assert.doesNotMatch(e.replace(/their name is Hesk/, ''), /Hesk/);
    } finally { if (was === undefined) delete H.HESK.appearance.disguise; else H.HESK.appearance.disguise = was; }
});

test('the secret line names the role after the name when the person has one, and the order to keep the label', async () => {
    const h = inn();
    await veil(h);
    const hesk = { ...H.scene.peopleNow().find(p => p.id === 'hesk'), role: 'landlady of the Drowned Rat' };
    assert.match(NPC.secretIdentityLine(hesk, 'Joe'), /^Secret identity: a bulky shrouded figure is really the landlady, landlady of the Drowned Rat\. Joe cannot tell who this is\. Do not reveal or hint at it, and keep calling them a bulky shrouded figure\.$/);
    assert.equal(NPC.secretIdentityLine({ ...hesk, appearance: {}, worn: [] }, 'Joe'), '', 'not concealed: no line');
    assert.equal(NPC.secretIdentityLine(null), '');
});

test('an unconcealed stranger and an unconcealed known person get no secret line; unknownAs aliasing is as before', async () => {
    const h = inn();
    let text = await narrate(h);
    assert.doesNotMatch(text, /Secret identity/);
    assert.match(text, /^The landlady: /m);
    nameStamp(h, h.c.chat.length - 2);
    text = await narrate(h, 'I look around.');
    assert.doesNotMatch(text, /Secret identity/);
    assert.match(text, /^Hesk: /m);
});

test('when the concealed person is the focus, the secret line appears exactly once (in their people-here entry, not in the focus slice)', async () => {
    for (const known of [false, true]) {
        const h = inn();
        const i = await veil(h);
        if (known) { nameStamp(h, i); for (const st of h.c.chat[i].extra.worldscrawl_npc) if (st.committed) st.source = 'map'; }
        const text = await narrate(h, 'I talk to the figure about her past.');
        assert.ok(text.indexOf('More about') > 0, 'the focus slice was fed: ' + text);
        assert.equal((text.match(/Secret identity:/g) ?? []).length, 1, (known ? 'known' : 'stranger') + ': ' + text);
        const entry = text.split('\n').find(l => /^A [a-z ]*shrouded figure: /i.test(l)) ?? '';
        assert.match(entry, new RegExp('Secret identity: a bulky shrouded figure is really ' + (known ? 'Hesk' : 'the landlady'), 'i'));
        assert.doesNotMatch(text.slice(text.indexOf('More about')), /Secret identity/);
        assert.match(text.slice(text.indexOf('More about')), /More about [a-z ,]*figure:\nHas not met You before\.|More about [a-z ,]*figure:\nKnows You by name\./i, 'the focus slice keeps its header and relation line: ' + text.slice(text.indexOf('More about')));
    }
});

test('the leak check: the known name is allowed in the secret line only; the same name anywhere else is still caught', async () => {
    const h = inn();
    const i = await veil(h);
    nameStamp(h, i);
    for (const s of h.c.chat[i].extra.worldscrawl_npc) if (s.committed) s.source = 'map';
    await narrate(h);
    const people = H.scene.peopleNow();
    const hesk = people.find(p => p.id === 'hesk');
    assert.ok(N.secretIdentity(hesk), 'concealed');
    const secret = NPC.secretIdentityLine(hesk, 'the player');
    assert.match(secret, /really Hesk/);
    // the portal still masks the name everywhere else, and the check still catches it outside the line
    assert.doesNotMatch(N.maskText('Hesk waits.', people), /Hesk/);
    assert.deepEqual(N.nameLeaks('Hesk waits.', people).map(l => l.id), ['hesk']);
    assert.deepEqual(N.nameLeaks(secret.split(secret).join(''), people), []);
    assert.deepEqual(N.nameLeaks(secret, people).map(l => l.id), ['hesk'], 'unless the check strips the line (applyFacts does, as for the name gate)');
});

test('the narrator block still passes the leak check: a leak of the name outside the secret line is noted, the secret line is not', async () => {
    const h = inn();
    const i = await veil(h);
    nameStamp(h, i);
    for (const s of h.c.chat[i].extra.worldscrawl_npc) if (s.committed) s.source = 'map';
    const warns = [];
    const was = console.warn; console.warn = (...a) => { warns.push(a.join(' ')); };
    try { await narrate(h); } finally { console.warn = was; }
    assert.deepEqual(warns.filter(w => /name leak/.test(w)), [], 'the secret line is exempt');
    // a leak outside it: the old farmer-style lore text naming her in the same block
    h.c.chat[0].mes = 'Hesk is behind the bar.';
    const people = H.scene.peopleNow();
    assert.ok(N.nameLeaks('A line. Hesk is here.', people).length === 1);
});

test('relations of a concealed present person keep feeding (no skip): the line names them by the figure label the narrator was told to use', async () => {
    const h = inn();
    await veil(h);
    const hesk = H.scene.peopleNow().find(p => p.id === 'hesk');
    const rels = NPC.relationsOf({ relations: { hesk: { bond: 'her landlady' } } });
    assert.deepEqual(Object.keys(rels), ['hesk']);
    const t = NPC.npcTiers([{ id: 'tom', name: 'Tom', relations: { hesk: { attitude: 'unfriendly', reason: 'a debt' } } }, hesk], { id: 'tom', depth: 'focused' }, { said: '', chat: h.c.chat, index: h.c.chat.length - 1 });
    assert.deepEqual(t.tom.relations.present, ['hesk']);
    const sl = NPC.npcSlices([{ id: 'tom', name: 'Tom', relations: { hesk: { attitude: 'unfriendly', reason: 'a debt' }, player: { knows: { state: 'named' } } } }, hesk], { id: 'tom', depth: 'focused' }, { tiers: t, people: [hesk] }).npcs_present;
    assert.match(sl, /Relationships: A [a-z ]*shrouded figure: unfriendly \(a debt\)/i);
});

test("the inspector's What the narrator was told lists the secret identity for the concealed person", async () => {
    const h = inn();
    const i = await veil(h);
    reply(h.c, 'She pours.');
    const c = h.c;
    const env = { exists: a => !!a, relocate: {}, names: a => a, clock: k => H.scene.npcClock(c.chat, k), playerAt: k => positionOf(c.chat, Math.min(k, c.chat.length - 1), 'pc')?.address ?? '' };
    user(c, 'I watch.'); reply(c, 'She nods.');
    const v = NPC.narratorView(c.chat, c.chat.length - 1, [H.rec()], env);
    const her = v.listed.find(x => x.id === 'hesk');
    assert.match(her.secretIdentity.as, /shrouded figure/);
    assert.equal(her.secretIdentity.who, 'the landlady');
    assert.match(v.npcs_present, /Secret identity: .* is really the landlady/);
    assert.ok(i > 0);
});

test('secretIdentity: who is the real name when it is known or when there is no alias to use; the alias only for an unknown name that has one', async () => {
    const h = inn();
    await veil(h);
    const hesk = H.scene.peopleNow().find(p => p.id === 'hesk');
    assert.deepEqual(N.secretIdentity(hesk), { as: 'a bulky shrouded figure', who: 'the landlady', real: false });
    assert.equal(N.secretIdentity({ ...hesk, known: { known: true } }), null, 'known and veiled in the player\'s view: not secret');
    assert.deepEqual(N.secretIdentity({ ...hesk, known: { known: false }, unknownAs: '' }), { as: 'a bulky shrouded figure', who: 'Hesk', real: true }, 'no alias to use');
    assert.equal(N.secretIdentity(null), null);
});

test('secretIdentity: a known person whose covering the player did not see go on is secret, under their real name', async () => {
    const h = inn();
    const i = await veil(h);
    nameStamp(h, i);
    for (const s of h.c.chat[i].extra.worldscrawl_npc) if (s.committed) s.source = 'map';
    const hesk = H.scene.peopleNow().find(p => p.id === 'hesk');
    assert.deepEqual(N.secretIdentity({ ...hesk, known: { known: true } }), { as: 'a bulky shrouded figure', who: 'Hesk', real: true });
});
