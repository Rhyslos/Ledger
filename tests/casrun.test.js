// How Ledger reads the cas command's output and finds Cas's tests and project folder.
// The outputs here are what Cas 0.9 and 0.10 really print. Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCasCheck, casSeverity, casCheckSummary, parseCasTests, casFailure, casTestsIn, casFolders, casRoot, casLibraryFolder, casRel, pickCas, CAS_OWN, CAS_MISSING } from "../src/cas.js";
import { ansiToHtml } from "../src/ansi.js";

// ---------- cas check --json ----------
const CHECK = `[
  {"file": "main.cas", "line": 2, "column": 1, "message": "Cas doesn't know \`nope\`. A variable is made with its type first, as in \`int nope: 0;\`."},
  {"file": "main.cas", "line": 3, "column": 8, "message": "\`x\` is an \`int\`, but \`\\"a\\"\` is text. Give it an \`int\` instead, like \`3\`."},
  {"file": "sub/hero.cas", "line": 4, "column": 1, "message": "Cas doesn't know \`foo\`. A variable is made with its type first, as in \`int foo: 0;\`."}
]
`;

test("cas check --json: each mistake with its file, line, column and message", () => {
  const list = parseCasCheck(CHECK);
  assert.equal(list.length, 3);
  assert.deepEqual(list[1], { kind: "mistake", file: "main.cas", line: 3, column: 8, message: '`x` is an `int`, but `"a"` is text. Give it an `int` instead, like `3`.' });
  assert.equal(list[2].file, "sub/hero.cas");
});

test("cas check --json: no mistakes is an empty list, not a failure", () => {
  assert.deepEqual(parseCasCheck("[]\n"), []);
});

test("cas check --json: output that isn't the list gives null, so old problems stay", () => {
  assert.equal(parseCasCheck(""), null);
  assert.equal(parseCasCheck("There's no file called missing.cas.\n"), null);
  assert.equal(parseCasCheck("[ broken"), null);
  assert.equal(parseCasCheck('{"file": "a.cas"}'), null);
});

test("cas check --json: odd entries are skipped and lines start at 1", () => {
  const list = parseCasCheck('[{"file": "./a.cas", "line": 0, "column": "x", "message": "m"}, {"line": 2}, null]');
  assert.deepEqual(list, [{ kind: "mistake", file: "a.cas", line: 1, column: 1, message: "m" }]);
});

// Cas 0.10 gives every entry a kind: "mistake" or "hint".
const CHECK_010 = `[
  {"kind": "hint", "file": "main.cas", "line": 2, "column": 16, "message": "\`hp..0\` is worked out, so it counts up, and is empty whenever \`hp\` is above 0. To count down, write \`hp..0 by -1\`; to count up and not see this again, write \`hp..0 by 1\`."},
  {"kind": "mistake", "file": "main.cas", "line": 3, "column": 1, "message": "Cas doesn't know a method called \`prnt\`. Check its spelling, or write the method: \`method prnt() { … }\`."}
]
`;

test("cas check --json (0.10): hints and mistakes are told apart", () => {
  const list = parseCasCheck(CHECK_010);
  assert.deepEqual(list.map((m) => m.kind), ["hint", "mistake"]);
  assert.equal(list[0].line, 2);
  assert.equal(list[0].column, 16);
  // An unknown kind from a newer Cas is taken as a mistake, the safe side.
  assert.equal(parseCasCheck('[{"kind": "something new", "file": "a.cas", "line": 1, "column": 1, "message": "m"}]')[0].kind, "mistake");
});

test("cas check --json (0.20): the hint on `??` after a key goes to Problems with the way to write it", () => {
  const list = parseCasCheck(String.raw`[
  {"kind": "hint", "file": "h.cas", "line": 2, "column": 8, "message": "` + "`prices[\\\"pear\\\"]` stops this piece of code when it's missing: `??` only gives the fallback for an item that holds `nothing`, not for a key that isn't there. Write `prices.get(\\\"pear\\\", 0)` to get the fallback either way." + String.raw`"}
]`);
  assert.equal(list.length, 1);
  assert.deepEqual([list[0].kind, list[0].file, list[0].line, list[0].column], ["hint", "h.cas", 2, 8]);
  assert.match(list[0].message, /Write `prices\.get\("pear", 0\)`/);
});

test("hints show in the lighter info style, mistakes as errors", () => {
  assert.equal(casSeverity("hint"), 3);
  assert.equal(casSeverity("mistake"), 1);
  assert.equal(casSeverity(undefined), 1, "an older Cas's entries are mistakes");
});

test("Check's summary counts mistakes only, and mentions hints", () => {
  const [hint, mistake] = parseCasCheck(CHECK_010);
  assert.deepEqual(casCheckSummary([], "main.cas"), { panel: false, text: "No mistakes in main.cas." });
  assert.deepEqual(casCheckSummary([hint], "main.cas"), { panel: true, text: "No mistakes in main.cas, but 1 hint to look at in Problems." });
  assert.deepEqual(casCheckSummary([hint, mistake], "main.cas"), { panel: true, text: "1 mistake in main.cas, and 1 hint." });
  assert.deepEqual(casCheckSummary([mistake, mistake], "main.cas"), { panel: true, text: "2 mistakes in main.cas." });
});

// ---------- cas test ----------
const TESTS = `sub/hero.cas:
  passed: a hero can't go below 0 hp (line 5)
  failed: a hit takes hp away (line 10)
    | hp is 7
    sub/hero.cas, line 14: \`h.hp == 6\` should be true here, but h.hp is 7.

2 tests: 1 passed, 1 failed.
`;

test("cas test: passed and failed, with what was printed and where it went wrong", () => {
  const [f] = parseCasTests(TESTS);
  assert.equal(f.file, "sub/hero.cas");
  assert.deepEqual(f.mistakes, []);
  assert.equal(f.tests.length, 2);
  assert.deepEqual(f.tests[0], { name: "a hero can't go below 0 hp", line: 5, passed: true, printed: [], warnings: [], message: "", at: null });
  const t = f.tests[1];
  assert.equal(t.passed, false);
  assert.equal(t.line, 10);
  assert.deepEqual(t.printed, ["hp is 7"]);
  assert.deepEqual(t.at, { file: "sub/hero.cas", line: 14 });
  assert.equal(t.message, "`h.hp == 6` should be true here, but h.hp is 7.");
  assert.equal(casFailure(t), "| hp is 7\n`h.hp == 6` should be true here, but h.hp is 7.");
});

test("cas test: problems while running, a test that never ends, and brackets in a name", () => {
  const out = `t.cas:
  failed: runtime problem (line 2)
    t.cas, line 4: n is nothing, so 1 can't be added to it. Give n a value first, or ask before using it: \`is n != nothing? then { … }\`.
  failed: waits for ever (line 6)
    t.cas: The test was still running after 600 seconds of game time, so it was stopped. Make sure what it waits for can happen sooner.
  failed: says (line 3) in name (line 9)
    | one
    | two
    t.cas, line 12: one isn't two

3 tests: 0 passed, 3 failed.
`;
  const [f] = parseCasTests(out);
  assert.deepEqual(f.tests.map((t) => [t.name, t.line]), [["runtime problem", 2], ["waits for ever", 6], ["says (line 3) in name", 9]]);
  assert.deepEqual(f.tests[0].at, { file: "t.cas", line: 4 });
  assert.equal(f.tests[1].at, null);
  assert.match(f.tests[1].message, /^The test was still running after 600 seconds/);
  assert.deepEqual(f.tests[2].printed, ["one", "two"]);
  assert.equal(f.tests[2].message, "one isn't two");
});

test("cas test: a file with mistakes runs none of its tests", () => {
  const out = `more/broken.cas:
  more/broken.cas, line 1: Cas doesn't know \`nope\`. A variable is made with its type first, as in \`int nope: 0;\`.
  Nothing was run.
more/ok.cas:
  passed: sums (line 1)

1 test: 1 passed, and 1 file with mistakes didn't run.
`;
  const [broken, ok] = parseCasTests(out);
  assert.equal(broken.tests.length, 0);
  assert.deepEqual(broken.mistakes, [{ file: "more/broken.cas", line: 1, message: "Cas doesn't know `nope`. A variable is made with its type first, as in `int nope: 0;`." }]);
  assert.equal(ok.file, "more/ok.cas");
  assert.equal(ok.tests[0].passed, true);
});

test("cas test: a folder run's ./ is dropped, Windows line endings are fine, and no tests is empty", () => {
  const [f] = parseCasTests("./sub/hero.cas:\r\n  passed: x (line 1)\r\n\r\n1 test: 1 passed.\r\n");
  assert.equal(f.file, "sub/hero.cas");
  assert.equal(f.tests[0].name, "x");
  const [none] = parseCasTests("none.cas:\n  No tests here. Write one with `test \"what it shows\" { … }`, then run `cas test` again.\n\n0 tests: 0 passed.\n");
  assert.deepEqual(none.tests, []);
  assert.deepEqual(none.mistakes, []);
  assert.deepEqual(parseCasTests("There's no file called missing.cas.\n"), []);
  assert.deepEqual(parseCasTests(""), []);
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
  assert.deepEqual(casTestsIn(src), [
    { name: "a hero can't go below 0 hp", line: 4 },
    { name: 'with a "quote"', line: 7 },
  ]);
  assert.deepEqual(casTestsIn(""), []);
  assert.deepEqual(casTestsIn("tests: 3;\ntest nameless { }\nend\n"), []);
});

// ---------- the project folder ----------
test("project folder: the nearest folder up with a main.cas", () => {
  assert.deepEqual(casFolders("C:/game/sub/hero.cas"), ["C:/game/sub", "C:/game", "C:/"]);
  assert.deepEqual(casFolders("/home/me/game/main.cas"), ["/home/me/game", "/home/me", "/home", "/"]);
  assert.deepEqual(casFolders("C:\\game\\hero.cas"), ["C:/game", "C:/"]);
  const mains = new Set(["C:/game"]);
  assert.equal(casRoot("C:/game/sub/deep/hero.cas", (d) => mains.has(d)), "C:/game");
  assert.equal(casRoot("C:/game/main.cas", (d) => mains.has(d)), "C:/game");
  // A project inside a project: the nearest main.cas wins, as in Cas.
  mains.add("C:/game/tools");
  assert.equal(casRoot("C:/game/tools/x.cas", (d) => mains.has(d)), "C:/game/tools");
});

test("project folder: a library's files (Cas 0.25) are the game's around them, as Cas names them", () => {
  const mains = new Set(["C:/game", "C:/game/libraries/cas-kit", "C:/game/libraries/maths-kit", "/home/me/game", "/home/me/game/libraries/kit"]);
  const has = (d) => mains.has(d);
  assert.equal(casRoot("C:/game/libraries/cas-kit/main.cas", has), "C:/game", "the library's own main.cas");
  assert.equal(casRoot("C:/game/libraries/cas-kit/parts/frame.cas", has), "C:/game", "a file deeper in the library");
  assert.equal(casRoot("C:/game/libraries/maths-kit/main.cas", has), "C:/game");
  assert.equal(casRoot("/home/me/game/libraries/kit/main.cas", has), "/home/me/game");
  assert.equal(casRel("C:/game", "C:/game/libraries/cas-kit/parts/frame.cas"), "libraries/cas-kit/parts/frame.cas", "named from the game, as cas check is given it");
  // A library being written on its own, outside any game, is a project of its own.
  assert.equal(casRoot("C:/work/libraries/kit/main.cas", (d) => d === "C:/work/libraries/kit"), "C:/work/libraries/kit");
  assert.equal(casRoot("C:/kit/main.cas", (d) => d === "C:/kit"), "C:/kit");
  // A drive's top folder holding the game.
  assert.equal(casRoot("C:/libraries/kit/a.cas", (d) => d === "C:/" || d === "C:/libraries/kit"), "C:/");
  // Only a folder called libraries: a game inside a game stays its own.
  assert.equal(casRoot("C:/game/tools/main.cas", (d) => d === "C:/game" || d === "C:/game/tools"), "C:/game/tools");
});

test("explorer: a Cas game's libraries folder, and each library in it (Cas 0.25)", () => {
  const has = (d) => d === "C:/game";
  assert.equal(casLibraryFolder("C:/game/libraries", has), "libraries");
  assert.equal(casLibraryFolder("C:/game/libraries/cas-kit", has), "library");
  assert.equal(casLibraryFolder("C:\\game\\libraries\\cas-kit\\", has), "library");
  assert.equal(casLibraryFolder("C:/game/libraries/cas-kit/parts", has), null, "a folder inside a library is a plain folder");
  assert.equal(casLibraryFolder("C:/web/libraries", () => false), null, "a libraries folder with no main.cas beside it isn't Cas's");
  assert.equal(casLibraryFolder("C:/web/libraries/x", () => false), null);
  assert.equal(casLibraryFolder("C:/game/tools", has), null);
});

test("project folder: with no main.cas anywhere, the file's own folder", () => {
  assert.equal(casRoot("C:/scratch/try.cas", () => false), "C:/scratch");
  assert.equal(casRoot("C:/try.cas", () => false), "C:/");
});

test("paths given to cas are from the project folder", () => {
  assert.equal(casRel("C:/game", "C:/game/sub/hero.cas"), "sub/hero.cas");
  assert.equal(casRel("C:/Game/", "c:/game/main.cas"), "main.cas");
  assert.equal(casRel("C:/", "C:/try.cas"), "try.cas");
  assert.equal(casRel("C:/other", "C:/game/main.cas"), "C:/game/main.cas");
});

// ---------- which cas ----------
test("which cas: Settings first, then the one Ledger installed, then PATH", () => {
  assert.equal(pickCas("D:/tools/cas.exe", "C:/Ledger/cas/cas.exe"), "D:/tools/cas.exe");
  assert.equal(pickCas("  ", "C:/Ledger/cas/cas.exe"), "C:/Ledger/cas/cas.exe");
  assert.equal(pickCas("", null), "cas");
  assert.equal(pickCas(undefined, null), "cas");
  assert.equal(CAS_OWN(true), "cas/cas.exe");
  assert.equal(CAS_OWN(false), "cas/cas");
  assert.match(CAS_MISSING, /github\.com\/Rhyslos\/Cas\/releases/);
  assert.match(CAS_MISSING, /Settings › Cas/);
});

// ---------- links in the output ----------
test("places Cas names in its output are links", () => {
  const html = ansiToHtml("    sub/hero.cas, line 14: `h.hp == 6` should be true here, but h.hp is 7.");
  assert.match(html, /<a data-file="sub\/hero.cas" data-line="14" data-col="1" tabindex="0">sub\/hero.cas, line 14<\/a>: `h.hp == 6`/);
  assert.match(ansiToHtml("q.cas, line 2: `n == 4` should be true here, but n is 3."), /data-file="q.cas" data-line="2"/);
  // Not Cas: left as it was.
  assert.doesNotMatch(ansiToHtml("the river, line 2"), /<a /);
  // Cas 0.10: without strict, a problem while the game runs is shown as it happens, and the game goes on.
  assert.match(ansiToHtml("enemies/goblin.cas, line 3: lives is nothing, so 1 can't be taken from it."), /data-file="enemies\/goblin.cas" data-line="3"/);
});
