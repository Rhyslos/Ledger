// Cas 0.38 in Ledger: the missing everyday tools. Text (replace, replaceAll, startsWith, endsWith,
// indexOf, slice, repeat), arrays (convert, reverse, keyOf, slice, join, and sum, min and max with a
// rule), vectors (distanceSquared, lengthSquared, limitLength, planeProjection, signedAngleTo),
// rotations (right, up, lerp, rotateTowards, angleTo, inverse on a value; Rotation.around,
// Rotation.between and Rotation.lookAt with an up) and maths (tan, asin, acos, atan, log, exp,
// snap and infinity). Suggestions and hover come from `cas info`'s own list of tools, so they
// match it word for word; Ledger's own list for Maths. (used without cas info) has them too, and
// hover adds a line where the signature alone would mislead (sum, min and max's rule can be left
// out). `*` with rotations is new maths, not a new word: nothing to colour, and Ledger has no hover
// for signs, so the Cas guide explains it.
// tests/fixtures/cas-info-tools.json is what Cas 0.38.0 wrote for tests/fixtures/cas-tools/main.cas.
// When Cas 0.38 can be found (CAS=path/to/cas npm test), the last tests run it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { EditorState } from "@codemirror/state";
import { CompletionContext } from "@codemirror/autocomplete";
import { StringStream } from "@codemirror/language";
import { parseCasInfo, resolveChain, dotSuggestions, toolMarkdown, toolAfter, toolNote, paramNames } from "../src/casinfo.js";
import { casMode, casComplete, setCasSmart, casVersion, compareVersions } from "../src/cas.js";

const fixture = (p) => readFileSync(new URL(`./fixtures/${p}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const SRC = fixture("cas-tools/main.cas");
const INFO = parseCasInfo(fixture("cas-info-tools.json"));
/** The line (from 1) of the first line holding `text` in the fixture. */
const lineOf = (text) => SRC.split("\n").findIndex((l) => l.includes(text)) + 1;
const END = lineOf("end");
const after = (chain) => dotSuggestions(resolveChain(INFO, "main.cas", END - 1, chain));
const labels = (chain) => after(chain).map((s) => s.label);
const tool = (type, name, box = false) => INFO.tools.find((t) => t.type === type && t.name === name && !!t.box === box);

test("the fixture's info is Cas 0.38.0's", () => {
  assert.equal(INFO.cas, "0.38.0");
  assert.equal(INFO.mistakes.length, 0);
});

// ---------- suggestions ----------
test("after a text's dot: the seven new text tools, with cas info's signatures and help", () => {
  const got = labels(["line"]);
  for (const w of ["replace", "replaceAll", "startsWith", "endsWith", "indexOf", "slice", "repeat"]) assert.ok(got.includes(w), w);
  const s = after(["line"]);
  const slice = s.find((x) => x.label === "slice");
  assert.equal(slice.detail, "method string slice(int start, int count)");
  assert.equal(slice.insert, "slice(${1:start}, ${2:count})");
  assert.match(slice.info, /^count letters from letter start \(counted from 0\)/);
  const indexOf = s.find((x) => x.label === "indexOf");
  assert.equal(indexOf.detail, "method int indexOf(string part)");
  assert.match(indexOf.info, /or nothing$/);
  assert.equal(s.find((x) => x.label === "replace").insert, "replace(${1:find}, ${2:with})");
  assert.match(s.find((x) => x.label === "replace").info, /^the first time find is in it/);
  assert.match(s.find((x) => x.label === "replaceAll").info, /^every time find is in it/);
  assert.equal(s.find((x) => x.label === "repeat").insert, "repeat(${1:times})");
});

test("after an array's dot: convert, reverse, keyOf, slice and join, and sum, min and max taking a rule", () => {
  const got = labels(["scores"]);
  for (const w of ["convert", "reverse", "keyOf", "slice", "join", "sum", "min", "max"]) assert.ok(got.includes(w), w);
  assert.deepEqual(labels(["units"]), got, "a list of modules has the same tools");
  const s = after(["units"]);
  const convert = s.find((x) => x.label === "convert");
  assert.equal(convert.detail, "method Array(U) convert(method U(T item) rule)");
  assert.equal(convert.insert, "convert(${1:rule})");
  assert.match(convert.info, /What other languages call `map`/);
  assert.equal(s.find((x) => x.label === "reverse").insert, "reverse()");
  assert.equal(s.find((x) => x.label === "keyOf").detail, "method key keyOf(T value)");
  assert.equal(s.find((x) => x.label === "join").insert, "join(${1:between})");
  assert.equal(s.find((x) => x.label === "slice").insert, "slice(${1:start}, ${2:count})");
  for (const w of ["sum", "min", "max"]) {
    const t = s.find((x) => x.label === w);
    assert.match(t.detail, new RegExp(`^method T ${w}\\(method float\\(T item\\) rule\\)$`), w);
    assert.match(t.info, /\(with a rule: .*\)\. The rule can be left out: `scores\./, w);
  }
  assert.match(s.find((x) => x.label === "min").info, /`scores\.min\(\)` is the smallest number, and `units\.min\(Unit u => u\.at\.distanceSquared\(me\)\)` the nearest unit itself\.$/);
  assert.match(s.find((x) => x.label === "max").info, /the furthest unit itself\.$/);
});

test("after a vector's dot: the quick range check and the other new vector tools; signedAngleTo takes an axis only for a Vector3", () => {
  for (const chain of [["speed"], ["east"], ["me"]]) {
    const got = labels(chain);
    for (const w of ["distanceSquared", "lengthSquared", "limitLength", "planeProjection", "signedAngleTo"]) assert.ok(got.includes(w), `${chain}: ${w}`);
  }
  const three = after(["speed"]).find((x) => x.label === "signedAngleTo");
  const two = after(["east"]).find((x) => x.label === "signedAngleTo");
  assert.equal(three.detail, "method float signedAngleTo(V other, Vector3 axis)");
  assert.equal(three.insert, "signedAngleTo(${1:other}, ${2:axis})");
  assert.equal(two.detail, "method float signedAngleTo(V other)");
  assert.equal(two.insert, "signedAngleTo(${1:other})");
  assert.match(after(["speed"]).find((x) => x.label === "distanceSquared").info, /quicker, for comparing with a range squared/);
  assert.equal(after(["speed"]).find((x) => x.label === "lengthSquared").insert, "lengthSquared()");
  assert.equal(after(["speed"]).find((x) => x.label === "planeProjection").insert, "planeProjection(${1:normal})");
  assert.equal(after(["speed"]).find((x) => x.label === "limitLength").insert, "limitLength(${1:most})");
  // A unit's place, through a chain: the same tools.
  assert.ok(labels(["nearest", "at"]).includes("distanceSquared"));
});

test("after a rotation's dot: right, up, lerp, rotateTowards, angleTo and inverse, beside forward", () => {
  const got = labels(["facing"]);
  for (const w of ["forward", "right", "up", "lerp", "rotateTowards", "angleTo", "inverse"]) assert.ok(got.includes(w), w);
  const s = after(["facing"]);
  assert.equal(s.find((x) => x.label === "right").detail, "method Vector3 right()");
  assert.equal(s.find((x) => x.label === "rotateTowards").insert, "rotateTowards(${1:target}, ${2:degrees})");
  assert.match(s.find((x) => x.label === "lerp").info, /the short way round/);
  assert.match(s.find((x) => x.label === "inverse").info, /^the turn that undoes it/);
  assert.equal(s.find((x) => x.label === "angleTo").detail, "method float angleTo(Rotation other)");
  // A field holding a rotation, through a chain.
  assert.ok(labels(["nearest", "facing"]).includes("rotateTowards"));
});

test("after Rotation.: around, between, and lookAt with an up that can be left out", () => {
  assert.deepEqual(labels(["Rotation"]).sort(), ["around", "between", "lookAt"]);
  const s = after(["Rotation"]);
  assert.equal(s.find((x) => x.label === "around").insert, "around(${1:axis}, ${2:degrees})");
  assert.equal(s.find((x) => x.label === "between").insert, "between(${1:from}, ${2:to})");
  const lookAt = s.find((x) => x.label === "lookAt");
  assert.equal(lookAt.detail, "method Rotation lookAt(Vector3 from, Vector3 target, Vector3 up: nothing)");
  assert.equal(lookAt.insert, "lookAt(${1:from}, ${2:target}, ${3:up})");
  assert.match(lookAt.info, /its up kept near up when given/);
  // Vector3.'s up and right are directions, not a rotation's methods.
  assert.equal(after(["Vector3"]).find((x) => x.label === "up").kind, "value");
  assert.equal(after(["facing"]).find((x) => x.label === "up").kind, "method");
});

test("after Maths.: the new tools from cas info, and infinity as a value", () => {
  const got = labels(["Maths"]);
  for (const w of ["tan", "asin", "acos", "atan", "log", "exp", "snap", "infinity"]) assert.ok(got.includes(w), w);
  const s = after(["Maths"]);
  const inf = s.find((x) => x.label === "infinity");
  assert.equal(inf.kind, "value");
  assert.equal(inf.insert, "infinity");
  assert.match(inf.info, /the closest so far/);
  assert.equal(s.find((x) => x.label === "snap").detail, "method T snap(T x, float step)");
  assert.equal(s.find((x) => x.label === "log").insert, "log(${1:x}, ${2:base})");
  assert.match(s.find((x) => x.label === "log").info, /natural when base is left out/);
  assert.match(s.find((x) => x.label === "asin").info, /in degrees/);
});

async function complete(doc, hook) {
  setCasSmart(hook);
  try {
    const pos = doc.indexOf("|");
    const state = EditorState.create({ doc: doc.replace("|", "") });
    return await casComplete(new CompletionContext(state, pos, true));
  } finally { setCasSmart(null); }
}

test("without cas info to ask, Maths. still offers 0.38's tools, infinity as a constant", async () => {
  const r = await complete("float s: Maths.|", null);
  for (const w of ["tan", "asin", "acos", "atan", "log", "exp", "snap", "infinity"]) assert.ok(r.options.some((o) => o.label === w), w);
  assert.ok(r.options.some((o) => o.label === "log" && /log\(x, base\)/.test(o.detail)), "log with a base");
  assert.ok(r.options.some((o) => o.label === "log" && /· log\(x\)$/.test(o.detail)), "log alone");
  assert.equal(r.options.find((o) => o.label === "infinity").type, "constant");
  for (const w of ["sqrt", "pi", "noise", "atan2"]) assert.ok(r.options.some((o) => o.label === w), `still ${w}`);
});

test("cas info's suggestions come first after a dot when it can say (Rotation., facing.)", async () => {
  const hook = { dot: async (ctx, m) => after(m.text.replace(/\.\w*$/, "").split(".")), names: async () => [] };
  const r = await complete("Rotation.|", hook);
  assert.deepEqual(r.options.map((o) => o.label).sort(), ["around", "between", "lookAt"]);
  const f = await complete("facing.rot|", hook);
  assert.ok(f.options.some((o) => o.label === "rotateTowards"));
});

// ---------- hover ----------
test("hover on the new tools shows cas info's signature and help, and the line on rules left out", () => {
  const md = (chain, name) => toolMarkdown(toolAfter(INFO, "main.cas", END - 1, chain, name), INFO.cas);
  assert.equal(md(["Maths"], "snap"), "```cas\nmethod T snap(T x, float step)\n```\n\nX rounded to the nearest step, for numbers and vectors.\n\n*Cas's own tool, on Maths.*");
  assert.match(md(["Maths"], "infinity"), /^```cas\nfloat infinity\n```\n\nA number larger than every other, for "the closest so far"\./);
  assert.match(md(["Rotation"], "around"), /method Rotation around\(Vector3 axis, float degrees\)[\s\S]*A turn of that many degrees about axis\.[\s\S]*on Rotation\.\*$/);
  assert.match(md(["facing"], "rotateTowards"), /Turned towards target the short way, by at most that many degrees\.\n\n\*Cas's own tool, on any Rotation\.\*$/);
  assert.match(md(["line"], "indexOf"), /How many letters come before the first time part is in it, or nothing\./);
  assert.match(md(["speed"], "planeProjection"), /Lying flat on a surface facing normal: sliding along a wall\./);
  assert.match(md(["units"], "min"), /The smallest \(with a rule: the item it gives the smallest number for\)\. The rule can be left out: `scores\.min\(\)` is the smallest number, and `units\.min\(/);
  assert.match(md(["units"], "sum"), /The rule can be left out: `scores\.sum\(\)` adds up the numbers themselves/);
  assert.match(md(["units"], "convert"), /What other languages call `map`/);
});

test("the notes on sum, min, max and convert are only for an array, and only from Cas 0.38", () => {
  assert.match(toolNote(tool("Array", "sum"), "0.38.0"), /left out/);
  assert.equal(toolNote(tool("Array", "sum"), "0.37.0"), "", "before 0.38 sum took no rule");
  assert.equal(toolNote(tool("Maths", "min", true), "0.38.0"), "", "Maths.min is two numbers");
  assert.equal(toolNote(tool("Array", "reverse"), "0.38.0"), "");
  assert.equal(toolNote(tool("string", "slice"), "0.38.0"), "");
  assert.equal(toolNote(null, "0.38.0"), "");
});

// ---------- colours: * on rotations is plain maths ----------
function colours(text) {
  const st = casMode.startState();
  const out = [];
  for (const line of text.split("\n")) {
    const s = new StringStream(line, 4, 4);
    while (!s.eol()) {
      const style = casMode.token(s, st);
      const t = s.current().trim();
      if (t) out.push([t, style]);
      s.start = s.pos;
    }
  }
  return out;
}
const of = (c, word, nth = 0) => c.filter(([t]) => t === word)[nth]?.[1];

test("turning with * and *: is coloured like any maths; Rotation. and Maths.infinity as before", () => {
  const rot = colours("Rotation both: tilt * spin;\nfacing *: Rotation.around(Vector3.up, 45);\nfloat closest: Maths.infinity;");
  const num = colours("float both: tilt * spin;\nspeed *: 2;");
  assert.equal(of(rot, "*"), of(num, "*"));
  assert.equal(of(rot, "*:"), of(num, "*:"));
  assert.equal(of(rot, "Rotation"), "casType");
  assert.equal(of(rot, "Rotation", 1), "casType");
  assert.equal(of(rot, "Maths"), "casClass");
  assert.equal(of(rot, "tilt"), of(num, "tilt"), "names stay names");
});

// ---------- every new signature can be filled in ----------
test("fuzz: every tool's signature in cas info gives its values' names, and nothing throws on odd ones", () => {
  for (const t of INFO.tools) {
    if (!/^method\b/.test(t.signature) || / or /.test(t.signature)) continue;
    const names = paramNames(t.signature);
    assert.ok(Array.isArray(names), t.signature);
    assert.ok(names.every((n) => /^\w+$/.test(n)), t.signature);
  }
  let seed = 38;
  const rand = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  const bits = ["method ", "T ", "Array(U) ", "convert", "(", ")", "method float(T item) ", "rule", ", ", "up: nothing", "Vector3 ", "key "];
  for (let i = 0; i < 500; i++) {
    let s = "";
    for (let j = rand(12); j >= 0; j--) s += bits[rand(bits.length)];
    const sig = s;
    const t = { type: ["Array", "string", "Maths", "Rotation"][rand(4)], name: ["sum", "min", "convert", "slice"][rand(4)], signature: sig, help: rand(2) ? "help" : "", box: rand(2) === 1 };
    assert.doesNotThrow(() => { paramNames(sig); toolNote(t, "0.38.0"); toolMarkdown(t, "0.38.0"); dotSuggestions({ tools: [t], cas: "0.38.0" }); }, sig);
  }
});

// ---------- with cas ----------
const CAS = process.env.CAS || "cas";
const cas = (cwd, args, input) => spawnSync(CAS, args, { cwd, input, encoding: "utf8" });
const version = casVersion(cas(".", ["--version"]).stdout || "");
const skip = version && compareVersions(version, "0.38.0") >= 0 ? false : "Cas 0.38 or newer isn't installed here";
const DIR = fileURLToPath(new URL("./fixtures/cas-tools/", import.meta.url)).replace(/[\\/]$/, "");
const shape = (i) => i.definitions.map((x) => JSON.stringify([x.name, x.kind, x.type, x.file, x.line, x.column]));
const key = (t) => JSON.stringify([t.type, t.name, t.signature, t.help, !!t.box]);

test("with cas: the tools fixture is what cas info writes for it today, laid out as cas format lays it out", { skip }, () => {
  const info = parseCasInfo(cas(DIR, ["info", "main.cas"]).stdout);
  assert.deepEqual(shape(info), shape(INFO));
  assert.deepEqual(info.uses, INFO.uses);
  assert.equal(cas(DIR, ["format", "--stdin"], SRC).stdout, SRC);
  assert.equal(cas(DIR, ["check", "main.cas"]).status, 0);
});

test("with cas: every tool the recorded info lists, Cas lists word for word, so suggestions and hover match it", { skip }, () => {
  const info = parseCasInfo(cas(DIR, ["info", "main.cas"]).stdout);
  // slice's second number became where to stop in Cas 0.39 (tests/cas039.test.js).
  const kept = INFO.tools.filter((t) => t.name !== "slice" || compareVersions(version, "0.39.0") < 0);
  for (const t of kept) assert.ok(info.tools.some((x) => key(x) === key(t)), key(t));
});

test("with cas: the fixture runs, and its tools give what the guide says", { skip }, () => {
  const r = cas(DIR, ["run", "main.cas"]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const out = r.stdout.split("\n");
  assert.equal(out[0], "[30, 10, 40] [10, 30] 2 40+10+30");
  assert.equal(out[1], "[[8.0, 0.0, 6.0], [3.0, 0.0, 4.0]] 80 Knight Knight");
  assert.equal(out[2], "the dog saw the cat the dog saw the dog 4");
  assert.ok(out.includes("1.0 30.0 90.0 45.0 inf"));
});
