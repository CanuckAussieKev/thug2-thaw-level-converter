// NOT ORIGINAL - THAW PC's answers to its scripts' platform tests (round PLATFORMTESTS, port decision D-157): a fact table
// of THAW's reference build, given to THAW's level translations (thaw_scripts.ts portScripts; core
// TranslatorOptions.platform, level_port/platform_tests.ts).
//
// The reference build's CFunction table (the name / function pairs around 0x00730C90):
// - its platform setting 0x008A9570 is 7 on PC (written at start, 0x006283A7 `mov [0x008A9570], 7`);
// - IsPS2 0x0048BDE0: the setting is 1, 2 or 3 - false;
// - IsNGC 0x0048BE00: the setting is 5 - false;
// - IsXBOX 0x0048BE10: the setting is 4 - false (THUG2's answers true);
// - IsPC 0x0048BE20: the setting is 7 - true (THUG2 has no IsPC);
// - IsWIN32 0x0048BE40: the setting is 8 - false;
// - GetPlatform 0x0048BE50: platform=<the setting's name>, its table 0x0048BF08 giving 7 pc (0x45A2A414);
// - IsPal 0x0047BA20: the language setting 0x008A9568 isn't 2 (English) - THUG2's own IsPal test.

import type { PlatformAnswers } from "thug2-level-converter-core/level_port/platform_tests.ts";

export const THAW_PLATFORM: PlatformAnswers = {
    IsPS2: false,
    IsNGC: false,
    IsXBOX: false,
    IsPC: true,
    IsWIN32: false,
    GetPlatform: { platform: "pc" },
    IsPal: "thug2",
};
