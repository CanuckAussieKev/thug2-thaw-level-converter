// Round THAW2: THAW's people (thaw_peds.ts) and the node rules that use them (thaw_scripts.ts PortedNodes), the
// particle scripts a brought particle system names (particleScripts), THAW's own car scripts under a prefix.

import assert from "node:assert/strict";
import { test } from "node:test";
import { checksum, Name, type QbValue, Struct, Vector } from "thug2-level-converter-core/level_port/qb.ts";
import type * as scriptPort from "thug2-level-converter-core/level_port/script_port.ts";
import type * as thawPeds from "./thaw_peds.ts";
import { CAR_DRIVE, OWN_PREFIX, PortedNodes, particleScripts } from "./thaw_scripts.ts";

const names = new Map<number, string>();
const nm = (text: string): Name => {
    names.set(checksum(text), text);
    return new Name(checksum(text));
};

const ped = (name: string, ...more: [Name | null, QbValue][]): Struct =>
    new Struct([
        [nm("Name"), nm(name)],
        [nm("Class"), nm("Pedestrian")],
        [nm("Pos"), new Vector("vector", [1, 2, 3])],
        ...more,
    ]);

const rig = (skeleton: string, pedAi: boolean): thawPeds.ThawRig => ({
    type: "Ped_From_Profile",
    skeleton: `THAW_${skeleton}`,
    anims: `animload_THAW_${skeleton}`,
    reference: `THAW_${skeleton}`,
    thawSkeleton: skeleton,
    thawSet: `animload_${skeleton}`,
    thawReference: skeleton,
    pedAi,
    female: false,
});

// A stand-in for ThawPeds: every profile is THAW's, a pigeon on its own skeleton.
function people(): thawPeds.ThawPeds {
    return {
        isProfile: () => true,
        resolve: (profile: number) => {
            const text = names.get(profile) ?? "";
            const animal = text.toLowerCase().startsWith("anl_");
            return { profile: `THAW_${text}`, rig: rig(animal ? "anl_pigeon" : "thps7_human", !animal), extra: null };
        },
    } as unknown as thawPeds.ThawPeds;
}

test("every THAW ped is made, when THAW makes it: goal and animal peds too, life nodes past 24 (round THAW2)", () => {
    const goal = ped("Z_HO_Goal_Pro", [nm("profile"), nm("Goal_Pro_Profile")]);
    const pigeon = ped("Z_HO_Pigeon", [nm("profile"), nm("Anl_Pigeon_Profile")], [null, nm("CreatedAtStart")]);
    const life = Array.from(
        { length: 30 },
        (_, k) =>
            new Struct([
                [nm("Name"), nm(`Z_HO_Life${k}`)],
                [nm("Class"), nm("LifeNode")],
                [nm("Pos"), new Vector("vector", [k, 0, 0])],
                [nm("ProfileName"), nm("Ped_Life")],
                [null, nm("CreatedAtStart")],
            ]),
    );
    const array: QbValue[] = [goal, pigeon, ...life];
    const made = new PortedNodes(array, names, new Set(), new Set(), [], {} as scriptPort.Thug2, null);
    made.people = people();
    made.zone = "Z_HO";
    const g = made.pedestrian(goal);
    assert.equal((g.get("profile") as Name).value, checksum("THAW_Goal_Pro_Profile"));
    assert.equal(g.hasFlag("CreatedAtStart"), false); // (made later, as THAW makes it)
    assert.equal((g.get("skeletonName") as Name).value, checksum("THAW_thps7_human"));
    const p = made.pedestrian(pigeon);
    assert.ok(p.hasFlag("NoPedLogic") && p.hasFlag("CreatedAtStart"));
    assert.equal((p.get("skeletonName") as Name).value, checksum("THAW_anl_pigeon"));
    assert.equal(p.get("TriggerScript"), undefined); // (its own: none here)
    const lives = life.map((x) => made.lifeNode(x));
    assert.equal(lives.filter((x) => x.get("profile") !== undefined).length, 30);
    assert.equal(made.levelPeople.rigs.size, 2);
});

test("particleScripts: the emit / update scripts of brought particle parameters THUG2 hasn't (round THAW2)", () => {
    const params = new Struct([
        [nm("emitScript"), nm("emit_APM_dirttrail03_particle")],
        [nm("updateScript"), nm("align_to_vel_update")],
        [nm("Texture"), nm("apm_fallingwater_01")],
    ]);
    const globals = new Map<number, QbValue>([[checksum("APM_dirttrail03_particle_params"), params]]);
    const thug2 = { scripts: new Set([checksum("align_to_vel_update")]) } as unknown as scriptPort.Thug2;
    assert.deepEqual(particleScripts([checksum("APM_dirttrail03_particle_params")], globals, names, thug2), [
        checksum("emit_APM_dirttrail03_particle"),
    ]);
    assert.deepEqual(particleScripts([], globals, names, thug2), []);
});

test("a driving car runs THAW's own Car_Generic01 under the prefix (round THAW2)", () => {
    assert.equal(CAR_DRIVE, `${OWN_PREFIX}Car_Generic01`);
});
