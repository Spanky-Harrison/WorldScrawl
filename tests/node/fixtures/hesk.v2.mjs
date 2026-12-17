// The shared v2 cast fixtures (M1): Hesk's real v2 cast file, and builders for the small inline people tests write.
// Every test that needs a cast person goes through here, so a schema change is one edit.
//   hesk(over)            Hesk's v2 file (worlds/riverton/cast/hesk.json), deep-merged with `over` (arrays replace; null deletes).
//   person(flat)          a v2 cast file from flat fields: {id, name, gist, role, pronouns, kind, unknownAs, aliases, looks,
//                         notes (or body), outfit (the outfit note), manner, speech, says, wants, features, marks, worn, carried,
//                         facts, core (texts marked core), historical, attitude ('friendly' or {value, reason}), relations,
//                         secrets, schedule, unconfirmed, raw (extra top-level keys, written as given)}.
//   createStamp(id, flat) an npc_create stamp as Remember writes it: {type, id, record (v2, no schedule), v: 2}.
//   v2(stamp)             a person stamp as the extension writes it now (`v: 2`).
//   HESK_DRESSED          Hesk's file with appearance.notes and outfit.note filled (her shipped file has neither): the
//                         body/outfit texts the interim (D2, until M2) light-edit pipeline rewrites need a base.
//   worldsWith(cast)      a temp copy of worlds/ with riverton cast files replaced or added ({file name: record}).
import fs from 'node:fs';
import path from 'node:path';
import { REPO, tmpPath, copytree } from '../helpers.mjs';

export const HESK_FILE = JSON.parse(fs.readFileSync(new URL('../../../worlds/riverton/cast/hesk.json', import.meta.url), 'utf8'));
const clone = v => JSON.parse(JSON.stringify(v));
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
function merge(base, over) {
    const out = clone(base);
    for (const [k, v] of Object.entries(over ?? {})) {
        if (v === null || v === undefined) delete out[k];
        else if (isObj(v) && isObj(out[k])) out[k] = merge(out[k], v);
        else out[k] = clone(v);
    }
    return out;
}
export const hesk = (over = {}) => merge(HESK_FILE, over);

export function person(flat = {}) {
    const f = flat ?? {};
    const out = { schema: 2, id: f.id, name: f.name ?? f.id };
    if (f.aliases?.length) out.aliases = [...f.aliases];
    for (const k of ['unknownAs', 'pronouns', 'kind']) if (f[k]) out[k] = f[k];
    out.identity = { ...(f.role ? { role: f.role } : {}), gist: f.gist ?? `${f.name ?? f.id}, a local.` };
    const app = { ...(f.looks ? { gist: f.looks } : {}), ...(f.appearance ?? {}) };
    if (f.features) app.features = clone(f.features);
    if (f.marks) app.marks = clone(f.marks);
    if (f.notes ?? f.body) app.notes = f.notes ?? f.body;
    if (Object.keys(app).length) out.appearance = app;
    const outfit = { ...(f.worn ? { worn: clone(f.worn) } : {}), ...(f.carried ? { carried: clone(f.carried) } : {}), ...(f.outfit ? { note: f.outfit } : {}) };
    if (Object.keys(outfit).length) out.outfit = outfit;
    const per = Object.fromEntries(['manner', 'speech', 'says', 'wants'].filter(k => f[k]).map(k => [k, f[k]]));
    if (Object.keys(per).length) out.personality = per;
    const rel = clone(f.relations ?? {});
    if (f.attitude) {
        const a = typeof f.attitude === 'string' ? { value: f.attitude } : f.attitude;
        rel.pc = { ...(rel.pc ?? {}), attitude: a.value, ...(a.reason ? { reason: a.reason } : {}) };
    }
    if (Object.keys(rel).length) out.relations = rel;
    if (f.secrets) out.secrets = f.secrets.map(x => (typeof x === 'string' ? { text: x } : clone(x)));
    const core = new Set(f.core ?? []);
    const facts = [...(f.core ?? []).filter(t => !(f.facts ?? []).includes(t)), ...(f.facts ?? [])];
    if (facts.length) out.facts = facts.map(t => (core.has(t) ? { text: t, core: true } : t));
    if (f.historical?.length) out.historical = [...f.historical];
    if (f.schedule) out.schedule = clone(f.schedule);
    if (f.unconfirmed?.length) out.unconfirmed = [...f.unconfirmed];
    return { ...out, ...clone(f.raw ?? {}) };
}
export function createStamp(id, flat = {}, extra = {}) {
    const { schedule, ...record } = person({ id, ...flat });
    return { type: 'npc_create', id, record, v: 2, knownBy: 'pc', ...extra }; // P1b-2: the writer stamps who made them up (V)
}
export const v2 = s => ({ ...s, v: 2 });

export const HESK_DRESSED = hesk({ appearance: { notes: 'Tall and raw-boned, broad through the shoulders from years of hauling casks.' }, outfit: { note: "Widow's black wool with the sleeves rolled to the elbow, and a stained leather apron." } });
export function worldsWith(cast = {}) {
    const dir = path.join(tmpPath(), 'worlds');
    copytree(path.join(REPO, 'worlds'), dir);
    for (const [file, rec] of Object.entries(cast)) fs.writeFileSync(path.join(dir, 'riverton', 'cast', file), JSON.stringify(rec, null, 2));
    return dir;
}
