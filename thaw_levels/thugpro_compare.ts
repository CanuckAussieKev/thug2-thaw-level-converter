// NOT ORIGINAL - compares our converted THAW levels with THUGPRO's own ports of them, read from the user's THUGPRO
// install (read only: <thugpro>\data\pre\<level>_scripts.prx and <level>col.prx), for online play between the two
//. What has to agree for a THUGPRO player and one of ours to share a level:
//   - the load script's name (the change-level message 0x46 / start info 0x33 carry its checksum): Load_<level>
//     (ours: thaw_levels.levelName; THUGPRO's: THUGPRO_NAMES, only to find its files - reported when they differ);
//   - the world frame: skater updates carry world positions, so every node (and the scene / collision with them) has
//     to sit where THUGPRO's does;
//   - the King of the Hill crowns in the same order (the crown is picked by its index among the Crown nodes) and at
//     the same places; the game-mode nodes under the names THUG2's scripts look for (TRG_CTF_Red...).
//   - the nodes made from node flags (TP-40): THUGPRO makes a node whose CreatedFromVariable names a true global of
//     its level's table; ours have CreatedAtStart instead (thaw_levels.zoneNodeFlags) - a piece on one side only is
//     a wall or rail the other side hasn't.
// Also reported: the multiplayer restarts (order and places), and how many of each side's collision faces can't be
// found through their BSP trees (thug2-level-converter-core/level_port/col_check.ts).
//
//   node thaw_levels/thugpro_compare.ts [levels...] [--thug2 C:\Games\THUG2-1] [--thugpro <dir>] [--json out]
//   node thaw_levels/thugpro_compare.ts --extract-thugpro [--thugpro <dir>] [--thaw C:\Games\THAW]
//     (TP-4: rewrites thug2-thugpro-compat/thugpro/thaw_levels.json `spawns` / `spawns_not_applied` - extractSpawns)

import * as fs from "node:fs";
import * as path from "node:path";
import { parseArgs } from "node:util";
import { findArchive } from "thug2-level-converter-core/level_port/archive_files.ts";
import * as colCheck from "thug2-level-converter-core/level_port/col_check.ts";
import * as pedsCars from "thug2-level-converter-core/level_port/peds_cars.ts";
import * as prx from "thug2-level-converter-core/level_port/prx.ts";
import * as qb from "thug2-level-converter-core/level_port/qb.ts";
import { checksum, Name, type QbValue, Struct, Vector } from "thug2-level-converter-core/level_port/qb.ts";
import * as scriptPort from "thug2-level-converter-core/level_port/script_port.ts";
import * as thug2Col from "thug2-level-converter-core/level_port/thug2_col.ts";
import { exitWith, helpFromHeader, isMain, print, runMain } from "thug2-level-converter-core/lib/cli.ts";
import { resolveInstall } from "thug2-level-converter-core/lib/install.ts";
import { jsonText } from "thug2-level-converter-core/lib/json.ts";
import { Float, formatFixed, roundTo } from "thug2-level-converter-core/lib/numbers.ts";
import { hex8, writeText } from "thug2-level-converter-core/lib/text.ts";
import * as compat from "thug2-thugpro-compat/profile.ts";
import {
    CTF_NAMES,
    compactJson,
    isCrown,
    isMpRestart,
    isName,
    maxDiff,
    nameOf,
    nodeArray,
    type Placed,
    position,
    sameSequence,
    sequence,
    TOLERANCE,
} from "thug2-thugpro-compat/thugpro_nodes.ts";
import * as thaw from "../thaw/thaw.ts";
import {
    COMPAT,
    keepsPrefix,
    LEVELS,
    levelName,
    MULTIPLAYER_NAME,
    multiplayerNames,
    type SpawnEdit,
    STAGING,
    thugproFrame,
    zoneArray,
    zoneFiles,
    zonePak,
} from "./thaw_levels.ts";
import { extractZone, type Sources, thawScriptNames } from "./thugpro_extract.ts";
import { toEntries } from "./thugpro_new.ts";

export {
    CTF_NAMES,
    compactJson,
    isCrown,
    isMpRestart,
    isName,
    maxDiff,
    nameOf,
    nodeArray,
    type Placed,
    position,
    sameSequence,
    sequence,
    TOLERANCE,
}; // (thug2-thugpro-compat's thugpro_nodes.ts since the split)

// THUGPRO's names for the levels it renamed (its data\pre file names; the others are the zone's): to find its files.
const THUGPRO_NAMES = COMPAT.levelNames; // (thug2-thugpro-compat/thugpro/thaw_levels.json)
const DEFAULT_THUGPRO = path.join(process.env.LOCALAPPDATA ?? "", "THUG Pro");
const prxFile = (folder: string, wanted: string): string | null => findArchive(folder, "data", "pre", wanted);

export type Result = Record<string, unknown> & { zone: string; level: string };

export function compare(zone: string, oursDir: string, thugpro: string): Result {
    const mine = levelName(zone);
    const key = THUGPRO_NAMES.get(zone) ?? zone.toLowerCase();
    const out: Result = { zone, level: mine, thugpro_level: key, same_name: mine === key };
    const oursQb = path.join(oursDir, mine, `${mine}.qb`);
    if (!fs.existsSync(oursQb)) {
        out.error = `not converted (${oursQb})`;
        return out;
    }
    const [ours, names] = nodeArray(fs.readFileSync(oursQb), oursQb);
    const scripts = prxFile(thugpro, `${key}_scripts.prx`);
    if (!scripts) {
        out.error = `THUGPRO has no ${key}_scripts.prx`;
        return out;
    }
    const data = prx.find(scripts, `levels\\${key}\\${key}.qb`);
    if (data === null) throw new TypeError(`${scripts}: no levels\\${key}\\${key}.qb`); // (Python: QbFile(None))
    const [theirs, theirNames] = nodeArray(data, `${key}.qb`);
    for (const [k, v] of theirNames) names.set(k, v);
    // positions by name
    const byName = new Map<number, readonly number[]>();
    for (const n of theirs) {
        if (!(n instanceof Struct)) continue;
        const nm = nameOf(n);
        const p = position(n);
        if (nm !== null && p !== null && !byName.has(nm)) byName.set(nm, p);
    }
    let shared = 0;
    let same = 0;
    let worst: [number, string | null] = [0.0, null];
    for (const n of ours) {
        if (!(n instanceof Struct)) continue;
        const p = position(n);
        const nm = nameOf(n);
        if (p === null || nm === null || !byName.has(nm)) continue;
        shared += 1;
        const d = maxDiff(p, byName.get(nm)!);
        if (d <= TOLERANCE) same += 1;
        else if (d > worst[0]) worst = [d, names.get(nm) ?? hex8(nm)];
    }
    out.nodes_ours = ours.length;
    out.nodes_thugpro = theirs.length;
    out.shared = shared;
    out.same_place = same;
    out.worst = [new Float(roundTo(worst[0], 3)), worst[1]];
    out.crowns = sameSequence(sequence(ours, isCrown), sequence(theirs, isCrown))[0];
    out.mp_restarts = sameSequence(sequence(ours, isMpRestart), sequence(theirs, isMpRestart))[0];
    // TP-4: every network spawn (Multiplayer / Horse / CTF / Team), its place and its types, in order
    const spawnKey = (array: readonly QbValue[]): string[] =>
        array
            .filter(
                (n): n is Struct =>
                    n instanceof Struct && isName(n.get("Class"), "Restart") && isNet(typeNames(n, names)),
            )
            .map((n) => {
                const p = position(n) ?? [0, 0, 0];
                return `${p.map((x) => Math.round(x)).join(",")} ${(typeNames(n, names) ?? [])
                    .map((t) => t.toLowerCase())
                    .sort()
                    .join(" ")}`;
            });
    const [sa, sb] = [spawnKey(ours), spawnKey(theirs)];
    const near = (x: string, y: string): boolean => {
        const [px, tx] = x.split(" ", 2) as [string, string];
        const [py, ty] = y.split(" ", 2) as [string, string];
        const a = px.split(",").map(Number);
        const b = py.split(",").map(Number);
        return tx === ty && a.every((v, k) => Math.abs(v - b[k]!) <= 1);
    };
    out.net_spawns =
        sa.length !== sb.length
            ? `count ${sa.length} vs ${sb.length}`
            : sa.every((x, i) => near(x, sb[i]!))
              ? "same"
              : `${sa.filter((x, i) => !near(x, sb[i]!)).length} of ${sa.length} differ`;
    const ourNames = new Set(ours.filter((n): n is Struct => n instanceof Struct).map(nameOf));
    const theirNameSet = new Set(theirs.filter((n): n is Struct => n instanceof Struct).map(nameOf));
    // TP-40: the nodes THUGPRO makes from its node flags (CreatedFromVariable naming a true global of its level qb -
    // its thugpro_dynamic.q adds CreatedAtStart) against ours made at the start (thaw_levels.zoneNodeFlags)
    const flagTable = new Map<number, QbValue>(
        new qb.QbFile(data, `${key}.qb`, true).globals.map(([k, v]) => [k.value, v]),
    );
    const ourByName = new Map<number, Struct>();
    for (const n of ours) {
        const nm = n instanceof Struct ? nameOf(n) : null;
        if (nm !== null) ourByName.set(nm, n as Struct);
    }
    let flagged = 0;
    const flagDiffs: string[] = [];
    for (const n of theirs) {
        const flag = n instanceof Struct ? n.get("CreatedFromVariable") : undefined;
        const nm = n instanceof Struct ? nameOf(n) : null;
        const mine = nm === null ? undefined : ourByName.get(nm);
        if (!(n instanceof Struct) || !(flag instanceof Name) || mine === undefined) continue;
        // (not in a network game on either side: no matter online - e.g. the shop peds our port makes from
        // NODEFLAG_PERMANENT_PEDS itself, thaw_scripts.wantedPed)
        if (n.hasFlag("AbsentInNetGames") && mine.hasFlag("AbsentInNetGames")) continue;
        flagged += 1;
        const value = flagTable.get(flag.value);
        const made = n.hasFlag("CreatedAtStart") || (typeof value === "number" && value !== 0);
        if (mine.hasFlag("CreatedAtStart") !== made) flagDiffs.push(names.get(nm!) ?? hex8(nm!));
    }
    out.node_flags = flagDiffs.length
        ? `${flagDiffs.length} of ${flagged} differ (${flagDiffs.slice(0, 8).join(" ")}${flagDiffs.length > 8 ? " ..." : ""})`
        : `same (${flagged})`;
    out.ctf_ours = CTF_NAMES.filter((c) => ourNames.has(qb.checksum(c))).length;
    out.ctf_thugpro = CTF_NAMES.filter((c) => theirNameSet.has(qb.checksum(c))).length;
    // collision
    const ourCol = path.join(oursDir, mine, `${mine}.col.xbx`);
    if (fs.existsSync(ourCol)) {
        const [faces, missing] = colCheck.check(thug2Col.readCol(fs.readFileSync(ourCol), ourCol));
        out.col_ours = [faces, missing];
    }
    const theirCol = prxFile(thugpro, `${key}col.prx`);
    if (theirCol) {
        for (const [name, cdata] of colCheck.colFiles(theirCol)) {
            const [faces, missing] = colCheck.check(thug2Col.readCol(cdata, name));
            out.col_thugpro = [faces, missing];
        }
    }
    return out;
}

// --- TP-4: extracting THUGPRO's hand-edited network spawns into the compatibility profile --------------------------

const EDIT_NOTES = {
    _source:
        "THUGPRO's installed data\\pre\\<level>_scripts.prx / scn.prx / col.prx against THAW's own zone archives, " +
        "extracted by `node thaw_levels/thugpro_compare.ts --extract-thugpro` (thugpro_extract.ts; " +
        "positions: THAW's frame); applied by thugpro_edits.ts",
};

export const PROFILE_FILE = compat.profileFile("thaw_levels"); // (thug2-thugpro-compat's thugpro/)
// A restart's network types (THUG2's: what a network game spawns at - nodes.NET_RESTART_TYPES).
const NET_TYPES = new Set(["multiplayer", "horse", "ctf", "ctf_1", "ctf_2", "team"]);
const MOVED = 0.1; // units: a place further than this from THAW's (in the same frame) is THUGPRO's hand move

function typeNames(node: Struct, names: ReadonlyMap<number, string>): string[] | null {
    // The restart's types as names, or null when THAW's value isn't a list (Santa Cruz's "Player 1" strings).
    const t = node.get("restart_types");
    if (t === undefined) return [];
    if (!Array.isArray(t)) return null;
    return t.filter((x): x is Name => x instanceof Name).map((x) => names.get(x.value) ?? hex8(x.value));
}
const isNet = (types: readonly string[] | null): boolean => (types ?? []).some((t) => NET_TYPES.has(t.toLowerCase()));
const sameTypes = (a: readonly string[], b: readonly string[]): boolean =>
    a.map((x) => x.toLowerCase()).join(" ") === b.map((x) => x.toLowerCase()).join(" ");
const vec = (v: QbValue | undefined): number[] => (v instanceof Vector ? [...v.values] : [0.0, 0.0, 0.0]);

export interface SpawnExtract {
    edits: SpawnEdit[];
    notApplied: Record<string, unknown>[];
    order: string[]; // every network spawn in THUGPRO's order, by our names (the added: TRG_Net_Spawn01...)
    notes: string[];
}

// THUGPRO's network spawns of a THAW area against THAW's own restarts (same name: our names, the game-mode prefix
// taken off as thaw_levels.multiplayerNames does): moved (place / angles, back in THAW's frame), types changed, added,
// or no longer a spawn. A THAW restart whose restart_types isn't a list (Santa Cruz's 10 with the string "Player 1",
// which THUGPRO turned into [Player1 Multiplayer Horse]) takes THUGPRO's list too - applied since the user approved it
// (2026-10-20); `notApplied` stays for any such case the user hasn't decided on (none today).
export function extractSpawns(
    zone: string,
    thugpro: string,
    thawFolder: string,
    names: Map<number, string>,
): SpawnExtract {
    const key = THUGPRO_NAMES.get(zone) ?? zone.toLowerCase();
    const scripts = prxFile(thugpro, `${key}_scripts.prx`);
    const data = scripts === null ? null : prx.find(scripts, `levels\\${key}\\${key}.qb`);
    if (data === null) exitWith(`THUGPRO has no levels\\${key}\\${key}.qb`);
    const [theirs, theirNames] = nodeArray(data, `${key}.qb`);
    for (const [k, v] of theirNames) if (!names.has(k)) names.set(k, v);
    const pak = zonePak(thawFolder, zone);
    if (pak === null) exitWith(`no THAW ${zone}_net.pak.wpc in ${thawFolder}`);
    const own = zoneArray(zoneFiles(pak), zone, names);
    const shift = thugproFrame(zone, own, names); // (THUGPRO's frame: the profile's - setCompat("thugpro"))
    multiplayerNames(own, zone, names);
    const strip = (text: string): string => {
        const prefix = `${zone.toLowerCase()}_`;
        return text.toLowerCase().startsWith(prefix) &&
            MULTIPLAYER_NAME.test(text.slice(prefix.length)) &&
            !keepsPrefix(zone, text.slice(prefix.length))
            ? text.slice(prefix.length)
            : text;
    };
    const isRestart = (n: Struct): boolean => isName(n.get("Class"), "Restart");
    const ownBy = new Map<number, Struct>();
    for (const n of own) {
        const nm = n instanceof Struct ? nameOf(n) : null;
        if (n instanceof Struct && nm !== null && isRestart(n) && !ownBy.has(nm)) ownBy.set(nm, n);
    }
    const out: SpawnExtract = { edits: [], notApplied: [], notes: [], order: [] };
    let added = 0;
    const round = (v: readonly number[]): number[] => v.map((x) => roundTo(x, 4));
    const seen = new Set<number>();
    for (const t of theirs) {
        if (!(t instanceof Struct) || !isRestart(t)) continue;
        const tn = nameOf(t);
        if (tn === null) continue;
        const ours = checksum(strip(names.get(tn) ?? hex8(tn)));
        const o = ownBy.get(ours);
        const theirTypes = typeNames(t, names) ?? [];
        const p = position(t);
        if (o === undefined) {
            if (!isNet(theirTypes) || p === null) continue;
            const script = t.get("TriggerScript");
            out.edits.push({
                pos: round([0, 1, 2].map((k) => p[k]! - shift[k]!)),
                angles: round(vec(t.get("Angles"))),
                type:
                    t.get("Type") instanceof Name ? (names.get((t.get("Type") as Name).value) ?? "Generic") : "Generic",
                restart_types: theirTypes,
                ...(script instanceof Name && /dropin/i.test(names.get(script.value) ?? "") ? { dropin: true } : {}),
            });
            out.notes.push(`added: ${names.get(tn)}`);
            added += 1;
            out.order.push(`TRG_Net_Spawn${String(added).padStart(2, "0")}`);
            continue;
        }
        seen.add(ours);
        const ownTypes = typeNames(o, names);
        if (!isNet(ownTypes) && !isNet(theirTypes)) continue;
        const malformed = ownTypes === null; // (THAW's restart_types not a list: Santa Cruz's "Player 1")
        if (isNet(theirTypes)) out.order.push(names.get(ours) ?? hex8(ours));
        const edit: SpawnEdit = { node: names.get(ours) ?? hex8(ours) };
        const op = position(o);
        if (
            p !== null &&
            op !== null &&
            maxDiff(
                [0, 1, 2].map((k) => op[k]! + shift[k]!),
                p,
            ) > MOVED
        ) {
            edit.pos = round([0, 1, 2].map((k) => p[k]! - shift[k]!));
        }
        if (maxDiff(vec(o.get("Angles")), vec(t.get("Angles"))) > 0.001) edit.angles = round(vec(t.get("Angles")));
        if (malformed || !sameTypes(ownTypes ?? [], theirTypes)) edit.restart_types = theirTypes;
        if (Object.keys(edit).length > 1) {
            out.edits.push(edit);
            out.notes.push(
                `changed: ${edit.node}${edit.pos ? " (moved)" : ""}${edit.angles ? " (turned)" : ""}` +
                    `${edit.restart_types ? ` (types ${malformed ? JSON.stringify(String(o.get("restart_types"))) : `[${(ownTypes ?? []).join(" ")}]`} -> [${theirTypes.join(" ")}])` : ""}`,
            );
        }
    }
    // THAW's spawns THUGPRO has no restart of the name for (removed or renamed): no longer spawns there
    for (const [nm, o] of ownBy) {
        if (seen.has(nm) || !isNet(typeNames(o, names))) continue;
        const theirsHas = theirs.some(
            (t) => t instanceof Struct && nameOf(t) !== null && checksum(strip(names.get(nameOf(t)!) ?? "")) === nm,
        );
        if (theirsHas) continue;
        out.edits.push({ node: names.get(nm) ?? hex8(nm), restart_types: [] });
        out.notes.push(`removed: ${names.get(nm)}`);
    }
    return out;
}

function extract(thugpro: string, thawFolder: string, thug2: string): number {
    const profile = JSON.parse(fs.readFileSync(PROFILE_FILE, "utf-8")) as Record<string, unknown>;
    const names = thaw.loadNames(thawFolder);
    // TP-5...TP-9: THUGPRO's other hand edits (thugpro_extract.ts), with what awaits the user's decision
    const sources: Sources = {
        thugpro,
        thawFolder,
        names,
        thug2: new scriptPort.Thug2(thug2),
        assets: new pedsCars.Thug2Assets(thug2),
        thawScripts: thawScriptNames(thawFolder, names),
    };
    const sections = {
        node_edits: { _register: "TP-5", ...EDIT_NOTES } as Record<string, unknown>,
        node_flags: { _register: "TP-6", ...EDIT_NOTES } as Record<string, unknown>,
        removed: { _register: "TP-7", ...EDIT_NOTES } as Record<string, unknown>,
        added: { _register: "TP-8", ...EDIT_NOTES } as Record<string, unknown>,
        collision: { _register: "TP-9", ...EDIT_NOTES } as Record<string, unknown>,
        notes: {
            _note:
                "What the extraction saw and didn't apply (values our port makes its own way, clusters THAW's scripts " +
                "name, pieces from THAW's full archive) - information only. Written by --extract-thugpro.",
        } as Record<string, unknown>,
        // TPN-THAW-1...TPN-THAW-5: THUGPRO's own content, by reference (thugpro_new.ts) - the user's decision 2026-10-20
        thugpro_new: {
            _register: "TPN-THAW-1...TPN-THAW-5",
            _note:
                "New in THUGPRO (in no source game): its meshes and collision, reshaped meshes, content nodes, scripts " +
                "and host-option defaults - by reference only: each entry names THUGPRO's item and a CRC-32 of it; the " +
                "converter reads the bytes from the THUGPRO install (--thugpro) and skips (with a warning) what is " +
                "missing or differs. Entries in the differences files' shared form (compat.Entry: id, op add / set / " +
                "remove, target {zone, kind, name}, why); left_out: what wasn't taken, and why. --no-thugpro-new " +
                "leaves the whole section out.",
            _source:
                "THUGPRO's installed data\\pre\\<level>_scripts.prx / scn.prx / col.prx and thugpro_qb.prx, " +
                "against THAW's own zone archives; written by `node thaw_levels/thugpro_compare.ts " +
                "--extract-thugpro` (thugpro_extract.ts)",
        } as Record<string, unknown>,
    };
    const needs = new Map<string, Set<string>>();
    const newEntries: unknown[] = [];
    const newLeftOut: Record<string, unknown> = {};
    for (const [zone] of LEVELS) {
        const z = extractZone(zone, sources);
        const put = (section: Record<string, unknown>, value: Record<string, unknown>): void => {
            const kept = Object.fromEntries(
                Object.entries(value).filter(([, v]) =>
                    Array.isArray(v) ? v.length : Object.keys(v as object).length,
                ),
            );
            if (Object.keys(kept).length) section[zone] = kept;
        };
        put(sections.node_edits, z.node_edits);
        put(sections.node_flags, z.node_flags);
        put(sections.removed, z.removed);
        put(sections.added, z.added);
        put(sections.collision, z.collision);
        if (z.notes.length) sections.notes[zone] = z.notes;
        const n = z.thugpro_new;
        newEntries.push(...toEntries(zone, n));
        if (n.left_out.length) newLeftOut[zone] = n.left_out;
        for (const [command, scripts] of Object.entries(n.needs ?? {})) {
            // (one key per command whatever the case its name texts have)
            const key = [...needs.keys()].find((k) => k.toLowerCase() === command.toLowerCase()) ?? command;
            for (const s of scripts) needs.set(key, (needs.get(key) ?? new Set()).add(`${zone}: ${s}`));
        }
        print(
            `${zone}: ${Object.entries(z.counts)
                .map(([k, c]) => `${k} ${c}`)
                .join(", ")}; thugpro_new ${n.entries.length} (left out ${n.left_out.length})`,
        );
    }
    sections.thugpro_new.entries = newEntries;
    sections.thugpro_new.left_out = newLeftOut;
    sections.thugpro_new._needs_cpp = Object.fromEntries(
        [...needs].sort().map(([command, scripts]) => [command, [...scripts].sort()]),
    );
    delete profile.awaiting;
    Object.assign(profile, sections);
    const section: Record<string, unknown> = {
        _register: "TP-4",
        _source:
            "THUGPRO's installed data\\pre\\<level>_scripts.prx node arrays against THAW's own (<zone>_net.pak.wpc), " +
            "extracted by `node thaw_levels/thugpro_compare.ts --extract-thugpro` (pos: THAW's frame)",
    };
    const pending: Record<string, unknown> = {
        _note:
            "Not applied (the user's decision): THUGPRO spawn edits the user hasn't approved - none today (Santa " +
            "Cruz's 10 restarts with THAW's malformed restart_types were approved 2026-10-20 and are in spawns). " +
            "Listed by --extract-thugpro.",
    };
    for (const [zone] of LEVELS) {
        const r = extractSpawns(zone, thugpro, thawFolder, names);
        section[zone] = { edits: r.edits, order: r.order };
        if (r.notApplied.length) pending[zone] = r.notApplied;
        print(
            `${zone}: ${r.notes.join("; ") || "no spawn edits"}${r.notApplied.length ? `; ${r.notApplied.length} not applied` : ""}`,
        );
    }
    profile.spawns = section;
    profile.spawns_not_applied = pending;
    fs.writeFileSync(compat.profileFileToWrite("thaw_levels"), `${compactJson(profile)}\n`, "utf-8");
    print(`wrote ${PROFILE_FILE}`);
    return 0;
}

const USAGE =
    "usage: thugpro_compare.ts [-h] [--thug2 THUG2] [--thugpro THUGPRO] [--staging STAGING] [--json JSON] " +
    "[--extract-thugpro] [--thaw THAW] [levels ...]";

const OPTIONS = {
    thug2: { type: "string" },
    thugpro: { type: "string" },
    staging: { type: "string" }, // our converted levels (default <thug2>\thug2-decomp-thaw\levels)
    json: { type: "string" },
    // TP-4: (re)write the profile's spawns from THUGPRO's install against THAW's own node arrays
    "extract-thugpro": { type: "boolean" },
    thaw: { type: "string" },
} as const;

const pad = (text: string, width: number): string => text.padEnd(width);

export function main(argv: readonly string[] = process.argv.slice(2)): number {
    let parsed: ReturnType<typeof parseArgs<{ options: typeof OPTIONS; allowPositionals: true }>>;
    try {
        parsed = parseArgs({ args: [...argv], options: OPTIONS, allowPositionals: true, strict: true });
    } catch (e) {
        process.stderr.write(`${USAGE}\nthugpro_compare.ts: error: ${(e as Error).message}\n`);
        exitWith(2);
    }
    const v = parsed.values;
    const thug2 = resolveInstall(v.thug2 ?? "C:\\Games\\THUG2\\Game", "thug2");
    const thugpro = v.thugpro ?? DEFAULT_THUGPRO;
    if (v["extract-thugpro"]) return extract(thugpro, v.thaw ?? "C:\\Games\\THAW", thug2);
    const oursDir = v.staging || path.join(thug2, STAGING, "levels");
    let zones = LEVELS.map((l) => l[0]);
    if (parsed.positionals.length) {
        const wanted = new Set(parsed.positionals.map((x) => x.toLowerCase()));
        zones = zones.filter((z) => wanted.has(z.toLowerCase()) || wanted.has(z.toLowerCase().slice(2)));
    }
    const results: Result[] = [];
    let bad = 0;
    for (const zone of zones) {
        const r = compare(zone, oursDir, thugpro);
        results.push(r);
        if ("error" in r) {
            print(`${pad(zone, 6)} ${pad(r.level, 10)} ${String(r.error)}`);
            bad += 1;
            continue;
        }
        const worst = r.worst as [Float, string | null];
        const colOurs = (r.col_ours as number[] | undefined) ?? ["-", "-"];
        const colTheirs = (r.col_thugpro as number[] | undefined) ?? ["-", "-"];
        print(
            `${pad(zone, 6)} ${pad(r.level, 6)}${r.same_name ? "" : ` (THUGPRO: ${String(r.thugpro_level)})`} ` +
                `nodes ${r.nodes_ours}/${r.nodes_thugpro}, ${r.shared} shared, ${r.same_place} at the same place ` +
                `(worst ${formatFixed(worst[0].value, 3)} ${worst[1] || ""}); crowns ${r.crowns}; mp restarts ` +
                `${r.mp_restarts}; net spawns ${r.net_spawns}; node flags ${r.node_flags}; ctf nodes ${r.ctf_ours}/${r.ctf_thugpro}; collision unreachable ours ` +
                `${colOurs[1]}, THUGPRO ${colTheirs[1]}`,
        );
        const shared = r.shared as number;
        if (shared - (r.same_place as number) > Math.floor(shared / 100) || r.crowns !== "same") bad += 1;
    }
    if (v.json) writeText(v.json, jsonText(results, 1));
    return bad ? 1 : 0;
}

if (isMain(import.meta.url)) helpFromHeader(import.meta.url);
if (isMain(import.meta.url)) await runMain(() => main());
