// Changing a Cas game's code while it runs (Cas 0.16's hot reload, Cas's docs/reload-json.md).
// Run starts the game with `cas run --reload`, which talks as the debugger does: one JSON message
// to a line on its standard input and output. CasRun reads those messages and gives Ledger's
// Output panel exactly what plain `cas run` would have printed, and sends `reload` when Ledger
// asks. The debugger (casdap.js) gets the same answers to `reload` through `cas run --debug`.
// The rest of this file says what a reload did in plain words, for both. Nothing here knows about
// Tauri, so the tests drive it directly.

/** The first Cas with `cas run --reload`. */
export const CAS_RELOAD_FROM = "0.16.0";
/** What an older Cas gets when asked to change the running game. */
export const CAS_RELOAD_UPDATE = "Changing a running game needs Cas 0.16 or newer. Update Cas in Settings › Cas, then run the game again.";
/** Said when there's nothing running to change. */
export const CAS_NOTHING_RUNNING = "No Cas game is running. Start one with Run (F5) or Debug (Shift F9), then save a change.";

/**
 * Whether a program starts with `strict;` (then a problem stops the whole game, as `cas run` says).
 * Only a guess for a Cas older than 0.17: since 0.17 each `problem` message says `"stopped"`.
 */
export function casStrict(text) {
  const code = String(text ?? "").replace(/^﻿/, "").replace(/--[^\n]*/g, "");
  return /^\s*strict\s*;/.test(code);
}

/**
 * One Cas game started by Run with `cas run --reload`. Its messages come in through receive(),
 * one line at a time, and come out through show(text, partial) as the lines plain `cas run` prints,
 * so Run looks exactly as it did: the program's output, its problems (`main.cas, line 4: …`), its
 * mistakes and "Nothing was run.", and "The program stopped." when a problem stopped the whole
 * program (Cas 0.17's `"stopped"` on the problem, or for an older Cas, the program's `strict;`).
 * Cas 0.36's warnings are shown as `cas run` shows them (`main.cas, line 12: Warning: …`), and
 * told to onWarning for Problems: they stop nothing and never count as problems.
 */
export class CasRun {
  /**
   * send(obj): writes a message to Cas. show(text, partial): a line for the Output panel.
   * onReload(message): what a reload did (reloaded, reloadMistakes or reloadWaiting).
   * strict: whether the program starts with `strict;`, used only when Cas doesn't say `"stopped"`.
   * onWarning({ file, line, message }): a warning Cas showed (Cas 0.36), its message without "Warning: ".
   */
  constructor({ send, show, onReload = () => {}, onWarning = () => {}, strict = false }) {
    this.sendRaw = send;
    this.show = show;
    this.onReload = onReload;
    this.onWarning = onWarning;
    this.strict = strict;
    this.ready = false;
    this.started = false;
    this.ended = false;
    this.alive = true;
    this.text = ""; // what the program wrote that hasn't ended its line yet
    this.seq = 0;
    this.waits = new Map(); // id -> { resolve, reject }
  }

  /** Whether a reload can be sent now. */
  get running() { return this.alive && this.started && !this.ended; }

  send(obj) { if (this.alive) this.sendRaw(obj); }

  /** What the program wrote, cut into lines as a terminal shows them; an unfinished line is shown as it is. */
  write(text) {
    this.text += text;
    const lines = this.text.split("\n");
    this.text = lines.pop();
    for (const l of lines) this.show(l.replace(/\r$/, ""), false);
    if (this.text) this.show(this.text, true);
  }

  /** The unfinished line, ended (the program has ended). */
  flush() {
    if (this.text) { const t = this.text; this.text = ""; this.show(t, false); }
  }

  /**
   * Asks Cas to put new code in: `files` maps a file (full path) to its text not saved yet; the
   * rest are read from the disk. Gives Cas's answer: reloaded, reloadMistakes or reloadWaiting.
   */
  reload(files = {}, timeoutMs = 120000) {
    if (!this.running) return Promise.reject(new Error(CAS_NOTHING_RUNNING));
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.waits.set(id, { resolve, reject });
      if (timeoutMs) setTimeout(() => { if (this.waits.delete(id)) reject(new Error("Cas took too long to answer.")); }, timeoutMs).unref?.();
      this.send({ command: "reload", ...(Object.keys(files).length ? { files } : {}), id });
    });
  }

  /** One line Cas wrote. Anything that isn't one of its messages is shown as it is. */
  receive(line) {
    let m = null;
    try { m = JSON.parse(line); } catch {}
    if (!m || typeof m !== "object" || Array.isArray(m) || typeof m.event !== "string") { this.write(String(line) + "\n"); return; }
    const answer = m.id != null && this.waits.get(m.id);
    switch (m.event) {
      case "ready":
        this.ready = true;
        this.files = Array.isArray(m.files) ? m.files : [];
        this.cas = m.cas;
        this.send({ command: "start" });
        break;
      case "started":
        this.started = true;
        break;
      case "output":
        this.write(String(m.text ?? ""));
        break;
      case "problem":
        this.write(problemLine(m.file, m.line, m.message) + "\n" + (problemStopped(m, this.strict) ? "The program stopped.\n" : ""));
        break;
      case "warning":
        // Cas 0.36: something went wrong that the code carried on from. It stops nothing, even with
        // `strict;`, so there's never "The program stopped." after it.
        this.write(warningLine(m.file, m.line, m.message) + "\n");
        try { this.onWarning({ file: typeof m.file === "string" ? m.file : null, line: Number.isInteger(m.line) ? m.line : null, message: String(m.message ?? "") }); } catch (e) { console.error(e); }
        break;
      case "mistakes":
        // As `cas run` shows them: the mistakes (hints are only for Problems), then "Nothing was run."
        this.write((Array.isArray(m.mistakes) ? m.mistakes : []).filter((x) => x && x.kind !== "hint").map((x) => problemLine(x.file, x.line, x.message) + "\n").join("") + "Nothing was run.\n");
        break;
      case "reloaded": case "reloadMistakes": case "reloadWaiting":
        if (answer) { this.waits.delete(m.id); answer.resolve(m); }
        try { this.onReload(m); } catch (e) { console.error(e); }
        break;
      case "error":
        // Cas couldn't follow a message (a reload too early, say): the reload that asked hears why.
        if (answer) { this.waits.delete(m.id); answer.reject(new Error(m.message || "Cas couldn't do that.")); }
        break;
      case "ended":
        this.ended = true;
        this.code = m.code;
        this.flush();
        this.fail("The game has ended.");
        break;
      default: break; // messages added later are passed over
    }
  }

  fail(why) {
    for (const [, w] of this.waits) w.reject(new Error(why));
    this.waits.clear();
  }

  /** Cas has gone (its output closed, or it was stopped). */
  exited() {
    if (!this.alive) return;
    this.alive = false;
    this.flush();
    this.fail("The game has ended.");
  }
}

/**
 * Whether a `problem` message stopped the whole program: Cas 0.17 and newer say so (`"stopped"`);
 * for an older Cas, `strict` (whether the program starts with `strict;`) is the guess.
 */
export function problemStopped(m, strict = false) {
  return typeof m?.stopped === "boolean" ? m.stopped : !!strict;
}

/** A place and a message as `cas run` writes them (`main.cas, line 4: …`), which the output links to its line. */
export function problemLine(file, line, message) {
  return file ? `${file}${line != null ? `, line ${line}` : ""}: ${message ?? ""}` : String(message ?? "");
}

/** A warning as `cas run` writes it (Cas 0.36): `main.cas, line 12: Warning: …`. */
export const warningLine = (file, line, message) => problemLine(file, line, "Warning: " + (message ?? ""));

const list = (m, k) => (Array.isArray(m?.[k]) ? m[k].filter((x) => x && typeof x === "object") : []);

/** The short notice for what a reload did ("Game updated: 2 changed, 1 reset"). */
export function reloadNotice(m) {
  if (m?.event === "reloadMistakes") {
    const n = list(m, "mistakes").filter((x) => x.kind !== "hint").length;
    return `Not applied — the game keeps running the old code. ${n ? `Fix ${n === 1 ? "the mistake" : `the ${n} mistakes`} (in Problems), then save again.` : "Save again once it's right."}`;
  }
  if (m?.event === "reloadWaiting") return "Will apply when the game continues.";
  const parts = [];
  const changed = list(m, "changed").length, reset = list(m, "reset").length, dropped = list(m, "dropped").length;
  if (changed) parts.push(`${changed} changed`);
  if (reset) parts.push(`${reset} reset`);
  if (dropped) parts.push(`${dropped} taken out`);
  return parts.length ? `Game updated: ${parts.join(", ")}` : "Game updated: nothing it uses changed";
}

/** How many entries of each list are written out; the rest are counted. */
export const REPORT_MAX = 50;

/**
 * What a reload did, for the Output panel: [{ text, kind }], kind "head" for the first line and
 * "item" for the rest. Each entry names its place as Cas does (`enemies.cas, line 4`), so it links
 * to the line. `why`: what asked for it ("main.cas saved").
 */
export function reloadReport(m, why = "") {
  const out = [];
  const head = (t) => out.push({ text: t, kind: "head" });
  const item = (t) => out.push({ text: t, kind: "item" });
  const after = why ? ` (${why})` : "";
  if (m?.event === "reloadMistakes") {
    head(`↻ Not applied — the game keeps running the old code${after}.`);
    for (const x of list(m, "mistakes").filter((x) => x.kind !== "hint")) item("  " + problemLine(x.file, x.line, x.message));
    return out;
  }
  if (m?.event === "reloadWaiting") {
    head(`↻ Will apply when the game continues${after}. ${m.message || ""}`.trimEnd());
    return out;
  }
  head(`↻ ${reloadNotice(m)}${after}. ${m?.message || ""}`.trimEnd());
  for (const [k, title] of [["changed", "Changed"], ["reset", "Reset"], ["dropped", "Taken out"], ["kept", "Kept"]]) {
    const l = list(m, k);
    l.slice(0, REPORT_MAX).forEach((x) => item(`  ${title}: ${problemLine(x.file, x.line, x.message || x.name)}`));
    if (l.length > REPORT_MAX) item(`  ${title}: and ${l.length - REPORT_MAX} more.`);
  }
  return out;
}

/**
 * What a reload is sent for: the texts of `paths` (the project's .cas files), from `textOf(path)`,
 * keyed by their full path, as Cas takes them. Files whose text isn't known are read from the disk.
 */
export function reloadFiles(paths, textOf) {
  const files = {};
  for (const p of paths) {
    const t = textOf(p);
    if (typeof t === "string") files[p] = t;
  }
  return files;
}
