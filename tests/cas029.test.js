// Cas 0.27, 0.28 and 0.29 in Ledger: a state's options written without the state's name
// (`mood: Busy;`), fields written straight in the module (`has { }` is now a mistake), comments
// over several lines (`--[[ … ]]`) and text in single quotes. tests/fixtures/cas-info-options.json
// is what Cas 0.29 wrote for tests/fixtures/cas-options/main.cas (tools cut down to two). When
// Cas 0.29 can be found (CAS=path/to/cas npm test), the last tests run it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { EditorState, EditorSelection } from "@codemirror/state";
import { CompletionContext, closeBrackets } from "@codemirror/autocomplete";
import { StringStream, StreamLanguage, LanguageSupport, indentUnit } from "@codemirror/language";
import { parseCasInfo, nameAt, optionSuggestions, regivenAt, describe, renamePlaces } from "../src/casinfo.js";
import { casMode, casComplete, setCasSmart, casVersion, compareVersions, casBlank, casPatterns, casTestsIn, casPreviewHtml, CAS_PREVIEW_CODE, CAS_STRUCTURE } from "../src/cas.js";
import { whereAtEnd, inTextOrComment, braceTyped, braceEnter, braceBackspace, quoteTyped, casBraces } from "../src/casedit.js";
import { highlightCas } from "../scripts/guides.mjs";

const fixture = (p) => readFileSync(new URL(`./fixtures/${p}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const SRC = fixture("cas-options/main.cas");
const LINES = SRC.split("\n");
const INFO = parseCasInfo(fixture("cas-info-options.json"));
/** The line (from 1) of the first line holding `text` in the fixture. */
const lineOf = (text) => LINES.findIndex((l) => l.includes(text)) + 1;
/** Cas's column (from 1) of `word` on the first line holding `text`. */
const colOf = (text, word = text) => LINES[lineOf(text) - 1].indexOf(word) + 1;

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

test("0.29: a comment over several lines is a comment on every line, up to its first ]]", () => {
  const c = colours("--[[ The goblins' camp:\n     three \"tents\" and a { fire.\nint tents: 3; ]] int fires: 1;\nend");
  assert.deepEqual(c.slice(0, 3).map(([, s]) => s), ["casComment", "casComment", "casComment"], "every line up to ]]");
  assert.equal(of(c, "int"), "casType", "code after the ]] is code");
  assert.equal(of(c, "fires"), "casPlain");
  assert.equal(of(c, "end"), "casStruct");
  // The editor goes on from where the comment ended: no { left open by the comment.
  const st = casMode.startState();
  for (const line of "--[[ {\n{ {\n]]".split("\n")) { const s = new StringStream(line, 4, 4); while (!s.eol()) { casMode.token(s, st); s.start = s.pos; } }
  assert.equal(st.depth, 0);
  assert.equal(st.comment, false);
});

test("0.29: they don't nest, and only --[[ written together opens one", () => {
  const c = colours("--[[ a --[[ b ]] print(1);");
  assert.equal(of(c, "print"), "casPlain", "the first ]] ends it");
  assert.equal(of(c, "1"), "casValue");
  for (const line of ["---[[ a", "-- see [[", "--[==[ x", "-- [[ x"]) {
    const d = colours(line + "\nint x: 1;");
    assert.equal(of(d, "int"), "casType", `${line} is a comment to the end of its line`);
  }
  const t = colours('print("--[[ text");\nint x: 1;');
  assert.equal(of(t, '"--[[ text"'), "casValue", "--[[ inside text is text");
  assert.equal(of(t, "int"), "casType");
  // One left open runs to the end of the file, as Cas reads it (and says so).
  const open = colours("--[[ open\nint x: 1;\nend");
  assert.ok(open.every(([, s]) => s === "casComment"));
});

test("0.29: text in single quotes is text, with the other quote a plain letter", () => {
  const c = colours("print('She said \"hi\"', \"it's\", 'it\\'s');\nint x: 1;");
  assert.equal(of(c, "'She said \"hi\"'"), "casValue");
  assert.equal(of(c, '"it\'s"'), "casValue");
  assert.equal(of(c, "'it\\'s'"), "casValue");
  assert.equal(of(c, ")"), "casPunct", "the text ended where it should");
  assert.equal(of(c, "int"), "casType");
  // Values in braces, and back into the right text after them.
  const h = colours("print('{name} has {hp + 1} hp, \"ok\"'); int y: 2;");
  assert.equal(of(h, "name"), "casPlain");
  assert.equal(of(h, "+"), "casPunct");
  assert.equal(of(h, " has "), undefined);
  assert.ok(h.some(([t, s]) => t === "hp, \"ok\"'" && s === "casValue"), JSON.stringify(h));
  assert.equal(of(h, "int"), "casType");
  // A " inside single-quoted braces starts a text of its own.
  const n = colours("print('{\"a\" + name}'); int z: 3;");
  assert.equal(of(n, '"a"'), "casValue");
  assert.equal(of(n, "int"), "casType");
});

test("0.29: number patterns, imports and group headings in single quotes", () => {
  const c = colours("print('{gold:000} {price:0.00}');\nimport Frame from 'cas-kit';\nmodule Hero {\n    group 'Looks';\n}");
  assert.deepEqual(c.filter(([, s]) => s === "casPattern").map(([t]) => t), ["000", "0.00"]);
  assert.equal(of(c, "from"), "casStruct", "from before a library's name in single quotes");
  assert.equal(of(c, "group"), "casStruct");
  assert.deepEqual(casPatterns("print('{g:00}', \"{h:3}\"); --[[ \"{x:0}\" ]] print('{k:0.0}');").map((p) => p.text), ["00", "3", "0.0"],
    "a short comment's braces aren't patterns, and code after its ]] is read on");
});

test("0.28: has is a plain name; a module's fields are coloured straight in it", () => {
  assert.ok(!CAS_STRUCTURE.split(/\s+/).includes("has"));
  const c = colours("module Goblin {\n    int hp: 10;\n    private int rage: 0;\n    has { int old: 1; }\n}\nloot.has(key: g);\nend");
  assert.equal(of(c, "int"), "casType");
  assert.equal(of(c, "private"), "casStruct");
  assert.equal(of(c, "has"), "casPlain", "has { }, a mistake since Cas 0.28 (Cas says how to write it)");
  assert.equal(of(c, "has", 1), "casPlain");
  // Settings › Cas › Colours shows code without has.
  assert.ok(!/\bhas\b/.test(CAS_PREVIEW_CODE));
  assert.match(casPreviewHtml(CAS_PREVIEW_CODE), /int<\/span> hp/);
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
  assert.equal(of(c, "Calm", 1), "casState", "Mood mood: Calm;");
  assert.equal(of(c, "Awake", 1), "casState", "Awake in Awake.Wary");
  assert.equal(of(c, "Wary", 1), "casState");
  assert.equal(of(c, "Busy", 1), "casState", "== Busy");
  assert.equal(of(c, "Busy", 2), "casState", "setMood(Busy)");
  assert.equal(of(c, "Calm", 2), "casState", "in an array of Mood");
  assert.equal(of(c, "Mood", 1), "casClass", "the state's name as a type stays as before");
  assert.equal(of(c, "Goblin"), "casClass", "a module isn't an option");
  // Before the state is written, a name with a capital is a module's colour, as always.
  assert.equal(of(colours("print(Busy);\nstate Mood = [Busy];"), "Busy"), "casClass");
});

test("fuzz: lines of comments, quotes and braces colour without throwing, keeping every character", () => {
  const pieces = ["--[[", "]]", "--", "---[[", "'", "\"", "\\'", "\\\"", "{", "}", "x", ":", "000", "Calm", "has", "int", "it's", "(", ")", ";", "\n", " ", "state Mood = [Calm];", "print("];
  let seed = 29;
  const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  for (let i = 0; i < 2000; i++) {
    const text = Array.from({ length: 1 + rnd(18) }, () => pieces[rnd(pieces.length)]).join("");
    const c = colours(text);
    assert.equal(c.map(([t]) => t).join("").replace(/\s+/g, ""), text.replace(/\s+/g, ""), JSON.stringify(text));
    assert.equal(casBlank(text).length, text.length);
    assert.equal(casBlank(text, { texts: true }).length, text.length);
    assert.equal(casBlank(text).split("\n").length, text.split("\n").length, "new lines stay");
    whereAtEnd(text);
    casPatterns(text.split("\n")[0]);
  }
  // The guide's colouring is the same colouring, and loses nothing.
  const src = "--[[ a\nb ]] print('x \"y\"');\nend";
  assert.equal(highlightCas(src).replace(/<[^>]+>/g, "").replace(/&quot;/g, '"'), src);
  assert.match(highlightCas(src), /<span class="cas-comment">b \]\]<\/span>/);
});

// ---------- reading code ----------
test("casBlank: comments (and with texts, what's in texts) blanked, every place kept", () => {
  const code = "int a: 1; -- note {\n--[[ {\n} ]] print('{x}', \"it's\");\n";
  const b = casBlank(code);
  const note = " ".repeat("-- note {".length), open = " ".repeat("--[[ {".length), shut = " ".repeat("} ]]".length);
  assert.equal(b, `int a: 1; ${note}\n${open}\n${shut} print('{x}', "it's");\n`);
  assert.equal(casBlank(code, { texts: true }), `int a: 1; ${note}\n${open}\n${shut} print('   ', "    ");\n`);
  assert.equal(casBlank("'a\\'b' x"), "'a\\'b' x");
  assert.equal(casBlank("'a\\'b' x", { texts: true }), "'    ' x");
});

test("the Tests panel finds tests named in single quotes, and none inside a comment", () => {
  assert.deepEqual(casTestsIn("test 'it\\'s fine' {\n}\n--[[\ntest \"not one\" { }\n]]\ntest \"one\" { }\n  test 'two' { }"),
    [{ name: "it's fine", line: 0 }, { name: "one", line: 5 }, { name: "two", line: 6 }]);
});

// ---------- typing braces and quotes ----------
function inCas(src) {
  const pos = src.indexOf("|");
  return EditorState.create({ doc: src.replace("|", ""), selection: EditorSelection.cursor(pos), extensions: [new LanguageSupport(StreamLanguage.define(casMode)), closeBrackets(), indentUnit.of("    "), casBraces()] });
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
  assert.equal(braceTyped(inCas("--[[ notes\n    then|\n]]")), null, "a { typed in a comment is typed as usual");
  assert.equal(braceEnter(inCas("--[[ notes\nx {|}\n]]")), null);
  assert.equal(braceBackspace(inCas("--[[\nx { |}\n]]")), null);
  assert.equal(shown(braceTyped(inCas("--[[ notes ]]\nthen|")).state), "--[[ notes ]]\nthen { |}", "after the comment, as usual");
  assert.equal(braceTyped(inCas("print('a|')")), null, "inside text in single quotes");
});

test("quotes: paired in code, alone in a comment or inside the other quote's text", () => {
  assert.equal(quoteTyped(inCas("x: |"), "'"), null, "in code, auto-close pairs it");
  assert.equal(shown(quoteTyped(inCas("-- the hero|"), "'").state), "-- the hero'|");
  assert.equal(shown(quoteTyped(inCas("-- say |"), "'").state), "-- say '|", "in a comment, never a pair");
  assert.equal(shown(quoteTyped(inCas("--[[\nsay |\n]]"), '"').state), "--[[\nsay \"|\n]]");
  assert.equal(shown(quoteTyped(inCas('print("it|")'), "'").state), "print(\"it'|\")", "an apostrophe in double-quoted text");
  assert.equal(shown(quoteTyped(inCas("print('say |')"), '"').state), "print('say \"|')");
  assert.equal(quoteTyped(inCas("print('it|')"), "'"), null, "the same quote: auto-close steps over or pairs, as usual");
  assert.equal(quoteTyped(inCas("x: |"), "'") ?? "auto", "auto");
  // Cas's auto-close knows ' as a pair.
  assert.ok(casMode.languageData.closeBrackets.brackets.includes("'"));
});

// ---------- cas info: options written short, fields straight in the module ----------
test("a short option points at the option: hover and F12 as for Mood.Calm", () => {
  const short = nameAt(INFO, "main.cas", lineOf("Mood mood: Calm"), colOf("Mood mood: Calm", "Calm"));
  assert.equal(short.def.kind, "option");
  assert.equal(describe(short.def), "Calm — option, Mood");
  const wary = nameAt(INFO, "main.cas", lineOf("mood: Awake.Wary"), colOf("mood: Awake.Wary", "Wary"));
  assert.equal(describe(wary.def), "Awake.Wary — option, Mood");
  const places = renamePlaces([INFO], wary.def).get("main.cas").map((p) => p.line);
  assert.ok(places.includes(lineOf("state: Awake.Wary")) && places.includes(lineOf("mood: Awake.Wary")), "renamed where it's written short too");
});

test("suggestions after mood: , ==, != and in: the state's options, written short", () => {
  const line = lineOf("guard.wake();");
  const labels = (chain, o) => optionSuggestions(INFO, "main.cas", line, chain, null, o).map((s) => s.label);
  assert.deepEqual(labels(["mood"]), ["Calm", "Busy", "Awake.Wary", "Awake.Angry"], "a group isn't a value");
  assert.deepEqual(labels(["mood"], { groups: true }), ["Calm", "Busy", "Awake", "Awake.Wary", "Awake.Angry"], "after in, groups too");
  assert.deepEqual(labels(["guard", "state"]), ["Calm", "Busy", "Awake.Wary", "Awake.Angry"], "a module's own state");
  assert.deepEqual(labels(["guard", "hp"]), [], "not a state");
  assert.deepEqual(labels(["nobody"]), []);
  assert.deepEqual(labels(["x"], { type: "Mood" }), ["Calm", "Busy", "Awake.Wary", "Awake.Angry"], "Mood m: , before m is known");
  // Inside Guard's own code, `state: `.
  assert.deepEqual(optionSuggestions(INFO, "main.cas", lineOf("state: Awake.Wary"), ["state"], null).map((s) => s.label), ["Calm", "Busy", "Awake.Wary", "Awake.Angry"]);
  const s = optionSuggestions(INFO, "main.cas", line, ["mood"], null)[0];
  assert.equal(s.info, "Short for Mood.Calm");
  assert.deepEqual(optionSuggestions(null, "main.cas", 1, ["mood"]), []);
});

test("the editor offers them first after mood: , and not after a plain value or an int", async () => {
  const ctx = (t) => new CompletionContext(EditorState.create({ doc: t }), t.length, false);
  const asked = [];
  setCasSmart({ dot: async () => null, names: async () => [], options: async (c, chain, o) => { asked.push([chain.join("."), o.type, o.groups]); return optionSuggestions(INFO, "main.cas", lineOf("guard.wake();"), chain, null, o); } });
  try {
    const r = await casComplete(ctx("mood: "));
    assert.deepEqual(r.options.slice(0, 4).map((o) => o.label), ["Calm", "Busy", "Awake.Wary", "Awake.Angry"]);
    assert.ok(r.options[0].boost > 0);
    const typed = await casComplete(ctx("is mood == Bu"));
    assert.equal(typed.from, "is mood == ".length);
    assert.ok(typed.options.some((o) => o.label === "Busy"));
    await casComplete(ctx("is mood in "));
    await casComplete(ctx("Mood other: "));
    await casComplete(ctx("    state: "));
    assert.deepEqual(asked, [["mood", null, false], ["mood", null, false], ["mood", null, true], ["other", "Mood", false], ["state", null, false]]);
    const plain = await casComplete(ctx("int hp: "));
    assert.ok(!plain?.options?.some((o) => o.label === "Calm"));
    asked.length = 0;
    await casComplete(ctx("hp +: "));
    assert.deepEqual(asked, [], "+: isn't a place for an option");
  } finally { setCasSmart(null); }
});

test("a field given a new start straight in the module (0.28) is still a re-given field, as in has", () => {
  const card = { kind: "field", id: 1, inside: 0, name: "cost" };
  const info = { definitions: [{ id: 0, kind: "module", name: "LichKing", inside: null, file: "main.cas", line: 1, members: [{ name: "cost", definition: 1, startIn: "LichKing" }] }] };
  for (const before of ["module LichKing like Card {\n    ", "module LichKing like Card { -- {\n    group 'x{';\n    ", "--[[ { ]] module LichKing like Card {\n    has {\n        ", "export module LichKing like Pool(Card) {\n    "])
    assert.ok(regivenAt(info, "main.cas", 2, card, before), JSON.stringify(before));
  for (const before of ["module LichKing like Card {\n    method f() {\n        ", "Card c: new Card {\n    "])
    assert.equal(regivenAt(info, "main.cas", 2, card, before), null, JSON.stringify(before));
});

// ---------- with cas ----------
const CAS = process.env.CAS || "cas";
const cas = (cwd, args, input) => spawnSync(CAS, args, { cwd, input, encoding: "utf8" });
const version = casVersion(cas(".", ["--version"]).stdout || "");
const has029 = version && compareVersions(version, "0.29.0") >= 0 ? false : "Cas 0.29 or newer isn't installed here";
const shape = (i) => i.definitions.map((x) => JSON.stringify([x.name, x.kind, x.type, x.file, x.line, x.column, x.exported, x.members]));
const DIR = fileURLToPath(new URL("./fixtures/cas-options/", import.meta.url));

test("with cas: the options fixture is what cas info writes for it today, runs as shown, and is laid out", { skip: has029 }, () => {
  const info = parseCasInfo(cas(DIR, ["info", "main.cas"]).stdout);
  assert.deepEqual(shape(info), shape(INFO));
  assert.deepEqual(info.uses, INFO.uses);
  assert.equal(cas(DIR, ["run", "main.cas"]).stdout.replace(/\r\n/g, "\n"), "Brom is on watch\nawake, and Brom's 010 hp\nnot busy: \"false\"\nit's done\n1\n");
  assert.equal(cas(DIR, ["format", "--stdin"], SRC).stdout, SRC);
});

test("with cas: has { } and loose code in a module are mistakes, each showing how to write it", { skip: has029 }, () => {
  const mistakes = (text) => parseCasInfo(cas(DIR, ["info", "--stdin", "main.cas"], text).stdout).mistakes.filter((m) => m.kind !== "hint");
  const has = mistakes("module Goblin {\n    has {\n        int hp: 10;\n    }\n}\nend\n");
  assert.equal(has.length, 1);
  assert.match(has[0].message, /Fields go straight in the module now/);
  assert.equal(has[0].line, 2);
  assert.match(mistakes("module Goblin {\n    print(\"made\");\n}\nend\n")[0].message, /init/);
  assert.match(mistakes("--[[ never closed\nend\n")[0].message, /\]\]/);
  assert.deepEqual(mistakes("print('it\\'s', \"it's\");\nend\n"), []);
});
