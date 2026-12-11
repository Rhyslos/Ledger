// Veer 0.27, 0.28 and 0.29 in Ledger: a state's options written without the state's name
// (`mood: Busy;`), fields written straight in the module (`has { }` is now a mistake), comments
// over several lines (`--[[ … ]]`) and text in single quotes. tests/fixtures/veer-info-options.json
// is what Veer 0.29 wrote for tests/fixtures/veer-options/main.vr (tools cut down to two). When
// Veer 0.29 can be found (VEER=path/to/veer npm test), the last tests run it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { EditorState, EditorSelection } from "@codemirror/state";
import { CompletionContext, closeBrackets } from "@codemirror/autocomplete";
import { StringStream, StreamLanguage, LanguageSupport, indentUnit } from "@codemirror/language";
import { parseVeerInfo, nameAt, optionSuggestions, regivenAt, describe, renamePlaces } from "../src/veerinfo.js";
import { veerMode, veerComplete, setVeerSmart, veerVersion, compareVersions, veerBlank, veerPatterns, veerTestsIn, veerPreviewHtml, VEER_PREVIEW_CODE, VEER_STRUCTURE } from "../src/veer.js";
import { whereAtEnd, inTextOrComment, braceTyped, braceEnter, braceBackspace, quoteTyped, veerBraces } from "../src/veeredit.js";
import { highlightVeer } from "../scripts/guides.mjs";

const fixture = (p) => readFileSync(new URL(`./fixtures/${p}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const SRC = fixture("veer-options/main.vr");
const LINES = SRC.split("\n");
const INFO = parseVeerInfo(fixture("veer-info-options.json"));
/** The line (from 1) of the first line holding `text` in the fixture. */
const lineOf = (text) => LINES.findIndex((l) => l.includes(text)) + 1;
/** Veer's column (from 1) of `word` on the first line holding `text`. */
const colOf = (text, word = text) => LINES[lineOf(text) - 1].indexOf(word) + 1;

// ---------- colours ----------
function colours(text) {
  const st = veerMode.startState();
  const out = [];
  for (const line of text.split("\n")) {
    const s = new StringStream(line, 4, 4);
    while (!s.eol()) {
      const style = veerMode.token(s, st);
      const t = s.current().trim();
      if (t) out.push([t, style]);
      s.start = s.pos;
    }
  }
  return out;
}
const of = (c, word, nth = 0) => c.filter(([t]) => t === word)[nth]?.[1];

test("0.29: a comment over several lines is a comment on every line, up to its first ]]", () => {
  const c = colours("--[[ The goblins' camp:\n     three \"tents\" and a { fire.\nint tents: 3; ]] int fires: 1;\nend");
  assert.deepEqual(c.slice(0, 3).map(([, s]) => s), ["veerComment", "veerComment", "veerComment"], "every line up to ]]");
  assert.equal(of(c, "int"), "veerType", "code after the ]] is code");
  assert.equal(of(c, "fires"), "veerPlain");
  assert.equal(of(c, "end"), "veerStruct");
  // The editor goes on from where the comment ended: no { left open by the comment.
  const st = veerMode.startState();
  for (const line of "--[[ {\n{ {\n]]".split("\n")) { const s = new StringStream(line, 4, 4); while (!s.eol()) { veerMode.token(s, st); s.start = s.pos; } }
  assert.equal(st.depth, 0);
  assert.equal(st.comment, false);
});

test("0.29: they don't nest, and only --[[ written together opens one", () => {
  const c = colours("--[[ a --[[ b ]] print(1);");
  assert.equal(of(c, "print"), "veerPlain", "the first ]] ends it");
  assert.equal(of(c, "1"), "veerValue");
  for (const line of ["---[[ a", "-- see [[", "--[==[ x", "-- [[ x"]) {
    const d = colours(line + "\nint x: 1;");
    assert.equal(of(d, "int"), "veerType", `${line} is a comment to the end of its line`);
  }
  const t = colours('print("--[[ text");\nint x: 1;');
  assert.equal(of(t, '"--[[ text"'), "veerValue", "--[[ inside text is text");
  assert.equal(of(t, "int"), "veerType");
  // One left open runs to the end of the file, as Veer reads it (and says so).
  const open = colours("--[[ open\nint x: 1;\nend");
  assert.ok(open.every(([, s]) => s === "veerComment"));
});

test("0.29: text in single quotes is text, with the other quote a plain letter", () => {
  const c = colours("print('She said \"hi\"', \"it's\", 'it\\'s');\nint x: 1;");
  assert.equal(of(c, "'She said \"hi\"'"), "veerValue");
  assert.equal(of(c, '"it\'s"'), "veerValue");
  assert.equal(of(c, "'it\\'s'"), "veerValue");
  assert.equal(of(c, ")"), "veerPunct", "the text ended where it should");
  assert.equal(of(c, "int"), "veerType");
  // Values in braces, and back into the right text after them.
  const h = colours("print('{name} has {hp + 1} hp, \"ok\"'); int y: 2;");
  assert.equal(of(h, "name"), "veerPlain");
  assert.equal(of(h, "+"), "veerPunct");
  assert.equal(of(h, " has "), undefined);
  assert.ok(h.some(([t, s]) => t === "hp, \"ok\"'" && s === "veerValue"), JSON.stringify(h));
  assert.equal(of(h, "int"), "veerType");
  // A " inside single-quoted braces starts a text of its own.
  const n = colours("print('{\"a\" + name}'); int z: 3;");
  assert.equal(of(n, '"a"'), "veerValue");
  assert.equal(of(n, "int"), "veerType");
});

test("0.29: number patterns, imports and group headings in single quotes", () => {
  const c = colours("print('{gold:000} {price:0.00}');\nimport Frame from 'veer-kit';\nmodule Hero {\n    group 'Looks';\n}");
  assert.deepEqual(c.filter(([, s]) => s === "veerPattern").map(([t]) => t), ["000", "0.00"]);
  assert.equal(of(c, "from"), "veerStruct", "from before a library's name in single quotes");
  assert.equal(of(c, "group"), "veerStruct");
  assert.deepEqual(veerPatterns("print('{g:00}', \"{h:3}\"); --[[ \"{x:0}\" ]] print('{k:0.0}');").map((p) => p.text), ["00", "3", "0.0"],
    "a short comment's braces aren't patterns, and code after its ]] is read on");
});

test("0.28: has is a plain name; a module's fields are coloured straight in it", () => {
  assert.ok(!VEER_STRUCTURE.split(/\s+/).includes("has"));
  const c = colours("module Goblin {\n    int hp: 10;\n    private int rage: 0;\n    has { int old: 1; }\n}\nloot.has(key: g);\nend");
  assert.equal(of(c, "int"), "veerType");
  assert.equal(of(c, "private"), "veerStruct");
  assert.equal(of(c, "has"), "veerPlain", "has { }, a mistake since Veer 0.28 (Veer says how to write it)");
  assert.equal(of(c, "has", 1), "veerPlain");
  // Settings › Veer › Colours shows code without has.
  assert.ok(!/\bhas\b/.test(VEER_PREVIEW_CODE));
  assert.match(veerPreviewHtml(VEER_PREVIEW_CODE), /int<\/span> hp/);
});

test("0.27: an option written without its state's name is coloured as an option", () => {
  const c = colours([
    "state Mood = [Calm, Busy, Awake [Wary, Angry]];",
    "Mood mood: Calm;",
    "mood: Awake.Wary;",
    "is mood == Busy? then { setMood(Busy); }",
    "Array(Mood) moods: [Calm, Busy];",
    "Goblin g: new Goblin;",
    "link g.Busy: rest;",
    "end",
  ].join("\n"));
  assert.equal(of(c, "Calm", 1), "veerState", "Mood mood: Calm;");
  assert.equal(of(c, "Awake", 1), "veerState", "Awake in Awake.Wary");
  assert.equal(of(c, "Wary", 1), "veerState");
  assert.equal(of(c, "Busy", 1), "veerState", "== Busy");
  assert.equal(of(c, "Busy", 2), "veerState", "setMood(Busy)");
  assert.equal(of(c, "Calm", 2), "veerState", "in an array of Mood");
  assert.equal(of(c, "Mood", 1), "veerClass", "the state's name as a type stays as before");
  assert.equal(of(c, "Goblin"), "veerClass", "a module isn't an option");
  // Before the state is written, a name with a capital is a module's colour, as always.
  assert.equal(of(colours("print(Busy);\nstate Mood = [Busy];"), "Busy"), "veerClass");
});

test("fuzz: lines of comments, quotes and braces colour without throwing, keeping every character", () => {
  const pieces = ["--[[", "]]", "--", "---[[", "'", "\"", "\\'", "\\\"", "{", "}", "x", ":", "000", "Calm", "has", "int", "it's", "(", ")", ";", "\n", " ", "state Mood = [Calm];", "print("];
  let seed = 29;
  const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  for (let i = 0; i < 2000; i++) {
    const text = Array.from({ length: 1 + rnd(18) }, () => pieces[rnd(pieces.length)]).join("");
    const c = colours(text);
    assert.equal(c.map(([t]) => t).join("").replace(/\s+/g, ""), text.replace(/\s+/g, ""), JSON.stringify(text));
    assert.equal(veerBlank(text).length, text.length);
    assert.equal(veerBlank(text, { texts: true }).length, text.length);
    assert.equal(veerBlank(text).split("\n").length, text.split("\n").length, "new lines stay");
    whereAtEnd(text);
    veerPatterns(text.split("\n")[0]);
  }
  // The guide's colouring is the same colouring, and loses nothing.
  const src = "--[[ a\nb ]] print('x \"y\"');\nend";
  assert.equal(highlightVeer(src).replace(/<[^>]+>/g, "").replace(/&quot;/g, '"'), src);
  assert.match(highlightVeer(src), /<span class="vr-comment">b \]\]<\/span>/);
});

// ---------- reading code ----------
test("veerBlank: comments (and with texts, what's in texts) blanked, every place kept", () => {
  const code = "int a: 1; -- note {\n--[[ {\n} ]] print('{x}', \"it's\");\n";
  const b = veerBlank(code);
  const note = " ".repeat("-- note {".length), open = " ".repeat("--[[ {".length), shut = " ".repeat("} ]]".length);
  assert.equal(b, `int a: 1; ${note}\n${open}\n${shut} print('{x}', "it's");\n`);
  assert.equal(veerBlank(code, { texts: true }), `int a: 1; ${note}\n${open}\n${shut} print('   ', "    ");\n`);
  assert.equal(veerBlank("'a\\'b' x"), "'a\\'b' x");
  assert.equal(veerBlank("'a\\'b' x", { texts: true }), "'    ' x");
});

test("the Tests panel finds tests named in single quotes, and none inside a comment", () => {
  assert.deepEqual(veerTestsIn("test 'it\\'s fine' {\n}\n--[[\ntest \"not one\" { }\n]]\ntest \"one\" { }\n  test 'two' { }"),
    [{ name: "it's fine", line: 0 }, { name: "one", line: 5 }, { name: "two", line: 6 }]);
});

// ---------- typing braces and quotes ----------
function vr(src) {
  const pos = src.indexOf("|");
  return EditorState.create({ doc: src.replace("|", ""), selection: EditorSelection.cursor(pos), extensions: [new LanguageSupport(StreamLanguage.define(veerMode)), closeBrackets(), indentUnit.of("    "), veerBraces()] });
}
const shown = (st) => { const d = st.doc.toString(), p = st.selection.main.head; return d.slice(0, p) + "|" + d.slice(p); };

test("where the cursor is: code, a text's quote, or a comment (over several lines too)", () => {
  assert.equal(whereAtEnd("print('it"), "'");
  assert.equal(whereAtEnd('print("it\'s'), '"');
  assert.equal(whereAtEnd("print('{x"), "", "a { value } in text is code");
  assert.equal(whereAtEnd("x -- it's"), "comment");
  assert.equal(whereAtEnd("--[[ one\ntwo"), "comment");
  assert.equal(whereAtEnd("--[[ one ]] two"), "");
  assert.equal(whereAtEnd("---[[ one\ntwo"), "");
  assert.equal(whereAtEnd("'a\nb"), "", "text stays on its line");
  assert.ok(inTextOrComment("x 'a{b}"));
});

test("braces: nothing special inside a comment over several lines", () => {
  assert.equal(braceTyped(vr("--[[ notes\n    then|\n]]")), null, "a { typed in a comment is typed as usual");
  assert.equal(braceEnter(vr("--[[ notes\nx {|}\n]]")), null);
  assert.equal(braceBackspace(vr("--[[\nx { |}\n]]")), null);
  assert.equal(shown(braceTyped(vr("--[[ notes ]]\nthen|")).state), "--[[ notes ]]\nthen { |}", "after the comment, as usual");
  assert.equal(braceTyped(vr("print('a|')")), null, "inside text in single quotes");
});

test("quotes: paired in code, alone in a comment or inside the other quote's text", () => {
  assert.equal(quoteTyped(vr("x: |"), "'"), null, "in code, auto-close pairs it");
  assert.equal(shown(quoteTyped(vr("-- the hero|"), "'").state), "-- the hero'|");
  assert.equal(shown(quoteTyped(vr("-- say |"), "'").state), "-- say '|", "in a comment, never a pair");
  assert.equal(shown(quoteTyped(vr("--[[\nsay |\n]]"), '"').state), "--[[\nsay \"|\n]]");
  assert.equal(shown(quoteTyped(vr('print("it|")'), "'").state), "print(\"it'|\")", "an apostrophe in double-quoted text");
  assert.equal(shown(quoteTyped(vr("print('say |')"), '"').state), "print('say \"|')");
  assert.equal(quoteTyped(vr("print('it|')"), "'"), null, "the same quote: auto-close steps over or pairs, as usual");
  assert.equal(quoteTyped(vr("x: |"), "'") ?? "auto", "auto");
  // Veer's auto-close knows ' as a pair.
  assert.ok(veerMode.languageData.closeBrackets.brackets.includes("'"));
});

// ---------- veer info: options written short, fields straight in the module ----------
test("a short option points at the option: hover and F12 as for Mood.Calm", () => {
  const short = nameAt(INFO, "main.vr", lineOf("Mood mood: Calm"), colOf("Mood mood: Calm", "Calm"));
  assert.equal(short.def.kind, "option");
  assert.equal(describe(short.def), "Calm — option, Mood");
  const wary = nameAt(INFO, "main.vr", lineOf("mood: Awake.Wary"), colOf("mood: Awake.Wary", "Wary"));
  assert.equal(describe(wary.def), "Awake.Wary — option, Mood");
  const places = renamePlaces([INFO], wary.def).get("main.vr").map((p) => p.line);
  assert.ok(places.includes(lineOf("state: Awake.Wary")) && places.includes(lineOf("mood: Awake.Wary")), "renamed where it's written short too");
});

test("suggestions after mood: , ==, != and in: the state's options, written short", () => {
  const line = lineOf("guard.wake();");
  const labels = (chain, o) => optionSuggestions(INFO, "main.vr", line, chain, null, o).map((s) => s.label);
  assert.deepEqual(labels(["mood"]), ["Calm", "Busy", "Awake.Wary", "Awake.Angry"], "a group isn't a value");
  assert.deepEqual(labels(["mood"], { groups: true }), ["Calm", "Busy", "Awake", "Awake.Wary", "Awake.Angry"], "after in, groups too");
  assert.deepEqual(labels(["guard", "state"]), ["Calm", "Busy", "Awake.Wary", "Awake.Angry"], "a module's own state");
  assert.deepEqual(labels(["guard", "hp"]), [], "not a state");
  assert.deepEqual(labels(["nobody"]), []);
  assert.deepEqual(labels(["x"], { type: "Mood" }), ["Calm", "Busy", "Awake.Wary", "Awake.Angry"], "Mood m: , before m is known");
  // Inside Guard's own code, `state: `.
  assert.deepEqual(optionSuggestions(INFO, "main.vr", lineOf("state: Awake.Wary"), ["state"], null).map((s) => s.label), ["Calm", "Busy", "Awake.Wary", "Awake.Angry"]);
  const s = optionSuggestions(INFO, "main.vr", line, ["mood"], null)[0];
  assert.equal(s.info, "Short for Mood.Calm");
  assert.deepEqual(optionSuggestions(null, "main.vr", 1, ["mood"]), []);
});

test("the editor offers them first after mood: , and not after a plain value or an int", async () => {
  const ctx = (t) => new CompletionContext(EditorState.create({ doc: t }), t.length, false);
  const asked = [];
  setVeerSmart({ dot: async () => null, names: async () => [], options: async (c, chain, o) => { asked.push([chain.join("."), o.type, o.groups]); return optionSuggestions(INFO, "main.vr", lineOf("guard.wake();"), chain, null, o); } });
  try {
    const r = await veerComplete(ctx("mood: "));
    assert.deepEqual(r.options.slice(0, 4).map((o) => o.label), ["Calm", "Busy", "Awake.Wary", "Awake.Angry"]);
    assert.ok(r.options[0].boost > 0);
    const typed = await veerComplete(ctx("is mood == Bu"));
    assert.equal(typed.from, "is mood == ".length);
    assert.ok(typed.options.some((o) => o.label === "Busy"));
    await veerComplete(ctx("is mood in "));
    await veerComplete(ctx("Mood other: "));
    await veerComplete(ctx("    state: "));
    assert.deepEqual(asked, [["mood", null, false], ["mood", null, false], ["mood", null, true], ["other", "Mood", false], ["state", null, false]]);
    const plain = await veerComplete(ctx("int hp: "));
    assert.ok(!plain?.options?.some((o) => o.label === "Calm"));
    asked.length = 0;
    await veerComplete(ctx("hp +: "));
    assert.deepEqual(asked, [], "+: isn't a place for an option");
  } finally { setVeerSmart(null); }
});

test("a field given a new start straight in the module (0.28) is still a re-given field, as in has", () => {
  const card = { kind: "field", id: 1, inside: 0, name: "cost" };
  const info = { definitions: [{ id: 0, kind: "module", name: "LichKing", inside: null, file: "main.vr", line: 1, members: [{ name: "cost", definition: 1, startIn: "LichKing" }] }] };
  for (const before of ["module LichKing like Card {\n    ", "module LichKing like Card { -- {\n    group 'x{';\n    ", "--[[ { ]] module LichKing like Card {\n    has {\n        ", "export module LichKing like Pool(Card) {\n    "])
    assert.ok(regivenAt(info, "main.vr", 2, card, before), JSON.stringify(before));
  for (const before of ["module LichKing like Card {\n    method f() {\n        ", "Card c: new Card {\n    "])
    assert.equal(regivenAt(info, "main.vr", 2, card, before), null, JSON.stringify(before));
});

// ---------- with veer ----------
const VEER = process.env.VEER || "veer";
const veer = (cwd, args, input) => spawnSync(VEER, args, { cwd, input, encoding: "utf8" });
const version = veerVersion(veer(".", ["--version"]).stdout || "");
const has029 = version && compareVersions(version, "0.29.0") >= 0 ? false : "Veer 0.29 or newer isn't installed here";
const shape = (i) => i.definitions.map((x) => JSON.stringify([x.name, x.kind, x.type, x.file, x.line, x.column, x.exported, x.members]));
const DIR = fileURLToPath(new URL("./fixtures/veer-options/", import.meta.url));

test("with veer: the options fixture is what veer info writes for it today, runs as shown, and is laid out", { skip: has029 }, () => {
  const info = parseVeerInfo(veer(DIR, ["info", "main.vr"]).stdout);
  assert.deepEqual(shape(info), shape(INFO));
  assert.deepEqual(info.uses, INFO.uses);
  assert.equal(veer(DIR, ["run", "main.vr"]).stdout.replace(/\r\n/g, "\n"), "Brom is on watch\nawake, and Brom's 010 hp\nnot busy: \"false\"\nit's done\n1\n");
  assert.equal(veer(DIR, ["format", "--stdin"], SRC).stdout, SRC);
});

test("with veer: has { } and loose code in a module are mistakes, each showing how to write it", { skip: has029 }, () => {
  const mistakes = (text) => parseVeerInfo(veer(DIR, ["info", "--stdin", "main.vr"], text).stdout).mistakes.filter((m) => m.kind !== "hint");
  const has = mistakes("module Goblin {\n    has {\n        int hp: 10;\n    }\n}\nend\n");
  assert.equal(has.length, 1);
  assert.match(has[0].message, /Fields go straight in the module now/);
  assert.equal(has[0].line, 2);
  assert.match(mistakes("module Goblin {\n    print(\"made\");\n}\nend\n")[0].message, /init/);
  assert.match(mistakes("--[[ never closed\nend\n")[0].message, /\]\]/);
  assert.deepEqual(mistakes("print('it\\'s', \"it's\");\nend\n"), []);
});
