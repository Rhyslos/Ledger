// Veer 0.25 in Ledger: libraries, modules that take a type, and number patterns in text.
// tests/fixtures/veer-info-typed.json and veer-info-libraries.json are what Veer 0.25 wrote for
// tests/fixtures/veer-typed/main.vr and tests/fixtures/veer-libraries/main.vr (tools cut down to a
// few). When Veer 0.25 can be found (VEER=path/to/veer npm test), the last tests run it for real.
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
import { CompletionContext } from "@codemirror/autocomplete";
import {
  parseVeerInfo, nameAt, resolveChain, dotSuggestions, definitionMarkdown, moduleHead, addTypeParams, splitType, fillType,
  filledIn, filledTypesIn, typeParamAt, typeParamMarkdown, sharedNames, importTarget, unitCol, isModuleType,
} from "../src/veerinfo.js";
import { veerPatterns, readPattern, applyPattern, patternMarkdown, veerComplete, setVeerSmart, veerVersion, compareVersions } from "../src/veer.js";

const fixture = (p) => readFileSync(new URL(`./fixtures/${p}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const SRC = fixture("veer-typed/main.vr");
const LINES = SRC.split("\n");
/** veer info for the typed fixture, with each module's head read from its line, as veernav.js does. */
const typedInfo = () => addTypeParams(parseVeerInfo(fixture("veer-info-typed.json")), (f, l) => (f === "main.vr" ? LINES[l - 1] ?? null : null));
const TYPED = typedInfo();
const LIBS = parseVeerInfo(fixture("veer-info-libraries.json"));
const def = (name, kind) => TYPED.definitions.find((d) => d.name === name && (!kind || d.kind === kind));
/** Line (from 1) and column (letters, from 1) of the nth `text` in the typed fixture. */
function at(text, nth = 0) {
  let i = -1;
  for (let k = 0; k <= nth; k++) i = SRC.indexOf(text, i + 1);
  assert.ok(i >= 0, text);
  const before = SRC.slice(0, i), line = before.split("\n").length;
  return { line, column: i - before.lastIndexOf("\n") };
}

// ---------- modules that take a type ----------
test("a module's head: what it takes, its limits, and the filled-in module it's built on", () => {
  assert.deepEqual(moduleHead("module Pool(T) {", 8), { takes: [{ name: "T" }], like: null });
  assert.deepEqual(moduleHead("export module Deck(T like Card) { }", 15).takes, [{ name: "T", like: "Card" }]);
  assert.deepEqual(moduleHead("module Targets(T can Hittable) {", 8).takes, [{ name: "T", can: "Hittable" }]);
  assert.deepEqual(moduleHead("module Pair(K, V) {", 8).takes, [{ name: "K" }, { name: "V" }]);
  assert.deepEqual(moduleHead("module BulletPool like Pool(Bullet) {", 8), { takes: [], like: { name: "Pool", args: ["Bullet"] } });
  assert.deepEqual(moduleHead("module Stack(T) like Pool(T) {", 8), { takes: [{ name: "T" }], like: { name: "Pool", args: ["T"] } });
  assert.deepEqual(moduleHead("module Nest like Pool(Array(Pool(int))) {", 8).like, { name: "Pool", args: ["Array(Pool(int))"] });
  assert.deepEqual(moduleHead("module Goblin like Enemy can Hittable {", 8), { takes: [], like: { name: "Enemy", args: [] } });
  assert.deepEqual(moduleHead("module Goblin {", 8), { takes: [], like: null });
  // Half-typed heads never throw.
  for (const t of ["module Pool(", "module Pool(T", "module Pool(T like", "module X like Pool(", "module ", ""]) moduleHead(t, 8);
  assert.equal(moduleHead("module ", 8), null);
});

test("types split and filled in, once each", () => {
  assert.deepEqual(splitType("Pool(Bullet)"), { base: "Pool", args: ["Bullet"] });
  assert.deepEqual(splitType("Pair(string, Array(Card))"), { base: "Pair", args: ["string", "Array(Card)"] });
  assert.deepEqual(splitType("int"), { base: "int", args: [] });
  assert.equal(fillType("method T(Array(T) list, Tower t)", new Map([["T", "Bullet"]])), "method Bullet(Array(Bullet) list, Tower t)");
  assert.equal(fillType("Pair(K, V)", new Map([["K", "V"], ["V", "K"]])), "Pair(V, K)", "a filled-in name isn't filled again");
  assert.equal(fillType("int", new Map()), "int");
});

test("veer info's modules are marked with what they take", () => {
  assert.ok(TYPED.typed);
  assert.deepEqual(def("Pool", "module").takes, [{ name: "T" }]);
  assert.deepEqual(def("Deck", "module").takes, [{ name: "T", like: "Card" }]);
  assert.deepEqual(def("Pair", "module").takes.map((t) => t.name), ["K", "V"]);
  assert.equal(def("Bullet", "module").takes, undefined);
  assert.deepEqual(def("BulletPool", "module").likeHead, { name: "Pool", args: ["Bullet"] });
  // Without the code to read, nothing is marked and nothing breaks.
  const bare = addTypeParams(parseVeerInfo(fixture("veer-info-typed.json")), () => null);
  assert.ok(!bare.typed);
  assert.equal(addTypeParams(null, () => ""), null);
});

test("suggestions after a filled-in module's dot have T filled in: bullets.take() gives a Bullet", () => {
  const p = at("bullets.add");
  const found = resolveChain(TYPED, "main.vr", p.line, ["bullets"], p);
  assert.equal(found.of.name, "Pool");
  assert.equal(found.of.filledIn, "Pool(Bullet)");
  const s = Object.fromEntries(dotSuggestions(found).map((x) => [x.label, x]));
  assert.equal(s.take.detail, "method Bullet()");
  assert.equal(s.add.detail, "method(Bullet thing)");
  assert.equal(s.add.insert, "add(${1:thing})");
  assert.equal(s.free.detail, "Array(Bullet)");
  // …and on through it: bullets.free. offers the array tools.
  assert.ok(resolveChain(TYPED, "main.vr", p.line, ["bullets", "free"], p).tools.some((t) => t.name === "count"));
  // Pool(int), and a module taking two types.
  const n = at("numbers.add");
  assert.equal(dotSuggestions(resolveChain(TYPED, "main.vr", n.line, ["numbers"], n)).find((x) => x.label === "take").detail, "method int()");
  const pair = at("pair:");
  assert.deepEqual(dotSuggestions(resolveChain(TYPED, "main.vr", pair.line, ["pair"], null)).map((x) => [x.label, x.detail]), [["first", "string"], ["second", "Card"]]);
  // A filled-in module counts as a module (it can be a key).
  assert.ok(isModuleType(TYPED, "Pool(Bullet)"));
  assert.ok(!isModuleType(TYPED, "Pool(Bullet, int)"), "the wrong number of types isn't one");
});

test("a module built on a filled-in one has its members filled in too, along the chain", () => {
  const sp = at("spare.add");
  const s = Object.fromEntries(dotSuggestions(resolveChain(TYPED, "main.vr", sp.line, ["spare"], sp)).map((x) => [x.label, x.detail]));
  assert.equal(s.take, "method Bullet()", "BulletPool like Pool(Bullet)");
  assert.equal(s.size, "method int()");
  const pl = at("pile.add");
  const t = Object.fromEntries(dotSuggestions(resolveChain(TYPED, "main.vr", pl.line, ["pile"], pl)).map((x) => [x.label, x.detail]));
  assert.equal(t.top, "method Card()", "Stack(Card)'s own T");
  assert.equal(t.take, "method Card()", "Stack(T) like Pool(T): Pool's T is Stack's, which is Card");
  assert.equal(t.free, "Array(Card)");
});

test("inside a module, a T with a limit has the limit's fields and methods", () => {
  const c = at("c.cost");
  const deck = resolveChain(TYPED, "main.vr", c.line, ["c"], c);
  assert.deepEqual(dotSuggestions(deck).map((x) => x.label), ["cost"], "T like Card: c. offers Card's");
  const t = at("t.hit");
  assert.deepEqual(dotSuggestions(resolveChain(TYPED, "main.vr", t.line, ["t"], t)).map((x) => x.label), ["hit"], "T can Hittable: t. offers Hittable's");
  // A T without a limit has nothing after its dot (Veer says to give it one).
  const l = at("last: free");
  assert.equal(resolveChain(TYPED, "main.vr", l.line, ["last"], null), null);
});

test("hover: a variable of a filled-in module shows it with T filled in, and the module what it takes", () => {
  const md = definitionMarkdown(TYPED, def("bullets"));
  assert.match(md, /^`bullets — variable, Pool\(Bullet\)`/);
  assert.match(md, /`Pool\(Bullet\)` is Pool with `T` as `Bullet`: `free` \(`Array\(Bullet\)`\), `add` \(`method\(Bullet thing\)`\) and `take` \(`method Bullet\(\)`\)\./);
  assert.match(definitionMarkdown(TYPED, def("pools")), /`Pool\(Bullet\)` is Pool with `T` as `Bullet`/, "inside an array too");
  assert.match(definitionMarkdown(TYPED, def("pair")), /`Pair\(string, Card\)` is Pair with `K` as `string`, `V` as `Card`: `first` \(`string`\) and `second` \(`Card`\)/);
  const pool = definitionMarkdown(TYPED, def("Pool", "module"));
  assert.match(pool, /Takes a type: `Pool\(T\)`\. Give it where it's used, as `Pool\(Bullet\) x: new Pool;`: `new Pool` takes its type from the variable\./);
  assert.match(definitionMarkdown(TYPED, def("Deck", "module")), /Takes a type: `Deck\(T like Card\)`.*`Deck\(Card\) x: new Deck;`.*`T` must be Card or a module built on it\./);
  assert.match(definitionMarkdown(TYPED, def("Targets", "module")), /`T` must be a module that can Hittable\./);
  assert.match(definitionMarkdown(TYPED, def("Pair", "module")), /Takes 2 types: `Pair\(K, V\)`/);
  assert.doesNotMatch(definitionMarkdown(TYPED, def("Bullet", "module")), /Takes/);
  assert.equal(filledTypesIn(TYPED, "Array(Pool(Bullet))").join(), "Pool(Bullet)");
  assert.equal(filledIn(TYPED, "Pool"), null);
  assert.equal(filledIn(TYPED, "Bullet(int)"), null, "a module that takes no type");
});

test("hover: T in a module's head and body says what it is, with an example from the program", () => {
  const head = at("Pool(T)");
  const found = typeParamAt(TYPED, "main.vr", head.line, "T");
  assert.equal(found.module.name, "Pool");
  const md = typeParamMarkdown(TYPED, found);
  assert.match(md, /^`T — a type Pool takes`/);
  assert.match(md, /`Pool\(Bullet\)` makes every `T` in it a `Bullet`\./);
  assert.match(md, /With no limit, a `T` could be any type, even `int`/);
  const body = at("T last");
  assert.equal(typeParamAt(TYPED, "main.vr", body.line, "T").module.name, "Pool", "in its body too");
  const deck = typeParamMarkdown(TYPED, typeParamAt(TYPED, "main.vr", at("T c in").line, "T"));
  assert.match(deck, /`Deck\(T like Card\)`.*`Deck\(Card\)` makes every `T` in it a `Card`.*With its limit, `like Card`/s);
  assert.match(typeParamMarkdown(TYPED, typeParamAt(TYPED, "main.vr", at("module Pair").line, "V")), /`Pair\(string, Card\)` makes every `V` in it a `Card`/);
  assert.match(typeParamMarkdown(TYPED, typeParamAt(TYPED, "main.vr", at("module Pair").line, "K")), /an `int`|a `string`/);
  // Outside the module, T is nothing of the kind.
  assert.equal(typeParamAt(TYPED, "main.vr", at("Pool(Bullet) bullets").line, "T"), null);
  assert.equal(typeParamAt(TYPED, "main.vr", head.line, "Bullet"), null);
});

test("hover: a member after a filled-in module's dot is found as Pool's own (F12 goes there)", () => {
  const p = at("take();");
  const hit = nameAt(TYPED, "main.vr", p.line, p.column);
  assert.equal(hit.def.name, "take");
  assert.equal(hit.def.type, "method T()", "veer info writes Pool's own; Ledger adds the filled-in one");
  assert.equal(TYPED.byId.get(hit.def.inside).name, "Pool");
});

// ---------- number patterns in text ----------
test("number patterns: found after the last : in a text's braces, never in a one-line check's", () => {
  const p = (line) => veerPatterns(line).map((x) => x.text);
  assert.deepEqual(p('print("{gold:000} {price:0.00} [{hp:3}] {d:+0}");'), ["000", "0.00", "3", "+0"]);
  assert.deepEqual(p('print("{mood is? Calm: 1 | Angry: 2}");'), [], "a one-line check keeps its :s");
  assert.deepEqual(p('print("{(mood is? Calm: 1 | Angry: 2):00}");'), ["00"], "…and in brackets it can have a pattern");
  assert.deepEqual(p('print("{ok ? 1 : 2}");'), [], "a question before the : ");
  assert.deepEqual(p('print("\\{x:1\\} {a["k:1"]} {f(b: 2)}");'), [], "written-out braces, a text inside, a named value");
  assert.deepEqual(p('print("{x:abc}"); -- "{y:00}"'), ["abc"], "a wrong one too (Veer says why), and none in a comment");
  assert.deepEqual(p('x +: 1;'), []);
  assert.deepEqual(p('print("{"in {t:00}"}");'), ["00"], "text inside braces inside text");
  const [g] = veerPatterns('print("{gold:000}");');
  assert.deepEqual(g, { colon: 12, from: 13, to: 16, text: "000" });
  // Half-typed lines never throw (fuzz).
  let seed = 3;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const bits = ['"', "{", "}", ":", "(", ")", "?", "0", ".", "+", "x", " ", "\\", "-", "[", "]"];
  for (let i = 0; i < 3000; i++) {
    let s = "";
    for (let k = 0, n = 1 + Math.floor(rnd() * 20); k < n; k++) s += bits[Math.floor(rnd() * bits.length)];
    for (const x of veerPatterns(s)) assert.ok(x.from <= x.to && s[x.colon] === ":" && s[x.to] === "}", s);
  }
});

test("number patterns: read, shown as Veer shows them, and wrong ones explained", () => {
  assert.deepEqual(readPattern("000"), { plus: false, zeros: 3, width: 0, decimals: 0 });
  assert.deepEqual(readPattern("+5.0"), { plus: true, zeros: 0, width: 5, decimals: 1 });
  assert.match(readPattern("007").problem, /mixes zeros and a width/);
  assert.match(readPattern("abc").problem, /isn't a number's pattern/);
  assert.match(readPattern("#,##0").problem, /thousands split with `,`/);
  assert.match(readPattern("").problem, /isn't/);
  assert.match(readPattern("+").problem, /isn't/);
  assert.match(readPattern("0".repeat(100)).problem, /99/);
  // What Veer 0.25 prints for each (see the with-veer test below, which runs them).
  const cases = [[7, "000", "007"], [-7, "000", "-007"], [7, "3", "  7"], [-7, "3", " -7"], [3.5, "0.00", "3.50"], [3.5, "000.0", "003.5"],
    [7, "+0", "+7"], [-7, "+0", "-7"], [3.5, "6.00", "  3.50"], [3.5, "+5.0", " +3.5"], [-0.4, "+0", "+0"], [7, "0.0", "7.0"], [12345, "00", "12345"], [7, "+000", "+007"]];
  for (const [n, p, want] of cases) assert.equal(applyPattern(n, readPattern(p)), want, `${n} with ${p}`);
});

test("number patterns: hover says what one does, with examples", () => {
  assert.match(patternMarkdown("000"), /Padded with zeros to 3 digits\./);
  assert.match(patternMarkdown("000"), /`7` → `"007"`, `-7` → `"-007"`/);
  assert.match(patternMarkdown("0.00"), /Shown with 2 decimals\..*`3\.5` → `"3\.50"`/s);
  assert.match(patternMarkdown("3"), /At least 3 wide, with spaces in front\..*`7` → `"  7"`/s);
  assert.match(patternMarkdown("+0"), /The sign always shown\..*`0` → `"\+0"`/s);
  assert.match(patternMarkdown("0"), /Shown as a whole number/);
  assert.match(patternMarkdown("007"), /^\*\*Not a number's pattern\*\*.*mixes zeros and a width.*`\+` first/s);
});

// ---------- libraries ----------
test("libraries: what a library shares, and where an import looks", () => {
  assert.deepEqual(sharedNames(LIBS, "libraries/veer-kit/main.vr").map((s) => s.label), ["Button", "Window"], "Helper isn't exported");
  assert.deepEqual(sharedNames(LIBS, "libraries/maths-kit/main.vr").map((s) => [s.label, s.detail]), [["twice", "method, method int(int n)"]]);
  assert.deepEqual(sharedNames(LIBS, "nowhere.vr"), []);
  assert.deepEqual(sharedNames(null, "main.vr"), []);
  const libs = new Set(["veer-kit", "maths-kit"]), has = (n) => libs.has(n);
  assert.equal(importTarget("veer-kit", "main.vr", has), "libraries/veer-kit/main.vr");
  assert.equal(importTarget("tools/label", "main.vr", has), "tools/label.vr");
  assert.equal(importTarget("enemies", "sub/x.vr", has), "enemies.vr", "named from the project folder");
  assert.equal(importTarget("parts/frame", "libraries/veer-kit/main.vr", has), "libraries/veer-kit/parts/frame.vr", "a library's own files, from its folder");
  assert.equal(importTarget("maths-kit", "libraries/veer-kit/main.vr", has), "libraries/maths-kit/main.vr", "a library using another, from the game's libraries/");
  assert.equal(importTarget("", "main.vr", has), null);
});

test("libraries: veer info names a library's files from the game, so F12 and hover reach them", () => {
  assert.deepEqual(LIBS.files, ["main.vr", "libraries/veer-kit/main.vr", "libraries/maths-kit/main.vr", "tools/label.vr", "libraries/veer-kit/parts/frame.vr"]);
  const src = fixture("veer-libraries/main.vr").split("\n");
  const line = src.findIndex((l) => l.startsWith("import Button")) + 1;
  const hit = nameAt(LIBS, "main.vr", line, src[line - 1].indexOf("Window") + 1);
  assert.equal(hit.def.file, "libraries/veer-kit/main.vr");
  assert.equal(hit.def.kind, "module");
  assert.match(definitionMarkdown(LIBS, hit.def), /In libraries\/veer-kit\/main\.vr, line \d+ \(exported\)/);
});

/** Completion at the | in `doc`, with the smart hook given. */
async function complete(doc, hook) {
  setVeerSmart(hook);
  try {
    const pos = doc.indexOf("|");
    const state = EditorState.create({ doc: doc.replace("|", "") });
    return await veerComplete(new CompletionContext(state, pos, true));
  } finally { setVeerSmart(null); }
}
const NO = async () => null;
const hook = { dot: NO, names: NO, libraries: async () => [{ label: "veer-kit", detail: "library", kind: "module", insert: "veer-kit" }, { label: "maths-kit", detail: "library", kind: "module", insert: "maths-kit" }], shared: async (ctx, name) => (name === "veer-kit" ? sharedNames(LIBS, "libraries/veer-kit/main.vr") : []) };

test("suggestions: the libraries after from \", and what one shares after import", async () => {
  const a = await complete('import Button from "ve|', hook);
  assert.deepEqual(a.options.map((o) => o.label), ["veer-kit", "maths-kit"]);
  assert.equal(a.from, 'import Button from "'.length);
  assert.ok(a.validFor.test("veer-kit"));
  const b = await complete('import all from "|";', hook);
  assert.equal(b.from, 'import all from "'.length);
  const c = await complete('import B| from "veer-kit";', hook);
  assert.deepEqual(c.options.map((o) => o.label), ["Button", "Window", "all"]);
  assert.equal(c.from, "import ".length);
  const d = await complete('import Button, | from "veer-kit";', hook);
  assert.deepEqual(d.options.map((o) => o.label), ["Window"], "what's already imported isn't offered again, nor all after a comma");
  // Without a from, or from something that shares nothing, the usual suggestions.
  const e = await complete("import B|", hook);
  assert.ok(!e || !e.options.some((o) => o.label === "Window"));
  const f = await complete('import B| from "maths";', hook);
  assert.ok(!f || !f.options.some((o) => o.label === "Window"));
  // Without Veer (no hook), nothing breaks.
  const g = await complete('import x from "|', null);
  assert.ok(!g || !g.options.some((o) => o.label === "veer-kit"));
});

// ---------- with veer ----------
const VEER = process.env.VEER || "veer";
const veer = (cwd, args, input) => spawnSync(VEER, args, { cwd, input, encoding: "utf8" });
const version = veerVersion(veer(".", ["--version"]).stdout || "");
const has025 = version && compareVersions(version, "0.25.0") >= 0 ? false : "Veer 0.25 or newer isn't installed here";
const shape = (i) => i.definitions.map((x) => JSON.stringify([x.name, x.kind, x.type, x.file, x.line, x.column, x.exported, x.members]));

test("with veer: the typed fixture is what veer info writes for it today, and it runs as shown", { skip: has025 }, () => {
  const d = fileURLToPath(new URL("./fixtures/veer-typed/", import.meta.url));
  const info = parseVeerInfo(veer(d, ["info", "main.vr"]).stdout);
  assert.deepEqual(shape(info), shape(TYPED));
  assert.deepEqual(info.uses, TYPED.uses);
  assert.equal(veer(d, ["run", "main.vr"]).stdout.replace(/\r\n/g, "\n"), "Pool(int) { free: [4] }\n007 3.50 [  7] +7 -007 003.5\n04 1 2 2 5\n");
  assert.equal(veer(d, ["format", "--stdin"], SRC).stdout, SRC, "laid out as veer format lays it out");
});

test("with veer: every pattern is shown as Ledger's hover says it is", { skip: has025 }, () => {
  const d = mkdtempSync(join(tmpdir(), "ledger-veer-patterns-"));
  try {
    const cases = [[7, "000"], [-7, "000"], [7, "3"], [-7, "3"], [3.5, "0.00"], [3.5, "000.0"], [7, "+0"], [-7, "+0"], [0, "+0"], [3.5, "6.00"], [3.5, "+5.0"], [-0.4, "+0"], [7, "0.0"], [12345, "00"], [7, "+000"], [7, "0"], [-3.5, "00.00"], [123.456, "0.0"]];
    const vals = cases.map(([n], i) => `${Number.isInteger(n) ? "int" : "float"} v${i}: ${n};`).join("\n");
    writeFileSync(join(d, "main.vr"), `${vals}\n${cases.map(([, p], i) => `print("[{v${i}:${p}}]");`).join("\n")}\nend\n`);
    const out = veer(d, ["run", "main.vr"]).stdout.replace(/\r\n/g, "\n").trim().split("\n");
    assert.deepEqual(out, cases.map(([n, p]) => `[${applyPattern(n, readPattern(p))}]`));
    // And Veer turns down the ones Ledger says are wrong.
    for (const p of ["007", "abc", "#,##0", "1.5"]) {
      writeFileSync(join(d, "main.vr"), `int x: 7;\nprint("{x:${p}}");\nend\n`);
      assert.equal(veer(d, ["check", "main.vr"]).status, 1, p);
      assert.ok(readPattern(p).problem, p);
    }
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("with veer: the libraries fixture is what veer info writes for it, and a library's file checks from the game", { skip: has025 }, () => {
  const d = fileURLToPath(new URL("./fixtures/veer-libraries/", import.meta.url));
  const info = parseVeerInfo(veer(d, ["info", "main.vr"]).stdout);
  assert.deepEqual(shape(info), shape(LIBS));
  assert.deepEqual(info.uses, LIBS.uses);
  assert.equal(veer(d, ["run", "main.vr"]).stdout.replace(/\r\n/g, "\n"), "maths-kit is ready\nveer-kit is ready\n| Shop | x4\n  | Buy |\n  | Sell |\n42\n[done]\n");
  // Ledger checks a library's file from the game's folder, named from there (veerRoot), as here.
  for (const f of ["libraries/veer-kit/main.vr", "libraries/veer-kit/parts/frame.vr", "libraries/maths-kit/main.vr"]) {
    const r = veer(d, ["check", "--json", f]);
    assert.equal(r.status, 0, f + r.stdout);
    assert.ok(!JSON.parse(r.stdout).some((m) => m.kind === "mistake"), f);
  }
  // …and what a library shares comes from veer info on its main.vr.
  const kit = parseVeerInfo(veer(d, ["info", "libraries/veer-kit/main.vr"]).stdout);
  assert.deepEqual(sharedNames(kit, "libraries/veer-kit/main.vr").map((s) => s.label), ["Button", "Window"]);
  // Tests in a library run from the game, as the Tests panel runs them.
  assert.match(veer(d, ["test", "libraries/maths-kit/main.vr"]).stdout, /passed: twice doubles/);
});

test("with veer: renaming a library's module from the game renames it in the library too", { skip: has025 }, () => {
  const d = mkdtempSync(join(tmpdir(), "ledger-veer-libs-"));
  cpSync(new URL("./fixtures/veer-libraries/", import.meta.url), d, { recursive: true });
  try {
    const before = veer(d, ["run", "main.vr"]).stdout;
    const info = parseVeerInfo(veer(d, ["info", "main.vr"]).stdout);
    const win = info.definitions.find((x) => x.name === "Window" && x.kind === "module");
    const byFile = new Map();
    for (const u of [{ file: win.file, line: win.line, column: win.column, length: 6 }, ...info.uses.filter((u) => u.definition === win.id)]) {
      if (!byFile.has(u.file)) byFile.set(u.file, []);
      byFile.get(u.file).push(u);
    }
    assert.deepEqual([...byFile.keys()].sort(), ["libraries/veer-kit/main.vr", "main.vr"]);
    for (const [f, places] of byFile) {
      const lines = readFileSync(join(d, f), "utf8").replace(/\r\n/g, "\n").split("\n");
      for (const p of places.sort((a, b) => b.column - a.column)) {
        const t = lines[p.line - 1], from = unitCol(t, p.column);
        assert.equal(t.slice(from, from + 6), "Window");
        lines[p.line - 1] = t.slice(0, from) + "Panel" + t.slice(from + 6);
      }
      writeFileSync(join(d, f), lines.join("\n"));
    }
    assert.equal(veer(d, ["check", "main.vr"]).status, 0);
    assert.equal(veer(d, ["run", "main.vr"]).stdout, before);
  } finally { rmSync(d, { recursive: true, force: true }); }
});
