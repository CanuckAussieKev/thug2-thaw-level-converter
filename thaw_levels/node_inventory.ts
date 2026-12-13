// NOT ORIGINAL - what THAW's levels place (round THAWALL): every node of the classes that make an object - peds, life
// nodes, cars, game objects, moving objects, particles - in each zone's net archive (what the converter reads) and its
// full archive (the story's), with what each names: its model (a static .mdl, a skinned .skin of THAW's data\models,
// or none / missing), its profile, and how it is made (CreatedAtStart, CreatedFromVariable, neither: by a script).
// The audit behind the port-decision rows about THAW's people, cars and objects (D-55 / D-56 / D-57 / D-58): run it
// before and after a change to see the class counts.
//
//     node thaw_levels/node_inventory.ts [--thaw C:\Games\THAW] [--json <file>] [Z_CH ...]

import * as fs from "node:fs";
import { parseArgs } from "node:util";
import * as nodes from "thug2-level-converter-core/level_port/nodes.ts";
import { Name, type QbValue, Struct } from "thug2-level-converter-core/level_port/qb.ts";
import { isMain, print, runMain } from "thug2-level-converter-core/lib/cli.ts";
import { findPath, resolveInstall } from "thug2-level-converter-core/lib/install.ts";
import * as thaw from "../thaw/thaw.ts";
import { LEVELS, zoneArray, zoneFiles, zonePak } from "./thaw_levels.ts";

// The classes counted (lower case, as nodes.classOf gives them).
export const CLASSES = ["pedestrian", "lifenode", "vehicle", "gameobject", "levelobject", "particleobject"] as const;

// How a node is made: at the start, from a node flag (THAW's scripts set it), or only by a script's Create.
export type Made = "start" | "flag" | "script";
// What its model is in THAW's data\models.
export type ModelKind = "mdl" | "skin" | "none" | "missing";

export interface Row {
    zone: string;
    archive: "net" | "full";
    cls: string;
    made: Made;
    model: ModelKind;
    profile: boolean; // a ped profile (THAW builds the ped from it: CAS parts)
    count: number;
}

// The model a node names as a file kind of THAW's data\models.
export function modelKind(thawFolder: string, model: QbValue | undefined): ModelKind {
    if (typeof model !== "string" || model === "" || model.toLowerCase() === "none") return "none";
    const parts = model.toLowerCase().split(/[\\/]/);
    const file = parts.at(-1)!;
    const stem = file.replace(/\.(mdl|skin)$/, "");
    const root = resolveInstall(thawFolder, "thaw");
    if (findPath(root, "data", "models", ...parts.slice(0, -1), `${stem}.mdl.wpc`) !== null) return "mdl";
    if (findPath(root, "data", "models", ...parts.slice(0, -1), `${stem}.skin.wpc`) !== null) return "skin";
    return "missing";
}

export function madeOf(node: Struct): Made {
    if (node.hasFlag("CreatedAtStart")) return "start";
    if (node.get("CreatedFromVariable") instanceof Name) return "flag";
    return "script";
}

export function inventory(thawFolder: string, zones: readonly string[]): Row[] {
    const names = thaw.loadNames(thawFolder);
    const rows = new Map<string, Row>();
    const cache = new Map<string, ModelKind>();
    for (const zone of zones) {
        const archives: ["net" | "full", string | null][] = [
            ["net", zonePak(thawFolder, zone)],
            [
                "full",
                findPath(resolveInstall(thawFolder, "thaw"), "data", "worlds", "worldzones", zone, `${zone}.pak.wpc`),
            ],
        ];
        for (const [archive, file] of archives) {
            if (file === null) continue;
            const array = zoneArray(zoneFiles(file), zone, names);
            for (const node of array) {
                if (!(node instanceof Struct)) continue;
                const cls = nodes.classOf(node, names);
                if (!(CLASSES as readonly string[]).includes(cls)) continue;
                const raw = node.get("model");
                const key = typeof raw === "string" ? raw.toLowerCase() : "";
                let model = cache.get(key);
                if (model === undefined) {
                    model = modelKind(thawFolder, raw);
                    cache.set(key, model);
                }
                const row: Row = {
                    zone,
                    archive,
                    cls,
                    made: madeOf(node),
                    model,
                    profile: node.get("profile") instanceof Name || node.get("ProfileName") instanceof Name,
                    count: 1,
                };
                const id = `${zone}|${archive}|${cls}|${row.made}|${model}|${row.profile}`;
                const old = rows.get(id);
                if (old === undefined) rows.set(id, row);
                else old.count += 1;
            }
        }
    }
    return [...rows.values()];
}

// Totals over the zones: archive / class / made / model / profile -> count.
export function totals(rows: readonly Row[]): Map<string, number> {
    const out = new Map<string, number>();
    for (const r of rows) {
        const id = `${r.archive} ${r.cls} made=${r.made} model=${r.model}${r.profile ? " +profile" : ""}`;
        out.set(id, (out.get(id) ?? 0) + r.count);
    }
    return new Map([...out].sort((a, b) => (a[0] < b[0] ? -1 : 1)));
}

export function main(argv: readonly string[] = process.argv.slice(2)): number {
    const { values, positionals } = parseArgs({
        args: [...argv],
        options: { thaw: { type: "string" }, json: { type: "string" } },
        allowPositionals: true,
    });
    const zones = positionals.length ? positionals : LEVELS.map((l) => l[0]);
    const rows = inventory(values.thaw ?? "C:\\Games\\THAW", zones);
    for (const [id, n] of totals(rows)) print(`${String(n).padStart(6)}  ${id}`);
    if (values.json) fs.writeFileSync(values.json, `${JSON.stringify(rows, null, 1)}\n`);
    return 0;
}

if (isMain(import.meta.url)) await runMain(() => main());
