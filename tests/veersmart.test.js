// Veer's smart editing (Veer 0.14's `veer info` and `veer format`): reading the JSON, finding the
// name at a place, its kind and type for hover, suggestions after a dot, renaming everywhere, and
// format's mistakes. tests/fixtures/veer-info-main.json is what Veer 0.14 wrote for
// tests/fixtures/veer-project/main.vr (with its tools cut down to a few). When veer can be found
// (VEER=path/to/veer npm test), the last tests run it for real: a rename across both files must
// leave the program printing exactly the same, and format must leave a file with mistakes alone.
// Since Veer 0.28 fields are written straight in modules, so the test projects were changed and their
// recorded veer info written again with Veer 0.29, keeping the "veer" version and the parts the
// Veer named first wrote (the tests read each as that Veer's).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, cpSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { EditorState } from "@codemirror/state";
import { indentUnit } from "@codemirror/language";
import { CompletionContext } from "@codemirror/autocomplete";
import {
  parseVeerInfo, isOldVeerAnswer, unitCol, letterCol, nameAt, placesOf, usedElsewhere, describe, whereIs, definitionMarkdown,
  toolMarkdown, typeBase, resolveChain, paramNames, dotSuggestions, namesHere, toolAfter, renameProblem, renamePlaces,
  parseFormatMistakes, isVeerName, VEER_WORDS, VEER_UPDATE, VEER_SMART_FROM, moduleAt, startText, summary, blueprintWords,
  blueprintFits, blueprintSuggestions, blueprintWord, blueprintOf, newSuggestions, regivenAt, regivenMarkdown, paramTypes, selfMarkdown, typedMistakes, toolNote, loopKeyNote, keyMarkdown, keySuggestions,
  saveIntoSuggestions, isModuleType,
} from "../src/veerinfo.js";
import { parseVeerCheck } from "../src/veer.js";
import { veerComplete, setVeerSmart, veerVersion, compareVersions, CHECK_SNIPPETS } from "../src/veer.js";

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
  assert.equal(hit.def.line, 4);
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
  assert.equal(whereIs(INFO, def("hp")), "Goblin's, in enemies.vr, line 4");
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

// ---------- Veer 0.17's single, private and static, and 0.18's abilities ----------
// tests/fixtures/veer-info-modules.json is what Veer 0.18 wrote for tests/fixtures/veer-modules/main.vr
// (with its tools cut down to one): abilities, a module that can them, one built on it, private
// and static parts, and a single module.
const RAW2 = readFileSync(new URL("./fixtures/veer-info-modules.json", import.meta.url), "utf8");
const MODS = parseVeerInfo(RAW2);
const def2 = (name, kind, inside) => MODS.definitions.find((d) => d.name === name && (!kind || d.kind === kind) && (inside == null || MODS.byId.get(d.inside)?.name === inside));
const labels = (line, chain) => dotSuggestions(resolveChain(MODS, "main.vr", line, chain)).map((x) => x.label);

test("hover: private, static and single are said before the kind, and abilities are named", () => {
  assert.equal(describe(def2("count")), "count — static field, int");
  assert.equal(describe(def2("rage")), "rage — private field, int");
  assert.equal(describe(def2("spawn")), "spawn — static method, method()");
  assert.equal(describe(def2("growl")), "growl — private method, method()");
  assert.equal(describe(def2("Game")), "Game — single module");
  assert.equal(describe(def2("Hittable")), "Hittable — ability");
  assert.equal(describe(def2("hit", "method", "Hittable")), "hit — method, method(int damage)");
  assert.equal(describe({ name: "most", kind: "field", type: "int", private: true, static: true }), "most — private static field, int");
  assert.match(definitionMarkdown(MODS, def2("Goblin")), /Can Burnable and Hittable: it fits wherever one of those is asked for\./);
  assert.match(definitionMarkdown(MODS, def2("Burnable")), /`Burnable — ability`[\s\S]*Builds on Hittable: it lists their methods too\./);
  assert.match(definitionMarkdown(MODS, def2("count")), /Shared by every Goblin, used with the module's name: `Goblin\.count`\./);
  assert.match(definitionMarkdown(MODS, def2("rage")), /Only Goblin's own code \(and modules built on it with `like`\) can use it\./);
  assert.match(definitionMarkdown(MODS, def2("Game")), /One of a kind, used by its name: `Game\.`/);
  assert.doesNotMatch(definitionMarkdown(MODS, def2("hp")), /Shared|Only|Can /, "a plain field says nothing more");
});

test("hover: h.hit, through an ability, is the ability's method", () => {
  const hit = nameAt(MODS, "main.vr", 53, 3);
  assert.equal(hit.def.name, "hit");
  assert.equal(whereIs(MODS, hit.def), "Hittable's, in main.vr, line 2");
});

test("the module whose own code holds a line", () => {
  assert.equal(moduleAt(MODS, "main.vr", 20).name, "Goblin");
  assert.equal(moduleAt(MODS, "main.vr", 39).name, "Orc");
  assert.equal(moduleAt(MODS, "main.vr", 47).name, "Game");
  assert.equal(moduleAt(MODS, "main.vr", 54), null, "the top of the file");
  assert.equal(moduleAt(MODS, "main.vr", 2), null, "an ability isn't a module");
  assert.equal(moduleAt(null, "main.vr", 2), null);
});

test("after h. (a Hittable) come the ability's methods; after Burnable's, those it builds on too", () => {
  assert.deepEqual(labels(54, ["h"]), ["hit"]);
  const s = dotSuggestions(resolveChain(MODS, "main.vr", 54, ["h"]));
  assert.equal(s[0].insert, "hit(${1:damage})");
  const burnable = dotSuggestions({ members: def2("Burnable").members, of: def2("Burnable") });
  assert.deepEqual(burnable.map((x) => [x.label, x.info]), [["burn", ""], ["hit", "From Hittable"]]);
  assert.equal(resolveChain(MODS, "main.vr", 54, ["Hittable"]), null, "an ability isn't used by its name");
});

test("after g. no static or private parts outside Goblin; after Goblin. only the static ones", () => {
  assert.deepEqual(labels(54, ["g"]), ["hp", "hit", "burn"]);
  assert.deepEqual(labels(54, ["Goblin"]), ["count", "spawn"]);
  assert.deepEqual(labels(54, ["Game"]), ["score", "addPoint"], "a single module's name offers all it has");
  // Inside Goblin's own code, and in Orc's (built on Goblin), its private parts are there too.
  assert.deepEqual(labels(20, ["g"]), ["hp", "rage", "hit", "burn", "growl"]);
  assert.deepEqual(labels(39, ["g"]), ["hp", "rage", "hit", "burn", "growl"]);
  assert.deepEqual(labels(47, ["g"]), ["hp", "hit", "burn"], "Game isn't built on Goblin");
  assert.deepEqual(labels(20, ["Goblin"]), ["count", "spawn"]);
  assert.deepEqual(labels(54, ["Orc"]), ["count", "spawn"], "a module built on Goblin shares its static parts");
});

test("an older Veer marked nothing, so its suggestions are left as they were", () => {
  const old = parseVeerInfo(RAW2.replace('"veer": "0.18.0"', '"veer": "0.16.0"'));
  assert.deepEqual(dotSuggestions(resolveChain(old, "main.vr", 54, ["g"])).map((x) => x.label), ["count", "hp", "rage", "hit", "burn", "growl", "spawn"]);
  assert.deepEqual(dotSuggestions(resolveChain(old, "main.vr", 54, ["Game"])).map((x) => x.label), ["score", "addPoint"]);
});

test("names in reach include abilities, and the new words are offered as you type", async () => {
  const at54 = namesHere(MODS, "main.vr", 54).map((d) => d.name);
  for (const n of ["Hittable", "Burnable", "Goblin", "Orc", "Game", "g", "h"]) assert.ok(at54.includes(n), n);
  const ctxAt = (text) => new CompletionContext(EditorState.create({ doc: text }), text.length, false);
  setVeerSmart(null);
  for (const [typed, word] of [["sin", "single"], ["priv", "private"], ["stat", "static"], ["bas", "base"], ["abil", "ability"], ["ca", "can"]]) {
    const r = await veerComplete(ctxAt(typed));
    assert.ok(r.options.some((o) => o.label === word), word);
  }
});

test("rename: Veer 0.17's and 0.18's words can't be names", () => {
  for (const w of ["single", "private", "static", "base", "ability", "can"]) {
    assert.ok(VEER_WORDS.has(w), w);
    assert.match(renameProblem([MODS], def2("hp"), w), /one of Veer's own words/, w);
  }
  assert.equal(renameProblem([MODS], def2("hp"), "health"), "");
  assert.match(renameProblem([MODS], def2("hp"), "rage"), /Goblin already has a field called `rage`/, "private ones count too");
});

// ---------- Veer 0.19's starting values, 0.20's hints, blueprints and freed words ----------
// tests/fixtures/veer-info-blueprints.json is what Veer 0.24 wrote for tests/fixtures/veer-blueprints/main.vr
// (with its tools cut down to one): an ability, two modules that can it and one that can't, a
// field's hints under groups, a method taking a blueprint (a kind before Veer 0.24), and fields
// named with freed words.
const RAW3 = readFileSync(new URL("./fixtures/veer-info-blueprints.json", import.meta.url), "utf8");
const BLUE = parseVeerInfo(RAW3);
const def3 = (name, kind) => BLUE.definitions.find((d) => d.name === name && (!kind || d.kind === kind));

test("veer info 0.20: its words are read, and an older Veer's info has none", () => {
  assert.ok(BLUE.words.kept.has("Blueprint") && BLUE.words.kept.has("module"));
  assert.ok(!BLUE.words.kept.has("Kind"), "Kind is a plain name again in Veer 0.24");
  assert.ok(BLUE.words.inPlace.has("first") && BLUE.words.inPlace.has("has"));
  assert.ok(!BLUE.words.kept.has("first"));
  assert.equal(MODS.words, null);
  assert.equal(parseVeerInfo(RAW3.replace('"kept": [', '"kept": 7, "x": [')).words, null, "words that aren't a list are left out");
});

test("rename: with Veer 0.20, freed words can be names, kept ones (and Blueprint) can't", () => {
  for (const w of ["from", "by", "over", "ease", "then", "when", "error", "all", "first", "strict", "can", "group", "has"])
    assert.equal(renameProblem([BLUE], def3("regen"), w), "", w);
  for (const w of ["Blueprint", "module", "loop", "single"]) assert.match(renameProblem([BLUE], def3("regen"), w), /one of Veer's own words/, w);
  // Freed words are still names a module may already have.
  assert.match(renameProblem([BLUE], def3("parts"), "first"), /Entity already has a field called `first`/);
  // Veer 0.24 gave Kind back as a name.
  assert.equal(renameProblem([BLUE], def3("regen"), "Kind"), "");
  // An older Veer kept them all, and knows no Kind or Blueprint.
  assert.match(renameProblem([MODS], def2("hp"), "first"), /one of Veer's own words/);
  assert.equal(renameProblem([MODS], def2("hp"), "Kind"), "");
  assert.equal(renameProblem([MODS], def2("hp"), "Blueprint"), "");
});

test("hover: a field's starting value, range, tip and group", () => {
  assert.equal(summary(def3("hp")), 'hp — field, int = 10, 0 to 20, "How much it can take"');
  assert.equal(summary(def3("regen")), "regen — field, float = 0.5, 0 to 2");
  assert.equal(summary(def3("tag")), 'tag — field, string = "heart", "Shown over its bar"');
  assert.equal(summary(def3("parts")), "parts — field, Array(Component)", "a worked-out start isn't shown");
  assert.equal(summary(def3("mp")), "mp — field, int = 5");
  const md = definitionMarkdown(BLUE, def3("hp"));
  assert.match(md, /^`hp — field, int = 10, 0 to 20, "How much it can take"`/);
  assert.match(md, /Under \*\*Life\*\* in a Properties panel\./);
  assert.match(md, /slider goes from 0 to 20; Veer never holds the value to it/);
  assert.match(definitionMarkdown(BLUE, def3("tag")), /Under \*\*Looks\*\*/);
  assert.doesNotMatch(definitionMarkdown(BLUE, def3("mp")), /Properties panel/);
});

test("hover: every kind of starting value is written as Veer writes it", () => {
  assert.equal(startText({ kind: "int", value: -4 }), "-4");
  assert.equal(startText({ kind: "float", value: 2 }), "2");
  assert.equal(startText({ kind: "bigInt", value: "12345678901234567890" }), "12345678901234567890");
  assert.equal(startText({ kind: "bool", value: false }), "false");
  assert.equal(startText({ kind: "string", value: 'say "hi"' }), '"say \\"hi\\""');
  assert.equal(startText({ kind: "nothing", value: null }), "nothing");
  assert.equal(startText({ kind: "Vector3", value: [1, 2.5, -3] }), "[1, 2.5, -3]");
  assert.equal(startText({ kind: "Colour", value: [0.5294117647, 0.807843, 0.92156, 1] }), "[0.5294, 0.8078, 0.9216, 1]");
  assert.equal(startText({ kind: "option", state: "Mood", value: "Angry" }), "Mood.Angry");
  assert.equal(startText(null), "");
  assert.equal(startText({ kind: "string", value: 3 }), "", "odd values are left out");
  assert.equal(startText({ kind: "who knows", value: { a: 1 } }), "");
  // A tip with a backtick can't break the hover's code line.
  assert.equal(summary({ name: "x", kind: "field", type: "int", tip: "use `x`" }), "x — field, int, \"use 'x'\"");
});

test("hover: blueprints read plainly, with the modules that fit", () => {
  assert.equal(blueprintWords(BLUE, "Blueprint(Component)"), "a blueprint, naming Health, Mana, or any module that can Component");
  assert.equal(blueprintWords(BLUE, "Blueprint"), "a blueprint, naming any module");
  assert.equal(blueprintWords(BLUE, "Blueprint(Health)"), "a blueprint, naming Health, or any module built on Health with like");
  assert.equal(blueprintWords(null, "Blueprint(Component)"), "a blueprint, naming any module that can Component");
  assert.deepEqual(blueprintFits(BLUE, "Component").map((d) => d.name), ["Health", "Mana"], "Rock can't Component");
  assert.deepEqual(blueprintFits(BLUE, null).map((d) => d.name), ["Health", "Mana", "Rock", "Entity"]);
  assert.deepEqual(blueprintFits(BLUE, "Nope"), []);
  const get = definitionMarkdown(BLUE, def3("get"));
  assert.match(get, /`get — method, method K\(Blueprint\(Component\) K\)`/);
  assert.match(get, /`Blueprint\(Component\)` is a blueprint, naming Health, Mana, or any module that can Component: a module's name, written as it is/);
  assert.match(get, /gives back that very module/);
  assert.doesNotMatch(get, /`new get`/, "a method isn't made from");
  assert.doesNotMatch(definitionMarkdown(BLUE, def3("has", "method")), /gives back that very module/, "has gives a bool");
  assert.match(definitionMarkdown(BLUE, def3("K")), /Inside its method, `K` also stands for the module named, as a type, and `new K` makes exactly one\./);
  const k = definitionMarkdown(BLUE, def3("k"));
  assert.match(k, /`k — variable, Blueprint\(Component\)`/);
  assert.match(k, /`new k` makes a module from it, kept as a Component/);
  assert.doesNotMatch(k, /\bKind\b/);
});

test("blueprints: Veer 0.24 writes Blueprint, Veer 0.20 to 0.23 wrote Kind, and Kind is a plain name from 0.24", () => {
  assert.equal(blueprintWord("0.24.0"), "Blueprint");
  assert.equal(blueprintWord("0.25.3"), "Blueprint");
  assert.equal(blueprintWord("0.23.0"), "Kind");
  assert.equal(blueprintWord(""), "Blueprint", "an unknown Veer is taken as new");
  assert.equal(blueprintOf(BLUE, "Blueprint(Component)"), "Component");
  assert.equal(blueprintOf(BLUE, "Blueprint"), null);
  assert.equal(blueprintOf(BLUE, "Kind"), undefined, "a state or module of the program's own, called Kind");
  assert.equal(blueprintOf(BLUE, "Kind(Component)"), undefined);
  assert.equal(blueprintOf(BLUE, "Array(Blueprint)"), undefined);
  // The same program as an older Veer wrote it, with Kind.
  const old = parseVeerInfo(RAW3.replace(/Blueprint/g, "Kind").replace('"veer": "0.24.0"', '"veer": "0.23.0"'));
  assert.equal(blueprintOf(old, "Kind(Component)"), "Component");
  assert.equal(blueprintOf(old, "Blueprint"), undefined);
  assert.match(definitionMarkdown(old, old.definitions.find((d) => d.name === "get")), /`Kind\(Component\)` is a blueprint, naming Health, Mana/);
  assert.deepEqual(blueprintSuggestions(old, "main.vr", def3("h").line, ["other"], "get").map((s) => s.label), ["Health", "Mana"]);
  const older = parseVeerInfo(RAW3.replace(/Blueprint/g, "Kind").replace('"veer": "0.24.0"', '"veer": "0.20.0"'));
  assert.doesNotMatch(definitionMarkdown(older, older.definitions.find((d) => d.name === "k")), /`new k`/, "new from a kind came in Veer 0.23");
});

test("suggestions: after other.get( the modules that fit, and nothing for a method without a blueprint", () => {
  assert.deepEqual(paramTypes("method K(Blueprint(Component) K, int n: 2)"), ["Blueprint(Component)", "int"]);
  assert.deepEqual(paramTypes("method()"), []);
  assert.equal(paramTypes("int"), null);
  const line = def3("h").line;
  assert.deepEqual(blueprintSuggestions(BLUE, "main.vr", line, ["other"], "get").map((s) => s.label), ["Health", "Mana"]);
  assert.deepEqual(blueprintSuggestions(BLUE, "main.vr", line, ["other"], "has").map((s) => s.label), ["Health", "Mana"]);
  assert.deepEqual(blueprintSuggestions(BLUE, "main.vr", def3("has", "method").line + 1, [], "get").map((s) => s.label), ["Health", "Mana"], "inside Entity, get( by its name");
  assert.deepEqual(blueprintSuggestions(BLUE, "main.vr", line, ["other", "parts"], "add"), []);
  assert.deepEqual(blueprintSuggestions(BLUE, "main.vr", line, ["nobody"], "get"), []);
  assert.deepEqual(blueprintSuggestions(null, "main.vr", line, ["other"], "get"), []);
});

test("suggestions: the blueprints come first after other.get(, beside the rest", async () => {
  const text = "Health h: other.get(";
  const ctx = (t) => new CompletionContext(EditorState.create({ doc: t }), t.length, false);
  setVeerSmart({ dot: async () => null, names: async () => [{ label: "other", kind: "variable" }], blueprints: async (c, m) => (m.text.startsWith("other.get(") ? blueprintSuggestions(BLUE, "main.vr", def3("h").line, ["other"], "get") : []) });
  try {
    const r = await veerComplete(ctx(text));
    assert.equal(r.from, text.length);
    assert.deepEqual(r.options.slice(0, 2).map((o) => o.label), ["Health", "Mana"]);
    assert.ok(r.options[0].boost > 0);
    const typed = await veerComplete(ctx(text + "He"));
    assert.equal(typed.from, text.length);
    assert.ok(typed.options.some((o) => o.label === "Health"));
    // Not a blueprint's place: as before.
    const plain = await veerComplete(ctx("print(oth"));
    assert.ok(!plain.options.some((o) => o.label === "Health"));
  } finally { setVeerSmart(null); }
});

// ---------- Veer 0.23: new from a blueprint, and short re-given fields ----------
// tests/fixtures/veer-info-regiven.json is what Veer 0.24 wrote for tests/fixtures/veer-regiven/main.vr
// (with its tools cut down to Array's first and count): Card, Undead like Card and LichKing like
// Undead giving Card's fields new starting values written short, a single Deck with an array of
// blueprints and a method making a K, and modules made with `new b`, `new pool[1] { … }`,
// `new (…)` and `Deck.make(LichKing)`.
const RAW_REGIVEN = readFileSync(new URL("./fixtures/veer-info-regiven.json", import.meta.url), "utf8");
const REGIVEN = parseVeerInfo(RAW_REGIVEN);
const SRC4 = readFileSync(new URL("./fixtures/veer-regiven/main.vr", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const LINES4 = SRC4.split("\n");
const def4 = (name, kind) => REGIVEN.definitions.find((d) => d.name === name && (!kind || d.kind === kind));
/** The line (from 1) and Veer's column of the `n`th `word` written in the fixture, and the text before it. */
function at4(word, n = 1) {
  let i = -1;
  for (let k = 0; k < n; k++) i = SRC4.indexOf(word, i + 1);
  const line = SRC4.slice(0, i).split("\n").length, from = SRC4.lastIndexOf("\n", i - 1) + 1;
  return { line, column: letterCol(LINES4[line - 1], i - from), before: SRC4.slice(0, i) };
}
const regivenHere = (word, n) => {
  const p = at4(word, n), hit = nameAt(REGIVEN, "main.vr", p.line, p.column);
  return { hit, found: hit && regivenAt(REGIVEN, "main.vr", p.line, hit.def, p.before) };
};

test("hover: a short re-given field is Card's, re-given here, with its type and its starting value there", () => {
  // `cost: 7 (5..10);` in LichKing: a use of Card's cost.
  const { hit, found } = regivenHere("cost: 7");
  assert.equal(hit.isDefinition, false);
  assert.equal(hit.def, def4("cost"));
  assert.equal(found.module.name, "LichKing");
  assert.equal(found.member.startIn, "LichKing");
  const md = regivenMarkdown(REGIVEN, hit.def, found);
  assert.match(md, /^`cost — field, int = 7, 5 to 10, "What it costs to play"`/, "its own range, Card's tip");
  assert.match(md, /Card's `cost`, re-given here: a LichKing starts with `7`\. It keeps its type, `int` from Card/);
  assert.match(md, /Under \*\*Numbers\*\*/);
  assert.match(md, /slider goes from 5 to 10/);
  assert.match(md, /Written in Card: main\.vr, line 4 \(F12 goes there\)\./);
  // A private one, re-given in Undead.
  const secret = regivenHere("secret: 9");
  assert.equal(secret.found.module.name, "Undead");
  const smd = regivenMarkdown(REGIVEN, secret.hit.def, secret.found);
  assert.match(smd, /^`secret — private field, int = 9`/);
  assert.match(smd, /keeps its type, `int` and `private` from Card/);
  // Undead's cost keeps Card's whole range.
  assert.match(regivenMarkdown(REGIVEN, ...(({ hit: h, found: f }) => [h.def, f])(regivenHere("cost: 2"))), /= 2, 0 to 10/);
});

test("hover: a field given in braces or used in code isn't a re-given field", () => {
  assert.equal(regivenHere("attack: 2").found, null, "new pool[1] { attack: 2 }");
  assert.equal(regivenHere("cost", 7).found, null, "c.cost in print");
  assert.equal(regivenAt(REGIVEN, "main.vr", 5, def4("cost"), "module Card {\n    has {\n        group \"{\";\n        int "), null, "Card's own field is its definition");
  assert.equal(regivenAt(null, "main.vr", 1, def4("cost"), "has {"), null);
  assert.equal(regivenAt(REGIVEN, "main.vr", 1, def4("c"), "has {"), null, "only fields");
  // A has with a brace in text or a comment before the name still counts.
  const p = at4("attack: 5");
  const tricky = p.before.replace("module LichKing like Undead {\n    has {", "module LichKing like Undead {\n    has { -- {\n");
  assert.ok(regivenAt(REGIVEN, "main.vr", p.line, def4("attack"), tricky));
});

test("F12 and rename: a short re-given field leads to Card's field", () => {
  const p = at4("attack: 5");
  const hit = nameAt(REGIVEN, "main.vr", p.line, p.column);
  assert.equal(hit.def.line, 5, "Card's `int attack: 1;`");
  assert.equal(hit.def.inside, def4("Card").id);
  const places = placesOf([REGIVEN], def4("cost")).map((x) => x.line);
  assert.ok(places.includes(14) && places.includes(19), "Undead's and LichKing's short fields are renamed with it");
});

test("suggestions: after new, the modules that can be made and the blueprints in reach", () => {
  const line = def4("lich").line;
  const s = newSuggestions(REGIVEN, "main.vr", line);
  assert.deepEqual(s.map((x) => x.label), ["Card", "Undead", "LichKing", "b", "pool"], "not Deck, a single module; not c, a Card");
  assert.equal(s.find((x) => x.label === "b").info, "Makes a module from this blueprint, kept as a Card");
  assert.equal(s.find((x) => x.label === "pool").insert, "pool[${1:0}]");
  // Inside Deck.make, its K, and Deck's own pool.
  const inside = newSuggestions(REGIVEN, "main.vr", def4("make").line + 1).map((x) => x.label);
  assert.ok(inside.includes("K") && inside.includes("pool"), inside.join());
  // Before Veer 0.23, only the modules.
  const old = parseVeerInfo(RAW_REGIVEN.replace('"veer": "0.24.0"', '"veer": "0.22.1"'));
  assert.deepEqual(newSuggestions(old, "main.vr", line).map((x) => x.label), ["Card", "Undead", "LichKing"]);
  assert.deepEqual(newSuggestions(null, "main.vr", line), []);
});

test("suggestions: after `new ` the made hook's list comes first; not after x.new", async () => {
  const ctx = (t) => new CompletionContext(EditorState.create({ doc: t }), t.length, false);
  let asked = 0;
  setVeerSmart({ dot: async () => null, names: async () => [], made: async () => { asked++; return newSuggestions(REGIVEN, "main.vr", def4("lich").line); } });
  try {
    const r = await veerComplete(ctx("Card c: new "));
    assert.deepEqual(r.options.slice(0, 5).map((o) => o.label), ["Card", "Undead", "LichKing", "b", "pool"]);
    assert.ok(r.options[0].boost > 0);
    const typed = await veerComplete(ctx("Card c: new Li"));
    assert.equal(typed.from, "Card c: new ".length);
    assert.ok(typed.options.some((o) => o.label === "LichKing"));
    assert.equal(asked, 2);
    await veerComplete(ctx("print(renew"));
    await veerComplete(ctx("x.new "));
    assert.equal(asked, 2, "renew and x.new aren't Veer's new");
  } finally { setVeerSmart(null); }
});

// ---------- renaming ----------
test("rename: every place in every file, once each", () => {
  const byFile = renamePlaces([INFO], def("hp"));
  assert.deepEqual([...byFile.keys()].sort(), ["enemies.vr", "main.vr"]);
  assert.deepEqual(byFile.get("main.vr").map((p) => `${p.line}:${p.column}`), ["10:29", "12:26"]);
  assert.deepEqual(byFile.get("enemies.vr").map((p) => `${p.line}:${p.column}:${p.length}`), ["4:9:2", "8:9:2"]);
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

// ---------- Veer 0.21's self, and mistakes while typing ----------
// tests/fixtures/veer-info-self.json is what Veer 0.21 wrote for tests/fixtures/veer-self/main.vr
// (with its tools cut down to three): a Goblin using self.hp, self.rage, `send Died(self)` and
// `destroy self`, with a static count, and a single module Game using self.score.
const RAW4 = readFileSync(new URL("./fixtures/veer-info-self.json", import.meta.url), "utf8");
const SELF = parseVeerInfo(RAW4);
const SELF_SRC = readFileSync(new URL("./fixtures/veer-self/main.vr", import.meta.url), "utf8").replace(/\r\n/g, "\n").split("\n");
const lineOf = (text) => SELF_SRC.findIndex((l) => l.includes(text)) + 1;

test("after self. come the module's own fields and methods, private ones too, never static ones", () => {
  const names = (line) => dotSuggestions(resolveChain(SELF, "main.vr", line, ["self"])).map((x) => x.label).sort();
  assert.deepEqual(names(lineOf("self.hp: hp;")), ["hit", "hp", "rage", "setHp"]);
  assert.deepEqual(names(lineOf("self.score +: n;")), ["add", "score"], "in a single module, its own parts");
  // The same Goblin seen from outside: no private rage.
  assert.deepEqual(dotSuggestions(resolveChain(SELF, "main.vr", lineOf("g.setHp(4)"), ["g"])).map((x) => x.label).sort(), ["hit", "hp", "setHp"]);
  // Further along the chain: self.hp. is an int's tools.
  assert.ok(resolveChain(SELF, "main.vr", lineOf("self.hp: hp;"), ["self", "hp"]).tools);
  assert.equal(resolveChain(SELF, "main.vr", lineOf("g.setHp(4)"), ["self"]), null, "outside a module, self is nothing Ledger can follow");
});

test("hover on self: this Goblin itself, the single module itself, or where self works", () => {
  assert.match(selfMarkdown(SELF, "main.vr", lineOf("self.hp: hp;")), /^`self — this Goblin itself`/);
  assert.match(selfMarkdown(SELF, "main.vr", lineOf("self.score +: n;")), /^`self — Game itself`.*same as `Game`/s);
  assert.match(selfMarkdown(SELF, "main.vr", lineOf("g.setHp(4)")), /only means something inside a module's own code/);
});

test("self.hp is the field: its uses are the field's, and the method's value of the same name stays apart", () => {
  const at = lineOf("self.hp: hp;"), text = SELF_SRC[at - 1];
  const field = nameAt(SELF, "main.vr", at, text.indexOf("hp") + 1);
  assert.equal(field.def.kind, "field");
  const value = nameAt(SELF, "main.vr", at, text.lastIndexOf("hp") + 1);
  assert.equal(value.def.kind, "parameter");
  assert.equal(nameAt(SELF, "main.vr", at, text.indexOf("self") + 1), null, "self itself is no name to rename");
  assert.ok(placesOf([SELF], field.def).length >= 4);
});

test("rename: self can't be a name, from Veer 0.21's words and from an older Veer's list", () => {
  assert.ok(SELF.words.kept.has("self"));
  assert.match(renameProblem([SELF], SELF.definitions.find((d) => d.name === "rage"), "self"), /one of Veer's own words.*`mySelf`/);
  assert.match(renameProblem([INFO], def("hp"), "self"), /one of Veer's own words/);
  assert.ok(VEER_WORDS.has("self"));
  assert.equal(renameProblem([SELF], SELF.definitions.find((d) => d.name === "rage"), "me"), "", "me stays an ordinary name");
});

test("mistakes while typing: veer info's mistakes read as veer check's", () => {
  const info = parseVeerInfo(RAW4.replace('"mistakes": []', '"mistakes": [{"kind": "mistake", "file": "main.vr", "line": 13, "column": 9, "message": "A `;` is missing."}, {"kind": "hint", "file": "main.vr", "line": 21, "column": 13, "message": "This line never runs."}, {"file": "", "line": 0, "message": "No place."}]'));
  assert.deepEqual(typedMistakes(info), [
    { kind: "mistake", file: "main.vr", line: 13, column: 9, message: "A `;` is missing." },
    { kind: "hint", file: "main.vr", line: 21, column: 13, message: "This line never runs." },
    { kind: "mistake", file: "main.vr", line: 1, column: 1, message: "No place." },
  ]);
  assert.deepEqual(typedMistakes(SELF), [], "no mistakes: an empty list, which clears the squiggles");
  assert.equal(typedMistakes(parseVeerInfo(RAW4.replace('"mistakes": []', '"nomistakes": []'))), null, "an answer without a list leaves things as they are");
  assert.equal(typedMistakes(null), null, "no answer at all: the last mistakes stay");
});

// ---------- Veer 0.22: modules as keys, saving modules, check on values ----------
// tests/fixtures/veer-info-keys.json is what Veer 0.22.1 wrote for tests/fixtures/veer-keys/main.vr
// (with its tools cut down to Save's read and write and Array's get and count): goblins as an
// array's keys, a loop naming its keys as Goblins, a single Game saved and put back, a Goblin
// read back from a save, and a check on a value and one with questions.
const RAW5 = readFileSync(new URL("./fixtures/veer-info-keys.json", import.meta.url), "utf8");
const KEYS = parseVeerInfo(RAW5);
const KEYS_SRC = readFileSync(new URL("./fixtures/veer-keys/main.vr", import.meta.url), "utf8").replace(/\r\n/g, "\n").split("\n");
const keysLine = (text) => KEYS_SRC.findIndex((l) => l.includes(text)) + 1;
const def5 = (name, line) => KEYS.definitions.find((d) => d.name === name && (line == null || d.line === line));

test("Veer 0.22: a loop's key named by its module says so on hover, a key of any other type doesn't", () => {
  const at = keysLine("loop (Goblin g");
  const g = def5("g", at);
  assert.equal(g.type, "Goblin");
  assert.ok(isModuleType(KEYS, "Goblin") && isModuleType(KEYS, "Game"), "Game is a module too (single)");
  assert.ok(!isModuleType(KEYS, "Array(int)") && !isModuleType(KEYS, "key") && !isModuleType(KEYS, "int"));
  assert.match(loopKeyNote(KEYS, g, KEYS_SRC[at - 1]), /^Each key of `loot`, a Goblin: every key is checked to be one/);
  assert.equal(loopKeyNote(KEYS, def5("n", at), KEYS_SRC[at - 1]), "", "the value isn't a key");
  const k = def5("k");
  assert.equal(loopKeyNote(KEYS, k, KEYS_SRC[k.line - 1]), "", "key k: the type key says it all");
  assert.equal(loopKeyNote(KEYS, def5("grub"), KEYS_SRC[def5("grub").line - 1]), "", "a goblin outside a loop");
  // What the type key can hold: modules too, from Veer 0.22.
  assert.match(keyMarkdown("0.22.1"), /or a module \(`loot\[goblin\]: 3;`\)/);
  assert.match(keyMarkdown("0.21.1"), /a whole number\. Used in a loop/);
});

test("Veer 0.22: after loot[ and loot.get( the module values in reach come first, as keys", () => {
  const at = keysLine("loot[snag]: 5;");
  assert.deepEqual(keySuggestions(KEYS, "main.vr", at, ["loot"]).map((x) => x.label), ["grub", "snag", "back"], "back too: what's made at the top of the file is seen all through it");
  assert.equal(keySuggestions(KEYS, "main.vr", at, ["loot"])[0].info, "A module as a key");
  // Not an array: nothing special.
  assert.deepEqual(keySuggestions(KEYS, "main.vr", at, ["grub"]), []);
  assert.deepEqual(keySuggestions(KEYS, "main.vr", at, []), []);
  // An older Veer can't key by modules.
  assert.deepEqual(keySuggestions({ ...KEYS, veer: "0.21.1" }, "main.vr", at, ["loot"]), []);
});

test("Veer 0.22: Save.read(\"game\", offers the single modules, then the module values", () => {
  const at = keysLine('Save.read("game", Game);');
  const s = saveIntoSuggestions(KEYS, "main.vr", at);
  assert.deepEqual(s.map((x) => x.label), ["Game", "grub", "snag", "back"]);
  assert.equal(s[0].detail, "single module");
  assert.deepEqual(saveIntoSuggestions({ ...KEYS, veer: "0.21.1" }, "main.vr", at), []);
});

test("Veer 0.22: Save.read and Save.write say on hover and in suggestions what saving a module does", () => {
  const read = toolAfter(KEYS, "main.vr", keysLine("Save.read(\"hero\")"), ["Save"], "read");
  const write = toolAfter(KEYS, "main.vr", keysLine("Save.write(\"hero\""), ["Save"], "write");
  assert.match(toolNote(read, "0.22.1"), /`Save\.read\("game", Game\);` puts a save back into a module already made/);
  assert.match(toolNote(write, "0.22.1"), /comes back as `nothing`.*module as a key can't be saved/s);
  assert.equal(toolNote(read, "0.21.1"), "", "an older Veer can't");
  assert.equal(toolNote({ ...read, signature: "method T read(string name, Module into)" }, "0.23.0"), "", "once veer info lists the second form, it says it itself");
  assert.equal(toolNote(KEYS.tools.find((t) => t.type === "Array" && t.name === "get"), "0.22.1"), "");
  const md = toolMarkdown(read, KEYS.veer);
  assert.match(md, /^```veer\nmethod T read\(string name\)\n```\n\nThe value kept under that name, or nothing\. A module comes back too/);
  const s = dotSuggestions(resolveChain(KEYS, "main.vr", keysLine("Save.read(\"hero\")"), ["Save"]));
  assert.match(s.find((x) => x.label === "read").info, /^the value kept under that name, or nothing\. A module comes back too/);
  assert.equal(toolMarkdown(read), toolMarkdown(read, ""), "no version known: said as for the newest");
});

test("Veer 0.22: the editor's suggestions after loot[, loot.has(key: and Save.read(\"game\", ", async () => {
  const ctx = (t) => new CompletionContext(EditorState.create({ doc: t }), t.length, false);
  const asked = [];
  setVeerSmart({
    dot: async () => null, names: async () => [{ label: "lives", kind: "variable" }], kinds: async () => [],
    keys: async (c, m) => { asked.push(m.text); return keySuggestions(KEYS, "main.vr", keysLine("loot[snag]: 5;"), ["loot"]); },
    saveInto: async () => saveIntoSuggestions(KEYS, "main.vr", keysLine('Save.read("game", Game);')),
  });
  try {
    for (const text of ["loot[", "loot[sn", "print(loot.get(", "is loot.has(key: "]) {
      const r = await veerComplete(ctx(text));
      assert.deepEqual(r.options.slice(0, 2).map((o) => o.label), ["grub", "snag"], text);
      assert.equal(r.from, text.length - /\w*$/.exec(text)[0].length, text);
    }
    assert.deepEqual(asked, ["loot[", "loot[sn", "loot.get(", "loot.has(key: "]);
    const r = await veerComplete(ctx('Save.read("game", '));
    assert.equal(r.options[0].label, "Game");
    assert.ok(r.options[0].boost > 0);
    // Elsewhere, as before.
    asked.length = 0;
    const plain = await veerComplete(ctx("print(liv"));
    assert.ok(!plain.options.some((o) => o.label === "grub"));
    assert.deepEqual(asked, []);
  } finally { setVeerSmart(null); }
});

test("Veer 0.22: check comes ready-made, on a value and with questions, each with its or =>", async () => {
  const ctx = (t) => new CompletionContext(EditorState.create({ doc: t }), t.length, false);
  setVeerSmart(null);
  const r = await veerComplete(ctx("che"));
  const checks = r.options.filter((o) => o.label === "check");
  assert.equal(checks.length, 3, "the word, and the two ready-made blocks");
  assert.deepEqual(CHECK_SNIPPETS.map((o) => o.detail), ["on a value: when 0 => …; or => …", "with questions: the first yes wins"]);
  // Each one, typed out, is a check Veer accepts once its gaps are filled.
  const doc = (o) => { let out = ""; o.apply({ state: EditorState.create({ doc: "", extensions: indentUnit.of("    ") }), dispatch: (tr) => (out = tr.state.doc.toString()) }, o, 0, 0); return out; };
  assert.equal(doc(CHECK_SNIPPETS[0]), "check lives {\n    when 0 => ;\n    or => { }\n}");
  assert.equal(doc(CHECK_SNIPPETS[1]), "check {\n    when hp <= 0 => ;\n    or => ;\n}");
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

test("with veer: the abilities fixture is what veer info writes for it today", { skip: version && compareVersions(version, "0.18.0") >= 0 ? false : "Veer 0.18 or newer isn't installed here" }, () => {
  const info = parseVeerInfo(veer(fileURLToPath(new URL("./fixtures/veer-modules/", import.meta.url)), ["info", "main.vr"]).stdout);
  const shape = (i) => i.definitions.map((x) => JSON.stringify([x.name, x.kind, x.type, x.line, x.column, x.private, x.static, x.single, x.can, x.members?.map((m) => [m.name, m.from, m.private, m.static])]));
  assert.deepEqual(shape(info), shape(MODS));
  assert.equal(info.uses.length, MODS.uses.length);
});

test("with veer: renaming everywhere (unsaved text through --stdin) keeps what the program prints", { skip }, () => {
  const d = project();
  try {
    const before = veer(d, ["run", "main.vr"]).stdout;
    // enemies.vr as if typed but not saved: an extra blank line at the top moves everything down.
    const edited = "\n" + readFileSync(join(d, "enemies.vr"), "utf8");
    const fileInfo = parseVeerInfo(veer(d, ["info", "--stdin", "enemies.vr"], edited).stdout);
    const hp = nameAt(fileInfo, "enemies.vr", 5, 10).def;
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

const has024 = version && compareVersions(version, "0.24.0") >= 0 ? false : "Veer 0.24 or newer isn't installed here";

test("with veer: the blueprints fixture is what veer info writes for it today", { skip: has024 }, () => {
  const info = parseVeerInfo(veer(fileURLToPath(new URL("./fixtures/veer-blueprints/", import.meta.url)), ["info", "main.vr"]).stdout);
  const shape = (i) => i.definitions.map((x) => JSON.stringify([x.name, x.kind, x.type, x.line, x.column, x.start, x.range, x.tip, x.group, x.can]));
  assert.deepEqual(shape(info), shape(BLUE));
  assert.equal(info.uses.length, BLUE.uses.length);
  assert.deepEqual([...info.words.kept], [...BLUE.words.kept]);
  assert.deepEqual([...info.words.inPlace], [...BLUE.words.inPlace]);
});

test("with veer: renaming to a freed word (and renaming K) keeps what the program prints", { skip: has024 }, () => {
  const d = mkdtempSync(join(tmpdir(), "ledger-veer-blueprints-"));
  cpSync(new URL("./fixtures/veer-blueprints/", import.meta.url), d, { recursive: true });
  try {
    const before = veer(d, ["run", "main.vr"]).stdout;
    const renameAt = (pick, to) => {
      const info = parseVeerInfo(veer(d, ["info", "main.vr"]).stdout);
      const target = info.definitions.find(pick);
      assert.equal(renameProblem([info], target, to), "", to);
      const lines = readFileSync(join(d, "main.vr"), "utf8").split("\n");
      for (const p of renamePlaces([info], target).get("main.vr").sort((a, b) => b.column - a.column)) {
        const t = lines[p.line - 1], from = unitCol(t, p.column), to2 = unitCol(t, p.column + p.length);
        assert.equal(t.slice(from, to2), target.name);
        lines[p.line - 1] = t.slice(0, from) + to + t.slice(to2);
      }
      writeFileSync(join(d, "main.vr"), lines.join("\n"));
      assert.equal(veer(d, ["check", "main.vr"]).status, 0, readFileSync(join(d, "main.vr"), "utf8"));
      assert.equal(veer(d, ["run", "main.vr"]).stdout, before);
    };
    renameAt((x) => x.name === "other", "from");
    renameAt((x) => x.name === "h", "then");
    renameAt((x) => x.name === "K" && x.line === def3("get").line, "Part");
    assert.match(readFileSync(join(d, "main.vr"), "utf8"), /method Part get\(Blueprint\(Component\) Part\)/);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("with veer: info and format answer an unknown command the way Ledger recognises as an older Veer", { skip }, () => {
  assert.ok(isOldVeerAnswer(veer(".", ["nosuchcommand"]).stderr));
});

const has021 = version && compareVersions(version, "0.21.0") >= 0 ? false : "Veer 0.21 or newer isn't installed here";

test("with veer: the self fixture is what veer info writes for it today", { skip: has021 }, () => {
  const info = parseVeerInfo(veer(fileURLToPath(new URL("./fixtures/veer-self/", import.meta.url)), ["info", "main.vr"]).stdout);
  const shape = (i) => i.definitions.map((x) => JSON.stringify([x.name, x.kind, x.type, x.line, x.column, x.private, x.static, x.single, x.members?.map((m) => [m.name, m.private, m.static])]));
  assert.deepEqual(shape(info), shape(SELF));
  assert.deepEqual(info.uses, SELF.uses);
});

test("with veer: renaming hp renames self.hp too, and keeps what the program prints", { skip: has021 }, () => {
  const d = mkdtempSync(join(tmpdir(), "ledger-veer-self-"));
  cpSync(new URL("./fixtures/veer-self/", import.meta.url), d, { recursive: true });
  try {
    const before = veer(d, ["run", "main.vr"]).stdout;
    const info = parseVeerInfo(veer(d, ["info", "main.vr"]).stdout);
    const hp = info.definitions.find((x) => x.name === "hp" && x.kind === "field");
    assert.equal(renameProblem([info], hp, "health"), "");
    const lines = readFileSync(join(d, "main.vr"), "utf8").split("\n");
    for (const p of renamePlaces([info], hp).get("main.vr").sort((a, b) => b.column - a.column)) {
      const t = lines[p.line - 1], from = unitCol(t, p.column), to = unitCol(t, p.column + p.length);
      assert.equal(t.slice(from, to), "hp");
      lines[p.line - 1] = t.slice(0, from) + "health" + t.slice(to);
    }
    const after = lines.join("\n");
    assert.match(after, /self\.health: hp;/, "the method's value called hp is left alone");
    writeFileSync(join(d, "main.vr"), after);
    assert.equal(veer(d, ["check", "main.vr"]).status, 0, after);
    assert.equal(veer(d, ["run", "main.vr"]).stdout, before);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("with veer: while typing, veer info --stdin finds the same mistakes and hints as veer check", { skip: has021 }, () => {
  const d = mkdtempSync(join(tmpdir(), "ledger-veer-typing-"));
  try {
    const half = "module A {\n    has { int x: 1; }\n    method f() {\n        destroy self;\n        print(1);\n        this.x: 2;\n    }\n}\nint y: 2\nprint(z);\nend\n";
    writeFileSync(join(d, "main.vr"), "print(1);\nend\n"); // the saved text: nothing wrong
    const typed = typedMistakes(parseVeerInfo(veer(d, ["info", "--stdin", "main.vr"], half).stdout));
    writeFileSync(join(d, "main.vr"), half);
    const checked = parseVeerCheck(veer(d, ["check", "--json", "main.vr"]).stdout);
    assert.deepEqual(typed, checked);
    assert.ok(typed.some((m) => m.kind === "hint" && /destroy self/.test(m.message)), "destroy self's hint");
    assert.ok(typed.some((m) => /Veer writes `this` as `self`/.test(m.message)), "this points to self");
  } finally { rmSync(d, { recursive: true, force: true }); }
});

const has022 = version && compareVersions(version, "0.22.0") >= 0 ? false : "Veer 0.22 or newer isn't installed here";

test("with veer: the keys fixture is what veer info writes for it today, and it runs", { skip: has022 }, () => {
  const d = mkdtempSync(join(tmpdir(), "ledger-veer-keys-"));
  cpSync(new URL("./fixtures/veer-keys/", import.meta.url), d, { recursive: true });
  try {
    const info = parseVeerInfo(veer(d, ["info", "main.vr"]).stdout);
    const shape = (i) => i.definitions.map((x) => JSON.stringify([x.name, x.kind, x.type, x.line, x.column, x.single]));
    assert.deepEqual(shape(info), shape(KEYS));
    assert.deepEqual(info.uses, KEYS.uses);
    for (const t of KEYS.tools) assert.deepEqual(info.tools.find((x) => x.type === t.type && x.name === t.name), t);
    assert.equal(veer(d, ["run", "main.vr"]).stdout.replace(/\r\n/g, "\n"), "Grub carries 3\nSnag carries 5\ntrue\nfalse\nSnag 4\nlow\nGrub fell with 10 hp\n1\n");
    // Typed out and filled in, the ready-made checks pass veer check.
    const filled = "int lives: 2;\nint hp: 1;\ncheck lives {\n    when 0 => print(0);\n    or => { }\n}\ncheck {\n    when hp <= 0 => print(1);\n    or => print(2);\n}\nend\n";
    writeFileSync(join(d, "main.vr"), filled);
    assert.equal(veer(d, ["check", "main.vr"]).status, 0);
    assert.equal(veer(d, ["format", "--stdin"], filled).stdout, filled, "and they're laid out as veer format lays them out");
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("with veer: the re-given fields fixture is what veer info writes for it today, and it runs", { skip: has024 }, () => {
  const d = fileURLToPath(new URL("./fixtures/veer-regiven/", import.meta.url));
  const info = parseVeerInfo(veer(d, ["info", "main.vr"]).stdout);
  const shape = (i) => i.definitions.map((x) => JSON.stringify([x.name, x.kind, x.type, x.line, x.column, x.single, x.members]));
  assert.deepEqual(shape(info), shape(REGIVEN));
  assert.deepEqual(info.uses, REGIVEN.uses);
  assert.equal(veer(d, ["run", "main.vr"]).stdout.replace(/\r\n/g, "\n"), "the Lich King 7 5\n7 2 2 7\n");
  assert.equal(veer(d, ["format", "--stdin"], readFileSync(join(d, "main.vr"), "utf8").replace(/\r\n/g, "\n")).stdout, SRC4, "laid out as veer format lays it out");
});

test("with veer: renaming Card's cost renames the short re-given ones too, and keeps what the program prints", { skip: has024 }, () => {
  const d = mkdtempSync(join(tmpdir(), "ledger-veer-regiven-"));
  cpSync(new URL("./fixtures/veer-regiven/", import.meta.url), d, { recursive: true });
  try {
    const before = veer(d, ["run", "main.vr"]).stdout;
    const info = parseVeerInfo(veer(d, ["info", "main.vr"]).stdout);
    const cost = info.definitions.find((x) => x.name === "cost" && x.kind === "field");
    assert.equal(renameProblem([info], cost, "price"), "");
    const lines = readFileSync(join(d, "main.vr"), "utf8").replace(/\r\n/g, "\n").split("\n");
    for (const p of renamePlaces([info], cost).get("main.vr").sort((a, b) => b.column - a.column)) {
      const t = lines[p.line - 1], from = unitCol(t, p.column), to = unitCol(t, p.column + p.length);
      assert.equal(t.slice(from, to), "cost");
      lines[p.line - 1] = t.slice(0, from) + "price" + t.slice(to);
    }
    const after = lines.join("\n");
    assert.match(after, /price: 2;/);
    assert.match(after, /price: 7 \(5\.\.10\);/);
    writeFileSync(join(d, "main.vr"), after);
    assert.equal(veer(d, ["check", "main.vr"]).status, 0, after);
    assert.equal(veer(d, ["run", "main.vr"]).stdout, before);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("with veer: the old word Kind gets Veer's plain mistake, and Kind is a name again", { skip: has024 }, () => {
  const d = mkdtempSync(join(tmpdir(), "ledger-veer-kind-"));
  try {
    writeFileSync(join(d, "main.vr"), "module Card { }\nKind(Card) k: Card;\nend\n");
    const said = parseVeerCheck(veer(d, ["check", "--json", "main.vr"]).stdout);
    assert.ok(said.some((m) => /`Kind` is now written `Blueprint`/.test(m.message)), JSON.stringify(said));
    writeFileSync(join(d, "main.vr"), "state Kind = [Fire, Ice];\nKind k: Kind.Fire;\nprint(k);\nend\n");
    assert.equal(veer(d, ["check", "main.vr"]).status, 0);
  } finally { rmSync(d, { recursive: true, force: true }); }
});
