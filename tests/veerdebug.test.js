// Debugging Veer files: the adapter between Ledger's debugger (which speaks the Debug Adapter
// Protocol) and `veer run --debug` (Veer 0.15's one-JSON-message-to-a-line protocol). The first
// tests feed it messages Veer 0.15 really wrote; the last ones, when veer can be found
// (VEER=path/to/veer npm test), drive the real `veer run --debug` on tests/fixtures/veer-debug the
// way the debugger does: breakpoints set before the start and moved off a comment, a breakpoint in
// another file, the call stack, the three scopes, a 100,000-item array opened a range at a time,
// stepping, waiting code, pausing on a problem (and going straight on when that's turned off), a
// program with mistakes, and stopping; and with Veer 0.17, static fields in top (`Goblin.count`) and
// a strict; program's problem saying the program stopped.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createInterface } from "node:readline";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  VeerAdapter, rangesOf, movedBreakpoints, whyNotStarted, veerPath, problemText, PAGE, BETWEEN,
  VEER_DEBUG_FROM, VEER_DEBUG_UPDATE, VEER_NO_EVAL,
} from "../src/veerdap.js";
import { veerVersion, compareVersions } from "../src/veer.js";

const tick = () => new Promise((r) => setTimeout(r, 5));
const vars = async (a, ref) => (await a.request("variables", { variablesReference: ref })).variables;

/** An adapter fed by hand: what it sends to Veer and the events it gives the debugger. */
function fake(cwd = "C:/games/goblins") {
  const sent = [], events = [], exits = [];
  const a = new VeerAdapter({ cwd, send: (o) => sent.push(o), on: { event: (n, b) => events.push([n, b]), exit: (w) => exits.push(w) } });
  const feed = (...lines) => { for (const l of lines) a.receive(typeof l === "string" ? l : JSON.stringify(l)); };
  return { a, sent, events, exits, feed, names: () => events.map(([n]) => n) };
}
const READY = { event: "ready", format: 1, veer: "0.15.0", files: ["main.vr", "enemies.vr"] };
// What Veer 0.15 said when paused on a breakpoint inside Goblin.hit, called from main.vr.
const PAUSED = { event: "paused", reason: "breakpoint", file: "enemies.vr", line: 4, frames: [
  { id: 0, name: "Goblin.hit", kind: "method", module: "Goblin", file: "enemies.vr", line: 4 },
  { id: 1, name: "the top of the file", kind: "top", module: null, file: "main.vr", line: 7 }] };

// ---------- small parts ----------
test("veer debug: Veer's file names become full paths from the folder veer ran in", () => {
  assert.equal(veerPath("C:/games/goblins", "enemies.vr"), "C:/games/goblins/enemies.vr");
  assert.equal(veerPath("C:\\games\\goblins\\", "sub\\hero.vr"), "C:/games/goblins/sub/hero.vr");
  assert.equal(veerPath("/home/me/g", "./main.vr"), "/home/me/g/main.vr");
  assert.equal(veerPath("/home/me/g", "/elsewhere/x.vr"), "/elsewhere/x.vr");
  assert.equal(veerPath("/home/me/g", null), null);
});

test("veer debug: problems are written as veer run writes them, so the output links to the line", () => {
  assert.equal(problemText("prob.vr", 5, "n is nothing"), "prob.vr, line 5: n is nothing");
  assert.equal(problemText("sub\\hero.vr", 2, "x"), "sub/hero.vr, line 2: x");
  assert.equal(problemText("prob.vr", null, "lost"), "prob.vr: lost");
  assert.equal(problemText(null, null, "no place"), "no place");
});

test("veer debug: big values are split into ranges, so nothing big is fetched at once", () => {
  assert.equal(rangesOf(0, 0), null);
  assert.equal(rangesOf(0, PAGE), null);
  const r = rangesOf(0, 100000);
  assert.equal(r.length, 10);
  assert.deepEqual(r[0], { from: 0, count: 10000 });
  assert.deepEqual(r[9], { from: 90000, count: 10000 });
  const inner = rangesOf(20000, 10000);
  assert.equal(inner.length, 100);
  assert.deepEqual(inner[1], { from: 20100, count: 100 });
  const odd = rangesOf(0, 250);
  assert.deepEqual(odd, [{ from: 0, count: 100 }, { from: 100, count: 100 }, { from: 200, count: 50 }]);
  // Never more than PAGE pieces at any level, even for huge counts.
  for (const n of [101, 9999, 10001, 1234567, 10 ** 8]) assert.ok(rangesOf(0, n).length <= PAGE, String(n));
});

test("veer debug: breakpoints Veer moved are shown where they went, and two on one line become one", () => {
  const a = { line: 2, enabled: true }, b = { line: 4, enabled: true }, off = { line: 9, enabled: false };
  const list = [a, b, off];
  const moved = movedBreakpoints(list, [a, b], [{ verified: true, line: 4 }, { verified: true, line: 4 }]);
  assert.deepEqual(moved.map((x) => [x.line, x.enabled]), [[4, true], [9, false]]);
  // Nothing moved, or nowhere to go: left as they are.
  assert.equal(movedBreakpoints(list, [a, b], [{ verified: true, line: 2 }, { verified: true, line: 4 }]), null);
  assert.equal(movedBreakpoints(list, [a, b], [{ verified: false, line: 2 }, { verified: true, line: 4 }]), null);
  // A moved one landing on a turned-off one turns it on.
  const c = { line: 8, enabled: true };
  assert.deepEqual(movedBreakpoints([c, off], [c], [{ verified: true, line: 9 }]).map((x) => [x.line, x.enabled]), [[9, true]]);
});

test("veer debug: an older Veer without --debug gets the update message", () => {
  // What Veer 0.10 writes for `veer run --debug main.vr`.
  assert.equal(whyNotStarted("Veer doesn't know `--debug` after `veer run`.\n\nVeer, a game-first scripting language.", ""), VEER_DEBUG_UPDATE);
  assert.equal(whyNotStarted("", ""), VEER_DEBUG_UPDATE);
  assert.equal(whyNotStarted("", "Couldn't read main.vr: no such file"), "Couldn't read main.vr: no such file");
  assert.match(VEER_DEBUG_UPDATE, /Settings › Veer/);
  assert.equal(compareVersions(veerVersion("Veer 0.14.2"), VEER_DEBUG_FROM) < 0, true);
  assert.equal(compareVersions(veerVersion("Veer 0.15.0"), VEER_DEBUG_FROM) >= 0, true);
});

// ---------- the adapter, with recorded messages ----------
test("veer debug: launch waits for ready, then breakpoints, then start", async () => {
  const f = fake();
  const caps = await f.a.request("initialize");
  assert.deepEqual(caps.exceptionBreakpointFilters.map((x) => x.filter), ["unhandled"]);
  let launched = false;
  const l = f.a.request("launch").then(() => (launched = true));
  await tick();
  assert.equal(launched, false);
  f.feed(READY);
  await l;
  await tick();
  assert.deepEqual(f.names(), ["initialized"]);
  const bp = f.a.request("setBreakpoints", { source: { path: "C:\\games\\goblins\\main.vr" }, breakpoints: [{ line: 2 }, { line: 7 }, { line: 99 }] });
  assert.deepEqual(f.sent[0], { command: "setBreakpoints", file: "C:\\games\\goblins\\main.vr", lines: [2, 7, 99], id: 1 });
  f.feed({ event: "breakpoints", id: 1, file: "C:\\games\\goblins\\main.vr", veerFile: "main.vr", lines: [{ line: 2, at: 4 }, { line: 7, at: 7 }, { line: 99, at: null }] });
  const r = await bp;
  assert.deepEqual(r.breakpoints.map((b) => [b.verified, b.line]), [[true, 4], [true, 7], [false, 99]]);
  await f.a.request("setExceptionBreakpoints", { filters: ["unhandled"] });
  await f.a.request("configurationDone");
  assert.deepEqual(f.sent.at(-1), { command: "start" });
});

test("veer debug: ready before launch is asked still tells the debugger to go on", async () => {
  const f = fake();
  f.feed(READY);
  await f.a.request("launch");
  await tick();
  assert.deepEqual(f.names(), ["initialized"]);
});

test("veer debug: a file outside the program gets breakpoints that can't be placed, saying why", async () => {
  const f = fake();
  f.feed(READY);
  const bp = f.a.request("setBreakpoints", { source: { path: "C:/games/goblins/notes.vr" }, breakpoints: [{ line: 1 }] });
  f.feed({ event: "breakpoints", id: 1, file: "C:/games/goblins/notes.vr", veerFile: null, lines: [{ line: 1, at: null }] });
  const r = await bp;
  assert.equal(r.breakpoints[0].verified, false);
  assert.match(r.breakpoints[0].message, /isn't part of the program/);
});

test("veer debug: paused gives the call stack with Veer's names and full paths", async () => {
  const f = fake("C:/games/goblins");
  f.feed(READY, PAUSED);
  assert.deepEqual(f.events.at(-1), ["stopped", { reason: "breakpoint", threadId: 1, allThreadsStopped: true }]);
  const st = await f.a.request("stackTrace", { threadId: 1 });
  assert.deepEqual(st.stackFrames.map((x) => [x.id, x.name, x.source.path, x.line]), [
    [0, "Goblin.hit", "C:/games/goblins/enemies.vr", 4],
    [1, "the top of the file", "C:/games/goblins/main.vr", 7],
  ]);
  assert.deepEqual((await f.a.request("threads")).threads, [{ id: 1, name: "Veer" }]);
});

test("veer debug: paused between frames has one frame with no file, whose scopes are the top names", async () => {
  const f = fake();
  f.feed(READY, { event: "paused", reason: "pause", file: null, line: null, frames: [] });
  const st = await f.a.request("stackTrace", { threadId: 1 });
  assert.equal(st.stackFrames.length, 1);
  assert.equal(st.stackFrames[0].id, BETWEEN);
  assert.equal(st.stackFrames[0].source, undefined);
  const sc = f.a.request("scopes", { frameId: BETWEEN });
  assert.deepEqual(f.sent.at(-1), { command: "values", frame: null, id: 1 });
  f.feed({ event: "values", id: 1, frame: null, scopes: [{ name: "top", values: [{ name: "lives", type: "int", value: "3" }] }] });
  assert.deepEqual((await sc).scopes.map((s) => s.name), ["top"]);
});

test("veer debug: the three scopes, and values with something inside opened a page at a time", async () => {
  const f = fake();
  f.feed(READY, PAUSED);
  const sc = f.a.request("scopes", { frameId: 0 });
  f.feed({ event: "values", id: 1, frame: 0, scopes: [
    { name: "variables", values: [{ name: "damage", type: "int", value: "3" }] },
    { name: "this", values: [{ name: "state", type: "Mood", value: "Calm" }, { name: "stateTime", type: "float", value: "2.5" }, { name: "hp", type: "int", value: "10" }] },
    { name: "top", values: [
      { name: "g", type: "Goblin", value: "Goblin { hp: 10 }", ref: 2, count: 1 },
      { name: "scores", type: "Array(int)", value: "[3, 8, …]", ref: 3, count: 100000 },
      { name: "hero", type: "string", value: "\"Grub\"" }] }] });
  const scopes = (await sc).scopes;
  assert.deepEqual(scopes.map((s) => s.name), ["variables", "this", "top"]);
  const top = await vars(f.a, scopes[2].variablesReference);
  assert.deepEqual(top.map((v) => [v.name, v.type, v.value, v.variablesReference > 0]), [
    ["g", "Goblin", "Goblin { hp: 10 }", true], ["scores", "Array(int)", "[3, 8, …]", true], ["hero", "string", "\"Grub\"", false]]);
  // 100,000 items: ten ranges, asking Veer for nothing.
  const sent = f.sent.length;
  const ranges = await vars(f.a, top[1].variablesReference);
  assert.equal(f.sent.length, sent);
  assert.deepEqual(ranges.map((r) => r.name).slice(0, 2), ["[0 … 9999]", "[10000 … 19999]"]);
  const inner = await vars(f.a, ranges[9].variablesReference);
  assert.equal(inner.length, 100);
  assert.equal(inner[99].name, "[99900 … 99999]");
  // A range of 100: one expand, from where it starts.
  const page = vars(f.a, inner[99].variablesReference);
  assert.deepEqual(f.sent.at(-1), { command: "expand", ref: 3, from: 99900, count: 100, id: 2 });
  f.feed({ event: "values", id: 2, ref: 3, from: 99900, total: 100000, values: [{ name: "99900", type: "int", value: "5" }] });
  assert.deepEqual((await page).map((v) => [v.name, v.value]), [["99900", "5"]]);
  // A module's fields: one expand.
  const fields = vars(f.a, top[0].variablesReference);
  assert.deepEqual(f.sent.at(-1), { command: "expand", ref: 2, from: 0, count: 1, id: 3 });
  f.feed({ event: "values", id: 3, ref: 2, from: 0, total: 1, values: [{ name: "hp", type: "int", value: "10" }] });
  assert.deepEqual((await fields).map((v) => v.name), ["hp"]);
});

test("veer debug: names are looked up for hover and watches; anything else says Veer can't yet", async () => {
  const f = fake();
  f.feed(READY, PAUSED);
  const sc = f.a.request("scopes", { frameId: 0 });
  f.feed({ event: "values", id: 1, frame: 0, scopes: [
    { name: "variables", values: [{ name: "damage", type: "int", value: "3" }] },
    { name: "this", values: [{ name: "hp", type: "int", value: "10" }] },
    { name: "top", values: [{ name: "g", type: "Goblin", value: "Goblin { hp: 10 }", ref: 2, count: 1 }] }] });
  await sc;
  assert.equal((await f.a.request("evaluate", { expression: "damage" })).result, "3");
  assert.equal((await f.a.request("evaluate", { expression: "this.hp" })).result, "10");
  const field = f.a.request("evaluate", { expression: "g.hp" });
  await tick();
  f.feed({ event: "values", id: 2, ref: 2, from: 0, total: 1, values: [{ name: "hp", type: "int", value: "10" }] });
  assert.deepEqual(await field, { result: "10", type: "int", variablesReference: 0 });
  await assert.rejects(f.a.request("evaluate", { expression: "damage + 1" }), (e) => e.message === VEER_NO_EVAL);
  await assert.rejects(f.a.request("evaluate", { expression: "nobody" }), /There's no nobody here/);
  await assert.rejects(f.a.request("evaluate", { expression: "damage.x" }), /has nothing called x/);
});

test("veer debug: self (Veer 0.21) looks in the module's own values, as this. did; plain self is the module", async () => {
  const f = fake();
  f.feed(READY, PAUSED);
  const sc = f.a.request("scopes", { frameId: 0 });
  f.feed({ event: "values", id: 1, frame: 0, scopes: [
    { name: "variables", values: [{ name: "hp", type: "int", value: "3" }] },
    { name: "this", values: [{ name: "state", type: "Mood", value: "Calm" }, { name: "hp", type: "int", value: "10" }, { name: "rage", type: "int", value: "1" }] },
    { name: "top", values: [] }] });
  await sc;
  assert.equal((await f.a.request("evaluate", { expression: "self.hp" })).result, "10", "the field, not the method's value called hp");
  assert.equal((await f.a.request("evaluate", { expression: "this.hp" })).result, "10", "this. still works");
  assert.equal((await f.a.request("evaluate", { expression: "hp" })).result, "3", "hp alone is the method's value, as in Veer");
  const self = await f.a.request("evaluate", { expression: "self" });
  assert.equal(self.result, "Goblin { hp: 10, rage: 1 }");
  assert.equal(self.type, "Goblin");
  assert.deepEqual((await vars(f.a, self.variablesReference)).map((v) => v.name), ["state", "hp", "rage"]);
  assert.equal((await f.a.request("evaluate", { expression: " self " })).result, "Goblin { hp: 10, rage: 1 }");
  await assert.rejects(f.a.request("evaluate", { expression: "self.mana" }), /There's no mana here/);
});

test("veer debug: self outside a module's own code says so", async () => {
  const f = fake();
  f.feed(READY, PAUSED);
  const sc = f.a.request("scopes", { frameId: 1 });
  f.feed({ event: "values", id: 1, frame: 1, scopes: [{ name: "variables", values: [] }, { name: "top", values: [{ name: "g", type: "Goblin", value: "Goblin { hp: 10 }", ref: 2, count: 1 }] }] });
  await sc;
  await assert.rejects(f.a.request("evaluate", { expression: "self" }), /There's no self here: the code paused isn't a module's own code/);
  await assert.rejects(f.a.request("evaluate", { expression: "self.hp" }), /There's no self here/);
});

test("veer debug: static fields (Veer 0.17) are in top as Goblin.count, and found by that name or by count alone in Goblin's code", async () => {
  const f = fake();
  f.feed(READY, PAUSED);
  const sc = f.a.request("scopes", { frameId: 0 });
  f.feed({ event: "values", id: 1, frame: 0, scopes: [
    { name: "variables", values: [{ name: "damage", type: "int", value: "3" }] },
    { name: "this", values: [{ name: "hp", type: "int", value: "10" }] },
    { name: "top", values: [{ name: "g", type: "Goblin", value: "Goblin { hp: 10 }", ref: 2, count: 1 },
      { name: "Goblin.count", type: "int", value: "2" }, { name: "Crate.count", type: "int", value: "5" }] }] });
  const top = await vars(f.a, (await sc).scopes[2].variablesReference);
  assert.deepEqual(top.slice(1).map((v) => [v.name, v.type, v.value, v.variablesReference]), [["Goblin.count", "int", "2", 0], ["Crate.count", "int", "5", 0]]);
  assert.equal((await f.a.request("evaluate", { expression: "Goblin.count" })).result, "2");
  assert.equal((await f.a.request("evaluate", { expression: "Crate.count" })).result, "5");
  assert.equal((await f.a.request("evaluate", { expression: "count" })).result, "2", "paused in Goblin.hit: Goblin's own count");
  await assert.rejects(f.a.request("evaluate", { expression: "Troll.count" }), /There's no Troll here/);
  assert.equal((await f.a.request("evaluate", { expression: "damage" })).result, "3", "a plain name is still found as before");
});

test("veer debug: a problem that stopped the whole program (Veer 0.17's \"stopped\") says so, as veer run does", () => {
  const f = fake();
  f.feed(READY,
    { event: "problem", file: "main.vr", line: 3, message: "n is nothing", stopped: true },
    { event: "problem", file: "main.vr", line: 5, message: "carried on", stopped: false },
    { event: "problem", file: "main.vr", line: 6, message: "an older Veer" });
  assert.deepEqual(f.events.map(([, b]) => b.output), ["main.vr, line 3: n is nothing\nThe program stopped.\n", "main.vr, line 5: carried on\n", "main.vr, line 6: an older Veer\n"]);
});

test("veer debug: stepping and going on send Veer's commands, and forget the old values", async () => {
  const f = fake();
  f.feed(READY, PAUSED);
  for (const [dap, veer] of [["next", "stepOver"], ["stepIn", "stepInto"], ["stepOut", "stepOut"], ["continue", "continue"]]) {
    f.feed(PAUSED);
    await f.a.request(dap, { threadId: 1 });
    assert.deepEqual(f.sent.at(-1), { command: veer });
    assert.equal(f.a.refs.size, 0);
  }
  // Not paused: nothing is sent.
  const n = f.sent.length;
  await f.a.request("next", { threadId: 1 });
  assert.equal(f.sent.length, n);
  await f.a.request("pause", { threadId: 1 });
  assert.deepEqual(f.sent.at(-1), { command: "pause" });
  f.feed({ event: "continued" }, { event: "waiting", file: "tasks.vr", line: 3 });
  assert.deepEqual(f.events.slice(-2).map(([n]) => n), ["continued", "veerWaiting"]);
  assert.equal(f.events.at(-1)[1].path, "C:/games/goblins/tasks.vr");
});

test("veer debug: output, problems and the end, as the debugger's events", () => {
  const f = fake();
  f.feed(READY,
    { event: "output", text: "hi\n" },
    { event: "problem", file: "prob.vr", line: 5, message: "n is nothing" },
    { event: "error", message: "Veer doesn't know the command \"bogus\"." },
    { event: "ended", code: 1, stopped: false });
  assert.deepEqual(f.events, [
    ["output", { category: "stdout", output: "hi\n" }],
    ["output", { category: "stderr", output: "prob.vr, line 5: n is nothing\n" }],
    ["output", { category: "console", output: "Veer: Veer doesn't know the command \"bogus\".\n" }],
    ["exited", { exitCode: 1 }],
    ["terminated", { stopped: false }],
  ]);
});

test("veer debug: a problem pauses with its message, or goes straight on when pausing is turned off", async () => {
  const problem = { event: "paused", reason: "problem", file: "prob.vr", line: 5, message: "n is nothing, so 1 can't be added to it.", frames: [{ id: 0, name: "go", kind: "method", module: null, file: "prob.vr", line: 5 }] };
  const on = fake();
  on.feed(READY, problem);
  assert.deepEqual(on.events.at(-1), ["stopped", { reason: "problem", threadId: 1, allThreadsStopped: true, description: problem.message, text: problem.message }]);
  const off = fake();
  off.feed(READY);
  await off.a.request("setExceptionBreakpoints", { filters: [] });
  off.feed(problem);
  assert.equal(off.names().includes("stopped"), false);
  assert.deepEqual(off.sent.at(-1), { command: "continue" });
});

test("veer debug: mistakes are written like veer run's, and nothing runs", () => {
  const f = fake();
  f.feed(READY, { event: "mistakes", mistakes: [{ kind: "mistake", file: "bad.vr", line: 1, column: 8, message: "`x` is an `int`." }] }, { event: "ended", code: 1, stopped: false });
  assert.deepEqual(f.events.filter(([n]) => n === "output").map(([, b]) => b.output), ["bad.vr, line 1: `x` is an `int`.\n", "Nothing was run.\n"]);
  assert.ok(f.names().includes("veerMistakes"));
  assert.ok(f.names().includes("terminated"));
});

test("veer debug: Veer's error for a question rejects it, in Veer's words", async () => {
  const f = fake();
  f.feed(READY, PAUSED);
  const sc = f.a.request("scopes", { frameId: 0 });
  f.feed({ event: "error", id: 1, message: "values can only be asked for while the program is paused." });
  await assert.rejects(sc, /only be asked for while the program is paused/);
});

test("veer debug: Veer ending before ready (an older Veer) fails the launch with the update message", async () => {
  const f = fake();
  const l = f.a.request("launch");
  f.feed("Veer doesn't know `--debug` after `veer run`.", "", "Veer, a game-first scripting language.");
  f.a.exited("");
  await assert.rejects(l, (e) => e.message === VEER_DEBUG_UPDATE);
  assert.deepEqual(f.exits, [VEER_DEBUG_UPDATE]);
});

test("veer debug: lines that aren't messages, and messages it doesn't know, are passed over", () => {
  const f = fake();
  f.feed(READY, "not json", "[1,2]", "null", { event: "somethingNew", x: 1 }, { event: "started" }, { nothing: true });
  assert.deepEqual(f.names(), []);
  // Random lines never throw.
  for (let i = 0; i < 500; i++) {
    const s = Array.from({ length: (i * 7) % 40 }, (_, j) => String.fromCharCode(32 + ((i * 31 + j * 17) % 95))).join("");
    f.a.receive(s);
    f.a.receive(JSON.stringify({ event: ["paused", "values", "ended", "output", "breakpoints"][i % 5], id: i % 3, frames: i % 2 ? null : [] }));
  }
});

test("veer debug: stop asks Veer to stop and waits for it to end", async () => {
  const f = fake();
  f.feed(READY);
  const s = f.a.request("disconnect", { terminateDebuggee: true });
  assert.deepEqual(f.sent.at(-1), { command: "stop" });
  f.feed({ event: "ended", code: 1, stopped: true });
  await s;
  assert.deepEqual(f.events.at(-1), ["terminated", { stopped: true }]);
});

// ---------- with the real veer run --debug ----------
const VEER = process.env.VEER || "veer";
const version = veerVersion(spawnSync(VEER, ["--version"], { encoding: "utf8" }).stdout || "");
const skip = version && compareVersions(version, VEER_DEBUG_FROM) >= 0 ? false : "Veer 0.15 or newer isn't installed here (set VEER to its path to run this)";
const FIX = fileURLToPath(new URL("./fixtures/veer-debug/", import.meta.url)).replace(/[\\/]$/, "");

const children = [];
after(() => { for (const c of children) c.kill(); });
/** Runs veer run --debug as Ledger does, with the adapter in between; events wait to be taken. */
function real(dir, file, extra = []) {
  const child = spawn(VEER, ["run", "--debug", ...extra, file], { cwd: dir });
  children.push(child);
  const queue = [], wanted = [];
  let err = "";
  const push = (n, b) => {
    const i = wanted.findIndex((w) => w.name === n);
    if (i >= 0) wanted.splice(i, 1)[0].resolve(b); else queue.push([n, b]);
  };
  const a = new VeerAdapter({ cwd: dir, send: (o) => child.stdin.write(JSON.stringify(o) + "\n"), on: { event: push, exit: (w) => push("exit", w) } });
  createInterface({ input: child.stdout }).on("line", (l) => a.receive(l));
  child.stderr.on("data", (d) => (err += d));
  child.on("close", () => a.exited(err));
  child.stdin.on("error", () => {});
  const output = () => queue.filter(([n]) => n === "output").map(([, b]) => b.output).join("");
  const next = (name, ms = 20000) => {
    const i = queue.findIndex(([n]) => n === name);
    if (i >= 0) return Promise.resolve(queue.splice(i, 1)[0][1]);
    return new Promise((resolve, reject) => {
      const w = { name, resolve };
      wanted.push(w);
      setTimeout(() => { const j = wanted.indexOf(w); if (j >= 0) { wanted.splice(j, 1); reject(new Error(`no ${name} from veer; got ${queue.map(([n]) => n).join(", ")}`)); } }, ms).unref();
    });
  };
  const allOutput = async () => { await next("terminated"); return output(); };
  const launch = async (bps = {}, filters = ["unhandled"]) => {
    await a.request("initialize");
    await a.request("launch");
    await next("initialized");
    const answers = {};
    for (const [f, lines] of Object.entries(bps)) answers[f] = (await a.request("setBreakpoints", { source: { path: join(dir, f) }, breakpoints: lines.map((line) => ({ line })) })).breakpoints;
    await a.request("setExceptionBreakpoints", { filters });
    await a.request("configurationDone");
    return answers;
  };
  return { a, child, next, launch, allOutput, output };
}

test("with veer: breakpoints before the start, moved off a comment and in another file; stack, scopes and stepping", { skip, timeout: 60000 }, async () => {
  const s = real(FIX, "main.vr");
  const bps = await s.launch({ "main.vr": [3], "enemies.vr": [4] });
  assert.deepEqual(bps["main.vr"].map((b) => [b.verified, b.line]), [[true, 4]]); // the comment's breakpoint went to line 4
  assert.deepEqual(bps["enemies.vr"].map((b) => [b.verified, b.line]), [[true, 4]]);
  assert.equal((await s.next("stopped")).reason, "breakpoint");
  let st = await s.a.request("stackTrace", { threadId: 1 });
  assert.equal(st.stackFrames[0].line, 4);
  assert.equal(st.stackFrames[0].source.path, FIX.replace(/\\/g, "/") + "/main.vr");
  await s.a.request("continue", { threadId: 1 });
  await s.next("continued");
  assert.equal((await s.next("stopped")).reason, "breakpoint");
  st = await s.a.request("stackTrace", { threadId: 1 });
  assert.deepEqual(st.stackFrames.map((f) => [f.name, f.source.path.split("/").pop(), f.line]), [["Goblin.hit", "enemies.vr", 4], ["the top of the file", "main.vr", 7]]);
  // In Goblin.hit: its fields under this.
  const sc = (await s.a.request("scopes", { frameId: 0 })).scopes;
  assert.deepEqual(sc.map((x) => x.name), ["variables", "this", "top"]);
  const self = await vars(s.a, sc[1].variablesReference);
  assert.deepEqual(self.filter((v) => v.name === "hp").map((v) => [v.type, v.value]), [["int", "3"]]);
  // From main.vr's frame: the 100,000-item array, a range at a time.
  const top = (await s.a.request("scopes", { frameId: 1 })).scopes.find((x) => x.name === "top");
  const big = (await vars(s.a, top.variablesReference)).find((v) => v.name === "big");
  assert.equal(big.indexedVariables, 100000);
  const t0 = Date.now();
  const tens = await vars(s.a, big.variablesReference);
  assert.equal(tens.length, 10);
  const hundreds = await vars(s.a, tens[9].variablesReference);
  const items = await vars(s.a, hundreds[99].variablesReference);
  assert.deepEqual(items.slice(-1).map((v) => [v.name, v.value]), [["99999", "99999"]]);
  assert.equal(items.length, 100);
  assert.ok(Date.now() - t0 < 5000, "opening the big array took too long");
  assert.equal((await s.a.request("evaluate", { expression: "g.hp" })).result, "3");
  // Step over inside the method, then out of it.
  await s.a.request("next", { threadId: 1 });
  assert.equal((await s.next("stopped")).reason, "step");
  assert.equal((await s.a.request("stackTrace", {})).stackFrames[0].line, 5);
  await s.a.request("stepOut", { threadId: 1 });
  await s.next("stopped");
  assert.deepEqual((await s.a.request("stackTrace", {})).stackFrames.map((f) => [f.name, f.line]), [["the top of the file", 8]]);
  await s.a.request("continue", { threadId: 1 });
  assert.equal((await s.next("exited")).exitCode, 0);
  assert.equal(await s.allOutput(), "hit 2\ndone 100000\n");
});

test("with veer: breakpoints set while it runs, and pause", { skip, timeout: 60000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "ledger-veer-debug-"));
  try {
    writeFileSync(join(dir, "main.vr"), "int n: 0;\nloop {\n    n +: 1;\n}\nend\n");
    const s = real(dir, "main.vr");
    await s.launch();
    await s.a.request("pause", { threadId: 1 });
    assert.equal((await s.next("stopped")).reason, "pause");
    await s.a.request("continue", { threadId: 1 });
    await s.next("continued");
    const bp = await s.a.request("setBreakpoints", { source: { path: join(dir, "main.vr") }, breakpoints: [{ line: 3 }] });
    assert.equal(bp.breakpoints[0].verified, true);
    assert.equal((await s.next("stopped")).reason, "breakpoint");
    const sc = (await s.a.request("scopes", { frameId: 0 })).scopes;
    const n = (await vars(s.a, sc.find((x) => x.name === "top").variablesReference)).find((v) => v.name === "n");
    assert.equal(n.type, "int");
    await s.a.request("disconnect", { terminateDebuggee: true });
    assert.deepEqual(await s.next("terminated"), { stopped: true });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("with veer: stepping over a wait says it's waiting, then pauses on the next line", { skip, timeout: 60000 }, async () => {
  const s = real(FIX, "tasks.vr", ["--step", "0.016"]);
  await s.launch({ "tasks.vr": [3] });
  await s.next("stopped");
  await s.a.request("next", { threadId: 1 });
  const w = await s.next("veerWaiting");
  assert.equal(w.line, 3);
  await s.next("stopped");
  assert.equal((await s.a.request("stackTrace", {})).stackFrames[0].line, 4);
  await s.a.request("continue", { threadId: 1 });
  assert.equal(await s.allOutput(), "before 1\nother\nafter 1\nend\n");
});

test("with veer: a problem pauses with its message; with pausing turned off it only shows, as with Run", { skip, timeout: 60000 }, async () => {
  const s = real(FIX, "problem.vr");
  await s.launch();
  const p = await s.next("stopped");
  assert.equal(p.reason, "problem");
  assert.match(p.description, /n is nothing/);
  const sc = (await s.a.request("scopes", { frameId: 0 })).scopes;
  const locals = await vars(s.a, sc[0].variablesReference);
  assert.deepEqual(locals.map((v) => [v.name, v.value]).sort(), [["n", "nothing"], ["x", "2"]]);
  await s.a.request("continue", { threadId: 1 });
  const out = await s.allOutput();
  assert.match(out, /^caught\nproblem\.vr, line 3: n is nothing/);
  assert.match(out, /carried on\n$/);

  const quiet = real(FIX, "problem.vr");
  await quiet.launch({}, []);
  assert.match(await quiet.allOutput(), /problem\.vr, line 3: n is nothing[^\n]*\ncarried on\n$/);
});

test("with veer: static fields show in top as Goblin.count", { skip: version && compareVersions(version, "0.17.0") >= 0 ? false : "Veer 0.17 or newer isn't installed here", timeout: 60000 }, async () => {
  const s = real(FIX, "statics.vr");
  await s.launch({ "statics.vr": [14] });
  await s.next("stopped");
  const sc = (await s.a.request("scopes", { frameId: 0 })).scopes;
  const top = await vars(s.a, sc.find((x) => x.name === "top").variablesReference);
  assert.deepEqual(top.filter((v) => v.name === "Goblin.count").map((v) => [v.type, v.value, v.variablesReference]), [["int", "2", 0]]);
  assert.equal((await s.a.request("evaluate", { expression: "Goblin.count" })).result, "2");
  await s.a.request("continue", { threadId: 1 });
  assert.equal(await s.allOutput(), "2\n");
});

test("with veer: a strict; program's problem says the program stopped, as veer run does", { skip: version && compareVersions(version, "0.17.0") >= 0 ? false : "Veer 0.17 or newer isn't installed here", timeout: 60000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "ledger-veer-debug-"));
  try {
    writeFileSync(join(dir, "main.vr"), "strict;\nint n: nothing;\nprint(n + 1);\nprint(\"not reached\");\nend\n");
    const s = real(dir, "main.vr");
    await s.launch({}, []);
    const out = await s.allOutput();
    assert.match(out, /^main\.vr, line 3: n is nothing[^\n]*\nThe program stopped\.\n$/);
    const plain = spawnSync(VEER, ["run", "main.vr"], { cwd: dir, encoding: "utf8" });
    assert.equal(out, plain.stdout + plain.stderr);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("with veer: a program with mistakes shows them like Run, and nothing runs", { skip, timeout: 60000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "ledger-veer-debug-"));
  try {
    writeFileSync(join(dir, "bad.vr"), "int x: \"a\";\nend\n");
    const s = real(dir, "bad.vr");
    await s.launch();
    await s.next("veerMistakes");
    assert.equal((await s.next("exited")).exitCode, 1);
    assert.match(await s.allOutput(), /^bad\.vr, line 1: .*\nNothing was run\.\n$/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("with veer: paused in Goblin.hit, self.hp and self are looked up in the module's own values", { skip, timeout: 60000 }, async () => {
  const s = real(FIX, "main.vr");
  await s.launch({ "enemies.vr": [4] });
  assert.equal((await s.next("stopped")).reason, "breakpoint");
  await s.a.request("stackTrace", { threadId: 1 });
  await s.a.request("scopes", { frameId: 0 });
  assert.equal((await s.a.request("evaluate", { expression: "self.hp", frameId: 0 })).result, "3");
  const self = await s.a.request("evaluate", { expression: "self", frameId: 0 });
  assert.match(self.result, /^Goblin \{ .*hp: 3.* \}$/);
  assert.ok(self.variablesReference > 0);
  await s.a.request("continue", { threadId: 1 });
  assert.match(await s.allOutput(), /done 100000/);
});
