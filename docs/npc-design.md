# NPC design (WorldScrawl)

Status: design only, no code. Covers phases 1-4 of NPC support.

## Vision

The engine holds the state, and each reply gets only the context it needs. The narrator never reads huge chat histories or lorebooks. It gets:

1. recent chat for tone and flow,
2. a short scene summary kept by the engine (later, with the story engine),
3. context slices: where we are (the map already does this), who's here, and what about them matters for *this* reply.

**Phase 1 does not prune chat history.** The full history is sent as it is today; phase 1 only *adds* NPC context, and the detail tiers limit how much NPC detail goes in. The recent-window setting (a message count plus a length cap) and real history pruning are deferred to the story engine.

NPCs follow the same pattern the map uses: scenery becomes real when touched, grows as play goes on, and every change is undoable.

## Ground rules (same as the map)

- **Stateless server.** Nothing about an NPC changes on the server during play. Every change (creation, a new fact, a "seen" mark, a coverage change, a memory highlight) is a stamp on the message where it happened, per swipe. The server applies the stamped changes on each request, just like map patches (`PATCH_KEY`) and location stamps. Deleting or swiping a message undoes its changes.
- **Simple JSON for creators.** A quick NPC is one sentence. Everything else is optional with defaults.
- **Pick-one prompts** use text keys with lenient matching, like the existing intent and direction questions in `plugin/prompts/default.json`.
- **UI reuses existing patterns:** the Approve / Adjust / Discard card (as in room discovery) and the Edit / Turn off / Undo bar (as in "Map changed here").
- **Actor placeholders** are our own: `{{party}}`, rendered from the player's group (see *Actors, not a party*), not SillyTavern's `{{user}}`/`{{char}}`.

## Actors, not a party

There is never a single "party" entity. The player and companions are **individual actors**, each a cast id. The player controls one cast character (V, picked with *Play as* on the greeting: the `ws_control` stamp); there is no `player` pseudo-actor (protagonist rework P1b-2). A "party" is just actors grouped together via **following**: whoever is following V is with them.

- **Positions are per actor:** a location stamp is `{castId: address}` (V's entry is where the player is; others are someone else moving). A bare-string stamp is not a stamp (fresh chats only, no migration).
- **Control picks, mid-chat hops (P2b), and Director mode (P4).** No `ws_control` stamp (or `control: null` / picking **Director**) is **Director mode** (no controlled character). Before the first player line, *Play as* under the greeting writes `ws_control` (a cast id or `null` for Director) on the greeting and its swipes. Once a player line exists, the *Play as* bar above the chat input queues a hop (`queueHop` / `cancelPendingHop`) between any cast character, your persona, or Director. Hopping to a character in another room sends "I look around" at once so the new scene is established; hopping to someone in the same room or switching to Director stays pending until the next user message. On that user message, the interceptor stamps `ws_control` (`swipe: null`), holds any previous protagonist where they stood with `npc_stay`, places any new protagonist at their room, and emits a one-time `narration.hop_note` when hopping to a character.
- **Director mode rules (P4, rev 4.2 §3).** The narrator gets `narration.director`, real names throughout (disguised entries headed `Hesk (disguised as a bulky shrouded figure):`), full entries with relations in both directions (no `Attitude toward {{pc}}` or `Knows {{pc}}` lines), and `Who knows what:` (`narration.knowledge_director`) without identity lines or "Your character". User lines are labelled `Director:` in the narrator (`_chat`) and tracker (`npc.tracker_who_none` / `npc.tracker_no_pc`). `npc.who_director` asks "Who is the message about?". No first-meeting `askDisposition` runs, and Remember (`npc.remember_system_director`) leaves starting attitude unknown (N7). Moves (`[move]`, `[travel]`, typed moves) and `[name]` require naming who (`moversInLine`, `parseNameArg`), stamping `LOC_KEY` + `npc_stay` + `move.movers` (`{{party}}` = named movers + followers); the scene and map centre on the place of the last story move (`directorPositionAt` / `scenePositionOf`). Quoted speech from the director still credits everyone present.
- `{{party}}` is rendered from that group (V by name, then whoever is following V).
- "The party" in this doc is shorthand for V and whoever is following them, never a stored object.

## Lifecycle

| Level | What it is | How it gets there |
|---|---|---|
| **Scenery** | Not real. A word in a room description ("a farmer works the field"), like the upstairs doors of the Drowned Rat. No record. | Written by the creator or narrator. |
| **Stub** | Name and one line (or more, see below). A real record. | Hesitant creation, see below. Approve stamps an `npc_create` on that message. |
| **Full** | Detailed description, features, memory, schedule. | Grows through stamps as play adds detail. Creators can also author full NPCs directly. |

### Hesitant creation

- **Passersby stay scenery:** no record, no card. Asking the barmaid for a drink does not create an NPC.
- **Suggestion:** after about **3 replies involving the same person**, the engine suggests a **Approve / Adjust / Discard** card.
- **Explicit:** the player can ask at any time with `[remember]` in a message (e.g. "I'm going to [remember] Maren") or `/ws-npc`.
- **A "no" is remembered for the current scene** (stamped on the message, so it's undoable), and the card isn't offered again for that person until the scene changes.
- **Keeping reads back, not a blank stub.** Keeping pulls the name, appearance and stated facts from **every message since the person first appeared**, like the flag step reading a range of messages. The record starts with what the story already said.
- **No stand-ins.** A saved NPC appears only via their schedule (including a might-be-at roll), by following the player, or when the player finds them where their schedule puts them. They are never reused as a random stranger ("a guard" is never secretly the guard you saved last week).
  - **Future story-engine hook:** a story engine (never the default engine) may *deliberately* place a saved NPC as an anonymous figure ("a guard") and reveal them later, as a twist. By default, saved NPCs are never reused as strangers by accident.
- **One-offs get a passing-through schedule (might be at).** The one-off "seen at" sighting (`seen_at`, the hourly curve and the by-name roll) is gone. A schedule has two kinds of entry: **is at** (certain; every older entry is one, unchanged) and **might be at**, a time block with options and percent odds:

  ```json
  { "might": ["riverton:streets/market_lane", "riverton:general_store/shop", "nowhere(80)"], "activity": "running errands", "from": "10:00", "to": "12:00", "wandering": false }
  ```

  - **Options.** A room; an area (a subregion or region: it picks one of its public rooms, never a private one); a stub place or plain words (off the map); or `nowhere`. A `(N)` is a percent; options without one split what is left of 100; a total under 100 leaves the rest as nowhere; over 100 breaks the entry. An option not on the map yet is kept and its share is away until the room exists in this chat's map.
  - **Rolls.** A normal block rolls once when it starts and holds for the whole block; `wandering: true` moves them every 15 to 60 minutes, each stretch rolling its own place. Every roll is seeded from the person, the entry and the actual start time, so swipes and reloads never change it. There is no by-name roll; see *Finding someone* below for `[find]`.
  - **Chances add up.** Adjacent blocks each roll on their own: three hourly rows at 20%, 50% and 20% give roughly a 70% chance of meeting them at some point in those three hours (1 − 0.8 × 0.5 × 0.8 = 68%). To make someone likely across a span, write one block with the odds you want.
  - **Remember writes one: a daily pattern.** A person kept with Remember gets a schedule from a pattern the engine expands (`expandPattern` in `plugin/shared/npc.mjs`). Engine-made schedules never overlap. "Spots" are the favorites, or with none the area (subregion) of the job room, else of the room they were met in; "30% in all" over several spots is written on each (`a(10), b(10), c(10)`, the rounding remainder to the first), the rest nowhere. **Met-place guard:** when the meeting time falls inside a free-time block (lunch, evening, break or afternoon) and the spots do not already cover the met room (the room itself or an area holding it), the met room joins that block's spots (the total split over all of them), so they can still be found where they were met; this applies to the model's pick, typed edits and Check schedule again alike, and not to passing through. **Area jobs.** A job may be an area (`pick.job_area`, derived on every read): its two work blocks are written as `might: ["<area>(100)"]`, wandering, importance high, instead of is-at entries; a one-room area is not converted. A room and the area holding it that share a name read as the area. An area with no public room is an error for the model's pick and a warning on a typed edit (strict reads), where Anywhere can be set later in the editor. Free-time blocks are "out and about"; the job is `job_activity` or "working" (importance high); home is "at home" (a room on the map, or off the map: `where: "home"` plus `near` for a named off-map home).

    | Pattern | Is at | Might be at |
    |---|---|---|
    | **Day shift** | job 08:00–12:00, 13:00–17:00; home 17:00–18:30, 20:00–08:00 | lunch 12:00–13:00, spots 30%, normal; evening 18:30–20:00, spots 40%, wandering |
    | **Night shift** | job 18:00–22:00, 23:00–03:00; home 03:00–14:30, 16:00–18:00 | break 22:00–23:00, spots 30%, normal; afternoon 14:30–16:00, spots 40%, wandering |
    | **Passing through** (also unsure, and the fallback) | home 20:00–07:00 clipped around the block; open "about their own business" | the met room 50%, one normal block from an hour before the met hour (rounded down) to an hour after |

    **The pattern question.** When the Remember card's answer arrives, one JSON question (`npc.schedule_pick_system` / `npc.schedule_pick`, locked, group `npc`; masked by the name portal) gets the shown name, the card's role, identity gist and Looks, the met room and time (also said again before the reply line: they were met here then), the Remember read-back excerpt, and up to 40 rooms of this chat's live map, nearest first (`KEY: name (area) [private]`), the areas holding them, and the stub places off the map. It answers `{pattern, job, job_activity, home, favorites}`: a job is a listed room, area or stub KEY, a home a listed room or stub KEY, either may be `offmap: short text` (at most 80 characters) or null; favorites are up to 3 public room or area KEYs. An area is listed only when it has a public room among the listed rooms. The game checks it (`readSchedulePick`): an unknown job, or an area job with no public room, is an error, asked once more with the error (`npc.schedule_pick_retry`), then passing through; an unknown home or an area as home becomes null (off the map) with a warning; unknown or private favorites and any past three are dropped; a shift with no job is passing through; unsure is passing through. It runs once per card, cached on the card per swipe, shown on the card while it runs; every outcome is noted in the call log as kind `schedule`. Approve waits for a question in flight and never asks a second time; Approve with none asked yet asks it then. **Check schedule again** asks only this question again. **Edit** adds Pattern / Job / Home / Favorites boxes; Approve edited reads them strictly against the whole live map (a name two places share, an area as a home, an unknown or private favorite, or a shift with no job is an error shown on the card) and expands with no model call. The pick is a generation input only: the kept `npc_schedule` stamp keeps the full entries and the met room and minute, never the pick (a passing-through pick never has a job). Its summary line is computed from the entries. The kept note has Undo and no Edit; the kept schedule changes only through the Cast pane's schedule grid (In this chat). A `stay` stamp holds them in the scene where they were met. A creator can rewrite the schedule in the Cast editor (Is at / Might be at per row) or via Export to cast.
  - **Private rooms.** `"private": true` on a room (or inherited from its subregion, region or world) keeps area picks out of it; a schedule that names the room still uses it. An area with no public room is away, with an inspector note. A block with `"anywhere": true` (next to `wandering`; set only in the editors, never by the pattern question) lets its area options include private rooms too: the roll, `[find]` and Who's here all read the same resolver, so `[find]` from a private room of the area works for that block. Editing the flag re-rolls the block; blocks without it keep their seeds. A block with `anywhere` and no area option loads with a note.
  - **No vanishing mid-scene.** Someone in the current scene stays until the block ends; see *Leaving a scene*.
  - **Finding someone (`[find] Name`, `/ws-find Name`).** No roll. Already in the player's room (the place Who's here and the cast panel show): nothing changes, and the player gets a "right here" notice. If the current might block put them somewhere on the map (a wandering block: this stretch) and the player's room is one of the block's options, resolved by the same code as the roll (a room named outright, private or not; a public room of a named area; this chat's live map), a whole-block appearance stamp (`npc_appear` with `whole: true`) moves them to the player's room until the block ends, through every wandering stretch, and the narrator gets `narration.npc_found` ("X has just come in."). Nowhere or off the map this block, a room that is not one of the options, an is-at entry anywhere else (an off-map one too), following someone else, told to stay elsewhere, or no schedule: they can't be found, with the reason on the message; the narrator gets `narration.npc_not_found` right after the player's message ("X looks for Y but does not find them. Y is not here and does not appear in this reply in any form…") and, when the player knows the name, `narration.npc_identity` ("Hesk is the landlady of the Drowned Rat."), no reason. Right here is a command (no reply, the message hidden); a name that matches nobody saved is a failed command. Another `[find]` later in the same block from another valid room moves them again.

### Following

A simple **`following`** tag in phase 1: an NPC told to come along (stamp) is present wherever the actor they follow is (usually the player), overriding their schedule, until told to stay or wait. A **stay** stamp holds them at the place they are in when told, and does not send them back to the schedule. The hold lasts until the next schedule entry starts (a might-be-at block counts as an entry), or until the player leaves and comes back to them, or until they are asked to follow again. Only then do they return to the schedule. The leaving-a-scene rule still applies, so when the hold ends while the player is with them they do not vanish; the narrator gets the overdue note instead.

**Invented details.** The model will make up small facts (a scar, a sister's name, a favorite drink). With the long history gone, these must be saved or they get contradicted later. After each reply, the same flag step the map uses (`ws_flag`) lets the narrator report new facts about present NPCs; the engine stamps them as `npc_fact` on the reply. A "Character changed here" bar (Edit / Turn off / Undo) shows them, like "Map changed here".

## Detail tiers in prompts

| Tier | Sent when | Contents |
|---|---|---|
| **Present** | NPC is in the scene but not the focus | Name, 1-2 sentence description, current activity (from schedule) |
| **Focused** | Player `[look]`s at or talks to them | Full visible appearance, manner, voice, disposition, relevant memory highlights |
| **Deep** | The conversation goes there (history, secrets, relationships, what they think of the player) | Deep fields, only the relevant ones |

The engine decides tiers **before generation**, as part of the per-message intent call we already make: one extra pick-one question ("who is the player addressing / looking at?", keys are NPC names, lenient matching, plus `nobody`) and a depth question (`present` / `focused` / `deep`). Start with simple rules: who the player named, touched or addressed.

**Backup:** the narrator gets a rare `need_detail` tool (npc id + what it needs). Each call is another round trip, so prompts tell it to use it only when it would otherwise invent something important.

## Context slicing (phase 1)

Slicing is the core of the vision, so it ships in phase 1 even while NPCs are only stubs. Phases 2-3 add layers to the same mechanism instead of rewiring it.

Per reply the engine works out:
- **Who's present:** NPCs whose current schedule entry resolves to the scene's place (plus any NPC tagged `following`). Only kept NPCs count; unsaved people are just part of the recent chat.
- **Who's in focus:** from the intent call.
- **Which memory notes go in:** only for focused NPCs, or present ones the reply concerns.

**Scene focus** reuses the existing idea: focus follows the player by default (the player's position), and can move to an NPC-only scene ("meanwhile, at the mill"), where the slice is built for that place instead.

The prompt gets the slices through new placeholders in `default.json` (e.g. `{{npcs_present}}`, `{{npc_focus}}`), documented the same way as the existing ones.

## Memory

- **Disposition** (replaces the old `met` flag; phase 1), see below.
- **Highlights:** short notes like "met the player at the inn; owes them a favor". Added by the flag step as `npc_memory` stamps, kept tight (a cap per NPC, oldest/least important summarized away later).
- Fed only when the NPC is focused, or when the reply clearly concerns them.

## Relations: one record per person (M4b)

Everything a person feels about and knows of someone else is one record, `relations.<who>` = `{attitude, reason, bond, knows}`, where `<who>` is `player`, a cast id, or a plain name. The cast file's `relations` rows are its start (attitude, reason, bond); play stamps fold over them. There is no separate disposition, rel or "from the cast" record any more (fresh chats only).

- **attitude** uses the classic D&D attitudes: `hostile`, `unfriendly`, `indifferent`, `friendly`, `helpful`; no attitude reads as `unknown`. Changes are `npc_disposition` stamps (name kept) with a short reason, at most one step per reply (e.g. indifferent to friendly) unless something dramatic happens (an attack, a rescue); the tracker marks one with `"dramatic": true`, and a change the ladder cuts short says so on its card and is not reported as missed. The ladder starts from the file's attitude.
- **First meeting:** with no attitude toward the player (none in the file, none stamped), a pick-one call (text keys, lenient matching, one retry) assigns one, leaning heavily toward `indifferent`, which is also the fallback. A starting attitude toward the player in the cast file means no first-meeting call. The first meeting with anyone sets an empty attitude to `indifferent` ("just met"); that default is never fed as a relation.
- **bond** is the relationship in words ("late husband", "owes him money"). A chat bond is an `npc_bond` stamp `{who, text}` (`who` is a cast id; the stamp writer fills in V when it is left out; at most 240 characters, like the file's); bonds are no longer `npc_fact` paths.
- **knows** is directional (P2a): `A.relations[B].knows` is how well **A** knows B, `{state, at, by}` with state `unmet`, `met` or `named`. Automatic changes only move it forward; the player's `npc_rel {id: A, who: B, state}` edit is the only way back. `npc_name {id: B, who: A}` sets A's knowledge of B to `named`. A meeting (memory, disposition, follow, an npc flag) marks both directions `met`. A remember stamp (`npc_create {id, knownBy}`) gives the rememberer `named` toward the new person, and the new person has `met` the rememberer. Knowledge an uncarded id (a viewer with no cast record) has of a person is kept on that person's `knownBy[id]`. The name portal (`knows(n, viewer, people)`) reads the viewer's row, defaulting to the character you play (V).
- **In the prompt:** the attitude toward the player and its reason go in whenever the NPC is present (every tier); relations to others follow the M4 tiers below.
- **Export (P2a):** a cast file keeps an authored starting `knows` (a plain string `unmet`, `met` or `named` on the row); play-time `knows` objects are never exported. Without "Include this playthrough" the attitudes are the file's starting rows (kept beside the record as `castRelations`); with it, the play attitudes. Bonds stamped in the chat are written either way.
- **Starting knowledge (P2a).** A cast-file relation row may carry an optional starting `knows` (`unmet`, `met` or `named`). For each direction separately, A's starting knowledge of B is, highest first: (1) a play-time stamp or chat edit on that direction; (2) an explicit starting `knows` on A's own row `A.relations[B]`; (3) an explicit starting `knows` on the reverse row `B.relations[A]`; (4) `named`, if either row exists in the cast files (an authored relation means they know each other); (5) otherwise `unmet`. So an explicit `knows` on either row beats the implied `named`, and A's own row beats the reverse row. If both rows give explicit values and they differ, the Cast pane warns on the relation rows; the row of the character whose knowledge it is wins. `seedStartingKnowledge` (npc.mjs) applies this before any stamp folds.
- **Later:** persuasion checks hook into the attitude once stats exist (future work).

```json
"relations": { "tamsin": { "attitude": "friendly", "reason": "Tamsin paid off her tab." }, "old-tom": { "attitude": "unfriendly", "bond": "owes him money" } }
```

### Cast relation rows and the narrator preview (M4d)

- **Rows.** The Cast editor's Relations section edits the one record. For the player: the attitude and reason, the bond, and (in a chat edit only) *Knows you*. For others: rows of `who, attitude, reason, bond`; the *who* box offers the cast ids (a datalist) and takes a plain name too. A row whose *who* is a cast person's own name or alias (not their id) is warned, not blocked: a plain name is fed as written, so it could tell the narrator a name the player has not learned; a cast id is named through the portal. A row about the person themselves, by id, name or alias, is warned too (the self sentence, not the "use their id" one); so is a row for the character the player controls (V's row is the fields above, P1b-2). In a cast-file form the rows are the start (and Update with "Include this playthrough" writes the play attitudes, as before); *Knows you* is runtime only and is never in a file.
- **In this chat** the others' rows show the chat as it stands (the play attitude and bond; a first meeting's "indifferent, just met" is not a row). Changing an attitude stamps one dramatic `npc_disposition {who, value, reason}` (it lands as chosen, not one ladder step); a bond stamps `npc_bond` as before; *Knows you* stamps `npc_rel` (a player edit: it may go back). Setting an attitude toward someone marks them as having met (the section hint says so). Clearing an attitude or a bond, or dropping a row that has one, cannot be stamped and is reported ("set the attitude toward X back to unknown", "clear the bond with X").
- **Narrator preview.** A person's Narrator preview tab asks the open chat (`npc_preview` over the map channel, answered by scene.mjs `npcPreview`) for `tierPreview`: the same `npcSlices` the feed runs, on a copy, for four views: present (background), engaged, in focus and deep focus. The people a person has relations with in the cast count as present, so Engaged and In focus show those relations; a plain-name relation, and one named by the player's words, show as they do in play (deep focus lists every one). The tab also shows the name the narrator is given, the secret identity (`{as, who}`) and the secret-identity line, and can show the person as if the player did or did not know their name. Each view shows a rough token count (characters ÷ 4) **for information only**. The preview reads; it stamps nothing, and it caps, trims or reorders nothing that is fed. Their activity is the first schedule entry (an illustration). A disposition stamp's summary (the Cast pane's Changes list and the chat card) says who the attitude is toward: "Hesk: toward Tamsin: wary (debt)" or "Mara: toward Hesk: wary (debt)", by display name (every disposition stamp carries a cast id `who`; the Cast pane's own editor says "you" for V).
- **On hold (Knarfy Dec 14).** The scene budget (proposal `5.2) and the slimmer background tracker (`5.3) are not built: no chat history or context is restricted until a full story manager exists.

## Body and features (phase 2)

A defined body object with a small fixed list of areas: `head`, `face`, `neck`, `chest`, `back`, `arms`, `hands`, `waist`, `legs`, `feet`. A feature with no area defaults to `body` (always visible / general).

Each **feature** has:
- `short`: "a rose tattoo on his chest reading CAPTAIN"
- `long` (optional): the elaborate version, only sent when the player looks at it or asks for full detail
- `area`
- a **seen** mark (stamp) once the player has seen it

**Coverage** in v1 is a simple list of covered areas (a shirt covers `chest`, `back`, `arms`). Coverage changes (shirt off, torn sleeve, new outfit) are `npc_coverage` stamps, so the next reply doesn't snap back to the default outfit.

**Assembled description:** the engine builds the description from uncovered features (short text, long text when focused on that feature). Covered but seen features are sent as "a tattoo under his shirt (seen before)" so the narrator doesn't treat it as new. Covered and unseen features are not sent.

## Wardrobe (phase 3)

An extendable library of garments, each with materials, colors, coverage (areas) and tags for style, theme and type (`office`, `stylish`, `farmwork`, ...). Armor and exposure protection come later.

- When an NPC is looked over in detail, the model picks an outfit **by tags**, and the engine assembles it from the library (stamped).
- Tags inform reactions and descriptions: an outfit is "stylish and office-appropriate" because its pieces carry those tags.
- Phase 3 replaces the plain coverage list with the outfit's garments; features are written the same way.

## Storage

The cast belongs to a world but is separable:

```
worlds/riverton/
  ...location data...
  cast/
    marta-ferris.json
    old-tom.json
```

One file per NPC. Copy the `cast/` folder out as a set, or any single file. Base records are clean templates; everything that changes in play is stamps.

**Export to cast:** an NPC who grew during play (the farmer who got a name, a tattoo and a history) exists only as stamps in that chat. "Export to cast" writes his current state (base record + all active stamps) into a clean record file in the world's `cast/`. This is the same idea as the existing "save chat as a new world" render, scoped to one NPC.

If that person **already came from a cast file with the same id**, the button is **Update &lt;name&gt;**. It shows a diff of the played record against the file, and on confirm writes that file in place. A person **created in play** never overwrites a file. A genuine clash with a different NPC (the id is already taken) writes `id-2`, `id-3`, and so on, and the old file stays.

## Schedule stub (phase 1)

A schedule is a list of entries: `{ place, activity, from?, to? }`. A stationary NPC has one entry with no times. This is where "where they show up and what they're doing" lives from day one, even before anyone moves.

**Place lookups go through the same redirects player positions use.** Map patches can merge, rename or move rooms; the engine already resolves stamped player locations through those redirects (`relocateMap`, `resolvePosition`). Schedule entries resolve the same way, so an NPC whose tavern got merged into the next room still shows up there.

**Failures, in order:**
1. Id resolves (directly or via redirect): use it.
2. Id points at an **expired** place (removed by a patch, e.g. the mill burned down): fall back to the NPC's **next valid entry**.
3. Id is **truly missing** (never existed in this world, e.g. a cast imported from another world): the entry is marked **broken**, never a crash. Broken entries show in the editor; an NPC with no valid entry is off-map until fixed.

### Leaving a scene

This applies to every schedule entry, is at and might be at.

- **The engine never removes an NPC who is in the current scene.** When their schedule (or the end of a might-be-at block) says they're due elsewhere, the narrator gets a one-line note instead, e.g. `Hesk is due at the forge (work)`.
- **The note escalates** the more overdue she is: `Hesk is due at the forge (work)` becomes `Hesk is an hour late for work`, so a narrator can't keep her lingering forever. Persuasion or a `staying` stamp has to keep up with it (staying more than a little while past her time takes fresh persuasion).
- **Importance.** Schedule entries take an optional `importance` field: `low` / `normal` / `high` (text keys, lenient matching). If it's left out, the model judges from the activity: "go to work" is insistent, "chill at home" is easygoing.
- **The narrator decides** whether the NPC lingers, mentions needing to go, or excuses herself. Leaving is a stamp (`npc_leave`) on that reply, so deleting or swiping it brings her back.
- **Staying.** The player can convince (or later force) her to stay: a `staying` stamp (staying with the player's group) overrides the schedule until she leaves or the scene ends. Once stats exist, persuading or forcing her can become a real check (see future work).

```json
{ "place": "riverton/forge", "activity": "work", "from": "08:00", "to": "17:00", "importance": "high" }
```

### Placeless entries, stub regions, and finding someone

A schedule entry may omit `place`. It then needs `activity`, and may have:

- `where`: a short label, such as "her own room" or "at home" (the Cast editor calls it **Off-map place name**).
- `near`: (the editor's **Near area**) where that is, in this order: a real map address (`riverton:drowned_rat`, a room, or a region id); an id from the world's stub list; or plain text ("a fishing camp up the river"), passed to the narrator as written.
- `from`, `to`, and `importance`, as on a placed entry.

While that entry is in force the person is off the map: never present in any scene. The narrator gets an absent line built from it, for example `Hesk: asleep, elsewhere (her own room, in The Drowned Rat)`. A single word in `near` that matches neither a map address nor a stub id is a load warning (probably a typo). Multi-word text is not a warning; the inspector only notes that it is not in the list.

**Stub regions** are places that exist in the fiction but not on the map. `worlds/<world>/elsewhere.json`:

```json
{ "wickerton": { "name": "Wickerton", "about": "a farming town three hours' ride north of Riverton", "lore": "optional" } }
```

The narrator gets `about` when it is relevant (an absent line, a rejected find). Optional `lore` is served exactly like place lore: only when the player writes `[lore] Wickerton` (or a `[ws_flag: lore | Wickerton]` tag is pasted into a reply); the narrator is not told to write tags. If a real region with the same id is later built, references resolve onto the map and nothing is rewritten. Travel time between a stub and the map is out of scope (the future off-screen-life phase).

**Found by the story.** The after-reply tracker's found proposal (and a `[ws_flag: found | Name]` tag) put that person in the current room for their current placeless entry. The player's `[find]` does not: for it, off the map counts as nowhere (see *Finding someone* above). It is accepted only when `near` is a map address and the current room is within it. A stub or plain-text `near` is rejected, with the reason shown on the message. The stamp is keyed to the entry's `where` label, not to one entry: every entry of that person with the same `where` then resolves to that room in this chat. The message shows a notice with Edit and Undo, the same shape as a discovered room. In the Cast editor, **Make this permanent** writes that room into the base schedule as a normal placed entry. Deleting the message undoes the find.

The narrator is told (in `narration.offmap_found`, added under the people list whenever it names someone as elsewhere: off the map, or away from their scheduled place) that anyone listed as elsewhere is not with the characters and stays out of the scene until they actually come here; when the story brings such a person in, the after-reply tracker proposes the find. This is the models' judgment only; the engine never scans the text for names. A room discovered during play inside the near place counts as within it (addresses under the near subregion).

A later **cast import tool / schedule wizard** helps adapt broken entries to a new world.

### Map changes and schedules (phase 4)

When a map change (patch) touches a place, a small call checks the schedule entries pointing there and picks, per entry: `keep` / `change activity` / `move` (text keys, lenient matching). The results are **schedule stamps that depend on the causing map change**: turning that change off, undoing it, or letting it expire removes them automatically through the dependency check, like other dependent changes. Example: the Drowned Rat burns down, so Hesk's entry changes to "standing in the ruins" instead of "pouring drinks"; undo the fire and Hesk is back behind the bar.

Real movement over time comes in phase 4, using the game clock (`clockAt`) to pick the active entry and the snapshot cache (`snapcache.mjs`) to keep per-reply resolution cheap.

## Waiting until (to-do, likely alongside phase 1)

Waiting until an NPC shows up is the natural partner to might-be-at blocks and schedules.

- **`[wait]` always requires a duration or an end time.** A wait with no time gets a note asking how long (nothing is stamped).
- **Optional end conditions can only end it early,** never extend it:
  - **a specific NPC shows up:** step hour by hour through the deterministic might-be-at/schedule rolls (the same seeded rolls as normal play, so the result matches what would have happened by walking in at that hour);
  - **a weather condition** (seeded, same hour-by-hour loop);
  - **a temporary change ends:** `lasts` expiries are known exactly, so jump straight to them.
- **Interruptions stop it early too,** such as an expiry or an arrival, as the wait already does today.
- The wait stamp records where it actually stopped and why, so deleting the message undoes it.

**Does `[wait] until 5pm` parse today?** Checked against master: the strict parser (`parseWait` in `plugin/ui/calendar.mjs`) only accepts the words dawn/morning/noon/dusk/evening/night/midnight or 24-hour `HH:MM`. `until 17:00` parses; `until 5pm`, `until 5 pm` and `until 5:00pm` are rejected with `time must look like "08:00"`. When the parser fails, `planWait` falls back to one small model call (`modelWait`, the `intent.wait_amount` prompt) that should turn "5pm" into `17:00`. So it works today, but only through an extra model call. Teaching the parser 12-hour times (`5pm`, `5:30 pm`) is a cheap fix to do with this work.

## Phases

0. **Per-actor positions** (prerequisite, its own PR, zero behavior change).
1. **Records and slicing (done):** NPC records (stub/full), placement, hesitant creation (suggested Approve card after ~3 replies, `[remember]` / `/ws-npc`, read-back from first appearance, no stand-ins), `following` tag, invented-detail stamps, disposition (map keyed by person, player only in v1) and memory highlights, context slicing (present/focus/memory), cast files, Export to cast, schedule stub with redirect-aware validation, one-off sightings with deterministic seeded rolls.
1.5. **Cast browser / editor in the map window (done):** search and filters, two-way place selection with people markers, Who's here, What the narrator was told, Not saved yet, and map highlighting. The open person uses the same tabs as a place: Resolved (the effective card, each row sourced, with the live schedule), Raw, State (where and why, plus this chat), Warnings and Changes (stamps, linked to their messages). One Edit button, disabled with no chat, stamps the latest message. Update, Save as new and New person write a cast file from an authoring form seeded with the base plus lasting chat changes, not a temporary transformation. Delete removes the file only. Make this permanent still writes a found room into the base schedule.
2. **Body and features:** body areas, features with short/long text, seen marks, simple coverage and coverage stamps, assembled descriptions.
3. **Wardrobe:** garment library, tags, outfits by tags, tag-informed reactions.
4. **Schedules and life off-screen:** NPCs move between places over game time, map changes re-check affected schedule entries (dependent stamps), NPC-only scenes as a common tool.

## Future work (not designed yet)

- **Hostile NPCs, and any NPC that needs stats once stats exist,** are an exception to hesitant creation. They'll likely need a record right away, even as passersby (a mugger in the street).
- **Persuasion checks against disposition** once stats exist.
- **Persuading or forcing an NPC to stay** becomes a real check once stats exist.
- **Story engine:** recent-window setting (message count plus length cap), history pruning, and the scene summary.

## JSON examples

A one-line NPC (`worlds/riverton/cast/old-tom.json`): only `schema`, `id`, `name` and `identity.gist` are required.

```json
{ "schema": 2, "id": "old-tom", "name": "Old Tom", "identity": { "gist": "a stooped farmer who never stops complaining about the river" }, "schedule": [{ "place": "riverton/south-field", "activity": "hoeing turnips" }] }
```

A full NPC: `worlds/riverton/cast/hesk.json` (see *The card: the v2 cast file* below).

Stamps (on the message where it happened, per swipe, next to location and patch stamps); every person stamp carries `v: 2`:

```json
{ "npc": [
  { "type": "npc_bond", "id": "hesk", "who": "tamsin", "text": "Thinks the player is trouble, but useful.", "v": 2 },
  { "type": "npc_disposition", "id": "hesk", "who": "tamsin", "value": "friendly", "reason": "The player paid off her tab.", "v": 2 },
  { "type": "npc_memory", "id": "hesk", "who": "tamsin", "note": "Gave the player a free room in exchange for a favor.", "v": 2 },
  { "type": "npc_schedule", "id": "hesk", "schedule": [{ "place": "riverton:drowned_rat/common_room", "activity": "pouring drinks", "from": "16:00", "to": "02:00", "importance": "high" }], "v": 2 }
] }
```

## Open questions

1. **Suggestion threshold:** is ~3 replies right, and what counts as "the same person" before they have a name (the engine matching "the barmaid" across replies)?
2. **Scene boundary for a remembered "no":** a location change, a time skip, or something the story engine decides later?
3. **Read-back range:** how far back can "since they first appeared" go in a long chat, and how is the first appearance found (asked of the model, or the earliest message mentioning them)?
4. **Memory cap:** how many highlights per NPC before older ones are summarized, and who summarizes?
5. **Depth decision:** a separate pick-one question, or folded into the existing intent call to save a round trip?
6. **Export conflicts (decided):** a person who already came from a cast file with the same id is **Update &lt;name&gt;**: a diff, then write that file in place on confirm. A person created in play never overwrites. A genuine clash with a different NPC (the id is taken) gets `id-2`, `id-3`, and so on. Play-created ids are name slugs.
7. **Following and stay (answered):** told to stay or wait, they hold the place they are in. They do not go back to the schedule until the next schedule entry starts (a might-be-at block counts), the player leaves and comes back, or they are asked to follow again. The leaving-a-scene rule still applies when the hold ends. They do not drift (that is phase 4).
8. **Expired-place fallback:** if every entry is expired, is the NPC off-map, or placed at the nearest surviving neighbour like the player resolver does?
9. **Sighting area and curve (answered: no sighting):** replaced by might-be-at blocks; an area option picks one public room, the odds are written per block, and there is no by-name roll. Was: what counts as "in that area" (the same room, or the same subregion?) when the chance applies at all? Are the hourly chances (~50/20/5/2%) fixed, or per-NPC/creator settings? And should the by-name roll also apply when the player isn't at the sighting place (e.g. asking around for her elsewhere)?
10. **Sighting place expired (answered: no sighting):** might options resolve like any schedule place (redirects, then the live map); an option not on the map yet is away until it exists. Was: if a one-off's sighting place is merged or removed, follow redirects like schedules, and if it's truly gone, does the NPC become "by name only"?
11. **Phase 4 schedule check:** run the check when the map change is made (one call per change) or lazily the first time an affected NPC would appear?

### Activity log

**Debug > Activity log** (top bar of the map window) opens its own full view, like the tools, so it never shares the side pane with Cast or the Editor (clicking Cast, Editor or Close leaves it). It picks a message (latest by default) and lists what happened there: `ws_flag`s parsed, `[find]` results, stamps written (map, positions, people, wait/clock), cards and their outcome, and every model call's outcome. All of it is read from the message itself, so it survives a reload.

**Model-call notes.** Every model call the extension makes (the narrator reply and each side call: intent, discovery/dig, wait amount, Remember, pick-one prompts, map edits) leaves a small debug note in `msg.extra.worldscrawl_calls`, keyed by swipe: the call kind, `ok` / `failed` / `skipped` with the reason, the number of tries, a short answer, and for the narrator reply the `ws_flag`s and tags it emitted, or "narrator made no tool call". Side calls are noted on the message being handled (usually the latest). It is capped at 12 notes per swipe with text truncated, and is not a stamp: undo, rebuilds and snapshots never read it. Failed narrator generations themselves are not noted (no message is made). It is read-only. New flag types plug in with `registerActivity(extraKey, collect)` in `extension/activity.mjs` and, for custom display, `registerRenderer(kind, fn)` in `plugin/ui/activitylog.mjs`; unknown `worldscrawl_*` keys still show with a generic line.

## The card: the v2 cast file

Every cast file is v2: `"schema": 2` is required, and a file without it (v1, or unversioned) is refused at load and on
save with an error that names the file and the fix (re-create it in the Cast editor, or hand-edit it to v2; see
`worlds/riverton/cast/hesk.json`). There is no converter. Old chats are not read either: a person stamp without `v: 2`
is skipped by every reader (`liveNpcStamps` in `extension/npc.mjs`), and every stamp written now carries `v: 2`.

```json
{
  "schema": 2, "id": "hesk", "name": "Hesk", "aliases": ["Mistress Hesk"], "unknownAs": "the landlady",
  "pronouns": "she", "kind": "human",
  "identity": { "role": "landlady of the Drowned Rat", "gist": "stern, watchful, sharp-tongued" },
  "appearance": { "gist": "a short first impression", "age": "late forties", "size": "medium", "height": 71, "build": "heavy",
    "build_detail": "…", "gait": "…", "features": { "hair": "…", "eyes": "…" }, "marks": [{ "id": "brow-scar", "at": ["eye_l"], "text": "…" }],
    "gistFrom": ["build", "hair", "notes"], "notes": "prose for anything the keys do not cover" },
  "outfit": { "worn": [{ "id": "dress", "garment": "peasant_dress", "color": "black", "material": "wool" }], "carried": [{ "id": "keys", "text": "a ring of iron keys" }], "note": "…" },
  "personality": { "manner": "…", "speech": "…", "says": "a phrase they tend to say", "wants": "…" },
  "relations": { "tamsin": { "attitude": "indifferent", "reason": "…" }, "Corran": { "bond": "late husband" } },
  "secrets": [{ "id": "kettle", "text": "the truth", "cover": "what they say instead" }],
  "facts": [{ "text": "a core fact", "core": true }, "a plain fact"],
  "historical": ["a memory from before the game"],
  "schedule": [{ "place": "riverton:drowned_rat/common_room", "activity": "pouring drinks", "from": "16:00", "to": "02:00", "importance": "high" }],
  "unconfirmed": ["appearance.features.eyes"]
}
```

- Only `schema`, `id`, `name` and `identity.gist` are required: `{"schema": 2, "id": "old-tom", "name": "Old Tom", "identity": {"gist": "a stooped farmer who never stops complaining"}}` is a whole cast file.
- Every text and list has a cap (`CAPS` in `plugin/shared/npc.mjs`); `size` is one of the nine D&D sizes, `build` slight/average/heavy, `height` whole inches.
- `outfit.worn` / `carried` are checked for shape only (a `garment` or a `text`); garments are resolved from the catalog in a later milestone.
- The schedule is **full timed entries only**. `job`, `pattern`, `job_activity`, `home` and `favorites` are refused anywhere in a file: patterns are engine-only (the Remember card's daily pattern is a generation input, expanded to entries on keep and then dropped).
- `historical` holds the starting memories (the file never has `memory`). `stats` and `image` are reserved and ignored silently. An unknown key is a warning.
- `playable: true` (protagonist rework) only sorts the chat's Play-as picker and the Start button's "Who are you playing?" popup: playable characters first, then by name. Any cast character can be picked, and being controlled is never part of the file. A value other than true or false is a warning.
- The persona card (P1c, R2): "Play as my persona" in the Start popup uses the cast card whose id is the persona's name slugged (`personaCardId`, the same base slug `freeId` uses). When the world has no such card, it creates one (`playable: true`, name, `identity.gist` from the description's first sentence, `facts` from its sentences); when one exists, it is returned untouched and never edited or overwritten (POST `/cast/persona`; plugin/cast.mjs `savePersonaCard`). A persona card is an ordinary character of the world once made, so the popup lists every cast character, persona cards included (playable first). A different persona name makes a separate card.
- The Cast pane's fields toward the character you play ("Starts toward <V>", "Because", "Bond with <V>") are V's row (`relations[V]`); with no V (no chat open, or no pick yet) they are hidden, since there is no row to write.
- A playable character's secrets go to the narrator in full every turn, in their protagonist block, like anyone's secrets at deep focus.
- v1 keys (`line`, `manner`, `voice`, `history`, `disposition`, `memory`, `deep`, `personality.summary`, `appearance.summary|body|outfit`) are errors naming where v2 keeps them.
- `unknownAs` is what the player calls them before learning the name. Leave it empty and the name is used from the start.
- A chat edit is an `npc_fact` stamp whose field is a v2 path: `identity.role|gist`, `pronouns`, `kind`, `unknownAs`, `personality.manner|speech|says|wants`, `appearance.gist`, `appearance.notes`, `outfit.note`, `secrets`, or `fact` (a bond is its own `npc_bond` stamp, M4b). Until the appearance milestone, story changes to the body land on `appearance.notes` and clothing changes on `outfit.note` (the effect pipeline's body/outfit pair). A remembered person's `npc_create` stamp carries `record`, the v2 file shape without the schedule; the schedule is a separate `npc_schedule` stamp of full entries.
- **Where someone works** (the "who is this" line, R7 scope anchors) is read from the schedule (`workPlaceOf`): the highest-importance entry, then entry order. A room or area entry names its building; a high-importance off-map entry its near text.

### Feeding tiers

1. **Present** (everyone the narrator is told is here): name (or `unknownAs`), pronouns, kind (only when not human), role, `identity.gist`, Looks (`appearance.gist`) and the current activity.
2. **Engaged**: adds the feature list, appearance notes, what they wear (worn item words and the outfit note), manner, speech, `says`, `wants` (`narration.npc_wants`), core facts (`narration.npc_core_facts`), the cover story (`narration.npc_secret_covers`) of each secret that not everyone present knows (or whose owner is disguised to a knower), disposition and the last few memory highlights. Age, size, build, gait and marks are not fed yet. A person is engaged when
   - the player looks at them ("I look at Hesk", `[look] Hesk`), or
   - they are the focus, or
   - they are following the player, or
   - the after-reply tracker flagged them in the last 3 replies.
   - **Relations (M4)**: an engaged person also gets their relations to the others present (cast-id rows only), each named the way the player knows that person.
3. **Topical**: adds their non-core facts. This happens only when a lore request in the current scene names them (the player's `[lore] Hesk`, or a pasted `[ws_flag: lore | Hesk]` tag), and not when the focus slice already lists every fact.

   - **Relations (M4, Q3)**: anyone present also gets a relation whose person is named in the player's line or the last reply. A cast person counts only by an exact trigger through the name portal: their name or an alias once the player knows it, their unknownAs, or their handle (so a real name the player has not learned is no trigger). A plain-text row ("Corran") counts by its words as written. The play attitude toward that person (a disposition stamp) is over the file's starting one; a first meeting's default (indifferent, just met) is not a relation.

   - **Named facts (P5/M6a, Q3)**: otherwise (when not already pulled by a lore request or focus), anyone present gets their non-core facts that name a cast person whom the player's line or the last reply names by an exact trigger through the name portal (an unknown name stays masked; a person's own name never triggers their own facts). Every fact the narrator is fed (core facts at T2, `[lore]` topical facts, named facts, and the focus slice's facts at focused or deep depth) that names someone present, your own character V included, whom the holder does not see through carries `(doesn't recognise them here)` once (§4.5). Outbound `maskText` masks every name to V's labels, with the identity line in `Who knows what`.

The focus slice adds the non-core facts (core facts are already on their engaged line), the full memory and, at deep focus, the secrets' truth and every relation (each named through the portal, never by cast id).

**Status, conditions, agenda, and hearing gate (P6, M6b).**
- **Status (`alive` | `dead` | `missing`, default `alive`):** authored on `status` / `statusReason` or stamped via `npc_status`. Dead and missing characters clear `following`/`held`, return `null` from `duePlace`, are excluded from `presentAt`, `followersAt`, map markers, and `[find]` (`judgeFound`), and emit `narration.npc_absent_status` in `absentAt` when they belong to a room or are named in lore. Exported only when non-`alive` (`baseStatus` without `includePlay`).
- **Temporary conditions (`conditions`):** authored or stamped via `npc_condition` (`{text, condId?, cantHear?, lasts?, start?}`) and cleared via `npc_condition_end` (by `condId`, `ref` `[c1]` from tracker, `text`, or `*`/`all`). Timed conditions expire automatically in `framesOf` when `el >= start + lasts * 60`. Active conditions feed at T1 (`narration.npc_conditions`) and in `protagonistEntry`.
- **Hearing gate for name crediting (#11):** `canHear(person)` returns `false` when `status` is `dead`/`missing` or any active condition matches `CANT_HEAR_RE` (`unconscious`, `asleep`, `deafened`, `gagged`, `too far to hear`, etc.) or sets `cantHear: true` (`cantHear: false` overrides). `judgeLearn` and `learnSaidNames` exclude listeners who cannot hear from learning spoken names (manual `[name]` player overrides still work).
- **Agenda (`personality.agenda`):** short-term current plan, stamped via `npc_agenda` (empty string clears). Feeds via `narration.npc_agenda` at T2 (engaged), in `protagonistEntry`, and at T1 for disguised characters as the likely reason they are disguised.

**Secrets and per-character reveals (P5, M6a rebased on P1–P3).**
- A secret is `{id, text, cover}`: `text` is the truth, `cover` is what they claim instead. `secretKey` (`plugin/shared/npc.mjs`) derives an id from `text` when the file gives none; two secrets may not share an id (the validator tells the author to "give one of them an id"). A chat `secrets` stamp may carry `cover`, and restamping the same truth sets its cover.
- **Per-character `knownBy` (`npc_reveal`).** `npc_reveal {id, secret, to, known?}` records `secret.knownBy[to] = {at, by}` where `to` is a required cast id (the owner always knows their own secret). `knownBy` is never stored in cast files and never exported. Only a player edit (`by: 'map'`) can take a reveal back (`known: false`); a later reveal keeps the first.
- **Who knows what (secret notes).** There is no per-person "Secrets learned by {pc}" line. Instead, `knowledgeBlock` (`narration.knowledge_secret*`) emits a grouped note for each secret fed this turn (protagonist secrets, deep-focus truths clipped to ~60 chars, or engaged T2 covers as `says: "..."`, or bare `<owner>'s secret` when there is no cover), listing who present knows it and who does not. A secret everyone present knows (and recognises the owner of) is skipped. Protagonist secret notes are never dropped by the 8-line soft cap; NPC secret notes drop at engaged priority.
- **Tracker.** `listedPeople` lists every person's secrets with their `[id]` (`npc.tracker_secrets`: `Secrets: ...`), regardless of who knows them. `{"id": "<owner>", "action": "reveal", "secret": "<id>", "to": "<handle|here>"}` (defaulting `to` to V) stamps `npc_reveal` via `applyReveals`; missing secrets or already-known recipients are skipped and logged in the Activity log with the secret's text. A `to` that matches no saved person (such as `you`) is skipped and logged as `no saved person matched ... (to)`; within one tracker turn, the same (owner, secret, recipient) is stamped only once, even when `here` and an explicit handle both name the recipient.
- **Cast chat editor.** Each secret row in chat Edit has a **Known to** multi-pick of the other cast characters. Ticking or unticking stamps `npc_reveal` (showing the secret's text in summaries and review lines); clearing a cover cannot be stamped and is reported; ticking Known on a newly added secret whose key collides with another secret is refused.

**Concealed people and the Who knows what block (P3a, rev 4.2).** The narrator always knows who a disguised or concealed person really is, so it can portray them, while every entry and fact uses the active protagonist V's labels ("labels everywhere"). Seeing through a disguise or full concealment is tracked per character: either by witnessing full concealment begin (`witnessed` per viewer), via an `npc_unmask` stamp (from the tracker's `unmask` action or the Cast chat editor's "sees through" checkbox — never exported to cast files). Each person's entry stays under V's label with no per-entry secret-identity line and no `npc_name_guard`. Instead, a dedicated `Who knows what:` block (`narration.knowledge`) right after the people-here and protagonist blocks emits one identity line (`narration.npc_secret_identity`) per person masked to V (by figure label or `unknownAs`, carrying their real name, role, and who present knows), plus symmetric disguise/unknown notes for V and grouped notes for bystanders (soft-capped at 8 lines, dropping background then engaged non-disguise/non-V/non-identity lines with Activity log notes). `nameLeaks` checks the whole engine block except identity and name-gate lines, and also catches a figure-masked person's `unknownAs`. Relations toward a disguised person whom the holder does not see through do not count as "present" for T2; they feed only at deep focus or when named, tagged with `(doesn't recognise them here)`. An engaged person's own `Attitude toward <V>` and knows-V lines (and the focus slice's knows-V line) carry the same tag when V is disguised or concealed and that person does not see through it. When V is disguised, the disguise note (who does not recognise V) and the unknown-name note (who sees through V but does not know V's name) are independent and can both appear.

**Stored text: real names, `storeCheck`, and `[id|disguised]` (P3b, rev 4.2).** Storage always uses real names: `npc.fact_rules`, `npc.memory_rules`, `npc.remember_system`, and `npc.remember` instruct models to always write people by their real name even when names or identities are hidden in the story. On save, `storeCheck` (shared `checkStoredText` in `plugin/shared/npc.mjs`, wired in `extension/names.mjs`) resolves any optional `[h]` handle to the person's real name, leaves bare common noun phrases ("the guard", "the woman", "a merchant") untouched, and flags known figure labels (disguise or live concealment) or distinctive `unknownAs` labels (2+ content words after stripping the leading article, e.g. "the bald smith") with a `⚠` warning and an Activity log entry — never rewriting stored text. Remember puts flagged fields (including `memory[i]`) into `unconfirmed`; tracker `npc_fact` review cards and `npc_memory` stamps carry `storeWarn` (`⚠`); the Cast editor's `formWarnings` shows the same inline `⚠` warnings on `role`, `gist`, `wants`, `reason`, `facts`, `memory`, and `secrets` without blocking Save (a character's own `role` or `gist` is not checked against their own `unknownAs`, so they never self-warn). Editing a flagged `npc_fact` or `npc_memory` on its card (Save, or Approve edited) runs `storeCheck` again: `storeWarn` is cleared when the text is clean and updated when it is still flagged (logged only when the warning changes), and an edited `npc_memory` is re-marked with `[id|disguised]` from the folded `sees`/in-view state at its message. When any `npc_memory` is saved (tracker, Remember Approve / Approve edited, or Cast chat edit), `markDisguisedMemory` deterministically replaces real names/aliases of anyone disguised or concealed whom the memory holder has not seen through (`sees` or in-view witnessing) with `[id|disguised]`. On output (`npcSlices`, `narratorView`, `listedPeople`, and `maskText`), `renderDisguisedMemory` renders `[id|disguised]` as the person's figure label until the holder sees through them, then as the active viewer's label for them; `[id|disguised]` is storage-only and never shown to a model.

The inspector's "What the narrator was told" table shows, for each person: the tier and its reason, whether non-core facts were added, the relation keys fed (`relations: {present, named}`), the secret identity fed for a concealed person (`secretIdentity: {as, who}`), and the name state.

### Name knowledge

All of this goes through the name portal (`extension/names.mjs`). Names are known per actor, never per party, and known-ness is read from the folded stamps at a message, so turning off or undoing a name stamp hides the name again at once. A name counts as known only when:

- a remember stamp (`npc_create` marks the rememberer: "known: remembered");
- an `npc_name` stamp; or
- the player's `/ws-know Name | named` edit (V's knowledge of them) or `/ws-know A knows B | named` (A's knowledge of B); or
- starting knowledge from the cast files (above).

Who learns a name (P2a): a name said aloud in dialogue (the tracker's `name` item, a name flag) is learned by everyone present who does not know it yet, V included. `[name]`, `/ws-name` and `[remember]` credit V only. In V's own line, a name inside quoted speech (straight `"…"` or curly `“…”` on the same line; an unclosed quote runs to the end of the line; single quotes and apostrophes never count) is learned by V and by the others present; a name anywhere else in V's line is learned by V alone. The others present learn it only if it was written in the story earlier, or if V already knows it.

A card with no `unknownAs` counts as known. `aliases` (other names: nicknames, short forms) are treated like the name.

**Shared labels (the scope ladder).** Two saved people may share a label ("a guard"). A handle or a cast id always names one person. When typed text or a model's label matches more than one person, the engine reads it by where each person is, compared with the player's room at the message being resolved (its own clock and position, never "now", so a rebuild, re-run or swipe reads it the same way): 0 the same room, 1 the same area (subregion), 2 the same town (region), 3 elsewhere. A person's level is the nearer of where they are or are due at that message (an off-map entry counts by its `near`) and their work place (`workPlaceOf`, from the schedule entries) and schedule places one level wider. A proper name typed exactly (the real name or a saved alias) names that person wherever they are: one such match wins outright, even over someone similar in the room; several are ranked by the ladder (the nearest wins, a tie is no guess). Real names match whether or not the player has learned them (this is reading what was typed, not showing a name). Generic labels (a bare unknownAs such as "a guard") and loose matches are read by the room: someone in the player's room wins at either (an exact unknownAs before a loose match among them); otherwise an exact unknownAs beats a loose match at every wider level, and the nearest wins. A pick at the town level or wider is noted in the Activity log ("'a guard' read as the guard at Village Square, nearest to you") on the reply being resolved, once per swipe (re-applying the reply does not repeat it). Two at the best level is no guess: `[find]`, `[name]`, `/ws-find`, `/ws-name` and `/ws-know` fail with "Which one? the guard (Village Square), the guard (Larkspur Green)" (shown names and place labels only; a person with no place reads "(somewhere else)", and two entries that still read the same get the person's handle, "the guard (somewhere else) [p1a2]"), and a tracker or tag update gets the warning "… matches 2 saved people here; not applied". A came_along item is read from the room the party just left, at the message before the move: the people just left behind were there. No model call, no new data.

`learnName` (scene.mjs) is the only writer of `npc_name`. A learn from the model (the tracker's `name` item, and a pasted `[ws_flag: name | Name]` tag) must pass the portal's rules: the person resolves (the tracker's item by its own id or handle; its name is only what was heard), is in the scene, does not already know the name, the heard name is their name or an alias, and it was spoken: inside double quotes in the reply, or anywhere in the player's own line. A refused learn is noted in the model-call log. The player's line also learns a name with no model call (`learnSaidNames`, source `player line`, before the tracker): when it uses an unknown person's name or alias, here or not, that an earlier story reply wrote with the same capitalization (in dialogue or not); off with People changes. A tracker name item for the same person is then skipped ("already knows"). The player's `[name]` and `/ws-name` always land; a rule they skipped is kept on the stamp as `override` and shown in the inspector ("player override: ...").

While the name is unknown, every engine block the narrator gets says `the landlady` instead of the name or an alias (the facts block is masked as a whole in applyFacts, the prompt choke point), and people are listed with an opaque per-chat handle (`the landlady [p7k2]`), never the cast id. The one exception is a gated line, only while she is in the scene: "If the landlady is introduced or called by name in spoken dialogue, their name is Hesk." (`narration.name_gate`). The narrator ends its reply with `[ws_flag: name | Hesk]` once the name is said; the learn rules above still apply. The side calls get the same view: the tracker's people and expiry lines (shown name and handle; the tracker's line adds "(name not yet known)", and it answers with the handle as the id), the first-meeting disposition and focus pick-one (handles as the keys), the appearance rebuild and looks summary. Only the engine-built parts are masked, never the story or the player's line. Past chat text is not masked; the guarantee covers engine-injected blocks only. After masking, applyFacts checks the block once more (the gated lines aside); a name still there is logged as a `name leak` in the model-call log and the console, and the turn goes on.

### Remember

Remember asks the model to fill a v2 record: name, `unknownAs`, pronouns, kind, `identity.role` and `identity.gist`, `appearance.gist`, features and notes, `outfit.note`, manner, speech, says, wants, the attitude toward the player, facts and memory:

- first, what the story established;
- then plausible gaps (memory is never made up).

The path of every made-up field is listed in `unconfirmed` (it replaced `invented`). It is shown on the card with ⚠ and kept on the `npc_create` stamp's `record`; the cast editor marks those fields with ⚠ and a Confirm that clears the mark. Exported with the record, it is written to the cast file as `unconfirmed`.

On keep, the stamps are `npc_create {record}` and, when the daily pattern was asked, `npc_schedule {schedule, met}`: the full entries, never the pick. A kept schedule card is not editable; a kept schedule changes only through the Cast pane's schedule grid (In this chat), which stamps a full-entry `npc_schedule`. The card's summary line ("works at the Drowned Rat 16:00–02:00 (6 entries)") is computed from the entries.

**Update and export.** Update writes the base plus lasting changes as a v2 file. This chat's memories and attitudes are left out unless "Include this playthrough" is ticked (off by default); then the memories are written as `historical` and the attitudes into `relations`. The record is always the lasting one: features, marks, worn and carried come from the lasting result (never a temporary change), and so do Looks, Notes and the outfit note.

**Active effects (Include active effects, off by default).** Ticked, the export also writes `activeEffects`: one entry per temporary appearance change in force, `{op, target, text?, where?, intent?, lasts, remaining, result?}`, `remaining` being the game minutes left, rounded up. A temporary full rewrite carries its rewritten appearance as `result`, so reading it back needs no model call; an export waits while that rewrite is still being written. The base record stays lasting only. When a fresh chat first replays the person, the list is pinned with the baseline and each entry becomes a temporary owner that starts with the chat and lasts `remaining` minutes, over the file's base; it expires like any temporary change and never merges into the base. Its end is announced like a native one, but only if this chat already had the person in play before it ended (a stamp, or in the scene): the same "[Engine: ...]" notice and card (Edit; Check again if the rebuild after it fails), the narrator note, the tracker's "already done" lines and a wait's list, keyed `imp:<id>:<index>` so each is announced once. An unmet person's effects lapse quietly, and the first replay shows the reverted look, with no notice, narrator note or tracker line. The notice names a change by its intent, else its text or item name, else the field it changed. The Cast pane credits the rows it changed to "from the cast file" (there is no message to point at, and nothing to Undo). Several temporary full rewrites are exported as one combined `result`, on the last of them.

**Prefetch.** The remember call starts as soon as a Remember card appears (once per card id), and is logged as `remember (prefetch)` in the model-call notes. The answer is cached on the card in `msg.extra.worldscrawl_remember.proposal`, per swipe, so a redraw never calls again. While the call runs, the card shows "Preparing…". Once the answer arrives, the card shows the proposed person: the name and `unknownAs`, role and who (`identity.gist`) and Looks (`appearance.gist`), with the rest under Details and made-up fields marked ⚠. If the call fails, the card shows "Could not prepare the card." and why (for a timeout: "The model didn't answer within 3 minutes (timed out)."), with a Check again button; after a timeout or a Cancel the button reads **Retry with no timeout**. The Remember call waits as long as the **Model call timeout (seconds)** setting says (default 180, at least 15; other side calls keep 60 s). A timeout is never retried automatically (a model too slow once is too slow again, and a second request would only queue behind the first); an unusable answer (cut off, not JSON, empty, a model error) still gets one more try. Retry with no timeout runs with no timer, the card shows Preparing… with a **Cancel** button instead, and Cancel aborts our wait (the call's abort signal; a late answer is dropped). If this is the only WorldScrawl raw call in flight, SillyTavern is also told to stop (its stop event is the only way to abort the request to the backend); that event is not emitted when another of our calls is still waiting, so a parallel Remember, rebuild or tracker is left alone. The stop event may also stop group auto-mode and clear /inject ephemerals, and the Cancel tooltip says so. An error thrown before the model is asked (a missing prompt, say) is logged to the console, noted in the Activity log as `error: <message>`, and shown on the card. The appearance rebuild (the full rewrite too) and place text rebuild (the expiry cards and the job card) follow the same pattern: the same setting, no automatic retry after a timeout, the timeout named in the failure, Retry with no timeout and Cancel. So does the after-reply check (tracker): any failure (an error, a timeout, an answer that could not be read, a cancel) leaves a "tracking failed: <why>" card with Retry (an unreadable answer says "the answer could not be read. Nothing was added."). The retry setting is Ask (the default: one failed card with Retry) or Retry automatically (up to the retry count, then the same card); there is no Off. After a timeout or a cancel the button is Retry with no timeout, which becomes Cancel while it runs. A Retry clears whatever the failed read left half applied first, so nothing lands twice. Approve saves the cached proposal instantly. If Approve is clicked before the answer arrives, the card shows "Saving…" and waits for the call already in flight; it never starts a second one. The answer may be up to 1200 tokens; one that is cut off, is not JSON, is empty or comes back as a model error is a failed try (two tries per ask). The failed try's model-call note (the Activity log) names the cause: "no usable person:" and timed out, the call failed (with its error), empty answer, cut off (the JSON never closed), not JSON (with the start of the reply, e.g. a refusal), or no name or no identity.gist in the JSON. If the call Approve waited for fails, nothing is saved: the card shows "Could not prepare the card." with Check again, and the Approve is undone (no stand-in person). Adjust with a typed line skips the model. Adjust with a new name asks again for that name.
