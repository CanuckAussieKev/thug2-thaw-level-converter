// NOT ORIGINAL - tests of the THAW converter's pure parts and the Python helpers it brought into thug2-level-converter-core/lib (formatG,
// splitWords, titleCase, splitLines' keepends), against values Python 3.14 gave (no game data).

import assert from "node:assert/strict";
import { test } from "node:test";
import type * as pedsCars from "thug2-level-converter-core/level_port/peds_cars.ts";
import { checksum, Name, type QbValue, Struct, Vector } from "thug2-level-converter-core/level_port/qb.ts";
import type * as scriptPort from "thug2-level-converter-core/level_port/script_port.ts";
import type * as thug2Col from "thug2-level-converter-core/level_port/thug2_col.ts";
import { zfightGates } from "thug2-level-converter-core/level_port/zfight_gate.ts";
import { Float, formatG } from "thug2-level-converter-core/lib/numbers.ts";
import { pack } from "thug2-level-converter-core/lib/struct.ts";
import { splitLines, splitWords, titleCase } from "thug2-level-converter-core/lib/text.ts";
import { inlineStruct, statements, tokens } from "../thaw/thaw.ts";
import { PED_SKATE, PortedNodes, RAIL_SCRIPTS, scriptToks } from "../thaw/thaw_scripts.ts";
import {
    applyNodeFlags,
    applySpawns,
    COMPAT,
    copyCol,
    editsFor,
    keptNode,
    levelName,
    moveTree,
    netOnlyRails,
    networkOnly,
    nodeFlagScript,
    setCompat,
    sixteenths,
    zoneNodeFlags,
} from "./thaw_levels.ts";
import { applyFaceEdits } from "./thugpro_edits.ts";

test("formatG is Python's %g / %.9g: exact value, halves to even", () => {
    const values = [100.0625, -0.0, 0.0, 12660.4375, -61514.9375, 1e-5, 0.0001, 123456789.0, 1234567.0, 999999.5];
    assert.deepEqual(
        values.map((v) => formatG(v)),
        ["100.062", "-0", "0", "12660.4", "-61514.9", "1e-05", "0.0001", "1.23457e+08", "1.23457e+06", "1e+06"],
    );
    assert.deepEqual(
        values.map((v) => formatG(v, 9)),
        ["100.0625", "-0", "0", "12660.4375", "-61514.9375", "1e-05", "0.0001", "123456789", "1234567", "999999.5"],
    );
    assert.equal(formatG(Number.POSITIVE_INFINITY), "inf");
});

test("splitWords, titleCase, splitLines(keepends) are Python's", () => {
    assert.deepEqual(splitWords(" a\tb\x1c c\xa0d  "), ["a", "b", "c", "d"]);
    assert.equal(titleCase("EAST LOS ANGELES"), "East Los Angeles");
    assert.equal(titleCase("it's x2b"), "It'S X2B");
    assert.deepEqual(splitLines("a\r\nb\x0bc\n\nd", true), ["a\r\n", "b\x0b", "c\n", "\n", "d"]);
});

test("frames: whole sixteenths, BSP splits moved, level names", () => {
    assert.deepEqual(sixteenths([0.03, -0.03125, 100.09375]), [0, 0, 100.125]);
    const tree = moveTree(
        {
            kind: "split",
            axis: 2,
            point: 160,
            left: { kind: "leaf", faces: [0], low: 3 },
            right: { kind: "leaf", faces: [1], low: 3 },
        },
        [0, 0, -2.5],
    );
    assert.equal(tree.kind === "split" && tree.point, 120);
    assert.equal(levelName("Z_MA"), "z_ma");
    assert.equal(levelName("Z_MA", true), "thaw_ma");
    assert.equal(levelName("Z_CH"), "skatepark"); // (THUGPRO's name: thug2-thugpro-compat/thugpro, TP-1)
});

test("THAW script tokens: 0x4A inline structures, statements", () => {
    // an inline structure {a=5}: {u32 0x00010000, u32 first entry} + one 16-byte entry (int 1 << 1 | 1)
    const struct = Buffer.concat([pack("<II", 0x10000, 8), Buffer.from([0, 3, 0, 0]), pack("<III", 0xabc, 5, 0)]);
    const body = Buffer.concat([
        Buffer.from([0x16]),
        pack("<I", 0x1234),
        Buffer.from([0x4a]),
        pack("<H", struct.length),
        // (no padding: the structure starts at 8, already aligned to 4 from the script's start)
        struct,
        Buffer.from([0x01, 0x24]),
    ]);
    const toks = [...tokens(body)];
    assert.deepEqual(
        toks.map(([off, t]) => [off, t]),
        [
            [0, 0x16],
            [5, 0x4a],
            [32, 0x01],
            [33, 0x24],
        ],
    );
    const s = inlineStruct(toks[1]![2], new Map());
    assert.ok(s instanceof Struct);
    assert.ok(s.entries[0]![0] instanceof Name && s.entries[0]![0].value === 0xabc && s.entries[0]![1] === 5);
    assert.equal(statements(body).length, 1);
});

test("THAW's `if not skater:InManual` becomes `skater:GetSingleTag state` + `if not (<state> = Skater_InManual)`", () => {
    const name = (text: string): Buffer => Buffer.concat([Buffer.from([0x16]), pack("<I", checksum(text))]);
    const body = Buffer.concat([
        Buffer.from([0x47]),
        pack("<H", 0),
        Buffer.from([0x39]),
        name("Skater"),
        Buffer.from([0x42]),
        name("InManual"),
        Buffer.from([0x01]),
        name("StartGap"),
        Buffer.from([0x01, 0x28, 0x01, 0x24]),
    ]);
    const names = new Map(["Skater", "StartGap"].map((n) => [checksum(n), n]));
    const shown = scriptToks(body, names).map((t) => (t.t === 0x16 ? names.get(t.name()!) : t.t));
    assert.deepEqual(shown, [
        "Skater",
        0x42,
        "GetSingleTag",
        "state",
        0x01,
        0x25,
        0x39,
        0x0e,
        0x2d,
        "state",
        0x07,
        "Skater_InManual",
        0x0f,
        0x01,
        "StartGap",
        0x01,
        0x28,
        0x01,
    ]);
});

test("applySpawns (TP-4):changes a named restart, adds one with the drop-in, nothing without the profile", () => {
    const names = new Map<number, string>([[checksum("Restart"), "Restart"]]);
    const restart = (): Struct =>
        new Struct([
            [new Name(checksum("Pos")), new Vector("vector", [1, 2, 3])],
            [new Name(checksum("Name")), new Name(checksum("R1"))],
            [new Name(checksum("Class")), new Name(checksum("Restart"))],
            [new Name(checksum("restart_types")), [new Name(checksum("Multiplayer"))]],
        ]);
    const converted = [restart()];
    COMPAT.spawns = new Map([
        [
            "Z_XX",
            {
                edits: [
                    { node: "R1", pos: [4, 5, 6], restart_types: [] },
                    {
                        pos: [7, 8, 9],
                        angles: [0, 1, 0],
                        type: "Generic",
                        restart_types: ["Multiplayer"],
                        dropin: true,
                    },
                ],
                order: ["TRG_Net_Spawn01"],
            },
        ],
    ]);
    const report: string[] = [];
    const script = applySpawns("z_xx", "z_xx", converted, names, report);
    assert.equal(script, "script z_xx_net_dropin {\n    MakeSkaterGoto DropIn \n}\n");
    assert.deepEqual((converted[0]!.get("Pos") as Vector).values, [4, 5, 6]);
    assert.equal(converted[0]!.get("restart_types"), undefined);
    assert.equal(converted.length, 2);
    assert.deepEqual((converted[1]!.get("Pos") as Vector).values, [7, 8, 9]);
    assert.ok(converted[1]!.get("TriggerScript") instanceof Name);
    assert.deepEqual(report, ["  TP-4: 1 spawn(s) as THUGPRO's, 1 added, 0 moved to THUGPRO's order"]);
    // the order: two spawns swapped into THUGPRO's order, a Links to one of them follows it
    const spawn = (name: string): Struct =>
        new Struct([
            [new Name(checksum("Name")), new Name(checksum(name))],
            [new Name(checksum("Class")), new Name(checksum("Restart"))],
            [new Name(checksum("restart_types")), [new Name(checksum("Multiplayer"))]],
        ]);
    names.set(checksum("Multiplayer"), "Multiplayer");
    const other = new Struct([[new Name(checksum("Links")), [2]]]);
    const ordered = [spawn("A"), other, spawn("B")];
    COMPAT.spawns = new Map([["Z_XX", { edits: [], order: ["B", "A"] }]]);
    applySpawns("z_xx", "z_xx", ordered, names, []);
    assert.equal(ordered[0]!.get("Name")?.toString(), new Name(checksum("B")).toString());
    assert.deepEqual(
        [ordered[0], ordered[2]].map((n) => (n!.get("Name") as Name).value),
        [checksum("B"), checksum("A")],
    );
    assert.deepEqual(other.get("Links"), [0]);
    assert.throws(() => {
        COMPAT.spawns = new Map([["Z_XX", { edits: [], order: ["B"] }]]);
        applySpawns("z_xx", "z_xx", [spawn("A"), spawn("B")], names, []);
    });
    setCompat("none");
    const untouched = [restart()];
    assert.equal(applySpawns("z_xx", "z_xx", untouched, names, []), "");
    assert.deepEqual((untouched[0]!.get("Pos") as Vector).values, [1, 2, 3]);
    setCompat("thugpro");
});

test("RailAccelerate passes its parameters (a rail's rate=) on to RailAccelerate2, as THAW's skutils.qb does", () => {
    assert.match(RAIL_SCRIPTS, /Obj_SpawnScript RailAccelerate2 params=<\.\.\.>\n/);
    assert.match(RAIL_SCRIPTS, /script RailAccelerate2 \{rate=0\.05\n/);
});

test("RailAccelerate starts the loop on THUG2's rail event (grind onto), not land onto - never true on a rail", () => {
    assert.match(RAIL_SCRIPTS, /if TriggerType \[3, 13, -1\] \{\n/);
});

test("node flags: the non-story script runs the initial one first, then its own list; flagged nodes made at the start", () => {
    const name = (text: string): Buffer => Buffer.concat([Buffer.from([0x16]), pack("<I", checksum(text))]);
    const flag = (text: string, on: number): Buffer =>
        Buffer.concat([Buffer.from([0x03]), name(text), Buffer.from([0x17]), pack("<i", on), Buffer.from([0x04])]);
    const flags = (...entries: Buffer[]): Buffer =>
        Buffer.concat([
            name("Flags"),
            Buffer.from([0x07, 0x05]),
            ...entries,
            Buffer.from([0x06, 0x01]),
            name("ChangeNodeFlag"),
            Buffer.from([0x01, 0x24]),
        ]);
    const scripts = new Map([
        [checksum("initial"), flags(flag("NODEFLAG_A", 1), flag("NODEFLAG_B_DEF", 1))],
        [
            checksum("non_story"),
            Buffer.concat([
                Buffer.from([0x01]),
                name("initial"),
                Buffer.from([0x01]),
                flags(flag("NODEFLAG_B_DEF", 0), flag("NODEFLAG_B", 1)),
            ]),
        ],
    ]);
    const values = nodeFlagScript(scripts, checksum("non_story"));
    assert.deepEqual(
        [...values].map(([k, v]) => [k, v]),
        [
            [checksum("NODEFLAG_A"), true],
            [checksum("NODEFLAG_B_DEF"), false],
            [checksum("NODEFLAG_B"), true],
        ],
    );
    // (a list applied some other way than ChangeNodeFlag: not guessed at)
    assert.throws(() => nodeFlagScript(new Map([[1, Buffer.concat([flag("NODEFLAG_A", 1), Buffer.from([0x24])])]]), 1));
    const node = (flagName: string | null, created = false): Struct => {
        const n = new Struct([[new Name(checksum("Class")), new Name(checksum("LevelGeometry"))]]);
        if (flagName) n.entries.push([new Name(checksum("CreatedFromVariable")), new Name(checksum(flagName))]);
        if (created) n.entries.push([null, new Name(checksum("CreatedAtStart"))]);
        return n;
    };
    const array = [
        node("NODEFLAG_B"),
        node("NODEFLAG_B_DEF"),
        node("NODEFLAG_UNSET"),
        node(null),
        node("NODEFLAG_A", true),
    ];
    assert.equal(applyNodeFlags(array, values), 1);
    assert.deepEqual(
        array.map((n) => n.hasFlag("CreatedAtStart")),
        [true, false, false, false, true],
    );
    assert.equal(array[4]!.entries.filter(([k]) => k === null).length, 1);
});

test("TP-40: THUGPRO's node flag values on top of THAW's non-story ones, per zone; THAW's own with --compat none", () => {
    setCompat("thugpro");
    const k = checksum;
    // THAW's non-story state as recorded in the profile (Skate Ranch: the dino's stand-in, no dino head)
    const thaw = new Map([
        [k("NODEFLAG_Z_SR_HO_DINO"), false],
        [k("NODEFLAG_Z_SR_HO_DINO_DEF"), true],
        [k("NODEFLAG_Z_SR_HO_ROPES"), true],
        [k("NODEFLAG_OI_Derrick_After"), true],
    ]);
    const report: string[] = [];
    const sr = zoneNodeFlags("z_sr", thaw, report);
    assert.equal(sr.get(k("NODEFLAG_Z_SR_HO_DINO")), true);
    assert.equal(sr.get(k("NODEFLAG_Z_SR_HO_DINO_DEF")), false);
    assert.equal(sr.get(k("NODEFLAG_Z_SR_EL_MATTRESS")), true); // (unset in THAW: off; THUGPRO's on)
    assert.equal(sr.get(k("NODEFLAG_Z_SR_HO_ROPES")), true); // (the same in both: THAW's)
    assert.equal(sr.get(k("NODEFLAG_OI_Derrick_After")), true); // (another zone's flag: not touched here)
    assert.equal(thaw.get(k("NODEFLAG_Z_SR_HO_DINO")), false); // (THAW's map itself unchanged)
    // every recorded THAW value matched but the ones this test left out of its map (all off there)
    assert.ok(report.every((line) => !line.includes("HO_DINO") || line.includes("node flags as")));
    assert.equal(zoneNodeFlags("z_oi", thaw).get(k("NODEFLAG_OI_Derrick_After")), false);
    assert.equal(zoneNodeFlags("z_ch", thaw), thaw); // (no entries: THAW's)
    // a THAW value other than the recorded one is reported
    const changed: string[] = [];
    zoneNodeFlags("z_sr", new Map([[k("NODEFLAG_Z_SR_HO_DINO"), true]]), changed);
    assert.ok(changed.some((line) => line.includes("NODEFLAG_Z_SR_HO_DINO is on in THAW")));
    // the flagged nodes made as THUGPRO's
    const node = (flag: string): Struct =>
        new Struct([[new Name(checksum("CreatedFromVariable")), new Name(checksum(flag))]]);
    const array = [node("NODEFLAG_Z_SR_HO_DINO"), node("NODEFLAG_Z_SR_HO_DINO_DEF")];
    assert.equal(applyNodeFlags(array, sr), 1);
    assert.deepEqual(
        array.map((n) => n.hasFlag("CreatedAtStart")),
        [true, false],
    );
    setCompat("none");
    assert.equal(zoneNodeFlags("z_sr", thaw), thaw);
    setCompat("thugpro");
});

test("netOnlyRails (PC-THAW-15): Santa Monica's static ferris rails made only in network games", () => {
    const names = new Map<number, string>();
    const node = (name: string, cls: string): Struct => {
        names.set(checksum(name), name);
        names.set(checksum(cls), cls);
        return new Struct([
            [new Name(checksum("Pos")), new Vector("vector", [1.0, 2.0, 3.0])],
            [new Name(checksum("Name")), new Name(checksum(name))],
            [new Name(checksum("Class")), new Name(checksum(cls))],
            [null, new Name(checksum("CreatedAtStart"))],
        ]);
    };
    const converted = [
        node("Z_SM_TRG_Veh_FerrisCar01_StaticRail01", "RailNode"),
        node("Z_SM_TRG_Veh_FerrisCar01_StaticRail02", "RailNode"),
        node("Z_SM_TRG_Veh_FerrisCar01", "Vehicle"), // (not a rail: kept)
        node("Z_SM_TRG_Rail_Other", "RailNode"),
    ];
    const [script, text] = netOnlyRails("z_sm", converted, names, []);
    assert.deepEqual(
        converted.slice(0, 4).map((n) => n.hasFlag("CreatedAtStart")),
        [false, false, true, true],
    );
    assert.equal(converted.length, 5);
    const ghost = converted[4]!;
    assert.equal((ghost.get("Name") as Name).value, checksum("Z_SM_TRG_G_FerrisNetRails"));
    assert.equal(script, checksum("Z_SM_TRG_G_FerrisNetRailsScript"));
    assert.equal((ghost.get("TriggerScript") as Name).value, script);
    assert.ok(ghost.hasFlag("CreatedAtStart"));
    assert.equal(
        text,
        "script Z_SM_TRG_G_FerrisNetRailsScript {\n    if InNetGame {\n" +
            "        create name=Z_SM_TRG_Veh_FerrisCar01_StaticRail01\n" +
            "        create name=Z_SM_TRG_Veh_FerrisCar01_StaticRail02\n    }\n}\n",
    );
    // another area: nothing
    assert.deepEqual(netOnlyRails("z_ch", converted, names, []), [0, ""]);
});

// z-fighting gates (thug2-level-converter-core/level_port/zfight_gate.ts): each level as the converter wrote and resolved it, at most
// what it was when the gate was set (2026-10-25, C:\Games\THUG2-4) - skipped
// where there is no such conversion (THUG2_ZFIGHT_GAME: the game folder, default the main install).
zfightGates("thaw", {
    kyoto: 1500, // measured 1040
    skatepark: 459, // measured 207
    sz: 533, // measured 266
    vans: 614, // measured 331
    z_bh: 1413, // measured 970
    z_dn: 2492, // measured 1833
    z_dt: 3190, // measured 2392
    z_el: 729, // measured 423
    z_ho: 1307, // measured 885
    z_lv: 2412, // measured 1769
    z_ma: 1744, // measured 1235
    z_oi: 1084, // measured 707
    z_sm: 605, // measured 324
    z_sr: 1118, // measured 734
    z_sv2: 3583, // measured 2706
});

test("TP-9 network split: THUGPRO's non-collidable edits only in the network collision (round FIX B3)", () => {
    // Read by hand: THAW's data\worlds\worldzones\z_ma\z_ma_net.pak.wpc, Z_MA.col (after its 48-byte grid header),
    // object 172 (checksum 0xA2A9246F, Z_MA_Sk_JOW_Mall_Graffiti14), 2 faces - bytes `00 00 00 00 00 01 02 ff` and
    // `00 00 00 00 00 03 01 ff`: flags 0 (solid). THUGPRO's (data\pre\z_macol.prx, levels\z_ma\z_ma.col.xbx, object
    // 1130 - the same checksum): `10 00 ...` on both, 0x10. The profile's TP-9 edits for it: [0, 16, 0, -1], [1, 16, 0, -1].
    setCompat("thugpro");
    assert.equal(COMPAT.netOnlySet, 0x10);
    const edits = editsFor("Z_MA")!;
    assert.deepEqual(edits.faces.Z_MA_Sk_JOW_Mall_Graffiti14!.edits, [
        [0, 16, 0, -1],
        [1, 16, 0, -1],
    ]);
    assert.equal(networkOnly([0, 0x10, 0, -1]), true);
    assert.equal(networkOnly([0, 0x10, 0x4, -1]), true); // (El's tree: non-collidable, wallride off)
    assert.equal(networkOnly([0, 0x4, 0, -1]), false); // (Ma's doors: wallride on - every mode)
    assert.equal(networkOnly([0, 0, 0, 7]), false); // (terrain - every mode)
    const o: thug2Col.ColObject = {
        checksum: checksum("Z_MA_Sk_JOW_Mall_Graffiti14"),
        flags: 0,
        smallFaces: 1,
        fixedVerts: 0,
        bbox: [0, 0, 0, 1, 1, 1, 1, 1],
        verts: [
            [0, 0, 0],
            [1, 0, 0],
            [0, 1, 0],
            [1, 1, 0],
        ],
        intensities: Buffer.alloc(4),
        faces: [
            [0, 0, 0, 1, 2],
            [0, 0, 3, 1, 2],
        ],
        reach: Buffer.alloc(0),
        bsp: { kind: "leaf", faces: [0, 1], low: 3 },
    };
    const base = { objects: [o] };
    const net = copyCol(base);
    // (as thaw_levels.ts convert: the base gets the edits for every mode, the copy those and the network-only ones)
    assert.equal(
        applyFaceEdits(edits, base, [], (e) => !networkOnly(e)),
        0,
    );
    assert.equal(applyFaceEdits(edits, net, [], networkOnly), 2);
    assert.deepEqual(
        base.objects[0]!.faces.map((f) => f[0]),
        [0, 0],
    ); // single-player: THAW's (solid)
    assert.deepEqual(
        net.objects[0]!.faces.map((f) => f[0]),
        [0x10, 0x10],
    ); // network games: THUGPRO's
    setCompat("none");
    assert.equal(COMPAT.netOnlySet, 0);
    setCompat("thugpro");
});

test("LevelObjects with collision and no scene sector kept; without either left out (round FIX B4)", () => {
    // Read by hand: THAW's data\worlds\worldzones\Z_HO\z_ho_net.pak.wpc, z_ho.qb node 3050 Z_HO_CranePhase1_Collision
    // {Class LevelObject, Type Normal, CreatedAtStart, CollisionMode Geometry, SuspendDistance 0, lod_dist1 400,
    // lod_dist2 500}; Z_HO.col object 687 of that checksum: 8 vertices, 6 faces of flags 0x1000; the zone's scene has no
    // sector of that name (THUGPRO's z_ho scene neither). THUG2 makes a sector for such a collision object.
    const names = new Map<number, string>();
    for (const t of [
        "Name",
        "Class",
        "Pos",
        "Type",
        "CollisionMode",
        "CreatedAtStart",
        "LevelObject",
        "Normal",
        "Geometry",
    ])
        names.set(checksum(t), t);
    const object = (name: string) =>
        new Struct([
            [new Name(checksum("Name")), new Name(checksum(name))],
            [new Name(checksum("Pos")), new Vector("vector", [-1513.6738, 153.29243, -1141.6329])],
            [new Name(checksum("Class")), new Name(checksum("LevelObject"))],
            [new Name(checksum("Type")), new Name(checksum("Normal"))],
            [null, new Name(checksum("CreatedAtStart"))],
            [new Name(checksum("CollisionMode")), new Name(checksum("Geometry"))],
        ]);
    const crane = object("Z_HO_CranePhase1_Collision");
    const prop = object("Z_HO_Story_Prop");
    const crane1 = checksum("Z_HO_CranePhase1_Collision");
    const made = new PortedNodes([crane, prop], names, new Set(), new Set([crane1]), [], {} as scriptPort.Thug2, null);
    made.sectorless.add(crane1);
    const kept = made.levelObject(crane);
    assert.equal(kept.get("Class") instanceof Name && (kept.get("Class") as Name).value, checksum("LevelObject"));
    assert.equal((kept.get("CollisionMode") as Name).value, checksum("Geometry"));
    assert.ok(kept.hasFlag("CreatedAtStart"));
    assert.ok(made.local.has(crane1) && !made.gone.has(crane1));
    made.levelObject(prop); // (no sector, no collision: left out as before)
    assert.ok(made.gone.has(checksum("Z_HO_Story_Prop")));
});

test("TP-52 (round FIX2): a kept LevelLight keeps its ExcludeGeometry, reduced to the sectors the scene has", () => {
    setCompat("thugpro");
    const names = new Map<number, string>();
    const nm = (text: string): Name => {
        names.set(checksum(text), text);
        return new Name(checksum(text));
    };
    const light = (exclude: Name[]): Struct =>
        new Struct([
            [nm("Name"), nm("Z_BH_Light_1")],
            [nm("Class"), nm("LevelLight")],
            [nm("TriggerScript"), nm("Z_BH_NightScript")],
            [nm("ExcludeGeometry"), exclude],
        ]);
    const a = checksum("Z_BH_g_strip_building_02");
    const b = checksum("Z_BH_NightOn_02_Glow_01"); // (a night piece the scene leaves out)
    const c = checksum("Z_BH_g_kulture_shops02b");
    const input = light([new Name(a), new Name(b), new Name(c)]);
    // the sectors of the converted scene: a and c
    const kept = keptNode(input, names, new Set([a, c]))!;
    assert.deepEqual(
        (kept.get("ExcludeGeometry") as Name[]).map((n) => n.value),
        [a, c],
    );
    assert.equal(kept.get("TriggerScript"), undefined);
    assert.equal(kept.get("Name") instanceof Name && (kept.get("Name") as Name).value, checksum("Z_BH_Light_1"));
    // none of the list's sectors drawn: the key stays, empty (as THUGPRO's - an emptied list is `[]`)
    assert.deepEqual(keptNode(input, names, new Set([checksum("other")]))!.get("ExcludeGeometry"), []);
    // no scene known: the list as it is; the source node is not changed
    assert.equal((keptNode(input, names)!.get("ExcludeGeometry") as Name[]).length, 3);
    assert.equal((input.get("ExcludeGeometry") as Name[]).length, 3);
});

test("a skating ped keeps its path's PedType=Skate and trick keys; a walking ped's path stays Walk (round FIX2 R6)", () => {
    // Read by hand: THUGPRO's Z_JA node TRG_PED_Skater01 {Class Pedestrian, PedAI_Type skater, profile Ped_Skateboard_a,
    // Links [Z_JA_TRG_SkaterPath_Waypoint02]} and the waypoints of its path, e.g. Waypoint14 {Type PedAI, PedType Skate,
    // priority Normal, ContinueWeight 1, SkateAction continue, flags CreatedAtStart + continue} (27 of 27 are PedType Skate).
    const names = new Map<number, string>();
    const nm = (t: string): Name => {
        names.set(checksum(t), t);
        return new Name(checksum(t));
    };
    type E = [string | null, QbValue];
    const node = (entries: E[]): Struct =>
        new Struct(entries.map(([k, v]) => [k === null ? null : nm(k), v] as [Name | null, QbValue]));
    const ped = (name: string, aiType: string, links: number[]): Struct =>
        node([
            ["Name", nm(name)],
            ["Class", nm("Pedestrian")],
            ["Pos", new Vector("vector", [1, 2, 3])],
            ["Type", nm("Ped_Skateboard_a")],
            [null, nm("CreatedAtStart")],
            ["PedAI_Type", nm(aiType)],
            ["profile", nm("Ped_Skateboard_a")],
            ["Links", links],
        ]);
    const waypoint = (name: string, pedType: string, action: string, links: number[], more: E[] = []): Struct =>
        node([
            ["Name", nm(name)],
            ["Class", nm("Waypoint")],
            ["Pos", new Vector("vector", [4, 5, 6])],
            [null, nm("CreatedAtStart")],
            [null, nm("continue")],
            ["Type", nm("PedAI")],
            ["PedType", nm(pedType)],
            ["priority", nm("Normal")],
            ["ContinueWeight", new Float(1)],
            ["SkateAction", nm(action)],
            ["Links", links],
            ...more,
        ]);
    const array = [
        ped("SKATER", "skater", [1]), // 0
        waypoint(
            "W_JUMP",
            "Skate",
            "Vert_Grab",
            [2],
            [
                ["JumpHeight", new Float(100)],
                ["SpinAngle", 180],
                ["SpinDirection", nm("Rand")],
                [null, nm("JumpToNextNode")],
            ],
        ), // 1
        waypoint("W_END", "Skate", "continue", []), // 2
        ped("WALKER", "Stand", [4]), // 3
        waypoint("W_WALK", "Skate", "continue", []), // 4 (a skating waypoint on a walker's path: Walk, as before)
    ];
    const made = new PortedNodes(array, names, new Set(), new Set(), [], {} as scriptPort.Thug2, null);
    const [skater, jump, end, walker, walk] = array.map((n) => made.convert(n as Struct)!) as [
        Struct,
        Struct,
        Struct,
        Struct,
        Struct,
    ];
    // the skating ped: THUG2's own skater ped (THUG2 BO.json ncomp_Pedestrian_3297: Type Ped_Skateboard_A, profile
    // Ped_Skateboard_A, TriggerScript Ped_InitAI skater)
    assert.equal((skater.get("Type") as Name).value, checksum("Ped_Skateboard_A"));
    assert.equal((skater.get("TriggerScript") as Name).value, checksum(PED_SKATE));
    assert.equal((skater.get("profile") as Name).value, checksum("Ped_Skateboard_a"));
    assert.equal((walker.get("TriggerScript") as Name).value, checksum("thaw_ped_walk"));
    // its path: the source's keys
    assert.equal((jump.get("PedType") as Name).value, checksum("Skate"));
    assert.equal((jump.get("SkateAction") as Name).value, checksum("Vert_Grab"));
    assert.equal((jump.get("JumpHeight") as Float).value, 100);
    assert.equal(jump.get("SpinAngle"), 180);
    assert.equal((jump.get("SpinDirection") as Name).value, checksum("Rand"));
    assert.ok(jump.hasFlag("JumpToNextNode") && jump.hasFlag("Continue") && jump.hasFlag("CreatedAtStart"));
    assert.equal((end.get("SkateAction") as Name).value, checksum("continue"));
    // a walker's path: Walk, no trick keys
    assert.equal((walk.get("PedType") as Name).value, checksum("Walk"));
    assert.equal(walk.get("SkateAction"), undefined);
});

test("a LevelObject's SoundType is kept only for a type THUG2's RigidBodySounds table has (round FIX2 R7)", () => {
    // Read by hand: THAW's z_sz bouncy chairs {SoundType=metalchair} (also in THUGPRO's array: MetalChair is in THUG2's
    // rigidbodysounds.qb, 134 types, key checksum case-insensitive) and Skate Ranch's {SoundType=BeerBottle, Laptop, TV...}
    // (not in THUG2's table: set_sounds, rigidbody_component.cpp:296, reads the missing entry through null).
    const names = new Map<number, string>();
    const nm = (t: string): Name => {
        names.set(checksum(t), t);
        return new Name(checksum(t));
    };
    const object = (name: string, soundType: string): Struct =>
        new Struct([
            [nm("Name"), nm(name)],
            [nm("Class"), nm("LevelObject")],
            [nm("Pos"), new Vector("vector", [1, 2, 3])],
            [nm("SoundType"), nm(soundType)],
            [null, nm("bouncy")],
        ]);
    const chair = object("CHAIR", "metalchair");
    const bottle = object("BOTTLE", "BeerBottle");
    const sectors = new Set([checksum("CHAIR"), checksum("BOTTLE")]);
    const assets = { soundTypes: new Set([checksum("MetalChair")]) } as unknown as pedsCars.Thug2Assets;
    const made = new PortedNodes([chair, bottle], names, sectors, new Set(), [], {} as scriptPort.Thug2, assets);
    assert.equal((made.levelObject(chair).get("SoundType") as Name).value, checksum("metalchair"));
    assert.equal(made.levelObject(bottle).get("SoundType"), undefined);
    // no THUG2 table known: left out
    const none = new PortedNodes([chair], names, sectors, new Set(), [], {} as scriptPort.Thug2, null);
    assert.equal(none.levelObject(chair).get("SoundType"), undefined);
});
