// NOT ORIGINAL - a THAW level's scripts, moving objects, peds and cars in THUG2's free skate (thug2-thaw-level-converter/thaw_levels).
// Nothing of either game is stored: everything is read from the user's files each time.
//
// Scripts: THAW's compiled scripts are THUG2's token stream (the same if / else / random / switch tokens) with one more
// token, 0x4A: an inline structure in THAW's item format - a call's arguments, mostly. They are read here into
// level_port/script_port.ts's form (ThawSource: if / else as its 0x25 / 0x26, jumps as target indices, the
// randoms' own weights, switch short jumps, the inline structures as THUG2's { } tokens - a call's own one as plain
// arguments) and brought along by its Translator: from the level's node scripts down through everything they call,
// statement by statement left out where THUG2 hasn't the command (or the member function for the object running it,
// or the node). (round PORTGAP) THAW's game scripts (every file of data\pak\qb.pak.wpc: globalSources) are brought along
// the same way, wherever THAW defines a script a brought one calls; their statements THUG2 can't run are left out as
// the level's are.
//
// Nodes (made THUG2's, kept whole by nodes.convertNodes - see PortedNodes):
//   LevelObject   THAW's moving / bouncy objects: THUG2 has the same class with the same keys (BE's bouncy trash
//                 cans: bouncy, contacts, coeff_...). Their sectors and collision are in their own space (centred
//                 on the origin) - left where they are when a level is recentred (local_names).
//   GameObject    the script objects (Type=Ghost, model="none") with their trigger scripts; the ones with a model of THAW's
//                 (goal letters, flags, arrows, tapes...) with that model converted (thaw_levels convertThawModel, round
//                 THAWALL); THAW's rigid-body props (a `profile` of THAW's profile_levelobj.qb: chairs, barrels, tables...)
//                 as THUG2's bouncy LevelObjects (propNode).
//   Waypoint      kept (the paths scripts and cars follow); the ones peds walk as THUG2's ped AI waypoints.
//   Pedestrian    THAW's own person (thaw_peds.ts: its profile's models, skeleton, animations - round THAW2) with
//                 THUG2's ped AI at the same place (THAW's ped AI doesn't run in THUG2: walking the waypoints the ped
//                 links to, else standing); every one, made when THAW makes it (CreatedAtStart, a node flag, a
//                 script's Create - goal / story peds too); an animal or parked bike (another skeleton) with THAW's
//                 own trigger script, no ped AI.
//   LifeNode      THAW's ambient ped spots (ProfileName, Num_Objects): a standing ped of THAW's profile each.
//   Vehicle       THAW's own model (thaw_levels convertThawModel: its hierarchy - body, wheels -, rails and skitch
//                 hooks; round THAWALL); a car whose script follows its path (Car_Generic01 / Obj_FollowPathLinked):
//                 THAW's own Car_Generic01 (THAW_Car_Generic01, round THAW2) on the same waypoints; the others standing, with their own trigger scripts.
//                 Made when THAW makes them (CreatedAtStart, a node flag or a script's Create).

import * as fs from "node:fs";
import * as path from "node:path";
import { FormatError } from "thug2-level-converter-core/level_port/binio.ts";
import { recordDrop } from "thug2-level-converter-core/level_port/drop_audit.ts";
import * as nodes from "thug2-level-converter-core/level_port/nodes.ts";
import { ownParticleTexture } from "thug2-level-converter-core/level_port/particle_textures.ts";
import * as pathSpawns from "thug2-level-converter-core/level_port/path_spawns.ts";
import * as pedRigs from "thug2-level-converter-core/level_port/ped_rigs.ts";
import * as pedsCars from "thug2-level-converter-core/level_port/peds_cars.ts";
import type { PlatformAnswers } from "thug2-level-converter-core/level_port/platform_tests.ts";
import * as qb from "thug2-level-converter-core/level_port/qb.ts";
import { checksum, type Entry, Name, type QbValue, Struct, Vector } from "thug2-level-converter-core/level_port/qb.ts";
import * as scriptPort from "thug2-level-converter-core/level_port/script_port.ts";
import { type Context, type ObjectContext, Tok } from "thug2-level-converter-core/level_port/script_port.ts";
import { Float } from "thug2-level-converter-core/lib/numbers.ts";
import { pack, unpackNumbers } from "thug2-level-converter-core/lib/struct.ts";
import { encodeLatin1, hex8, valueText } from "thug2-level-converter-core/lib/text.ts";
import * as thaw from "./thaw.ts";
import type { OwnParticles } from "./thaw_particle_textures.ts";
import * as thawPeds from "./thaw_peds.ts";

// (round THAW2) THAW's car scripts - Car_Generic01 and what it runs - under OWN_PREFIX (OWN_SOURCES: every script the
// file defines renamed, at its definition and wherever the file names it - THUG2 has scripts of the same names, its own).
export const OWN_SOURCES = ["scripts\\game\\misc\\sk4_scripts.qb"];
export const OWN_PREFIX = "THAW_";
export const LEVEL = "level";

// The scripts a particle system's parameters name (a brought global's emitScript / updateScript - THUG2's flexible
// particle component runs them: src/engine/objects/flexible_particle.h configure_from_data) that THUG2 hasn't.
export function particleScripts(
    used: Iterable<number>,
    globals: ReadonlyMap<number, QbValue>,
    names: Map<number, string>,
    thug2: scriptPort.Thug2,
): number[] {
    const keys = new Set(["emitscript", "updatescript"]);
    const out = new Set<number>();
    for (const g of used) {
        const value = globals.get(g);
        if (!(value instanceof Struct)) continue;
        for (const [k, v] of value.entries) {
            if (k === null || !(v instanceof Name) || !keys.has((names.get(k.value) ?? "").toLowerCase())) continue;
            if (!thug2.scripts.has(v.value)) out.add(v.value);
        }
    }
    return [...out].sort((a, b) => a - b);
}

// The made nodes' trigger scripts (THUG2's own ped AI and cars), in every converted level's .qb.
export const PED_WALK = "thaw_ped_walk";
export const PED_STAND = "thaw_ped_stand";
export const PED_SKATE = "thaw_ped_skate"; // (a skating ped: THUG2's own skater ped AI - its levels' Ped_InitAI skater)
// A driving car's trigger script: THAW's own Car_Generic01 (sk4_scripts.qb), brought under OWN_PREFIX.
export const CAR_DRIVE = `${OWN_PREFIX}Car_Generic01`;
export const MADE_SCRIPTS =
    `script ${PED_WALK} {\n    Ped_InitAI \n}\nscript ${PED_STAND} {\n    Ped_InitAI stand \n}\n` +
    `script ${PED_SKATE} {\n    Ped_InitAI skater \n}\n`;
// A skating ped's waypoints keep the keys the source has (THUG2's ped AI reads them: PedType=Skate, SkateAction, the
// jump and spin keys - src/game/world/ped_logic_path.cpp:42-98, 297-406, 690-700): Type, PedType, Priority,
// ContinueWeight, SkateAction, JumpHeight, SpinAngle, SpinDirection and the flags Continue, JumpToNextNode,
// SpineTransfer, RandomSpin.
const SKATE_KEYS = [
    "Type",
    "PedType",
    "Priority",
    "ContinueWeight",
    "SkateAction",
    "JumpHeight",
    "SpinAngle",
    "SpinDirection",
];
const SKATE_FLAGS = ["Continue", "JumpToNextNode", "SpineTransfer", "RandomSpin"];

// THAW's rail speed-up (skutils.qb's RailAccelerate, the trigger script of uphill rails: while the skater grinds the
// rail and climbs, rate= more speed a frame - 5% by default). THAW's checks the trigger type first (`if TriggerType
// {land onto}`: the skater got onto the rail). THUG2's rail code trips a rail node's trigger as grind + onto ({13, 3}:
// landing on the rail 0x0050AA9E, each next segment in the rail update 0x0050DDF0 at 0x0050E6D1; land onto {8, 3}
// only at 0x00508570 / 0x0050D706, landing on the ground), and its TriggerType needs EVERY number of the array
// (CTriggerComponent 0x00434970) - so THAW's flags taken literally ([3, 8, -1], land AND onto) were never true on a
// rail and the loop never ran: only THUG2's own landing boost (Rail_Speed_Boost) was felt (the user's test in East
// LA, 2026-10-21). Here: grind onto. (THUGPRO's RailAccelerate in its thugpro_utils.q has no trigger check at all -
// on a rail, the same effect.) THAW's spawns the loop through
// the skater's id (`<objid>:Obj_SpawnScriptLater`); a rail's trigger script runs on the skater here, so
// Obj_SpawnScript. THAW's passes its own parameters on (`params=<...>`): the rail scripts' rate= (THAW's levels use
// 0.01 - 0.5, Z_OI's MegaBoost 2; without one RailAccelerate2's default 0.05) - THUG2's Obj_SpawnScript takes params=
// as well (0x004617E0). (Written from THAW's own script; THUGPRO has one of the same shape in its thugpro_utils.q.)
export const RAIL_ACCELERATE = "RailAccelerate";
const GRIND_ONTO = scriptPort.triggerFlags(["grind", "onto"]) as number[];
export const RAIL_SCRIPTS = `script RailAccelerate {
    if TriggerType [${GRIND_ONTO.join(", ")}] {
        KillSpawnedScript name=RailAccelerate2
        Obj_SpawnScript RailAccelerate2 params=<...>
    }
}
script RailAccelerate2 {rate=0.05
    OldPos = 0
    while {
        if OnRail {
            Obj_GetPosition
            NewPos = (<pos>.(0.0, 1.0, 0.0))
            if (<NewPos> > <OldPos>) {
                GetSpeed
                SetSpeed (<speed> * (1.0 + <rate>))
            }
            OldPos = <NewPos>
            wait 1 gameframe
        } else {
            break
        }
    }
}
`;

// A game object's keys kept with its model (round THAWALL): THAW's Type (the game-mode flags' Flag_Red / Flag_Red_Base...,
// which THUG2's net\ctf.qb and SK4_Scripts' Create_Team_Flags / Team_Flag_Trigger find by name - TRG_CTF_Red... -
// thaw_levels.multiplayerNames takes the zone prefix off), its suspend and LOD distances.
const MODEL_OBJECT_KEYS = ["Type", "SuspendDistance", "lod_dist1", "lod_dist2"];

const u32 = (b: Uint8Array, at = 0): number => unpackNumbers("<I", b, at)[0]!;
const i32 = (b: Uint8Array, at = 0): number => unpackNumbers("<i", b, at)[0]!;

// --- scripts ------------------------------------------------------------------------------------------------------

// A value of an item-format structure as THUG2 tokens.
function valueToks(value: QbValue, i: number): Tok[] {
    const v: unknown = value;
    if (v instanceof Name || v instanceof thaw.Ref) return [new Tok(0x16, pack("<I", v.value), i)];
    if (typeof v === "boolean" || (typeof v === "number" && Number.isInteger(v)))
        return [new Tok(0x17, pack("<i", Number(v)), i)];
    if (v instanceof Float) return [new Tok(0x1a, pack("<f", v.value), i)];
    if (typeof v === "string") return [new Tok(0x1b, Buffer.concat([encodeLatin1(v), Buffer.from([0])]), i)];
    if (v instanceof qb.Local) return [new Tok(0x1c, Buffer.concat([encodeLatin1(v.text), Buffer.from([0])]), i)];
    if (v instanceof Vector) {
        return [new Tok(v.kind === "vector" ? 0x1e : 0x1f, pack(`<${v.values.length}f`, ...v.values), i)];
    }
    if (v instanceof Struct)
        return [new Tok(0x03, Buffer.alloc(0), i), ...entriesToks(v, i), new Tok(0x04, Buffer.alloc(0), i)];
    if (Array.isArray(v)) {
        const out = [new Tok(0x05, Buffer.alloc(0), i)];
        for (const x of v as QbValue[]) out.push(...valueToks(x, i));
        out.push(new Tok(0x06, Buffer.alloc(0), i));
        return out;
    }
    throw new FormatError(`inline structure value ${String(v)}`);
}

function entriesToks(s: Struct, i: number): Tok[] {
    const out: Tok[] = [];
    for (const [key, value] of s.entries) {
        if (key !== null) out.push(new Tok(0x16, pack("<I", key.value), i), new Tok(0x07, Buffer.alloc(0), i));
        out.push(...valueToks(value, i));
    }
    return out;
}

// THAW's commands THUG2 has under another name (its "later" / "now" spawns are THUG2's spawn; ShatterFromSkater is
// THUG2's Shatter, without the skater's speed).
const RENAME_TEXT: [string, string][] = [
    ["SpawnScriptLater", "SpawnScript"],
    ["SpawnScriptNow", "SpawnScript"],
    ["Obj_SpawnScriptLater", "Obj_SpawnScript"],
    ["Obj_SpawnScriptNow", "Obj_SpawnScript"],
    ["ShatterFromSkater", "Shatter"],
];
const RENAMES = new Map(RENAME_TEXT.map(([a, b]) => [checksum(a), checksum(b)]));

function setDefault(names: Map<number, string>, value: number, text: string): void {
    if (!names.has(value)) names.set(value, text);
}

const IN_MANUAL = checksum("InManual");
const SKATER_NAME = checksum("Skater");
const NAMES_MADE = ["GetSingleTag", "state", "Skater_InManual", "IsAlive"];

// THAW's InManual (`if [not] [skater:]InManual`), a skater member THUG2 hasn't: THUG2 keeps the skater's state in its
// tags - its own ShatterAndDie asks `GetSingleTag state` and compares `<state> = Skater_InManual`. The `if` (THAW
// tokens from k: 0x47, then [0x39] [skater 0x42] InManual and the line's end) as `[skater:]GetSingleTag state` and
// `if [not] (<state> = Skater_InManual)`; returns the index of the line's end, or null when the condition isn't that.
function inManual(toks: readonly qb.Token[], k: number, out: Tok[]): number | null {
    let j = k + 1;
    const not = toks[j]?.[1] === 0x39;
    if (not) j += 1;
    let prefix: number | null = null;
    if (toks[j]?.[1] === 0x16 && u32(toks[j]![2]) === SKATER_NAME && toks[j + 1]?.[1] === 0x42) {
        prefix = SKATER_NAME;
        j += 2;
    }
    const name = toks[j];
    const end = toks[j + 1];
    if (name === undefined || name[1] !== 0x16 || u32(name[2]) !== IN_MANUAL) return null;
    if (end === undefined || !scriptPort.EOL.includes(end[1])) return null;
    const none = Buffer.alloc(0);
    const n = (text: string, i: number): Tok => scriptPort.nameTok(checksum(text), i);
    if (prefix !== null) out.push(scriptPort.nameTok(prefix, k), new Tok(0x42, none, k));
    out.push(n("GetSingleTag", k), n("state", k), new Tok(0x01, none, k), new Tok(0x25, none, k));
    if (not) out.push(new Tok(0x39, none, k));
    out.push(
        new Tok(0x0e, none, j),
        new Tok(0x2d, none, j),
        n("state", j),
        new Tok(0x07, none, j),
        n("Skater_InManual", j),
        new Tok(0x0f, none, j),
    );
    return j + 1;
}

// A THAW script body as script_port's token list (Tok.i: the index of the THAW token it comes from).
// (order: the inline structures' byte order - ">" for THP8's Xbox 360 files, thug2-thp8-level-converter/thp8_levels)
export function scriptToks(
    body: Uint8Array,
    names: Map<number, string>,
    label = "script",
    order: "<" | ">" = "<",
): Tok[] {
    for (const [, renamed] of RENAME_TEXT) setDefault(names, checksum(renamed), renamed);
    for (const text of NAMES_MADE) setDefault(names, checksum(text), text);
    const toks: qb.Token[] = [...thaw.tokens(body, order)].map(([off, t, p]) => {
        const renamed = t === 0x16 ? RENAMES.get(u32(p)) : undefined;
        return [off, t, renamed !== undefined ? pack("<I", renamed) : p];
    });
    const at = new Map<number, number>();
    toks.forEach(([off], k) => {
        at.set(off, k);
    });
    const target = (pos: number): number => {
        const k = at.get(pos);
        if (k === undefined)
            throw new FormatError(`${label}: a jump to 0x${pos.toString(16).toUpperCase()} lands inside a token`);
        return k;
    };
    const out: Tok[] = [];
    let depth = 0;
    // (per open if: its elseifs - THPG's 0x27, made `else` + a nested `if`, each closed by one more endif at the end)
    const elseifs: number[] = [];
    const none = Buffer.alloc(0);
    for (let k = 0; k < toks.length; k++) {
        const [off, t, p] = toks[k]!;
        if (t === 0x24) break;
        if (t === 0x47) {
            elseifs.push(0);
            const end = inManual(toks, k, out);
            if (end !== null) {
                k = end - 1; // (on with the line's end)
                continue;
            }
            out.push(new Tok(0x25, none, k));
        } else if (t === 0x48) {
            out.push(new Tok(0x26, none, k));
        } else if (t === thaw.ELSEIF && order === ">") {
            if (elseifs.length) elseifs[elseifs.length - 1]! += 1;
            out.push(new Tok(0x26, none, k), new Tok(0x01, none, k), new Tok(0x25, none, k));
        } else if (t === 0x28) {
            out.push(new Tok(0x28, none, k));
            for (let e = elseifs.pop() ?? 0; e > 0; e--) out.push(new Tok(0x01, none, k), new Tok(0x28, none, k));
        } else if (t === 0x4b) {
            // (THP8's "$": the next name's global value - `QueryFlag ... $FLAG_THINGY_SPINNING`, `params_Script={
            // $GP_HO_BambooFence_Dust01 ...}`. THUG2 has no such token: the plain name - a global structure named
            // in a structure is taken in by THUG2 too; a number's name stays a name.)
            continue;
        } else if (t === 0x4c) {
            // (THP8's wide string - UTF-16, big-endian: as THUG2's string, its characters past Latin-1 left out)
            const text = Buffer.from(p)
                .swap16()
                .toString("utf16le")
                .replace(/\u0000+$/, "")
                .replace(/[^\u0020-\u00ff]/g, "");
            out.push(new Tok(0x1b, Buffer.concat([encodeLatin1(text), Buffer.from([0])]), k));
        } else if (t === 0x2e) {
            out.push(new Tok(0x2e, p, k, [target(off + 5 + i32(p))]));
        } else if (scriptPort.RANDOMS.includes(t)) {
            const n = u32(p);
            const weights = unpackNumbers(`<${n}H`, p, 4);
            const targets: number[] = [];
            for (let m = 0; m < n; m++) {
                const field = off + 1 + 4 + 2 * n + 4 * m;
                targets.push(target(field + 4 + i32(p, 4 + 2 * n + 4 * m)));
            }
            out.push(new Tok(t, p, k, targets, weights));
        } else if (t === 0x49) {
            const pos = off + unpackNumbers("<H", p)[0]!;
            const there = at.get(pos);
            if (there !== undefined) out.push(new Tok(0x49, p, k, [there]));
            else out.push(new Tok(0x49, p, k, [target(pos + 1)], null, 1));
        } else if (t === 0x4a) {
            const s = thaw.inlineStruct(p, names, order);
            const previous = k ? toks[k - 1]![1] : null;
            if (depth === 0 && previous !== 0x07) {
                // (a call's arguments: as plain arguments, so that the translator sees the names and scripts in them)
                out.push(...entriesToks(s, k));
            } else {
                out.push(...valueToks(s, k));
            }
        } else {
            out.push(new Tok(t, p, k));
        }
        if (t === 0x03 || t === 0x05 || t === 0x0e) depth += 1;
        else if (t === 0x04 || t === 0x06 || t === 0x0f) depth -= 1;
    }
    return out;
}

// A global's value with THAW's $references as names (NeverScript has no form for them).
export function plain(value: QbValue): QbValue {
    const v: unknown = value;
    if (v instanceof thaw.Ref) return new Name(v.value);
    if (v instanceof Struct) return new Struct(v.entries.map(([k, x]) => [k, plain(x)]));
    if (Array.isArray(v)) return (v as QbValue[]).map(plain);
    return value;
}

// A THAW qb file (thaw.QbItems) as a script_port.Source: its scripts as token lists, its globals.
export class ThawSource {
    readonly label: string;
    readonly names = new Map<number, string>();
    readonly scripts = new Map<number, Tok[]>();
    readonly globals: Map<number, QbValue>;

    // `prefix`: every script the file defines is the prefixed name's (its definition and its names in the file).
    constructor(q: thaw.QbItems, label: string, names: Map<number, string>, prefix = "") {
        this.label = label;
        const renamed = new Map<number, number>();
        if (prefix) {
            for (const [name] of q.scriptData) {
                const text = names.get(name);
                if (text === undefined) throw new FormatError(`${q.name}: script ${hex8(name)} has no name to prefix`);
                renamed.set(name, checksum(prefix + text));
                setDefault(names, checksum(prefix + text), prefix + text);
            }
        }
        for (const [name, body] of q.scriptData) {
            const toks = scriptToks(body, names, `${q.name}: ${names.get(name) ?? hex8(name)}`, q.order);
            this.scripts.set(
                renamed.get(name) ?? name,
                prefix
                    ? toks.map((t) =>
                          t.t === 0x16 && renamed.has(t.name()!) ? scriptPort.nameTok(renamed.get(t.name()!)!, t.i) : t,
                      )
                    : toks,
            );
        }
        this.globals = new Map(q.globals.map(([key, value]) => [key.value, plain(value)]));
    }
}

// THAW's game script files (data\pak\qb.pak.wpc), every one: what a level's scripts call of them is brought along
// (portScripts). (round PORTGAP) Before, only four files were (the gap scripts, bouncy_fx, particle_data, sk4_scripts)
// and tod_manager.qb read for its tests: a level script's call of a THAW script in any other file - skutils.qb's
// exit_telescope_cam, goal_piece_goals.qb's goal_piece_goals_add_goals - was "not in THUG2" and left out.
export function globalSources(qbPak: string, names: Map<number, string>): ThawSource[] {
    const out: ThawSource[] = [];
    for (const [entry, data] of thaw.pakFiles(qbPak)) {
        if (!entry.path || entry.extension !== ".qb") continue;
        const label = entry.path.toLowerCase().replaceAll(".wpc", "");
        const prefix = OWN_SOURCES.includes(label) ? OWN_PREFIX : "";
        out.push(new ThawSource(new thaw.QbItems(data, entry.path, names), label, names, prefix));
    }
    return out;
}

// --- nodes --------------------------------------------------------------------------------------------------------

function key(names: Map<number, string>, text: string): Name {
    const value = checksum(text);
    setDefault(names, value, text);
    return new Name(value);
}

// A LevelObject's keys and flags THUG2's own LevelObjects have (BE's bouncy objects, LA's movers). LightGroup: its
// sector's light group, read by ParseNodeArray for LevelObjects too (src/game/commands/node_object_cfuncs.cpp, 0x005A34E0
// - round FIX). (SoundType is kept apart, for the types THAW's RigidBodySounds has: PortedNodes.soundTypes.)
const OBJECT_KEYS = new Set(
    [
        "Pos",
        "Angles",
        "Name",
        "Class",
        "Type",
        "CollisionMode",
        "SuspendDistance",
        "lod_dist1",
        "lod_dist2",
        "contacts",
        "center_of_mass",
        "coeff_restitution",
        "coeff_friction",
        "skater_collision_impulse_factor",
        "skater_collision_rotation_factor",
        "skater_collision_assent",
        "skater_collision_radius",
        "LightGroup",
        "BounceScript", // (THAW's plants: the script run as a rigid body bounces - rigidbody_component.cpp; portScripts)
    ].map(checksum),
);
const OBJECT_FLAGS = new Set(["CreatedAtStart", "AbsentInNetGames", "bouncy", "DieUponSettling"].map(checksum));

const FEMALE = ["fem", "girl", "chick", "woman", "lady", "supermodel", "mindy", "slut", "hooker", "mom"];
const PROFILES: [string, string][] = [
    ["skater", "Ped_Skateboard_a"],
    ["sk8", "Ped_Skateboard_a"],
    ["security", "Ped_Security_Guard_01"],
    ["guard", "Ped_Security_Guard_01"],
    ["constr", "Ped_Construction_Worker_01"],
    ["worker", "Ped_Construction_Worker_01"],
    ["graf", "Ped_graffiti02"],
    ["tagger", "Ped_graffiti02"],
    ["photo", "Ped_Photo"],
    ["camera", "Ped_CameraMan"],
    ["nurse", "Ped_Nurse_01"],
    ["paramedic", "Ped_Paramedic_01"],
    ["bum", "Ped_germandrunk"],
    ["hobo", "Ped_germandrunk"],
    ["drunk", "Ped_germandrunk"],
    ["hippie", "Ped_guitarist"],
    ["cop", "Ped_germancop"],
    ["police", "Ped_germancop"],
    ["soldier", "Ped_Soldier_01"],
    ["zombie", "Ped_zombiemale01"],
];

// A THUG2 ped profile like THAW's (its profile / type / life node profile names): by the words in them.
export function profileFor(texts: readonly string[], assets: pedsCars.Thug2Assets | null): string {
    const text = texts
        .filter((t) => t)
        .map((t) => t.toLowerCase())
        .join(" ");
    const candidates: string[] = [];
    if (FEMALE.some((w) => text.includes(w))) candidates.push("random_female_profile");
    for (const [word, profile] of PROFILES) if (text.includes(word)) candidates.push(profile);
    for (const c of candidates) if (assets === null || assets.profileExists(c)) return c;
    return "random_male_profile";
}

// THUG2's particle textures (Data\images\particles\<name>.img.xbx): name lower case -> name.
export function particleTextures(thug2: string): Map<string, string> {
    const folder = path.join(thug2, "Data", "images", "particles");
    const out = new Map<string, string>();
    if (fs.existsSync(folder) && fs.statSync(folder).isDirectory()) {
        for (const entry of fs.readdirSync(folder)) {
            if (entry.toLowerCase().endsWith(".img.xbx")) {
                const name = entry.slice(0, -".img.xbx".length);
                out.set(name.toLowerCase(), name);
            }
        }
    }
    return out;
}

// THAW's packed particle colour (r << 24 | g << 16 | b << 8 | a) as [[r, g, b], a].
export function rgba(value: QbValue): [number[], number] {
    if (typeof value !== "number" || !Number.isInteger(value)) throw new TypeError("a particle colour isn't an int");
    const v = value >>> 0;
    return [[v >>> 24, (v >>> 16) & 0xff, (v >>> 8) & 0xff], v & 0xff];
}

// THUG2's load_level runs a level's LoadAllParticleTextures (when it has one) before its nodes. (Round OWNPARTICLES:
// `own`, the source game's own textures' load lines first - thaw_particle_textures.ts loadLines -, then THUG2's.)
export function loadParticleTexturesNs(textures: ReadonlySet<string>, own: readonly string[] = []): string {
    if (!textures.size && !own.length) return "";
    const lines = [...textures]
        .sort()
        .map((t) => `    LoadParticleTexture "particles\\\\${t}" \n`)
        .join("");
    return `script LoadAllParticleTextures {\n${own.join("")}${lines}}\n`;
}

// list[k], raising past the end as Python's (a pair where a vector was expected)
function element(values: readonly number[], k: number): number {
    const v = values[k];
    if (v === undefined) throw new RangeError("tuple index out of range");
    return v;
}

const isInt = (v: QbValue | undefined): v is number => typeof v === "number" && Number.isInteger(v);

// A THAW particle box's keys -> THUG2's (LA's falling rocks): THAW keeps the start / mid / end values in arrays
// (BoxDims, BoxPositions, Radii, RadiusSpread, BoxRGBAs), THUG2 in keys of their own.
const PARTICLE_KEYS = new Set(
    [
        "Type",
        "BlendMode",
        "FixedAlpha",
        "AlphaCutoff",
        "MaxStreams",
        "SuspendDistance",
        "lod_dist1",
        "lod_dist2",
        "EmitRate",
        "Lifetime",
        "MidPointPCT",
        "ColorMidTime",
    ].map(checksum),
);
const PARTICLE_FLAGS = new Set(["CreatedAtStart", "AbsentInNetGames", "UseMidPoint", "UseColorMidTime"].map(checksum));

// A made node's trigger: [node name, script, context].
export type Trigger = [number, number, Context];

// THAW's game objects, waypoints, peds, life nodes and cars made THUG2's nodes (see the top), in place in the array
// (the Links stay indices into it; nodes.convertNodes renumbers them).
export class PortedNodes {
    readonly array: readonly QbValue[];
    readonly names: Map<number, string>;
    readonly particles: Map<string, string>; // THUG2's particle textures (particleTextures)
    readonly shift: readonly number[]; // (the particles' mid / end positions: Pos is moved later)
    readonly particleTextures = new Set<string>(); // the ones the made particle objects use
    // (round OWNPARTICLES, D-153) the source game's own particle textures (thaw_particle_textures.ts; null: none - THUG2's
    // by name), and the made particle objects' that are its own (named <game>_<name>: the level loads them)
    ownParticles: OwnParticles | null = null;
    readonly ownParticleTextures = new Set<string>();
    readonly sectors: ReadonlySet<number>;
    readonly colObjects: ReadonlySet<number>;
    readonly scriptQbs: readonly thaw.QbItems[];
    readonly thug2: scriptPort.Thug2;
    readonly assets: pedsCars.Thug2Assets | null;
    readonly ids = new Set<Struct>();
    readonly triggers: Trigger[] = [];
    readonly scripts = new Set<number>();
    readonly local = new Set<number>(); // the LevelObjects' names: their sectors and collision in their own space
    readonly objectContexts = new Map<number, ObjectContext>(); // the made objects scripts may address (`name:member`)
    readonly gone = new Set<number>(); // LevelObjects not made (no sector): their collision left out too
    // TP-73: the goal pieces THUGPRO's goal scripts name (its goals create them by name: the goal's pro, the SKATE /
    // COMBO letters)
    goalNodes: ReadonlySet<number> = new Set();
    readonly counts = new Map<string, number>();
    // Round THAW2: THAW's own people (thaw_peds.ts) - every ped and life node made from THAW's profile (its models,
    // skeleton, animations); the zone (a random profile's variants are named by it) and what the level's made people
    // need loaded (thaw_levels: load_level_anims). Null: none (a THUG2 profile like THAW's, profileFor).
    people: thawPeds.ThawPeds | null = null;
    zone = "";
    readonly levelPeople = thawPeds.noPeople();
    readonly pedPaths = new Set<number>();
    readonly skaterPaths = new Set<number>(); // (the ones of them a skating ped walks)
    // TPN-THAW-4: THUGPRO's car scripts (not THAW's, so not in scriptQbs) that drive the car along its path
    readonly drivers = new Set<number>();
    // TP-71: nodes a THUGPRO script brings creates / kills by name (`Create name=X`): a ped or car not there at the
    // start is kept (made without CreatedAtStart), so the host's option toggles have the node to create
    readonly keepNamed = new Set<number>();
    // PC-THAW-14: the models converted from THAW's own data\models (thaw_levels.convertThawModel): THAW's path (lower
    // case, as nodes name them) -> the path THUG2's node names (round THAWALL: every model a node names)
    readonly thawModels = new Map<string, string>();
    // (round THAWALL) THAW's rigid-body profiles (data\pak\qb.pak's scripts\profile_levelobj.qb: each a structure with
    // the prop's model and its rigid body's keys) by name: a GameObject naming one is a prop (propNode). Its model's
    // sector and collision are put in the level's scene by thaw_levels (propGeometry) under the node's name.
    propProfiles: ReadonlyMap<number, Struct> = new Map();
    // The collision objects (with faces) the source's scene has no sector for at all: a LevelObject of such a name is kept, its
    // collision alone (THUG2 makes a sector for each collision object that has none - engine_scene_sectors.cpp
    // add_collision_data - and a LevelObject's collision is its sector's, found by name: collision_component.cpp
    // 0x0041C7B0). THAW's Ho crane boxes Z_HO_CranePhase1/2/3_Collision - invisible, Phase1 made at start - were left
    // out as objects without a sector (round FIX B4). Empty unless the caller fills it (THAW's levels do).
    readonly sectorless = new Set<number>();
    // Round THAWSFX: THAW's rigid-body sound types (its RigidBodySounds - thaw_sfx.ts): a LevelObject's SoundType is kept
    // when THAW's table has the type (the level's LevelRigidBodySounds gets the type's structure - THUG2's engine reads
    // it before its own table: rigidbody_component.h find_sound_type); `usedSoundTypes` the ones kept, in order.
    // Empty: none kept.
    soundTypes: ReadonlySet<number> = new Set();
    // (TP-52: THUGPRO doesn't make THAW's proximity nodes - kept out of net games, as THUGPRO's levels have them)
    proximsOutOfNetGames = false;
    readonly usedSoundTypes = new Set<number>();
    private indices: Map<QbValue, number> | null = null;

    constructor(
        array: readonly QbValue[],
        names: Map<number, string>,
        sectors: ReadonlySet<number>,
        colObjects: ReadonlySet<number>,
        scriptQbs: readonly thaw.QbItems[],
        thug2: scriptPort.Thug2,
        assets: pedsCars.Thug2Assets | null,
        particles: Map<string, string> | null = null,
        shift: readonly number[] = [0.0, 0.0, 0.0],
    ) {
        this.array = array;
        this.names = names;
        this.particles = particles ?? new Map();
        this.shift = shift;
        this.sectors = sectors;
        this.colObjects = colObjects;
        this.scriptQbs = scriptQbs;
        this.thug2 = thug2;
        this.assets = assets;
        for (const node of array) {
            if (node instanceof Struct && nodes.classOf(node, names) === "pedestrian" && this.wantedPed(node)) {
                for (const link of this.waypointLinks(node) ?? []) {
                    for (const i of pedsCars.follow(array, link, names)) {
                        this.pedPaths.add(i);
                        if (this.isSkater(node)) this.skaterPaths.add(i);
                    }
                }
            }
        }
    }

    private count(what: string): void {
        this.counts.set(what, (this.counts.get(what) ?? 0) + 1);
    }

    private waypointLinks(node: Struct): number[] | null {
        const links = node.get("Links");
        if (!Array.isArray(links)) return null;
        const out = links.filter(
            (v): v is number =>
                isInt(v) &&
                v >= 0 &&
                v < this.array.length &&
                this.array[v] instanceof Struct &&
                nodes.classOf(this.array[v] as Struct, this.names) === "waypoint",
        );
        const unique = [...new Set(out)];
        return unique.length ? unique : null;
    }

    private text(value: QbValue | undefined): string {
        return value instanceof Name ? (this.names.get(value.value) ?? "") : "";
    }

    private base(node: Struct, cls: string): Entry[] {
        const n = this.names;
        const angles = node.get("Angles");
        return [
            [key(n, "Pos"), node.get("Pos")!],
            [key(n, "Angles"), angles !== undefined && truthy(angles) ? angles : new Vector("vector", [0.0, 0.0, 0.0])],
            [key(n, "Name"), node.get("Name")!],
            [key(n, "Class"), key(n, cls)],
        ];
    }

    private flags(node: Struct, ...flags: string[]): Entry[] {
        return flags.filter((f) => node.hasFlag(f)).map((f) => [null, key(this.names, f)]);
    }

    private made(entries: Entry[], node: Struct | null = null, context: Context | null = null): Struct {
        const s = new Struct(entries);
        this.ids.add(s);
        const script = node !== null ? node.get("TriggerScript") : undefined;
        const name = node?.get("Name");
        if (context !== null && script instanceof Name && name instanceof Name) {
            this.triggers.push([name.value, script.value, context]);
            this.scripts.add(script.value);
        }
        return s;
    }

    private leftOut(what: string): Struct {
        recordDrop("free skate nodes", what); // (round NODROP: the drop audit)
        this.count(what);
        return new Struct([[new Name(checksum("Class")), new Name(checksum("LeftOut"))]]);
    }

    // A skating ped: THUGPRO's Kyoto skater (TRG_PED_Skater01: PedAI_Type=skater, profile Ped_Skateboard_a, its own
    // PedType=Skate path of 27 waypoints with tricks).
    private isSkater(node: Struct): boolean {
        return this.text(node.get("PedAI_Type")).toLowerCase() === "skater";
    }

    // A ped THAW makes when the level loads (CreatedAtStart - thaw_levels gives it to the nodes of the node flags a
    // non-story game has on -, or NODEFLAG_PERMANENT_PEDS's). Round THAW2: its goal peds and animals too (they were left
    // out by the words in their Type / profile).
    private wantedPed(node: Struct): boolean {
        const created = node.get("CreatedFromVariable");
        return (
            node.hasFlag("CreatedAtStart") ||
            (created instanceof Name && this.text(created).toLowerCase() === "nodeflag_permanent_peds")
        );
    }

    // The node made THUG2's, a LeftOut placeholder, or null (left to nodes.convertNodes).
    convert(node: Struct): Struct | null {
        const n = this.names;
        const cls = nodes.classOf(node, n);
        const name = node.get("Name");
        if (
            ![
                "levelobject",
                "gameobject",
                "waypoint",
                "pedestrian",
                "lifenode",
                "vehicle",
                "particleobject",
                "proximnode",
            ].includes(cls)
        ) {
            return null;
        }
        if (cls === "proximnode") return this.proximNode(node);
        if (!(name instanceof Name) || !(node.get("Pos") instanceof Vector)) {
            return this.leftOut(`${cls} nodes without a name or Pos`);
        }
        if (cls === "levelobject") return this.levelObject(node);
        if (cls === "gameobject") {
            const model = node.get("model");
            const profile = node.get("profile");
            if (profile instanceof Name && this.propProfiles.has(profile.value)) return this.propNode(node);
            const converted = typeof model === "string" ? this.thawModels.get(model.toLowerCase()) : undefined;
            if (converted !== undefined) return this.modelObject(node, converted);
            if (typeof model === "string" && model.toLowerCase() !== "none" && this.assets?.modelExists(model)) {
                // (a node of THUGPRO's - TPN-THAW - naming a THUG2 model THAW hasn't)
                return this.modelObject(node, model, "game objects with THUG2's model (THAW hasn't it)");
            }
            if (node.get("model") !== "none" || profile !== undefined) {
                // (a model THAW's data\models hasn't, a profile not in its rigid-body table, or none at all: the
                // nodes THUGPRO's edits made GameObjects - TP-5's class changes, Chicago's peds and points of interest)
                return this.leftOut("game objects with no model THAW has");
            }
            this.count("script objects");
            return this.made(
                [
                    ...this.base(node, "GameObject"),
                    [key(n, "Type"), key(n, "Ghost")],
                    ...this.flags(node, "CreatedAtStart", "AbsentInNetGames"),
                    [null, key(n, "NeverSuspend")],
                    [key(n, "model"), "none"],
                    [key(n, "lod_dist1"), 400],
                    [key(n, "lod_dist2"), 401],
                    ...this.links(node),
                ],
                node,
                scriptPort.OBJECT,
            );
        }
        if (cls === "waypoint") return this.waypoint(node);
        if (cls === "pedestrian") return this.pedestrian(node);
        if (cls === "lifenode") return this.lifeNode(node);
        if (cls === "particleobject") return this.particle(node);
        return this.vehicle(node);
    }

    particle(node: Struct): Struct {
        const n = this.names;
        if (!node.hasFlag("CreatedAtStart")) {
            // (Kyoto's neon sparks, made by its scripts: the level crashed loading with them - in ParseQB / the node
            // array's load, writing through a null; the ones there at the start load fine, as in The Ruins)
            return this.leftOut("particle boxes not there at the start left out");
        }
        const wanted = this.text(node.get("Texture")).toLowerCase();
        // (round OWNPARTICLES, D-153: the source game's own texture, <game>_<name>; else THUG2's of the name. Until then
        // THUG2's BA_APM_smokePuff01 / apm_flame_01 stood in for THAW's apm_smokepuff_rot_01 / apm_flame_rot01)
        const own = this.ownParticles?.textures.get(checksum(wanted));
        // (Python's `a or b`: an empty name counts as none found)
        const texture =
            own !== undefined
                ? ownParticleTexture(this.ownParticles!.game, own)
                : this.particles.get(wanted) || undefined;
        const dims = node.get("BoxDims");
        const positions = node.get("BoxPositions");
        const radii = node.get("Radii");
        const spread = node.get("RadiusSpread");
        const colours = node.get("BoxRGBAs");
        const list3 = (v: QbValue | undefined): v is QbValue[] => Array.isArray(v) && v.length === 3;
        if (
            texture === undefined ||
            !list3(dims) ||
            !list3(positions) ||
            !list3(colours) ||
            !(radii instanceof Vector) ||
            !(spread instanceof Vector)
        ) {
            return this.leftOut("particle boxes left out (no THUG2 texture)");
        }
        if (own !== undefined) this.ownParticleTextures.add(own);
        else this.particleTextures.add(texture);
        const moved = positions.map((p) => {
            if (!(p instanceof Vector)) throw new TypeError("a particle box position isn't a vector");
            return new Vector(
                "vector",
                [0, 1, 2].map((k) => p.values[k]! + this.shift[k]!),
            );
        });
        const entries = this.base(node, "ParticleObject");
        for (const [k, value] of node.entries) {
            if (k === null) {
                if (value instanceof Name && PARTICLE_FLAGS.has(value.value)) entries.push([k, value]);
            } else if (PARTICLE_KEYS.has(k.value)) {
                entries.push([k, value]);
            }
        }
        entries.push([key(n, "Texture"), key(n, texture)]);
        ["Start", "Mid", "End"].forEach((part, k) => {
            entries.push([key(n, `BoxDims${part}`), dims[k]!]);
            if (k) entries.push([key(n, `${part}Position`), moved[k]!]);
            entries.push([key(n, `${part}Radius`), new Float(element(radii.values, k))]);
            entries.push([key(n, `${part}RadiusSpread`), new Float(element(spread.values, k))]);
            const [rgb, alpha] = rgba(colours[k]!);
            entries.push([key(n, `${part}RGB`), rgb], [key(n, `${part}Alpha`), alpha]);
        });
        this.count("particle boxes");
        return this.made(entries);
    }

    // (round NOHIDE: ports drop nothing) A THAW proximity node (a box or a sphere: its script runs when the camera - Type
    // Camera - or the skater - Type Object - goes in and out, `if Inside` telling which) is THUG2's own ProximNode, as
    // THAW has it: its keys and flags (Shape BoundingBox: the collision object of its name, kept by the scene), its
    // TriggerScript brought along run on the skater (portScripts: THUG2's Inside command - proximInside). What its
    // script hides is the core's proxim_hide.ts's (thaw_levels: noHideFolder).
    proximNode(node: Struct): Struct {
        const entries: Entry[] = node.entries.filter(([k]) => k === null || k.value !== checksum("TriggerScript"));
        if (this.proximsOutOfNetGames && !node.hasFlag("AbsentInNetGames"))
            entries.push([null, key(this.names, "AbsentInNetGames")]);
        this.count("proximity nodes");
        return this.made(entries, node, scriptPort.SKATER);
    }

    private links(node: Struct): Entry[] {
        const links = this.waypointLinks(node);
        return links ? [[key(this.names, "Links"), links]] : [];
    }

    levelObject(node: Struct, label: string | null = null): Struct {
        const name = (node.get("Name") as Name).value;
        if (!this.sectors.has(name) && !this.sectorless.has(name)) {
            // (THAW's bouncy props of the story's scene: not in the net scene)
            this.gone.add(name);
            return this.leftOut("moving objects without a sector left out");
        }
        if (!this.sectors.has(name)) this.count("collision-only objects");
        const entries: Entry[] = [];
        const collisionMode = checksum("CollisionMode");
        const soundType = checksum("SoundType");
        for (const [k, value] of node.entries) {
            if (k === null) {
                if (value instanceof Name && OBJECT_FLAGS.has(value.value)) entries.push([k, value]);
            } else if (OBJECT_KEYS.has(k.value)) {
                if (k.value === collisionMode && !this.colObjects.has(name)) continue;
                entries.push([k, value]);
            } else if (k.value === soundType && value instanceof Name && this.soundTypes.has(value.value)) {
                entries.push([k, value]);
                this.usedSoundTypes.add(value.value);
            }
        }
        entries.push(...this.links(node));
        this.local.add(name);
        // (THAW's scripts kick its bouncy boxes - The Mall's Obj_Bouncy_Box_Low01:Rigidbody_Kick - and move its
        // movers - Obj_Skidmark_Grate01:Obj_MoveToRelPos: kept, checked as run by that object)
        this.objectContexts.set(name, node.hasFlag("bouncy") ? scriptPort.BOUNCY : scriptPort.OBJECT);
        this.count(label ?? (node.hasFlag("bouncy") ? "bouncy objects" : "moving objects"));
        return this.made(entries, node, scriptPort.OBJECT);
    }

    waypoint(node: Struct): Struct {
        const n = this.names;
        // (TPMATCH-THAW: THAW's AbsentInNetGames kept - THUGPRO's waypoints have it as THAW's do)
        const flags: Entry[] = this.flags(node, "CreatedAtStart", "AbsentInNetGames");
        let ped: Entry[] = [];
        const index = this.index(node);
        if (index !== undefined && this.skaterPaths.has(index)) {
            // (a skating ped's path: the source's own keys - the skate tricks)
            ped = SKATE_KEYS.flatMap((k): Entry[] =>
                node.get(k) !== undefined
                    ? [[key(n, k), node.get(k)!]]
                    : k === "Type"
                      ? [[key(n, k), key(n, "PedAI")]]
                      : [],
            );
            ped.push(...SKATE_FLAGS.filter((f) => node.hasFlag(f)).map((f): Entry => [null, key(n, f)]));
            this.count("skater waypoints");
        } else if (index !== undefined && this.pedPaths.has(index)) {
            ped = [
                [key(n, "Type"), key(n, "PedAI")],
                [null, key(n, "Continue")],
                [key(n, "PedType"), key(n, "Walk")],
                [key(n, "Priority"), key(n, "Normal")],
                [key(n, "ContinueWeight"), new Float(1.0)],
            ];
        }
        this.count("waypoints");
        // (SpawnObjScript / params: the script an object arriving at the node runs - path_spawns.ts; portScripts takes
        // them off the waypoints no object can run it for)
        return this.made([
            ...this.base(node, "Waypoint"),
            ...flags,
            ...ped,
            ...pathSpawns.spawnEntries(node),
            ...this.links(node),
        ]);
    }

    private index(node: Struct): number | undefined {
        if (this.indices === null) {
            // (the last index of an object that's there more than once, as Python's {id(x): k})
            this.indices = new Map();
            this.array.forEach((x, k) => {
                this.indices!.set(x, k);
            });
        }
        return this.indices.get(node);
    }

    // THAW's own person of a node's profile (its `profile`, a life node's ProfileName), or null (none converts - the
    // reason in the people's failures).
    private person(node: Struct): thawPeds.OwnPed | null {
        if (this.people === null) return null;
        const profile = node.get("profile") ?? node.get("ProfileName");
        if (!(profile instanceof Name) || !this.people.isProfile(profile.value)) return null;
        return this.people.resolve(profile.value, this.text(node.get("Name")), this.zone);
    }

    // A ped node: THAW's own person (round THAW2; else a THUG2 profile like THAW's - profileFor), made when THAW makes
    // it (`atStart`: CreatedAtStart). THAW's people get THUG2's ped AI (walking the waypoints the node links to, else
    // standing); a ped on another skeleton - THAW's animals, its parked bikes - plays no ped AI (NoPedLogic, as THAW's
    // own nodes have it) and runs THAW's trigger script.
    private ped(node: Struct, walking: boolean, links: number[] | null, atStart = true, life = false): Struct {
        const n = this.names;
        const own = this.person(node);
        if (own !== null && !own.rig.pedAi) return this.animal(node, own, atStart);
        let profile = own?.profile;
        if (profile === undefined) {
            profile = profileFor(
                [this.text(node.get("profile") ?? node.get("ProfileName")), this.text(node.get("Type"))],
                this.assets,
            );
            this.count("peds with a THUG2 profile (THUGPRO's node, or THAW's profile doesn't convert)");
        }
        // (the skeleton the profile's model is rigged to: THAW's own (round THAW2); a THUG2 woman's on THPS6_human was
        // twisted - ped_rigs.ts)
        const rig: pedRigs.Rig = own?.rig ?? (this.assets !== null ? this.assets.rig(profile) : pedRigs.MALE);
        // (a skating ped - THUG2's skater ped AI, Type Ped_Skateboard_A, Ped_InitAI skater - when its path is walked;
        // THAW's own skater on THAW's rig, THUG2's skating ped profile only for a ped THAW's profile doesn't make)
        const skater = this.isSkater(node) && walking;
        if (skater && own === null && (this.assets === null || this.assets.profileExists(pedsCars.FALLBACK_SKATER)))
            profile = pedsCars.FALLBACK_SKATER;
        if (own !== null) thawPeds.need(this.levelPeople, own, skater);
        const entries: Entry[] = [
            ...this.base(node, "Pedestrian"),
            [key(n, "Type"), key(n, skater ? "Ped_Skateboard_A" : rig.type)],
            ...(atStart ? ([[null, key(n, "CreatedAtStart")]] as Entry[]) : []),
            [key(n, "PedAI_Type"), key(n, "Stand")],
            [key(n, "skeletonName"), key(n, rig.skeleton)],
            [key(n, "AnimName"), key(n, rig.anims)],
            ...(rig.reference !== undefined ? ([[key(n, "ReferenceChecksum"), key(n, rig.reference)]] as Entry[]) : []),
            ...(own?.extra ? ([[key(n, "Extra_Anims"), key(n, own.extra)]] as Entry[]) : []),
            [key(n, "profile"), key(n, profile)],
            [key(n, "SuspendDistance"), 10000],
            [key(n, "lod_dist1"), 200],
            [key(n, "lod_dist2"), 201],
            [key(n, "TriggerScript"), key(n, skater ? PED_SKATE : walking ? PED_WALK : PED_STAND)],
        ];
        // (THAW's people rest in THAW's idle - THUG2's DefaultAnimName, cycled until the ped AI plays something - not in
        // the bind pose)
        if (own !== null) entries.push([key(n, "DefaultAnimName"), key(n, thawPeds.IDLE[own.rig.female ? 1 : 0])]);
        if (links) entries.push([key(n, "Links"), links]);
        // (TP-71 / TP-73: one kept for a host option's toggle or a goal is absent in a network game as THAW's node says, as
        // a kept car is)
        if (life) entries.push([null, key(n, "AbsentInNetGames")]);
        else if (!atStart) entries.push(...this.flags(node, "AbsentInNetGames"));
        this.count(
            `${own !== null ? "THAW's own " : ""}${skater ? "skating peds" : walking ? "walking peds" : "standing peds"}` +
                (atStart ? "" : " (made later: a flag or a script)"),
        );
        return this.made(entries);
    }

    // A ped THAW makes on a skeleton other than its people's (anl_pigeon, anl_wolf, si_bmx...): THAW's model, skeleton
    // and animation set, its Type, NoPedLogic and its own trigger script (PED context: Obj_PlayAnim, Obj_CycleAnim...).
    private animal(node: Struct, own: thawPeds.OwnPed, atStart: boolean): Struct {
        const n = this.names;
        thawPeds.need(this.levelPeople, own);
        const type = node.get("Type");
        const entries: Entry[] = [
            ...this.base(node, "Pedestrian"),
            [key(n, "Type"), type instanceof Name ? type : key(n, own.rig.type)],
            ...(atStart ? ([[null, key(n, "CreatedAtStart")]] as Entry[]) : []),
            [null, key(n, "NoPedLogic")],
            ...this.flags(node, "AbsentInNetGames", "Dont_Target"),
            [key(n, "skeletonName"), key(n, own.rig.skeleton)],
            [key(n, "AnimName"), key(n, own.rig.anims)],
            ...(own.rig.reference !== undefined
                ? ([[key(n, "ReferenceChecksum"), key(n, own.rig.reference)]] as Entry[])
                : []),
            [key(n, "profile"), key(n, own.profile)],
        ];
        for (const k of ["SuspendDistance", "lod_dist1", "lod_dist2"]) {
            const value = node.get(k);
            if (value !== undefined) entries.push([key(n, k), value]);
        }
        entries.push(...this.links(node));
        this.objectContexts.set((node.get("Name") as Name).value, scriptPort.PED);
        this.count(`THAW's own animals / bikes${atStart ? "" : " (made later: a flag or a script)"}`);
        return this.made(entries, node, scriptPort.PED);
    }

    pedestrian(node: Struct): Struct {
        const name = node.get("Name");
        const later = !this.wantedPed(node);
        if (later && name instanceof Name && this.goalNodes.has(name.value)) {
            // (TP-73: a goal's pro of THUGPRO's goals - not there at the start, the goal creates it by name; standing,
            // THAW's AbsentInNetGames kept, as THUGPRO has it)
            this.count("goal peds (THUGPRO's goals)");
            return this.ped(node, false, null, false);
        }
        // (round THAW2: every ped THAW places is made - THAW's goal, story and animal peds too, made when THAW makes
        // them: at the start, from a node flag, or by a script's Create)
        const links = this.waypointLinks(node);
        return this.ped(node, links !== null, links, !later);
    }

    // A life node: THAW's PedlifeSpawner (sk7ped_life.qb) spawns a ped of its ProfileName there - Num_Objects of them
    // (1 on every life node of THAW's 15 zones: 148 nodes, net and full archives) - in any game but a multiplayer one
    // (it returns when InMultiplayerGame). So: one standing ped per Num_Objects, made when THAW makes the node
    // (CreatedAtStart: all 148), AbsentInNetGames (round BATCH12 - was: life nodes not there at the start left out).
    lifeNode(node: Struct): Struct {
        const count = node.get("Num_Objects");
        if (typeof count === "number" && count !== 1) this.count(`life nodes with Num_Objects ${count} (one ped made)`);
        return this.ped(node, false, null, node.hasFlag("CreatedAtStart"), true);
    }

    // Does the script (or one it calls, 2 deep) drive a car along its path?
    private moves(script: number, depth = 0): boolean {
        if (this.drivers.has(script)) return true;
        for (const q of this.scriptQbs) {
            for (const [called] of q.calls(script)) {
                const text = (this.names.get(called) ?? "").toLowerCase();
                if (text === "car_generic01" || text === "obj_followpathlinked") return true;
                if (depth < 2 && called !== script && this.moves(called, depth + 1)) return true;
            }
        }
        return false;
    }

    // A Vehicle (round THAWALL: every one, made when THAW makes it - CreatedAtStart, its node flag or a script's
    // Create - with THAW's own model). PC-THAW-14: THUG2's form of a mover with a model - car_add_components (ped.qb)
    // gives it the model (its hierarchy: a car's body and wheels on THUG2's car skeleton, whose bones are THAW's car's -
    // the same six names in the same order: THUG2's skeletons\car.ske.xbx), the model's collision, its node array, a
    // rail manager for the model's rails and a skitch component for its hooks (NoRail / NoSkitch / NoCollision as THAW's
    // node has them). THAW's own Type, skeleton, suspend and LOD distances. A car whose script drives it along its path
    // gets THAW's own Car_Generic01 on those waypoints (CAR_DRIVE, round THAW2 - was THUG2's); the others keep their own trigger script (Skate
    // Ranch's crane, Santa Monica's ferris cars - SM_FerrisWheelRotation locks them to the wheel: Obj_LockToObject).
    vehicle(node: Struct): Struct {
        const n = this.names;
        const model = node.get("model");
        if (typeof model !== "string") return this.leftOut("vehicles without a model");
        let file = this.thawModels.get(model.toLowerCase());
        // (a node of THUGPRO's - TPN-THAW - naming a THUG2 model THAW hasn't)
        if (file === undefined && this.assets !== null && this.assets.modelExists(model)) {
            file = model;
            this.count("vehicles with THUG2's model (THAW hasn't it)");
        }
        if (file === undefined) return this.leftOut("vehicles whose model neither game has");
        const type = node.get("Type");
        if (!n.has(checksum("Default"))) n.set(checksum("Default"), "Default");
        const trigger = node.get("TriggerScript");
        const links = this.waypointLinks(node);
        const driving = links !== null && trigger instanceof Name && this.moves(trigger.value);
        const skeleton = node.get("skeletonName");
        const entries: Entry[] = [
            ...this.base(node, "Vehicle"),
            [key(n, "Type"), type instanceof Name ? type : key(n, "Default")],
            ...this.flags(node, "CreatedAtStart", "AbsentInNetGames", "NoSkitch", "NoRail", "NoCollision"),
            [key(n, "model"), file],
            ...(skeleton instanceof Name ? ([[key(n, "skeletonName"), skeleton]] as Entry[]) : []),
        ];
        for (const k of ["SuspendDistance", "lod_dist1", "lod_dist2"]) {
            const value = node.get(k);
            if (value !== undefined) entries.push([key(n, k), value]);
        }
        if (driving) {
            entries.push([key(n, "TriggerScript"), key(n, CAR_DRIVE)], [key(n, "Links"), links]);
            this.count("driving cars");
            const name = (node.get("Name") as Name).value;
            this.objectContexts.set(name, scriptPort.VEHICLE);
            this.triggers.push([name, checksum(CAR_DRIVE), scriptPort.VEHICLE]);
            this.scripts.add(checksum(CAR_DRIVE));
            return this.made(entries);
        }
        this.objectContexts.set((node.get("Name") as Name).value, scriptPort.VEHICLE);
        this.count(node.hasFlag("CreatedAtStart") ? "standing vehicles" : "vehicles made later (a flag or a script)");
        return this.made([...entries, ...this.links(node)], node, scriptPort.VEHICLE);
    }

    // (round THAWALL) A game object with a model: THAW's own converted (PC-THAW-14; `file` the path THUG2's node names),
    // its Type, flags, suspend / LOD distances, links and trigger script; made when THAW makes it (most are made by
    // THAW's goals - letters, tapes, icons - or the game modes - CTF flags -: not at the start).
    modelObject(node: Struct, file: string, label = "game objects with THAW's own model"): Struct {
        const n = this.names;
        const entries: Entry[] = [
            ...this.base(node, "GameObject"),
            ...MODEL_OBJECT_KEYS.flatMap((k): Entry[] => {
                const value = node.get(k);
                return value === undefined ? [] : [[key(n, k), value]];
            }),
            [key(n, "model"), file],
            ...this.flags(node, "CreatedAtStart", "AbsentInNetGames", "NeverSuspend"),
            ...this.links(node),
        ];
        this.objectContexts.set((node.get("Name") as Name).value, scriptPort.OBJECT);
        this.count(label);
        return this.made(entries, node, scriptPort.OBJECT);
    }

    // (round THAWALL) A THAW prop: a GameObject whose profile is one of THAW's rigid bodies (propProfiles). THAW builds it
    // from the profile (the model and the rigid body's keys: contacts, centre of mass, coefficients, sound type, bounce
    // script); THUG2's form of the same object is a bouncy LevelObject - its sector and collision in their own space,
    // named as the node (thaw_levels propGeometry puts the profile's model there) - with those keys. The node's own
    // entries (Pos, Angles, Name, flags) over the profile's.
    propNode(node: Struct): Struct {
        const profile = this.propProfiles.get((node.get("profile") as Name).value)!;
        const own = new Set(node.entries.flatMap(([k]) => (k === null ? [] : [k.value])));
        const merged = new Struct([
            ...node.entries.filter(([k]) => k === null || k.value !== checksum("Class")),
            [key(this.names, "Class"), key(this.names, "LevelObject")],
            ...profile.entries.filter(([k]) => k === null || !own.has(k.value)),
        ]);
        return this.levelObject(merged, "props (THAW's rigid-body profiles)");
    }
}

// Python's truth of a node value (`x or default`): 0, "", empty lists / structures are false.
function truthy(value: QbValue): boolean {
    if (value === 0 || value === "" || value === false) return false;
    if (Array.isArray(value)) return value.length > 0;
    if (value instanceof Float) return value.value !== 0;
    return true;
}

// --- the level's scripts ------------------------------------------------------------------------------------------

// THUG2 commands left out of THAW's scripts besides script_port.LEFT_OUT. (Round THAWDROPS: what is left is what THUG2
// cannot run with THAW's meaning - the rest is kept, one rule each, below.)
//  - THAW's goal manager: init_goal_manager (THUG2's script of the name reloads and re-initialises THUG2's goals), and the
//    goal-manager commands that read through the goal they are given - GOAL_SAFE keeps those that answer for one
//    THUG2's manager hasn't. THUG2's own goal_* scripts (goal_collect_got_object's GoalManager_AllFlagsSet) are
//    not run for THAW's goals either; a goal script THAW defines is brought and its statements checked as any others.
//  - THAW's cut scenes and in-game cameras (igc_*, PlayIGCCam*, cutscene*, play_cutscene): THUG2 has no such commands, its cut
//    scenes play files THAW's levels don't have, and a half-run camera script leaves the camera / input locked.
//  - the ped speech set-up (setup_ped_speech: it runs `<ped_id>:` on an object that isn't there - on object 0, the skater
//    - and the speech needs THAW's strings), RunScriptOnScreenElement (THUG2's runs it on an element that isn't there).
const LEFT_OUT = new Set(
    ["init_goal_manager", "play_cutscene", "RunScriptOnScreenElement", "setup_ped_speech"].map((name) =>
        name.toLowerCase(),
    ),
);
const LEFT_OUT_PREFIXES = ["goalmanager_", "igc_", "playigccam", "cinematiccamera", "cutscene"];

// (round THAWDROPS) The goal-manager commands that answer for a goal THUG2's manager hasn't (THAW's goals aren't made):
// each finds its goal with goals().get_pull(name) and goes on only when it is there - GoalIsActive 0x005594F0 (false),
// SetGoalFlag 0x00559670 (false), HasSeenGoal 0x00559720, GoalExists 0x0055ADF0, GotCounterObject (ignored, logged),
// HasWonGoal / GoalIsLocked (the record of the goal, else the goal data's), ActivateGoal / DeactivateGoal / WinGoal /
// LoseGoal (false), EditGoal, SetGoalTimer, ZeroGoalTimer, GetDifficultyLevel (no goal at all).
const GOAL_SAFE = new Set(
    [
        "GoalManager_GoalIsActive",
        "GoalManager_SetGoalFlag",
        "GoalManager_HasSeenGoal",
        "GoalManager_GoalExists",
        "GoalManager_GotCounterObject",
        "GoalManager_HasWonGoal",
        "GoalManager_GoalIsLocked",
        "GoalManager_ActivateGoal",
        "GoalManager_DeactivateGoal",
        "GoalManager_WinGoal",
        "GoalManager_LoseGoal",
        "GoalManager_EditGoal",
        "GoalManager_SetGoalTimer",
        "GoalManager_ZeroGoalTimer",
        "GoalManager_GetDifficultyLevel",
    ].map((name) => name.toLowerCase()),
);

// (round THAWDROPS) THAW's flags - SetFlag / UnSetFlag / GetFlag (a level's flags) and SetGlobalFlag / UnSetGlobalFlag /
// GetGlobalFlag (the career's) - name a flag by a THAW global (FLAG_Z_SV2_SKATER_IS_ON_FIRE) or a number. THUG2's
// commands of the names set bits of THUG2's own career (RiderStoryProgress::set_flag 0x00584430 / set_global_flag
// 0x005843A0: the player's save, the cheats), a THAW flag would set another one's. Each flag is a global of the source
// game's own, `<game>_flag_<name>` / `<game>_gflag_<name>`, 0 at the start (flagGlobals): Set / UnSet are `Change` of
// it to 1 / 0, Get is `IsTrue` of it.
const FLAG_COMMANDS = new Map<number, { global: boolean; to: number | null }>([
    [checksum("SetFlag"), { global: false, to: 1 }],
    [checksum("UnSetFlag"), { global: false, to: 0 }],
    [checksum("GetFlag"), { global: false, to: null }],
    [checksum("SetGlobalFlag"), { global: true, to: 1 }],
    [checksum("UnSetGlobalFlag"), { global: true, to: 0 }],
    [checksum("GetGlobalFlag"), { global: true, to: null }],
]);

// (round THAWDROPS) The element types THUG2's CreateScreenElement makes (UiTree::spawn_part 0x004ACB70: any other type
// leaves no element - the creation then reads through the null element). Its parent may be any id (a parent that isn't
// there is logged and the element hangs in no tree), a texture THUG2's scripts name is one it has.
const SCREEN_ELEMENT_TYPES = new Set(
    [
        "ContainerElement",
        "HScrollingMenu",
        "TextureElement",
        "VMenu",
        "TextBlockElement",
        "TextElement",
        "WindowElement",
        "Element3d",
        "VScrollingMenu",
        "SpriteElement",
        "HMenu",
    ].map((name) => checksum(name)),
);

// THAW's geometry and rail scripts run on the skater (THUG2 runs a trigger's script on the skater that set it off): a
// context of its own, with the whole skater's components (script_port's SKATER_COMPONENTS: its speed boosts' GetSpeed /
// SetSpeed, `if Walking`, TeleportSkaterToNode's animblender / input / vibration, the breakables' Obj_PlaySound...).
export const SKATER: Context = scriptPort.addContext(
    "thaw_skater",
    new Set(scriptPort.SAFE_COMPONENTS[scriptPort.SKATER]),
    scriptPort.BY_NAME[scriptPort.SKATER],
);

// (THUG2 scripts the skater runs - trigger_jump_boost, ShatterAndDie, BloodSplat, which THAW's breakables call - pass
// script_port's check by themselves now: it counts only commands, and GotParam branches only when passed.)

// THAW's IsCreated (is that node's object / sector there) as THUG2's IsAlive name=<it>: CFunc_IsAlive (0x005A5380 ->
// 0x005A4EF0 -> 0x005A3D10) looks the node up and goes by its Class - for these classes an object's composite object,
// a LevelGeometry's sector (THUG2's AP: `IsAlive name=palms_01`), a rail's; any other class is false. It reads the
// node's Class without checking the node is there (0x0045CFC0 returns null for a name the node array hasn't): only
// for the converted level's nodes of these classes - IsCreated of anything else (a parameter, a node not kept, the
// skater...) is left out as before (a condition on it false).
// (round LEFTOUTNX) THAW's own IsCreated (its reference build, 0x0059E910) reads the first unnamed name of its arguments
// (GetChecksum with no key: East LA's `IsCreated Z_EL rail_446` asks of Z_EL), is true when an object has that id
// (0x00433980), and otherwise goes by the node of the name (0x005A4E80, null for none): a RailNode / ClimbingNode
// active (the rail manager), LevelGeometry's sector active; false for a name no node has and for any other class. So a
// name that is no node of the source's level and no object's id (no `name=` / `id=` of the source's scripts gives it)
// is THAW's false, decided here (isCreatedNever): `if NOT IsCreated <it>` runs its branch as in THAW - East LA's level
// events made their new rails and signs (`create Name=Z_EL_rail_446`), which the port had left out.
const IS_CREATED = checksum("IsCreated");
// (round PORTGAP: IsCreated of an object's id - Translator.isCreated)
const OBJECT_EXISTS = checksum("ObjectExists");
const ID = checksum("id");
// (round LEFTOUTNX) THAW's GetNodeFlag <flag>... (0x004A0760): true when any of the flags named is on. The port's node
// flags are the ones the converter applies - THAW's non-story games' (node_flags.ts; a flag never set is off, as THAW
// creates them) - and nothing in the port changes them (THUG2 has no ChangeNodeFlag: left out, so the nodes those flags
// make stay as made at the start). The test is decided from them: the port's own state, the one its nodes show.
const GET_NODE_FLAG = checksum("GetNodeFlag");
const TRUE_NAME = checksum("true");
const FALSE_NAME = checksum("false");
const CHANGE = checksum("Change");
const FLAG = checksum("flag");
// THAW's `ZoneLoadedAndParsed <zone>` (is that streamed zone loaded yet: SM_FerrisWheelRotation waits for it before
// locking the ferris cars): THUG2 hasn't the command; a converted level is one zone, loaded before its scripts run -
// true. (Left out it was false, and the wait loop around it never ended: the wheel never turned.)
const ZONE_LOADED = checksum("ZoneLoadedAndParsed");
// (round THAWPROX2) THAW's script commands that are another name of one of THUG2's: THAW's CFunction table (its
// reference build, 0x0072EAB8: 1416 {name, function} entries) binds both names to the one function, and THUG2's command
// of the other name does the same. `IsInNodeArray <name>` and `NodeExists <name>` are both 0x0059B060 there (read the
// name, required; whether the level's node array has a node of that name - 0x005A4BB0); THUG2's NodeExists 0x0059F1C0
// is that (0x0045BE70). Z_DT's DT_Proxim1 / 2 (a shattered metro board's reset as the skater leaves) test it. The
// table's other shared entries are its empty stubs (return true / false), not aliases.
export const COMMAND_ALIASES: ReadonlyMap<string, string> = new Map([["IsInNodeArray", "NodeExists"]]);
const ALIASES = new Map([...COMMAND_ALIASES].map(([thaw, thug2]) => [checksum(thaw), thug2]));
const IS_ALIVE_CLASSES = new Set([
    "gameobject",
    "pedestrian",
    "ped",
    "vehicle",
    "levelobject",
    "particleobject",
    "skater",
    "levelgeometry",
    "railnode",
    "climbingnode",
]);

// (round PORTGAP 4) THP8's / THPG's questions about one goal of their goal manager (GMan_*, `goal=<id>`), the engine's
// (core ENGINE_CFUNC_NAMES - answered by THUG2's goal manager for the id): their answer for a goal that isn't there.
// A goal the port never adds isn't there whatever runs (Translator.goalQueryAnswer).
const GOAL_QUERIES: ReadonlyMap<number, boolean> = new Map([
    [checksum("GMan_GoalExists"), false],
    [checksum("GMan_GoalIsActive"), false],
    [checksum("GMan_GoalIsInitialized"), false],
    [checksum("GMan_HasWonGoal"), false],
    [checksum("GMan_GoalIsFinishedDeactivating"), true],
    [checksum("GMan_GoalIsFinishedUninitializing"), true],
]);
const ADD_GOAL = checksum("GoalManager_AddGoal");

export class Translator extends scriptPort.Translator {
    // the converted level's nodes: name -> class (lower case), for IsCreated
    nodeClasses = new Map<number, string>();
    // (round LEFTOUTNX) the node flags the converted level has (GET_NODE_FLAG) - null: none given, the test left out
    nodeFlags: ReadonlyMap<number, boolean> | null = null;
    // (round LEFTOUTNX) the source game's tests THUG2 hasn't that the port answers with a constant - its state has no
    // such thing (THP8's goal manager with no goal: thp8_levels DECIDED_TESTS) - command -> its answer
    decidedCommands: ReadonlyMap<number, boolean> = new Map();
    private objectIdsMemo: Set<number> | null = null;
    private goalsAddedMemo: Set<number> | null = null;

    // (round PORTGAP 4) The goals the port can add to THUG2's goal manager: `GoalManager_AddGoal name=<id>` in the
    // source's scripts (THP8's GMan_AddGoal / GMan_AddGoals are not in THUG2 and are left out: none of those goals is
    // ever there - thp8_levels DECIDED_TESTS).
    goalsAdded(): Set<number> {
        if (this.goalsAddedMemo !== null) return this.goalsAddedMemo;
        const out = new Set<number>();
        const name = checksum("name");
        for (const source of new Set(this.where.values()))
            for (const toks of source.scripts.values())
                toks.forEach((t, k) => {
                    if (t.t !== 0x16 || t.name() !== ADD_GOAL) return;
                    for (const [key, value] of scriptPort.argsOf(toks.slice(k + 1, k + 12)))
                        if (key === name && value.t === 0x16) out.add(value.name()!);
                });
        this.goalsAddedMemo = out;
        return out;
    }

    // (round PORTGAP 4) A GMan question about one goal (GOAL_QUERIES) whose answer is known in the port: a goal no
    // script of the port adds (goalsAdded) and THUG2 knows no name of - THP8's career goals, which its own GMan_AddGoal
    // made (Factory's `GMan_GoalExists goal=m_unlock_factory`) -, the answer for a goal that isn't there. Null: asked of
    // the engine.
    goalQueryAnswer(toks: readonly Tok[]): boolean | null {
        const answer = GOAL_QUERIES.get(toks[0]?.name() ?? -1);
        if (answer === undefined || toks.some((t) => t.t === 0x2d || t.t === 0x2c)) return null;
        const goal = scriptPort
            .argsOf(toks.slice(1))
            .find(([key, value]) => key === checksum("goal") && value.t === 0x16);
        if (goal === undefined) return null;
        const id = goal[1].name()!;
        if (this.goalsAdded().has(id) || this.thug2.globals.has(id) || this.thug2.scripts.has(id)) return null;
        return answer;
    }

    // (round LEFTOUTNX) The name THAW's IsCreated reads (IS_CREATED): the first unnamed name; `name=X` as before (THUG2's
    // IsAlive form); null for a parameter (`IsCreated <water_node_1>`: whatever the caller passed) or no name at all.
    isCreatedTarget(toks: readonly Tok[]): number | null {
        if (toks.some((t) => t.t === 0x2d || t.t === 0x2c)) return null;
        const args = scriptPort.argsOf(toks.slice(1));
        const bare = args.find(([key, value]) => key === null && value.t === 0x16);
        if (bare !== undefined) return bare[1].name()!;
        const named = args.find(([key, value]) => key === checksum("name") && value.t === 0x16);
        return named === undefined ? null : named[1].name()!;
    }

    // The names the source's scripts give an object as its id (`name=<x>` / `id=<x>` anywhere): an object THAW's
    // IsCreated could find by id without a node of the name.
    objectIds(): Set<number> {
        if (this.objectIdsMemo !== null) return this.objectIdsMemo;
        const out = new Set<number>();
        const keys = new Set([checksum("name"), checksum("id")]);
        for (const source of new Set(this.where.values())) {
            for (const toks of source.scripts.values()) {
                toks.forEach((t, k) => {
                    const next = toks[k + 2];
                    if (t.t === 0x16 && keys.has(t.name()!) && toks[k + 1]?.t === 0x07 && next?.t === 0x16)
                        out.add(next.name()!);
                });
            }
        }
        this.objectIdsMemo = out;
        return out;
    }

    // Whether `IsCreated ...` is false whatever runs in the port (IS_CREATED above): its name no node of the converted
    // level - a node of the source's the port hasn't (nothing makes it: its Create finds no node), or a name no node has
    // and no script gives an object -, or a converted node of a class THAW's IsCreated is false for (not a rail, not
    // geometry, not an object's).
    isCreatedNever(toks: readonly Tok[]): boolean {
        const target = this.isCreatedTarget(toks);
        if (target === null) return false;
        const cls = this.nodeClasses.get(target);
        if (cls === undefined) return this.allNodeNames.has(target) || !this.objectIds().has(target);
        return !IS_ALIVE_CLASSES.has(cls) && !this.objectIds().has(target);
    }

    // A source script that only answers a test - `if <test> return true else return false endif` (THAW's
    // tod_manager_is_night: `if GetNodeFlag TOD_NightOn_01 ...`): its test, for a condition that calls it with no
    // arguments; null for any other script.
    predicateTest(script: number): Tok[] | null {
        const source = this.where.get(script);
        if (source === undefined || this.thug2.scripts.has(script) || this.thug2.cfuncs.has(script)) return null;
        const body = source.scripts.get(script)!.filter((t) => !scriptPort.EOL.includes(t.t));
        const iff = body.findIndex((t) => t.t === 0x25);
        const els = body.findIndex((t) => t.t === 0x26);
        if (iff !== 0 || els < 0) return null;
        const answer = (at: number): boolean | null => {
            if (body[at]?.t !== 0x29) return null; // (return)
            const v = body[at + 1]?.name();
            return v === TRUE_NAME ? true : v === FALSE_NAME ? false : null;
        };
        // (if <test> / return <a> / else / return <b> / endif - nothing else)
        const thenAt = els - 2;
        if (thenAt < 1 || body.length !== els + 4 || body[els + 3]!.t !== 0x28) return null;
        const a = answer(thenAt);
        const b = answer(els + 1);
        if (a === null || b === null || a === b) return null;
        const test = body.slice(1, thenAt);
        return a ? test : [new Tok(0x39, Buffer.alloc(0), test[0]?.i ?? 0), ...test];
    }

    // The decided marker (script_port ALWAYS / NEVER) for a test this converter answers from the port's own state,
    // or null: IsCreated of nothing THAW finds (false), GetNodeFlag of the port's node flags.
    decidedTest(toks: readonly Tok[]): boolean | null {
        const head = toks[0];
        if (head?.t !== 0x16) return null;
        const constant = this.decidedCommands.get(head.name()!);
        if (constant !== undefined && toks[1]?.t !== 0x42) return constant;
        if (head.name() === IS_CREATED && this.isCreatedNever(toks)) return false;
        const goal = this.goalQueryAnswer(toks);
        if (goal !== null) return goal;
        if (head.name() === GET_NODE_FLAG && this.nodeFlags !== null) {
            const flags = scriptPort.argsOf(toks.slice(1));
            if (!flags.length || flags.some(([key, value]) => key !== null || value.t !== 0x16)) return null;
            return flags.some(([, value]) => this.nodeFlags!.get(value.name()!) === true);
        }
        return null;
    }

    // (round TPCALLEES 2) The names every call of `script` in the source's scripts passes as its parameter `param`
    // (`Z_SV2_Hydrant water_node_1=Z_SV2_hydrant_water06 ...`), or null: a call passes none, another value or its own
    // parameters (`<...>`), or the script is named otherwise (spawned, a value) - what runs it isn't known here.
    passedNames(script: number, param: number): Set<number> | null {
        const out = new Set<number>();
        for (const source of new Set(this.where.values())) {
            for (const toks of source.scripts.values()) {
                for (const st of scriptPort.statements(toks)) {
                    const content = st.filter((t) => !scriptPort.EOL.includes(t.t));
                    const at = content.findIndex((t) => t.t === 0x16 && t.name() === script);
                    if (at < 0) continue;
                    if (at !== 0) return null;
                    const args = scriptPort.argsOf(content.slice(1));
                    if (args.some(([, v]) => v.t === 0x2c)) return null;
                    const value = args.find(([k]) => k === param)?.[1];
                    if (value?.t !== 0x16) return null;
                    out.add(value.name()!);
                }
            }
        }
        return out.size ? out : null;
    }

    // (round PORTGAP) Whether the source's `script` runs an object command on its parameter `param` (`<param>:...`): the
    // parameter is an object's id there.
    addressesObject(script: number, param: number): boolean {
        const body = this.where.get(script)?.scripts.get(script);
        if (body === undefined) return false;
        return body.some(
            (t, k) =>
                t.t === 0x2d && body[k + 1]?.t === 0x16 && body[k + 1]!.name() === param && body[k + 2]?.t === 0x42,
        );
    }

    // `IsCreated X` / `IsCreated {X}` / `IsCreated name=X` as `IsAlive name=X` (above), or null (noted). (round TPCALLEES
    // 2) `IsCreated <p>`, a parameter, likewise as `IsAlive name=<p>` where every call of the script passes a converted
    // node of those classes (passedNames: Z_SV2's and Z_HO's hydrants, `if NOT IsCreated <water_node_1>`
    // before they create their water).
    isCreated(toks: Tok[]): Tok[] | null {
        // (a parameter: 0x2d, then its name)
        const param = toks.length === 3 && toks[1]!.t === 0x2d && toks[2]!.t === 0x16 ? toks[2]!.name() : null;
        if (param !== null && this.translating !== null) {
            const passed = this.passedNames(this.translating, param);
            if (passed !== null && [...passed].every((v) => IS_ALIVE_CLASSES.has(this.nodeClasses.get(v) ?? ""))) {
                const i = toks[0]!.i;
                return [
                    scriptPort.nameTok(checksum("IsAlive"), i),
                    scriptPort.nameTok(checksum("Name"), i),
                    new Tok(0x07, Buffer.alloc(0), i),
                    toks[1]!,
                    toks[2]!,
                ];
            }
        }
        if (param !== null && this.translating !== null && this.addressesObject(this.translating, param)) {
            // (round PORTGAP) `IsCreated <p>` of a parameter the script itself runs object commands on (`<p>:EmitRate`,
            // `<p>:Obj_SpawnScript`): <p> is an object's id - a particle system's, as THAW's createglobalfastparticlesystem
            // makes one (CreateGameObject params={name=<Name>}) and THP8's Create_Leaf_FX finds its own (the
            // CreateFlexibleParticleSystem object's id, MangleChecksums of its name and objID). THAW's IsCreated is true
            // when an object has that id (its reference build, 0x0059E910 -> 0x00433980); THUG2's ObjectExists id= is
            // the same lookup (0x00462340), the test THUG2's own CreateFlexibleParticleSystem / CreateGlobalFlexParticleSystem
            // make of their systems. Before, left out: decided false, and `if NOT IsCreated` made every call make the
            // system again (createglobalfastparticlesystem) or returned at once (Create_Leaf_FX: the leaves' emit rate
            // never followed the skater).
            const i = toks[0]!.i;
            this.names.set(OBJECT_EXISTS, "ObjectExists");
            this.names.set(ID, "id");
            return [
                scriptPort.nameTok(OBJECT_EXISTS, i),
                scriptPort.nameTok(ID, i),
                new Tok(0x07, Buffer.alloc(0), i),
                toks[1]!,
                toks[2]!,
            ];
        }
        if (toks.some((t) => t.t === 0x2d || t.t === 0x2c)) {
            // (`IsCreated <water_node_1>`: whatever the caller passed - maybe not a node)
            this.note("IsCreated: of a parameter");
            return null;
        }
        // (round LEFTOUTNX: the name THAW's IsCreated reads - isCreatedTarget)
        const target = this.isCreatedTarget(toks);
        if (target === null) {
            this.note("IsCreated: form");
            return null;
        }
        const cls = this.nodeClasses.get(target);
        if (cls === undefined || !IS_ALIVE_CLASSES.has(cls)) {
            this.note(
                cls === undefined
                    ? `IsCreated: not a converted node: ${this.text(target)}`
                    : `IsCreated: a ${cls} (IsAlive is false for it): ${this.text(target)}`,
            );
            return null;
        }
        const i = toks[0]!.i;
        return [
            scriptPort.nameTok(checksum("IsAlive"), i),
            scriptPort.nameTok(checksum("Name"), i),
            new Tok(0x07, Buffer.alloc(0), i),
            scriptPort.nameTok(target, i),
        ];
    }

    // (round PORTGAP) The source's commands called inside an expression - the name heading a parenthesised expression or
    // one of its `and` / `or` operands, `if NOT (GMan_GoalIsActive goal=m_pro_margera)`, `if (IsCreated A and IsCreated
    // B)` - translated as the same command heading a statement or a condition is: THAW's other name of a THUG2 command
    // (COMMAND_ALIASES), IsCreated as IsAlive (isCreated), a test the port answers (decidedTest) as its answer, 1 or 0.
    // THUG2's evaluator calls a C function there (the decomp's token_reader.cpp push_name); a name it has no command of
    // is pushed as itself - before, these operands kept the source's name and the test was a name, never the answer
    // (THPG's Baltimore doors' 18 IsCreated, THP8's fan boosts' GMan_GoalIsActive). An IsCreated left out (its note: a
    // parameter, a node not converted) is THAW's false there, 0, as a condition on it is false.
    expressionOperands(toks: readonly Tok[]): Tok[] {
        if (!toks.some((t) => t.t === 0x0e)) return [...toks];
        const out: Tok[] = [];
        let depth = 0;
        for (let k = 0; k < toks.length; k++) {
            const t = toks[k]!;
            if (t.t === 0x0e) depth += 1;
            else if (t.t === 0x0f) depth = Math.max(0, depth - 1);
            let j = out.length - 1;
            while (out[j]?.t === 0x39) j -= 1; // (not)
            const start = out[j]?.t;
            const operand = depth > 0 && t.t === 0x16 && (start === 0x0e || start === 0x32 || start === 0x33);
            const handled = operand ? this.expressionCall(toks, k) : null;
            if (handled === null) {
                out.push(t);
                continue;
            }
            out.push(...handled.toks);
            k = handled.end - 1;
        }
        return out;
    }

    // An operand's call at toks[at] (expressionOperands): its translation and where the operand ends, or null to keep it.
    private expressionCall(toks: readonly Tok[], at: number): { toks: Tok[]; end: number } | null {
        const name = toks[at]!.name()!;
        if (
            !ALIASES.has(name) &&
            name !== IS_CREATED &&
            !this.decidedCommands.has(name) &&
            name !== GET_NODE_FLAG &&
            !GOAL_QUERIES.has(name)
        )
            return null;
        let end = at + 1;
        let level = 0;
        for (; end < toks.length; end++) {
            const t = toks[end]!.t;
            if (t === 0x0e || t === 0x03 || t === 0x05) level += 1;
            else if ((t === 0x0f || t === 0x04 || t === 0x06) && level > 0) level -= 1;
            else if (level === 0 && (t === 0x0f || t === 0x32 || t === 0x33 || scriptPort.EOL.includes(t))) break;
        }
        let call = toks.slice(at, end);
        const i = call[0]!.i;
        const answer = (yes: boolean): { toks: Tok[]; end: number } => {
            const value = Buffer.alloc(4);
            value.writeInt32LE(yes ? 1 : 0);
            return { toks: [new Tok(0x17, value, i)], end };
        };
        const alias = ALIASES.get(name);
        if (alias !== undefined) {
            if (!this.names.has(checksum(alias))) this.names.set(checksum(alias), alias);
            call = [scriptPort.nameTok(checksum(alias), i), ...call.slice(1)];
            return { toks: call, end };
        }
        const decided = this.decidedTest(call);
        if (decided !== null) return answer(decided);
        if (name === IS_CREATED) {
            const alive = this.isCreated(call);
            return alive === null ? answer(false) : { toks: alive, end };
        }
        return null;
    }

    override condition(toks: readonly Tok[], contexts: ReadonlySet<Context>, discover: boolean): Tok[] {
        toks = this.expressionOperands(toks);
        let content = toks.filter((t) => !scriptPort.EOL.includes(t.t));
        const negated = content.length > 1 && content[0]!.t === 0x39;
        const head = content[negated ? 1 : 0];
        if (head !== undefined && head.t === 0x16 && head.name() === ZONE_LOADED) {
            // (ZONE_LOADED above: true - `not GotParam <never>`; negated, false)
            const never = this.never(head.i);
            return negated ? never : [new Tok(0x39, Buffer.alloc(0), head.i), ...never];
        }
        // (round LEFTOUTNX) a call of a source script that only answers a test (predicateTest): that test
        let k = 0;
        while (content[k]?.t === 0x39) k += 1;
        const called = content[k];
        let inlined = false;
        if (called?.t === 0x16 && content.length === k + 1) {
            const test = this.predicateTest(called.name()!);
            if (test !== null) {
                content = [...content.slice(0, k), ...test];
                inlined = true;
            }
        }
        k = 0;
        while (content[k]?.t === 0x39) k += 1;
        // (round LEFTOUTNX) a test answered from the port's own state (decidedTest): the decided marker in its place -
        // the core's condition keeps the negations around it
        const decided = this.decidedTest(content.slice(k));
        if (decided !== null) {
            const marker = decided ? scriptPort.ALWAYS : scriptPort.NEVER;
            this.names.set(checksum(marker), marker);
            return super.condition(
                [...content.slice(0, k), scriptPort.nameTok(checksum(marker), content[k]!.i)],
                contexts,
                discover,
            );
        }
        return super.condition(inlined ? content : toks, contexts, discover);
    }

    override command(toks: Tok[], contexts: ReadonlySet<Context>, discover: boolean): Tok[] | null {
        toks = this.expressionOperands(toks); // (round PORTGAP: the calls inside its expressions)
        const alias = toks.length && toks[0]!.t === 0x16 ? ALIASES.get(toks[0]!.name()!) : undefined;
        if (alias !== undefined) {
            // (THAW's other name of a THUG2 command - COMMAND_ALIASES - checked and written as THUG2's)
            if (!this.names.has(checksum(alias))) this.names.set(checksum(alias), alias);
            toks = [scriptPort.nameTok(checksum(alias), toks[0]!.i), ...toks.slice(1)];
        }
        if (toks.length && toks[0]!.t === 0x16 && toks[0]!.name() === IS_CREATED) {
            const alive = this.isCreated(toks);
            if (alive === null) return null;
            toks = alive;
        }
        if (toks.length && toks[0]!.t === 0x16 && FLAG_COMMANDS.has(toks[0]!.name()!)) {
            const flagged = this.flagStatement(toks);
            if (flagged === null) return null;
            toks = flagged;
        }
        if (toks.length && toks[0]!.t === 0x16 && toks[0]!.name() === CHANGE && toks[1]?.t === 0x16) {
            // (round THAWDROPS: `Change <global> = <value>` of one of THAW's globals - declared with the level's, as a global
            // read is. A global THUG2 has too is the game's own copy: scopeGlobals)
            const target = toks[1].name()!;
            if (this.globals.has(target) && !this.thug2.globals.has(target) && !this.where.has(target))
                this.usedGlobals.add(target);
        }
        if (toks.length && toks[0]!.t === 0x16) {
            const text = this.text(toks[0]!.name()!).toLowerCase();
            if ((LEFT_OUT.has(text) || LEFT_OUT_PREFIXES.some((p) => text.startsWith(p))) && !GOAL_SAFE.has(text)) {
                this.note(`left out: ${this.text(toks[0]!.name()!)}`);
                return null;
            }
            if (text === "createscreenelement" && !this.screenElementKept(toks)) return null;
            if (
                text.startsWith("goal_") &&
                !this.where.has(toks[0]!.name()!) &&
                this.thug2.scripts.has(toks[0]!.name()!)
            ) {
                // (THUG2's own goal scripts - goal_collect_got_object's GoalManager_AllFlagsSet - read through the goal of
                // the name they are given: THAW's goals aren't THUG2's. A goal script THAW defines is brought, and its
                // statements are checked as any others)
                this.note(`left out: ${this.text(toks[0]!.name()!)}`);
                return null;
            }
        }
        return super.command(toks, contexts, discover);
    }

    // (round THAWDROPS) The game's id, which scopes its flags' globals (`thaw_flag_FLAG_X`).
    flagScope = "thaw";
    // The flag globals the statements made (declared 0 by flagGlobals).
    readonly flagNames = new Map<number, string>();

    // A flag command (FLAG_COMMANDS) as the statement on the flag's global of the game's own, null (noted) when its flag
    // is named at run time (`flag=<name>`): the global's name is made here, from the flag named in the statement.
    flagStatement(toks: Tok[]): Tok[] | null {
        const kind = FLAG_COMMANDS.get(toks[0]!.name()!)!;
        const args = scriptPort.argsOf(toks.slice(1));
        const flag = args.find(([k]) => k === FLAG)?.[1];
        const level = args.find(([k]) => k === checksum("level"))?.[1];
        const part = (value: Tok | undefined): string | null =>
            value === undefined
                ? null
                : value.t === 0x16
                  ? this.text(value.name()!)
                  : value.t === 0x17
                    ? String(value.p.readInt32LE(0))
                    : null;
        const flagText = part(flag);
        const levelText = level === undefined ? "" : part(level);
        if (flagText === null || levelText === null) {
            this.note(`flag named at run time: ${this.text(toks[0]!.name()!)}`);
            return null;
        }
        const text = `${this.flagScope}_${kind.global ? "gflag" : "flag"}_${flagText}${levelText ? `_${levelText}` : ""}`;
        const global = checksum(text);
        this.names.set(global, text);
        this.flagNames.set(global, text);
        const i = toks[0]!.i;
        if (kind.to === null) return [scriptPort.nameTok(checksum("IsTrue"), i), scriptPort.nameTok(global, i)];
        return [
            scriptPort.nameTok(CHANGE, i),
            scriptPort.nameTok(global, i),
            new Tok(0x07, Buffer.alloc(0), i),
            new Tok(0x17, pack("<i", kind.to), i),
        ];
    }

    // (round THAWDROPS) Whether a CreateScreenElement is made: its type one THUG2 makes (SCREEN_ELEMENT_TYPES), its texture
    // one THUG2's scripts name.
    screenElementKept(toks: readonly Tok[]): boolean {
        const args = scriptPort.argsOf(toks.slice(1));
        const type = args.find(([k]) => k === checksum("type"))?.[1];
        if (type?.t !== 0x16 || !SCREEN_ELEMENT_TYPES.has(type.name()!)) {
            this.note("screen element of a type THUG2 hasn't");
            return false;
        }
        const texture = args.find(([k]) => k === checksum("texture"))?.[1];
        if (texture?.t === 0x16 && !this.thug2Names().has(texture.name()!)) {
            this.note(`screen element texture THUG2's scripts don't name: ${this.text(texture.name()!)}`);
            return false;
        }
        return true;
    }

    private thug2NamesMemo: Set<number> | null = null;
    // Every name THUG2's own scripts use (their bodies: Thug2.bodies).
    private thug2Names(): Set<number> {
        if (this.thug2NamesMemo === null) {
            const all = new Set<number>();
            for (const used of this.thug2.bodies.values()) for (const n of used) all.add(n);
            this.thug2NamesMemo = all;
        }
        return this.thug2NamesMemo;
    }
}

// The scripts brought along from the kept nodes' trigger scripts: the geometry's and rails' (run by the skater), the
// made objects' (run by them). Trigger scripts that can't be are taken off their nodes. undrawn: the geometry nodes
// with no scene sector (collision-only) - kept as the source wrote them since round LEFTOUTNX (round REACH6's rule for
// every converter: the engine looks a missing sector up checked, and THUG2 makes a sector for a collision object the
// scene hasn't - THAW's trigger boxes such as Vans' Z_SV_TRG_PipeGrind_Link01 are Created / Killed / IsCreated as in
// THAW). nodeFlags: the node flags the level has (Translator.nodeFlags). Returns [{name: THUG2 bytes}, the THAW globals
// they use as NeverScript text, a report line, the statements left out].
export function portScripts(
    converted: readonly Struct[],
    array: readonly QbValue[],
    made: PortedNodes,
    sources: readonly ThawSource[],
    thug2: scriptPort.Thug2,
    names: Map<number, string>,
    provided: ReadonlySet<number>,
    undrawn: ReadonlySet<number> = new Set(),
    modelRoots: readonly number[] = [],
    modelLabel = "",
    game = "thaw",
    // (round PLATFORMTESTS, D-157: the source game's PC answers to its platform tests - THAW's, thaw_platform.ts; a game
    // with no PC build gives none and its tests stay THUG2's)
    platform?: PlatformAnswers,
    nodeFlags?: ReadonlyMap<number, boolean>,
    // (round LEFTOUTNX) Translator.decidedCommands, by name
    decided?: ReadonlyMap<string, boolean>,
    // (round TPCALLEES 2) more scripts to bring and who runs them, and more of the source's globals: the source's own of
    // a name a brought THUGPRO script calls or uses and THUGPRO defines nowhere (TP-80's fallback)
    extraRoots: readonly [number, Context][] = [],
    extraGlobals: readonly number[] = [],
): [Map<number, Buffer>, string, string, Map<string, number>, scriptPort.Translator] {
    const allNames = new Set<number>();
    for (const x of array) {
        const name = x instanceof Struct ? x.get("Name") : undefined;
        if (name instanceof Name) allNames.add(name.value);
    }
    const nodeNames = new Set<number>();
    for (const x of converted) {
        const name = x.get("Name");
        if (name instanceof Name) nodeNames.add(name.value);
    }
    // (round NODROP: `modelRoots`, the scripts the level's THAW models hand the skater - thaw_levels convertThawModel -,
    // run on the skater as the level's own trigger scripts are, from their Source labelled `modelLabel`)
    // (round PORTGAP: every source given - the level's, the game's script files, the models' - may be brought from)
    const allowed = new Set([...sources.map((x) => x.label), LEVEL, ...(modelLabel ? [modelLabel] : [])]);
    const tr = new Translator(sources, thug2, (label) => allowed.has(label), nodeNames, allNames, names, {
        provided,
        undrawn,
        objects: made.objectContexts,
        auditPart: "free skate",
        // (round THAWDROPS) the source's globals its scripts change are its own copies (`<game>_global_<name>`) where THUG2
        // has a global of the name - the flags' globals likewise (flagScope)
        scopeGlobals: game,
        // (round PORTGAP 4: every global the level brings is the game's own copy, and the game's state - a global of its
        // own files its scripts change - one for every level: core levelLabels)
        levelLabels: [LEVEL],
        ...(platform === undefined ? {} : { platform }),
        // (THAW's proximity nodes are THUG2's: their scripts' `if Inside` is THUG2's Inside command - PortedNodes.proximNode)
        proximInside: true,
        // (round NODROP: a game object's stream commands kept - writeLevelQb's nodes.supportStreams gives the objects that
        // run them the component)
        // (round THAW2: a brought particle system's scripts - particleScripts - run by its flexible particle object)
        components: { [scriptPort.OBJECT]: ["stream"], [scriptPort.ANY_OBJECT]: ["flexibleparticle"] },
        // (round OWNPARTICLES, D-153: the source game's own particle textures, <game>_<name> - in the brought globals too)
        renames: made.ownParticles?.renames ?? null,
    });
    tr.flagScope = game;
    tr.nodeFlags = nodeFlags ?? null;
    tr.decidedCommands = new Map([...(decided ?? [])].map(([name, value]) => [checksum(name), value]));
    for (const node of converted) {
        const name = node.get("Name");
        if (name instanceof Name) tr.nodeClasses.set(name.value, nodes.classOf(node, names));
    }
    const roots: [number, Context][] = [];
    for (const node of converted) {
        const script = node.get("TriggerScript");
        if (
            script instanceof Name &&
            !provided.has(script.value) &&
            ["levelgeometry", "railnode"].includes(nodes.classOf(node, names))
        ) {
            roots.push([script.value, SKATER]);
        }
    }
    for (const [, script, context] of made.triggers) roots.push([script, context]);
    for (const script of modelRoots) roots.push([script, SKATER]);
    for (const root of extraRoots) if (!provided.has(root[0])) roots.push(root);
    // (round THAWALL: a rigid body's BounceScript - THAW's plants - run by the object as it bounces)
    for (const node of converted) {
        const script = node.get("BounceScript");
        if (script instanceof Name) roots.push([script.value, scriptPort.BOUNCY]);
    }
    // The waypoints' SpawnObjScript (round FIX2): kept for the scripts that can run for the objects walking the path -
    // THUG2's own (Car_Accel01) or brought along here - and taken off the others
    const usable = (script: number, context: Context): boolean =>
        tr.scriptAvailable(script) && (!thug2.scripts.has(script) || tr.thug2ScriptOk(script, [context]));
    const spawns = pathSpawns.planSpawns(converted, names, usable);
    roots.push(...spawns.roots);
    const spawnsDropped = pathSpawns.dropSpawns(spawns);
    made.counts.set("waypoint scripts kept (SpawnObjScript)", spawns.kept);
    made.counts.set("waypoint scripts nothing can run (taken off)", spawnsDropped);
    let out = tr.run(roots);
    // (round THAW2) The particle systems the brought scripts make (CreateFlexibleParticleSystem params_Script=<THAW's
    // parameters>): their emit / update scripts, run by the particle object, brought too
    const particles = particleScripts(tr.usedGlobals, tr.globals, names, thug2);
    if (particles.length)
        out = tr.run([...roots, ...particles.map((p): [number, Context] => [p, scriptPort.ANY_OBJECT])]);
    for (const g of extraGlobals) if (tr.globals.has(g)) tr.usedGlobals.add(g);
    const available = (script: number): boolean => out.has(script) || thug2.scripts.has(script) || provided.has(script);
    let dropped = 0;
    let bounceDropped = 0;
    for (const node of converted) {
        const script = node.get("TriggerScript");
        if (script instanceof Name && !available(script.value)) {
            node.remove("TriggerScript");
            dropped += 1;
        }
        const onBounce = node.get("BounceScript");
        if (onBounce instanceof Name && !available(onBounce.value)) {
            // (THAW's are its scripts\fx\bouncy_fx.qb's particle bursts - dirthit02: CreateFlexibleParticleSystem with
            // THAW's particle_data.qb parameters -, brought since round THAW2: one that isn't is a script left out)
            node.remove("BounceScript");
            recordDrop("free skate nodes", "BounceScript (a rigid body's bounce script) not brought");
            bounceDropped += 1;
        }
    }
    const trigger = checksum("TriggerScript");
    const byName = new Map<number, Struct>();
    for (const x of converted) {
        const name = x.get("Name");
        if (name instanceof Name) byName.set(name.value, x);
    }
    for (const [nodeName, script] of made.triggers) {
        const node = byName.get(nodeName);
        if (node !== undefined && available(script) && node.get("TriggerScript") === undefined) {
            node.entries.push([new Name(trigger), new Name(script)]);
        }
    }
    const worst = [...tr.leftOut].sort((a, b) => b[1] - a[1]);
    const counts = new Map([...made.counts].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)));
    const bytes = [...out.values()].reduce((s, code) => s + code.length, 0);
    const leftOutTotal = [...tr.leftOut.values()].reduce((s, n) => s + n, 0);
    const report =
        `scripts: ${out.size} brought along (${bytes} bytes), ${dropped} trigger scripts not` +
        (bounceDropped ? `, ${bounceDropped} bounce scripts not` : "") +
        `; made ${valueText(counts)}; ` +
        `left out ${leftOutTotal} statements: ${worst
            .slice(0, 12)
            .map(([reason, n]) => `${reason} x${n}`)
            .join(", ")}`;
    // (round THAWDROPS) the flags the brought scripts use, declared 0: `<game>_flag_<name>` (flagStatement)
    const usedFlags = new Set<number>();
    for (const code of out.values())
        for (const [t, p] of scriptPort.plainTokens(code))
            if (t === 0x16 && tr.flagNames.has(u32(p))) usedFlags.add(u32(p));
    const flagLines = [...usedFlags]
        .map((n) => tr.flagNames.get(n)!)
        .sort()
        .map((n) => `${n} = 0\n`)
        .join("");
    tr.scopeNodes(converted); // (round PORTGAP 4: the nodes name THAW's globals by their declared names)
    // (the translator too: THUGPRO's scripts brought after name THAW's globals by its declared names - scopeCompiled)
    return [out, tr.globalsNs() + flagLines, report, tr.leftOut, tr];
}
