// Debugging Cas files. Cas 0.15's `cas run --debug` speaks its own small language: one JSON
// message to a line on its standard input and output (Cas's docs/debug-json.md). Ledger's
// debugger (debugger.js) speaks the Debug Adapter Protocol, as codelldb and netcoredbg do, so this
// adapter sits between them: it takes the debugger's requests (setBreakpoints, stackTrace,
// variables, next…) and answers them from Cas's messages, and turns Cas's messages into the
// debugger's events (stopped, continued, output…). With Cas 0.16, it also puts new code into the
// program while it runs (`reload`, see casreload.js), and tells the debugger where Cas put the
// breakpoints in the new code. Nothing here knows about Tauri: `send` writes a
// message to Cas, and `receive` is given each line Cas writes, so the tests drive it directly.

import { compareVersions } from "./cas.js";
import { CAS_RELOAD_FROM, CAS_RELOAD_UPDATE, CAS_NOTHING_RUNNING } from "./casreload.js";

/** The first Cas with `cas run --debug`. */
export const CAS_DEBUG_FROM = "0.15.0";
/** What an older Cas gets. */
export const CAS_DEBUG_UPDATE = "Debugging Cas files needs Cas 0.15 or newer. Update Cas in Settings › Cas, then press Shift F9 again.";
/** Cas can't work out expressions while paused yet, only show the values that are there. */
export const CAS_NO_EVAL = "Cas can't work out expressions while paused yet. Plain names (and their fields, like hero.hp) can be looked at here; everything else is in Variables.";

/** How many values are fetched at once; a bigger array is split into ranges of this many. */
export const PAGE = 100;
/** The one thread a Cas program has, as far as the debugger is concerned. */
const THREAD = 1;
/** The frame used when the program pauses between frames, with no code running. */
export const BETWEEN = -1;

/** Cas's answers to `reload`. */
const RELOAD_EVENTS = new Set(["reloaded", "reloadMistakes", "reloadWaiting"]);

const isAbs = (p) => /^([A-Za-z]:)?[\\/]/.test(p);
const slashes = (p) => String(p).replace(/\\/g, "/");

/** Cas's name for a file (from where cas started) as a full path, with / between folders. */
export function casPath(cwd, file) {
  if (!file) return null;
  const f = slashes(file);
  if (isAbs(f)) return f;
  return slashes(cwd).replace(/\/$/, "") + "/" + f.replace(/^\.\//, "");
}

/** A problem or mistake written as `cas run` writes it, so the output links to the line. */
export function problemText(file, line, message) {
  return file ? `${slashes(file)}${line != null ? `, line ${line}` : ""}: ${message}` : String(message);
}

/**
 * The pieces a value with `count` things inside is shown in: up to PAGE things are fetched as they
 * are; more are split into ranges ([0 … 99], [100 … 199]), and ranges of ranges when there are
 * more than PAGE ranges, so opening a 100,000-item array asks Cas for nothing until a range of at
 * most PAGE is opened. Gives [{ from, count }] for the ranges, or null when it's one page.
 */
export function rangesOf(from, count) {
  if (count <= PAGE) return null;
  let size = PAGE;
  while (Math.ceil(count / size) > PAGE) size *= PAGE;
  const out = [];
  for (let at = 0; at < count; at += size) out.push({ from: from + at, count: Math.min(size, count - at) });
  return out;
}

/** The debugger's reason for a pause. */
const REASONS = { breakpoint: "breakpoint", step: "step", pause: "pause", problem: "problem" };

export class CasAdapter {
  /**
   * send(obj): writes a message to Cas. on: { event(name, body), exit(why) }.
   * cwd: the folder cas was started in, where Cas's file names start from.
   */
  constructor({ send, on, cwd }) {
    this.sendRaw = send;
    this.on = on;
    this.cwd = cwd;
    this.alive = true;
    this.ready = false;
    this.ended = false;
    this.pauseOnProblems = true;
    this.seq = 0;
    this.waits = new Map(); // id -> { resolve, reject }
    this.notJson = []; // what an older Cas wrote instead (its usage text)
    this.paused = null;
    this.refs = new Map(); // the debugger's variablesReference -> what it opens
    this.nextRef = 1;
    this.scopeValues = []; // the selected frame's scopes, for looking names up
    this.launched = null;
    this.started = false;
  }

  /** Whether this Cas can take new code while it runs (0.16 and newer). */
  get reloadable() { return !!this.cas && compareVersions(this.cas, CAS_RELOAD_FROM) >= 0; }

  /**
   * Puts new code into the program (Cas 0.16): `files` maps a file to its text not saved yet.
   * Gives Cas's first answer (reloaded, reloadMistakes, or reloadWaiting while paused); every
   * answer also comes to the debugger as a `casReload` event, the later `reloaded` too.
   */
  reload(files = {}) {
    if (!this.alive || !this.started || this.ended) return Promise.reject(new Error(CAS_NOTHING_RUNNING));
    if (!this.reloadable) return Promise.reject(new Error(CAS_RELOAD_UPDATE));
    return this.ask({ command: "reload", ...(Object.keys(files).length ? { files } : {}) }, 120000);
  }

  send(obj) { if (this.alive) this.sendRaw(obj); }

  /** Sends a message that Cas answers with its id, and waits for the answer. */
  ask(obj, timeoutMs = 15000) {
    if (!this.alive) return Promise.reject(new Error("The Cas program has ended."));
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.waits.set(id, { resolve, reject });
      if (timeoutMs) setTimeout(() => { if (this.waits.delete(id)) reject(new Error("Cas took too long to answer.")); }, timeoutMs).unref?.();
      this.send({ ...obj, id });
    });
  }

  initialized() { setTimeout(() => this.on.event("initialized", {}), 0); }

  ref(what) { const r = this.nextRef++; this.refs.set(r, what); return r; }
  forget() { this.refs.clear(); this.scopeValues = []; }

  // ---------- the debugger's requests ----------

  async request(command, args = {}) {
    switch (command) {
      case "initialize":
        return {
          supportsConfigurationDoneRequest: true,
          // Cas pauses on a problem that's about to stop a piece of code: an "unhandled" one, as
          // a try catches the others. Settings › Debugging › Pause on exceptions turns it off.
          exceptionBreakpointFilters: [{ filter: "unhandled", label: "Problems that stop the code", default: true }],
          supportsEvaluateForHovers: true,
        };
      case "launch":
        // Answered once Cas has read the program and said `ready`; then the debugger is told it
        // can set its breakpoints ("initialized"), a moment later, so it's listening by then.
        if (this.ready) { this.initialized(); return {}; }
        return new Promise((resolve, reject) => (this.launched = { resolve, reject }));
      case "setExceptionBreakpoints":
        this.pauseOnProblems = (args.filters || []).length > 0;
        return {};
      case "configurationDone":
        this.send({ command: "start" });
        return {};
      case "setBreakpoints": return this.setBreakpoints(args);
      case "threads": return { threads: [{ id: THREAD, name: "Cas" }] };
      case "stackTrace": return { stackFrames: this.stackFrames(), totalFrames: this.stackFrames().length };
      case "scopes": return this.scopes(args.frameId);
      case "variables": return { variables: await this.variables(args.variablesReference) };
      case "continue": this.go("continue"); return { allThreadsContinued: true };
      case "next": this.go("stepOver"); return {};
      case "stepIn": this.go("stepInto"); return {};
      case "stepOut": this.go("stepOut"); return {};
      case "pause": this.send({ command: "pause" }); return {};
      case "evaluate": return this.evaluate(String(args.expression || "").trim());
      case "disconnect": case "terminate": return this.stop();
      default: throw new Error(`Cas's debugger doesn't do ${command}.`);
    }
  }

  go(command) {
    if (!this.paused) return;
    this.paused = null;
    this.forget();
    this.send({ command });
  }

  async stop() {
    if (this.ended || !this.alive) return {};
    const done = new Promise((r) => (this.onEnded = r));
    this.send({ command: "stop" });
    await Promise.race([done, new Promise((r) => setTimeout(r, 2000).unref?.())]);
    return {};
  }

  async setBreakpoints(args) {
    const path = args.source?.path || "";
    const asked = (args.breakpoints || []).map((b) => b.line);
    const r = await this.ask({ command: "setBreakpoints", file: path, lines: asked });
    // Cas answers each line asked for with where the breakpoint really went (`at`): a blank
    // line or a comment moves it down to the next line with code, and `null` means nowhere.
    const at = new Map((r.lines || []).map((l) => [l.line, l.at]));
    return {
      breakpoints: asked.map((line) => {
        const where = r.casFile == null ? null : at.has(line) ? at.get(line) : line;
        return where == null
          ? { verified: false, line, message: r.casFile == null ? "This file isn't part of the program being debugged." : "There's no code on or below this line." }
          : { verified: true, line: where };
      }),
    };
  }

  stackFrames() {
    const p = this.paused;
    if (!p) return [];
    // Paused between frames (the game was only waiting): no code is running, but the names at the
    // top of each file can still be looked at.
    if (!p.frames?.length) return [{ id: BETWEEN, name: "between frames (no code is running)", line: 0, column: 0 }];
    return p.frames.map((f) => {
      const path = casPath(this.cwd, f.file);
      return { id: f.id, name: f.name, line: f.line || 0, column: 1, kind: f.kind, module: f.module, ...(path ? { source: { path, name: path.split("/").pop() } } : {}) };
    });
  }

  async scopes(frameId) {
    const r = await this.ask({ command: "values", frame: frameId == null || frameId === BETWEEN ? null : frameId });
    this.scopeValues = r.scopes || [];
    this.scopeModule = this.paused?.frames?.find((f) => f.id === frameId)?.module ?? null;
    return { scopes: this.scopeValues.map((s) => ({ name: s.name, variablesReference: this.ref({ values: s.values || [] }), expensive: false })) };
  }

  /** A Cas value as the debugger shows it. */
  variable(v) {
    const inside = v.ref != null;
    return {
      name: String(v.name),
      value: String(v.value ?? ""),
      type: v.type || "",
      variablesReference: inside ? this.ref({ casRef: v.ref, from: 0, count: v.count ?? PAGE }) : 0,
      ...(inside && v.count != null ? { indexedVariables: v.count } : {}),
    };
  }

  async variables(reference) {
    const what = this.refs.get(reference);
    if (!what) return [];
    if (what.values) return what.values.map((v) => this.variable(v));
    const { casRef, from, count } = what;
    const ranges = rangesOf(from, count);
    if (ranges) {
      return ranges.map((r) => ({
        name: `[${r.from} … ${r.from + r.count - 1}]`,
        value: `${r.count} items`,
        type: "",
        variablesReference: this.ref({ casRef, from: r.from, count: r.count }),
      }));
    }
    const r = await this.ask({ command: "expand", ref: casRef, from, count: Math.min(count, PAGE) });
    return (r.values || []).map((v) => this.variable(v));
  }

  /**
   * Hover, watches and the debug console. Cas can't work out expressions yet, but a name (and
   * fields after dots: hero.hp, self.hp) can be found among the values already fetched. A static
   * field (Cas 0.17) is in `top` under its module's name, `Goblin.count`: written so, or by its
   * name alone inside its module's own code, as Cas lets it be.
   */
  async evaluate(expr) {
    const parts = expr.split(".").map((s) => s.trim());
    if (!expr || parts.some((p) => !/^[A-Za-z_]\w*$/.test(p))) throw new Error(CAS_NO_EVAL);
    if (!this.paused) throw new Error("Values can only be looked at while the program is paused.");
    const shared = this.staticField(parts);
    if (shared) { const d = this.variable(shared); return { result: d.value, type: d.type, variablesReference: d.variablesReference }; }
    // `self` (Cas 0.21) is the module whose code is paused, whose fields Cas's debugger still
    // sends in the scope named `this`; `this.` is kept for older Cas versions.
    const own = this.scopeValues.find((s) => s.name === "this");
    let list = own?.values;
    let v = null;
    if (parts[0] === "self" || parts[0] === "this") {
      if (!own) throw new Error(`There's no ${parts[0]} here: the code paused isn't a module's own code.`);
      parts.shift();
      if (!parts.length) return this.selfValue(own.values || []);
    } else {
      for (const s of this.scopeValues) { v = (s.values || []).find((x) => x.name === parts[0]); if (v) break; }
      if (!v) throw new Error(`There's no ${parts[0]} here.`);
      parts.shift();
      list = null;
    }
    for (const name of parts) {
      if (!list) {
        if (v?.ref == null) throw new Error(`${v?.name ?? "That"} has nothing called ${name} inside it.`);
        const r = await this.ask({ command: "expand", ref: v.ref, from: 0, count: Math.min(v.count ?? 1000, 1000) });
        list = r.values || [];
      }
      v = list.find((x) => x.name === name);
      if (!v) throw new Error(`There's no ${name} here.`);
      list = null;
    }
    if (!v) throw new Error(CAS_NO_EVAL);
    const d = this.variable(v);
    return { result: d.value, type: d.type, variablesReference: d.variablesReference };
  }

  /** Plain `self`: the paused module, shown as Cas prints one (`Goblin { hp: 4, rage: 1 }`), opening to its fields. */
  selfValue(values) {
    const mod = this.scopeModule || "";
    const fields = values.filter((x) => !/^state(Time|Origin)?$/.test(x.name)).map((x) => `${x.name}: ${x.value ?? ""}`);
    const inside = fields.length ? ` ${fields.slice(0, 6).join(", ")}${fields.length > 6 ? ", …" : ""} ` : " ";
    return { result: `${mod ? mod + " " : ""}{${inside}}`, type: mod, variablesReference: this.ref({ values }) };
  }

  /** A static field among the values fetched: `Goblin.count`, or `count` alone when no other value has that name. */
  staticField(parts) {
    const top = this.scopeValues.find((s) => s.name === "top")?.values || [];
    if (parts.length === 2) return top.find((x) => x.name === parts.join(".")) ?? null;
    if (parts.length !== 1 || this.scopeValues.some((s) => (s.values || []).some((x) => x.name === parts[0]))) return null;
    const mod = this.scopeModule;
    const named = top.filter((x) => String(x.name).endsWith("." + parts[0]));
    return named.find((x) => x.name === `${mod}.${parts[0]}`) ?? (named.length === 1 ? named[0] : null);
  }

  // ---------- Cas's messages ----------

  /** One line Cas wrote. */
  receive(line) {
    let m;
    try { m = JSON.parse(line); } catch { if (!this.ready) this.notJson.push(String(line)); return; }
    if (!m || typeof m !== "object") return;
    const emit = (name, body = {}) => this.on.event(name, body);
    if (RELOAD_EVENTS.has(m.event)) {
      const w = m.id != null && this.waits.get(m.id);
      if (w) { this.waits.delete(m.id); w.resolve(m); }
      emit("casReload", m);
      return;
    }
    // After a reload, Cas puts each file's breakpoints on the new code's lines and says where,
    // as it answers setBreakpoints, but without an id.
    if (m.event === "breakpoints" && m.id == null) {
      const path = casPath(this.cwd, m.casFile || m.file);
      if (path) emit("casBreakpoints", { path, lines: Array.isArray(m.lines) ? m.lines : [] });
      return;
    }
    // An answer to a question (values, expand, setBreakpoints) or a message Cas couldn't follow.
    if (m.id != null && this.waits.has(m.id)) {
      const w = this.waits.get(m.id);
      this.waits.delete(m.id);
      if (m.event === "error") w.reject(new Error(m.message || "Cas couldn't do that."));
      else w.resolve(m);
      return;
    }
    switch (m.event) {
      case "ready":
        this.ready = true;
        this.files = m.files || [];
        this.cas = m.cas;
        if (this.launched) { this.launched.resolve({}); this.launched = null; this.initialized(); }
        break;
      case "mistakes":
        // The program has mistakes, so nothing runs: shown as `cas run` shows them.
        for (const x of m.mistakes || []) emit("output", { category: "stderr", output: problemText(x.file, x.line, x.message) + "\n" });
        emit("output", { category: "stderr", output: "Nothing was run.\n" });
        emit("casMistakes", { mistakes: m.mistakes || [] });
        break;
      case "output":
        emit("output", { category: "stdout", output: String(m.text ?? "") });
        break;
      case "problem":
        // Cas 0.17 says whether the problem stopped the whole program (with `strict;`), and then
        // the output says so, as `cas run` does. An older Cas doesn't say, and nothing is added.
        emit("output", { category: "stderr", output: problemText(m.file, m.line, m.message) + "\n" + (m.stopped === true ? "The program stopped.\n" : "") });
        break;
      case "warning":
        // Cas 0.36: something went wrong that the code carried on from (Json.read given text that
        // doesn't fit). It never pauses and never stops anything: it's shown as `cas run` shows it,
        // and told to the debugger for Problems.
        emit("output", { category: "stderr", output: problemText(m.file, m.line, "Warning: " + (m.message ?? "")) + "\n" });
        emit("casWarning", { file: m.file ?? null, line: Number.isInteger(m.line) ? m.line : null, message: String(m.message ?? ""), path: casPath(this.cwd, m.file) });
        break;
      case "paused":
        // Pause on exceptions turned off: Cas always pauses before a problem stops the code, so
        // it's sent straight on, and the problem is shown in the output as with Run.
        if (m.reason === "problem" && !this.pauseOnProblems) { this.send({ command: "continue" }); break; }
        this.forget();
        this.paused = m;
        emit("stopped", { reason: REASONS[m.reason] || "pause", threadId: THREAD, allThreadsStopped: true, ...(m.message ? { description: m.message, text: m.message } : {}) });
        break;
      case "continued":
        this.paused = null;
        this.forget();
        emit("continued", { threadId: THREAD, allThreadsContinued: true });
        break;
      case "waiting":
        emit("casWaiting", { file: m.file, line: m.line, path: casPath(this.cwd, m.file) });
        break;
      case "error":
        emit("output", { category: "console", output: "Cas: " + (m.message || "couldn't follow a message.") + "\n" });
        break;
      case "ended":
        this.ended = true;
        this.paused = null;
        emit("exited", { exitCode: m.code ?? 0 });
        emit("terminated", { stopped: !!m.stopped });
        this.onEnded?.();
        break;
      case "started":
        this.started = true;
        break;
      default: break; // messages added later
    }
  }

  /** Cas has gone (its output closed). `stderr`: the last lines it wrote there. */
  exited(stderr = "") {
    if (!this.alive) return;
    this.alive = false;
    const why = this.ready ? "" : whyNotStarted(this.notJson.join("\n"), stderr);
    for (const [, w] of this.waits) w.reject(new Error(why || "The Cas program has ended."));
    this.waits.clear();
    if (this.launched) { this.launched.reject(new Error(why)); this.launched = null; }
    this.onEnded?.();
    this.on.exit(why);
  }
}

/** Why Cas ended before it was ready: an older Cas without --debug, or what it said. */
export function whyNotStarted(out, err) {
  const said = [out, err].filter((s) => s && s.trim()).join("\n").trim();
  if (!said || /--debug|doesn't know/i.test(said)) return CAS_DEBUG_UPDATE;
  return said;
}

/**
 * The debugger's answers for a file's breakpoints `on` (those turned on), from where Cas put them
 * after a reload (`lines`: [{ line, at }], `at` null for nowhere). A line Cas didn't mention stays.
 */
export function replacedAnswers(on, lines) {
  const at = new Map((lines || []).filter((l) => l && typeof l.line === "number").map((l) => [l.line, l.at]));
  return on.map((b) => {
    if (!at.has(b.line)) return { verified: b.verified !== false, line: b.line };
    const where = at.get(b.line);
    return where == null ? { verified: false, line: b.line, message: "There's no code on or below this line." } : { verified: true, line: where };
  });
}

/**
 * Breakpoints moved to where Cas really put them. `list`: the file's breakpoints; `on`: the ones
 * sent (those turned on), in order; `answers`: the debugger's answer for each. Gives the new list,
 * or null when none moved. Two that land on the same line become one.
 */
export function movedBreakpoints(list, on, answers) {
  let moved = false;
  const out = [];
  const take = (b) => { const i = out.findIndex((x) => x.line === b.line); if (i < 0) out.push(b); else if (!out[i].enabled && b.enabled) out[i] = b; };
  const sent = new Map(on.map((b, i) => [b, answers[i]]));
  for (const b of list) {
    const a = sent.get(b);
    if (a && a.verified !== false && a.line && a.line !== b.line) { moved = true; take({ ...b, line: a.line, verified: true }); }
    else take(b);
  }
  return moved ? out.sort((a, b) => a.line - b.line) : null;
}
