// Cas 0.26 in Ledger: Spring and Tween, looping tweens, easing as a tool, and the new tools
// (angles, curves, vector and colour extras, Random extras and a game's own random generators).
// tests/fixtures/cas-info-extras.json is what Cas 0.26 wrote for tests/fixtures/cas-extras/main.cas,
// with every tool. When Cas 0.26 can be found (CAS=path/to/cas npm test), the last tests run it.
// Since Cas 0.28 fields are written straight in modules, so the test projects were changed and their
// recorded cas info written again with Cas 0.29, keeping the "cas" version and the parts the
// Cas named first wrote (the tests read each as that Cas's).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { EditorState } from "@codemirror/state";
import { CompletionContext } from "@codemirror/autocomplete";
import { StringStream } from "@codemirror/language";
import {
  parseCasInfo, resolveChain, dotSuggestions, definitionMarkdown, toolMarkdown, toolAfter, generatorSuggestions,
  blueprintSuggestions, valueTypeNote, typeWordMarkdown, renameProblem,
} from "../src/casinfo.js";
import { casMode, casComplete, setCasSmart, casVersion, compareVersions, CAS_TYPES, CAS_TWEEN_LOOP } from "../src/cas.js";

const fixture = (p) => readFileSync(new URL(`./fixtures/${p}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const SRC = fixture("cas-extras/main.cas");
const INFO = parseCasInfo(fixture("cas-info-extras.json"));
const def = (name, kind) => INFO.definitions.find((d) => d.name === name && (!kind || d.kind === kind));
/** The line (from 1) of the first line holding `text` in the fixture. */
const lineOf = (text) => SRC.split("\n").findIndex((l) => l.includes(text)) + 1;
const labels = (found) => dotSuggestions(found).map((s) => s.label);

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

test("Spring and Tween are types", () => {
  for (const w of ["Spring", "Tween"]) assert.ok(CAS_TYPES.split(" ").includes(w), w);
  const c = colours("Spring smooth: 0.3;\nTween t: tween door.at: [0, 5, 0] over 1.5;\nawait t;");
  assert.equal(of(c, "Spring"), "casType");
  assert.equal(of(c, "Tween"), "casType");
  assert.equal(of(c, "tween"), "casStruct", "a tween as a value is still the word tween");
  assert.equal(of(c, "over"), "casFlow");
});

test("a looping tween's words are Cas's in a tween line, after its over", () => {
  const c = colours("tween bob.y: 1 over 0.8 ease Ease.InOut back and forth forever;\ntween light.glow: 1 over 0.2 repeat 3;\ntween x: 1 over 1 repeat waves + 1;");
  for (const w of ["back", "and", "forth", "forever", "repeat"]) assert.equal(of(c, w), "casFlow", w);
  assert.equal(of(c, "repeat", 1), "casFlow", "a worked-out count");
  assert.equal(of(c, "InOut"), "casState", "the tween's way to slide stays an option");
  // A tween kept as a value loops too.
  const v = colours("Tween t: tween door.at.y: 0.5 over 0.3 back and forth repeat 3;");
  for (const w of ["back", "and", "forth", "repeat"]) assert.equal(of(v, w), "casFlow", w);
});

test("the looping words are plain names everywhere else", () => {
  const c = colours([
    "int repeat: 3;",
    "bool forever: true;",
    "Vector3 back: [0, 0, -1];",
    "print(back.z, forth, forever);",
    "tween x: 1 over forever;",            // the seconds, held in a variable called forever
    "tween x: back over 1;",               // before over: the value to slide to
    "tween x: 1 over 1; int repeat: 2;",  // after the tween's ;
    "tween x: 1 over 1 ease repeat;",      // a way to slide kept in a variable
    "is back and forth? then { }",
  ].join("\n"));
  for (const w of ["repeat", "forever", "back", "forth", "and"]) {
    c.filter(([t]) => t === w).forEach(([, s], i) => assert.notEqual(s, "casFlow", `${w} #${i}`));
  }
});

test("easing as a tool is a call, not a tween's way", () => {
  const c = colours("float along: Ease.Out(time / 0.5);\nicon.size: Maths.lerp(1, 2, Ease.Back (t));\ntween x: 1 over 1 ease Ease.Out;");
  assert.equal(of(c, "Ease"), "casClass");
  assert.equal(of(c, "Out"), "casPlain");
  assert.equal(of(c, "Back"), "casPlain");
  assert.equal(of(c, "Out", 1), "casState");
  assert.equal(of(c, "lerp"), "casPlain", "as Maths' tools are");
});

test("fuzz: lines made of tween pieces colour without throwing, and loop words outside tweens stay plain", () => {
  const pieces = ["tween", "x:", "1", "over", "0.5", "ease", "Ease.InOut", "back", "and", "forth", "repeat", "3", "forever", ";", "Ease.Out(0.5)", "int", "Tween", "t:", "await", "(", ")", ",", "{", "}", "--", "\"", "is", "?", "then"];
  let seed = 26;
  const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  for (let i = 0; i < 2000; i++) {
    const line = Array.from({ length: 1 + rnd(14) }, () => pieces[rnd(pieces.length)]).join(" ");
    const c = colours(line);
    assert.equal(c.map(([t]) => t).join("").replace(/\s+/g, ""), line.replace(/\s+/g, ""), line);
    if (!/\btween\b/.test(line)) for (const w of CAS_TWEEN_LOOP.split(" ")) assert.ok(!c.some(([t, s]) => t === w && s === "casFlow"), `${w} in: ${line}`);
  }
});

// ---------- suggestions ----------
test("after dice. a game's own generator's tools, after Random. the shared ones with seed", () => {
  const line = lineOf("Array(string) deck");
  const own = labels(resolveChain(INFO, "main.cas", line, ["dice"]));
  assert.deepEqual(own, ["int", "float", "range", "chance", "pick", "weighted", "direction", "insideCircle", "insideSphere"]);
  assert.ok(!own.includes("seed"), "a generator starts again from a new seed with dice: 7;");
  const shared = labels(resolveChain(INFO, "main.cas", line, ["Random"]));
  for (const w of ["seed", "range", "insideCircle", "insideSphere"]) assert.ok(shared.includes(w), w);
  // A field and a method's value holding one are the same.
  const inRoll = lineOf("return other.pick");
  assert.deepEqual(labels(resolveChain(INFO, "main.cas", inRoll, ["other"])), own);
  assert.deepEqual(labels(resolveChain(INFO, "main.cas", inRoll, ["rooms"])), own);
  assert.deepEqual(labels(resolveChain(INFO, "main.cas", line, ["d", "rooms"])), own);
  // With their values to tab through.
  const pick = dotSuggestions(resolveChain(INFO, "main.cas", line, ["dice"])).find((s) => s.label === "pick");
  assert.equal(pick.insert, "pick(${1:items})");
});

test("after a Spring, a Tween, a colour, a Vector2 and the tool boxes: Cas 0.26's tools", () => {
  const line = lineOf("Colour sky");
  assert.deepEqual(labels(resolveChain(INFO, "main.cas", lineOf("at: smooth.follow"), ["smooth"])), ["follow", "reset"]);
  assert.deepEqual(labels(resolveChain(INFO, "main.cas", line, ["cam", "smooth"])), ["follow", "reset"]);
  assert.deepEqual(labels(resolveChain(INFO, "main.cas", line, ["slide"])), ["stop", "done"]);
  const sky = labels(resolveChain(INFO, "main.cas", line, ["sky"]));
  for (const w of ["r", "g", "b", "a", "lerp", "withAlpha"]) assert.ok(sky.includes(w), w);
  assert.deepEqual(labels(resolveChain(INFO, "main.cas", line, ["Colour"])), ["fromHSV"]);
  assert.deepEqual(labels(resolveChain(INFO, "main.cas", line, ["Vector2"])), ["up", "down", "left", "right"]);
  for (const w of ["down", "left", "back"]) assert.ok(labels(resolveChain(INFO, "main.cas", line, ["Vector3"])).includes(w), w);
  const aim = labels(resolveChain(INFO, "main.cas", line, ["aim"]));
  for (const w of ["rotated", "perpendicular", "reflect"]) assert.ok(aim.includes(w), w);
  assert.ok(!labels(resolveChain(INFO, "main.cas", line, ["bounce"])).includes("rotated"), "rotated is a Vector2's only");
  const maths = labels(resolveChain(INFO, "main.cas", line, ["Maths"]));
  for (const w of ["smoothStep", "deltaAngle", "moveTowardsAngle", "lerpAngle", "bezier"]) assert.ok(maths.includes(w), w);
  // A colour's parts are values, not calls.
  const r = dotSuggestions(resolveChain(INFO, "main.cas", line, ["sky"])).find((s) => s.label === "r");
  assert.deepEqual([r.insert, r.kind], ["r", "value"]);
  // …and the chain goes on through them: sky.r. is a float's.
  assert.ok(labels(resolveChain(INFO, "main.cas", line, ["sky", "r"])).includes("decimals"));
});

test("after deck.shuffle( and a method taking a Random: the generators in reach", () => {
  const line = lineOf("Array(string) deck");
  assert.deepEqual(generatorSuggestions(INFO, "main.cas", line, ["d", "loot"], "shuffle").map((s) => s.label), ["dice"]);
  assert.deepEqual(generatorSuggestions(INFO, "main.cas", line, ["d"], "roll").map((s) => s.label), ["dice"], "a method of the program's own");
  // Inside Dungeon's roll, its own field and value too.
  const inRoll = lineOf("return other.pick");
  assert.deepEqual(generatorSuggestions(INFO, "main.cas", inRoll, ["loot"], "shuffle").map((s) => s.label).sort(), ["dice", "other", "rooms"]);
  // Not for anything else, nor for an older Cas.
  assert.deepEqual(generatorSuggestions(INFO, "main.cas", line, ["d", "loot"], "find"), []);
  assert.deepEqual(generatorSuggestions(INFO, "main.cas", line, ["aim"], "rotated"), []);
  assert.deepEqual(generatorSuggestions({ ...INFO, cas: "0.25.4" }, "main.cas", line, ["d", "loot"], "shuffle"), []);
  assert.deepEqual(blueprintSuggestions(INFO, "main.cas", line, ["d", "loot"], "shuffle"), [], "no blueprint asked for there");
});

async function complete(doc, hook) {
  setCasSmart(hook);
  try {
    const pos = doc.indexOf("|");
    const state = EditorState.create({ doc: doc.replace("|", "") });
    return await casComplete(new CompletionContext(state, pos, true));
  } finally { setCasSmart(null); }
}

test("the editor offers the generators first after shuffle(", async () => {
  const line = lineOf("Array(string) deck");
  const NO = async () => null;
  const hook = {
    dot: NO, names: NO,
    blueprints: async (ctx, match) => {
      const head = match.text.slice(0, match.text.indexOf("(")).split(".");
      const name = head.pop();
      const fits = blueprintSuggestions(INFO, "main.cas", line, head, name);
      return fits.length ? fits : generatorSuggestions(INFO, "main.cas", line, head, name);
    },
  };
  const r = await complete("Array(string) deck: d.loot.shuffle(|", hook);
  assert.equal(r.options[0].label, "dice");
  assert.equal(r.from, "Array(string) deck: d.loot.shuffle(".length);
});

test("without Cas 0.14 to ask, Maths. and Random. still offer 0.26's tools", async () => {
  const m = await complete("float s: Maths.|", null);
  for (const w of ["smoothStep", "deltaAngle", "moveTowardsAngle", "lerpAngle", "bezier", "inverseLerp", "remap", "noise"]) assert.ok(m.options.some((o) => o.label === w), w);
  const r = await complete("Random.|", null);
  for (const w of ["range", "insideCircle", "insideSphere", "weighted"]) assert.ok(r.options.some((o) => o.label === w), w);
});

// ---------- hover ----------
test("hover on a Spring, a Tween and a game's own Random says what they do", () => {
  const smooth = definitionMarkdown(INFO, def("smooth", "field"));
  assert.match(smooth, /^`smooth — field, Spring`/);
  assert.match(smooth, /`smooth\.follow\(now, target, delta\)` moves a number or a vector smoothly/);
  assert.match(smooth, /`smooth\.reset\(\);` takes its speed away/);
  const slide = definitionMarkdown(INFO, def("slide"));
  assert.match(slide, /^`slide — variable, Tween`/);
  assert.match(slide, /`slide\.stop\(\);` stops it, leaving the value where it's got to/);
  assert.match(slide, /`await slide;` waits/);
  const dice = definitionMarkdown(INFO, def("dice"));
  assert.match(dice, /random generator of the game's own/);
  assert.match(dice, /`loot\.shuffle\(dice\)`/);
  assert.match(dice, /apart from the shared `Random` and `Random\.seed`/);
  assert.match(definitionMarkdown(INFO, def("other")), /`other\.int\(1, 6\)`/, "a method's value holding one");
  // Nothing extra for other types, nor from an older Cas's info.
  assert.doesNotMatch(definitionMarkdown(INFO, def("aim")), /spring|generator|tween/i);
  assert.equal(valueTypeNote("Spring", "0.25.4"), "");
  assert.equal(valueTypeNote("int", "0.26.0"), "");
});

test("hover on the words Spring, Tween and Random as a type", () => {
  assert.match(typeWordMarkdown("Spring", "0.26.0"), /^`Spring` — a value's smooth follower\n\nA spring: `smooth\.follow/);
  assert.match(typeWordMarkdown("Tween", "0.26.0"), /^`Tween` — a tween kept as a value/);
  assert.match(typeWordMarkdown("Random", "0.26.0"), /^`Random` — a random generator of the game's own\n\n.*`Random dice: 42;`/);
  assert.equal(typeWordMarkdown("Spring", "0.25.0"), "", "an older Cas has no Spring");
  assert.equal(typeWordMarkdown("int", "0.26.0"), "");
});

test("hover on Cas 0.26's tools: a generator's own, easing as a tool, a colour's parts", () => {
  const line = lineOf("Array(string) deck");
  const own = toolMarkdown(toolAfter(INFO, "main.cas", line, ["dice"], "int"), INFO.cas);
  assert.match(own, /method int int\(int low, int high\)/);
  assert.match(own, /on a game's own Random generator \(`Random dice: 42;`\)/);
  assert.match(toolMarkdown(toolAfter(INFO, "main.cas", line, ["Random"], "int"), INFO.cas), /on Random\.\*$/);
  assert.match(toolMarkdown(toolAfter(INFO, "main.cas", line, ["Ease"], "Out"), INFO.cas), /as a tool, Ease\.Out\(t\) gives how far along/);
  assert.match(toolMarkdown(toolAfter(INFO, "main.cas", line, ["sky"], "a"), INFO.cas), /float a[\s\S]*How solid, from 0 \(see-through\) to 1[\s\S]*any Colour/);
  assert.match(toolMarkdown(toolAfter(INFO, "main.cas", line, ["Maths"], "bezier"), INFO.cas), /T bezier\(T start, T bend, T end, float t\)/);
  assert.match(toolMarkdown(toolAfter(INFO, "main.cas", line, ["smooth"], "follow") ?? toolAfter(INFO, "main.cas", lineOf("at: smooth.follow"), ["smooth"], "follow"), INFO.cas), /any Spring/);
});

test("renaming to Spring or Tween is refused, as Cas 0.26 keeps them", () => {
  for (const w of ["Spring", "Tween"]) assert.match(renameProblem([INFO], def("bob"), w), /one of Cas's own words/, w);
  for (const w of ["repeat", "forever", "back", "forth"]) assert.equal(renameProblem([INFO], def("bob"), w), "", `${w} stays a name`);
});

// ---------- with cas ----------
const CAS = process.env.CAS || "cas";
const cas = (cwd, args, input) => spawnSync(CAS, args, { cwd, input, encoding: "utf8" });
const version = casVersion(cas(".", ["--version"]).stdout || "");
const has026 = version && compareVersions(version, "0.26.0") >= 0 ? false : "Cas 0.26 or newer isn't installed here";
const shape = (i) => i.definitions.map((x) => JSON.stringify([x.name, x.kind, x.type, x.file, x.line, x.column, x.exported, x.members]));

test("with cas: the extras fixture is what cas info writes for it today, and it runs as shown", { skip: has026 }, () => {
  const d = fileURLToPath(new URL("./fixtures/cas-extras/", import.meta.url));
  const info = parseCasInfo(cas(d, ["info", "main.cas"]).stdout);
  assert.deepEqual(shape(info), shape(INFO));
  assert.deepEqual(info.uses, INFO.uses);
  // Every tool the fixture lists is still there, with its box flag.
  const key = (t) => `${t.type}.${t.name}.${t.box}`;
  for (const t of INFO.tools) assert.ok(info.tools.some((x) => key(x) === key(t)), key(t));
  assert.equal(cas(d, ["run", "main.cas"]).stdout.replace(/\r\n/g, "\n"),
    "true 365.0\nfalse\n3 true true\n0.875 0.5 20.0\n360.0 5.0\n[0.0, 1.0] [0.0, 1.0] [0.0, 1.0] [0.0, -1.0, 0.0]\n1.0 0.5 [0.5, 0.5, 1.0, 1.0]\ntrue true\n");
  assert.equal(cas(d, ["format", "--stdin"], SRC).stdout, SRC, "laid out as cas format lays it out");
});

test("with cas: the looping words are names outside a tween, and Spring and Tween aren't", { skip: has026 }, () => {
  const d = fileURLToPath(new URL("./fixtures/cas-extras/", import.meta.url));
  const mistakes = (text) => parseCasInfo(cas(d, ["info", "--stdin", "main.cas"], text).stdout).mistakes.filter((m) => m.kind !== "hint");
  assert.deepEqual(mistakes("int repeat: 3;\nbool forever: true;\nfloat back: 1;\nfloat forth: 2;\nprint(repeat, forever, back + forth);\nend\n"), []);
  for (const w of ["Spring", "Tween"]) assert.ok(mistakes(`int ${w}: 3;\nend\n`).length, w);
});
