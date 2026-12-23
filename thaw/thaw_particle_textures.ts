// NOT ORIGINAL - THAW's own particle textures for its levels' particle systems (round OWNPARTICLES, the user's
// decision D-153).
//
// THAW's particle systems find their texture by name in the particle texture dictionary: a particle structure's Texture
// (scripts\fx\particle_data.qb / fast_particle_data.qb - CreateFlexibleParticleSystem params_Script=<it>; the skater's,
// scripts\game\skater\skater_particlesys.qb), a ParticleObject node's Texture (the zones' particle boxes). LoadParticleTexture
// "<path>" fills it from the picture of the path's name in the loaded archives (a .pimg entry, keyed by the name's
// checksum: worlds\global\global.pak.wpc has one of 71 of THAW's 76 loads, every bits\ one among them - data\images
// has no bits folder -, larger than the loose data\images\particles\<name>.img.wpc copies of 43 of them), else the
// loose file: THAW's start-up (worlds\global\global_scripts.qb load_bits runs
// particle_data.qb's load_permanent_particle_textures and fast_particle_data.qb's load_permanent_fast_particle_textures;
// load_permanent_particles, load_permanent_shatter_textures) and a zone's LoadAllParticleTextures (Levels.qb load_level
// runs it when the zone has one: z_dt, z_sv2...).
//
// THUG2 has pictures of many of those names (THAW kept THUG2's apm_* art), its own, and had none of others (THAW's
// apm_smokepuff_rot_01, apm_flame_rot01: THUG2's BA_APM_smokePuff01 / apm_flame_01 stood in). By core's rule
// (level_port/particle_textures.ts, D-153) each is THAW's own texture under thaw_<name>: written beside the level
// (levels\<level>\thaw_<name>.img.xbx - THAW's .img.wpc, DXT or 32-bit, as THUG2's 32-bit picture), loaded by the level's
// LoadAllParticleTextures - the start-up's lists and the zone's own, as THAW had them loaded there - and every THAW
// reference renamed (`renames`: the level's translator, which renames the brought globals' names too; a particle box's
// Texture - thaw_scripts.ts PortedNodes). The textures are the ones THAW loads AND names as a texture (core
// ownParticleTextureNames): a shatter picture named only by texture_swap is not a particle system's.
// (round ENGINEPARTICLES, D-155) And the ones THUG2's engine draws by name, of THAW's loads - the weather's snow and splash
// (THAW.exe 0x0052716D / 0x00527187; core ENGINE_PARTICLE_TEXTURES) - written and loaded as thaw_<name> but not renamed:
// the engine draws them in a THAW level as THAW's own (the level structure's source_game).

import * as fs from "node:fs";
import * as path from "node:path";
import * as dxt from "thug2-level-converter-core/level_port/dxt.ts";
import {
    loadName,
    ownParticleTexture,
    ownParticleTextureFiles,
    ownParticleTextureNames,
    ownParticleTextureRenames,
    type ParticleSource,
    particlePicture,
    particleTextureLoads,
} from "thug2-level-converter-core/level_port/particle_textures.ts";
import { checksum } from "thug2-level-converter-core/level_port/qb.ts";
import { findCaseless, resolveInstall } from "thug2-level-converter-core/lib/install.ts";
import * as thaw from "./thaw.ts";
import { ThawSource } from "./thaw_scripts.ts";

// The source game's id core's rule names its textures by.
export const GAME = "thaw";

// What a level's PortedNodes and translator take (thaw_scripts.ts): the game, its own textures by checksum (their
// names as loaded), the translators' renames.
export interface OwnParticles {
    readonly game: string;
    readonly textures: ReadonlyMap<number, string>;
    readonly renames: Readonly<Record<string, string>>;
}

// The paths the sources' scripts load particle textures from (core particleTextureLoads).
export function loads(sources: Iterable<ParticleSource>): string[] {
    return particleTextureLoads([...sources].flatMap((s) => [...s.scripts.values()]));
}

// The .qb files of a pak as script sources (none for a pak that isn't one); its pictures (.pimg, by their name's
// checksum - the entry's `pak` word) into `pictures`.
function pakSources(pak: string, names: Map<number, string>, pictures: Map<number, Buffer>): ThawSource[] {
    let files: [thaw.PakEntry, Buffer][];
    try {
        files = thaw.pakFiles(pak);
    } catch {
        return [];
    }
    const out: ThawSource[] = [];
    for (const [e, data] of files) {
        if (e.extension === ".pimg" && !pictures.has(e.pak)) pictures.set(e.pak, data);
        if (!/\.qb(\.wpc)?$/i.test(e.path ?? "")) continue;
        out.push(new ThawSource(new thaw.QbItems(data, e.path ?? "qb", names), (e.path ?? "").toLowerCase(), names));
    }
    return out;
}

// THAW's own particle textures, read once: the start-up's loads (data\pak\qb.pak.wpc, data\worlds\global\
// global.pak.wpc), and over those and every zone's archive (data\worlds\worldzones\*\*.pak.wpc) the textures it loads
// and names as a texture.
export class ThawParticles implements OwnParticles {
    readonly game = GAME;
    readonly data: string;
    readonly startupLoads: string[];
    readonly textures: ReadonlyMap<number, string>;
    readonly renames: Readonly<Record<string, string>>;
    // (round ENGINEPARTICLES) the textures written and loaded as THAW's own: `textures` and the engine's of THAW's loads
    readonly files: ReadonlyMap<number, string>;
    // the archives' pictures: the start-up's (global.pak), each zone's (by its folder's name, lower case)
    private readonly pictures = new Map<number, Buffer>();
    private readonly zonePictures = new Map<string, Map<number, Buffer>>();

    constructor(thawFolder: string, names: Map<number, string>) {
        this.data = findCaseless(resolveInstall(thawFolder, "thaw"), "data") ?? path.join(thawFolder, "data");
        const startup: ThawSource[] = [];
        for (const parts of [
            ["pak", "qb.pak.wpc"],
            ["worlds", "global", "global.pak.wpc"],
        ]) {
            const pak = findCaseless(this.data, ...parts);
            if (pak !== null) startup.push(...pakSources(pak, names, this.pictures));
        }
        const all = [...startup];
        const zones = findCaseless(this.data, "worlds", "worldzones");
        if (zones !== null)
            for (const zone of fs.readdirSync(zones).sort()) {
                const dir = path.join(zones, zone);
                if (!fs.statSync(dir).isDirectory()) continue;
                const pictures = new Map<number, Buffer>();
                this.zonePictures.set(zone.toLowerCase(), pictures);
                for (const f of fs.readdirSync(dir).sort())
                    if (/\.pak\.wpc$/i.test(f)) all.push(...pakSources(path.join(dir, f), names, pictures));
            }
        this.startupLoads = loads(startup);
        const own = ownParticleTextureNames(loads(all), all);
        this.textures = new Map(own.map((n) => [checksum(n), n]));
        this.renames = ownParticleTextureRenames(GAME, own);
        this.files = new Map(ownParticleTextureFiles(loads(all), own).map((n) => [checksum(n), n]));
    }

    // THAW's picture of a load in `zone`: the zone's archives', the start-up's, else data\images\<path>.img.wpc; null
    // for none.
    picture(load: string, zone: string): Buffer | null {
        const key = checksum(loadName(load));
        const packed = this.zonePictures.get(zone.toLowerCase())?.get(key) ?? this.pictures.get(key);
        if (packed !== undefined) return packed;
        const parts = load.split(/[\\/]/).filter((p) => p !== "");
        const file = findCaseless(this.data, "images", ...parts.slice(0, -1), `${parts.at(-1)!}.img.wpc`);
        return file === null ? null : fs.readFileSync(file);
    }

    // Writes the level's own particle textures beside it (levelDir\thaw_<name>.img.xbx): of `levelLoads` (the
    // start-up's and the zone's, in order) THAW's own (`files`); the names written, and the loads THAW hasn't the picture of.
    writeTextures(
        levelLoads: readonly string[],
        levelDir: string,
        zone: string,
    ): { written: string[]; missing: string[] } {
        const written: string[] = [];
        const missing: string[] = [];
        const seen = new Set<number>();
        for (const load of levelLoads) {
            const name = loadName(load);
            const own = this.files.get(checksum(name));
            if (own === undefined || seen.has(checksum(name))) continue;
            seen.add(checksum(name));
            const picture = this.picture(load, zone);
            if (picture === null) {
                missing.push(load);
                continue;
            }
            fs.mkdirSync(levelDir, { recursive: true });
            fs.writeFileSync(
                path.join(levelDir, `${ownParticleTexture(GAME, own)}.img.xbx`),
                nativePicture(picture, load),
            );
            written.push(own);
        }
        return { written, missing };
    }
}

// A THAW picture (.img.wpc: one texture of THAW's texture format - thaw.ts readTex) as THUG2's: its first level's texels
// (DXT decoded; a 32-bit level's are B G R A rows) as THUG2's 32-bit picture (core particlePicture).
export function nativePicture(img: Buffer, name = "img.wpc"): Buffer {
    const t = thaw.readTex(img, name).textures[0];
    if (t === undefined || t.levels[0] === undefined) throw new Error(`${name}: no texture`);
    const bgra = t.dxt ? dxt.decode(t.levels[0], t.width, t.height, t.dxt) : t.levels[0];
    return particlePicture(t.width, t.height, bgra);
}

// The level's load lines (NeverScript) for its own textures: each from the level's folder under its own name.
export function loadLines(level: string, written: readonly string[]): string[] {
    return written.map((t) => `    LoadParticleTexture "../levels/${level}/${ownParticleTexture(GAME, t)}" \n`);
}
