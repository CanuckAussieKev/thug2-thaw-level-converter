// NOT ORIGINAL - THAW's rigid-body sound types and their sounds, for the bouncy objects of a converted level (round
// THAWSFX).
//
// THAW's bouncy LevelObjects name a sound type (SoundType=metalchair, Laptop, BeerBottle...). Its engine reads the
// type's structure from the global RigidBodySounds (THAW's reference build 0x00465030 - THUG2's set_sounds, 0x0042EB10,
// the same code: CollideSound / BounceSound copied, CollideMuteDelay / GlobalCollideMuteDelay /
// BounceVelocityCallbackThreshold / BounceVelocityFullSpeed read) and plays CollideSound when the skater knocks it,
// BounceSound when it lands hard enough (src/engine/objects/rigidbody_support.cpp / rigidbody_physics.cpp). THAW's table
// is in data\pak\qb.pak.wpc scripts\game\rigidbodysounds.qb; most of its types (Laptop, TV, Can...) THUG2's table
// hasn't, and THUG2's set_sounds read a missing type through null. THUG2's engine now also reads the level's own table,
// LevelRigidBodySounds (src/engine/objects/rigidbody_component.h find_sound_type), which a converted level's .qb
// defines with the THAW types its objects use (levelTableNs).
//
// The sounds: THAW keeps a zone's in data\sounds\pak\<zone>_sfx.pak.wpc - each a 0x80-byte header (a WAVEFORMATEX:
// PCM, 16 bits, mono, its rate) and its samples - at the Offset / Size the zone archive's
// worlds\worldzones\<zone>\<zone>_sfx_dat_wpc.qb lists by the checksum of the sound's name (LOOPING for the loops). A
// sound comes from the level's own zone when it has it, else from the first other zone (by archive name) that does -
// THAW's Chicago chairs name Bouncy_MetalChairHit01 / 02, which only other zones' sound files hold (z_sz, Santa Cruz,
// is the first). Each is written as a THUG2 .snd (sounds\thaw\<source zone>\<name>.snd: writeSnd) and loaded by the
// level's LoadTerrain; a sound's checksum is its file name's (LoadSound drops the folders - src/engine/sound/sfx.cpp
// ingest_sound).
//
// THUG2 PC's .snd (4-bit IMA ADPCM in a RIFF WAVE, a "smpl" chunk for a loop) is written by the converter core's
// level_port/snd.ts, shared with the THPS3 / THPS4 converters and the content pipeline's BMX.

import * as fs from "node:fs";
import * as path from "node:path";
import * as qb from "thug2-level-converter-core/level_port/qb.ts";
import { Name, type QbValue, Struct } from "thug2-level-converter-core/level_port/qb.ts";
import { writeSnd } from "thug2-level-converter-core/level_port/snd.ts";
import { findCaseless, resolveInstall } from "thug2-level-converter-core/lib/install.ts";
import * as thaw from "./thaw.ts";

export const TABLE = "RigidBodySounds"; // THAW's (and THUG2's) global
export const LEVEL_TABLE = "LevelRigidBodySounds"; // the converted level's own (THUG2's engine reads it first)
export const TABLE_FILE = "scripts\\game\\rigidbodysounds.qb";
export const HEADER = 0x80;
export const SOUND_FOLDER = "thaw"; // under the overlay's sounds\ (then the source zone)
const SOUND_KEYS = ["CollideSound", "BounceSound"];
const GLOBAL = "global"; // THAW's global sounds (global_sfx.pak.wpc), as a zone
const GLOBAL_TABLE_FILE = "scripts\\game\\sounds\\global_sfx_dat_wpc.qb";

export interface SfxEntry {
    offset: number;
    size: number;
    looping: boolean;
}

const entryOf = (s: Struct, k: string): QbValue | undefined =>
    s.entries.find(([n]) => n?.value === qb.checksum(k))?.[1];

// A <zone>_sfx_dat_wpc.qb's addresses (its one array): sound name checksum -> where it is in the zone's sound file.
export function readAddresses(data: Uint8Array, name: string): Map<number, SfxEntry> {
    const out = new Map<number, SfxEntry>();
    const looping = qb.checksum("LOOPING");
    for (const [, list] of new thaw.QbItems(data, name, new Map()).globals) {
        if (!Array.isArray(list)) continue;
        for (const s of list) {
            if (!(s instanceof Struct)) continue;
            const c = entryOf(s, "Checksum");
            const offset = entryOf(s, "Offset");
            const size = entryOf(s, "Size");
            if (typeof c !== "number" || typeof offset !== "number" || typeof size !== "number") continue;
            const loop = s.entries.some(([n, v]) => n === null && v instanceof Name && v.value === looping);
            out.set(c >>> 0, { offset, size, looping: loop });
        }
    }
    return out;
}

// One sound's 16-bit samples and rate out of a sound file (PCM, mono, 16 bits - anything else refused).
export function readSound(pak: Buffer, entry: SfxEntry, name = "sound"): { rate: number; samples: Int16Array } {
    if (entry.offset + HEADER + entry.size > pak.length) throw new Error(`${name}: past the end of its sound file`);
    const format = pak.readUInt16LE(entry.offset);
    const channels = pak.readUInt16LE(entry.offset + 2);
    const rate = pak.readUInt32LE(entry.offset + 4);
    const bits = pak.readUInt16LE(entry.offset + 14);
    if (format !== 1 || channels !== 1 || bits !== 16)
        throw new Error(`${name}: format ${format}, ${channels} channels, ${bits} bits`);
    const count = entry.size >> 1;
    const samples = new Int16Array(count);
    for (let i = 0; i < count; i++) samples[i] = pak.readInt16LE(entry.offset + HEADER + 2 * i);
    return { rate, samples };
}

// The sound names (checksums) a sound type's structure plays: CollideSound's / BounceSound's unnamed name.
export function typeSounds(type: Struct): number[] {
    const out: number[] = [];
    for (const k of SOUND_KEYS) {
        const sound = type.get(k);
        if (!(sound instanceof Struct)) continue;
        const named = sound.entries.find(([n, v]) => n === null && v instanceof Name)?.[1];
        if (named instanceof Name && !out.includes(named.value)) out.push(named.value);
    }
    return out;
}

// The types' structures as the level's table: `LevelRigidBodySounds = {<type>={...} ...}` (NeverScript), types in the
// order given.
export function levelTableNs(types: readonly [number, Struct][], names: ReadonlyMap<number, string>): string {
    const table = new Struct(types.map(([t, s]): [Name, QbValue] => [new Name(t), s]));
    return `${LEVEL_TABLE} = ${qb.toNs(table, names)}\n`;
}

// A converted sound: where it goes under the overlay's sounds\ (LoadSound's path, \ separated, no extension) and its
// .snd bytes.
export interface ConvertedSound {
    name: number;
    path: string;
    data: Buffer;
}

// THAW's install read for its rigid-body sound types and their sounds.
export class ThawSounds {
    readonly thaw: string;
    readonly names: Map<number, string>;
    readonly types = new Map<number, Struct>(); // THAW's RigidBodySounds (the first of a type wins, as a lookup finds)
    private zones: { zone: string; addresses: Map<number, SfxEntry> }[] | null = null;
    private readonly paks = new Map<string, Buffer | null>();

    constructor(thawFolder: string, names: Map<number, string>) {
        this.thaw = resolveInstall(thawFolder, "thaw");
        this.names = names;
        const qbPak = findCaseless(this.thaw, "data", "pak", "qb.pak.wpc");
        if (qbPak === null) throw new Error(`${this.thaw}: data\\pak\\qb.pak.wpc not found`);
        for (const [e, d] of thaw.pakFiles(qbPak)) {
            if (!e.path || e.path.toLowerCase().replaceAll(".wpc", "") !== TABLE_FILE) continue;
            const table = new thaw.QbItems(d, e.path, names).get(TABLE);
            if (!(table instanceof Struct)) throw new Error(`THAW: ${TABLE} isn't a structure`);
            for (const [k, v] of table.entries) {
                if (k !== null && v instanceof Struct && !this.types.has(k.value)) this.types.set(k.value, v);
            }
            return;
        }
        throw new Error(`${qbPak}: no ${TABLE_FILE}`);
    }

    // Every zone's sound addresses (worlds\worldzones\<zone>\<zone>.pak.wpc's <zone>_sfx_dat_wpc.qb), by zone name in
    // lower case, sorted.
    private zoneAddresses(): { zone: string; addresses: Map<number, SfxEntry> }[] {
        if (this.zones !== null) return this.zones;
        const root = findCaseless(this.thaw, "data", "worlds", "worldzones");
        const zones: { zone: string; addresses: Map<number, SfxEntry> }[] = [];
        for (const folder of root === null ? [] : fs.readdirSync(root).sort()) {
            const zone = folder.toLowerCase();
            const file = findCaseless(root!, folder, `${zone}.pak.wpc`);
            if (file === null) continue;
            const want = `${zone}_sfx_dat_wpc.qb`;
            for (const [e, d] of thaw.pakFiles(file)) {
                if (
                    !e.path ||
                    path.win32.basename(e.path.replaceAll("/", "\\")).toLowerCase().replace(".wpc", "") !== want
                )
                    continue;
                zones.push({ zone, addresses: readAddresses(d, e.path) });
                break;
            }
        }
        zones.sort((a, b) => (a.zone < b.zone ? -1 : a.zone > b.zone ? 1 : 0));
        // (round BATCH12) THAW's global sounds - loaded for good, so a zone's script plays them anywhere: the cars'
        // CarLoop / Car_Tire_Rolling_Loop (THAW's Car_Generic01) - data\pak\qb.pak.wpc
        // scripts\game\sounds\global_sfx_dat_wpc.qb for data\sounds\pak\global_sfx.pak.wpc; looked in after the
        // level's own zone, before the other zones
        const qbPak = findCaseless(this.thaw, "data", "pak", "qb.pak.wpc");
        for (const [e, d] of qbPak === null ? [] : thaw.pakFiles(qbPak)) {
            if (!e.path || e.path.toLowerCase().replaceAll(".wpc", "") !== GLOBAL_TABLE_FILE) continue;
            zones.unshift({ zone: GLOBAL, addresses: readAddresses(d, e.path) });
            break;
        }
        this.zones = zones;
        return zones;
    }

    private soundPak(zone: string): Buffer | null {
        if (!this.paks.has(zone)) {
            const file = findCaseless(this.thaw, "data", "sounds", "pak", `${zone}_sfx.pak.wpc`);
            this.paks.set(zone, file === null ? null : fs.readFileSync(file));
        }
        return this.paks.get(zone)!;
    }

    // Where the sound `name` is: the level's zone `own` first, else the first zone (by name) whose addresses list it
    // and whose sound file is there; null when none has it.
    find(name: number, own: string): { zone: string; entry: SfxEntry; pak: Buffer } | null {
        const zones = this.zoneAddresses();
        const order = [
            ...zones.filter((z) => z.zone === own.toLowerCase()),
            ...zones.filter((z) => z.zone === GLOBAL),
            ...zones.filter((z) => z.zone !== own.toLowerCase() && z.zone !== GLOBAL),
        ];
        for (const z of order) {
            const entry = z.addresses.get(name >>> 0);
            if (entry === undefined) continue;
            const pak = this.soundPak(z.zone);
            if (pak !== null && entry.offset + HEADER + entry.size <= pak.length) return { zone: z.zone, entry, pak };
        }
        return null;
    }

    // The sound `name` converted (from the zone find() picks), or null when THAW has it nowhere.
    convert(name: number, own: string): ConvertedSound | null {
        // (the file's name is the sound's: LoadSound takes the name's checksum - a name THAW's debug names don't have
        // can't be written)
        const text = this.names.get(name);
        if (text === undefined || qb.checksum(text) !== name) return null;
        const found = this.find(name, own);
        if (found === null) return null;
        const { rate, samples } = readSound(found.pak, found.entry, text);
        return {
            name,
            path: `${SOUND_FOLDER}\\${found.zone}\\${text}`,
            data: writeSnd(samples, rate, found.entry.looping),
        };
    }
}

// What a level's objects need: the types they name (in the order first named) that THAW's table has, their sounds
// converted (the ones THAW has nowhere left out: the type then plays nothing for them, as THAW's own level did).
export interface LevelSounds {
    types: [number, Struct][];
    sounds: ConvertedSound[];
    missing: number[];
}

export function levelSounds(
    used: Iterable<number>,
    sfx: Pick<ThawSounds, "types" | "convert">,
    zone: string,
): LevelSounds {
    const types: [number, Struct][] = [];
    const sounds: ConvertedSound[] = [];
    const missing: number[] = [];
    const seen = new Set<number>();
    for (const t of used) {
        const type = sfx.types.get(t);
        if (type === undefined || types.some(([k]) => k === t)) continue;
        types.push([t, type]);
        for (const s of typeSounds(type)) {
            if (seen.has(s)) continue;
            seen.add(s);
            const converted = sfx.convert(s, zone);
            if (converted === null) missing.push(s);
            else sounds.push(converted);
        }
    }
    return { types, sounds, missing };
}

// (round BATCH12) The sounds a level's scripts play by name - Obj_PlaySound / PlaySound / SpawnSound / Obj_StopSound
// <name>, Obj_AdjustSound {<name> ...}, a parameter <x>SFX = <name> (THAW's Car_Generic01: CarLoopSFX = CarLoop) - in
// the level's script text (ours: NeverScript), in order first named. Names that are no sound (a sound script's) are
// left to the caller (ThawSounds.find); the compiled scripts' names: namesInScripts.
export function playedSounds(text: string): string[] {
    const out = new Set<string>();
    const re =
        /\b(?:Obj_PlaySound|PlaySound|SpawnSound|Obj_StopSound)\s+([A-Za-z_]\w*)|\bObj_AdjustSound\s*\{\s*([A-Za-z_]\w*)|\b\w*SFX\s*=\s*([A-Za-z_]\w*)/g;
    for (const m of text.matchAll(re)) out.add(m[1] ?? m[2] ?? m[3]!);
    return [...out];
}

// Every name (0x16) the compiled scripts use - the brought-along THAW scripts (THAW_Car_Generic01's
// Obj_PlaySound Car_Tire_Rolling_Loop): the candidates playedThawSounds keeps when THAW has a sound of the name.
export function namesInScripts(scripts: Iterable<Uint8Array>): number[] {
    const out = new Set<number>();
    for (const code of scripts) {
        try {
            for (const [, t, payload] of qb.tokens(code, true)) if (t === 0x16) out.add(payload.readUInt32LE(0) >>> 0);
        } catch {
            // (a script the reader can't walk: its names not looked at)
        }
    }
    return [...out];
}

// The sounds `played` names that THAW's sound files have and `have` doesn't, converted (THAW's own sound, not a THUG2
// one of the same name: the level's LoadTerrain loads it before any other LoadSound of the name - ingest_sound keeps
// the first of a checksum).
export function playedThawSounds(
    played: readonly string[],
    sfx: Pick<ThawSounds, "convert">,
    zone: string,
    have: ReadonlySet<number>,
): ConvertedSound[] {
    const out: ConvertedSound[] = [];
    for (const text of played) {
        const c = qb.checksum(text);
        if (have.has(c) || out.some((s) => s.name === c)) continue;
        const converted = sfx.convert(c, zone);
        if (converted !== null) out.push(converted);
    }
    return out;
}

// The LoadSound lines (for the level's LoadTerrain) of the converted sounds.
export const loadSoundsNs = (sounds: readonly ConvertedSound[], indent = "    "): string =>
    sounds.map((s) => `${indent}LoadSound "${s.path.replaceAll("\\", "\\\\")}" \n`).join("");

// --- streams (round THAWPROX2) ---------------------------------------------------------------------------------------
// THAW's streams (the sounds PlayStream / Obj_PlayStream play by name - Vans Park's gates, Gate_open / Gate_close) are
// in data\streams\bik\bik.wad, indexed by bik.dat in THUG2's own pcm.dat form (u32 count, then per stream u32 checksum
// of its name, u32 offset, u32 size; 3596 of them) and in THUG2's PC stream format, Bink audio ("BIKi"): each is taken
// as THAW has it into the converter's stream pack (core stream_pack.ts - <staging>\streams\thaw\, which make_menu_level
// installs and the engine adds to its streams), as the THPS4 converter takes THPS4's. A stream THUG2 has already stays
// THUG2's; one THAW's index hasn't is reported.
export const STREAM_FOLDER = "thaw";

export interface ThawStreams {
    streams: { checksum: number; data: Buffer }[];
    shared: number; // wanted, but THUG2's own
    missing: number[]; // wanted, in neither
}

export function readStreams(thawFolder: string, wanted: Iterable<number>, thug2Has: ReadonlySet<number>): ThawStreams {
    const out: ThawStreams = { streams: [], shared: 0, missing: [] };
    const root = resolveInstall(thawFolder, "thaw");
    const indexFile = findCaseless(root, "data", "streams", "bik", "bik.dat");
    const wadFile = findCaseless(root, "data", "streams", "bik", "bik.wad");
    const index = new Map<number, [number, number]>();
    if (indexFile !== null && wadFile !== null) {
        const data = fs.readFileSync(indexFile);
        const count = data.readUInt32LE(0);
        for (let k = 0; k < count && 16 + 12 * k <= data.length; k++)
            index.set(data.readUInt32LE(4 + 12 * k), [data.readUInt32LE(8 + 12 * k), data.readUInt32LE(12 + 12 * k)]);
    }
    const wad = wadFile !== null && index.size ? fs.openSync(wadFile, "r") : null;
    try {
        for (const c of [...new Set(wanted)].sort((a, b) => a - b)) {
            if (thug2Has.has(c)) {
                out.shared += 1;
                continue;
            }
            const at = index.get(c);
            if (at === undefined || wad === null) {
                out.missing.push(c);
                continue;
            }
            const data = Buffer.alloc(at[1]);
            fs.readSync(wad, data, 0, at[1], at[0]);
            out.streams.push({ checksum: c, data });
        }
    } finally {
        if (wad !== null) fs.closeSync(wad);
    }
    return out;
}
