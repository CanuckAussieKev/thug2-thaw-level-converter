// NOT ORIGINAL - tests of thaw_sfx.ts and of the SoundType a converted LevelObject keeps (round THAWSFX), on values
// read by hand from THAW's files: Chicago's (z_ch.qb) bouncy objects {SoundType=metalchair / Laptop / BeerBottle...},
// THAW's scripts\game\rigidbodysounds.qb Laptop = {CollideSound={Bouncy_Laptop_Hit_02 minVol=90 maxVol=200
// minPitch=90 maxPitch=120} BounceSound={Bouncy_Laptop_Hit_01 minVol=50 maxVol=90 ...} BounceVelocityCallbackThreshold=40
// BounceVelocityFullSpeed=400}.

import assert from "node:assert/strict";
import { test } from "node:test";
import { checksum, Name, type QbValue, Struct, Vector } from "thug2-level-converter-core/level_port/qb.ts";
import type * as scriptPort from "thug2-level-converter-core/level_port/script_port.ts";
import { PortedNodes } from "./thaw_scripts.ts";
import * as sfx from "./thaw_sfx.ts";

const names = new Map<number, string>();
const nm = (t: string): Name => {
    names.set(checksum(t), t);
    return new Name(checksum(t));
};
const sound = (name: string, min: number, max: number): Struct =>
    new Struct([
        [null, nm(name)],
        [nm("minVol"), min],
        [nm("maxVol"), max],
    ]);
nm("metalchair");
nm("Laptop");
const laptop = new Struct([
    [nm("CollideSound"), sound("Bouncy_Laptop_Hit_02", 90, 200)],
    [nm("BounceSound"), sound("Bouncy_Laptop_Hit_01", 50, 90)],
    [nm("BounceVelocityCallbackThreshold"), 40],
    [nm("BounceVelocityFullSpeed"), 400],
]);
const chair = new Struct([
    [nm("CollideSound"), sound("Bouncy_MetalChairHit01", 200, 300)],
    [nm("BounceSound"), sound("Bouncy_MetalChairHit02", 50, 100)],
]);

test("the .snd: THUG2's ADPCM decodes to what was encoded nearest; the RIFF as read_in reads it", () => {
    const samples = Int16Array.from({ length: 501 }, (_, i) => Math.round(9000 * Math.sin(i / 7)));
    const data = sfx.encode(samples);
    assert.equal(data.length, 251);
    const back = sfx.decode(data, samples.length);
    // (the encoder follows the decoder's state: each step is the nearest of the 16, so once the step size has grown from
    // the decoder's start - 0 at step 0 - it tracks a smooth signal)
    const worst = Math.max(...samples.map((s, i) => (i < 60 ? 0 : Math.abs(s - back[i]!))));
    assert.ok(worst < 2000, `worst error ${worst}`);
    const snd = sfx.writeSnd(samples, 48000, false);
    assert.equal(snd.toString("latin1", 0, 4), "RIFF");
    assert.equal(snd.readUInt32LE(4), snd.length - 8);
    assert.equal(snd.toString("latin1", 12, 16), "fmt ");
    assert.equal(snd.readUInt32LE(24), 48000); // rate
    assert.equal(snd.readUInt32LE(28), samples.length * 2); // the decoded size, where the bytes a second go
    assert.equal(snd.toString("latin1", 36, 40), "data");
    assert.equal(snd.readUInt32LE(40), data.length);
    assert.ok(!snd.includes("smpl", 0, "latin1"));
    assert.ok(sfx.writeSnd(samples, 22050, true).includes("smpl", 0, "latin1"));
});

test("typeSounds: CollideSound's then BounceSound's name, once each", () => {
    assert.deepEqual(sfx.typeSounds(laptop), [checksum("Bouncy_Laptop_Hit_02"), checksum("Bouncy_Laptop_Hit_01")]);
    const same = new Struct([
        [nm("CollideSound"), sound("Bouncy_MetalHit02", 1, 2)],
        [nm("BounceSound"), sound("Bouncy_MetalHit02", 1, 2)],
    ]);
    assert.deepEqual(sfx.typeSounds(same), [checksum("Bouncy_MetalHit02")]);
    assert.deepEqual(sfx.typeSounds(new Struct([])), []);
});

test("levelSounds: the types used that THAW's table has, their sounds converted once, the ones nowhere listed", () => {
    const types = new Map([
        [checksum("Laptop"), laptop],
        [checksum("metalchair"), chair],
    ]);
    const asked: [number, string][] = [];
    const fake = {
        types,
        convert: (name: number, own: string): sfx.ConvertedSound | null => {
            asked.push([name, own]);
            if (name === checksum("Bouncy_MetalChairHit02")) return null; // (in no zone's sound file)
            return { name, path: `thaw\\z_ch\\${names.get(name)}`, data: Buffer.from([1]) };
        },
    };
    const got = sfx.levelSounds(
        [checksum("metalchair"), checksum("TV"), checksum("Laptop"), checksum("metalchair")],
        fake,
        "Z_CH",
    );
    assert.deepEqual(
        got.types.map(([t]) => t),
        [checksum("metalchair"), checksum("Laptop")],
    );
    assert.deepEqual(
        got.sounds.map((s) => s.path),
        ["thaw\\z_ch\\Bouncy_MetalChairHit01", "thaw\\z_ch\\Bouncy_Laptop_Hit_02", "thaw\\z_ch\\Bouncy_Laptop_Hit_01"],
    );
    assert.deepEqual(got.missing, [checksum("Bouncy_MetalChairHit02")]);
    assert.ok(asked.every(([, own]) => own === "Z_CH"));
    assert.equal(asked.length, 4);
    // the level's table and LoadTerrain's lines
    const ns = sfx.levelTableNs(got.types, names);
    assert.ok(ns.startsWith("LevelRigidBodySounds = {"));
    assert.ok(ns.includes("metalchair") && ns.includes("Laptop") && ns.includes("Bouncy_Laptop_Hit_02"));
    assert.ok(ns.includes("BounceVelocityFullSpeed"));
    assert.equal(sfx.loadSoundsNs(got.sounds.slice(0, 1)), '    LoadSound "thaw\\\\z_ch\\\\Bouncy_MetalChairHit01" \n');
});

test("a LevelObject keeps SoundType for a type THAW's table has, and nothing else (PortedNodes.soundTypes)", () => {
    const object = (name: string, soundType: string): Struct =>
        new Struct([
            [nm("Name"), nm(name)],
            [nm("Class"), nm("LevelObject")],
            [nm("Pos"), new Vector("vector", [1, 2, 3])],
            [nm("SoundType"), nm(soundType)],
            [null, nm("bouncy")],
        ]);
    const chairNode = object("Z_CH_folding_chair_SJ06", "metalchair");
    const odd = object("Z_CH_odd", "NotAType");
    const array: QbValue[] = [chairNode, odd];
    const sectors = new Set([checksum("Z_CH_folding_chair_SJ06"), checksum("Z_CH_odd")]);
    const made = new PortedNodes(array, names, sectors, new Set(), [], {} as scriptPort.Thug2, null);
    // no table: none kept (the default)
    assert.equal(made.levelObject(chairNode).get("SoundType"), undefined);
    made.soundTypes = new Set([checksum("metalchair"), checksum("Laptop")]);
    assert.equal((made.levelObject(chairNode).get("SoundType") as Name).value, checksum("metalchair"));
    assert.equal(made.levelObject(odd).get("SoundType"), undefined);
    assert.deepEqual([...made.usedSoundTypes], [checksum("metalchair")]);
});
