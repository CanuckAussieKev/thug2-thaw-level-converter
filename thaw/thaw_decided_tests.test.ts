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

test("the commands called inside an expression are translated as a statement's (round PORTGAP)", () => {
    const tr = translator();
    tr.decidedCommands = new Map([[checksum("GMan_GoalIsActive"), false]]);
    tr.nodeClasses.set(checksum("door_01"), "levelgeometry");
    tr.allNodeNames.add(checksum("door_01"));
    word(tr, "Name");
    word(tr, "IsAlive");
    const P = tok(0x0e);
    const Q = tok(0x0f);
    const text = (toks: readonly Tok[]): string[] =>
        toks.map((t) =>
            t.t === 0x16 ? tr.names.get(t.name()!)! : t.t === 0x17 ? `int ${t.p.readInt32LE(0)}` : `${t.t}`,
        );
    // NOT (GMan_GoalIsActive goal=m_pro): the port's answer, 0
    const decided = [tok(0x39), P, word(tr, "GMan_GoalIsActive"), word(tr, "goal"), tok(0x07), word(tr, "m_pro"), Q];
    assert.deepEqual(text(tr.expressionOperands(decided)), ["57", "14", "int 0", "15"]);
    // (IsCreated door_01 and IsInNodeArray box): IsAlive name=door_01, THUG2's NodeExists
    const both = [
        P,
        word(tr, "IsCreated"),
        word(tr, "door_01"),
        tok(0x33),
        word(tr, "IsInNodeArray"),
        word(tr, "box"),
        Q,
    ];
    assert.deepEqual(text(tr.expressionOperands(both)), [
        "14",
        "IsAlive",
        "Name",
        "7",
        "door_01",
        "51",
        "NodeExists",
        "box",
        "15",
    ]);
    // outside parentheses: as it is (the statement's own translation handles its head)
    const plain = [word(tr, "IsCreated"), word(tr, "door_01")];
    assert.deepEqual(text(tr.expressionOperands(plain)), ["IsCreated", "door_01"]);
});

// (round PORTGAP) `IsCreated <p>` of a parameter the script runs object commands on (THP8's Create_Leaf_FX:
// `if NOT IsCreated <mangled_id>` ... `<mangled_id>:EmitRate`) asks for that object by id: ObjectExists id=<p>
test("IsCreated of a parameter the script addresses as an object is ObjectExists id=<it>", () => {
    const tr = translator();
    const script = checksum("Create_Leaf_FX");
    const param = (name: string): Tok[] => [tok(0x2d), word(tr, name)];
    const body = [
        tok(0x01),
        word(tr, "IsCreated"),
        ...param("mangled_id"),
        tok(0x01),
        ...param("mangled_id"),
        tok(0x42),
        word(tr, "EmitRate"),
        tok(0x01),
    ];
    (tr.where as Map<number, unknown>).set(script, { scripts: new Map([[script, body]]) });
    Object.assign(tr, { translating: script });
    const out = tr.isCreated([word(tr, "IsCreated"), ...param("mangled_id")]);
    assert.deepEqual(
        out?.map((t) => (t.t === 0x16 ? tr.names.get(t.name()!) : t.t)),
        ["ObjectExists", "id", 0x07, 0x2d, "mangled_id"],
    );
    // (a parameter the script doesn't address: left out as before)
    Object.assign(tr, { note: () => {}, passedNames: () => null });
    assert.equal(tr.isCreated([word(tr, "IsCreated"), ...param("other")]), null);
});
