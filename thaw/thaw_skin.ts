// NOT ORIGINAL - THAW's skinned models, skeletons and animation load lists in THUG2's forms (moved here from
// thug2-content-pipeline/thaw_bmx/convert.ts: the BMX's bike and rider, and THAW's people and animals - thaw_peds.ts).
//
// - A skin (models\...\<name>.skin.wpc, .tex.wpc): a memory image like the levels' .geom (thaw.ts readGeom reads it,
//   without its TRAILER), with a skinned vertex that is THUG2's own (position, packed weights, four bone numbers x 3,
//   packed normal, colour, uv - stride 40): written as a THUG2 skin (convertSkin).
// - A skeleton (a pak's .ske, keyed by the checksum of its name): THAW's .ske v1 - bone / parent / mirror checksums,
//   each bone's local translation and the INVERSE BIND MATRIX (rows of the rotation and minus the world position).
//   THUG2's .ske.xbx wants each bone's local rest quaternion: from the matrices, the world rotation is
//   conj(matrixQuat(rows)) and the local one conj(parent world) * world (checked on THAW's human against THUG2's
//   THPS6_Human: 48 of 48 bones equal to 1e-4, the translations to 4e-6).
// - Animations (thaw_ska.ts): THAW's anim paks key each file by its descChecksum plus its reference's (animKey); the
//   names come from THAW's animload scripts (scripts\allanims.qb in dbgq.pak: loadRows).

import { FormatError } from "thug2-level-converter-core/level_port/binio.ts";
import * as geometry from "thug2-level-converter-core/level_port/geometry.ts";
import { checksum } from "thug2-level-converter-core/level_port/qb.ts";
import * as thug2Scene from "thug2-level-converter-core/level_port/thug2_scene.ts";
import type { Quat, Vec } from "thug2-level-converter-core/level_port/thug2_skeleton.ts";
import * as skel from "thug2-level-converter-core/level_port/thug2_skeleton.ts";
import { toThug2Material } from "../thaw_levels/thaw_levels.ts";
import * as thaw from "./thaw.ts";

const hex8 = (n: number): string => (n >>> 0).toString(16).padStart(8, "0");

// The 0x90 bytes after the last mesh of every THAW .skin (all 589 of the game's skins that read: the same bytes): 0x60
// zero bytes, then a 0x30 block of 0x20 zeros and the four words 0x00FE1001, 0, 0, 0x10. The file's first word is the
// offset of that block (file size - 0x30). The loader (THAW 0x00508260's skin path) is the runtime's pointer-fixup
// footer of the memory image - empty here: the image has no pointers left to patch after the meshes. Nothing is read
// from it; THUG2's skin has no such trailer.
export const TRAILER = 0x90;

// --- THAW's skeleton ---------------------------------------------------------------------------------------------

export interface Bone {
    id: number; // the name's checksum
    parent: number; // its checksum, 0: none
    mirror: number; // its checksum, 0: none
    t: Vec; // local rest translation
    q: Quat; // local rest rotation (Hamilton)
}

// THAW .ske v1: u16 1, u16 0x30, u32 count, 8 bytes 0, six u32 offsets {names, parents, mirrors, mirror indices, 0s, junk}
// of `count` words each, u32 offset of the matrices at 0x28 and of the translations at 0x2C; translations: 4f (x y z 1)
// per bone; matrices: 4x4 floats per bone, the inverse bind pose.
export function readThawSkeleton(d: Buffer, name = "ske"): Bone[] {
    if (d.readUInt16LE(0) !== 1) throw new FormatError(`${name}: version ${d.readUInt16LE(0)}`);
    const count = d.readUInt32LE(4);
    const array = (k: number): number[] => {
        const o = d.readUInt32LE(0x10 + 4 * k);
        return [...Array(count)].map((_, i) => d.readUInt32LE(o + 4 * i));
    };
    const ids = array(0);
    const parents = array(1);
    const mirrors = array(2);
    const matrices = d.readUInt32LE(0x28);
    const translations = d.readUInt32LE(0x2c);
    const world = (b: number): Quat => {
        const o = matrices + 64 * b;
        const rows = [0, 1, 2, 4, 5, 6, 8, 9, 10].map((i) => d.readFloatLE(o + 4 * i));
        return skel.conj(skel.matrixQuat(rows));
    };
    return ids.map((id, i) => {
        const p = parents[i] === 0 ? -1 : ids.indexOf(parents[i]!);
        if (parents[i] !== 0 && p < 0) throw new FormatError(`${name}: bone ${i}'s parent isn't a bone`);
        if (p >= i) throw new FormatError(`${name}: bone ${i} before its parent`);
        const q = p < 0 ? world(i) : skel.qmul(skel.conj(world(p)), world(i));
        const t = [0, 1, 2].map((j) => d.readFloatLE(translations + 16 * i + 4 * j)) as Vec;
        return { id, parent: parents[i]!, mirror: mirrors[i]!, t, q };
    });
}

// THUG2's .ske.xbx from bones with checksums (thug2_skeleton.writeSkeleton takes names): u32 2, u32 0, u32 count, the ids, the
// parents', the mirrors', then per bone the conjugate of the rest quaternion and the translation (w 1).
export function writeSkeleton(bones: readonly Bone[]): Buffer {
    const b = Buffer.alloc(12 + 12 * bones.length + 32 * bones.length);
    b.writeUInt32LE(2, 0);
    b.writeUInt32LE(0, 4);
    b.writeUInt32LE(bones.length, 8);
    const n = bones.length;
    bones.forEach((bone, i) => {
        b.writeUInt32LE(bone.id, 12 + 4 * i);
        b.writeUInt32LE(bone.parent, 12 + 4 * n + 4 * i);
        b.writeUInt32LE(bone.mirror, 12 + 8 * n + 4 * i);
        const at = 12 + 12 * n + 32 * i;
        const q = skel.conj(bone.q);
        [...q, ...bone.t, 1].forEach((v, k) => {
            b.writeFloatLE(v, at + 4 * k);
        });
    });
    return b;
}

// --- the bike's skin ------------------------------------------------------------------------------------------------

export const SKIN_SECTOR_FLAGS = 0x80002097; // as THUG2's special items' skins (THAW's is 0x80400097)

// THAW's skin as a THUG2 scene. Its skinned vertex is THUG2's (thug2_scene.readSkinVertices); the strips, materials and
// boxes are carried over. `bones`: the skeleton's bone count (an index past it throws).
export function convertSkin(geom: thaw.Geom, bones: number, name = "skin"): thug2Scene.Scene {
    const materials = geom.materials.map(toThug2Material);
    const byChecksum = new Map(materials.map((m) => [m.checksum, m]));
    const sectors: thug2Scene.Sector[] = [];
    for (const s of geom.sectors) {
        if (s.flags & 0x800) throw new FormatError(`${name}: sector ${hex8(s.checksum)} has colour wibbles`);
        const meshes: thug2Scene.Mesh[] = [];
        const points: number[][] = [];
        for (const m of s.meshes) {
            if (m.strip.length < 3 || !m.vertexCount) continue;
            const material = byChecksum.get(m.material);
            if (material === undefined) throw new FormatError(`${name}: material ${hex8(m.material)} missing`);
            if (m.fvf !== 0 || m.stride < 40 || (m.stride - 32) % 8 || m.buffers !== 1)
                throw new FormatError(`${name}: a vertex of FVF ${m.fvf.toString(16)}, stride ${m.stride}`);
            const sets = (m.stride - 32) / 8;
            const vertices = thug2Scene.readSkinVertices({
                stride: m.stride,
                vertexCount: m.vertexCount,
                buffers: [[0, m.vertices]],
            } as thug2Scene.Mesh);
            for (const v of vertices) {
                for (const b of v.bones)
                    if (b >= bones) throw new FormatError(`${name}: bone ${b} past the skeleton's ${bones}`);
            }
            for (const i of m.strip)
                if (i >= m.vertexCount) throw new FormatError(`${name}: strip index ${i} past the vertices`);
            const positions = vertices.map((v) => v.position);
            points.push(...positions);
            const [lo, hi] = geometry.bounds(positions);
            meshes.push(
                thug2Scene.skinnedMesh({
                    sphere: m.sphere,
                    bbox: [...lo, ...hi],
                    flags: 0,
                    material: m.material,
                    vertices,
                    uvSets: sets,
                    strip: m.strip,
                    pixelShader: geometry.pixelShader(material),
                }),
            );
        }
        if (!meshes.length) continue;
        const [lo, hi, center, radius] = geometry.bounds(points);
        sectors.push({
            checksum: s.checksum,
            bone: -1,
            flags: SKIN_SECTOR_FLAGS,
            bbox: [...lo, ...hi],
            sphere: [center[0]!, center[1]!, center[2]!, radius],
            meshes,
        });
    }
    return {
        versions: [1, 1, 1],
        materials,
        sectors,
        hierarchyCount: 0,
        tail: Buffer.alloc(0),
    };
}

// --- the animation sets ----------------------------------------------------------------------------------------------

export interface LoadRow {
    script: string;
    reference: string; // the SetReferenceChecksum in force
    path: string; // THAW's "anims\\<folder>\\<name>.ska"
    desc: string; // descChecksum's name
}

// The LoadAnim lines of THAW's animload scripts (scripts\allanims.qb): {Name = "<path>" descChecksum = <name>} after
// SetReferenceChecksum <reference>.
export function loadRows(body: Buffer, script: string, names: ReadonlyMap<number, string>): LoadRow[] {
    const rows: LoadRow[] = [];
    const toks = [...thaw.tokens(body)];
    const kName = checksum("name");
    const kDesc = checksum("descchecksum");
    const kRef = checksum("setreferencechecksum");
    const nameOf = (v: number): string => names.get(v) ?? hex8(v);
    let reference = "";
    for (let i = 0; i < toks.length; i++) {
        const [, t, p] = toks[i]!;
        if (t !== 0x16) continue;
        const v = p.readUInt32LE(0);
        if (v === kRef && toks[i + 1]?.[1] === 0x16) {
            const r = toks[i + 1]![2].readUInt32LE(0);
            reference = r === 0 ? "" : nameOf(r);
        } else if (v === kName && toks[i + 1]?.[1] === 0x07 && toks[i + 2]?.[1] === 0x1b) {
            const text = toks[i + 2]![2].toString("latin1").replace(/\0.*$/s, "");
            const d = toks[i + 3];
            const e = toks[i + 5];
            if (d?.[1] !== 0x16 || d[2].readUInt32LE(0) !== kDesc || e?.[1] !== 0x16)
                throw new FormatError(`${script}: a LoadAnim of "${text}" without its descChecksum`);
            rows.push({
                script,
                reference,
                path: text,
                desc: nameOf(e[2].readUInt32LE(0)),
            });
        }
    }
    return rows;
}

// An animation's key in THAW's anim paks (PakEntry.pak): its descChecksum plus its skeleton's (the reference) - checked
// on every file of bmx_anims, net_anims and perm_anims and 833 of unloadable_anims' 847.
export function animKey(row: LoadRow): number {
    return (checksum(row.desc) + (row.reference === "" ? 0 : checksum(row.reference))) >>> 0;
}
