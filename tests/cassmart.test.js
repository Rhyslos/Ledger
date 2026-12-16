// Cas's smart editing (Cas 0.14's `cas info` and `cas format`): reading the JSON, finding the
// name at a place, its kind and type for hover, suggestions after a dot, renaming everywhere, and
// format's mistakes. tests/fixtures/cas-info-main.json is what Cas 0.14 wrote for
// tests/fixtures/cas-project/main.cas (with its tools cut down to a few). When cas can be found
// (CAS=path/to/cas npm test), the last tests run it for real: a rename across both files must
// leave the program printing exactly the same, and format must leave a file with mistakes alone.
// Since Cas 0.28 fields are written straight in modules, so the test projects were changed and their
// recorded cas info written again with Cas 0.29, keeping the "cas" version and the parts the
// Cas named first wrote (the tests read each as that Cas's). For the rename (0.35) they were all
// recorded again with Cas 0.35.0, which writes the same, field for field, besides those parts.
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
  parseCasInfo, isOldCasAnswer, unitCol, letterCol, nameAt, placesOf, usedElsewhere, describe, whereIs, definitionMarkdown,
  toolMarkdown, typeBase, resolveChain, paramNames, dotSuggestions, namesHere, toolAfter, renameProblem, renamePlaces,
  parseFormatMistakes, isCasName, CAS_WORDS, CAS_UPDATE, CAS_SMART_FROM, moduleAt, startText, summary, blueprintWords,
  blueprintFits, blueprintSuggestions, blueprintWord, blueprintOf, newSuggestions, regivenAt, regivenMarkdown, paramTypes, selfMarkdown, typedMistakes, toolNote, loopKeyNote, keyMarkdown, keySuggestions,
  saveIntoSuggestions, isModuleType,
} from "../src/casinfo.js";
import { parseCasCheck } from "../src/cas.js";
import { casComplete, setCasSmart, casVersion, compareVersions, CHECK_SNIPPETS } from "../src/cas.js";

const RAW = readFileSync(new URL("./fixtures/cas-info-main.json", import.meta.url), "utf8");
const INFO = parseCasInfo(RAW);
const def = (name, kind) => INFO.definitions.find((d) => d.name === name && (!kind || d.kind === kind));

// ---------- reading cas info ----------
test("cas info: the JSON is read with its definitions, uses, files and tools", () => {
  assert.ok(INFO);
  assert.equal(INFO.cas, "0.14.0");
  assert.deepEqual(INFO.files, ["main.cas", "enemies.cas"]);
  assert.equal(INFO.definitions.length, 18);
  assert.equal(INFO.uses.length, 26);
  assert.equal(INFO.byId.get(6).name, "hp");
  assert.ok(INFO.tools.some((t) => t.type === "Array" && t.name === "find"));
});

test("cas info: what isn't its JSON gives null (an older Cas, a crash, another format)", () => {
  assert.equal(parseCasInfo(""), null);
  assert.equal(parseCasInfo("Cas doesn't know that command.\n\nCas, a game-first scripting language."), null);
  assert.equal(parseCasInfo("[]"), null);
  assert.equal(parseCasInfo('{"format": 2, "definitions": [], "uses": []}'), null, "a format Ledger doesn't know");
  assert.equal(parseCasInfo('{"format": 1}'), null);
  assert.equal(parseCasInfo('{"format": 1, "definitions": [], "uses": [] '), null, "cut short");
});

test("cas info: odd entries are left out, and uses of unknown definitions too", () => {
  const info = parseCasInfo(JSON.stringify({ format: 1, definitions: [{ id: 0, name: "x", kind: "variable", type: "int", file: ".\\a.cas", line: 1, column: 5, endColumn: 6, visible: { file: "a.cas", from: 1, to: 2 }, inside: null }, null, { id: 1 }], uses: [{ file: "a.cas", line: 2, column: 1, length: 1, definition: 0 }, { file: "a.cas", line: 2, column: 3, length: 1, definition: 9 }, "x"], tools: [null, { name: "x" }], newField: true }));
  assert.equal(info.definitions.length, 1);
  assert.equal(info.definitions[0].file, "a.cas");
  assert.equal(info.uses.length, 1);
  assert.deepEqual(info.tools, []);
});

test("cas info: random garbage and cut-short JSON never throw (fuzz)", () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  for (let i = 0; i < 400; i++) {
    const cut = RAW.slice(0, Math.floor(rnd() * RAW.length));
    const noisy = [...RAW].map((c) => (rnd() < 0.002 ? String.fromCharCode(32 + Math.floor(rnd() * 90)) : c)).join("");
    for (const t of [cut, noisy]) {
      const info = parseCasInfo(t);
      if (info) { nameAt(info, "main.cas", 12, 3); resolveChain(info, "main.cas", 12, ["goblin"]); namesHere(info, "main.cas", 12); }
    }
  }
});

test("an older Cas's answer is recognised, and 0.14 is the first with info and format", () => {
  assert.ok(isOldCasAnswer("Cas doesn't know that command.\n\nCas, a game-first scripting language."));
  assert.ok(!isOldCasAnswer("(standard input), line 1: A `;` is missing at the end of this statement."));
  assert.equal(CAS_SMART_FROM, "0.14.0");
  assert.ok(compareVersions(casVersion("Cas 0.12.0"), CAS_SMART_FROM) < 0);
  assert.ok(compareVersions(casVersion("Cas 0.14.0"), CAS_SMART_FROM) >= 0);
  assert.match(CAS_UPDATE, /^Update Cas in Settings › Cas to use this/);
});

// ---------- columns ----------
test("columns: Cas counts letters, the editor UTF-16 units", () => {
  assert.equal(unitCol("int hp: 3;", 5), 4);
  assert.equal(letterCol("int hp: 3;", 4), 5);
  // An emoji is one letter to Cas, two units to the editor.
  const line = 'print("🙂", hp);';
  assert.equal(unitCol(line, 13), 13);
  assert.equal(letterCol(line, 13), 13);
  assert.equal(line.slice(unitCol(line, 12), unitCol(line, 14)), "hp");
  assert.equal(unitCol("ab", 9), 8, "past the end keeps counting");
});

// ---------- finding the name at a place ----------
test("the name at a place: a use points at its definition in another file", () => {
  const hit = nameAt(INFO, "main.cas", 12, 27); // goblin.hp on line 12
  assert.equal(hit.def.name, "hp");
  assert.equal(hit.def.file, "enemies.cas");
  assert.equal(hit.def.line, 4);
  assert.equal(hit.isDefinition, false);
  assert.equal(nameAt(INFO, "main.cas", 12, 28).def.name, "hp", "just after the name counts");
  assert.equal(nameAt(INFO, "main.cas", 3, 5).isDefinition, true);
  assert.equal(nameAt(INFO, "main.cas", 13, 1), null, "print is Cas's, not the program's");
  assert.equal(nameAt(INFO, "./main.cas", 1, 9).def.name, "Goblin");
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
  assert.equal(whereIs(INFO, def("hp")), "Goblin's, in enemies.cas, line 4");
  assert.equal(whereIs(INFO, def("score")), "In main.cas, line 3");
  assert.match(definitionMarkdown(INFO, def("Goblin")), /`Goblin — module`\n\nIn enemies.cas, line 3 \(exported\)/);
});

test("hover: a ready-made tool shows its signature and short help", () => {
  const t = toolAfter(INFO, "main.cas", 13, ["scores"], "count", { line: 13, column: 30 });
  assert.equal(t.signature, "method int count(method bool(T item) rule)");
  const md = toolMarkdown(toolAfter(INFO, "main.cas", 13, ["Maths"], "sqrt"));
  assert.match(md, /```cas\nmethod float sqrt\(float x\)\n```/);
  assert.match(md, /Cas's own tool, on Maths/);
  assert.equal(toolAfter(INFO, "main.cas", 13, ["scores"], "nope"), null);
});

// ---------- suggestions after a dot ----------
test("after goblin. come a Goblin's fields, methods and the state Cas keeps", () => {
  const found = resolveChain(INFO, "main.cas", 13, ["goblin"]);
  const s = dotSuggestions(found);
  assert.deepEqual(s.map((x) => x.label), ["hp", "at", "hit", "state", "stateTime", "stateOrigin"]);
  assert.equal(s.find((x) => x.label === "hit").insert, "hit(${1:damage})");
  assert.equal(s.find((x) => x.label === "hp").detail, "int");
});

test("after scores. come the array tools, after Maths. the Maths tools, after a number the number's", () => {
  assert.deepEqual(dotSuggestions(resolveChain(INFO, "main.cas", 13, ["scores"])).map((x) => x.label).sort(), ["count", "find", "remove"]);
  const find = dotSuggestions(resolveChain(INFO, "main.cas", 13, ["scores"])).find((x) => x.label === "find");
  assert.equal(find.insert, "find(${1:rule})");
  assert.equal(dotSuggestions(resolveChain(INFO, "main.cas", 13, ["scores"])).find((x) => x.label === "remove").insert, "remove(${1})", "two ways to call it: no values filled in");
  assert.deepEqual(dotSuggestions(resolveChain(INFO, "main.cas", 13, ["Maths"])).map((x) => x.label), ["sqrt", "pi"]);
  assert.equal(dotSuggestions(resolveChain(INFO, "main.cas", 13, ["Maths"])).find((x) => x.label === "pi").insert, "pi");
  assert.deepEqual(dotSuggestions(resolveChain(INFO, "main.cas", 13, ["score"])).map((x) => x.label), ["padded"]);
});

test("chains and states: goblin.at. gives Vector3's tools, Mood. and Mood.Awake. their options", () => {
  assert.deepEqual(dotSuggestions(resolveChain(INFO, "main.cas", 13, ["goblin", "at"])).map((x) => x.label), ["x", "length"]);
  assert.deepEqual(dotSuggestions(resolveChain(INFO, "main.cas", 13, ["Mood"])).map((x) => x.label), ["Calm", "Awake"]);
  assert.deepEqual(dotSuggestions(resolveChain(INFO, "main.cas", 13, ["Mood", "Awake"])).map((x) => x.label), ["Alert", "Angry"]);
  assert.deepEqual(dotSuggestions(resolveChain(INFO, "main.cas", 13, ["Vector3"])).map((x) => x.label), ["up"], "the tool box, not a value's tools");
  assert.equal(resolveChain(INFO, "main.cas", 13, ["nobody"]), null);
  assert.equal(resolveChain(INFO, "main.cas", 13, ["goblin", "nope"]), null);
  assert.equal(resolveChain(null, "main.cas", 1, ["x"]), null);
});

test("names in reach: a method's values only inside it, and imported names where they're used", () => {
  const at7 = namesHere(INFO, "main.cas", 7).map((d) => d.name);
  assert.ok(at7.includes("a") && at7.includes("score") && at7.includes("Goblin"));
  const at13 = namesHere(INFO, "main.cas", 13).map((d) => d.name);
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

test("the editor's suggestions: smart ones after a dot, Cas's own lists without Cas 0.14", async () => {
  const ctxAt = (text) => new CompletionContext(EditorState.create({ doc: text }), text.length, false);
  setCasSmart(null);
  const plain = await casComplete(ctxAt("Maths.sq"));
  assert.ok(plain.options.some((o) => o.label === "sqrt"), "Maths. still works with an older Cas");
  setCasSmart({ dot: async (ctx, m) => dotSuggestions(resolveChain(INFO, "main.cas", 13, m.text.split(".").slice(0, -1))), names: async () => [{ label: "goblin", detail: "Goblin", kind: "variable" }] });
  const r = await casComplete(ctxAt("print(goblin.h"));
  assert.equal(r.from, "print(goblin.".length);
  assert.deepEqual(r.options.map((o) => o.label), ["hp", "at", "hit", "state", "stateTime", "stateOrigin"]);
  assert.equal(typeof r.options.find((o) => o.label === "hit").apply, "function", "a method fills in its values");
  const words = await casComplete(ctxAt("gob"));
  assert.ok(words.options.some((o) => o.label === "goblin"), "the program's own names beside Cas's words");
  assert.ok(words.options.some((o) => o.label === "module"));
  setCasSmart(null);
});

// ---------- Cas 0.17's single, private and static, and 0.18's abilities ----------
// tests/fixtures/cas-info-modules.json is what Cas 0.18 wrote for tests/fixtures/cas-modules/main.cas
// (with its tools cut down to one): abilities, a module that can them, one built on it, private
// and static parts, and a single module.
const RAW2 = readFileSync(new URL("./fixtures/cas-info-modules.json", import.meta.url), "utf8");
const MODS = parseCasInfo(RAW2);
const def2 = (name, kind, inside) => MODS.definitions.find((d) => d.name === name && (!kind || d.kind === kind) && (inside == null || MODS.byId.get(d.inside)?.name === inside));
const labels = (line, chain) => dotSuggestions(resolveChain(MODS, "main.cas", line, chain)).map((x) => x.label);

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
  const hit = nameAt(MODS, "main.cas", 53, 3);
  assert.equal(hit.def.name, "hit");
  assert.equal(whereIs(MODS, hit.def), "Hittable's, in main.cas, line 2");
});

test("the module whose own code holds a line", () => {
  assert.equal(moduleAt(MODS, "main.cas", 20).name, "Goblin");
  assert.equal(moduleAt(MODS, "main.cas", 39).name, "Orc");
  assert.equal(moduleAt(MODS, "main.cas", 47).name, "Game");
  assert.equal(moduleAt(MODS, "main.cas", 54), null, "the top of the file");
  assert.equal(moduleAt(MODS, "main.cas", 2), null, "an ability isn't a module");
  assert.equal(moduleAt(null, "main.cas", 2), null);
});

test("after h. (a Hittable) come the ability's methods; after Burnable's, those it builds on too", () => {
  assert.deepEqual(labels(54, ["h"]), ["hit"]);
  const s = dotSuggestions(resolveChain(MODS, "main.cas", 54, ["h"]));
  assert.equal(s[0].insert, "hit(${1:damage})");
  const burnable = dotSuggestions({ members: def2("Burnable").members, of: def2("Burnable") });
  assert.deepEqual(burnable.map((x) => [x.label, x.info]), [["burn", ""], ["hit", "From Hittable"]]);
  assert.equal(resolveChain(MODS, "main.cas", 54, ["Hittable"]), null, "an ability isn't used by its name");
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

test("an older Cas marked nothing, so its suggestions are left as they were", () => {
  const old = parseCasInfo(RAW2.replace('"cas": "0.18.0"', '"cas": "0.16.0"'));
  assert.deepEqual(dotSuggestions(resolveChain(old, "main.cas", 54, ["g"])).map((x) => x.label), ["count", "hp", "rage", "hit", "burn", "growl", "spawn"]);
  assert.deepEqual(dotSuggestions(resolveChain(old, "main.cas", 54, ["Game"])).map((x) => x.label), ["score", "addPoint"]);
});

test("names in reach include abilities, and the new words are offered as you type", async () => {
  const at54 = namesHere(MODS, "main.cas", 54).map((d) => d.name);
  for (const n of ["Hittable", "Burnable", "Goblin", "Orc", "Game", "g", "h"]) assert.ok(at54.includes(n), n);
  const ctxAt = (text) => new CompletionContext(EditorState.create({ doc: text }), text.length, false);
  setCasSmart(null);
  for (const [typed, word] of [["sin", "single"], ["priv", "private"], ["stat", "static"], ["bas", "base"], ["abil", "ability"], ["ca", "can"]]) {
    const r = await casComplete(ctxAt(typed));
    assert.ok(r.options.some((o) => o.label === word), word);
  }
});

test("rename: Cas 0.17's and 0.18's words can't be names", () => {
  for (const w of ["single", "private", "static", "base", "ability", "can"]) {
    assert.ok(CAS_WORDS.has(w), w);
    assert.match(renameProblem([MODS], def2("hp"), w), /one of Cas's own words/, w);
  }
  assert.equal(renameProblem([MODS], def2("hp"), "health"), "");
  assert.match(renameProblem([MODS], def2("hp"), "rage"), /Goblin already has a field called `rage`/, "private ones count too");
});

// ---------- Cas 0.19's starting values, 0.20's hints, blueprints and freed words ----------
// tests/fixtures/cas-info-blueprints.json is what Cas 0.24 wrote for tests/fixtures/cas-blueprints/main.cas
// (with its tools cut down to one): an ability, two modules that can it and one that can't, a
// field's hints under groups, a method taking a blueprint (a kind before Cas 0.24), and fields
// named with freed words.
const RAW3 = readFileSync(new URL("./fixtures/cas-info-blueprints.json", import.meta.url), "utf8");
const BLUE = parseCasInfo(RAW3);
const def3 = (name, kind) => BLUE.definitions.find((d) => d.name === name && (!kind || d.kind === kind));

test("cas info 0.20: its words are read, and an older Cas's info has none", () => {
  assert.ok(BLUE.words.kept.has("Blueprint") && BLUE.words.kept.has("module"));
  assert.ok(!BLUE.words.kept.has("Kind"), "Kind is a plain name again in Cas 0.24");
  assert.ok(BLUE.words.inPlace.has("first") && BLUE.words.inPlace.has("has"));
  assert.ok(!BLUE.words.kept.has("first"));
  assert.equal(MODS.words, null);
  assert.equal(parseCasInfo(RAW3.replace('"kept": [', '"kept": 7, "x": [')).words, null, "words that aren't a list are left out");
});

test("rename: with Cas 0.20, freed words can be names, kept ones (and Blueprint) can't", () => {
  for (const w of ["from", "by", "over", "ease", "then", "when", "error", "all", "first", "strict", "can", "group", "has"])
    assert.equal(renameProblem([BLUE], def3("regen"), w), "", w);
  for (const w of ["Blueprint", "module", "loop", "single"]) assert.match(renameProblem([BLUE], def3("regen"), w), /one of Cas's own words/, w);
  // Freed words are still names a module may already have.
  assert.match(renameProblem([BLUE], def3("parts"), "first"), /Entity already has a field called `first`/);
  // Cas 0.24 gave Kind back as a name.
  assert.equal(renameProblem([BLUE], def3("regen"), "Kind"), "");
  // An older Cas kept them all, and knows no Kind or Blueprint.
  assert.match(renameProblem([MODS], def2("hp"), "first"), /one of Cas's own words/);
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
  assert.match(md, /slider goes from 0 to 20; Cas never holds the value to it/);
  assert.match(definitionMarkdown(BLUE, def3("tag")), /Under \*\*Looks\*\*/);
  assert.doesNotMatch(definitionMarkdown(BLUE, def3("mp")), /Properties panel/);
});

test("hover: every kind of starting value is written as Cas writes it", () => {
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

test("blueprints: Cas 0.24 writes Blueprint, Cas 0.20 to 0.23 wrote Kind, and Kind is a plain name from 0.24", () => {
  assert.equal(blueprintWord("0.24.0"), "Blueprint");
  assert.equal(blueprintWord("0.25.3"), "Blueprint");
  assert.equal(blueprintWord("0.23.0"), "Kind");
  assert.equal(blueprintWord(""), "Blueprint", "an unknown Cas is taken as new");
  assert.equal(blueprintOf(BLUE, "Blueprint(Component)"), "Component");
  assert.equal(blueprintOf(BLUE, "Blueprint"), null);
  assert.equal(blueprintOf(BLUE, "Kind"), undefined, "a state or module of the program's own, called Kind");
  assert.equal(blueprintOf(BLUE, "Kind(Component)"), undefined);
  assert.equal(blueprintOf(BLUE, "Array(Blueprint)"), undefined);
  // The same program as an older Cas wrote it, with Kind.
  const old = parseCasInfo(RAW3.replace(/Blueprint/g, "Kind").replace('"cas": "0.24.0"', '"cas": "0.23.0"'));
  assert.equal(blueprintOf(old, "Kind(Component)"), "Component");
  assert.equal(blueprintOf(old, "Blueprint"), undefined);
  assert.match(definitionMarkdown(old, old.definitions.find((d) => d.name === "get")), /`Kind\(Component\)` is a blueprint, naming Health, Mana/);
  assert.deepEqual(blueprintSuggestions(old, "main.cas", def3("h").line, ["other"], "get").map((s) => s.label), ["Health", "Mana"]);
  const older = parseCasInfo(RAW3.replace(/Blueprint/g, "Kind").replace('"cas": "0.24.0"', '"cas": "0.20.0"'));
  assert.doesNotMatch(definitionMarkdown(older, older.definitions.find((d) => d.name === "k")), /`new k`/, "new from a kind came in Cas 0.23");
});

test("suggestions: after other.get( the modules that fit, and nothing for a method without a blueprint", () => {
  assert.deepEqual(paramTypes("method K(Blueprint(Component) K, int n: 2)"), ["Blueprint(Component)", "int"]);
  assert.deepEqual(paramTypes("method()"), []);
  assert.equal(paramTypes("int"), null);
  const line = def3("h").line;
  assert.deepEqual(blueprintSuggestions(BLUE, "main.cas", line, ["other"], "get").map((s) => s.label), ["Health", "Mana"]);
  assert.deepEqual(blueprintSuggestions(BLUE, "main.cas", line, ["other"], "has").map((s) => s.label), ["Health", "Mana"]);
  assert.deepEqual(blueprintSuggestions(BLUE, "main.cas", def3("has", "method").line + 1, [], "get").map((s) => s.label), ["Health", "Mana"], "inside Entity, get( by its name");
  assert.deepEqual(blueprintSuggestions(BLUE, "main.cas", line, ["other", "parts"], "add"), []);
  assert.deepEqual(blueprintSuggestions(BLUE, "main.cas", line, ["nobody"], "get"), []);
  assert.deepEqual(blueprintSuggestions(null, "main.cas", line, ["other"], "get"), []);
});

test("suggestions: the blueprints come first after other.get(, beside the rest", async () => {
  const text = "Health h: other.get(";
  const ctx = (t) => new CompletionContext(EditorState.create({ doc: t }), t.length, false);
  setCasSmart({ dot: async () => null, names: async () => [{ label: "other", kind: "variable" }], blueprints: async (c, m) => (m.text.startsWith("other.get(") ? blueprintSuggestions(BLUE, "main.cas", def3("h").line, ["other"], "get") : []) });
  try {
    const r = await casComplete(ctx(text));
    assert.equal(r.from, text.length);
    assert.deepEqual(r.options.slice(0, 2).map((o) => o.label), ["Health", "Mana"]);
    assert.ok(r.options[0].boost > 0);
    const typed = await casComplete(ctx(text + "He"));
    assert.equal(typed.from, text.length);
    assert.ok(typed.options.some((o) => o.label === "Health"));
    // Not a blueprint's place: as before.
    const plain = await casComplete(ctx("print(oth"));
    assert.ok(!plain.options.some((o) => o.label === "Health"));
  } finally { setCasSmart(null); }
});

// ---------- Cas 0.23: new from a blueprint, and short re-given fields ----------
// tests/fixtures/cas-info-regiven.json is what Cas 0.24 wrote for tests/fixtures/cas-regiven/main.cas
// (with its tools cut down to Array's first and count): Card, Undead like Card and LichKing like
// Undead giving Card's fields new starting values written short, a single Deck with an array of
// blueprints and a method making a K, and modules made with `new b`, `new pool[1] { … }`,
// `new (…)` and `Deck.make(LichKing)`.
const RAW_REGIVEN = readFileSync(new URL("./fixtures/cas-info-regiven.json", import.meta.url), "utf8");
const REGIVEN = parseCasInfo(RAW_REGIVEN);
const SRC4 = readFileSync(new URL("./fixtures/cas-regiven/main.cas", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const LINES4 = SRC4.split("\n");
const def4 = (name, kind) => REGIVEN.definitions.find((d) => d.name === name && (!kind || d.kind === kind));
/** The line (from 1) and Cas's column of the `n`th `word` written in the fixture, and the text before it. */
function at4(word, n = 1) {
  let i = -1;
  for (let k = 0; k < n; k++) i = SRC4.indexOf(word, i + 1);
  const line = SRC4.slice(0, i).split("\n").length, from = SRC4.lastIndexOf("\n", i - 1) + 1;
  return { line, column: letterCol(LINES4[line - 1], i - from), before: SRC4.slice(0, i) };
}
const regivenHere = (word, n) => {
  const p = at4(word, n), hit = nameAt(REGIVEN, "main.cas", p.line, p.column);
  return { hit, found: hit && regivenAt(REGIVEN, "main.cas", p.line, hit.def, p.before) };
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
  assert.match(md, /Written in Card: main\.cas, line 4 \(F12 goes there\)\./);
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
  assert.equal(regivenAt(REGIVEN, "main.cas", 5, def4("cost"), "module Card {\n    has {\n        group \"{\";\n        int "), null, "Card's own field is its definition");
  assert.equal(regivenAt(null, "main.cas", 1, def4("cost"), "has {"), null);
  assert.equal(regivenAt(REGIVEN, "main.cas", 1, def4("c"), "has {"), null, "only fields");
  // A has with a brace in text or a comment before the name still counts.
  const p = at4("attack: 5");
  const tricky = p.before.replace("module LichKing like Undead {\n    has {", "module LichKing like Undead {\n    has { -- {\n");
  assert.ok(regivenAt(REGIVEN, "main.cas", p.line, def4("attack"), tricky));
});

test("F12 and rename: a short re-given field leads to Card's field", () => {
  const p = at4("attack: 5");
  const hit = nameAt(REGIVEN, "main.cas", p.line, p.column);
  assert.equal(hit.def.line, 5, "Card's `int attack: 1;`");
  assert.equal(hit.def.inside, def4("Card").id);
  const places = placesOf([REGIVEN], def4("cost")).map((x) => x.line);
  assert.ok(places.includes(14) && places.includes(19), "Undead's and LichKing's short fields are renamed with it");
});

test("suggestions: after new, the modules that can be made and the blueprints in reach", () => {
  const line = def4("lich").line;
  const s = newSuggestions(REGIVEN, "main.cas", line);
  assert.deepEqual(s.map((x) => x.label), ["Card", "Undead", "LichKing", "b", "pool"], "not Deck, a single module; not c, a Card");
  assert.equal(s.find((x) => x.label === "b").info, "Makes a module from this blueprint, kept as a Card");
  assert.equal(s.find((x) => x.label === "pool").insert, "pool[${1:0}]");
  // Inside Deck.make, its K, and Deck's own pool.
  const inside = newSuggestions(REGIVEN, "main.cas", def4("make").line + 1).map((x) => x.label);
  assert.ok(inside.includes("K") && inside.includes("pool"), inside.join());
  // Before Cas 0.23, only the modules.
  const old = parseCasInfo(RAW_REGIVEN.replace('"cas": "0.24.0"', '"cas": "0.22.1"'));
  assert.deepEqual(newSuggestions(old, "main.cas", line).map((x) => x.label), ["Card", "Undead", "LichKing"]);
  assert.deepEqual(newSuggestions(null, "main.cas", line), []);
});

test("suggestions: after `new ` the made hook's list comes first; not after x.new", async () => {
  const ctx = (t) => new CompletionContext(EditorState.create({ doc: t }), t.length, false);
  let asked = 0;
  setCasSmart({ dot: async () => null, names: async () => [], made: async () => { asked++; return newSuggestions(REGIVEN, "main.cas", def4("lich").line); } });
  try {
    const r = await casComplete(ctx("Card c: new "));
    assert.deepEqual(r.options.slice(0, 5).map((o) => o.label), ["Card", "Undead", "LichKing", "b", "pool"]);
    assert.ok(r.options[0].boost > 0);
    const typed = await casComplete(ctx("Card c: new Li"));
    assert.equal(typed.from, "Card c: new ".length);
    assert.ok(typed.options.some((o) => o.label === "LichKing"));
    assert.equal(asked, 2);
    await casComplete(ctx("print(renew"));
    await casComplete(ctx("x.new "));
    assert.equal(asked, 2, "renew and x.new aren't Cas's new");
  } finally { setCasSmart(null); }
});

// ---------- renaming ----------
test("rename: every place in every file, once each", () => {
  const byFile = renamePlaces([INFO], def("hp"));
  assert.deepEqual([...byFile.keys()].sort(), ["enemies.cas", "main.cas"]);
  assert.deepEqual(byFile.get("main.cas").map((p) => `${p.line}:${p.column}`), ["10:29", "12:26"]);
  assert.deepEqual(byFile.get("enemies.cas").map((p) => `${p.line}:${p.column}:${p.length}`), ["4:9:2", "8:9:2"]);
});

test("rename: refuses names Cas doesn't allow, with a way forward", () => {
  assert.match(renameProblem([INFO], def("hp"), "2hp"), /isn't a name Cas allows.*like `bestScore`/);
  assert.match(renameProblem([INFO], def("hp"), "max-hp"), /isn't a name Cas allows/);
  assert.match(renameProblem([INFO], def("hp"), ""), /isn't a name Cas allows/);
  assert.match(renameProblem([INFO], def("hp"), "loop"), /one of Cas's own words.*`myLoop`/);
  assert.match(renameProblem([INFO], def("hp"), "stateTime"), /kept by Cas/);
  assert.ok(isCasName("_x2") && !isCasName("blåbær"));
  assert.ok(CAS_WORDS.has("strict") && CAS_WORDS.has("Maths"));
});

test("rename: refuses a name that's already used where this one is", () => {
  assert.match(renameProblem([INFO], def("hp"), "at"), /Goblin already has a field called `at`/);
  assert.match(renameProblem([INFO], def("score"), "scores"), /already a variable in main.cas, line 4/);
  assert.match(renameProblem([INFO], def("a"), "b"), /already a parameter in main.cas, line 6/);
  assert.match(renameProblem([INFO], def("roar"), "hit"), /Boss already has a method called `hit`/, "a module built with like has its parent's too");
  assert.match(renameProblem([INFO], def("Calm"), "Awake"), /Mood already has an option called `Awake`/);
  assert.match(renameProblem([INFO], def("Alert"), "Angry"), /`Awake.Angry`/);
  assert.match(renameProblem([INFO], def("Goblin"), "score"), /already a variable in main.cas/, "an exported name meets the names of a file that imports it");
});

test("rename: a name used in its own place only is fine, and the same name elsewhere doesn't clash", () => {
  assert.equal(renameProblem([INFO], def("hp"), "health"), "");
  assert.equal(renameProblem([INFO], def("a"), "left"), "");
  assert.equal(renameProblem([INFO], def("damage"), "a"), "", "a method's values in different methods can share names");
  assert.equal(renameProblem([INFO], def("Calm"), "Alert"), "", "Alert is Awake's, not Mood's own");
});

// ---------- cas format --stdin ----------
test("format: its mistakes, with their lines", () => {
  const err = "(standard input), line 1: A `;` is missing at the end of this statement. Every statement ends with `;`.\nIt has mistakes, so it was left as it is.\n";
  assert.deepEqual(parseFormatMistakes(err), [{ line: 1, column: 0, message: "A `;` is missing at the end of this statement. Every statement ends with `;`." }]);
  assert.deepEqual(parseFormatMistakes("(standard input), line 2, column 7: Something.\r\n"), [{ line: 2, column: 7, message: "Something." }]);
  assert.deepEqual(parseFormatMistakes(""), []);
  assert.deepEqual(parseFormatMistakes("thread 'main' panicked"), []);
});

// ---------- Cas 0.21's self, and mistakes while typing ----------
// tests/fixtures/cas-info-self.json is what Cas 0.21 wrote for tests/fixtures/cas-self/main.cas
// (with its tools cut down to three): a Goblin using self.hp, self.rage, `send Died(self)` and
// `destroy self`, with a static count, and a single module Game using self.score.
const RAW4 = readFileSync(new URL("./fixtures/cas-info-self.json", import.meta.url), "utf8");
const SELF = parseCasInfo(RAW4);
const SELF_SRC = readFileSync(new URL("./fixtures/cas-self/main.cas", import.meta.url), "utf8").replace(/\r\n/g, "\n").split("\n");
const lineOf = (text) => SELF_SRC.findIndex((l) => l.includes(text)) + 1;

test("after self. come the module's own fields and methods, private ones too, never static ones", () => {
  const names = (line) => dotSuggestions(resolveChain(SELF, "main.cas", line, ["self"])).map((x) => x.label).sort();
  assert.deepEqual(names(lineOf("self.hp: hp;")), ["hit", "hp", "rage", "setHp"]);
  assert.deepEqual(names(lineOf("self.score +: n;")), ["add", "score"], "in a single module, its own parts");
  // The same Goblin seen from outside: no private rage.
  assert.deepEqual(dotSuggestions(resolveChain(SELF, "main.cas", lineOf("g.setHp(4)"), ["g"])).map((x) => x.label).sort(), ["hit", "hp", "setHp"]);
  // Further along the chain: self.hp. is an int's tools.
  assert.ok(resolveChain(SELF, "main.cas", lineOf("self.hp: hp;"), ["self", "hp"]).tools);
  assert.equal(resolveChain(SELF, "main.cas", lineOf("g.setHp(4)"), ["self"]), null, "outside a module, self is nothing Ledger can follow");
});

test("hover on self: this Goblin itself, the single module itself, or where self works", () => {
  assert.match(selfMarkdown(SELF, "main.cas", lineOf("self.hp: hp;")), /^`self — this Goblin itself`/);
  assert.match(selfMarkdown(SELF, "main.cas", lineOf("self.score +: n;")), /^`self — Game itself`.*same as `Game`/s);
  assert.match(selfMarkdown(SELF, "main.cas", lineOf("g.setHp(4)")), /only means something inside a module's own code/);
});

test("self.hp is the field: its uses are the field's, and the method's value of the same name stays apart", () => {
  const at = lineOf("self.hp: hp;"), text = SELF_SRC[at - 1];
  const field = nameAt(SELF, "main.cas", at, text.indexOf("hp") + 1);
  assert.equal(field.def.kind, "field");
  const value = nameAt(SELF, "main.cas", at, text.lastIndexOf("hp") + 1);
  assert.equal(value.def.kind, "parameter");
  assert.equal(nameAt(SELF, "main.cas", at, text.indexOf("self") + 1), null, "self itself is no name to rename");
  assert.ok(placesOf([SELF], field.def).length >= 4);
});

test("rename: self can't be a name, from Cas 0.21's words and from an older Cas's list", () => {
  assert.ok(SELF.words.kept.has("self"));
  assert.match(renameProblem([SELF], SELF.definitions.find((d) => d.name === "rage"), "self"), /one of Cas's own words.*`mySelf`/);
  assert.match(renameProblem([INFO], def("hp"), "self"), /one of Cas's own words/);
  assert.ok(CAS_WORDS.has("self"));
  assert.equal(renameProblem([SELF], SELF.definitions.find((d) => d.name === "rage"), "me"), "", "me stays an ordinary name");
});

test("mistakes while typing: cas info's mistakes read as cas check's", () => {
  const info = parseCasInfo(RAW4.replace('"mistakes": []', '"mistakes": [{"kind": "mistake", "file": "main.cas", "line": 13, "column": 9, "message": "A `;` is missing."}, {"kind": "hint", "file": "main.cas", "line": 21, "column": 13, "message": "This line never runs."}, {"file": "", "line": 0, "message": "No place."}]'));
  assert.deepEqual(typedMistakes(info), [
    { kind: "mistake", file: "main.cas", line: 13, column: 9, message: "A `;` is missing." },
    { kind: "hint", file: "main.cas", line: 21, column: 13, message: "This line never runs." },
    { kind: "mistake", file: "main.cas", line: 1, column: 1, message: "No place." },
  ]);
  assert.deepEqual(typedMistakes(SELF), [], "no mistakes: an empty list, which clears the squiggles");
  assert.equal(typedMistakes(parseCasInfo(RAW4.replace('"mistakes": []', '"nomistakes": []'))), null, "an answer without a list leaves things as they are");
  assert.equal(typedMistakes(null), null, "no answer at all: the last mistakes stay");
});

// ---------- Cas 0.22: modules as keys, saving modules, check on values ----------
// tests/fixtures/cas-info-keys.json is what Cas 0.22.1 wrote for tests/fixtures/cas-keys/main.cas
// (with its tools cut down to Save's read and write and Array's get and count): goblins as an
// array's keys, a loop naming its keys as Goblins, a single Game saved and put back, a Goblin
// read back from a save, and a check on a value and one with questions.
const RAW5 = readFileSync(new URL("./fixtures/cas-info-keys.json", import.meta.url), "utf8");
const KEYS = parseCasInfo(RAW5);
const KEYS_SRC = readFileSync(new URL("./fixtures/cas-keys/main.cas", import.meta.url), "utf8").replace(/\r\n/g, "\n").split("\n");
const keysLine = (text) => KEYS_SRC.findIndex((l) => l.includes(text)) + 1;
const def5 = (name, line) => KEYS.definitions.find((d) => d.name === name && (line == null || d.line === line));

test("Cas 0.22: a loop's key named by its module says so on hover, a key of any other type doesn't", () => {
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
  // What the type key can hold: modules too, from Cas 0.22.
  assert.match(keyMarkdown("0.22.1"), /or a module \(`loot\[goblin\]: 3;`\)/);
  assert.match(keyMarkdown("0.21.1"), /a whole number\. Used in a loop/);
});

test("Cas 0.22: after loot[ and loot.get( the module values in reach come first, as keys", () => {
  const at = keysLine("loot[snag]: 5;");
  assert.deepEqual(keySuggestions(KEYS, "main.cas", at, ["loot"]).map((x) => x.label), ["grub", "snag", "back"], "back too: what's made at the top of the file is seen all through it");
  assert.equal(keySuggestions(KEYS, "main.cas", at, ["loot"])[0].info, "A module as a key");
  // Not an array: nothing special.
  assert.deepEqual(keySuggestions(KEYS, "main.cas", at, ["grub"]), []);
  assert.deepEqual(keySuggestions(KEYS, "main.cas", at, []), []);
  // An older Cas can't key by modules.
  assert.deepEqual(keySuggestions({ ...KEYS, cas: "0.21.1" }, "main.cas", at, ["loot"]), []);
});

test("Cas 0.22: Save.read(\"game\", offers the single modules, then the module values", () => {
  const at = keysLine('Save.read("game", Game);');
  const s = saveIntoSuggestions(KEYS, "main.cas", at);
  assert.deepEqual(s.map((x) => x.label), ["Game", "grub", "snag", "back"]);
  assert.equal(s[0].detail, "single module");
  assert.deepEqual(saveIntoSuggestions({ ...KEYS, cas: "0.21.1" }, "main.cas", at), []);
});

test("Cas 0.22: Save.read and Save.write say on hover and in suggestions what saving a module does", () => {
  const read = toolAfter(KEYS, "main.cas", keysLine("Save.read(\"hero\")"), ["Save"], "read");
  const write = toolAfter(KEYS, "main.cas", keysLine("Save.write(\"hero\""), ["Save"], "write");
  assert.match(toolNote(read, "0.22.1"), /`Save\.read\("game", Game\);` puts a save back into a module already made/);
  assert.match(toolNote(write, "0.22.1"), /comes back as `nothing`.*module as a key can't be saved/s);
  assert.equal(toolNote(read, "0.21.1"), "", "an older Cas can't");
  assert.equal(toolNote({ ...read, signature: "method T read(string name, Module into)" }, "0.23.0"), "", "once cas info lists the second form, it says it itself");
  assert.equal(toolNote(KEYS.tools.find((t) => t.type === "Array" && t.name === "get"), "0.22.1"), "");
  const md = toolMarkdown(read, KEYS.cas);
  assert.match(md, /^```cas\nmethod T read\(string name\)\n```\n\nThe value kept under that name, or nothing\. A module comes back too/);
  const s = dotSuggestions(resolveChain(KEYS, "main.cas", keysLine("Save.read(\"hero\")"), ["Save"]));
  assert.match(s.find((x) => x.label === "read").info, /^the value kept under that name, or nothing\. A module comes back too/);
  assert.equal(toolMarkdown(read), toolMarkdown(read, ""), "no version known: said as for the newest");
});

test("Cas 0.22: the editor's suggestions after loot[, loot.has(key: and Save.read(\"game\", ", async () => {
  const ctx = (t) => new CompletionContext(EditorState.create({ doc: t }), t.length, false);
  const asked = [];
  setCasSmart({
    dot: async () => null, names: async () => [{ label: "lives", kind: "variable" }], kinds: async () => [],
    keys: async (c, m) => { asked.push(m.text); return keySuggestions(KEYS, "main.cas", keysLine("loot[snag]: 5;"), ["loot"]); },
    saveInto: async () => saveIntoSuggestions(KEYS, "main.cas", keysLine('Save.read("game", Game);')),
  });
  try {
    for (const text of ["loot[", "loot[sn", "print(loot.get(", "is loot.has(key: "]) {
      const r = await casComplete(ctx(text));
      assert.deepEqual(r.options.slice(0, 2).map((o) => o.label), ["grub", "snag"], text);
      assert.equal(r.from, text.length - /\w*$/.exec(text)[0].length, text);
    }
    assert.deepEqual(asked, ["loot[", "loot[sn", "loot.get(", "loot.has(key: "]);
    const r = await casComplete(ctx('Save.read("game", '));
    assert.equal(r.options[0].label, "Game");
    assert.ok(r.options[0].boost > 0);
    // Elsewhere, as before.
    asked.length = 0;
    const plain = await casComplete(ctx("print(liv"));
    assert.ok(!plain.options.some((o) => o.label === "grub"));
    assert.deepEqual(asked, []);
  } finally { setCasSmart(null); }
});

test("Cas 0.22: check comes ready-made, on a value and with questions, each with its or =>", async () => {
  const ctx = (t) => new CompletionContext(EditorState.create({ doc: t }), t.length, false);
  setCasSmart(null);
  const r = await casComplete(ctx("che"));
  const checks = r.options.filter((o) => o.label === "check");
  assert.equal(checks.length, 3, "the word, and the two ready-made blocks");
  assert.deepEqual(CHECK_SNIPPETS.map((o) => o.detail), ["on a value: when 0 => …; or => …", "with questions: the first yes wins"]);
  // Each one, typed out, is a check Cas accepts once its gaps are filled.
  const doc = (o) => { let out = ""; o.apply({ state: EditorState.create({ doc: "", extensions: indentUnit.of("    ") }), dispatch: (tr) => (out = tr.state.doc.toString()) }, o, 0, 0); return out; };
  assert.equal(doc(CHECK_SNIPPETS[0]), "check lives {\n    when 0 => ;\n    or => { }\n}");
  assert.equal(doc(CHECK_SNIPPETS[1]), "check {\n    when hp <= 0 => ;\n    or => ;\n}");
});

// ---------- with cas itself ----------
const CAS = process.env.CAS || "cas";
const version = casVersion(spawnSync(CAS, ["--version"], { encoding: "utf8" }).stdout || "");
const hasSmart = version && compareVersions(version, CAS_SMART_FROM) >= 0;
const skip = hasSmart ? false : "Cas 0.14 or newer isn't installed here (set CAS to its path to run this)";
const cas = (cwd, args, input) => spawnSync(CAS, args, { cwd, input, encoding: "utf8" });
const project = () => { const d = mkdtempSync(join(tmpdir(), "ledger-cas-")); cpSync(new URL("./fixtures/cas-project/", import.meta.url), d, { recursive: true }); return d; };

test("with cas: the fixture is what cas info writes for it today", { skip }, () => {
  const d = project();
  try {
    const info = parseCasInfo(cas(d, ["info", "main.cas"]).stdout);
    assert.deepEqual(info.definitions.map((x) => `${x.name}:${x.kind}:${x.type}:${x.file}:${x.line}:${x.column}`), INFO.definitions.map((x) => `${x.name}:${x.kind}:${x.type}:${x.file}:${x.line}:${x.column}`));
    assert.equal(info.uses.length, INFO.uses.length);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("with cas: the abilities fixture is what cas info writes for it today", { skip: version && compareVersions(version, "0.18.0") >= 0 ? false : "Cas 0.18 or newer isn't installed here" }, () => {
  const info = parseCasInfo(cas(fileURLToPath(new URL("./fixtures/cas-modules/", import.meta.url)), ["info", "main.cas"]).stdout);
  const shape = (i) => i.definitions.map((x) => JSON.stringify([x.name, x.kind, x.type, x.line, x.column, x.private, x.static, x.single, x.can, x.members?.map((m) => [m.name, m.from, m.private, m.static])]));
  assert.deepEqual(shape(info), shape(MODS));
  assert.equal(info.uses.length, MODS.uses.length);
});

test("with cas: renaming everywhere (unsaved text through --stdin) keeps what the program prints", { skip }, () => {
  const d = project();
  try {
    const before = cas(d, ["run", "main.cas"]).stdout;
    // enemies.cas as if typed but not saved: an extra blank line at the top moves everything down.
    const edited = "\n" + readFileSync(join(d, "enemies.cas"), "utf8");
    const fileInfo = parseCasInfo(cas(d, ["info", "--stdin", "enemies.cas"], edited).stdout);
    const hp = nameAt(fileInfo, "enemies.cas", 5, 10).def;
    assert.equal(hp.name, "hp");
    // enemies.cas doesn't import main.cas, so main.cas's run finds the uses there; that run reads
    // enemies.cas from the disk, so the editor saves it first, as Ledger asks to.
    writeFileSync(join(d, "enemies.cas"), edited);
    const mainInfo = parseCasInfo(cas(d, ["info", "main.cas"]).stdout);
    assert.equal(renameProblem([fileInfo, mainInfo], hp, "health"), "");
    const byFile = renamePlaces([fileInfo, mainInfo], hp);
    assert.deepEqual([...byFile.keys()].sort(), ["enemies.cas", "main.cas"]);
    for (const [file, places] of byFile) {
      const lines = readFileSync(join(d, file), "utf8").split("\n");
      for (const p of [...places].sort((a, b) => b.column - a.column)) {
        const t = lines[p.line - 1], from = unitCol(t, p.column), to = unitCol(t, p.column + p.length);
        assert.equal(t.slice(from, to), "hp");
        lines[p.line - 1] = t.slice(0, from) + "health" + t.slice(to);
      }
      writeFileSync(join(d, file), lines.join("\n"));
    }
    assert.equal(cas(d, ["check", "main.cas"]).status, 0);
    assert.equal(cas(d, ["run", "main.cas"]).stdout, before);
    assert.ok(!readFileSync(join(d, "enemies.cas"), "utf8").includes("hp"));
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("with cas: format --stdin lays code out, and leaves code with mistakes alone", { skip }, () => {
  const ok = cas(".", ["format", "--stdin"], "int  x:1;\nprint( x );\nend\n");
  assert.equal(ok.status, 0);
  assert.equal(ok.stdout, "int x: 1;\nprint(x);\nend\n");
  const bad = cas(".", ["format", "--stdin"], "int  x:1\nprint( x );\nend\n");
  assert.equal(bad.status, 1);
  assert.equal(bad.stdout, "", "nothing to put in place of the text");
  assert.equal(parseFormatMistakes(bad.stderr)[0].line, 1);
});

const has024 = version && compareVersions(version, "0.24.0") >= 0 ? false : "Cas 0.24 or newer isn't installed here";

test("with cas: the blueprints fixture is what cas info writes for it today", { skip: has024 }, () => {
  const info = parseCasInfo(cas(fileURLToPath(new URL("./fixtures/cas-blueprints/", import.meta.url)), ["info", "main.cas"]).stdout);
  const shape = (i) => i.definitions.map((x) => JSON.stringify([x.name, x.kind, x.type, x.line, x.column, x.start, x.range, x.tip, x.group, x.can]));
  assert.deepEqual(shape(info), shape(BLUE));
  assert.equal(info.uses.length, BLUE.uses.length);
  assert.deepEqual([...info.words.kept], [...BLUE.words.kept]);
  assert.deepEqual([...info.words.inPlace], [...BLUE.words.inPlace]);
});

test("with cas: renaming to a freed word (and renaming K) keeps what the program prints", { skip: has024 }, () => {
  const d = mkdtempSync(join(tmpdir(), "ledger-cas-blueprints-"));
  cpSync(new URL("./fixtures/cas-blueprints/", import.meta.url), d, { recursive: true });
  try {
    const before = cas(d, ["run", "main.cas"]).stdout;
    const renameAt = (pick, to) => {
      const info = parseCasInfo(cas(d, ["info", "main.cas"]).stdout);
      const target = info.definitions.find(pick);
      assert.equal(renameProblem([info], target, to), "", to);
      const lines = readFileSync(join(d, "main.cas"), "utf8").split("\n");
      for (const p of renamePlaces([info], target).get("main.cas").sort((a, b) => b.column - a.column)) {
        const t = lines[p.line - 1], from = unitCol(t, p.column), to2 = unitCol(t, p.column + p.length);
        assert.equal(t.slice(from, to2), target.name);
        lines[p.line - 1] = t.slice(0, from) + to + t.slice(to2);
      }
      writeFileSync(join(d, "main.cas"), lines.join("\n"));
      assert.equal(cas(d, ["check", "main.cas"]).status, 0, readFileSync(join(d, "main.cas"), "utf8"));
      assert.equal(cas(d, ["run", "main.cas"]).stdout, before);
    };
    renameAt((x) => x.name === "other", "from");
    renameAt((x) => x.name === "h", "then");
    renameAt((x) => x.name === "K" && x.line === def3("get").line, "Part");
    assert.match(readFileSync(join(d, "main.cas"), "utf8"), /method Part get\(Blueprint\(Component\) Part\)/);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("with cas: info and format answer an unknown command the way Ledger recognises as an older Cas", { skip }, () => {
  assert.ok(isOldCasAnswer(cas(".", ["nosuchcommand"]).stderr));
});

const has021 = version && compareVersions(version, "0.21.0") >= 0 ? false : "Cas 0.21 or newer isn't installed here";

test("with cas: the self fixture is what cas info writes for it today", { skip: has021 }, () => {
  const info = parseCasInfo(cas(fileURLToPath(new URL("./fixtures/cas-self/", import.meta.url)), ["info", "main.cas"]).stdout);
  const shape = (i) => i.definitions.map((x) => JSON.stringify([x.name, x.kind, x.type, x.line, x.column, x.private, x.static, x.single, x.members?.map((m) => [m.name, m.private, m.static])]));
  assert.deepEqual(shape(info), shape(SELF));
  assert.deepEqual(info.uses, SELF.uses);
});

test("with cas: renaming hp renames self.hp too, and keeps what the program prints", { skip: has021 }, () => {
  const d = mkdtempSync(join(tmpdir(), "ledger-cas-self-"));
  cpSync(new URL("./fixtures/cas-self/", import.meta.url), d, { recursive: true });
  try {
    const before = cas(d, ["run", "main.cas"]).stdout;
    const info = parseCasInfo(cas(d, ["info", "main.cas"]).stdout);
    const hp = info.definitions.find((x) => x.name === "hp" && x.kind === "field");
    assert.equal(renameProblem([info], hp, "health"), "");
    const lines = readFileSync(join(d, "main.cas"), "utf8").split("\n");
    for (const p of renamePlaces([info], hp).get("main.cas").sort((a, b) => b.column - a.column)) {
      const t = lines[p.line - 1], from = unitCol(t, p.column), to = unitCol(t, p.column + p.length);
      assert.equal(t.slice(from, to), "hp");
      lines[p.line - 1] = t.slice(0, from) + "health" + t.slice(to);
    }
    const after = lines.join("\n");
    assert.match(after, /self\.health: hp;/, "the method's value called hp is left alone");
    writeFileSync(join(d, "main.cas"), after);
    assert.equal(cas(d, ["check", "main.cas"]).status, 0, after);
    assert.equal(cas(d, ["run", "main.cas"]).stdout, before);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("with cas: while typing, cas info --stdin finds the same mistakes and hints as cas check", { skip: has021 }, () => {
  const d = mkdtempSync(join(tmpdir(), "ledger-cas-typing-"));
  try {
    const half = "module A {\n    has { int x: 1; }\n    method f() {\n        destroy self;\n        print(1);\n        this.x: 2;\n    }\n}\nint y: 2\nprint(z);\nend\n";
    writeFileSync(join(d, "main.cas"), "print(1);\nend\n"); // the saved text: nothing wrong
    const typed = typedMistakes(parseCasInfo(cas(d, ["info", "--stdin", "main.cas"], half).stdout));
    writeFileSync(join(d, "main.cas"), half);
    const checked = parseCasCheck(cas(d, ["check", "--json", "main.cas"]).stdout);
    assert.deepEqual(typed, checked);
    assert.ok(typed.some((m) => m.kind === "hint" && /destroy self/.test(m.message)), "destroy self's hint");
    assert.ok(typed.some((m) => /Cas writes `this` as `self`/.test(m.message)), "this points to self");
  } finally { rmSync(d, { recursive: true, force: true }); }
});

const has022 = version && compareVersions(version, "0.22.0") >= 0 ? false : "Cas 0.22 or newer isn't installed here";

test("with cas: the keys fixture is what cas info writes for it today, and it runs", { skip: has022 }, () => {
  const d = mkdtempSync(join(tmpdir(), "ledger-cas-keys-"));
  cpSync(new URL("./fixtures/cas-keys/", import.meta.url), d, { recursive: true });
  try {
    const info = parseCasInfo(cas(d, ["info", "main.cas"]).stdout);
    const shape = (i) => i.definitions.map((x) => JSON.stringify([x.name, x.kind, x.type, x.line, x.column, x.single]));
    assert.deepEqual(shape(info), shape(KEYS));
    assert.deepEqual(info.uses, KEYS.uses);
    for (const t of KEYS.tools) assert.deepEqual(info.tools.find((x) => x.type === t.type && x.name === t.name), t);
    assert.equal(cas(d, ["run", "main.cas"]).stdout.replace(/\r\n/g, "\n"), "Grub carries 3\nSnag carries 5\ntrue\nfalse\nSnag 4\nlow\nGrub fell with 10 hp\n1\n");
    // Typed out and filled in, the ready-made checks pass cas check.
    const filled = "int lives: 2;\nint hp: 1;\ncheck lives {\n    when 0 => print(0);\n    or => { }\n}\ncheck {\n    when hp <= 0 => print(1);\n    or => print(2);\n}\nend\n";
    writeFileSync(join(d, "main.cas"), filled);
    assert.equal(cas(d, ["check", "main.cas"]).status, 0);
    assert.equal(cas(d, ["format", "--stdin"], filled).stdout, filled, "and they're laid out as cas format lays them out");
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("with cas: the re-given fields fixture is what cas info writes for it today, and it runs", { skip: has024 }, () => {
  const d = fileURLToPath(new URL("./fixtures/cas-regiven/", import.meta.url));
  const info = parseCasInfo(cas(d, ["info", "main.cas"]).stdout);
  const shape = (i) => i.definitions.map((x) => JSON.stringify([x.name, x.kind, x.type, x.line, x.column, x.single, x.members]));
  assert.deepEqual(shape(info), shape(REGIVEN));
  assert.deepEqual(info.uses, REGIVEN.uses);
  assert.equal(cas(d, ["run", "main.cas"]).stdout.replace(/\r\n/g, "\n"), "the Lich King 7 5\n7 2 2 7\n");
  assert.equal(cas(d, ["format", "--stdin"], readFileSync(join(d, "main.cas"), "utf8").replace(/\r\n/g, "\n")).stdout, SRC4, "laid out as cas format lays it out");
});

test("with cas: renaming Card's cost renames the short re-given ones too, and keeps what the program prints", { skip: has024 }, () => {
  const d = mkdtempSync(join(tmpdir(), "ledger-cas-regiven-"));
  cpSync(new URL("./fixtures/cas-regiven/", import.meta.url), d, { recursive: true });
  try {
    const before = cas(d, ["run", "main.cas"]).stdout;
    const info = parseCasInfo(cas(d, ["info", "main.cas"]).stdout);
    const cost = info.definitions.find((x) => x.name === "cost" && x.kind === "field");
    assert.equal(renameProblem([info], cost, "price"), "");
    const lines = readFileSync(join(d, "main.cas"), "utf8").replace(/\r\n/g, "\n").split("\n");
    for (const p of renamePlaces([info], cost).get("main.cas").sort((a, b) => b.column - a.column)) {
      const t = lines[p.line - 1], from = unitCol(t, p.column), to = unitCol(t, p.column + p.length);
      assert.equal(t.slice(from, to), "cost");
      lines[p.line - 1] = t.slice(0, from) + "price" + t.slice(to);
    }
    const after = lines.join("\n");
    assert.match(after, /price: 2;/);
    assert.match(after, /price: 7 \(5\.\.10\);/);
    writeFileSync(join(d, "main.cas"), after);
    assert.equal(cas(d, ["check", "main.cas"]).status, 0, after);
    assert.equal(cas(d, ["run", "main.cas"]).stdout, before);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("with cas: the old word Kind gets Cas's plain mistake, and Kind is a name again", { skip: has024 }, () => {
  const d = mkdtempSync(join(tmpdir(), "ledger-cas-kind-"));
  try {
    writeFileSync(join(d, "main.cas"), "module Card { }\nKind(Card) k: Card;\nend\n");
    const said = parseCasCheck(cas(d, ["check", "--json", "main.cas"]).stdout);
    assert.ok(said.some((m) => /`Kind` is now written `Blueprint`/.test(m.message)), JSON.stringify(said));
    writeFileSync(join(d, "main.cas"), "state Kind = [Fire, Ice];\nKind k: Kind.Fire;\nprint(k);\nend\n");
    assert.equal(cas(d, ["check", "main.cas"]).status, 0);
  } finally { rmSync(d, { recursive: true, force: true }); }
});
