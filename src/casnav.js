// Smart editing for Cas files (.cas), from Cas 0.14's `cas info` and `cas format`: go to
// definition (F12, Ctrl+click), find all references (Shift F12), rename everywhere (F2), a name's
// kind and type on hover and on Ctrl K, suggestions after a dot that know the value's type, and
// Format (Shift Alt F, and on save when Settings › Cas says so). The same keys, menus and hover as
// the languages with a language server; Cas has none, so Ledger asks `cas info` instead.
//
// `cas info --stdin` is given the text in the editor, saved or not. It runs a moment after typing
// pauses, never while you type, and its last answer is kept per file; hovering or a command asks
// again only when the text has changed since. An older Cas without these commands gets a plain
// message once you ask for one of them, and is otherwise left alone.
import { hoverTooltip, EditorView } from "@codemirror/view";
import { casRel, casVersion, compareVersions, setCasSmart, casPatterns, patternMarkdown, casBlank } from "./cas.js";
import {
  CAS_SMART_FROM, CAS_UPDATE, parseCasInfo, isOldCasAnswer, unitCol, letterCol, nameAt, placesOf, usedElsewhere,
  definitionMarkdown, toolMarkdown, resolveChain, dotSuggestions, namesHere, toolAfter, renameProblem, renamePlaces,
  describe, parseFormatMistakes, blueprintSuggestions, selfMarkdown, moduleAt, typedMistakes, loopKeyNote, keyMarkdown,
  keySuggestions, saveIntoSuggestions, newSuggestions, regivenAt, regivenMarkdown, addTypeParams, typeParamAt,
  typeParamMarkdown, sharedNames, aboutOf, importTarget, filledTypesIn, generatorSuggestions, typeWordMarkdown, optionSuggestions,
} from "./casinfo.js";
import { CAS_HOST, hostField, hostFieldMarkdown, hostRenameProblem } from "./cashost.js";

const PAUSE = 400; // after typing stops, ms
const FORMAT_SOURCE = "cas format";

export function initCasNav(app, formatters) {
  const { S, invoke, norm, join, base } = app;
  const isCas = (b) => !!b && !b.virtual && b.lang === "cas";

  // ---------- which Cas, and whether it has info and format ----------
  const support = new Map(); // cas program -> Promise<"ok" | "old" | "missing">
  function casSupport() {
    const prog = app.casProgram();
    if (!support.has(prog)) {
      const p = (async () => {
        if (!(await invoke("tool_info", { name: prog }).catch(() => null))) return "missing";
        const r = await invoke("run_capture", { cwd: ".", program: prog, args: ["--version"], timeoutMs: 10000 }).catch(() => null);
        const v = casVersion(r?.out || "");
        return !v || compareVersions(v, CAS_SMART_FROM) >= 0 ? "ok" : "old";
      })();
      support.set(prog, p);
      // A missing or old Cas can be installed or updated in place: ask again in a minute.
      p.then((s) => { if (s !== "ok") setTimeout(() => { if (support.get(prog) === p) support.delete(prog); }, 60000).unref?.(); });
    }
    return support.get(prog);
  }
  // Settings › Cas installing or pointing at another Cas: ask afresh.
  app.settingHooks?.push?.((key) => { if (key === "cas") support.clear(); });
  /** For a command the user asked for: true when cas can do it, else says why (and how to fix it). */
  /** `quiet` (format on save): no dialog for a missing Cas, only a note. */
  async function canAsk(quiet = false) {
    let s = await casSupport();
    // Cas may have been installed or updated since it was last asked: ask it once more.
    if (s !== "ok") { support.delete(app.casProgram()); s = await casSupport(); }
    if (s === "ok") return true;
    if (s === "missing") { if (quiet) app.toast("Cas files aren't formatted on save: Ledger can't find Cas. Install it in Settings › Cas.", 6000); else await app.haveCas(); return false; }
    app.toast(CAS_UPDATE, 7000);
    return false;
  }

  // ---------- cas info, cached per file ----------
  // path -> { doc, info, root, main, rel }; the doc is the editor text it was worked out from.
  const cache = new Map();
  const running = new Map(); // path -> { doc, promise }
  const timers = new Map();

  async function runInfo(root, rel, text, host = null) {
    const args = text == null ? ["info", rel] : ["info", "--stdin", rel];
    const r = await invoke("run_capture", { cwd: root, program: app.casProgram(), args, input: text ?? undefined, timeoutMs: 15000 }).catch((e) => ({ code: -1, out: "", err: String(e) }));
    const info = parseCasInfo(r.out);
    if (!info && isOldCasAnswer(r.err + r.out)) support.set(app.casProgram(), Promise.resolve("old"));
    if (info) { info.host = host; await withTypeParams(info, root, rel, text); }
    return info;
  }
  // Modules that take a type (Cas 0.25): cas info doesn't say what a module takes, so each
  // module's head (`module Pool(T)`) is read from its line: the text given for the file asked
  // about, the editor's text for an open file, else the disk (kept until a Cas file is saved).
  const diskLines = new Map(); // absolute path -> Promise<lines | null>
  async function withTypeParams(info, root, rel, text) {
    const files = new Set(info.definitions.filter((d) => (d.kind === "module" || d.kind === "assembly") && d.inside == null).map((d) => d.file));
    const lines = new Map();
    for (const f of files) {
      if (f === rel && text != null) { lines.set(f, text.split("\n")); continue; }
      const p = norm(join(root, f));
      const open = S.bufs.get(p);
      if (open) { lines.set(f, open.state.doc.toString().split("\n")); continue; }
      if (!diskLines.has(p)) diskLines.set(p, linesOf(p));
      lines.set(f, await diskLines.get(p));
    }
    addTypeParams(info, (f, l) => lines.get(f)?.[l - 1] ?? null);
  }

  /** The info for an open Cas file's text as it is now: from the cache when the text hasn't changed. */
  async function infoFor(path) {
    const b = S.bufs.get(path);
    if (!isCas(b)) return null;
    const doc = b.state.doc;
    const c = cache.get(path);
    if (c && c.doc === doc) return c;
    const r = running.get(path);
    if (r && r.doc === doc) return r.promise;
    if ((await casSupport()) !== "ok") return null;
    const promise = (async () => {
      const { root, main, host } = await app.casProjectOf(path);
      const rel = casRel(root, path);
      const info = await runInfo(root, rel, doc.toString(), host);
      if (!info) return null;
      const entry = { doc, info, root, main, rel, host };
      // A newer text may have been asked about meanwhile; keep the newest.
      if (S.bufs.get(path)?.state.doc === doc || !cache.has(path)) cache.set(path, entry);
      showTyped(path, entry);
      return entry;
    })().finally(() => { if (running.get(path)?.promise === promise) running.delete(path); });
    running.set(path, { doc, promise });
    return promise;
  }
  /** The newest info there is, without waiting for cas when there's one already (for suggestions). */
  async function quickInfo(path) {
    const c = cache.get(path);
    if (c) { if (c.doc !== S.bufs.get(path)?.state.doc) schedule(path, 0); return c; }
    return infoFor(path);
  }
  function schedule(path, ms = PAUSE) {
    clearTimeout(timers.get(path));
    timers.set(path, setTimeout(() => { timers.delete(path); if (S.bufs.has(path)) infoFor(path).catch(() => {}); }, ms));
  }
  app.bufListeners.push((path, b) => { if (isCas(b)) schedule(path); });
  app.activeHooks.push((key) => { if (isCas(S.bufs.get(key)) && !cache.has(key)) schedule(key, 50); });
  // ---------- mistakes while typing ----------
  // cas info's answer carries the program's mistakes, as `cas check` finds them, so once typing
  // pauses they replace what the last check found for this file (Problems and the squiggles). Only
  // an answer about the text as it still is gets shown: one about a half-typed line that's been
  // typed on since is dropped, and when Cas gives no answer the last one stays. A saved file is
  // the check's (it runs on every save) unless something typed is still showing, as after typing
  // and then undoing back to the saved text.
  const typedShown = new Set();
  function showTyped(path, entry) {
    if (app.settings?.casTyping === false || !app.casShowTyped) return;
    const b = S.bufs.get(path);
    if (!isCas(b) || b.state.doc !== entry.doc || (!b.dirty && !typedShown.has(path))) return;
    // An empty file isn't a mistake yet ("every file ends with end"), as on save.
    const list = entry.doc.toString().trim() ? typedMistakes(entry.info) : [];
    if (!list) return;
    app.casShowTyped(path, entry.root, list);
    if (b.dirty) typedShown.add(path); else typedShown.delete(path);
  }
  app.settingHooks?.push?.((key) => {
    if (key !== "casTyping") return;
    if (app.settings?.casTyping === false) {
      // Back to on-save only: what the files on disk hold, checked again.
      for (const p of typedShown) app.casCheck?.(p);
      typedShown.clear();
    } else for (const [p, b] of S.bufs) if (isCas(b) && b.dirty) { cache.delete(p); schedule(p, 0); }
  });

  // Other files changed on disk: what imports them may mean something else now.
  app.saveHooks.push((path, b) => {
    if (!isCas(b)) return;
    typedShown.delete(path);
    app.setProblems(FORMAT_SOURCE, new Map()); // the check on save speaks for the file now
    for (const p of cache.keys()) if (p !== path) cache.delete(p);
    diskLines.clear();
    shared.clear();
  });

  /** The project's main.cas as Cas reads it from the disk, for uses in files the open one doesn't import. */
  async function mainInfo(entry, path) {
    if (!entry.main || norm(entry.main) === norm(path)) return null;
    return runInfo(entry.root, casRel(entry.root, entry.main), null, entry.host);
  }

  // ---------- places ----------
  const where = (doc, pos) => {
    const line = doc.lineAt(pos);
    return { line: line.number, col: letterCol(line.text, pos - line.from) };
  };
  const abs = (entry, file) => norm(join(entry.root, file));
  /** A file's lines: the editor's text when it's open, else from the disk. */
  async function linesOf(path) {
    const b = S.bufs.get(app.norm(path));
    if (b) return b.state.doc.toString().split("\n");
    try { return (await invoke("read_file", { path })).replace(/^\uFEFF/, "").split(/\r?\n/); } catch { return null; }
  }
  /** A Cas place ({ line, column, length } counted in letters) as an editor range in that file. */
  const rangeOf = (lines, p) => {
    const text = lines?.[p.line - 1] ?? "";
    const from = unitCol(text, p.column), to = unitCol(text, p.column + p.length);
    return { start: { line: p.line - 1, character: from }, end: { line: p.line - 1, character: to } };
  };

  /** What's at the cursor (or `pos`) in an open Cas file: { entry, hit } or null, having said why when `say`. */
  async function hitAt(path, pos, say) {
    if (say && !(await canAsk())) return null;
    const b = S.bufs.get(path);
    const entry = await infoFor(path);
    if (!entry) { if (say) app.toast(`Cas couldn't read ${base(path)}. Is cas.exe in Settings › Cas the right one?`, 6000); return null; }
    const at = pos ?? (app.view.state === b.state ? app.view.state.selection.main.head : b.state.selection.main.head);
    const { line, col } = where(entry.doc, at);
    return { entry, hit: nameAt(entry.info, entry.rel, line, col), line, col, pos: at };
  }
  /** Whether the word at `pos` is Cas's `self` (Cas 0.21), not a field after a dot that happens to be called so. */
  const isSelfAt = (doc, pos) => {
    const w = wordRange(doc, pos);
    return !!w && doc.sliceString(w.from, w.to) === "self" && doc.sliceString(w.from - 1, w.from) !== ".";
  };
  /** Whether the word at `pos` is the type `key` (not a field after a dot, nor `key:` naming a value in has(key: 2)). */
  const isKeyTypeAt = (doc, pos) => {
    const w = wordRange(doc, pos);
    return !!w && doc.sliceString(w.from, w.to) === "key" && doc.sliceString(w.from - 1, w.from) !== "." && !/^\s*:/.test(doc.sliceString(w.to, doc.lineAt(w.to).to));
  };
  /**
   * The type word at `pos` when it's `Spring` or `Tween` (Cas 0.26), or `Random` written as a type
   * (`Random dice: 42;`, not `Random.int`), or null.
   */
  const typeWordAt = (doc, pos) => {
    const w = wordRange(doc, pos);
    if (!w || doc.sliceString(w.from - 1, w.from) === ".") return null;
    const word = doc.sliceString(w.from, w.to), rest = doc.sliceString(w.to, doc.lineAt(w.to).to);
    if (word === "Spring" || word === "Tween") return /^\s*\./.test(rest) ? null : word;
    return word === "Random" && /^\s+[A-Za-z_]/.test(rest) ? word : null;
  };
  /** The field the program running the game gives every module (`entity`), when it's the word at `pos`. */
  const hostFieldAt = (entry, pos) => {
    const w = wordRange(entry.doc, pos);
    return w && entry.doc.sliceString(w.from - 1, w.from) !== "." ? hostField(entry.info, entry.doc.sliceString(w.from, w.to)) : null;
  };
  const notAName = (entry, path, pos) => {
    const given = hostFieldAt(entry, pos);
    if (given) return `\`${given.name}\` is given to every module by ${entry.host.program}, so it's written nowhere in your files and can't be renamed. F12 on it goes to what it is.`;
    if (isSelfAt(entry.doc, pos)) return "`self` is one of Cas's own words, the module whose code is running, not a name your program defines, so it can't be renamed. F12 on it goes to that module.";
    const tool = toolHere(entry, path, pos);
    return tool ? `\`${tool.name}\` is one of Cas's own tools, so there's no definition of it in your files. Hover it (or press Ctrl K) to see what it does.`
      : "Put the cursor on a name your program defines (a variable, a method, a module, a field…).";
  };

  // ---------- libraries (Cas 0.25) ----------
  const shared = new Map(); // the imported file's absolute path -> Promise<what it shares>
  /** The libraries in a game's libraries/ folder: its folders, by name. */
  async function libraryNames(root) {
    const list = await invoke("list_dir", { path: join(root, "libraries") }).catch(() => []);
    return list.filter((e) => e.is_dir).map((e) => e.name);
  }
  /** The file `import … from "name"` brings in, from the project folder (importTarget), when it's there. */
  async function importFile(root, path, name, host = null) {
    // The library of the program that runs the game, or code it keeps there itself.
    if (host) {
      const theirs = `${CAS_HOST}/${String(name).replace(/\\/g, "/")}.cas`;
      const [there] = await invoke("file_stats", { paths: [join(root, theirs)] }).catch(() => [null]);
      if (there != null && !/(^|\/)\.\.(\/|$)/.test(theirs)) return theirs;
    }
    const libs = new Set(await libraryNames(root));
    const target = importTarget(name, casRel(root, path), (n) => libs.has(n));
    if (!target) return null;
    const [stat] = await invoke("file_stats", { paths: [join(root, target)] }).catch(() => [null]);
    return stat != null ? target : null;
  }
  /** The name in quotes after `from` at `pos` on an import line (`"cas-kit"`, or `'cas-kit'` from Cas 0.29), or null. */
  function importNameAt(doc, pos) {
    const line = doc.lineAt(pos), i = pos - line.from;
    const m = /^\s*import\b.*?\bfrom\s+(?:"([^"]*)"|'([^']*)')/.exec(line.text);
    if (!m) return null;
    const name = m[1] ?? m[2], start = m[0].length - name.length - 1;
    return i >= start - 1 && i <= m[0].length ? name : null;
  }

  // ---------- go to definition (F12, Ctrl+click) ----------
  async function definition(path, pos) {
    // F12 on the name after `from` opens what it brings in: a library's main.cas, or a file.
    const b = S.bufs.get(path);
    const at = pos ?? (b && (app.view.state === b.state ? app.view.state.selection.main.head : b.state.selection.main.head));
    const name = b && at != null ? importNameAt(b.state.doc, at) : null;
    if (name) {
      const { root, host } = await app.casProjectOf(path);
      const target = await importFile(root, path, name, host);
      if (target) { await app.openFile(norm(join(root, target))); return; }
      app.toast(`There's no library or file called ${name} here. A library goes in this game's libraries/ folder, as libraries/${name}/main.cas.`, 7000);
      return;
    }
    const r = await hitAt(path, pos, true);
    if (!r) return;
    // F12 on `self` goes to the module it is.
    const given = !r.hit ? hostFieldAt(r.entry, r.pos) : null;
    const self = given ? r.entry.info.definitions.find((d) => d.kind === "module" && d.name === given.type && d.inside == null) ?? null
      : !r.hit && isSelfAt(r.entry.doc, r.pos) ? moduleAt(r.entry.info, r.entry.rel, r.line) : null;
    if (!r.hit && !self) { app.toast(notAName(r.entry, path, r.pos).replace(/`/g, ""), 5000); return; }
    const d = r.hit?.def ?? self, file = abs(r.entry, d.file);
    const lines = await linesOf(file);
    await app.openFile(file, rangeOf(lines, { line: d.line, column: d.column, length: 0 }).start);
  }

  // ---------- find all references (Shift F12) ----------
  /** Every place the definition's name is written: in this file's program, and in main.cas's when it can reach further. */
  async function everyPlace(entry, path, def) {
    const infos = [entry.info];
    if (usedElsewhere(entry.info, def)) { const m = await mainInfo(entry, path); if (m) infos.push(m); }
    return { infos, places: placesOf(infos, def) };
  }
  async function references(path, pos) {
    const r = await hitAt(path, pos, true);
    if (!r) return;
    if (!r.hit) { app.toast(notAName(r.entry, path, r.pos).replace(/`/g, ""), 5000); return; }
    const d = r.hit.def;
    const { places } = await everyPlace(r.entry, path, d);
    const locs = [];
    for (const p of places) {
      const file = abs(r.entry, p.file);
      locs.push({ path: file, range: rangeOf(await linesOf(file), p), note: p.line === d.line && p.column === d.column && p.file === d.file ? "defined" : "" });
    }
    await app.showLocations(`${locs.length} place${locs.length === 1 ? "" : "s"} where <code>${app.esc(d.name)}</code> (${app.esc(d.kind)}) is written`, locs);
  }

  // ---------- rename everywhere (F2) ----------
  async function rename(path, pos) {
    const b = S.bufs.get(path);
    if (!b || b.ro) return;
    let r = await hitAt(path, pos, true);
    if (!r) return;
    if (!r.hit) { app.toast(notAName(r.entry, path, r.pos).replace(/`/g, ""), 5000); return; }
    const old = r.hit.def;
    const theirs = hostRenameProblem(r.entry.info, old, []);
    if (theirs) { app.toast(theirs, 7000); return; }
    const to = (await app.promptText(`Rename ${describe(old)} everywhere`, old.name))?.trim();
    if (!to || to === old.name) return;
    // Renaming across files reads the other files from the disk, so unsaved changes in them come first.
    const wide = usedElsewhere(r.entry.info, old);
    if (wide) {
      const unsaved = [...S.bufs].filter(([p, x]) => isCas(x) && x.dirty && (p !== path || (r.entry.main && norm(r.entry.main) !== norm(path))) && app.isUnder(p, r.entry.root));
      if (unsaved.length) {
        const names = unsaved.map(([p]) => base(p)).join(", ");
        const c = await app.choose(`${old.name} can be used in other files, and Cas reads those from the disk. Save ${names} first?`, ["Save and rename", "Cancel"]);
        if (c !== "Save and rename") return;
        for (const [p] of unsaved) if (!(await app.save(p))) return;
      }
    }
    // Ask again, with the text as it is now (it may have been saved or changed while the box was open).
    const doc = S.bufs.get(path)?.state.doc;
    r = await hitAt(path, pos ?? null, false);
    const def = r?.hit && (r.hit.def.name === old.name && r.hit.def.kind === old.kind) ? r.hit.def : null;
    if (!def) { app.toast("The file changed while you typed the new name. Try again.", 5000); return; }
    const infos = [r.entry.info];
    if (wide) { const m = await mainInfo(r.entry, path); if (m) infos.push(m); }
    const problem = renameProblem(infos, def, to);
    if (problem) { app.toast(problem.replace(/`/g, ""), 9000); return; }
    const changes = {};
    let count = 0;
    const writes = [...renamePlaces(infos, def)];
    const kept = hostRenameProblem(r.entry.info, def, writes.map(([file]) => file));
    if (kept) { app.toast(kept, 8000); return; }
    for (const [file, places] of writes) {
      const p = abs(r.entry, file), lines = await linesOf(p);
      const edits = [];
      for (const x of places) {
        const range = rangeOf(lines, x);
        // Make sure each place still says the old name: a file changed on disk since is left alone.
        if ((lines?.[x.line - 1] ?? "").slice(range.start.character, range.end.character) !== def.name) {
          app.toast(`Nothing was renamed: ${base(p)} has changed since Cas read it. Save it and try again.`, 7000);
          return;
        }
        edits.push({ range, newText: to });
      }
      changes[app.pathToUri(p)] = edits;
      count += edits.length;
    }
    if (S.bufs.get(path)?.state.doc !== doc) { app.toast("The file changed while the rename was worked out. Try again.", 5000); return; }
    const n = await app.applyWorkspaceEdit({ changes });
    if (!n) return;
    cache.clear();
    app.toast(`Renamed ${def.name} to ${to}: ${count} place${count === 1 ? "" : "s"} in ${n} file${n === 1 ? "" : "s"}. Ctrl Z undoes it in each file; files that weren't open were saved.${r.entry.host && ["module", "field"].includes(def.kind) ? ` Entities already using ${def.name} in ${r.entry.host.program} keep its old name: its Problems list says which.` : ""}`, r.entry.host ? 9000 : 6000);
  }

  // ---------- hover and Ctrl K ----------
  /** The chain of names before the word at `from`: `goblin.pos.` → ["goblin", "pos"], with where the first starts. */
  function chainBefore(doc, from) {
    const line = doc.lineAt(from);
    const m = /([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)\.$/.exec(line.text.slice(0, from - line.from));
    if (!m) return null;
    const start = from - line.from - m[0].length;
    return { chain: m[1].split("."), first: { line: line.number, column: letterCol(line.text, start) } };
  }
  function toolHere(entry, path, pos) {
    const doc = entry.doc, p = pos ?? app.view.state.selection.main.head;
    const w = wordRange(doc, p);
    if (!w) return null;
    const c = chainBefore(doc, w.from);
    if (!c) return null;
    return toolAfter(entry.info, entry.rel, doc.lineAt(w.from).number, c.chain, doc.sliceString(w.from, w.to), c.first);
  }
  function wordRange(doc, pos) {
    const line = doc.lineAt(pos), t = line.text, i = pos - line.from;
    let s = i, e = i;
    while (s > 0 && /\w/.test(t[s - 1])) s--;
    while (e < t.length && /\w/.test(t[e])) e++;
    return s === e ? null : { from: line.from + s, to: line.from + e };
  }
  /** A number's pattern in text at `pos` (Cas 0.25: the `000` in "{gold:000}"), as { from, to, text }, or null. */
  function patternAt(doc, pos) {
    const line = doc.lineAt(pos), i = pos - line.from;
    const at = (text) => casPatterns(text).find((x) => x.to > x.from && i >= x.colon && i < x.to);
    if (!at(line.text)) return null;
    // Only when it's code: a line inside a comment over several lines (Cas 0.29) has none.
    const p = at(casBlank(doc.sliceString(0, line.to)).slice(line.from));
    return p ? { from: line.from + p.colon, to: line.from + p.to, text: p.text } : null;
  }
  /** Markdown for the name at `pos`: what it is and its type, or a ready-made tool's signature and help. */
  async function markdownAt(path, pos) {
    const b = S.bufs.get(path);
    if (!isCas(b)) return "";
    // A number's pattern needs no cas: what it does is read from the pattern itself.
    const pat = patternAt(b.state.doc, pos);
    if (pat) return patternMarkdown(pat.text);
    if (!wordRange(b.state.doc, pos)) return "";
    const entry = await infoFor(path);
    if (!entry || entry.doc !== S.bufs.get(path)?.state.doc) return "";
    const { line, col } = where(entry.doc, pos);
    const hit = nameAt(entry.info, entry.rel, line, col);
    if (hit) {
      // A loop's key named by its module (Cas 0.22): loop (Goblin g, int n in loot).
      const d = hit.def, own = d.file === entry.rel && d.line <= entry.doc.lines;
      // A field given a new starting value written short (Cas 0.23): `cost: 7;` in LichKing's has.
      if (!hit.isDefinition && d.kind === "field") {
        const at = entry.doc.line(hit.spot.line);
        const found = regivenAt(entry.info, entry.rel, hit.spot.line, d, entry.doc.sliceString(0, at.from + unitCol(at.text, hit.spot.column)));
        if (found) return regivenMarkdown(entry.info, d, found);
      }
      const note = own ? loopKeyNote(entry.info, d, entry.doc.line(d.line).text) : "";
      return definitionMarkdown(entry.info, d) + (note ? "\n\n" + note : "") + filledNote(entry, hit, pos);
    }
    if (isSelfAt(entry.doc, pos)) return selfMarkdown(entry.info, entry.rel, line);
    const given = hostFieldAt(entry, pos);
    if (given) return hostFieldMarkdown(entry.info, given);
    // A type a module takes (Cas 0.25): T in module Pool(T), and all through Pool's body.
    const w = wordRange(entry.doc, pos);
    const param = w && typeParamAt(entry.info, entry.rel, line, entry.doc.sliceString(w.from, w.to));
    if (param) return typeParamMarkdown(entry.info, param);
    if (isKeyTypeAt(entry.doc, pos)) return keyMarkdown(entry.info.cas);
    const typeWord = typeWordAt(entry.doc, pos);
    if (typeWord) { const md = typeWordMarkdown(typeWord, entry.info.cas); if (md) return md; }
    const tool = toolHere(entry, path, pos);
    return tool ? toolMarkdown(tool, entry.info.cas) : "";
  }
  /**
   * A member after a dot on a module that takes a type (Cas 0.25): `bullets.take` is Pool's
   * `method T()`, and here, on a Pool(Bullet), `method Bullet()`. "" when nothing's filled in.
   */
  function filledNote(entry, hit, pos) {
    if (!entry.info.typed || hit.isDefinition || hit.def.inside == null) return "";
    const w = wordRange(entry.doc, pos), c = w && chainBefore(entry.doc, w.from);
    if (!c) return "";
    const found = resolveChain(entry.info, entry.rel, entry.doc.lineAt(w.from).number, c.chain, c.first);
    const m = found?.members?.find((x) => x.name === hit.def.name && x.definition === hit.def.id);
    if (!m || m.type === hit.def.type || !found.of?.filledIn) return "";
    return `\n\nOn this \`${found.of.filledIn}\`: \`${hit.def.name} — ${hit.def.kind}, ${m.type}\`.`;
  }
  const hover = (path) => hoverTooltip(async (v, pos) => {
    if ((await casSupport()) !== "ok") return null;
    const md = await markdownAt(path, pos);
    const pat = md && patternAt(v.state.doc, pos);
    if (pat) return { pos: pat.from, end: pat.to, above: true, create: () => ({ dom: app.renderMd(md, "cas") }) };
    const w = md && wordRange(v.state.doc, pos);
    if (!w) return null;
    return { pos: w.from, end: w.to, above: true, create: () => ({ dom: app.renderMd(md, "cas") }) };
  }, { hoverTime: 350 });
  /** Ctrl K: the Markdown, "" when there's nothing to say, or null when it said why it can't. */
  async function info(path, pos) {
    if (!(await canAsk())) return null;
    return markdownAt(path, pos);
  }

  // ---------- suggestions ----------
  setCasSmart({
    async dot(ctx, match) {
      const path = pathOfState(ctx.state);
      if (!path || (await casSupport()) !== "ok") return null;
      const entry = await quickInfo(path);
      if (!entry) return null;
      const typed = /\w*$/.exec(match.text)[0];
      const chainText = match.text.slice(0, match.text.length - typed.length - 1);
      const line = ctx.state.doc.lineAt(match.from);
      const first = { line: line.number, column: letterCol(line.text, match.from - line.from) };
      // The info may be from a moment ago: the chain's first name is followed only when it's still where it was.
      const fresh = entry.doc === ctx.state.doc ? first : null;
      return dotSuggestions(resolveChain(entry.info, entry.rel, line.number, chainText.split("."), fresh), entry.info);
    },
    async blueprints(ctx, match) {
      const path = pathOfState(ctx.state);
      if (!path || (await casSupport()) !== "ok") return null;
      const entry = await quickInfo(path);
      if (!entry) return null;
      const head = match.text.slice(0, match.text.indexOf("(")).split(".");
      const name = head.pop();
      const line = ctx.state.doc.lineAt(match.from);
      const first = entry.doc === ctx.state.doc && head.length ? { line: line.number, column: letterCol(line.text, match.from - line.from) } : null;
      const fits = blueprintSuggestions(entry.info, entry.rel, line.number, head, name, first);
      // A method taking a game's own Random first (Cas 0.26: `deck.shuffle(`): the generators in reach.
      return fits.length ? fits : generatorSuggestions(entry.info, entry.rel, line.number, head, name, first);
    },
    async made(ctx) {
      const path = pathOfState(ctx.state);
      if (!path || (await casSupport()) !== "ok") return null;
      const entry = await quickInfo(path);
      if (!entry) return null;
      return newSuggestions(entry.info, entry.rel, ctx.state.doc.lineAt(ctx.pos).number);
    },
    async keys(ctx, match) {
      const path = pathOfState(ctx.state);
      if (!path || (await casSupport()) !== "ok") return null;
      const entry = await quickInfo(path);
      if (!entry) return null;
      // loot[ or loot.get( or loot.has(key: : the array is what comes before.
      const chain = /^([\w.]+?)(?:\.(?:get|has|remove))?[[(]/.exec(match.text)?.[1].split(".");
      if (!chain) return null;
      const line = ctx.state.doc.lineAt(match.from);
      const first = entry.doc === ctx.state.doc ? { line: line.number, column: letterCol(line.text, match.from - line.from) } : null;
      return keySuggestions(entry.info, entry.rel, line.number, chain, first);
    },
    // Cas 0.27: after `mood: ` (and ==, != and in), the options of mood's state, written short.
    async options(ctx, chain, { type, groups, at }) {
      const path = pathOfState(ctx.state);
      if (!path || (await casSupport()) !== "ok") return null;
      const entry = await quickInfo(path);
      if (!entry) return null;
      const line = ctx.state.doc.lineAt(ctx.pos);
      const first = entry.doc === ctx.state.doc && at >= line.from ? { line: line.number, column: letterCol(line.text, at - line.from) } : null;
      return optionSuggestions(entry.info, entry.rel, line.number, chain, first, { type, groups });
    },
    async saveInto(ctx, from = "save") {
      const path = pathOfState(ctx.state);
      if (!path || (await casSupport()) !== "ok") return null;
      const entry = await quickInfo(path);
      if (!entry) return null;
      return saveIntoSuggestions(entry.info, entry.rel, ctx.state.doc.lineAt(ctx.pos).number, from);
    },
    // Libraries (Cas 0.25): after `from "`, the folders in the game's libraries/ folder.
    async libraries(ctx) {
      const path = pathOfState(ctx.state);
      if (!path) return null;
      const { root, host } = await app.casProjectOf(path);
      const own = /^libraries\/([^/]+)\//.exec(casRel(root, path))?.[1];
      const theirs = host ? [{ label: host.library, detail: `${host.program}'s library`, kind: "module", info: `Everything ${host.program} gives this game's code`, insert: host.library }] : [];
      return [...theirs, ...(await libraryNames(root)).filter((n) => n !== own).map((n) => ({ label: n, detail: "library", kind: "module", info: `libraries/${n}/: what its main.cas exports`, insert: n }))];
    },
    // After `import ` in `import … from "cas-kit";`: what that library (or file) shares.
    async shared(ctx, name) {
      const path = pathOfState(ctx.state);
      if (!path || (await casSupport()) !== "ok") return null;
      const { root, host } = await app.casProjectOf(path);
      const target = await importFile(root, path, name, host);
      if (!target) return null;
      const key = norm(join(root, target));
      if (!shared.has(key)) shared.set(key, runInfo(root, target, null, host).then((info) => sharedNames(info, target)).catch(() => null));
      const r = await shared.get(key);
      if (!r) shared.delete(key);
      return r;
    },
    async names(ctx) {
      const path = pathOfState(ctx.state);
      if (!path || (await casSupport()) !== "ok") return null;
      const entry = await quickInfo(path);
      if (!entry) return null;
      const line = ctx.state.doc.lineAt(ctx.pos).number, here = moduleAt(entry.info, entry.rel, line);
      const given = here && here.single !== true ? (entry.host?.fields ?? []).map((f) => ({ label: f.name, detail: f.type, kind: "field", info: `Given to every module by ${entry.host.program}` })) : [];
      return [...given, ...namesHere(entry.info, entry.rel, line).map((d) => ({ label: d.name, detail: d.type, kind: d.kind, info: aboutOf(d) }))];
    },
  });
  /** The open file an editor state belongs to (either pane). */
  function pathOfState(state) {
    for (const [p, b] of S.bufs) if (isCas(b) && (b.state === state || b.mirror === state)) return p;
    return null;
  }

  // ---------- Format (Shift Alt F, and on save) ----------
  formatters.unshift((path, b) => {
    if (!isCas(b)) return null;
    return async (text, how = {}) => {
      if (!(await canAsk(!!how.onSave))) return null;
      const { root } = await app.casProjectOf(path);
      const r = await invoke("run_capture", { cwd: root, program: app.casProgram(), args: ["format", "--stdin"], input: text, timeoutMs: 20000 }).catch((e) => ({ code: -1, out: "", err: String(e) }));
      if (r.code === 0 && r.out) { app.setProblems(FORMAT_SOURCE, new Map()); return r.out; }
      const said = (r.err || "") + (r.out || "");
      if (isOldCasAnswer(said)) { support.set(app.casProgram(), Promise.resolve("old")); app.toast(CAS_UPDATE, 7000); return null; }
      const mistakes = parseFormatMistakes(r.err);
      if (mistakes.length) {
        // The text stays exactly as it is; the mistakes go to Problems, where Cas's checks go.
        const doc = S.bufs.get(path)?.state.doc;
        const list = mistakes.map((m) => {
          const t = doc && m.line <= doc.lines ? doc.line(m.line).text : "";
          const from = m.column ? unitCol(t, m.column) : t.length - t.trimStart().length;
          return { range: { start: { line: m.line - 1, character: from }, end: { line: m.line - 1, character: Math.max(from + 1, t.length) } }, severity: 1, message: m.message };
        });
        app.setProblems(FORMAT_SOURCE, new Map([[path, list]]));
        const n = mistakes.length;
        app.toast(`Cas left ${base(path)} as it is: it has ${n} mistake${n === 1 ? "" : "s"} (in Problems). Put ${n === 1 ? "it" : "them"} right, then format again.`, 6000);
        return null;
      }
      app.toast("Cas couldn't format it: " + (said.trim().split("\n")[0] || "it stopped without saying why."), 6000);
      return null;
    };
  });

  // ---------- the editor: hover and Ctrl+click on .cas files ----------
  app.extraExt.push((path, b) => (isCas(b) ? [
    hover(path),
    EditorView.domEventHandlers({
      mousedown(e, v) {
        if (!(e.ctrlKey || e.metaKey) || e.button !== 0) return false;
        const pos = v.posAtCoords({ x: e.clientX, y: e.clientY });
        if (pos == null) return false;
        e.preventDefault();
        definition(path, pos);
        return true;
      },
    }),
  ] : []));

  app.casNav = {
    handles: isCas,
    definition, references, rename, info,
    /** What cas said before may be out of date (the program running a game wrote its library again): ask afresh. */
    forget() {
      cache.clear(); diskLines.clear(); shared.clear();
      for (const [p, b] of S.bufs) if (isCas(b)) schedule(p, 0);
    },
  };
  return app.casNav;
}
