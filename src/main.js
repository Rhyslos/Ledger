import "./style.css";
if (import.meta.env.VITE_DEBUG) import("./debug.js");
import { invoke } from "@tauri-apps/api/core";
import { emit } from "@tauri-apps/api/event";
import { on as listen, winLabel } from "./win.js";
import { initUpdate } from "./update.js";
import { initDb, DB_EXT } from "./db.js";
import { initImages, IMG_EXT } from "./image.js";
import { initMarkdown } from "./md.js";
import { initTests } from "./tests.js";
import { initColours } from "./colour.js";
import { diff } from "@codemirror/merge";
import { initPrettier } from "./prettier.js";
import { initEmmet, emmetSource } from "./emmet.js";
import { initMarks } from "./marks.js";
import { initTodo } from "./todo.js";
import { initStates } from "./states.js";
import { initCsv } from "./csv.js";
import { initHex } from "./hex.js";
import { initMedia } from "./media.js";
import { initThread } from "./thread.js";
import { cargoDiags } from "./rustdiag.js";
import { initHistory } from "./history.js";
import { initSearch } from "./search.js";
import { initEditCommands } from "./editcmds.js";
import { initLspMore } from "./lspmore.js";
import { initDotnet } from "./dotnet.js";
import { initDotnetTools } from "./dotnettools.js";
import { initCli } from "./cli.js";
import { initMinimap } from "./minimap.js";
import { parseEditorConfig, propsFor, settingsFrom } from "./editorconfig.js";
import { findPanel, openReplace } from "./findbar.js";
import { iconHtml } from "./icons.js";
import { VITE, createSteps, withTailwindPlugin, bareVite, needsDevServer, CSS_FILES, FIRST_FILES } from "./scaffold.js";
import { initTailwind, tailwindSource, tailwindChanged, tailwindWarm, inClassList } from "./tailwind.js";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import { EditorState, Text, ChangeSet, Compartment, StateEffect, StateField, RangeSetBuilder, Annotation, Transaction, Prec } from "@codemirror/state";
import {
  EditorView, keymap as cmKeymap, lineNumbers, highlightActiveLineGutter, highlightSpecialChars, drawSelection, dropCursor,
  rectangularSelection, crosshairCursor, highlightActiveLine, hoverTooltip, showTooltip, Decoration, WidgetType,
} from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { searchKeymap, highlightSelectionMatches, search } from "@codemirror/search";
import { autocompletion, completionKeymap, closeBrackets, closeBracketsKeymap, completeFromList, acceptCompletion, completionStatus, completeAnyWord } from "@codemirror/autocomplete";
import { indentOnInput, bracketMatching, foldGutter, foldKeymap, syntaxHighlighting, HighlightStyle, indentUnit, StreamLanguage } from "@codemirror/language";
import { lintGutter, setDiagnostics, lintKeymap } from "@codemirror/lint";
import { rustLanguage } from "@codemirror/lang-rust";
import { csharp } from "@codemirror/legacy-modes/mode/clike";
import { tags as t, highlightCode } from "@lezer/highlight";
import { Lsp, norm, uriToPath, pathToUri, toOffset, toPos, severity, unsnippet, completionType } from "./lsp.js";
import { ansiToHtml, esc } from "./ansi.js";
import { LANGS, langOf, dotOf, fenceLanguage } from "./langs.js";
import { Keymap, keyString } from "./keys.js";
import { settings, DEFAULTS, loadSettings, setSetting, initSettings, settingsHtml, applySettingsFind, wireSettings, isRecording, refreshSettingsTools, openInBrowser, browserApp, INSTALLS, INSTALL_FOR, installTool, findCas, casProgram } from "./settings.js";
import { CAS_HOST_FILE, CAS_HOST, CAS_HOST_FROM, casHostUpdate, parseCasHost, isHostFile, hostRuns } from "./cashost.js";
import { casFolders, casRoot, casLibraryFolder, casRel, parseCasCheck, casSeverity, casCheckSummary, CAS_MISSING, casVersion, compareVersions, casColourSet } from "./cas.js";
import { CasRun, casStrict, reloadNotice, reloadReport, reloadFiles, CAS_RELOAD_FROM, CAS_RELOAD_UPDATE, CAS_NOTHING_RUNNING } from "./casreload.js";
import { APP_NAME } from "./app.js";
import { bracketColors, indentGuides, stickyScroll } from "./editorx.js";
import { followBottom } from "./follow.js";
import { smoothScrolling } from "./smooth.js";
import { initTerminal } from "./terminal.js";
import { initNav } from "./nav.js";
import { initCasNav } from "./casnav.js";
import { initDeps } from "./deps.js";
import { initSnippets } from "./snippets.js";
import { initGit } from "./git.js";
import { initGitMore } from "./gitmore.js";
import { initDebugger } from "./debugger.js";

// ---------- prefs (window layout & sessions; settings live in settings.json) ----------
// Same key the Ledger build from the Rust course chat used, so recent folders carry over.
const PREF_KEY = "ledger-prefs-v1";
const prefs = { recent: [], sideW: 270, panelH: 230, collapsed: false, sessions: {}, last: null };
try { Object.assign(prefs, JSON.parse(localStorage.getItem(PREF_KEY) || localStorage.getItem("ferrous-prefs-v1") || "{}")); } catch {}
delete prefs.theme; delete prefs.hints; // these moved to settings.json
const forgotten = new Set(); // recent folders that no longer open
const trustChanged = new Set(); // folders whose trust this window answered since the last save
/** The trust answers as stored now (another window may have changed them). */
function freshTrust() {
  try {
    const stored = JSON.parse(localStorage.getItem(PREF_KEY) || "{}").trust || {};
    const mine = Object.fromEntries([...trustChanged].map((k) => [k, (prefs.trust || {})[k]]));
    prefs.trust = { ...stored, ...mine };
  } catch {}
  return prefs.trust || {};
}
// Several windows share these, so merge with what's stored rather than overwrite:
// each window only owns its own folder's session.
const savePrefs = () => {
  try {
    const stored = JSON.parse(localStorage.getItem(PREF_KEY) || "{}");
    const mine = typeof S !== "undefined" && S.root ? S.root : null;
    const sessions = { ...(stored.sessions || {}) };
    if (mine && prefs.sessions[mine]) sessions[mine] = prefs.sessions[mine];
    const recent = [...new Set([...(prefs.recent || []), ...(stored.recent || [])])].filter((r) => !forgotten.has(r)).slice(0, 8);
    for (const k of Object.keys(sessions)) if (!recent.includes(k)) delete sessions[k];
    const breakpoints = { ...(stored.breakpoints || {}) };
    if (mine && prefs.breakpoints?.[mine]) breakpoints[mine] = prefs.breakpoints[mine];
    for (const k of Object.keys(breakpoints)) if (!recent.includes(k)) delete breakpoints[k];
    const watches = prefs.watchesChanged ? prefs.watches : stored.watches || prefs.watches;
    delete prefs.watchesChanged;
    // Trust answers: only the ones this window gave, over everyone else's. Writing back the whole
    // map would bring back a trust another window has since taken away.
    const trust = { ...(stored.trust || {}) };
    for (const k of trustChanged) trust[k] = (prefs.trust || {})[k];
    trustChanged.clear();
    const bookmarks = { ...(stored.bookmarks || {}), ...(prefs.bookmarks || {}) };
    for (const k of Object.keys(bookmarks)) if (!recent.includes(k) && k !== mine) delete bookmarks[k];
    Object.assign(prefs, { sessions, recent, breakpoints, watches, trust, bookmarks });
    localStorage.setItem(PREF_KEY, JSON.stringify(prefs));
  } catch (e) {
    // Full storage would quietly drop sessions and trust answers: say so once.
    if (!savePrefs.warned && /quota/i.test(String(e?.name || e))) { savePrefs.warned = true; setTimeout(() => toast("Ledger couldn't save its window state (sessions, folder trust): the browser storage is full.", 8000), 0); }
  }
};

const SETTINGS_TAB = "@settings";
const S = {
  root: null,
  preview: null, pinned: new Set(), // the explorer's preview tab, and pinned tabs
  proj: { rust: false, dotnet: false, godot: false, sln: null, csproj: null },
  kids: new Map(), open: new Set(),
  sel: null, selDir: false, // explorer cursor
  tabs: [], active: null, closed: [],
  bufs: new Map(), diags: new Map(), files: null,
  ctx: null, // the project the open file belongs to
  run: 0, runSeq: 0, stopped: 0, running: false, runStart: 0, runLabel: "", runDir: null, runInput: false, queue: [], onDone: null, lastRun: null,
  panel: false, ptab: "output",
};
const nav = { back: [], fwd: [] };

const $ = (id) => document.getElementById(id);
let view = null;
const isPage = (k) => typeof k === "string" && k.startsWith("@");
// File icons by type (Settings › Appearance › File icons), or the coloured dots.
const fileIcons = () => settings.fileIcons !== false;
const mark = (path) => (fileIcons() && path ? iconHtml(path) : '<span class="dot"></span>');
const isVirtual = (p) => (/^[a-z]+:/i.test(p) && !/^[A-Za-z]:\//.test(p)) || /^@http:/.test(p); // csharp:/metadata/…, an HTTP response

// ---------- paths ----------
const base = (p) => norm(p).split("/").pop();
const parent = (p) => { const s = norm(p); const i = s.lastIndexOf("/"); return i <= 0 ? s.slice(0, i + 1) || "/" : s.slice(0, i); };
const join = (a, b) => norm(a).replace(/\/$/, "") + "/" + norm(b).replace(/^\//, "");
// A drive root keeps its slash ("C:/"), so it's trimmed before adding one.
const isUnder = (p, root) => !!root && !!p && (p === root || p.toLowerCase().startsWith(root.toLowerCase().replace(/\/$/, "") + "/"));
const rel = (p) => (S.root && isUnder(p, S.root) ? p.slice(S.root.replace(/\/$/, "").length + 1) : p);
const isAbs = (p) => /^(\/|[A-Za-z]:\/)/.test(norm(p));
// Code that isn't yours to edit: toolchains, package caches, and the sources the C# servers make
// for a definition inside a NuGet package or the framework (Roslyn's MetadataAsSource, from Source
// Link or decompiled).
const TOOLCHAIN = /\/(\.rustup|\.cargo\/registry|\.cargo\/git|\.nuget|rustlib|dotnet\/packs|dotnet\/shared|MetadataAsSource|SourceLink|DecompiledSource)\//i;

// ---------- small ui helpers ----------
/** Calls every hook in a list; one that throws is logged and the rest still run (a broken
 *  module mustn't stop a save, a tab switch or a folder opening). Async hooks are awaited by no one. */
function each(list, ...args) {
  for (const f of list) {
    try { const r = f(...args); if (r && typeof r.catch === "function") r.catch((e) => console.error("hook", e)); }
    catch (e) { console.error("hook", e); }
  }
}
function toast(m, ms = 2600) { const el = $("toast"); el.textContent = m; el.classList.add("on"); clearTimeout(toast.t); toast.t = setTimeout(() => { el.classList.remove("on"); el.textContent = ""; }, ms); }
let uiQueued = false;
function scheduleUi() {
  if (uiQueued) return;
  uiQueued = true;
  requestAnimationFrame(() => { uiQueued = false; renderTabs(); renderTree(); renderProblems(); });
}
let sessT = null;
function saveSession() {
  clearTimeout(sessT);
  sessT = setTimeout(() => {
    if (!S.root) return;
    prefs.sessions[S.root] = { tabs: S.tabs.filter((k) => !isVirtual(k)), active: S.active, open: [...S.open], pinned: [...S.pinned].filter((k) => S.tabs.includes(k)) };
    for (const k of Object.keys(prefs.sessions)) if (!prefs.recent.includes(k)) delete prefs.sessions[k];
    savePrefs();
  }, 300);
}

// ---------- editor look ----------
// "cm-selecting" on the editor while any text is selected (see .cm-activeLine in the theme).
const selectingClass = EditorView.editorAttributes.compute(["selection"], (st) => (st.selection.ranges.some((r) => !r.empty) ? { class: "cm-selecting" } : {}));

const hl = HighlightStyle.define([
  { tag: [t.keyword, t.definitionKeyword, t.moduleKeyword, t.operatorKeyword], color: "var(--syn-kw)", fontWeight: "var(--syn-kw-weight)" },
  { tag: t.modifier, color: "var(--syn-mod)" },
  { tag: t.controlKeyword, color: "var(--syn-ctl)" },
  { tag: [t.typeName, t.className, t.namespace], color: "var(--syn-class)" },
  { tag: t.standard(t.typeName), color: "var(--syn-type)" },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.definition(t.function(t.variableName)), t.standard(t.variableName)], color: "var(--syn-fn)" },
  { tag: t.macroName, color: "var(--syn-macro)" },
  { tag: [t.string, t.special(t.string), t.character, t.regexp], color: "var(--syn-str)" },
  { tag: [t.number, t.bool], color: "var(--syn-num)" },
  { tag: t.atom, color: "var(--syn-const)" },
  { tag: [t.lineComment, t.blockComment, t.comment, t.docComment], color: "var(--syn-com)", fontStyle: "italic" },
  { tag: [t.meta, t.annotation, t.processingInstruction], color: "var(--syn-attr)" },
  { tag: t.labelName, color: "var(--syn-life)" },
  { tag: [t.self, t.special(t.variableName)], color: "var(--syn-self)" },
  { tag: t.constant(t.variableName), color: "var(--syn-const)" },
  { tag: [t.punctuation, t.operator, t.bracket, t.separator, t.derefOperator], color: "var(--syn-punct)" },
  { tag: t.tagName, color: "var(--syn-kw)" },
  { tag: [t.attributeName, t.propertyName], color: "var(--syn-type)" },
  { tag: t.heading, fontWeight: "600", color: "var(--ink)" },
  { tag: t.link, color: "var(--accent)", textDecoration: "underline" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strong, fontWeight: "600" },
  { tag: t.invalid, color: "var(--seal)" },
]);

const squiggle = (c) => ({ backgroundImage: "none", textDecoration: `underline wavy ${c}`, textDecorationSkipInk: "none", textUnderlineOffset: "3px" });
const theme = EditorView.theme({
  "&": { height: "100%", fontSize: "var(--code-size)", color: "var(--ink)", backgroundColor: "var(--bg)" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "var(--code-font)", lineHeight: "1.6" },
  ".cm-content": { caretColor: "var(--accent)", padding: "6px 0 40vh" },
  ".cm-gutters": { backgroundColor: "var(--bg)", color: "var(--faint)", border: "none" },
  ".cm-lineNumbers .cm-gutterElement": { padding: "0 8px 0 18px" },
  ".cm-activeLine": { backgroundColor: "var(--line-hl)" },
  // The current line's background sits above the selection, so it steps aside while text is selected.
  "&.cm-selecting .cm-activeLine": { backgroundColor: "transparent" },
  ".cm-activeLineGutter": { backgroundColor: "var(--line-hl)", color: "var(--muted)" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--accent)", borderLeftWidth: "2px" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": { backgroundColor: "var(--select) !important" },
  ".cm-selectionMatch": { backgroundColor: "color-mix(in srgb, var(--mark) 55%, transparent)" },
  "&.cm-focused .cm-matchingBracket": { backgroundColor: "var(--hover)", outline: "1px solid var(--line)" },
  ".cm-foldGutter .cm-gutterElement": { color: "var(--faint)", padding: "0 4px" },
  ".cm-foldPlaceholder": { backgroundColor: "var(--hover)", border: "none", color: "var(--muted)", padding: "0 6px" },
  ".cm-tooltip": { backgroundColor: "var(--bg)", border: "1px solid var(--line)", borderRadius: "8px", boxShadow: "var(--shadow)", color: "var(--ink)", overflow: "hidden" },
  ".cm-tooltip-autocomplete > ul": { fontFamily: "var(--code-font)", fontSize: "12.5px", maxHeight: "18em", minWidth: "260px" },
  ".cm-tooltip-autocomplete > ul > li": { padding: "2px 10px 2px 4px !important", lineHeight: "1.6" },
  ".cm-tooltip-autocomplete > ul > li[aria-selected]": { backgroundColor: "var(--select)", color: "var(--ink)" },
  ".cm-completionDetail": { color: "var(--faint)", fontStyle: "normal", marginLeft: "12px" },
  ".cm-completionMatchedText": { textDecoration: "none", color: "var(--accent)", fontWeight: "500" },
  ".cm-completionIcon": { opacity: ".55", width: "1.1em", paddingRight: ".4em" },
  ".cm-completionInfo": { padding: "0" },
  ".cm-diagnostic": { padding: "6px 10px", fontFamily: "var(--sans)", fontSize: "13px", whiteSpace: "pre-wrap", maxWidth: "640px" },
  ".cm-diagnostic-error": { borderLeft: "3px solid var(--seal)" },
  ".cm-diagnostic-warning": { borderLeft: "3px solid var(--warn)" },
  ".cm-diagnostic-info, .cm-diagnostic-hint": { borderLeft: "3px solid var(--info)" },
  ".cm-diagnosticSource": { color: "var(--faint)", fontSize: "12px" },
  ".cm-lintRange-error": squiggle("var(--seal)"),
  ".cm-lintRange-warning": squiggle("var(--warn)"),
  ".cm-lintRange-info": squiggle("var(--info)"),
  ".cm-lintRange-hint": { backgroundImage: "none", opacity: ".6" },
  ".cm-gutter-lint": { width: "auto" },
  ".cm-gutter-lint .cm-gutterElement": { padding: "0 0 0 6px", display: "flex", alignItems: "center" },
  ".cm-lint-marker": { width: "10px", height: "10px" },
  ".cm-panels": { backgroundColor: "var(--side)", color: "var(--ink)", fontFamily: "var(--sans)" },
  ".cm-panels-top": { borderBottom: "1px solid var(--line)" },
  ".cm-panels-bottom": { borderTop: "1px solid var(--line)" },
  ".cm-search": { fontSize: "13px", padding: "6px 10px" },
  ".cm-search label": { color: "var(--muted)" },
  ".cm-textfield": { background: "var(--bg)", border: "1px solid var(--line)", borderRadius: "4px", padding: "3px 6px" },
  ".cm-button": { backgroundImage: "none", background: "var(--bg)", border: "1px solid var(--line)", borderRadius: "4px", padding: "2px 10px" },
  ".cm-searchMatch": { backgroundColor: "color-mix(in srgb, var(--mark) 70%, transparent)" },
  ".cm-searchMatch-selected": { backgroundColor: "var(--mark)", outline: "1px solid var(--warn)" },
});

// Markdown for hover cards and docs. Rust and C# code blocks are highlighted.
const csParser = StreamLanguage.define(csharp).parser;
const FENCE = { "": rustLanguage.parser, rust: rustLanguage.parser, csharp: csParser, cs: csParser, "c#": csParser };
function inlineMd(s) {
  return esc(s)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\[`?([^\]`]+)`?\]/g, "<code>$1</code>");
}
/** Colours a code block (Markdown preview) like the editor. False if the language isn't known. */
function highlightInto(el, code, lang) {
  const parser = FENCE[lang] || fenceLanguage(lang)?.parser;
  if (!parser) return false;
  el.textContent = "";
  highlightCode(code, parser.parse(code), hl,
    (txt, cls) => { const sp = document.createElement("span"); if (cls) sp.className = cls; sp.textContent = txt; el.append(sp); },
    () => el.append("\n"));
  return true;
}
function renderMd(md, fallbackLang = "") {
  const el = document.createElement("div");
  el.className = "hv";
  const s = typeof md === "string" ? md : md?.value || "";
  const parts = s.split(/```([\w#]*)\n?([\s\S]*?)```/);
  for (let i = 0; i < parts.length; i += 3) {
    const text = parts[i];
    if (text && text.trim()) {
      for (const para of text.trim().split(/\n\s*\n/)) {
        if (/^-{3,}$/.test(para.trim())) { el.append(document.createElement("hr")); continue; }
        const p = document.createElement("p");
        p.innerHTML = inlineMd(para);
        el.append(p);
      }
    }
    if (i + 2 < parts.length) {
      const pre = document.createElement("pre");
      const code = parts[i + 2].replace(/\n$/, "");
      const parser = FENCE[(parts[i + 1] || fallbackLang).toLowerCase()];
      if (parser) {
        highlightCode(code, parser.parse(code), hl,
          (txt, cls) => { const sp = document.createElement("span"); if (cls) sp.className = cls; sp.textContent = txt; pre.append(sp); },
          () => pre.append("\n"));
      } else pre.textContent = code;
      el.append(pre);
    }
  }
  return el;
}

// A tooltip the keyboard can summon: info at the cursor, problem messages on F8.
const setInfo = StateEffect.define();
const infoField = StateField.define({
  create: () => null,
  update(v, tr) {
    for (const e of tr.effects) if (e.is(setInfo)) return e.value;
    return v && (tr.docChanged || tr.selection) ? null : v;
  },
  provide: (f) => showTooltip.from(f),
});
function showInfoAt(pos, dom) {
  view.dispatch({ effects: setInfo.of({ pos, above: true, create: () => ({ dom }) }) });
}
const closeInfo = (v) => { if (!v.state.field(infoField, false)) return false; v.dispatch({ effects: setInfo.of(null) }); return true; };

// ---------- language servers ----------
const servers = {};
const readyHooks = []; // called when a language server becomes ready
// Windows paths ignore case: C:/Proj/a.rs from a server and c:/proj/a.rs typed somewhere are the
// same file. An open file keeps the spelling it was opened with; other spellings map to it.
const winPath = (p) => /^[A-Za-z]:\/|^\/\//.test(p);
function known(path) {
  path = norm(path);
  if (S.bufs.has(path) || !winPath(path)) return path;
  const low = path.toLowerCase();
  for (const k of S.bufs.keys()) if (k.toLowerCase() === low) return k;
  for (const k of S.tabs) if (k.toLowerCase() === low) return k;
  return path;
}
// Errors and warnings from a build (dotnet build's file(line,col): error CS…), shown in Problems
// and in the editor for files the language server hasn't said anything about; a newer build
// replaces them, and the server's own (fresher) list for a file wins.
let buildDiagPaths = new Set();
function setBuildProblems(map) {
  // Problems from `ledger audit` (source "audit") stay alongside build problems.
  for (const p of buildDiagPaths) {
    const left = (S.diags.get(p) || []).filter((d) => d.source !== "build");
    if (left.every((d) => d.source === "audit")) { if (left.length) S.diags.set(p, left); else S.diags.delete(p); if (S.bufs.has(p)) applyDiags(p); }
  }
  buildDiagPaths = new Set();
  for (const [raw, list] of map) {
    const p = known(raw);
    const cur = S.diags.get(p);
    if (cur?.length && cur.some((d) => d.source !== "build" && d.source !== "audit")) continue;
    S.diags.set(p, [...list.map((d) => ({ ...d, source: "build" })), ...(cur || []).filter((d) => d.source === "audit")]);
    buildDiagPaths.add(p);
    if (S.bufs.has(p)) applyDiags(p);
  }
  renderProblems();
  scheduleUi();
}
// Problems from somewhere other than a language server or a build, by source ("audit": `ledger
// audit` in the terminal). Each call replaces that source's problems everywhere.
const extraDiags = new Map(); // source -> Map(path -> diagnostics)
function setProblems(source, map) {
  const old = extraDiags.get(source) || new Map();
  const next = new Map();
  for (const [raw, list] of map) if (list.length) next.set(known(raw), list.map((d) => ({ ...d, source })));
  extraDiags.set(source, next);
  for (const p of new Set([...old.keys(), ...next.keys()])) {
    const all = [...(S.diags.get(p) || []).filter((d) => d.source !== source), ...(next.get(p) || [])];
    if (all.length) S.diags.set(p, all); else S.diags.delete(p);
    if (S.bufs.has(p)) applyDiags(p);
  }
  renderProblems();
  scheduleUi();
}
const lspHooks = {}; // filled in by other modules (lspmore.js)
const dotnetHooks = {}; // dotnet.js: { opts(P) -> { startup, config, framework, profile, watch } }
const lspHandlers = {
  diagnostics(path, list) {
    path = known(path);
    // Problems from `ledger audit` on package lines stay alongside the server's.
    const shown = [...list.filter((d) => (d.severity || 1) <= 4), ...(extraDiags.get("audit")?.get(path) || [])];
    if (shown.length) S.diags.set(path, shown); else S.diags.delete(path);
    applyDiags(path);
    scheduleUi();
  },
  status: (srv) => {
    renderServer();
    if (srv.state.text?.startsWith("ready")) { for (const [p, b] of S.bufs) if (serverOf(b) === srv) scheduleHints(p, 50); each(readyHooks, srv); }
  },
  refreshHints: (srv) => { for (const [p, b] of S.bufs) if (serverOf(b) === srv) scheduleHints(p, 50); },
  semanticRefresh: () => lspHooks.semanticRefresh?.(),
  message: (m) => toast(m, 5000),
  applyEdit: (we) => applyWorkspaceEdit(we).then(() => true),
};
servers.rust = new Lsp("rust", "rust-analyzer", lspHandlers);
servers.csharp = new Lsp("csharp", "C#", lspHandlers);
servers.web = new Lsp("web", "TypeScript", lspHandlers);
servers.css = new Lsp("css", "CSS", lspHandlers);
servers.html = new Lsp("html", "HTML", lspHandlers);
servers.json = new Lsp("json", "JSON", lspHandlers);
servers.lua = new Lsp("lua", "Lua", lspHandlers);

// The completions a language brings itself (HTML tags and attributes, CSS
// properties, JS keywords and local names), used when no server is running.
async function langDataSource(ctx) {
  for (const s of ctx.state.languageDataAt("autocomplete", ctx.pos)) {
    const r = await (typeof s === "function" ? s(ctx) : completeFromList(s)(ctx));
    if (r) return r;
  }
  return null;
}
initTailwind({
  run: (dir, args) => invoke("run_capture", { cwd: dir, program: "node", args }).then((r) => (r.code === 0 ? r.out : "")),
  dir: () => (trusted() && S.ctx?.node ? S.ctx.dir : null), // reading Tailwind's config runs the project's code
  cacheGet: (key) => invoke("cache_get", { key }),
  cacheSet: (key, value) => invoke("cache_set", { key, value }).catch(() => {}),
});

// Arguments for the program (Run and Debug) and, for debugging, lines it reads from its input:
// per project (or per file for single files), kept in prefs. "Run and Debug: arguments and input…"
const runKey = (dir) => norm(dir || S.ctx?.dir || S.root || "");
const runOpts = (dir) => (prefs.runOpts || {})[runKey(dir)] || {};
async function editRunOpts() {
  if (!S.root) { toast("Open a folder first."); return; }
  const P = await updateCtx();
  const dir = P?.dir || (S.active ? parent(S.active) : S.root), o = runOpts(dir);
  const args = await promptText(`Arguments for ${base(dir)} when you Run or Debug it`, o.args || "", 'e.g. --verbose data.txt "two words" (leave empty for none)');
  if (args == null) return;
  const input = await promptText("Input for debugging: the lines it reads (a debugged program can't be typed to)", o.input || "", "Separate lines with \\n, e.g. Rhys\\n42 (leave empty for none). Run uses the Input box instead.");
  if (input == null) return;
  prefs.runOpts = { ...(prefs.runOpts || {}), [runKey(dir)]: { args: args.trim(), input } };
  if (!args.trim() && !input) delete prefs.runOpts[runKey(dir)];
  savePrefs();
  toast(args.trim() || input ? `${base(dir)} runs with ${args.trim() ? `arguments ${args.trim()}` : "no arguments"}${input ? ` and, when debugging, ${input.split("\\n").length} line${input.split("\\n").length === 1 ? "" : "s"} of input` : ""}.` : `${base(dir)} runs with no arguments.`, 5000);
}
const splitArgs = (s) => (String(s || "").match(/"[^"]*"|\S+/g) || []).map((a) => a.replace(/^"|"$/g, ""));
function serverSpec(id) {
  if (id === "rust") {
    // A folder with no Cargo.toml of its own (a course folder holding one
    // project per lesson, say) gets each project in it handed over by name.
    const linked = S.proj.rust ? [] : projectDirs().filter((d) => S.files.includes(join(d, "Cargo.toml"))).map((d) => join(d, "Cargo.toml"));
    return {
    exe: settings.rustAnalyzer || "rust-analyzer", args: [],
    initOptions: {
      // Build scripts and proc macros are the project's own code: only in folders you trust.
      checkOnSave: true, check: { command: settings.rustCheck || "check" }, cargo: { buildScripts: { enable: trusted() } }, procMacro: { enable: trusted() },
      inlayHints: { typeHints: { enable: true }, parameterHints: { enable: true }, chainingHints: { enable: true }, closingBraceHints: { enable: false } },
      ...(linked.length ? { linkedProjects: linked } : {}),
    },
    missing: "rust-analyzer isn't installed. Open Settings (Ctrl+P) and use the install button, or run: rustup component add rust-analyzer rust-src",
  };
  }
  const SCHEMA = (f, name) => ({ fileMatch: [].concat(f), url: "https://json.schemastore.org/" + name + ".json" });
// Schemas for common config files (SchemaStore), so they complete and get checked.
  const JSON_SCHEMAS = [
  SCHEMA("package.json", "package"), SCHEMA(["tsconfig.json", "tsconfig.*.json"], "tsconfig"), SCHEMA(["jsconfig.json", "jsconfig.*.json"], "jsconfig"),
  SCHEMA([".eslintrc", ".eslintrc.json"], "eslintrc"), SCHEMA([".prettierrc", ".prettierrc.json"], "prettierrc"), SCHEMA([".babelrc", "babel.config.json"], "babelrc"),
  SCHEMA("vercel.json", "vercel"), SCHEMA("turbo.json", "turbo"), SCHEMA(["deno.json", "deno.jsonc"], "deno"), SCHEMA("lerna.json", "lerna"),
  SCHEMA("composer.json", "composer"), SCHEMA("appsettings*.json", "appsettings"), SCHEMA("global.json", "global"), SCHEMA("launchSettings.json", "launchsettings"),
  SCHEMA(".luarc.json", "luarc"), SCHEMA(["manifest.json", "*.webmanifest"], "web-manifest-combined"), SCHEMA("components.json", "shadcn-ui"),
];
  if (id === "json") return {
    exe: "vscode-json-language-server", args: ["--stdio"], initOptions: { provideFormatter: true },
    settings: { json: { validate: { enable: true }, format: { enable: true }, schemas: JSON_SCHEMAS } },
    missing: "The JSON language server isn't installed. Open Settings (Ctrl+P) › Languages and install the web language servers.",
  };
  if (id === "lua") return {
    exe: settings.luaServer || "lua-language-server", args: [],
    settings: { Lua: { runtime: { version: settings.luaVersion || "Lua 5.4" }, telemetry: { enable: false }, workspace: { checkThirdParty: false }, hint: { enable: true } } },
    missing: "The Lua language server isn't installed. Open Settings (Ctrl+P) › Languages and install it.",
  };
  if (id === "css" || id === "html") {
    // Tailwind's @theme, @apply, @tailwind… aren't plain CSS; the server shouldn't call them mistakes.
    const lint = { unknownAtRules: "ignore" };
    return {
      exe: `vscode-${id}-language-server`, args: ["--stdio"],
      initOptions: { provideFormatter: true, embeddedLanguages: { css: true, javascript: true } },
      settings: { css: { lint }, scss: { lint }, less: { lint }, html: { suggest: { html5: true }, validate: { scripts: true, styles: true } } },
      missing: "The HTML and CSS language servers aren't installed. Open Settings (Ctrl+P) › Languages and install them.",
    };
  }
  if (id === "web") return {
    exe: "typescript-language-server", args: ["--stdio"],
    // In a restricted folder the server uses the computer's own TypeScript, not the project's
    // node_modules/typescript (which is the project's code).
    // Elsewhere it uses the project's, unless that has none (TypeScript 7 has no tsserver.js): then
    // the computer's (TypeScript 6, installed next to 7 for this).
    initOptions: { ...(globalTs ? { tsserver: !trusted() ? { path: globalTs } : { fallbackPath: globalTs } } : {}), preferences: { includeCompletionsForModuleExports: true, includeCompletionsWithInsertText: true, includeCompletionsForImportStatements: true, includeInlayParameterNameHints: "literals", includeInlayFunctionLikeReturnTypeHints: false } },
    missing: "The JavaScript and TypeScript language server isn't installed. Open Settings (Ctrl+P) › Languages and install it.",
  };
  // C#: csharp-ls, Microsoft's Roslyn server (loads the projects it finds under the folder by
  // itself with --autoLoadProjects), or a server of your choice.
  const kind = settings.csharpKind || (settings.csharpServer && settings.csharpServer !== "csharp-ls" ? "custom" : "csharp-ls");
  if (kind === "roslyn") return {
    exe: "roslyn-language-server", args: ["--stdio", "--autoLoadProjects", "--logLevel", "Warning"], initOptions: {},
    // Go to definition into NuGet packages and the framework: their source from Source Link when
    // the package publishes it, decompiled when not.
    settings: { navigation: { dotnet_navigate_to_decompiled_sources: true, dotnet_navigate_to_source_link_and_embedded_sources: true } },
    missing: "Roslyn isn't installed. Open Settings (Ctrl+P) › C# and .NET and use the install button, or run: dotnet tool install --global roslyn-language-server --prerelease",
  };
  return {
    exe: kind === "custom" ? settings.csharpServer || "csharp-ls" : "csharp-ls", args: kind === "custom" ? splitArgs(settings.csharpArgs) : [], initOptions: {},
    missing: "The C# language server isn't installed. Open Settings (Ctrl+P) and use the install button, or run: dotnet tool install --global csharp-ls",
  };
}
const serverOf = (b) => (b && LANGS[b.lang].server && !b.virtual ? servers[LANGS[b.lang].server] : null);
// Running for this folder: alive, not just asked to start (a missing server stays not-started, so
// the editor's own completions take over and the next file open tries again).
const started = (srv) => !!S.root && srv.root === S.root && srv.gen > 0 && !!srv.alive;
// Servers that load the project itself; in a restricted folder they wait for trust.
const NEEDS_TRUST = new Set(["rust", "csharp", "lua"]);
let globalTs = null;
invoke("global_tsserver").then((p) => { globalTs = p ? norm(p) : null; }, () => {});
function startServer(id) {
  if (!S.root) return null;
  const srv = servers[id], root = S.root;
  if ((NEEDS_TRUST.has(id) || (id === "web" && !globalTs)) && !trusted()) {
    srv.setStatus("restricted", false, false, `${srv.label} ${id === "web" ? "would load the project's own TypeScript" : "loads the project's own code"}, so it only runs in folders you trust. Click Restricted in the status bar to trust this folder.`);
    return null;
  }
  // Several callers ask at once while a folder opens; they all share one start.
  if (srv.starting && srv.startingRoot === root) return srv.starting;
  srv.startingRoot = root;
  srv.starting = (async () => {
    await loadFiles();
    if (S.root !== root) return;
    // Look again: TypeScript 6 may have been installed since Ledger started.
    if (id === "web" && !globalTs) globalTs = await invoke("global_tsserver").then((p) => (p ? norm(p) : null), () => null);
    if (await srv.start(root, serverSpec(id))) {
      for (const [p, b] of S.bufs) if (LANGS[b.lang].server === id && !b.virtual && !b.ro) { b.sent = b.state.doc; b.pend = null; srv.open(p, b.state.doc.toString(), LANGS[b.lang].languageId); }
    }
  })().finally(() => { if (srv.startingRoot === root) srv.starting = null; });
  return srv.starting;
}
function ensureServer(lang) {
  const id = LANGS[lang].server;
  if (id && S.root && !started(servers[id]) && !servers[id].starting) startServer(id);
}

function syncDoc(path, doc) {
  const b = S.bufs.get(path), srv = serverOf(b);
  if (!srv || b.ro) return;
  doc = doc || b.state.doc;
  clearTimeout(b.ct);
  if (b.sent === doc) return;
  // The edits since the last sync, when they lead from what the server has to this text.
  let edits = null;
  if (b.pend && b.sent && doc === b.state.doc && b.pend.length === b.sent.length && b.pend.newLength === doc.length) {
    edits = [];
    const old = b.sent;
    b.pend.iterChanges((fa, ta, fb, tb, ins) => edits.push({ range: { start: toPos(old, fa), end: toPos(old, ta) }, text: ins.toString() }));
    edits.reverse(); // last first, so each range is still where it was in the old text
  }
  b.sent = doc; b.pend = null;
  srv.change(path, () => doc.toString(), LANGS[b.lang].languageId, edits);
}

function applyDiags(path) {
  const b = S.bufs.get(path);
  if (!b) return;
  const doc = b.state.doc;
  const list = (S.diags.get(path) || []).map((d) => {
    let from = toOffset(doc, d.range.start), to = toOffset(doc, d.range.end);
    if (to < from) [from, to] = [to, from];
    const code = d.code == null ? "" : typeof d.code === "object" ? d.code.value : d.code;
    return { from, to, severity: severity(d.severity || 1), message: d.message, source: [d.source, code].filter(Boolean).join(" ") || undefined };
  });
  dispatchBuf(path, (st) => setDiagnostics(st, list));
}

function completionSource(path) {
  return async (ctx) => {
    const b = S.bufs.get(path), srv = serverOf(b);
    const word = ctx.matchBefore(/\w*$/);
    const prev = ctx.state.sliceDoc(Math.max(0, ctx.pos - 2), ctx.pos);
    const trig = word.from === word.to && (/\.$/.test(prev) ? "." : /::$/.test(prev) ? ":" : null);
    if (!ctx.explicit && !trig && word.from === word.to) return null;
    if (!srv) return null;
    if (!ctx.explicit && inClassList(ctx)) return null; // Tailwind answers inside class lists
    syncDoc(path, ctx.state.doc);
    const res = await srv.request("textDocument/completion", {
      ...srv.at(path, ctx.state.doc, ctx.pos),
      context: trig ? { triggerKind: 2, triggerCharacter: trig } : { triggerKind: 1 },
    });
    if (!res || ctx.aborted) return null;
    // Big lists (TypeScript sends thousands): keep what can match the typed word, sort cheaply, and let
    // the editor narrow this list as you type instead of asking the server on every key.
    const typed = ctx.state.sliceDoc(word.from, ctx.pos).toLowerCase();
    const key = (it) => (it.filterText || it.label).toLowerCase();
    let items = Array.isArray(res) ? res : res.items || [];
    if (typed) items = items.filter((it) => key(it).startsWith(typed[0]));
    let reuse = !res.isIncomplete;
    if (items.length > 1500) { items = items.filter((it) => key(it).startsWith(typed)); reuse = false; }
    items = items.map((it) => [it.sortText || it.label, it]).sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0)).slice(0, 1500).map((p) => p[1]);
    return {
      from: word.from,
      validFor: reuse ? (text) => /^\w*$/.test(text) && text.toLowerCase().startsWith(typed) : undefined,
      options: items.map((it, i) => ({
        label: it.filterText || it.label,
        displayLabel: it.label + (it.labelDetails?.detail || ""),
        detail: it.labelDetails?.description || it.detail || "",
        type: completionType(it.kind),
        boost: Math.max(-99, 60 - i),
        apply: (v, _c, from, to) => applyCompletion(v, it, from, to),
        info: it.documentation ? () => renderMd(it.documentation, LANGS[b.lang].languageId) : undefined,
      })),
    };
  };
}

function applyCompletion(v, it, from, to) {
  const doc = v.state.doc;
  let text = it.insertText || it.label, rFrom = from, rTo = to;
  const te = it.textEdit;
  if (te) {
    const range = te.range || te.replace || te.insert;
    text = te.newText;
    rFrom = Math.min(from, toOffset(doc, range.start));
    rTo = Math.max(to, toOffset(doc, range.end));
  }
  const { text: plainText, cursor } = it.insertTextFormat === 2 ? unsnippet(text) : { text, cursor: text.length };
  const main = { from: rFrom, to: rTo, insert: plainText };
  const extra = (it.additionalTextEdits || []).map((e) => ({ from: toOffset(doc, e.range.start), to: toOffset(doc, e.range.end), insert: e.newText }));
  let cs;
  try { cs = v.state.changes([main, ...extra]); } catch { cs = v.state.changes([main]); }
  v.dispatch({ changes: cs, selection: { anchor: cs.mapPos(rFrom, -1) + cursor }, scrollIntoView: true, userEvent: "input.complete" });
}

function hoverMarkdown(r) {
  if (!r || !r.contents) return "";
  const block = (x) => (typeof x === "string" ? x : "```" + (x.language || "") + "\n" + x.value + "\n```");
  const c = r.contents;
  return (Array.isArray(c) ? c.map(block).join("\n\n") : c.kind ? c.value : block(c)) || "";
}
const hoverSource = (path) => async (v, pos) => {
  const b = S.bufs.get(path), srv = serverOf(b);
  if (!srv) return null;
  syncDoc(path, v.state.doc);
  const r = await srv.request("textDocument/hover", srv.at(path, v.state.doc, pos));
  const md = hoverMarkdown(r);
  if (!md.trim()) return null;
  let from = pos, to = pos;
  if (r.range) { from = toOffset(v.state.doc, r.range.start); to = toOffset(v.state.doc, r.range.end); }
  return { pos: from, end: to, above: true, create: () => ({ dom: renderMd(md, LANGS[b.lang].languageId) }) };
};

/** The words already in the file, as completions: not the one being typed. */
function fileWords(ctx) {
  const r = completeAnyWord(ctx);
  if (!r) return r;
  const typed = ctx.state.sliceDoc(r.from, ctx.pos);
  return { ...r, options: r.options.filter((o) => o.label !== typed) };
}
function needServer(b, what) {
  const srv = serverOf(b);
  if (!srv) { toast(`${what} isn't available for ${b.virtual ? "this" : LANGS[b.lang].name} file.`); return null; }
  if (!srv.alive) { toast(serverTrouble(srv), 7000); return null; }
  return srv;
}
/** "rust-analyzer", or "the C# language server" for servers named after their language. */
const serverName = (srv) => (/server|analyzer|-ls$/i.test(srv.label) ? srv.label : `${srv.label} language server`);
/** Why a language server can't answer, and what to do about it: the same words for every command. */
function serverTrouble(srv) {
  const s = srv.state || {};
  if (s.text === "not installed") return serverSpec(srv.id)?.missing || s.detail || `${srv.label} isn't installed. Open Settings (Ctrl+P) to install it.`;
  if (s.text === "restricted") return s.detail;
  if (srv.starting || s.busy) return `${srv.label} is still starting. Try again in a moment.`;
  return s.detail || `${srv.label} isn't running. Click it in the status bar to start it again.`;
}
// Where each server is installed or set up in Settings (the status bar item opens it there).
const SERVER_SETTING = { rust: "sRa", csharp: "sCsKind", lua: "sLuaLs" };
function openServerSettings(id) {
  openSettings();
  setTimeout(() => {
    const el = document.getElementById(SERVER_SETTING[id]) || document.getElementById("sInst");
    el?.scrollIntoView({ block: "center" });
    (el?.closest(".row")?.querySelector("button") || el)?.focus?.();
  }, 150);
}

async function goToDefinition(path = S.active, pos) {
  const b = S.bufs.get(path);
  if (!b) return;
  if (app.casNav?.handles(b)) return app.casNav.definition(path, pos);
  if (app.textNav?.handles(b)) return app.textNav.definition();
  const srv = needServer(b, "Go to definition");
  if (!srv) return;
  pos ??= view.state.selection.main.head;
  syncDoc(path, b.state.doc);
  const r = await srv.request("textDocument/definition", srv.at(path, b.state.doc, pos));
  const loc = Array.isArray(r) ? r[0] : r;
  if (!loc) { toast("No definition found."); return; }
  const uri = loc.targetUri || loc.uri;
  await openFile(uriToPath(uri), (loc.targetSelectionRange || loc.range).start, { uri, server: srv });
}

// Formatters that aren't a language server (Prettier for web files): (path, buffer) -> an async
// function from the text to the formatted text (null when it couldn't), or null for files it skips.
const formatters = [];
// Rust without rust-analyzer running: rustfmt itself, on the text as it is in the editor, with the
// project's edition from Cargo.toml.
formatters.push((path, b) => {
  if (b.lang !== "rust" || b.virtual || started(servers.rust)) return null;
  return async (text) => {
    const P = await projectFor(path).catch(() => null);
    const dir = P?.dir || parent(path);
    let edition = "2021";
    try { edition = /^\s*edition\s*=\s*"(\d{4})"/m.exec(await invoke("read_file", { path: join(dir, "Cargo.toml") }))?.[1] || edition; } catch {}
    const r = await invoke("run_capture", { cwd: dir, program: "rustfmt", args: ["--emit", "stdout", "--edition", edition], input: text, timeoutMs: 20000 }).catch((e) => ({ code: -1, out: "", err: String(e) }));
    if (r.code === 0 && r.out) return r.out;
    toast(/not found|No such file|cannot find/i.test(r.err || "") ? "rustfmt isn't installed (rustup component add rustfmt)." : "rustfmt couldn't format it: " + ((r.err || "").split("\n").find((l) => /error/i.test(l)) || "fix the syntax errors first."), 6000);
    return null;
  };
});
// C# without its language server: dotnet format's whitespace pass on a copy of the editor's text
// (in the project's obj/, with the nearest .editorconfig), so the file on disk isn't touched.
formatters.push((path, b) => {
  if (b.lang !== "csharp" || b.virtual || started(servers.csharp)) return null;
  return async (text) => {
    const P = await projectFor(path).catch(() => null);
    const dir = P?.dir || parent(path), tmp = join(dir, "obj", ".ledger-format"), file = join(tmp, base(path));
    let conf = null;
    for (let d = parent(path); d && (isUnder(d, S.root) || d === S.root); d = parent(d)) {
      conf = await invoke("read_file", { path: join(d, ".editorconfig") }).catch(() => null);
      if (conf != null || d === S.root || parent(d) === d) break;
    }
    try {
      await invoke("create_dir", { path: tmp }).catch(() => {}); // already there: fine
      await invoke("write_file", { path: file, contents: text });
      await invoke("write_file", { path: join(tmp, ".editorconfig"), contents: "root = true\n" + (conf || "[*.cs]\nindent_style = space\nindent_size = 4\n") });
    } catch (e) { toast("Couldn't format: " + e); return null; }
    const r = await invoke("run_capture", { cwd: tmp, program: "dotnet", args: ["format", "whitespace", tmp, "--folder"], timeoutMs: 60000 }).catch((e) => ({ code: -1, out: "", err: String(e) }));
    if (r.code !== 0) { toast("dotnet format couldn't format it: " + ((r.err || r.out || "").trim().split("\n").pop() || "is the .NET SDK installed?"), 6000); return null; }
    return invoke("read_file", { path: file }).catch(() => null);
  };
});
const formatterFor = (path, b) => (b && !b.ro ? formatters.map((f) => f(path, b)).find(Boolean) : null);
/** The changes from `a` to `b` as small edits, so the cursor, bookmarks and folds stay where they were. */
function smallChanges(a, b) {
  return diff(a, b, { scanLimit: 5000, timeout: 300 }).map((c) => ({ from: c.fromA, to: c.toA, insert: b.slice(c.fromB, c.toB) }));
}
/** `late.off` set: the caller stopped waiting (a save went ahead), so a late answer is dropped. */
async function formatBuffer(path, late = {}) {
  const b = S.bufs.get(path), srv = serverOf(b);
  const fmt = formatterFor(path, b);
  if (fmt) {
    const before = b.state.doc.toString();
    const out = await fmt(before, late);
    if (out == null) return false;
    const now = S.bufs.get(path);
    if (late.off || !now || now.state.doc.toString() !== before) return true; // edited meanwhile: leave it
    if (out !== before) dispatchBuf(path, { changes: smallChanges(before, out.replace(/\r\n/g, "\n")), userEvent: "format" });
    return true;
  }
  if (!b || b.ro || !srv?.alive) return false;
  const doc = b.state.doc;
  syncDoc(path, doc);
  const edits = await srv.request("textDocument/formatting", { textDocument: { uri: pathToUri(path) }, options: { tabSize: indentOf(b).size, insertSpaces: !indentOf(b).tabs } });
  if (!edits || !edits.length) return !!edits;
  // Typed more while the server worked: its edits are for the old text, so leave it.
  if (late.off || S.bufs.get(path)?.state.doc !== doc) return true;
  dispatchBuf(path, { changes: edits.map((e) => ({ from: toOffset(doc, e.range.start), to: toOffset(doc, e.range.end), insert: e.newText })), userEvent: "format" });
  return true;
}
async function formatActive() {
  const b = S.bufs.get(S.active);
  if (!b || b.ro) return;
  if (!formatterFor(S.active, b) && !needServer(b, "Formatting")) return;
  if (!(await formatBuffer(S.active)) && !formatterFor(S.active, b)) toast("Couldn't format. Fix syntax errors first.");
}

async function renameSymbol() {
  const path = S.active, b = S.bufs.get(path);
  if (!b || b.ro) return;
  if (app.casNav?.handles(b)) return app.casNav.rename(path);
  if (app.textNav?.handles(b)) return app.textNav.rename();
  const srv = needServer(b, "Rename");
  if (!srv) return;
  const pos = view.state.selection.main.head;
  const w = view.state.wordAt(pos);
  const cur = w ? view.state.sliceDoc(w.from, w.to) : "";
  const name = await promptText("Rename symbol", cur);
  if (!name || name === cur) return;
  const before = view.state.doc;
  syncDoc(path, before);
  const we = await srv.request("textDocument/rename", { ...srv.at(path, before, pos), newName: name });
  if (!we) { toast("Can't rename that."); return; }
  if (S.bufs.get(path)?.state.doc !== before) { toast("The file changed while the rename was worked out. Try again."); return; }
  const n = await applyWorkspaceEdit(we);
  toast(`Renamed in ${n} file${n === 1 ? "" : "s"}. Unsaved files are marked.`);
}

const notAfter = (a, b) => a.line < b.line || (a.line === b.line && a.character <= b.character);
/** Fixes a checker's message spells out, for files with no server: "Did you mean summary?" */
function suggestedFixes(diags, doc, pos) {
  const out = [];
  for (const d of diags) {
    const from = toOffset(doc, d.range.start), to = toOffset(doc, d.range.end);
    if (pos < from || pos > Math.max(to, from + 1)) continue;
    const m = /did you mean\s+[`'"]?([A-Za-z_$][\w$.]*)[`'"]?\s*\??/i.exec(d.message || "");
    if (!m) continue;
    // The word the message is about: the one at its start.
    const line = doc.lineAt(from), rest = line.text.slice(from - line.from);
    const w = /^[A-Za-z_$][\w$]*/.exec(rest);
    if (!w || w[0] === m[1]) continue;
    out.push({ title: `Change ${w[0]} to ${m[1]}`, from, to: from + w[0].length, insert: m[1] });
  }
  return out;
}
async function codeActions() {
  const path = S.active, b = S.bufs.get(path);
  if (!b || b.ro) return;
  // No server (Lust): the fixes the checker's own messages suggest.
  if (!serverOf(b)?.alive) {
    const fixes = suggestedFixes(S.diags.get(path) || [], view.state.doc, view.state.selection.main.head);
    if (fixes.length) {
      const i = fixes.length === 1 ? 0 : await choose("Quick fixes", fixes.map((f) => f.title), true);
      if (i == null || i < 0) return;
      view.dispatch({ changes: { from: fixes[i].from, to: fixes[i].to, insert: fixes[i].insert }, userEvent: "input.fix" });
      return;
    }
    if (!serverOf(b)) { toast("No quick fixes here."); return; }
  }
  const srv = needServer(b, "Quick fixes");
  if (!srv) return;
  syncDoc(path, view.state.doc);
  const sel = view.state.selection.main, doc = view.state.doc;
  const range = { start: toPos(doc, sel.from), end: toPos(doc, sel.to) };
  const diagnostics = (S.diags.get(path) || []).filter((d) => notAfter(d.range.start, range.end) && notAfter(range.start, d.range.end));
  const res = await srv.request("textDocument/codeAction", { textDocument: { uri: pathToUri(path) }, range, context: { diagnostics, triggerKind: 1 } });
  const list = (res || []).filter((a) => !a.disabled);
  if (!list.length) { toast("No quick fixes or refactors here."); return; }
  const i = await choose("Quick fixes and refactors", list.map((a) => a.title), true);
  if (i == null) return;
  let a = list[i];
  if (S.bufs.get(path)?.state.doc !== doc) { toast("The file changed in the meantime. Try again."); return; }
  if (typeof a.command === "string") { await srv.request("workspace/executeCommand", { command: a.command, arguments: a.arguments }); return; }
  if (!a.edit && srv.caps?.codeActionProvider?.resolveProvider) a = (await srv.request("codeAction/resolve", a)) || a;
  if (a.edit && S.bufs.get(path)?.state.doc !== doc) { toast("The file changed in the meantime. Try again."); return; }
  if (a.edit) await applyWorkspaceEdit(a.edit);
  if (a.command) await srv.request("workspace/executeCommand", { command: a.command.command, arguments: a.command.arguments });
}

async function showInfo() {
  const path = S.active, b = S.bufs.get(path);
  if (!b) return;
  const pos = view.state.selection.main.head, doc = view.state.doc;
  const parts = [];
  for (const d of S.diags.get(path) || []) {
    const from = toOffset(doc, d.range.start), to = toOffset(doc, d.range.end);
    if (pos >= from && pos <= Math.max(to, from + 1)) parts.push(`**${severity(d.severity || 1)}:** ${d.message}`);
  }
  const srv = serverOf(b);
  if (srv?.alive) {
    syncDoc(path, doc);
    const md = hoverMarkdown(await srv.request("textDocument/hover", srv.at(path, doc, pos)));
    if (md.trim()) parts.push(md);
  } else if (app.casNav?.handles(b)) {
    // Cas: what the name is and its type, or a ready-made tool's signature and help (cas info).
    const md = await app.casNav.info(path, pos);
    if (md == null) return; // it said why (Cas missing or too old)
    if (md) parts.push(md);
  } else if (app.textNav?.handles(b)) {
    // Lust: the same as the mouse hover (a style word or piece), else where the name is declared.
    const md = (await app.lustHoverAt?.(view, pos)) || (await app.textNav.info());
    if (md) parts.push(md);
  }
  if (!parts.length) { toast("Nothing to show at the cursor."); return; }
  if (S.active === path) showInfoAt(pos, renderMd(parts.join("\n\n---\n\n"), LANGS[b.lang].languageId));
}

async function applyWorkspaceEdit(we) {
  const byFile = new Map();
  for (const [uri, edits] of Object.entries(we.changes || {})) byFile.set(known(uriToPath(uri)), { edits });
  for (const dc of we.documentChanges || []) {
    if (dc.kind === "rename") {
      // Rust-analyzer renaming a module, say: the file moves, and so does its tab.
      const from = norm(uriToPath(dc.oldUri)), to = norm(uriToPath(dc.newUri));
      if (!(await closePagesUnder(from))) continue;
      try { await invoke("rename_path", { from, to }); await movedOnDisk(from, to); } catch (e) { toast(String(e)); }
      continue;
    }
    if (dc.kind) continue;
    byFile.set(known(uriToPath(dc.textDocument.uri)), { edits: dc.edits, version: dc.textDocument.version, uri: dc.textDocument.uri });
  }
  // First work out every file's new text, and only change anything when all of them work out: a
  // rename across ten files mustn't stop half-way.
  const plan = [];
  for (const [path, { edits, version, uri }] of byFile) {
    try {
      const b = S.bufs.get(path);
      // Edits made for an older version of an open file would land in the wrong places.
      const sent = version != null && Object.values(servers).map((srv) => srv.versions?.get(uri)).find((v) => v != null);
      // With no version (a code action run on the server), the edit is for the text the server last
      // saw: refuse it too when the buffer has changed since.
      if (b && ((sent != null && version != null && sent !== version) || (b.sent && b.sent !== b.state.doc))) throw new Error(`${base(path)} changed since the server worked this out`);
      if (b) {
        const doc = b.state.doc;
        const cs = ChangeSet.of(edits.map((e) => ({ from: toOffset(doc, e.range.start), to: toOffset(doc, e.range.end), insert: e.newText })), doc.length);
        plan.push({ path, b, cs });
      } else {
        const [stamp] = await invoke("file_stats", { paths: [path] });
        let { text: raw, encoding } = await invoke("read_text", { path });
        const bom = raw.startsWith("\uFEFF");
        if (bom) raw = raw.slice(1);
        const doc = Text.of(raw.split(/\r?\n/));
        const cs = ChangeSet.of(edits.map((e) => ({ from: toOffset(doc, e.range.start), to: toOffset(doc, e.range.end), insert: e.newText })), doc.length);
        let out = cs.apply(doc).toString();
        if (raw.includes("\r\n")) out = out.replace(/\n/g, "\r\n");
        plan.push({ path, stamp, old: (bom ? "\uFEFF" : "") + raw, contents: (bom ? "\uFEFF" : "") + out, encoding });
      }
    } catch (e) { toast(`Nothing was changed: couldn't edit ${base(path)} (${e.message || e}).`, 6000); return 0; }
  }
  for (const p of plan) {
    if (p.b) { dispatchBuf(p.path, { changes: p.cs }); continue; }
    try {
      // Another program changed it since it was read: leave it, rather than undo that change.
      const [now] = await invoke("file_stats", { paths: [p.path] });
      if (now !== p.stamp) { toast(`${base(p.path)} changed on disk meanwhile, so it was left as it is.`, 6000); continue; }
      await invoke("history_add", { path: p.path, text: p.old }).catch(() => {}); // Local history can bring it back
      await invoke("write_file", { path: p.path, contents: p.contents, encoding: p.encoding });
    } catch (e) { toast(`Couldn't edit ${base(p.path)}: ${e}`); }
  }
  scheduleUi();
  return byFile.size;
}

// ---------- inlay hints (grey types and parameter names from the server) ----------
const setHints = StateEffect.define();
const hintField = StateField.define({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) if (e.is(setHints)) deco = e.value;
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});
class HintWidget extends WidgetType {
  constructor(text) { super(); this.text = text; }
  eq(o) { return o.text === this.text; }
  toDOM() { const s = document.createElement("span"); s.className = "cm-inlay"; s.textContent = this.text; s.setAttribute("aria-hidden", "true"); return s; }
  ignoreEvent() { return true; }
}
const hintTimers = new Map();
function scheduleHints(path, ms = 500) {
  clearTimeout(hintTimers.get(path));
  hintTimers.set(path, setTimeout(() => refreshHints(path), ms));
}
function putHints(path, deco) {
  const b = S.bufs.get(path);
  if (!b) return;
  dispatchBuf(path, { effects: setHints.of(deco) });
}
async function refreshHints(path) {
  const b = S.bufs.get(path), srv = serverOf(b);
  if (!b || !srv) return;
  if (!settings.inlayHints) { putHints(path, Decoration.none); return; }
  if (!srv.alive || !srv.caps?.inlayHintProvider) return;
  syncDoc(path);
  const doc = b.state.doc;
  const r = await srv.request("textDocument/inlayHint", { textDocument: { uri: pathToUri(path) }, range: { start: { line: 0, character: 0 }, end: toPos(doc, doc.length) } });
  const cur = S.bufs.get(path);
  if (!cur || cur.state.doc !== doc || !Array.isArray(r)) return; // edited meanwhile; a newer request follows
  const items = r.map((h) => {
    const label = typeof h.label === "string" ? h.label : (h.label || []).map((p) => p.value).join("");
    return { at: toOffset(doc, h.position), text: (h.paddingLeft ? " " : "") + label + (h.paddingRight ? " " : "") };
  }).sort((a, b2) => a.at - b2.at);
  const builder = new RangeSetBuilder();
  for (const it of items) builder.add(it.at, it.at, Decoration.widget({ widget: new HintWidget(it.text), side: 1 }));
  putHints(path, builder.finish());
}
function toggleHints() {
  setSetting("inlayHints", !settings.inlayHints);
  if (S.active === SETTINGS_TAB) renderSettingsPage(true);
  toast(settings.inlayHints ? "Type hints on." : "Type hints off.");
}

// ---------- buffers ----------
const cfg = new Compartment();
// Optional extras (bracket colours, guides, sticky scroll, and what other
// modules add: breakpoints, git change bars, lenses…) live in their own
// compartment so settings can switch them without reopening files.
const xcfg = new Compartment();
const extraExt = [];
let sticky = null;
const xExt = (path, b) => [
  settings.bracketColors ? bracketColors : [],
  settings.indentGuides ? indentGuides : [],
  settings.stickyScroll ? (sticky ||= stickyScroll()) : [],
  ...extraExt.map((f) => f(path, b)),
];
function reconfigureExtras() {
  for (const [p, b] of S.bufs) dispatchBuf(p, { effects: xcfg.reconfigure(xExt(p, b)) });
}
// Indentation: what the file already uses (2 spaces, 4, tabs) when Settings › Editing › Detect
// indentation is on, otherwise the tab size setting. The status bar shows it; click to change it.
function detectIndent(text, md = false) {
  const deltas = new Map();
  let tabs = 0, spaced = 0, prev = 0, ind = 0;
  for (const line of text.split("\n", 3000)) {
    const m = /^([ \t]*)\S/.exec(line);
    if (!m) continue;
    const ws = m[1];
    if (ws.startsWith("\t")) { tabs++; continue; }
    if (/^ +$/.test(ws) || !ws) {
      const n = ws.length, d = n - prev;
      if (n) ind++;
      if (d > 0 && d <= 8) { spaced++; deltas.set(d, (deltas.get(d) || 0) + 1); }
      prev = n;
    }
  }
  if (tabs > spaced && tabs >= 2) return { tabs: true, size: settings.tabSize };
  // A block comment's " * " lines step by 1: not an indent.
  // Markdown: "1. " items put their next lines 3 in, which isn't how the file is indented.
  const best = [...deltas].filter(([d]) => d >= 2 && (!md || d === 2 || d === 4)).sort((a, b) => b[1] - a[1])[0];
  // Most steps agree; a flat file (JSON, YAML) steps in only once, but then many lines sit at that depth.
  // (One indented line counts too: a small component with a single 2-space line is 2 spaces.)
  return best ? { tabs: false, size: best[0] } : null;
}
// Your own pick for this file, then the project's .editorconfig, then what the file does, then Settings.
const indentOf = (b) => (b?.indentSet || b?.ec?.indent || (settings.detectIndent !== false && b?.indent)) || { tabs: false, size: settings.tabSize };
// ---------- .editorconfig ----------
const ecCache = new Map(); // folder -> parsed .editorconfig, or null
async function readEc(dir) {
  if (!ecCache.has(dir)) {
    let parsed = null;
    try { parsed = parseEditorConfig(await invoke("read_file", { path: join(dir, ".editorconfig") })); } catch {}
    ecCache.set(dir, parsed);
  }
  return ecCache.get(dir);
}
/** Applies the .editorconfig files above a file (nearest wins; root = true stops the search). */
async function applyEditorConfig(path) {
  const b = S.bufs.get(path);
  if (!b || b.virtual || isVirtual(path)) return;
  const found = [];
  for (let d = parent(path), n = 0; d && n < 30; d = parent(d), n++) {
    const c = await readEc(d);
    if (c) { found.push([d, c]); if (c.root) break; }
    if (parent(d) === d) break;
  }
  if (!found.length) return;
  const props = {};
  for (const [d, c] of found.reverse()) Object.assign(props, propsFor(c, path.slice(d.length + 1)));
  const ec = settingsFrom(props);
  const now = S.bufs.get(path);
  if (!now) return;
  now.ec = ec;
  if (ec.eol && now.state.doc.length === 0) now.eol = ec.eol; // a new file takes the project's line endings
  if (ec.indent) { dispatchBuf(path, { effects: cfg.reconfigure(cfgExt(now)) }); if (path === S.active) renderPos(); }
}
// Markdown is prose: it wraps unless you turn that off (Alt+Z in a Markdown file).
const wraps = (b) => (b?.lang === "markdown" ? settings.markdownWrap !== false : settings.wordWrap);
const cfgExt = (b) => {
  const ind = indentOf(b);
  return [EditorState.tabSize.of(ind.tabs ? settings.tabSize : ind.size), indentUnit.of(ind.tabs ? "\t" : " ".repeat(ind.size)), wraps(b) ? EditorView.lineWrapping : []];
};
async function pickIndent() {
  const b = S.bufs.get(S.active);
  if (!b) return;
  const opts = [["Spaces: 2", { tabs: false, size: 2 }], ["Spaces: 4", { tabs: false, size: 4 }], ["Spaces: 8", { tabs: false, size: 8 }], ["Tabs", { tabs: true, size: settings.tabSize }], ["As the file does it (detect)", null]];
  const i = await choose(`Indentation in ${base(S.active)} (what Tab, Enter and formatting use)`, opts.map((o) => o[0]), true);
  if (i == null || i < 0) return;
  const path = S.active, was = indentOf(b), want = opts[i][1];
  b.indentSet = want;
  if (!b.indentSet) b.indent = detectIndent(b.state.doc.toString(), b.lang === "markdown");
  dispatchBuf(path, { effects: cfg.reconfigure(cfgExt(b)) });
  renderPos();
  // Like VS Code's "Convert indentation": offer to change the lines already there too.
  if (want && (want.tabs !== was.tabs || (!want.tabs && want.size !== was.size)) && /^[ \t]+\S/m.test(b.state.doc.toString())) {
    const name = (x) => (x.tabs ? "tabs" : `${x.size} spaces`);
    const c = await choose(`Re-indent the lines already in ${base(path)} from ${name(was)} to ${name(want)}?`, ["Convert the existing lines", "Only new lines"]);
    if (c === "Convert the existing lines") convertIndent(path, was, want);
  }
}
/** Changes each line's leading indentation from one style to another, level for level. */
function convertIndent(path, from, to) {
  const b = S.bufs.get(path);
  if (!b) return;
  const doc = b.state.doc, tab = from.tabs ? from.size || settings.tabSize : settings.tabSize, changes = [];
  for (let n = 1; n <= doc.lines; n++) {
    const l = doc.line(n), ws = /^[ \t]*/.exec(l.text)[0];
    if (!ws || ws.length === l.text.length) continue;
    let cols = 0;
    for (const ch of ws) cols = ch === "\t" ? cols + tab - (cols % tab) : cols + 1;
    const step = from.tabs ? tab : from.size, levels = Math.floor(cols / step), rest = cols - levels * step;
    const out = (to.tabs ? "\t".repeat(levels) : " ".repeat(levels * to.size)) + " ".repeat(rest);
    if (out !== ws) changes.push({ from: l.from, to: l.from + ws.length, insert: out });
  }
  if (changes.length) dispatchBuf(path, { changes, userEvent: "input.indent" });
  toast(changes.length ? `Re-indented ${changes.length} line${changes.length === 1 ? "" : "s"}.` : "Nothing to change.");
}

function extensionsFor(path, b) {
  const L = LANGS[b.lang], hasServer = !!L.server && !b.virtual;
  return [
    lineNumbers(), highlightActiveLineGutter(), highlightSpecialChars(), history(), foldGutter(), drawSelection(), dropCursor(),
    EditorState.allowMultipleSelections.of(true), indentOnInput(), syntaxHighlighting(hl), bracketMatching(), closeBrackets(),
    rectangularSelection(), crosshairCursor(), highlightActiveLine(), selectingClass, highlightSelectionMatches(), search({ top: true, createPanel: findPanel }),
    cfg.of(cfgExt(b)), infoField, xcfg.of(xExt(path, b)),
    autocompletion({
      override: [
        // With the language server not running (not installed, still starting, stopped), the
        // language's keywords and the words already in the file stand in for it.
        ...(hasServer ? [completionSource(path), (ctx) => (started(serverOf(S.bufs.get(path))) ? null : langDataSource(ctx)), (ctx) => (started(serverOf(S.bufs.get(path))) ? null : fileWords(ctx))] : L.complete ? [L.complete] : [langDataSource]),
        ...(L.tailwind ? [tailwindSource] : []),
        ...(emmetSource(b.lang) ? [((src) => (ctx) => (settings.emmet === false ? null : src(ctx)))(emmetSource(b.lang))] : []),
        ...(snippets ? [snippets.source(b.lang, L.languageId)] : []),
      ],
      activateOnTypingDelay: 60, maxRenderedOptions: 80,
    }),
    lintGutter(),
    hasServer ? [
      hintField,
      hoverTooltip(hoverSource(path), { hoverTime: 350 }),
      EditorView.domEventHandlers({
        mousedown(e, v) {
          if (!(e.ctrlKey || e.metaKey) || e.button !== 0) return false;
          const pos = v.posAtCoords({ x: e.clientX, y: e.clientY });
          if (pos == null) return false;
          e.preventDefault();
          goToDefinition(path, pos);
          return true;
        },
      }),
    ] : [],
    // Tab takes the highlighted suggestion while the list is open (before indenting, Emmet or a
    // snippet's next field); otherwise Tab does what it did. Settings › Editing can turn it off.
    Prec.highest(cmKeymap.of([{ key: "Tab", run: (v) => settings.tabAccepts !== false && completionStatus(v.state) === "active" && acceptCompletion(v) }])),
    cmKeymap.of([
      { key: "Escape", run: closeInfo },
      ...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...foldKeymap, ...completionKeymap, ...lintKeymap, indentWithTab,
      { key: "Escape", run: () => { if (!zen) return false; toggleZen(); return true; } }, // last: only when nothing else wanted Esc
    ]),
    L.ext(), L.extFor ? L.extFor(path) : [], theme,
    b.ro ? EditorState.readOnly.of(true) : [],
    EditorView.updateListener.of((u) => onUpdate(path, u)),
  ];
}

// Edits can happen in either pane; when both show the same file, the second one
// has its own state (its own cursor and undo) and edits are copied across.
const fromOtherPane = Annotation.define();
function onUpdate(path, u) {
  const b = S.bufs.get(path);
  if (!b) return;
  const canon = u.startState === b.state;
  if (canon) b.state = u.state;
  else if (u.startState === b.mirror) b.mirror = u.state;
  else return;
  if (u.docChanged && !u.transactions.some((tr) => tr.annotation(fromOtherPane))) {
    const other = canon ? b.mirror : b.state;
    const ov = other && paneShowing(other, path)?.view;
    if (ov) ov.dispatch({ changes: u.changes, annotations: [fromOtherPane.of(true), Transaction.addToHistory.of(false)] });
  }
  if (u.view === view && (u.selectionSet || u.docChanged || u.focusChanged)) renderPos();
  if (!canon) return;
  if (u.docChanged) {
    if (b.sent) b.pend = b.pend ? b.pend.compose(u.changes) : u.changes;
    const was = b.dirty;
    b.dirty = !u.state.doc.eq(b.saved);
    if (b.dirty && S.preview === path) keepTab(path);
    if (was !== b.dirty) scheduleUi();
    if (serverOf(b)) { clearTimeout(b.ct); b.ct = setTimeout(() => syncDoc(path), 150); scheduleHints(path, 700); }
    if (settings.autoSave === "delay" && b.dirty) { clearTimeout(b.at); b.at = setTimeout(() => save(path), 1000); }
    bufChanged(path, b);
  }
}

/** Applies a change or effect to a buffer wherever it is: in a pane, or in the background.
 *  `spec` may be a function of the state (diagnostics are built per state). */
function dispatchBuf(path, spec) {
  const b = S.bufs.get(path);
  if (!b) return;
  const mk = (st) => (typeof spec === "function" ? spec(st) : spec);
  const s1 = mk(b.state);
  const v1 = paneShowing(b.state, path)?.view;
  if (v1) v1.dispatch(s1); // onUpdate keeps b.state current and copies edits to the other pane
  else {
    const tr = b.state.update(s1);
    b.state = tr.state;
    if (tr.docChanged) {
      if (b.sent) b.pend = b.pend ? b.pend.compose(tr.changes) : tr.changes;
      b.dirty = !b.state.doc.eq(b.saved);
      if (serverOf(b)) { clearTimeout(b.ct); b.ct = setTimeout(() => syncDoc(path), 150); scheduleHints(path, 700); }
      bufChanged(path, b);
      scheduleUi();
    }
  }
  if (b.mirror) {
    const s2 = mk(b.mirror);
    if (s2.effects) paneShowing(b.mirror, path)?.view.dispatch({ effects: s2.effects });
  }
}
// Other parts (git change bars, breakpoints) listen for edits here.
const bufListeners = [];
function bufChanged(path, b) { each(bufListeners, path, b); }

/** The line ending most lines use (a file with a few stray CRLFs stays LF), and whether it's mixed. */
function eolOf(text) {
  const crlf = (text.match(/\r\n/g) || []).length, lf = (text.match(/\n/g) || []).length - crlf;
  return { eol: crlf > lf ? "\r\n" : "\n", mixedEol: crlf > 0 && lf > 0 };
}
const ENC_LABEL = { utf16le: "UTF-16 LE", utf16be: "UTF-16 BE", "utf16le-nobom": "UTF-16 LE, no BOM", "utf16be-nobom": "UTF-16 BE, no BOM", cp1252: "Windows-1252" };
function makeBuffer(path, text, opts = {}) {
  const b = { lang: opts.lang || langOf(path), dirty: false, virtual: !!opts.virtual, label: opts.label };
  b.bom = text.startsWith("\uFEFF");
  if (b.bom) text = text.slice(1);
  Object.assign(b, eolOf(text));
  b.ro = !!opts.virtual || isHostFile(path) || (!isUnder(path, S.root) && TOOLCHAIN.test(path));
  b.saved = Text.of(text.split(/\r?\n/));
  b.indent = detectIndent(text.length > 2_000_000 ? text.slice(0, 200_000) : text, b.lang === "markdown");
  b.state = EditorState.create({ doc: b.saved, extensions: extensionsFor(path, b) });
  S.bufs.set(path, b);
  if (!b.virtual) applyEditorConfig(path);
  const srv = serverOf(b);
  if (srv && !b.ro) { b.sent = b.saved; b.pend = null; ensureServer(b.lang); srv.open(path, b.saved.toString(), LANGS[b.lang].languageId); scheduleHints(path, 300); }
  if (S.diags.has(path)) applyDiags(path);
  if (b.lang === "lust" && !b.virtual) setTimeout(() => lustCheck(path), 0);
  if (b.lang === "cas" && !b.virtual) setTimeout(() => casCheck(path), 0);
  return b;
}

/** at: {line, character} (0-based) or {offset}. opts: quiet, background, noNav, keepFocus, uri, server */
// Pages other modules open from a key, like "@csv:" and "@hex:" (sessions restore them this way).
const openers = [];
async function openFile(path, at, opts = {}) {
  for (const o of openers) { const r = o(path, opts); if (r) return r; }
  // Databases open in their own tab (src/db.js); "@db:" is how a restored session names them.
  if (app.openDb && (DB_EXT.test(path) || String(path).startsWith("@db:"))) return app.openDb(String(path).replace(/^@db:/, ""), opts);
  // Images open in a viewer tab (src/image.js); "Edit code" on an SVG passes asText to get the text editor.
  if (app.openImage && !opts.asText && (IMG_EXT.test(path) || String(path).startsWith("@img:"))) {
    // Images take part in preview tabs too, so clicking through a folder of sprites reuses one tab.
    const img = String(path).replace(/^@img:/, ""), key = "@img:" + norm(img), prev = S.preview;
    const asPreview = opts.preview && settings.previewTabs !== false && !S.tabs.includes(key);
    const r = await app.openImage(img, opts);
    if (asPreview && S.tabs.includes(key)) {
      S.preview = key;
      if (prev && prev !== key && S.tabs.includes(prev) && !S.bufs.get(prev)?.dirty && !S.pinned.has(prev) && !pageOf(prev)?.confirmClose) await closeTab(prev, true);
      renderTabs();
    }
    return r;
  }
  path = known(path);
  if (opts.uri && /^csharp:/i.test(opts.uri)) return openMetadata(opts.uri, at, opts.server);
  if (!S.bufs.has(path)) {
    let file;
    try { file = await invoke("read_text", { path }); }
    catch (e) {
      // Not text: show its bytes instead.
      if (/binary/i.test(String(e)) && app.openHex) return app.openHex(path, opts);
      // Too big to edit: the hex view reads up to 128 MB.
      if (/larger than 8 MB/i.test(String(e)) && app.openHex && !opts.quiet) {
        const table = /\.(csv|tsv|tab|psv)$/i.test(path) && app.csvTable;
        const c = await choose(`${base(path)} is over 8 MB, too big to edit in Ledger.`, ["Read it (the start, or the end; read-only)", ...(table ? ["Show it as a table (its first rows)"] : []), "Look at it in the hex view", "Cancel"]);
        if (c?.startsWith("Read")) return openBig(path, false);
        if (c?.startsWith("Show")) return app.csvTable(path);
        return c?.startsWith("Look") ? app.openHex(path, opts) : false;
      }
      if (!opts.quiet) toast(`Can't open ${base(path)}: ${e}`);
      return false;
    }
    if (!S.bufs.has(path)) {
      const b = makeBuffer(path, file.text); b.enc = file.encoding; statOf(path).then((m) => { b.mtime = m; });
      // Guesses worth saying out loud, once, when the file opens.
      if (b.enc === "cp1252" && !opts.quiet) toast(`${base(path)} isn't valid UTF-8, so it opened as Windows-1252. If letters look wrong, it's in another encoding; "Convert this file to UTF-8" changes it.`, 8000);
      else if (b.mixedEol && !opts.quiet) toast(`${base(path)} mixes line endings; it will be saved with ${b.eol === "\r\n" ? "CRLF" : "LF"} throughout. "Change line endings" picks the other.`, 7000);
    }
  }
  const wasOpen = S.tabs.includes(path); // asked before addTab, which puts it in S.tabs
  addTab(path);
  const prevPreview = S.preview;
  const asPreview = opts.preview && settings.previewTabs !== false && !wasOpen;
  if (!opts.background) activate(path, at, opts);
  if (asPreview && S.tabs.includes(path)) {
    S.preview = path;
    // The file clicked before goes, unless it was edited, kept or pinned since.
    if (prevPreview && prevPreview !== path && S.tabs.includes(prevPreview) && !S.bufs.get(prevPreview)?.dirty && !S.pinned.has(prevPreview) && !pageOf(prevPreview)?.confirmClose) await closeTab(prevPreview, true);
    renderTabs();
  }
  else renderTabs();
  return true;
}

/** A read-only tab of text Ledger made (an HTTP response, say). Showing it again replaces the text. */
async function openVirtual(key, text, opts = {}) {
  const b = S.bufs.get(key);
  if (b) {
    dispatchBuf(key, { changes: { from: 0, to: b.state.doc.length, insert: text } });
    b.saved = b.state.doc; b.dirty = false;
  } else makeBuffer(key, text, { virtual: true, ...opts });
  addTab(key, { preview: opts.preview });
  await activate(key);
  renderTabs();
}

// Text files too big to edit (logs, data dumps): read-only, their first or last 4 MB, with the
// editor's search and colours. "Big file: show the end" (and the start) switches between them.
const BIG_PART = 4 * 1024 * 1024;
const bigKey = (path) => "@big:" + norm(path);
async function openBig(path, end = false) {
  path = String(path).replace(/^@big:/, "");
  let part;
  try { part = await invoke("read_text_part", { path, end, max: BIG_PART }); }
  catch (e) { toast(`Can't read ${base(path)}: ${e}`); return false; }
  const mb = (n) => (n / 1048576).toFixed(n < 10 * 1048576 ? 1 : 0) + " MB";
  await openVirtual(bigKey(path), part.text, { lang: langOf(path), label: `${base(path)} (${end ? "end" : "start"})` });
  const b = S.bufs.get(bigKey(path));
  if (b) { b.bigPath = path; b.bigEnd = end; b.label = `${base(path)} (${end ? "end" : "start"})`; renderTabs(); }
  if (end) view?.dispatch({ selection: { anchor: view.state.doc.length }, scrollIntoView: true });
  toast(`The ${end ? "last" : "first"} ${mb(Math.min(BIG_PART, part.size))} of ${base(path)} (${mb(part.size)}), read-only. ${end ? "“Big file: show the start”" : "“Big file: show the end”"} in the command palette (Ctrl Shift P) switches${end ? "; line numbers here count from this part" : ""}.`, 7000);
  return true;
}
openers.push((path) => (String(path).startsWith("@big:") ? openBig(path, false) : null));

// csharp-ls serves decompiled framework sources under csharp:/metadata/… URIs.
async function openMetadata(uri, at, srv) {
  if (!S.bufs.has(uri)) {
    const r = await srv?.request("csharp/metadata", { textDocument: { uri } });
    if (!r?.source) { toast("Couldn't load the source for that definition."); return false; }
    makeBuffer(uri, r.source, { virtual: true, lang: "csharp", label: (r.symbolName || "metadata").split(".").pop() + ".cs" });
  }
  addTab(uri);
  activate(uri, at);
  return true;
}

// { preview: true } is for views opened in passing (a diff, a CSV table, a hex view): like a
// single-clicked file, the tab is reused by the next one unless you pin, keep or double-click it.
function addTab(key, opts = {}) {
  if (S.tabs.includes(key)) return;
  const i = S.tabs.indexOf(S.active);
  S.tabs.splice(i < 0 ? S.tabs.length : i + 1, 0, key);
  if (opts.preview && settings.previewTabs !== false) {
    const prev = S.preview;
    S.preview = key;
    // Closed once the caller has switched to the new tab.
    if (prev && S.tabs.includes(prev) && !S.bufs.get(prev)?.dirty && !S.pinned.has(prev) && !pageOf(prev)?.confirmClose) Promise.resolve().then(() => { if (S.preview === key && S.active !== prev) closeTab(prev, true); });
  }
  saveSession();
}

function here() {
  if (!S.active) return null;
  if (!S.bufs.has(S.active)) return { path: S.active };
  return { path: S.active, off: view.state.selection.main.head };
}
function pushNav() {
  const h = here();
  if (!h) return;
  const top = nav.back[nav.back.length - 1];
  if (top && top.path === h.path && top.off === h.off) return;
  nav.back.push(h);
  if (nav.back.length > 100) nav.back.shift();
  nav.fwd = [];
}
async function goNav(dir) {
  const from = dir < 0 ? nav.back : nav.fwd, to = dir < 0 ? nav.fwd : nav.back;
  while (from.length) {
    const loc = from.pop();
    if (!S.tabs.includes(loc.path) && !isPage(loc.path)) {
      if (isVirtual(loc.path) || !(await openFile(loc.path, null, { background: true, quiet: true }))) continue;
    }
    const h = here();
    if (h) to.push(h);
    activate(loc.path, loc.off != null ? { offset: loc.off } : null, { noNav: true });
    return;
  }
}

// ---------- panes (split editor) ----------
// Two panes side by side; the focused one is `view` / S.active. Pages
// (settings, welcome, diffs) only show in the left pane.
const panes = [
  { el: $("pane0"), host: $("editor"), view: null, key: null, scroll: new Map() },
  { el: $("pane1"), host: $("editor2"), view: null, key: null, scroll: new Map() },
];
let fp = 0, split = false;
// A pane counts only if it really shows that file (a pane hidden behind a page doesn't).
const paneShowing = (st, path) => panes.find((p) => p.view && p.view.state === st && (path == null || p.key === path) && (p === panes[0] || split));
const EMPTY = EditorState.create({});
const otherPane = () => panes[1 - fp];

/** Shows `key` in pane `pi` without moving focus or the rest of the UI. */
function showIn(pi, key) {
  const P = panes[pi];
  if (P.key && P.key !== key) leavePane(P);
  P.key = key;
  const b = S.bufs.get(key);
  if (!P.view) return;
  if (!b) { if (P.view.state !== EMPTY) P.view.setState(EMPTY); return; } // a page, or nothing: let go of the file
  const other = panes[1 - pi];
  const both = split && other.key === key;
  if (P.view.state === b.state || (b.mirror && P.view.state === b.mirror)) return;
  if (both && other.view?.state === b.state) {
    b.mirror = EditorState.create({ doc: b.state.doc, selection: b.state.selection, extensions: extensionsFor(key, b) });
    P.view.setState(b.mirror);
    copyDecorations(key);
  } else if (both && b.mirror && other.view?.state === b.mirror) {
    P.view.setState(b.state);
  } else {
    b.mirror = null;
    P.view.setState(b.state);
  }
  const top = P.scroll.get(key) || 0;
  requestAnimationFrame(() => { if (P.key === key && P.view) P.view.scrollDOM.scrollTop = top; });
}
function leavePane(P) {
  const b = S.bufs.get(P.key);
  if (!b || !P.view) return;
  if (P.view.state === b.state || P.view.state === b.mirror) P.scroll.set(P.key, P.view.scrollDOM.scrollTop);
  if (b.mirror && P.view.state === b.mirror) b.mirror = null;
  else if (b.mirror && P.view.state === b.state) { b.state = b.mirror; b.mirror = null; }
}
/** A second state for the same file needs the first one's markings. */
function copyDecorations(path) {
  const b = S.bufs.get(path);
  if (!b?.mirror) return;
  applyDiags(path);
  const h = b.state.field(hintField, false);
  if (h) paneShowing(b.mirror, path)?.view.dispatch({ effects: setHints.of(h) });
  each(decorationCopiers, path, b);
}
const decorationCopiers = [];

function setFocusPane(i) {
  if (i === fp || (i === 1 && !split)) return;
  fp = i;
  view = panes[i].view;
  S.active = panes[i].key;
  for (const P of panes) P.el.classList.toggle("focused", P === panes[fp]);
  renderTabs(); renderCrumbs(); renderPos(); renderStatus(); renderPaneHeads();
  updateCtx();
  each(focusListeners);
  each(activeHooks, S.active);
}
const focusListeners = [];
panes.forEach((P, i) => P.el.addEventListener("focusin", () => setFocusPane(i)));
panes.forEach((P, i) => P.el.addEventListener("mousedown", () => setFocusPane(i)));

function openSplit() {
  if (split) { // already split: go to the other side
    const o = otherPane();
    if (S.bufs.has(o.key)) o.view.focus(); else focusZone("editor");
    return;
  }
  const key = S.bufs.has(S.active) ? S.active : S.tabs.find((k) => S.bufs.has(k));
  if (!key) { toast("Open a file to split the editor."); return; }
  split = true;
  $("pane1").hidden = false;
  $("paneSplit").hidden = false;
  $("panes").classList.add("split");
  if (!panes[1].view) panes[1].view = new EditorView({ parent: $("editor2") });
  showIn(1, key);
  setFocusPane(1);
  renderPaneHeads();
  panes[1].view.focus();
}
function closeSplit() {
  if (!split) return;
  leavePane(panes[1]);
  panes[1].key = null;
  panes[1].view?.setState(EditorState.create({}));
  split = false;
  $("pane1").hidden = true;
  $("paneSplit").hidden = true;
  $("panes").classList.remove("split");
  if (fp === 1) setFocusPane(0);
  panes[0].el.classList.remove("focused");
  renderTabs(); renderPaneHeads();
  focusZone("editor");
}
function renderPaneHeads() {
  panes.forEach((P, i) => {
    const h = P.el.querySelector(".phead");
    h.hidden = !split;
    if (!split) return;
    const k = P.key;
    const b = S.bufs.get(k);
    h.innerHTML = `${k && !isPage(k) && !isVirtual(k) && fileIcons() ? iconHtml(k) : `<span class="dot" style="--tc:var(--t-${k ? (isPage(k) ? "cfg" : dotOf(k)) : "other"})"></span>`}<span>${k ? esc(tabLabel(k)) : ""}${b?.dirty ? " ●" : ""}</span>${i === 1 ? `<button class="ibtn" data-unsplit title="Close split (${esc(keymap.label("editor.unsplit"))})" aria-label="Close split"><svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg></button>` : ""}`;
  });
}
$("pane1").addEventListener("click", (ev) => { if (ev.target.closest("[data-unsplit]")) closeSplit(); });

function activate(key, at, opts = {}) {
  if (split && fp === 1 && (isPage(key) || !key)) setFocusPane(0); // pages live on the left
  const jumping = key !== S.active || !!at;
  if (jumping && !opts.noNav && S.active) pushNav();
  const cur = S.bufs.get(S.active);
  if (cur && S.active !== key && settings.autoSave === "focus" && cur.dirty) save(S.active);
  S.active = key;
  if (S.root && S.bufs.has(key) && !isVirtual(key)) {
    const r = ((prefs.recentFiles ||= {})[S.root] ||= []);
    if (r[0] !== key) { prefs.recentFiles[S.root] = [key, ...r.filter((p) => p !== key)].slice(0, 30); clearTimeout(activate.t); activate.t = setTimeout(savePrefs, 1500); }
  }
  if (key && !S.tabs.includes(key)) addTab(key);
  const b = S.bufs.get(key);
  showIn(fp, key);
  renderMain();
  if (b && at) {
    const off = Math.min(at.offset ?? toOffset(view.state.doc, at), view.state.doc.length);
    view.dispatch({ selection: { anchor: off }, effects: EditorView.scrollIntoView(off, { y: "center" }) });
  }
  if (b && !opts.keepFocus) view.contentDOM.focus({ preventScroll: true });
  if (b && !b.virtual) ensureServer(b.lang);
  if (b) scheduleHints(key, 100);
  updateCtx();
  saveSession();
  each(activeHooks, key);
}
const activeHooks = [];
// The explorer follows the file in front (Settings › Editing › Explorer): its folders open and
// its row scrolls into view, without taking the keyboard from the editor.
let followT = null;
activeHooks.push((key) => {
  if (settings.followActive === false || !key || isPage(key) || S.bufs.get(key)?.virtual || !S.root || !isUnder(key, S.root)) return;
  clearTimeout(followT);
  followT = setTimeout(async () => {
    if (S.active !== key) return;
    let d = parent(key), closed = false;
    while (isUnder(d, S.root) && d !== S.root) { if (!S.open.has(d)) closed = true; d = parent(d); }
    if (closed && !$("treeFilter").value) await revealInTree(key);
    const row = [...$("tree").querySelectorAll(".node")].find((n) => nodePath(n) === key);
    row?.scrollIntoView({ block: "nearest" });
  }, 120);
});
// Fetch a Tailwind project's classes in the background as soon as one of its files is in front.
let twWarmT = null;
activeHooks.push(() => { clearTimeout(twWarmT); twWarmT = setTimeout(tailwindWarm, 400); });

// One save at a time per file: auto-save, Ctrl S and save-all can overlap, and the second would
// see the first one's write as "changed on disk by another program".
async function save(path = S.active) {
  const b = S.bufs.get(path);
  while (b?.saving) await b.saving.catch(() => {});
  if (!b) return saveNow(path);
  const p = saveNow(path);
  b.saving = p;
  try { return await p; } finally { if (b.saving === p) b.saving = null; }
}
async function saveNow(path) {
  const b = S.bufs.get(path);
  if (!b || b.ro) return true;
  // A formatter that hangs (a busy server, a looping Prettier plugin) mustn't stop the save.
  // Cas files follow Settings › Cas's own switch; the rest, Settings › Editing's.
  const fmtOnSave = b.lang === "cas" ? settings.casFormatOnSave : settings.formatOnSave;
  if (fmtOnSave && (formatterFor(path, b) || serverOf(b)?.alive) && b.dirty) {
    let slow = false;
    const late = { onSave: true };
    await Promise.race([formatBuffer(path, late).catch(() => {}), new Promise((r) => setTimeout(() => { slow = late.off = true; r(); }, 5000))]);
    if (slow) toast(`Formatting ${base(path)} took too long, so it was saved as it was.`, 5000);
  }
  if (!b.dirty) { syncDoc(path); return true; }
  if (!b.virtual && b.mtime != null) {
    const now = await statOf(path);
    if (now != null && now !== b.mtime) {
      const c = await choose(`${base(path)} was changed on disk by another program since you opened it.`, ["Overwrite it with mine", "Compare first", "Cancel"]);
      if (c === "Compare first") { compareWithDisk(path); return false; }
      if (c !== "Overwrite it with mine") return false;
    }
  }
  const doc = b.state.doc;
  let text = doc.toString();
  if (b.eol === "\r\n") text = text.replace(/\n/g, "\r\n");
  if (b.bom) text = "\uFEFF" + text;
  try { await invoke("write_file", { path, contents: text, encoding: b.enc || "utf8" }); }
  catch (e) { toast(`Couldn't save ${base(path)}: ${e}`, 7000); return false; }
  b.saved = doc;
  b.dirty = !b.state.doc.eq(doc);
  b.diskChanged = null;
  b.mtime = await statOf(path);
  const srv = serverOf(b);
  if (srv) { syncDoc(path); srv.saved(path); scheduleHints(path, 400); }
  if (settingsFile && path.toLowerCase() === settingsFile.toLowerCase()) reloadSettingsFromFile();
  each(saveHooks, path, b);
  scheduleUi();
  return true;
}
const saveHooks = [];

// ---------- Lust: mistakes in the Problems list ----------
// After a .lst or .lsc file is saved (or opened), `lust check` runs quietly and its
// messages (entities/player.lst:3:5  missing ; …) become problems and squiggles.
const LUST_LINE = /^(.+?\.(?:lst|lsc|lust)):(\d+):(\d+)  (.*)$/;
const lustShown = new Set();
// A Lust project's folder is the nearest one up with a main.lst (or main.lsc) in it. Lust
// names files from there, and fetch paths start there, so lust runs from there too.
async function lustRoot(path) {
  const dirs = [];
  for (let d = parent(path), i = 0; i < 24; i++) {
    dirs.push(d);
    if (S.root && norm(d) === norm(S.root)) break;
    const up = parent(d);
    if (!up || up === d) break;
    d = up;
  }
  const paths = dirs.flatMap((d) => [join(d, "main.lst"), join(d, "main.lsc")]);
  const stats = await invoke("file_stats", { paths }).catch(() => []);
  const i = stats.findIndex((x) => x != null);
  return i < 0 ? parent(path) : dirs[Math.floor(i / 2)];
}
// Each Lust file's project folder, found when it's opened or saved, for Run and Build.
const lustRoots = new Map();
const lustRel = (root, path) => norm(path).slice(norm(root).replace(/\/$/, "").length + 1);
const lustSeqs = new Map(); // Lust project folder -> number of its newest check
async function lustCheck(path) {
  // A new, empty file isn't a mistake yet ("every file ends with end"): wait for something in it.
  if (!(S.bufs.get(path)?.state.doc.toString().trim() ?? "x")) return;
  const dir = await lustRoot(path);
  const seq = (lustSeqs.get(dir) || 0) + 1;
  lustSeqs.set(dir, seq);
  lustRoots.set(norm(path), dir);
  let r;
  try { r = await invoke("run_capture", { cwd: dir, program: settings.lust || "lust", args: ["check", lustRel(dir, path)] }); }
  catch { return; } // lust isn't set up; Run says how to fix that
  if (seq !== lustSeqs.get(dir)) return; // a newer check of this project is on its way
  const found = new Map();
  for (const line of (r.out + "\n" + r.err).split(/\r?\n/)) {
    const m = LUST_LINE.exec(line);
    if (!m) continue;
    const file = norm(isAbs(m[1]) ? m[1] : join(dir, m[1]));
    const l = Math.max(0, +m[2] - 1), c = Math.max(0, +m[3] - 1);
    // Underline the word the message points at.
    let end = c + 1;
    const doc = S.bufs.get(file)?.state.doc;
    if (doc && l < doc.lines) {
      const text = doc.line(l + 1).text;
      while (end < text.length && /\w/.test(text[end]) && /\w/.test(text[c] || "")) end++;
    }
    if (!found.has(file)) found.set(file, []);
    found.get(file).push({ range: { start: { line: l, character: c }, end: { line: l, character: end } }, severity: 1, message: m[4], source: "lust" });
  }
  // Only this project's earlier problems are cleared; another Lust project's stay.
  for (const f of [...lustShown]) if (isUnder(f, dir) && !found.has(f)) { lspHandlers.diagnostics(f, []); lustShown.delete(f); }
  for (const [f, list] of found) { lustShown.add(f); lspHandlers.diagnostics(f, list); }
}
// An edited .editorconfig applies to the open files at once.
saveHooks.push((path) => { if (base(path) === ".editorconfig") { ecCache.clear(); for (const p of S.bufs.keys()) applyEditorConfig(p); } });
saveHooks.push((path, b) => { if (b.lang === "lust") lustCheck(path); if (b.lang === "cas") casCheck(path); if (/\.css$|tailwind\.config\./.test(path)) tailwindChanged(); });

// ---------- Cas: mistakes in the Problems list ----------
// When a .cas file is opened or saved, `cas check --json` runs quietly on it (and on the project's
// main.cas, which brings in the files it imports), and the mistakes become problems and squiggles.
// Hints (Cas 0.10: things that might be wrong but don't stop the program) show in the lighter
// info style, and aren't counted as errors.
// Cas runs from the project folder, the nearest one up with a main.cas (cas's own rule), and
// names files from there, so clicking a mistake opens the right file.
// A game another program runs, such as Cascade Engine, is the folder that program left its library
// in (cashost.js): `host` says who, and `main` is the file there that imports the whole game.
const casProjects = new Map(); // a .cas file -> { root, main, host } (main: the project's main.cas, if it has one)
const casHosts = new Map(); // a game's folder -> { when, host }: host.json read, and the time it was written
async function casProjectOf(path) {
  const file = norm(path), dirs = casFolders(file);
  const stats = await invoke("file_stats", { paths: [...dirs.map((d) => join(d, "main.cas")), ...dirs.map((d) => join(d, CAS_HOST_FILE))] }).catch(() => []);
  const when = (d) => stats[dirs.length + dirs.indexOf(d)] ?? null;
  const hosted = dirs.find((d) => when(d) != null);
  const host = hosted != null ? await casHostOf(hosted, when(hosted)) : null;
  const root = norm(casRoot(file, (d) => stats[dirs.indexOf(d)] != null, (d) => !!host && d === hosted));
  const main = host ? (host.whole ? join(root, `${CAS_HOST}/${host.whole}.cas`) : null) : stats[dirs.indexOf(root)] != null ? join(root, "main.cas") : null;
  const p = { root, main, host };
  casProjects.set(file, p);
  return p;
}
/** Who runs the game in `dir`, or null when it can't be read or this Cas is too old to use it (said once). */
async function casHostOf(dir, when) {
  if (casHosts.get(dir)?.when !== when) {
    const host = parseCasHost(await invoke("read_file", { path: join(dir, CAS_HOST_FILE) }).catch(() => ""));
    casHosts.set(dir, { when, host, times: await casHostTimes(dir, host) });
  }
  const { host } = casHosts.get(dir);
  if (!host || (await casKnowsHosts())) return host;
  if (casHostSaid !== casProgram()) { casHostSaid = casProgram(); toast(casHostUpdate(host), 9000); }
  return null;
}
let casHostSaid = null, casHostAsked = { prog: null, knows: null };
function casKnowsHosts() {
  const prog = casProgram();
  if (casHostAsked.prog === prog) return casHostAsked.knows;
  const asked = { prog, knows: casVersionNow().then((v) => {
    // A missing Cas, or one too old, can be put right in place: ask again in a minute.
    const ok = !!v && compareVersions(v, CAS_HOST_FROM) >= 0;
    if (!ok) setTimeout(() => { if (casHostAsked === asked) casHostAsked = { prog: null, knows: null }; }, 60000);
    return ok || !v;
  }) };
  casHostAsked = asked;
  return asked.knows;
}
/** Coming back to Ledger: a host that wrote its library again (a sound added) has the open files looked at afresh. */
async function casHostsChanged() {
  let changed = false;
  for (const [dir, h] of casHosts) {
    const now = await casHostTimes(dir, h.host);
    if (now !== h.times) { h.times = now; changed = true; }
  }
  if (!changed) return;
  app.casNav?.forget();
  for (const [p, b] of S.bufs) if (b.lang === "cas" && !b.virtual && !b.dirty) casCheck(p);
}
/** When the host last wrote host.json and its library, as one thing to compare. */
async function casHostTimes(dir, host) {
  const files = [CAS_HOST_FILE, ...(host ? [`${CAS_HOST}/${host.library}.cas`] : [])];
  return JSON.stringify(await invoke("file_stats", { paths: files.map((f) => join(dir, f)) }).catch(() => null));
}
// What each check found: the file checked -> Map(file -> its problems). A check speaks for the file
// it checked and every file it found mistakes in, so older findings about those files are dropped.
const casFound = new Map(), casShown = new Set(), casSeqs = new Map();
async function casCheck(path) {
  // A new, empty file isn't a mistake yet ("every file ends with end"): wait for something in it.
  if (!(S.bufs.get(path)?.state.doc.toString().trim() ?? "x")) return;
  const { root, main } = await casProjectOf(path);
  const targets = [norm(path), ...(main && norm(main) !== norm(path) ? [main] : [])];
  const results = await Promise.all(targets.map((t) => casCheckOne(t, root)));
  return results[0];
}
/** Checks one file; gives its mistakes and hints (or null when cas couldn't check it). */
async function casCheckOne(target, root) {
  const seq = (casSeqs.get(target) || 0) + 1;
  casSeqs.set(target, seq);
  let r;
  try { r = await invoke("run_capture", { cwd: root, program: casProgram(), args: ["check", "--json", casRel(root, target)], timeoutMs: 60000 }); }
  catch { return null; } // cas isn't set up; Run and Check say how to fix that
  if (seq !== casSeqs.get(target)) return null; // a newer check of this file is on its way
  const list = parseCasCheck(r.out);
  if (!list) return null;
  casShowFound(target, root, list);
  return list;
}
/**
 * Shows the mistakes `cas info` found while typing (casnav.js), in place of what the last check
 * of this file found; a check of it still on its way is for older text, so it's dropped.
 */
function casShowTyped(path, root, list) {
  const target = norm(path);
  casSeqs.set(target, (casSeqs.get(target) || 0) + 1);
  casShowFound(target, root, list);
}
/** Shows what a check (or a reload turned down) found: `target` speaks for itself and every file in `list`. */
function casShowFound(target, root, list) {
  const found = new Map([[target, []]]);
  for (const m of list) {
    const file = norm(isAbs(m.file) ? m.file : join(root, m.file));
    const l = m.line - 1, c = m.column - 1;
    // Underline the word the message points at.
    let end = c + 1;
    const doc = S.bufs.get(file)?.state.doc;
    if (doc && l < doc.lines) {
      const text = doc.line(l + 1).text;
      while (end < text.length && /\w/.test(text[end]) && /\w/.test(text[c] || "")) end++;
    }
    if (!found.has(file)) found.set(file, []);
    found.get(file).push({ range: { start: { line: l, character: c }, end: { line: l, character: end } }, severity: casSeverity(m.kind), message: m.message, source: "cas" });
  }
  for (const [t, m] of casFound) if (t !== target) for (const f of found.keys()) m.delete(f);
  casFound.set(target, found);
  casPublish();
}
// Warnings the running game showed (Cas 0.36), file -> Map(key -> diagnostic): kept apart from what
// the checks found, so a check never drops them (they're from running, which a check doesn't do), and
// cleared when the next Cas game starts (Run or Debug).
const casWarned = new Map();
/** Every file's Cas problems in Problems and the squiggles: what the checks still speaking for it found, and the game's warnings, each once. */
function casPublish() {
  const all = new Map();
  const add = (f, d) => { if (!all.has(f)) all.set(f, new Map()); all.get(f).set(`${d.range.start.line}:${d.range.start.character}:${d.message}`, d); };
  for (const m of casFound.values()) for (const [f, l] of m) { if (!all.has(f)) all.set(f, new Map()); for (const d of l) add(f, d); }
  for (const [f, l] of casWarned) for (const d of l.values()) add(f, d);
  for (const f of [...casShown]) if (!all.get(f)?.size) { lspHandlers.diagnostics(f, []); casShown.delete(f); }
  for (const [f, l] of all) if (l.size) { casShown.add(f); lspHandlers.diagnostics(f, [...l.values()]); }
}
/**
 * A warning the running game showed (Cas 0.36), into Problems as a warning, underlining its line.
 * `file` is as Cas names it, from the project folder `root`. One with no line has nowhere to go
 * but the output, where it's shown already.
 */
function casWarning(root, { file, line, message }) {
  if (!file || !Number.isInteger(line) || line < 1) return;
  const path = norm(isAbs(file) ? file : join(root, file));
  const text = S.bufs.get(path)?.state.doc;
  const lineText = text && line <= text.lines ? text.line(line).text : "";
  const from = lineText.length - lineText.trimStart().length, to = Math.max(from + 1, lineText.trimEnd().length);
  if (!casWarned.has(path)) casWarned.set(path, new Map());
  const d = { range: { start: { line: line - 1, character: from }, end: { line: line - 1, character: to } }, severity: casSeverity("warning"), message, source: "cas" };
  casWarned.get(path).set(`${line}:${message}`, d);
  casPublish();
}
/** A new Cas game is starting: the last one's warnings go. */
function casWarningsClear() {
  if (!casWarned.size) return;
  casWarned.clear();
  casPublish();
}
function openCasSettings() { openSettings(); requestAnimationFrame(() => { const f = $("sCasPath"); f?.focus(); f?.scrollIntoView({ block: "center" }); }); }
/** Whether cas can be found; if not, says how to get it (with a way to Settings › Cas). */
async function haveCas() {
  if (await invoke("tool_info", { name: casProgram() }).catch(() => null)) return true;
  const c = await choose(CAS_MISSING, ["Open Settings › Cas", "Get Cas (web page)", "Cancel"]);
  if (c === "Get Cas (web page)") openInBrowser("https://github.com/Rhyslos/Cas/releases").catch(() => {});
  if (c === "Open Settings › Cas") openCasSettings();
  return false;
}
// Check (Ctrl Alt C) on a Cas file: check it now and show what was found.
async function casCheckNow() {
  const path = S.active;
  await saveAll();
  if (!(await haveCas())) return;
  const list = await casCheck(path);
  if (list == null) { toast("Cas couldn't check " + base(path) + ". Is cas.exe in Settings › Cas the right one?", 6000); return; }
  const said = casCheckSummary(list, base(path));
  if (said.panel) showPanel("problems", true);
  if (!said.panel || !list.some((m) => m.kind === "mistake")) toast(said.text);
}

// ---------- Cas: changing the running game ----------
// With Cas 0.16 or newer, a game started with Run (cas run --reload) or Debug (cas run --debug)
// takes new code while it runs, keeping its values (Cas's docs/reload-json.md). Saving a .cas file
// of the game's project sends it (Settings › Cas can turn that off), and "Cas: apply changes to
// the running game" sends the open files' texts, saved or not. Cas turns down new code with
// mistakes, and the game goes on with the code it had.
let casRunReloads = false; // whether the next Run starts the game with --reload (Cas 0.16+)
async function casVersionNow() {
  const r = await invoke("run_capture", { cwd: ".", program: casProgram(), args: ["--version"] }).catch(() => null);
  return casVersion(r?.out || "");
}
async function casCanReload() {
  const v = await casVersionNow();
  return !!v && compareVersions(v, CAS_RELOAD_FROM) >= 0;
}
/** The CasRun for a Run step started with --reload: its output shown as plain cas run shows it. */
async function casRunFor(step, run, cwd) {
  casWarningsClear();
  const main = join(cwd, step.args.at(-1));
  const text = S.bufs.get(norm(main))?.state.doc.toString() ?? (await invoke("read_file", { path: main }).catch(() => ""));
  const game = new CasRun({
    send: (o) => { if (S.run === run) invoke("task_input", { text: JSON.stringify(o) }).catch(() => {}); },
    show: (text, partial) => showLine({ run, stream: "stdout", text, partial }),
    onReload: (m) => casReloadShow(m),
    onWarning: (w) => casWarning(cwd, w),
    strict: casStrict(text),
  });
  game.run = run;
  game.root = norm(cwd);
  return game;
}
/** The Cas game running now that can take new code, with its project folder; null when none. */
function casGame() {
  if (debug?.casActive) return debug.casReloadable ? { root: debug.casRoot, reload: (files) => debug.casReload(files) } : null;
  if (S.casRun?.running) return { root: S.casRun.root, reload: (files) => S.casRun.reload(files) };
  return null;
}
/** A Cas game is running but its Cas is too old to take new code (Run fell back to plain cas run). */
const casGameTooOld = () => (debug?.casActive ? !!debug.casTooOld : S.running && S.runLabel === "cas run" && !S.casRun);
let casReloadWhy = "", casReloadRoot = null;
async function casApply(files, why) {
  const g = casGame();
  if (!g) return false;
  casReloadWhy = why;
  casReloadRoot = g.root;
  try { await g.reload(files); }
  catch (e) { toast(String(e.message || e), 6000); }
  return true;
}
/** What a reload did: a short notice, the details in the Output panel, and mistakes in Problems. */
function casReloadShow(m) {
  const why = casReloadWhy;
  if (m.event !== "reloadWaiting") casReloadWhy = "";
  const cls = m.event === "reloadMistakes" ? "bad" : m.event === "reloadWaiting" ? "warn" : "ok";
  for (const l of reloadReport(m, why)) appendOut(l.kind === "head" ? `<span class="done ${cls}">${ansiToHtml(l.text)}</span>` : ansiToHtml(l.text));
  toast(reloadNotice(m), m.event === "reloadMistakes" ? 7000 : 4000);
  if (casReloadRoot && m.event !== "reloadWaiting") {
    const mistakes = m.event === "reloadMistakes" && Array.isArray(m.mistakes) ? m.mistakes.filter((x) => x && x.file && x.line) : [];
    casShowFound("@reload", casReloadRoot, mistakes.map((x) => ({ kind: x.kind === "hint" ? "hint" : "mistake", file: x.file, line: x.line, column: x.column || 1, message: x.message })));
  }
}
// Saving sends the saved files (several saved at once go together).
const casSaved = new Map();
let casSaveTimer = null;
saveHooks.push((path, b) => {
  if (b.lang !== "cas" || b.virtual || !settings.casReloadOnSave || startSteps.busy) return;
  const g = casGame();
  if (!g || !isUnder(norm(path), g.root)) return;
  if (debug?.casActive) debug.casReloadSoon(); // before the debugger sends this file's breakpoints (its save hook comes after this one)
  casSaved.set(norm(path), b.saved.toString());
  clearTimeout(casSaveTimer);
  casSaveTimer = setTimeout(() => {
    const files = Object.fromEntries(casSaved);
    casSaved.clear();
    const names = Object.keys(files).map(base);
    casApply(files, `${names.length === 1 ? names[0] : names.length + " files"} saved`);
  }, 150);
});
async function casApplyNow() {
  const g = casGame();
  if (!g) {
    if (casGameTooOld()) {
      const c = await choose(CAS_RELOAD_UPDATE, ["Open Settings › Cas", "Cancel"]);
      if (c === "Open Settings › Cas") openCasSettings();
    } else toast(CAS_NOTHING_RUNNING, 6000);
    return;
  }
  const paths = [...S.bufs.keys()].filter((p) => { const b = S.bufs.get(p); return b.lang === "cas" && !b.virtual && isUnder(norm(p), g.root); });
  casApply(reloadFiles(paths, (p) => S.bufs.get(p)?.state.doc.toString()), "applied from the command list");
}

// ---------- Live Server ----------
// Serves the open folder on localhost and reloads the page whenever a file in it is saved. With
// "Share on my Wi-Fi" (Settings › Web), devices on the same Wi-Fi can open it too; see showPhone.
const live = { port: 0, root: null, lan: false };
let devLan = null; // a dev server's link on the Wi-Fi (Vite's "Network: http://192.168…"), for showPhone
let updater = null;
let testsUi = null; // the Tests panel (initTests), asked whether Cas's tests are running
function liveUrl() {
  const b = S.bufs.get(S.active);
  const rel = b && !b.virtual && b.lang === "html" && isUnder(S.active, live.root) ? norm(S.active).slice(norm(live.root).length).replace(/^\/+/, "") : "";
  return `http://localhost:${live.port}/` + rel.split("/").map(encodeURIComponent).join("/");
}
// Projects whose pages need building first (TypeScript, JSX, imports from node_modules) can't be
// served as plain files: Go Live runs their own dev server instead and opens the page it serves.
let devLive = null; // { dir, at }: waiting for the dev server to say where it is
const devLiveHook = (text, label, dir) => {
  if (!devLive || (dir && devLive.dir && norm(dir) !== norm(devLive.dir))) return;
  const m = text.replace(/\x1b\[[0-9;]*m/g, "").match(/https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)(?::\d+)?[^\s"')]*/);
  if (!m) return;
  devLive = null;
  openInBrowser(m[0].replace("//0.0.0.0", "//localhost")).catch((e) => toast("Couldn't open the browser: " + e, 5000));
};
async function startDevLive(P) {
  devLive = { dir: P.dir, at: Date.now() };
  toast(`Starting ${base(P.dir)}'s dev server (npm run ${runScript(P)}); the page opens when it's ready.`, 4000);
  await runAction("run");
  if (!S.running) devLive = null; // didn't start (restricted mode said no, say)
}
async function startLive({ open = true } = {}) {
  if (!S.root) { toast("Open a folder first."); return; }
  const P = await updateCtx().catch(() => null);
  if (P && taskKind(P) === "node" && runScript(P)) {
    let pkg = null;
    try { pkg = JSON.parse(await invoke("read_file", { path: join(P.dir, "package.json") })); } catch {}
    if (needsDevServer(pkg)) { await startDevLive(P); return; }
  }
  try {
    live.port = await invoke("live_start", { root: S.root, port: +settings.livePort || 5500, lan: !!settings.liveLan });
    live.root = S.root;
    live.lan = !!settings.liveLan;
  } catch (e) { toast("Live Server couldn't start: " + e, 5000); return; }
  renderStatus();
  if (open) openLive();
  if (live.lan) showPhone();
}
async function stopLive(quiet) {
  if (!live.port) return;
  await invoke("live_stop").catch(() => {});
  live.port = 0; live.root = null; live.lan = false;
  renderStatus();
  if (!quiet) toast("Live Server stopped.");
}
function openLive() {
  if (!live.port) { startLive(); return; }
  openInBrowser(liveUrl()).catch((e) => toast("Couldn't open the browser: " + e, 5000));
}
saveHooks.push((path, b) => {
  if (live.port && isUnder(path, live.root)) invoke("live_reload", { css: b.lang === "css" }).catch(() => {});
});

// ---------- On your phone ----------
// The link (and a QR code for the phone's camera) to the page on this computer's Wi-Fi address.
// Only devices on the same network can open it: Ledger opens nothing on the router.
async function phoneLinks() {
  if (devLan) return [devLan];
  if (!live.port || !live.lan) return [];
  const rel = liveUrl().replace(/^http:\/\/localhost:\d+\//, "");
  const addrs = await invoke("lan_addresses").catch(() => []);
  return addrs.map((a) => `http://${a.ip}:${live.port}/${rel}`);
}
async function showPhone() {
  if (!devLan && !(live.port && live.lan)) {
    if (!settings.liveLan) { toast("Turn on Share on my Wi-Fi first (Go Live: share on my Wi-Fi, in the command list)."); return; }
    toast(live.port ? "Go Live again to share it on the Wi-Fi." : "Go Live first, and the link for your phone shows here."); return;
  }
  const links = await phoneLinks();
  $("phoneOv")?.remove();
  const ov = document.createElement("div");
  ov.className = "overlay"; ov.id = "phoneOv";
  const qr = links[0] ? await invoke("qr_svg", { text: links[0] }).catch(() => "") : "";
  ov.innerHTML = `<div class="phone" role="dialog" aria-modal="true" aria-labelledby="phoneHead">
    <h2 id="phoneHead">Open it on your phone</h2>
    ${links.length ? `<div class="qr" aria-hidden="true">${qr.replace(/^<\?xml[^>]*>/, "")}</div>
    <p>Scan the code with your phone's camera, or type the link. The phone has to be on the same Wi-Fi as this computer.</p>
    <div class="link"><code id="phoneLink">${esc(links[0])}</code><button class="btn" id="phoneCopy">Copy</button></div>
    ${links.length > 1 ? `<p class="hint">If that one doesn't open, try ${links.slice(1).map((l) => `<code>${esc(l)}</code>`).join(" or ")}.</p>` : ""}
    <p class="hint">Only devices on the same network can open it; nothing outside your Wi-Fi can connect. On a public Wi-Fi (a café's), others on it could open it too, so turn sharing off there. The first time, Windows may ask whether Ledger may use networks: choose <b>Private networks</b> only.</p>`
    : `<p>This computer doesn't seem to be on a network right now. Connect it to your Wi-Fi, then try again.</p>`}
    <div class="bar"><button class="btn primary" id="phoneClose">Close</button></div>
  </div>`;
  document.body.append(ov);
  const back = document.activeElement;
  const close = () => { ov.remove(); if (back?.focus && document.contains(back)) back.focus({ preventScroll: true }); };
  ov.addEventListener("mousedown", (e) => { if (e.target === ov) close(); });
  ov.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } });
  ov.querySelector("#phoneClose").onclick = close;
  const copy = ov.querySelector("#phoneCopy");
  if (copy) copy.onclick = () => navigator.clipboard.writeText(links[0]).then(() => { copy.textContent = "Copied"; }, () => toast("Couldn't copy the link."));
  ov.querySelector("#phoneClose").focus();
}
async function toggleLan() {
  setSetting("liveLan", !settings.liveLan);
  toast(settings.liveLan ? "Share on my Wi-Fi is on: Go Live and dev servers can be opened from your phone." : "Share on my Wi-Fi is off: only this computer can open Go Live.", 4500);
}
// A dev server started with --host says where it is on the network ("Network: http://192.168.1.23:5173/").
const DEV_LAN = /https?:\/\/(?:10\.\d+|172\.(?:1[6-9]|2\d|3[01])|192\.168)\.\d+\.\d+:\d+[^\s"')]*/;
// How to ask a dev server to listen on the Wi-Fi too, from the command its script runs.
async function devHostArgs(P) {
  let pkg = null;
  try { pkg = JSON.parse(await invoke("read_file", { path: join(P.dir, "package.json") })); } catch { return null; }
  const cmd = pkg?.scripts?.[runScript(P)] || "";
  if (/(^|\s)(--host|-H|--hostname)\b/.test(cmd)) return null; // it already says
  if (/\bnext\b/.test(cmd)) return ["-H", "0.0.0.0"];
  if (/\bng\s+serve\b/.test(cmd)) return ["--host", "0.0.0.0"];
  if (/\b(vite|astro|nuxi|nuxt|remix\s+vite:dev|svelte-kit)\b/.test(cmd)) return ["--host"];
  return null;
}
async function saveAll() {
  let ok = true;
  for (const [p, b] of S.bufs) if (b.dirty) ok = (await save(p)) && ok;
  return ok;
}
const dirtyPaths = (paths = [...S.bufs.keys()]) => paths.filter((p) => S.bufs.get(p)?.dirty);

function dropBuffer(path) {
  const b = S.bufs.get(path), srv = serverOf(b);
  if (b) { clearTimeout(b.ct); clearTimeout(b.at); }
  if (srv && !b.ro) srv.close(path);
  S.bufs.delete(path);
}
async function closeTab(key, force) {
  if (!key) return false;
  if (!force && pageOf(key)?.confirmClose && !(await pageOf(key).confirmClose(key))) return false;
  const b = S.bufs.get(key);
  if (b?.dirty && !force) {
    const c = await choose(`Save changes to ${base(key)} before closing?`, ["Save", "Don't save", "Cancel"]);
    if (!c || c === "Cancel") return false;
    if (c === "Save" && !(await save(key))) return false;
  }
  const i = S.tabs.indexOf(key);
  if (i >= 0) S.tabs.splice(i, 1);
  if (S.preview === key) S.preview = null;
  S.pinned.delete(key);
  if (!isPage(key) && !isVirtual(key)) { S.closed.push(key); if (S.closed.length > 30) S.closed.shift(); }
  pageOf(key)?.close?.(key);
  const next = S.tabs[Math.min(i, S.tabs.length - 1)];
  // The other pane first: it closes if nothing else can go there.
  const o = otherPane();
  if (split && o.key === key) {
    const alt = S.tabs.filter((k2) => S.bufs.has(k2))[Math.min(i, S.tabs.length - 1)] || S.tabs.find((k2) => S.bufs.has(k2));
    if (o === panes[1] && !alt) closeSplit();
    else if (alt) showIn(panes.indexOf(o), alt);
    else { leavePane(o); o.key = null; }
    renderPaneHeads();
  }
  if (S.active === key) {
    leavePane(panes[fp]);
    panes[fp].key = null;
    S.active = null;
    if (next) activate(next, null, { noNav: true });
    else if (split && fp === 1) closeSplit();
    else { renderMain(); focusZone("editor"); }
  } else renderTabs();
  dropBuffer(key);
  saveSession();
  return true;
}
// ---------- preview and pinned tabs ----------
// A file clicked in the explorer opens in a preview tab (in italics) that the next click replaces,
// until it's edited, saved, double-clicked or pinned. Pinned tabs sit first and stay put.
function keepTab(key) {
  if (S.preview !== key) return;
  S.preview = null;
  renderTabs();
}
function togglePin(key = S.active) {
  if (!key || !S.tabs.includes(key)) return;
  keepTab(key);
  if (S.pinned.has(key)) S.pinned.delete(key);
  else {
    S.pinned.add(key);
    // Pinned tabs go first, in the order they were pinned.
    S.tabs.splice(S.tabs.indexOf(key), 1);
    S.tabs.splice(S.tabs.filter((k) => S.pinned.has(k)).length, 0, key);
  }
  saveSession();
  renderTabs();
}
/** Every tab with nothing unsaved goes; unsaved and pinned ones stay. */
async function closeSavedTabs() {
  for (const k of [...S.tabs]) {
    if (S.pinned.has(k) || S.bufs.get(k)?.dirty) continue;
    if (pageOf(k)?.confirmClose) { await closeTab(k); continue; } // asks if it has unsaved changes
    await closeTab(k, true);
  }
}
/** All tabs, pinned too; unsaved work is asked about first. */
async function closeAllTabs() {
  // Pinned tabs stay, as in VS Code (unpin them, or close them one by one, to close them).
  if (S.pinned.size) {
    for (const k of [...S.tabs]) if (!S.pinned.has(k) && !(await closeTab(k))) return;
    toast(`Pinned tab${S.pinned.size === 1 ? "" : "s"} kept open.`);
    return;
  }
  if (await closeAll()) { S.preview = null; saveSession(); renderTabs(); }
}
async function closeOthers(key) {
  for (const k of [...S.tabs]) if (k !== key && !S.pinned.has(k) && !(await closeTab(k))) return;
}
async function closeRight(key) {
  for (const k of S.tabs.slice(S.tabs.indexOf(key) + 1)) if (!S.pinned.has(k) && !(await closeTab(k))) return;
}
// "Open to the side" from a tab: that file in the right-hand pane.
async function splitRight(key) {
  if (!split) { await activate(key); openSplit(); return; }
  showIn(1, key); setFocusPane(1); renderTabs(); renderPaneHeads(); panes[1].view.focus();
}

async function closeAll() {
  // Page tabs that can hold unsaved work (database edits, an open transaction) ask first.
  for (const k of S.tabs.filter((k2) => isPage(k2))) if (pageOf(k)?.confirmClose && !(await pageOf(k).confirmClose(k))) return false;
  const d = dirtyPaths();
  if (d.length) {
    const c = await choose(`Save changes to ${d.length === 1 ? base(d[0]) : d.length + " files"}?`, ["Save all", "Don't save", "Cancel"]);
    if (!c || c === "Cancel") return false;
    if (c === "Save all" && !(await saveAll())) return false;
  }
  closeSplit();
  for (const k of S.tabs.filter((k2) => isPage(k2))) pageOf(k)?.close?.(k);
  for (const p of [...S.bufs.keys()]) dropBuffer(p);
  S.tabs = [];
  S.active = null;
  panes[0].key = null;
  nav.back = []; nav.fwd = [];
  renderMain();
  return true;
}
function cycleTab(d) {
  if (S.tabs.length < 2) return;
  const i = S.tabs.indexOf(S.active);
  activate(S.tabs[(i + d + S.tabs.length) % S.tabs.length], null, { noNav: true });
}
function tabAt(n) { const k = n === 9 ? S.tabs[S.tabs.length - 1] : S.tabs[n - 1]; if (k) activate(k, null, { noNav: true }); }
async function reopenClosed() {
  while (S.closed.length) { const p = S.closed.pop(); if (await openFile(p, null, { quiet: true })) return; }
  toast("No closed tabs to reopen.");
}

// Pick up changes made on disk by other tools (cargo fmt, git, Godot). Files
// you haven't edited reload quietly; edited ones get a bar asking what to do.
const statOf = async (p) => (await invoke("file_stats", { paths: [p] }).catch(() => [null]))[0];
let reloading = false;
async function reloadClean() {
  if (reloading) return;
  reloading = true;
  let changed = false;
  try {
    const paths = [...S.bufs.keys()].filter((p) => !S.bufs.get(p).virtual && isAbs(p));
    const stats = await invoke("file_stats", { paths }).catch(() => paths.map(() => undefined));
    for (let i = 0; i < paths.length; i++) {
      const path = paths[i], cur = S.bufs.get(path), m = stats[i];
      if (!cur || m === undefined || cur.mtime === undefined || cur.saving) continue;
      if (m === cur.mtime) continue;
      if (m === null) { // deleted
        if (cur.diskChanged !== "deleted") { cur.diskChanged = "deleted"; changed = true; }
        continue;
      }
      if (cur.dirty) {
        if (cur.diskChanged !== "changed") { cur.diskChanged = "changed"; changed = true; }
        continue;
      }
      await reloadFromDisk(path);
      changed = true;
    }
  } finally { reloading = false; if (changed) { scheduleUi(); renderDiskBars(); } }
}
async function reloadFromDisk(path) {
  const startDoc = S.bufs.get(path)?.state.doc;
  let text, enc;
  try { ({ text, encoding: enc } = await invoke("read_text", { path })); } catch { return; }
  const mtime = await statOf(path);
  const cur = S.bufs.get(path);
  if (!cur) return;
  // Typed while the file was being read: keep the typing, and show the "changed on disk" bar instead.
  if (cur.state.doc !== startDoc) { cur.diskChanged = "changed"; renderDiskBars(); return; }
  cur.enc = enc;
  cur.mtime = mtime;
  const bom = text.startsWith("\uFEFF");
  if (bom) text = text.slice(1);
  cur.bom = bom;
  Object.assign(cur, eolOf(text));
  text = text.replace(/\r\n/g, "\n");
  cur.diskChanged = null;
  const old = cur.state.doc.toString();
  if (text !== old) {
    cur.saved = Text.of(text.split("\n"));
    // Replace only the part that differs, so breakpoints, folds and the cursor elsewhere stay put.
    let a = 0;
    while (a < old.length && a < text.length && old[a] === text[a]) a++;
    let z = 0;
    while (z < old.length - a && z < text.length - a && old[old.length - 1 - z] === text[text.length - 1 - z]) z++;
    dispatchBuf(path, { changes: { from: a, to: old.length - z, insert: text.slice(a, text.length - z) } });
  }
  cur.saved = cur.state.doc;
  cur.dirty = false;
  if (S.preview === path) keepTab(path);
  syncDoc(path);
  renderDiskBars();
  scheduleUi();
}
async function compareWithDisk(path) {
  let disk = "";
  try { disk = (await invoke("read_file", { path })).replace(/^\uFEFF/, "").replace(/\r\n/g, "\n"); } catch {}
  const b = S.bufs.get(path);
  if (!b) return;
  app.openDiff?.({ path, left: disk, right: b.state.doc.toString(), leftLabel: "On disk", rightLabel: "Yours (not saved)", title: base(path) + " · disk ↔ yours" });
}
function renderDiskBars() {
  for (const P of panes) {
    const bar = P.el.querySelector(".cm-changedbar");
    const b = S.bufs.get(P.key);
    const why = b?.diskChanged;
    bar.hidden = !why || (P === panes[1] && !split);
    if (bar.hidden) continue;
    bar.innerHTML = why === "deleted"
      ? `<span><b>${esc(base(P.key))}</b> was deleted or moved on disk. Save to write it back.</span><span class="sp"></span><button class="btn" data-disk="close">Close tab</button><button class="btn" data-disk="keep">Keep it open</button>`
      : `<span><b>${esc(base(P.key))}</b> was changed on disk, and you have unsaved edits.</span><span class="sp"></span><button class="btn" data-disk="compare">Compare</button><button class="btn" data-disk="reload">Use the disk version</button><button class="btn" data-disk="keep">Keep mine</button>`;
    bar.dataset.path = P.key;
  }
}
for (const P of panes) P.el.querySelector(".cm-changedbar").addEventListener("click", async (ev) => {
  const btn = ev.target.closest("[data-disk]");
  if (!btn) return;
  const path = ev.currentTarget.dataset.path, b = S.bufs.get(path);
  if (!b) return;
  const act = btn.dataset.disk;
  if (act === "compare") compareWithDisk(path);
  if (act === "reload") await reloadFromDisk(path);
  if (act === "close") await closeTab(path, true);
  if (act === "keep") { b.diskChanged = null; if (b.mtime !== undefined) b.mtime = await statOf(path); if (b.mtime === null) b.mtime = undefined; renderDiskBars(); }
});

// ---------- problems navigation (F8) ----------
function allProblems() {
  const out = [];
  for (const [p, l] of S.diags) for (const d of l) if ((d.severity || 1) <= 2) out.push({ path: p, d });
  return out.sort((a, b) => rel(a.path).localeCompare(rel(b.path)) || a.d.range.start.line - b.d.range.start.line || a.d.range.start.character - b.d.range.start.character);
}
async function nextProblem(dir) {
  const list = allProblems();
  if (!list.length) { toast("No problems."); return; }
  const cur = S.bufs.has(S.active) ? { path: S.active, pos: toPos(view.state.doc, view.state.selection.main.head) } : null;
  const cmp = (x) => {
    if (!cur) return 1;
    const s = x.d.range.start;
    return rel(x.path).localeCompare(rel(cur.path)) || s.line - cur.pos.line || s.character - cur.pos.character;
  };
  const target = dir > 0 ? list.find((x) => cmp(x) > 0) || list[0] : [...list].reverse().find((x) => cmp(x) < 0) || list[list.length - 1];
  await openFile(target.path, target.d.range.start);
  if (S.active === target.path) showInfoAt(view.state.selection.main.head, renderMd(`**${severity(target.d.severity || 1)}:** ${target.d.message}`));
}

// ---------- explorer ----------
const CHEV = '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M3.5 2l3 3-3 3" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const ICON_FOLDER = '<svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true"><path d="M1.8 4.2c0-.6.4-1 1-1h3.4l1.4 1.5h5.6c.6 0 1 .4 1 1v6.6c0 .6-.4 1-1 1H2.8c-.6 0-1-.4-1-1z" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>';
const DIMMED = new Set(["target", "bin", "obj", ".godot", ".import", "node_modules", ".vs", ".idea"]);

async function loadDir(p) {
  try {
    const list = await invoke("list_dir", { path: p });
    S.kids.set(p, list.map((e) => ({ name: e.name, path: norm(e.path), dir: e.is_dir, media: e.media || null })));
    return true;
  } catch {
    S.kids.delete(p);
    S.open.delete(p);
    return false;
  }
}
async function toggleDir(p, force) {
  const open = force ?? !S.open.has(p);
  if (open) { S.open.add(p); if (!S.kids.has(p)) { renderTree(); await loadDir(p); } }
  else S.open.delete(p);
  renderTree();
  saveSession();
}
async function refreshTree() {
  if (!S.root) return;
  await Promise.all([S.root, ...S.open].map(loadDir));
  S.files = null;
  detectProject();
  renderTree();
  await loadFiles(true);
  updateCtx();
}
async function revealInTree(path) {
  let d = parent(path);
  const chain = [];
  while (isUnder(d, S.root) && d !== S.root) { chain.unshift(d); d = parent(d); }
  for (const c of chain) { S.open.add(c); if (!S.kids.has(c)) await loadDir(c); }
  renderTree();
}

function counts(list) {
  let e = 0, w = 0;
  for (const x of list || []) { if ((x.severity || 1) === 1) e++; else if (x.severity === 2) w++; }
  return { e, w };
}
// Errors and warnings per folder, added up once per tree drawing (not once per folder).
let dirAgg = new Map();
function aggregateDirs() {
  dirAgg = new Map();
  for (const [p, l] of S.diags) {
    const c = counts(l);
    if (!c.e && !c.w) continue;
    for (let d = parent(p); d && d.length >= (S.root || "").length; d = parent(d)) {
      const a = dirAgg.get(d) || { e: 0, w: 0 };
      a.e += c.e; a.w += c.w;
      dirAgg.set(d, a);
      if (d === S.root || parent(d) === d) break;
    }
  }
}
function dirCounts(d) { return dirAgg.get(d) || { e: 0, w: 0 }; }
const cntHtml = ({ e, w }, dirty) => (e ? `<span class="cnt e">${e}</span>` : w ? `<span class="cnt w">${w}</span>` : dirty ? `<span class="cnt" aria-label="unsaved">●</span>` : "");

// A Cas game's libraries (Cas 0.25): its libraries/ folder, and each library in it, beside a main.cas.
const casHasMain = (dir) => !!S.kids.get(dir)?.some((k) => !k.dir && k.name === "main.cas");
function nodeHtml(n, depth) {
  const pad = 4 + depth * 14;
  const cur = S.sel === n.path;
  const common = `role="treeitem" aria-level="${depth + 1}" tabindex="${cur ? 0 : -1}" aria-selected="${S.active === n.path}"`;
  if (n.dir) {
    const open = S.open.has(n.path);
    const c = dirCounts(n.path);
    const gd = app.treeDecor?.(n.path, true);
    const lib = casLibraryFolder(n.path, casHasMain);
    const icon = lib ? iconHtml(parent(n.path) + "/lib", true, open) : iconHtml(n.path, true, open, n.media);
    const tag = lib === "library" ? `<span class="tag" title="A Cas library: import it by its name, import … from &quot;${esc(n.name)}&quot;;">library</span>` : "";
    let h = `<button class="node folder${DIMMED.has(n.name) ? " dim" : ""}${c.e ? " err" : c.w ? " warn" : ""}${cur ? " sel" : ""}${treeClip?.cut && treeClip.path === n.path ? " cut" : ""}${gd && !c.e && !c.w ? " " + gd.cls : ""}" ${common} style="padding-left:${pad}px" data-dir="${esc(n.path)}" aria-expanded="${open}"><span class="chev${open ? " open" : ""}">${CHEV}</span>${fileIcons() ? icon : `<span class="ico">${ICON_FOLDER}</span>`}<span class="lbl">${esc(n.name)}</span>${tag}${open ? "" : cntHtml(c)}</button>`;
    if (open) {
      const kids = S.kids.get(n.path);
      h += `<div role="group">` + (kids ? (kids.length ? kids.map((k) => nodeHtml(k, depth + 1)).join("") : `<div class="hint" style="padding:2px 0 4px ${pad + 32}px">Empty</div>`) : `<div class="hint" style="padding:2px 0 4px ${pad + 32}px">Loading…</div>`) + `</div>`;
    }
    return h;
  }
  const c = counts(S.diags.get(n.path));
  const gd = app.treeDecor?.(n.path, false);
  return `<button class="node${S.active === n.path ? " active" : ""}${c.e ? " err" : c.w ? " warn" : ""}${cur ? " sel" : ""}${treeClip?.cut && treeClip.path === n.path ? " cut" : ""}${gd && !c.e && !c.w ? " " + gd.cls : ""}" ${common} style="padding-left:${pad + 16}px;--tc:var(--t-${dotOf(n.path)})" data-file="${esc(n.path)}" title="${esc(rel(n.path))}">${mark(n.path)}<span class="lbl">${esc(n.name)}</span>${cntHtml(c, S.bufs.get(n.path)?.dirty)}${gd?.badge || ""}</button>`;
}

function renderTree() {
  aggregateDirs();
  const tree = $("tree");
  const hadFocus = tree.contains(document.activeElement);
  const top = tree.scrollTop;
  if (!S.root) {
    tree.innerHTML = `<div class="hint" style="padding:6px 8px;display:grid;gap:10px;white-space:normal"><span>No folder open.</span><div class="bar"><button class="btn primary" data-act="open">Open folder</button><button class="btn" data-act="new-project">New project</button></div></div>`;
    return;
  }
  const q = $("treeFilter").value.trim().toLowerCase();
  if (q) {
    if (!S.files) { tree.innerHTML = '<p class="hint" style="padding:6px 8px">Searching…</p>'; loadFiles().then(renderTree); return; }
    const hits = S.files.filter((p) => rel(p).toLowerCase().includes(q)).slice(0, 300);
    if (!hits.includes(S.sel)) S.sel = hits[0] || null;
    tree.innerHTML = hits.map((p) => {
      const r = rel(p), dir = r.includes("/") ? r.slice(0, r.lastIndexOf("/")) : "";
      return `<button class="node${S.active === p ? " active" : ""}${S.sel === p ? " sel" : ""}" role="treeitem" aria-level="1" tabindex="${S.sel === p ? 0 : -1}" style="padding-left:4px;--tc:var(--t-${dotOf(p)})" data-file="${esc(p)}" title="${esc(r)}">${mark(p)}<span class="lbl" style="flex:0 1 auto">${esc(base(p))}</span><span class="sub">${esc(dir)}</span></button>`;
    }).join("") || '<p class="hint" style="padding:6px 8px">No files match.</p>';
  } else {
    const kids = S.kids.get(S.root);
    tree.innerHTML = kids ? kids.map((k) => nodeHtml(k, 0)).join("") || '<p class="hint" style="padding:6px 8px">Empty folder.</p>' : '<p class="hint" style="padding:6px 8px">Loading…</p>';
    tree.scrollTop = top;
  }
  // Exactly one node is reachable with Tab (roving focus).
  if (!tree.querySelector('.node[tabindex="0"]')) tree.querySelector(".node")?.setAttribute("tabindex", "0");
  if (hadFocus) {
    const n = tree.querySelector('.node[tabindex="0"]');
    if (n) { n.focus({ preventScroll: true }); n.scrollIntoView({ block: "nearest" }); }
  }
}

let filesJob = null;
async function loadFiles(force) {
  if (!S.root) return [];
  if (S.files && !force) return S.files;
  const root = S.root;
  if (!filesJob || filesJob.root !== root || force) {
    const job = (async () => {
      let list = [];
      try { list = (await invoke("list_files", { root })).map(norm); } catch {}
      if (S.root === root) S.files = list;
      return list;
    })().finally(() => { if (filesJob === job) filesJob = null; });
    job.root = root;
    filesJob = job;
  }
  return filesJob;
}

function nodePath(el) { return el?.dataset.dir || el?.dataset.file || null; }
function moveCursor(el) {
  if (!el) return;
  S.sel = nodePath(el);
  S.selDir = !!el.dataset.dir;
  $("tree").querySelectorAll(".node").forEach((n) => { n.tabIndex = n === el ? 0 : -1; n.classList.toggle("sel", n === el); });
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: "nearest" });
}
const typeAhead = { s: "", t: 0 };
$("tree").addEventListener("keydown", (ev) => {
  const el = ev.target.closest(".node");
  if (!el) return;
  const nodes = [...$("tree").querySelectorAll(".node")];
  const i = nodes.indexOf(el), p = nodePath(el), isDir = !!el.dataset.dir;
  const k = keyString(ev);
  let handled = true;
  if (k === "Down") moveCursor(nodes[i + 1]);
  else if (k === "Up") moveCursor(nodes[i - 1]);
  else if (k === "Home") moveCursor(nodes[0]);
  else if (k === "End") moveCursor(nodes[nodes.length - 1]);
  else if (k === "PageDown") moveCursor(nodes[Math.min(nodes.length - 1, i + 15)]);
  else if (k === "PageUp") moveCursor(nodes[Math.max(0, i - 15)]);
  else if (k === "Right") { if (isDir && !S.open.has(p)) toggleDir(p, true); else if (isDir) moveCursor(nodes[i + 1]); }
  else if (k === "Left") {
    if (isDir && S.open.has(p)) toggleDir(p, false);
    else { const up = nodes.find((n) => n.dataset.dir === parent(p)); if (up) moveCursor(up); }
  }
  else if (k === "Enter") { if (isDir) toggleDir(p); else openFile(p).then(() => keepTab(p)); }
  else if (k === "Space") { if (isDir) toggleDir(p); else openFile(p, null, { keepFocus: true, preview: true }); }
  else if (k === "Delete") deletePath(p);
  else if (k === "Ctrl+X" || k === "Ctrl+C") clipTree(p, k === "Ctrl+X");
  else if (k === "Ctrl+V") pasteTree(isDir ? p : parent(p));
  else if (k === "Shift+F10" || k === "ContextMenu") { const r = el.getBoundingClientRect(); treeMenu(p, isDir, r.left + 24, r.bottom); }
  else if (k === "Esc") focusZone("editor");
  else if (ev.key.length === 1 && /[\w.\-]/.test(ev.key) && !ev.ctrlKey && !ev.altKey && !ev.metaKey) {
    const now = Date.now();
    typeAhead.s = (now - typeAhead.t < 700 ? typeAhead.s : "") + ev.key.toLowerCase();
    typeAhead.t = now;
    const order = [...nodes.slice(i + (typeAhead.s.length === 1 ? 1 : 0)), ...nodes.slice(0, i + 1)];
    const hit = order.find((n) => n.querySelector(".lbl").textContent.toLowerCase().startsWith(typeAhead.s));
    if (hit) moveCursor(hit);
  } else handled = false;
  if (handled) { ev.preventDefault(); ev.stopPropagation(); }
});
$("treeFilter").oninput = renderTree;
$("treeFilter").addEventListener("keydown", (ev) => {
  const k = keyString(ev);
  if (k === "Down") { ev.preventDefault(); moveCursor($("tree").querySelector('.node[tabindex="0"]') || $("tree").querySelector(".node")); }
  if (k === "Enter") { ev.preventDefault(); const n = $("tree").querySelector(".node.sel") || $("tree").querySelector(".node"); if (n?.dataset.file) openFile(n.dataset.file); }
  if (k === "Esc") { ev.preventDefault(); if ($("treeFilter").value) { $("treeFilter").value = ""; renderTree(); } else focusZone("editor"); }
});
$("tree").addEventListener("click", (ev) => {
  const a = ev.target.closest("[data-act]");
  if (a) { a.dataset.act === "open" ? openFolder() : newProject(); return; }
  const d = ev.target.closest("[data-dir]");
  if (d) { S.sel = d.dataset.dir; S.selDir = true; toggleDir(d.dataset.dir); return; }
  const f = ev.target.closest("[data-file]");
  if (f) {
    // Like VS Code: a click shows the file but keeps the keyboard in the explorer (Delete, F2, arrows);
    // a double-click moves into the editor.
    const p = f.dataset.file;
    S.sel = p; S.selDir = false;
    // The second click of a double-click: the row was redrawn in between, so no dblclick event
    // arrives; the click count says it. Keep the tab and go to the editor.
    // (An image or a binary file shows in an @img: or @hex: tab, so keep whichever tab is in front.)
    if (ev.detail >= 2) { openFile(p).then((ok) => { if (ok && S.active) { keepTab(S.active); if (S.bufs.get(S.active)) view.focus(); } }); return; }
    openFile(p, null, { keepFocus: true, preview: true }).then(() => { const n = $("tree").querySelector(`[data-file="${CSS.escape(p)}"]`); if (n) moveCursor(n); });
  }
});
$("tree").addEventListener("contextmenu", (ev) => {
  if (!S.root) return;
  ev.preventDefault();
  const d = ev.target.closest("[data-dir]"), f = ev.target.closest("[data-file]");
  const p = d?.dataset.dir || f?.dataset.file;
  if (p) { S.sel = p; S.selDir = !!d; renderTree(); }
  treeMenu(p, !!d, ev.clientX, ev.clientY);
});
function treeMenu(p, isDir, x, y) {
  const dirOf = isDir ? p : p ? parent(p) : S.root;
  const items = [
    { label: "New file…", key: "file.new", run: () => newFile(dirOf) },
    { label: "New folder…", key: "file.newFolder", run: () => newFolder(dirOf) },
    { label: "New SQLite database…", run: () => app.newDb?.(dirOf) },
    { label: "Add files…", run: () => addFilesTo(dirOf) },
  ];
  if (p && !isDir) items.unshift({ label: "Open", hint: "Enter", run: () => openFile(p) },
    ...(/\.(csv|tsv|tab|psv)$/i.test(p) ? [{ label: "Open as a table", run: () => app.csvTable?.(p) }] : []),
    { label: "Open as hex", run: () => app.openHex?.(p) },
    { label: "Saved versions (local history)…", run: async () => { if (await openFile(p)) app.run("history.show"); } }, "-");
  if (p && !isDir) items.splice(1, 0, { label: "Open to the side", run: async () => { if (await openFile(p)) splitRight(p); } });
  if (p) items.push("-", { label: "Cut", hint: "Ctrl X", run: () => clipTree(p, true) }, { label: "Copy", hint: "Ctrl C", run: () => clipTree(p, false) });
  if (treeClip) items.push({ label: `Paste ${base(treeClip.path)}`, hint: "Ctrl V", run: () => pasteTree(dirOf) });
  if (p) items.push({ label: "Duplicate", run: () => duplicatePath(p) }, "-", { label: "Rename…", hint: "F2", run: () => renamePath(p) }, { label: "Move to Recycle Bin", hint: "Delete", danger: true, run: () => deletePath(p) }, "-",
    { label: "Add to .gitignore", run: () => app.addToGitignore?.(p, isDir) },
    ...(!isDir && /\.[^./]+$/.test(base(p)) && !/^\.[^.]+$/.test(base(p)) ? [{ label: `Add all *${base(p).match(/\.[^.]+$/)[0]} files to .gitignore`, run: () => app.addToGitignore?.(p, false, "*" + base(p).match(/\.[^.]+$/)[0]) }] : []), "-",
    { label: "Copy path", run: () => copy(/^[A-Za-z]:/.test(p) ? p.replace(/\//g, "\\") : p) }, { label: "Copy relative path", run: () => copy(rel(p)) },
    { label: "Show in File Explorer", run: () => revealItemInDir(p).catch((e) => toast(String(e))) });
  else items.push("-", { label: "Refresh", run: refreshTree });
  showMenu(x, y, items);
}
// Cut, Copy and Paste in the explorer (files and folders, inside the open folder).
let treeClip = null; // { path, cut }
function clipTree(p, cut) { treeClip = { path: p, cut }; renderTree(); toast(`${cut ? "Cut" : "Copied"} ${base(p)}. Paste it into a folder with Ctrl V or the right-click menu.`); }
async function freeName(dir, name) {
  const dot = name.lastIndexOf("."), stem = dot > 0 ? name.slice(0, dot) : name, ext = dot > 0 ? name.slice(dot) : "";
  for (let i = 0; i < 100; i++) {
    const n = i === 0 ? name : `${stem} copy${i > 1 ? " " + i : ""}${ext}`;
    if ((await invoke("file_stats", { paths: [join(dir, n)] }).catch(() => [null]))[0] == null) return join(dir, n);
  }
  return null;
}
async function pasteTree(dir) {
  if (!treeClip) return;
  const { path, cut } = treeClip;
  if (cut && parent(path) === dir) return;
  const to = await freeName(dir, base(path));
  if (!to) return;
  try {
    if (cut) {
      if (!(await closePagesUnder(path))) return;
      await invoke("rename_path", { from: path, to });
      await movedOnDisk(path, to);
      treeClip = null;
    } else await invoke("copy_path", { from: path, to });
  } catch (e) { toast(String(e)); return; }
  S.open.add(dir);
  await refreshTree();
  S.sel = to; renderTree();
  focusTree();
}
async function duplicatePath(p) {
  const to = await freeName(parent(p), base(p));
  if (!to) return;
  try { await invoke("copy_path", { from: p, to }); } catch (e) { toast(String(e)); return; }
  await refreshTree();
  S.sel = to; S.selDir = false; renderTree();
  focusTree(); // the copy, ready for F2
}
// Files from outside Ledger (dragged from File Explorer onto the explorer, or "Add files…"): copied
// into the folder, never moved. A name that's taken asks once: keep both, replace, or skip.
async function importInto(dir, paths) {
  if (!S.root || !dir || !paths?.length) return;
  let clash = null;
  const done = [];
  for (const raw of paths) {
    const from = norm(raw);
    if (parent(from) === dir) continue; // already there
    if (isUnder(dir, from)) { toast(`${base(from)} can't be copied into itself.`); continue; }
    let to = join(dir, base(from));
    const taken = (await invoke("file_stats", { paths: [to] }).catch(() => [null]))[0] != null;
    if (taken) {
      if (!clash) {
        const more = paths.length > 1 ? " (and for any others with a name that's taken)" : "";
        const c = await choose(`${base(from)} is already in ${folderLabel(dir)}. What should Ledger do${more}?`, ["Keep both: the new one gets a new name", "Replace it: the old one goes to the Recycle Bin", "Skip it"], true);
        if (c == null || c < 0) break;
        clash = ["both", "replace", "skip"][c];
      }
      if (clash === "skip") continue;
      if (clash === "both") { to = await freeName(dir, base(from)); if (!to) continue; }
      else {
        if (!(await closePagesUnder(to))) continue;
        try { await invoke("delete_path", { path: to }); } catch (e) { toast(`${base(to)}: ${e}`); continue; }
      }
    }
    try { await invoke("copy_path", { from, to }); done.push(to); } catch (e) { toast(`${base(from)}: ${e}`); }
  }
  if (!done.length) return;
  S.open.add(dir);
  await refreshTree();
  S.sel = done.at(-1); S.selDir = false; renderTree();
  toast(done.length === 1 ? `Copied ${base(done[0])} into ${folderLabel(dir)}.` : `Copied ${done.length} items into ${folderLabel(dir)}.`);
}
async function addFilesTo(dir) {
  const picked = await openDialog({ multiple: true, title: `Add files to ${folderLabel(dir)}` }).catch(() => null);
  if (picked) await importInto(dir, [].concat(picked));
}
// Dragging from File Explorer: over the explorer, the folder it would go into lights up; dropped
// there, it's copied in. Dropped anywhere else, files open (a folder opens as the project when
// none is open).
function initDrops() {
  let lit = null;
  const light = (node) => { if (lit === node) return; lit?.classList.remove("drop-into"); lit = node; lit?.classList.add("drop-into"); };
  const targetAt = (pos) => {
    const r = window.devicePixelRatio || 1;
    const at = document.elementFromPoint(pos.x / r, pos.y / r);
    if (!S.root || !at?.closest("#tree")) return null;
    const d = at.closest("[data-dir]"), f = at.closest("[data-file]");
    const dir = d ? d.dataset.dir : f ? parent(f.dataset.file) : S.root;
    const row = d || (f && $("tree").querySelector(`[data-dir="${CSS.escape(dir)}"]`)) || $("tree");
    return { dir, row };
  };
  try {
    getCurrentWebview().onDragDropEvent(async ({ payload: e }) => {
      if (e.type === "leave") { light(null); return; }
      const t = e.position && targetAt(e.position);
      if (e.type === "enter" || e.type === "over") { light(t?.row || null); return; }
      if (e.type !== "drop") return;
      light(null);
      const paths = (e.paths || []).map(norm);
      if (!paths.length) return;
      if (t) { await importInto(t.dir, paths); return; }
      const kinds = await invoke("file_kinds", { paths }).catch(() => paths.map(() => "file"));
      const dirs = paths.filter((_, i) => kinds[i] === "dir"), files = paths.filter((_, i) => kinds[i] !== "dir");
      if (dirs.length && !S.root) { await openFolder(dirs[0]); return; }
      if (dirs.length && !files.length) { toast("To copy a folder into the project, drop it on the explorer. To open it instead, use File › Open folder."); return; }
      for (const f of files) await openFile(f, null, { background: f !== files.at(-1) });
    });
  } catch {}
}
const copy = (s) => navigator.clipboard?.writeText(s).then(() => toast("Copied"), () => toast("Couldn't copy"));
const folderLabel = (dir) => (dir === S.root ? base(S.root) : base(S.root) + "/" + rel(dir));
// Ctrl N / the new-folder command from the editor: next to the file you're in. From the explorer
// (or its buttons): the selected folder, or the selected file's.
const keyTargetDir = () => ($("tree").contains(document.activeElement) || !S.active || !isUnder(S.active, S.root) ? targetDir() : parent(S.active));
const targetDir = () => {
  const p = S.sel || (isUnder(S.active, S.root) ? S.active : null);
  if (!p) return S.root;
  return p === S.sel && S.selDir ? p : parent(p);
};

$("bNewFile").onclick = () => S.root ? newFile(targetDir()) : openFolder();
$("bNewFolder").onclick = () => S.root ? newFolder(targetDir()) : openFolder();
$("bRefresh").onclick = () => { refreshTree(); reloadClean(); };
$("bCollapse").onclick = () => { S.open.clear(); renderTree(); saveSession(); };

/** a/b/../c → a/c (and drops ./). */
const normPath = (p) => { const out = []; for (const s of p.split("/")) { if (s === "..") { if (out.length > 1) out.pop(); } else if (s !== "." && (s || !out.length)) out.push(s); } return out.join("/"); };
const validName = (n) => n && !/(^|\/)\.\.?(\/|$)/.test(n) && !/[<>:"|?*\\]/.test(n);
async function newFile(dir = targetDir()) {
  if (!S.root) return openFolder();
  const name = (await promptText(`New file in ${folderLabel(dir)}`, "", "e.g. notes.md, or a path inside it like lib/utils.js"))?.trim();
  if (!name) return;
  // "../ui/row.lst" is fine as long as it stays inside the folder.
  const path = normPath(join(dir, name.replace(/\\/g, "/")));
  if (!validName(name.replace(/(^|\/)\.\.(?=\/)/g, "$1x")) || !isUnder(path, S.root)) { toast(isUnder(path, S.root) ? "That isn't a usable file name." : "That would be outside this folder."); return; }
  try { await invoke("create_file", { path }); } catch (e) { toast(String(e)); return; }
  // A new .cs file starts as a class named after the file (a Godot node in Godot projects).
  const cls = base(name).replace(/\.cs$/i, "");
  if (/\.cs$/i.test(name) && /^[A-Za-z_]\w*$/.test(cls)) {
    const P = (await projectFor(path)) || S.proj;
    const ns = P.godot || !P.csproj ? "" : base(P.csproj).replace(/\.csproj$/i, "").replace(/[^\w.]/g, "_");
    const body = P.godot
      ? `using Godot;\n\npublic partial class ${cls} : Node\n{\n    public override void _Ready()\n    {\n    }\n\n    public override void _Process(double delta)\n    {\n    }\n}\n`
      : `${ns ? `namespace ${ns};\n\n` : ""}public class ${cls}\n{\n}\n`;
    try { await invoke("write_file", { path, contents: body }); } catch {}
  }
  if (/\.gdshader$/i.test(name)) {
    try { await invoke("write_file", { path, contents: "shader_type canvas_item;\n\nvoid fragment() {\n\tCOLOR = texture(TEXTURE, UV);\n}\n" }); } catch {}
  }
  await revealInTree(path);
  await refreshTree();
  S.sel = path; S.selDir = false;
  openFile(path);
}
async function newFolder(dir = targetDir()) {
  if (!S.root) return openFolder();
  const name = (await promptText(`New folder in ${folderLabel(dir)}`, ""))?.trim();
  if (!name) return;
  if (!validName(name)) { toast("That isn't a usable folder name."); return; }
  const path = join(dir, name);
  try { await invoke("create_dir", { path }); } catch (e) { toast(String(e)); return; }
  await revealInTree(join(path, "x"));
  S.open.add(path);
  S.sel = path; S.selDir = true;
  await refreshTree();
}
// Image and database tabs show a file by path: they close when it's renamed or deleted (an open
// database would also keep Windows from renaming it). False if a database tab's owner said Cancel.
async function closePagesUnder(p) {
  for (const k of S.tabs.filter((k2) => /^@(img|db):/.test(k2))) {
    const f = k.replace(/^@\w+:/, "");
    if ((f === p || f.startsWith(p + "/")) && !(await closeTab(k))) return false;
  }
  return true;
}
/** After a file or folder moved on disk (Ledger's rename, or a language server's): open tabs,
 *  pins, the preview tab, problems and the explorer follow it to its new path. */
async function movedOnDisk(p, to) {
  const remap = (x) => (x === p ? to : x.startsWith(p + "/") ? to + x.slice(p.length) : x);
  // Local history follows the file (for a folder, the files of it that are open).
  for (const k of new Set([p, ...S.bufs.keys()])) { const nk = remap(k); if (nk !== k) invoke("history_move", { from: k, to: nk }).catch(() => {}); }
  for (const [k, b] of [...S.bufs]) {
    const nk = remap(k);
    if (nk === k) continue;
    const srv = serverOf(b);
    if (srv) srv.close(k);
    S.bufs.delete(k);
    b.mirror = null;
    b.lang = langOf(nk);
    b.state = EditorState.create({ doc: b.state.doc, selection: b.state.selection, extensions: extensionsFor(nk, b) });
    S.bufs.set(nk, b);
    const srv2 = serverOf(b);
    if (srv2) { b.sent = b.state.doc; b.pend = null; srv2.open(nk, b.state.doc.toString(), LANGS[b.lang].languageId); }
  }
  S.tabs = S.tabs.map(remap);
  S.open = new Set([...S.open].map(remap));
  S.pinned = new Set([...S.pinned].map(remap));
  if (S.preview) S.preview = remap(S.preview);
  S.diags = new Map([...S.diags].map(([k, v]) => [remap(k), v]));
  for (const P of panes) if (P.key && remap(P.key) !== P.key) { const nk = remap(P.key); S.bufs.get(nk) && (S.bufs.get(nk).mirror = null); P.key = nk; }
  panes.forEach((P, i) => { const b = S.bufs.get(P.key); if (b && P.view && P.view.state !== b.state && P.view.state !== b.mirror) { const k = P.key; P.key = null; showIn(i, k); } });
  if (S.sel) S.sel = remap(S.sel);
  const keep = $("tree").contains(document.activeElement);
  const act = S.active && remap(S.active);
  if (act) { S.active = null; activate(act, null, { noNav: true, keepFocus: keep }); }
  await refreshTree();
  if (keep) focusTree();
}
async function renamePath(p, newName) {
  if (!p) return;
  const name = newName ?? (await promptText(`Rename ${base(p)}`, base(p), "", { select: [0, base(p).lastIndexOf(".") > 0 ? base(p).lastIndexOf(".") : base(p).length] }))?.trim();
  if (!name || name === base(p)) return;
  if (!validName(name) || name.includes("/")) { toast("That isn't a usable name."); return; }
  const to = join(parent(p), name);
  if (!(await closePagesUnder(p))) return;
  try { await invoke("rename_path", { from: p, to }); } catch (e) { toast(String(e)); return; }
  await movedOnDisk(p, to);
}
async function deletePath(p) {
  if (!p) return;
  const c = await choose(`Move ${base(p)} to the Recycle Bin?`, ["Move to Recycle Bin", "Cancel"]);
  if (c !== "Move to Recycle Bin") return;
  const nodes = [...$("tree").querySelectorAll(".node")];
  const i = nodes.findIndex((n) => nodePath(n) === p);
  if (!(await closePagesUnder(p))) return;
  try { await invoke("delete_path", { path: p }); } catch (e) { toast(String(e)); return; }
  for (const k of [...S.tabs]) if (k === p || k.startsWith(p + "/")) await closeTab(k, true);
  for (const k of [...S.diags.keys()]) if (k === p || k.startsWith(p + "/")) S.diags.delete(k);
  S.sel = nodePath(nodes[i + 1]) || nodePath(nodes[i - 1]) || null;
  await refreshTree();
  renderProblems();
  focusTree();
}

// ---------- tabs, crumbs, pages ----------
const pageOf = (k) => (isPage(k) ? pages.find((pg) => pg.match(k)) : null);
function tabLabel(k) {
  if (k === SETTINGS_TAB) return "Settings";
  if (pageOf(k)) return pageOf(k).label(k);
  const b = S.bufs.get(k);
  if (b?.label) return b.label;
  const n = base(k);
  const same = S.tabs.filter((x) => x !== k && base(x) === n && !isPage(x));
  if (!same.length) return n;
  // Name the nearest folder that tells them apart: greet/src/main.rs → "main.rs · greet".
  const segs = (p) => norm(p).split("/").slice(0, -1).reverse();
  const mine = segs(k);
  const i = mine.findIndex((seg, j) => same.every((o) => segs(o)[j] !== seg));
  return `${n} · ${mine[i >= 0 ? i : 0]}`;
}
function renderTabs() {
  const hadFocus = $("tabs").contains(document.activeElement) ? document.activeElement.dataset.tab : null;
  $("tabs").innerHTML = S.tabs.map((p, i) => {
    const b = S.bufs.get(p), c = counts(S.diags.get(p)), on = p === S.active;
    const dot = p === SETTINGS_TAB ? "cfg" : b?.virtual ? "cs" : pageOf(p) ? pageOf(p).dot : dotOf(p);
    const there = split && otherPane().key === p;
    return `<div class="tab${on ? " on" : ""}${there ? " there" : ""}${b?.dirty ? " dirty" : ""}${p === S.preview ? " preview" : ""}${S.pinned.has(p) ? " pinned" : ""}" role="tab" aria-selected="${on}" style="--tc:var(--t-${dot})" data-tab="${esc(p)}" title="${esc(isPage(p) || b?.virtual ? tabLabel(p) : rel(p))}${there ? "  ·  open in the other pane" : ""}${i < 8 ? `  ·  Ctrl ${i + 1}` : ""}" tabindex="${on ? 0 : -1}">${isPage(p) || b?.virtual ? (/^@(csv|hex|img|db):/.test(p) && fileIcons() ? mark(p.replace(/^@[a-z]+:/, "")) : '<span class="dot pg"></span>') : mark(p)}<span class="tl${c.e ? " e" : c.w ? " w" : ""}">${esc(tabLabel(p))}</span>${b?.ro ? '<span class="ro">read-only</span>' : ""}<span class="x" data-close="${esc(p)}" role="button" aria-label="Close ${esc(tabLabel(p))}"><span>×</span></span></div>`;
  }).join("");
  $("tabs").hidden = !S.tabs.length;
  $("tabs").insertAdjacentHTML("beforeend", `<button class="tabs-more" id="tabsMore" tabindex="-1" title="All open tabs" aria-label="All open tabs" hidden>⌄ ${S.tabs.length}</button>`);
  $("tabs").querySelector(".tab.on")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  tabsOverflow();
  if (hadFocus) $("tabs").querySelector(`[data-tab="${CSS.escape(hadFocus)}"]`)?.focus();
}
$("tabs").addEventListener("click", (ev) => {
  const x = ev.target.closest("[data-close]");
  if (x) { ev.stopPropagation(); closeTab(x.dataset.close); return; }
  const t2 = ev.target.closest("[data-tab]");
  if (!t2) return;
  // A double-click keeps a preview tab. The tabs are redrawn after the first click, so the
  // dblclick event never arrives; the click count says it.
  if (ev.detail >= 2) { keepTab(t2.dataset.tab); return; }
  activate(t2.dataset.tab);
});
// More tabs than fit: the hidden edges fade, and a list of every open tab sits at the right end.
function tabsOverflow() {
  const t = $("tabs"), over = t.scrollWidth > t.clientWidth + 1;
  t.classList.toggle("ofl-l", over && t.scrollLeft > 2);
  t.classList.toggle("ofl-r", over && t.scrollLeft + t.clientWidth < t.scrollWidth - 2);
  const more = $("tabsMore");
  if (more) more.hidden = !over;
}
$("tabs").addEventListener("scroll", tabsOverflow, { passive: true });
new ResizeObserver(() => tabsOverflow()).observe($("tabs"));
$("tabs").addEventListener("click", async (ev) => {
  if (!ev.target.closest("#tabsMore")) return;
  ev.stopPropagation();
  const keys = [...S.tabs];
  const i = await choose("Open tabs", keys.map((k) => tabLabel(k) + (S.bufs.get(k)?.dirty ? "  ●" : "")), true, { filter: true, sel: Math.max(0, keys.indexOf(S.active)) });
  if (i != null && i >= 0) activate(keys[i]);
}, true);
// The mouse wheel scrolls the tab bar sideways when the tabs don't fit.
$("tabs").addEventListener("wheel", (ev) => { const t = $("tabs"); if (t.scrollWidth > t.clientWidth && Math.abs(ev.deltaY) > Math.abs(ev.deltaX)) { t.scrollLeft += ev.deltaY; ev.preventDefault(); } }, { passive: false });
$("tabs").addEventListener("dblclick", (ev) => { const t2 = ev.target.closest("[data-tab]"); if (t2) keepTab(t2.dataset.tab); });
$("tabs").addEventListener("contextmenu", (ev) => {
  const t2 = ev.target.closest("[data-tab]");
  if (!t2) return;
  ev.preventDefault();
  const k = t2.dataset.tab, pinned = S.pinned.has(k);
  showMenu(ev.clientX, ev.clientY, [
    { label: pinned ? "Unpin tab" : "Pin tab", key: "tab.pin", run: () => togglePin(k) },
    ...(S.preview === k ? [{ label: "Keep open", run: () => keepTab(k) }] : []),
    "-",
    ...(!isPage(k) && !S.bufs.get(k)?.virtual ? [
      { label: "Copy path", key: "file.copyPath", run: () => copy(/^[A-Za-z]:|^\/\//.test(k) ? k.replace(/\//g, "\\") : k) },
      ...(isUnder(k, S.root) ? [{ label: "Copy relative path", key: "file.copyRelPath", run: () => copy(rel(k)) },
        { label: "Show in explorer", key: "focus.reveal", run: async () => { await activate(k); revealActiveInExplorer(); } }] : []),
      { label: "Open to the side", key: "editor.split", run: () => splitRight(k) },
      "-",
    ] : []),
    { label: "Close", key: "tab.close", run: () => closeTab(k) },
    { label: "Close others", run: () => closeOthers(k) },
    ...(S.tabs.indexOf(k) < S.tabs.length - 1 ? [{ label: "Close to the right", run: () => closeRight(k) }] : []),
    { label: "Close saved tabs", key: "tab.closeSaved", run: () => closeSavedTabs() },
    { label: "Close all tabs", key: "tab.closeAll", danger: true, run: () => closeAllTabs() },
  ]);
});
$("tabs").addEventListener("auxclick", (ev) => { const t2 = ev.target.closest("[data-tab]"); if (t2 && ev.button === 1) closeTab(t2.dataset.tab); });
$("tabs").addEventListener("keydown", (ev) => {
  const t2 = ev.target.closest("[data-tab]");
  if (!t2) return;
  const tabs = [...$("tabs").querySelectorAll(".tab")], i = tabs.indexOf(t2), k = keyString(ev);
  const go = (el) => { if (!el) return; tabs.forEach((x) => (x.tabIndex = x === el ? 0 : -1)); el.focus(); };
  if (k === "Right") go(tabs[i + 1]);
  else if (k === "Left") go(tabs[i - 1]);
  else if (k === "Home") go(tabs[0]);
  else if (k === "End") go(tabs[tabs.length - 1]);
  else if (k === "Enter" || k === "Space") activate(t2.dataset.tab);
  else if (k === "Delete") closeTab(t2.dataset.tab).then(() => $("tabs").querySelector(".tab.on")?.focus());
  else if (k === "Esc") focusZone("editor");
  else return;
  ev.preventDefault();
});

function renderCrumbs() {
  const p = S.active;
  if (!p || isPage(p)) { $("crumbs").innerHTML = ""; return; }
  const b = S.bufs.get(p);
  const parts = b?.virtual ? ["metadata", tabLabel(p)] : isUnder(p, S.root) ? [base(S.root), ...rel(p).split("/")] : p.split("/").filter(Boolean).slice(-4);
  $("crumbs").innerHTML = parts.map((s, i) => (i === parts.length - 1 ? `<b>${esc(s)}</b>` : esc(s))).join(" <span>›</span> ");
}

function renderWelcome() {
  const w = $("welcome");
  const recent = prefs.recent.filter((r) => r !== S.root);
  const k = (id) => keymap.label(id);
  const hadFocus = w.contains(document.activeElement);
  w.innerHTML = `<div class="wi">
    <h1>${S.root ? esc(base(S.root)) : esc(APP_NAME)}</h1>
    <p class="lede">${S.root ? `Pick a file from the explorer, or press ${k("file.goto")} to jump to one.` : "An editor for Rust, C#, Godot and Lust."}</p>
    <div class="bar">${S.root
      ? `<button class="btn primary" data-w="find">Go to file <kbd>${k("file.goto")}</kbd></button>${taskKind() ? `<button class="btn" data-w="run">${esc(taskLabel("run"))} <kbd>${k("task.run")}</kbd></button>` : ""}<button class="btn" data-w="open">Open another folder</button>`
      : `<button class="btn primary" data-w="open">Open folder <kbd>${k("folder.open")}</kbd></button><button class="btn" data-w="new">New project</button>`}
      <button class="btn" data-w="settings">Settings <kbd>${k("settings.open")}</kbd></button></div>
    ${recent.length ? `<section><h2>Recent <span class="hint" style="font-weight:400">· Ctrl Enter opens in a new window</span></h2><div class="list" role="list">${recent.map((r, i) => `<div class="li" role="button" tabindex="${i ? -1 : 0}" data-recent="${esc(r)}" style="--tc:var(--t-rs)">${fileIcons() ? iconHtml(r, true) : '<span class="dot"></span>'}<span class="t">${esc(base(r))}</span><span class="m">${esc(parent(r))}</span></div>`).join("")}</div></section>` : ""}
    <section><h2>Getting around</h2><div class="keys">${[
      ["settings.open", "Settings"], ["file.goto", "Go to file"], ["palette", "All commands and their keys"], ["focus.next", "Move between explorer, editor, panel and status bar"],
      ["focus.explorer", "Explorer: arrows, Enter, F2 rename, Delete"], ["task.run", "Run, or Play in Godot projects"], ["task.build", "Build"], ["problems.next", "Next problem"],
      ["editor.definition", "Go to definition"], ["editor.references", "Find all references"], ["nav.redThread", "Red Thread: follow where it's used"], ["editor.info", "Show info at the cursor"], ["editor.actions", "Quick fixes"], ["nav.back", "Go back"],
      ["debug.toggleBreakpoint", "Breakpoint on this line"], ["debug.start", "Start debugging"], ["terminal.toggle", "Terminal"], ["git.view", "Source control (Git)"], ["outline.show", "Outline of this file"], ["editor.split", "Split the editor"], ["window.new", "New window"],
    ].map(([id, d]) => `<kbd>${k(id) || "none"}</kbd><span>${d}</span>`).join("")}</div></section>
  </div>`;
  if (hadFocus) w.querySelector("button")?.focus();
}
$("welcome").addEventListener("click", (ev) => {
  const r = ev.target.closest("[data-recent]");
  if (r) { ev.ctrlKey || ev.shiftKey ? openFolderInNewWindow(r.dataset.recent) : openFolder(r.dataset.recent); return; }
  const b = ev.target.closest("[data-w]");
  if (!b) return;
  ({ open: () => openFolder(), new: newProject, find: () => openPalette("files"), run: () => runAction("run"), settings: openSettings })[b.dataset.w]();
});
$("welcome").addEventListener("keydown", (ev) => {
  const r = ev.target.closest("[data-recent]");
  if (!r) return;
  const all = [...$("welcome").querySelectorAll("[data-recent]")], i = all.indexOf(r), k = keyString(ev);
  if (k === "Enter" || k === "Space") { ev.preventDefault(); openFolder(r.dataset.recent); }
  if (k === "Ctrl+Enter" || k === "Shift+Enter") { ev.preventDefault(); openFolderInNewWindow(r.dataset.recent); }
  if (k === "Down" || k === "Up") { ev.preventDefault(); const n = all[i + (k === "Down" ? 1 : -1)]; if (n) { all.forEach((x) => (x.tabIndex = x === n ? 0 : -1)); n.focus(); } }
});

function renderSettingsPage(keepFocus) {
  const el = $("settings");
  const a = document.activeElement;
  const fid = keepFocus && el.contains(a) ? (a.id ? "#" + CSS.escape(a.id) : a.dataset.rec ? `[data-rec="${CSS.escape(a.dataset.rec)}"]` : a.dataset.act ? `[data-act="${CSS.escape(a.dataset.act)}"]` : a.dataset.copy ? `[data-copy="${CSS.escape(a.dataset.copy)}"]` : null) : null;
  const top = el.scrollTop;
  el.innerHTML = settingsHtml();
  applySettingsFind(el);
  el.scrollTop = top;
  if (fid) el.querySelector(fid)?.focus({ preventScroll: true });
}
function openSettings() {
  const first = S.active !== SETTINGS_TAB;
  activate(SETTINGS_TAB);
  refreshSettingsTools().then(() => { if (S.active === SETTINGS_TAB) renderSettingsPage(true); });
  if (first) requestAnimationFrame(() => $("settings").querySelector("select, input, button")?.focus());
}

function renderMain() {
  const left = panes[0].key;
  const page = left === SETTINGS_TAB;
  $("editor").hidden = !S.bufs.has(left);
  $("welcome").hidden = !!left;
  $("settings").hidden = !page;
  for (const pg of pages) pg.el.hidden = !(left && pg.match(left));
  if (page) renderSettingsPage(true);
  for (const pg of pages) if (left && pg.match(left)) pg.render(left);
  if (!left) renderWelcome();
  renderTabs(); renderCrumbs(); renderTree(); renderPos(); renderStatus(); renderPaneHeads(); renderDiskBars();
}
/** Other kinds of tab page (diffs): { el, match(key), render(key), label(key), dot } */
const pages = [];

// ---------- status bar ----------
function renderPos() {
  const b = S.bufs.get(S.active);
  if (!b || !view) { $("stPos").textContent = ""; $("stLang").textContent = ""; $("stIndent").textContent = ""; renderServer(); return; }
  const sel = view.state.selection.main;
  const line = view.state.doc.lineAt(sel.head);
  const n = Math.abs(sel.to - sel.from);
  $("stPos").textContent = `Ln ${line.number}, Col ${sel.head - line.from + 1}${n ? ` (${n} selected)` : ""}`;
  const ind = indentOf(b);
  $("stIndent").textContent = ind.tabs ? "Tabs" : `Spaces: ${ind.size}`;
  $("stLang").textContent = LANGS[b.lang].name + (b.eol === "\r\n" ? " · CRLF" : " · LF") + (b.bom ? " · BOM" : "") + (ENC_LABEL[b.enc] ? " · " + ENC_LABEL[b.enc] : " · UTF-8");
  $("stLang").title = "Language, line endings and encoding: click to change";
  renderServer();
}
function renderServer() {
  const el = $("stServer");
  const b = S.bufs.get(S.active);
  let srv = serverOf(b);
  // A server that should be running for this file but isn't installed or stopped shows too (in
  // red), so a missing one doesn't just mean silently no completions or errors.
  const missing = srv && !started(srv) && srv.state?.bad && b && !b.virtual;
  if (!srv || (!started(srv) && !missing)) srv = [servers.csharp, servers.rust].find((s) => (started(s) || s.state?.bad) && s.state.text && (S.ctx ? (s.id === "rust" ? S.ctx.rust : S.ctx.dotnet) : false)) || null;
  if (!srv || !srv.state.text) { el.textContent = ""; el.hidden = true; return; }
  el.hidden = false;
  const s = srv.state;
  el.textContent = `${s.text === "not installed" ? serverName(srv) : srv.label}: ${s.text}`;
  el.className = (s.busy ? "spin" : "") + (s.bad ? " e" : "");
  el.title = s.bad ? serverTrouble(srv) + (s.text === "not installed" ? " (click to install)" : " (click to start it again)") : s.detail || srv.label;
  el.dataset.server = srv.id;
  // The first time a file needs a server that isn't installed, say so once.
  if (s.text === "not installed" && !renderServer.told?.has(srv.id)) {
    (renderServer.told ||= new Set()).add(srv.id);
    toast(`${serverName(srv).replace(/^\w/, (c) => c.toUpperCase())} isn't installed, so ${LANGS[b?.lang]?.name || "these"} files get no completions or error checking from it yet. Click "${serverName(srv)}: not installed" in the status bar to install it.`, 9000);
  }
}
$("stTrust").onclick = () => S.root && askTrust(S.root, true);
$("stServer").onclick = () => {
  const srv = servers[$("stServer").dataset.server];
  if (!srv) return;
  if (srv.state.text === "not installed") { openServerSettings(srv.id); return; }
  if (srv.state.detail) toast(srv.state.detail, 8000);
  if (srv.state.bad) startServer(srv.id);
};

// ---------- projects & tasks ----------
// S.proj describes the opened folder itself; S.ctx is the project the open
// file belongs to. They differ when one folder (a course folder, say) holds
// several projects. Run, Build and Test always use S.ctx.
function detectProject() {
  const kids = S.kids.get(S.root) || [];
  const names = kids.filter((k) => !k.dir).map((k) => k.name);
  const pick = (re) => { const n = names.filter((x) => re.test(x)); return n.length ? join(S.root, n[0]) : null; };
  S.proj = { dir: S.root, rust: names.includes("Cargo.toml"), godot: names.includes("project.godot"), sln: pick(/\.slnx?$/i), csproj: pick(/\.csproj$/i) };
  S.proj.dotnet = !!(S.proj.sln || S.proj.csproj);
}
const MARKER = (b) => b === "Cargo.toml" || b === "project.godot" || b === "package.json" || /\.(csproj|slnx?)$/i.test(b);
/** Folders under the root that hold a project, outermost first. */
function projectDirs() {
  const dirs = [...new Set((S.files || []).filter((f) => MARKER(base(f))).map(parent))].sort((a, b) => a.length - b.length);
  return dirs.filter((d, i) => !dirs.slice(0, i).some((o) => isUnder(d, o) && o !== d));
}
const hasAny = (re) => (S.files || []).some((f) => re.test(base(f)));
async function projectFor(path) {
  if (!S.root) return null;
  const at = (p) => invoke("project_at", { path: p, root: S.root }).catch(() => null);
  let p = path && isUnder(path, S.root) ? await at(path) : null;
  if (!p) p = await at(S.root);
  if (!p) { const all = projectDirs(); if (all.length === 1) p = await at(all[0]); }
  if (!p) return null;
  p.dir = norm(p.dir);
  p.sln = p.sln && norm(p.sln);
  p.csproj = p.csproj && norm(p.csproj);
  p.dotnet = !!(p.sln || p.csproj);
  return p;
}
let ctxSeq = 0;
async function updateCtx() {
  const seq = ++ctxSeq;
  const from = S.bufs.has(S.active) && !S.bufs.get(S.active).virtual ? S.active : S.selDir ? S.sel : S.sel ? parent(S.sel) : null;
  const p = await projectFor(from);
  if (seq !== ctxSeq) return S.ctx;
  S.ctx = p;
  renderStatus();
  if (!S.active) renderWelcome();
  return p;
}
function taskKind(P = S.ctx) {
  // A .lust file runs with lust, whatever project it sits in (or none).
  if (S.bufs.get(S.active)?.lang === "lust" && !S.bufs.get(S.active).virtual) return "lust";
  // A .cas file runs with cas, from its project folder.
  if (S.bufs.get(S.active)?.lang === "cas" && !S.bufs.get(S.active).virtual) return "cas";
  // A .lua file runs on its own with the lua interpreter.
  if (S.bufs.get(S.active)?.lang === "lua" && !S.bufs.get(S.active).virtual) return "lua";
  const b = S.bufs.get(S.active), lang = b && !b.virtual ? b.lang : null;
  const html = lang === "html";
  if (!P) return html ? "html" : lang === "javascript" || lang === "typescript" ? "nodefile" : null;
  if (P.godot) return "godot";
  // A web project, or a Tauri-style one with web files open: npm scripts win.
  if (P.node && (!(P.rust || P.dotnet) || WEB_LANGS.has(lang))) return "node";
  if (P.rust && P.dotnet) return S.bufs.get(S.active)?.lang === "csharp" ? "dotnet" : "rust";
  if (P.dotnet) return "dotnet";
  if (P.rust) return "rust";
  return html ? "html" : null;
}
const WEB_LANGS = new Set(["javascript", "jsx", "typescript", "tsx", "html", "css", "scss", "less"]);
// The script Run starts in an npm project: dev, then start, then serve.
const runScript = (P) => ["dev", "start", "serve"].find((n) => P.scripts?.includes(n));
// Each action is a list of steps; a step runs only if the one before succeeded.
// `input: true` marks steps that run the user's program, which get the Input box.
function taskSteps(action, P = S.ctx) {
  const kind = taskKind(P);
  if (!kind) return null;
  if (kind === "lust") {
    // Run from the project's folder (the one with main.lst), so Lust's messages
    // (entities/player.lst:3:5) link back to the right files.
    const file = S.active, prog = settings.lust || "lust", root = lustRoots.get(norm(file)) || parent(file);
    const step = (sub, input, extra = []) => ({ label: ["lust", sub, ...extra].join(" "), program: prog, args: [sub, lustRel(root, file), ...extra], cwd: root, input, lust: true });
    const script = /\.lsc$/i.test(file);
    // A release build takes longer and makes the fastest program, for sharing (.lst only).
    return { run: [step("run", true)], check: [step("check")], build: [step("build")], release: script ? null : [step("build", false, ["--release"])], lua: [step("lua")], rust: script ? null : [step("rust")] }[action] || null;
  }
  if (kind === "cas") {
    // Run starts the project's main.cas when it has one (that's where a Cas game begins), else the
    // open file, from the project folder so the files it imports and its saves are found.
    const p = casProjects.get(norm(S.active)) || { root: parent(S.active), main: null };
    const target = p.main || S.active;
    return action === "run" ? [{ label: "cas run", program: casProgram(), args: ["run", casRel(p.root, target)], cwd: p.root, cas: true }] : null;
  }
  const nodeFile = () => {
    const b = S.bufs.get(S.active);
    return b && !b.virtual && (b.lang === "javascript" || b.lang === "typescript") ? { label: "node " + base(S.active), program: "node", args: [base(S.active), ...splitArgs(runOpts(parent(S.active)).args)], cwd: parent(S.active), input: true } : null;
  };
  if (kind === "lua") return action === "run" ? [{ label: "lua " + base(S.active), program: settings.lua || "lua", args: [base(S.active), ...splitArgs(runOpts(parent(S.active)).args)], cwd: parent(S.active), input: true }] : null;
  if (kind === "nodefile") return action === "run" ? [nodeFile()] : null;
  if (kind === "node") {
    const pm = P.pm || "npm", has = (n) => P.scripts?.includes(n);
    const install = { label: pm + " install", program: pm, args: ["install"], cwd: P.dir };
    // npm passes what comes after -- to the script; pnpm, yarn and bun pass it as it is.
    const host = (n) => (P.hostArgs && n === runScript(P) ? (pm === "npm" ? ["--", ...P.hostArgs] : P.hostArgs) : []);
    const script = (n, input) => [...(P.needs_install ? [install] : []), { label: [pm, "run", n, ...host(n)].join(" "), program: pm, args: ["run", n, ...host(n)], cwd: P.dir, input }];
    if (action === "install") return [install];
    if (action.startsWith("script:")) return script(action.slice(7), true);
    const lint = ["lint", "typecheck", "check"].find(has);
    const run = runScript(P);
    return {
      run: run ? script(run, true) : nodeFile() ? [nodeFile()] : null,
      build: has("build") ? script("build") : null,
      test: has("test") ? script("test", true) : null,
      check: lint ? script(lint) : null,
    }[action] || null;
  }
  const cwd = P.dir;
  // .NET: the startup project, Debug or Release, the framework and the launch profile chosen in
  // the Solution view (dotnet.js).
  const D = dotnetHooks.opts?.(P) || {};
  const dotTarget = P.sln || P.csproj;
  const dotOpts = [...(D.config && D.config !== "Debug" ? ["-c", D.config] : []), ...(D.framework ? ["-f", D.framework] : [])];
  const dotBuild = { label: "dotnet build", program: "dotnet", args: ["build", ...(dotTarget ? [dotTarget] : []), "-nologo", "-clp:NoSummary", ...dotOpts], cwd };
  const runProj = D.startup || P.csproj;
  const progArgs = splitArgs(runOpts(P.dir).args); // after --: the program's, not dotnet's or cargo's
  const dotRun = D.watch
    ? { label: "dotnet watch", program: "dotnet", args: ["watch", ...(runProj ? ["--project", runProj] : []), "run", ...dotOpts, ...(D.profile ? ["--launch-profile", D.profile] : [])], cwd, input: true }
    : { label: "dotnet run", program: "dotnet", args: ["run", ...(runProj ? ["--project", runProj] : []), ...dotOpts, ...(D.profile ? ["--launch-profile", D.profile] : []), ...(progArgs.length ? ["--", ...progArgs] : [])], cwd, input: true };
  const cargo = (sub, input) => ({ label: "cargo " + sub, program: "cargo", args: [sub], cwd, input });
  const godotPlay = (scene) => ({ label: scene ? "Play " + base(scene) : "Play", program: settings.godot, args: ["--path", cwd, ...(scene ? [scene] : [])], cwd, godot: true });
  const scene = S.active && /\.tscn$/i.test(S.active) && isUnder(S.active, cwd) ? "res://" + norm(S.active).slice(cwd.length + 1) : null;
  const T = {
    rust: { run: [{ ...cargo("run", true), args: ["run", ...(progArgs.length ? ["--", ...progArgs] : [])] }], build: [cargo("build")], check: [cargo("check")], test: [cargo("test", true)], lint: [cargo("clippy")] },
    dotnet: {
      run: runProj || !P.sln ? [dotRun] : null,
      build: [dotBuild], check: [dotBuild],
      test: [{ label: "dotnet test", program: "dotnet", args: ["test", ...(dotTarget ? [dotTarget] : []), "-nologo", ...dotOpts], cwd, input: true }],
    },
    godot: {
      run: [...(P.dotnet ? [dotBuild] : []), godotPlay()],
      scene: scene ? [...(P.dotnet ? [dotBuild] : []), godotPlay(scene)] : null,
      build: P.dotnet ? [dotBuild] : null, check: P.dotnet ? [dotBuild] : null,
    },
  };
  return T[kind][action] || null;
}
function taskLabel(action) {
  return { run: taskKind() === "godot" ? "Play" : taskKind() === "html" ? "Open in browser" : "Run", build: "Build", check: taskKind() === "node" ? "Lint" : "Check", test: "Test", lint: "Clippy", scene: "Play scene", debug: "Debug", scripts: "Scripts…", lua: "Show the Lua", rust: "Show the Rust", release: "Build for release" }[action];
}
async function runAction(action) {
  if (!S.root) { toast("Open a folder first."); return; }
  const P = await updateCtx();
  // Share on my Wi-Fi: a dev server is asked to listen on the network too (Vite's --host).
  if (P && taskKind(P) === "node") P.hostArgs = action === "run" && settings.liveLan ? await devHostArgs(P) : null;
  // Cas: Check fills Problems (no output to read), Test runs through the Tests panel, and Run
  // first finds the project folder and makes sure cas is there.
  if (taskKind(P) === "cas") {
    if (action === "check") return casCheckNow();
    if (action === "test" && keymap.cmds.has("tests.all")) return keymap.cmds.get("tests.all").run();
    if (action === "run") {
      const { host } = await casProjectOf(S.active);
      if (host) { toast(hostRuns(host), 7000); return; }
      if (!(await haveCas())) return;
      casRunReloads = await casCanReload();
    }
  }
  // Test (status bar, Ctrl+Alt+T) in Rust and C# runs through the Tests panel, so the panel and
  // the ✓/✗ beside each test show this run's results (cargo test on its own updated neither).
  if (action === "test" && ["rust", "dotnet"].includes(taskKind(P)) && keymap.cmds.has("tests.all")) { keymap.cmds.get("tests.all").run(); return; }
  // Lust 2 only reads .lst and .lsc; a Lust 1 file can become a .lst in one go.
  if (taskKind(P) === "lust" && /\.lust$/i.test(S.active || "")) {
    const to = S.active.replace(/\.lust$/i, ".lst");
    const c = await choose(`Lust 2 programs end in .lst. Rename ${base(S.active)} to ${base(to)}? (Lust 1 code may need changes too.)`, ["Rename", "Cancel"]);
    if (c !== "Rename") return;
    await saveAll();
    await renamePath(S.active, base(to)); // also moves the open tab over to the new name
    return;
  }
  if (action === "scripts") { pickScript(P); return; }
  if (action === "run" && (taskKind(P) === "html" || (taskKind(P) === "node" && !runScript(P) && S.bufs.get(S.active)?.lang === "html"))) {
    // Through Live Server (started if needed): Ledger doesn't hand file:// links to other programs.
    if (!isUnder(S.active, S.root)) { toast("Open this page's folder to view it in the browser."); return; }
    if (live.port && live.root === S.root) openInBrowser(liveUrl()).catch((e) => toast("Couldn't open the browser: " + e, 5000));
    else startLive();
    return;
  }
  let steps = taskSteps(action, P);
  // Cas 0.16 and newer: Run starts the game so its code can be changed while it runs (saving a
  // .cas file sends the new code). It looks just as plain cas run did; CasRun reads its messages.
  if (steps && action === "run" && taskKind(P) === "cas" && casRunReloads) steps = steps.map((s) => ({ ...s, args: [s.args[0], "--reload", ...s.args.slice(1)], casReload: true }));
  if (!steps) {
    if (!P) toast(projectDirs().length > 1 ? "Open a file from the project you want. This folder holds several projects." : "No Cargo.toml, .csproj, .sln, project.godot or package.json here.", 5000);
    else if (taskKind(P) === "dotnet" && action === "run" && P.sln) { toast("This solution has several projects: pick the one Run starts.", 4000); dotnetHooks.pickStartup?.().then((ok) => ok && runAction("run")); }
    else if (taskKind(P) === "node") toast(action === "run" ? "package.json has no dev, start or serve script. Pick one from Scripts." : `package.json has no script for ${taskLabel(action)}.`, 5000);
    else if (action === "scene") toast("Open a .tscn scene file to play it.");
    else if ((action === "rust" || action === "release") && /\.lsc$/i.test(S.active || "")) toast(action === "rust" ? "LustScript turns into Lua, not Rust: use Show the Lua." : "LustScript turns into Lua, which has no release build: Build writes the Lua.");
    else if ((action === "lua" || action === "rust" || action === "release") && taskKind(P) !== "lust") toast(action === "release" ? "Open a Lust program (.lst) first." : "Open a Lust file (.lst or .lsc) first.");
    else toast(`${taskLabel(action)} isn't available for this project.`);
    return;
  }
  // Lust's Lua or Rust: a read-only tab with its colours (beside the file), not 100 KB of output.
  if ((action === "lua" || action === "rust") && steps.length === 1 && steps[0].lust) {
    const st = steps[0], src = S.active;
    const r = await invoke("run_capture", { cwd: st.cwd, program: st.program, args: st.args, timeoutMs: 60000 }).catch((e) => ({ code: -1, out: "", err: String(e) }));
    if (r.code !== 0) {
      // Mistakes in the file: they go to the output as usual, where they link to the lines.
      showPanel("output");
      appendOut(`<span class="cmd">$ ${esc(st.label)} ${esc(st.args.slice(1).join(" "))}</span>`);
      for (const l of (r.err || r.out || "couldn't turn it into " + action).split("\n")) if (l.trim()) appendOut(ansiToHtml(l));
      toast(`${base(src)} has mistakes to fix before it turns into ${action === "lua" ? "Lua" : "Rust"}.`, 5000);
      return;
    }
    const ext = action === "lua" ? ".lua" : ".rs";
    await openVirtual(`@lust-${action}:${norm(src)}`, r.out, { lang: action === "lua" ? "lua" : "rust", label: base(src).replace(/\.[^.]+$/, "") + ext + " (from Lust)" });
    return;
  }
  if (steps.some((s) => s.godot && !s.program)) {
    toast("Set the Godot program in Settings first.", 4000);
    openSettings();
    requestAnimationFrame(() => { const f = $("sGodotPath"); f?.focus(); f?.scrollIntoView({ block: "center" }); });
    return;
  }
  // "Show the Lua/Rust" only translates a Lust file; everything else runs the project's code.
  if (action !== "lua" && action !== "rust" && !(await ensureTrusted(taskLabel(action)))) return;
  if (!(await haveTools(steps, () => runAction(action)))) return;
  startSteps(steps);
}
// Before running: if a step needs a language that isn't installed, offer to install it and run again after.
async function haveTools(steps, retry) {
  for (const prog of new Set(steps.map((s) => s.program))) {
    const key = INSTALL_FOR[prog];
    if (!key || (await invoke("tool_info", { name: prog }).catch(() => null))) continue;
    const name = INSTALLS[key].name;
    const c = await choose(`${name} isn't installed, and this needs it.`, [`Install ${name}`, "Cancel"]);
    if (c === `Install ${name}`) installTool(key, (ok) => (ok ? retry() : toast(`${name} installed. If Run still can't find it, restart Ledger.`, 6000)));
    return false;
  }
  return true;
}
async function pickScript(P) {
  if (!P?.node) { toast("No package.json here."); return; }
  const pm = P.pm || "npm";
  const names = [...(P.scripts || []), pm + " install"];
  const i = await choose(`Run a script from package.json (${pm})`, names, true);
  if (i == null || i < 0) return;
  startSteps(taskSteps(i === names.length - 1 ? "install" : "script:" + names[i], P));
}
async function startSteps(steps, onDone, onFail) {
  // Steps with their own folder (creating a project, installing a language) also run with no folder open.
  if (!S.root && !steps.every((s) => s.cwd || !s.godot && settingsFile)) { toast("Open a folder first."); return; }
  // F5 twice in a row: the second press waits for the first to get going instead of racing it.
  if (startSteps.busy) return;
  startSteps.busy = true;
  try {
    // Something else still running (a long build, say): starting this would stop it, so ask
    // first. Running the same thing again (F5 twice) just restarts it, as before.
    if (S.running && S.runLabel && S.runLabel !== steps[0].label) {
      const secs = Math.round((performance.now() - (S.runStart || 0)) / 1000);
      const go = `Stop it and start ${steps[0].label}`;
      const c = await choose(`${S.runLabel} is still running (${secs < 60 ? secs + " s" : Math.round(secs / 60) + " min"}). Only one thing runs at a time.`, ["Keep it running", go]); // Enter keeps the long build going
      if (c !== go) return;
    }
    if (S.running) appendOut(`<span class="a-90">■ Stopped ${esc(S.runLabel || "the last run")}${S.runLabel === steps[0].label ? " to run it again" : ` to start ${esc(steps[0].label)}`}.</span>`);
    await saveAll();
  } finally { startSteps.busy = false; }
  showPanel("output");
  S.stepWarn = null; S.runWarned = null;
  outFollow().reset(); // a new run always starts at the bottom
  S.queue = steps.slice(1);
  S.onDone = onDone || null;
  S.onFail = onFail || null;
  startStep(steps[0]);
}
// What the output so far says about the lines to come (ESLint names a file, then its problems).
const outCtx = { file: null };
async function startStep(step) {
  outCtx.file = null;
  const cwd = step.install ? "" : step.cwd || S.ctx?.dir || S.root || parent(settingsFile); // installs run in your home folder
  S.running = true;
  S.runStart = performance.now();
  S.runLabel = step.label;
  S.runDir = cwd;
  S.runInput = !!step.input;
  const show = (a) => { const t = a === cwd ? "." : isAbs(a) && isUnder(norm(a), cwd) ? norm(a).slice(cwd.length + 1) : a; return /\s/.test(t) || t === "" ? `"${t}"` : t; }; // as you'd type it
  const shown = `${step.godot ? base(norm(step.program)) : step.program} ${step.args.map(show).join(" ")}`;
  appendOut(`<span class="cmd">$ ${esc(shown)}${cwd && cwd !== S.root ? `   <span class="where">in ${esc(S.root && isUnder(cwd, S.root) ? rel(cwd) : cwd)}</span>` : ""}</span>`);
  renderStatus();
  const run = ++S.runSeq;
  S.run = run; // set before starting, so events from an older run are ignored
  S.casRun?.exited(); // the game started before this is stopped as this starts
  S.casRun = step.casReload ? await casRunFor(step, run, cwd) : null;
  // lust run sends the States panel its things' states, once the panel has been opened (states.js).
  const isLustRun = !!step.lust && step.args[0] === "run";
  const states = isLustRun && !!statesPanel?.wants();
  if (isLustRun) statesPanel?.started(run, states);
  try { await invoke("run_task", { run, root: cwd, program: step.program, args: step.args, install: !!step.install, env: step.env ? Object.entries(step.env).map(([k, v]) => [k, String(v)]) : null, states, messages: !!step.casReload }); }
  catch (e) {
    S.running = false; S.runInput = false;
    if (S.casRun?.run === run) { S.casRun.exited(); S.casRun = null; }
    // A restricted folder: ask, and go on from this step if the answer is yes.
    if (isUntrustedError(e)) {
      renderStatus();
      if (await ensureTrusted(step.label || "This")) { S.running = true; startStep(step); return; }
      appendOut(`<span class="done bad">Not run: ${esc(base(S.root || ""))} is in restricted mode.</span>`);
      S.queue = []; const f = S.onFail; S.onFail = S.onDone = null; f?.();
      return;
    }
    S.queue = [];
    appendOut(`<span class="done bad">${esc(String(e))}</span>`);
    if (step.lust) appendOut(`<span class="done bad">Ledger couldn't start lust. Set where lust.exe is in Settings › Lust.</span>`);
    if (step.cas) appendOut(`<span class="done bad">${esc(CAS_MISSING)}</span>`);
    renderStatus(); const f = S.onFail; S.onFail = S.onDone = null; f?.();
  }
}
// A line can arrive in pieces: a program asking a question prints it without a line ending,
// so it's shown at once (partial) and the rest of the line replaces it when it comes.
const partialOut = {};
// When you answer a question, the question stays as it was (with your answer next to it), and the
// start of the line it began is left off what comes next: answered[stream] is that start.
const answered = {};
let pieceRun = null;
// Output arrives in batches (see pump in lib.rs); the panel scrolls once per batch, not per line.
let outQuiet = false;
listen("task-lines", (e) => {
  if (e.payload.run !== S.run) return;
  outQuiet = true;
  try { for (const l of e.payload.lines) onLine({ ...l, run: e.payload.run }); } finally { outQuiet = false; }
  outFollow().changed();
});
function onLine(line) {
  // A Cas game started to be changed while it runs: its lines are Cas's messages, which CasRun
  // turns into what plain cas run prints (and gives back through showLine).
  if (S.casRun && S.casRun.run === line.run) { if (!line.partial) S.casRun.receive(line.text); return; }
  showLine(line);
}
function showLine(line) {
  const { run, stream, partial } = line;
  let text = line.text;
  if (run !== S.run) return;
  if (run !== pieceRun) { pieceRun = run; for (const k in partialOut) delete partialOut[k]; for (const k in answered) delete answered[k]; }
  if (answered[stream] != null) {
    if (text.startsWith(answered[stream])) text = text.slice(answered[stream].length);
    if (!partial) delete answered[stream];
    if (!text) return;
  }
  const open = partialOut[stream];
  if (open?.isConnected) {
    open.innerHTML = ansiToHtml(text, outCtx);
    open.dataset.text = text;
    if (!partial) delete partialOut[stream];
    if (!outQuiet) outFollow().changed();
    return;
  }
  S.lastOut = performance.now();
  if (S.quietLine?.isConnected) { S.quietLine.remove(); S.quietLine = null; }
  const d = appendOut(ansiToHtml(text, outCtx));
  if (partial) { partialOut[stream] = d; d.dataset.text = text; } else delete partialOut[stream];
  if (!partial) for (const f of outputHooks) { try { f(text, S.runLabel, S.runDir); } catch (e) { console.error(e); } }
}
// Other modules watching program output (build errors, "Now listening on: http://…").
const outputHooks = [], taskDoneHooks = [];
// A dev server sharing on the Wi-Fi (see devHostArgs): its link for the phone, while it runs.
outputHooks.push((text) => {
  if (!settings.liveLan || !S.running || devLan) return;
  const m = text.replace(/\x1b\[[0-9;]*m/g, "").match(DEV_LAN);
  if (m) { devLan = m[0]; renderStatus(); }
});
taskDoneHooks.push(() => { if (devLan) { devLan = null; renderStatus(); } });
// cargo check / build / clippy / test / run: their errors and warnings go to Problems and the
// editor, so Rust shows them even without rust-analyzer (its own, fresher list wins per file).
let cargoRun = null, cargoDir = null;
outputHooks.push((text, label, dir) => {
  if (!/^cargo (check|build|clippy|test|run)\b/.test(label || "")) return;
  if (!cargoRun) { cargoRun = cargoDiags(); cargoDir = dir; }
  cargoRun.line(text);
});
taskDoneHooks.push((label) => {
  if (!/^cargo (check|build|clippy|test|run)\b/.test(label || "") || !cargoRun) { cargoRun = null; return; }
  const map = new Map();
  for (const [rel, list] of cargoRun.take()) map.set(isAbs(rel) ? norm(rel) : norm(join(cargoDir || S.ctx?.dir || S.root, rel)), list);
  cargoRun = null;
  setBuildProblems(map);
});
// Commands that exit with 0 but didn't quite work: what to say instead of a green "Finished".
const SOFT_FAILS = [
  [/^dotnet new/, /Restore failed|Post action failed|Failed to restore|Unable to load the service index/i, "the package restore failed (offline, or NuGet unreachable?). Build or C#: restore packages tries again."],
  [/^dotnet (add|restore)/, /error NU\d{4}|Unable to load the service index/i, "NuGet couldn't be reached or the package wasn't found."],
];
outputHooks.push((text, label) => {
  if (S.stepWarn) return;
  for (const [l, re, say] of SOFT_FAILS) if (l.test(label || "") && re.test(text)) { S.stepWarn = say; return; }
});
listen("task-done", (e) => {
  if (e.payload.run !== S.run) return;
  const code = e.payload.run === S.stopped ? null : e.payload.code, secs = ((performance.now() - S.runStart) / 1000).toFixed(1);
  const stepWarn = code === 0 ? S.stepWarn : null;
  S.stepWarn = null;
  if (S.casRun?.run === e.payload.run) { S.casRun.exited(); S.casRun = null; } // its last unfinished line, then the exit code
  if (stepWarn) S.runWarned = { label: S.runLabel, say: stepWarn };
  appendOut(`<span class="done ${stepWarn ? "warn" : code === 0 ? "ok" : "bad"}">${stepWarn ? "Finished, but " + esc(stepWarn) : code === 0 ? "Finished" : code == null ? "Stopped" : "Exited with code " + code} · ${secs}s</span>\n`);
  if (code === 0 && S.queue.length) { startStep(S.queue.shift()); return; }
  // The run is over: a step that finished but didn't quite work is what the status bar shows.
  const warn = code === 0 && S.runWarned ? S.runWarned.say : null;
  if (warn) toast(`${S.runWarned.label} finished, but ${warn}`, 8000);
  S.runWarned = null;
  const hadInputFocus = $("stdinForm").contains(document.activeElement);
  S.running = false;
  S.runInput = false;
  S.queue = [];
  S.lastRun = { code, secs, label: S.runLabel, warn };
  renderStatus();
  if (hadInputFocus) $("out").focus();
  if (/^cargo fmt|^dotnet format/.test(S.runLabel)) reloadClean();
  for (const f of taskDoneHooks) { try { f(S.runLabel, code); } catch (e) { console.error(e); } }
  const cb = S.onDone, fail = S.onFail;
  S.onDone = S.onFail = null;
  if (cb && code === 0) cb();
  else fail?.();
});
function stopTask() { S.queue = []; if (S.running) S.stopped = S.run; invoke("task_stop"); }

// The Input box: lines typed here go to the running program (read_line, Console.ReadLine).
$("stdinForm").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const inp = $("stdinIn"), text = inp.value;
  const asking = partialOut.stdout?.isConnected ? partialOut.stdout : null;
  if (asking) {
    // A question is waiting on this line: the answer goes right after it, like in a terminal.
    asking.insertAdjacentHTML("beforeend", `<span class="in">${esc(text)}</span>`);
    outFollow().changed();
    answered.stdout = (answered.stdout ?? "") + asking.dataset.text;
    delete partialOut.stdout;
  } else appendOut(`<span class="in">› ${esc(text)}</span>`); // before sending, so it shows above the reply
  inp.value = "";
  try { await invoke("task_input", { text }); }
  catch (e) { toast(String(e)); }
});
function endInput() {
  if (!S.running) return;
  invoke("task_input_end").catch(() => {});
  appendOut(`<span class="in">› (end of input)</span>`);
  S.runInput = false;
  renderStatus();
  $("out").focus();
}
$("bEndInput").onclick = endInput;
function focusInput() {
  if (!S.running || !S.runInput) { toast(debug?.active ? "A program being debugged can't be typed to. Give it the lines it reads with “Run and Debug: arguments and input…” in the command palette, then debug again." : "Nothing is running that reads input.", 7000); return; }
  showPanel("output");
  $("stdinIn").focus();
}

function renderStatus() {
  const tp = $("stTrust");
  if (tp) tp.hidden = !S.root || trusted() || !hasProjectCode();
  const kind = taskKind();
  const k = (id) => (keymap.label(id) ? ` (${keymap.label(id)})` : "");
  const acts = !kind ? [] : kind === "lust" ? ["run", "check", "build"] : kind === "cas" ? ["run", "debug", "check", "test"] : kind === "html" || kind === "nodefile" || kind === "lua" ? ["run"] : kind === "node" ? ["run", "build", "test", "check", "scripts"].filter((a) => a === "scripts" || a === "run" || taskSteps(a)) : kind === "rust" ? ["run", "debug", "check", "test", "lint"] : kind === "dotnet" ? ["run", "debug", "build", "test"] : ["run", "debug", "scene", "build"].filter((a) => a === "debug" ? S.ctx?.dotnet : taskSteps(a));
  const id = { run: "task.run", build: "task.build", check: "task.check", test: "task.test", lint: "task.lint", scene: "task.scene", debug: "debug.start" };
  const hadFocus = $("stTasks").contains(document.activeElement) ? document.activeElement.dataset.task : null;
  // In restricted mode these run the project's code, so they ask for trust first: say so.
  const locked = (a) => !!S.root && !trusted() && !(kind === "lust" && (a === "check" || a === "run")) && !(kind === "cas" && a === "check") && kind !== "html";
  $("stTasks").innerHTML = acts.map((a, i) => `<button data-task="${a}" class="${i === 0 ? "go" : ""}${locked(a) ? " locked" : ""}" title="${esc(taskLabel(a) + k(id[a]) + (locked(a) ? " · asks to trust this folder first" : ""))}">${i === 0 ? '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M2 1.2l7 3.8-7 3.8z" fill="currentColor"/></svg>' : ""}${esc(taskLabel(a))}</button>`).join("");
  if (hadFocus) $("stTasks").querySelector(`[data-task="${hadFocus}"]`)?.focus();
  $("stStop").hidden = !S.running;
  const lv = $("stLive");
  if (live.port && live.root !== S.root) stopLive(true); // another folder was opened in this window
  lv.hidden = !live.port && !(S.root && (hasAny(/\.html?$/i) || taskKind() === "html"));
  lv.classList.toggle("on", !!live.port);
  lv.textContent = live.port ? "Port " + live.port + (live.lan ? " · Wi-Fi" : "") : "Go Live";
  lv.title = live.port ? `Live Server at localhost:${live.port}${live.lan ? ", and on your Wi-Fi" : ""}. Click to stop.` : "Serve this folder and reload the browser on save" + (settings.liveLan ? ", on your Wi-Fi too" : "");
  $("stPhone").hidden = !((live.port && live.lan) || devLan);
  $("stStop").title = "Stop" + k("task.stop");
  const showIn = S.running && S.runInput && S.ptab === "output";
  if ($("stdinForm").hidden === showIn) $("stdinForm").hidden = !showIn;
  $("stdinIn").title = "Type a line for the program and press Enter" + k("program.input");
  const multi = S.ctx && S.ctx.dir !== S.root;
  $("stProj").hidden = !multi;
  if (multi) { $("stProj").textContent = base(S.ctx.dir); $("stProj").title = `Run, Build and Test use ${rel(S.ctx.dir)}, the project of the open file`; }
  const el = $("stTask");
  if (S.running) { el.className = "seg spin"; el.textContent = S.runLabel; }
  else {
    el.className = "seg";
    const r = S.lastRun;
    el.innerHTML = r ? `<span class="${r.warn ? "w" : r.code === 0 ? "" : "e"}"${r.warn ? ` title="${esc(r.warn)}"` : ""}>${r.warn ? "⚠" : r.code === 0 ? "✓" : "✕"} ${esc(r.label)} · ${r.secs}s</span>` : "";
  }
  $("stSearch").innerHTML = `Go to file <kbd>${esc(keymap.label("file.goto"))}</kbd>`;
  // On the welcome page, its own Go to file button and an empty problem count would just repeat it.
  $("stSearch").hidden = true; // Ctrl E is on the welcome page and in the command list; the bar has better uses for the room
  // Pages without code (Settings, an image, a table) have no problems to count, unless some file does.
  // …or plain text and Markdown, which no checker looks at.
  const ab = S.bufs.get(S.active), checked = ab && (serverOf(ab) || /^lust|^cas$/.test(ab.lang));
  $("stProblems").hidden = !checked && ![...S.diags.values()].some((l) => l?.length);
  $("stSettings").title = "Settings" + k("settings.open");
  $("stToggle").title = "Toggle explorer" + k("view.explorer");
}
$("stIndent").addEventListener("click", pickIndent);
$("stPos").addEventListener("click", () => { if (S.bufs.has(S.active)) openPalette("files", ":"); });
$("stLang").addEventListener("click", (ev) => {
  if (!S.bufs.has(S.active)) return;
  const r = ev.currentTarget.getBoundingClientRect();
  showMenu(r.left, r.top - 100, [
    { label: "Change line endings (CRLF or LF)…", run: () => keymap.cmds.get("file.eol")?.run() },
    { label: "Convert to UTF-8…", run: () => keymap.cmds.get("file.toUtf8")?.run() },
    { label: "Indentation…", run: pickIndent },
  ]);
});
$("stTasks").addEventListener("click", (ev) => { const b = ev.target.closest("[data-task]"); if (b) (b.dataset.task === "debug" ? debug?.start() : runAction(b.dataset.task)); });
$("stStop").onclick = stopTask;
// A long run: how long it's been going, on the Stop button; and after 20 s with no output (lust
// build, a big cargo build), one quiet line in the output saying it's still at it.
setInterval(() => {
  const btn = $("stStop");
  if (!S.running) { delete S.quietLine; return; }
  const secs = Math.round((performance.now() - (S.runStart || 0)) / 1000);
  const t = secs < 60 ? `${secs} s` : `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
  const label = btn.lastChild;
  if (label?.nodeType === 3) label.data = secs >= 5 ? `Stop · ${t}` : "Stop";
  const quiet = (performance.now() - Math.max(S.lastOut || 0, S.runStart || 0)) / 1000;
  if (quiet >= 20) {
    if (!S.quietLine?.isConnected) S.quietLine = appendOut(`<span class="a-90"></span>`);
    S.quietLine.firstChild.textContent = `… ${S.runLabel} is still running (${t}), with nothing new to show yet.`;
  }
}, 1000);
$("stLive").onclick = () => (live.port ? stopLive() : startLive());
$("stPhone").onclick = () => showPhone();
$("stToggle").onclick = () => toggleExplorer();
$("stSearch").onclick = () => openPalette("files");
$("stProblems").onclick = () => showPanel("problems", true);
$("stSettings").onclick = () => openSettings();
// Arrow keys move along the status bar like a toolbar.
$("statusbar").addEventListener("keydown", (ev) => {
  const k = keyString(ev);
  if (k === "Esc") { ev.preventDefault(); focusZone("editor"); return; }
  if (!["Left", "Right", "Home", "End"].includes(k)) return;
  const items = [...$("statusbar").querySelectorAll("button")].filter((b) => !b.hidden && b.offsetParent);
  const i = items.indexOf(document.activeElement);
  const n = k === "Home" ? items[0] : k === "End" ? items[items.length - 1] : items[i + (k === "Right" ? 1 : -1)];
  if (n) { ev.preventDefault(); n.focus(); }
});

// Zen mode: just the editor, full screen. The same key brings everything back.
let zen = null;
async function toggleZen() {
  const w = getCurrentWindow();
  if (!zen) {
    zen = { panel: S.panel, full: await w.isFullscreen().catch(() => false) };
    if (S.panel) { S.panel = false; renderPanel(); }
    $("app").classList.add("zen");
    if (!zen.full) w.setFullscreen(true).catch(() => {});
    toast(`Zen mode. Esc or ${keymap.label("view.zen") || "Toggle zen mode"} brings everything back.`);
  } else {
    $("app").classList.remove("zen");
    if (!zen.full) w.setFullscreen(false).catch(() => {});
    if (zen.panel && !S.panel) { S.panel = true; renderPanel(); }
    zen = null;
  }
  for (const p of panes) p.view?.requestMeasure();
  focusZone("editor");
}
function toggleExplorer(force) {
  prefs.collapsed = force != null ? !force : !prefs.collapsed;
  $("app").classList.toggle("collapsed", prefs.collapsed);
  savePrefs();
}

// ---------- appearance from settings ----------
function applyTheme() {
  if (settings.theme === "light" || settings.theme === "dark") document.documentElement.dataset.theme = settings.theme;
  else delete document.documentElement.dataset.theme;
  document.documentElement.dataset.code = settings.codeColours === "colourful" ? "colourful" : "quiet";
  document.documentElement.dataset.casColours = casColourSet(settings.casColours);
  document.documentElement.toggleAttribute("data-smooth-caret", !!settings.smoothCaret);
  document.documentElement.dataset.cursor = ["block", "underline"].includes(settings.cursorStyle) ? settings.cursorStyle : "line";
}
smoothScrolling(() => settings.smoothScroll && !matchMedia("(prefers-reduced-motion: reduce)").matches);
function applyFonts() {
  const r = document.documentElement.style;
  r.setProperty("--code-size", settings.fontSize + "px");
  r.setProperty("--code-font", settings.fontFamily ? `"${String(settings.fontFamily).replace(/"/g, "")}", var(--mono)` : "var(--mono)");
  if (settings.uiFont) r.setProperty("--sans", `"${String(settings.uiFont).replace(/"/g, "")}", "IBM Plex Sans", system-ui, "Segoe UI", sans-serif`);
  else r.removeProperty("--sans");
  r.setProperty("--ui-size", settings.uiSize + "px");
  view?.requestMeasure();
}
function reconfigureAll() {
  for (const [p, b] of S.bufs) dispatchBuf(p, { effects: cfg.reconfigure(cfgExt(b)) });
}
function applySetting(key) {
  // Sharing on the Wi-Fi turned on or off while Go Live runs: start it again the new way.
  if (key === "liveLan") { renderStatus(); if (live.port && live.lan !== !!settings.liveLan) stopLive(true).then(() => startLive({ open: false })); }
  if (key === "fileIcons") { renderTree(); renderTabs(); renderPaneHeads(); }
  if ((key === "luaVersion" || key === "luaServer") && started(servers.lua)) startServer("lua");
  if (key === "detectIndent") reconfigureAll();
  if (key === "theme" || key === "codeColours" || key === "casColours" || key === "smoothCaret" || key === "cursorStyle") applyTheme();
  if (["fontSize", "fontFamily", "uiFont", "uiSize"].includes(key)) applyFonts();
  if (key === "tabSize" || key === "wordWrap" || key === "markdownWrap") reconfigureAll();
  if (key === "inlayHints") for (const p of S.bufs.keys()) refreshHints(p);
  if (key === "keys") { keymap.setOverrides(settings.keys); renderStatus(); }
  if ((key === "rustAnalyzer" || key === "rustCheck") && started(servers.rust)) startServer("rust");
  if ((key === "csharpServer" || key === "csharpArgs" || key === "csharpKind") && started(servers.csharp)) startServer("csharp");
  if (key === "godot") renderStatus();
  if (["bracketColors", "indentGuides", "stickyScroll", "colourSwatches", "emmet", "overviewRuler", "gitBlame", "codeLens", "gitGutter", "dependencyHints"].includes(key)) reconfigureExtras();
  if (key === "statusBar") applyStatusBar();
  if (["theme", "fontSize", "fontFamily"].includes(key)) requestAnimationFrame(() => term?.restyle());
  each(settingHooks, key);
}
const settingHooks = [];
settingHooks.push((key) => { if (key === "cas") { casHostAsked = { prog: null, knows: null }; casHostSaid = null; } });
function applyStatusBar() {
  $("app").classList.toggle("status-top", settings.statusBar === "top");
}
function zoom(d) {
  setSetting("fontSize", d === 0 ? DEFAULTS.fontSize : Math.max(9, Math.min(32, settings.fontSize + d)));
  if (S.active === SETTINGS_TAB) renderSettingsPage(true);
  toast(`Editor text size ${settings.fontSize}`);
}
function toggleTheme() {
  const dark = settings.theme === "system" ? matchMedia("(prefers-color-scheme: dark)").matches : settings.theme === "dark";
  setSetting("theme", dark ? "light" : "dark");
  if (S.active === SETTINGS_TAB) renderSettingsPage(true);
}

// ---------- panel: output & problems ----------
function showPanel(tab, toggle) {
  if (toggle && S.panel && S.ptab === tab) { S.panel = false; renderPanel(); focusZone("editor"); return; }
  S.panel = true;
  if (tab) S.ptab = tab;
  renderPanel();
}
function togglePanel() { S.panel = !S.panel; renderPanel(); if (!S.panel) focusZone("editor"); }
// Each panel tab: its button, what it shows, and where focus goes.
const panelTabs = {
  output: { btn: "ptOutput", els: ["out"], focus: () => $("out").focus() },
  problems: { btn: "ptProblems", els: ["problems"], focus: () => ($("problems").querySelector('.prob[tabindex="0"]') || $("problems")).focus() },
  refs: { btn: "ptRefs", els: ["refs"], focus: () => ($("refs").querySelector('.prob[tabindex="0"]') || $("refs")).focus() },
  terminal: { btn: "ptTerminal", els: ["terms", "termTabs", "bNewTerm", "bKillTerm"] },
  dconsole: { btn: "ptDconsole", els: ["dcon"], focus: () => $("dconIn").focus() },
};
function renderPanel() {
  $("panel").hidden = !S.panel;
  for (const [k, t] of Object.entries(panelTabs)) {
    $(t.btn).setAttribute("aria-pressed", S.ptab === k);
    for (const id of t.els) $(id).hidden = S.ptab !== k;
  }
  $("stdinForm").hidden = !(S.ptab === "output" && S.running && S.runInput);
  $("bClearOut").hidden = !["output", "dconsole"].includes(S.ptab);
  if (S.ptab === "output") outFollow().changed();
  if (S.panel) panelTabs[S.ptab].shown?.();
}
function focusPanel(tab) {
  showPanel(tab || S.ptab);
  requestAnimationFrame(() => panelTabs[S.ptab].focus?.());
}
function openOutLink(a) {
  const f = norm(a.dataset.file);
  let target = isAbs(f) ? f : null;
  if (!target) {
    // Try the run's folder, then the folders above it (Cargo workspaces print paths from the workspace root).
    const tries = [];
    for (let d = S.runDir || S.root; d && isUnder(d, S.root); d = parent(d)) { tries.push(join(d, f)); if (d === S.root) break; }
    target = tries.find((t) => (S.files || []).includes(t)) || tries[0] || join(S.root, f);
  }
  openFile(target, { line: Math.max(0, +a.dataset.line - 1), character: Math.max(0, +a.dataset.col - 1) });
}
$("panel").addEventListener("click", (ev) => {
  const pt = ev.target.closest("[data-ptab]");
  if (pt) { S.ptab = pt.dataset.ptab; renderPanel(); panelTabs[S.ptab].focus?.(); return; }
  const a = ev.target.closest("a[data-file]");
  if (a) { openOutLink(a); return; }
  const p = ev.target.closest("[data-pp]");
  if (p) openFile(p.dataset.pp, { line: +p.dataset.l, character: +p.dataset.c });
});
$("panel").addEventListener("keydown", (ev) => {
  if (ev.target.closest(".terms")) return; // the shell gets every key, Esc included
  const k = keyString(ev);
  if (k === "Esc") { ev.preventDefault(); focusZone("editor"); return; }
  const a = ev.target.closest("a[data-file]");
  if (a && k === "Enter") { ev.preventDefault(); openOutLink(a); return; }
  const p = ev.target.closest(".prob");
  if (p) {
    const all = [...p.closest(".problems").querySelectorAll(".prob")], i = all.indexOf(p);
    const go = (el) => { if (!el) return; all.forEach((x) => (x.tabIndex = x === el ? 0 : -1)); el.focus(); el.scrollIntoView({ block: "nearest" }); };
    if (k === "Down") go(all[i + 1]);
    else if (k === "Up") go(all[i - 1]);
    else if (k === "Home") go(all[0]);
    else if (k === "End") go(all[all.length - 1]);
    else if (k === "Enter") openFile(p.dataset.pp, { line: +p.dataset.l, character: +p.dataset.c });
    else if (k === "Space") openFile(p.dataset.pp, { line: +p.dataset.l, character: +p.dataset.c }, { keepFocus: true });
    else return;
    ev.preventDefault();
  }
});
$("bClearOut").onclick = () => {
  if (S.ptab === "dconsole") { $("dconOut").innerHTML = ""; return; }
  $("out").innerHTML = "";
  outFollow().reset();
};
$("bClosePanel").onclick = () => { S.panel = false; renderPanel(); };

const OUT_MAX = 5000;
// The Output panel follows its last line until you scroll up (see follow.js).
let outFollowing = null;
function outFollow() { return (outFollowing ||= followBottom($("out"))); }
function appendOut(html) {
  const out = $("out");
  const d = document.createElement("div");
  d.innerHTML = html;
  out.append(d);
  while (out.childElementCount > OUT_MAX) out.firstElementChild.remove();
  if (!outQuiet) outFollow().changed();
  return d;
}

function renderProblems() {
  const box = $("problems");
  const focused = box.contains(document.activeElement) ? document.activeElement : null;
  const fkey = focused?.dataset?.pp ? `${focused.dataset.pp}|${focused.dataset.l}|${focused.dataset.c}` : null;
  const files = [...S.diags.entries()].map(([p, l]) => [p, l.filter((d) => (d.severity || 1) <= 3)]).filter(([, l]) => l.length)
    .sort((a, b) => counts(b[1]).e - counts(a[1]).e || rel(a[0]).localeCompare(rel(b[0])));
  let E = 0, W = 0, first = true;
  box.innerHTML = files.map(([p, l]) => {
    const c = counts(l); E += c.e; W += c.w;
    const rows = l.slice().sort((a, b) => (a.severity || 1) - (b.severity || 1) || a.range.start.line - b.range.start.line);
    return `<h3>${esc(rel(p))} <span>${l.length}</span></h3>` + rows.map((d) => {
      const sv = severity(d.severity || 1);
      const h = `<div class="prob" role="button" tabindex="${first ? 0 : -1}" data-pp="${esc(p)}" data-l="${d.range.start.line}" data-c="${d.range.start.character}"><span class="sv ${sv}">${sv[0].toUpperCase()}</span><span class="ms">${esc(d.message)}</span><span class="at">${d.range.start.line + 1}:${d.range.start.character + 1}</span></div>`;
      first = false;
      return h;
    }).join("");
  }).join("") || `<p class="empty" style="padding:8px 6px">${Object.values(servers).some((s) => s.alive) ? "No problems." : "Problems appear here once a language server is running."}</p>`;
  if (focused) {
    const all = [...box.querySelectorAll(".prob")];
    const el = all.find((x) => `${x.dataset.pp}|${x.dataset.l}|${x.dataset.c}` === fkey) || all[0];
    if (el) { all.forEach((x) => (x.tabIndex = x === el ? 0 : -1)); el.focus({ preventScroll: true }); }
    else box.focus();
  }
  $("stProblems").innerHTML = `<span class="${E ? "e" : ""}">${E} error${E === 1 ? "" : "s"}</span><span class="${W ? "w" : ""}">${W} warning${W === 1 ? "" : "s"}</span>`;
}

// ---------- focus areas (F6) ----------
const ZONES = ["explorer", "editor", "editor2", "panel", "status"];
function currentZone() {
  const a = document.activeElement;
  if (!a || a === document.body) return null;
  if (a.closest(".side")) return "explorer";
  if (a.closest("#panel")) return "panel";
  if (a.closest("#statusbar")) return "status";
  if (a.closest("#pane1")) return "editor2";
  if (a.closest(".main")) return "editor";
  return null;
}
function focusZone(z) {
  if (z === "editor2") { if (split) panes[1].view.focus(); return; }
  if (z === "editor" && split && fp === 1 && S.bufs.has(panes[1].key) && currentZone() !== "editor2") { panes[1].view.focus(); return; }
  if (z === "explorer") showSideView(sideView, true);
  else if (z === "editor") {
    if (split && fp === 1) setFocusPane(0);
    const left = panes[0].key;
    if (S.bufs.has(left)) panes[0].view.contentDOM.focus({ preventScroll: true });
    else if (left === SETTINGS_TAB) $("settings").querySelector("select, input, button")?.focus();
    else if (pageOf(left)) pageOf(left).focus?.(left);
    else $("welcome").querySelector("button, [tabindex='0']")?.focus();
  } else if (z === "panel") focusPanel();
  else if (z === "status") ($("stTasks").querySelector("button") || $("stSearch")).focus();
}
function cycleZone(d) {
  const zones = ZONES.filter((z) => (z !== "panel" || S.panel) && (z !== "editor2" || split));
  const cur = currentZone();
  const i = cur ? zones.indexOf(cur) : -1;
  focusZone(zones[(i + d + zones.length) % zones.length]);
}
function focusTree() {
  if (!S.root) { $("tree").querySelector("button")?.focus(); return; }
  if (!S.sel && S.active && isUnder(S.active, S.root)) S.sel = S.active;
  renderTree();
  const n = $("tree").querySelector('.node[tabindex="0"]') || $("tree").querySelector(".node");
  if (n) moveCursor(n); else $("treeFilter").focus();
}

// ---------- side bar views: files, outline, git, debug ----------
let sideView = ["files", "outline", "git", "debug"].includes(prefs.sideView) ? prefs.sideView : "files";
const sideViews = {
  files: { btn: "vbFiles", el: "vFiles", focus: focusTree, render: renderTree },
  outline: { btn: "vbOutline", el: "vOutline" },
  git: { btn: "vbGit", el: "vGit" },
  debug: { btn: "vbDebug", el: "vDebug" },
};
function showSideView(name, focus) {
  if (prefs.collapsed) toggleExplorer(true);
  sideView = name;
  prefs.sideView = name;
  savePrefs();
  for (const [k, v] of Object.entries(sideViews)) {
    $(v.el).hidden = k !== name;
    $(v.btn).setAttribute("aria-selected", k === name);
    $(v.btn).tabIndex = k === name ? 0 : -1;
  }
  sideViews[name].render?.();
  if (focus) sideViews[name].focus?.();
}
$("views").addEventListener("click", (ev) => { const b = ev.target.closest("[data-view]"); if (b) showSideView(b.dataset.view, true); });
$("views").addEventListener("keydown", (ev) => {
  const k = keyString(ev), names = Object.keys(sideViews), i = names.indexOf(sideView);
  if (k === "Left" || k === "Right") { ev.preventDefault(); const n = names[(i + (k === "Right" ? 1 : -1) + names.length) % names.length]; showSideView(n); $(sideViews[n].btn).focus(); }
  else if (k === "Down" || k === "Enter") { ev.preventDefault(); sideViews[sideView].focus?.(); }
  else if (k === "Esc") { ev.preventDefault(); focusZone("editor"); }
});

async function revealActiveInExplorer() {
  if (!S.active || !isUnder(S.active, S.root)) return showSideView("files", true);
  $("treeFilter").value = "";
  await revealInTree(S.active);
  S.sel = S.active; S.selDir = false;
  showSideView("files", true);
}

// ---------- palette, prompts, choices ----------
// Extra palette prefixes from other modules: { prefix, hint, draw(query, redraw) → { list, html }, pick(item) }
const palModes = [];
const pal = { mode: "files", list: [], sel: 0, resolve: null, prevFocus: null, searchT: null, searchQ: null, wantIndex: false };
function openPalette(mode, init = "", head = "") {
  if (!$("palOv").hidden) {
    // A question is waiting for an answer: Ctrl E or the command list don't replace it.
    if (pal.resolve && mode !== "choose" && mode !== "prompt") { $("palIn").hidden ? $("palRes").querySelector(".li")?.focus() : $("palIn").focus(); return; }
    finishPalette(null);
  }
  if (view) closeInfo(view);
  pal.mode = mode; pal.sel = 0; pal.list = []; pal.searchQ = null; pal.prevFocus = document.activeElement;
  $("palOv").hidden = false;
  $("palHead").textContent = head || (mode === "text" ? "Search in files" : "");
  // A question is read out with its options: the dialog is labelled by it.
  const box = $("palOv").firstElementChild;
  if ($("palHead").textContent) { box.setAttribute("aria-labelledby", "palHead"); box.removeAttribute("aria-label"); }
  else { box.removeAttribute("aria-labelledby"); box.setAttribute("aria-label", "Command palette"); }
  const inp = $("palIn");
  inp.hidden = mode === "choose" && !pal.filter;
  inp.value = init;
  inp.placeholder = mode === "choose" ? "Type to narrow the list" : mode === "text" ? "Text to find…" : mode === "files" ? "File name   ·   > commands   ·   : line   ·   @ symbol here   ·   # symbol anywhere" : "";
  if (mode === "files") loadFiles().then(() => { if (pal.mode === "files" && !$("palOv").hidden) drawPalette(); });
  drawPalette();
  if (mode === "choose" && !pal.filter) $("palRes").querySelector(".li")?.focus(); else { inp.focus(); inp.setSelectionRange(init.length, init.length); }
}
function finishPalette(value) {
  $("palOv").hidden = true;
  const r = pal.resolve;
  pal.resolve = null;
  if (r) r(value);
  if (pal.prevFocus?.focus && document.contains(pal.prevFocus)) pal.prevFocus.focus({ preventScroll: true });
}
// Questions take turns: one asked while another is open (a "changed on disk" from auto-save during
// "Save changes?", the trust question after a folder loads) waits for the first to be answered,
// instead of answering it with Cancel.
let dialogTurn = Promise.resolve();
function inTurn(open) {
  const p = dialogTurn.then(() => new Promise(open));
  dialogTurn = p.then(() => {}, () => {});
  return p;
}
/** `opts.select` = [from, to] picks part of `init` (a file's name without its extension). */
function promptText(head, init = "", placeholder = "", opts = {}) {
  return inTurn((resolve) => {
    openPalette("prompt", init, head);
    $("palIn").placeholder = placeholder;
    if (opts.select) $("palIn").setSelectionRange(...opts.select); else $("palIn").select();
    pal.resolve = resolve;
  });
}
/** Resolves to the chosen label (or its index with wantIndex), or null. */
/** Pick one of `options`. Lists of names (branches, bookmarks) pass { filter: true } for a box to
 *  type in (so typing "b2" finds b2 instead of picking the second row); long lists get one anyway. */
function choose(head, options, wantIndex = false, opts = {}) {
  return inTurn((resolve) => {
    pal.options = options;
    pal.wantIndex = wantIndex;
    pal.filter = opts.filter ?? options.length > 8;
    pal.create = opts.create || null; // (text) => label of a row that makes a new one from what's typed
    openPalette("choose", "", head);
    if (opts.sel > 0) { pal.sel = opts.sel; drawPalette(); $("palRes").querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" }); }
    pal.resolve = resolve;
  });
}

function fuzzy(q, s) {
  q = q.replace(/\s+/g, ""); // "greet main" finds greet/src/main.rs
  const sl = s.toLowerCase();
  let qi = 0, score = 0, last = -2;
  for (let i = 0; i < sl.length && qi < q.length; i++) {
    if (sl[i] === q[qi]) { score += (i === last + 1 ? 5 : 1) + (i === 0 || "/_-.".includes(sl[i - 1]) ? 3 : 0); last = i; qi++; }
  }
  if (qi < q.length) return -1;
  const b = base(s).toLowerCase();
  if (b.startsWith(q)) score += 30; else if (b.includes(q)) score += 18;
  return score - s.length * 0.02;
}
function hlText(text, q) {
  if (!q) return esc(text);
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  return i < 0 ? esc(text) : esc(text.slice(0, i)) + "<mark>" + esc(text.slice(i, i + q.length)) + "</mark>" + esc(text.slice(i + q.length));
}
const fdot = (path) => ({ dot: dotOf(path), path }); // a palette row for a file: its icon
const row = (i, dot, title, meta, extra, code) =>
  `<div class="li${dot === "none" ? " nodot" : ""}" role="option" id="pal-opt-${i}" tabindex="-1" data-pi="${i}" aria-selected="${i === pal.sel}" style="--tc:var(--t-${dot.dot || dot})">${dot.path ? mark(dot.path) : dot === "none" ? "" : '<span class="dot"></span>'}<span class="t">${title}</span><span class="m">${meta}</span>${extra ? `<span class="x${code ? " code" : ""}">${extra}</span>` : ""}</div>`;

function drawPalette() {
  const v = $("palIn").value, res = $("palRes");
  let html = "";
  if (pal.mode === "prompt") { res.innerHTML = ""; return; }
  if (pal.mode === "choose") {
    const q = pal.filter ? v.trim().toLowerCase() : "";
    pal.list = pal.options.map((o, i) => ({ choice: o, i, score: q ? fuzzy(q, o) : 0 })).filter((x) => x.score >= 0);
    if (q) pal.list.sort((a, b) => b.score - a.score);
    // A list that can make something new (branches): what you typed, as a new one.
    const typed = v.trim();
    // First when nothing else matches, last when something does (so typing finds what's there).
    if (pal.create && typed && !pal.options.some((o) => o.split("  ")[0].toLowerCase() === typed.toLowerCase())) pal.list[pal.list.length ? "push" : "unshift"]({ choice: pal.create(typed), i: -2, create: typed });
    html = pal.list.map((o, j) => row(j, o.i === 0 ? "rs" : "other", q ? hlText(o.choice, q) : esc(o.choice), !pal.filter && j < 9 ? `<kbd>${j + 1}</kbd>` : "", "")).join("") || '<p class="empty" style="padding:8px 10px">Nothing matches.</p>';
  } else if (pal.mode === "text") {
    const q = v;
    if (q !== pal.searchQ) {
      pal.searchQ = q;
      clearTimeout(pal.searchT);
      pal.searchT = null;
      pal.list = [];
      if (q.trim().length > 1 && S.root) pal.searchT = setTimeout(async () => {
        let hits = [];
        try { hits = await invoke("search_text", { root: S.root, query: q, caseSensitive: false }); } catch {}
        pal.searchT = null;
        if (pal.mode !== "text" || $("palIn").value !== q) return;
        pal.list = hits.map((h) => ({ path: norm(h.path), line: h.line, col: h.col, text: h.text }));
        pal.sel = 0;
        drawPalette();
      }, 160);
    }
    html = pal.list.map((h, i) => row(i, fdot(h.path), esc(rel(h.path)) + `<span style="color:var(--faint)">:${h.line + 1}</span>`, "", hlText(h.text.trim(), q.trim()), true)).join("")
      || (q.trim().length > 1 ? `<p class="empty" style="padding:8px 10px">${pal.searchT ? "Searching…" : "No matches."}</p>` : "");
    if (pal.list.length >= 500) html += '<p class="empty" style="padding:6px 10px">Showing the first 500 matches.</p>';
  } else if (pal.mode === "files" && palModes.some((m) => v.startsWith(m.prefix))) {
    const m = palModes.find((x) => v.startsWith(x.prefix));
    const r = m.draw(v.slice(m.prefix.length), () => { if (pal.mode === "files" && $("palIn").value === v) drawPalette(); }, row);
    pal.list = r.list.map((it) => ({ ...it, mode: m }));
    html = r.html;
  } else if (v.startsWith(">")) {
    const q = v.slice(1).trim().toLowerCase();
    // Words match the title or the command's other names; US and British spellings both work.
    const hay = (c) => `${c.title} ${c.alias || ""}`.toLowerCase().replace(/colou?r/g, "colour color").replace(/\bgrey|\bgray/g, "grey gray");
    const words = q.split(/\s+/).filter(Boolean), recent = prefs.recentCmds || [];
    // Best first: the title starting with what you typed, then titles whose words start with it,
    // then other names; commands for another language than the one you're in go lower, and ones
    // you ran lately go higher.
    const lang = S.bufs.get(S.active)?.lang || "";
    const elsewhere = (t) => (/\b(Rust|Clippy|Cargo|rust-analyzer)\b/i.test(t) && lang !== "rust" && !S.proj.rust) || (/\bLust\b/.test(t) && !/^lust/.test(lang)) || (/\b(C#|\.NET|dotnet|csharp)\b/i.test(t) && lang !== "csharp" && !S.proj.dotnet) || (/\bGodot\b/.test(t) && !S.proj.godot);
    const score = (c) => {
      const t = c.title.toLowerCase(), r = recent.indexOf(c.id);
      let n = r >= 0 ? 30 - r * 3 : 0;
      if (q) {
        const atWord = (x) => new RegExp("(^|[^a-z])" + x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).test(t);
        if (t.startsWith(q)) n += 100;
        else if (atWord(q)) n += 60; // a word of the title starts with it ("unfold" for "fold" isn't)
        else if (t.includes(q)) n += 10; // inside a word: "trust" for "rust"
        for (const w of words) if (atWord(w)) n += 12; else if (!t.includes(w)) n -= 15; // only in its other names
        n -= t.length / 40; // the shorter title, when two start the same way ("Close tab" before "Close saved tabs")
      }
      if (elsewhere(c.title)) n -= 40;
      return n;
    };
    pal.list = keymap.list().filter((c) => !c.hidden && (!q || words.every((w) => hay(c).includes(w)))).map((c) => ({ cmd: c, s: score(c) })).sort((a, b) => b.s - a.s).map(({ cmd }) => ({ cmd }));
    html = pal.list.map((c, i) => row(i, "none", hlText(c.cmd.title, q), keymap.label(c.cmd.id) ? `<kbd>${esc(keymap.label(c.cmd.id))}</kbd>` : "", !q && recent.includes(c.cmd.id) ? "recently used" : "")).join("") || '<p class="empty" style="padding:8px 10px">No matching command.</p>';
  } else if (v.startsWith(":")) {
    const [l, c] = v.slice(1).split(/[:,]/).map((x) => parseInt(x, 10));
    const has = S.bufs.has(S.active);
    const total = has ? view.state.doc.lines : 0;
    pal.list = has && l > 0 ? [{ goto: { line: Math.min(l, total) - 1, character: (c || 1) - 1 } }] : [];
    html = has ? (pal.list.length ? row(0, fdot(S.active), `Go to line ${Math.min(l, total)}${c ? `, column ${c}` : ""}`, "", "") : `<p class="empty" style="padding:8px 10px">Type a line number, 1 to ${total}.</p>`) : '<p class="empty" style="padding:8px 10px">Open a file first.</p>';
  } else {
    // "main.rs:12" (or main.rs:12:5) goes to that line.
    const at = /^(.*?):(\d+)(?::(\d+))?$/.exec(v.trim());
    const q = (at ? at[1] : v).trim().toLowerCase().replace(/\\/g, "/");
    const files = S.files || [];
    let list;
    if (!q) {
      // Files used lately first: open tabs, then ones opened before in this folder.
      const recent = [...new Set([...[...S.tabs].reverse(), ...(prefs.recentFiles?.[S.root] || [])])].filter((p) => p !== S.active && !isPage(p) && !isVirtual(p) && (S.tabs.includes(p) || files.includes(p)));
      list = [...recent, ...files.filter((p) => !recent.includes(p) && p !== S.active)].slice(0, 80);
    } else {
      const last = q.split(/\s+/).pop();
      list = files.map((p) => [p, fuzzy(q, rel(p)) + (q.includes(" ") && base(p).toLowerCase().startsWith(last) ? 25 : 0)]).filter(([, s]) => s >= 0).sort((a, b) => b[1] - a[1]).slice(0, 80).map(([p]) => p);
    }
    pal.list = list.map((p) => ({ path: p, ...(at ? { line: +at[2] - 1, col: at[3] ? +at[3] - 1 : 0 } : {}) }));
    const nRecent = q ? 0 : list.filter((p) => S.tabs.includes(p) || (prefs.recentFiles?.[S.root] || []).includes(p)).length;
    const sep = (t) => `<p class="palsep">${t}</p>`;
    html = pal.list.map((f, i) => { const r = rel(f.path), d = r.includes("/") ? r.slice(0, r.lastIndexOf("/")) : ""; return (nRecent && i === 0 ? sep("Recently opened") : nRecent && i === nRecent ? sep("Other files") : "") + row(i, fdot(f.path), hlText(base(f.path), q.split(/\s+/).pop()), esc(d), ""); }).join("")
      || `<p class="empty" style="padding:8px 10px">${S.root ? (S.files ? "No files match." : "Loading files…") : "Open a folder first."}</p>`;
  }
  pal.sel = Math.min(pal.sel, Math.max(0, pal.list.length - 1));
  res.innerHTML = html;
  if (res.querySelector("#pal-opt-" + pal.sel)) $("palIn").setAttribute("aria-activedescendant", "pal-opt-" + pal.sel); else $("palIn").removeAttribute("aria-activedescendant");
}
function pick(i) {
  if (pal.mode === "prompt") { finishPalette($("palIn").value); return; }
  const it = pal.list[i];
  if (!it) return;
  if (pal.mode === "choose") { finishPalette(it.create != null ? { create: it.create } : pal.wantIndex ? it.i : it.choice); return; }
  finishPalette(null);
  if (it.mode) it.mode.pick(it);
  else if (it.cmd) { prefs.recentCmds = [it.cmd.id, ...(prefs.recentCmds || []).filter((x) => x !== it.cmd.id)].slice(0, 8); savePrefs(); it.cmd.run(); }
  else if (it.goto) activate(S.active, it.goto);
  else if (it.path) openFile(it.path, it.line != null ? { line: it.line, character: it.col } : null);
}
$("palIn").oninput = () => { pal.sel = 0; drawPalette(); };
$("palOv").addEventListener("keydown", (ev) => {
  const k = keyString(ev);
  if (k === "Esc") { ev.preventDefault(); finishPalette(null); return; }
  // Search in files from Go to file: close this and go there, carrying what was typed.
  if (pal.mode === "files" && keymap.lookup(k) === "search.files") {
    ev.preventDefault();
    const typed = $("palIn").value.replace(/^[>@#%:]/, "").replace(/:\d+(:\d+)?$/, "").trim();
    finishPalette(null);
    if (typed && app.searchFor) app.searchFor(typed); else keymap.cmds.get("search.files").run();
    return;
  }
  if (pal.mode === "choose" && !pal.filter && /^[1-9]$/.test(k) && +k <= pal.list.length) { ev.preventDefault(); pick(+k - 1); return; }
  // A short list without a search box: a letter moves to the next option starting with it, as in
  // Windows menus (Enter still picks), so typing never picks something by surprise.
  if (pal.mode === "choose" && !pal.filter && /^(Shift\+)?[A-Z]$/.test(k)) {
    ev.preventDefault();
    const ch = k.slice(-1).toLowerCase(), n = pal.list.length;
    for (let d = 1; d <= n; d++) {
      const j = (pal.sel + d) % n;
      if (String(pal.list[j].choice).replace(/^[^\p{L}\p{N}]+/u, "").toLowerCase().startsWith(ch)) { pal.sel = j; break; }
    }
    $("palRes").querySelectorAll(".li").forEach((el, i) => el.setAttribute("aria-selected", i === pal.sel));
    const cur = $("palRes").querySelector('[aria-selected="true"]');
    cur?.scrollIntoView({ block: "nearest" }); cur?.focus();
    return;
  }
  if (k === "Down" || k === "Up" || (pal.mode === "choose" && (k === "Tab" || k === "Shift+Tab"))) {
    ev.preventDefault();
    const d = k === "Up" || k === "Shift+Tab" ? -1 : 1;
    pal.sel = Math.max(0, Math.min(pal.list.length - 1, pal.sel + d));
    $("palRes").querySelectorAll(".li").forEach((el, i) => el.setAttribute("aria-selected", i === pal.sel));
    $("palIn").setAttribute("aria-activedescendant", "pal-opt-" + pal.sel);
    const cur = $("palRes").querySelector('[aria-selected="true"]');
    cur?.scrollIntoView({ block: "nearest" });
    if (pal.mode === "choose" && !pal.filter) cur?.focus();
  }
  if (k === "Enter") { ev.preventDefault(); pick(pal.sel); }
});
$("palRes").addEventListener("click", (ev) => { const r = ev.target.closest("[data-pi]"); if (r) pick(+r.dataset.pi); });
$("palOv").addEventListener("mousedown", (ev) => { if (ev.target === $("palOv")) finishPalette(null); });
// While a dialog is open, focus stays in it: a page that finishes loading behind it (an image,
// a table) can't pull the keyboard away, which would leave Esc and the arrows going elsewhere.
document.addEventListener("focusin", (ev) => {
  const ov = $("palOv");
  if (ov.hidden || ov.contains(ev.target)) return;
  (($("palIn").hidden ? null : $("palIn")) || $("palRes").querySelector('.li[aria-selected="true"]') || $("palRes").querySelector(".li"))?.focus();
});

// ---------- context menu ----------
let menuPrevFocus = null;
function showMenu(x, y, items) {
  const m = $("menu");
  menuPrevFocus = document.activeElement;
  m.innerHTML = items.map((it, i) => (it === "-" ? "<hr>" : `<button role="menuitem" data-mi="${i}" class="${it.danger ? "danger" : ""}"><span>${esc(it.label)}</span><kbd>${esc(it.hint || (it.key ? keymap.label(it.key) : ""))}</kbd></button>`)).join("");
  m.hidden = false;
  const r = m.getBoundingClientRect();
  m.style.left = Math.max(4, Math.min(x, innerWidth - r.width - 6)) + "px";
  m.style.top = Math.max(4, Math.min(y, innerHeight - r.height - 6)) + "px";
  m.onclick = (ev) => { const b = ev.target.closest("[data-mi]"); if (!b) return; hideMenu(); items[+b.dataset.mi].run(); };
  m.querySelector("button")?.focus();
}
function hideMenu(restore) { $("menu").hidden = true; if (restore && menuPrevFocus && document.contains(menuPrevFocus)) menuPrevFocus.focus(); }
document.addEventListener("mousedown", (ev) => { if (!$("menu").hidden && !ev.target.closest("#menu")) hideMenu(); });
$("menu").addEventListener("keydown", (ev) => {
  const bs = [...$("menu").querySelectorAll("button")], i = bs.indexOf(document.activeElement), k = keyString(ev);
  if (k === "Down" || k === "Up") { ev.preventDefault(); bs[(i + (k === "Down" ? 1 : -1) + bs.length) % bs.length].focus(); }
  if (k === "Home" || k === "End") { ev.preventDefault(); bs[k === "Home" ? 0 : bs.length - 1].focus(); }
  if (k === "Esc" || k === "Tab" || k === "Shift+Tab") { ev.preventDefault(); hideMenu(true); }
  // A letter moves to the next item starting with it (Enter then runs it).
  if (/^(Shift\+)?[A-Z]$/.test(k || "")) {
    ev.preventDefault();
    const ch = k.slice(-1).toLowerCase();
    for (let d = 1; d <= bs.length; d++) { const b = bs[(i + d) % bs.length]; if (b.textContent.trim().toLowerCase().startsWith(ch)) { b.focus(); break; } }
  }
});

// ---------- commands & keys ----------
const keymap = new Keymap();
const C = (id, title, keys, run, opts) => keymap.add(id, title, keys, run, opts);
const inTree = () => $("tree").contains(document.activeElement) && S.sel;
C("settings.open", "Open settings", "Ctrl+P", openSettings, { alias: "preferences options" });
C("settings.keys", "Keyboard shortcuts", [], () => { openSettings(); requestAnimationFrame(() => $("sKeys")?.scrollIntoView({ block: "start" })); }, { alias: "keybindings keymap keys" });
C("file.goto", "Go to file", "Ctrl+E", () => openPalette("files"));
C("palette", "Show all commands", ["Ctrl+Shift+P", "F1"], () => openPalette("files", ">"));
C("editor.gotoLine", "Go to line", "Ctrl+G", () => openPalette("files", ":"));
C("task.run", "Run / Play (Continue while debugging)", "F5", () => (debug?.paused ? debug.cont() : runAction("run")));
C("task.stop", "Stop (the debugger, or the running task)", "Shift+F5", () => (debug?.active ? debug.stop() : stopTask()));
C("task.build", "Build", "Ctrl+Shift+B", () => runAction("build"));
C("task.test", "Run tests", "Ctrl+Alt+T", () => runAction("test"));
C("run.options", "Run and Debug: arguments and input for the program…", [], editRunOpts, { alias: "args argv command line parameters stdin input debug" });
C("task.check", "Check for mistakes (cargo check, lust check, cas check, or the project's lint)", "Ctrl+Alt+C", () => runAction("check"));
C("task.lint", "Clippy (Rust)", [], () => runAction("lint"));
C("app.update", "Check for updates", [], () => updater?.check()?.catch(() => {}));
C("panel.dock", "Move the panel (terminal, output) to the right or the bottom", [], togglePanelDock);
C("lust.lua", "Lust: show the Lua this file turns into", [], () => runAction("lua"));
C("lust.rust", "Lust: show the Rust this file turns into (.lst)", [], () => runAction("rust"));
C("lust.release", "Lust: build for release, the fastest program to share (.lst)", [], () => runAction("release"));
// The guides open in the browser (they're carried inside Ledger, so they work offline).
const GUIDE_NAMES = { lust: "Lust language guide", cas: "Cas language guide", ledger: "Ledger user guide" };
async function openGuide(name) {
  try { await invoke("open_guide", { name, browser: browserApp() || null }); toast(`The ${GUIDE_NAMES[name]} is opening in your browser.`); }
  catch (e) { toast(`Couldn't open the ${GUIDE_NAMES[name]}: ${e}`, 6000); }
}
C("live.lan", "Go Live: share on my Wi-Fi, to open it on your phone (on or off)", [], toggleLan, { alias: "lan network phone mobile host local wifi wireless tablet device" });
C("live.phone", "Go Live: show the link and QR code for your phone", [], showPhone, { alias: "lan network phone mobile qr wifi tablet device" });
C("docs.lust", "Docs: Lust language guide (in your browser)", [], () => openGuide("lust"), { alias: "help manual reference syntax documentation guide rulebook how lust" });
C("cas.reload", "Cas: apply changes to the running game", [], casApplyNow, { alias: "hot reload live code change update running game play cas apply" });
C("docs.cas", "Docs: Cas language guide (in your browser)", [], () => openGuide("cas"), { alias: "help manual reference syntax documentation guide rulebook how cas learn" });
C("docs.ledger", "Docs: Ledger user guide (in your browser)", [], () => openGuide("ledger"), { alias: "help manual documentation guide shortcuts keys how" });
C("view.zen", "Toggle zen mode (just the editor, full screen)", "Ctrl+Alt+Z", toggleZen);
C("big.end", "Big file: show the end (read-only)", [], () => { const b = S.bufs.get(S.active); if (b?.bigPath) openBig(b.bigPath, true); else toast("This is for files too big to edit: open one and choose “Read it”."); }, { alias: "log tail last lines" });
C("big.start", "Big file: show the start (read-only)", [], () => { const b = S.bufs.get(S.active); if (b?.bigPath) openBig(b.bigPath, false); else toast("This is for files too big to edit: open one and choose “Read it”."); }, { alias: "log head first lines" });
C("view.wrap", "Toggle word wrap (long lines wrap onto the next line)", "Alt+Z", () => {
  const md = S.bufs.get(S.active)?.lang === "markdown", key = md ? "markdownWrap" : "wordWrap";
  setSetting(key, !wraps(S.bufs.get(S.active)));
  const on = md ? settings.markdownWrap !== false : settings.wordWrap;
  toast((on ? "Long lines wrap" : "Long lines run on; scroll sideways to see them") + (md ? " in Markdown files." : "."));
});
C("tab.pin", "Pin or unpin this tab", [], () => togglePin());
C("tab.closeSaved", "Close saved tabs (unsaved and pinned stay)", [], () => closeSavedTabs());
C("tab.closeAll", "Close all tabs (not pinned ones; asks about unsaved ones)", [], () => closeAllTabs());
C("trust.toggle", "Trust this folder, or go back to restricted mode", [], async () => {
  if (!S.root) return;
  const yes = !trusted();
  if (yes && !(await askTrust(S.root, true))) return; // asks, with restricted mode as the default
  if (!yes) setTrust(S.root, false);
  toast(yes ? `${base(S.root)} is trusted: its code can run (Run, Build, Test, Debug, Rust, C# and Lua analysis).` : `${base(S.root)} is in restricted mode: none of its code runs.`, 5000);
});
C("editor.indentation", "Indentation: spaces or tabs (and convert the file)", [], pickIndent, { alias: "indent using spaces tabs convert indentation" });
C("file.eol", "Change line endings (CRLF or LF)", [], async () => {
  const b = S.bufs.get(S.active);
  if (!b || b.virtual || b.ro) return;
  const c = await choose(`Line endings for ${base(S.active)} (now ${b.eol === "\r\n" ? "CRLF, Windows" : "LF"})`, ["LF (Linux, macOS, most tools)", "CRLF (Windows)"]);
  if (!c) return;
  const eol = c.startsWith("CRLF") ? "\r\n" : "\n";
  if (eol === b.eol && !b.mixedEol) return;
  b.eol = eol; b.mixedEol = false; b.dirty = true;
  scheduleUi(); renderPos();
  toast(`Saving will write ${eol === "\r\n" ? "CRLF" : "LF"} line endings.`);
});
// Other names people search for.
queueMicrotask(() => { for (const [id, a] of [["file.toUtf8", "encoding charset"], ["file.eol", "crlf lf eol encoding"], ["view.zen", "focus distraction"], ["focus.reveal", "locate find in explorer"]]) { const c = keymap.cmds.get(id); if (c) c.alias = `${c.alias || ""} ${a}`; } });
C("file.toUtf8", "Convert this file to UTF-8 (from UTF-16 or Windows-1252)", [], async () => {
  const b = S.bufs.get(S.active);
  if (!b || b.virtual) return;
  if (!b.enc || b.enc === "utf8") { toast("This file is UTF-8 already."); return; }
  const was = b.enc;
  b.enc = "utf8";
  let text = b.state.doc.toString();
  if (b.eol === "\r\n") text = text.replace(/\n/g, "\r\n");
  try { await invoke("write_file", { path: S.active, contents: (b.bom ? "\uFEFF" : "") + text, encoding: "utf8" }); b.mtime = await statOf(S.active); b.saved = b.state.doc; b.dirty = false; scheduleUi(); }
  catch (e) { b.enc = was; toast(`Couldn't convert it: ${e}`); return; }
  renderPos();
  toast(`${base(S.active)} is UTF-8 now (saved, with any edits you had).`);
});
C("live.toggle", "Live Server: start or stop", [], () => (live.port ? stopLive() : startLive()));
C("live.open", "Live Server: open this page in the browser", [], openLive);
C("task.scripts", "Run a package.json script…", [], () => runAction("scripts"));
C("task.scene", "Play current scene (Godot)", "Ctrl+F5", () => runAction("scene"));
C("task.custom", "Run a command…", [], async () => {
  const s = (await promptText("Command to run in the project folder", taskKind() === "rust" ? "cargo run -- " : "dotnet ", "e.g. cargo run -- input.txt"))?.trim();
  if (!s) return;
  const [program, ...args] = splitArgs(s);
  startSteps([{ label: s, program, args }]);
});
C("editor.definition", "Go to definition", "F12", () => goToDefinition());
C("editor.rename", "Rename (symbol, or file in the explorer)", "F2", () => (inTree() ? renamePath(S.sel) : renameSymbol()));
C("editor.format", "Format document", "Shift+Alt+F", formatActive);
C("editor.info", "Show info at cursor", "Ctrl+K", showInfo);
C("editor.actions", "Quick fixes and refactors", "Ctrl+.", codeActions);
C("problems.next", "Next problem", "F8", () => nextProblem(1));
C("problems.prev", "Previous problem", "Shift+F8", () => nextProblem(-1));
C("nav.back", "Go back", "Alt+Left", () => goNav(-1));
C("nav.forward", "Go forward", "Alt+Right", () => goNav(1));
C("tab.next", "Next tab", ["Ctrl+Tab", "Ctrl+PageDown"], () => cycleTab(1));
C("tab.prev", "Previous tab", ["Ctrl+Shift+Tab", "Ctrl+PageUp"], () => cycleTab(-1));
for (let n = 1; n <= 9; n++) C(`tab.${n}`, n === 9 ? "Go to last tab" : `Go to tab ${n}`, `Ctrl+${n}`, () => tabAt(n));
C("tab.close", "Close tab", "Ctrl+W", () => closeTab(S.active));
C("tab.reopen", "Reopen closed tab", "Ctrl+Shift+T", reopenClosed);
C("file.save", "Save", "Ctrl+S", () => save());
C("file.saveAll", "Save all", "Ctrl+Alt+S", saveAll);
C("file.new", "New file", "Ctrl+N", () => newFile(keyTargetDir()));
C("file.newFolder", "New folder", "Ctrl+Alt+N", () => newFolder(keyTargetDir()));
C("folder.open", "Open folder", "Ctrl+O", () => openFolder());
C("folder.close", "Close folder", [], () => closeFolder());
C("window.new", "New window", "Ctrl+Shift+N", () => invoke("new_window", { folder: null }).catch((e) => toast(String(e))));
C("folder.openNewWindow", "Open folder in new window", [], () => openFolderInNewWindow());
C("window.close", "Close window", "Ctrl+Shift+W", () => getCurrentWindow().close());
C("project.new", "New project", [], () => newProject());
C("focus.explorer", "Show files", "Ctrl+Shift+E", () => showSideView("files", true));
C("focus.side", "Focus side bar", [], () => focusZone("explorer"));
C("focus.reveal", "Show current file in explorer", "Ctrl+Shift+R", revealActiveInExplorer, { alias: "reveal locate" });
C("focus.next", "Next area (explorer, editor, panel, status bar)", "F6", () => cycleZone(1));
C("focus.prev", "Previous area", "Shift+F6", () => cycleZone(-1));
C("panel.toggle", "Toggle panel", "Ctrl+J", togglePanel);
C("panel.focus", "Focus panel", [], () => (currentZone() === "panel" ? focusZone("editor") : focusPanel()));
C("editor.split", "Split editor (or switch side)", "Ctrl+\\", openSplit);
C("editor.unsplit", "Close split", "Ctrl+Shift+\\", closeSplit);
C("panel.problems", "Show problems", "Ctrl+Shift+M", () => focusPanel("problems"));
C("panel.output", "Show output", "Ctrl+Shift+U", () => focusPanel("output"));
C("view.explorer", "Toggle explorer", "Ctrl+B", () => toggleExplorer());
C("view.zoomIn", "Bigger editor text", ["Ctrl+Plus", "Ctrl+=", "Ctrl+Shift+Plus"], () => zoom(1), { alias: "zoom in font size" });
C("view.zoomOut", "Smaller editor text", "Ctrl+-", () => zoom(-1), { alias: "zoom out font size" });
C("view.zoomReset", "Reset editor text size", "Ctrl+0", () => zoom(0), { alias: "zoom reset font size" });
C("view.theme", "Toggle light / dark", [], toggleTheme, { alias: "theme dark mode light mode" });
C("lsp.restart", "Restart language servers", [], () => { if (hasAny(/^Cargo\.toml$/) || started(servers.rust)) startServer("rust"); if (hasAny(/\.(csproj|slnx?)$/i) || started(servers.csharp)) startServer("csharp"); });
C("hints.toggle", "Toggle type hints", [], toggleHints);
C("program.input", "Type input for the running program", "Ctrl+I", focusInput);
C("program.endInput", "End the running program's input", [], endInput);
C("file.reload", "Reload files from disk", [], () => { reloadClean(); refreshTree(); });

// Keys that would otherwise reload the window or do browser things inside the app.
const BLOCKED = new Set(["Ctrl+R", "Ctrl+Shift+R", "F5", "Ctrl+F5", "Ctrl+Shift+I", "Ctrl+U", "Ctrl+Shift+J", "Alt+Left", "Alt+Right", "F10", "F11", "Shift+F10", "Ctrl+Shift+F5", "Shift+F11", "Ctrl+H"]);
const TERM_PASS = new Set(["Ctrl+P", "Ctrl+T", "Ctrl+J", "Ctrl+B"]);

document.addEventListener("keydown", (e) => {
  if (isRecording()) return;
  if (!$("palOv").hidden || !$("menu").hidden) return;
  const k = keyString(e);
  if (!k) return;
  const id = keymap.lookup(k);
  // In a terminal, plain Ctrl+letter and Alt keys belong to the shell (Ctrl+C,
  // Ctrl+R, Ctrl+W…), except a few app keys you'd expect to always work.
  if (e.target.closest?.(".terms") && /^Ctrl\+Shift\+[CV]$/.test(k)) return; // the terminal's own copy and paste
  if (e.target.closest?.(".terms") && !/F\d|^Ctrl\+Shift\+|^Ctrl\+Alt\+|^Ctrl\+(Tab|PageUp|PageDown|`|\d|Plus|-|=)$/.test(k) && !TERM_PASS.has(k)) return;
  if (id) {
    const inField = e.target.closest?.("input, textarea, select") && !e.target.closest(".cm-editor");
    // While typing in a text field, only Ctrl/Alt and function-key shortcuts fire.
    if (inField && !/^(Ctrl|Alt)\+|^(Shift\+)?F\d/.test(k)) return;
    e.preventDefault();
    e.stopPropagation();
    keymap.cmds.get(id).run();
    return;
  }
  if (BLOCKED.has(k)) e.preventDefault();
}, true);
// Links to websites open in the normal browser; local dev servers in the one picked in Settings.
document.addEventListener("click", (e) => {
  const a = e.target.closest?.("a[href^='http']");
  if (!a) return;
  e.preventDefault();
  const local = /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])[:/]/.test(a.href);
  (local ? openInBrowser(a.href.replace("//0.0.0.0", "//localhost")) : openUrl(a.href)).catch(() => toast("Couldn't open the browser."));
});
document.addEventListener("contextmenu", (e) => { if (!e.target.closest(".cm-editor, input, textarea, .out")) e.preventDefault(); });

// ---------- resizing ----------
function drag(handle, onMove) {
  handle.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    document.body.style.userSelect = "none";
    const move = (ev) => onMove(ev);
    const up = () => { handle.removeEventListener("pointermove", move); handle.removeEventListener("pointerup", up); document.body.style.userSelect = ""; savePrefs(); };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
  });
}
const applySizes = () => {
  document.documentElement.style.setProperty("--side-w", prefs.sideW + "px");
  document.documentElement.style.setProperty("--panel-h", prefs.panelH + "px");
  document.documentElement.style.setProperty("--split-w", (prefs.splitPct || 50) + "%");
  document.documentElement.style.setProperty("--panel-w", (prefs.panelW || 600) + "px");
  const right = prefs.panelDock === "right";
  document.querySelector(".main").classList.toggle("dock-right", right);
  const t = right ? "Move the panel to the bottom" : "Move the panel to the right";
  $("bDockPanel").title = t; $("bDockPanel").setAttribute("aria-label", t);
};
function togglePanelDock() {
  prefs.panelDock = prefs.panelDock === "right" ? "bottom" : "right";
  savePrefs();
  applySizes();
  if ($("panel").hidden) showPanel("terminal");
}
$("bDockPanel").onclick = togglePanelDock;
drag($("sideSplit"), (e) => { prefs.sideW = Math.max(170, Math.min(600, e.clientX)); applySizes(); });
drag($("panelSplit"), (e) => {
  if (prefs.panelDock === "right") {
    const r = document.querySelector(".main").getBoundingClientRect();
    prefs.panelW = Math.round(Math.max(240, Math.min(r.width - 300, r.right - e.clientX)));
    applySizes();
    return;
  }
  prefs.panelH = Math.max(80, Math.min(innerHeight - 160, innerHeight - (settings.statusBar === "top" ? 0 : 28) - e.clientY)); applySizes(); });
drag($("paneSplit"), (e) => {
  const r = $("panes").getBoundingClientRect();
  prefs.splitPct = Math.max(15, Math.min(85, ((e.clientX - r.left) / r.width) * 100));
  applySizes();
});

// ---------- folders ----------
// One folder change at a time (boot restore and a launch from Godot can overlap).
let folderQueue = Promise.resolve();
function openFolder(path) {
  const job = folderQueue.then(() => openFolderNow(path));
  folderQueue = job.catch(() => {});
  return job;
}
// ---------- folder trust (restricted mode) ----------
// A folder you haven't trusted can't make Ledger run its code: no Rust, C# or Lua analysis (they
// load the project), no Run, Build, Test or Debug, no project tools (its Tailwind, its Prettier),
// and Git without the repository's hooks. Editing, search, Git and the HTML, CSS, JSON and
// TypeScript help (with the computer's own TypeScript) work either way. The answer is kept per
// folder, and the backend (src-tauri/src/trust.rs) enforces it. Projects made in Ledger are trusted.
const trusted = () => !!S.root && (prefs.trust || {})[S.root] === true;
const trustHooks = [];
// Another window changed this folder's trust: follow it (servers, Run, the Restricted pill).
window.addEventListener("storage", (e) => {
  if (e.key !== PREF_KEY || !S.root || trustChanged.has(S.root)) return;
  const was = trusted(), now = freshTrust()[S.root] === true;
  if (was !== now) setTrust(S.root, now);
});
const hasProjectCode = () => hasAny(/^(package\.json|Cargo\.toml|project\.godot|\.luarc\.json|.*\.(csproj|sln|slnx|fsproj))$/i) || S.isRepo;
function setTrust(root, yes) {
  prefs.trust = { ...(prefs.trust || {}), [root]: yes };
  trustChanged.add(root);
  savePrefs();
  if (root !== S.root) return;
  invoke("set_window_trust", { trusted: yes }).catch(() => {});
  // Servers that waited for trust start now (TypeScript again, with the project's own TypeScript);
  // ones that load the project stop when trust is taken back.
  for (const id of ["rust", "csharp", "lua", "web"]) {
    const srv = servers[id];
    if (yes) {
      const was = srv.state?.text === "restricted";
      if (was) srv.setStatus("", false);
      if ((was || (id === "web" && started(srv))) && [...S.bufs.values()].some((b) => LANGS[b.lang].server === id)) startServer(id);
    } else if ((NEEDS_TRUST.has(id) || (id === "web" && !globalTs)) && (started(srv) || srv.starting)) { srv.stop(); srv.setStatus("restricted", false, false, ""); }
    else if (id === "web" && started(srv)) startServer(id); // back to the computer's TypeScript
  }
  if (yes) startProjectServers();
  for (const f of trustHooks) { try { f(yes); } catch (e) { console.error(e); } }
  if (yes) tailwindWarm();
  renderStatus();
}
async function askTrust(path, force) {
  if (!path || (!force && freshTrust()[path] !== undefined) || (!force && !hasProjectCode())) return trusted();
  const c = await choose(`Do you trust the code in ${base(path)}? Trusting lets Ledger run it: Run, Build, Test and Debug, Rust, C# and Lua analysis, and the project's own Tailwind and Prettier. Without trust the folder opens in restricted mode: you can read, edit, search and commit, but none of its code runs. Trust only folders whose code you'd run yourself.`, ["Stay in restricted mode", "Trust it"]); // the safe answer is the one Enter picks
  if (c === "Trust it" || c === "Stay in restricted mode") setTrust(path, c === "Trust it");
  return trusted();
}
/** Before running the project's code: asks for trust if needed. True when it may run. */
async function ensureTrusted(what) {
  if (!S.root || trusted()) return true;
  // An empty folder (a new project about to be made in it) has no code of its own to worry about.
  const empty = !(S.files || []).some((f) => !f.slice(S.root.length + 1).split("/").some((part) => part.startsWith(".")));
  const q = !empty ? `${what} runs this folder's code, and ${base(S.root)} isn't trusted yet. Trust it?`
    : `${what} runs a program in ${base(S.root)}, which isn't trusted yet. It has no project of its own yet; trusting it lets Ledger run what you make here. Trust it?`;
  const c = await choose(q, ["Cancel", "Trust it"]); // Enter keeps it restricted
  if (c !== "Trust it") return false;
  setTrust(S.root, true);
  return true;
}
const isUntrustedError = (e) => String(e).startsWith("untrusted");
function startProjectServers(path = S.root) {
  if (S.proj.rust || hasAny(/^Cargo\.toml$/)) startServer("rust");
  if (S.proj.dotnet || hasAny(/\.(csproj|slnx?)$/i)) startServer("csharp");
  warmServers(path);
}
// The other language servers start with the folder too, when it has their kind of file and the
// server is installed (no "not installed" warnings for folders that don't need one), so their
// warm-up is done before the first file opens.
function warmServers(root) {
  const want = [["web", /\.(m?[jt]sx?|cjs)$/i], ["html", /\.html?$/i], ["css", /\.(s?css|less)$/i], ["lua", /\.lua$/i], ["json", /\.json$/i]];
  for (const [id, re] of want) {
    if (started(servers[id]) || servers[id].starting || !hasAny(re)) continue;
    invoke("tool_info", { name: serverSpec(id).exe }).then((found) => {
      if (found && S.root === root && !started(servers[id]) && !servers[id].starting) startServer(id);
    }, () => {});
  }
}
async function openFolderNow(path) {
  if (!path) {
    const p = await openDialog({ directory: true, multiple: false, title: "Open folder" });
    if (!p) return false;
    path = p;
  }
  path = norm(path).replace(/(.)\/$/, "$1").replace(/^([A-Za-z]:)$/, "$1/"); // "C:" alone is the drive's current folder, not its root
  if (S.root === path) return true;
  if (await invoke("focus_window_with", { root: path }).catch(() => false)) { toast(`${base(path) || path} is already open in another window.`); return false; }
  if (S.root && !(await closeAll())) return false;
  try { await invoke("list_dir", { path }); }
  catch (e) {
    toast(`Can't open ${base(path)}: ${e}`, 5000);
    prefs.recent = prefs.recent.filter((r) => r !== path);
    forgotten.add(path);
    if (prefs.last === path) prefs.last = null;
    savePrefs(); renderMain();
    return false;
  }
  await Promise.all(Object.values(servers).map((s) => (s.gen ? s.stop() : null)));
  for (const s of Object.values(servers)) s.root = null;
  Object.assign(S, { root: path, sel: null, selDir: false, files: null, closed: [] });
  S.kids.clear(); S.open.clear(); S.diags.clear();
  prefs.recent = [path, ...prefs.recent.filter((r) => r !== path)].slice(0, 8);
  prefs.last = path;
  savePrefs();
  $("rootName").textContent = base(path).toUpperCase();
  getCurrentWindow().setTitle(`${base(path)} · ${APP_NAME}`).catch(() => {});
  invoke("set_window_root", { root: path, trusted: freshTrust()[path] === true }).catch(() => {});
  each(folderHooks, path);
  const sess = prefs.sessions[path];
  await loadDir(path);
  detectProject();
  if (sess) for (const d of sess.open || []) S.open.add(d);
  else if (S.kids.get(path)?.some((k) => k.dir && k.name === "src")) S.open.add(join(path, "src"));
  await Promise.all([...S.open].map(loadDir));
  renderMain();
  renderProblems();
  S.ctx = null;
  loadFiles().then(async () => {
    if (S.root !== path) return;
    S.isRepo = !!(await invoke("file_stats", { paths: [join(path, ".git")] }).catch(() => [null]))[0];
    if (S.root !== path) return;
    startProjectServers(path);
    updateCtx();
    renderStatus();
    askTrust(path);
  });
  // Restoring tabs is async; if something else opened a file meanwhile (say,
  // Godot sending one), leave that file in front.
  S.pinned = new Set(sess?.pinned || []);
  S.preview = null;
  if (sess?.tabs?.length) {
    for (const t2 of sess.tabs) {
      if (S.root !== path) break;
      if (t2 === SETTINGS_TAB) addTab(t2);
      else await openFile(t2, null, { quiet: true, background: true });
    }
    const act = sess.active && S.tabs.includes(sess.active) ? sess.active : S.tabs[0];
    if (act && !S.active && S.root === path) activate(act, null, { noNav: true });
  } else {
    for (const c of ["src/main.rs", "src/lib.rs", "Program.cs", "Cargo.toml", "project.godot"]) {
      if (S.active || S.root !== path) break;
      if (await openFile(join(path, c), null, { quiet: true, noNav: true })) break;
    }
  }
  return true;
}
const folderHooks = [];
async function openFolderInNewWindow(path) {
  if (!path) {
    path = await openDialog({ directory: true, multiple: false, title: "Open folder in a new window" });
    if (!path) return;
  }
  try { await invoke("new_window", { folder: norm(path) }); } catch (e) { toast("Couldn't open a window: " + e); }
}
async function closeFolder() {
  if (!S.root || !(await closeAll())) return;
  await Promise.all(Object.values(servers).map((s) => s.stop()));
  invoke("task_stop").catch(() => {});
  stopLive(true);
  S.root = null; S.kids.clear(); S.open.clear(); S.diags.clear(); S.files = null;
  S.proj = { rust: false, dotnet: false, godot: false, sln: null, csproj: null };
  S.ctx = null;
  prefs.last = null; savePrefs();
  $("rootName").textContent = "EXPLORER";
  getCurrentWindow().setTitle(APP_NAME).catch(() => {});
  invoke("set_window_root", { root: null }).catch(() => {});
  each(folderHooks, null);
  renderMain(); renderProblems();
}
async function newProject() {
  const kinds = ["Web app with Vite (React, Vue, Svelte…)", "Next.js app", "Website (plain HTML, CSS and JS)", "Node.js program", "TypeScript program (Node.js, no framework)", "Lua program", "Lust program", "LustScript (.lsc, turns into Lua)", "Cas program", "Rust program", "Rust library", "C# console app", "C# class library", "Other .NET project (Web API, Blazor, MVC, WPF, tests…)"];
  const i = await choose("What kind of project?", kinds, true);
  if (i == null || i < 0) return;
  if (i === kinds.length - 1) { dotnetHooks.newProject?.(); return; }
  let kind = ["vite", "next", "web", "node", "ts", "lua", "lust", "lustscript", "cas", "rust", "rust-lib", "console", "classlib"][i];
  if (kind === "lust") {
    // Every Lust program can have a view; this only picks the starting point.
    const w = await choose("Start with a window?", ["Yes: a window, with a piece of it in ui/", "No: a plain program"], true);
    if (w == null || w < 0) return;
    if (w === 0) kind = "lust-app";
  }
  let web = null;
  if (kind === "vite" || kind === "next") {
    web = { kind };
    if (kind === "vite") {
      const f = await choose("Which framework?", VITE.map(([n]) => n), true);
      if (f == null || f < 0) return;
      web.template = VITE[f][1];
    }
    const l = await choose("Which language?", ["TypeScript", "JavaScript"], true);
    if (l == null || l < 0) return;
    web.ts = l === 0;
    const tw = await choose("Add Tailwind CSS?", ["Yes", "No"], true);
    if (tw == null || tw < 0) return;
    web.tailwind = tw === 0;
    // Barebones: the setup without the starter page. Whichever you picked last time comes first.
    const starter = kind === "next" ? "With Next.js's starter page (logos, links, its styles)" : "With Vite's starter page (logos, a counter, links, their styles)";
    const opts = [[true, "Barebones: just the setup and an empty page"], [false, starter]];
    if (!prefs.webBare) opts.reverse();
    const t = await choose("Start with the template's files?", opts.map(([, l]) => l), true);
    if (t == null || t < 0) return;
    web.bare = opts[t][0];
    prefs.webBare = web.bare; savePrefs();
  }
  // With a folder open (a course folder, say), new projects go inside it by default.
  let dir = null;
  if (S.root) {
    const where = await choose("Where should it go?", [`Inside ${base(S.root)}`, "Somewhere else…"], true);
    if (where == null) return;
    if (where === 0) dir = S.root;
  }
  dir ??= await openDialog({ directory: true, multiple: false, title: "Where should the project go?" });
  if (!dir) return;
  dir = norm(dir);
  const label = web ? (kind === "next" ? "Next.js" : VITE.find(([, t]) => t === web.template)[0]) + " app" : kinds[i];
  const name = (await promptText(`New ${label} in ${base(dir)}`, "", web ? "e.g. my-app" : "e.g. hello_world"))?.trim();
  if (!name) return;
  if (web ? !/^[a-z0-9][a-z0-9._-]*$/.test(name) : !/^[A-Za-z][\w-]*$/.test(name)) {
    toast(web ? "Web app names use lowercase letters, numbers, - . and _ (npm's rule)." : "Use letters, numbers, - and _ only, starting with a letter.", 5000);
    return;
  }
  if (web) { await newWebProject({ ...web, name, dir }); return; }
  // Lust programs and apps come from lust new itself when lust is installed, so they always match
  // the Lust you have (and lust new gets built programs ready on this PC).
  if ((kind === "lust" || kind === "lust-app") && (await invoke("tool_info", { name: settings.lust || "lust" }).catch(() => null))) {
    const at = join(dir, name);
    startSteps([{ label: "lust new", program: settings.lust || "lust", args: ["new", name, ...(kind === "lust-app" ? ["app"] : [])], cwd: dir }],
      () => openNewProject(at, "main.lst", null));
    return;
  }
  const MAIN = { lust: "main.lst", "lust-app": "main.lst", lustscript: "main.lsc", cas: "main.cas", rust: "src/main.rs", "rust-lib": "src/lib.rs", console: "Program.cs", classlib: "Class1.cs", web: "index.html", node: "index.js", ts: "src/index.ts", lua: "main.lua" };
  const plain = !["rust", "rust-lib", "console", "classlib"].includes(kind); // no language server to start
  try {
    const make = () => invoke("new_project", { parent: dir, name, kind });
    let p;
    try { p = await make(); }
    catch (e) { if (!isUntrustedError(e) || !(await ensureTrusted("Making a project inside this folder"))) throw e; p = await make(); }
    await openNewProject(norm(p), MAIN[kind], plain ? null : kind.startsWith("rust") ? "rust" : "csharp");
    // TypeScript and Node's types come from npm: get them now, so nothing is underlined for want of
    // them, then let the language server see them.
    if (kind === "ts") startSteps([{ label: "npm install", program: "npm", args: ["install", "--no-fund"], cwd: norm(p) }], () => startServer("web"));
  } catch (e) { if (!isUntrustedError(e)) toast(String(e), 6000); }
}
// Opens a project that was just made: inside the open folder, or as the folder.
async function openNewProject(p, main, server) {
  // Made here, so its code is yours; but not inside a folder you haven't trusted, whose settings
  // (.cargo/config, Directory.Build.*) apply to it too.
  if (!(S.root && isUnder(p, S.root) && !trusted())) { prefs.trust = { ...(prefs.trust || {}), [p]: true }; trustChanged.add(p); savePrefs(); }
  if (S.root && isUnder(p, S.root)) {
    await revealInTree(join(p, main));
    S.open.add(p);
    await refreshTree();
    if (server) startServer(server);
    await openFile(join(p, main), null, { quiet: true });
    revealInTree(join(p, main));
    toast(`Created ${base(p)}. Run, Build and Test use the project of the file you have open.`, 4000);
  } else if (await openFolder(p)) {
    await openFile(join(p, main), null, { quiet: true });
    revealInTree(join(p, main));
  }
}
// Vite and Next.js: the official create commands, shown in Output, then Tailwind and the first file.
async function newWebProject(o) {
  const at = join(o.dir, o.name);
  if ((await invoke("file_stats", { paths: [at] }).catch(() => [null]))[0] != null) { toast(`There's already something called ${o.name} there.`); return; }
  const steps = createSteps(o);
  if (!(await haveTools(steps, () => newWebProject(o)))) return;
  startSteps(steps, async () => {
    try {
      const bare = o.kind === "vite" && o.bare && bareVite(o.template, o.ts);
      if (bare) {
        const gone = bare.remove.map((f) => join(at, f.replace(/\/$/, "")));
        const there = await invoke("file_stats", { paths: gone });
        for (const [k, f] of gone.entries()) if (there[k] != null) await invoke("delete_path", { path: f });
        for (const [f, contents] of Object.entries(bare.write)) await invoke("write_file", { path: join(at, f), contents });
        const html = join(at, "index.html");
        await invoke("write_file", { path: html, contents: bare.html(await invoke("read_file", { path: html })) });
      }
      if (o.kind === "vite" && o.tailwind) {
        const cfgs = ["vite.config.ts", "vite.config.js", "vite.config.mts", "vite.config.mjs"].map((f) => join(at, f));
        const cfg = cfgs[(await invoke("file_stats", { paths: cfgs })).findIndex((x) => x != null)];
        const old = cfg ? await invoke("read_file", { path: cfg }) : "";
        await invoke("write_file", { path: cfg || join(at, o.ts ? "vite.config.ts" : "vite.config.js"), contents: withTailwindPlugin(old) });
        const cssPaths = CSS_FILES.map((f) => join(at, f));
        const css = cssPaths[(await invoke("file_stats", { paths: cssPaths })).findIndex((x) => x != null)];
        if (css) await invoke("write_file", { path: css, contents: '@import "tailwindcss";\n\n' + (await invoke("read_file", { path: css })) });
      }
      const firsts = FIRST_FILES.map((f) => join(at, f));
      const first = FIRST_FILES[(await invoke("file_stats", { paths: firsts })).findIndex((x) => x != null)] || "package.json";
      await openNewProject(at, first, null);
      toast("Ready. F5 starts the dev server.", 5000);
    } catch (e) { toast("The project was made, but setting it up didn't finish: " + e, 6000); }
  });
}

// ---------- launch arguments (and Godot) ----------
// Ledger.exe [folder] [--goto|-g file[:line[:col]]]   ·   Ledger.exe file[:line[:col]]
// --goto counts lines from 1 (Godot's GDScript setting); --goto0 from 0 (Godot's C# setting, which sends -1 for "no line").
async function handleArgs({ argv, cwd }) {
  let project = null, gotoArg = null, zero = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--goto" || a === "-g" || a === "--goto0") { zero = a === "--goto0"; gotoArg = argv[++i] || null; continue; }
    if (a.startsWith("-")) continue;
    if (!project) project = a; else if (!gotoArg) gotoArg = a;
  }
  let file = null, line = 0, col = 0;
  // Returns 1-based line/col, 0 meaning "not given".
  const splitLoc = (s) => {
    const m = /^(.*?)(?::(-?\d+))?(?::(-?\d+))?$/.exec(s);
    const n = (x) => (x == null ? 0 : Math.max(0, +x + (zero ? 1 : 0)));
    return [m[1], n(m[2]), n(m[3])];
  };
  if (gotoArg) [file, line, col] = splitLoc(gotoArg);
  if (project) {
    let r = await invoke("resolve_path", { path: project, cwd }).catch(() => null);
    if (!r && !gotoArg) { const [f, l, c] = splitLoc(project); r = await invoke("resolve_path", { path: f, cwd }).catch(() => null); if (r) { line = l; col = c; } }
    if (r && r[1] === "file" && !file) { file = r[0]; project = null; }
    else project = r ? r[0] : null;
  }
  if (file) {
    const r = await invoke("resolve_path", { path: file, cwd }).catch(() => null);
    file = r ? norm(r[0]) : null;
  }
  if (file && !project && !isUnder(file, S.root)) project = await invoke("find_project_root", { file }).catch(() => null);
  if (project && !isUnder(norm(project), S.root)) { if (!(await openFolder(project))) return false; }
  if (file) {
    await openFile(file, line > 0 ? { line: line - 1, character: Math.max(0, col - 1) } : null);
    revealInTree(file);
  }
  return !!(project || file);
}
// Launches that arrive while the app is still starting wait for it.
let booted = false;
const pendingArgs = [];
listen("open-args", (e) => (booted ? handleArgs(e.payload) : pendingArgs.push(e.payload)));

// ---------- the context other modules work through ----------
const app = {
  $, S, settings, prefs, savePrefs, panelTabs, keymap, servers, LANGS,
  get view() { return view; }, get split() { return split; }, panes,
  command: (...a) => C(...a), setSetting, toast, choose, promptText, copy,
  showPanel, focusPanel, focusZone, currentZone, showSideView, sideViews, get sideView() { return sideView; },
  openFile, openVirtual, activate, addTab, keepTab, save, saveAll, startSteps, appendOut, renderTabs, renderMain, renderStatus, scheduleUi,
  dispatchBuf, serverOf, needServer, syncDoc, renderMd, hl, norm, rel, base, parent, join, isUnder, isAbs, esc, splitArgs,
  importInto, runOpts, splitArgs, lspHooks, dotnetHooks, outputHooks, taskDoneHooks, setBuildProblems, highlightInto, loadFiles, fileIcon: (p) => (fileIcons() ? iconHtml(p) : '<span class="dot"></span>'), pages, palModes, extraExt, folderHooks, editorTheme: theme, renderTreeSoon: scheduleUi, showMenu, reloadClean, refreshTree, activeHooks, saveHooks, readyHooks, applyWorkspaceEdit, closeInfo, setInfo: showInfoAt, bufListeners, decorationCopiers, focusListeners, settingHooks, statusItems: [], scrollMarks: [], openers,
  cwd: () => S.ctx?.dir || S.root || "",
  trusted: () => trusted(),
  setProblems, taskSteps, handleArgs, setTrust, reconfigureExtras, checkUpdate: () => updater?.check(),
  startServer: (id) => startServer(id),
  ensureTrusted, isUntrustedError, askTrust, trustHooks,
  indentOf,
  updateCtx, taskKind, projectFor, projectDirs, invoke, keyString, openFolder, closeFolder,
  casProjectOf, casProgram, haveCas, casRel, openCasSettings, casReloadShow, casShowTyped, casCheck, casWarning, casWarningsClear, pathToUri,
  run: (id) => keymap.cmds.get(id)?.run(),
  openPaletteWith: (prefix) => openPalette("files", prefix),
  get fp() { return fp; },
};
let term = null, snippets = null, debug = null, navx = null, statesPanel = null;
if (import.meta.env.VITE_DEBUG) window.__app = app;

// ---------- boot ----------
let settingsFile = null;
async function reloadSettingsFromFile(quiet) {
  try {
    const before = JSON.stringify(settings);
    const prev = JSON.parse(before);
    await loadSettings(true);
    if (quiet && JSON.stringify(settings) === before) return;
    for (const k of Object.keys(DEFAULTS)) if (JSON.stringify(prev[k]) !== JSON.stringify(settings[k])) applySetting(k);
    if (S.active === SETTINGS_TAB) renderSettingsPage(true);
    if (!quiet) { toast("Settings reloaded from settings.json"); emit("settings-changed", { from: winLabel }).catch(() => {}); }
  } catch (e) { if (!quiet) toast("settings.json has a mistake in it: " + e, 6000); }
}
// Another window changed a setting.
// Updating from the main window: the other windows report and save their unsaved files.
let askSeq = 0;
function askWindows(event, payload, ms, expect = Infinity) {
  const id = winLabel + ":" + ++askSeq, got = [];
  return new Promise((resolve) => {
    let un = null, timer = 0;
    const finish = () => { clearTimeout(timer); un?.(); resolve(got); };
    listen(event + "-reply", (e) => { if (e.payload?.id === id) { got.push(e.payload); if (got.length >= expect) finish(); } }).then((u) => {
      un = u;
      emit(event, { ...payload, id, from: winLabel }).catch(() => {});
      timer = setTimeout(finish, ms);
    });
  });
}
listen("update-query", (e) => {
  if (e.payload?.from === winLabel) return;
  emit("update-query-reply", { id: e.payload.id, label: winLabel, dirty: dirtyPaths().map(base) }).catch(() => {});
});
listen("update-prepare", async (e) => {
  if (e.payload?.from === winLabel) return;
  saveSession();
  const ok = !e.payload.save || !dirtyPaths().length || (await saveAll());
  // Restarting: no "unsaved changes" question on the way out. Remembered, in case the install fails.
  if (ok) { restartUnsaved = [...S.bufs].filter(([, b]) => b.dirty).map(([p]) => p); for (const b of S.bufs.values()) b.dirty = false; }
  emit("update-prepare-reply", { id: e.payload.id, label: winLabel, ok }).catch(() => {});
});
let restartUnsaved = [];
// The install failed after the windows got ready for it: unsaved files are unsaved again, and the
// language servers that were stopped start again.
function updateAborted() {
  for (const p of restartUnsaved) { const b = S.bufs.get(p); if (b) b.dirty = true; }
  restartUnsaved = [];
  renderTabs();
  if (S.root) startProjectServers();
  for (const b of S.bufs.values()) if (!b.virtual) ensureServer(b.lang);
}
listen("update-aborted", (e) => { if (e.payload?.from !== winLabel) updateAborted(); });
listen("settings-changed", (e) => { if (e.payload?.from !== winLabel) reloadSettingsFromFile(true); });
async function boot() {
  await loadSettings();
  await findCas(); // a cas.exe Ledger installed, for Cas's Run and checks
  settingsFile = norm(await invoke("settings_path").catch(() => "")) || null;
  initSettings({
    keymap, apply: applySetting, toast, choose, appName: APP_NAME,
    // Installing tools (winget, npm -g, cargo install) runs no project code.
    runTask: (program, args, label, done, fail) => startSteps([{ label, program, args, install: true }], done, fail),
    restartServer: (id) => (S.root ? startServer(id) : toast("Open a folder first.")),
    root: () => S.root,
    stopServer: (id) => servers[id].stop(),
    openFile: (p) => openFile(norm(p)),
    saved: () => emit("settings-changed", { from: winLabel }).catch(() => {}),
    editSnippets: () => snippets?.edit(),
    installDebugger: (kind) => debug?.install(kind),
    debuggerFor: async (kind) => debug?.adapterPath(kind),
    checkUpdate: () => updater?.check()?.catch(() => {}),
    // Cas isn't replaced while it runs: a program started with Run or the debugger, or the Tests panel running.
    casBusy: () => (S.running && S.runLabel === "cas run") || !!testsUi?.running?.() || !!debug?.casActive,
  });
  updater = initUpdate({
    aborted: () => { updateAborted(); emit("update-aborted", { from: winLabel }).catch(() => {}); },
    $, toast, settings, isMain: winLabel === "main",
    // Ledger restarts to update: every window's unsaved work is asked about and saved first, then
    // everything Ledger started is ended (the installer closes Ledger without the usual exit).
    beforeInstall: async () => {
      saveSession();
      await new Promise((r) => setTimeout(r, 400)); // saveSession writes after a short delay
      // Every other window must answer: one that's busy (a big file loading) would otherwise be
      // closed by the installer without being asked to save.
      const total = await invoke("window_count").catch(() => 0);
      const others = await askWindows("update-query", {}, 6000, Math.max(0, total - 1));
      if (total && others.length < total - 1) { toast("Another Ledger window didn't answer, so Ledger didn't restart. Try again in a moment.", 7000); return false; }
      const mine = dirtyPaths();
      const names = [...mine.map(base), ...others.flatMap((r) => r.dirty || [])];
      let keep = true;
      if (names.length) {
        const wins = (mine.length ? 1 : 0) + others.filter((r) => r.dirty?.length).length;
        const where = wins > 1 ? ` (in ${wins} windows)` : others.some((r) => r.dirty?.length) ? " in another window" : "";
        const c = await choose(`Save changes to ${names.length === 1 ? names[0] : names.length + " files"}${where} before Ledger restarts?`, ["Save all and restart", "Restart without saving", "Cancel"]);
        if (!c || c === "Cancel") return false;
        keep = c === "Save all and restart";
      }
      if (keep && mine.length && !(await saveAll())) return false;
      if (others.length) {
        const done = await askWindows("update-prepare", { save: keep }, 30000, others.length);
        if (done.length < others.length || done.some((r) => !r.ok)) { toast("Another window couldn't save its files, so Ledger didn't restart. Save them there, then try again.", 8000); return false; }
      }
      await invoke("stop_everything").catch(() => {});
      return true;
    },
  });
  wireSettings($("settings"), (keep) => { if (S.active === SETTINGS_TAB) renderSettingsPage(keep); });
  keymap.setOverrides(settings.keys);
  applyTheme();
  applyFonts();
  applySizes();
  applyStatusBar();
  $("app").classList.toggle("collapsed", !!prefs.collapsed);
  initSearch(app); // before the side view shows: it may be the one that was open last time
  initEditCommands(app);
  initLspMore(app);
  initDotnet(app);
  initDotnetTools(app);
  initCli(app);
  initMinimap(app);
  showSideView(sideViews[sideView] ? sideView : "files");
  term = initTerminal(app);
  navx = initNav(app);
  initCasNav(app, formatters);
  initDeps(app);
  snippets = initSnippets(app, () => settingsFile);
  initGitMore(app, initGit(app));
  initDb(app);
  initImages(app);
  initMarkdown(app);
  testsUi = initTests(app);
  initColours(app);
  initPrettier(app, formatters);
  initEmmet(app);
  initMarks(app);
  initTodo(app);
  statesPanel = initStates(app);
  initCsv(app);
  initHex(app);
  initMedia(app);
  initThread(app);
  initDrops();
  outputHooks.push(devLiveHook);
  initHistory(app);
  debug = app.debug = initDebugger(app);
  view = panes[0].view = new EditorView({ parent: $("editor") });
  panes[0].el.classList.add("focused");
  renderMain();
  renderPanel();
  renderProblems();

  let focusT = null;
  // Coming back to Ledger looks for files changed meanwhile; the whole-folder walk at most every
  // 10 seconds, so Alt-Tabbing in a big repository stays cheap.
  let lastWalk = 0;
  window.addEventListener("focus", () => { clearTimeout(focusT); focusT = setTimeout(() => { reloadClean(); casHostsChanged(); if (S.root && Date.now() - lastWalk > 10000) { lastWalk = Date.now(); refreshTree(); } }, 150); });
  setInterval(() => { if (document.hasFocus()) reloadClean(); }, 3000);
  window.addEventListener("blur", () => { if (settings.autoSave === "focus") saveAll(); });

  try {
    getCurrentWindow().onCloseRequested(async (ev) => {
      const pages = S.tabs.filter((k) => isPage(k) && pageOf(k)?.confirmClose);
      if (pages.length) {
        ev.preventDefault();
        for (const k of pages) if (!(await pageOf(k).confirmClose(k))) return;
        for (const k of pages) pageOf(k)?.close?.(k);
        S.tabs = S.tabs.filter((k) => !pages.includes(k));
        if (!dirtyPaths().length) { getCurrentWindow().destroy(); return; }
      }
      if (!dirtyPaths().length) return;
      ev.preventDefault();
      const c = await choose("You have unsaved changes.", ["Save all and quit", "Quit without saving", "Cancel"]);
      if (c === "Cancel" || !c) return;
      if (c === "Save all and quit" && !(await saveAll())) return;
      for (const b of S.bufs.values()) b.dirty = false;
      getCurrentWindow().destroy();
    });
  } catch {}

  const args = await invoke("startup_args").catch(() => null);
  const used = args && args.argv.length ? await handleArgs(args) : false;
  if (!used && prefs.last && winLabel === "main") await openFolder(prefs.last);
  booted = true;
  for (const a of pendingArgs.splice(0)) await handleArgs(a);
  if (!S.active) focusZone("editor");
}
boot();
