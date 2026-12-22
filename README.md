# WorldScrawl

A persistent, static world map for SillyTavern roleplay. A SillyTavern server plugin holds the map as JSON files, and a SillyTavern extension gives the model two tools:

- `ws_look`: the current location's name, description and exits.
- `ws_move(direction)`: go through an exit; returns the new location, or an error listing the valid directions.

This is version 0.1: static map only. Nothing is generated or created at runtime.

## Layout

```
plugin/             the SillyTavern server plugin (the map server, stateless; no npm packages needed)
plugin/world.mjs    loads + validates the world files
plugin/server.mjs   the routes, served at /api/plugins/worldscrawl/
plugin/ui/          the WorldScrawl window (map), served at /api/plugins/worldscrawl/ui/ (plain HTML/JS/CSS, no build step)
worlds/riverton/world.json    { "start_region": "riverton" }
worlds/riverton/regions/      one JSON file per region
extension/          the SillyTavern extension (manifest.json, index.js)
tests/node/         unit tests (node --test); tests/e2e/ is a headless SillyTavern test
```

## World files

`worlds/<id>/world.json`:

```json
{ "start_region": "riverton" }
```

`worlds/<id>/regions/<region_id>.json` (the region id is the file name). Every location lives in a subregion (a building, a street, a single-room stub...):

```json
{
  "name": "Riverton",
  "lore": "What locals know about the whole region (optional).",
  "start": "drowned_rat/common_room",
  "entrance": "streets",
  "subregions": {
    "drowned_rat": {
      "name": "The Drowned Rat",
      "entrance": "common_room",
      "lore": "What locals know about this building/area (optional).",
      "inherit_lore": true,
      "locations": {
        "common_room": {
          "name": "The Drowned Rat",
          "description": "...",
          "exits": [
            { "direction": "out", "to": "streets/square", "description": "optional" },
            { "direction": "up", "to": "upstairs" },
            { "direction": "east", "to": "hollowmere:gate/road", "hidden": false }
          ]
        },
        "upstairs": { "name": "Upstairs Rooms", "description": "...", "inherit_subregion_lore": false, "exits": [] }
      }
    }
  }
}
```

- `entrance` (optional): the room you arrive in when travelling to a building/area by name (subregion: a room id, default its first room) or to a region by name (region: a subregion id, meaning that subregion's own entrance, e.g. `"streets"`, or a room as `sub/loc`; default the region's start). Riverton uses `"streets"`. Checked when the server starts.
- Full address: `region:subregion/location` (`riverton:drowned_rat/common_room`).
- Exit `to`: `loc` = same subregion, `sub/loc` = same region, `region:sub/loc` = another region. Every target must exist.
- Optional exit flags `obscured` / `hidden` (true/false). `obscured` = you can see the door but not what's behind it: it is listed by its label only ("trapdoor", "grate") until the party has walked through that door, from either side. `hidden` is reserved for true secret doors (not listed at all until found, which needs per-chat state); **for now `hidden` behaves exactly like `obscured`**.
- Typed moves: when the model picks an exit the player didn't refer to (its word or a word of its description, e.g. "down the stair" for the grate), an unrevealed hidden/obscured exit is rejected (normal notices: "You're not aware of such a place." for unknown places), and a normal exit loses to a single known place the player named that it doesn't lead to (that place is travelled to instead).
- **Exit type** (optional `"type"`): `"portal"` (default: a doorway, arch or stair; sight and sound `partial`) or `"open"` (a street, road or open ground; sight and sound `clear`). The presets live in `plugin/exit_types.json` (add your own type there: `{"name": {"sight": ..., "sound": ...}}`); any field set on the exit overrides its type.
- **`"sight"` / `"sound"`**: `"clear"`, `"partial"` or `"none"`. How well you see or hear the next room through the exit while it isn't shut. `clear` sight gives a fuller glimpse ("...carries well beyond it"); `none` gives no glimpse and nothing to look at; sound is what listening at the exit reports.
- **`"barrier"`** (optional object): something that closes the exit — a door, gate, curtain, trapdoor, grate. `{}` is an ordinary closed door. Fields (all optional):
  - `"closed_sight"` (default `"none"`) / `"closed_sound"` (default `"partial"`): sight and sound while it is closed. A gate is `{"closed_sight": "clear", "closed_sound": "clear"}`, a curtain `{"closed_sound": "clear"}`.
  - `"openable"` (default `true`): `false` = it can't be opened or passed at all (rubble, a bricked-up arch); the map draws it as blocked.
  - `"locked"` (default `false`): can't be opened or passed until a later feature unlocks it; the map marks it locked.
  - `"starts_open"` (default `false`): open until someone closes it (a shop door propped open). Can't be combined with `openable: false`.
  - `"stays_open"`: same meaning as below, per barrier.
  - `"barred_from"` (optional): a bar that works from one side only. `"this_side"` = the bar is on the side this door is written on, `"other_side"` = on the far side; leave it out for no bar. The door starts barred. From the bar side the player can bar and unbar it (`/ws-bar`, `/ws-unbar`, or `[bar]` / `[unbar]` in a message; opening it from there lifts the bar first; barring an open door closes it first). From the other side it won't open while barred, and the narrator is told it is barred from the other side (stuck, never locked with a keyhole). Bar changes are stamped on chat messages like opening and closing, and stay as they were left. The value is relative, so it never goes stale: whenever the engine moves the door's definition to the other side of the pair (a map edit, a merge, or an Edit form save from the other side), it flips the value. The Edit form's Door block has a **Barred from** setting, shown from the side you are editing.
  - There is one barrier per exit pair: **define it on one side only** (the "primary" side); the return exit inherits the same door (its state, lock and fields) automatically. The return exit still keeps its own `type`, `sight`, `sound`, `traversal`, `hidden`, `description` and `travel_time`. If both sides set one and they differ, the loader warns and the first side read wins; if both set the same barrier, the loader notes that only one side needs it. Opening/closing is stamped on the chat message like any door; it is not written into the world file.
- **`"traversal"`** (optional string): what passing through this side is like ("a long, stooping crawl"). It is given to the narrator only on the move that uses this exit. A tight passage = a longer `travel_time` plus traversal text.
- **`obscured` vs `sight: none`**: `"obscured": true` = it isn't clear where the exit goes (the destination's name and identity are hidden until the party passes through). Obscured implies sight none: the loader forces this side's `sight` and barrier `closed_sight` to `none` (and warns if the data sets them to anything else; the return exit keeps its own). `"sight": "none"` alone = the destination can't be seen from here, but it is still known where the exit goes; it does not imply obscured. Looking at or along either kind describes only the exit's own `description` (what is right at the threshold: "an iron grate over a stone stair that descends into darkness", "the road runs east out of sight"); for sight none the narrator may name the destination but not describe it, for obscured it is told the destination is unknown. So give such exits a good near-side `description`.
- Long open exits that run out of sight (a road over the horizon) should set `"sight": "none", "sound": "none"` (not `obscured`, since everyone knows where the road goes).
- Also on exits: `"travel_time"`, `"one_way": true` (no return exit expected, no warning), `"hidden"`, `"obscured"`.
- Example:
  ```json
  { "type": "open", "direction": "west", "to": "market_lane", "travel_time": "3m" },
  { "direction": "in", "to": "general_store/shop", "barrier": { "starts_open": true } },
  { "direction": "down", "to": "catacombs", "barrier": { "closed_sight": "clear", "closed_sound": "clear" }, "description": "An iron grate." },
  { "direction": "east", "to": "tunnel", "travel_time": "20m", "traversal": "A cramped, stooping crawl through the dark." },
  { "direction": "north", "to": "vault", "barrier": { "locked": true } },
  { "direction": "south", "to": "old_mine", "barrier": { "openable": false }, "description": "Collapsed rubble." }
  ```
- Hidden/obscured exits with no barrier get a closed barrier on that side; `"view": "open"` on such an exit opts out (no door).
- Doors: a closed exit can be opened and closed (both sides share the door), by the typed intents "open a door" / "close a door", by peeking through it, or by `/ws-open <dir>` / `/ws-close <dir>`. The change is stamped on the message (swipes keep it, deleting undoes it). An opened door counts as `view: open`. Doors shut themselves: optional `"stays_open": true|false` on a region, a subregion or an exit (per door, the same from both sides: an exit-level `stays_open` on either side wins, false if the two sides disagree; otherwise the door stays open only if both rooms inherit true from their subregion/region; default false); a door that doesn't stay open counts as closed again once the party is in neither of the two rooms it connects. Closing explicitly always works. These fields are optional and Save world never adds them.
- Optional location `"views": ["streets/square", ...]`: rooms visible from here with no way through (windows). They take priority over the chat's own view links (below).
- Doors are paired at load time: a flagged exit and its return exit (the exit in its destination room pointing back) share an opaque `door` id, so walking through either side reveals both. A flagged exit with no return exit is allowed (one-way door) and logs a warning at load.
- **Description vs lore.** `description` is what the senses show; it is sent on every move and look. `lore` (region, subregion or room) is background knowledge: what locals know. See [docs/lore.md](docs/lore.md).
  - Lore is not sent by default. The narrator always gets one index line naming the places with lore ("Places with local lore: The Drowned Rat, Riverton"); it is not told how to ask. The player asks with `[lore]` or `[lore] The Drowned Rat` (a `[ws_flag: lore | name]` tag pasted into a reply does the same). Either way it stays fed while the player stays inside that place (room, building or region).
  - Subregion `"inherit_lore": false` drops the region lore for all its rooms.
  - A location's `inherit_region_lore` / `inherit_subregion_lore` override that when present (true/false). Missing = follow the subregion.
  - Write cast NPCs in lore and descriptions as `{{npc:id}}` (e.g. `{{npc:hesk}}`); they show as the NPC's name once the player has learned it, else as their unknownAs ("the landlady"). Names and aliases written in plain text are masked the same way in everything the engine sends the narrator. Only these tokens, in lore being fed, add "X is not here" presence lines.
- Optional `"expandable": true/false` (default true) in world.json, a region file, a subregion or a location: whether discovery rooms may be added off a room (see Discovery rooms). Like the other inherited settings, the nearest one wins: the room's own, else its subregion's, else its region's, else world.json's. Anything but true or false is an error.
- Ids are lowercase slugs (`old_mill`). No duplicate keys anywhere, no duplicate directions in one location. Otherwise the map server answers every request with an error saying what's wrong (in the SillyTavern console too); fix the file and restart SillyTavern.

## Setup on Windows (PowerShell)

The map server is a SillyTavern **server plugin**: it runs inside SillyTavern, so there's nothing else to start. These steps assume the repo is cloned to `C:\WorldScrawl-v2` and SillyTavern is at `C:\sillyTavern\SillyTavern-Launcher\SillyTavern` (change the paths if not).

```powershell
cd C:\
git clone https://github.com/Spanky-Harrison/WorldScrawl.git WorldScrawl-v2
```

SillyTavern needs Node 18 or newer (it already has it if SillyTavern runs).

### 1. Allow server plugins

Open `C:\sillyTavern\SillyTavern-Launcher\SillyTavern\config.yaml` in Notepad, find the line `enableServerPlugins: false` and change it to:

```yaml
enableServerPlugins: true
```

Save the file.

### 2. Install the plugin and the extension

Both are junctions (links), so `git pull` updates them. In PowerShell:

```powershell
New-Item -ItemType Junction -Path "C:\sillyTavern\SillyTavern-Launcher\SillyTavern\plugins\worldscrawl" -Target "C:\WorldScrawl-v2\plugin"
New-Item -ItemType Junction -Path "C:\sillyTavern\SillyTavern-Launcher\SillyTavern\data\default-user\extensions\WorldScrawl" -Target "C:\WorldScrawl-v2\extension"
```

(The same from a `cmd` prompt: `mklink /J "C:\sillyTavern\SillyTavern-Launcher\SillyTavern\plugins\worldscrawl" "C:\WorldScrawl-v2\plugin"`.) If you already linked the extension before, skip the second line. The plugin folder must be named `worldscrawl`.

### 3. Restart SillyTavern

Close the SillyTavern window and start it again. Its console should show `[WorldScrawl] serving 1 world(s) from C:\WorldScrawl-v2\worlds`. Then reload the page (Ctrl+F5). Under Extensions you'll see a **WorldScrawl** panel; **Test connection** should say "Connected".

**After every `git pull` that changes the plugin, restart SillyTavern** (server code is only loaded at startup). Extension-only changes just need Ctrl+F5. The extension and the plugin carry the same version number and must be the same release: on load, if they differ (or the plugin can't be reached), WorldScrawl turns itself off for that page load with one message, "WorldScrawl is off: the extension (version N) and the server plugin (version M) don't match. Update both to the same release, then restart SillyTavern." Nothing else of WorldScrawl runs until then. Map files you edit by hand are picked up without a restart when the worlds list is refreshed (open the WorldScrawl panel).

### Worlds folder

By default the plugin uses the `worlds` folder next to it in the repo (`C:\WorldScrawl-v2\worlds`, also through the junction), so worlds you've already saved keep working. To use another folder, either set the `WORLDSCRAWL_WORLDS_DIR` environment variable before starting SillyTavern, or create `C:\WorldScrawl-v2\plugin\config.json`:

```json
{ "worldsDir": "D:\\My Worlds" }
```

(a relative path is relative to the plugin folder; see `plugin/config.example.json`). Restart SillyTavern after changing it. Set `WORLDSCRAWL_NO_OPEN=1` to stop **Open worlds folder** from opening Explorer.

The extension talks to the plugin at `/api/plugins/worldscrawl` on SillyTavern itself. The **Map server URL** field is only for pointing it at some other server; leave it empty. The Python server is gone: you no longer need `.venv`, `pip` or `uvicorn`, and the old `.venv` folder can be deleted.

### Turn on function calling in SillyTavern

1. API Connections: use **Chat Completion** with a source that supports tools (OpenAI, Claude, OpenRouter, Google AI Studio, DeepSeek, xAI, Mistral, Custom OpenAI-compatible, and others) and a model that supports tool calls.
2. AI Response Configuration (left sliders panel): tick **Enable function calling**.
3. If you use Prompt Post-Processing, it must be None or one of the "with tools" options.

**Test connection** tells you whether function calling is currently on. Text Completion APIs (KoboldCpp, oobabooga text mode, etc.) can't use tools.

## How location is tracked

The server is stateless. The extension stores the party's location on the chat message that recorded the tool call (`message.extra.worldscrawl_location`) and always reads the latest one. Deleting or branching messages rolls the location back with them. A chat with no stored location starts at the world's start location.

## API

Design principle: **the server does the map work, the extension stays thin.** Every reply carries everything
derived from the map that the extension needs (display names, the destination's name/building/region/entrance on
each exit), so the extension never fetches a neighbouring room just to name it, and never re-implements map rules.
Hidden/obscured exits reveal nothing about where they lead (no `to`, no destination name), only an opaque `door` id. `POST /doors {doors: [ids]}` returns the destination data (`from`, `direction`, `to`, `to_name`, `to_label`, ...) of the flagged exits behind those doors; the extension asks only for doors this chat has walked through (derived from the move stamps: room left + direction, including each fast-travel step), so reveals roll back with swipes/deletes. The server stays stateless and lets `/move` and `/travel` go through any exit; it's the extension that never routes through an unrevealed door. Each player action
costs one request: a step is one `/move`, a whole fast-travel trip is one `/travel`, and rebuilding after a reload
is at most one `/rooms` batch.

- `GET /start` returns the start location.
- `GET /location/{address}` returns `{ address, region: {id, name, lore, entrance}, subregion: {id, name, lore, entrance}, name, display_name, description, effective_lore, exits: [{ direction, to, to_name, to_display_name, to_subregion: {id, name, entrance}, to_region: {id, name, entrance}, description?, hidden?, obscured? }] }` (hidden/obscured exits carry only direction, description and flags).
- `GET /rooms?addresses=a,b,c` returns `{ start, rooms: [...], unknown: [...] }`: several rooms in one request.
- `POST /move` with `{ "from": "riverton:drowned_rat/common_room", "direction": "out" }` returns the new location, or 400 with `{ "detail": { "error", "valid_directions" } }`.
- `POST /travel` with `{ "from": "...", "steps": ["out", "north"] }` walks the route step by step with the same rules as `/move` and returns `{ location, path, steps_completed, steps_requested, stopped, reason }`. `location` is the room actually reached; the walk stops early at the last valid room if a step is blocked (`reason: "blocked"`; `null` when the whole route was walked; later, encounters may stop a trip too). The extension always trusts `location`.
- `GET /health` returns counts, the start address and the map version.
- Every reply has an `X-WorldScrawl-Map-Version` header (a hash of the map files at load). When it changes, the extension forgets the rooms it remembered.
- The server log has one line per move and per trip (from, direction/steps, result).
- **Garment catalog (M3b slice 1).** `GET /catalog` returns the merged catalog (`garments`, `categories`, `sources`, `materials`, `colors`, `palettes`, `styles`, `presets`, the world's `outfit_style`, and the layer, transparency, tightness, tag-facet and class lists the garment wizard offers) with its `problems` and `warnings`. `POST /catalog/check {id, category, garment, original?}` validates a garment without saving (`{ok, problems}`). `POST /catalog/save {id, category, garment, original?, update?, override?}` writes it to `worlds/<world>/catalog/garments/<category>.json`: a new id must be free; `update: true` replaces a world garment, `override: true` replaces a pack garment for this world only, `original` renames or moves a world garment; returns `{ok, id, category, garment, created, overrides, source, map_version}`. `POST /catalog/delete {id}` removes a world garment (a pack garment shows again: `restored`). Refusals are `{detail: {error, problems}}`: 422 `invalid_garment`, 409 `garment_exists` / `garment_in_pack`, 404 `garment_not_found`. `POST /catalog/roll {npc?, rerolls?, seed?, tags?, exclude?, kind?, style?, palette?, preset?}` rolls an outfit: the seed is world + NPC id + reroll count unless `seed` is given, so the same NPC rolls the same outfit; `preset` is an outfit preset id (its slots are placed in order, then the modesty floor runs as usual; 422 `unknown_preset` for an id the world does not have) or `"auto"` (the best preset for `tags`, else the template roll); without it the roll is slot by slot from the template; returns `{worn, palette, style, preset, required, uncovered, fallbacks, notes, seed, rerolls}`, where `worn` is a normal worn list. It saves nothing.
- **Catalog data.** A pack (and a world's own `catalog/` folder, which overrides packs by id) holds `garments/<category>.json`, `materials.json` (`categories`: the garment files a material suits; `natural`: its natural tones; `colors`: the only colors it takes), `colors.json`, `palettes.json` (`{tags, base, accent, under?}`; a `monochrome` tag skips the adjacent-layers rule), `style_presets.json` and `presets.json`. **Outfit presets** are `{name, about?, tags?, palette?, slots}`; a slot is a fixed item `{garment, material?, color?, layer?, chance?}` or a tag query `{query: {category, tags?}, chance?}` (the garments in that file that carry every tag; `chance` is a percent); a preset that names an unknown garment, material, color or palette, a material that does not suit the garment or a query that matches nothing is left out and listed. **The core test catalog (M3c)** has 56 garments across `underwear`, `tops`, `dresses`, `legwear`, `outerwear`, `drapes`, `armour`, `headwear`, `handwear`, `footwear`, `accessories` and `trinkets` (jewellery and keys: no material, so a roll never makes a "silk ring"; presets dress them, the generic roll does not), 10 materials, 21 colors, 8 palettes, 4 style presets and 5 presets (`peasant_woman_working`, `town_guard`, `noble_court_dress`, `sailor`, `beggar`). It has every layer, `occupies` (armour vest, full plate, power armour), `layers` alternatives (T-shirt), toggles (the cloak's `hood`, the visored helm's `visor`), a garment-capped sheer top (fishnet), both cross cases (sheer skin-tight bodystocking, translucent obscuring lace mantle), the tricky covers (bra, tube top, cutout top, pasties, thong, crotchless panties, backless dress, crop top, sleeveless tunic, half-mask, domino mask, eyepatch, single bracer, open and full helm, fingerless gloves, sandals, apron) and accessories (piercing, brooch, necklace, ring, keys `on` the belt). A garment with an `era:` tag rolls only when the roll's tags name that era; a `uniform` garment rolls only for one of its roles. Tags are words with an optional facet: `class:` (destitute, peasant, commoner, merchant, noble, royal), `role:`, `climate:`, `era:`, `genre:`, `formality:`, `cost:`, `cut:` (soft only), `faction:`, `region:`, `family:`, `style:`; a `uniform` garment rolls only for one of its roles. **Style presets** set a world's modesty floor for rolled outfits only (never for the player or the editor): `modesty.cover_opaque` and `modesty.feet {cover, unless}` list plain zones or a sided-pair plural (`feet`, `toes`), never a group such as `crotch`; `fallbacks` (keyed by zone) is what a roll falls back to. The core pack ships `default` (groin, privates, anus, buttocks, nipples opaque; feet shod unless barefoot, destitute or a monk; toes may show), `conservative` (adds the chest and toes), `relaxed` (only the privates) and `anything_goes` (nothing). A world picks one with `"outfit_style"` in world.json (default `default`) and may add context tags to every roll with `"outfit_tags"` (`["era:medieval"]`).
- **Silhouette and concealment (M3d slice 1).** `plugin/catalog/silhouette.json` is engine data: the D&D 3.x size enum and its plain words, typical heights per size and per kind (a 3'0" halfling is measured against halflings), the short / tall / towering thresholds, build words (plain and coarse), the concealment thresholds (heavy 70%, full 85%), the face, age and region zones and a weight for every body zone. `plugin/shared/silhouette.mjs` reads a person's `appearance` `size`, `height` (whole inches, shown as 6'2"), `build`, `build_detail` and `gait` through what they wear: garment `bulk` raises the shown size and `height_add` the shown height, tightness decides how much of the build shows, an obscuring leg garment's `gait` replaces theirs, and age reads from the face, scalp and hands. Concealment is computed each turn (no state): at **full** (85% of the weighted body under obscuring non-sheer items and the face covered by opaque ones) the Looks line is the figure label and the gait ("a short, thin cloaked figure, a quick, light step"); at **heavy** (70%) the silhouette leads the usual Looks line (a non-human kind reads its `words.kinds` noun: "half-elf", else "half orc"). Age is gated only by the age zones the kind actually has. Short is 9% under the kind's typical height (5'2" for a human), tall 6% over (6'2").
- **The narrator knows who a concealed person is (Who knows what block).** While a person is hidden behind a figure label, a disguise, or an `unknownAs` label and your character has not seen through it, the narrator still gets their full entry under the label your character knows, and a dedicated **Who knows what** block right after the cast blocks gives one identity line per masked person (with their real name, role, and who present knows), plus grouped knowledge notes for everyone in the scene (including when your own character is disguised). Seeing through a disguise is tracked per character via witnessing, the tracker's `unmask` action, or the Cast chat editor's "sees through" toggle. Relations toward a disguised person whom a character does not recognise are held back from background/engaged feeds and tagged `(doesn't recognise them here)` if fed at deep focus or when named; an engaged person's attitude and knows-you lines toward your character get the same tag while they do not see through your character's disguise.
- **Stored text uses real names (`storeCheck`) and `[id|disguised]` memory markers.** Facts, memories, and Remember cards instruct models to always write people by their real name (never copying disguises or `unknownAs` labels into storage). On save, `storeCheck` resolves any optional `[h]` handle to the person's real name, leaves bare common noun phrases ("the guard", "the woman", "a merchant") alone, and flags known figure labels or distinctive `unknownAs` labels ("the bald smith") with a `⚠` warning and Activity log entry without ever rewriting the text. When a memory is saved, anyone disguised or fully concealed whom the memory's holder has not seen through (via `sees` or witnessing in view) is stored as `[id|disguised]`; it renders as their figure label until the holder sees through them, then as the active viewpoint's label for them, and is never shown raw to a model. The Cast editor runs the same backup check as inline `⚠` warnings without blocking Save.
- **Figure label and disguise (M3d slice 2).** At full concealment the name portal shows the figure label instead of the name ("a bulky shrouded figure"), in the prompt and in what it masks. If the player already knows the person and **witnessed** the concealment begin, the name stays with the figure word: "Hesk, shrouded". Witnessed means the clothing change that began their current run of full concealment (they were below full before it) committed while they were in the player's scene. It stays in effect across scene changes until that run ends (they drop below full); putting it on again counts only if the player sees it. Switching which garment is outermost while they stay at full does not restart the run: robe on in view, a cloak over it, the cloak off again, and they stay "Hesk, shrouded"; a run that began unseen stays masked however the outer layers change. Concealment already in force from their file, a change made while the player was away, or an off-screen redress was never witnessed, so the figure label masks even a known name; taking off a glove while already shrouded does not start a new one. `appearance.disguise` (Cast editor: Disguise, 80 characters) is an explicit label that overrides the computed one at any level ("a palace guard"; a disguise is never "in view": it is only known when the author sets it, so it masks even a known name). The Cast editor takes height as feet and inches (5'11", or whole inches) and saves whole inches; the inspector shows a Concealment row (level, body share, face), the Figure label and what Reads through (height as "about 6'2\"", size, build, gait). Core headwear adds a **blindfold** (opaque; the wearer cannot see through it) and a **mesh eye-veil** (the wearer sees out, no one sees in): either with the full veil robe is full concealment.
- `GET /cast` lists the cast files (`worlds/<world>/cast/*.json`) with problems and the world's places. `POST /cast/save {npc, original?, original_file?}` writes one record from the map's Cast editor: the id must be a slug and free (unless it is the record's own), every place must exist, and a rename moves the file. `POST /cast/delete {id | file}` removes one. Both are stateless and return 422 / 404 with a `detail` message.

## The WorldScrawl window (map)

A second window, served by the plugin, that shows the map of the chat you're playing.

**Open it** with **Open WorldScrawl GUI** in the WorldScrawl settings panel, with `/ws-map`, or by going to
`http://127.0.0.1:8000/api/plugins/worldscrawl/ui/` (use your own SillyTavern address and port) in another tab.
It has to be on the same address as SillyTavern, in the same browser. Keep the SillyTavern tab open: that tab
tells the window what's happening.

- **Top bar** like SillyTavern's. For now it has one window, **Map**; more (world browser, editor, character)
  come later. Open windows fill the space below the bar. They sit side by side in a wide (landscape) window and
  stack in a tall (portrait) one.
- **Colours** follow your current SillyTavern theme. They update when the chat does. If SillyTavern isn't
  connected yet, the window reads the theme from your saved settings, and falls back to a dark theme.
- **Live.** Every time the chat changes (a move, a door, a dig, a swipe or delete, a different chat), the
  extension sends the chat's world, location, the places stood in and seen, the revealed and open doors, and
  the chat's changes on a browser `BroadcastChannel('worldscrawl')`. The window asks for that when it opens.
  If no WorldScrawl chat is open, it says so.
- **Play-mode map: only what this chat has discovered.** It shows rooms you've stood in (solid), places you've
  only seen (dashed outline, no exits of their own), and the chat's dug exits. An exit whose destination you
  haven't found (a hidden or obscured door you haven't been through) is a small "?" stub with just its label.
  It never shows where the exit leads. Closed doors are dashed lines. Your room has a highlighted border, and the
  map centres on it whenever you move. Colours group rooms by building or area.
- **Layers.** The map has three levels. **World** shows one node per region, joined where regions connect.
  **Region** shows one node per area (subregion: a building, a street, ...), joined if any exit links them.
  **Area** shows that area's own rooms, plus small "→" nodes for the areas right outside it. The map opens on
  the area you're in and follows you when you move. The **breadcrumb** in the top bar (World › Riverton › The
  Drowned Rat) goes back up. **Double-click** an area node, or click it and press **Open …** in the side panel,
  to go down. The discovery rules apply at every level: only areas and regions you've found are shown, hidden
  exits don't link anything until revealed, and places you've only seen don't give away where their exits go.
- **Layout.** Organic and branching. Linked places pull together. Compass exits (north, east, up, ...) only nudge
  the direction; other exits (in, back, window, ...) don't. It is worked out from the data, so it works for any
  world, and it's the same every time for the same map. It starts from the layer's entrance, using the same
  `entrance` as travel: in an area, its entrance room (default its first room); in a region, the area holding the
  region's entrance (default its start); in the world, the start region. If that isn't discovered yet, it starts
  from the most connected place (lowest id on a tie). It branches out from there. The positions of each layer are remembered in the browser, so rooms don't jump
  around when new ones appear. A room with a `pos` (`{"x": 0, "y": 0}`, in link lengths) is pinned there.
- **Controls.** Drag to pan, use the wheel or a two-finger pinch to zoom, and click a room to see its name,
  description and exits in the side panel. **Centre** jumps back to where you are (and its area).

Optional world-file hint, ignored by the game itself: `"pos": {"x": 2, "y": -1}` on a location (numbers; anything
else is an error).

### Cast (NPC browser and editor)

The **Cast** button turns the side panel into the cast browser: search by name, id or who (`identity.gist`), and filter by place
(room, subregion or region), status (in the cast files, only in this chat, or broken) and starting disposition.
Clicking a room on the map filters by it; a place in a record jumps to it on the map. People markers on the rooms
show where everyone is now (with a chat open) or every scheduled place (without one); the legend's checkbox hides them.

The open person uses the same tabs as a place. **Resolved** is the live card only: each row says where that
live value came from (`cast file`, `message #N`, `effect: …`, or `pending rebuild`). Personality comes from the
folded card when a chat is open. Looks, Body and Outfit are the current appearance; while a rebuild is pending
the row says so. The file's original text stays on **Raw**, not as a second Resolved row. Facts from this chat
show on Resolved with the message that stamped them. The live schedule stays under that card (← now, card versus
this chat, follow, stay and found). **State** is where they are and why (rolls, following, staying, found, relationship, memories, scene) plus
the old "In this chat" block. **Raw** is the cast file, or the played record when there is no file. **Warnings**
lists loader problems. **Changes** lists stamps, each linked to its message.

Selecting someone outlines their current place and schedule stops on the map. With a place selected, **Who's here**
lists who is there now and who should be but is not, with the reason (another schedule entry, a might-be-at block that
rolled somewhere else, following someone).

**Might be at.** A schedule entry with `might` instead of `place` is a time block with options and odds:
`{ "might": ["riverton:streets/market_lane", "riverton:general_store/shop", "nowhere(80)"], "activity": "running errands", "from": "10:00", "to": "12:00", "wandering": false }`.
An option is a room, an area (a subregion like `riverton:streets` or a region, which picks one of its rooms), a stub place
or plain words (off the map), or `nowhere`. A `(N)` after an option is its percent; options without one split what is left
of 100, a total under 100 leaves the rest as nowhere, and over 100 breaks the entry. An option that is not on the map yet (a room
that will be made in play) is kept: its share is away until the room exists in this chat's map, and then the roll can
place them there; if no option exists yet, the whole block is away. Either way the file loads, with a note. `from` and `to` are required, and the
block only applies inside its window (it beats an overlapping entry, which gets a load note). A normal block rolls once
when it starts and that answer holds for the whole block; `"wandering": true` moves them every 15 to 60 minutes, each
stretch rolling its own place. Every roll is seeded from the person, the entry and the actual start time, so swipes and
reloads never change it. Someone in your scene stays until the block ends.

**Finding someone: `[find] Name`** (or `/ws-find Name`). Use it when you really want to talk to someone
who wanders. Nothing is rolled:
- **Already in your room** (where Who's here and the cast panel put them): nothing changes; a notice says they are right here.
  This is a command: there is no reply, and your message is hidden (ST's own hide; the eye button shows it again).
- **Somewhere on the map this block, and your room is one of the block's options** (a room the entry names, private or
  not, or a public room of an area it names, on this chat's live map): they come to your room and stay there until the
  block ends, then their schedule carries on as usual. On a wandering block they stay through every stretch. The narrator
  is told they have just come in.
- **Nowhere or off the map this block** (a wandering block: this stretch), **your room not one of its options**, an
  **is at** entry anywhere else (including asleep off the map), following someone else or told to stay elsewhere: they
  can't be found, and the message says why. The narrator is told, right after your message, that you look but do not find
  them and that they do not appear in this reply in any form (plus who they are, when you know their name). A name that
  matches no saved person is a failed command: a notice, no reply, your message hidden.

Adjacent blocks each roll on their own, so their chances add up: three back-to-back hourly rows at 20%, 50% and 20% give
roughly a 70% chance of meeting them at some point in those three hours (1 − 0.8 × 0.5 × 0.8 = 68%). There is no gradient
or peak shorthand: to make someone likely across a span, write one block with the odds you want.

An area option never lands in a **private** room, unless that block is set to **Anywhere** (`"anywhere": true` next to `wandering`, or the Anywhere box in the cast editor; there is no model pick for it). Rooms are public unless `"private": true` is set on the room, its
subregion, its region or `world.json` (the nearest level that sets it wins, like `expandable`); a schedule entry that names
a private room still puts them there. If an area has no public room, that share is away, with a note in the inspector. With Anywhere, a block holds private rooms as options too, so `[find]` and Who's here list them there; an `anywhere` block with no area option loads with a note.
Rooms made in play whose name ends in bedroom, bedchamber, quarters, cottage, apartment, bath, privy or cell start private
("Guest Bedroom", "Servants' Quarters"; not "Bath Street" or "Old House"). In the map editor, **Private** on a room or
area (`set_private`: `true`, `false` or `inherit`) sets it.

In the Cast editor each schedule row is **Is at** or **Might be at**, and has one "where" slot. On the map it holds the
place chooser, shown as `Display Name - engine:id` (click the id to select it for copying). With **Off the map** ticked it
holds an **Off-map place name** and a **Near area** instead. A Might be at row holds a list of picked places: **Add place…**
opens the map so you can pick rooms, areas and regions (several per trip; press Done), **Add off the map…** adds a stub
place or plain words, **Add Nowhere** adds nowhere, and each one has a percent box (blank: it shares what is left of 100).
"Type it instead" shows the same list as text ("Market Lane, General Store, nowhere(80)"; names are matched to places, or
type the address). Each row also has From/To, importance and the **Wandering** and **Anywhere** checkboxes. A row you did not
change is saved exactly as written. Over 100%, a name two places share, a bad option or missing times block saving; an
overlap with another entry, a place listed twice (the shares add up), an option not on the map yet, a room that only exists
in this chat (in the cast file editor) or a single-word off-map option (probably a typo) is shown as a note and does not.

**Remember** gives the new person a daily pattern. Once the card is ready, one small question picks it: **day shift**,
**night shift** or **passing through**, plus a job (a nearby room or an area, or a few words for a place off the map), a home
(a room, or a few words for a place off the map) and up to three favorite public spots. The card shows "Working out a schedule…", then the result ("Day shift at Forge
(08:00–17:00), home off the map; free time around Market Lane"), or "Couldn't decide, so passing through".
**Check schedule again** asks only that question again. **Edit** adds Pattern, Job, Home and Favorites boxes (a room or
area by name or address, or `offmap: the tannery`); Approve edited reads them against this chat's map with no model call,
and a bad name shows on the card. The game expands the pattern; the narrator never sees it:

- **A job may be an area** (a building or district, for someone whose work moves them around it): the work blocks become
  100% Might be at blocks that wander the area's public rooms, "around Brask's Smithy" on the card. A one-room area is
  not turned into a room job (it stays an area, and picks that one room). A room and the area holding it with the same name
  (a one-room smithy) read as the area. An area with no public room is an error for the model's pick (it is asked again),
  and only a warning on a typed Job, which saves; set **Anywhere** on those blocks in the cast editor to put them in its
  private rooms. Areas with no public room are not offered to the model.
- **Day shift:** at the job 08:00–12:00 and 13:00–17:00; home 17:00–18:30 and 20:00–08:00; lunch 12:00–13:00 at the
  favorite spots (30% in all); evening 18:30–20:00 wandering the spots (40% in all).
- **Night shift:** at the job 18:00–22:00 and 23:00–03:00; home 03:00–14:30 and 16:00–18:00; a break 22:00–23:00 at the
  spots (30%); afternoon 14:30–16:00 wandering the spots (40%).
- **Passing through** (also the fallback): one Might be at block, 50% at the place you met, from an hour before to an
  hour after the hour you met; at home from 20:00 to 07:00 outside that block; about their own business the rest of the day.

With no favorites, the spots are the area of their job (or of where you met). If you met them during one of their
free-time blocks somewhere the spots don't cover, that place joins that block's spots, so they can still turn up where you
met them. A home the model gets wrong is simply off the map (a typed one must be right). It works in a room made in play too (it uses
this chat's map). After Approve the kept "schedule" note has Edit (the same four boxes) and Undo.

Two read-only views are recomputed from the chat: **What the narrator was told** (the exact `{{npcs_present}}` and
`{{npc_focus}}` text for the latest reply, or one you pick, with who was listed, at which detail level, and which
memories went in) and **Not saved yet** (names the story repeats that nobody has saved, with their reply count
against the Remember card threshold of 3, and any "no" for the scene).

**Edit**, **Edit schedule** and **Edit outfit** sit in the header, like Edit place. They are disabled with no chat.
Each opens its own form in the pane and stamps only this chat. **Edit** is the person without their schedule and
outfit: identity, looks, engaged detail, background, relations, secrets, facts and this chat's memories. The appearance
fields start from the base, the file plus lasting changes, and the narrator's current text is shown beside them,
read-only. **Edit schedule** is the schedule editor on its own (the same entries, checks, Save and Cancel), and its
changes stay in this chat. **Edit outfit** is the outfit editor on its own: the worn items (grouped by layer, up/down
and drag to reorder, the paper doll), carried items and the outfit note. Submit diffs the form against that opening seed
and stamps only what changed, on the latest message, so a personality edit does not copy a temporary transformation
into a fact or overwrite an effect that arrived while the form was open. Each form saves only its own fields, so
saving Edit never touches the schedule or outfit, and saving Edit schedule or Edit outfit never touches anything
else; a problem in a field a form does not show never blocks its Save. Cancel drops that form's draft and goes back
to the person. Removing a fact or memory cannot be stamped; turn its stamp off in the chat instead. Worn and carried
items cannot be stamped in a chat yet (the review says so); write them to the cast file with Update or Save as new.
In the cast file forms (Save as new, Update, New person) the outfit section has **Roll outfit**: it asks `POST /catalog/roll`
for a whole outfit from the world's catalog and style preset (`outfit_style`, `outfit_tags`), seeded by the form's id, and
puts it in the worn rows, the paper doll and the warnings. An optional tags box adds context tags (`class:noble climate:cold`).
Nothing is saved: edit the pieces, **Roll again** (the next reroll of the same seed), or Cancel. A refused or empty roll
leaves the rows as they were and says why. It is not in a chat's Edit outfit, since worn items cannot be stamped there yet.

**Redressing off-screen (M3b slice 3).** Clothes have no timers: a clothing change in a scene (the tracker's outfit
action, a change to the outfit note or a worn item) lasts until it is changed again, and putting clothes back on or on
different clothes is the same outfit action. When the player's next message is sent, anyone with such a change still in
force who is **not** in the player's scene is redressed into their base outfit (the cast file's, plus this chat's own Cast
pane edits) if the game day is later than the day of their last clothing change, or of the last message they were in the
scene after it, or if their schedule entry changed since then (a new shift, a might block). Someone with the player is
never redressed, even if midnight passes in the scene. The redress is an `npc_redress` stamp on that player message
(listed in the Cast pane's Changes as "dressed again off-screen", no card), so swipes, regenerating and reloading
replay the same clothes; changes after it count as usual, and a temporary clothing change it cleared posts no expiry.

**Save as new NPC**, **Update <name>** (only when lasting play differs from the file) and **New person** write a cast
file. Each opens an authoring form seeded from the base plus lasting chat changes, not from the resolved card, so a
temporary transformation is not baked into the file. Confirm shows exactly what will be written. Create does not
stamp the chat. **Delete** removes the file only; the confirm says chats keep their stamps. **Make this permanent**
(on State and Changes) still writes a found room into the base schedule.

The forms follow the v2 cast file (`docs/npc-design.md`, *The card: the v2 cast file*), in sections by tier, each with a
"fed when" caption: Identity (name, pronouns, kind, role, who; always fed), Looks, Engaged detail (age, size, height,
build, gait, feature rows, mark rows with an area, notes, worn and carried items as plain rows, outfit note, manner,
speech, says), Background (wants, memories from before the game), Relations (toward the player, then rows for others with a cast-id picker,
attitude, reason and bond, and a **knows** box for how well this person starts out knowing that other one (blank, `unmet`, `met` or `named`; blank means the default: an authored relation means they know each other by name) (in a chat's Edit the rows show this chat's attitudes: changing one stamps a dramatic change; a **Knows you** box sets how well they know the character you play, and a **<your character> knows them** box sets how well your character knows them); a row about another person reaches the narrator when that person is here and this one is engaged, when your line or the last reply names them the way you know them (an unknown name stays masked: their real name is no trigger), and every row when the talk goes deep), Secrets (truth, cover, and in a chat's Edit a **Known to** multi-pick showing which characters have learned each secret in this chat), Facts (each with a core box, with a tooltip saying what core means: core facts feed at T2 whenever engaged; non-core facts feed in focus, on `[lore]`, or when an exchange names someone the fact names through the name portal) and Schedule. The cast file forms (Save as new, Update, New person) are one whole form with every section, the outfit and the schedule included. Every list entry is its own bordered card with its ✕ leading on the left of its text boxes (the core box next to it on a fact). A field the Remember
card made up shows ⚠; Confirm clears the mark. **Update** has an **Include this playthrough** box, off by default:
this chat's memories and attitudes are written to the file only when it is ticked. Update and Export write the lasting look, features, marks, worn and carried, never a temporary change. A second box, **Include active effects** (off by default), also writes the temporary changes in force now as a separate `activeEffects` list with the time each has left; the base stays lasting only. Reading a file with that list into a fresh chat restores them as temporary effects that run out on their own and never merge into the base. A file without `"schema": 2` is
refused with an error naming the file; there is no converter.

A person's **Narrator preview** tab (in a chat) shows what the narrator is given for them as present in the background, engaged, in focus and in deep focus, how concealment and the secret-identity line change it, and a rough token count per view (for information only; nothing is trimmed or capped). It can also show them as if the player did or did not know their name, and a **Viewer** picker shows them as another cast member knows them (the current protagonist by default).

Person appearance cards from the tracker come one per person per field: a **Body** card and an **Outfit** card, each asked only its own field, with the other field shown to the model for reference only. "Did not change" is judged per field: a field whose text is the same as now, or that has no text and a change line that says nothing ("looks"), is dropped with a note in the Activity log ("the outfit did not change"). A warning appears only when every field of the change was dropped. When one card is decided (Approve, Discard, Turn off/on, Undo), the person's other pending cards (on that message or another) show the new text at once; one is asked again ("Preparing…") only when its own field's text changed. A kept card's Edit and Save buttons name its own field.

The Cast summary's Schedule is the live one for this chat: the card's entries with this chat's edits folded in, found rooms in place of a where-label ("found here this chat"), and any follow/stay on top. Rows from this chat are marked, the entry in force is marked "← now", and it redraws whenever the chat's stamps change. NPC checks (found, follow/stay, near, might picks, people here) all read the chat's live map, so a room discovered in play counts. "Make this permanent" refuses a room that only exists in this chat; save the room to the world first (Save world in the settings, or `/ws-save-world`).

Apart from the Cast editor (and its In this chat stamps) and the editor mode below, the window only reads. It never changes the chat. Room data comes through the normal
`/rooms` and `/doors` endpoints, so it follows the same rules as the extension. Plugin files changed, so
**restart SillyTavern** after updating to get the window.

## Prompts and the Prompt Editor

Every prompt WorldScrawl sends to the model lives in `plugin/prompts/default.json` (61 entries), plus a `placeholders` dictionary (a plain-English description of every placeholder; when a value comes from a fixed set of engine words, like `{{verb}}`, the description lists them) and a `groups` list (`id`, `title`, and `flow`, a plain description of how the group's prompts are used). Each has an `id`, a `title`, a `description`, the `group` it belongs to, optional `piece: true` (a small fragment) and `locked: "reason"` (the game depends on its wording), the `text` (a plain string; `\n` is a line break) and its `placeholders`. A placeholder is written `{{name}}` and is filled in by the game when the prompt is used; `generated` ones (like `{{edit_types}}`, the list of map edit types) are built by the game and can't be edited, and `optional` ones may be left out. Filling is done once: text that goes into a placeholder is never filled again. A test checks that the built-in prompts give exactly the same text as before they were moved into the file.

**Tools > Prompt Editor** (in the map window) edits them:

- **Profiles.** The picker at the top chooses the profile in use; New, Duplicate, Rename and Delete manage them. **Default** is the built-in text and is read-only: start typing on it and you're asked to make a profile first. A profile keeps only the prompts you changed (its overrides), so it picks up later improvements to every other prompt. Profiles are saved per SillyTavern user in `<user folder>/worldscrawl/prompts.json`, so they survive restarts and updates.
- **Groups.** At the top, **Writing style** (open by default) holds the prompts and lines that shape the prose itself: how Narration describes a move, a trip, a door or looking around, how Breaking through and New room behind a door name and describe a new room, how Map changes write changed descriptions, and Expand with AI. Each says which process uses it. The other prompts are grouped by the job they do: Pick one option (the shared base for pick-one questions), Player intent, Breaking through, Looking, Doors, Narration, Map changes, New room behind a door, and Expand with AI. The other groups start collapsed; click one to open it. Its header shows how many prompts it has and how many you've edited, and the top of the group explains in plain English how its prompts are used, step by step. Each prompt's description says which step it is (for example "Step 2 of 5: …"). Searching opens every group.
- **Placeholders.** Hover a placeholder to see what it means, or open "What the placeholders mean" under a prompt for a small table. `{{party}}` is who is travelling (the "Who moves" setting, e.g. your persona name, or your persona and the character); its old name `{{who}}` still works in saved profiles.
- **Pieces.** Tiny fragments that get slotted into bigger prompts (a retry note, a field label, a short added sentence) sit in a collapsed "Pieces" list at the bottom of their group.
- **Locked prompts** 🔒. Everything outside Writing style is locked, because the game reads the model's answer back (a fixed word, an option key, a JSON format) or relies on the instruction (the narrator's rules and hints). Locked prompts are still shown in full, with the padlock and a one-line reason, but the text box is read-only. **Debug > Unlock locked prompts** (off by default) makes them all editable if you really want to.
- **Each prompt** shows its title, what it's for, the text (drag the corner to make it taller), and its placeholders. **Submit** saves; **Undo edits** goes back to the last saved text; **Reset to default** drops your change. Changed prompts are marked "● edited". If your text drops a placeholder the game needs, you're warned and asked before it saves.
- **"Default changed since you edited this".** Each saved change remembers the default text it was based on. When an update changes that default, the prompt shows this badge; open it to see a diff of the old and new default, so you can carry the change over.
- **One tool at a time.** Clicking the map (or another window button, Editor, or another Tools item) closes the open tool. If the Prompt Editor has edits you haven't submitted, you're asked "Discard unsaved changes?" with **Save** (submit them all, then switch), **Discard** (switch) and **Stay**.
- Saving takes effect right away in SillyTavern (no reload).

Server routes (under `/api/plugins/worldscrawl`): `GET /prompts/active` (`{profile, prompts: {id: text}}`), `GET /prompts` (everything the editor needs), `POST /prompts/select {profile}`, `POST /prompts/profile {action: new|duplicate|rename|delete, name, from}`, `POST /prompts/override {profile, id, text}` (saving the default text removes the override), `POST /prompts/reset {profile, id}`.

## Tools > Garment wizard

The garment catalog has its own tool in the map window's **Tools** menu (it is not part of the Cast editor; the Cast pane's **Edit outfit** only picks garments). It lists every garment the world has, with where it comes from: a pack (e.g. core), **world** (a custom garment saved in `worlds/<world>/catalog/garments/<category>.json`) or **override of <pack>** (a world garment that replaces a pack garment by id). Search by name, alias, id or category, and filter by source and category.

**New garment** or a click on a garment opens the form: name (the id is made from it until you edit the id), aliases, category (the garment file), an optional note, the layers (worn at one of them, or taking all of them at once like full armour), strict, transparency and tightness, the zones it covers picked on the paper doll (plain zones only, never groups; region headings and Symmetrical are shortcuts), and tags by facet (class, role, climate, era, genre, formality, cost, cut, faction, region, family, style, plus free tags) as chips with the values the world already uses offered. Every edit is checked live and the problems are listed under the form; Save stays off until there are none.

- Saving a pack garment keeps your version as this world's override (the pack file never changes); **Delete override (restore pack)** brings the pack garment back.
- Changing a world garment's id renames it; renaming an override brings the pack garment back under its own id, so the new names may not reuse the pack garment's id, name or aliases.
- **Copy as new** starts a new garment from the open one.
- After a save or delete the Cast pane reloads the catalog, so the garment is in **Edit outfit**'s garment picker right away (an open form included). Closing the tool with unsaved edits asks first.

## Menus: Tools and Debug (adding a tool)

The map window's top bar has a **Tools** menu right after "WorldScrawl" and a **Debug** menu at the far right. Both are built from lists in `plugin/ui/app.js`:

```js
export const TOOLS = [
    { id: 'prompts', label: 'Prompt Editor', open: () => openToolView('prompts', 'Prompt Editor', body => promptEditor(body, io)) },
];
export const DEBUG = [
    { id: 'show-edit-messages', label: 'Show map edit messages', toggle: true, checked: () => ..., set: on => ... },
    { id: 'reveal-map', label: 'Reveal map', toggle: true, checked: () => ..., set: on => ... },
];
```

An item is an action `{id, label, open()}` or a toggle `{id, label, toggle: true, checked(), set(on)}` (shown with a checkmark when on). To add a tool, add one entry to `TOOLS` whose `open()` calls `openToolView(id, title, build)` from `plugin/ui/menus.mjs`: `build(body)` fills the view, which takes over the whole window under the top bar with the same title and **Close** button as every tool. `build` may return `{onClose}`; returning `false` from it keeps the tool open (the Prompt Editor uses this to ask about unsaved edits).

Debug items:

- **Show map edit messages** (setting `showEditMessages`, off by default). Off: the hidden chat messages that carry map edits are shown as a thin collapsed bar. On: they're shown as full messages with their list of changes open.
- **Reveal map** and **Reveal names** are per-chat debug switches with a checkmark, the same as `/ws-reveal all` / `/ws-reveal off` and `/ws-reveal names` / `/ws-reveal names off` in the chat open in SillyTavern.

## On/off per chat

WorldScrawl is switched on or off **per chat**, so WorldScrawl chats and normal chats can sit side by side. The choice is saved in the chat's metadata (with the chat; swipes don't change it). Use **Enabled in this chat** at the top of the settings panel, the **Enable/Disable WorldScrawl for this chat** entry in the Extensions (wand) menu next to the chat input, (it follows the current chat when you switch chats) or `/ws-on` / `/ws-off` (these work even while it's off). A chat with no saved choice is on if it already has WorldScrawl stamps (older chats), otherwise it follows **Enable in new chats** (global, default off).

Off behaves as if the extension were uninstalled: every prompt injection is cleared (world state, after-message reminder, tool nudge), map tools are unregistered, footers and notice buttons are hidden, and every event handler does nothing (no intent questions, no server calls, no stamps, no greeting stamp, no missing-room notice, no swipe/delete fix-ups). Other `/ws-` commands answer "WorldScrawl is turned off." Nothing already stamped is changed or removed, and other settings stay editable. Messages sent while off just have no stamps (the location carries forward). Turning it on does exactly what loading the chat does: rebuilds from the stamps, re-renders footers and re-injects the world state right away. A chat that has never been on gets its world and start location stamped on the greeting (message 0) when it's turned on, the same place a new chat gets them.

## Worlds

Every folder in `worlds/` with a `world.json` is a world; its id is the folder name (letters, digits and dashes only). `worlds/riverton` (the former `world/` folder) is the default world (`WORLDSCRAWL_DEFAULT_WORLD` changes it; `WORLDSCRAWL_WORLDS_DIR` points at another worlds folder; the old `WORLDSCRAWL_WORLD_DIR` still serves one folder as world `default`). `world.json` may have an optional `"name"`. Each world has its own map version. Saved worlds other than riverton are ignored by git.

- The extension's room cache is keyed by world and address (never shared between worlds), it resolves a chat's world (stamping a new chat's world from the current "World for new chats" setting) before its first room request, and it always sends `?world=` once the default world is known.
- Every map endpoint takes `?world=<id>` (default world if omitted). Bad ids are rejected (400), unknown ids are 404.
- The server rescans the worlds folder on every `GET /worlds` (and when asked for an unknown world), so worlds added, edited or deleted by hand show up without a restart. A world that's gone answers 404 with `{"detail": {"error": "world_not_found", "world": id}}`.
- `POST /open-folder[?world=<id>]` opens the worlds folder (no id) or one world's folder in the system file browser (Explorer on Windows). It takes only a world id, never a path, and refuses anything outside `worlds/`. The settings panel has **Open worlds folder** and an **Open** button next to the world picker.
- **Missing worlds:** if a chat's world folder is gone, the chat uses the world it was saved from (the switch stamp's `from`, if that still exists), else the default world, and posts one notice in the chat with buttons to move the chat onto another world (stamped as a switch on that notice; delete it to undo). Stamps are never changed. The picker drops deleted worlds and "World for new chats" resets to the default if its world is gone.
- `GET /worlds` → `{default, worlds: [{id, name, start_region, start, map_version, has_knowledge}]}`.
- `GET /worlds/{id}/knowledge` → `{knowledge}`: the saved chat knowledge, or null.
- **Living saves:** `world.json` may have `"living": true|false` (strictly a boolean; anything else fails at load). Missing or false = pristine/protected (riverton has `"living": false`). Every saved world gets `"living": true`. Saving under the name of an existing living world saves over it; a protected world is always refused. Saving over is safe: the new version is written to a temp folder and swapped in, and exactly one backup of the previous version is kept in `worlds/.backups/<id>/` (dot-folders are never loaded or listed). When the chat is on a living save, the Save box offers that world's name, so a blank save goes over it; typing a new name branches a copy; the generated default is used only on a pristine world. Saving over the chat's own current world needs no confirmation. Saving over a *different* living world needs confirmation: the panel's Save button asks in a popup; `/ws-save-world` has no popup and refuses with "Add overwrite=true to save over it." (`/ws-save-world overwrite=true <name>` saves over it; the API's `overwrite: true` does the same and never applies to protected worlds). Saving over the world the chat is on always stamps a rebase on the save message (whatever the switch toggle says), so earlier changes aren't replayed twice.
- World names: the name is stored exactly as typed in the world's `world.json` (`"name"`) and shown everywhere (picker, toasts, the "[Engine: world saved as "..."]" message, the world-switch toast). The folder id is a readable slug made from it ("My Riverton!" → `my-riverton`). A typed name equal to an existing world's name (ignoring case and surrounding spaces) saves over it if that world is living and is refused otherwise; if only the folder slug is taken, `-2`, `-3`... is added. Leaving the name blank saves under exactly the name shown in the Save box placeholder: "<base world> - <character> - <Mon D, h:mm AM>" (refreshed when the panel opens, the chat changes and after each save; `/ws-save-world` with no name uses the same default). Generated names never get refused: a clash adds " (2)" to the name and `-2` to the folder (`riverton-desirae-oct-19-2`).
- `POST /worlds/render {base?, name?, auto?, id_hint?, id?, changes: [...], knowledge?: {location, stood, seen, doors}}` writes a full new world folder (`id` = exact folder id, refused if taken; normally omitted so the server picks the slug): the base world's files with `changes` applied, in the normal hand-written format (no derived data). It's loaded right away. It never replaces anything: an id that already exists (any world folder, including riverton; compared case-insensitively) is refused with 409. With `knowledge` it also writes `knowledge.json` next to the region files (entries that don't exist in the new world are dropped).
- `POST /move` and `POST /travel` accept `changes` (this chat's world changes), applied for that request only.
- Change types (`plugin/changes.mjs`; anything else is rejected): `{type: "add_exit", from, direction, to, description?}`, `{type: "remove_exit", from, direction}`.

**Per-chat world state** lives in message stamps (the server never stores gameplay state):
- A new chat stamps its world (`{id, version}`) on the greeting, taken from the "World for new chats" setting (default: the server's default world). Chats with no world stamp use the default world. If the server's map version differs from the chat's, a warning (and one toast) is shown, but nothing is blocked.
- `/ws-dig <dir>[/<returndir>] <known place>`, `/ws-dig <dir> new <name>[: description]` and `/ws-removeexit <direction>` post a short system message ("[Engine: a passage north to Village Square was opened (back: south).]") carrying the change. Deleting that message undoes the change.
  - Digs are two-way: the return exit is the opposite for north/south/east/west (and diagonals), up/down, in/out, otherwise `back`; `dir/returndir` overrides it. Refused if either side already has that exit name. `oneway=true` makes only the exit from here.
  - `new <name>` creates a new room in the current building/area (generated unique id), saved into the region file by Save world.
- **Narrative digging** (typed moves): "I smash out the window" can open a new exit. The intent check has a `new opening` choice (offered only when the message uses a breaking-through word or phrase: smash, break/broke, burst, bash, blast, shatter, breach, dig/dug, carve, hack/cut/punch through, kick in/down/through, knock down/through, tear down/through, make/open a hole; bare "tunnel" or "hole" don't count, and a stray "new opening" answer is handled like any other unreadable answer). Then **one** JSON question (`dig.question`), on the same connection as the intent check: the rooms up to 3 steps away over the map are listed as short keys (nearest first, max 12; name, area, first sentence of the description only, never which door leads where), plus a new place where new rooms are allowed (`"expandable"` not false). The answer is `{"existing": key}` or `{"new": {"name", "description"}}`, plus `direction` (the opening's name from this side, not already used), `return_direction` (default "back", not already used on the other side) and `then`: `stay` or `go_through`. Only a clear "stay" keeps the party where they are; anything else moves them through in the same turn. A bad answer is asked once more with the error. An existing place gets the linked exit pair (a `dig` change); a new place is made with the same `create_place` edit the editor and discovery use (a `patch` change, engine-made id).
  The change (and the move, if any: dig first, then location = destination, which makes it discovered) is stamped on the player's message, like a move: swiping/regenerating the reply keeps it; deleting the message undoes it. If no answer fits, nothing changes, a notice says "Nothing gave way", and the narration is told the attempt failed.
- **Looking** (typed moves): the `look` choice is offered when the message uses a whole word like look/peer/peek/gaze/glance/listen/watch/see. Then small pick-one questions (keys, 2 tries each): *What is the player looking at or listening to?* (`around`, the room's exits keyed by exit name, never an unrevealed hidden exit, plus `window`: out a window or opening with no exit). An open (or opened) exit shows the room beyond; a closed one asks what they do at it: `listen` = a faint hint only, `peek`/`open` = the door is opened (stamped) and the room shown, `look` = just the closed door; `none` or an unrevealed obscured exit shows nothing. A window uses the location's `views`, else an earlier view link, else asks *Which place can they most likely see?* from the nearby-room list (`POST /nearby`) and stamps a `view_link` change so the same place is seen next time (Save world writes it into `views`). The party never moves. Seen places are known for "I go to X" when a route through visited rooms exists; routes and fast travel only pass through rooms the party has stood in.

- **Save world** (`/ws-save-world [switch=false] [knowledge=true] <name> [--knowledge]`, or the settings button) renders the chat's world plus its changes into a new world. Map changes are always baked in. **Pristine** (default) writes no knowledge, so new chats start fresh at the world's start. **Include this chat's discoveries** ("with knowledge") also writes `knowledge.json` (places stood in, places seen, revealed doors, current location as the start). A new chat on that world seeds those from it on message 0 (seed + later stamps; swipes can't remove the seed).
- **Rebase:** every save posts a system message ("[Engine: world saved as \"Name\". This chat now uses it.]"). With switch on (default) that message carries a rebase stamp `{id, version, rebase: true, at, from}`. From then on the chat is built on the new world and only changes stamped after that message are replayed (earlier ones are baked in). Locations, known places and revealed doors keep working (same addresses). Deleting or swiping away that message puts the chat back on the previous world with its changes.
- Missing rooms, exits or doors in stamps (e.g. edited out of the map) are skipped with a console warning. If the current location itself is gone, the party is put at the world's start with a short system notice (delete it to undo).

## Prompt rules (for developers)

- **Pick-one questions use short text keys, never numbers.** List options as `- key: meaning` lines (`optionLines`), keys made with `keyFor` (lowercase words joined by `_`, unique; places use their name, plus the area only when two share a name) and end with "Reply with just the key.". Send them with the locked shared system prompt `pick.system` (`pickSys()`).
- **System prompts end with a shared locked base line.** `pick.base_one` (one option key), `pick.base_json` (JSON only) and `pick.base_text` (only the text) are filled into each system prompt as `{{reply}}` by `baseReply(kind)`; each call keeps only its own task line. A saved profile that replaced a whole system prompt without `{{reply}}` is used as it is.
- **Read answers leniently, retry once.** `matchKey` ignores case, punctuation, markdown and `<think>` blocks; an exact key wins, else the longest key that appears as whole words, if only one does. If nothing matches, ask the same question once more (`askValid`/`pickKey`), then give up gracefully.
- **Structured answers are one JSON call.** When a step needs several facts (Breaking through, discovery), ask for one JSON object, check it in code, and on failure ask once more with the error in the retry piece. Place choices inside the JSON use the same keys and `matchKey`.
- **New places go through the shared create-place path** (`discoverToCreate` → `/patch/preview` → a stamped `patch` change); connecting to an existing place adds one exit pair. The server stays stateless: everything is a stamp or patch on a message.
- **Style vs format.** Wording that shapes prose (how a name or description is written) goes in a **Writing style** entry (`group: "style"`, unlocked, usually a piece slotted in with `{{style}}`); the parts the game reads back (keys, JSON fields, retry notes) stay locked in their own group. A split must render the default text byte-for-byte as before (the prompt snapshot test checks this).
- **`{{party}}` reads right for one person or several.** It can be "You", a persona name, or "Ana and Hesk", so narrator lines put it in the past tense ("{{party}} looked around") or after "with" ("the reply ends with {{party}} still there"), never before "is/has/stays/looks/tries/does/was". Side-call questions say "the player" ("The player is in {{place}}."). A node test renders every `narration.*` entry with all three and fails on the bad forms.
- **Say what is true, not what is banned.** Narrator failure lines and rules give the end state with a one-word anchor ("it FAILED", "still shut", "is somewhere else") and what to show instead of a list of forbidden moves ("Show the door holding fast: … this reply ends with it still shut").
- **The narrator's facts come from entries, not code.** Every line of the facts block (location, exits, time, weather, glimpses, look results, wait, expiry, relocation and aftermath lines, the people block and its labels, the stay-put and rules lines) is a `narration.*` entry; code only fills placeholders with world data. The side calls work the same way (the tracker scrap is `npc.tracker_place`/`_weather`/`_people`/`_person`/`_done`/`_expired`). A node test replaces every entry with a marker and fails on any English left over. The map-edit op list (`change.edit_types`) and the meanings of the pick-one options are entries too (R8); only the option keys the game reads back stay in code. A second pass looks inside every placeholder value and fails on English the code built itself; what is still built in code (party, dates, durations, weather, place phrases and a few others) is on that test's queued list, each with its reason.
- **Narrator text is in-world.** Durations read in words (`durationWords`: "45 minutes", "an hour and a half", never "45m"/"1h30m"), doors as "the north door" (`doorWord`), people by their shown name with no `[pXXXX]` handle (the tracker and the `npc.who` options keep handles). The "just happened" lines (wait, expiry, relocation, aftermath, person changes that wore off) come before the stay-put line, and the rules line is always last.
- Every new prompt needs a title, a step description, its group's flow text updated, placeholders listed in the top-level `placeholders` dictionary, and a case in `tests/node/fixtures/prompt-cases.mjs`.

## Tests

```bash
node --test tests/node/
ST_SRC=/path/to/SillyTavern tests/e2e/run.sh   # headless: real ST 1.19 + fake model + Chrome (needs playwright-core)
ST_SRC=/path/to/SillyTavern E2E_SCRIPT=snapshot.mjs tests/e2e/run.sh   # prompt snapshot: every model call of a scripted chat vs tests/e2e/prompts.golden.json (UPDATE_SNAPSHOT=1 rewrites it)
```

## Movement (v0.2): the engine moves, the model narrates

By default the model never touches the map:

- Under the Exits line, when any carded NPC is with you (the same presence rules the narrator uses, followers included), a **Named NPCs present: Hesk, Maren** line lists them (by their unknown-name label if you haven't learned the name). It is display only, never sent to the model, and left out when nobody is there.
- **Click an exit** in the "Exits:" line under the latest reply, or type `/ws-go north`. The extension moves you, adds a short note ("*Knarfy goes north.*") and asks the model to narrate the arrival. The **Who moves** setting (default `{{user}}`) sets that phrase; macros like `{{user}}` are resolved by the extension before the text is used in the note, the questions to the model or the notes for the model.
- **Typed movement** ("let's head to the docks"): before each reply the extension asks the model one multiple-choice question, "Which of these exits does the player mean: south, north, none?". Only an exact answer from that list moves the party; anything else means no move. The answer can also be "stay" (not travelling) or "elsewhere" (wants a place that isn't an exit or a known place). If the answer is unreadable, a second question asks "Is the player trying to travel to a different place? yes/no"; only a clear yes counts as travel. For "elsewhere" the model isn't called at all; a game message says "You're not aware of such a place." (unknown place) or "You don't know a way to <place> from here." (known place, no allowed route), with clickable exits (shown in chat, never sent to the model). The exit back to where the party came from is marked, so "go back" works.
- **Known places**: places the party has stood in plus places seen listed as exits from them (per chat, rolls back with swipes/deletes). Typing "go to the temple" or `/ws-go Temple of the Tides` walks the shortest route through the exits, passing only through places the party has stood in and never using hidden exits, in one `/travel` request, and the model is told the rooms passed through in order and asked to narrate the journey briefly, ending at the arrival room. Unknown places can't be reached. Whether an exit reveals its destination is decided in one function (`revealsDestination`), ready for hidden exits later.
- Every turn the model gets the current location, its exits and what just happened as authoritative facts, and is told that only the game's moves take the party anywhere and to use only the listed places and exits (if a character tries some other way out, it shows why that does not work). The current time comes with a nudge to let the time of day show (**Narration: let the time of day show**) only on a move, a wait, the chat's first narrated reply, or a turn whose part of the day (morning, afternoon, …) differs from the one the previous narrator reply was written in (a wait the tracker read from that reply counts); otherwise the time goes alone.
- **Exit labels** (footer, buttons, notes to the model) come from the server's `to_label`: within the same building just the room ("back (Courtyard)"); into another building at its entrance the building ("inn (The Gilded Goose)"), except for subregions with `"label_rooms": true` (streets and other groups of named public places), which always show the room ("out (Village Square)"); into another room of another building both ("gate (The Drowned Rat, Stable)"); crossing into another region adds the region name. When the destination is just the exit's own word ("stable" → Stable, "kitchen" → Kitchens) it is shown once. Non-compass moves say where they go ("*Knarfy goes to the Stable.*", "*Knarfy goes through the gate to Market Lane.*"). Hidden/obscured exits show only their label, and the move message never names where they lead ("*Knarfy goes through the trapdoor.*" / "*Knarfy takes the crawlspace exit.*").
- **Arrival notes** name the room before the building and the way in ("User arrived in the Stable of The Drowned Rat, entering through the gate from Market Lane. They are in the Stable, not the Common Room or any other part of The Drowned Rat."), and on move/travel turns a short `[Engine: this turn ends in ...]` reminder is placed right after the player's message, because small models weigh the last lines most.
- **Building by name** ("go to the Drowned Rat") goes to the nearest known room of that building, even if the model picks the building's entrance room, unless the player named that room.
- `/ws-exits` shows the current exits.
- Movement setting (radio): "Clicks and commands only", "Clicks, commands and typed moves" (default), "Model moves with map tools (not recommended)" (the old `ws_look` / `ws_move` tools).

### Place names in typed travel

- Rooms are offered to the model as "Name (Building)", e.g. "Common Room (The Gilded Goose)". Building and region names work too ("go to the Drowned Rat"): you arrive at the building's entrance, or at a room of that building you've already been in if it's nearer (e.g. the Drowned Rat's stable, through the stable gate on Market Lane). The Drowned Rat now has a common room, upstairs rooms, a courtyard, kitchens and a stable. East Road now leads on (about two hours' walk) to a second town, **Larkspur** (`regions/larkspur.json`): a hillside spa and wool town with the Larkspur Baths, Wren's Apothecary, Hollin Dyeworks, Sable's Bindery and the Larkspur Playhouse.
- If the model answers "elsewhere" or "unclear", the extension checks your words against known places itself (case-insensitive, word-level: "upstairs" matches "Upstairs Rooms"). One match: you go there. Several: "Which one do you mean?" with buttons. Already inside the named building/region: "You're already in X." None: "You're not aware of such a place."
- Locations are cached in memory (cleared on page reload or when the server URL changes), so each place is fetched from the server once.

## For card authors: "Start your adventure"

Put `[ws-start]` anywhere in a character's greeting (or alternate greetings). WorldScrawl shows a **Start your adventure** button there instead of the marker, so the model only runs when you choose to start. The greeting's stored text isn't changed, and the button disappears once the chat has more than the greeting.

Clicking it asks **Who are you playing?**:

- The world's cast characters (those marked `playable: true` first). Picking one makes it the character you play (the same pick as *Play as* under the greeting), then sends "I look around" as your first message.
- **Play as my persona (<name>)**. WorldScrawl looks for a cast card in the chat's world whose id is the persona's name as a slug ("Wren Ash" becomes `wren-ash`; a blank persona name counts as "User"). If there is none, it makes one as a new playable cast card: the persona's name, its description's first sentence as the gist, and the description sentence by sentence as facts. If a card with that id already exists, it is picked exactly as it is and never edited, whatever the persona says now. Either way it then picks that card and sends "I look around". Once made, a persona card is an ordinary character of the world: it stays in the cast and in the popup's list, and changing the persona later leaves it alone (a persona with a different name gets its own new card). A saved world with no cast folder gets one.
- **Cancel** (or Escape, or a click outside) sends nothing and leaves the button.

If you already picked someone with *Play as*, the button sends "I look around" straight away. Once the story is under way, the *Play as* bar above the chat input lets you switch to another cast character (or your persona) mid-chat: picking someone in another room queues the hop and sends "I look around" straight away, like the Start button, so the new character's scene is shown at once; picking someone in the same room queues a pending hop ("Hop to <Name> on your next message" with a Cancel button), applied on your next message. Either way that message stamps `ws_control` for the new character, holds the old character where they stand with `npc_stay`, and gives the narrator a one-time `narration.hop_note` for that turn.

**Director mode (no controlled character).** Pick **Director** in *Play as* under the greeting, in the Start popup, or in the mid-chat *Play as* bar (or leave the chat with no control stamp). In Director mode the narrator receives real names throughout (`Hesk (disguised as a bulky shrouded figure):` for disguised characters), the `narration.director` instruction, and the same per-character **Who knows what** notes without identity lines or a player character. Your lines are labelled `Director:` in the narrator and tracker prompts, no first-meeting attitude question is asked, Remember leaves starting attitude unknown, moves and `[name]` must name who (e.g. `Mara goes [move] north`, `[name] Mara learns Hesk`), and the map centres on the place of the last story move. You can also preview any character as **Viewer: Director** in the Cast pane's Narrator preview.

**Status, conditions, and agenda (P6/M6b).** Each character has a `status` (`alive` by default, `dead`, or `missing`, with an optional `statusReason`), temporary `conditions` (e.g. `unconscious`, `asleep`, `deafened`, `gagged`, `bound`, `injured`, with optional `lasts` in minutes and `cantHear` override), and a short-term `personality.agenda`. Dead and missing characters are never scheduled as present, cannot follow or be `[find]`-ed, and appear as status absence lines when they belong at a room. Active conditions feed at T1 (and on the protagonist) and expire automatically when game time passes; conditions that block hearing (and `dead`/`missing` status) exclude a character from learning spoken names in dialogue or quoted speech. Agenda feeds at T2 (engaged), on the protagonist, and at T1 for disguised characters as the likely reason they are disguised. All three can be authored in cast files, edited in the Cast pane (or chat Edit), and updated by the after-reply tracker (`status`, `condition`, `condition_end`, `agenda`).

**Debug switches** (per chat, saved in the chat's metadata; checked whenever they are used, so nothing is stamped and turning one off is exactly the state before):

- **Reveal map**: `/ws-reveal all` counts every place in the world as visited, so the map shows it and `/ws-go` / clicking a place can travel there. `/ws-reveal region` and `/ws-reveal subregion` do the same for the region or subregion you're in; `/ws-reveal <id>` takes a place (`riverton:streets/market_lane`), subregion (`riverton:streets`) or region (`riverton`) id. Places added to the map later are in too. `/ws-reveal off` turns it off.
- **Reveal names**: `/ws-reveal names` makes the name portal treat every name as known, so the narrator and the side calls see real names (no gated name line). `/ws-reveal names off` turns it off. Name stamps are not touched. Reveal names is names only: concealment still applies, so a concealed person the player did not see conceal themselves still reads as their figure label.

`/ws-known` lists the places this chat knows, in two groups: "Been there" and "Seen" (places spotted through exits or windows but never visited). It never names hidden-exit destinations.

**Looking at closed doors.** When you look at a closed door, the engine asks which of four things you did: listen (only faint sounds), peek (you glimpse the room beyond, but the door stays shut and the peek is recorded on the message as `worldscrawl_peek`), open (the door opens), or just look (you're told the door is closed). The narrator is told to mention every exit only when you arrive somewhere or explicitly look around. Exits whose destination is obscured are named only by their label.

## Game time

Time passes on travel **and** on waiting or sleeping (see *Waiting and sleeping* below). Each exit can have `"travel_time"`: `"2h"`, `"90m"`, `"1h30m"`, `"45s"`. Without one, a step inside one subregion (a building's rooms, along one street) takes 1 minute, into another subregion 3 minutes, into another region 10 minutes. Every move stamps its seconds on its chat message (`worldscrawl_move.seconds`; a multi-step trip stamps the sum of its steps), so swipes keep it and deleting the message undoes it. The clock is the world's `start_date` plus those seconds; saving a world writes the current clock as the saved world's `start_date` in the same write. The date, weekday and time of day go to the narrator, the footer under the latest reply, and the map window's top bar.

`world.json`:

```json
"start_date": { "year": 1247, "month": "April", "day": 12, "time": "08:00" },
"calendar": {
  "hours_per_day": 24,
  "days_of_week": ["Moonday", "Tideday", "Fireday"],
  "months": [
    { "name": "Thaw", "days": 30 },
    { "name": "Frost", "days": 28, "leap_every": 4, "leap_days": 1 },
    { "name": "Midwinter", "days": 1 }
  ]
}
```

`calendar` is optional (default: Gregorian, February gets a 29th every 4th year, weekdays match real dates 1900-2100). The week is as long as `days_of_week`; a year is all its months added up; hours, minutes and seconds are always 60/60. `leap_every`/`leap_days` (default 1) are per month. Optional `first_weekday` picks which day name year 1 starts on (index, default 0). Time of day: night, dawn, morning, afternoon, evening, scaled to `hours_per_day` (on 24 hours: dawn 5-7, morning 7-12, afternoon 12-17, evening 17-21).

### Waiting and sleeping

Time can pass without moving:

- `/ws-wait 2h`, `/ws-wait 1h30m`, `/ws-wait 2d` wait that long. There is no upper limit.
- `/ws-wait until dawn` (also `morning`, `noon`, `dusk`, `evening`, `night`, `midnight`, or a clock time like `14:30`) waits until the next one. If it has already passed today, it waits until tomorrow's. A clock time that is right now (the same minute) is an error: say how long or a later time (`[wait] 24 hours` waits a day). Dawn and dusk follow the place's sunrise and sunset from the weather. Custom calendars with a different `hours_per_day` work too: on a 20-hour day "until 9:30" means 09:30 only, and a time the day doesn't have ("until 11 pm", "until 23:00") is an error that says so (`"11 pm" is past the end of this world's 20-hour day`), never wrapped round. `24:00` / `2400` (`20:00` on a 20-hour day) is midnight, the end of the day; `2401`, `25:00` and a minute past 59 (`17:75`) are errors too. Words after the time are ignored (`[wait] until 17:15 and eat` waits until 17:15). When you type a wait with no bracket ("I wait until 17:15"), the clock time on your own line wins over the tracker's reading of it (read on the world's calendar). A typed wait to a time this world's day can't have ("I wait until 11 pm" on a 20-hour day, "we sleep until 25:00") is refused straight away, in every movement mode: your line is hidden and a notice says why (`wait until 11 pm: "11 pm" is past the end of this world's 20-hour day.`), with no reply. Only a wait counts (a wait word such as wait, sleep, rest, stay or keep watch before the "until"); quoted speech and other sentences ("the shop is open until 11 pm") are left alone, and an impossible time in them is only noted as a failed `story clock` call while the tracker's reading stands.
- `/ws-sleep` sleeps 8 hours. `/ws-sleep 6h` and `/ws-sleep until morning` work like `/ws-wait`, and the narrator is told to narrate waking up.
- The map window's **Wait…** menu has quick picks: wait 1 hour, wait until morning, sleep 8 hours. It asks the SillyTavern tab to post the message; the map never changes anything itself.
- The after-reply tracker proposes a wait when the story passed time. The tag forms are still read when the model writes one anyway, such as `[ws_wait: 45m | searching the cellar]`, `[ws_wait: until dusk]` or `[ws_wait: sleep until morning | sleeping at the inn]` (the reason goes after `|`); the tag is removed from the reply. A proposed "until" time up to 5 minutes behind the clock means it is already that time: no wait. Waits under 15 minutes are ignored. Others wait on a Keep / Adjust / Discard card (or are kept straight away with **Auto-keep waits**); the card shows the reason as "Why: …", and the inspector's call log lists each proposed, kept, discarded or ignored wait with its reason.
- The older tag still works: `[ws_flag: wait | 2h]` / `[ws_flag: sleep | until morning]`.

**Lenient tag reading.** The documented tags stay as they are, but the reader also accepts the obvious short forms the model sometimes writes: `[ws_<action> | args]` and `[ws_<action>: args]` for the `ws_flag` actions (change, discover, wait, sleep, npc, name, lore, found) and the `ws_npc` actions (fact, memory, disposition, leave, staying, follow, stay, appearance, came_along; recognized only so they can be removed, see below), plus case and spacing differences (`[WS_Flag : Found|Hesk]`). They are normalized to the documented form and hidden like any read tag. A `[ws_...]` tag WorldScrawl can't read stays visible in the message, marked with a warning style (tooltip "WorldScrawl couldn't read this tag"), and the Activity log shows a warning "unreadable tag: ...".

**Tags in story replies.** The narrator only narrates; the after-reply tracker reports what changed. Tags a story reply still carries are handled like this:
- `ws_flag` tags (change, discover, wait, sleep, npc, name, lore, found) and `ws_wait` are read as before.
- Every `ws_npc` action is removed from the reply and ignored, with no card, warning or Activity line: `fact`, `memory`, `disposition`, `leave`, `staying`, `follow`, `stay`, `appearance`, `came_along`. Person changes come from the tracker.
- `[ws_npc | Name]` with no action is the npc flag (`ws_flag: npc`) and is read as before.
A tag you type in your own message is not read; it goes to the narrator as text.

A wait is stamped on its chat message (`worldscrawl_wait.seconds`) exactly like a move's travel time. Deleting the message undoes it, and swipes keep it. On the next reply the narrator is told how long passed, the time before and after, a change of light (night to dawn and so on), how the weather changed, and any temporary map changes that ran out during the wait. The map's top bar shows the wait next to the clock.

## Weather

Weather is worked out from the world's seed, the place's weather region and the game time, so it is the same every time you look, survives swipes and deleted messages, and moves on with the clock. The narrator gets one line (sky, wind, how warm it feels, humidity, what is underfoot, season; in words unless the weather-numbers setting is on), and a short version shows in the footer and the map window's top bar. Behind it: weather comes in stretches (a storm for a few hours, clear for most of a day) chained by odds that suit each sky and season, wind shortens stretches and makes change more likely, seasons blend into each other, temperature follows the day and the sky and drifts from day to day, rain turns to sleet and snow in the cold, the ground stays wet, snowy or icy for a while afterwards, and day length follows the season. You only set a few fields.

### `world.json`

```json
"temperature_unit": "F",
"weather_seed": "riverton",
"weather_regions": { "riverside": { "climate": "temperate" } }
```

- `temperature_unit`: `"F"` (default) or `"C"`. Every temperature you write in the world (and that the narrator sees) uses it.
- `weather_seed`: optional; defaults to the world's name. Saving a world writes it, so a copy keeps the same weather.
- `weather_regions`: optional named weather areas that several regions share. Takes the same `climate`, `seasons`, `daylight_adjust` and `temp_offset` as a region; when a region joins one, the weather region's settings win.
- `climates`: optional custom climates by id (see below).

### Region (`regions/*.json`, top level)

```json
"weather_region": "riverside",
"climate": "oceanic",
"seasons": { "winter": ["December", "January", "February"], "spring": ["March", "April", "May"], "summer": ["June", "July", "August"], "autumn": ["September", "October", "November"] },
"daylight_adjust": 0.5,
"temp_offset": -3
```

- `weather_region`: share weather with other regions. Without it, the region has its own weather.
- `climate`: a preset id (table below), a Köppen code (`"Cfb"`), `"temperate"` (= `humid_continental_warm_summer`, the default) or one of the world's `climates`.
- `seasons`: optional; which months belong to which season of the climate. Every month needs exactly one season and a season's months must be in a row (wrapping round the year is fine). Presets come with Gregorian months; on a custom calendar without `seasons`, the year is split evenly.
- `daylight_adjust`: hours added to the longest day and taken from the shortest (higher latitude feel).
- `temp_offset`: degrees warmer (or colder, negative) than the weather region; adds up through region, subregion and location (a hill, a cold valley, a hot forge yard).

### Exposure (region, subregion or location)

The nearest level that sets one wins: location > subregion > region. Default `outdoor`.

```json
"exposure": "sheltered", "indoor_temp": 72, "insulation": "cozy"
```

- `outdoor`: full weather.
- `sheltered`: the narrator gets the weather outside plus the temperature inside. `indoor_temp` is what the fire/heating aims for (`null` = no heating); `insulation` how much of the gap it closes: `drafty` 30%, `normal` 60% (default), `cozy` 85%. A level that sets its own `exposure` does not inherit heat settings from above it (a cellar under a warm inn).
- `enclosed`: no weather at all, steady temperature (the climate's yearly average, or `indoor_temp`): cellars, caves, tunnels.
- `fixed`: always the same: `"fixed_weather": { "condition": "Eternal twilight", "temp": 59 }` (magic places, other planes).

By default the narrator gets the weather in words only, no numbers:

```
Weather: Light rain, windy, cool, damp. Underfoot: wet. Mid spring.
Weather (outside): Clear night, calm, freezing. Underfoot: snow on the ground. Mid winter. Inside, sheltered from the wind and rain, it is cool.
Here it is cold and still; no weather reaches this place.
```

With the **Weather numbers to the narrator** setting on (off by default), it gets the numbers too:

```
Weather: Light rain, windy, 48°F (feels like 42°F), cool, 88% humidity. Underfoot: wet. Mid spring.
Weather (outside): Clear night, calm, 9°F, freezing, 70% humidity. Underfoot: snow on the ground. Mid winter. Inside, sheltered from the wind and rain: 62°F, cool.
Temperature here: 45°F, cold and still; no weather reaches this place.
```

Humidity in words is "humid" (80% or more, when warm), "damp" (80% or more, when cool) or "dry" (30% or less), and nothing in between. The footer and the map window always show the numbers.

### Custom climates

Add to `world.json` `climates` and use the id as a `climate`. Temperatures are in the world's `temperature_unit`. Preset files (`plugin/climates/*.json`) have the same shape in °C, without comments.

```jsonc
"climates": {
  "ashlands": {
    "name": "Ashlands",
    "daylight": { "summer": 14, "winter": 10 },      // hours of daylight on the longest and shortest day
    "seasons": {                                      // any names, any number
      "smoulder": {
        "months": ["April", "May", "June", "July", "August", "September"], // optional default months (a region's "seasons" overrides)
        "high": 95, "low": 70,                        // average afternoon high and pre-dawn low
        "humidity": 30,                               // average %
        "sky": { "clear": 5, "cloudy": 2, "storm": 1 }, // relative odds: clear, cloudy, overcast, fog, drizzle, rain, heavy_rain, storm
        "windiness": 1.5                              // 1 = normal; higher = windier
      },
      "ashfall": {
        "months": ["October", "November", "December", "January", "February", "March"],
        "high": 60, "low": 40, "humidity": 50,
        "sky": { "overcast": 4, "fog": 2, "drizzle": 1 }
      }
    }
  }
}
```

### Climate presets

Real-world Köppen climates. Use the id or the code.

| id | Köppen | What it is like | Real places |
|---|---|---|---|
| `cold_desert` | BWk | Dry all year; hot summers, freezing winters | Ulaanbaatar outskirts; Leh, India; Gobi Desert |
| `cold_steppe` | BSk | Semi-arid grassland; warm summers, cold snowy winters | Denver; Madrid plateau; Almaty |
| `dry_summer_continental_hot` | Dsa | Hot dry summers, cold snowy winters | Hakkâri, Turkey; Cambridge, Idaho |
| `dry_summer_continental_warm` | Dsb | Warm dry summers, snowy winters | Kayseri, Turkey; Flagstaff area; Tabriz |
| `dry_summer_subarctic` | Dsc | Short dry summers, long snowy winters | Upper Wasatch valleys; Kamchatka interior |
| `dry_summer_subarctic_extreme` | Dsd | Brief dry summer, brutally cold winter | Upper Kolyma, Siberia (rare) |
| `hot_desert` | BWh | Scorching days, cool nights, almost no rain | Cairo; Phoenix; Riyadh |
| `hot_steppe` | BSh | Semi-arid and hot; a short rainy season | Niamey, Niger; Monterrey, Mexico; Alice Springs |
| `humid_continental_hot_summer` | Dfa | Hot summers, cold snowy winters, rain all year | Chicago; Kyiv lowlands; Toronto-Windsor |
| `humid_continental_warm_summer` | Dfb | Warm summers, cold snowy winters (the "temperate" default) | Moscow; Montréal; Oslo |
| `humid_subtropical` | Cfa | Hot humid summers, mild winters, rain all year | Atlanta; Shanghai; Buenos Aires |
| `ice_cap` | EF | Permanently frozen | Antarctica interior; central Greenland |
| `mediterranean_cold_summer` | Csc | Cool dry summers, cold wet winters; rare highland pockets | Balmaceda, Chile; high Sierra Nevada valleys |
| `mediterranean_hot_summer` | Csa | Hot dry summers, mild wet winters | Rome; Athens; Los Angeles |
| `mediterranean_warm_summer` | Csb | Warm dry summers, mild wet winters, coastal fog | San Francisco; Porto; Cape Town |
| `monsoon_continental_hot` | Dwa | Hot wet summers, cold dry winters | Seoul; Beijing; Harbin outskirts |
| `monsoon_continental_warm` | Dwb | Warm wet summers, very cold dry winters | Vladivostok; Pyongyang uplands |
| `monsoon_subarctic` | Dwc | Short wet summers, long bitter dry winters | Chita, Russia; Mohe, China |
| `monsoon_subarctic_extreme` | Dwd | Short summer, the coldest dry winters on Earth | Oymyakon; Verkhoyansk |
| `monsoon_subtropical_hot_summer` | Cwa | Hot rainy summers, mild dry winters | Hong Kong; Delhi; Guangzhou |
| `oceanic` | Cfb | Mild and damp all year; cool summers, gentle winters | London; Paris; Seattle |
| `subarctic` | Dfc | Short mild summers, long hard winters | Anchorage; Fairbanks; Yakutsk outskirts |
| `subarctic_extreme` | Dfd | Short summers, extreme winters, deep frost | Yakutsk; Oymyakon region |
| `subpolar_oceanic` | Cfc | Cool, windy and wet; short cool summers | Reykjavík; Tórshavn, Faroe Islands; Ushuaia |
| `subtropical_highland` | Cwb | Spring-like all year at altitude; wet summers | Mexico City; Bogotá; Nairobi |
| `subtropical_highland_cold_summer` | Cwc | Cool high-altitude climate with a summer wet season | El Alto, Bolivia; Cusco highlands |
| `tropical_monsoon` | Am | Hot all year; a short dry spell, then torrential monsoon rains | Miami; Chittagong, Bangladesh; Conakry, Guinea |
| `tropical_rainforest` | Af | Hot and humid all year, rain almost every day | Singapore; Manaus, Brazil; Kisangani, DR Congo |
| `tropical_savanna` | Aw | Hot all year; wet summer, long dry winter | Darwin, Australia; Bangkok; Kinshasa |
| `tropical_savanna_dry_summer` | As | Hot all year; the rains come in winter instead | Chennai, India; Mombasa, Kenya; Fortaleza, Brazil |
| `tundra` | ET | Cold all year; a brief cool thaw | Nuuk; Barrow (Utqiaġvik); Svalbard |

## Editor mode (inspector and live edits)

In the map window (WorldScrawl GUI), the **Editor** button in the top bar switches to editor mode. It shows the whole world (every room and door, not just what the party has discovered) and works even with no chat open (it then shows the default world). Click a room, an area box, an exit line/stub, an exit in a room's exit list, or the ⓘ button by the breadcrumb (the current world/region/area) to open the inspector beside the map:

- **Resolved**: the live value of every field: the world file plus inheritance plus every map change in this chat. A room shows its own description, name, address and notes settings too. Each value says where it came from (`from file`, `from subregion`, `from region`, `default`, `from type "portal"`, or for an inherited barrier `from <room> side (<direction>)`, or `from message #N` when a map change in the chat set it).
- **Raw**: the JSON exactly as written in the world file (map changes never show here).
- **State**: the chat's clock (and the latest wait or sleep, with its message number), the weather at that room (temperature, feels-like, inside temperature) and, for an exit, whether its door is open, closed or locked right now.
- **Warnings**: the loader warnings that concern the clicked item (served by `GET /api/plugins/worldscrawl/inspect?target=…`; `GET …/inspect/index` lists rooms, doors and the warning count).

Rooms that a map change in this chat touched get a small orange dot on the map.

**Edit place**: with a WorldScrawl chat open in SillyTavern, the inspector's **Edit place** button (or **Edit subregion** / **Edit region**) opens a form showing that place's current data: name, description, the room's own **Lore (background knowledge)** (blank clears it) and settings, with yes/no settings as checkboxes and fixed choices as radio buttons (or a dropdown when there are four or more). Settings the place doesn't set itself show the inherited value greyed out with a "from subregion/region/world" tag; once you change one, a reset button puts it back to inheriting. A **Move to subregion** field moves the place to another subregion (pick it on the map, see below). Each exit is a small block that collapses to "direction → destination" (with **Collapse all** / **Expand all**); its X removes the exit and its way back, and **Add exit** at the top adds a new one to an existing place (with the name of the way back). Door and travel time are shared by both ends of an exit; the rest is per side. As you edit, the red/green diff shows below; **Submit** turns only what you actually changed into changes (inherited values are never copied in) and the SillyTavern tab adds a short hidden line to the chat, like "Map edit: Common Room: description rewritten". The model never sees that line, but the change applies from there on. Delete the line to undo the change. World files are never written. If something doesn't fit the map, the error shows and nothing is saved.

**Create, move and delete**: beside Edit, each inspector page has buttons for its level. The world page has **Create region** (a region, its first subregion and a starting place); a region has **Create subregion** (with its first place) and **Delete region**; a subregion has **Create place** (it needs at least one exit to an existing place), **Merge places**, **Move subregion** (to another region) and **Delete subregion**; a place has **Move place** (to any subregion) and **Delete place**. Deleting a subregion or region asks whether to delete what is inside or move it all into another one, which is how two subregions or regions are merged. Deleting or moving the last place of a subregion (or the last subregion of a region) also deletes that container: the map says so and offers **Confirm**, **Cancel** or **Add a place first** (which opens Create place there and comes back). The world's starting region can't be deleted. If a moved place or subregion has the same id as one already there, a rename box shows a suggested unique id (like `drowned_rat_common_room`); nothing is ever overwritten. A move leaves a redirect from the old address to the new one, like a merge, so a party standing there goes along; turning the change off takes the redirect away too. **Expand with AI** on a description or notes field asks the model for a richer text, showing it only the parent region and subregion notes and the names and first sentences of the places the exits lead to, never the whole world. Like Edit, every change is a hidden line in the chat: delete it to undo.

Click **Editor** again to return to the normal (play) map.

**Picking on the map**: every field that names a place, subregion or region (an exit's destination, Move / Merge / Delete targets, the wizards' "connect to", Entrance, Move to subregion) shows its current value with its full path (Region › Subregion › Place) and a **Choose…** button. Choose… puts the form aside, keeping everything you've typed, and turns the map into a picker: a big banner at the top says what you're picking ("Picking exit destination…") with a search box and **Cancel** (or Esc). The picker shows the whole world, ignoring fog of war, and opens at the field's current value, or else where you are. What can be chosen is highlighted; the wrong kind of thing, and the thing being edited, are dimmed. Double-click areas to go down a level as usual; once you're at the field's level, double-click a highlighted target and answer **Yes** to "Choose …?". The field fills in and the form comes back. Search results show full paths; clicking one jumps the map there.

## Map changes during play (fires, collapses, new doors)

Sometimes the story changes the map: a bridge collapses, a fire guts a room, or someone knocks a hole in a wall. WorldScrawl can record that change on the chat without editing your world files.

**For players**
- To flag a reply that changed the map, click the 🚩 flag button on it, or type `/ws-change` (you can add a note, like `/ws-change the roof caved in`). Flagging your own message checks the narrator's reply right after it (or the next reply, if it hasn't arrived yet). The narrator can also flag a reply on its own.
- Working out a change takes two model calls: which places changed, then the edits. Both see the flag's note worded by who raised it: "The change to look for: …" from the after-reply tracker, "The player noted: …" from the flag button, `/ws-change` or Edit's **Change:** line, and "The narrator noted: …" from a narrator tag (prompts **Map changes: the note from the tracker / the player / the narrator**). A story that changed only people (how they look, an injury, where they went) is not a map change: the first call answers no places, and the card says "Nothing on the map changed". (If the answer names only places that aren't on the map, the card says "No map change found … (no known room was named)".) An area is named only when the building or district changed as a whole; one room changing is that room. Descriptions are written as if the place had always been this way; how it came to be is left out of them, and goes in the area's notes only when the building or district as a whole changed; the line that keeps them timeless (no time of day, light, weather, people or open doors, which the game adds each turn) is one shared Writing style entry, **Places: timeless descriptions**, used by map changes and new rooms behind a door.
- WorldScrawl reads the last few messages and suggests a change, then shows an **Approve / Discard** card with a before/after view. You can move the start of the range on the card and click **Check again**.
- The card shows the change as a red/green diff per field (removed in red, added in green; unchanged fields behind **Show unchanged**, the raw data behind **Raw JSON**), and the diff follows the form while you edit. Click **Edit** on the card to change the suggestion before keeping it. Every part shows as a form: text boxes for descriptions and notes, places and areas picked from a list by name, a pick list for exits, and for a merge the places to merge (add or remove them), the place to keep or a new id, name, description and area. Every part also has a **lasts** box (for example `2d`; leave it empty for permanent). You can add or remove parts. **Keep edited** checks the whole change against the map. Problems show inline, and nothing is kept until it fits. What gets stamped is exactly what the form shows.
- **Edit** on a kept change (the "Map changed here" bar) opens the map editor in its own browser tab (if the popup is blocked, the form opens in the chat instead). It shows the change against the map before it, with one tab per place it touched, each a place form (exits as pick lists), and **Raw JSON** as an advanced view. **Save change** sends the edit back to the SillyTavern tab, which first checks that the same chat, message, swipe and change are still there and unedited. If so it re-stamps the change; if not it refuses and says why.
- A kept change has an **Edit** button too. Change it and click **Save change**, and it is re-stamped on the same message.
- Kept changes belong to that message and that swipe. If you delete the message, the change is undone. You can also click **Undo** on the card.
- If you want changes applied without the card, turn on **Approve map changes without asking** in the settings. You can also turn off the narrator's flag tags there.
- A change can be temporary (for example, "lasts": "2d"). It ends when that much game time has passed.
  - When it ends, merges, renames and door states go back to what they were. If the party is standing in a room that ran out, it goes back out through the exit it came in by, and the chat shows "the passage seals behind you". Later changes that relied on it are skipped and shown greyed as inactive, with the reason in plain words, for example "Inactive: depends on Guest Room 1, which expired at Sat 12 Apr 1247, 09:00 (lasted 1h, from message #5)" or, down the chain, "Inactive: depends on message #7". The same goes for changes that rely on one that is turned off. An inactive change has no Turn off button, only Undo. A change that fails for its own reasons still shows its error in red. Turning the clock back (rewinding) brings everything back exactly.
  - A temporary change to a place's text (smoke filling a room, a scorched door) that runs out gets a short chat notice, like a person's: one card per change, showing the text while it lasted next to now. **Edit** opens the map editor starting from the change that ran out, kept for good; **Approve edited** puts it on the map from that notice on (deleting the notice removes it). If a later change still in force wrote the same text, that text is rebuilt without the expired part before the narrator reads it; the card says so while it works, and if it fails it shows why with **Check again** (the narrator goes ahead with the text as it was).
  - Rebuilds that call the model never run silently. A person's appearance rebuild (after Turn off, Undo, an edit or approval, an expiry, or the Looks line) and a place text rebuild show "working…" while they run: on the expiry card when one covers it, on the change's own card for a proposal being prepared, otherwise on a small job card. Titles use the person's name or the place text's label ("the description of Common Room"), never an id. When one rebuild covers several changes that ran out together, they share one card (one status, one **Check again**); **Edit** on it starts from all of them kept for good and saves one change naming them all. The same goes for one change that ran out everywhere at once: a temporary room the party was in (the passage seals) and the text it rewrote elsewhere are one card, on the later of the two notices, with one **Edit** that opens the whole change. A temporary text change that ran out earlier than the room keeps its own card; the passage card lists only what ran out with the room.
  - No model call is silent. Calls with a card show there (a rebuild, a map change, the Remember card's "Preparing…", the tracked marker's "tracking…", the map window's Expand button); every other side call (reading your move, who you're talking to, how someone feels about you, a wait amount, digging…) shows one small line under the latest message while it runs, e.g. "WorldScrawl: working out who you're talking to…". When you send while the last reply is still being read for changes, your turn waits for it (up to 25 seconds, "WorldScrawl: finishing the last reply's check…"), so a wait, a learned name or a found person from that reply is in your turn. Stop ends the wait; past 25 seconds the turn goes ahead and the late result still lands on the reply it came from.
  - **Narrate expiries** (setting, on by default): when the room the party is in runs out, a small pick-one question first chooses where they end up from the places its exits still reach (the exit they came in by is the default and the fallback). The party is moved there, then the narrator replies on its own, like a normal reply. It is told which room ended (its name and description), the change that made it, a short excerpt of the message that made it and where the party now is. It decides why and how the room ends, not where they go. That reply carries the new location, so deleting it rewinds cleanly. The prompts are **Narration: a temporary place ends** (Writing style) and **Expiry: where the party ends up**. With the setting off, or if no reply arrives, the short "passage seals behind you" notice is posted instead.
  - When the map changes around the party without narration (an expiry, Turn off or Undo), the next narrator prompt gets one line saying what happened, for example "Guest Room 1 is gone (a temporary change ended); the party is now in Upstairs Rooms. Anything only in Guest Room 1, such as the window, no longer exists." The line is worked out from the chat each time and never saved. Limitation: a change removed with Undo is gone from the chat, so the line can't name what it had added.
  - Map snapshot cache: the server keeps a throwaway cache of the built map (`plugin/snapcache.mjs`). Its key covers the chat's changes (message, swipe and patch content, hash-chained), the world version and the game clock. It keeps a checkpoint every 25 changes, so a new, edited or deleted message only replays from the nearest checkpoint before it. A checkpoint is dropped once the clock passes its earliest "lasts" expiry. Nothing is saved to disk; **Debug → Clear map cache** (or `POST /cache/clear`, stats at `GET /cache`) empties it. On 500 patches: full replay about 110 ms, cache hit about 4 ms, a new message about 5 ms (`node tests/bench/snapcache.bench.mjs`).

Light touch or full rewrite: a proposed map change that rewrites existing text (a room description, an area's notes, or the text of an exit that already exists) says how deeply it rewrites it, like a person's appearance card. The tracker picks it, judging by how much the place changes: splintered floorboards are a **Light touch** (only what the note names changes; every other sentence stays as written), an inn turned into a palace is a **Full rewrite** (the description is reworked to fit what the place is now). If the tracker gives "light" or "full" in a reason instead ("full: the inn burned"), that is its pick and the word is taken out of the reason. If it doesn't pick clearly (nothing, or a word like "medium"), the change is made as a light touch and the card says "Light touch: not judged, so the default"; the tracker's place answer as given is kept on the flag (`trackerPlace`) for diagnosis. a change you flag yourself (the flag button, `/ws-change`, a pasted tag) starts as a light touch. **Make it a full rewrite** / **Make it a light touch** asks once more for just those texts and keeps everything else: the rooms, exits, doors, names, settings and durations. The game compares the result with the old edits and refuses it, keeping the old proposal and saying why, if anything but the text changed (a name on any edit counts as a rename and is refused). An answer that adds to a whole text ("append") is added to the text as it was before the change, so a short answer never drops the rest of the notes or description. An answer that leaves out which area, room or exit it means is matched when only one text of that kind is being rewritten; otherwise it is refused and says what was missing ("the answer's description edit didn't say which room (this change has 2 descriptions)"). A room the answer names may differ in case from its address (`Inn/Cellar` or `inn/cellar`); the room's own address is kept. If you have edited the change in its editor, it asks before the switch replaces your edits. **Edit** also has a **Change:** line; **Rewrite with this** works the whole change out again from that line, keeping your light/full choice, as does **Check again**. New rooms, structural edits and renames never take a light/full choice. The prompts are **Map changes: light touch** and **Map changes: full rewrite** (Writing style) and **Map changes: rewrite the texts**. A person's appearance card works the same way: a light touch is asked as an edit of the base (**People: appearance light-touch question**: replace only the phrase each change affects and copy every other sentence as written), and a light touch that keeps less than half of a Body or Outfit text with more than one sentence is asked once more; if it still does, the card fails and says so ("the light touch changed more than half of the body"), with Check again and Make it a full rewrite. A full rewrite is never held to that check. The light touch is asked as a procedure: for each change, find the one phrase of the base it affects and replace only that, or add one short clause if no phrase covers it, and copy every other sentence. Each active change is one line in the question (**People: one active change in the appearance question**); when you edited a card's text, its line adds "The player wrote outfit for it, use as written: …", once per edited field, naming it (**People: the player's text for an appearance change**). Both compose system prompts share **People: how appearance is written** (a portrait in the third person: no actions, poses or setting). Side calls label the clothes `Outfit:` (the Looks summary, the Remember card's kept fields); the narrator's people block keeps `Wearing:`.

**For creators:** you don't need to do anything. Changes are stored in the chat, never in `worlds/`. In the map's Inspect panel, the **Changes** tab lists them, and Resolved shows "Changed by" for anything that was patched.

Patch ops (for the curious): `set_description`, `append_description`, `set_name`, `set_lore`, `append_lore`, `block_exit`, `open_exit`, `lock_exit`, `unlock_exit`, `break_exit`, `remove_exit`, `set_exit_description`, `update_area`, `remove_location`, `merge`, `discover`, `set_expandable`, `set_fields` (room/area settings; `null` resets to inherit), `set_exit` (per-side exit fields, the pair's door and shared travel time, a direction rename), `add_exit` (a new exit plus its way back, or `one_way`), `move_location`, `move_area`, `create_place`, `create_subregion`, `create_region`, `remove_area` (a place to another subregion of the same region). Any of them can take an optional `lasts`. Places are given as full addresses (`riverton:drowned_rat/common_room`), though a bare id that is unique is accepted and normalized. A brand-new place from a merge gets its id from its name (with `_2` and so on added if taken); you never type an id. `update_area` renames a region or subregion and/or rewrites its notes; ids never change. An exit pair shares its door state (block, open, lock, unlock, break, remove apply to both sides), while hidden, sight, sound and exit text are per side, and exit names change only through `set_exit`. Ops that change nothing (a rename to the same name) are dropped and shown greyed as "no change". The change call sees one step beyond the change (neighbors of the changed rooms or area) and may propose fixes to them on the same card.

### Discovery rooms

When the story actually opens or enters a door that is not an exit, either one the room description mentions (say, one of the four guest rooms off the Drowned Rat's upstairs hallway) or one nobody described but that plausibly fits the room ("I open a door down the hall"), the after-reply tracker proposes it as a discovery (the narrator is not told to write tags; the flag button, `/ws-change`, or a `[ws_flag: discover | which door]` tag pasted into a reply do the same). One small model call writes the room behind it, given the current room, its neighbours one step out, and the subregion and region notes. If places nearby (up to 3 steps) are not yet connected to the room, they are offered as short keys too, and the model may answer `{"existing": key, ...}`: then only a door pair to that place is added (`add_exit`). If the new room's name closely matches a place up to 3 steps away (same words in any order, ignoring "the" and plurals, or one typo), it is treated as that place: connected to it if it isn't already, and otherwise nothing is added (the bar says it is already connected). The same duplicate guard applies to dug passages and to `/ws-change` edits, which connect to the existing place instead of adding a second copy (the summary says so). Otherwise the engine adds a `create_place` edit: a new room (its id made from the name, e.g. `end_guest_room`) and one door pair to it, as if it had always been there. Nothing else changes: no notes, no rewrite of the hallway. It is stamped at once, with the usual **Map changed here** bar (Edit / Turn off / Undo). Only a door that is actually opened or entered counts, never a room merely mentioned in the scenery ("a hallway lined with four guest rooms"). Like any change it can be turned off and on again; turning it off while standing in the room moves the party back out. When the player types something like "I open a door down the hall" and no exit matches, the intent check picks **try another door**; the narrator is then told to narrate it opening only if such a door fits the place, and otherwise to say there is none; the tracker proposes the room behind a door that opened. Rooms where `"expandable"` is false (set on the room or inherited, see the world format) refuse discoveries. In the map editor, **Allow / forbid discovered rooms** (`set_expandable`) sets it on a room, subregion (`region:subregion`) or region to `true`, `false` or `inherit`.

Duplicate-room guard: when a map change would add a new room whose name closely matches a place a few steps away, the change connects to that existing place instead and the review card says "Connected to … instead of adding a new …". Its **Make it a new room instead** button switches the proposal back to adding the separate new room (logged in the inspector's call log). Discovery and digging connect automatically with no card, so the button only appears on reviewed changes.

### Activity log

**Debug > Activity log** (top bar of the map window) opens its own full view, like the tools, so it never shares the side pane with Cast or the Editor (clicking Cast, Editor or Close leaves it). It picks a message (latest by default) and lists what happened there: `ws_flag`s parsed, `[find]` results, stamps written (map, positions, people, wait/clock), cards and their outcome, and every model call's outcome. All of it is read from the message itself, so it survives a reload.

**Model-call notes.** Every model call the extension makes (the narrator reply and each side call: intent, discovery/dig, wait amount, Remember, pick-one prompts, map edits) leaves a small debug note in `msg.extra.worldscrawl_calls`, keyed by swipe: the call kind, `ok` / `failed` / `skipped` with the reason, the number of tries, a short answer, and for the narrator reply the `ws_flag`s and tags it emitted, or "narrator made no tool call". Side calls are noted on the message being handled (usually the latest). It is capped at 12 notes per swipe with text truncated, and is not a stamp: undo, rebuilds and snapshots never read it. Failed narrator generations themselves are not noted (no message is made). It is read-only. New flag types plug in with `registerActivity(extraKey, collect)` in `extension/activity.mjs` and, for custom display, `registerRenderer(kind, fn)` in `plugin/ui/activitylog.mjs`; unknown `worldscrawl_*` keys still show with a generic line.
