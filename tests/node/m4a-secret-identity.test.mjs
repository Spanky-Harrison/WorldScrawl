// LD-7 M4 / P3a (rev 4.2, t639u, N5, Ast R1 #2): a concealed person (full covering or an explicit disguise) whom the
// player's character has not seen through keeps their full entry under the figure label, and one identity line in the
// Who knows what block tells the narrator who they really are (always their real name + role) and who present knows.
// Relations toward an unrecognised disguised person are excluded from T2 present relations and tagged "(doesn't recognise them here)"
// when fed at deep focus or when named. Through the real handlers: H.kept, applyFacts, nameLeaks, narratorView.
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

test('a concealed stranger: the entry stays under the figure label, and Who knows what carries the one identity line with the real name', async () => {
    const h = inn();
    await veil(h);
    const text = await narrate(h);
    const e = herEntry(h);
    assert.match(e, /^A [a-z ]*shrouded figure: /i);
    assert.match(e, /Pronouns: she\..*Looks: a bulky shrouded figure.*Wearing: black full veil robe/, 'the full entry is kept');
    assert.doesNotMatch(e, /is really Hesk/i, 'N5: no duplicate identity line on the entry itself');
    assert.match(text, /Who knows what:\n- A [a-z ]*shrouded figure is really Hesk\. Not recognised by: Your character\./i);
    assert.match(text, /Do not reveal or hint at anything through a character who does not know it/);
    // the gated name line and the identity line are the only places the real name rides
    assert.equal((text.match(/Hesk/g) ?? []).length, 2);
    assert.match(text, /If a [a-z ]*shrouded figure is introduced or called by name in spoken dialogue, their name is Hesk\./);
});

test('a concealed person the player knows (and did not see conceal): the Who knows what identity line carries the real name, and only that line does', async () => {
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
    assert.doesNotMatch(e, /Hesk/, 'no real name on the entry');
    assert.match(text, /- A [a-z ]*shrouded figure is really Hesk\. Not recognised by: Your character\./i);
    const stripped = text.replace(/^- A [a-z ]*shrouded figure is really Hesk\.[^\n]*$/mi, '');
    assert.doesNotMatch(stripped, /Hesk/, 'the real name appears in the Who knows what identity line only');
    assert.doesNotMatch(text, /introduced or called by name/, 'no name gate for someone whose name is known');
});

test('a person the player knows who concealed in view keeps "Name, word" and gets no secret identity line', async () => {
    const h = inn();
    const i0 = h.c.chat.length - 1;
    nameStamp(h, i0);
    await veil(h);
    const text = await narrate(h);
    assert.match(text, /Hesk, shrouded: /);
    assert.doesNotMatch(text, /is really Hesk/);
});

test('an explicit disguise: the entry is under the disguise label and Who knows what carries the identity line with the real name', async () => {
    const was = H.HESK.appearance.disguise;
    H.HESK.appearance.disguise = 'a pilgrim in grey';
    try {
        const h = inn();
        const text = await narrate(h);
        const e = text.split('\n').find(l => /^A pilgrim in grey: /i.test(l)) ?? '';
        assert.ok(e, text);
        assert.doesNotMatch(e.replace(/their name is Hesk/, ''), /Hesk/);
        assert.match(text, /- A pilgrim in grey is really Hesk\. Not recognised by: Your character\./i);
    } finally { if (was === undefined) delete H.HESK.appearance.disguise; else H.HESK.appearance.disguise = was; }
});

test('the identity line names the role after the name when the person has one', async () => {
    const h = inn();
    await veil(h);
    const hesk = { ...H.scene.peopleNow().find(p => p.id === 'hesk'), role: 'landlady of the Drowned Rat' };
    assert.match(NPC.secretIdentityLine(hesk, 'Joe'), /^A bulky shrouded figure is really Hesk, landlady of the Drowned Rat\.$/);
    assert.equal(NPC.secretIdentityLine({ ...hesk, appearance: {}, worn: [] }, 'Joe'), '', 'not concealed: no line');
    assert.equal(NPC.secretIdentityLine(null), '');
});

test('an unconcealed stranger gets an unknownAs identity line; an unconcealed known person gets none', async () => {
    const h = inn();
    let text = await narrate(h);
    assert.match(text, /Who knows what:\n- The landlady is really Hesk\. Name unknown to: Your character\./);
    assert.match(text, /^The landlady: /m);
    nameStamp(h, h.c.chat.length - 2);
    text = await narrate(h, 'I look around.');
    assert.doesNotMatch(text, /is really Hesk/);
    assert.match(text, /^Hesk: /m);
});

test('when the concealed person is the focus, the identity line appears exactly once (in Who knows what, not in entry or focus slice)', async () => {
    for (const known of [false, true]) {
        const h = inn();
        const i = await veil(h);
        if (known) { nameStamp(h, i); for (const st of h.c.chat[i].extra.worldscrawl_npc) if (st.committed) st.source = 'map'; }
        const text = await narrate(h, 'I talk to the figure about her past.');
        assert.ok(text.indexOf('More about') > 0, 'the focus slice was fed: ' + text);
        assert.equal((text.match(/is really Hesk\./g) ?? []).length, 1, (known ? 'known' : 'stranger') + ': ' + text);
        const entry = text.split('\n').find(l => /^A [a-z ]*shrouded figure: /i.test(l)) ?? '';
        assert.doesNotMatch(entry, /is really Hesk/i);
        assert.match(text, /Who knows what:\n- A [a-z ]*shrouded figure is really Hesk\./i);
        assert.match(text.slice(text.indexOf('More about')), /More about [a-z ,]*figure:\nHas not met You before\.|More about [a-z ,]*figure:\nKnows You by name\./i, 'the focus slice keeps its header and relation line: ' + text.slice(text.indexOf('More about')));
    }
});

test('the leak check: the known name is allowed in the identity line only; the same name anywhere else is still caught', async () => {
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

test('the narrator block still passes the leak check: a leak of the name outside the identity line is noted, the identity line is not', async () => {
    const h = inn();
    const i = await veil(h);
    nameStamp(h, i);
    for (const s of h.c.chat[i].extra.worldscrawl_npc) if (s.committed) s.source = 'map';
    const warns = [];
    const was = console.warn; console.warn = (...a) => { warns.push(a.join(' ')); };
    try { await narrate(h); } finally { console.warn = was; }
    assert.deepEqual(warns.filter(w => /name leak/.test(w)), [], 'the identity line is exempt');
    // a leak outside it: the old farmer-style lore text naming her in the same block
    h.c.chat[0].mes = 'Hesk is behind the bar.';
    const people = H.scene.peopleNow();
    assert.ok(N.nameLeaks('A line. Hesk is here.', people).length === 1);
});

test('P3a (§4.5, Ast R1 #2): relations toward an unrecognised concealed person do not count as present (T2), and carry "(doesn\'t recognise them here)" at deep focus', async () => {
    const h = inn();
    await veil(h);
    const hesk = H.scene.peopleNow().find(p => p.id === 'hesk');
    const rels = NPC.relationsOf({ relations: { hesk: { bond: 'her landlady' } } });
    assert.deepEqual(Object.keys(rels), ['hesk']);
    const tom = { id: 'tom', name: 'Tom', relations: { hesk: { attitude: 'unfriendly', reason: 'a debt' } } };
    const t = NPC.npcTiers([tom, hesk], { id: 'tom', depth: 'focused' }, { said: '', chat: h.c.chat, index: h.c.chat.length - 1, people: [tom, hesk] });
    assert.deepEqual(t.tom.relations.present, [], 'Tom does not see through Hesk, so Hesk does not count as present for T2');
    const deep = NPC.npcSlices([tom, hesk], { id: 'tom', depth: 'deep' }, { tiers: t, people: [tom, hesk] }).npc_focus;
    assert.match(deep, /Relationships: a [a-z ]*shrouded figure: unfriendly \(a debt\) \(doesn't recognise them here\)/i);
});

test("the inspector's What the narrator was told lists the secret identity and knowledge block for the concealed person", async () => {
    const h = inn();
    const i = await veil(h);
    reply(h.c, 'She pours.');
    const c = h.c;
    const env = { exists: a => !!a, relocate: {}, names: a => a, clock: k => H.scene.npcClock(c.chat, k), playerAt: k => positionOf(c.chat, Math.min(k, c.chat.length - 1), 'pc')?.address ?? '' };
    user(c, 'I watch.'); reply(c, 'She nods.');
    const v = NPC.narratorView(c.chat, c.chat.length - 1, [H.rec()], env);
    const her = v.listed.find(x => x.id === 'hesk');
    assert.match(her.secretIdentity.as, /shrouded figure/);
    assert.equal(her.secretIdentity.who, 'Hesk');
    assert.match(v.knowledge, /A [a-z ]*shrouded figure is really Hesk\./i);
    assert.ok(i > 0);
});

test('secretIdentity: always returns the real name while concealed/disguised and unseen, and null once known and veiled in view', async () => {
    const h = inn();
    await veil(h);
    const hesk = H.scene.peopleNow().find(p => p.id === 'hesk');
    assert.deepEqual(N.secretIdentity(hesk), { as: 'a bulky shrouded figure', who: 'Hesk', real: true });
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
