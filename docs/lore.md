# Lore

Every place can have two kinds of text:

- **description**: what the senses show. It goes to the narrator on every move and look.
- **lore**: background knowledge, what locals know (history, who runs it, reputation). It is set at region, subregion or room level, in the `lore` key.

## How lore reaches the narrator

Lore is not sent by default. Each turn the narrator gets one index line naming the places with lore here, innermost first:

    Places with local lore: The Drowned Rat, Riverton.

Lore is fed in only two ways:

1. **A pasted tag** `[ws_flag: lore | The Drowned Rat]` in a reply (the narrator is not told how to ask; it only sees the index line). The tag is removed from the reply. The lore stays fed while the player stays inside the place it is about: room lore in that room, building (subregion) lore anywhere in the building, region lore anywhere in the region. Once they leave it, it drops.
2. **The player forces it** with `[lore]` (all lore here) or `[lore] The Drowned Rat`. It is fed on that turn and from then on, by the same rule. `[lore]` is listed in `/ws-help`.

Fed lore is labelled as background knowledge, not what the senses show.

Each request is stamped on its message as `msg.extra.worldscrawl_lore`: `[{swipe, place, level, address, source: 'flag' | 'bracket'}]`. `loreRequests(chat)` (in `npc.mjs`) lists them all as `[{index, place, level, address, source}]`, and they show in the activity log.

## Person lore: `[lore] <person>`

The player can also ask for a person's lore with `[lore] <person>`: their name, a saved alias, or how they are known
("the landlady"), e.g. `[lore] Hesk`, `[lore] the landlady`. This is the same request a `[ws_flag: lore | the landlady]` tag
pasted into a narrator reply makes. It is stamped on the player's message (`source: 'bracket'`, `level: ''`) and lasts for
the scene: while it lasts, that person's non-core facts are fed under People here ("Also true: ..."), if she is present.

- The place check runs first. If the words name a place with lore here (or a stub region with lore), it is place lore, as
  before. Only when no place matches is the target looked up as a person, with the same lookup `[find]` uses (`resolveAt`
  in `scene.mjs`: handle, id, name, alias or unknownAs, with the scope ladder).
- The target is read as typed, leading "the" included. The bracket parser drops leading filler words, so `[lore] the
  landlady` reaches the handler as "landlady".
- The stamped `place` is the words as typed when the feed-time match (`npcTiers`, `loreAskedNamesPerson`) reads them as that
  person. Otherwise it is the name she is shown as, so "landlady" is stamped "the landlady".
- Several people match equally: refused with `[lore] <target>: Which one? ...`, listing them with where they are. No reply.
- Nobody and no place: refused as before, `[lore] <target>: lore on file: <places with lore>.` No reply.
- A person who is not present is still a match. The request is kept for the scene and feeds her facts if she turns up.
  The Activity log then shows an extra line under the lore request, "lore on <shown name> waiting until she's here this
  scene" (her pronoun from her card; "they're" when none).
- A scene is the stretch of the chat while the player stays in the same room (`sceneStartOf`). Person lore is read only from
  the current scene (`askedLoreNames`), so moving to another room drops every person lore request, held or not. Coming back
  to the room later does not bring it back: the scene starts again after the player last left it. Waiting in the same room
  does not change the scene.
- A `[ws_flag: ...]` tag the player types on their own line is not read (tags are read from narrator replies only). It stays
  in the message and gets the visible "unreadable tag" marker.

## People in lore

Write cast NPCs as `{{npc:id}}`. In lore and descriptions it renders as what the player knows them as (the name once learned, else their unknownAs) before SillyTavern macros run. An unknown id shows as the bare id (or "someone") and logs a warning. Only tokens in lore being fed add presence lines ("Hesk is upstairs, asleep" / "Pell isn't here right now"); a place is never invented.

Loading a world warns when lore or a description names a cast NPC (or one of their aliases) in plain text ("did you mean {{npc:hesk}}?"), and when a token's id matches no cast NPC.

## Later

Keyword serving (feeding lore when the story mentions a place's name or a keyword) is not done. It may come later; for now lore is only fed when asked for.

Stub regions (`elsewhere.json`; see [npc-design.md](npc-design.md)) can carry `lore`, and it is served the same way as place lore. A later story-engine flag, `[ws_flag: rumor | Place | text]`, would record rumors about those stub regions together with who said them, kept as rumors and not as facts, so whoever builds the place later chooses which turn out true. Travel time between a stub region and the map is out of scope until the off-screen-life phase.
