// How Ledger wires Veer's smart editing into the editor (src/veernav.js): F12, Shift F12, F2,
// Ctrl K and hover, suggestions, and Format, driven through a stand-in for the rest of Ledger.
// The first tests use a pretend veer (an older one, or none), so they run everywhere; the rest run
// the real one when it can be found (VEER=path/to/veer npm test), on tests/fixtures/veer-project.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, cpSync, rmSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { EditorState, ChangeSet, Text } from "@codemirror/state";
import { CompletionContext } from "@codemirror/autocomplete";
import { initVeerNav } from "../src/veernav.js";
import { veerComplete, setVeerSmart, veerVersion, compareVersions } from "../src/veer.js";
import { VEER_UPDATE } from "../src/veerinfo.js";

const slash = (p) => String(p).replace(/\\/g, "/");
const toOffset = (doc, pos) => doc.line(pos.line + 1).from + pos.character;

/** A stand-in for Ledger: open buffers, the commands' answers, and what Ledger was asked to do. */
function fakeLedger({ root, program = "veer", run, answers = {} }) {
  const said = { toasts: [], opened: [], problems: new Map(), locations: null, edits: null, veerMissing: 0, saved: [], typed: [], checked: [] };
  const S = { bufs: new Map(), root };
  const app = {
    S, said,
    norm: slash, join: (a, b) => slash(join(a, b)), base: (p) => slash(p).split("/").pop(), isUnder: (p, r) => slash(p).startsWith(slash(r) + "/"),
    esc: (s) => String(s), renderMd: (md) => md, pathToUri: (p) => "file://" + p,
    bufListeners: [], activeHooks: [], saveHooks: [], settingHooks: [], extraExt: [], settings: {},
    veerShowTyped: (path, root, list) => said.typed.push({ path, root, list }),
    veerCheck: (path) => said.checked.push(path),
    get view() { return { state: S.bufs.get(app.active).state }; },
    veerProgram: () => program,
    veerProjectOf: async () => ({ root, main: join(root, "main.vr").replace(/\\/g, "/") }),
    haveVeer: async () => { said.veerMissing++; return false; },
    toast: (m) => said.toasts.push(m),
    promptText: async () => answers.name,
    choose: async (head, opts) => { said.asked = head; return answers.choose ?? opts[0]; },
    openFile: async (path, at) => said.opened.push({ path, at }),
    showLocations: async (heading, locs) => { said.locations = { heading, locs }; },
    setProblems: (source, map) => said.problems.set(source, map),
    async save(p) {
      const b = S.bufs.get(p);
      writeFileSync(p, b.state.doc.toString());
      b.dirty = false;
      said.saved.push(p);
      for (const h of app.saveHooks) h(p, b);
      return true;
    },
    async applyWorkspaceEdit(we) {
      said.edits = we;
      for (const [uri, edits] of Object.entries(we.changes)) {
        const p = uri.replace("file://", ""), b = S.bufs.get(p);
        const doc = b ? b.state.doc : Text.of(readFileSync(p, "utf8").split("\n"));
        const cs = ChangeSet.of(edits.map((e) => ({ from: toOffset(doc, e.range.start), to: toOffset(doc, e.range.end), insert: e.newText })), doc.length);
        if (b) { b.state = b.state.update({ changes: cs }).state; b.dirty = true; b.undoSteps = (b.undoSteps || 0) + 1; }
        else writeFileSync(p, cs.apply(doc).toString());
      }
      return Object.keys(we.changes).length;
    },
    async invoke(cmd, a) {
      if (cmd === "tool_info") return program ? program : null;
      if (cmd === "read_file") return readFileSync(a.path, "utf8");
      if (cmd === "run_capture") return run(a);
      if (cmd === "list_dir") return readdirSync(a.path, { withFileTypes: true }).map((e) => ({ name: e.name, is_dir: e.isDirectory(), path: join(a.path, e.name) }));
      if (cmd === "file_stats") return a.paths.map((p) => (existsSync(p) ? 1 : null));
      throw new Error("not here: " + cmd);
    },
    open(path, text) {
      path = slash(path);
      S.bufs.set(path, { lang: "veer", virtual: false, dirty: false, state: EditorState.create({ doc: text ?? readFileSync(path, "utf8") }) });
      app.active = path;
      return path;
    },
    type(path, text) { const b = S.bufs.get(path); b.state = EditorState.create({ doc: text }); b.dirty = true; },
  };
  const formatters = [];
  app.nav = initVeerNav(app, formatters);
  app.formatter = (path) => formatters.map((f) => f(path, S.bufs.get(path))).find(Boolean);
  return app;
}
const posOf = (doc, line, col) => doc.line(line).from + col - 1;

// ---------- an older Veer, or none ----------
const oldVeer = (a) => (a.args[0] === "--version" ? { code: 0, out: "Veer 0.12.0\n", err: "" } : { code: 2, out: "", err: "Veer doesn't know that command.\n" });

test("an older Veer: F12, F2, Ctrl K and Format say to update it, and nothing changes", async () => {
  const ran = [];
  const app = fakeLedger({ root: "/p", run: (a) => { ran.push(a.args[0]); return oldVeer(a); }, answers: { name: "x" } });
  const path = app.open("/p/main.vr", "int hp: 3;\nprint(hp);\nend\n");
  await app.nav.definition(path, 13);
  await app.nav.rename(path, 13);
  assert.equal(await app.nav.info(path, 13), null, "it has said why");
  assert.equal(await app.formatter(path)("int  hp:3;\nend\n"), null, "the text is never replaced");
  assert.ok(app.said.toasts.length >= 4);
  assert.ok(app.said.toasts.every((t) => t === VEER_UPDATE), app.said.toasts.join("\n"));
  assert.ok(!ran.includes("info") && !ran.includes("format"), "an old Veer isn't asked for what it doesn't have");
  assert.equal(app.said.opened.length, 0);
});

test("an older Veer: hover and suggestions stay quiet, and Maths. still offers what's in it", async () => {
  const app = fakeLedger({ root: "/p", run: oldVeer });
  const path = app.open("/p/main.vr", "print(Maths.sq");
  const ctx = new CompletionContext(app.S.bufs.get(path).state, 14, false);
  const r = await veerComplete(ctx);
  assert.ok(r.options.some((o) => o.label === "sqrt"));
  assert.deepEqual(app.said.toasts, []);
  setVeerSmart(null);
});

test("no Veer at all: the command says how to get it (Settings › Veer)", async () => {
  const app = fakeLedger({ root: "/p", program: "", run: () => { throw new Error("no veer"); } });
  const path = app.open("/p/main.vr", "end\n");
  await app.nav.definition(path, 0);
  assert.equal(app.said.veerMissing, 1);
  // Format on save doesn't stop every save with a question: a note is enough.
  assert.equal(await app.formatter(path)("end\n", { onSave: true }), null);
  assert.equal(app.said.veerMissing, 1);
  assert.match(app.said.toasts.at(-1), /aren't formatted on save: Ledger can't find Veer/);
  setVeerSmart(null);
});

test("a Veer that says it has no info command after all is treated as an older one", async () => {
  const app = fakeLedger({ root: "/p", run: (a) => (a.args[0] === "--version" ? { code: 0, out: "Veer 0.14.0-beta.0\n", err: "" } : { code: 2, out: "", err: "Veer doesn't know that command.\n" }) });
  const path = app.open("/p/main.vr", "end\n");
  await app.nav.definition(path, 0);
  await app.nav.definition(path, 0);
  assert.equal(app.said.toasts.at(-1), VEER_UPDATE);
  setVeerSmart(null);
});

// ---------- a pretend Veer 0.21, answering with tests/fixtures/veer-info-self.json ----------
// Line endings as \n, so a Windows checkout (CRLF) counts places the same.
const SELF_SRC = readFileSync(new URL("./fixtures/veer-self/main.vr", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const SELF_JSON = readFileSync(new URL("./fixtures/veer-info-self.json", import.meta.url), "utf8");
const MISTAKE = '[{"kind": "mistake", "file": "main.vr", "line": 13, "column": 21, "message": "A `;` is missing at the end of this statement."}]';
/** veer 0.21 that answers `info` with the fixture's JSON, `mistakes` as given (or garbage when `broken`). */
const pretend021 = (state) => (a) => {
  if (a.args[0] === "--version") return { code: 0, out: "Veer 0.21.0\n", err: "" };
  if (a.args[0] === "info") { state.asked = (state.asked || 0) + 1; return state.broken ? { code: 1, out: "", err: "crashed" } : { code: 0, out: SELF_JSON.replace('"mistakes": []', `"mistakes": ${state.mistakes ?? "[]"}`), err: "" }; }
  return { code: 1, out: "", err: "" };
};
const at = (text, word) => text.indexOf(word) + 1;
const W = at(SELF_SRC, "module Goblin"); // a word to ask about, which makes Ledger ask veer info

test("self: hover says which module it is, F12 goes there, and after self. come the module's own parts", async () => {
  const app = fakeLedger({ root: "/p", run: pretend021({}) });
  const path = app.open("/p/main.vr", SELF_SRC);
  assert.match(await app.nav.info(path, at(SELF_SRC, "self.hp: hp")), /^`self — this Goblin itself`/);
  assert.match(await app.nav.info(path, at(SELF_SRC, "self.score")), /^`self — Game itself`/);
  await app.nav.definition(path, at(SELF_SRC, "self.hp: hp"));
  assert.deepEqual(app.said.opened.map((o) => [o.path, o.at.line]), [["/p/main.vr", 4]], "F12 on self: Goblin's line");
  await app.nav.rename(path, at(SELF_SRC, "self.hp: hp"));
  assert.match(app.said.toasts.at(-1), /self is one of Veer's own words.*can't be renamed/);
  // Suggestions after `self.` inside Goblin: hp, rage (private), setHp and hit; no static count.
  const doc = SELF_SRC.replace("self.rage +: 1;", "self.");
  app.type(path, doc);
  const ctx = new CompletionContext(app.S.bufs.get(path).state, doc.indexOf("self.", doc.indexOf("method hit")) + 5, true);
  const r = await veerComplete(ctx);
  const labels = r.options.map((o) => o.label);
  for (const n of ["hp", "rage", "setHp", "hit"]) assert.ok(labels.includes(n), n);
  assert.ok(!labels.includes("count"), "static parts aren't reached through self");
  setVeerSmart(null);
});

test("mistakes while typing: veer info's mistakes are shown once typing pauses, for the text as it still is", async () => {
  const st = { mistakes: MISTAKE };
  const app = fakeLedger({ root: "/p", run: pretend021(st) });
  const path = app.open("/p/main.vr", SELF_SRC);
  // Saved and unchanged: the check on save speaks for it, so nothing is shown from info.
  await app.nav.info(path, W);
  assert.equal(app.said.typed.length, 0);
  app.type(path, SELF_SRC + " ");
  await app.nav.info(path, W);
  assert.equal(app.said.typed.length, 1);
  assert.deepEqual(app.said.typed[0], { path, root: "/p", list: [{ kind: "mistake", file: "main.vr", line: 13, column: 21, message: "A `;` is missing at the end of this statement." }] });
  // Veer gives no answer for the next text: the last mistakes stay (nothing new is shown).
  st.broken = true;
  app.type(path, SELF_SRC + "  ");
  await app.nav.info(path, W);
  assert.equal(app.said.typed.length, 1);
  // Undone back to the saved text: what's showing is from typing, so it's brought up to date too.
  st.broken = false; st.mistakes = "[]";
  app.type(path, SELF_SRC);
  app.S.bufs.get(path).dirty = false;
  await app.nav.info(path, W);
  assert.deepEqual(app.said.typed.at(-1).list, []);
  // …and from then on, a saved file is the check's again.
  st.mistakes = MISTAKE;
  app.type(path, SELF_SRC + "\n");
  app.S.bufs.get(path).dirty = false;
  await app.nav.info(path, W);
  assert.equal(app.said.typed.length, 2);
  setVeerSmart(null);
});

test("mistakes while typing: a new, empty file shows no mistakes yet, as on save", async () => {
  const app = fakeLedger({ root: "/p", run: pretend021({ mistakes: MISTAKE }) });
  const path = app.open("/p/main.vr", "");
  app.type(path, "\n  \n");
  await app.nav.definition(path, 0);
  assert.deepEqual(app.said.typed.map((t) => t.list), [[]]);
  setVeerSmart(null);
});

test("mistakes while typing: an answer about text that's been typed on since is dropped", async () => {
  const st = { mistakes: MISTAKE };
  let release;
  const gate = new Promise((r) => (release = r));
  const run = pretend021(st);
  const app = fakeLedger({ root: "/p", run: async (a) => { if (a.args[0] === "info") await gate; return run(a); } });
  const path = app.open("/p/main.vr", SELF_SRC);
  app.type(path, SELF_SRC + " ");
  const asking = app.nav.info(path, 1);
  await new Promise((r) => setTimeout(r, 20));
  app.type(path, SELF_SRC + " x"); // typed on while Veer was working
  release();
  await asking;
  assert.equal(app.said.typed.length, 0, "the half-typed line's mistakes never flash up");
  setVeerSmart(null);
});

test("mistakes while typing: Settings › Veer can turn it off, which checks the files on disk again", async () => {
  const app = fakeLedger({ root: "/p", run: pretend021({ mistakes: MISTAKE }) });
  const path = app.open("/p/main.vr", SELF_SRC);
  app.type(path, SELF_SRC + " ");
  await app.nav.info(path, W);
  assert.equal(app.said.typed.length, 1);
  app.settings.veerTyping = false;
  for (const h of app.settingHooks) h("veerTyping");
  assert.deepEqual(app.said.checked, [path], "back to what the last save holds");
  app.type(path, SELF_SRC + "  ");
  await app.nav.info(path, W);
  assert.equal(app.said.typed.length, 1, "nothing shown while it's off");
  setVeerSmart(null);
});

test("mistakes while typing: an older Veer without info is left to the check on save", async () => {
  const app = fakeLedger({ root: "/p", run: oldVeer });
  const path = app.open("/p/main.vr", "int hp: 3\nend\n");
  app.type(path, "int hp: 3\nprint(hp)\nend\n");
  await app.nav.info(path, 1);
  for (const h of app.bufListeners) h(path, app.S.bufs.get(path));
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(app.said.typed.length, 0);
  setVeerSmart(null);
});

// ---------- with veer itself ----------
const VEER = process.env.VEER || "veer";
const version = veerVersion(spawnSync(VEER, ["--version"], { encoding: "utf8" }).stdout || "");
const skip = version && compareVersions(version, "0.14.0") >= 0 ? false : "Veer 0.14 or newer isn't installed here (set VEER to its path to run this)";
const realRun = (calls) => (a) => {
  calls?.push(a.args.join(" "));
  const r = spawnSync(a.program, a.args, { cwd: a.cwd === "." ? tmpdir() : a.cwd, input: a.input ?? "", encoding: "utf8" });
  return { code: r.status, out: r.stdout, err: r.stderr };
};
function withProject(fn) {
  return async () => {
    const d = slash(mkdtempSync(join(tmpdir(), "ledger-veernav-")));
    cpSync(new URL("./fixtures/veer-project/", import.meta.url), d, { recursive: true });
    try { await fn(d); } finally { rmSync(d, { recursive: true, force: true }); setVeerSmart(null); }
  };
}

test("with veer: F12 on goblin.hp opens enemies.vr at hp's definition", { skip }, withProject(async (d) => {
  const app = fakeLedger({ root: d, program: VEER, run: realRun() });
  const path = app.open(`${d}/main.vr`);
  await app.nav.definition(path, posOf(app.S.bufs.get(path).state.doc, 12, 27));
  assert.deepEqual(app.said.opened, [{ path: `${d}/enemies.vr`, at: { line: 4, character: 12 } }]);
  // On Veer's own tool there's nothing to open, and it says why.
  await app.nav.definition(path, posOf(app.S.bufs.get(path).state.doc, 13, 40));
  assert.match(app.said.toasts.at(-1), /count is one of Veer's own tools/);
}));

test("with veer: hover and Ctrl K show the kind and type, or a tool's signature and help, from the unsaved text", { skip }, withProject(async (d) => {
  const app = fakeLedger({ root: d, program: VEER, run: realRun() });
  const path = app.open(`${d}/main.vr`);
  app.type(path, "-- typed, not saved\n" + app.S.bufs.get(path).state.doc.toString());
  const doc = app.S.bufs.get(path).state.doc;
  // Veer 0.19 and newer give the starting value too: `hp — field, int = 5`.
  assert.match(await app.nav.info(path, posOf(doc, 13, 27)), /^`hp — field, int(?: = 5)?`\n\nGoblin's, in enemies.vr, line 5/);
  assert.match(await app.nav.info(path, posOf(doc, 14, 22)), /method float sqrt\(float x\)/);
  assert.match(await app.nav.info(path, posOf(doc, 4, 6)), /^`score — variable, int(?: = \d+)?`/);
}));

test("with veer: suggestions after goblin., scores. and Maths. know the type", { skip }, withProject(async (d) => {
  const app = fakeLedger({ root: d, program: VEER, run: realRun() });
  const path = app.open(`${d}/main.vr`);
  const base = app.S.bufs.get(path).state.doc.toString().replace(/end\n$/, "");
  const at = async (tail) => {
    app.type(path, base + tail);
    const st = app.S.bufs.get(path).state;
    return (await veerComplete(new CompletionContext(st, base.length + tail.length, false)))?.options.map((o) => o.label) ?? [];
  };
  assert.deepEqual(await at("goblin."), ["hp", "at", "hit", "state", "stateTime", "stateOrigin"]);
  const arr = await at("scores.");
  assert.ok(arr.includes("find") && arr.includes("sortBy") && !arr.includes("sqrt"), arr.join(" "));
  const maths = await at("Maths.");
  assert.ok(maths.includes("sqrt") && maths.includes("noise") && maths.includes("pi"), maths.join(" "));
  assert.ok((await at("goblin.at.")).includes("length"));
  assert.ok((await at("sco")).includes("scores"), "the program's own names come with Veer's words");
}));

test("with veer: Shift F12 lists every place hp is written, in both files", { skip }, withProject(async (d) => {
  const app = fakeLedger({ root: d, program: VEER, run: realRun() });
  const path = app.open(`${d}/enemies.vr`);
  await app.nav.references(path, posOf(app.S.bufs.get(path).state.doc, 5, 14));
  const locs = app.said.locations.locs.map((l) => `${app.base(l.path)}:${l.range.start.line + 1}:${l.range.start.character + 1}`).sort();
  assert.deepEqual(locs, ["enemies.vr:10:9", "enemies.vr:5:13", "main.vr:10:29", "main.vr:12:26"]);
}));

test("with veer: F2 renames everywhere, saving the other files first, and the program prints the same", { skip }, withProject(async (d) => {
  const calls = [];
  const app = fakeLedger({ root: d, program: VEER, run: realRun(calls), answers: { name: "health" } });
  const before = spawnSync(VEER, ["run", "main.vr"], { cwd: d, encoding: "utf8" }).stdout;
  const main = app.open(`${d}/main.vr`);
  app.type(main, "-- unsaved\n" + app.S.bufs.get(main).state.doc.toString());
  const path = app.open(`${d}/enemies.vr`);
  await app.nav.rename(path, posOf(app.S.bufs.get(path).state.doc, 5, 14));
  assert.match(app.said.asked, /Save main.vr first\?/);
  assert.deepEqual(app.said.saved, [main]);
  assert.match(app.said.toasts.at(-1), /Renamed hp to health: 4 places in 2 files/);
  assert.equal(app.S.bufs.get(main).undoSteps, 1, "one undoable change per file");
  assert.equal(app.S.bufs.get(path).undoSteps, 1);
  for (const p of [main, path]) writeFileSync(p, app.S.bufs.get(p).state.doc.toString());
  assert.equal(spawnSync(VEER, ["run", "main.vr"], { cwd: d, encoding: "utf8" }).stdout, before);
  assert.ok(!readFileSync(path, "utf8").includes("hp"));
  assert.ok(calls.some((c) => c.startsWith("info --stdin enemies.vr")), "the open file's text goes in on stdin");
  assert.ok(calls.includes("info main.vr"), "and main.vr is asked, for the files that import it");
}));

test("with veer: F2 refuses a name Veer doesn't allow, or one already used, and changes nothing", { skip }, withProject(async (d) => {
  for (const [name, why] of [["2hp", /isn't a name Veer allows/], ["loop", /one of Veer's own words/], ["at", /Goblin already has a field called at/]]) {
    const app = fakeLedger({ root: d, program: VEER, run: realRun(), answers: { name } });
    const path = app.open(`${d}/enemies.vr`);
    await app.nav.rename(path, posOf(app.S.bufs.get(path).state.doc, 5, 14));
    assert.match(app.said.toasts.at(-1), why);
    assert.equal(app.said.edits, null);
  }
}));

test("with veer: a local name renames without asking to save anything", { skip }, withProject(async (d) => {
  const app = fakeLedger({ root: d, program: VEER, run: realRun(), answers: { name: "first2" } });
  const path = app.open(`${d}/main.vr`);
  app.type(path, app.S.bufs.get(path).state.doc.toString().replace("return a + b;", "return a + b + 0;"));
  await app.nav.rename(path, posOf(app.S.bufs.get(path).state.doc, 7, 12));
  assert.equal(app.said.asked, undefined);
  assert.match(app.S.bufs.get(path).state.doc.toString(), /method int add\(int first2, int b\) \{\n    return first2 \+ b \+ 0;/);
}));

test("with veer: Format lays the unsaved text out, and with mistakes leaves it and shows them", { skip }, withProject(async (d) => {
  const app = fakeLedger({ root: d, program: VEER, run: realRun() });
  const path = app.open(`${d}/main.vr`);
  const fmt = app.formatter(path);
  assert.equal(await fmt("int  x:1;\nprint( x );\nend\n"), "int x: 1;\nprint(x);\nend\n");
  app.type(path, "int  x:1\nprint( x );\nend\n");
  assert.equal(await fmt("int  x:1\nprint( x );\nend\n"), null);
  const shown = app.said.problems.get("veer format").get(path);
  assert.equal(shown.length, 1);
  assert.equal(shown[0].range.start.line, 0);
  assert.match(shown[0].message, /A `;` is missing/);
  assert.match(app.said.toasts.at(-1), /left main.vr as it is: it has 1 mistake/);
  // Saving clears them: the check on save speaks for the file then.
  app.saveHooks.forEach((h) => h(path, app.S.bufs.get(path)));
  assert.equal(app.said.problems.get("veer format").size, 0);
  assert.ok(existsSync(path));
}));

// ---------- Veer 0.25: number patterns, modules that take a type, libraries ----------
test("a number's pattern: hover and Ctrl K say what it does, without asking veer", async () => {
  const st = {};
  const app = fakeLedger({ root: "/p", run: pretend021(st) });
  const text = 'int gold: 7;\nprint("Gold: {gold:000} {gold:abc}");\nend\n';
  const path = app.open("/p/main.vr", text);
  assert.match(await app.nav.info(path, text.indexOf(":000") + 2), /^\*\*Number pattern `:000`\*\* — Padded with zeros to 3 digits\./);
  assert.match(await app.nav.info(path, text.indexOf(":000")), /Number pattern/, "on its : too");
  assert.match(await app.nav.info(path, text.indexOf(":abc") + 1), /Not a number's pattern/);
  assert.equal(st.asked ?? 0, 0, "veer info wasn't needed");
  setVeerSmart(null);
});

const skip025 = version && compareVersions(version, "0.25.0") >= 0 ? false : "Veer 0.25 or newer isn't installed here (set VEER to its path to run this)";
function withFixture(name, fn) {
  return async () => {
    const d = slash(mkdtempSync(join(tmpdir(), "ledger-veernav-")));
    cpSync(new URL(`./fixtures/${name}/`, import.meta.url), d, { recursive: true });
    try { await fn(d); } finally { rmSync(d, { recursive: true, force: true }); setVeerSmart(null); }
  };
}

test("with veer: a module that takes a type: hover fills in T, and so do suggestions after bullets.", { skip: skip025 }, withFixture("veer-typed", async (d) => {
  const app = fakeLedger({ root: d, program: VEER, run: realRun() });
  const path = app.open(`${d}/main.vr`);
  const text = app.S.bufs.get(path).state.doc.toString();
  assert.match(await app.nav.info(path, text.indexOf("bullets: new")), /^`bullets — variable, Pool\(Bullet\)`[\s\S]*`take` \(`method Bullet\(\)`\)/);
  assert.match(await app.nav.info(path, text.indexOf("Pool(T)") + 5), /^`T — a type Pool takes`/);
  assert.match(await app.nav.info(path, text.indexOf("take();") + 1), /On this `Pool\(Bullet\)`: `take — method, method Bullet\(\)`/);
  assert.match(await app.nav.info(path, text.indexOf("module Pool") + 8), /Takes a type: `Pool\(T\)`/);
  // Suggestions after bullets. (typed, not saved).
  const base = text.replace(/end\n$/, "");
  app.type(path, base + "bullets.");
  const r = await veerComplete(new CompletionContext(app.S.bufs.get(path).state, base.length + 8, false));
  assert.equal(r.options.find((o) => o.label === "take").detail, "method Bullet()");
}));

test("with veer: libraries: F12 into one, suggestions of libraries and what they share, a library's file from the game", { skip: skip025 }, withFixture("veer-libraries", async (d) => {
  const app = fakeLedger({ root: d, program: VEER, run: realRun() });
  const path = app.open(`${d}/main.vr`);
  const text = app.S.bufs.get(path).state.doc.toString();
  // F12 on a name a library shares opens the library's file at it.
  await app.nav.definition(path, text.indexOf("Window from") + 1);
  assert.equal(app.said.opened.at(-1)?.path, `${d}/libraries/veer-kit/main.vr`, app.said.toasts.join("|"));
  assert.equal(app.said.opened.at(-1).path, `${d}/libraries/veer-kit/main.vr`);
  // F12 on the library's name in quotes opens its main.vr; on a file's, the file.
  await app.nav.definition(path, text.indexOf('"veer-kit"') + 3);
  assert.equal(app.said.opened.at(-1).path, `${d}/libraries/veer-kit/main.vr`);
  await app.nav.definition(path, text.indexOf('"tools/label"') + 3);
  assert.equal(app.said.opened.at(-1).path, `${d}/tools/label.vr`);
  app.type(path, 'import x from "nowhere";\n' + text);
  await app.nav.definition(path, 17);
  assert.match(app.said.toasts.at(-1), /no library or file called nowhere.*libraries\/nowhere\/main\.vr/);
  // Suggestions: the libraries after from ", and what veer-kit shares after import.
  const sugg = async (p, doc, pos) => {
    app.type(p, doc);
    return (await veerComplete(new CompletionContext(app.S.bufs.get(p).state, pos, true)))?.options.map((o) => o.label) ?? [];
  };
  assert.deepEqual(await sugg(path, 'import x from "";\nend\n', 15), ["maths-kit", "veer-kit"]);
  assert.deepEqual(await sugg(path, 'import  from "veer-kit";\nend\n', 7), ["Button", "Window", "all"]);
  assert.deepEqual(await sugg(path, 'import  from "maths-kit";\nend\n', 7), ["twice"], "a library's own, not exported, isn't offered");
  // Inside a library, its own name isn't offered.
  const kit = app.open(`${d}/libraries/veer-kit/main.vr`);
  assert.deepEqual(await sugg(kit, 'import x from "";\nend\n', 15), ["maths-kit"]);
}));

const skip026 = version && compareVersions(version, "0.26.0") >= 0 ? false : "Veer 0.26 or newer isn't installed here (set VEER to its path to run this)";

test("with veer: Veer 0.26: hover on Spring, Tween and a game's own Random, and suggestions after dice. and shuffle(", { skip: skip026 }, withFixture("veer-extras", async (d) => {
  const app = fakeLedger({ root: d, program: VEER, run: realRun() });
  const path = app.open(`${d}/main.vr`);
  const text = app.S.bufs.get(path).state.doc.toString();
  assert.match(await app.nav.info(path, text.indexOf("Spring smooth") + 2), /^`Spring` — a value's smooth follower/);
  assert.match(await app.nav.info(path, text.indexOf("Tween slide") + 2), /^`Tween` — a tween kept as a value/);
  assert.match(await app.nav.info(path, text.indexOf("Random dice") + 2), /^`Random` — a random generator of the game's own/);
  assert.match(await app.nav.info(path, text.indexOf("Random.range") + 2), /^$/, "Random. is the tool box, not the type");
  assert.match(await app.nav.info(path, text.indexOf("slide: tween") + 1), /^`slide — variable, Tween`[\s\S]*`slide\.stop\(\);`/);
  assert.match(await app.nav.info(path, text.indexOf("dice.int") + 6), /on a game's own Random generator/);
  assert.match(await app.nav.info(path, text.indexOf("Ease.Out(") + 6), /as a tool, Ease\.Out\(t\)/);
  assert.match(await app.nav.info(path, text.indexOf("sky.b") + 4), /How blue, from 0 to 1/);
  // Suggestions after dice. (typed, not saved) and after shuffle(.
  const base = text.replace(/end\n$/, "");
  const sugg = async (add) => {
    app.type(path, base + add);
    return (await veerComplete(new CompletionContext(app.S.bufs.get(path).state, base.length + add.length, true)))?.options.map((o) => o.label) ?? [];
  };
  const dice = await sugg("dice.");
  assert.ok(dice.includes("insideCircle") && !dice.includes("seed"), dice.join(" "));
  assert.ok((await sugg("Random.")).includes("seed"));
  assert.equal((await sugg("deck.shuffle("))[0], "dice");
}));
