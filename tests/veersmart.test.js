// Veer's smart editing (Veer 0.14's `veer info` and `veer format`): reading the JSON, finding the
// name at a place, its kind and type for hover, suggestions after a dot, renaming everywhere, and
// format's mistakes. tests/fixtures/veer-info-main.json is what Veer 0.14 wrote for
// tests/fixtures/veer-project/main.vr (with its tools cut down to a few). When veer can be found
// (VEER=path/to/veer npm test), the last tests run it for real: a rename across both files must
// leave the program printing exactly the same, and format must leave a file with mistakes alone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, cpSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { EditorState } from "@codemirror/state";
import { CompletionContext } from "@codemirror/autocomplete";
import {
  parseVeerInfo, isOldVeerAnswer, unitCol, letterCol, nameAt, placesOf, usedElsewhere, describe, whereIs, definitionMarkdown,
  toolMarkdown, typeBase, resolveChain, paramNames, dotSuggestions, namesHere, toolAfter, renameProblem, renamePlaces,
  parseFormatMistakes, isVeerName, VEER_WORDS, VEER_UPDATE, VEER_SMART_FROM,
} from "../src/veerinfo.js";
import { veerComplete, setVeerSmart, veerVersion, compareVersions } from "../src/veer.js";

const RAW = readFileSync(new URL("./fixtures/veer-info-main.json", import.meta.url), "utf8");
const INFO = parseVeerInfo(RAW);
const def = (name, kind) => INFO.definitions.find((d) => d.name === name && (!kind || d.kind === kind));

// ---------- reading veer info ----------
test("veer info: the JSON is read with its definitions, uses, files and tools", () => {
  assert.ok(INFO);
  assert.equal(INFO.veer, "0.14.0");
  assert.deepEqual(INFO.files, ["main.vr", "enemies.vr"]);
  assert.equal(INFO.definitions.length, 18);
  assert.equal(INFO.uses.length, 26);
  assert.equal(INFO.byId.get(6).name, "hp");
  assert.ok(INFO.tools.some((t) => t.type === "Array" && t.name === "find"));
});

test("veer info: what isn't its JSON gives null (an older Veer, a crash, another format)", () => {
  assert.equal(parseVeerInfo(""), null);
  assert.equal(parseVeerInfo("Veer doesn't know that command.\n\nVeer, a game-first scripting language."), null);
  assert.equal(parseVeerInfo("[]"), null);
  assert.equal(parseVeerInfo('{"format": 2, "definitions": [], "uses": []}'), null, "a format Ledger doesn't know");
  assert.equal(parseVeerInfo('{"format": 1}'), null);
  assert.equal(parseVeerInfo('{"format": 1, "definitions": [], "uses": [] '), null, "cut short");
});

test("veer info: odd entries are left out, and uses of unknown definitions too", () => {
  const info = parseVeerInfo(JSON.stringify({ format: 1, definitions: [{ id: 0, name: "x", kind: "variable", type: "int", file: ".\\a.vr", line: 1, column: 5, endColumn: 6, visible: { file: "a.vr", from: 1, to: 2 }, inside: null }, null, { id: 1 }], uses: [{ file: "a.vr", line: 2, column: 1, length: 1, definition: 0 }, { file: "a.vr", line: 2, column: 3, length: 1, definition: 9 }, "x"], tools: [null, { name: "x" }], newField: true }));
  assert.equal(info.definitions.length, 1);
  assert.equal(info.definitions[0].file, "a.vr");
  assert.equal(info.uses.length, 1);
  assert.deepEqual(info.tools, []);
});

test("veer info: random garbage and cut-short JSON never throw (fuzz)", () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  for (let i = 0; i < 400; i++) {
    const cut = RAW.slice(0, Math.floor(rnd() * RAW.length));
    const noisy = [...RAW].map((c) => (rnd() < 0.002 ? String.fromCharCode(32 + Math.floor(rnd() * 90)) : c)).join("");
    for (const t of [cut, noisy]) {
      const info = parseVeerInfo(t);
      if (info) { nameAt(info, "main.vr", 12, 3); resolveChain(info, "main.vr", 12, ["goblin"]); namesHere(info, "main.vr", 12); }
    }
  }
});

test("an older Veer's answer is recognised, and 0.14 is the first with info and format", () => {
  assert.ok(isOldVeerAnswer("Veer doesn't know that command.\n\nVeer, a game-first scripting language."));
  assert.ok(!isOldVeerAnswer("(standard input), line 1: A `;` is missing at the end of this statement."));
  assert.equal(VEER_SMART_FROM, "0.14.0");
  assert.ok(compareVersions(veerVersion("Veer 0.12.0"), VEER_SMART_FROM) < 0);
  assert.ok(compareVersions(veerVersion("Veer 0.14.0"), VEER_SMART_FROM) >= 0);
  assert.match(VEER_UPDATE, /^Update Veer in Settings › Veer to use this/);
});

// ---------- columns ----------
test("columns: Veer counts letters, the editor UTF-16 units", () => {
  assert.equal(unitCol("int hp: 3;", 5), 4);
  assert.equal(letterCol("int hp: 3;", 4), 5);
  // An emoji is one letter to Veer, two units to the editor.
  const line = 'print("🙂", hp);';
  assert.equal(unitCol(line, 13), 13);
  assert.equal(letterCol(line, 13), 13);
  assert.equal(line.slice(unitCol(line, 12), unitCol(line, 14)), "hp");
  assert.equal(unitCol("ab", 9), 8, "past the end keeps counting");
});

// ---------- finding the name at a place ----------
test("the name at a place: a use points at its definition in another file", () => {
  const hit = nameAt(INFO, "main.vr", 12, 27); // goblin.hp on line 12
  assert.equal(hit.def.name, "hp");
  assert.equal(hit.def.file, "enemies.vr");
  assert.equal(hit.def.line, 5);
  assert.equal(hit.isDefinition, false);
  assert.equal(nameAt(INFO, "main.vr", 12, 28).def.name, "hp", "just after the name counts");
  assert.equal(nameAt(INFO, "main.vr", 3, 5).isDefinition, true);
  assert.equal(nameAt(INFO, "main.vr", 13, 1), null, "print is Veer's, not the program's");
  assert.equal(nameAt(INFO, "./main.vr", 1, 9).def.name, "Goblin");
});

test("every place a name is written, and whether other files can use it", () => {
  const places = placesOf([INFO], def("score"));
  assert.deepEqual(places.map((p) => `${p.line}:${p.column}`), ["3:5", "12:1", "12:12", "13:7"]);
  assert.equal(placesOf([INFO, INFO], def("score")).length, 4, "once each, from two runs");
  assert.equal(usedElsewhere(INFO, def("score")), false);
  assert.equal(usedElsewhere(INFO, def("hp")), true, "a field of an exported module");
  assert.equal(usedElsewhere(INFO, def("damage")), true, "a method's value of an exported module: hit(damage: 2)");
  assert.equal(usedElsewhere(INFO, def("roar")), false);
});

// ---------- hover ----------
test("hover: a name's kind and type, as in `hp — field, int`", () => {
  assert.equal(describe(def("hp")), "hp — field, int");
  assert.equal(describe(def("scores")), "scores — variable, Array(int)");
  assert.equal(describe(def("add")), "add — method, method int(int a, int b)");
  assert.equal(describe(def("Goblin")), "Goblin — module", "no type when it says no more than the kind");
  assert.equal(describe(def("Alert")), "Awake.Alert — option, Mood");
  assert.equal(whereIs(INFO, def("hp")), "Goblin's, in enemies.vr, line 5");
  assert.equal(whereIs(INFO, def("score")), "In main.vr, line 3");
  assert.match(definitionMarkdown(INFO, def("Goblin")), /`Goblin — module`\n\nIn enemies.vr, line 3 \(exported\)/);
});

test("hover: a ready-made tool shows its signature and short help", () => {
  const t = toolAfter(INFO, "main.vr", 13, ["scores"], "count", { line: 13, column: 30 });
  assert.equal(t.signature, "method int count(method bool(T item) rule)");
  const md = toolMarkdown(toolAfter(INFO, "main.vr", 13, ["Maths"], "sqrt"));
  assert.match(md, /```veer\nmethod float sqrt\(float x\)\n```/);
  assert.match(md, /Veer's own tool, on Maths/);
  assert.equal(toolAfter(INFO, "main.vr", 13, ["scores"], "nope"), null);
});

// ---------- suggestions after a dot ----------
test("after goblin. come a Goblin's fields, methods and the state Veer keeps", () => {
  const found = resolveChain(INFO, "main.vr", 13, ["goblin"]);
  const s = dotSuggestions(found);
  assert.deepEqual(s.map((x) => x.label), ["hp", "at", "hit", "state", "stateTime", "stateOrigin"]);
  assert.equal(s.find((x) => x.label === "hit").insert, "hit(${1:damage})");
  assert.equal(s.find((x) => x.label === "hp").detail, "int");
});

test("after scores. come the array tools, after Maths. the Maths tools, after a number the number's", () => {
  assert.deepEqual(dotSuggestions(resolveChain(INFO, "main.vr", 13, ["scores"])).map((x) => x.label).sort(), ["count", "find", "remove"]);
  const find = dotSuggestions(resolveChain(INFO, "main.vr", 13, ["scores"])).find((x) => x.label === "find");
  assert.equal(find.insert, "find(${1:rule})");
  assert.equal(dotSuggestions(resolveChain(INFO, "main.vr", 13, ["scores"])).find((x) => x.label === "remove").insert, "remove(${1})", "two ways to call it: no values filled in");
  assert.deepEqual(dotSuggestions(resolveChain(INFO, "main.vr", 13, ["Maths"])).map((x) => x.label), ["sqrt", "pi"]);
  assert.equal(dotSuggestions(resolveChain(INFO, "main.vr", 13, ["Maths"])).find((x) => x.label === "pi").insert, "pi");
  assert.deepEqual(dotSuggestions(resolveChain(INFO, "main.vr", 13, ["score"])).map((x) => x.label), ["padded"]);
});

test("chains and states: goblin.at. gives Vector3's tools, Mood. and Mood.Awake. their options", () => {
  assert.deepEqual(dotSuggestions(resolveChain(INFO, "main.vr", 13, ["goblin", "at"])).map((x) => x.label), ["x", "length"]);
  assert.deepEqual(dotSuggestions(resolveChain(INFO, "main.vr", 13, ["Mood"])).map((x) => x.label), ["Calm", "Awake"]);
  assert.deepEqual(dotSuggestions(resolveChain(INFO, "main.vr", 13, ["Mood", "Awake"])).map((x) => x.label), ["Alert", "Angry"]);
  assert.deepEqual(dotSuggestions(resolveChain(INFO, "main.vr", 13, ["Vector3"])).map((x) => x.label), ["up"], "the tool box, not a value's tools");
  assert.equal(resolveChain(INFO, "main.vr", 13, ["nobody"]), null);
  assert.equal(resolveChain(INFO, "main.vr", 13, ["goblin", "nope"]), null);
  assert.equal(resolveChain(null, "main.vr", 1, ["x"]), null);
});

test("names in reach: a method's values only inside it, and imported names where they're used", () => {
  const at7 = namesHere(INFO, "main.vr", 7).map((d) => d.name);
  assert.ok(at7.includes("a") && at7.includes("score") && at7.includes("Goblin"));
  const at13 = namesHere(INFO, "main.vr", 13).map((d) => d.name);
  assert.ok(!at13.includes("a"));
  assert.ok(!at13.includes("Calm"), "options come after their state's dot");
});

test("a method's values from its type or signature", () => {
  assert.deepEqual(paramNames("method int(int a, int b)"), ["a", "b"]);
  assert.deepEqual(paramNames("method Array(T) find(method bool(T item) rule)"), ["rule"]);
  assert.deepEqual(paramNames("method()"), []);
  assert.deepEqual(paramNames("async method(float seconds)"), ["seconds"]);
  assert.equal(paramNames("method remove(key k) or remove(T value)"), null);
  assert.equal(paramNames("float x"), null);
  assert.equal(typeBase("Array(Goblin)"), "Array");
  assert.equal(typeBase("method int(int a)"), "");
});

test("the editor's suggestions: smart ones after a dot, Veer's own lists without Veer 0.14", async () => {
  const ctxAt = (text) => new CompletionContext(EditorState.create({ doc: text }), text.length, false);
  setVeerSmart(null);
  const plain = await veerComplete(ctxAt("Maths.sq"));
  assert.ok(plain.options.some((o) => o.label === "sqrt"), "Maths. still works with an older Veer");
  setVeerSmart({ dot: async (ctx, m) => dotSuggestions(resolveChain(INFO, "main.vr", 13, m.text.split(".").slice(0, -1))), names: async () => [{ label: "goblin", detail: "Goblin", kind: "variable" }] });
  const r = await veerComplete(ctxAt("print(goblin.h"));
  assert.equal(r.from, "print(goblin.".length);
  assert.deepEqual(r.options.map((o) => o.label), ["hp", "at", "hit", "state", "stateTime", "stateOrigin"]);
  assert.equal(typeof r.options.find((o) => o.label === "hit").apply, "function", "a method fills in its values");
  const words = await veerComplete(ctxAt("gob"));
  assert.ok(words.options.some((o) => o.label === "goblin"), "the program's own names beside Veer's words");
  assert.ok(words.options.some((o) => o.label === "module"));
  setVeerSmart(null);
});

// ---------- renaming ----------
test("rename: every place in every file, once each", () => {
  const byFile = renamePlaces([INFO], def("hp"));
  assert.deepEqual([...byFile.keys()].sort(), ["enemies.vr", "main.vr"]);
  assert.deepEqual(byFile.get("main.vr").map((p) => `${p.line}:${p.column}`), ["10:29", "12:26"]);
  assert.deepEqual(byFile.get("enemies.vr").map((p) => `${p.line}:${p.column}:${p.length}`), ["5:13:2", "10:9:2"]);
});

test("rename: refuses names Veer doesn't allow, with a way forward", () => {
  assert.match(renameProblem([INFO], def("hp"), "2hp"), /isn't a name Veer allows.*like `bestScore`/);
  assert.match(renameProblem([INFO], def("hp"), "max-hp"), /isn't a name Veer allows/);
  assert.match(renameProblem([INFO], def("hp"), ""), /isn't a name Veer allows/);
  assert.match(renameProblem([INFO], def("hp"), "loop"), /one of Veer's own words.*`myLoop`/);
  assert.match(renameProblem([INFO], def("hp"), "stateTime"), /kept by Veer/);
  assert.ok(isVeerName("_x2") && !isVeerName("blåbær"));
  assert.ok(VEER_WORDS.has("strict") && VEER_WORDS.has("Maths"));
});

test("rename: refuses a name that's already used where this one is", () => {
  assert.match(renameProblem([INFO], def("hp"), "at"), /Goblin already has a field called `at`/);
  assert.match(renameProblem([INFO], def("score"), "scores"), /already a variable in main.vr, line 4/);
  assert.match(renameProblem([INFO], def("a"), "b"), /already a parameter in main.vr, line 6/);
  assert.match(renameProblem([INFO], def("roar"), "hit"), /Boss already has a method called `hit`/, "a module built with like has its parent's too");
  assert.match(renameProblem([INFO], def("Calm"), "Awake"), /Mood already has an option called `Awake`/);
  assert.match(renameProblem([INFO], def("Alert"), "Angry"), /`Awake.Angry`/);
  assert.match(renameProblem([INFO], def("Goblin"), "score"), /already a variable in main.vr/, "an exported name meets the names of a file that imports it");
});

test("rename: a name used in its own place only is fine, and the same name elsewhere doesn't clash", () => {
  assert.equal(renameProblem([INFO], def("hp"), "health"), "");
  assert.equal(renameProblem([INFO], def("a"), "left"), "");
  assert.equal(renameProblem([INFO], def("damage"), "a"), "", "a method's values in different methods can share names");
  assert.equal(renameProblem([INFO], def("Calm"), "Alert"), "", "Alert is Awake's, not Mood's own");
});

// ---------- veer format --stdin ----------
test("format: its mistakes, with their lines", () => {
  const err = "(standard input), line 1: A `;` is missing at the end of this statement. Every statement ends with `;`.\nIt has mistakes, so it was left as it is.\n";
  assert.deepEqual(parseFormatMistakes(err), [{ line: 1, column: 0, message: "A `;` is missing at the end of this statement. Every statement ends with `;`." }]);
  assert.deepEqual(parseFormatMistakes("(standard input), line 2, column 7: Something.\r\n"), [{ line: 2, column: 7, message: "Something." }]);
  assert.deepEqual(parseFormatMistakes(""), []);
  assert.deepEqual(parseFormatMistakes("thread 'main' panicked"), []);
});

// ---------- with veer itself ----------
const VEER = process.env.VEER || "veer";
const version = veerVersion(spawnSync(VEER, ["--version"], { encoding: "utf8" }).stdout || "");
const hasSmart = version && compareVersions(version, VEER_SMART_FROM) >= 0;
const skip = hasSmart ? false : "Veer 0.14 or newer isn't installed here (set VEER to its path to run this)";
const veer = (cwd, args, input) => spawnSync(VEER, args, { cwd, input, encoding: "utf8" });
const project = () => { const d = mkdtempSync(join(tmpdir(), "ledger-veer-")); cpSync(new URL("./fixtures/veer-project/", import.meta.url), d, { recursive: true }); return d; };

test("with veer: the fixture is what veer info writes for it today", { skip }, () => {
  const d = project();
  try {
    const info = parseVeerInfo(veer(d, ["info", "main.vr"]).stdout);
    assert.deepEqual(info.definitions.map((x) => `${x.name}:${x.kind}:${x.type}:${x.file}:${x.line}:${x.column}`), INFO.definitions.map((x) => `${x.name}:${x.kind}:${x.type}:${x.file}:${x.line}:${x.column}`));
    assert.equal(info.uses.length, INFO.uses.length);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("with veer: renaming everywhere (unsaved text through --stdin) keeps what the program prints", { skip }, () => {
  const d = project();
  try {
    const before = veer(d, ["run", "main.vr"]).stdout;
    // enemies.vr as if typed but not saved: an extra blank line at the top moves everything down.
    const edited = "\n" + readFileSync(join(d, "enemies.vr"), "utf8");
    const fileInfo = parseVeerInfo(veer(d, ["info", "--stdin", "enemies.vr"], edited).stdout);
    const hp = nameAt(fileInfo, "enemies.vr", 6, 14).def;
    assert.equal(hp.name, "hp");
    // enemies.vr doesn't import main.vr, so main.vr's run finds the uses there; that run reads
    // enemies.vr from the disk, so the editor saves it first, as Ledger asks to.
    writeFileSync(join(d, "enemies.vr"), edited);
    const mainInfo = parseVeerInfo(veer(d, ["info", "main.vr"]).stdout);
    assert.equal(renameProblem([fileInfo, mainInfo], hp, "health"), "");
    const byFile = renamePlaces([fileInfo, mainInfo], hp);
    assert.deepEqual([...byFile.keys()].sort(), ["enemies.vr", "main.vr"]);
    for (const [file, places] of byFile) {
      const lines = readFileSync(join(d, file), "utf8").split("\n");
      for (const p of [...places].sort((a, b) => b.column - a.column)) {
        const t = lines[p.line - 1], from = unitCol(t, p.column), to = unitCol(t, p.column + p.length);
        assert.equal(t.slice(from, to), "hp");
        lines[p.line - 1] = t.slice(0, from) + "health" + t.slice(to);
      }
      writeFileSync(join(d, file), lines.join("\n"));
    }
    assert.equal(veer(d, ["check", "main.vr"]).status, 0);
    assert.equal(veer(d, ["run", "main.vr"]).stdout, before);
    assert.ok(!readFileSync(join(d, "enemies.vr"), "utf8").includes("hp"));
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("with veer: format --stdin lays code out, and leaves code with mistakes alone", { skip }, () => {
  const ok = veer(".", ["format", "--stdin"], "int  x:1;\nprint( x );\nend\n");
  assert.equal(ok.status, 0);
  assert.equal(ok.stdout, "int x: 1;\nprint(x);\nend\n");
  const bad = veer(".", ["format", "--stdin"], "int  x:1\nprint( x );\nend\n");
  assert.equal(bad.status, 1);
  assert.equal(bad.stdout, "", "nothing to put in place of the text");
  assert.equal(parseFormatMistakes(bad.stderr)[0].line, 1);
});

test("with veer: info and format answer an unknown command the way Ledger recognises as an older Veer", { skip }, () => {
  assert.ok(isOldVeerAnswer(veer(".", ["nosuchcommand"]).stderr));
});
