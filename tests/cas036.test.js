// Cas 0.36 in Ledger: Json (values as JSON text and back) and warnings, which Cas shows when
// something goes wrong that the code carries on from (Json.read given text that doesn't fit).
// A warning stops nothing, even with strict;, try doesn't catch it, and it never fails a test, so
// Ledger shows it as a warning (the output's warning colour, Problems' warning severity), never
// pauses the debugger for it, and never takes it for why a test failed.
// tests/fixtures/cas-info-json.json is what Cas 0.36.0 wrote for tests/fixtures/cas-json/main.cas;
// the messages fed by hand below are ones Cas 0.36.0 really wrote for that fixture. When Cas 0.36
// can be found (CAS=path/to/cas npm test), the last tests run it.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, openSync, closeSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, spawnSync } from "node:child_process";
import { createInterface } from "node:readline";
import { EditorState } from "@codemirror/state";
import { CompletionContext } from "@codemirror/autocomplete";
import { StringStream } from "@codemirror/language";
import { parseCasInfo, resolveChain, dotSuggestions, toolMarkdown, toolAfter, renameProblem, saveIntoSuggestions } from "../src/casinfo.js";
import {
  casMode, casComplete, setCasSmart, casVersion, compareVersions, CAS_MODULES, casSeverity, casWarningIn,
  parseCasTests, casFailure, casPassedOutput,
} from "../src/cas.js";
import { CasRun, warningLine } from "../src/casreload.js";
import { CasAdapter } from "../src/casdap.js";
import { ansiToHtml } from "../src/ansi.js";

const fixture = (p) => readFileSync(new URL(`./fixtures/${p}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const SRC = fixture("cas-json/main.cas");
const INFO = parseCasInfo(fixture("cas-info-json.json"));
const def = (name, kind) => INFO.definitions.find((d) => d.name === name && (!kind || d.kind === kind));
/** The line (from 1) of the first line holding `text` in the fixture. */
const lineOf = (text) => SRC.split("\n").findIndex((l) => l.includes(text)) + 1;
const labels = (found) => dotSuggestions(found).map((s) => s.label);

// What Cas 0.36.0 said about the fixture, as the debugger and --reload give it.
const W28 = { event: "warning", file: "main.cas", line: 28, message: "Json.read gave nothing: `price` should be a whole number (int), but the text has \"ten\". Check the text, or ask `is broken != nothing?` before using it." };
const W36 = { event: "warning", file: "main.cas", line: 36, message: "Json.read changed nothing in `Settings`: `volume` should be a number (float), but the text has \"loud\". Check the text: `Settings` keeps the values it had." };

// ---------- colours ----------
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

test("Json is one of Cas's own tool boxes, coloured like Save", () => {
  assert.ok(CAS_MODULES.split(" ").includes("Json"));
  const c = colours('string text: Json.write(bo);\nItem i: Json.read(text);\nSave.write("slot1", bo);');
  assert.equal(of(c, "Json"), of(c, "Save"));
  assert.equal(of(c, "Json"), "casClass");
  assert.equal(of(c, "Json", 1), "casClass");
});

// ---------- suggestions ----------
async function complete(doc, hook) {
  setCasSmart(hook);
  try {
    const pos = doc.indexOf("|");
    const state = EditorState.create({ doc: doc.replace("|", "") });
    return await casComplete(new CompletionContext(state, pos, true));
  } finally { setCasSmart(null); }
}

test("after Json. cas info's two tools, with their help", () => {
  const found = resolveChain(INFO, "main.cas", lineOf("Json.write(bo)"), ["Json"]);
  assert.deepEqual(labels(found), ["write", "read"]);
  const write = INFO.tools.find((t) => t.type === "Json" && t.name === "write");
  assert.equal(write.signature, "method string write(T value)");
  assert.equal(write.help, "the value as JSON text, for data files, settings, mods and the web");
  const read = INFO.tools.find((t) => t.type === "Json" && t.name === "read");
  assert.equal(read.signature, "method T read(string text)");
  assert.match(read.help, /or nothing \(with a warning\) when it doesn't fit; `Json\.read\(text, Game\);` puts it into a module already made/);
});

test("without cas info to ask, Json. still offers write and read", async () => {
  const r = await complete("string t: Json.|", null);
  assert.deepEqual([...new Set(r.options.map((o) => o.label))], ["write", "read"]);
  assert.ok(r.options.some((o) => /read\(text, module\)/.test(o.detail)), "the form that reads into a module");
});

test("after Json.read(text, the modules the text can be put into, as after Save.read(\"game\",", async () => {
  const seen = [];
  const hook = { dot: async () => null, names: async () => null, saveInto: async (ctx, from) => { seen.push(from); return [{ label: "Settings", detail: "single module", kind: "module", insert: "Settings" }]; } };
  for (const doc of ["Json.read(text, |", "Json.read(save.text, S|", "Json.read('\\{\"volume\": 1\\}', |", 'Json.read("[1, 2]", |']) {
    const r = await complete(doc, hook);
    assert.equal(r?.options[0].label, "Settings", doc);
  }
  await complete('Save.read("game", |', hook);
  assert.deepEqual(seen, ["json", "json", "json", "json", "save"]);
  // Not for the first value, nor for another tool.
  seen.length = 0;
  await complete("Json.read(|", hook);
  await complete("Json.write(bo, |", hook);
  assert.deepEqual(seen, []);
});

test("Json.read's modules: the single modules, then the module values in reach; none for an older Cas", () => {
  const line = lineOf("Json.read('\\{\"volume\": 0.5");
  const s = saveIntoSuggestions(INFO, "main.cas", line, "json");
  assert.deepEqual(s.map((x) => x.label), ["Settings", "bo", "copy"]);
  assert.ok(s.every((x) => x.info === "Put the text's values into it"));
  assert.equal(saveIntoSuggestions(INFO, "main.cas", line)[0].info, "Put the save back into it", "Save.read's words are as before");
  assert.deepEqual(saveIntoSuggestions({ ...INFO, cas: "0.35.0" }, "main.cas", line, "json"), []);
  assert.equal(saveIntoSuggestions({ ...INFO, cas: "0.35.0" }, "main.cas", line).length, 3, "Save.read still works with 0.35");
});

// ---------- hover and rename ----------
test("hover on Json.write and Json.read says what they do", () => {
  const line = lineOf("Json.write(bo)");
  const write = toolMarkdown(toolAfter(INFO, "main.cas", line, ["Json"], "write"), INFO.cas);
  assert.match(write, /^```cas\nmethod string write\(T value\)\n```/);
  assert.match(write, /The value as JSON text, for data files, settings, mods and the web\./);
  assert.match(write, /private and static fields are left out, and a field holding another module is written as `null`/);
  assert.match(write, /\*Cas's own tool, on Json\.\*$/);
  const read = toolMarkdown(toolAfter(INFO, "main.cas", line, ["Json"], "read"), INFO.cas);
  assert.match(read, /method T read\(string text\)/);
  assert.match(read, /or nothing \(with a warning\)/);
  assert.doesNotMatch(read, /saved values/, "Save's note isn't Json's");
});

test("renaming to Json is refused, as Cas 0.36 keeps it", () => {
  assert.match(renameProblem([INFO], def("text"), "Json"), /one of Cas's own words/);
  assert.equal(renameProblem([INFO], def("text"), "json"), "", "json in small letters is a name");
  assert.equal(renameProblem([{ ...INFO, words: { ...INFO.words, kept: new Set([...INFO.words.kept].filter((w) => w !== "Json")) } }], def("text"), "Json"), "", "an older Cas's words are followed");
});

// ---------- warnings in Run's output ----------
/** A CasRun fed by hand: the lines it shows and the warnings it tells Problems. */
function run(strict = false) {
  const shown = [], warned = [];
  const r = new CasRun({ strict, send: () => {}, show: (text, partial) => { if (!partial) shown.push(text); }, onWarning: (w) => warned.push(w) });
  const feed = (...lines) => { for (const l of lines) r.receive(typeof l === "string" ? l : JSON.stringify(l)); };
  feed({ event: "ready", format: 1, cas: "0.36.0", mode: "reload", files: ["main.cas"] }, { event: "started" });
  return { r, shown, warned, feed };
}

test("Run: a warning is written as cas run writes it, and told to Problems", () => {
  const f = run();
  f.feed({ event: "output", text: "Bo 3\n" }, W28, { event: "output", text: "true\n" });
  assert.deepEqual(f.shown, ["Bo 3", `main.cas, line 28: Warning: ${W28.message}`, "true"]);
  assert.deepEqual(f.warned, [{ file: "main.cas", line: 28, message: W28.message }]);
  assert.equal(warningLine("main.cas", 28, "x"), "main.cas, line 28: Warning: x");
  assert.equal(warningLine(null, null, "x"), "Warning: x", "a warning with no place is shown as it is");
});

test("Run: a warning never says the program stopped, even with strict;", () => {
  const f = run(true);
  f.feed(W28, W36, { event: "output", text: "0.5 en\n" }, { event: "ended", code: 0, stopped: false });
  assert.deepEqual(f.shown, [`main.cas, line 28: Warning: ${W28.message}`, `main.cas, line 36: Warning: ${W36.message}`, "0.5 en"]);
  assert.equal(f.r.code, 0);
  assert.equal(f.warned.length, 2);
});

test("Run: odd warning messages never throw, and a missing line is null", () => {
  const f = run();
  f.feed({ event: "warning" }, { event: "warning", file: 3, line: "x", message: null }, { event: "warning", file: "a.cas", line: null, message: "m" });
  assert.deepEqual(f.warned.map((w) => [w.file, w.line]), [[null, null], [null, null], ["a.cas", null]]);
  assert.equal(f.shown.at(-1), "a.cas: Warning: m");
});

// ---------- warnings in the debugger ----------
/** An adapter fed by hand: the events it gives the debugger. */
function debug() {
  const sent = [], events = [];
  const a = new CasAdapter({ cwd: "C:/games/shop", send: (o) => sent.push(o), on: { event: (n, b) => events.push([n, b]), exit: () => {} } });
  const feed = (...lines) => { for (const l of lines) a.receive(typeof l === "string" ? l : JSON.stringify(l)); };
  feed({ event: "ready", format: 1, cas: "0.36.0", mode: "debug", files: ["main.cas"] }, { event: "started" });
  return { a, sent, events, feed };
}

test("debugger: a warning is shown like cas run's and told to Problems, and never pauses", async () => {
  const d = debug();
  d.feed(W28);
  assert.deepEqual(d.events, [
    ["output", { category: "stderr", output: `main.cas, line 28: Warning: ${W28.message}\n` }],
    ["casWarning", { file: "main.cas", line: 28, message: W28.message, path: "C:/games/shop/main.cas" }],
  ]);
  assert.deepEqual(d.sent, [], "nothing asked of Cas: no continue, since it never paused");
  // Pausing on problems is on, and still nothing pauses or stops.
  await d.a.request("setExceptionBreakpoints", { filters: ["unhandled"] });
  d.feed(W36, { event: "ended", code: 0, stopped: false });
  const names = d.events.map(([n]) => n);
  assert.equal(names.includes("stopped"), false);
  assert.deepEqual(d.events.at(-2), ["exited", { exitCode: 0 }], "a warning isn't counted as a problem");
});

// ---------- the output's colours ----------
test("output: a warning line links to its line and is in the warning colour; a problem isn't", () => {
  const w = ansiToHtml(`main.cas, line 28: Warning: ${W28.message}`);
  assert.match(w, /^<a data-file="main\.cas" data-line="28" data-col="1" tabindex="0">main\.cas, line 28<\/a>: <span class="a-33 a-b">Warning:<\/span> <span class="a-33">Json\.read gave nothing: `price`/);
  assert.match(w, /the text has &quot;ten&quot;/, "the message is escaped");
  const p = ansiToHtml("main.cas, line 4: n is nothing");
  assert.doesNotMatch(p, /a-33/);
  assert.match(p, /data-line="4"/);
  // A warning with no line, a library's file, a Windows path, and one under a test (indented).
  assert.equal(ansiToHtml("main.cas: Warning: x"), 'main.cas: <span class="a-33 a-b">Warning:</span> <span class="a-33">x</span>');
  assert.match(ansiToHtml("libraries/cas-kit/main.cas, line 3: Warning: x"), /data-file="libraries\/cas-kit\/main\.cas" data-line="3"/);
  assert.match(ansiToHtml("C:\\games\\shop\\main.cas, line 3: Warning: x"), /data-file="C:\\games\\shop\\main\.cas" data-line="3"[\s\S]*a-33/);
  assert.match(ansiToHtml("    shop.cas, line 8: Warning: x"), /^ {4}<a data-file="shop\.cas" data-line="8"/);
  // "Warning:" further on in a problem's own words doesn't make it a warning.
  assert.doesNotMatch(ansiToHtml("main.cas, line 4: the text says Warning: no"), /a-33/);
});

test("fuzz: random output lines never throw, and only warning lines get the warning colour", () => {
  const bits = ["main.cas", ", line ", "12", ": ", "Warning: ", "Hint: ", "<b>", "&", "\"", "`x`", " ", "\x1b[33m", "\x1b[0m", "C:\\a b\\", "hero.cas", "line"];
  let seed = 36;
  const rand = (n) => ((seed = (seed * 1103515245 + 12345) % 2147483648) % n);
  for (let i = 0; i < 2000; i++) {
    let s = "";
    for (let j = rand(10); j >= 0; j--) s += bits[rand(bits.length)];
    const html = ansiToHtml(s);
    assert.equal(typeof html, "string");
    assert.doesNotMatch(html.replace(/<[^>]*>/g, ""), /[<>]/, s);
    if (/a-33 a-b">Warning:/.test(html)) assert.ok(casWarningIn(s.trim()) || s.includes("\x1b"), s);
  }
});

// ---------- warnings in Problems ----------
test("Problems: a warning is a warning (2), between a mistake (1) and a hint (3)", () => {
  assert.deepEqual(["mistake", "warning", "hint", undefined].map(casSeverity), [1, 2, 3, 1]);
  assert.deepEqual(casWarningIn(`main.cas, line 28: Warning: ${W28.message}`), { file: "main.cas", line: 28, message: W28.message });
  assert.deepEqual(casWarningIn("./sub/a.cas: Warning: m\r"), { file: "sub/a.cas", line: null, message: "m" });
  assert.equal(casWarningIn("main.cas, line 4: n is nothing"), null);
  assert.equal(casWarningIn("main.cas, line 4: Hint: x"), null);
});

// ---------- warnings in the Tests panel ----------
// What Cas 0.36.0's `cas test shop.cas` printed for tests/fixtures/cas-json/shop.cas.
const TESTED = `shop.cas:
  passed: broken text gives nothing (line 6)
    | reading
    shop.cas, line 8: Warning: Json.read gave nothing: \`price\` should be a whole number (int), but the text has "ten". Check the text, or ask \`is lamp != nothing?\` before using it.
  failed: a warning is not why a test fails (line 12)
    shop.cas, line 13: Warning: Json.read gave nothing: the text isn't JSON: at letter 1, a value (a number, text in quotes, true, false, null, a list or an object) should come next, but the text has \`nope\`. Check the text, or ask \`is lamp != nothing?\` before using it.
    shop.cas, line 14: \`lamp != nothing\` should be true here, but lamp is nothing.

2 tests: 1 passed, 1 failed.
`;

test("Tests: a warning is shown with what the test printed, never as why it failed", () => {
  const [file] = parseCasTests(TESTED);
  const [ok, bad] = file.tests;
  assert.equal(ok.passed, true);
  assert.equal(ok.at, null);
  assert.equal(ok.message, "", "a passed test has nothing gone wrong");
  assert.deepEqual(ok.printed, ["reading"]);
  assert.equal(ok.warnings.length, 1);
  assert.equal(casPassedOutput(ok), "reading\n" + ok.warnings[0]);
  assert.equal(bad.passed, false);
  assert.deepEqual(bad.at, { file: "shop.cas", line: 14 }, "the failure is the assert's line, not the warning's");
  assert.equal(bad.message, "`lamp != nothing` should be true here, but lamp is nothing.");
  assert.match(casFailure(bad), /^shop\.cas, line 13: Warning: Json\.read gave nothing[^\n]*\n`lamp != nothing` should be true here/);
  assert.deepEqual(file.mistakes, [], "a warning is never a mistake of the file");
  // Before Cas 0.36 there were no warnings, and a test's results are as they were.
  const old = parseCasTests("t.cas:\n  failed: x (line 1)\n    | hi\n    t.cas, line 2: boom\n");
  assert.deepEqual(old[0].tests[0].warnings, []);
  assert.equal(casFailure(old[0].tests[0]), "| hi\nboom");
});

// ---------- with cas ----------
const CAS = process.env.CAS || "cas";
const cas = (cwd, args, input) => spawnSync(CAS, args, { cwd, input, encoding: "utf8" });
const version = casVersion(cas(".", ["--version"]).stdout || "");
const skip = version && compareVersions(version, "0.36.0") >= 0 ? false : "Cas 0.36 or newer isn't installed here";
const DIR = fileURLToPath(new URL("./fixtures/cas-json/", import.meta.url)).replace(/[\\/]$/, "");
const shape = (i) => i.definitions.map((x) => JSON.stringify([x.name, x.kind, x.type, x.file, x.line, x.column, x.single]));
const children = [];
after(() => { for (const c of children) c.kill(); });

test("with cas: the json fixture is what cas info writes for it today, laid out as cas format lays it out", { skip }, () => {
  const info = parseCasInfo(cas(DIR, ["info", "main.cas"]).stdout);
  assert.deepEqual(shape(info), shape(INFO));
  assert.deepEqual(info.uses, INFO.uses);
  const key = (t) => JSON.stringify([t.type, t.name, t.signature, t.help, t.box]);
  for (const t of INFO.tools.filter((x) => x.type === "Json")) assert.ok(info.tools.some((x) => key(x) === key(t)), key(t));
  assert.ok(info.words.kept.has("Json"));
  assert.equal(cas(DIR, ["format", "--stdin"], SRC).stdout, SRC);
  assert.equal(cas(DIR, ["check", "main.cas"]).status, 0);
});

/** Runs a program as Run does (cas run --reload, read by CasRun): its lines and warnings, and how it ended. */
function reloading(dir, file, strict = false) {
  const child = spawn(CAS, ["run", "--reload", file], { cwd: dir });
  children.push(child);
  const lines = [], warned = [];
  const r = new CasRun({ strict, send: (o) => child.stdin.write(JSON.stringify(o) + "\n"), show: (t, partial) => { if (!partial) lines.push(t); }, onWarning: (w) => warned.push(w) });
  createInterface({ input: child.stdout }).on("line", (l) => r.receive(l));
  createInterface({ input: child.stderr }).on("line", (l) => r.receive(l));
  child.stdin.on("error", () => {});
  return new Promise((res) => child.on("close", (code) => { r.exited(); res({ lines, warned, code }); }));
}
/** What plain cas run prints, its output and errors in one stream as Ledger reads them, line by line. */
function plain(dir, file) {
  const tmp = mkdtempSync(join(tmpdir(), "ledger-cas-json-"));
  try {
    const fd = openSync(join(tmp, "out.txt"), "w");
    const r = spawnSync(CAS, ["run", file], { cwd: dir, stdio: ["ignore", fd, fd] });
    closeSync(fd);
    return { lines: readFileSync(join(tmp, "out.txt"), "utf8").replace(/\r\n/g, "\n").split("\n").slice(0, -1), code: r.status };
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

test("with cas: Run shows warnings exactly as plain cas run, tells Problems each, and ends well", { skip, timeout: 60000 }, async () => {
  const got = await reloading(DIR, "main.cas");
  const want = plain(DIR, "main.cas");
  assert.equal(got.code, 0, "a warning doesn't make cas end with 1");
  assert.equal(want.code, 0);
  assert.deepEqual(got.lines, want.lines, "the program's output and its warnings, in order, as cas run writes them");
  assert.deepEqual(got.warned.map((w) => w.line), [lineOf("Item broken"), lineOf("[1, 2, oops]"), lineOf('"loud"')], "once each, though one is in a loop");
  assert.ok(got.warned.every((w) => w.file === "main.cas" && /^Json\.read /.test(w.message)), "without the Warning: in front");
});

test("with cas: under strict; a warning stops nothing, and try doesn't catch it", { skip, timeout: 60000 }, async () => {
  const dir = DIR + "/strict";
  const got = await reloading(dir, "main.cas", true);
  const want = plain(dir, "main.cas");
  assert.equal(got.code, 0);
  assert.equal(want.code, 0);
  assert.deepEqual(got.lines, want.lines);
  assert.deepEqual(got.lines.slice(1), ["try carries on", "strict; didn't stop it"]);
  assert.match(got.lines[0], /^main\.cas, line 9: Warning: Json\.read gave nothing: the text isn't JSON/);
});

test("with cas: the debugger shows warnings and goes on, never pausing, with pausing on problems turned on", { skip, timeout: 60000 }, async () => {
  const child = spawn(CAS, ["run", "--debug", "main.cas"], { cwd: DIR });
  children.push(child);
  const events = [];
  const a = new CasAdapter({ cwd: DIR, send: (o) => child.stdin.write(JSON.stringify(o) + "\n"), on: { event: (n, b) => events.push([n, b]), exit: () => {} } });
  createInterface({ input: child.stdout }).on("line", (l) => a.receive(l));
  child.stdin.on("error", () => {});
  const closed = new Promise((res) => child.on("close", () => { a.exited(""); res(); }));
  await a.request("initialize");
  const launched = a.request("launch");
  while (!events.some(([n]) => n === "initialized")) await new Promise((r) => setTimeout(r, 5));
  await launched;
  await a.request("setExceptionBreakpoints", { filters: ["unhandled"] });
  await a.request("configurationDone");
  await closed;
  const names = events.map(([n]) => n);
  assert.equal(names.includes("stopped"), false, "never paused");
  assert.deepEqual(events.filter(([n]) => n === "casWarning").map(([, b]) => b.line), [28, 32, 36]);
  const out = events.filter(([n]) => n === "output").map(([, b]) => b.output).join("");
  assert.deepEqual(out.split("\n").slice(0, -1), plain(DIR, "main.cas").lines, "as Run shows it");
  assert.deepEqual(events.find(([n]) => n === "exited"), ["exited", { exitCode: 0 }]);
});

test("with cas: the Tests panel reads cas test's warnings apart from what went wrong", { skip }, () => {
  const r = cas(DIR, ["test", "shop.cas"]);
  assert.equal((r.stdout + "\n" + r.stderr).replace(/\n+$/, "\n").includes(TESTED.trim()), true, r.stdout + r.stderr);
  const [file] = parseCasTests(r.stdout + "\n" + r.stderr);
  assert.deepEqual(file.tests.map((t) => [t.passed, t.warnings.length, t.at?.line ?? null]), [[true, 1, null], [false, 1, 14]]);
});
