// Cas 0.42 to 0.48 in Ledger. 0.42 and 0.43 are for engines only (Ledger's debugger doesn't use
// `d.module`, and runs programs from their source as before). The language changes:
//   0.44 and 0.48: a `lock` written out, or worked out from numbers and other such locks with
//                  + - * / %, is ready before single modules are made; anything else is a mistake.
//   0.45 and 0.47: `Item.from("Oak")` and `Item.from(1)` find an option by its name or its place,
//                  and save names take spaces and letters of any language.
//   0.46:          a line after a state change inside an `enter` is a mistake ("This line never runs").
//   0.48:          save names Windows keeps for itself (`con`, `nul`, `com1`…) are refused.
// No new words to colour. Suggestions and hover on `from` after a state's name come from cas info's
// own list of tools (`State`'s `from`, marked as a tool box), so they match Cas word for word.
// tests/fixtures/cas-info-from.json is what Cas 0.48.0 wrote for tests/fixtures/cas-from/main.cas.
// When Cas 0.48 can be found (CAS=path/to/cas npm test), the last tests run it.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { StringStream } from "@codemirror/language";
import { parseCasInfo, resolveChain, dotSuggestions, toolAfter, toolMarkdown, toolNote } from "../src/casinfo.js";
import { casMode, parseCasCheck, casSeverity, casVersion, compareVersions } from "../src/cas.js";

const fixture = (p) => readFileSync(new URL(`./fixtures/${p}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const SRC = fixture("cas-from/main.cas");
const INFO = parseCasInfo(fixture("cas-info-from.json"));
const lineOf = (text) => SRC.split("\n").findIndex((l) => l.includes(text)) + 1;
const END = lineOf("end");
const after_ = (chain, info = INFO) => dotSuggestions(resolveChain(info, "main.cas", END - 1, chain), info);
const labels = (chain, info) => after_(chain, info).map((s) => s.label);

test("the fixture's info is Cas 0.48.0's, and lists from on every state", () => {
  assert.equal(INFO.cas, "0.48.0");
  assert.equal(INFO.mistakes.length, 0);
  const from = INFO.tools.find((t) => t.type === "State" && t.name === "from");
  assert.equal(from.signature, "method T from(string name) or from(int place)");
  assert.equal(from.box, true);
});

// ---------- suggestions ----------
test("after a state's name: its top options first, then from, with cas info's signature and help", () => {
  assert.deepEqual(labels(["Item"]), ["Oak", "Pine", "Fruit", "from"]);
  const from = after_(["Item"]).find((s) => s.label === "from");
  assert.equal(from.detail, "method T from(string name) or from(int place)");
  assert.equal(from.kind, "method");
  assert.equal(from.insert, "from(${1})", "a name or a place: the brackets, with the cursor inside");
  assert.match(from.info, /^the option that text names, or the one at a place, counted from 0/);
  assert.match(from.info, /`Item\.from\(name\) \?\? Oak`/);
});

test("from comes only straight after a state's name: not after a group's path, a value, or a module", () => {
  assert.deepEqual(labels(["Item", "Fruit"]), ["Apple", "Pear"]);
  assert.ok(!labels(["found"]).includes("from"));
  assert.ok(!labels(["Bag"]).includes("from"));
  assert.ok(!labels(["name"]).includes("from"));
});

test("State on its own isn't a tool box: nothing follows State. when the program has no State", () => {
  assert.equal(resolveChain(INFO, "main.cas", END - 1, ["State"]), null);
});

test("an older Cas, whose cas info doesn't list from, offers only the options", () => {
  const old = { ...INFO, cas: "0.44.0", tools: INFO.tools.filter((t) => t.type !== "State") };
  assert.deepEqual(labels(["Item"], old), ["Oak", "Pine", "Fruit"]);
});

// ---------- hover ----------
test("hover on Item.from: its signature, help and what to fall back on, as a tool every state has", () => {
  const tool = toolAfter(INFO, "main.cas", lineOf("Item.from(name)"), ["Item"], "from");
  assert.ok(tool);
  const md = toolMarkdown(tool, INFO.cas);
  assert.ok(md.startsWith("```cas\nmethod T from(string name) or from(int place)\n```"));
  assert.match(md, /The option that text names/);
  assert.match(md, /`Item\.from\(name\) \?\? Oak` has one to fall back on/);
  assert.match(md, /`Item\.from\(\\"Fruit\.Apple\\"\)`|Fruit\.Apple/);
  assert.match(md, /past either end it's `nothing`/);
  assert.match(md, /\*Cas's own tool, on every state, after its name \(`Item\.from`\)\.\*$/);
  assert.equal(toolAfter(INFO, "main.cas", lineOf("Item.from(2)"), ["Item"], "from"), tool);
  assert.equal(toolNote({ type: "State", name: "other", box: true, signature: "x" }, INFO.cas), "");
});

// ---------- colours: nothing new ----------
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

test("from after a state's dot is coloured as a call, like any tool, not as Cas's word in an import", () => {
  const c = colours('Item found: Item.from(name) ?? Oak;\nimport Kit from "kit";\nfloat r: Maths.sqrt(2);');
  assert.equal(of(c, "from"), of(c, "sqrt"));
  assert.notEqual(of(c, "from"), of(c, "from", 1));
  assert.equal(of(c, "lock"), undefined);
  const locks = colours("lock int tile: 16;\nlock int size: tile * 4;");
  assert.equal(of(locks, "lock"), of(locks, "lock", 1));
});

// ---------- mistakes ----------
// What Cas 0.48.0's `cas check --json` gave for a line after a state change in an `enter` (0.46).
const NEVER_RUNS = `[
  {"kind": "mistake", "file": "main.cas", "line": 12, "column": 9, "message": "This line never runs: \`state: Awake;\` above it (line 11) leaves \`Waking\`, which ends this \`enter\`. Move it above \`state: Awake;\`, or put it in \`enter Awake { … }\`."}
]`;

test("a line that never runs (0.46) is shown as a mistake on its own line, like every other", () => {
  const [m] = parseCasCheck(NEVER_RUNS);
  assert.equal(m.kind, "mistake");
  assert.equal(casSeverity(m.kind), 1);
  assert.equal(m.line, 12);
  assert.equal(m.column, 9);
  assert.match(m.message, /^This line never runs: /);
});

// ---------- the guide ----------
const guide = readFileSync(new URL("../guides/cas.html", import.meta.url), "utf8");

test("the Cas guide follows Cas 0.48, checked with 0.48.0", () => {
  assert.ok(guide.includes("This guide follows Cas 0.48"));
  assert.ok(guide.includes("checked with Cas 0.48.0"));
  assert.ok(!guide.includes("This guide follows Cas 0.41"));
});

test("the Cas guide explains ready locks, from, lines that never run and the new save names", () => {
  for (const id of ["ready-locks", "state-from", "never-runs"]) assert.ok(guide.includes(`id="${id}"`), id);
  assert.ok(guide.includes("lock int size: tile * 4;"));
  assert.ok(guide.includes("Item.from(name) ?? Oak"));
  assert.ok(guide.includes("Item.from(1)"));
  assert.ok(guide.includes("This line never runs"));
  assert.ok(guide.includes('"Åses gård"'));
  assert.ok(guide.includes("<code>con</code>"));
  assert.ok(!guide.includes("A save's name is 1 to 64 letters, digits, <code>_</code> and <code>-</code>"), "the old save name rule is gone");
});

// ---------- with cas ----------
const CAS = process.env.CAS || "cas";
const cas = (cwd, args, input) => spawnSync(CAS, args, { cwd, input, encoding: "utf8" });
const version = casVersion(cas(".", ["--version"]).stdout || "");
const skip = version && compareVersions(version, "0.48.0") >= 0 ? false : "Cas 0.48 or newer isn't installed here";
const DIR = fileURLToPath(new URL("./fixtures/cas-from/", import.meta.url)).replace(/[\\/]$/, "");
const shape = (i) => i.definitions.map((x) => JSON.stringify([x.name, x.kind, x.type, x.file, x.line, x.column]));
const key = (t) => JSON.stringify([t.type, t.name, t.signature, t.help, !!t.box]);
const temps = [];
after(() => { for (const d of temps) rmSync(d, { recursive: true, force: true }); });
/** `cas check --json` and `cas run` on a one-file program, in a folder of its own. */
function tryIt(code) {
  const dir = mkdtempSync(join(tmpdir(), "ledger-cas048-"));
  temps.push(dir);
  writeFileSync(join(dir, "main.cas"), code);
  return { check: parseCasCheck(cas(dir, ["check", "--json", "main.cas"]).stdout), run: cas(dir, ["run", "main.cas"]) };
}

test("with cas: the fixture is what cas info writes for it today, laid out as cas format lays it out, and it runs", { skip }, () => {
  const info = parseCasInfo(cas(DIR, ["info", "main.cas"]).stdout);
  assert.deepEqual(shape(info), shape(INFO));
  assert.deepEqual(info.uses, INFO.uses);
  const from = INFO.tools.find((t) => t.type === "State");
  assert.ok(info.tools.some((x) => key(x) === key(from)), key(from));
  assert.equal(cas(DIR, ["format", "--stdin"], SRC).stdout, SRC);
  const r = cas(DIR, ["run", "main.cas"]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.stdout.trim(), "Pine Fruit.Apple 64");
});

test("with cas: a line that never runs comes as a mistake on its line", { skip }, () => {
  const { check } = tryIt("state Mood = [Asleep, Waking, Awake];\n\nsingle module Cat {\n    state: Mood.Asleep;\n\n    method wake() {\n        state: Waking;\n    }\n\n    enter Waking {\n        state: Awake;\n        print(\"stretch\");\n    }\n}\n\nCat.wake();\nend\n");
  assert.deepEqual(check, parseCasCheck(NEVER_RUNS));
});

test("with cas: a lock that isn't ready, and a save name Windows keeps, are mistakes before running", { skip }, () => {
  const lock = tryIt("int x: 1;\nlock int most: 99 + x;\n\nsingle module Bag {\n    int size: most;\n}\nend\n").check;
  assert.equal(lock.length, 1);
  assert.equal(lock[0].kind, "mistake");
  assert.match(lock[0].message, /`most` uses `x`, which isn't a `lock`/);
  const save = tryIt('Save.write("con", 1);\nend\n').check;
  assert.equal(save[0].kind, "mistake");
  assert.match(save[0].message, /Windows keeps for itself/);
  assert.deepEqual(tryIt('Save.write("Åses gård", 1);\nint n: Save.read("åses GÅRD");\nprint(n);\nend\n').check, []);
});
