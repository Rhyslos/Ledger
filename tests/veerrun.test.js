// How Ledger reads the veer command's output and finds Veer's tests and project folder.
// The outputs here are what Veer 0.9 and 0.10 really print. Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseVeerCheck, veerSeverity, veerCheckSummary, parseVeerTests, veerFailure, veerTestsIn, veerFolders, veerRoot, veerLibraryFolder, veerRel, pickVeer, VEER_OWN, VEER_MISSING } from "../src/veer.js";
import { ansiToHtml } from "../src/ansi.js";

// ---------- veer check --json ----------
const CHECK = `[
  {"file": "main.vr", "line": 2, "column": 1, "message": "Veer doesn't know \`nope\`. A variable is made with its type first, as in \`int nope: 0;\`."},
  {"file": "main.vr", "line": 3, "column": 8, "message": "\`x\` is an \`int\`, but \`\\"a\\"\` is text. Give it an \`int\` instead, like \`3\`."},
  {"file": "sub/hero.vr", "line": 4, "column": 1, "message": "Veer doesn't know \`foo\`. A variable is made with its type first, as in \`int foo: 0;\`."}
]
`;

test("veer check --json: each mistake with its file, line, column and message", () => {
  const list = parseVeerCheck(CHECK);
  assert.equal(list.length, 3);
  assert.deepEqual(list[1], { kind: "mistake", file: "main.vr", line: 3, column: 8, message: '`x` is an `int`, but `"a"` is text. Give it an `int` instead, like `3`.' });
  assert.equal(list[2].file, "sub/hero.vr");
});

test("veer check --json: no mistakes is an empty list, not a failure", () => {
  assert.deepEqual(parseVeerCheck("[]\n"), []);
});

test("veer check --json: output that isn't the list gives null, so old problems stay", () => {
  assert.equal(parseVeerCheck(""), null);
  assert.equal(parseVeerCheck("There's no file called missing.vr.\n"), null);
  assert.equal(parseVeerCheck("[ broken"), null);
  assert.equal(parseVeerCheck('{"file": "a.vr"}'), null);
});

test("veer check --json: odd entries are skipped and lines start at 1", () => {
  const list = parseVeerCheck('[{"file": "./a.vr", "line": 0, "column": "x", "message": "m"}, {"line": 2}, null]');
  assert.deepEqual(list, [{ kind: "mistake", file: "a.vr", line: 1, column: 1, message: "m" }]);
});

// Veer 0.10 gives every entry a kind: "mistake" or "hint".
const CHECK_010 = `[
  {"kind": "hint", "file": "main.vr", "line": 2, "column": 16, "message": "\`hp..0\` is worked out, so it counts up, and is empty whenever \`hp\` is above 0. To count down, write \`hp..0 by -1\`; to count up and not see this again, write \`hp..0 by 1\`."},
  {"kind": "mistake", "file": "main.vr", "line": 3, "column": 1, "message": "Veer doesn't know a method called \`prnt\`. Check its spelling, or write the method: \`method prnt() { … }\`."}
]
`;

test("veer check --json (0.10): hints and mistakes are told apart", () => {
  const list = parseVeerCheck(CHECK_010);
  assert.deepEqual(list.map((m) => m.kind), ["hint", "mistake"]);
  assert.equal(list[0].line, 2);
  assert.equal(list[0].column, 16);
  // An unknown kind from a newer Veer is taken as a mistake, the safe side.
  assert.equal(parseVeerCheck('[{"kind": "something new", "file": "a.vr", "line": 1, "column": 1, "message": "m"}]')[0].kind, "mistake");
});

test("veer check --json (0.20): the hint on `??` after a key goes to Problems with the way to write it", () => {
  const list = parseVeerCheck(String.raw`[
  {"kind": "hint", "file": "h.vr", "line": 2, "column": 8, "message": "` + "`prices[\\\"pear\\\"]` stops this piece of code when it's missing: `??` only gives the fallback for an item that holds `nothing`, not for a key that isn't there. Write `prices.get(\\\"pear\\\", 0)` to get the fallback either way." + String.raw`"}
]`);
  assert.equal(list.length, 1);
  assert.deepEqual([list[0].kind, list[0].file, list[0].line, list[0].column], ["hint", "h.vr", 2, 8]);
  assert.match(list[0].message, /Write `prices\.get\("pear", 0\)`/);
});

test("hints show in the lighter info style, mistakes as errors", () => {
  assert.equal(veerSeverity("hint"), 3);
  assert.equal(veerSeverity("mistake"), 1);
  assert.equal(veerSeverity(undefined), 1, "an older Veer's entries are mistakes");
});

test("Check's summary counts mistakes only, and mentions hints", () => {
  const [hint, mistake] = parseVeerCheck(CHECK_010);
  assert.deepEqual(veerCheckSummary([], "main.vr"), { panel: false, text: "No mistakes in main.vr." });
  assert.deepEqual(veerCheckSummary([hint], "main.vr"), { panel: true, text: "No mistakes in main.vr, but 1 hint to look at in Problems." });
  assert.deepEqual(veerCheckSummary([hint, mistake], "main.vr"), { panel: true, text: "1 mistake in main.vr, and 1 hint." });
  assert.deepEqual(veerCheckSummary([mistake, mistake], "main.vr"), { panel: true, text: "2 mistakes in main.vr." });
});

// ---------- veer test ----------
const TESTS = `sub/hero.vr:
  passed: a hero can't go below 0 hp (line 5)
  failed: a hit takes hp away (line 10)
    | hp is 7
    sub/hero.vr, line 14: \`h.hp == 6\` should be true here, but h.hp is 7.

2 tests: 1 passed, 1 failed.
`;

test("veer test: passed and failed, with what was printed and where it went wrong", () => {
  const [f] = parseVeerTests(TESTS);
  assert.equal(f.file, "sub/hero.vr");
  assert.deepEqual(f.mistakes, []);
  assert.equal(f.tests.length, 2);
  assert.deepEqual(f.tests[0], { name: "a hero can't go below 0 hp", line: 5, passed: true, printed: [], message: "", at: null });
  const t = f.tests[1];
  assert.equal(t.passed, false);
  assert.equal(t.line, 10);
  assert.deepEqual(t.printed, ["hp is 7"]);
  assert.deepEqual(t.at, { file: "sub/hero.vr", line: 14 });
  assert.equal(t.message, "`h.hp == 6` should be true here, but h.hp is 7.");
  assert.equal(veerFailure(t), "| hp is 7\n`h.hp == 6` should be true here, but h.hp is 7.");
});

test("veer test: problems while running, a test that never ends, and brackets in a name", () => {
  const out = `t.vr:
  failed: runtime problem (line 2)
    t.vr, line 4: n is nothing, so 1 can't be added to it. Give n a value first, or ask before using it: \`is n != nothing? then { … }\`.
  failed: waits for ever (line 6)
    t.vr: The test was still running after 600 seconds of game time, so it was stopped. Make sure what it waits for can happen sooner.
  failed: says (line 3) in name (line 9)
    | one
    | two
    t.vr, line 12: one isn't two

3 tests: 0 passed, 3 failed.
`;
  const [f] = parseVeerTests(out);
  assert.deepEqual(f.tests.map((t) => [t.name, t.line]), [["runtime problem", 2], ["waits for ever", 6], ["says (line 3) in name", 9]]);
  assert.deepEqual(f.tests[0].at, { file: "t.vr", line: 4 });
  assert.equal(f.tests[1].at, null);
  assert.match(f.tests[1].message, /^The test was still running after 600 seconds/);
  assert.deepEqual(f.tests[2].printed, ["one", "two"]);
  assert.equal(f.tests[2].message, "one isn't two");
});

test("veer test: a file with mistakes runs none of its tests", () => {
  const out = `more/broken.vr:
  more/broken.vr, line 1: Veer doesn't know \`nope\`. A variable is made with its type first, as in \`int nope: 0;\`.
  Nothing was run.
more/ok.vr:
  passed: sums (line 1)

1 test: 1 passed, and 1 file with mistakes didn't run.
`;
  const [broken, ok] = parseVeerTests(out);
  assert.equal(broken.tests.length, 0);
  assert.deepEqual(broken.mistakes, [{ file: "more/broken.vr", line: 1, message: "Veer doesn't know `nope`. A variable is made with its type first, as in `int nope: 0;`." }]);
  assert.equal(ok.file, "more/ok.vr");
  assert.equal(ok.tests[0].passed, true);
});

test("veer test: a folder run's ./ is dropped, Windows line endings are fine, and no tests is empty", () => {
  const [f] = parseVeerTests("./sub/hero.vr:\r\n  passed: x (line 1)\r\n\r\n1 test: 1 passed.\r\n");
  assert.equal(f.file, "sub/hero.vr");
  assert.equal(f.tests[0].name, "x");
  const [none] = parseVeerTests("none.vr:\n  No tests here. Write one with `test \"what it shows\" { … }`, then run `veer test` again.\n\n0 tests: 0 passed.\n");
  assert.deepEqual(none.tests, []);
  assert.deepEqual(none.mistakes, []);
  assert.deepEqual(parseVeerTests("There's no file called missing.vr.\n"), []);
  assert.deepEqual(parseVeerTests(""), []);
});

// ---------- finding tests ----------
test("finding tests: each test block's name and line", () => {
  const src = `export module Hero {
    has { int hp: 10; }
}
-- test "not a test" { }
test "a hero can't go below 0 hp" {
    assert true;
}
  test "with a \\"quote\\"" { assert true; }
print("test \\"x\\"");
end
`;
  assert.deepEqual(veerTestsIn(src), [
    { name: "a hero can't go below 0 hp", line: 4 },
    { name: 'with a "quote"', line: 7 },
  ]);
  assert.deepEqual(veerTestsIn(""), []);
  assert.deepEqual(veerTestsIn("tests: 3;\ntest nameless { }\nend\n"), []);
});

// ---------- the project folder ----------
test("project folder: the nearest folder up with a main.vr", () => {
  assert.deepEqual(veerFolders("C:/game/sub/hero.vr"), ["C:/game/sub", "C:/game", "C:/"]);
  assert.deepEqual(veerFolders("/home/me/game/main.vr"), ["/home/me/game", "/home/me", "/home", "/"]);
  assert.deepEqual(veerFolders("C:\\game\\hero.vr"), ["C:/game", "C:/"]);
  const mains = new Set(["C:/game"]);
  assert.equal(veerRoot("C:/game/sub/deep/hero.vr", (d) => mains.has(d)), "C:/game");
  assert.equal(veerRoot("C:/game/main.vr", (d) => mains.has(d)), "C:/game");
  // A project inside a project: the nearest main.vr wins, as in Veer.
  mains.add("C:/game/tools");
  assert.equal(veerRoot("C:/game/tools/x.vr", (d) => mains.has(d)), "C:/game/tools");
});

test("project folder: a library's files (Veer 0.25) are the game's around them, as Veer names them", () => {
  const mains = new Set(["C:/game", "C:/game/libraries/veer-kit", "C:/game/libraries/maths-kit", "/home/me/game", "/home/me/game/libraries/kit"]);
  const has = (d) => mains.has(d);
  assert.equal(veerRoot("C:/game/libraries/veer-kit/main.vr", has), "C:/game", "the library's own main.vr");
  assert.equal(veerRoot("C:/game/libraries/veer-kit/parts/frame.vr", has), "C:/game", "a file deeper in the library");
  assert.equal(veerRoot("C:/game/libraries/maths-kit/main.vr", has), "C:/game");
  assert.equal(veerRoot("/home/me/game/libraries/kit/main.vr", has), "/home/me/game");
  assert.equal(veerRel("C:/game", "C:/game/libraries/veer-kit/parts/frame.vr"), "libraries/veer-kit/parts/frame.vr", "named from the game, as veer check is given it");
  // A library being written on its own, outside any game, is a project of its own.
  assert.equal(veerRoot("C:/work/libraries/kit/main.vr", (d) => d === "C:/work/libraries/kit"), "C:/work/libraries/kit");
  assert.equal(veerRoot("C:/kit/main.vr", (d) => d === "C:/kit"), "C:/kit");
  // A drive's top folder holding the game.
  assert.equal(veerRoot("C:/libraries/kit/a.vr", (d) => d === "C:/" || d === "C:/libraries/kit"), "C:/");
  // Only a folder called libraries: a game inside a game stays its own.
  assert.equal(veerRoot("C:/game/tools/main.vr", (d) => d === "C:/game" || d === "C:/game/tools"), "C:/game/tools");
});

test("explorer: a Veer game's libraries folder, and each library in it (Veer 0.25)", () => {
  const has = (d) => d === "C:/game";
  assert.equal(veerLibraryFolder("C:/game/libraries", has), "libraries");
  assert.equal(veerLibraryFolder("C:/game/libraries/veer-kit", has), "library");
  assert.equal(veerLibraryFolder("C:\\game\\libraries\\veer-kit\\", has), "library");
  assert.equal(veerLibraryFolder("C:/game/libraries/veer-kit/parts", has), null, "a folder inside a library is a plain folder");
  assert.equal(veerLibraryFolder("C:/web/libraries", () => false), null, "a libraries folder with no main.vr beside it isn't Veer's");
  assert.equal(veerLibraryFolder("C:/web/libraries/x", () => false), null);
  assert.equal(veerLibraryFolder("C:/game/tools", has), null);
});

test("project folder: with no main.vr anywhere, the file's own folder", () => {
  assert.equal(veerRoot("C:/scratch/try.vr", () => false), "C:/scratch");
  assert.equal(veerRoot("C:/try.vr", () => false), "C:/");
});

test("paths given to veer are from the project folder", () => {
  assert.equal(veerRel("C:/game", "C:/game/sub/hero.vr"), "sub/hero.vr");
  assert.equal(veerRel("C:/Game/", "c:/game/main.vr"), "main.vr");
  assert.equal(veerRel("C:/", "C:/try.vr"), "try.vr");
  assert.equal(veerRel("C:/other", "C:/game/main.vr"), "C:/game/main.vr");
});

// ---------- which veer ----------
test("which veer: Settings first, then the one Ledger installed, then PATH", () => {
  assert.equal(pickVeer("D:/tools/veer.exe", "C:/Ledger/veer/veer.exe"), "D:/tools/veer.exe");
  assert.equal(pickVeer("  ", "C:/Ledger/veer/veer.exe"), "C:/Ledger/veer/veer.exe");
  assert.equal(pickVeer("", null), "veer");
  assert.equal(pickVeer(undefined, null), "veer");
  assert.equal(VEER_OWN(true), "veer/veer.exe");
  assert.equal(VEER_OWN(false), "veer/veer");
  assert.match(VEER_MISSING, /github\.com\/Rhyslos\/veer\/releases/);
  assert.match(VEER_MISSING, /Settings › Veer/);
});

// ---------- links in the output ----------
test("places Veer names in its output are links", () => {
  const html = ansiToHtml("    sub/hero.vr, line 14: `h.hp == 6` should be true here, but h.hp is 7.");
  assert.match(html, /<a data-file="sub\/hero.vr" data-line="14" data-col="1" tabindex="0">sub\/hero.vr, line 14<\/a>: `h.hp == 6`/);
  assert.match(ansiToHtml("q.vr, line 2: `n == 4` should be true here, but n is 3."), /data-file="q.vr" data-line="2"/);
  // Not Veer: left as it was.
  assert.doesNotMatch(ansiToHtml("the river, line 2"), /<a /);
  // Veer 0.10: without strict, a problem while the game runs is shown as it happens, and the game goes on.
  assert.match(ansiToHtml("enemies/goblin.vr, line 3: lives is nothing, so 1 can't be taken from it."), /data-file="enemies\/goblin.vr" data-line="3"/);
});
