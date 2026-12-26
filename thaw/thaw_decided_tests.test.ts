// NOT ORIGINAL - tests of the tests thaw_scripts.ts answers from the port's own state (round LEFTOUTNX): THAW's IsCreated
// (the first unnamed name, false for nothing the port has), GetNodeFlag (the level's node flags), a source script that
// only answers a test (predicateTest) and the converters' constant answers (decidedCommands).

import assert from "node:assert/strict";
import { test } from "node:test";
import { checksum } from "thug2-level-converter-core/level_port/qb.ts";
import { nameTok, Tok } from "thug2-level-converter-core/level_port/script_port.ts";
import { Translator } from "./thaw_scripts.ts";

// A Translator with only what these rules read: the rest needs THUG2's install.
function translator(): Translator {
    const tr = Object.create(Translator.prototype) as Translator;
    Object.assign(tr, {
        names: new Map<number, string>(),
        nodeClasses: new Map<number, string>(),
        allNodeNames: new Set<number>(),
        where: new Map(),
        nodeFlags: null,
        decidedCommands: new Map(),
        objectIdsMemo: null,
        thug2: { scripts: new Set<number>(), cfuncs: new Set<number>() },
    });
    return tr;
}

const word = (tr: Translator, text: string): Tok => {
    tr.names.set(checksum(text), text);
    return nameTok(checksum(text), 0);
};
const tok = (t: number): Tok => new Tok(t, Buffer.alloc(0), 0);

test("IsCreated reads its first unnamed name: `IsCreated Z_EL rail_446` asks of Z_EL", () => {
    const tr = translator();
    assert.equal(tr.isCreatedTarget([word(tr, "IsCreated"), word(tr, "Z_EL"), word(tr, "rail_446")]), checksum("Z_EL"));
    const named = [word(tr, "IsCreated"), word(tr, "name"), tok(0x07), word(tr, "box")];
    assert.equal(tr.isCreatedTarget(named), checksum("box"));
    assert.equal(tr.isCreatedTarget([word(tr, "IsCreated"), tok(0x2d), word(tr, "node")]), null);
});

test("IsCreated is false for a name no converted node has, kept for a converted node", () => {
    const tr = translator();
    tr.nodeClasses.set(checksum("rail_446"), "railnode");
    tr.allNodeNames.add(checksum("rail_446"));
    tr.allNodeNames.add(checksum("smoke_box")); // (a node of the source's the port hasn't)
    tr.nodeClasses.set(checksum("waypoint_1"), "waypoint");
    const asks = (name: string): boolean | null => tr.decidedTest([word(tr, "IsCreated"), word(tr, name)]);
    assert.equal(asks("Z_EL"), false); // no node, no object of the id
    assert.equal(asks("smoke_box"), false); // not converted: nothing makes it
    assert.equal(asks("waypoint_1"), false); // a class THAW's IsCreated is false for
    assert.equal(asks("rail_446"), null); // asked of the game (IsAlive)
});

test("GetNodeFlag is true when any flag named is on in the level's flags", () => {
    const tr = translator();
    tr.nodeFlags = new Map([[checksum("FLAG_B"), true]]);
    assert.equal(tr.decidedTest([word(tr, "GetNodeFlag"), word(tr, "FLAG_A")]), false);
    assert.equal(tr.decidedTest([word(tr, "GetNodeFlag"), word(tr, "FLAG_A"), word(tr, "FLAG_B")]), true);
    tr.nodeFlags = null;
    assert.equal(tr.decidedTest([word(tr, "GetNodeFlag"), word(tr, "FLAG_B")]), null);
});

test("a script that only answers a test is that test; a constant answer by command", () => {
    const tr = translator();
    const body = [
        tok(0x01),
        tok(0x25),
        word(tr, "GetNodeFlag"),
        word(tr, "TOD_NightOn_01"),
        tok(0x01),
        tok(0x29),
        word(tr, "true"),
        tok(0x01),
        tok(0x26),
        tok(0x01),
        tok(0x29),
        word(tr, "FALSE"),
        tok(0x01),
        tok(0x28),
        tok(0x01),
    ];
    const script = checksum("tod_manager_is_night");
    tr.where.set(script, { scripts: new Map([[script, body]]) } as never);
    const test = tr.predicateTest(script)!;
    assert.deepEqual(
        test.map((t) => tr.names.get(t.name()!)),
        ["GetNodeFlag", "TOD_NightOn_01"],
    );
    tr.decidedCommands = new Map([[checksum("GMan_HasActiveGoals"), false]]);
    assert.equal(tr.decidedTest([word(tr, "GMan_HasActiveGoals")]), false);
});
