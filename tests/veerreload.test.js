// Changing a Veer game while it runs (Veer 0.16's hot reload). Run starts a Veer game with
// `veer run --reload`, and VeerRun (src/veerreload.js) turns its messages back into what plain
// `veer run` prints, so Run looks as it always did; saving a .vr file sends `reload`. The debugger's
// adapter (src/veerdap.js) sends `reload` through `veer run --debug` too. The first tests feed in
// messages Veer 0.16 really wrote; the last ones, when Veer 0.16 or newer can be found
// (VEER=path/to/veer npm test), drive the real veer: Run's output compared with plain veer run's
// for several programs, new code going into a running game that keeps its values, code with
// mistakes turned down while the old code runs on, and a reload while paused in the debugger
// waiting until it goes on, with its breakpoints placed again in the new code.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createInterface } from "node:readline";
import { mkdtempSync, writeFileSync, readFileSync, copyFileSync, openSync, closeSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  VeerRun, veerStrict, problemStopped, problemLine, reloadNotice, reloadReport, reloadFiles, REPORT_MAX,
  VEER_RELOAD_FROM, VEER_RELOAD_UPDATE, VEER_NOTHING_RUNNING,
} from "../src/veerreload.js";
import { VeerAdapter, replacedAnswers, movedBreakpoints } from "../src/veerdap.js";
import { veerVersion, compareVersions } from "../src/veer.js";
import { ansiToHtml } from "../src/ansi.js";

const tick = () => new Promise((r) => setTimeout(r, 5));

/** A VeerRun fed by hand: what it sends to Veer, the lines it shows and the reloads it reports. */
function fake(strict = false) {
  const sent = [], shown = [], reloads = [];
  const r = new VeerRun({ strict, send: (o) => sent.push(o), show: (text, partial) => shown.push(partial ? { partial: text } : text), onReload: (m) => reloads.push(m) });
  const feed = (...lines) => { for (const l of lines) r.receive(typeof l === "string" ? l : JSON.stringify(l)); };
  const lines = () => shown.filter((s) => typeof s === "string");
  return { r, sent, shown, reloads, feed, lines };
}
const READY = { event: "ready", format: 1, veer: "0.16.0", mode: "reload", files: ["main.vr"] };
// What Veer 0.16 said for the counter game (tests/fixtures/veer-reload/counter.vr changed to counter.after.vr).
const RELOADED = { event: "reloaded", id: 1, message: "The new code is in: 1 changed. Everything else kept its value.",
  changed: [{ name: "Counter.tick", file: "main.vr", line: 4, message: "`Counter.tick` changed: from now on, it runs the new code." }],
  kept: [{ name: "c", file: "main.vr", line: 9, message: "`c` kept its value." }, { name: "Counter", file: "main.vr", line: 1, message: "The 1 Counter module made so far kept its fields, state and waiting code." }],
  reset: [], dropped: [] };
const REFUSED = { event: "reloadMistakes", id: 2, message: "The new code has 1 mistake, so the game goes on with the code it had. Put it right, then reload again.",
  mistakes: [{ kind: "mistake", file: "main.vr", line: 1, column: 8, message: "`x` is an `int`, but `\"a\"` is text. Give it an `int` instead, like `3`." }] };
const WAITING = { event: "reloadWaiting", id: 3, message: "The new code is ready. It goes in when the program goes on, once the frame it's paused in has ended." };

// ---------- Run's output, as plain veer run prints it ----------
test("veer reload run: ready is answered with start, and output comes out line by line", () => {
  const f = fake();
  f.feed(READY);
  assert.deepEqual(f.sent, [{ command: "start" }]);
  assert.equal(f.r.running, false, "not running until Veer says started");
  f.feed({ event: "started" }, { event: "output", text: "hit 2\n" }, { event: "output", text: "one\ntwo\n" }, { event: "output", text: "\n" });
  assert.equal(f.r.running, true);
  assert.deepEqual(f.lines(), ["hit 2", "one", "two", ""]);
});

test("veer reload run: problems are written as veer run writes them, and link to their line", () => {
  const f = fake();
  f.feed(READY, { event: "started" }, { event: "problem", file: "problem.vr", line: 3, message: "n is nothing" }, { event: "problem", file: "sub/hero.vr", line: null, message: "lost" });
  assert.deepEqual(f.lines(), ["problem.vr, line 3: n is nothing", "sub/hero.vr: lost"]);
  assert.match(ansiToHtml(f.lines()[0]), /data-file="problem.vr" data-line="3"/);
});

test("veer reload run: with strict; a problem stops the game, and it says so as veer run does", () => {
  const f = fake(true);
  f.feed(READY, { event: "started" }, { event: "output", text: "a\n" }, { event: "problem", file: "main.vr", line: 4, message: "boom" }, { event: "ended", code: 1, stopped: false });
  assert.deepEqual(f.lines(), ["a", "main.vr, line 4: boom", "The program stopped."]);
});

test("veer reload run: Veer 0.17's \"stopped\" on a problem says whether the game stopped, whatever strict; looked like", () => {
  // The program's text says strict;, but Veer says the game carried on: Veer is believed.
  const f = fake(true);
  f.feed(READY, { event: "started" }, { event: "problem", file: "main.vr", line: 4, message: "boom", stopped: false }, { event: "output", text: "still here\n" });
  assert.deepEqual(f.lines(), ["main.vr, line 4: boom", "still here"]);
  // No strict; to be seen (it was in another file, say), but Veer says it stopped everything.
  const g = fake(false);
  g.feed(READY, { event: "started" }, { event: "problem", file: "main.vr", line: 2, message: "boom", stopped: true }, { event: "ended", code: 1, stopped: false });
  assert.deepEqual(g.lines(), ["main.vr, line 2: boom", "The program stopped."]);
  // An older Veer says nothing, and strict; is the guess.
  assert.equal(problemStopped({ event: "problem" }, true), true);
  assert.equal(problemStopped({ event: "problem" }, false), false);
  assert.equal(problemStopped({ event: "problem", stopped: false }, true), false);
  assert.equal(problemStopped({ event: "problem", stopped: "yes" }, false), false, "only a true or false counts");
  assert.equal(problemStopped(null), false);
});

test("veer reload run: mistakes are shown with Nothing was run., and hints are left to Problems", () => {
  const f = fake();
  f.feed(READY, { event: "mistakes", mistakes: [
    { kind: "hint", file: "m.vr", line: 2, column: 16, message: "counts up" },
    { kind: "mistake", file: "m.vr", line: 3, column: 8, message: "not an int" },
    { file: "m.vr", line: 4, column: 7, message: "an older Veer's entry has no kind" }] }, { event: "ended", code: 1, stopped: false });
  assert.deepEqual(f.lines(), ["m.vr, line 3: not an int", "m.vr, line 4: an older Veer's entry has no kind", "Nothing was run."]);
  assert.deepEqual(f.sent, [{ command: "start" }]);
});

test("veer reload run: what isn't one of Veer's messages is shown as it is", () => {
  const f = fake();
  f.feed("There's no file called nofile.vr.", "[1, 2]", "null", '{"no": "event"}');
  assert.deepEqual(f.lines(), ["There's no file called nofile.vr.", "[1, 2]", "null", '{"no": "event"}']);
});

test("veer reload run: an unfinished line is shown at once, then replaced when it ends", () => {
  const f = fake();
  f.feed(READY, { event: "started" }, { event: "output", text: "How many? " });
  assert.deepEqual(f.shown, [{ partial: "How many? " }]);
  f.feed({ event: "output", text: "3\nnext" }, { event: "ended", code: 0, stopped: false });
  assert.deepEqual(f.lines(), ["How many? 3", "next"], "the last unfinished line is shown when the game ends");
});

test("veer reload run: messages it doesn't know, and odd fields, are passed over; random lines never throw", () => {
  const f = fake();
  f.feed(READY, { event: "somethingNew", x: 1 }, { event: "output" }, { event: "problem" }, { event: "mistakes", mistakes: "no" });
  assert.deepEqual(f.lines(), ["", "Nothing was run."], "a problem with nothing in it is an empty line; mistakes that aren't a list are none");
  for (let i = 0; i < 500; i++) {
    const s = Array.from({ length: (i * 7) % 40 }, (_, j) => String.fromCharCode(32 + ((i * 31 + j * 17) % 95))).join("");
    f.r.receive(s);
    f.r.receive(JSON.stringify({ event: ["output", "problem", "mistakes", "reloaded", "reloadMistakes", "ended", "error"][i % 7], id: i % 3, text: i % 2 ? null : 5, mistakes: i % 2 ? null : [null, 3] }));
  }
});

// ---------- reload ----------
test("veer reload: a reload before the game has started is refused plainly", async () => {
  const f = fake();
  await assert.rejects(f.r.reload({}), (e) => e.message === VEER_NOTHING_RUNNING);
  f.feed(READY);
  await assert.rejects(f.r.reload({}), (e) => e.message === VEER_NOTHING_RUNNING);
  assert.deepEqual(f.sent, [{ command: "start" }]);
});

test("veer reload: the saved text is sent, and the answer reported", async () => {
  const f = fake();
  f.feed(READY, { event: "started" });
  const p = f.r.reload({ "C:/games/main.vr": "print(1);\nend\n" });
  assert.deepEqual(f.sent.at(-1), { command: "reload", files: { "C:/games/main.vr": "print(1);\nend\n" }, id: 1 });
  f.feed(RELOADED);
  assert.equal((await p).event, "reloaded");
  assert.deepEqual(f.reloads.map((m) => m.event), ["reloaded"]);
  // No files: every file is read from the disk.
  f.r.reload();
  assert.deepEqual(f.sent.at(-1), { command: "reload", id: 2 });
});

test("veer reload: mistakes, waiting, and the reloaded that follows a wait are all reported", async () => {
  const f = fake();
  f.feed(READY, { event: "started" });
  const a = f.r.reload({}), b = f.r.reload({}), c = f.r.reload({});
  f.feed(REFUSED, WAITING, { ...RELOADED, id: 3 });
  assert.equal((await b).event, "reloadMistakes");
  assert.equal((await c).event, "reloadWaiting");
  assert.deepEqual(f.reloads.map((m) => m.event), ["reloadMistakes", "reloadWaiting", "reloaded"]);
  f.feed({ event: "error", id: 1, message: "Veer couldn't do that now." });
  await assert.rejects(a, /couldn't do that now/);
});

test("veer reload: a reload waiting for an answer hears that the game ended", async () => {
  const f = fake();
  f.feed(READY, { event: "started" });
  const p = f.r.reload({});
  f.feed({ event: "ended", code: 0, stopped: true });
  await assert.rejects(p, /ended/);
  await assert.rejects(f.r.reload({}), (e) => e.message === VEER_NOTHING_RUNNING);
  const g = fake();
  g.feed(READY, { event: "started" });
  const q = g.r.reload({});
  g.r.exited();
  await assert.rejects(q, /ended/);
});

test("veer reload: the files sent are the project's open files, by full path", () => {
  const texts = { "C:/g/main.vr": "a", "C:/g/enemies.vr": "b" };
  assert.deepEqual(reloadFiles(["C:/g/main.vr", "C:/g/enemies.vr", "C:/g/gone.vr"], (p) => texts[p]), texts);
  assert.deepEqual(reloadFiles([], () => "x"), {});
});

// ---------- what a reload did, in plain words ----------
test("veer reload: the notice counts what changed", () => {
  assert.equal(reloadNotice(RELOADED), "Game updated: 1 changed");
  const two = { ...RELOADED, changed: [RELOADED.changed[0], RELOADED.changed[0]], reset: [{ name: "hp", file: "e.vr", line: 2, message: "m" }], dropped: [{ name: "x", file: "e.vr", line: 9, message: "m" }] };
  assert.equal(reloadNotice(two), "Game updated: 2 changed, 1 reset, 1 taken out");
  assert.equal(reloadNotice({ event: "reloaded", changed: [], kept: [], reset: [], dropped: [] }), "Game updated: nothing it uses changed");
  assert.equal(reloadNotice({ event: "reloaded" }), "Game updated: nothing it uses changed", "lists missing from a reply");
  assert.equal(reloadNotice(REFUSED), "Not applied — the game keeps running the old code. Fix the mistake (in Problems), then save again.");
  assert.equal(reloadNotice(WAITING), "Will apply when the game continues.");
});

test("veer reload: the Output panel gets each list's entries, each linking to its line", () => {
  const r = reloadReport(RELOADED, "main.vr saved");
  assert.deepEqual(r.map((l) => l.text), [
    "↻ Game updated: 1 changed (main.vr saved). The new code is in: 1 changed. Everything else kept its value.",
    "  Changed: main.vr, line 4: `Counter.tick` changed: from now on, it runs the new code.",
    "  Kept: main.vr, line 9: `c` kept its value.",
    "  Kept: main.vr, line 1: The 1 Counter module made so far kept its fields, state and waiting code.",
  ]);
  assert.deepEqual(r.map((l) => l.kind), ["head", "item", "item", "item"]);
  assert.match(ansiToHtml(r[1].text), /data-file="main.vr" data-line="4"/);
  const refused = reloadReport(REFUSED);
  assert.deepEqual(refused.map((l) => l.text), ["↻ Not applied — the game keeps running the old code.", "  main.vr, line 1: `x` is an `int`, but `\"a\"` is text. Give it an `int` instead, like `3`."]);
  assert.match(ansiToHtml(refused[1].text), /data-line="1"/);
  assert.equal(reloadReport(WAITING, "main.vr saved")[0].text, "↻ Will apply when the game continues (main.vr saved). " + WAITING.message);
});

test("veer reload: a very long list is cut short and counted", () => {
  const kept = Array.from({ length: REPORT_MAX + 7 }, (_, i) => ({ name: "v" + i, file: "main.vr", line: i + 1, message: `\`v${i}\` kept its value.` }));
  const r = reloadReport({ event: "reloaded", message: "m", changed: [], kept, reset: [], dropped: [] });
  assert.equal(r.length, 1 + REPORT_MAX + 1);
  assert.equal(r.at(-1).text, "  Kept: and 7 more.");
});

test("veer reload: strict; is found at the top of the program, past comments", () => {
  assert.equal(veerStrict("strict;\nprint(1);\nend\n"), true);
  assert.equal(veerStrict("\uFEFF-- my game\n\n  strict ;\nend\n"), true);
  assert.equal(veerStrict("print(1);\nstrict;\nend\n"), false);
  assert.equal(veerStrict("-- strict;\nprint(1);\nend\n"), false);
  assert.equal(veerStrict("int strictness: 1;\nend\n"), false);
  assert.equal(veerStrict(""), false);
  assert.equal(veerStrict(undefined), false);
});

test("veer reload: places are written as Veer writes them", () => {
  assert.equal(problemLine("sub\\hero.vr", 2, "x"), "sub\\hero.vr, line 2: x", "as Veer wrote it, so it matches plain veer run");
  assert.equal(problemLine(null, null, "no place"), "no place");
});

// ---------- the debugger ----------
function adapter(veer = "0.16.0") {
  const sent = [], events = [];
  const a = new VeerAdapter({ cwd: "C:/games/goblins", send: (o) => sent.push(o), on: { event: (n, b) => events.push([n, b]), exit: () => {} } });
  const feed = (...lines) => { for (const l of lines) a.receive(JSON.stringify(l)); };
  feed({ event: "ready", format: 1, veer, mode: "debug", files: ["main.vr"] });
  return { a, sent, events, feed };
}

test("veer debug reload: sent once the program has started, answered, and every answer told to the debugger", async () => {
  const d = adapter();
  await assert.rejects(d.a.reload({}), (e) => e.message === VEER_NOTHING_RUNNING);
  d.feed({ event: "started" });
  const p = d.a.reload({ "C:/games/goblins/main.vr": "end\n" });
  const id = d.sent.at(-1).id;
  assert.deepEqual(d.sent.at(-1), { command: "reload", files: { "C:/games/goblins/main.vr": "end\n" }, id });
  d.feed({ ...WAITING, id });
  assert.equal((await p).event, "reloadWaiting");
  d.feed({ ...RELOADED, id });
  assert.deepEqual(d.events.filter(([n]) => n === "veerReload").map(([, b]) => b.event), ["reloadWaiting", "reloaded"]);
});

test("veer debug reload: breakpoints placed again after a reload come as full paths", () => {
  const d = adapter();
  d.feed({ event: "breakpoints", file: "enemies.vr", veerFile: "enemies.vr", lines: [{ line: 5, at: 6 }] });
  assert.deepEqual(d.events.at(-1), ["veerBreakpoints", { path: "C:/games/goblins/enemies.vr", lines: [{ line: 5, at: 6 }] }]);
});

test("veer debug reload: Veer 0.15 can't take new code, and says to update", async () => {
  const d = adapter("0.15.0");
  d.feed({ event: "started" });
  assert.equal(d.a.reloadable, false);
  await assert.rejects(d.a.reload({}), (e) => e.message === VEER_RELOAD_UPDATE);
  assert.ok(!d.sent.some((m) => m.command === "reload"));
  assert.equal(adapter("0.16.0").a.reloadable, true);
  assert.equal(adapter("1.0.0").a.reloadable, true);
});

test("veer debug reload: breakpoints move to where Veer put them in the new code", () => {
  const list = [{ line: 5, enabled: true }, { line: 9, enabled: false }, { line: 12, enabled: true }];
  const on = list.filter((b) => b.enabled);
  const answers = replacedAnswers(on, [{ line: 5, at: 6 }, { line: 12, at: null }]);
  assert.deepEqual(answers.map((a) => [a.verified, a.line]), [[true, 6], [false, 12]]);
  const moved = movedBreakpoints(list, on, answers);
  assert.deepEqual(moved.map((b) => [b.line, b.enabled]), [[6, true], [9, false], [12, true]]);
  // Lines Veer didn't mention stay where they are.
  assert.deepEqual(replacedAnswers(on, []).map((a) => [a.verified, a.line]), [[true, 5], [true, 12]]);
  assert.equal(movedBreakpoints(list, on, replacedAnswers(on, [{ line: 5, at: 5 }])), null);
});

// ---------- with the real veer ----------
const VEER = process.env.VEER || "veer";
const version = veerVersion(spawnSync(VEER, ["--version"], { encoding: "utf8" }).stdout || "");
const skip = version && compareVersions(version, VEER_RELOAD_FROM) >= 0 ? false : "Veer 0.16 or newer isn't installed here (set VEER to its path to run this)";
const FIX = fileURLToPath(new URL("./fixtures/", import.meta.url));
const at = (...p) => join(FIX, ...p);

const children = [], temps = [];
after(() => { for (const c of children) c.kill(); for (const t of temps) rmSync(t, { recursive: true, force: true }); });

/** What plain veer run prints, its output and errors in one stream as Ledger reads them, and how it ends. */
function plain(dir, file) {
  const out = join(mkdtempSync(join(tmpdir(), "ledger-veer-plain-")), "out.txt");
  temps.push(join(out, ".."));
  const fd = openSync(out, "w");
  const r = spawnSync(VEER, ["run", file], { cwd: dir, stdio: ["ignore", fd, fd] });
  closeSync(fd);
  return { lines: readFileSync(out, "utf8").split("\n").slice(0, -1), code: r.status };
}

/** Runs a game as Run does with Veer 0.16: veer run --reload, read by VeerRun. */
function reloading(dir, file, guess = true) {
  const child = spawn(VEER, ["run", "--reload", file], { cwd: dir });
  children.push(child);
  const lines = [], reloads = [];
  let strict = false;
  try { if (guess) strict = veerStrict(readFileSync(join(dir, file), "utf8")); } catch {}
  const r = new VeerRun({ strict, send: (o) => child.stdin.write(JSON.stringify(o) + "\n"), show: (t, partial) => { if (!partial) lines.push(t); }, onReload: (m) => reloads.push(m) });
  createInterface({ input: child.stdout }).on("line", (l) => r.receive(l));
  createInterface({ input: child.stderr }).on("line", (l) => r.receive(l));
  child.stdin.on("error", () => {});
  const ended = new Promise((res) => child.on("close", (code) => { r.exited(); res(code); }));
  const until = async (pred, ms = 20000) => {
    const end = Date.now() + ms;
    while (!pred()) { if (Date.now() > end) throw new Error("waited too long; got " + JSON.stringify(lines)); await tick(); }
  };
  return { r, child, lines, reloads, ended, until };
}

test("with veer: Run's output with --reload is exactly plain veer run's, for several programs", { skip, timeout: 120000 }, async () => {
  const programs = [
    ["veer-debug", "main.vr"], ["veer-debug", "problem.vr"], ["veer-debug", "tasks.vr"], ["veer-project", "main.vr"],
    ["veer-reload", "strict/main.vr"], ["veer-reload", "mistakes.vr"], ["veer-reload", "lines.vr"],
    ["veer-reload", "missing.vr"],
  ];
  for (const [dir, file] of programs) {
    const want = plain(at(dir), file);
    const got = reloading(at(dir), file);
    const code = await got.ended;
    assert.deepEqual(got.lines, want.lines, `${dir}/${file}: the same lines`);
    assert.equal(code, want.code, `${dir}/${file}: the same exit code`);
  }
  // No such file: Veer's own words, as plain veer run says them.
  const want = plain(at("veer-reload"), "nofile.vr");
  const got = reloading(at("veer-reload"), "nofile.vr");
  assert.equal(await got.ended, want.code);
  assert.deepEqual(got.lines, want.lines);
});

test("with veer: since Veer 0.20, a key that isn't there is a problem in Run's output, linked to its line", { skip: version && compareVersions(version, "0.20.0") >= 0 ? false : "Veer 0.20 or newer isn't installed here", timeout: 60000 }, async () => {
  const got = reloading(at("veer-reload"), "missing.vr");
  await got.ended;
  const key = got.lines.find((l) => l.includes("has no key"));
  assert.equal(key, 'missing.vr, line 5: `prices` has no key `"pear"`. Use `prices.get("pear")` when it might be missing, or `prices.get("pear", 0)` for a fallback.');
  const square = got.lines.find((l) => l.includes("has no square"));
  assert.match(square, /^missing\.vr, line 10: `tiles` has no square at 9, 9/);
  for (const [line, n] of [[key, 5], [square, 10]]) {
    const links = [...ansiToHtml(line).matchAll(/data-file="([^"]*)" data-line="(\d+)"/g)].map((m) => `${m[1]}:${m[2]}`);
    assert.deepEqual(links, [`missing.vr:${n}`], "one link, to the line; the get(…) in the message isn't one");
  }
  assert.ok(got.lines.includes("0 0"), "the code after the first problem carried on");
});

test("with veer: since Veer 0.17, the problem itself says the game stopped, with no guess from strict;", { skip: version && compareVersions(version, "0.17.0") >= 0 ? false : "Veer 0.17 or newer isn't installed here", timeout: 60000 }, async () => {
  const want = plain(at("veer-reload"), "strict/main.vr");
  const got = reloading(at("veer-reload"), "strict/main.vr", false);
  assert.equal(await got.ended, want.code);
  assert.deepEqual(got.lines, want.lines);
  assert.equal(got.lines.at(-1), "The program stopped.");
});

/** The counter game, copied into a folder of its own so it can be saved over. */
function counterGame() {
  const dir = mkdtempSync(join(tmpdir(), "ledger-veer-reload-"));
  temps.push(dir);
  copyFileSync(at("veer-reload", "counter.vr"), join(dir, "main.vr"));
  return dir;
}
const count = (lines, start) => lines.filter((l) => l.startsWith(start)).length;

test("with veer: saving new code changes the running game, which keeps its values", { skip, timeout: 60000 }, async () => {
  const dir = counterGame();
  const g = reloading(dir, "main.vr");
  await g.until(() => count(g.lines, "old ") >= 2);
  // Saved, as Ledger does: written to the disk, and the saved text sent with the reload.
  const after = readFileSync(at("veer-reload", "counter.after.vr"), "utf8");
  writeFileSync(join(dir, "main.vr"), after);
  const answer = await g.r.reload({ [join(dir, "main.vr").replace(/\\/g, "/")]: after });
  assert.equal(answer.event, "reloaded");
  assert.deepEqual(answer.changed.map((c) => c.name), ["Counter.tick"]);
  assert.equal(reloadNotice(answer), "Game updated: 1 changed");
  await g.until(() => count(g.lines, "new ") >= 2);
  // The counter kept its value: the first new line counts on from the last old one.
  const lastOld = Number(g.lines.filter((l) => l.startsWith("old ")).at(-1).split(" ")[1]);
  const firstNew = Number(g.lines.find((l) => l.startsWith("new ")).split(" ")[1]);
  assert.equal(firstNew, lastOld + 10);
  // Nothing of Veer's messages reached the output.
  assert.ok(g.lines.every((l) => /^(old|new) \d+$/.test(l)), JSON.stringify(g.lines));
  g.child.stdin.end(); // as Stop does, the game ends
  await g.ended;
});

test("with veer: new code with mistakes is turned down, and the game runs on with its old code", { skip, timeout: 60000 }, async () => {
  const dir = counterGame();
  const g = reloading(dir, "main.vr");
  await g.until(() => count(g.lines, "old ") >= 1);
  const answer = await g.r.reload({ [join(dir, "main.vr")]: readFileSync(at("veer-reload", "counter.vr"), "utf8").replace("n +: 1;", 'n +: "one";') });
  assert.equal(answer.event, "reloadMistakes");
  assert.equal(answer.mistakes[0].line, 4);
  assert.match(reloadReport(answer)[1].text, /^ {2}main\.vr, line 4: /);
  const before = count(g.lines, "old ");
  await g.until(() => count(g.lines, "old ") >= before + 2);
  assert.equal(count(g.lines, "new "), 0);
  g.child.stdin.end();
  await g.ended;
});

test("with veer: while paused in the debugger, new code waits, then goes in with its breakpoints placed again", { skip, timeout: 60000 }, async () => {
  const dir = counterGame();
  const child = spawn(VEER, ["run", "--debug", "main.vr"], { cwd: dir });
  children.push(child);
  const events = [];
  const a = new VeerAdapter({ cwd: dir, send: (o) => child.stdin.write(JSON.stringify(o) + "\n"), on: { event: (n, b) => events.push([n, b]), exit: () => {} } });
  createInterface({ input: child.stdout }).on("line", (l) => a.receive(l));
  child.stdin.on("error", () => {});
  const next = async (name, from = 0) => {
    const end = Date.now() + 20000;
    for (;;) {
      const e = events.slice(from).find(([n]) => n === name);
      if (e) return e[1];
      if (Date.now() > end) throw new Error(`no ${name}; got ${events.map(([n]) => n).join(", ")}`);
      await tick();
    }
  };
  await a.request("initialize");
  await a.request("launch");
  const bp = await a.request("setBreakpoints", { source: { path: join(dir, "main.vr") }, breakpoints: [{ line: 5 }] });
  assert.deepEqual(bp.breakpoints.map((b) => b.line), [5]);
  await a.request("configurationDone");
  await next("stopped");
  // Paused: the new code waits. The breakpoint is sent at the line it's on in the edited file.
  const after = readFileSync(at("veer-reload", "counter.after.vr"), "utf8");
  await a.request("setBreakpoints", { source: { path: join(dir, "main.vr") }, breakpoints: [{ line: 6 }] });
  const mark = events.length;
  const answer = await a.reload({ [join(dir, "main.vr")]: after });
  assert.equal(answer.event, "reloadWaiting");
  assert.equal(reloadNotice(answer), "Will apply when the game continues.");
  await a.request("continue", { threadId: 1 });
  const placed = await next("veerBreakpoints", mark);
  assert.equal(placed.path.split("/").pop(), "main.vr");
  assert.deepEqual(placed.lines, [{ line: 6, at: 6 }]);
  // Once the frame it was paused in has ended, the new code is in.
  while (!events.slice(mark).some(([n, b]) => n === "veerReload" && b.event === "reloaded")) await tick();
  const reloaded = events.slice(mark).find(([n, b]) => n === "veerReload" && b.event === "reloaded")[1];
  assert.deepEqual(reloaded.changed.map((c) => c.name), ["Counter.tick"]);
  // It pauses again on the new code's line 6, and prints the new way.
  const again = await next("stopped", mark);
  assert.equal(again.reason, "breakpoint");
  assert.equal((await a.request("stackTrace", {})).stackFrames[0].line, 6);
  await a.request("disconnect", {});
  child.stdin.end();
});
