// NOT ORIGINAL - THAW's own people and animals in the THAW level port (round THAW2): every ped a THAW level places
// (Pedestrian and LifeNode nodes: profile / ProfileName) is made from THAW's own profile - its CAS parts' models, its
// skeleton and its animations - as the THPS3 / THPS4 / THUG1 ports bring their games' people.
//
// - Profiles: a THAW ped is a profile (scripts\profile_ped.qb and scripts\mission_peds.qb, and each zone's <zone>_peds.qb): `creation_params` (a
//   global naming the skeleton, the animation set and, for the women, the reference their animations are found under:
//   ped_m_creation_params = {skeletonName=thps7_human AnimName=animload_thps7_human}, ped_f_creation_params =
//   {skeletonName=ped_female ReferenceChecksum=thps7_human ...}, Anl_Pigeon_creation_params...), one structure per part
//   list ({desc_id=...}: the part of that list - scripts\cas_ped_m.qb / cas_ped_f.qb, or the zone's own lists), or
//   `random_parts` (a list of groups of lists: one part of each group, picked at random by THAW's engine), and scale /
//   body_shape (scripts\game\scaling.qb, by THAW's bone names) / Extra_Anims (an animation set more).
// - In THUG2 a ped is a profile of parts of its CAS part lists (ped_m_head ... ped_body: cas_parts.qb
//   ped_editable_list), so each THAW profile becomes one of ours (THAW_<profile>) whose parts (THAW_<desc>, no_random -
//   THUG2's own random peds never pick them) go in those lists through the overlay (thug2-level-converter-core/
//   level_port/ped_models.ts): a part in the list of its role (head / torso / legs / accessories / body, by the THAW
//   list's name; LIST_ROLES), else the next free one - THUG2 builds the ped from every list the profile names, whatever
//   its role. A random_parts profile is VARIANTS profiles per zone (THAW_<profile>_<zone>_<n>), the node's by its
//   name; each picks one part of each group.
// - Models: a part's mesh (models\...\<name>.skin.wpc / .tex.wpc) is THAW's skin format (thaw_skin.ts convertSkin, on
//   its skeleton's bones) -> models\THAW_Peds\<THAW's path>.skin.xbx / .tex.xbx, an empty .col, the 12-byte .cas.
// - Skeletons: THAW's own, by name (a pak's .ske keyed by the name's checksum: thps7_human in worlds\Global, ped_female
//   and anl_pigeon in the mission paks, anl_wolf in Downtown's...) -> skeletons\THAW_<name>.ske.xbx, loaded by the rig's
//   animation script under THAW_<name>.
// - Animations: THAW's set of the creation params (scripts\allanims.qb in dbgq.pak: animload_thps7_human runs
//   animload_THPS7_human_0 ... _8 - every LoadAnim row, its descChecksum and its SetReferenceChecksum) - each file found
//   in THAW's anim paks by its key (thaw_skin.ts animKey) and written as THUG2's (thaw_ska.ts) to anims\THAW\<THAW's
//   folder>\<name>.ska.xbx, loaded under THAW_<reference>. THAW's women play the men's set on their own skeleton (the
//   same 52 bones in the same order: their creation params' ReferenceChecksum) - so do ours. THUG2's ped AI drives the
//   people: every animation it names (core ped_ai.ts pedAiAnims; its skating peds' too where a level has one) is loaded
//   from THAW's of that name, else from THAW's of the same role (ROLES), else the idle - an animation a set hasn't
//   crashes the game (0x00482BA0).
// Nothing of THAW is stored: everything is read from the user's install each time.

import * as fs from "node:fs";
import * as path from "node:path";
import { FormatError } from "thug2-level-converter-core/level_port/binio.ts";
import { pedAiAnims, Thug2Globals } from "thug2-level-converter-core/level_port/ped_ai.ts";
import * as pedModels from "thug2-level-converter-core/level_port/ped_models.ts";
import type { Rig } from "thug2-level-converter-core/level_port/ped_rigs.ts";
import * as qb from "thug2-level-converter-core/level_port/qb.ts";
import { checksum, Name, type QbValue, Struct } from "thug2-level-converter-core/level_port/qb.ts";
import * as tex from "thug2-level-converter-core/level_port/tex.ts";
import * as thug2Col from "thug2-level-converter-core/level_port/thug2_col.ts";
import * as thug2Scene from "thug2-level-converter-core/level_port/thug2_scene.ts";
import { findPath, resolveInstall } from "thug2-level-converter-core/lib/install.ts";
import * as thaw from "./thaw.ts";
import * as ska from "./thaw_ska.ts";
import { animKey, convertSkin, type LoadRow, loadRows, readThawSkeleton, TRAILER, writeSkeleton } from "./thaw_skin.ts";

export const MODELS = "THAW_Peds"; // models\THAW_Peds\...
export const ANIMS = "THAW"; // anims\THAW\...
export const PREFIX = "THAW_";
export const VARIANTS = 6; // profiles made per random_parts profile and zone

const hex8 = (n: number): string => (n >>> 0).toString(16).padStart(8, "0");
const CAS = Buffer.from([2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]); // (the 12-byte .cas.xbx of a model without CAS data)

// THUG2's part lists a ped can be built from (cas_parts.qb ped_editable_list, without `board`), and which a THAW list
// goes in by the role its name says (the first word found; a body / animal body: ped_body).
const THUG2_LISTS = [
    "ped_m_head",
    "ped_m_torso",
    "ped_m_legs",
    "ped_m_accessories",
    "ped_body",
    "ped_f_head",
    "ped_f_torso",
    "ped_f_legs",
    "ped_f_accessories",
] as const;
export const LIST_ROLES: readonly (readonly [RegExp, string, string])[] = [
    [/head/i, "ped_m_head", "ped_f_head"],
    [/torso/i, "ped_m_torso", "ped_f_torso"],
    [/legs/i, "ped_m_legs", "ped_f_legs"],
    [/acc|hair|board/i, "ped_m_accessories", "ped_f_accessories"],
    [/body/i, "ped_body", "ped_body"],
];

// An animation THUG2's ped AI may play that THAW's set hasn't: one of THAW's of the same role (the first pattern that
// matches the name; a name starting Ped_F_ takes the woman's). THAW's anims\Ped_M, Ped_F_Walks, Ped_F_Idles,
// Ped_M_FallDown files (animload_THPS7_human_0 ... _8).
export const ROLES: readonly (readonly [RegExp, string, string])[] = [
    [/falldown|knockdown|fall/i, "Ped_M_FalldownA", "Ped_M_FalldownA"],
    [/layidle|lyingidle/i, "Ped_M_LayIdleA", "Ped_M_LayIdleA"],
    [/getup/i, "Ped_M_GetUpA", "Ped_M_GetUpA"],
    [/jump/i, "Ped_M_JumpBack", "Ped_M_JumpBack"],
    [/push|punch|slap|attack/i, "Ped_M_Push", "Ped_M_Push"],
    [/wave|cheer|clap|thumb/i, "Ped_M_Wave", "Ped_M_Wave"],
    [/disgust|angry|fist|pissed/i, "Ped_M_Disgust", "Ped_M_Disgust"],
    [/talk/i, "Ped_M_Talk2_Idle", "Ped_M_Talk2_Idle"],
    [/run/i, "Ped_M_Run1", "Ped_M_Run1"],
    [/walk/i, "Ped_M_Walk2", "Ped_F_Walk"],
];
export const IDLE = ["Ped_M_Idle1", "Ped_F_Idle04"] as const;

// Our name for a THAW name (a valid NeverScript name).
export function ours(text: string): string {
    return PREFIX + text.replace(/[^A-Za-z0-9_]/g, "_");
}

export interface Part {
    list: string; // THAW's part list (as written)
    desc: number;
    mesh: string; // as THAW's entry has it ("models/ped_male/Ped_Bums/Ped_Bum_Torso01.skin")
    random: boolean; // (not no_random)
}

// THAW's creation params as our rig: the skeleton, the animation set and the reference (THAW's ReferenceChecksum, else
// the skeleton's name) - each with our prefix.
export interface ThawRig extends Rig {
    readonly reference: string;
    readonly thawSkeleton: string;
    readonly thawSet: string; // THAW's AnimName
    readonly thawReference: string;
    readonly pedAi: boolean; // (on THAW's human skeletons: THUG2's ped AI; the others - animals, bikes - NoPedLogic)
    readonly female: boolean;
}

export interface OwnPed {
    profile: string;
    rig: ThawRig;
    extra: string | null; // our Extra_Anims set (animload_THAW_<set>), or none
    skater: boolean; // (a part of THAW's ped_board list: a skateboard)
}

export interface ThawPedsOptions {
    thug2: string; // THUG2's game folder (its qb_scripts.prx: the ped AI's animations)
    thug2Anims: ReadonlySet<number>; // every animation THUG2 loads (script_port.Thug2.anims)
}

interface AnimFile {
    pak: string;
    entry: number;
}

// The skeletons THAW's people stand on (its human ones: THAW's peds' ped AI is THUG2's).
const HUMAN_SKELETONS = new Set(["thps7_human", "ped_female"].map(checksum));

export class ThawPeds {
    readonly root: string; // THAW's game folder
    readonly names: Map<number, string>;
    private readonly profiles = new Map<number, Struct>(); // profile_ped.qb's (and the zones', added by addZone)
    private readonly globals = new Map<number, QbValue>(); // profile_ped.qb's other globals (creation params...)
    private readonly shapes = new Map<number, QbValue>(); // scaling.qb's globals
    private readonly lists = new Map<number, Part[]>(); // THAW list (checksum) -> its parts
    private readonly sets = new Map<number, LoadRow[]>(); // animload script -> its rows (the scripts it runs too)
    private files: Map<number, AnimFile> | null = null; // anim key -> its pak file
    private skeletonFiles: Map<number, AnimFile> | null = null; // skeleton name checksum -> its .ske
    private readonly pakCache = new Map<string, [thaw.PakEntry, Buffer][]>();
    readonly pedAi: Set<number>;
    readonly skaterAi: Set<number>;
    // what the levels converted so far use
    readonly outProfiles = new Map<string, string>(); // our profile / global -> NeverScript global
    readonly outParts = new Map<string, Map<string, string>>(); // THUG2 list -> our desc name -> NeverScript entry
    private readonly models = new Map<string, string | null>(); // THAW mesh (lower) -> our mesh, null when unusable
    private readonly pending = new Map<string, { skin: Buffer; tex: Buffer }>();
    readonly skeletons = new Map<string, Buffer>(); // our skeleton name -> its .ske.xbx
    readonly animFiles = new Map<string, LoadRow>(); // our file (lower, "anims\\THAW\\...\\x.ska") -> THAW's row
    readonly failures = new Map<string, string>(); // what isn't converted -> why
    private readonly resolved = new Map<string, OwnPed | null>();
    private readonly rigs = new Map<number, ThawRig | null>(); // creation params -> our rig

    constructor(thawDir: string, options: ThawPedsOptions, names?: Map<number, string>) {
        this.root = resolveInstall(thawDir, "thaw");
        this.names = names ?? thaw.loadNames(this.root);
        const qbPak = findPath(this.root, "data", "pak", "qb.pak.wpc");
        if (qbPak === null) throw new FormatError("THAW: data\\pak\\qb.pak.wpc not found");
        for (const [e, d] of thaw.pakFiles(qbPak)) {
            const file = (e.path ?? "").toLowerCase().replaceAll(".wpc", "");
            // (scripts\mission_peds.qb: the mission peds' profiles - M_Ped_SkateClub, M_Pro_Trujillo... - that
            // Hollywood's and the other zones' nodes name; round BATCH12)
            if (file === "scripts\\profile_ped.qb" || file === "scripts\\mission_peds.qb")
                this.addGlobals(new thaw.QbItems(d, file, this.names).globals);
            else if (file === "scripts\\cas_ped_m.qb" || file === "scripts\\cas_ped_f.qb")
                this.addGlobals(new thaw.QbItems(d, file, this.names).globals);
            else if (file === "scripts\\game\\scaling.qb")
                for (const [k, v] of new thaw.QbItems(d, file, this.names).globals) this.shapes.set(k.value, v);
        }
        const dbgq = findPath(this.root, "data", "pak", "dbgq.pak.wpc");
        if (dbgq === null) throw new FormatError("THAW: data\\pak\\dbgq.pak.wpc not found");
        for (const [e, d] of thaw.pakFiles(dbgq)) {
            if (e.extension !== ".qb" || !/allanims/i.test(e.path ?? "")) continue;
            const items = new thaw.QbItems(d, "allanims.qb", this.names);
            this.readSets(items.scriptData);
        }
        if (!this.sets.size) throw new FormatError("THAW: no animload scripts in dbgq.pak's allanims.qb");
        const qbScripts = path.join(resolveInstall(options.thug2, "thug2"), "Data", "pre", "qb_scripts.prx");
        const ai = pedAiAnims(new Thug2Globals(qbScripts), options.thug2Anims);
        this.pedAi = ai.walker;
        this.skaterAi = ai.skater;
    }

    text(value: number): string {
        return this.names.get(value) ?? `#${hex8(value)}`;
    }

    private name(text: string): Name {
        const value = checksum(text);
        if (!this.names.has(value)) this.names.set(value, text);
        return new Name(value);
    }

    // Profiles (structures with creation_params), part lists (arrays of {desc_id mesh}) and the rest of a qb's globals.
    private addGlobals(globals: readonly [Name, QbValue][]): void {
        for (const [k, v] of globals) {
            if (v instanceof Struct && v.get("creation_params") !== undefined) this.profiles.set(k.value, v);
            else if (Array.isArray(v) && v.some((e) => e instanceof Struct && e.get("desc_id") !== undefined)) {
                const parts: Part[] = [];
                for (const e of v) {
                    if (!(e instanceof Struct)) continue;
                    const desc = e.get("desc_id");
                    const mesh = e.get("mesh");
                    if (!(desc instanceof Name) || typeof mesh !== "string") continue;
                    parts.push({ list: this.text(k.value), desc: desc.value, mesh, random: !e.hasFlag("no_random") });
                }
                this.lists.set(k.value, parts);
            } else this.globals.set(k.value, v);
        }
    }

    // A zone's own profiles and part lists (its <zone>_peds.qb - every .qb of the zone's archive is read).
    addZone(files: ReadonlyMap<string, Buffer>): void {
        for (const [file, data] of files) {
            if (!file.endsWith(".qb")) continue;
            this.addGlobals(new thaw.QbItems(data, file, this.names).globals);
        }
    }

    // The animload scripts' rows, a script that runs others (animload_thps7_human: animload_THPS7_human_0 <...> ...)
    // with theirs.
    private readSets(scripts: ReadonlyMap<number, Buffer>): void {
        const own = new Map<number, LoadRow[]>();
        const calls = new Map<number, number[]>();
        for (const [k, body] of scripts) {
            const name = this.text(k);
            if (!/^animload_/i.test(name)) continue;
            own.set(k, loadRows(body, name, this.names));
            const called: number[] = [];
            for (const [, t, p] of thaw.tokens(body)) {
                if (t !== 0x16) continue;
                const v = p.readUInt32LE(0);
                if (v !== k && scripts.has(v) && /^animload_/i.test(this.text(v))) called.push(v);
            }
            calls.set(k, called);
        }
        const all = (k: number, seen: Set<number>): LoadRow[] => {
            if (seen.has(k)) return [];
            seen.add(k);
            return [...(own.get(k) ?? []), ...(calls.get(k) ?? []).flatMap((c) => all(c, seen))];
        };
        for (const k of own.keys()) this.sets.set(k, all(k, new Set()));
    }

    // --- THAW's paks: animations and skeletons by key ---------------------------------------------------------------

    // Every pak of THAW's data folder (not data\mod: a mod's, not THAW's) - data\pak's first, then the worlds', then
    // the rest; the first file of a key wins.
    private index(): void {
        if (this.files !== null) return;
        this.files = new Map();
        this.skeletonFiles = new Map();
        const data = findPath(this.root, "data");
        if (data === null) throw new FormatError("THAW: no data folder");
        const paks: string[] = [];
        const walk = (dir: string): void => {
            for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
                const p = path.join(dir, f.name);
                if (f.isDirectory()) {
                    if (dir === data && f.name.toLowerCase() === "mod") continue;
                    walk(p);
                } else if (f.name.toLowerCase().endsWith(".pak.wpc")) paks.push(p);
            }
        };
        walk(data);
        const rank = (p: string): number => {
            const rel = path.relative(data, p).toLowerCase();
            return rel.startsWith("pak") ? 0 : rel.startsWith("worlds") ? 1 : 2;
        };
        paks.sort((a, b) => rank(a) - rank(b) || (a.toLowerCase() < b.toLowerCase() ? -1 : 1));
        for (const p of paks) {
            let entries: thaw.PakEntry[];
            try {
                [entries] = thaw.pakEntries(p);
            } catch (e) {
                if (e instanceof FormatError) continue;
                throw e;
            }
            entries.forEach((e, i) => {
                if (e.extension === ".ska" && !this.files!.has(e.pak)) this.files!.set(e.pak, { pak: p, entry: i });
                if (e.extension === ".ske" && !this.skeletonFiles!.has(e.pak))
                    this.skeletonFiles!.set(e.pak, { pak: p, entry: i });
            });
        }
    }

    private read(file: AnimFile): Buffer {
        let files = this.pakCache.get(file.pak);
        if (files === undefined) {
            if (this.pakCache.size > 8) this.pakCache.clear();
            files = thaw.pakFiles(file.pak);
            this.pakCache.set(file.pak, files);
        }
        return files[file.entry]![1];
    }

    // THAW's file of an animation row, or null.
    animData(row: LoadRow): Buffer | null {
        this.index();
        const f = this.files!.get(animKey(row));
        return f === undefined ? null : this.read(f);
    }

    private skeleton(name: string): Buffer | null {
        this.index();
        const f = this.skeletonFiles!.get(checksum(name));
        return f === undefined ? null : this.read(f);
    }

    // --- rigs -------------------------------------------------------------------------------------------------------

    // The rig of THAW's creation params (a global's name): its skeleton converted (null when THAW hasn't it or its
    // animation set; the reason in failures).
    rigOf(params: number): ThawRig | null {
        if (this.rigs.has(params)) return this.rigs.get(params)!;
        let rig: ThawRig | null = null;
        const value = this.globals.get(params);
        const what = `creation params ${this.text(params)}`;
        if (value instanceof Struct) {
            const skeleton = value.get("skeletonName");
            const set = value.get("AnimName");
            const reference = value.get("ReferenceChecksum");
            if (!(skeleton instanceof Name) || !(set instanceof Name)) this.failures.set(what, "no skeleton / set");
            else if (!this.sets.has(set.value)) this.failures.set(what, `no animation set ${this.text(set.value)}`);
            else {
                const thawSkeleton = this.text(skeleton.value);
                const ske = this.skeleton(thawSkeleton);
                if (ske === null) this.failures.set(what, `THAW's skeleton ${thawSkeleton} not found`);
                else {
                    const ourSkeleton = ours(thawSkeleton);
                    this.skeletons.set(ourSkeleton, writeSkeleton(readThawSkeleton(ske, thawSkeleton)));
                    const thawReference = reference instanceof Name ? this.text(reference.value) : thawSkeleton;
                    const female = skeleton.value === checksum("ped_female");
                    rig = {
                        type: female ? "Ped_F_From_Profile" : "Ped_From_Profile",
                        skeleton: ourSkeleton,
                        anims: `animload_${ourSkeleton}`,
                        reference: ours(thawReference),
                        thawSkeleton,
                        thawSet: this.text(set.value),
                        thawReference,
                        pedAi: HUMAN_SKELETONS.has(skeleton.value),
                        female,
                    };
                }
            }
        } else this.failures.set(what, "not a structure of profile_ped.qb");
        this.rigs.set(params, rig);
        return rig;
    }

    // --- models -----------------------------------------------------------------------------------------------------

    // THAW's mesh ("models/ped_male/x/y.skin") converted for a skeleton of `bones` bones: our mesh name, or null (the
    // reason in failures).
    model(mesh: string, bones: number): string | null {
        const rel = mesh
            .replaceAll("\\", "/")
            .replace(/^models\//i, "")
            .replace(/\.skin$/i, "");
        const key = rel.toLowerCase();
        if (this.models.has(key)) return this.models.get(key)!;
        let out: string | null = null;
        const parts = rel.split("/").filter((p) => p);
        const file = (ext: string): string | null =>
            findPath(this.root, "data", "models", ...parts.slice(0, -1), `${parts.at(-1)}${ext}`);
        const skinFile = file(".skin.wpc");
        const texFile = file(".tex.wpc");
        if (skinFile === null || texFile === null) this.failures.set(mesh, "its files aren't in THAW's models folder");
        else {
            try {
                const data = fs.readFileSync(skinFile);
                if (data.readUInt32LE(0) !== data.length - 0x30) throw new FormatError(`${mesh}: the trailer's offset`);
                const geom = thaw.readGeom(data.subarray(0, data.length - TRAILER), mesh);
                const scene = convertSkin(geom, bones, mesh);
                const skin = thug2Scene.writeScene(scene);
                thug2Scene.readScene(skin, mesh);
                const textures = thaw.readTex(fs.readFileSync(texFile), texFile);
                tex.checkLoadable(textures, mesh);
                const have = new Set(textures.textures.map((t) => t.checksum));
                for (const m of scene.materials)
                    for (const p of m.passes)
                        if (p.texture && !have.has(p.texture))
                            throw new FormatError(`${mesh}: texture ${hex8(p.texture)} missing`);
                out = `models/${MODELS}/${rel}.skin`;
                this.pending.set(out, { skin, tex: tex.writeTex(textures) });
            } catch (e) {
                if (!(e instanceof Error)) throw e;
                this.failures.set(mesh, e.message);
            }
        }
        this.models.set(key, out);
        return out;
    }

    // --- profiles ---------------------------------------------------------------------------------------------------

    // Whether a name is one of THAW's profiles (or a global array of them) - THUGPRO's nodes name THUG2's.
    isProfile(value: number): boolean {
        return this.profiles.has(value) || Array.isArray(this.globals.get(value));
    }

    // A node's profile (by checksum) as our person, or null when THAW hasn't it or it doesn't convert (the reason in
    // failures). `nodeName` picks a random_parts profile's variant; `zone` names it.
    resolve(profileValue: number, nodeName: string, zone: string): OwnPed | null {
        // (a global array of profiles - THAW's life nodes' Z_CH_skate_peds = [{Z_CH_ped_Skater_03_Roaming} ...] -: one
        // of them, picked by the node's name as THAW's engine picks one at random)
        const choices = this.globals.get(profileValue);
        if (Array.isArray(choices)) {
            const named = choices.flatMap((c): number[] =>
                c instanceof Name
                    ? [c.value]
                    : c instanceof Struct
                      ? c.entries.flatMap(([k, v]) => (k === null && v instanceof Name ? [v.value] : []))
                      : [],
            );
            if (named.length) profileValue = named[checksum(`${nodeName}/profile`) % named.length]!;
        }
        const profile = this.profiles.get(profileValue);
        const profileText = this.text(profileValue);
        if (profile === undefined) {
            this.failures.set(`profile ${profileText}`, "not a profile of THAW's");
            return null;
        }
        const random = profile.get("random_parts") !== undefined;
        const variant = random ? (checksum(nodeName) % VARIANTS) + 1 : 0;
        const name = `${ours(profileText)}${variant ? `_${zone.toLowerCase()}_${variant}` : ""}`;
        if (!this.resolved.has(name)) this.resolved.set(name, this.make(profileText, profile, name));
        return this.resolved.get(name)!;
    }

    private addPart(list: string, desc: string, mesh: string): void {
        if (!this.outParts.has(list)) this.outParts.set(list, new Map());
        this.outParts.get(list)!.set(desc, `{\n    desc_id=${desc}\n    mesh="${mesh}"\n    no_random\n}`);
    }

    // A random part of a group of lists, as THAW's engine picks one (the lists' parts that aren't no_random, else all).
    private pick(group: readonly QbValue[], seed: string): Part | null {
        const all = group.flatMap((l) => (l instanceof Name ? (this.lists.get(l.value) ?? []) : []));
        const random = all.filter((p) => p.random);
        const from = random.length ? random : all;
        return from.length ? from[checksum(seed) % from.length]! : null;
    }

    private make(profileText: string, profile: Struct, name: string): OwnPed | null {
        const params = profile.get("creation_params");
        if (!(params instanceof Name)) {
            this.failures.set(`profile ${profileText}`, "creation_params isn't a name");
            return null;
        }
        const rig = this.rigOf(params.value);
        if (rig === null) return null;
        const bones = readThawSkeleton(this.skeleton(rig.thawSkeleton)!, rig.thawSkeleton).length;
        const rest: string[] = [];
        const parts: Part[] = [];
        let extra: string | null = null;
        for (const [k, v] of profile.entries) {
            if (k === null) continue;
            const key = this.text(k.value).toLowerCase();
            if (key === "scale") rest.push(`    scale=${qb.toNs(v, this.names, 1)}`);
            else if (key === "body_shape") {
                // (THAW's scaling.qb global, by THAW's bone names - our skeleton's: brought as THAW_<name>)
                const shape = v instanceof Name ? this.shapes.get(v.value) : undefined;
                if (shape instanceof Struct) {
                    const global = ours(this.text((v as Name).value));
                    this.outProfiles.set(global, `${global} = ${qb.toNs(shape, this.names)}`);
                    rest.push(`    body_shape=${global}`);
                } else this.failures.set(`${profileText}: body_shape`, "not a structure of scaling.qb");
            } else if (key === "extra_anims") {
                if (v instanceof Name && this.sets.has(v.value))
                    extra = `animload_${ours(this.text(v.value).replace(/^animload_/i, ""))}`;
                else this.failures.set(`${profileText}: Extra_Anims`, "not an animation set of THAW's");
            } else if (key === "random_parts" && Array.isArray(v)) {
                for (const [i, group] of v.entries()) {
                    const part = Array.isArray(group) ? this.pick(group, `${name}/${i}`) : null;
                    if (part === null) {
                        this.failures.set(`${profileText}: random_parts ${i}`, "no parts");
                        return null;
                    }
                    parts.push(part);
                }
            } else if (v instanceof Struct && v.get("desc_id") instanceof Name) {
                const desc = (v.get("desc_id") as Name).value;
                const part = (this.lists.get(k.value) ?? []).find((p) => p.desc === desc) ?? null;
                if (part === null) {
                    this.failures.set(`${profileText}: ${this.text(k.value)} ${this.text(desc)}`, "no such part");
                    return null;
                }
                parts.push(part);
            }
            // (creation_params: the rig; pedlogic_params - THAW's ped AI's states - and the rest are THAW's ped AI's,
            // whose place THUG2's ped AI takes)
        }
        if (!parts.length) {
            this.failures.set(`profile ${profileText}`, "no parts");
            return null;
        }
        const free = new Set<string>(THUG2_LISTS);
        const lines: string[] = [];
        for (const part of parts) {
            const role = LIST_ROLES.find(([re]) => re.test(part.list));
            let list = role === undefined ? undefined : role[rig.female ? 2 : 1];
            if (list === undefined || !free.has(list)) list = [...free][0];
            if (list === undefined) {
                this.failures.set(`profile ${profileText}`, `more than ${THUG2_LISTS.length} parts`);
                return null;
            }
            free.delete(list);
            const mesh = this.model(part.mesh, bones);
            if (mesh === null) return null;
            const desc = ours(this.text(part.desc));
            this.addPart(list, desc, mesh);
            lines.push(`    ${list}={desc_id=${desc}}`);
        }
        this.outProfiles.set(name, `${name} = {\n${[...lines, ...rest].join("\n")}\n}`);
        const skater = parts.some((p) => /board/i.test(p.list));
        // (an Extra_Anims naming the rig's own set - THAW's animals: Anl_Pigeon's is its AnimName - is that set, loaded
        // once with its skeleton; a second script of the same name would replace it without the LoadSkeleton)
        if (extra === rig.anims) extra = null;
        return { profile: name, rig, extra, skater };
    }

    // --- animations -------------------------------------------------------------------------------------------------

    private ourFile(row: LoadRow): string {
        // "anims\\Ped_M\\x.ska" -> "anims\\THAW\\Ped_M\\x.ska"
        const rel = row.path.replaceAll("/", "\\").replace(/^anims\\/i, "");
        const file = `anims\\${ANIMS}\\${rel}`;
        this.animFiles.set(file.toLowerCase(), row);
        return file;
    }

    // The rows of a THAW set whose files THAW has (the first of a descChecksum); `reference`: only those loaded under
    // it (THAW finds an object's animation by its name and the object's reference - a row of another reference is
    // never one of the object's).
    private rowsOf(set: string, reference: string | null = null): LoadRow[] {
        const seen = new Set<string>();
        const out: LoadRow[] = [];
        for (const row of this.sets.get(checksum(set)) ?? []) {
            if (reference !== null && row.reference.toLowerCase() !== reference.toLowerCase()) continue;
            const d = row.desc.toLowerCase();
            if (seen.has(d)) continue;
            if (this.animData(row) === null) {
                this.failures.set(`${set}: ${row.path}`, "not in THAW's anim paks");
                continue;
            }
            seen.add(d);
            out.push(row);
        }
        return out;
    }

    private loads(reference: string, rows: Iterable<[string, LoadRow]>): string {
        const lines = [`    SetReferenceChecksum ${reference}`];
        for (const [desc, row] of rows) {
            lines.push(`    LoadAnim name="${this.ourFile(row).replaceAll("\\", "\\\\")}" descChecksum=${desc}`);
        }
        lines.push("    SetReferenceChecksum 0");
        return lines.join("\n");
    }

    // A rig's animation script: its skeleton loaded, THAW's set of its creation params, and - for THAW's people -
    // every animation THUG2's ped AI names (THAW's of that name, else one of the same role, else the idle; the
    // skating peds' too when `skaters`).
    // THAW's permanent sets (every file in data\pak\perm_anims: loaded for good at start-up - the bike's
    // animload_SI_BMX_P, the props'...) are its objects' too: a rig gets those of its reference.
    rigScript(rig: ThawRig, skaters = false): string {
        const rows = this.rowsOf(rig.thawSet, rig.thawReference);
        for (const set of this.permanentSets())
            for (const row of this.rowsOf(set, rig.thawReference))
                if (!rows.some((r) => r.desc.toLowerCase() === row.desc.toLowerCase())) rows.push(row);
        const wanted = new Map<string, LoadRow>(rows.map((r) => [r.desc, r]));
        if (rig.pedAi) {
            const byDesc = new Map(rows.map((r) => [checksum(r.desc), r]));
            for (const d of [...this.pedAi, ...(skaters ? this.skaterAi : [])]) {
                if (byDesc.has(d)) continue;
                const text = this.names.get(d) ?? `#${hex8(d)}`;
                const female = /^ped_f_/i.test(text);
                const role = ROLES.find(([re]) => re.test(text));
                const idle = byDesc.get(checksum(IDLE[female ? 1 : 0])) ?? byDesc.get(checksum(IDLE[0]));
                const row = (role === undefined ? undefined : byDesc.get(checksum(role[female ? 2 : 1]))) ?? idle;
                if (row === undefined) throw new FormatError(`THAW's ${IDLE[0]} not found in ${rig.thawSet}`);
                wanted.set(text, row);
            }
        }
        const skeleton = `    LoadSkeleton name="skeletons/${rig.skeleton}.ske" ${rig.skeleton}\n`;
        return `script ${rig.anims} {\n${skeleton}${this.loads(rig.reference, wanted)}\n}\n`;
    }

    // The animload scripts whose every file is in THAW's perm_anims pak.
    private permanentSets(): string[] {
        this.index();
        const out: string[] = [];
        for (const [k, rows] of this.sets) {
            if (!rows.length) continue;
            const inPerm = rows.every((r) => {
                const f = this.files!.get(animKey(r));
                return f !== undefined && path.basename(f.pak).toLowerCase() === "perm_anims.pak.wpc";
            });
            if (inPerm) out.push(this.text(k));
        }
        return out.sort();
    }

    // An Extra_Anims set under our name (animload_THAW_<set>) and the rig's reference.
    extraScript(extra: string, rig: ThawRig): string {
        const set = `animload_${extra.replace(/^animload_THAW_/, "")}`;
        const rows = this.rowsOf(set);
        const thawRefs = new Set(rows.map((r) => r.reference.toLowerCase()));
        const reference = thawRefs.size === 1 && !thawRefs.has("") ? ours(rows[0]!.reference) : rig.reference;
        return `script ${extra} {\n${this.loads(
            reference,
            rows.map((r) => [r.desc, r]),
        )}\n}\n`;
    }

    // --- output -----------------------------------------------------------------------------------------------------

    // The models, skeletons and animations used so far into the staging folder, and its peds.json. A report line.
    write(staging: string): string {
        let bytes = 0;
        const col = thug2Col.writeCol({ objects: [], pad: 0 });
        for (const [mesh, files] of this.pending) {
            const base = path.join(staging, ...mesh.replace(/\.skin$/i, "").split("/"));
            fs.mkdirSync(path.dirname(base), { recursive: true });
            for (const [ext, data] of [
                [".skin.xbx", files.skin],
                [".tex.xbx", files.tex],
                [".col.xbx", col],
                [".cas.xbx", CAS],
            ] as const) {
                fs.writeFileSync(`${base}${ext}`, data);
                bytes += data.length;
            }
        }
        for (const [name, data] of this.skeletons) {
            const target = path.join(staging, "skeletons", `${name}.ske.xbx`);
            fs.mkdirSync(path.dirname(target), { recursive: true });
            fs.writeFileSync(target, data);
        }
        const tables = { q: Buffer.alloc(0), t: Buffer.alloc(0) };
        const q = findPath(this.root, "data", "anims", "standardkeyQ.bin");
        const t = findPath(this.root, "data", "anims", "standardkeyT.bin");
        if (q !== null && t !== null) {
            tables.q = fs.readFileSync(q);
            tables.t = fs.readFileSync(t);
        }
        let anims = 0;
        const written = new Set<string>();
        for (const [file, row] of [...this.animFiles].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
            if (written.has(file)) continue;
            written.add(file);
            const data = this.animData(row);
            if (data === null) throw new FormatError(`THAW's ${row.path} not found`);
            const out = ska.writeSka(ska.readSka(data, "thaw", tables, row.path));
            const target = path.join(staging, ...`${this.ourFileName(row)}.xbx`.split(/[\\/]/));
            fs.mkdirSync(path.dirname(target), { recursive: true });
            fs.writeFileSync(target, out);
            bytes += out.length;
            anims += 1;
        }
        const cas: Record<string, string[]> = {};
        for (const [list, entries] of this.outParts) cas[list] = [...entries.values()];
        pedModels.writeAdditions(staging, { cas, profiles: [...this.outProfiles.values()] });
        return (
            `THAW's people: ${this.outProfiles.size} profiles / shapes, ${this.pending.size} models, ` +
            `${this.skeletons.size} skeletons, ${anims} animations (${(bytes / 1048576).toFixed(1)} MB); ` +
            `not converted: ${this.failures.size}`
        );
    }

    private ourFileName(row: LoadRow): string {
        const rel = row.path.replaceAll("/", "\\").replace(/^anims\\/i, "");
        return `anims\\${ANIMS}\\${rel}`;
    }
}

// What a level's people need loaded: the rigs (by animation script) and the Extra_Anims sets (our name -> the rig).
export interface LevelPeople {
    rigs: Map<string, ThawRig>;
    extras: Map<string, ThawRig>;
    skaters: boolean;
}
export const noPeople = (): LevelPeople => ({ rigs: new Map(), extras: new Map(), skaters: false });

export function need(out: LevelPeople, own: OwnPed, skater = false): void {
    out.rigs.set(own.rig.anims, own.rig);
    if (own.extra !== null) out.extras.set(own.extra, own.rig);
    if (skater) out.skaters = true;
}

// The level's animation scripts of its THAW people (NeverScript).
export function animScripts(peds: ThawPeds, people: LevelPeople): string {
    const parts: string[] = [];
    for (const rig of [...people.rigs.values()].sort((a, b) => (a.anims < b.anims ? -1 : 1)))
        parts.push(peds.rigScript(rig, people.skaters));
    for (const [extra, rig] of [...people.extras].sort(([a], [b]) => (a < b ? -1 : 1)))
        parts.push(peds.extraScript(extra, rig));
    return parts.join("");
}
