// Checks the pure parts of the editing features: colours in code (src/colour.js), Emmet's
// "where can an abbreviation go" rules (src/emmet.js), CSV parsing (src/csv.js), merge conflicts
// and blame parsing (src/gitmore.js). Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { EditorState, EditorSelection, Text } from "@codemirror/state";
import { html } from "@codemirror/lang-html";
import { css } from "@codemirror/lang-css";
import { javascript } from "@codemirror/lang-javascript";
import { ensureSyntaxTree } from "@codemirror/language";
import { coloursIn, parseColour, formatColour } from "../src/colour.js";
import { findAbbreviation, expandAbbreviation } from "../src/emmet.js";
import { parseCsv } from "../src/csv.js";
import { findConflicts, resolution, parseBlame, ago } from "../src/gitmore.js";

test("colours are found and written back the way they were written", () => {
  const found = coloursIn("a{color:#abc; b:#AABBCC; c:rgb(10 20 30 / 50%); d:hsl(210, 50%, 40%)}", "css").map((m) => m.text);
  assert.deepEqual(found, ["#abc", "#AABBCC", "rgb(10 20 30 / 50%)", "hsl(210, 50%, 40%)"]);
  const red = { r: 255, g: 0, b: 0, a: 1 };
  assert.equal(formatColour(red, parseColour("#abc").fmt), "#f00");
  assert.equal(formatColour(red, parseColour("#AABBCC").fmt), "#FF0000");
  assert.equal(formatColour({ ...red, a: 0.5 }, parseColour("rgb(1, 2, 3)").fmt), "rgba(255, 0, 0, 0.5)");
  assert.equal(formatColour(red, parseColour("Color(0.2, 0.4, 0.6)").fmt), "Color(1, 0, 0)");
  // Only alpha moved: hsl() keeps its numbers.
  const h = parseColour("hsl(120, 50%, 50%)");
  assert.equal(formatColour({ r: h.r, g: h.g, b: h.b, a: 0.5 }, h.fmt), "hsla(120, 50%, 50%, 0.5)");
});

test("things that aren't colours get no swatch", () => {
  assert.deepEqual(coloursIn("&#160; #define x color(0.1, 0.2, 0.3)", "javascript"), []);
  assert.deepEqual(coloursIn('<a href="#cafe">x</a><rect fill="url(#abc)"/>', "html"), []);
  assert.deepEqual(coloursIn("Color(0.1, 0.2, 0.3)", "javascript"), []); // Godot's Color only in Godot files
  assert.deepEqual(coloursIn("fixes #123", "markdown"), []);
  assert.equal(coloursIn("Color(0.1, 0.2, 0.3)", "gdscript").length, 1);
});

const LANG = { html: html(), css: css(), jsx: javascript({ jsx: true }), scss: [] };
function emmet(lang, src) {
  const pos = src.indexOf("|"), doc = src.replace("|", "");
  const st = EditorState.create({ doc, selection: EditorSelection.cursor(pos), extensions: [LANG[lang]] });
  ensureSyntaxTree(st, doc.length, 5000);
  const f = findAbbreviation(st, lang);
  return f && expandAbbreviation(f);
}

test("Emmet expands where abbreviations make sense", () => {
  assert.match(emmet("html", "<body>\n  ul>li*2|\n</body>"), /^<ul>\n\t<li>\$\{1\}<\/li>/);
  assert.equal(emmet("css", ".a {\n  df|\n}"), "display: flex;");
  assert.equal(emmet("scss", ".a {\n  p10-20|\n}"), "padding: 10px 20px;");
  assert.match(emmet("jsx", "const A = () => (\n  div.card>p|\n);"), /^<div className="card">/);
  assert.match(emmet("jsx", "return (\n  Card|\n);"), /^<Card>/);
});

test("Emmet leaves ordinary text and code alone", () => {
  for (const [lang, src] of [
    ["html", "<body>\n  hello|\n</body>"], ["html", "<div cl|></div>"], ["html", "<!-- ul>li| -->"], ["html", "<script>\n  a.b|\n</script>"],
    ["css", "body|"], ["css", ".a {\n  color: red;|\n}"], ["scss", "p10|"],
    ["jsx", "console.log(user.na|"], ["jsx", "items.map((it) => it.name|"], ["jsx", "if (a > b.c|"], ["jsx", "call(x.y|"], ["jsx", "const s = 'div.x|';"],
  ]) assert.equal(emmet(lang, src), null, src);
});

test("CSV: quotes, separators inside quotes, line breaks inside quotes", () => {
  const rows = parseCsv('a;b\n"x; y";"he said ""hi"""\n"two\nlines";3\n', ";");
  assert.deepEqual(rows.map((r) => r.cells), [["a", "b"], ["x; y", 'he said "hi"'], ["two\nlines", "3"]]);
  assert.deepEqual(rows.map((r) => r.line), [0, 1, 2]);
  assert.deepEqual(parseCsv("a,b\r\n1,2", ",").map((r) => r.cells), [["a", "b"], ["1", "2"]]);
});

test("merge conflicts: found, and each side kept", () => {
  const doc = Text.of("top\n<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> feature\nend".split("\n"));
  const [c] = findConflicts(doc);
  assert.deepEqual([c.start, c.mid, c.end, c.theirs], [2, 4, 6, "feature"]);
  assert.equal(resolution(doc, c, "ours"), "ours\n");
  assert.equal(resolution(doc, c, "theirs"), "theirs\n");
  assert.equal(resolution(doc, c, "both"), "ours\ntheirs\n");
  assert.deepEqual(findConflicts(Text.of(["no", "conflicts"])), []);
});

test("blame: porcelain output to a commit per line", () => {
  const sha = "a".repeat(40);
  const out = `${sha} 1 1 2\nauthor Yuna\nauthor-mail <y@x>\nauthor-time 1700000000\nsummary First\n\tline one\n${sha} 2 2\n\tline two\n`;
  const lines = parseBlame(out);
  assert.equal(lines[1].author, "Yuna");
  assert.equal(lines[2], lines[1]);
  assert.equal(lines[1].summary, "First");
  assert.equal(ago(Date.now() - 3 * 86400e3), "3 days ago");
});

test("blame follows edits made after it was asked", async () => {
  const { blameFor } = await import("../src/gitmore.js");
  const { EditorState } = await import("@codemirror/state");
  const a = { sha: "a".repeat(40) }, b = { sha: "b".repeat(40) }, c = { sha: "c".repeat(40) };
  let st = EditorState.create({ doc: "one\ntwo\nthree" });
  const data = { lines: [null, a, b, c], doc: st.doc, changes: null };
  assert.equal(blameFor(data, st.doc, 2), b);
  // A new line typed above "two": "two" is line 3 now and still b's; the new line is yours.
  const tr = st.update({ changes: { from: 4, insert: "new\n" } });
  const d2 = { ...data, changes: tr.changes };
  assert.equal(blameFor(d2, tr.state.doc, 3), b);
  assert.equal(blameFor(d2, tr.state.doc, 4), c);
  assert.match(blameFor(d2, tr.state.doc, 2).sha, /^0+$/);
});

test("blame: typing inside a line, or joining lines, marks them changed", async () => {
  const { blameFor } = await import("../src/gitmore.js");
  const { EditorState } = await import("@codemirror/state");
  const a = { sha: "a".repeat(40) }, b = { sha: "b".repeat(40) }, c = { sha: "c".repeat(40) };
  const st = EditorState.create({ doc: "one\ntwo\nthree" });
  const data = { lines: [null, a, b, c], doc: st.doc, changes: null };
  let tr = st.update({ changes: { from: 5, insert: "X" } }); // tXwo
  assert.match(blameFor({ ...data, changes: tr.changes }, tr.state.doc, 2).sha, /^0+$/);
  assert.equal(blameFor({ ...data, changes: tr.changes }, tr.state.doc, 3), c);
  tr = st.update({ changes: { from: 7, to: 8 } }); // "twothree"
  assert.match(blameFor({ ...data, changes: tr.changes }, tr.state.doc, 2).sha, /^0+$/);
  tr = st.update({ changes: { from: 0, to: 4 } }); // first line deleted: "two" is line 1 and still b's
  assert.equal(blameFor({ ...data, changes: tr.changes }, tr.state.doc, 1), b);
});

// ---------- New project › barebones (src/scaffold.js) ----------
import { bareVite, createSteps } from "../src/scaffold.js";

test("barebones Vite: the starter files go, one heading stays, in each language", () => {
  const r = bareVite("react", true);
  assert.ok(r.remove.includes("src/assets/") && r.remove.includes("src/App.css") && r.remove.includes("public/favicon.svg"));
  assert.match(r.write["src/App.tsx"], /return <h1>Hello, world<\/h1>/);
  assert.equal(r.write["src/index.css"], "");
  assert.ok(bareVite("react", false).write["src/App.jsx"]);
  assert.match(bareVite("vue", false).write["src/App.vue"], /^<script setup>/);
  assert.match(bareVite("svelte", true).write["src/App.svelte"], /^<script lang="ts">/);
  assert.match(bareVite("vanilla", true).write["src/main.ts"], /<HTMLDivElement>\('#app'\)!/);
  assert.doesNotMatch(bareVite("vanilla", false).write["src/main.js"], /HTMLDivElement|!\./);
  assert.match(bareVite("lit", false).write["src/my-element.js"], /customElements\.define/);
  assert.equal(bareVite("nonesuch", true), null);
});

test("barebones Vite: index.html loses the Vite icon and Lit's demo heading", () => {
  const html = '<head>\n    <link rel="icon" type="image/svg+xml" href="/favicon.svg" />\n    <title>x</title>\n  </head>\n  <body>\n    <my-element>\n      <h1>Get started</h1>\n    </my-element>\n';
  const out = bareVite("lit", true).html(html);
  assert.doesNotMatch(out, /favicon/);
  assert.match(out, /<my-element>\n      <h1>Hello, world<\/h1>\n    <\/my-element>/);
});

test("barebones Next.js asks create-next-app for an empty project", () => {
  const args = (bare) => createSteps({ kind: "next", ts: true, tailwind: false, name: "a", dir: "/x", bare })[0].args;
  assert.ok(args(true).includes("--empty") && args(true).includes("--no-agents-md"));
  assert.ok(!args(false).includes("--empty"));
});

test("Go Live runs the dev server for Vite and friends, and serves plain sites itself", async () => {
  const { needsDevServer } = await import("../src/scaffold.js");
  assert.ok(needsDevServer({ devDependencies: { vite: "^7", typescript: "~5" } }));
  assert.ok(needsDevServer({ dependencies: { next: "16" } }));
  assert.ok(!needsDevServer({ dependencies: { express: "5" } }));
  assert.ok(!needsDevServer(null));
});

test("Qwik projects install Vite 7, which Qwik supports (the template asks for 8)", () => {
  const steps = createSteps({ kind: "vite", template: "qwik", ts: true, tailwind: false, name: "q", dir: "/x" });
  assert.deepEqual(steps[1].args, ["install", "--save-dev", "vite@^7"]);
  const tw = createSteps({ kind: "vite", template: "qwik", ts: true, tailwind: true, name: "q", dir: "/x" });
  assert.deepEqual(tw[1].args, ["install", "--save-dev", "vite@^7", "tailwindcss", "@tailwindcss/vite"]);
  assert.deepEqual(createSteps({ kind: "vite", template: "react", ts: true, tailwind: false, name: "r", dir: "/x" })[1].args, ["install"]);
});

test("snippet fields that hold numbers keep them, in the order they appear", async () => {
  const { literalNumbers } = await import("../src/langs.js");
  assert.equal(literalNumbers("loop (int ${i} = ${0}; ${i} < ${10}; ${i} += 1) {\n\t${}\n}"), "loop (int ${1:i} = ${2:0}; ${1:i} < ${3:10}; ${1:i} += 1) {\n\t${4:}\n}");
  assert.equal(literalNumbers("Random[${1}, ${6}]"), "Random[${1:1}, ${2:6}]");
  assert.equal(literalNumbers("void vertex() {\n\t${}\n}"), "void vertex() {\n\t${}\n}"); // untouched
});

test("Start a repository: a .gitignore for what the folder holds", async () => {
  const { gitignoreFor } = await import("../src/scaffold.js");
  const cs = gitignoreFor(["Bank.sln", "Bank.Core/Bank.Core.csproj", "Bank.Core/Account.cs"]);
  assert.match(cs, /^bin\/$/m);
  assert.match(cs, /^obj\/$/m);
  assert.doesNotMatch(cs, /target\//);
  const mixed = gitignoreFor(["app/Cargo.toml", "web/package.json"]);
  assert.match(mixed, /^target\/$/m);
  assert.match(mixed, /^node_modules\/$/m);
  assert.equal(gitignoreFor(["notes.md", "a.txt"]), "");
});

// ---------- braces while typing in Veer files (src/veeredit.js) ----------
import { StreamLanguage, LanguageSupport, indentUnit } from "@codemirror/language";
import { closeBrackets, insertBracket } from "@codemirror/autocomplete";
import { history, undo, insertNewlineAndIndent } from "@codemirror/commands";
import { spawnSync } from "node:child_process";
import { veerMode, veerVersion, compareVersions } from "../src/veer.js";
import { braceTyped, braceEnter, braceBackspace, spaceBeforeBrace, inTextOrComment, veerBraces } from "../src/veeredit.js";

/** A Veer editor state from text with | for the cursor, with auto-close and undo as in Ledger. */
function vr(src, unit = "    ") {
  const pos = src.indexOf("|");
  return EditorState.create({ doc: src.replace("|", ""), selection: EditorSelection.cursor(pos), extensions: [new LanguageSupport(StreamLanguage.define(veerMode)), closeBrackets(), history(), indentUnit.of(unit), veerBraces()] });
}
const shown = (st) => { const d = st.doc.toString(), p = st.selection.main.head; return d.slice(0, p) + "|" + d.slice(p); };
const undone = (st) => { let out = st; undo({ state: st, dispatch: (tr) => (out = tr.state) }); return out; };

test("veer braces: { after a character gets a space before it, and its } comes with a space between", () => {
  assert.equal(shown(braceTyped(vr("is hp <= 0? then|")).state), "is hp <= 0? then { |}");
  assert.equal(shown(braceTyped(vr("method HealthCheck()|")).state), "method HealthCheck() { |}");
  assert.equal(shown(braceTyped(vr('test "adds up"|')).state), 'test "adds up" { |}');
  // A space already there: only the braces, laid out the same.
  assert.equal(shown(braceTyped(vr("then |")).state), "then { |}");
  assert.equal(shown(braceTyped(vr("make(|)")).state), "make({ |})", "after an opening bracket: no space before");
  // Before a word auto-close doesn't add the }, so only the space and the { go in.
  assert.equal(shown(braceTyped(vr("then|x")).state), "then {|x");
  assert.equal(braceTyped(vr("then |x")), null, "nothing to add: typed as usual");
});

test("veer braces: an empty block typed is { }, as veer format writes it, and } steps over its }", () => {
  const typed = braceTyped(vr("method HealthCheck()|")).state;
  const closed = insertBracket(typed, "}");
  assert.ok(closed, "auto-close still knows the } is its own");
  assert.equal(shown(closed.state), "method HealthCheck() { }|");
  // Backspace in an empty { } takes it all out, as Backspace in {} does.
  assert.equal(shown(braceBackspace(typed).state), "method HealthCheck() |");
  assert.equal(braceBackspace(vr("{ x|}")), null);
  assert.equal(braceBackspace(vr('print("{ |}")')), null, "in text");
});

test("veer braces: no space or braces of their own inside text and comments, or with several cursors", () => {
  assert.equal(braceTyped(vr('print("hp: |')), null, "a { value } in text");
  assert.equal(braceTyped(vr('print("a {x} b|')), null, "still text after a value");
  assert.equal(braceTyped(vr("-- then|")), null, "a comment");
  assert.ok(braceTyped(vr('print("x");|')), "after text that has ended");
  assert.equal(braceTyped(EditorState.create({ doc: "ab", selection: EditorSelection.create([EditorSelection.cursor(1), EditorSelection.cursor(2)]), extensions: [EditorState.allowMultipleSelections.of(true), closeBrackets()] })), null, "several cursors: typed as usual");
  assert.ok(spaceBeforeBrace("then") && !spaceBeforeBrace("then ") && !spaceBeforeBrace("a.") && !spaceBeforeBrace(""));
  assert.ok(inTextOrComment('x "a\\"b') && !inTextOrComment('x "a\\"b" ') && inTextOrComment("x -- y") && !inTextOrComment('"--" x'));
});

test("veer braces: Enter between { and } opens a clean block, with the } on its own line", () => {
  assert.equal(shown(braceEnter(vr("something {|}")).state), "something {\n    |\n}");
  assert.equal(shown(braceEnter(vr("something { | }")).state), "something {\n    |\n}", "the spaces between go");
  assert.equal(shown(braceEnter(vr("    method f() {|}")).state), "    method f() {\n        |\n    }", "at the line's own indentation");
  assert.equal(shown(braceEnter(vr("after 2 {|});")).state), "after 2 {\n    |\n});", "what followed the } stays after it");
  assert.equal(shown(braceEnter(vr("\tthen {|}", "\t")).state), "\tthen {\n\t\t|\n\t}", "tabs, when the file uses them");
  assert.equal(shown(braceEnter(vr("x {|}", "  ")).state), "x {\n  |\n}", "two spaces, when the file uses them");
});

test("veer braces: Enter anywhere else is Enter as usual", () => {
  assert.equal(braceEnter(vr("something {|")), null);
  assert.equal(braceEnter(vr("something {x|}")), null);
  assert.equal(braceEnter(vr("|{}")), null);
  assert.equal(braceEnter(vr('print("{|}")')), null, "a { } in text");
  assert.equal(braceEnter(vr("-- a {|}")), null, "a comment");
});

test("veer braces: typing { and pressing Enter are each undone in one step", () => {
  const typed = braceTyped(vr("then|")).state;
  assert.equal(shown(undone(typed)), "then|", "the space, the { and the } come out together");
  const opened = braceEnter(typed).state;
  assert.equal(shown(opened), "then {\n    |\n}");
  assert.equal(shown(undone(opened)), "then { |}", "one Ctrl Z takes the block's lines back out");
  assert.equal(shown(undone(braceBackspace(vr("then { |}")).state)), "then { |}", "and Backspace's { } comes back in one step");
});

/**
 * Types `keys` into an empty Veer editor as a person would: brackets and quotes through auto-close
 * (a typed } or ) or " steps over the one auto-close put there), { and Enter through veeredit.js
 * when it has something to do, else Enter as usual (a new line, indented), and ↓ to move to the end
 * of the next line (out of a block whose } is already there).
 */
function typeVeer(keys) {
  let st = vr("|");
  const run = (cmd) => { let out = null; cmd({ state: st, dispatch: (tr) => (out = tr.state) }); return out; };
  for (const k of keys) {
    let tr = null;
    if (k === "{") tr = braceTyped(st) ?? insertBracket(st, k);
    else if ("()[]}\"".includes(k)) tr = insertBracket(st, k);
    if (tr) { st = tr.state; continue; }
    if (k === "\n") { st = braceEnter(st)?.state ?? run(insertNewlineAndIndent); continue; }
    if (k === "↓") { const line = st.doc.line(st.doc.lineAt(st.selection.main.head).number + 1); st = st.update({ selection: EditorSelection.cursor(line.to) }).state; continue; }
    const at = st.selection.main.head;
    st = st.update({ changes: { from: at, insert: k }, selection: EditorSelection.cursor(at + 1) }).state;
  }
  return st.doc.toString();
}

// What typing gives is what `veer format` (0.21.1 and newer) lays out, so format on save changes nothing.
// Checked against that layout written out, and against veer format itself where veer can be found
// (VEER=path/to/veer npm test, or veer on PATH).
const TYPED_VEER = [
  'module Dog{\nmethod bark(){}\nmethod sit(){\nprint("sit");↓↓\nint hp: 0;\nis hp <= 0? then{\nprint("x");↓ or{\nprint("y");↓\ncheck hp{\nwhen 0 => print("out");\nwhen 1, 2 => {\nprint("low");↓\nor => {}↓\nstring w: check{\nwhen hp <= 0 => "dead";\nor => "alive";↓;\nTimer t: every 0.5{\nprint("tick");↓;\nend',
];
const TYPED_VEER_LAID_OUT = [
  'module Dog {\n    method bark() { }\n    method sit() {\n        print("sit");\n    }\n}\nint hp: 0;\nis hp <= 0? then {\n    print("x");\n} or {\n    print("y");\n}\ncheck hp {\n    when 0 => print("out");\n    when 1, 2 => {\n        print("low");\n    }\n    or => { }\n}\nstring w: check {\n    when hp <= 0 => "dead";\n    or => "alive";\n};\nTimer t: every 0.5 {\n    print("tick");\n};\nend',
];

const veerFormat = (text) => {
  const r = spawnSync(process.env.VEER || "veer", ["format", "--stdin"], { input: text, encoding: "utf8" });
  return r.status === 0 ? r.stdout.replace(/\r\n/g, "\n").replace(/\n$/, "") : null;
};
const veerFormats = veerVersion(spawnSync(process.env.VEER || "veer", ["--version"], { encoding: "utf8" }).stdout || "");

test("veer braces: a program typed with them comes out as veer format lays it out", () => {
  TYPED_VEER.forEach((keys, i) => assert.equal(typeVeer(keys), TYPED_VEER_LAID_OUT[i]));
});

test("veer braces: veer format leaves what was typed as it is", { skip: veerFormats && compareVersions(veerFormats, "0.21.1") >= 0 ? false : "needs veer 0.21.1 or newer (set VEER to its path to run this)" }, () => {
  for (const keys of TYPED_VEER) {
    const typed = typeVeer(keys);
    assert.equal(veerFormat(typed), typed);
  }
});
