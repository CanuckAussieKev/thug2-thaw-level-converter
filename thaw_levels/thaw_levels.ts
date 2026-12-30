// NOT ORIGINAL - converts Tony Hawk's American Wasteland (PC) levels to THUG2's formats so that THUG2 can load and
// play them (see README.md). Nothing of either game is stored in the repo: the files are made from the user's copies.
//
//   node thaw_levels/thaw_levels.ts selfcheck [--thug2 C:\Games\THUG2] [--thaw C:\Games\THAW]
//   node thaw_levels/thaw_levels.ts convert [levels...] [--thug2 ...] [--thaw ...] [--out <folder>]
//   then: node tools/pipeline/menu_level/make_menu_level.ts   (installs them into the data overlay, with level select signs)
//
// convert reads each level's "net" archive (<thaw>\Game\data\worlds\worldzones\<zone>\<zone>_net.pak.wpc: the area
// alone, as THAW loads it for classic and online games), the sky (data\skies\TestLevel_Sky), data\pak\qb.pak.wpc's
// levels.qb and data\pak\dbg.pak.wpc's checksum names, and writes <thug2>\thug2-decomp-thaw\ (not read by the game):
// levels\<level>\<level>.scn.xbx / .tex.xbx / .col.xbx / .qb (the node array; <level>: levelName), the sky's scene and
// textures, and levels.json (what make_menu_level.ts adds to Levels.qb and the level select:
// thug2-level-converter-core/level_port/ported_levels.ts).

import * as fs from "node:fs";
import * as path from "node:path";
import { parseArgs } from "node:util";
import { FormatError } from "thug2-level-converter-core/level_port/binio.ts";
import * as common from "thug2-level-converter-core/level_port/common.ts";
import { recordDrop, setDropScope } from "thug2-level-converter-core/level_port/drop_audit.ts";
import * as geometry from "thug2-level-converter-core/level_port/geometry.ts";
import * as nodes from "thug2-level-converter-core/level_port/nodes.ts";
import * as pedRigs from "thug2-level-converter-core/level_port/ped_rigs.ts";
import * as pedsCars from "thug2-level-converter-core/level_port/peds_cars.ts";
import * as portedLevels from "thug2-level-converter-core/level_port/ported_levels.ts";
import * as proximHide from "thug2-level-converter-core/level_port/proxim_hide.ts";
import * as qb from "thug2-level-converter-core/level_port/qb.ts";
import { checksum, Name, type QbValue, Struct, Vector } from "thug2-level-converter-core/level_port/qb.ts";
import * as scriptPort from "thug2-level-converter-core/level_port/script_port.ts";
import * as staging from "thug2-level-converter-core/level_port/staging.ts";
import * as streamPack from "thug2-level-converter-core/level_port/stream_pack.ts";
import * as tex from "thug2-level-converter-core/level_port/tex.ts";
import * as thug2Col from "thug2-level-converter-core/level_port/thug2_col.ts";
import * as thug2Scene from "thug2-level-converter-core/level_port/thug2_scene.ts";
import { exitWith, isMain, print, runMain } from "thug2-level-converter-core/lib/cli.ts";
import { findPath, resolveInstall } from "thug2-level-converter-core/lib/install.ts";
import { requireNs } from "thug2-level-converter-core/lib/neverscript.ts";
import { formatG, maxOf, minOf, parseFloatStrict, roundHalfEven } from "thug2-level-converter-core/lib/numbers.ts";
import { StructError } from "thug2-level-converter-core/lib/struct.ts";
import { hex8, titleCase, valueText } from "thug2-level-converter-core/lib/text.ts";
import * as handEdits from "thug2-thugpro-compat/hand_edits.ts";
import * as netScope from "thug2-thugpro-compat/net_scope.ts";
import * as compat from "thug2-thugpro-compat/profile.ts";
import * as thugproGoals from "thug2-thugpro-compat/thugpro_goals.ts";
import * as thugproKills from "thug2-thugpro-compat/thugpro_kills.ts";
import { applyNodeFlags, nodeFlagScript } from "../thaw/node_flags.ts";
import * as thaw from "../thaw/thaw.ts";
import * as thawParticles from "../thaw/thaw_particle_textures.ts";
import * as thawPeds from "../thaw/thaw_peds.ts";
import { THAW_PLATFORM } from "../thaw/thaw_platform.ts";
import * as thawScripts from "../thaw/thaw_scripts.ts";
import * as thawSfx from "../thaw/thaw_sfx.ts";
import * as thugproEdits from "./thugpro_edits.ts";
import * as thugproNew from "./thugpro_new.ts";

export { applyNodeFlags, findPath, nodeFlagScript }; // (lib/install.ts since the split)

export const STAGING = "thug2-decomp-thaw";
const SKY = "TestLevel_Sky"; // every THAW level's sky (levels.qb), coloured by the time of day

// THAW's levels: zone (the folder, archives and levels.qb's level=), the level select's sign text, where it is, a
// THUG2 level select sign that suits it, the sign's level number (unique: THPS4 19-31, THUG1 40-58, THPS3 60-76) and
// whether `convert` makes it by default. Classic mode's levels first, then the story's areas of Los Angeles.
export type Level = [zone: string, sign: string, location: string, icon: string, num: number, byDefault: boolean];
export const LEVELS: readonly Level[] = [
    // zone      sign text            location                                  icon              num  default
    ["Z_CH", "CHICAGO", "Chicago, Illinois, USA", "sign_boston", 80, true],
    ["Z_MA", "THE MALL", "a shopping mall (no place named)", "sign_training", 81, true],
    ["Z_DN", "MINNEAPOLIS", "Minneapolis, Minnesota, USA", "sign_boston", 82, true],
    ["Z_JA", "KYOTO", "Kyoto, Japan", "sign_airport", 83, true],
    ["Z_SZ", "SANTA CRUZ", "Santa Cruz, California, USA", "sign_la", 84, true],
    ["Z_SV2", "THE RUINS", "ruins (no place named)", "sign_skatopia", 85, true],
    ["Z_SV", "VANS PARK", "Los Angeles, California, USA", "sign_la", 86, true],
    ["Z_HO", "HOLLYWOOD", "Hollywood, Los Angeles, USA", "sign_la", 87, true],
    ["Z_BH", "BEVERLY HILLS", "Beverly Hills, Los Angeles, USA", "sign_la", 88, true],
    ["Z_DT", "DOWNTOWN", "Downtown Los Angeles, USA", "sign_la", 89, true],
    ["Z_EL", "EAST LOS ANGELES", "East Los Angeles, USA", "sign_la", 90, true],
    ["Z_SM", "SANTA MONICA", "Santa Monica, Los Angeles, USA", "sign_la", 91, true],
    ["Z_SR", "SKATE RANCH", "Los Angeles, California, USA", "sign_la", 92, true],
    ["Z_LV", "CASINO", "Los Angeles, California, USA", "sign_la", 93, true],
    ["Z_OI", "OIL RIG", "off Los Angeles, California, USA", "sign_la", 94, true],
];
const BY_ZONE = new Map(LEVELS.map((level) => [level[0].toLowerCase(), level]));

// THUGPRO compatibility (online play with THUGPRO's own THAW ports). Everything
// here is worked out from THAW's own files; THUGPRO's toolchain and installed levels were only the reference for what
// is needed (thugpro_compare.ts compares the result with them) - nothing of theirs is copied.
// - levelName: the level's name in THUG2 - its folder and files, Load_<name> / Level_<name>, <name>_NodeArray: THAW's
//   zone name in lower case (z_ma). A network game's change-level message (0x46) and start info (0x33) carry only the
//   load script's checksum and the other side runs the script of that checksum, so the two sides' names have to be
//   the same. THUGPRO names 11 of the 15 the same way; Chicago, Kyoto, Santa Cruz and Vans Park it renamed (those
//   need a translation - see thaw.md).
// - frameShift: where the area sits. Skater positions travel as world coordinates (x / z in half units, y in
//   quarters, signed 16 bits), so both sides have to put the level at the same place. Each area that has a
//   <zone>_Zone_Origin node is moved by minus its Pos (every axis; nodes, particles, scene and collision alike) - the
//   rule THUGPRO's toolchain applies (approach from Morten1337's thugpro_toolchain: find_zone_origin.py +
//   node_position_patcher.py + THUGPRO_SceneObjectTool -origin).
// What THUGPRO chose that isn't THAW data - four level names, Vans Park left unmoved, East LA's and Santa Monica's own
// offsets - is in the compatibility profile thug2-thugpro-compat/thugpro/thaw_levels.json (its README.md lists every such
// choice, TP-1...; --compat none leaves them out): setCompat() loads it.
export const COMPAT = {
    levelNames: new Map<string, string>(),
    frameKept: new Set<string>(),
    // TP-50: per area, the kinds of game-mode node (ctf, flag, koth, team_restart) that keep the zone prefix in THUGPRO
    prefixKept: new Map<string, Set<string>>(),
    // TP-53: THAW's face flag bits 0x4000 / 0x8000 kept, as THUGPRO's collision has them
    faceHighBits: false,
    // TP-65: exact float vertices, not THUG2's sixteenth grid (THUGPRO's collision has none on the grid; a moved object's
    // vertices were rounded by up to 0.031)
    floatVerts: false,
    // TP-66: the trigger bit of a face stays whatever the node (THUGPRO's collision keeps THAW's)
    keepTriggerFaces: false,
    colEdits: {} as Record<string, unknown>, // TP-37 / 38 / 39: hand_edits by zone (hand_edits.levelColEdits)
    // TP-52: the node classes THUGPRO keeps whole (THAW's keys), the ones of them made but not created, the keys it takes off
    nodeClasses: { keep: new Set<string>(), notMade: new Set<string>(), unset: new Map<string, string[]>() },
    frameAdjust: new Map<string, number[]>(),
    spawns: new Map<string, ZoneSpawns>(),
    // TP-5...TP-9: THUGPRO's other hand edits (thugpro_edits.ts), the profile's sections by name
    edits: {} as Record<string, Record<string, unknown>>,
    // TPN-THAW-1...TPN-THAW-5: THUGPRO's own content, by reference (thugpro_new.ts; --no-thugpro-new: none)
    thugproNew: {} as Record<string, thugproNew.ZoneNew>,
    // TP-40: THUGPRO's node flag values where they differ from THAW's non-story ones, per zone (zoneNodeFlags)
    nodeFlagValues: new Map<string, Map<number, NodeFlagValue>>(),
    // TP-73: THUGPRO's goal scripts (thug2-thugpro-compat/thugpro_goals.ts); the install, once cmdConvert opened it
    goals: { enabled: false, engineOnly: new Set<number>() } as thugproGoals.GoalSettings,
    goalsInstall: null as thugproGoals.ThugproScripts | null,
    // TP-80: the scripts THUGPRO's brought scripts call (thugpro_goals.thugproCallees); the install, once cmdConvert
    // opened it (none there, or no THUGPRO content: nothing)
    calleesInstall: null as thugproGoals.ThugproScripts | null,
    killZones: false, // (TP-76: THUGPRO's kill zones - thug2-thugpro-compat/thugpro_kills.ts)
    // TP-9's network split (thaw_levels.json `collision_scope` network_only_set, round FIX B3): a TP-9 edit that sets any
    // of these face bits goes only into the level's network collision (networkOnly)
    netOnlySet: 0,
};

// Whether a TP-9 face edit belongs to network games only: it sets a bit of `collision_scope` network_only_set (0x10,
// non-collidable: THAW's skater collides with those faces - its feelers skip only 0x10 faces, as THUG2's, coll_obj.h
// - and THUGPRO's passes through them; a physical difference, so single-player keeps THAW's face and network games get
// THUGPRO's). Such edits go into <level>_network.col.xbx, which THUG2 loads in a network game instead of
// <level>.col.xbx (engine_scene_sectors.cpp WorldScene::load_collision_file); the base file keeps THAW's faces.
export const networkOnly = (edit: thugproEdits.FaceEdit): boolean => (edit[1] & COMPAT.netOnlySet) !== 0;

// A copy of a collision file whose objects and faces can be edited apart from the original's.
export function copyCol(col: thug2Col.ColFile): thug2Col.ColFile {
    const out: thug2Col.ColFile = {
        objects: col.objects.map((o) => ({ ...o, faces: o.faces.map((f) => [...f] as thug2Col.Face) })),
    };
    if (col.pad !== undefined) out.pad = col.pad;
    return out;
}

// TP-40 (thaw_levels.json `node_flag_values`): one flag's value in THUGPRO's table and in THAW's non-story state.
export interface NodeFlagValue {
    flag: string;
    thaw: boolean;
    thugpro: boolean;
}

// TPN-THAW-1...TPN-THAW-5: the zone's THUGPRO content entries, or null (none, --compat none or --no-thugpro-new).
export const newFor = (zone: string): thugproNew.ZoneNew | null => COMPAT.thugproNew[zone.toUpperCase()] ?? null;

// TP-5...TP-9: the zone's edits from the profile, or null (none, or --compat none).
export const editsFor = (zone: string): thugproEdits.ZoneEdits | null => thugproEdits.zoneEdits(COMPAT.edits, zone);

// TP-4 (thug2-thugpro-compat/thugpro/thaw_levels.json `spawns`): a network spawn - a restart with Multiplayer / Horse / CTF /
// Team in its restart_types - as THUGPRO's THAW port has it where THUGPRO hand-edited it (moved it, changed its
// types, or added it). `node`: our node of that name changed (pos / angles in THAW's own frame - the level's frame
// shift is added as for every node; restart_types: the new list, [] = none); without `node`: a spawn added in our
// form (Restart, CreatedAtStart, `type`, `restart_types`; `dropin`: it runs the level's drop-in script, THUG2's
// MakeSkaterGoto DropIn). `order`: every network spawn of the level (our names; the added ones TRG_Net_Spawn01...)
// in THUGPRO's order - THUG2 starts player n at the n-th Multiplayer restart of the node array and respawns at
// one of the first 8 (Skate 0x00566100 -> GetRestartNode 0x0046B790; CSkater::MoveToRandomRestart 0x00580830:
// Rnd(8)), so the order is part of a fair start too. Extracted by
// `node thaw_levels/thugpro_compare.ts --extract-thugpro`.
export interface ZoneSpawns {
    edits: SpawnEdit[];
    order?: string[];
}
export interface SpawnEdit {
    node?: string;
    pos?: number[];
    angles?: number[];
    type?: string;
    restart_types?: string[];
    dropin?: boolean;
}

// The compatibility profile's THAW data (thug2-thugpro-compat/profile.ts): "thugpro" (the default) or "none".
export function setCompat(name: string, withThugproNew = true): void {
    const profile = compat.load(name);
    COMPAT.thugproNew = withThugproNew ? thugproNew.fromEntries(compat.thugproNew(profile, "thaw_levels")) : {};
    COMPAT.levelNames = new Map(Object.entries(profile.section("thaw_levels", "level_names")) as [string, string][]);
    COMPAT.goals = thugproGoals.goalSettings(profile.file("thaw_levels"));
    COMPAT.killZones = thugproKills.killSettings(profile.file("thaw_levels")).enabled;
    COMPAT.frameKept = new Set(
        ((profile.section("thaw_levels", "frame_kept") as { zones?: string[] }).zones ?? []) as string[],
    );
    COMPAT.prefixKept = new Map(
        Object.entries(
            (profile.section("thaw_levels", "prefix_kept") as { zones?: Record<string, string[]> }).zones ?? {},
        ).map(([zone, kinds]) => [zone.toUpperCase(), new Set(kinds)]),
    );
    const classes = profile.section("thaw_levels", "node_classes") as {
        keep?: string[];
        not_made?: string[];
        unset?: Record<string, string[]>;
    };
    COMPAT.nodeClasses = {
        keep: new Set(classes.keep ?? []),
        notMade: new Set(classes.not_made ?? []),
        unset: new Map(Object.entries(classes.unset ?? {})),
    };
    COMPAT.faceHighBits =
        (profile.section("thaw_levels", "face_flags") as { keep_high_bits?: boolean }).keep_high_bits === true;
    COMPAT.floatVerts =
        (profile.section("thaw_levels", "collision_format") as { fixed_point?: boolean }).fixed_point === false;
    COMPAT.keepTriggerFaces =
        (profile.section("thaw_levels", "face_flags") as { keep_trigger_faces?: boolean }).keep_trigger_faces === true;
    COMPAT.colEdits = profile.section("thaw_levels", "hand_edits");
    COMPAT.netOnlySet =
        (profile.section("thaw_levels", "collision_scope") as { network_only_set?: number }).network_only_set ?? 0;
    COMPAT.frameAdjust = new Map(
        Object.entries(profile.section("thaw_levels", "frame_adjust")) as [string, number[]][],
    );
    COMPAT.spawns = new Map(Object.entries(profile.section("thaw_levels", "spawns")) as [string, ZoneSpawns][]);
    COMPAT.nodeFlagValues = new Map(
        Object.entries(profile.section("thaw_levels", "node_flag_values")).map(([zone, flags]) => [
            zone.toUpperCase(),
            new Map(
                Object.entries(flags as Record<string, { thaw: number; thugpro: number }>).map(([flag, v]) => [
                    checksum(flag),
                    { flag, thaw: v.thaw !== 0, thugpro: v.thugpro !== 0 },
                ]),
            ),
        ]),
    );
    COMPAT.edits = Object.fromEntries(
        ["node_edits", "node_flags", "removed", "added", "collision", "full_archive"].map((s) => [
            s,
            profile.section("thaw_levels", s),
        ]),
    );
}

// The level's drop-in script (TP-4's added spawns run it: the skater drops in, as THUG2's MakeSkaterGoto DropIn).
export const dropInName = (level: string): string => `${level}_net_dropin`;

// TP-4: the profile's spawn edits applied to the converted nodes (before the frame shift: positions are THAW's
// frame). Added spawns go at the end; then the spawns' slots in the array are refilled in THUGPRO's order (`order`;
// every node's Links follow - the approach of thug2-thug1-level-converter/thug1_levels' TP-31; nodes.convertNodes' Player1-first swap
// can stay: it only exchanges two slots before the refill). Returns the NeverScript to add (the drop-in script) or "".
export function applySpawns(
    zone: string,
    level: string,
    converted: Struct[],
    names: Map<number, string>,
    report: string[],
): string {
    const entry = COMPAT.spawns.get(zone.toUpperCase());
    if (entry === undefined) return "";
    const edits = entry.edits ?? [];
    const key = (text: string): Name => {
        const value = checksum(text);
        if (!names.has(value)) names.set(value, text);
        return new Name(value);
    };
    const vector = (v: readonly number[]): Vector => new Vector("vector", [...v]);
    const setKey = (node: Struct, k: string, value: QbValue | null): void => {
        const c = checksum(k);
        const at = node.entries.findIndex(([n]) => n !== null && n.value === c);
        if (value === null) {
            if (at >= 0) node.entries.splice(at, 1);
        } else if (at >= 0) node.entries[at] = [node.entries[at]![0], value];
        else node.entries.push([key(k), value]);
    };
    let changed = 0;
    let added = 0;
    let dropIn = false;
    for (const e of edits) {
        let node: Struct;
        if (e.node !== undefined) {
            const wanted = checksum(e.node);
            const found = converted.find((n) => {
                const nm = n.get("Name");
                return nm instanceof Name && nm.value === wanted && nodes.classOf(n, names) === "restart";
            });
            if (found === undefined) throw new FormatError(`${zone}: TP-4 names ${e.node}, not a restart of the level`);
            node = found;
            changed += 1;
        } else {
            added += 1;
            node = new Struct([
                [key("Pos"), vector(e.pos ?? [0, 0, 0])],
                [key("Angles"), vector(e.angles ?? [0, 0, 0])],
                [key("Name"), key(`TRG_Net_Spawn${String(added).padStart(2, "0")}`)],
                [key("Class"), key("Restart")],
                [key("Type"), key(e.type ?? "Multiplayer")],
                [null, key("CreatedAtStart")],
                [key("RestartName"), `Multi: Spawn ${added}`],
            ]);
            converted.push(node);
        }
        if (e.pos !== undefined) setKey(node, "Pos", vector(e.pos));
        if (e.angles !== undefined) setKey(node, "Angles", vector(e.angles));
        if (e.restart_types !== undefined) {
            setKey(node, "restart_types", e.restart_types.length ? e.restart_types.map(key) : null);
        }
        if (e.dropin) {
            setKey(node, "TriggerScript", key(dropInName(level)));
            dropIn = true;
        }
    }
    let reordered = 0;
    if (entry.order !== undefined) {
        const isSpawn = (n: Struct): boolean => {
            const types = n.get("restart_types");
            return (
                nodes.classOf(n, names) === "restart" &&
                Array.isArray(types) &&
                types.some(
                    (t) => t instanceof Name && nodes.NET_RESTART_TYPES.has((names.get(t.value) ?? "").toLowerCase()),
                )
            );
        };
        const slots = converted.flatMap((n, i) => (isSpawn(n) ? [i] : []));
        const wanted = entry.order.map((text) => {
            const c = checksum(text);
            return converted.findIndex((n) => {
                const nm = n.get("Name");
                return nm instanceof Name && nm.value === c;
            });
        });
        if ([...wanted].sort((a, b) => a - b).join(",") !== slots.join(",")) {
            throw new FormatError(`${zone}: TP-4's spawn order names other restarts than the level's spawns`);
        }
        const moveTo = new Map(wanted.map((from, k) => [from, slots[k]!] as const)); // old index -> new
        const before = [...converted];
        for (const [from, to] of moveTo) converted[to] = before[from]!;
        const links = checksum("Links");
        for (const n of converted) {
            n.entries = n.entries.map(([k, v]) => [
                k,
                k !== null && k.value === links && Array.isArray(v)
                    ? v.map((x) => (typeof x === "number" && moveTo.has(x) ? moveTo.get(x)! : x))
                    : v,
            ]);
        }
        reordered = wanted.filter((from, k) => from !== slots[k]).length;
    }
    report.push(`  TP-4: ${changed} spawn(s) as THUGPRO's, ${added} added, ${reordered} moved to THUGPRO's order`);
    return dropIn ? `script ${dropInName(level)} {\n    MakeSkaterGoto DropIn \n}\n` : "";
}

setCompat("thugpro"); // (the default, also for the tools that import this one: migrate_layouts, thugpro_compare)

// Our own changes to THAW's levels - neither THAW's data nor THUGPRO's (thug2-thugpro-compat/thugpro/thaw_levels.json
// `port_changes`, PC-THAW-n in its README.md): kept under --compat none; --no-port-changes leaves out all but the
// ones a level needs to load (`required`). The converter asks by each entry's `switch`.
export const PORT = { on: new Set<string>() };

export function setPortChanges(enabled: boolean): void {
    PORT.on = new Set(
        compat
            .portChanges("thaw_levels")
            .filter((e) => enabled || e.required)
            .map((e) => String(e.switch)),
    );
}
export const portChange = (name: string): boolean => PORT.on.has(name);

setPortChanges(true);

// The level's THUG2 name: THAW's zone name (z_ma) or the profile's (level_names), or (legacy) the thaw_<xx> this
// converter used before.
export function levelName(zone: string, legacy = false): string {
    if (legacy) return `thaw_${zone.toLowerCase().slice(2)}`;
    return COMPAT.levelNames.get(zone.toUpperCase()) ?? zone.toLowerCase();
}

// A shift in whole sixteenths: collision BSP split points are world coordinates in sixteenths, moved exactly so
// (a face lying on a split stays on its side). Under 1/32 of a unit off the exact origin - far below what the
// network carries (half units).
export function sixteenths(v: readonly number[]): number[] {
    return v.map((x) => roundHalfEven(x * 16.0) / 16.0);
}

// The zone's frame (PC-THAW-1, port_changes `zone_origin_frame`; without it THAW's own world frame): thugproFrame.
export function frameShift(zone: string, array: readonly QbValue[], names: ReadonlyMap<number, string>): number[] {
    return portChange("zone_origin_frame") ? thugproFrame(zone, array, names) : [0.0, 0.0, 0.0];
}

// THUGPRO's frame for the zone (what its THAW ports and thugpro_new's pieces are in): minus the Pos of its
// <zone>_Zone_Origin node plus the profile's frame_adjust (in whole sixteenths), or no move when it has none or is in
// the profile's frame_kept.
export function thugproFrame(zone: string, array: readonly QbValue[], _names: ReadonlyMap<number, string>): number[] {
    if (COMPAT.frameKept.has(zone.toUpperCase())) return [0.0, 0.0, 0.0];
    const origin = checksum(`${zone}_Zone_Origin`);
    const adjust = COMPAT.frameAdjust.get(zone.toUpperCase()) ?? [0.0, 0.0, 0.0];
    for (const node of array) {
        const name = node instanceof Struct ? node.get("Name") : undefined;
        if (node instanceof Struct && name instanceof Name && name.value === origin) {
            const pos = node.get("Pos");
            if (pos instanceof Vector && pos.kind === "vector") {
                // (zip: as many as both have)
                const n = Math.min(pos.values.length, adjust.length);
                const exact = pos.values.slice(0, n).map((x, k) => -x + adjust[k]!);
                // (TP-65: THUGPRO's frame is exact, its collision vertices are floats - no rounding to the grid)
                return COMPAT.floatVerts ? exact : sixteenths(exact);
            }
        }
    }
    return [0.0, 0.0, 0.0];
}

// Collision face flags kept: THUG2's meanings up to 0x1000 (invisible), and 0x2000 - not taggable: THUG2's graffiti
// tagging feelers ignore faces with 0x3000 (SetIgnore(0x3000, 0) at 0x0051DF71 / 0x0051E74B), its own levels have it
// (6,555 faces, mostly walls), and THAW means the same (its Z_MA scripts name it mFD_NOT_TAGGABLE). 0x4000 / 0x8000:
// dropped (their THUG2 readers aren't known yet).
export const FACE_KEEP = 0x3fff;
// Material pass flags THUG2 has the data for here (uv wibble only with its values, below): textured, environment,
// decal, smooth, transparent, ignore vertex alpha. (0x80, texture animation 0x800, 0x80000... dropped.)
const PASS_KEEP =
    thug2Scene.PASS_TEXTURED |
    thug2Scene.PASS_ENVIRONMENT |
    thug2Scene.PASS_DECAL |
    thug2Scene.PASS_SMOOTH |
    thug2Scene.PASS_TRANSPARENT |
    thug2Scene.PASS_IGNORE_VERTEX_ALPHA;
const BLEND_MODES = 14; // THUG2's blend modes 0..13; THAW's others (rare) become 5 (blend)
// Blend modes that mix by the previous pass's alpha: THUG2's pixel shader (0x004DD2C0) reads it from r1 after a pass
// that wrote r1.a - after another of these (which writes only r1.rgb) the ps.1.1 doesn't assemble and the game
// crashes loading (Santa Monica: one material 0, 13, 13). Such a pass is left out.
const BLEND_BY_PREVIOUS = [12, 13];
const DEFAULT_MIP = [1, 4, -8.0, -8.0]; // as nearly every material of THUG2's own levels

// --- files ------------------------------------------------------------------------------------------------------

export function zonePak(thawFolder: string, zone: string): string | null {
    return findPath(resolveInstall(thawFolder, "thaw"), "data", "worlds", "worldzones", zone, `${zone}_net.pak.wpc`);
}

// {".geom" / ".tex" / ".col": data, "<file name>.qb": data} of a zone's archive, without its _sfx sub-zone.
export function zoneFiles(file: string): Map<string, Buffer> {
    const files = new Map<string, Buffer>();
    for (const [entry, data] of thaw.pakFiles(file)) {
        if (entry.flags & thaw.PAK_SFX) continue;
        if (entry.path) files.set(path.win32.basename(entry.path).toLowerCase().replaceAll(".wpc", ""), data);
        else if ([".geom", ".tex", ".col"].includes(entry.extension)) files.set(entry.extension, data);
    }
    return files;
}

// TP-6: THAW's full zone archive (<zone>.pak.wpc, with the story's pieces; without its _sfx sub-zone), for the pieces
// THUGPRO shows in network games that the net archive hasn't. `sfx` (TP-72): the _sfx sub-zone's collision objects -
// its sound emitters' and trigger boxes', every one without faces - appended to the zone's, as THUGPRO's collision of
// six areas has them (Z_BH 54, Z_HO 36, Z_SV2 69, Z_SR 22, Z_DT 40, Z_MA 55: all of them, after the zone's own).
export function fullArchive(thawFolder: string, zone: string, sfx = false): thugproEdits.FullArchive {
    const file = findPath(resolveInstall(thawFolder, "thaw"), "data", "worlds", "worldzones", zone, `${zone}.pak.wpc`);
    if (file === null) throw new FormatError(`${zone}: no ${zone}.pak.wpc (TP-6 needs THAW's full archive)`);
    const files = zoneFiles(file);
    const col = thaw.readCol(need(files, ".col"), `${zone}.col`);
    if (sfx) {
        for (const [entry, data] of thaw.pakFiles(file)) {
            if (!(entry.flags & thaw.PAK_SFX) || entry.extension !== ".col") continue;
            col.objects.push(...thaw.readCol(data, `${zone}_sfx.col`).objects);
        }
    }
    return {
        geom: thaw.readGeom(need(files, ".geom"), `${zone}.geom`),
        col,
        tex: thaw.readTex(need(files, ".tex"), `${zone}.tex`),
    };
}

// files[key], raising as Python's dict does
export function need(files: ReadonlyMap<string, Buffer>, key: string): Buffer {
    const data = files.get(key);
    if (data === undefined) throw new RangeError(`KeyError: '${key}'`);
    return data;
}

// The zone's node array as THAW has it (its includes expanded).
export function zoneArray(files: ReadonlyMap<string, Buffer>, zone: string, names: Map<number, string>): QbValue[] {
    const low = zone.toLowerCase();
    const data = files.get(`${low}.qb`);
    if (data === undefined) throw new FormatError(`${zone}: no ${low}.qb in its archive`);
    const q = new thaw.QbItems(data, `${low}.qb`, names);
    const array = q.get(`${zone}_NodeArray`);
    if (!Array.isArray(array)) throw new FormatError(`${zone}: no ${zone}_NodeArray`);
    return nodes.expandIncludes(array, new Map(q.globals.map(([key, value]) => [key.value, value])));
}

function levelStructs(thawFolder: string, names: Map<number, string>): Map<string, Struct> {
    const found = thaw
        .pakFiles(findPath(resolveInstall(thawFolder, "thaw"), "data", "pak", "qb.pak.wpc")!)
        .find(([e]) => e.path?.toLowerCase().endsWith("\\levels.qb.wpc"));
    if (found === undefined) throw new RangeError("StopIteration: no levels.qb");
    const q = new thaw.QbItems(found[1], "levels.qb", names);
    const out = new Map<string, Struct>();
    for (const [, value] of q.globals) {
        const level = value instanceof Struct ? value.get("level") : undefined;
        if (value instanceof Struct && typeof level === "string" && !out.has(level.toLowerCase())) {
            out.set(level.toLowerCase(), value);
        }
    }
    return out;
}

// --- node flags -------------------------------------------------------------------------------------------------

// (the node flag scripts' reading and applying: thaw/node_flags.ts - Project 8's converter reads its flags so too)
const NODEFLAG_SCRIPT = "game_progress_set_non_story_mode_nodeflags";

// The node flags as THAW's non-story games have them (data\pak\qb.pak.wpc's chapter_info.qb).
export function nonStoryNodeFlags(thawFolder: string, names: Map<number, string>): Map<number, boolean> {
    const found = thaw
        .pakFiles(findPath(resolveInstall(thawFolder, "thaw"), "data", "pak", "qb.pak.wpc")!)
        .find(([e]) => e.path?.toLowerCase().endsWith("\\chapter_info.qb.wpc"));
    if (found === undefined) throw new FormatError(`${thawFolder}: no chapter_info.qb in qb.pak (THAW's node flags)`);
    const q = new thaw.QbItems(found[1], "chapter_info.qb", names);
    return nodeFlagScript(q.scriptData, checksum(NODEFLAG_SCRIPT), q.name);
}

// TP-40: the node flags a zone's nodes are made from - THAW's non-story values with THUGPRO's on top where its table
// differs (thaw_levels.json `node_flag_values`: the dino head at Skate Ranch, Oil Rig's derrick before it is taken...
// - not the real THAW's state, kept for online play with THUGPRO). A THAW value other than the one the entry records
// is reported (THAW's data or our reading of it changed); THUGPRO's value is applied anyway.
export function zoneNodeFlags(
    zone: string,
    flags: ReadonlyMap<number, boolean>,
    report: string[] = [],
): ReadonlyMap<number, boolean> {
    const values = COMPAT.nodeFlagValues.get(zone.toUpperCase());
    if (values === undefined || !values.size) return flags;
    const out = new Map(flags);
    for (const [key, v] of values) {
        const thaw = flags.get(key) ?? false;
        if (thaw !== v.thaw) {
            report.push(
                `  TP-40: ${v.flag} is ${thaw ? "on" : "off"} in THAW, the profile expects ${v.thaw ? "on" : "off"}`,
            );
        }
        out.set(key, v.thugpro);
    }
    report.push(`  TP-40: ${values.size} node flags as THUGPRO's table has them (not THAW's non-story values)`);
    return out;
}

// --- scene ------------------------------------------------------------------------------------------------------

export function toThug2Material(m: thaw.GeomMaterial): thug2Scene.Material {
    const passes: thug2Scene.Pass[] = [];
    for (const p of m.passes) {
        let flags = p.flags & PASS_KEEP;
        if (p.flags & thug2Scene.PASS_UV_WIBBLE && p.uvWibble !== undefined) flags |= thug2Scene.PASS_UV_WIBBLE;
        const mode = p.blend & 0xff;
        const [r, g, b] = p.color as [number, number, number, number];
        const out: thug2Scene.Pass = {
            texture: p.texture,
            flags,
            hasColor: [r, g, b].some((c) => Math.abs(c - 0.5) > 1e-6) ? 1 : 0,
            color: [r, g, b],
            blendMode: mode < BLEND_MODES ? mode : 5,
            fixedAlpha: p.blend >>> 24,
            uAddress: p.address[0]!,
            vAddress: p.address[1]!,
            envmapTiling: p.envTiling,
            filtering: p.filtering,
            mip: DEFAULT_MIP,
        };
        if (flags & thug2Scene.PASS_UV_WIBBLE) out.uvWibble = p.uvWibble!.slice(0, 8);
        if (
            passes.length >= 2 &&
            BLEND_BY_PREVIOUS.includes(out.blendMode) &&
            BLEND_BY_PREVIOUS.includes(passes[passes.length - 1]!.blendMode)
        ) {
            continue;
        }
        passes.push(out);
    }
    return {
        checksum: m.checksum,
        nameChecksum: m.nameChecksum,
        passes,
        alphaCutoff: m.alphaCutoff,
        sorted: 0,
        drawOrder: m.drawOrder,
        singleSided: 0,
        noBackfaceCulling: m.doubleSided ? 1 : 0,
        zBias: m.zBias,
        grassify: 0,
        specularPower: 0.0,
    };
}

const FVF_TEXCOUNT = 0xf00;

// THAW's FVF vertices as THUG2's (position, normal when there are some, colour, at least one uv set), moved by
// `shift`. Returns [data, stride, fvf, hasNormals].
export function meshVertices(m: thaw.GeomMesh, shift: readonly number[]): [Buffer, number, number, boolean] {
    const fvf = m.fvf;
    const hasNormals = Boolean(fvf & thug2Scene.FVF_NORMAL);
    let sets = (fvf & FVF_TEXCOUNT) >> thug2Scene.FVF_TEXCOUNT_SHIFT;
    const hasDiffuse = Boolean(fvf & thug2Scene.FVF_DIFFUSE);
    const expected = 12 + (hasNormals ? 12 : 0) + (hasDiffuse ? 4 : 0) + 8 * sets;
    if (
        fvf & ~(thug2Scene.FVF_XYZ | thug2Scene.FVF_NORMAL | thug2Scene.FVF_DIFFUSE | FVF_TEXCOUNT) ||
        expected !== m.stride
    ) {
        throw new FormatError(`mesh FVF ${fvf.toString(16).toUpperCase()} with stride ${m.stride}`);
    }
    const src = m.vertices;
    const stride = m.stride;
    const newStride = 12 + (hasNormals ? 12 : 0) + 4 + 8 * Math.max(sets, 1);
    const out = Buffer.alloc(m.vertexCount * newStride);
    let o = 0;
    for (let i = 0; i < m.vertexCount; i++) {
        const v = i * stride;
        for (let k = 0; k < 3; k++) out.writeFloatLE(src.readFloatLE(v + 4 * k) + shift[k]!, o + 4 * k);
        o += 12;
        let at = v + 12;
        if (hasNormals) {
            src.copy(out, o, at, at + 12);
            o += 12;
            at += 12;
        }
        if (hasDiffuse) {
            src.copy(out, o, at, at + 4);
            o += 4;
            at += 4;
        } else {
            out.fill(0x80, o, o + 4);
            o += 4;
        }
        if (sets) {
            src.copy(out, o, at, v + stride);
            o += v + stride - at;
        } else {
            o += 8; // (zeros)
        }
    }
    sets = Math.max(sets, 1);
    let newFvf = thug2Scene.FVF_XYZ | thug2Scene.FVF_DIFFUSE | (sets << thug2Scene.FVF_TEXCOUNT_SHIFT);
    if (hasNormals) newFvf |= thug2Scene.FVF_NORMAL;
    return [out, newStride, newFvf, hasNormals];
}

// THAW's scene as THUG2's: the materials mapped (toThug2Material), a THUG2 sector per THAW sector with its meshes'
// vertices and strips as they are. `drop`: sector checksums left out (the far-away LOD copies). `local`: sectors in
// their own space (the LevelObjects'), not moved by `shift`.
export function convertScene(
    geom: thaw.Geom,
    warnings: string[],
    shift: readonly number[] = [0.0, 0.0, 0.0],
    drop: ReadonlySet<number> = new Set(),
    local: ReadonlySet<number> = new Set(),
): thug2Scene.Scene {
    const materials = geom.materials.map(toThug2Material);
    const byChecksum = new Map(materials.map((m) => [m.checksum, m]));
    const sectors: thug2Scene.Sector[] = [];
    const hexText = (n: number): string => n.toString(16).toUpperCase().padStart(8, "0");
    // (a model's hierarchy - its cars': round THAWALL - kept as it is; a sector moves with the hierarchy object of its
    // checksum, its bone that object's index, as in THUG2's own models: veh_cop's wheel Car_Wheel01 is bone 2 of
    // its hierarchy. A sector no object names: -1, as every sector of a level)
    const hierarchy = geom.hierarchy ?? Buffer.alloc(0);
    const bones = new Map(thaw.hierarchyObjects(hierarchy).map((o) => [o.checksum, o.index]));
    for (const s of geom.sectors) {
        if (drop.has(s.checksum)) continue;
        if (s.flags & thug2Scene.SEC_BILLBOARD) {
            // (every vertex at the pivot: THAW's shader spreads them out to face the camera)
            warnings.push(`sector ${hexText(s.checksum)}: billboard - left out`);
            continue;
        }
        const out: thug2Scene.Sector = {
            checksum: s.checksum,
            bone: bones.get(s.checksum) ?? -1,
            flags: thug2Scene.SEC_TEXCOORDS | thug2Scene.SEC_COLORS,
            bbox: [],
            sphere: [],
            meshes: [],
        };
        const points: number[][] = [];
        for (const m of s.meshes) {
            if (m.strip.length < 3 || !m.vertexCount) continue;
            const material = byChecksum.get(m.material);
            if (material === undefined) {
                warnings.push(`sector ${hex8(s.checksum)}: material ${hex8(m.material)} missing - mesh left out`);
                continue;
            }
            const [data, stride, fvf, hasNormals] = meshVertices(m, local.has(s.checksum) ? [0.0, 0.0, 0.0] : shift);
            if (hasNormals) out.flags |= thug2Scene.SEC_NORMALS;
            const positions: number[][] = [];
            for (let i = 0; i < m.vertexCount; i++) {
                const at = i * stride;
                positions.push([data.readFloatLE(at), data.readFloatLE(at + 4), data.readFloatLE(at + 8)]);
            }
            points.push(...positions);
            const [lo, hi, center, radius] = geometry.bounds(positions);
            const mesh: thug2Scene.Mesh = {
                sphere: [center[0]!, center[1]!, center[2]!, radius],
                bbox: [...lo, ...hi],
                flags: geometry.MESH_THUG2,
                material: m.material,
                lods: [m.strip],
                strips: [m.strip],
                stride,
                vertexCount: m.vertexCount,
                buffers: [[0, data]],
                vertexShader: [fvf, 0],
                offsets: hasNormals ? [12, 24, 28] : [0, 12, 16],
                hasWibble: 0,
                indexSets: 1,
                pixelShader: geometry.pixelShader(material),
            };
            if (mesh.pixelShader === geometry.PS_FROM_MATERIAL) {
                mesh.psValue = 0;
                mesh.psData = Buffer.alloc(0);
            }
            out.meshes.push(mesh);
        }
        if (!out.meshes.length) continue;
        if (out.meshes.some((mesh) => !mesh.offsets[0])) out.flags &= ~thug2Scene.SEC_NORMALS;
        const [lo, hi, center, radius] = geometry.bounds(points);
        out.bbox = [...lo, ...hi];
        out.sphere = [center[0]!, center[1]!, center[2]!, radius];
        sectors.push(out);
    }
    return {
        versions: [1, 1, 1],
        materials,
        sectors,
        hierarchyCount: hierarchy.length / thaw.HIERARCHY_SIZE,
        tail: hierarchy,
    };
}

const NIGHT_NAMES = ["nighton", "_tod_light"];

// The sectors THAW shows only at night (its time of day scripts: NightOn_* lamps and glows, *_tod_light_*
// glows): left out, the levels being lit as by day.
export function nightSectors(geom: thaw.Geom, names: ReadonlyMap<number, string>): Set<number> {
    const out = new Set<number>();
    for (const s of geom.sectors) {
        const text = (names.get(s.checksum) ?? "").toLowerCase();
        if (NIGHT_NAMES.some((word) => text.includes(word))) out.add(s.checksum);
    }
    return out;
}

// --- collision --------------------------------------------------------------------------------------------------

// A BSP tree moved by `shift`: its split points are world coordinates (in sixteenths), not relative to the box.
// Left where they were, a moved object's queries all went down one side of each split and never found the faces
// on the other: The Mall's floors at both ends of its escalator were missing (the walker stopped there, as at a
// drop with no bottom) - 198 of its 1074 objects have splits.
export function moveTree(node: thug2Col.BspNode, shift: readonly number[]): thug2Col.BspNode {
    if (node.kind !== "split") return node;
    return {
        kind: "split",
        axis: node.axis,
        point: node.point + roundHalfEven(shift[node.axis]! * 16.0),
        left: moveTree(node.left, shift),
        right: moveTree(node.right, shift),
    };
}

// THAW's collision is THUG2's (with the reaches and BSP trees): the face flags THUG2 doesn't have dropped, trigger
// faces only for kill zones (THUG2 runs a trigger face's node's TriggerScript without checking it exists), moved
// by `shift` (whole sixteenths: the fixed-point vertices are relative to the box, which moves with them; the BSP
// trees' split points are world coordinates and move too). The breakables' faces are THAW's own too, as THUGPRO's
// (round TPGEO3: The Mall's glass 0xF0 - non-collidable, the skater passes; some breakables are solid in THAW, e.g. East
// LA's skatable 0x1 pieces: THUG2's 0x1150 made them fall-through).
export function convertCol(
    col: thug2Col.ColFile,
    keepTriggers: (checksum: number) => boolean,
    shift: readonly number[],
    drop: ReadonlySet<number> = new Set(),
    local: ReadonlySet<number> = new Set(),
): thug2Col.ColFile {
    const objects: thug2Col.ColObject[] = [];
    const moved = shift.some((x) => x !== 0);
    const faceKeep = COMPAT.faceHighBits ? 0xffff : FACE_KEEP; // (TP-53)
    for (const original of col.objects) {
        if (drop.has(original.checksum)) continue;
        const o = { ...original };
        const keep = COMPAT.keepTriggerFaces || keepTriggers(o.checksum); // (TP-66)
        o.faces = o.faces.map(([flags, terrain, a, b, c]) => [
            keep ? flags & faceKeep : flags & faceKeep & ~thug2Col.FACE_TRIGGER,
            terrain,
            a,
            b,
            c,
        ]);
        if (moved && !local.has(o.checksum)) {
            // (not the LevelObjects': in their own space)
            const b = o.bbox;
            o.bbox = [
                b[0]! + shift[0]!,
                b[1]! + shift[1]!,
                b[2]! + shift[2]!,
                b[3]!,
                b[4]! + shift[0]!,
                b[5]! + shift[1]!,
                b[6]! + shift[2]!,
                b[7]!,
            ];
            o.verts = o.verts.map((v) => [v[0]! + shift[0]!, v[1]! + shift[1]!, v[2]! + shift[2]!]);
            o.bsp = moveTree(o.bsp, shift);
        }
        if (COMPAT.floatVerts) o.fixedVerts = 0; // (TP-65)
        objects.push(o);
    }
    const out: thug2Col.ColFile = { objects };
    if (col.pad !== undefined) out.pad = col.pad;
    return out;
}

// --- nodes ------------------------------------------------------------------------------------------------------

// Every Pos / Position vector of the nodes moved by `shift`.
export function movePositions(value: readonly QbValue[], shift: readonly number[]): void {
    const keys = [checksum("Pos"), checksum("Position")];
    for (const node of value) {
        if (!(node instanceof Struct)) continue;
        node.entries.forEach(([key, v], i) => {
            if (key !== null && keys.includes(key.value) && v instanceof Vector && v.kind === "vector") {
                node.entries[i] = [
                    key,
                    new Vector(
                        "vector",
                        [0, 1, 2].map((k) => v.values[k]! + shift[k]!),
                    ),
                ];
            }
        });
    }
}

export const MULTIPLAYER_NAME = /^trg_(ctf_\w+|flag_(red|blue|green|yellow)(_base)?|koth\d+|team_restart)$/i;

// The game modes' nodes under the names THUG2's own scripts look for (net\ctf.qb: TRG_CTF_Red...; SK4_Scripts'
// team flags: TRG_Flag_Red...) and its levels use (TRG_KOTH01..., TRG_Team_Restart): THAW prefixes them with the
// zone (Z_JA_TRG_CTF_Blue). THUGPRO's toolchain strips the prefix from the same names (thaw_node_array_converter.py
// fix_node_name - approach from Morten1337's thugpro_toolchain). In place; returns how many.
// TP-50: THUGPRO's toolchain left some areas' game-mode names as THAW has them (Minneapolis'; Vans Park's crowns).
export function keepsPrefix(zone: string, short: string): boolean {
    const kinds = COMPAT.prefixKept.get(zone.toUpperCase());
    if (kinds === undefined) return false;
    const l = short.toLowerCase();
    const kind = l.startsWith("trg_ctf_")
        ? "ctf"
        : l.startsWith("trg_flag_")
          ? "flag"
          : l.startsWith("trg_koth")
            ? "koth"
            : "team_restart";
    return kinds.has(kind);
}

export function multiplayerNames(array: readonly QbValue[], zone: string, names: Map<number, string>): number {
    const prefix = `${zone.toLowerCase()}_`;
    let renamed = 0;
    for (const node of array) {
        const name = node instanceof Struct ? node.get("Name") : undefined;
        if (!(node instanceof Struct) || !(name instanceof Name)) continue;
        const text = names.get(name.value) ?? "";
        if (
            text.toLowerCase().startsWith(prefix) &&
            MULTIPLAYER_NAME.test(text.slice(prefix.length)) &&
            !keepsPrefix(zone, text.slice(prefix.length))
        ) {
            const short = text.slice(prefix.length);
            if (!names.has(checksum(short))) names.set(checksum(short), short);
            node.set("Name", new Name(checksum(short)));
            renamed += 1;
        }
    }
    return renamed;
}

const SHATTERS = ["ShatterAndDie", "Shatter", "ShatterFromSkater"].map(checksum);

// Breakable pieces (The Mall's glass doors and panes...): a LevelGeometry node whose TriggerScript - or a script it
// calls - shatters (THAW: MA_BreakGlass name=<the node> = BloodSplat, PlaySound, Kill, ShatterAndDie). Returns their
// trigger scripts. Their scripts are THAW's, translated as any other (thaw_scripts): THUG2 has ShatterAndDie
// (SK4_Scripts) and BloodSplat (bails.qb), THAW's line for line. Without `texture_swap` both games' ShatterAndDie pass
// BA_APM_brokenglass01; on PC THUG2 that changes nothing: CFunc_Shatter (0x005A5090) stores it (0x00491110 -> 0x007004BC),
// and its one reader (0x00490DC0) looks it up and hands it to the shatter builder 0x004BA7A0, which never reads that
// argument - the pieces keep the sector's own material, as THAW's do with the texture THAW has. Only the faces are
// THUG2's (PC-THAW-4: BREAKABLE_FACE).
export function breakableTriggers(
    array: readonly QbValue[],
    scriptQbs: readonly thaw.QbItems[],
    names: Map<number, string>,
    drawn: ReadonlySet<number> | null = null,
): Map<number, number> {
    const scripts = new Map<number, qb.Statement[]>();
    for (const q of scriptQbs) for (const [k, v] of q.scripts) scripts.set(k, v);

    const shatters = (script: number, depth = 0): boolean => {
        for (const line of scripts.get(script) ?? []) {
            for (const [t, p] of line) {
                if (t === 0x16) {
                    const value = scriptPort.u32(p);
                    if (SHATTERS.includes(value)) return true;
                    if (depth < 2 && scripts.has(value) && value !== script && shatters(value, depth + 1)) return true;
                }
            }
        }
        return false;
    };

    const out = new Map<number, number>();
    for (const node of array) {
        if (!(node instanceof Struct) || nodes.classOf(node, names) !== "levelgeometry") continue;
        const trigger = node.get("TriggerScript");
        const name = node.get("Name");
        if (drawn !== null && name instanceof Name && !drawn.has(name.value)) {
            // (collision-only: Shatter / Kill look the scene sector up and read through the null)
            continue;
        }
        if (trigger instanceof Name && name instanceof Name && shatters(trigger.value))
            out.set(trigger.value, name.value);
    }
    return out;
}

// --static (no scripts brought): the breakables' trigger scripts as THUG2's own breakables (its Airport's AP_Shatter):
// PlaySound + Shatter name=<the node> ... + Kill - {trigger script: the commands}, kept with the nodes' trigger faces as
// the kill zones are (without them the glass was a wall: the Mall's way in from the start was shut).
export function breakableScripts(
    array: readonly QbValue[],
    scriptQbs: readonly thaw.QbItems[],
    names: Map<number, string>,
    drawn: ReadonlySet<number> | null = null,
): Map<number, string> {
    const out = new Map<number, string>();
    for (const [trigger, name] of breakableTriggers(array, scriptQbs, names, drawn)) {
        const text = qb.nameText(name, names);
        out.set(
            trigger,
            "PlaySound HitGlassPane2x vol=100\n" +
                `    Shatter name=${text} area=4000 variance=4 vel_x=50 vel_y=50 vel_z=50 spread=1\n` +
                `    Kill name=${text}`,
        );
    }
    return out;
}

// What bringing a level's scripts, objects, peds and cars along needs (thaw_scripts.ts): THUG2's commands
// (script_port.Thug2) and assets (peds_cars.Thug2Assets), THAW's game script files brought along.
export class Port {
    readonly thug2: scriptPort.Thug2;
    readonly assets: pedsCars.Thug2Assets;
    readonly globals: thawScripts.ThawSource[];
    readonly particles: Map<string, string>;
    // (round OWNPARTICLES, D-153) THAW's own particle textures (thaw_particle_textures.ts), read once
    readonly ownParticles: thawParticles.ThawParticles;
    // PC-THAW-14 (round THAWALL: every model a level's node names, not a list): THAW's model path, lower case as nodes
    // name it -> the converted model (convertThawModel), null when THAW hasn't the files; filled as levels are converted
    // (model)
    readonly models = new Map<string, ThawModel | null>();
    private readonly thawFolder: string;
    private readonly out: string;
    private readonly names: Map<number, string>;
    readonly report: string[] = [];
    // (round THAWALL) THAW's rigid-body profiles (scripts\profile_levelobj.qb) and their models as THAW has them
    readonly propProfiles: Map<number, Struct>;
    private readonly propModels = new Map<string, PropModel | null>();
    // Round THAWSFX: THAW's rigid-body sound types and its sound files (thaw_sfx.ts)
    readonly sfx: thawSfx.ThawSounds;
    // (round THAWPROX2) the streams the levels' brought scripts play (PlayStream / Obj_PlayStream): the stream pack
    readonly streams = new Set<number>();
    // Round THAW2: THAW's own people (thaw_peds.ts), every level's - written once every level is converted
    readonly peds: thawPeds.ThawPeds;

    constructor(args: Args, names: Map<number, string>, out = "") {
        this.thawFolder = args.thaw;
        this.out = out;
        this.names = names;
        this.sfx = new thawSfx.ThawSounds(args.thaw, names);
        this.thug2 = new scriptPort.Thug2(args.thug2);
        this.assets = new pedsCars.Thug2Assets(args.thug2);
        this.globals = thawScripts.globalSources(
            findPath(resolveInstall(args.thaw, "thaw"), "data", "pak", "qb.pak.wpc")!,
            names,
        );
        // (round PORTGAP: every script THAW defines - a call of one the translator can't bring is told apart from a
        // THUG2 gap, and a script value THAW defines nowhere is kept as THAW ran it: script_port definedNowhere)
        scriptPort.knowGameScripts(this.globals.flatMap((s) => [...s.scripts.keys()]));
        this.particles = thawScripts.particleTextures(args.thug2);
        this.ownParticles = new thawParticles.ThawParticles(args.thaw, names);
        this.propProfiles = propProfiles(args.thaw, names);
        this.peds = new thawPeds.ThawPeds(args.thaw, { thug2: args.thug2, thug2Anims: this.thug2.anims }, names);
    }

    // A prop profile's model (its `model`) as THAW has it, read once; null when THAW hasn't its .mdl.
    propModel(model: string): PropModel | null {
        const key = model.toLowerCase();
        if (!this.propModels.has(key)) this.propModels.set(key, readPropModel(this.thawFolder, model));
        return this.propModels.get(key) ?? null;
    }

    // THAW's model `model` (a node's `model`) converted once (PC-THAW-14: off - null), or null when THAW hasn't it.
    model(model: string): ThawModel | null {
        const key = model.toLowerCase();
        if (!this.models.has(key)) {
            this.models.set(
                key,
                portChange("thaw_models") && this.out
                    ? convertThawModel(this.thawFolder, model, this.out, this.names, this.report)
                    : null,
            );
        }
        return this.models.get(key) ?? null;
    }

    // The converted models, lower case THAW path -> the path THUG2's nodes name them by.
    thug2Models(): Map<string, string> {
        const out = new Map<string, string>();
        for (const [k, m] of this.models) if (m !== null) out.set(k, m.thug2Model);
        return out;
    }
}

// The node array's NeverScript text compiled, the brought scripts added (script_port.appendScripts).
// (network games: path followers, peds and cars kept out - no path manager or ped animations there -, restarts for
// the players)
function writeLevelQb(
    ns: string,
    text: string,
    file: string,
    scripts: ReadonlyMap<number, Buffer>,
    names: Map<number, string>,
    drop: ReadonlySet<number> = new Set(),
): void {
    // (round NODROP: a stream component on every object whose scripts play streams on it; the stream commands are kept
    // since - nodes.supportStreams)
    const [streamText, streams] = nodes.supportStreams(text, scripts);
    if (streams)
        print(`  ${path.win32.basename(file)}: ${streams} object(s) given a stream component (SupportStreams)`);
    const [netText, marked] = nodes.netGameNodes(streamText, scripts);
    if (marked) print(`  ${path.win32.basename(file)}: ${marked} node(s) changed for network games`);
    common.nsCompile(ns, netText, file);
    // (TPN-THAW-4: ours of the scripts THUGPRO's replace taken out first)
    if (drop.size) fs.writeFileSync(file, thugproNew.removeScripts(fs.readFileSync(file), drop));
    if (scripts.size) fs.writeFileSync(file, scriptPort.appendScripts(fs.readFileSync(file), scripts, names));
    // PC-THAW-13 shared_parts (required): every node kind's common fields shared - the last step, after everything
    // that reads the nodes' own fields (netGameNodes here; stripMissingTrickObjects and groundRestarts write the
    // level's .qb again through this): nodes.shareNodeFields
    if (portChange("shared_parts")) {
        const level = path.win32.basename(file, ".qb");
        const shared = nodes.shareNodeFieldsIn(file, `${level}_NodeArray`, level);
        if (shared.includes) {
            print(`  ${level}.qb: node fields shared: ${shared.includes} structures, ${shared.nodes} nodes`);
        }
    }
}

const levelGeometryNames = (list: readonly Struct[], names: Map<number, string>, test: (n: Struct) => boolean) => {
    const out = new Set<number>();
    for (const n of list) {
        const name = n.get("Name");
        if (name instanceof Name && nodes.classOf(n, names) === "levelgeometry" && test(n)) out.add(name.value);
    }
    return out;
};

// TPN-THAW-3 / TPN-THAW-4 / TPN-THAW-5: what thugpro_new brings into the node array and the level's .qb (thugpro_new.resolve).
export interface NewNodes {
    nodes: Struct[]; // THUGPRO's nodes (its frame; Links in `links`, by name)
    links: Map<Struct, string[]>;
    triggerScripts: Map<string, string>; // node -> THUGPRO's script
    scripts: Map<number, Buffer>; // THUGPRO's scripts (ours of these names taken out)
    drivers: Set<number>; // THUGPRO's car scripts that drive
    optionItemsNs?: string; // THUGPRO's host option list as the level's global (TPMATCH-THAW)
    setupNs: string; // the level's setup script (loading sounds, host options' default state), NeverScript
    frame: readonly number[]; // THUGPRO's frame shift (its nodes are moved back into THAW's)
    levelNodes: ReadonlySet<number>; // the names of THUGPRO's level's nodes (pruneNewScripts)
    // (round TPCALLEES 2, the user 2026-12-13: outside network games THUGPRO is no source) the `set` scripts (THAW's of
    // the name translated too: netSplit), THUGPRO's scripts that kill the skater (kill zones follow THUGPRO in every
    // mode - round WATERKILL: those stay THUGPRO's everywhere), and the nodes whose TriggerScript THUGPRO set: node ->
    // THUGPRO's script and THAW's own (addNewNodes fills it; netTriggerScripts makes each node's dispatcher)
    replaced: ReadonlySet<number>;
    kills: ReadonlySet<number>;
    netTriggers: Map<number, { thugpro: number; own: number | null }>;
}

// THUGPRO's nodes appended to THAW's array (Pos in THAW's frame, Links by name) and the TriggerScripts naming its
// scripts set - before converting, as if THAW had them. "set" on a node the array hasn't, or "add" of one it has: an
// error, reported and skipped.
export function addNewNodes(
    extra: NewNodes,
    array: readonly QbValue[],
    names: Map<number, string>,
    report: string[],
): QbValue[] {
    const out = [...array];
    const index = new Map<number, number>();
    const reindex = (): void => {
        index.clear();
        out.forEach((n, i) => {
            const v = n instanceof Struct ? n.get("Name") : undefined;
            if (v instanceof Name && !index.has(v.value)) index.set(v.value, i);
        });
    };
    reindex();
    const key = (text: string): Name => {
        const value = thugproEdits.nameValue(text);
        if (!text.startsWith("#") && !names.has(value)) names.set(value, text);
        return new Name(value);
    };
    const errors: string[] = [];
    let set = 0;
    for (const [node, script] of extra.triggerScripts) {
        const i = index.get(thugproEdits.nameValue(node));
        const n = i === undefined ? undefined : out[i];
        if (!(n instanceof Struct)) {
            errors.push(`set TriggerScript on ${node}: no such node`);
            continue;
        }
        key("TriggerScript");
        // (round TPCALLEES 2: THUGPRO's in network games only, unless it kills the skater - netTriggerScripts. THAW's own
        // stays on the node while the level converts, so it is translated as the node runs it; a node without one gets
        // THUGPRO's, so it keeps a trigger)
        const theirs = key(script);
        const own = n.get("TriggerScript");
        const nodeName = n.get("Name");
        if (!extra.kills.has(theirs.value) && nodeName instanceof Name) {
            extra.netTriggers.set(nodeName.value, {
                thugpro: theirs.value,
                own: own instanceof Name ? own.value : null,
            });
            if (!(own instanceof Name)) n.set("TriggerScript", theirs);
        } else n.set("TriggerScript", theirs);
        set += 1;
    }
    const added: Struct[] = [];
    for (const node of extra.nodes) {
        const v = node.get("Name");
        if (v instanceof Name && index.has(v.value)) {
            errors.push(`add ${names.get(v.value) ?? v.value}: the level has it already`);
            continue;
        }
        const n = thugproNew.nodeForThaw(node, extra.frame);
        out.push(n);
        added.push(n);
        extra.links.set(n, extra.links.get(node) ?? []);
    }
    reindex();
    for (const n of added) {
        const l = (extra.links.get(n) ?? [])
            .map((t) => index.get(thugproEdits.nameValue(t)))
            .filter((i): i is number => i !== undefined);
        if (l.length) n.set("Links", l);
    }
    report.push(
        `  thugpro_new: ${added.length} node(s) added, ${set} TriggerScript(s) set${errors.length ? ` - errors (skipped): ${errors.join("; ")}` : ""}`,
    );
    return out;
}

// The nodes THUGPRO's scripts address as `name=X` (TP-71: Create / Kill of a ped or car the host's options switch).
export function namedByScripts(scripts: ReadonlyMap<number, Buffer>): Set<number> {
    const nameKey = checksum("Name");
    const out = new Set<number>();
    for (const code of scripts.values()) {
        const toks = [...qb.tokens(Buffer.concat([code.subarray(6), Buffer.from([0])]), true)];
        toks.forEach(([, t, p], i) => {
            if (t === 0x16 && p.readUInt32LE(0) === nameKey && toks[i + 1]?.[1] === 0x07 && toks[i + 2]?.[1] === 0x16)
                out.add(toks[i + 2]![2].readUInt32LE(0));
        });
    }
    return out;
}

// THUGPRO's scripts that name a node ours hasn't (our port left it out): `name=X` (Kill / Create...) or `X:` - a
// statement on an object that isn't there runs on object 0, the skater (docs/script-runtime.md 4.2: Obj_MoveToRelPos
// would move the skater). Those scripts are left out (reported) and returned - our translation of THAW's script of the
// name stays (convertLevelNodes decides this before translating). A node is a name of THAW's array (`levelNodes`, with
// the nodes THUGPRO's adds) or of THUGPRO's level's (extra.levelNodes): a goal's name (`GoalManager_GoalIsActive
// name=Z_SV2_classic_goal_gaps2`), the skater (`skater:`), a parameter (`<objid>:`) or an object a script makes is no
// node our port left out (round TPCALLEES: 30 scripts left out for those, and with our translation of them gone too,
// every trigger script calling them called nothing - the Z_SV2 hydrants, SZ's parking meters, the Z_DT / Z_HO / Z_LV
// gaps, SM's ferris car and SR's derrick ring rails).
export function pruneNewScripts(
    extra: NewNodes,
    converted: readonly Struct[],
    levelNodes: ReadonlySet<number>,
    names: ReadonlyMap<number, string>,
    report: string[],
): Set<number> {
    const have = new Set<number>();
    for (const n of converted) {
        const v = n.get("Name");
        if (v instanceof Name) have.add(v.value);
    }
    const isNode = (v: number): boolean => levelNodes.has(v) || extra.levelNodes.has(v);
    const nameKey = checksum("Name");
    const bad = new Set<number>();
    const missing = new Set<string>();
    for (const [script, code] of extra.scripts) {
        const toks = [...qb.tokens(Buffer.concat([code.subarray(6), Buffer.from([0])]), true)];
        toks.forEach(([, t, p], i) => {
            if (t !== 0x16) return;
            let target: number | null = null;
            if (p.readUInt32LE(0) === nameKey && toks[i + 1]?.[1] === 0x07 && toks[i + 2]?.[1] === 0x16) {
                target = toks[i + 2]![2].readUInt32LE(0);
            } else if (toks[i + 1]?.[1] === 0x42) target = p.readUInt32LE(0);
            if (target !== null && isNode(target) && !have.has(target)) {
                bad.add(script);
                missing.add(qb.nameText(target, names));
            }
        });
    }
    const kept = extra.scripts.size - bad.size;
    report.push(
        `  thugpro_new: ${kept} THUGPRO script(s) brought${bad.size ? `; ${bad.size} left out - they name node(s) ours hasn't (${[...missing].slice(0, 6).join(", ")})` : ""}`,
    );
    return bad;
}

// TP-80's fallback (round TPCALLEES 2): the names THUGPRO's brought scripts (and what they reach of THUGPRO's) call
// that THUGPRO defines nowhere and THAW's scripts do - the level's or its globals (thug2-thugpro-compat thugproCallees
// `fromSource`). Asked before the translation, so THAW's own of them is translated with the level's scripts; the scope
// taken as what THAW's scripts define (what the translation can bring).
// The names a compiled script passes as `flag=<name>`.
export function flagNamesIn(code: Uint8Array): Set<number> {
    const flag = checksum("flag");
    const toks = [...qb.tokens(Buffer.concat([Buffer.from(code).subarray(6), Buffer.from([0])]), true)];
    const out = new Set<number>();
    toks.forEach(([, t, p], i) => {
        if (t === 0x16 && p.readUInt32LE(0) === flag && toks[i + 1]?.[1] === 0x07 && toks[i + 2]?.[1] === 0x16)
            out.add(toks[i + 2]![2].readUInt32LE(0));
    });
    return out;
}

type SourceDefines = (name: number) => "script" | "global" | null;

// What THAW's own files define a name as (the level's and the global ones the translation reads).
export function sourceDefinesIn(
    sources: readonly { scripts: ReadonlyMap<number, unknown>; globals: ReadonlyMap<number, unknown> }[],
): SourceDefines {
    return (v) =>
        sources.some((x) => x.scripts.has(v)) ? "script" : sources.some((x) => x.globals.has(v)) ? "global" : null;
}

function sourceCallees(
    extra: NewNodes,
    bad: ReadonlySet<number>,
    sources: readonly { scripts: ReadonlyMap<number, unknown> }[],
    defines: SourceDefines,
    key: string,
    thug2: scriptPort.Thug2,
): { scripts: number[]; globals: number[]; flags: number[] } {
    const none = { scripts: [], globals: [], flags: [] };
    if (COMPAT.calleesInstall === null) return none;
    const thaw = new Set(sources.flatMap((x) => [...x.scripts.keys()]));
    const c = thugproGoals.thugproCallees({
        thugpro: COMPAT.calleesInstall,
        key,
        thug2,
        ours: { scripts: thaw, nodes: null },
        brought: new Map([...extra.scripts].filter(([k]) => !bad.has(k))),
        engineOnly: COMPAT.goals.engineOnly,
        sourceDefines: defines,
    });
    if (c === null) return none;
    const names = [...c.fromSource.keys()];
    // (a global THUGPRO's scripts name as a flag - `SetFlag flag=FLAG_DOLLAR_COMBO`: THAW's number for it is an index
    // into THAW's flags, which its own scripts' translation never uses - THAW's flag commands become globals of their
    // own, thaw_flag_<name>; in THUG2's flags it would be another flag. Not brought: THUGPRO's as it is)
    const flags = new Set<number>();
    for (const code of [...extra.scripts.values(), ...c.scripts.values()])
        for (const v of flagNamesIn(code)) flags.add(v);
    return {
        scripts: names.filter((v) => defines(v) === "script"),
        globals: names.filter((v) => defines(v) === "global" && !flags.has(v)),
        flags: names.filter((v) => defines(v) === "global" && flags.has(v)),
    };
}

// TPN-THAW-4's TriggerScripts in network games only (round TPCALLEES 2): each node addNewNodes noted runs
// `thug2decomp_net_<node>` - `if InNetGame { <THUGPRO's> <...> } else { <THAW's own> <...> }` (no else when THAW's node
// had none, or its own wasn't brought); THUGPRO's in every mode where THAW's own kills the skater (a kill zone follows
// THUGPRO - round WATERKILL); THAW's own alone where THUGPRO's was left out (pruneNewScripts).
export function netTriggerScripts(
    extra: NewNodes,
    converted: readonly Struct[],
    scripts: Map<number, Buffer>,
    kills: ReadonlyMap<number, string>,
    bad: ReadonlySet<number>,
    names: Map<number, string>,
    thug2: scriptPort.Thug2 | null,
): { net: number; every: number } {
    const out = { net: 0, every: 0 };
    const byName = new Map<number, Struct>();
    for (const n of converted) {
        const v = n.get("Name");
        if (v instanceof Name) byName.set(v.value, n);
    }
    for (const [node, { thugpro, own }] of extra.netTriggers) {
        const n = byName.get(node);
        if (n === undefined || bad.has(thugpro)) continue;
        if (own !== null && kills.has(own)) {
            n.set("TriggerScript", new Name(thugpro));
            out.every += 1;
            continue;
        }
        const current = n.get("TriggerScript");
        const ownRuns =
            own !== null &&
            current instanceof Name &&
            current.value === own &&
            (scripts.has(own) || (thug2?.scripts.has(own) ?? false));
        const text = `thug2decomp_net_${qb.nameText(node, names)}`;
        const dispatcher = checksum(text);
        if (!names.has(dispatcher)) names.set(dispatcher, text);
        scripts.set(dispatcher, netScope.netDispatcher(dispatcher, thugpro, ownRuns ? own : null));
        n.set("TriggerScript", new Name(dispatcher));
        out.net += 1;
    }
    return out;
}

// What convertLevelNodes returns: the checksums of the nodes whose collision keeps its trigger faces, the LOD sectors
// to leave out, the breakables, the node array text, the brought scripts, the LevelObjects in their own space, the
// moving objects left out.
export interface LevelNodes {
    drop: Set<number>; // (TPN-THAW-4: our scripts THUGPRO's replace)
    triggers: Set<number>;
    lods: Set<number>;
    breakables: Set<number>;
    text: string;
    scripts: Map<number, Buffer>;
    local: Set<number>;
    objectsGone: Set<number>;
    goalsScript: string | null; // the level's goals_script (with a Port): THUGPRO's (TP-73) or ours, goalsName
    sounds: thawSfx.ConvertedSound[]; // (round THAWSFX: its bouncy objects' sounds, for <staging>\sounds\...)
}

// The node array: kept nodes and kill zones (THUG2's SK3_KillSkater, each naming a restart) as <name>.qb; with a
// Port, the level's scripts, moving objects, peds and cars too (thaw_scripts.ts; sectors / colObjects: the checksums
// the scene and collision have).
// --- THAW's own models and the ferris wheel (PC-THAW-14 / PC-THAW-15) -------------------------------------------

// The port_changes entry with this switch (null when the register hasn't it).
function portChangeEntry(name: string): compat.Entry | null {
    return compat.portChanges("thaw_levels").find((e) => e.switch === name) ?? null;
}

// PC-THAW-14 thaw_models: a model of THAW's data\models (`model` as nodes name it: "veh\\veh_cop\\veh_cop.mdl";
// its .mdl / .tex / .col / .qb files, each with .wpc) as THUG2's model files in <out>\models\thaw\<the same
// folders>\thaw_<stem>: .mdl.xbx (a THUG2 model is a scene file's layout, in the model's own space - the sectors
// converted as the levels' are, convertScene, with the model's hierarchy: a car's body, shadow and wheels), .tex.xbx,
// .col.xbx and .qb, its node array thaw_<stem>_NodeArray: the model's rails, which a Vehicle's rail manager moves with
// it (THUG2's own idiom: Barcelona's drawbridges, veh_ba_bridge_north.qb), and its object hooks, on which the skitch
// component hangs the skater (THAW's cars' TRG_Veh_<car>_Skitch01 / 02). Rail and hook nodes keep THAW's entries
// THUG2 reads (Pos, Angles, Name, Class, Type, TerrainType, Links; CreatedAtStart, LipOverride, DefaultLine -
// CRailManager::AddNode). (round THAWALL) A folder and a name of their own - `thaw_<stem>` under models\thaw: THAW's
// cars have THUG2's names (veh_cop, veh_van...) and a model's node array is a global named after its file
// (<stem>_NodeArray), one namespace for every loaded model (the THPS4 port's STEM_PREFIX, round C4CASHLVL: two models of
// one stem crashed a level as it loaded); the node names the converted model by that path (ThawModel.thug2Model).
// make_menu_level copies <out>\models into the overlay. Null (and the reason reported) when THAW hasn't the model.
// (round NODROP: the model's TriggerScripts, as the THPS4 converter's vehicle_models.ts has them since round
// FLOATGOAL) A node that hands the skater its script in THUG2 - a rail (core_grind.cpp trigger_rail_node: the rail
// found by its name in the object's node array) or a node named as one of the model's collision objects (the trigger
// component looks a trigger face's collision object name up in the hit object's node array) - keeps its TriggerScript,
// renamed under the model's stem (`<stem>_<script>`: models may share script names), and those collision objects keep
// their trigger faces. The scripts are translated with the level's whose objects use the model (the ferris car's
// TRG_Rail01Script calls Santa Monica's SM_FerrisCarBalanceReset: portScripts' modelRoots), and written into the
// model's .qb after its node array (writeThawModelQbs, once every level is converted); a node whose script no level
// brought loses it there. Other nodes of the model's array (a Vehicle's model reads only its rails) are counted.
export interface ThawModel {
    model: string; // THAW's model path, lower case
    thug2Model: string; // the path THUG2's nodes name it by (thaw\<THAW's folders>\thaw_<stem>.mdl, lower case)
    dir: string; // the output folder
    stem: string; // the converted file's stem (thaw_<THAW's stem>)
    nodes: Struct[]; // the kept nodes (their TriggerScripts under their THUG2 names)
    hasQb: boolean; // (THAW's game objects - letters, flags, arrows - have no .qb: no node array, nothing written)
    source: thawScripts.ThawSource | null; // the model's scripts its nodes hand the skater, under their THUG2 names
    triggers: number[]; // those scripts' THUG2 names
    bodies: Map<number, Buffer>; // the translated scripts (portScripts' modelBodies, from the levels using the model)
    names: Map<number, string>;
}

// The script `script` of the model `stem` under its THUG2 name.
export function thawModelScriptName(stem: string, script: string): string {
    return `${stem}_${script}`;
}

export function convertThawModel(
    thawFolder: string,
    model: string,
    out: string,
    names: Map<number, string>,
    report: string[],
): ThawModel | null {
    const parts = model.toLowerCase().split(/[\\/]/);
    const thawStem = parts.at(-1)!.replace(/\.mdl$/, "");
    const stem = `${MODEL_PREFIX}${thawStem}`;
    const dirs = parts.slice(0, -1);
    const root = resolveInstall(thawFolder, "thaw");
    const file = (ext: string): Buffer | null => {
        const p = findPath(root, "data", "models", ...dirs, `${thawStem}${ext}.wpc`);
        return p === null ? null : fs.readFileSync(p);
    };
    const [mdl, texData, colData, qbData] = [file(".mdl"), file(".tex"), file(".col"), file(".qb")];
    if (mdl === null || texData === null) {
        report.push(`PC-THAW-14: ${model}: not in THAW's data\\models (.mdl / .tex) - left out`);
        return null;
    }
    const warnings: string[] = [];
    const scene = convertScene(thaw.readGeom(mdl, `${stem}.mdl`), warnings);
    const textures = thaw.readTex(texData, `${stem}.tex`);
    const thawCol: thug2Col.ColFile = colData === null ? { objects: [] } : thaw.readCol(colData, `${stem}.col`);
    const q = qbData === null ? null : new thaw.QbItems(qbData, `${stem}.qb`, names);
    const raw = q === null ? [] : q.get(`${thawStem}_NodeArray`);
    if (!Array.isArray(raw)) throw new FormatError(`${model}: no ${thawStem}_NodeArray in its .qb`);
    const array = q === null ? [] : nodes.expandIncludes(raw, new Map(q.globals.map(([k, v]) => [k.value, v])));
    const collision = new Set(thawCol.objects.map((o) => o.checksum));
    const trigger = checksum("TriggerScript");
    // (a node that hands the skater its TriggerScript in THUG2: above)
    const runsTrigger = (node: Struct): boolean => {
        if (!(node.get("TriggerScript") instanceof Name)) return false;
        if (nodes.classOf(node, names) === "railnode") return true;
        const name = node.get("Name");
        return name instanceof Name && collision.has(name.value);
    };
    // (the rails, the object hooks and the trigger nodes, Links renumbered to the kept nodes; THAW's ModelExport nodes -
    // the exporter's record of the model's objects, which its hierarchy and collision carry - are no object: counted)
    const kept = new Map<number, number>();
    let otherNodes = 0;
    let exportNodes = 0;
    array.forEach((node, i) => {
        if (!(node instanceof Struct)) return;
        const cls = nodes.classOf(node, names);
        if (MODEL_NODE_CLASSES.has(cls) || runsTrigger(node)) kept.set(i, kept.size);
        else if (cls === "modelexport") exportNodes += 1;
        else otherNodes += 1;
    });
    const keys = ["Pos", "Angles", "Name", "Class", "Type", "TerrainType"].map(checksum);
    const flags = ["CreatedAtStart", "LipOverride", "DefaultLine"].map(checksum);
    const kept2: Struct[] = [];
    const wanted = new Map<number, number>(); // THAW's script -> its THUG2 name
    const triggerObjects = new Set<number>();
    for (const [i] of kept) {
        const node = array[i] as Struct;
        const entries: qb.Entry[] = node.entries.filter(([k, v]) =>
            k === null ? v instanceof Name && flags.includes(v.value) : keys.includes(k.value),
        );
        const links = node.get("Links");
        if (Array.isArray(links)) {
            const to = links.filter((l): l is number => typeof l === "number" && kept.has(l)).map((l) => kept.get(l)!);
            if (to.length) entries.push([new Name(checksum("Links")), to]);
        }
        if (runsTrigger(node)) {
            const script = (node.get("TriggerScript") as Name).value;
            const own = thawModelScriptName(stem, names.get(script) ?? hex8(script));
            names.set(checksum(own), own);
            wanted.set(script, checksum(own));
            entries.push([new Name(trigger), new Name(checksum(own))]);
            const name = node.get("Name");
            if (name instanceof Name && collision.has(name.value)) triggerObjects.add(name.value);
        }
        kept2.push(new Struct(entries));
    }
    nodes.fixTerrains(kept2, names);
    const col = convertCol(thawCol, (c) => triggerObjects.has(c), [0.0, 0.0, 0.0]);
    // (the model's scripts its nodes hand the skater, under their THUG2 names: a Source of their own)
    const source = q === null ? null : new thawScripts.ThawSource(q, MODEL_SCRIPTS, names);
    if (source !== null) {
        const bodies = new Map(source.scripts);
        source.scripts.clear();
        for (const [script, own] of wanted) {
            const body = bodies.get(script);
            if (body !== undefined) source.scripts.set(own, body);
        }
    }
    const dir = path.join(out, "models", MODELS_FOLDER, ...dirs);
    fs.mkdirSync(dir, { recursive: true });
    let data = thug2Scene.writeScene(scene);
    thug2Scene.readScene(data, stem);
    fs.writeFileSync(path.join(dir, `${stem}.mdl.xbx`), data);
    tex.checkLoadable(textures, stem);
    data = tex.writeTex(textures);
    tex.readTex(data, stem);
    fs.writeFileSync(path.join(dir, `${stem}.tex.xbx`), data);
    data = thug2Col.writeCol(col);
    thug2Col.readCol(data, stem);
    fs.writeFileSync(path.join(dir, `${stem}.col.xbx`), data);
    if (otherNodes) recordDrop("models", "model node: not a rail, object hook or trigger", otherNodes, `thaw/models`);
    report.push(
        `PC-THAW-14: ${model}: ${scene.sectors.length} sector(s), ${textures.textures.length} texture(s), ` +
            `${col.objects.length} collision object(s), ${scene.hierarchyCount} hierarchy object(s), ` +
            `${kept2.length} rail / hook / trigger node(s), ${exportNodes} export node(s)` +
            (wanted.size ? `, ${wanted.size} TriggerScript(s) for the levels using it` : "") +
            (warnings.length ? `; ${warnings.join("; ")}` : ""),
    );
    return {
        model: model.toLowerCase(),
        thug2Model: [MODELS_FOLDER, ...dirs, `${stem}.mdl`].join("\\"),
        dir,
        stem,
        nodes: kept2,
        hasQb: q !== null,
        source,
        triggers: source === null ? [] : [...source.scripts.keys()],
        bodies: new Map(),
        names,
    };
}

// --- THAW's props (round THAWALL) -------------------------------------------------------------------------------

// THAW's rigid-body profiles: the structures of data\pak\qb.pak's scripts\profile_levelobj.qb (each a prop's model
// and its rigid body's keys - Chair_Iron_01 = {model="Props\\Chair_Iron_01\\Chair_Iron_01.mdl" contacts=[...]
// center_of_mass=... coeff_restitution=... SoundType=chair_iron}), by name. A GameObject whose `profile` names one is
// a prop (thaw_scripts PortedNodes.propNode).
export const PROP_PROFILES = "scripts\\profile_levelobj.qb";
export function propProfiles(thawFolder: string, names: Map<number, string>): Map<number, Struct> {
    const out = new Map<number, Struct>();
    const file = findPath(resolveInstall(thawFolder, "thaw"), "data", "pak", "qb.pak.wpc");
    if (file === null) return out;
    for (const [entry, data] of thaw.pakFiles(file)) {
        if (entry.path?.toLowerCase().replaceAll(".wpc", "") !== PROP_PROFILES) continue;
        for (const [k, v] of new thaw.QbItems(data, entry.path, names).globals) {
            if (v instanceof Struct && typeof v.get("model") === "string") out.set(k.value, v);
        }
    }
    return out;
}

export interface PropModel {
    geom: thaw.Geom;
    col: thug2Col.ColFile | null; // (some props have none: plants, bottles - THAW's rigid body uses its contacts)
    tex: tex.TexFile;
}

// A prop's model files (data\models\<model>: .mdl, .tex, .col - with .wpc), or null when THAW hasn't its .mdl / .tex.
export function readPropModel(thawFolder: string, model: string): PropModel | null {
    const parts = model.toLowerCase().split(/[\\/]/);
    const stem = parts.at(-1)!.replace(/\.mdl$/, "");
    const root = resolveInstall(thawFolder, "thaw");
    const file = (ext: string): Buffer | null => {
        const p = findPath(root, "data", "models", ...parts.slice(0, -1), `${stem}${ext}.wpc`);
        return p === null ? null : fs.readFileSync(p);
    };
    const [mdl, texData, colData] = [file(".mdl"), file(".tex"), file(".col")];
    if (mdl === null || texData === null) return null;
    return {
        geom: thaw.readGeom(mdl, `${stem}.mdl`),
        col: colData === null ? null : thaw.readCol(colData, `${stem}.col`),
        tex: thaw.readTex(texData, `${stem}.tex`),
    };
}

// The props of a zone's node array put in its scene, collision and textures (before they are converted): THUG2's form
// of a prop is a LevelObject, whose model is the level sector of its name and whose collision is the collision object
// of its name (model_component_init.cpp set_up_mesh: a LevelObject's model is its sector), in its own space - so each
// prop node gets a copy of its profile's model's sector(s) and collision object named as the node (their meshes merged
// into one sector), the model's materials and textures those the level hasn't. Returns how many props were placed and
// the profiles whose model THAW hasn't (by name).
export function propGeometry(
    array: readonly QbValue[],
    port: Port,
    names: ReadonlyMap<number, string>,
    geom: thaw.Geom,
    col: thug2Col.ColFile,
    textures: tex.TexFile,
): { placed: number; missing: string[] } {
    const materials = new Set(geom.materials.map((m) => m.checksum));
    const texs = new Set(textures.textures.map((t) => t.checksum));
    const sectors = new Set(geom.sectors.map((s) => s.checksum));
    const missing = new Set<string>();
    let placed = 0;
    for (const node of array) {
        if (!(node instanceof Struct) || nodes.classOf(node, names) !== "gameobject") continue;
        const profile = node.get("profile");
        const name = node.get("Name");
        const def = profile instanceof Name ? port.propProfiles.get(profile.value) : undefined;
        if (def === undefined || !(name instanceof Name) || sectors.has(name.value)) continue;
        const model = port.propModel(def.get("model") as string);
        if (model === null) {
            missing.add(qb.nameText((profile as Name).value, names));
            continue;
        }
        const meshes = model.geom.sectors.flatMap((s) => s.meshes);
        if (!meshes.length) continue;
        const lo = [0, 1, 2].map((k) => minOf(model.geom.sectors.map((s) => s.bbox[k]!)));
        const hi = [0, 1, 2].map((k) => maxOf(model.geom.sectors.map((s) => s.bbox[k + 3]!)));
        geom.sectors.push({ checksum: name.value, flags: model.geom.sectors[0]!.flags, bbox: [...lo, ...hi], meshes });
        sectors.add(name.value);
        for (const m of model.geom.materials) {
            if (materials.has(m.checksum)) continue;
            materials.add(m.checksum);
            geom.materials.push(m);
        }
        for (const t of model.tex.textures) {
            if (texs.has(t.checksum)) continue;
            texs.add(t.checksum);
            textures.textures.push(t);
        }
        const object = model.col?.objects.find((o) => o.faces.length);
        if (object !== undefined) col.objects.push({ ...object, checksum: name.value });
        placed += 1;
    }
    return { placed, missing: [...missing].sort() };
}

// The label of a model's scripts as a script_port Source (thaw_scripts.ts portScripts' modelSources).
export const MODEL_SCRIPTS = "model";
// (round THAWALL) The converted models' folder under the overlay's models and their files' prefix (convertThawModel).
export const MODELS_FOLDER = "thaw";
export const MODEL_PREFIX = "thaw_";
// The classes of a model's node array THUG2 reads: its rail manager's rails, its skitch component's object hooks
// (car_add_components, scripts\game\ped.qb: component=railmanager / objecthookmanager on the model's node array).
const MODEL_NODE_CLASSES: ReadonlySet<string> = new Set(["railnode", "objecthook"]);
// The node classes whose `model` is a model file THUG2 loads (a Vehicle's, a GameObject's: car_add_components /
// gameobj_add_components' model component).
const MODEL_NODE_OWNERS: ReadonlySet<string> = new Set(["vehicle", "gameobject"]);

// PC-THAW-14 (round NODROP): the models' .qb - the node array, a node keeping its TriggerScript where a level brought
// the script, those scripts after it (core script_port appendScripts). Once every level is converted.
export function writeThawModelQbs(models: Iterable<ThawModel>, ns: string, report: string[]): void {
    const trigger = checksum("TriggerScript");
    for (const m of models) {
        if (!m.hasQb) continue;
        let lost = 0;
        const kept = m.nodes.map((node) => {
            const script = node.get("TriggerScript");
            if (!(script instanceof Name) || m.bodies.has(script.value)) return node;
            lost += 1;
            return new Struct(node.entries.filter(([k]) => k?.value !== trigger));
        });
        if (lost) recordDrop("models", "model TriggerScript: no level brought its script", lost, "thaw/models");
        const text = `${m.stem}_NodeArray = [\n${kept.map((r) => `    ${qb.toNs(r, m.names, 1)}`).join("\n")}\n]\n`;
        const qbPath = path.join(m.dir, `${m.stem}.qb`);
        common.nsCompile(ns, text, qbPath);
        if (m.bodies.size)
            fs.writeFileSync(qbPath, scriptPort.appendScripts(fs.readFileSync(qbPath), m.bodies, m.names));
        if (m.bodies.size || lost)
            report.push(
                `PC-THAW-14: ${m.model}: ${m.bodies.size} script(s) in its .qb` +
                    (lost ? `; ${lost} TriggerScript(s) no level brought - taken off` : ""),
            );
    }
}

// PC-THAW-15 net_only_rails: the register's rail nodes of this area (TP-8's static rails on Santa Monica's ferris cars:
// THUGPRO's for its frozen wheel) not created at the start; a ghost object (made at the start, its script run once)
// creates them in network games - where THAW's own wheel doesn't turn (SM_FerrisWheelRotation: `if NOT
// InMultiplayerGame`) and its cars are absent (THAW's AbsentInNetGames, also nodes.netGameNodes'): there THUGPRO's
// players grind them, as ours do. Offline THAW's cars carry their own rails round with the wheel (PC-THAW-14), and the
// static ones would hang in the air where the cars were at the start. Changes `converted` (THUG2's nodes, after
// convertNodes); returns the ghost's script: [its checksum, NeverScript text] (none: [0, ""]).
export function netOnlyRails(
    zone: string,
    converted: Struct[],
    names: Map<number, string>,
    report: string[],
): [number, string] {
    const zones = portChangeEntry("net_only_rails")?.zones as
        | Record<string, { nodes: string; ghost: string }>
        | undefined;
    const spec = zones?.[zone.toUpperCase()];
    if (spec === undefined) return [0, ""];
    const pattern = new RegExp(spec.nodes, "i");
    const rails: Struct[] = [];
    for (const node of converted) {
        const name = node.get("Name");
        if (!(name instanceof Name) || nodes.classOf(node, names) !== "railnode") continue;
        if (!pattern.test(names.get(name.value) ?? "")) continue;
        node.removeFlag("CreatedAtStart");
        rails.push(node);
    }
    if (!rails.length) {
        report.push(`  PC-THAW-15: no rail node matches ${spec.nodes} - nothing changed`);
        return [0, ""];
    }
    const script = `${spec.ghost}Script`;
    const n = (text: string): Name => new Name(checksum(text));
    names.set(checksum(spec.ghost), spec.ghost);
    names.set(checksum(script), script);
    converted.push(
        new Struct([
            [n("Pos"), rails[0]!.get("Pos") ?? new Vector("vector", [0.0, 0.0, 0.0])],
            [n("Angles"), new Vector("vector", [0.0, 0.0, 0.0])],
            [n("Name"), n(spec.ghost)],
            [n("Class"), n("GameObject")],
            [n("Type"), n("Ghost")],
            [null, n("CreatedAtStart")],
            [null, n("NeverSuspend")],
            [n("model"), "none"],
            [n("lod_dist1"), 400],
            [n("lod_dist2"), 401],
            [n("TriggerScript"), n(script)],
        ]),
    );
    const creates = rails
        .map((r) => `        create name=${qb.nameText((r.get("Name") as Name).value, names)}`)
        .join("\n");
    report.push(`  PC-THAW-15: ${rails.length} rail node(s) only in network games (created by ${spec.ghost})`);
    return [checksum(script), `script ${script} {\n    if InNetGame {\n${creates}\n    }\n}\n`];
}

// TP-52: a node of a class THUGPRO keeps whole (COMPAT.nodeClasses), as THUGPRO has it: THAW's keys, the lists'
// TriggerScript taken off (THAW's script isn't in the level), the keys of `unset` taken off, and for the classes
// `notMade` not created at the start (their THAW behaviour - sounds, cameras, navigation - isn't ported). Null: no such node.
export function keptNode(
    node: Struct,
    names: ReadonlyMap<number, string>,
    drawn: ReadonlySet<number> | null = null,
): Struct | null {
    const cls = nodes.classOf(node, names);
    if (!COMPAT.nodeClasses.keep.has(cls) || !(node.get("Name") instanceof Name)) return null;
    const copy = new Struct(node.entries.map(([k, v]) => [k, v]));
    copy.remove("TriggerScript");
    for (const k of COMPAT.nodeClasses.unset.get(cls) ?? []) copy.remove(k);
    // A light's ExcludeGeometry (the sectors it must not light - LevelLamp::find_sectors, src/engine/gfx/scene_lights.cpp
    // :259-266 compares the list with the scene's sectors' names) is kept for the sectors the converted scene has: a
    // name of a sector left out (night pieces, LODs) lights nothing either way. THUGPRO's lists are THAW's reduced the
    // same way (round FIX2: every one of 2,000+ lists compared is a subset of THAW's, an emptied one stays `[]`).
    const exclude = cls === "levellight" && drawn !== null ? copy.get("ExcludeGeometry") : undefined;
    if (Array.isArray(exclude)) {
        copy.set(
            "ExcludeGeometry",
            exclude.filter((v) => !(v instanceof Name) || drawn!.has(v.value)),
        );
    }
    if (COMPAT.nodeClasses.notMade.has(cls)) copy.removeFlag("CreatedAtStart");
    return copy;
}

// The level's goals_script (THUGPRO's `<level>_Goals`, its multiplayer part): a multiplayer game's modes get their goals; THAW's
// own goals (its goal manager's AddGoal_* and the classic mode's) stay out (round TPPASS2).
export const goalsName = (name: string): string => `${name}_Goals`;
export const goalsScriptNs = (name: string): string =>
    `script ${goalsName(name)} {
    if InMultiplayerGame {
        add_multiplayer_mode_goals
    }
}
`;

export function convertLevelNodes(
    files: ReadonlyMap<string, Buffer>,
    zone: string,
    name: string,
    ns: string,
    outDir: string,
    report: string[],
    names: Map<number, string>,
    shift: readonly number[],
    drop: ReadonlySet<number> = new Set(),
    port: Port | null = null,
    sectors: ReadonlySet<number> = new Set(),
    colObjects: ReadonlySet<number> = new Set(),
    extra: NewNodes | null = null,
    nodeFlags: ReadonlyMap<number, boolean> = new Map(),
    sectorless: ReadonlySet<number> = new Set(),
): LevelNodes {
    const low = zone.toLowerCase();
    const data = files.get(`${low}.qb`);
    if (data === undefined) throw new FormatError(`${zone}: no ${low}.qb in its archive`);
    const q = new thaw.QbItems(data, `${low}.qb`, names);
    const scriptQbs = [q];
    const scriptsQb = files.get(`${low}_scripts.qb`);
    if (scriptsQb !== undefined) scriptQbs.push(new thaw.QbItems(scriptsQb, `${low}_scripts.qb`, names));
    const raw = q.get(`${zone}_NodeArray`);
    if (!Array.isArray(raw)) throw new FormatError(`${zone}: no ${zone}_NodeArray`);
    let array = nodes.expandIncludes(raw, new Map(q.globals.map(([key, value]) => [key.value, value])));
    const stripped = multiplayerNames(array, zone, names);
    if (stripped) {
        report.push(
            `  ${stripped} game-mode nodes renamed without the zone prefix (TRG_CTF_*, TRG_Flag_*, TRG_KOTH*, ` +
                "TRG_Team_Restart)",
        );
    }
    // TP-5...TP-8: THUGPRO's node edits, on THAW's array as if they were THAW's (thugpro_edits.ts)
    const edits = editsFor(zone);
    if (edits !== null) array = thugproEdits.applyNodeEdits(edits, array, names, report);
    // TPN-THAW-3 / TPN-THAW-4: THUGPRO's nodes and the TriggerScripts naming its scripts, as if THAW's
    if (extra !== null) array = addNewNodes(extra, array, names, report);
    // (the level's nodes, THAW's and THUGPRO's added ones, before any is converted or left out: pruneNewScripts)
    const sourceNodes = new Set<number>();
    for (const n of array) {
        const v = n instanceof Struct ? n.get("Name") : undefined;
        if (v instanceof Name) sourceNodes.add(v.value);
    }
    // The nodes THAW makes from its node flags in a non-story game (nonStoryNodeFlags), as made at the start - with
    // THUGPRO's values where its table differs (TP-40)
    const levelFlags = zoneNodeFlags(zone, nodeFlags, report);
    const flagged = applyNodeFlags(array, levelFlags);
    if (flagged) report.push(`  ${flagged} nodes made from THAW's node flags (non-story games) get CreatedAtStart`);
    const nameOf = (n: QbValue): number | null => {
        const v = n instanceof Struct ? n.get("Name") : undefined;
        return v instanceof Name ? v.value : null;
    };
    // LOD copies: a node's LOD_Name is the sector drawn instead of it far away; THUG2 would draw both.
    const lods = new Set<number>();
    // (PC-THAW-3 lod_sectors)
    for (const node of portChange("lod_sectors") ? array : []) {
        const lod = node instanceof Struct ? node.get("LOD_Name") : undefined;
        if (lod instanceof Name) lods.add(lod.value);
    }
    // (the nodes a kill may name: any of the level's - addKillRestarts drops a name the converted level hasn't; round
    // TPRULES)
    const targets = new Set<number>();
    for (const n of array) {
        const v = nameOf(n);
        if (v !== null) targets.add(v);
    }
    let kills = nodes.killCommands(scriptQbs, targets, names);
    const drawn = sectors.size ? new Set([...sectors].filter((s) => !lods.has(s) && !drop.has(s))) : null;
    // The breakables (PC-THAW-4 breakable_faces: their trigger scripts THAW's, translated by thaw_scripts - --static:
    // THUG2's own shatter instead, as kill scripts are; their faces stay THAW's: convertCol)
    const breakingTriggers = portChange("breakable_faces")
        ? new Set(breakableTriggers(array, scriptQbs, names, drawn).keys())
        : new Set<number>();
    const breakables =
        port === null && portChange("breakable_faces")
            ? breakableScripts(array, scriptQbs, names, drawn)
            : new Map<number, string>();
    // The nodes left out (LOD copies, `drop`) become placeholders of a class convertNodes drops, before it renumbers
    // the Links - removed after, every node after one pointed its Links one place off (rails linked to the wrong
    // nodes: The Mall hung loading once its story blocker was left out).
    // (`drop`, the night-only sectors - PC-THAW-2 -: their nodes stay, as THAW's and THUGPRO's arrays have them - never
    // created here, as nothing makes them without THAW's time of day; their TrickObject / Cluster count in the
    // graffiti clusters' order. Only the sectors are left out - round TPGEO3)
    const gone = new Set(lods);
    const placeholder = new Struct([[new Name(checksum("Class")), new Name(checksum("LeftOut"))]]);
    const original = array;
    array = array.map((n) => {
        const v = nameOf(n);
        return v !== null && gone.has(v) ? placeholder : n;
    });
    let made: thawScripts.PortedNodes | null = null;
    const wanted = new Set<number>();
    const madeGone = new Set<number>();
    if (port !== null) {
        // (in place: the Links stay indices into the array)
        made = new thawScripts.PortedNodes(
            array,
            names,
            new Set([...sectors].filter((s) => !gone.has(s) && !drop.has(s))),
            colObjects,
            scriptQbs,
            port.thug2,
            port.assets,
            port.particles,
            shift,
        );
        for (const c of sectorless) made.sectorless.add(c);
        made.ownParticles = port.ownParticles;
        for (const d of extra?.drivers ?? []) made.drivers.add(d);
        for (const k of namedByScripts(extra?.scripts ?? new Map())) made.keepNamed.add(k);
        // (TP-73: the goal pieces THUGPRO's goal scripts name - pros, letters)
        if (COMPAT.goalsInstall !== null)
            made.goalNodes = thugproGoals.goalNodes(COMPAT.goalsInstall, name, port.thug2);
        // (PC-THAW-14, round THAWALL: THAW's own model of every object and car a node names - converted once, for every
        // level - Port.model)
        for (const node of array) {
            const model = node instanceof Struct ? node.get("model") : undefined;
            if (
                node instanceof Struct &&
                typeof model === "string" &&
                model.toLowerCase() !== "none" &&
                MODEL_NODE_OWNERS.has(nodes.classOf(node, names))
            )
                port.model(model);
        }
        for (const [k, v] of port.thug2Models()) made.thawModels.set(k, v);
        made.soundTypes = new Set(port.sfx.types.keys()); // (round THAWSFX)
        made.propProfiles = port.propProfiles; // (round THAWALL)
        // (round THAW2: THAW's own people - the zone's own profiles and part lists first)
        port.peds.addZone(files);
        made.people = port.peds;
        made.zone = zone;
        made.proximsOutOfNetGames = COMPAT.nodeClasses.notMade.has("proximnode"); // (TP-52)
        const m = made;
        array = array.map((n) => (n instanceof Struct ? (m.convert(n) ?? n) : n));
        // TP-52: the classes nothing here makes, as THUGPRO's array has them
        array = array.map((n) => {
            // (a node made here stays as made: the proximity nodes, ported whole - round NOHIDE)
            if (!(n instanceof Struct) || gone.has(nameOf(n) ?? -1) || m.ids.has(n)) return n;
            const kept = keptNode(n, names, drawn);
            if (kept === null) return n;
            m.ids.add(kept);
            return kept;
        });
        for (const node of array) {
            const script = node instanceof Struct ? node.get("TriggerScript") : undefined;
            if (
                script instanceof Name &&
                ["levelgeometry", "railnode"].includes(nodes.classOf(node as Struct, names))
            ) {
                wanted.add(script.value);
            }
        }
    } else {
        // (static: THAW's LevelObjects are in their own space - left out rather than drawn at the origin)
        for (const n of array) {
            const v = nameOf(n);
            if (n instanceof Struct && nodes.classOf(n, names) === "levelobject" && v !== null) madeGone.add(v);
        }
        array = array.map((n) => {
            const v = nameOf(n);
            return v !== null && madeGone.has(v) ? placeholder : n;
        });
    }
    const [converted, stats] = nodes.convertNodes(
        array,
        names,
        new Map([...kills, ...breakables]),
        ["pos"],
        made ? made.ids : [],
        wanted,
    );
    // TPN-THAW-4 / TPN-THAW-5: THUGPRO's scripts that can't run here (a node ours hasn't), decided before the translation:
    // ours of their names is translated as THAW's instead (round TPCALLEES)
    const badNew = extra === null ? new Set<number>() : pruneNewScripts(extra, converted, sourceNodes, names, report);
    const spawnScripts = applySpawns(zone, name, converted, names, report);
    if (shift.some((x) => x !== 0)) movePositions(converted, shift);
    kills = nodes.addKillRestarts(converted, kills, names);
    // TP-76: the kill zones as THUGPRO's (thug2-thugpro-compat/thugpro_kills.ts; its install set by the command)
    kills = thugproKills.killZones(name, kills, converted, names, report);
    // PC-THAW-15: TP-8's static ferris-car rails only in network games (THAW's own cars and rails move offline)
    const [netRailsScript, netRailsText] = portChange("net_only_rails")
        ? netOnlyRails(zone, converted, names, report)
        : [0, ""];
    // TPN-THAW-4 `set` scripts THUGPRO's in network games only (round TPCALLEES 2): THAW's own of the name translated as
    // well (not `provided`), the name a dispatcher after - but a kill zone's follows THUGPRO in every mode (round
    // WATERKILL: THUGPRO's script or ours kills the skater - core nodes.killCommands, TP-76)
    const netSet = new Set(
        [...(extra?.replaced ?? [])].filter((k) => !badNew.has(k) && !extra!.kills.has(k) && !kills.has(k)),
    );
    let scripts = new Map<number, Buffer>();
    let extraText = "";
    let scriptReport = "";
    // (round PORTGAP 4: THUGPRO's scripts brought by reference name THAW's globals by the names the level declares them -
    // core Translator.scopeCompiled; none without a translation)
    let scoped = (code: Buffer): Buffer => code;
    let thawDefines: SourceDefines = () => null; // (TP-80's fallback: what THAW's own files define - sourceDefinesIn)
    let local = new Set<number>();
    let objectsGone: Set<number>;
    if (made !== null && port !== null) {
        const sources = [
            ...scriptQbs.map((x) => new thawScripts.ThawSource(x, thawScripts.LEVEL, names)),
            ...port.globals,
        ];
        const provided = new Set([
            ...kills.keys(),
            ...breakables.keys(),
            ...[
                "LoadTerrain",
                thawScripts.PED_WALK,
                thawScripts.PED_STAND,
                thawScripts.PED_SKATE,
                thawScripts.RAIL_ACCELERATE,
            ].map(checksum),
            ...[...(extra?.scripts.keys() ?? [])].filter((k) => !badNew.has(k) && !netSet.has(k)),
            ...(netRailsText ? [netRailsScript] : []),
        ]);
        const m = made;
        // (round NODROP: the THAW models this level's objects use - their TriggerScripts translated with the level's,
        // then taken out into the models' .qb: writeThawModelQbs)
        const usedModels = [...port.models.values()].filter(
            (tm): tm is ThawModel =>
                tm !== null &&
                original.some((n) => {
                    const model = n instanceof Struct ? n.get("model") : undefined;
                    return typeof model === "string" && model.toLowerCase() === tm.model;
                }),
        );
        // (round TPCALLEES 2, TP-80's fallback: a name THUGPRO's brought scripts call that THUGPRO defines nowhere and THAW
        // does - Shanghai's SZ_Natas_Meters_Message - is THAW's own, translated with the level's scripts, run as the
        // trigger scripts that call it are: by the skater)
        thawDefines = sourceDefinesIn(sources);
        const fromSource =
            extra !== null && COMPAT.calleesInstall !== null
                ? sourceCallees(extra, badNew, sources, thawDefines, name, port.thug2)
                : { scripts: [], globals: [], flags: [] };
        thawDefines = (
            (all) => (v: number) =>
                fromSource.flags.includes(v) ? null : all(v)
        )(thawDefines);
        if (fromSource.flags.length)
            report.push(
                `  TP-80 fallback: THAW's flag(s) THUGPRO's scripts name and THUGPRO defines nowhere, not brought (THAW's ` +
                    `flag numbers aren't THUG2's flags): ${fromSource.flags.map((v) => qb.nameText(v, names)).join(", ")}`,
            );
        let globalsText: string;
        let translator: scriptPort.Translator;
        [scripts, globalsText, scriptReport, , translator] = thawScripts.portScripts(
            converted,
            original,
            made,
            [...port.globals, ...sources, ...usedModels.flatMap((tm) => (tm.source === null ? [] : [tm.source]))],
            port.thug2,
            names,
            provided,
            levelGeometryNames(converted, names, (n) => !m.sectors.has((n.get("Name") as Name).value)),
            usedModels.flatMap((tm) => tm.triggers),
            MODEL_SCRIPTS,
            "thaw",
            THAW_PLATFORM, // (round PLATFORMTESTS, D-157)
            levelFlags, // (round LEFTOUTNX: GetNodeFlag answered from the flags the level's nodes are made from)
            undefined,
            fromSource.scripts.map((v): [number, scriptPort.Context] => [v, scriptPort.SKATER]),
            fromSource.globals,
        );
        scoped = (code) => translator.scopeCompiled(code);
        for (const tm of usedModels)
            for (const t of tm.triggers) {
                const body = scripts.get(t);
                if (body === undefined) continue;
                scripts.delete(t);
                tm.bodies.set(t, body);
            }
        // (round OWNPARTICLES, D-153: THAW's own particle textures the zone has loaded in THAW - the start-up's lists and
        // the zone's own LoadAllParticleTextures -, written beside the level as thaw_<name>: thaw_particle_textures.ts)
        const ownLoads = port.ownParticles.writeTextures(
            [...port.ownParticles.startupLoads, ...thawParticles.loads(sources.slice(0, scriptQbs.length))],
            outDir,
            zone,
        );
        if (ownLoads.written.length)
            report.push(`  particle textures (THAW's own, as thaw_<name>): ${ownLoads.written.length}`);
        if (ownLoads.missing.length)
            report.push(`  particle textures THAW loads without a picture: ${ownLoads.missing.join(", ")}`);
        const unloaded = [...made.ownParticleTextures].filter(
            (t) => !ownLoads.written.some((w) => w.toLowerCase() === t.toLowerCase()),
        );
        if (unloaded.length)
            report.push(`  particle boxes' textures of THAW's own the zone doesn't load: ${unloaded.join(", ")}`);
        extraText =
            globalsText +
            thawScripts.MADE_SCRIPTS +
            thawScripts.RAIL_SCRIPTS +
            thawScripts.loadParticleTexturesNs(made.particleTextures, thawParticles.loadLines(name, ownLoads.written));
        local = made.local;
        objectsGone = made.gone;
    } else {
        objectsGone = madeGone;
    }
    // TPN-THAW-4 / TPN-THAW-5: THUGPRO's scripts (ours of the same names out), the setup putting its host options in their
    // default state
    const ourReplaced = new Set<number>();
    if (extra !== null) {
        const bad = badNew;
        const ours = new Set([...scripts.keys(), ...kills.keys(), ...breakables.keys()]);
        const scope = { net: 0, thawOwn: 0, every: 0, triggers: 0, triggersEvery: 0 };
        for (const [k, v] of extra.scripts) {
            if (bad.has(k)) continue;
            if (netSet.has(k)) {
                // (THAW's own as THAW_<name>, THUGPRO's as THUGPRO_<name>, <name> the dispatcher - thug2-thugpro-compat
                // net_scope.ts, as THUG1's TPN-THUG1-3)
                const own = scripts.get(k) ?? null;
                for (const [a, b] of netScope.netSplit(k, own, scoped(v), names, "THAW")) scripts.set(a, b);
                scope.net += 1;
                if (own !== null) scope.thawOwn += 1;
            } else {
                scripts.set(k, scoped(v));
                if (extra.replaced.has(k)) scope.every += 1;
            }
            ourReplaced.add(k);
        }
        const t = netTriggerScripts(extra, converted, scripts, kills, bad, names, port?.thug2 ?? null);
        scope.triggers = t.net;
        scope.triggersEvery = t.every;
        report.push(
            `  TPN-THAW-4 / -5 scope: ${scope.net} set script(s) THUGPRO's in network games only (THAW's own outside: ` +
                `${scope.thawOwn} translated, ${scope.net - scope.thawOwn} none), ${scope.every} in every mode (they kill ` +
                `the skater); ${scope.triggers} TriggerScript(s) THUGPRO's in network games only, ${scope.triggersEvery} ` +
                "in every mode; the setup in network games only",
        );
        // (a node left naming a THUGPRO script that was left out - and that ours hasn't: no TriggerScript, as a
        // trigger face runs its node's script without checking it exists)
        for (const n of converted) {
            const t = n.get("TriggerScript");
            if (t instanceof Name && bad.has(t.value) && !ours.has(t.value)) n.remove("TriggerScript");
        }
    }
    // TP-73: THUGPRO's goal scripts - its goals_script, the level scripts it reaches that ours hasn't, THUGPRO's global
    // ones / values they need (thug2-thugpro-compat/thugpro_goals.ts); THUGPRO's install not there: ours, goalsScriptNs
    let goals: thugproGoals.GoalScripts | null = null;
    if (port !== null && COMPAT.goalsInstall !== null) {
        const defined = new Set([
            ...scripts.keys(),
            ...kills.keys(),
            ...breakables.keys(),
            ...[...extraText.matchAll(/^script\s+(\w+)/gim)].map((m) => checksum(m[1]!)),
        ]);
        goals = thugproGoals.goalScripts({
            thugpro: COMPAT.goalsInstall,
            key: name,
            thug2: port.thug2,
            ours: {
                scripts: defined,
                nodes: new Set(
                    converted.flatMap((n) => {
                        const v = n.get("Name");
                        return v instanceof Name ? [v.value] : [];
                    }),
                ),
            },
            engineOnly: COMPAT.goals.engineOnly,
        });
        if (goals !== null) {
            for (const [k, v] of goals.scripts) scripts.set(k, scoped(v));
            for (const [k, v] of goals.names) if (!names.has(k)) names.set(k, v);
            report.push(...goals.report);
        }
    }
    // TP-80: what THUGPRO's scripts brought by TPN-THAW-4 / -5 call that neither THUG2 nor the level defines, THUGPRO's
    // (its level's files, thugpro_qb.prx), into the level's .qb with them (thug2-thugpro-compat/thugpro_goals.ts
    // thugproCallees)
    let calleesNs = "";
    if (port !== null && extra !== null && COMPAT.calleesInstall !== null && ourReplaced.size) {
        const brought = new Map([...ourReplaced].map((k) => [k, extra.scripts.get(k)!] as const));
        const c = thugproGoals.thugproCallees({
            thugpro: COMPAT.calleesInstall,
            key: name,
            thug2: port.thug2,
            ours: {
                scripts: new Set([
                    ...scripts.keys(),
                    ...kills.keys(),
                    ...breakables.keys(),
                    ...[...extraText.matchAll(/^script\s+(\w+)/gim)].map((m) => checksum(m[1]!)),
                ]),
                nodes: new Set(
                    converted.flatMap((n) => {
                        const v = n.get("Name");
                        return v instanceof Name ? [v.value] : [];
                    }),
                ),
                globals: new Set(
                    [...(extraText + (goals?.globalsNs ?? "")).matchAll(/^(\w+)\s*=/gm)].map((m) => checksum(m[1]!)),
                ),
            },
            brought,
            engineOnly: COMPAT.goals.engineOnly,
            sourceDefines: thawDefines,
        });
        if (c !== null) {
            for (const [k, v] of c.scripts) scripts.set(k, scoped(v));
            for (const [k, v] of c.names) if (!names.has(k)) names.set(k, v);
            calleesNs = c.globalsNs;
            report.push(...thugproGoals.calleesReport("THUGPRO's level scripts (TPN-THAW-4 / -5)", c));
        }
    }
    const killZones = nodes.killTriggerNames(converted, kills).size;
    for (const [k, v] of breakables) kills.set(k, v);
    // (the nodes whose trigger script - still there: portScripts takes off the ones it couldn't bring - breaks them)
    const breakingNames = nodes.killTriggerNames(converted, breakingTriggers);
    // (a breakable keeps THAW's Type=Crate: THUG2's own breakable glass has it too - Training's
    // SkWare_SecretRoom_Glass01, `Type=Crate` - and nothing in THUG2's exe tests it: Crate's checksum 0x19E7E55A is
    // nowhere in it, so the Type can't have been what once stopped the skater at The Mall's glass; the faces are THAW's
    // again since round TPGEO3, as THUGPRO's: 0xF0, non-collidable - convertCol.)
    const triggers = nodes.killTriggerNames(converted, kills);
    if (made !== null) {
        // (the geometry whose trigger script runs keeps its trigger faces: gaps, sounds...)
        for (const v of levelGeometryNames(converted, names, (n) => n.get("TriggerScript") instanceof Name)) {
            triggers.add(v);
        }
    }
    // Every human ped on the skeleton its THUG2 profile's model is rigged to (ours and THUGPRO's added ones), and
    // the level's load_level_anims for the Ped_Female animations (thug2-level-converter-core/level_port/ped_rigs.ts).
    let animsText = "";
    if (port !== null) {
        const rigs = pedRigs.fixPedRigs(converted, names, (v) => port.assets.femaleRigs.has(v));
        if (rigs.changed.length) report.push(`  peds given their profile's skeleton: ${rigs.changed.join(", ")}`);
        // (and any animals' sets: nothing else loads them - pedRigs.otherAnims; round THAW2: THAW's own people's rigs,
        // defined here - thaw_peds.ts animScripts - with their Extra_Anims sets)
        const people = made?.levelPeople ?? thawPeds.noPeople();
        const animals = [...new Set([...pedRigs.otherAnims(converted, names), ...people.extras.keys()])].sort();
        if (rigs.human || animals.length) {
            if (/^script load_level_anims\b/im.test(extraText))
                throw new FormatError(`${name}: load_level_anims already defined`);
            animsText = thawPeds.animScripts(port.peds, people) + pedRigs.loadLevelAnimsNs(rigs.female > 0, animals);
        }
    }
    // (PC-THAW-13: the node fields are shared when the .qb is written - writeLevelQb's last step)
    let text =
        nodes.nodeArrayNs(`${name}_NodeArray`, converted, names, kills, scripts.values()) +
        extraText +
        animsText +
        spawnScripts +
        netRailsText +
        (extra?.setupNs ?? "") +
        (extra?.optionItemsNs ?? "") +
        (port === null ? "" : goals !== null ? goals.globalsNs : goalsScriptNs(name)) +
        calleesNs;
    // Round THAWSFX: the bouncy objects' sound types (their SoundType kept: PortedNodes.soundTypes) as the level's own
    // table, LevelRigidBodySounds (THUG2's engine reads it before RigidBodySounds - find_sound_type), and the sounds
    // they play converted from THAW's sound files, loaded by LoadTerrain (thaw_sfx.ts)
    const sfx = made !== null && port !== null ? thawSfx.levelSounds(made.usedSoundTypes, port.sfx, zone) : null;
    // (round BATCH12) the sounds the level's scripts play by name, THAW's own when THAW's sound files have them - its
    // cars' CarLoop / Car_Tire_Rolling_Loop (global_sfx) were THUG2's Shared\Auto\CarLoop (THUGPRO's loading sounds)
    // and nothing
    let played: thawSfx.ConvertedSound[] = [];
    if (sfx !== null && port !== null) {
        played = thawSfx.playedThawSounds(
            [
                ...thawSfx.playedSounds(text),
                ...thawSfx.namesInScripts(scripts.values()).flatMap((c) => {
                    const t = names.get(c);
                    return t === undefined ? [] : [t];
                }),
            ],
            port.sfx,
            zone,
            new Set(sfx.sounds.map((s) => s.name)),
        );
        if (played.length) {
            const start = "script LoadTerrain {\n";
            if (text.split(start).length - 1 !== 1) throw new FormatError(`${name}: LoadTerrain not found once`);
            text = text.replace(start, () => `${start}${thawSfx.loadSoundsNs(played)}`);
            report.push(
                `  sounds its scripts play, THAW's own: ${played.map((s) => qb.nameText(s.name, names)).join(", ")}`,
            );
        }
    }
    if (sfx?.types.length) {
        text += thawSfx.levelTableNs(sfx.types, names);
        const start = "script LoadTerrain {\n";
        if (text.split(start).length - 1 !== 1) throw new FormatError(`${name}: LoadTerrain not found once`);
        if (sfx.sounds.length) text = text.replace(start, () => `${start}${thawSfx.loadSoundsNs(sfx.sounds)}`);
        report.push(
            `  sound types: ${sfx.types.map(([t]) => qb.nameText(t, names)).join(", ")}; ${sfx.sounds.length} sounds` +
                (sfx.missing.length
                    ? ` (not in THAW's sound files: ${sfx.missing.map((c) => qb.nameText(c, names)).join(", ")})`
                    : ""),
        );
    }
    // (THAW's own HitGlassPane2x when its sound files have it - played above - else THUG2's)
    if (breakingNames.size && !played.some((x) => x.name === checksum("HitGlassPane2x"))) {
        // The breakables' glass sound (THAW's MA_BreakGlass plays HitGlassPane2x; THUG2 has it too, loaded per level):
        // loaded by the level's LoadTerrain, which load_level runs while loading (the level-specific sounds script
        // goes by the career level's prefix, shared by every ported level).
        const start = "script LoadTerrain {\n";
        if (text.split(start).length - 1 !== 1) throw new FormatError(`${name}: LoadTerrain not found once`);
        text = text.replace(
            start,
            () => `${start}    LoadSound "Shared\\\\Hits\\\\HitGlassPane2x" vol=100 dropoff=0 \n`,
        );
    }
    fs.mkdirSync(outDir, { recursive: true });
    writeLevelQb(ns, text, path.join(outDir, `${name}.qb`), scripts, names, ourReplaced);
    report.push(
        `  nodes: ${converted.length} of ${array.length} kept ${valueText(stats)}; ${killZones} kill zones, ` +
            `${breakingNames.size} breakables; ${lods.size} LOD sectors left out`,
    );
    if (scriptReport) report.push(`  ${scriptReport}`);
    const goalsScript = port === null ? null : (goals?.goalsScript ?? goalsName(name));
    return {
        drop: ourReplaced,
        triggers,
        lods,
        breakables: breakingNames,
        text,
        scripts,
        local,
        objectsGone,
        goalsScript,
        sounds: [...(sfx?.sounds ?? []), ...played],
    };
}

// --- converting -------------------------------------------------------------------------------------------------

// --frame recentre (the frame this converter used before THUGPRO's; migrate_layouts.ts works out from it where
// layouts saved then were): areas far from the origin (Oil Rig reaches z 112,000) moved so the middle of their
// collision is at the origin (x / z, in whole 16-unit steps), when it is further than `limit`.
export function recentreShift(col: thug2Col.ColFile, limit: number): number[] {
    const boxes = col.objects.filter((o) => o.faces.length).map((o) => o.bbox);
    if (!boxes.length) return [0.0, 0.0, 0.0];
    const lo = [0, 1, 2].map((k) => minOf(boxes.map((b) => b[k]!)));
    const hi = [0, 1, 2].map((k) => maxOf(boxes.map((b) => b[k + 4]!)));
    const far = (v: number[]): number => Math.max(Math.abs(v[0]!), Math.abs(v[2]!));
    if (far(lo) < limit && far(hi) < limit) return [0.0, 0.0, 0.0];
    return [-16.0 * roundHalfEven((lo[0]! + hi[0]!) / 32.0), 0.0, -16.0 * roundHalfEven((lo[2]! + hi[2]!) / 32.0)];
}

function convertSky(args: Args, out: string, report: string[]): string | null {
    const file = findPath(resolveInstall(args.thaw, "thaw"), "data", "skies", SKY, `${SKY.toLowerCase()}.pak.wpc`);
    if (!file) return null;
    const files = zoneFiles(file);
    const warnings: string[] = [];
    const name = "thaw_sky";
    const scene = convertScene(thaw.readGeom(need(files, ".geom"), SKY), warnings);
    const textures = thaw.readTex(need(files, ".tex"), SKY);
    common.writeLevel(path.join(out, "levels", name), name, scene, textures, null);
    common.reportLevel(report, name, scene, textures, null, warnings);
    return name;
}

export interface Args {
    command: "convert" | "selfcheck";
    levels: string[];
    thug2: string;
    thaw: string;
    out: string | null;
    ns: string;
    frame: "thugpro" | "recentre";
    recentre: number;
    compat: string;
    legacyNames: boolean;
    static: boolean;
    thugpro: string; // TPN-THAW-1...TPN-THAW-5: THUGPRO's install, read for its own content
    noThugproNew: boolean; // --no-thugpro-new: THUGPRO's hand edits only, not its own content
    noPortChanges: boolean; // --no-port-changes: THAW's own data but for the changes a level needs to load
}

// TPN-THAW-1 / TPN-THAW-2: the resolved collision objects into THAW's collision (in place; THUGPRO's frame -> THAW's):
// added, replacing ours (set), or ours taken out (remove). Returns the report lines.
function newCollision(r: thugproNew.Resolved, col: thug2Col.ColFile, tpFrame: readonly number[]): string[] {
    const back = tpFrame.map((x) => -x);
    let added = 0;
    let replaced = 0;
    let removed = 0;
    const errors: string[] = [];
    const hex = (c: number): string => c.toString(16).toUpperCase().padStart(8, "0");
    for (const [c, { op, object }] of r.collision) {
        const at = col.objects.findIndex((o) => o.checksum === c);
        if (op === "remove") {
            if (at < 0) errors.push(`remove ${hex(c)}: no such collision object`);
            else {
                col.objects.splice(at, 1);
                removed += 1;
            }
            continue;
        }
        if (object === null) continue;
        const o = thugproNew.colForThaw(object, back);
        if (op === "set") {
            if (at < 0) {
                errors.push(`set ${r.names.get(c) ?? hex(c)}: no such collision object of ours`);
                continue;
            }
            col.objects[at] = o;
            replaced += 1;
        } else {
            if (at >= 0) col.objects[at] = o;
            else col.objects.push(o);
            added += 1;
        }
    }
    if (!added && !replaced && !removed && !errors.length) return [];
    return [
        `  thugpro_new: ${added} collision object(s) added, ${replaced} reshaped, ${removed} removed (new BSP trees)${errors.length ? ` - errors (skipped): ${errors.join("; ")}` : ""}`,
    ];
}

function cmdConvert(args: Args): void {
    const out = args.out || path.join(args.thug2, STAGING);
    args.ns = requireNs(args.ns); // (--ns, NEVERSCRIPT, ... or `npx thug2-neverscript fetch` - lib/neverscript.ts)
    if (!findPath(resolveInstall(args.thaw, "thaw"), "data", "pak", "dbg.pak.wpc"))
        exitWith(`${args.thaw}: THAW's data\\pak not found`);
    const names = thaw.loadNames(args.thaw);
    const structs = levelStructs(args.thaw, names);
    const nodeFlags = nonStoryNodeFlags(args.thaw, names);
    const wanted = args.levels.length ? args.levels : LEVELS.filter((l) => l[5]).map((l) => l[0]);
    staging.prepareStaging(out, !args.levels.length);
    fs.mkdirSync(out, { recursive: true });
    const manifest: { levels: Record<string, unknown>[] } = { levels: [] };
    const report: string[] = [];
    const port = args.static ? null : new Port(args, names, out);
    // TP-73: THUGPRO's goal scripts, read from its install (none there: our goals_script, goalsScriptNs)
    COMPAT.goalsInstall = port !== null && COMPAT.goals.enabled ? thugproGoals.openThugpro(args.thugpro) : null;
    // TP-76: THUGPRO's kill zones, read from its install (none there: ours as they are)
    // (the THUG2 sounds a kill's DeathSound may name - nodes.thug2Sound; round TPRULES)
    nodes.useThug2Sounds(args.thug2);
    thugproKills.useNs(args.ns); // (TP-76's carried scripts are decompiled with the converter's ns)
    thugproKills.useThug2(port?.thug2 ?? null); // (the scripts THUGPRO's kill-free trigger scripts call that THUG2 has)
    thugproKills.useInstall(COMPAT.killZones ? (COMPAT.goalsInstall ?? thugproGoals.openThugpro(args.thugpro)) : null);
    // TP-80: the scripts THUGPRO's scripts brought by TPN-THAW-4 / -5 call, read from its install
    COMPAT.calleesInstall =
        port !== null && Object.keys(COMPAT.thugproNew).length
            ? (COMPAT.goalsInstall ?? thugproGoals.openThugpro(args.thugpro))
            : null;
    const sky = convertSky(args, out, report);
    for (const requested of wanted) {
        const info = BY_ZONE.get(requested.toLowerCase()) ?? BY_ZONE.get(`z_${requested.toLowerCase()}`);
        if (!info) {
            exitWith(`${requested}: not a THAW level this tool knows (${LEVELS.map((l) => l[0]).join(", ")})`);
        }
        const [zone, sign, location, icon, levelNum] = info;
        setDropScope(`thaw/${zone.toLowerCase()}`); // (round NODROP: the drop audit's level)
        const file = zonePak(args.thaw, zone);
        if (!file) {
            print(`${zone}: no ${zone.toLowerCase()}_net.pak.wpc - skipped`);
            continue;
        }
        print("converting", zone);
        const files = zoneFiles(file);
        const name = levelName(zone, args.legacyNames);
        const levelDir = staging.freshLevelFolder(out, name);
        // TP-54: THUGPRO's scene, textures and collision are THAW's full zone archive's, not the net archive's (the
        // nodes AbsentInNetGames are left out of a network game by their flag)
        const edits = editsFor(zone);
        const base = edits?.fullArchive ? fullArchive(args.thaw, zone, edits.sfxCollision) : null;
        const colIn = base?.col ?? thaw.readCol(need(files, ".col"), `${zone}.col`);
        const shift =
            args.frame === "thugpro"
                ? frameShift(zone, zoneArray(files, zone, names), names)
                : recentreShift(colIn, args.recentre);
        if (shift.some((x) => x !== 0)) {
            report.push(`${name}: moved by (${formatG(shift[0]!)}, ${formatG(shift[1]!)}, ${formatG(shift[2]!)})`);
        }
        const geom = base?.geom ?? thaw.readGeom(need(files, ".geom"), `${zone}.geom`);
        const textures: tex.TexFile = base?.tex ?? thaw.readTex(need(files, ".tex"), `${zone}.tex`);
        // TP-5...TP-7: THUGPRO's moves of scene / collision pieces, the pieces it shows from THAW's full archive, the
        // collision it took out (thugpro_edits.ts; before converting: THAW's frame)
        const editReport: string[] = [];
        if (edits !== null) {
            const full = (): thugproEdits.FullArchive => base ?? fullArchive(args.thaw, zone);
            thugproEdits.applyGeometryEdits(edits, geom, colIn, textures, full, editReport);
        }
        // TPN-THAW-1 / TPN-THAW-2: THUGPRO's collision objects (new, reshaped) into THAW's collision, back in THAW's frame (so
        // convertCol treats them as THAW's); its sectors go into the converted scene below (thugpro_new.ts)
        const zoneNew = newFor(zone);
        let resolved: thugproNew.Resolved | null = null;
        let tpFrame: readonly number[] = shift;
        if (zoneNew !== null) {
            const key = COMPAT.levelNames.get(zone.toUpperCase()) ?? zone.toLowerCase();
            resolved = thugproNew.resolve(zoneNew, thugproNew.loadThugproLevel(args.thugpro, key), args.thugpro);
            for (const [k, v] of resolved.names) if (!names.has(k)) names.set(k, v);
            tpFrame = thugproFrame(zone, zoneArray(files, zone, names), names);
            editReport.push(...resolved.report, ...newCollision(resolved, colIn, tpFrame));
        }
        // (round THAWALL: THAW's props - its rigid-body profiles' models - in the scene and collision, under the nodes'
        // names; with --static no objects are made: none)
        if (port !== null) {
            const props = propGeometry(zoneArray(files, zone, names), port, names, geom, colIn, textures);
            if (props.placed || props.missing.length)
                editReport.push(
                    `  props: ${props.placed} placed (their models' sectors and collision under their names)` +
                        (props.missing.length ? `; models THAW hasn't: ${props.missing.join(", ")}` : ""),
                );
        }
        // (PC-THAW-2 night_sectors)
        const night = portChange("night_sectors") ? nightSectors(geom, names) : new Set<number>();
        const nodeReport = night.size ? [`  ${night.size} night-time sectors left out`] : [];
        nodeReport.push(...editReport);
        const drawn = new Set(
            geom.sectors
                .filter(
                    (s) =>
                        !(s.flags & thug2Scene.SEC_BILLBOARD) &&
                        s.meshes.some((m) => m.strip.length >= 3 && m.vertexCount),
                )
                .map((s) => s.checksum),
        );
        let extra: NewNodes | null = null;
        const setupName = `${name}_thugpro_setup`;
        if (resolved !== null && zoneNew !== null) {
            for (const [c, { op }] of resolved.sectors) {
                if (op === "remove") drawn.delete(c);
                else drawn.add(c);
            }
            const setupCalls = zoneNew.entries
                .filter(
                    (e) => e.kind === "script" && e.setup && resolved!.scripts.has(thugproEdits.nameValue(e.target)),
                )
                .map((e) => e.target);
            extra = {
                nodes: resolved.nodes,
                links: resolved.links,
                triggerScripts: resolved.triggerScripts,
                scripts: resolved.scripts,
                drivers: resolved.drivers,
                setupNs: thugproNew.optionsSetupNs(setupName, resolved.options, setupCalls),
                optionItemsNs: thugproNew.optionItemsNs(name, resolved.optionItems, resolved.names),
                frame: tpFrame,
                levelNodes: resolved.levelNodes,
                replaced: resolved.replaced,
                kills: resolved.kills,
                netTriggers: new Map(),
            };
        }
        // (the collision objects with faces THAW's scene has no sector for at all - PortedNodes.sectorless, round FIX B4;
        // not the empty ones - Sm's roller coaster dummies: no faces, nothing to keep them for)
        const geomSectors = new Set(geom.sectors.map((s) => s.checksum));
        const sectorless = new Set(
            colIn.objects.filter((o) => o.faces.length && !geomSectors.has(o.checksum)).map((o) => o.checksum),
        );
        const level = convertLevelNodes(
            files,
            zone,
            name,
            args.ns,
            levelDir,
            nodeReport,
            names,
            shift,
            night,
            port,
            drawn,
            new Set(colIn.objects.map((o) => o.checksum)),
            extra,
            nodeFlags,
            sectorless,
        );
        const warnings: string[] = [];
        const scene = convertScene(
            geom,
            warnings,
            shift,
            new Set([...level.lods, ...night, ...level.objectsGone]),
            level.local,
        );
        if (resolved !== null) {
            // (TPN-THAW-1 / TPN-THAW-2: moved by our frame less THUGPRO's - nothing with the default frame)
            const merged = thugproNew.mergeScene(
                resolved,
                scene,
                textures,
                shift.map((x, k) => x - tpFrame[k]!),
            );
            if (merged) nodeReport.push(`  thugpro_new: ${merged}`);
        }
        const sceneSectors = new Set(scene.sectors.map((s) => s.checksum));
        // (a collision-only LevelObject has the sector THUG2 makes for its collision object - round FIX B4)
        const missing = [...level.local].filter((c) => !sceneSectors.has(c) && !sectorless.has(c));
        if (missing.length) {
            throw new FormatError(
                `${zone}: LevelObjects without a sector: ${missing
                    .sort((a, b) => a - b)
                    .map((c) => qb.nameText(c, names))
                    .join(", ")}`,
            );
        }
        // (TrickObject / Cluster stay on nodes without a scene sector as THAW has them and THUGPRO keeps them: the
        // graffiti code tolerates it - PC-THAW-5 retired, round TPPASS2-GEO)
        let nodeText = level.text;
        let col = convertCol(colIn, (c) => level.triggers.has(c), shift, level.objectsGone, level.local);
        // (TP-9; its network-only edits into a second file for network games: networkOnly, round FIX B3)
        let netCol: thug2Col.ColFile | null = null;
        if (edits !== null) {
            const net = copyCol(col);
            const both = (e: thugproEdits.FaceEdit) => !networkOnly(e);
            thugproEdits.applyFaceEdits(edits, col, nodeReport, both);
            thugproEdits.applyFaceEdits(edits, net, [], both);
            if (thugproEdits.applyFaceEdits(edits, net, nodeReport, networkOnly, ` - network games only`)) netCol = net;
        }
        // (TP-37 / TP-38 / TP-39: THUGPRO's per-face edits of this zone's collision, hand_edits.ts)
        // (the breakables' too: their faces are THAW's, as THUGPRO's - round TPGEO3)
        const colEdits = handEdits.levelColEdits(COMPAT.colEdits, name);
        if (colEdits !== undefined) {
            const [edited, lines] = handEdits.applyColEdits(col, colEdits, name);
            col = edited;
            nodeReport.push(...lines);
            if (netCol !== null) netCol = handEdits.applyColEdits(netCol, colEdits, name)[0];
        }
        // (THUG2 plays the sounds of the terrains a level's LoadTerrain loads: every terrain the collision's faces have -
        // the network collision's too - is loaded: nodes.withLoadTerrain, round TERRAINSOUND)
        nodeText = nodes.withLoadTerrain(
            nodeText,
            nodes.terrainNames(
                new Set([...nodes.colTerrains(col), ...(netCol === null ? [] : nodes.colTerrains(netCol))]),
            ),
        );
        writeLevelQb(args.ns, nodeText, path.join(levelDir, `${name}.qb`), level.scripts, names, level.drop);
        // (round THAWPROX2: the streams its scripts play - THAW's, THUGPRO's, the goals' - for the stream pack)
        if (port !== null) for (const c of streamPack.streamsPlayed(level.scripts.values())) port.streams.add(c);
        // (restarts over nothing - the shops' interiors - or over a kill zone: no network spawns, no kill targets)
        let groundReport: string[];
        // (PC-THAW-6 ground_restarts)
        [nodeText, groundReport] = portChange("ground_restarts") ? nodes.groundRestarts(nodeText, col) : [nodeText, []];
        if (groundReport.length) {
            writeLevelQb(args.ns, nodeText, path.join(levelDir, `${name}.qb`), level.scripts, names, level.drop);
            nodeReport.push(...groundReport);
        }
        common.writeLevel(levelDir, name, scene, textures, col);
        // (round THAWSFX: the bouncy objects' sounds - shared by levels, named by their source zone: the same file
        // whichever level writes it)
        for (const s of level.sounds) {
            const file = path.join(out, "sounds", ...s.path.split("\\")) + ".snd";
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, s.data);
        }
        const netFile = path.join(levelDir, `${name}_network.col.xbx`);
        if (netCol !== null) {
            const data = thug2Col.writeCol(netCol);
            thug2Col.readCol(data, `${name}_network`);
            fs.writeFileSync(netFile, data);
        } else fs.rmSync(netFile, { force: true });
        common.reportLevel(report, name, scene, textures, col, warnings);
        report.push(...nodeReport);
        // (round NOHIDE: no proximity hiding - core proxim_hide.ts on the ported proximity nodes - thaw_scripts.ts
        // PortedNodes.proximNode -: what a side hides and the other shows kept shown, the rest of their scripts kept;
        // before the z-fighting pass, which reads what the scripts show and hide)
        report.push(`  ${proximHide.noHideFolder(levelDir, name)}`);
        // (z-fighting: the scene's coplanar overlaps resolved, once its qb says what is drawn - zfight_resolve.ts)
        common.resolveZFight(levelDir, name, report);
        const levelStruct = structs.get(zone.toLowerCase());
        const structName = levelStruct?.get("name");
        const defaultStats = levelStruct?.get("default_stats");
        manifest.levels.push({
            folder: zone,
            level: name,
            sky,
            display: `THAW ${sign}`,
            name: typeof structName === "string" ? structName : titleCase(sign),
            game: "THAW",
            location,
            icon,
            level_num: levelNum,
            default_stats: typeof defaultStats === "number" && Number.isInteger(defaultStats) ? defaultStats : 10,
            lighting: {},
            // (TPN-THAW-5: the loading sounds and host options' default state, run by load_level / reset_level)
            ...(extra?.setupNs ? { setup_script: setupName } : {}),
            ...(level.goalsScript !== null ? { goals_script: level.goalsScript } : {}),
        });
    }
    // (round NODROP: the models' .qb, with the TriggerScripts the levels brought)
    if (port !== null) {
        // (round THAW2: THAW's people the levels made - models, skeletons, animations, peds.json)
        report.push(port.peds.write(out));
        for (const [what, why] of port.peds.failures) report.push(`  THAW's people: not converted: ${what} (${why})`);
        report.push(...port.report);
        writeThawModelQbs(
            [...port.models.values()].filter((m): m is ThawModel => m !== null),
            args.ns,
            report,
        );
    }
    // (round THAWPROX2: THAW's streams the levels' scripts play, in a stream pack - thaw_sfx.ts readStreams)
    if (port !== null) {
        const found = thawSfx.readStreams(args.thaw, port.streams, streamPack.thug2Streams(args.thug2));
        streamPack.writeStreamPack(out, thawSfx.STREAM_FOLDER, found.streams);
        report.push(
            `streams: ${found.streams.length} of THAW's in streams${path.sep}${thawSfx.STREAM_FOLDER} (THUG2 has ${found.shared})` +
                (found.missing.length
                    ? `; not in THAW's streams: ${found.missing.map((c) => qb.nameText(c, names)).join(", ")}`
                    : ""),
        );
    }
    // (round PORTGAP 4: the game's state its levels' scripts read and change, once for them all - core takeStateGlobals)
    portedLevels.addStateGlobals(manifest, scriptPort.takeStateGlobals());
    portedLevels.writeManifest(path.join(out, portedLevels.MANIFEST), manifest);
    print(report.join("\n"));
    print(`wrote ${out} (${manifest.levels.length} levels)`);
    for (const line of staging.finish(out)) print(line);
}

// --- self-check -------------------------------------------------------------------------------------------------

function cmdSelfcheck(args: Args): number {
    const pre = path.join(args.thug2, "Data", "pre");
    let [checked, failures] = common.thug2RoundTrips(pre, ["LAscn.prx", "LAcol.prx"]);
    const names = thaw.loadNames(args.thaw);
    print(`${names.size} checksum names from dbg.pak`);
    const data = findPath(resolveInstall(args.thaw, "thaw"), "data")!;
    const paks = [findPath(data, "pak", "qb.pak.wpc")!];
    for (const folder of ["worlds/worldzones", "skies"]) {
        const root = path.join(data, folder);
        for (const zone of fs.readdirSync(root).sort()) {
            for (const entry of fs.readdirSync(path.join(root, zone)).sort()) {
                const lower = entry.toLowerCase();
                if (lower.endsWith("_net.pak.wpc") || (folder === "skies" && lower.endsWith(".pak.wpc"))) {
                    paks.push(path.join(root, zone, entry));
                }
            }
        }
    }
    for (const file of paks) {
        const counts = new Map<string, number>();
        try {
            for (const [entry, bytes] of thaw.pakFiles(file)) {
                const ext = entry.extension;
                if ([".qb", ".nqb", ".sqb"].includes(ext)) {
                    new thaw.QbItems(bytes, entry.path || ext, names);
                } else if (ext === ".tex") {
                    thaw.readTex(bytes, ext);
                } else if (ext === ".col") {
                    const stripped = thaw.stripCol(bytes);
                    if (!thug2Col.writeCol(thug2Col.readCol(stripped, ext)).equals(stripped)) {
                        throw new FormatError("collision not the same written again");
                    }
                } else if (ext === ".geom") {
                    convertScene(thaw.readGeom(bytes, ext), []);
                } else {
                    continue;
                }
                counts.set(ext, (counts.get(ext) ?? 0) + 1);
            }
        } catch (e) {
            // (Python's FormatError, ValueError, IndexError, struct.error)
            if (!(e instanceof FormatError || e instanceof StructError || e instanceof RangeError)) throw e;
            print(`FAIL ${file}: ${e.message}`);
            failures += 1;
            continue;
        }
        checked += [...counts.values()].reduce((a, b) => a + b, 0);
        const listed = [...counts]
            .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
            .map(([e, n]) => `${n} ${e}`)
            .join(", ");
        print(`ok   ${path.win32.relative(data, file)}: ${listed}`);
    }
    print(`${checked} files checked, ${failures} failures`);
    return failures ? 1 : 0;
}

// --- the command line -------------------------------------------------------------------------------------------

const USAGE =
    "usage: thaw_levels.ts [-h] [--thug2 THUG2] [--thaw THAW] [--out OUT] [--ns NS] [--frame {thugpro,recentre}]\n" +
    "                      [--recentre RECENTRE] [--compat {thugpro,none}] [--legacy-names] [--static]\n" +
    "                      [--thugpro THUGPRO] [--no-thugpro-new] [--no-port-changes]\n" +
    "                      {convert,selfcheck} [levels ...]";

// argparse's error: the usage and the message on stderr, exit code 2.
function usageError(message: string): never {
    process.stderr.write(`${USAGE}\nthaw_levels.ts: error: ${message}\n`);
    exitWith(2);
}

export function parseCommandLine(argv: readonly string[]): Args {
    let parsed: ReturnType<typeof parseArgs<{ options: typeof OPTIONS; allowPositionals: true }>>;
    try {
        parsed = parseArgs({ args: [...argv], options: OPTIONS, allowPositionals: true, strict: true });
    } catch (e) {
        usageError((e as Error).message);
    }
    const v = parsed.values;
    if (v.help) {
        print(USAGE);
        exitWith(0);
    }
    const [command, ...levels] = parsed.positionals;
    if (command !== "convert" && command !== "selfcheck") {
        usageError(
            command === undefined
                ? "the following arguments are required: command"
                : `argument command: invalid choice: '${command}' (choose from convert, selfcheck)`,
        );
    }
    const frame = v.frame ?? "thugpro";
    if (frame !== "thugpro" && frame !== "recentre") {
        usageError(`argument --frame: invalid choice: '${frame}' (choose from thugpro, recentre)`);
    }
    const compatName = v.compat ?? "thugpro";
    if (!(compat.PROFILES as readonly string[]).includes(compatName)) {
        usageError(`argument --compat: invalid choice: '${compatName}' (choose from ${compat.PROFILES.join(", ")})`);
    }
    let recentre = 20000.0;
    if (v.recentre !== undefined) {
        try {
            recentre = parseFloatStrict(v.recentre);
        } catch {
            usageError(`argument --recentre: invalid float value: '${v.recentre}'`);
        }
    }
    return {
        command,
        levels,
        thug2: v.thug2 ?? "C:\\Games\\THUG2\\Game",
        thaw: v.thaw ?? "C:\\Games\\THAW",
        out: v.out ?? null,
        ns: v.ns ?? "",
        frame,
        recentre,
        compat: compatName,
        legacyNames: v["legacy-names"] ?? false,
        static: v.static ?? false,
        thugpro: v.thugpro ?? thugproNew.DEFAULT_THUGPRO,
        noThugproNew: v["no-thugpro-new"] ?? false,
        noPortChanges: v["no-port-changes"] ?? false,
    };
}

const OPTIONS = {
    help: { type: "boolean", short: "h" },
    thug2: { type: "string" },
    thaw: { type: "string" },
    out: { type: "string" }, // where convert writes (default: <thug2>\thug2-decomp-thaw)
    ns: { type: "string" },
    // where each area sits: thugpro - moved by its Zone_Origin node as THUGPRO's toolchain does (frameShift;
    // default), or recentre (the older one: an area reaching further than --recentre moved to the origin, x / z)
    frame: { type: "string" },
    recentre: { type: "string" }, // --frame recentre: move an area whose collision reaches further than this (x / z)
    // compatibility profile (thug2-level-converter-core/compat): thugpro - names and frames as THUGPRO's THAW ports (default), or none
    compat: { type: "string" },
    "legacy-names": { type: "boolean" }, // name the levels thaw_<xx> as before, not by their zones (z_ma)
    static: { type: "boolean" }, // convert: the levels' scripts, moving objects, peds and cars left out
    // TPN-THAW-1...TPN-THAW-5 (thugpro_new): THUGPRO's install, read for its own content (default %LOCALAPPDATA%\THUG Pro)
    thugpro: { type: "string" },
    "no-thugpro-new": { type: "boolean" }, // --compat thugpro without THUGPRO's own content (its hand edits only)
    // our own changes (port_changes, PC-THAW-n) left out but those a level needs to load (`required`)
    "no-port-changes": { type: "boolean" },
} as const;

export function main(argv: readonly string[] = process.argv.slice(2)): number {
    const args = parseCommandLine(argv);
    setCompat(args.compat, !args.noThugproNew);
    setPortChanges(!args.noPortChanges);
    // (the install root or the game folder itself: C:\Games\THUG2 -> C:\Games\THUG2\Game - thug2-level-converter-core/lib/install.ts)
    args.thug2 = resolveInstall(args.thug2, "thug2");
    if (args.command === "selfcheck") return cmdSelfcheck(args);
    cmdConvert(args);
    return 0;
}

if (isMain(import.meta.url)) await runMain(() => main());
