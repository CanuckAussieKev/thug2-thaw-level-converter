// NOT ORIGINAL - tests of the flag rule in thaw_scripts.ts (round THAWDROPS): THAW's SetFlag / UnSetFlag / GetFlag and the
// global flag commands are the statements on the source game's own globals, never THUG2's career flags.

import assert from "node:assert/strict";
import { test } from "node:test";
import { checksum } from "thug2-level-converter-core/level_port/qb.ts";
import { nameTok, Tok } from "thug2-level-converter-core/level_port/script_port.ts";
import { pack } from "thug2-level-converter-core/lib/struct.ts";
import { Translator } from "./thaw_scripts.ts";

// A Translator that only has what the flag rule reads (its names and its scope): the rest needs THUG2's install.
function flags(scope: string): Translator {
    const tr = Object.create(Translator.prototype) as Translator;
    Object.assign(tr, {
        names: new Map<number, string>(),
        flagScope: scope,
        flagNames: new Map<number, string>(),
        leftOut: new Map(),
    });
    for (const text of ["Change", "IsTrue"]) tr.names.set(checksum(text), text);
    return tr;
}

const word = (tr: Translator, text: string): Tok => {
    tr.names.set(checksum(text), text);
    return nameTok(checksum(text), 0);
};
const equals = new Tok(0x07, Buffer.alloc(0), 0);
const int = (n: number): Tok => new Tok(0x17, pack("<i", n), 0);
const shown = (tr: Translator, toks: readonly Tok[]): string =>
    toks
        .map((t) => (t.t === 0x16 ? (tr.names.get(t.name()!) ?? "?") : t.t === 0x07 ? "=" : String(t.p.readInt32LE(0))))
        .join(" ");

test("SetFlag / UnSetFlag are a Change of the game's flag global, GetFlag an IsTrue of it", () => {
    const tr = flags("thaw");
    const flag = word(tr, "FLAG_SPINSIGN");
    const key = word(tr, "flag");
    const set = tr.flagStatement([word(tr, "SetFlag"), key, equals, flag]);
    assert.equal(shown(tr, set!), "Change thaw_flag_FLAG_SPINSIGN = 1");
    const unset = tr.flagStatement([word(tr, "UnSetFlag"), key, equals, flag]);
    assert.equal(shown(tr, unset!), "Change thaw_flag_FLAG_SPINSIGN = 0");
    const get = tr.flagStatement([word(tr, "GetFlag"), key, equals, flag]);
    assert.equal(shown(tr, get!), "IsTrue thaw_flag_FLAG_SPINSIGN");
    assert.deepEqual([...tr.flagNames.values()], ["thaw_flag_FLAG_SPINSIGN"]);
});

test("a global flag is the game's gflag, a numbered flag its number, another game its own scope", () => {
    const tr = flags("thpg");
    const out = tr.flagStatement([word(tr, "SetGlobalFlag"), word(tr, "flag"), equals, int(7)]);
    assert.equal(shown(tr, out!), "Change thpg_gflag_7 = 1");
});

test("a flag named at run time is left out and counted", () => {
    const tr = flags("thaw");
    const note: string[] = [];
    tr.note = (reason: string): void => {
        note.push(reason);
    };
    const param = [new Tok(0x2d, Buffer.alloc(0), 0), word(tr, "which")];
    assert.equal(tr.flagStatement([word(tr, "SetFlag"), word(tr, "flag"), equals, ...param]), null);
    assert.deepEqual(note, ["flag named at run time: SetFlag"]);
});
