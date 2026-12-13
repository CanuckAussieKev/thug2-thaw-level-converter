# thaw_levels - Tony Hawk's American Wasteland levels in THUG2

Converts the levels of your own THAW (PC, 1.01) install to THUG2's formats and puts them in THUG2's level select
(a "TONY HAWK'S AMERICAN WASTELAND" section after THPS3's). Nothing of either game is in the repo: the files are made
from your copies each time.

## Running it

Needs Node 24+ (`npm install` once; docs/typescript.md) and NeverScript's ns (`npx thug2-neverscript fetch`, or the decomp's `tools\build_neverscript.ps1`).

    node thaw_levels/thaw_levels.ts convert [--thaw C:\Games\THAW] [--thug2 C:\Games\THUG2]
    node tools/pipeline/menu_level/make_menu_level.ts

Switches (thug2-thugpro-compat/thugpro/README.md): `--compat none` (no THUGPRO data), `--no-thugpro-new` (THUGPRO's hand edits, not its own content), `--thugpro <dir>` (THUGPRO's install, read for `thugpro_new` - its pieces are referenced, never copied into the repo; default `%LOCALAPPDATA%THUG Pro`; missing: a warning, those pieces skipped), `--no-port-changes` (our own changes off but the ones a level needs to load - `port_changes`, PC-THAW-n).

`convert` reads each level's "net" archive (`Game\data\worlds\worldzones\<zone>\<zone>_net.pak.wpc`: the area on its
own, as THAW loads it for classic and online games - no story props, vehicles or sounds), the sky
(`data\skies\TestLevel_Sky`), `data\pak\qb.pak.wpc`'s levels.qb and `data\pak\dbg.pak.wpc` (the names of the
checksums), and writes `<thug2>\thug2-decomp-thaw\`: `levels\z_<xx>\z_<xx>.scn.xbx / .tex.xbx / .col.xbx /
.qb` (the level named after its zone, as THUGPRO's are - four with THUGPRO's own names, from the compatibility profile `thug2-thugpro-compat/thugpro` (`--compat none`: none): online the load script's name is the level), `levels\thaw_sky` and `levels.json`. The default is all 15 levels of the table `LEVELS` in `thaw_levels.ts`:
the classic ones (Z_CH Chicago, Z_MA The Mall, Z_DN Minneapolis, Z_JA Kyoto, Z_SZ Santa Cruz, Z_SV2 The Ruins) and
the story's areas (Z_SV Vans Park, Z_HO Hollywood, Z_BH Beverly Hills, Z_DT Downtown, Z_EL East LA, Z_SM Santa
Monica, Z_SR Skate Ranch, Z_LV Casino, Z_OI Oil Rig). Name some to convert only those (`convert Z_CH MA`). Level
select numbers 80-94. (Converting some levels empties the output folder first: the others go - finish with a
full `convert`.)

`make_menu_level.ts` copies every converted game's levels into the data overlay `<thug2>\thug2-decomp-data`; run it
after every `convert`. Delete `thug2-decomp-thaw` and run it again to take them out.

    node thaw_levels/thaw_levels.ts selfcheck

reads THUG2's LA scene / collision / textures and writes them back (byte-identical), then every file of every THAW
`_net` archive, the skies and qb.pak: qb files, textures, collision (written back byte-identical once the grid
header is off) and scenes (read and converted).

## THAW's formats (thaw.ts has the details)

- Archives `.pak.wpc` (+ `.pab.wpc`): the GH3-family pak - 32-byte entries (extension, offset, size, name
  checksums, flags; flags & 0x20: a 160-byte path follows), uncompressed. Flags & 2: the zone's `_sfx` sub-zone.
- Textures `.tex`: a 0xABADD00D container of `.img` records that map field for field onto THUG2's `.tex.xbx`
  (DXT1/2/5; a few 32-bit ones, whose levels have a {u16 pitch, u16 rows} size).
- Collision `.col`: THUG2's version 10 plus 48 bytes after the header (a supersector grid). Face flag 0x2000 (not
  taggable) is THUG2's too: kept; 0x4000 / 0x8000 dropped (their THUG2 meaning not known yet). Terrains are THUG2's numbers.
- QB: item-based (GH3 family): typed top-level items (int, float, string, local string, pair, vector, script,
  structure, array, checksum, $reference), structures as linked 16-byte entries. Scripts are LZSS'd THUG2 token
  streams with weighted random tokens and one more token, 0x4A (an inline structure). All 851 qb files read; every
  script's token walk ends at its end.
- Scene `.geom` (THAW's loader 0x00508260, materials 0x005302E0 - THAW's reference build's addresses): a memory image. 0x120-byte materials (pass
  flags, blend modes, fixed alpha, addressing and filtering use THUG2's values; up to 4 passes), then 0xBABEFACE
  and the scene: sector table (0x30 bytes: checksum, flags), a 0x68-byte node per sector (box, mesh count), 0xE0-byte
  mesh records (sphere, material checksum, stride, vertex / index counts, Direct3D FVF), then the vertex and index
  data in mesh order (FVF vertices - THUG2's own layout -, one u16 triangle strip per mesh). Colour wibble sectors
  (flag 0x800) have a byte per vertex and a second vertex buffer.

## What's converted

- Scene and textures (THAW's FVF vertices straight into THUG2's mesh buffers), collision. Left out: LOD copies
  (a node's LOD_Name), billboards (glows: every vertex sits at the pivot, spread by THAW's shader), night-time
  sectors (NightOn_*, *_tod_light_*: lit at night only by THAW's time of day).
- Node flags: THAW's story areas make much of their geometry, rails and objects from node flags
  (`CreatedFromVariable=NODEFLAG_...`, set by scripts). Nodes whose flag is on in THAW's non-story games
  (chapter_info.qb's `game_progress_set_non_story_mode_nodeflags`, read from qb.pak) get CreatedAtStart; the others stay
  not made, as in THAW (Skate Ranch: every piece built, its `_DEF` stand-ins gone).
- Nodes: restarts, rails, level geometry (LevelObjects as static geometry), KOTH crowns; kill zones (a trigger script
  calling a "killskater" script) become THUG2's SK3_KillSkater with the restart THAW's kill names; naming none, the
  one the trigger node links is KillSkater's own choice (no nodename), the nearest restart only when it links none. A
  kill on one side of a condition (the other side doing something else - Hollywood's HO_Killskater_TowerTeleport) or
  beside other work (Create / Kill / a goal lost) is no kill zone: the script is ported as it is.
- Areas with a `<zone>_Zone_Origin` node are moved by minus its position (all axes, in sixteenths), as THUGPRO's
  toolchain does, so that skater positions agree online (Vans Park excepted: THUGPRO left it in THAW's frame).
  `--frame recentre` gives the older frame (areas reaching past `--recentre` moved to the origin, x / z);
  `--legacy-names` the older `thaw_<xx>` names. Layouts saved in the older levels: `node thaw_levels/migrate_layouts.ts --game <folder>`.
- Game-mode nodes (TRG_CTF_*, TRG_Flag_*, TRG_KOTH*, TRG_Team_Restart) lose the zone prefix and the CTF / team flags
  are kept (THUG2's own flag models): capture the flag works with THUG2's net\ctf scripts.
- `node thaw_levels/thugpro_compare.ts` compares the converted levels with an installed THUGPRO's (read only): node positions, crowns,
  multiplayer restarts, game-mode nodes, collision faces unreachable through their BSP trees
  (`thug2-level-converter-core/level_port/col_check.ts`).
- THAW's own models (PC-THAW-14, round THAWALL: every model a Vehicle or GameObject node names, not a list) from
  `data\models`: `<staging>\models\thaw\<THAW's folders>\thaw_<stem>.mdl.xbx / .tex.xbx / .col.xbx / .qb` (scene with
  the model's hierarchy - a car's body, shadow and four wheels, on THUG2's car skeleton, whose six bones are THAW's
  car's -, textures, collision, the node array's rails and skitch hooks), copied into the overlay by make_menu_level. A
  folder and file name of their own: THAW's cars have THUG2's names (veh_cop...) and a model's node array is a global
  named after its file. Cars keep THAW's model, Type, skeleton and suspend / LOD distances and are made when THAW makes
  them (at the start, by a node flag or by a script's Create); a car whose script drives it along its path runs THUG2's
  Car_Generic01 on those waypoints, the others keep their own trigger script (Skate Ranch's crane, Santa Monica's ferris
  cars - the wheel turns as in THAW and carries the cars upright with their rails: `Obj_LockToObject ... no_rotate`;
  TP-8's static ferris rails only in network games, PC-THAW-15). Game objects with a model (goal letters, CTF flags,
  arrows, tapes, the classic icon) keep THAW's model and are made when THAW makes them (mostly by its goals and game
  modes). `node thaw_levels/node_inventory.ts` counts what THAW's levels place, by class, model kind and how it is made.
- THAW's props (round THAWALL): a GameObject whose `profile` is one of THAW's rigid bodies (`scripts\profile_levelobj.qb`:
  chairs, tables, barrels, AC units, plants, barricades... 198 in 6 areas) is THUG2's form of the same object, a bouncy
  LevelObject with the profile's keys (contacts, centre of mass, coefficients, sound type); the profile's model is put
  in the level's scene and collision under the node's name (a LevelObject's model is its sector). Its BounceScript
  (THAW's particle bursts) is not brought: THAW's particle parameters aren't checked against THUG2's.
- Commands THAW calls by another name: `IsInNodeArray` is THAW's second name of `NodeExists` (one function in THAW's
  command table; THUG2's NodeExists does the same) and is written as NodeExists (`COMMAND_ALIASES`,
  thaw/thaw_scripts.ts) - Downtown's metro boards are put back as the skater leaves.
- Streams: the streams the brought scripts play (PlayStream / Obj_PlayStream - Vans Park's gates) are taken as THAW has
  them (Bink audio, `data\streams\bik\bik.wad` by `bik.dat`) into `<staging>\streams\thaw\` (a stream pack:
  pcm.wad + pcm.dat), which make_menu_level installs and the game adds to its streams. THUG2's own streams stay THUG2's.
- THUGPRO's TP-6 flags: a node absent in network games (AbsentInNetGames once TP-6's flags are on) keeps THAW's
  CreatedAtStart - TP-6's edit there changes only offline games, which keep THAW's (Vans Park's elevator doors, peds,
  particles, traffic); restarts are THUGPRO's everywhere.
- Level structure: THAW's name, the TestLevel_Sky sky, THUG2's default lighting (THAW lights by its time of day
  manager), no music, no goals.
