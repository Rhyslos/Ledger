// Settings: stored as settings.json in the app's config folder and shown as a
// page in a tab (Ctrl+P). Everything on the page works from the keyboard.
import { invoke } from "@tauri-apps/api/core";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { keyString, showKey } from "./keys.js";
import { esc } from "./ansi.js";
import { parseSdks, parseRuntimes, parseWorkloads, globalJsonProblem } from "./dotnetsdk.js";
import { appLocalDataDir } from "@tauri-apps/api/path";
import { CAS_OWN, pickCas, carryOverOldSettings, casVersion, casOffer, findCasRelease, CAS_GET, CAS_COLOUR_SETS, casPreviewHtml, CAS_PREVIEW_CODE } from "./cas.js";

export const DEFAULTS = {
  theme: "system",
  fontSize: 14,
  fontFamily: "",
  uiFont: "",
  uiSize: 14,
  statusBar: "bottom",
  codeColours: "quiet",
  fileIcons: true,
  previewTabs: true,
  wordWrap: false,
  markdownWrap: true, // Markdown files wrap whatever wordWrap says
  markdownOpen: "editor", // how Markdown files open: "editor", "preview" or "side"
  bracketColors: true,
  indentGuides: true,
  stickyScroll: true,
  colourSwatches: true,
  overviewRuler: true,
  minimap: true,
  minimapOverlay: "always", // or "mouse-over"
  localHistory: true,
  smoothCaret: true,
  cursorStyle: "line",
  smoothScroll: true,
  codeLens: true,
  gitGutter: true,
  gitBlame: true,
  dependencyHints: true,
  inlayHints: true,
  tabSize: 4,
  detectIndent: true,
  followActive: true,
  semanticColours: "csharp",
  symbolHighlight: true,
  formatOnSave: false,
  webFormatter: "prettier",
  emmet: true,
  tabAccepts: true, // Tab takes the highlighted autocomplete suggestion (Enter always does)
  autoSave: "off",
  rustAnalyzer: "rust-analyzer",
  rustCheck: "check",
  csharpKind: "csharp-ls", // csharp-ls, roslyn (Microsoft's), or custom (csharpServer + csharpArgs)
  csharpServer: "csharp-ls",
  csharpArgs: "",
  godot: "",
  lust: "lust",
  cas: "", // empty: the cas.exe Ledger installed, else cas on PATH
  casFormatOnSave: false, // Settings › Cas: lay out .cas files with cas format when saving
  casReloadOnSave: true, // Settings › Cas: saving a .cas file puts the new code into the game running from Ledger
  casTyping: true, // Settings › Cas: Cas's mistakes shown as you type (from cas info), not only on save
  casColours: "cas", // Settings › Cas › Colours: "cas" (Cas's own), "lust" (Lust's) or "mix"
  lua: "lua",
  luaVersion: "Lua 5.4",
  luaServer: "",
  terminalShell: "",
  browser: "default",
  browserPath: "",
  livePort: 5500,
  liveLan: false, // Go Live and dev servers listen on the Wi-Fi too, for a phone
  autoUpdate: true,
  updateOnStart: true, // the small window that checks before Ledger opens (read by splash.rs)
  debugRust: "",
  debugCsharp: "",
  debugBreakOn: "unhandled", // never | unhandled | all
  dotnetRestoreOnOpen: true,
  dotnetToolRestore: true,
  keys: {},
};

export const settings = structuredClone(DEFAULTS);
// Lust's installer, the newest from its releases (alphas are pre-releases, so not GitHub's
// "latest"), run quietly: it installs for this user, with no administrator needed.
const LUST_SETUP = [
  "$ErrorActionPreference = 'Stop'",
  "$list = Invoke-RestMethod 'https://api.github.com/repos/Rhyslos/Lust/releases?per_page=20' -Headers @{ 'User-Agent' = 'ledger' }",
  "$asset = $list | ForEach-Object { $_.assets } | Where-Object { $_.name -eq 'lust-setup.exe' } | Select-Object -First 1",
  "if (-not $asset) { throw 'No Lust installer was found on github.com/Rhyslos/Lust.' }",
  "$file = Join-Path $env:TEMP 'lust-setup.exe'",
  "Write-Host ('Downloading ' + $asset.browser_download_url)",
  "Invoke-WebRequest $asset.browser_download_url -OutFile $file -UseBasicParsing",
  "Write-Host 'Installing Lust...'",
  "$p = Start-Process $file -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART' -Wait -PassThru",
  "exit $p.ExitCode",
].join("; ");

let ctx = null; // { keymap, apply(key), runTask(program, args, label), toast, restartServer(id), appName }
let recording = null;
let filter = "";
let saveT = null;
let tools = {};
let exe = "";

export const isRecording = () => !!recording;

/** strict: throw on a broken file instead of ignoring it (used after editing settings.json). */
export async function loadSettings(strict = false) {
  try {
    const raw = await invoke("settings_read");
    if (raw) {
      const parsed = JSON.parse(raw);
      if (strict) { for (const k of Object.keys(settings)) delete settings[k]; Object.assign(settings, structuredClone(DEFAULTS)); }
      Object.assign(settings, parsed);
      // Settings saved while the language was called Veer, read once into Cas's (cas.js says how).
      const carried = carryOverOldSettings(parsed);
      if (Object.keys(carried).length) {
        Object.assign(settings, carried);
        for (const k of Object.keys(carried)) changed.add(k);
        save();
      }
    }
  } catch (e) { if (strict) throw e; }
  settings.keys = settings.keys || {};
  return settings;
}

// Only the keys this window changed are written over what's in the file, so
// two windows changing different settings don't undo each other.
const changed = new Set();
function save(all) {
  if (all) for (const k of Object.keys(settings)) changed.add(k);
  clearTimeout(saveT);
  saveT = setTimeout(async () => {
    // What's in the file now (another window may have changed it); if it doesn't read (a mistake
    // typed into settings.json), this window's settings instead, and the broken file is kept as
    // settings.json.bak by the backend.
    let onDisk = {};
    try { onDisk = JSON.parse((await invoke("settings_read")) || "{}"); }
    catch { onDisk = structuredClone(settings); ctx?.toast("settings.json had a mistake in it, so Ledger kept it as settings.json.bak and saved your settings fresh.", 7000); }
    for (const k of changed) onDisk[k] = settings[k];
    changed.clear();
    invoke("settings_write", { json: JSON.stringify({ ...structuredClone(DEFAULTS), ...onDisk }, null, 2) }).then(() => ctx?.saved?.(), (e) => ctx?.toast("Couldn't save settings: " + e));
  }, 250);
}

export function setSetting(key, value) {
  settings[key] = value;
  changed.add(key);
  save();
  ctx?.apply(key);
}

export function initSettings(c) { ctx = c; }

// Languages Ledger can install with winget (built into Windows 10 and 11).
// `cmd` is what's checked to see whether it's there already.
export const INSTALLS = {
  node: { name: "Node.js", cmd: "node", id: "OpenJS.NodeJS.LTS", note: "Runs JavaScript, npm, React, Vite and Tailwind." },
  lua: { name: "Lua", cmd: "lua", id: "DEVCOM.Lua", note: "Runs .lua files." },
  luals: { name: "Lua language server", cmd: "lua-language-server", id: "LuaLS.lua-language-server", note: "Completions, errors, hover help and go-to-definition in .lua files." },
  rust: { name: "Rust", cmd: "cargo", id: "Rustlang.Rustup", note: "Also needs the Visual Studio C++ build tools; rustup tells you if they're missing." },
  dotnet: { name: ".NET SDK", cmd: "dotnet", id: "Microsoft.DotNet.SDK.10", note: "C# and Godot .NET projects." },
  git: { name: "Git", cmd: "git", id: "Git.Git", note: "Source control, cloning and pushing." },
};
// Which install a program belongs to, for "X isn't installed" on Run.
export const INSTALL_FOR = { node: "node", npm: "node", npx: "node", lua: "lua", cargo: "rust", dotnet: "dotnet", git: "git" };

/** Installs a language with winget, then makes Ledger see it. done(ok) after. */
export function installTool(key, done) {
  const t = INSTALLS[key];
  ctx.toast(`Installing ${t.name}. Windows may ask for permission.`, 5000);
  // `winget install` also upgrades an installed copy, and unlike `winget upgrade` it works when a different
  // major version is there (.NET 8 installed, .NET 10 wanted). winget also exits with an error code for
  // "already installed" and "no newer version", so the result is judged by looking for the tool afterwards.
  const after = async () => {
    await invoke("refresh_path").catch(() => {});
    await refreshTools();
    const ok = key === "dotnet" ? hasSdk(10) : !!tools[key];
    if (ok) ctx.toast(`${t.name} is ready.`);
    done?.(ok);
  };
  ctx.runTask("winget", ["install", "--id", t.id, "-e", "--source", "winget", "--accept-source-agreements", "--accept-package-agreements"], "Installing " + t.name, after, after);
}

const hasSdk = (major) => (tools.sdks || []).some((v) => parseInt(v, 10) >= major);
const hasMajor = (major) => (tools.sdks || []).some((v) => parseInt(v, 10) === major);

/** Installs the .NET SDK of one major version (8, 9, 10…) with winget, side by side with the others. */
export function installSdk(major, done) {
  ctx.toast(`Installing the .NET ${major} SDK. Windows may ask for permission.`, 5000);
  const after = async () => {
    await invoke("refresh_path").catch(() => {});
    await refreshTools();
    if (hasMajor(major)) ctx.toast(`The .NET ${major} SDK is ready.`);
    done?.(hasMajor(major));
  };
  ctx.runTask("winget", ["install", "--id", `Microsoft.DotNet.SDK.${major}`, "-e", "--source", "winget", "--accept-source-agreements", "--accept-package-agreements"], `Installing the .NET ${major} SDK`, after, after);
}
// maui shows as maui-windows (and maui-android…) once installed.
const hasWorkload = (id) => (tools.workloads || []).some((w) => w === id || w.startsWith(id + "-"));
const WORKLOADS = [["maui", ".NET MAUI (Android, iOS, Mac and Windows apps)"], ["wasm-tools", "WebAssembly build tools (Blazor WebAssembly AOT)"], ["android", "Android"], ["ios", "iOS"]];

// The browser Ledger opens web pages in (HTML files now, Live Server later).
const BROWSERS = { chrome: "chrome.exe", edge: "msedge.exe", firefox: "firefox.exe", brave: "brave.exe" };
/** The browser picked in Settings › Web, as the program to open links with (none: Windows' own). */
export const browserApp = () => (settings.browser === "custom" ? settings.browserPath.trim() || undefined : BROWSERS[settings.browser]);
export function openInBrowser(url) {
  return openUrl(url, browserApp());
}

export const refreshSettingsTools = () => refreshTools();

// Cas: Settings › Cas's path when one is set; otherwise a cas.exe Ledger installed in its own
// data folder (Install Cas in Settings › Cas puts it there); otherwise cas on PATH.
let casOwn = null;
export async function findCas() {
  try {
    const p = (await appLocalDataDir()).replace(/\\/g, "/").replace(/\/$/, "") + "/" + CAS_OWN(navigator.userAgent.includes("Windows"));
    casOwn = (await invoke("file_stats", { paths: [p] }))[0] != null ? p : null;
  } catch { casOwn = null; }
  return casOwn;
}
export const casProgram = () => pickCas(settings.cas, casOwn);

// The newest Cas release, looked up once when Settings first opens (and again by Install,
// Update or Look again): { version, zip, zipUrl, sha256 }, or { error } saying why there's none.
let casRelease = null;
let casLooked = false;
const onWindows = () => navigator.userAgent.includes("Windows");
async function lookForCas() {
  casLooked = true;
  try { casRelease = await findCasRelease((url) => invoke("http_get", { url }), onWindows()); }
  catch (e) { casRelease = { error: e.message || String(e) }; }
  return casRelease;
}

/**
 * Install Cas and Update Cas: the newest release's zip for this computer, checked against its
 * SHA256SUMS, with cas.exe swapped into Ledger's own folder by the backend. Not while Cas is
 * running (a program or the tests). `step(text)` shows how it's going.
 */
async function installCas(step) {
  if (ctx.casBusy?.()) throw new Error(CAS_GET.busy);
  step("Looking for the newest Cas…");
  const r = await lookForCas();
  if (r.error) throw new Error(r.error);
  step(`Downloading Cas ${r.version}…`);
  await invoke("install_cas", { url: r.zipUrl, sha256: r.sha256 }).catch((e) => { throw new Error(String(e)); });
  // A path set by hand would hide the copy just installed: use the installed one, as Install Lust does.
  if (String(settings.cas ?? "").trim()) setSetting("cas", "");
  await findCas();
  return r.version;
}

async function refreshTools() {
  const names = { ef: "dotnet-ef", roslyn: "roslyn-language-server", cargo: "cargo", ra: settings.rustAnalyzer || "rust-analyzer", dotnet: "dotnet", cs: settings.csharpServer || "csharp-ls", godot: settings.godot, git: "git", lust: settings.lust || "lust", lua: settings.lua || "lua", node: "node", rust: "cargo", tsls: "typescript-language-server", htmlls: "vscode-html-language-server", luals: settings.luaServer || "lua-language-server" };
  const out = {};
  // The newest Cas release, asked of GitHub the first time only, alongside the rest.
  const looking = casLooked ? null : lookForCas();
  await Promise.all(Object.entries(names).map(async ([k, n]) => { out[k] = n ? await invoke("tool_info", { name: n }).catch(() => null) : null; }));
  out.lldb = await ctx.debuggerFor?.("rust").catch(() => null);
  out.netcoredbg = await ctx.debuggerFor?.("csharp").catch(() => null);
  // Which .NET SDKs are installed ("10.0.100 [C:\\Program Files\\dotnet\\sdk]" per line): csharp-ls needs 10.
  // "Lust 2.0.0-alpha.17", shown in Settings › Lust.
  await findCas();
  out.cas = await invoke("tool_info", { name: casProgram() }).catch(() => null);
  out.casVersion = out.cas ? ((await invoke("run_capture", { cwd: ".", program: casProgram(), args: ["--version"] }).catch(() => null))?.out || "").trim() : "";
  out.lustVersion = out.lust ? ((await invoke("run_capture", { cwd: ".", program: settings.lust || "lust", args: ["version"] }).catch(() => null))?.out || "").trim() : "";
  out.shellMenu = await invoke("shell_menu_state").catch(() => false);
  out.tsserver = await invoke("global_tsserver").catch(() => null);
  out.sdks = []; out.runtimes = []; out.globalJson = null;
  out.workloads = tools.workloads || null; // listed when asked: dotnet workload list takes a few seconds
  if (out.dotnet) {
    const [r, rt] = await Promise.all(["--list-sdks", "--list-runtimes"].map((a) => invoke("run_capture", { cwd: ".", program: "dotnet", args: [a] }).catch(() => null)));
    out.sdks = parseSdks(r?.out);
    out.runtimes = parseRuntimes(rt?.out);
  }
  // The open folder's global.json can pin an SDK that isn't installed.
  const root = ctx.root?.();
  if (root) {
    const gj = await invoke("read_file", { path: root + "/global.json" }).catch(() => null);
    if (gj != null) out.globalJson = globalJsonProblem(gj, out.sdks);
  }
  await looking;
  tools = out;
  try { exe = await invoke("exe_path"); } catch {}
}

// ---------- page ----------
// Settings › Cas's install line: the newest release, and Install or Update when there's one to get.
let casStep = ""; // "Downloading Cas 0.9.0…" while installing
let casProblem = ""; // what went wrong with the last install, shown until the next try
function casRow() {
  if (casStep) return `<div class="bar"><button class="btn" disabled>${esc(casStep)}</button></div>`;
  const newest = casRelease && !casRelease.error ? casRelease.version : "";
  const offer = casOffer(!!tools.cas, casVersion(tools.casVersion), newest);
  const note = casProblem ? `<span class="bad">${esc(casProblem)}</span>` : !casLooked ? "" : newest ? (offer === "update" ? `Cas ${esc(newest)} is out.` : offer === "install" ? `The newest is Cas ${esc(newest)}.` : `Cas ${esc(newest)} is the newest.`) : esc(casRelease?.error || "");
  const btn = offer ? `<button class="btn" data-act="cas-install">${offer === "update" ? "Update Cas" : "Install Cas"}</button>` : "";
  return `<div class="bar">${btn}<button class="btn" data-act="cas-look">Look again</button></div>${note ? `<div class="tool">${note}</div>` : ""}`;
}
// A few lines of Cas under Settings › Cas › Colours, coloured as the editor colours them, so they
// change with the setting (they read the same --cas-* colours).
const CAS_PREVIEW = `<pre class="cas-preview" aria-hidden="true">${casPreviewHtml(CAS_PREVIEW_CODE)}</pre>`;
const row = (label, control, hint = "", id = "") =>
  `<div class="srow"><label class="sl"${id ? ` for="${id}"` : ""}>${label}</label><div class="sc">${control}${hint ? `<div class="hint">${hint}</div>` : ""}</div></div>`;
const select = (id, key, opts) =>
  `<select id="${id}" data-set="${key}">${opts.map(([v, l]) => `<option value="${esc(v)}"${String(settings[key]) === String(v) ? " selected" : ""}>${esc(l)}</option>`).join("")}</select>`;
const check = (id, key, label) => `<label class="chk"><input type="checkbox" id="${id}" data-set="${key}"${settings[key] ? " checked" : ""}> ${label}</label>`;
const text = (id, key, ph = "", type = "text", extra = "") => `<input type="${type}" id="${id}" data-set="${key}" value="${esc(settings[key] ?? "")}" placeholder="${esc(ph)}" spellcheck="false" ${extra}>`;
const found = (p, missing) => (p ? `<span class="ok">Found</span> <code>${esc(p)}</code>` : `<span class="bad">Not found.</span> ${missing}`);
const copyRow = (label, value) =>
  `<div class="copyrow"><span class="k">${label}</span><code>${esc(value)}</code><button class="btn" data-copy="${esc(value)}">Copy</button></div>`;

// The search box at the top: hides the rows (and shortcut lines) that don't mention what you typed.
let find = "";
export function applySettingsFind(root) {
  // Every word has to be there, in any order ("tab size", "size tab"; colour and color both work).
  const norm = (t) => t.toLowerCase().replace(/colou?r/g, "colour color");
  const words = find.trim().toLowerCase().split(/\s+/).filter(Boolean).map((w) => w.replace(/^color/, "colour"));
  const q = words.length > 0;
  const has = (t) => { const x = norm(t); return words.every((w) => x.includes(w)); };
  let any = false;
  for (const sec of root.querySelectorAll(".settings > section")) {
    const head = sec.querySelector("h2")?.textContent || "";
    const all = !q || has(head);
    let shown = 0;
    for (const r of sec.querySelectorAll(".srow, .krow, .copyrow")) { const on = all || has(head + " " + r.textContent); r.hidden = !on; if (on) shown++; }
    sec.hidden = !all && !shown;
    if (!sec.hidden) any = true;
  }
  const none = root.querySelector(".sfind-none");
  if (none) none.hidden = any;
}

export function settingsHtml() {
  const km = ctx.keymap;
  const flags = "{project} --goto {file}:{line}:{col}";
  const csFlags = "{project} --goto0 {file}:{line}:{col}"; // Godot's C# setting counts lines from 0
  const q = filter.trim().toLowerCase();
  const cmds = km.list().filter((c) => !c.hidden && (!q || c.title.toLowerCase().includes(q) || km.keysFor(c.id).join(" ").toLowerCase().includes(q)));
  return `<div class="wi settings">
        <h1>Settings</h1>
    <p class="lede">Changes apply right away. Tab moves between fields; Ctrl+W closes this page.</p>
    <input type="search" id="sFind" class="sfind" placeholder="Search settings and shortcuts" value="${esc(find)}" aria-label="Search settings" spellcheck="false">
    <p class="hint sfind-none" hidden>No setting matches that.</p>

    <section aria-labelledby="sAppear"><h2 id="sAppear">Appearance</h2>
      ${row("Theme", select("sTheme", "theme", [["system", "Match Windows"], ["light", "Light"], ["dark", "Dark"]]), "", "sTheme")}
      ${row("Editor font size", text("sFont", "fontSize", "14", "number", 'min="9" max="32" step="0.5"'), "Ctrl + and Ctrl - change it too; Ctrl 0 resets.", "sFont")}
      ${row("Editor font", text("sFamily", "fontFamily", "Default: IBM Plex Mono", "text", 'list="codeFonts"') + `<datalist id="codeFonts">${["Noto Sans Mono", "Noto Sans", "Cascadia Code", "Consolas", "JetBrains Mono", "Fira Code"].map((f) => `<option value="${f}">`).join("")}</datalist>`, "Pick one or type any installed font. Fonts made for code (Mono) keep columns lined up. Leave empty for the default.", "sFamily")}
      ${row("Interface font", text("sUiFont", "uiFont", "Default: IBM Plex Sans", "text", 'list="uiFonts"') + `<datalist id="uiFonts">${["Noto Sans", "Segoe UI", "Inter", "Arial"].map((f) => `<option value="${f}">`).join("")}</datalist>`, "The menus, tabs, side bar and settings. Pick one or type any installed font. Leave empty for the default.", "sUiFont")}
      ${row("Interface text size", text("sUi", "uiSize", "14", "number", 'min="11" max="20" step="0.5"'), "", "sUi")}
      ${row("Code colours", select("sCode", "codeColours", [["quiet", "Quiet (a few colours)"], ["colourful", "Colourful"]]), "Quiet keeps code calm: keywords in red, classes in blue, types in a soft green, values in gold and constants in teal, with the rest plain. Lust files are always quiet.", "sCode")}
      ${row("File icons", check("sFileIcons", "fileIcons", "An icon for each kind of file (JavaScript, C#, package.json…) in the explorer, tabs and lists"), "Icons from the Material Icon Theme. Off shows the coloured dots instead.")}
      ${row("Status bar", select("sStatus", "statusBar", [["bottom", "Along the bottom"], ["top", "Along the top"]]), "The bar with Run, Build, problems and the cursor position.", "sStatus")}
    </section>

    <section aria-labelledby="sEdit"><h2 id="sEdit">Editing</h2>
      ${row("Tab size", select("sTab", "tabSize", [[2, "2 spaces"], [4, "4 spaces"], [8, "8 spaces"]]), "For new files, and files that don't show how they're indented.", "sTab")}
      ${row("Indentation", check("sDetIndent", "detectIndent", "Indent each file the way it already is (2 spaces, 4, tabs); the status bar shows it, click it to change"))}
      ${row("Wrapping", check("sWrap", "wordWrap", "Wrap long lines") + check("sMdWrap", "markdownWrap", "Wrap long lines in Markdown files"), "Alt+Z turns it on and off from anywhere (for Markdown files when one is in front).")}
      ${row("Markdown", select("sMdOpen", "markdownOpen", [["editor", "Open Markdown files in the editor"], ["preview", "Open Markdown files as the preview"], ["side", "Open Markdown files with the preview beside them"]]), "Ctrl+Shift+V shows only the preview, Ctrl+Alt+V shows it beside the editor. Double-click the preview to edit there.", "sMdOpen")}
      ${row("Type hints", check("sHints", "inlayHints", "Show the types and parameter names the language server works out, in grey"), "They aren't part of your file. Rust, C#, TypeScript and Lua send them.")}
      ${row("Formatting", check("sFmt", "formatOnSave", "Format files when saving (Prettier for web files, the language server for the rest)"), "Cas files have their own switch, in Settings › Cas.")}
      ${row("Web formatting", select("sWebFmt", "webFormatter", [["prettier", "Prettier"], ["server", "The language servers"]]), "Prettier formats JavaScript, TypeScript, HTML, CSS, JSON, Markdown and YAML: the project's own Prettier when it has one (in a trusted folder), otherwise the one built into Ledger, with your .prettierrc either way.", "sWebFmt")}
      ${row("Suggestions", check("sTabAccepts", "tabAccepts", "Tab takes the highlighted suggestion"), "Enter takes it too. With this off, Tab always indents.")}
      ${row("Emmet", check("sEmmet", "emmet", "Expand Emmet abbreviations with Tab in HTML, JSX and CSS (ul>li*3, div.card, m10, df…)"))}
      ${row("Preview tabs", check("sPreview", "previewTabs", "Clicking through files in the explorer reuses one tab"), "The file shows in a tab in italics, and the next file you click takes its place. Editing, saving, double-clicking or pinning it (right-click the tab) keeps it open.")}
      ${row("Explorer", check("sFollow", "followActive", "Show the open file in the explorer, opening the folders it's in"), "Ctrl Shift R does it once when this is off.")}
      ${row("Auto save", select("sAuto", "autoSave", [["off", "Off"], ["delay", "A second after typing stops"], ["focus", "When switching tabs or apps"]]), "", "sAuto")}
      ${row("Colours from the language server", select("sSem", "semanticColours", [["csharp", "C# files"], ["all", "Every language that has them"], ["off", "Off"]]), "The language server knows what each name is: a type, a method, a property, a constant. With this on, they're coloured by what they are, not just by how they look.", "sSem")}
      ${row("Same symbol", check("sSymHl", "symbolHighlight", "Mark the other uses of the name under the cursor"), "Where the language server can tell what the name is: the same variable or method, not just the same word.")}
      ${row("Brackets", check("sBr", "bracketColors", "Colour matching bracket pairs by depth"))}
      ${row("Indentation", check("sIg", "indentGuides", "Show indent guides"))}
      ${row("Sticky scroll", check("sSticky", "stickyScroll", "Keep the lines that open the current block (fn, impl, class…) pinned at the top while scrolling"))}
      ${row("Local history", check("sHist", "localHistory", "Keep a copy of every save (the last 50 per file, in Ledger's own folder) so you can go back to an earlier version"))}
      ${row("Overview ruler", check("sOv", "overviewRuler", "Mark errors, warnings, search matches, Git changes and bookmarks along the scrollbar"))}
      ${row("Minimap", check("sMini", "minimap", "Show a small picture of the whole file at the right edge (click or drag it to move)") + `<div class="bar">${select("sMiniOv", "minimapOverlay", [["always", "Always shade what's on screen"], ["mouse-over", "Shade what's on screen when pointed at"]])}</div>`, "Ctrl Shift P › View: show or hide the minimap.", "sMini")}
      ${row("Colours", check("sSw", "colourSwatches", "Show a swatch before colours in code (#hex, rgb(), hsl(), Godot's Color()); click it to pick a colour"))}
      ${row("Cursor", select("sCursor", "cursorStyle", [["line", "Line"], ["block", "Block"], ["underline", "Underline"]]), "", "sCursor")}
      ${row("Smooth cursor", check("sSmoothCaret", "smoothCaret", "The cursor fades in and out, and glides when it moves"))}
      ${row("Smooth scrolling", check("sSmoothScroll", "smoothScroll", "Ease each mouse wheel step instead of jumping"), "Touchpads already scroll smoothly, so they're left as they are.")}
      ${row("Run and Debug links", check("sLens", "codeLens", "Show ▶ Run test and Debug above tests and main functions"))}
      ${row("Git", check("sGitGutter", "gitGutter", "Mark changed lines next to the line numbers"))}
      ${row("Blame", check("sGitBlame", "gitBlame", "Show who last changed the cursor's line, and when, faintly at its end"))}
      ${row("Dependencies", check("sDeps", "dependencyHints", "In Cargo.toml and .csproj files, show the newest version of each package (looked up on crates.io and nuget.org)"))}
      ${row("Snippets", `<div class="bar"><button class="btn" data-act="snippets">Edit snippets</button></div>`, "Your own snippets for each language, in snippets.json. They show up in completions by their prefix.")}
    </section>

    <section aria-labelledby="sTerm"><h2 id="sTerm">Terminal</h2>
      ${row("Shell", text("sShell", "terminalShell", "PowerShell (pwsh if it's installed)"), "The program a new terminal runs, like cmd.exe, pwsh.exe or a full path to Git Bash. Leave empty for PowerShell. Ctrl+` opens a terminal.", "sShell")}
    </section>

    <section aria-labelledby="sInst"><h2 id="sInst">Languages</h2>
      <p class="hint">Ledger installs these with winget, which comes with Windows (the web language servers with npm, Lust with cargo). Run also offers to install whatever a project needs.</p>
      ${row("Web servers", `<div class="tool">JavaScript and TypeScript: ${found(tools.tsls, "")}</div>${tools.tsls && !tools.tsserver ? `<div class="tool"><span class="bad">TypeScript's editor server (tsserver) isn't installed. TypeScript 7 doesn't have one, so the button below adds TypeScript 6 next to it for the editor.</span></div>` : ""}<div class="tool">HTML, CSS and JSON: ${found(tools.htmlls, "")}</div><div class="bar"><button class="btn" data-act="tsls-install">${tools.tsls && tools.htmlls ? "Update" : "Install"} the web language servers</button><button class="btn" data-act="restart-web">Restart</button></div>`, "Completions, errors, hover help and go-to-definition for JavaScript, TypeScript, React, HTML, CSS and JSON (package.json, tsconfig and other config files are checked against their schemas). Installed with npm, so Node.js comes first. Tailwind classes complete on their own in any project that uses Tailwind.")}
      ${Object.entries(INSTALLS).map(([k, t]) => {
        // .NET: an older SDK counts as found, but the C# server needs 10, so say so and offer that one.
        const need10 = k === "dotnet" && tools.dotnet && !hasSdk(10);
        const sdks = k === "dotnet" && tools.sdks?.length ? `<div class="tool">SDKs: ${esc(tools.sdks.join(", "))}${need10 ? ' · <span class="bad">no .NET 10, which the C# language server needs</span>' : ""}</div>` : "";
        const label = need10 ? "Install the .NET 10 SDK" : `${tools[k] ? "Update" : "Install"} ${esc(t.name)}`;
        return row(esc(t.name), `<div class="tool">${found(tools[k], "")}</div>${sdks}<div class="bar"><button class="btn" data-act="install" data-tool="${k}">${label}</button></div>`, esc(t.note));
      }).join("")}
    </section>

    <section aria-labelledby="sWin"><h2 id="sWin">Windows</h2>
      ${row("Explorer menu", `<div class="tool">${tools.shellMenu ? '<span class="ok">On</span> · right-click a file, a folder, or inside a folder' : "Off"}</div><div class="bar"><button class="btn" data-act="shell-menu">${tools.shellMenu ? "Remove" : "Add"} “Open with Ledger”</button></div>`, "Puts “Open with Ledger” in File Explorer's right-click menu, like “Open with Code”. On Windows 11 it's under Show more options (Shift+F10 or Shift+right-click opens that menu straight away).")}
    </section>

    <section aria-labelledby="sUpd"><h2 id="sUpd">Updates</h2>
      ${row("Updates", check("sUpdStart", "updateOnStart", "Check before Ledger opens, and ask whether to update first") + check("sAutoUpd", "autoUpdate", "Otherwise, check once Ledger is open and download it in the background") + `<div class="bar"><button class="btn" data-act="update-check">Check now</button></div>`, "When one is ready, Restart to update appears in the status bar. Nothing installs until you click it.")}
    </section>

    <section aria-labelledby="sWeb"><h2 id="sWeb">Web</h2>
      ${row("Browser", select("sBrowser", "browser", [["default", "Windows default"], ["chrome", "Google Chrome"], ["edge", "Microsoft Edge"], ["firefox", "Firefox"], ["brave", "Brave"], ["custom", "Another program…"]]), "Where Run and Live Server open pages.", "sBrowser")}
      ${row("Browser program", text("sBrowserPath", "browserPath", "C:\\Program Files\\Vivaldi\\Application\\vivaldi.exe"), "Used when Browser is set to Another program. A name on PATH or a full path.", "sBrowserPath")}
      ${row("Live Server port", text("sLivePort", "livePort", "5500", "number", 'min="1024" max="65535"'), "Go Live in the status bar serves the open folder here and reloads the browser when you save. If the port is busy, the next free one is used.", "sLivePort")}
      ${row("Your phone", check("sLiveLan", "liveLan", "Share on my Wi-Fi"), "Lets a phone or tablet on the same Wi-Fi open Go Live's pages and your dev server (Vite, Next.js and the like), with a QR code to scan. Only devices on the same network can connect; nothing is opened to the internet. On a public Wi-Fi, others on it could connect too, so leave it off there. The first time, Windows may ask whether Ledger may use networks: choose Private networks only.", "sLiveLan")}
    </section>

    <section aria-labelledby="sDbg"><h2 id="sDbg">Debugging</h2>
      ${row("Rust debugger", text("sDbgRs", "debugRust", "Downloaded codelldb") + `<div class="tool">${found(tools.lldb, "Not installed yet.")}</div><div class="bar"><button class="btn" data-act="dbg-install-rust">Download codelldb</button></div>`, "Leave empty to use the one Ledger downloads (about 40 MB, from github.com/vadimcn/codelldb).", "sDbgRs")}
      ${row("C# and Godot debugger", text("sDbgCs", "debugCsharp", "Downloaded netcoredbg") + `<div class="tool">${found(tools.netcoredbg, "Not installed yet.")}</div><div class="bar"><button class="btn" data-act="dbg-install-csharp">Download netcoredbg</button></div>`, "Leave empty to use the one Ledger downloads (about 10 MB, from github.com/Samsung/netcoredbg).", "sDbgCs")}
      ${row("Pause on exceptions", select("sDbgBreak", "debugBreakOn", [["unhandled", "When nothing catches them (and on Rust panics and Cas problems)"], ["all", "Whenever one is thrown"], ["never", "Never"]]), "While debugging. Also in the command palette: Debug: pause on exceptions. Cas pauses on a problem that's about to stop a piece of code (one a try doesn't catch), unless this is Never; then the problem only shows in the output, as with Run.", "sDbgBreak")}
      ${row("Cas debugger", '<div class="tool">Cas debugs its own files: <code>cas run --debug</code> (Settings › Cas). Nothing else to install.</div>', "")}
    </section>

    <section aria-labelledby="sRust"><h2 id="sRust">Rust</h2>
      ${row("cargo", `<div class="tool">${found(tools.cargo, 'Install Rust from <a href="https://rustup.rs" target="_blank">rustup.rs</a>.')}</div>`)}
      ${row("rust-analyzer", text("sRa", "rustAnalyzer", "rust-analyzer") + `<div class="tool">${found(tools.ra, "")}</div><div class="bar"><button class="btn" data-act="ra-install">Install rust-analyzer and rust-src</button><button class="btn" data-act="restart-rust">Restart</button></div>`, "A name on PATH or a full path to the program.", "sRa")}
      ${row("Check on save", select("sCheck", "rustCheck", [["check", "cargo check"], ["clippy", "cargo clippy"]]), "What rust-analyzer runs for errors after you save.", "sCheck")}
    </section>

    <section aria-labelledby="sCs"><h2 id="sCs">C# and .NET</h2>
      ${row("dotnet", `<div class="tool">${found(tools.dotnet, 'Install a .NET SDK with a button below, or from <a href="https://dotnet.microsoft.com/download" target="_blank">dotnet.microsoft.com</a>.')}</div>
        ${tools.sdks?.length ? `<div class="tool">SDKs: ${esc(tools.sdks.join(", "))}</div>` : ""}
        ${(tools.runtimes || []).map((r) => `<div class="tool">${esc(r.name.replace(/^Microsoft\./, "").replace(/\.App$/, ""))} runtime: ${esc(r.versions.join(", "))}</div>`).join("")}
        ${tools.globalJson ? `<div class="tool"><span class="bad">${esc(tools.globalJson.message)}</span></div>` : ""}
        <div class="bar">${[...new Set([...(tools.globalJson && tools.globalJson.major >= 6 && !hasMajor(tools.globalJson.major) ? [tools.globalJson.major] : []), 10, 9, 8])].map((m) => `<button class="btn" data-act="sdk-install" data-major="${m}">${hasMajor(m) ? "Update" : "Install"} the .NET ${m} SDK</button>`).join("")}</div>`,
        "SDKs install side by side with winget. A project uses the newest one unless its global.json pins a version.")}
      ${row("Workloads", `<div class="tool">${tools.workloads ? (tools.workloads.length ? "Installed: " + esc(tools.workloads.join(", ")) : "None installed.") : "Not checked yet."}</div><div class="bar"><button class="btn" data-act="workloads-list">${tools.workloads ? "Check again" : "Check"}</button>${WORKLOADS.map(([id, l]) => `<button class="btn" data-act="workload-install" data-id="${id}" title="${esc(l)}">${hasWorkload(id) ? "Update" : "Install"} ${esc(id)}</button>`).join("")}</div>`,
        "Extra parts of the SDK for some kinds of project: MAUI apps, Android, iOS, and WebAssembly ahead-of-time builds. Installing one may need Ledger to be run as administrator when .NET is in Program Files.")}
      ${row("Entity Framework tool", `<div class="tool">${found(tools.ef, "Not installed yet.")}</div><div class="bar"><button class="btn" data-act="ef-install">${tools.ef ? "Update" : "Install"} dotnet-ef</button></div>`, "Migrations and database updates for EF Core projects (the EF Core commands in the command palette).")}
      ${row("Opening a folder", check("sDnRestore", "dotnetRestoreOnOpen", "Restore NuGet packages (dotnet restore) when a trusted folder with .NET projects opens") + check("sDnTools", "dotnetToolRestore", "Offer to restore the project's own tools (.config/dotnet-tools.json)"), "So the language server and the first build find every package.")}
      ${row("Language server", select("sCsKind", "csharpKind", [["csharp-ls", "csharp-ls (small and quick)"], ["roslyn", "Roslyn (Microsoft's, as in VS Code)"], ["custom", "Another server…"]]) + `<div class="tool">${settings.csharpKind === "roslyn" ? found(tools.roslyn, "Not installed yet.") : settings.csharpKind === "custom" ? found(tools.cs, "") : found(tools.cs, "Not installed yet.")}</div><div class="bar">${settings.csharpKind === "custom" ? "" : `<button class="btn" data-act="cs-install">${(settings.csharpKind === "roslyn" ? tools.roslyn : tools.cs) ? "Update" : "Install"} ${settings.csharpKind === "roslyn" ? "Roslyn" : "csharp-ls"}</button>`}<button class="btn" data-act="restart-csharp">Restart</button></div>`, "Both give completions, errors, fixes, rename and the rest, and need the .NET 10 runtime (the .NET 10 SDK covers it; your projects can target older .NET). Roslyn is the server VS Code's C# extension uses: more fixes and refactors, more analyzers, and it starts slower. csharp-ls is lighter.", "sCsKind")}
      ${settings.csharpKind === "custom" ? row("Server program", text("sCs", "csharpServer", "csharp-ls"), "Any C# server that speaks LSP, for example OmniSharp with the argument -lsp.", "sCs") + row("Server arguments", text("sCsArgs", "csharpArgs", "none"), "Separated by spaces.", "sCsArgs") : ""}
    </section>

    <section aria-labelledby="sLust"><h2 id="sLust">Lust</h2>
      ${row("lust", text("sLustPath", "lust", "lust") + `<div class="tool">${tools.lustVersion ? esc(tools.lustVersion) + " · " : ""}${found(tools.lust, 'Use <b>Install Lust</b> below, or put the full path to lust.exe here.')}</div><div class="bar"><button class="btn" data-act="lust-install">${tools.lust ? "Update" : "Install"} Lust</button></div>`, "On Windows, Install runs Lust's installer from github.com/Rhyslos/Lust and Update runs lust update: both get a ready-made lust.exe, with nothing to compile. Building programs (Build) also needs Rust. Elsewhere, Install builds Lust with Rust. Runs Lust files, .lst and .lsc (Run, Check, Build), and checks them for mistakes when you save. A name on PATH or a full path to lust.exe.", "sLustPath")}
    </section>

    <section aria-labelledby="sCas"><h2 id="sCas">Cas</h2>
      ${row("cas", text("sCasPath", "cas", "Find it for me") + `<div class="tool">${tools.casVersion ? esc(tools.casVersion) + " · " : ""}${found(tools.cas, "Use <b>Install Cas</b> below, or put the full path to cas.exe here.")}</div>${casRow()}`, "Runs Cas files, .cas (Run, Check and the Tests panel), and checks them for mistakes when you save. Install and Update download Cas's ready-made release from github.com/Rhyslos/Cas, check it against the release's checksums, and keep it in Ledger's own folder; nothing is compiled. Leave the path empty and Ledger finds Cas for you: the copy Ledger installed, or else cas on PATH. Or put the full path to cas.exe here. To learn Cas: Ctrl Shift P › Docs: Cas language guide.", "sCasPath")}
      ${row("Colours", select("sCasColours", "casColours", CAS_COLOUR_SETS) + CAS_PREVIEW, "The colours Cas files (.cas) are shown in. <b>Cas</b> is Cas's own: greens for the words that shape a program, blues for states and values. <b>Lust</b> is Lust's colours, as Lust files have them: red for structure, teal states, blue module names, gold values, green comments. <b>Mix</b> is a mix of the two: green structure, gold values, green comments, red types and states. Open files change at once, in light and dark. The Cas guide always shows Cas's own.", "sCasColours")}
      ${row("Mistakes", check("sCasTyping", "casTyping", "Show mistakes while typing"), "Shows Cas's mistakes and hints in Problems and as squiggles a moment after you stop typing, without saving. Only the newest answer is shown, so a line you're still writing doesn't flash red; saving still checks the whole project as before. Turn this off to see mistakes only when you save.")}
      ${row("Formatting", check("sCasFmt", "casFormatOnSave", "Format Cas files when saving"), "Lays out the file the standard Cas way (cas format) each time you save it. Off at first, so nothing moves without you asking; Shift Alt F formats the open file any time. A file with mistakes is left exactly as it is, and the mistakes show in Problems.")}
      ${row("Running game", check("sCasReload", "casReloadOnSave", "Change the running game when you save"), "While a Cas game runs from Ledger (Run or Debug), saving one of its .cas files puts the new code into the game at once, and the game carries on from where it was: its values, modules, timers and saves are kept, and only what you changed runs differently. Code with mistakes isn't put in; the game keeps the code it had. Turn this off to change the game only when you ask, with Ctrl Shift P › Cas: apply changes to the running game.")}
    </section>

    <section aria-labelledby="sLua"><h2 id="sLua">Lua</h2>
      ${row("lua", text("sLuaPath", "lua", "lua") + `<div class="tool">${found(tools.lua, 'Install Lua from <a href="https://luabinaries.sourceforge.net" target="_blank">luabinaries</a> (or <code>winget install DEVCOM.Lua</code>), then put its name or full path here. Some installs call it lua54.exe.')}</div>`, "Runs .lua files with Run (F5). A name on PATH or a full path.", "sLuaPath")}
      ${row("Lua version", select("sLuaVer", "luaVersion", [["Lua 5.4", "Lua 5.4"], ["Lua 5.3", "Lua 5.3"], ["Lua 5.2", "Lua 5.2"], ["Lua 5.1", "Lua 5.1"], ["LuaJIT", "LuaJIT"]]), "Which Lua the language server checks your code against.", "sLuaVer")}
      ${row("Language server", text("sLuaLs", "luaServer", "lua-language-server") + `<div class="tool">${found(tools.luals, "Install it under Languages above.")}</div>`, "Leave empty for the one on PATH, or a full path to lua-language-server.exe.", "sLuaLs")}
    </section>

    <section aria-labelledby="sGodot"><h2 id="sGodot">Godot</h2>
      ${row("Godot program", `<div class="pick">${text("sGodotPath", "godot", "C:\\Godot\\Godot_v4.x-stable_mono_win64.exe")}<button class="btn" data-act="godot-browse">Browse…</button></div><div class="tool">${settings.godot ? found(tools.godot, "That file wasn't found.") : ""}</div>`, "Used by Play. Pick the .NET (mono) build if your project uses C#.", "sGodotPath")}
      <div class="callout">
        <h3>Open scripts from Godot in ${esc(ctx.appName)}</h3>
        <p class="hint">In Godot: <b>Editor › Editor Settings</b>. Turn on <b>Advanced Settings</b> at the top if you can't see these.</p>
        <p class="sub">For C# scripts: <b>Dotnet › Editor</b>. Set <b>External Editor</b> to <b>Custom</b>, then:</p>
        ${copyRow("Custom Exec Path", exe || "(the path to " + ctx.appName + ".exe)")}
        ${copyRow("Custom Exec Path Args", csFlags)}
        <p class="sub">For GDScript and other text files: <b>Text Editor › External</b>. Turn on <b>Use External Editor</b>, then:</p>
        ${copyRow("Exec Path", exe || "(the path to " + ctx.appName + ".exe)")}
        ${copyRow("Exec Flags", flags)}
        <p class="hint">If ${esc(ctx.appName)} is already open, the file opens in the same window at the right line. Godot keeps shaders in its own editor, so open .gdshader files from the explorer here.</p>
      </div>
    </section>

    <section aria-labelledby="sKeys"><h2 id="sKeys">Keyboard shortcuts</h2>
      <p class="hint">Select a shortcut and press Enter, then press the new keys. Esc cancels, Backspace removes the shortcut. On keyboards where AltGr types characters (Norwegian, Polish, German…), Ctrl Alt with a letter that AltGr uses types that character instead of running the shortcut; give such a command another key here.</p>
      <div class="ktable" role="list">${cmds.map((c) => {
        const keys = km.keysFor(c.id), changed = c.id in settings.keys, rec = recording === c.id;
        const clash = keys.flatMap((k) => km.conflicts(k, c.id)).map((id) => km.cmds.get(id)?.title).filter(Boolean);
        return `<div class="krow" role="listitem"><span class="kt">${esc(c.title)}${clash.length ? `<span class="hint"> · also used by ${esc(clash.join(", "))}</span>` : ""}</span>
          <button class="kbtn${rec ? " rec" : ""}" data-rec="${esc(c.id)}" aria-label="Shortcut for ${esc(c.title)}: ${esc(showKey(keys.join(", ")) || "none")}">${rec ? "Press keys…" : keys.length ? keys.map((k) => `<kbd>${esc(showKey(k))}</kbd>`).join(' <span class="hint">or</span> ') : '<span class="hint">none</span>'}</button>
          ${changed ? `<button class="btn plain" data-reset="${esc(c.id)}">Reset</button>` : "<span></span>"}</div>`;
      }).join("")}</div>
      <div class="bar"><button class="btn" data-act="keys-reset">Reset all shortcuts</button></div>
    </section>

    <section aria-labelledby="sFile"><h2 id="sFile">Settings file</h2>
      <div class="bar"><button class="btn" data-act="open-json">Open settings.json</button><button class="btn" data-act="reset-all">Reset all settings</button></div>
    </section>
  </div>`;
}

export function wireSettings(root, redraw) {
  // Redrawing removes the focused shortcut button, which fires focusout: that mustn't count as
  // "you clicked away", or recording stops the moment it starts.
  let painting = false;
  const rerender = (keep) => { painting = true; try { redraw(keep); } finally { painting = false; } };
  const refocus = (sel) => requestAnimationFrame(() => root.querySelector(sel)?.focus());

  root.onchange = (ev) => {
    const el = ev.target.closest("[data-set]");
    if (!el) return;
    const key = el.dataset.set;
    let v = el.type === "checkbox" ? el.checked : el.value;
    if (el.type === "number") { v = parseFloat(v); if (!isFinite(v)) return; v = Math.min(+el.max || 99, Math.max(+el.min || 1, v)); }
    if (key === "tabSize") v = +v;
    setSetting(key, v);
    if (["rustAnalyzer", "csharpServer", "godot", "debugRust", "debugCsharp", "lust", "cas"].includes(key)) refreshTools().then(() => rerender(true));
    if (key === "csharpKind") rerender(true);
  };
  root.oninput = (ev) => {
    if (ev.target.id === "sFind") { find = ev.target.value; applySettingsFind(root); return; }
    if (ev.target.id === "sKeyFilter") { filter = ev.target.value; rerender(true); refocus("#sKeyFilter"); }
  };
  root.onclick = async (ev) => {
    const cp = ev.target.closest("[data-copy]");
    if (cp) { navigator.clipboard?.writeText(cp.dataset.copy).then(() => ctx.toast("Copied"), () => ctx.toast("Couldn't copy")); return; }
    const r = ev.target.closest("[data-rec]");
    if (r) { recording = r.dataset.rec; rerender(true); refocus(`[data-rec="${CSS.escape(recording)}"]`); return; }
    const rs = ev.target.closest("[data-reset]");
    if (rs) { const k = { ...settings.keys }; delete k[rs.dataset.reset]; setSetting("keys", k); rerender(true); refocus(`[data-rec="${CSS.escape(rs.dataset.reset)}"]`); return; }
    const a = ev.target.closest("[data-act]");
    if (!a) return;
    const act = a.dataset.act;
    if (act === "restart-web") ["web", "css", "html"].forEach((id) => ctx.restartServer(id));
    if (act === "tsls-install") {
      const ids = ["web", "css", "html"];
      const go = () => { ids.forEach((id) => ctx.stopServer(id)); ctx.runTask("npm", ["install", "--global", "typescript", "@typescript/typescript6", "typescript-language-server", "vscode-langservers-extracted"], "Installing the web language servers", () => { refreshTools().then(() => rerender(true)); ids.forEach((id) => ctx.restartServer(id)); }, () => { refreshTools().then(() => rerender(true)); ids.forEach((id) => ctx.restartServer(id)); }); };
      if (tools.node) go(); else installTool("node", (ok) => ok && go());
      return;
    }
    if (act === "install") { installTool(a.dataset.tool, () => rerender(true)); return; }
    if (act === "sdk-install") { installSdk(+a.dataset.major, () => rerender(true)); return; }
    if (act === "workloads-list") {
      a.disabled = true; a.textContent = "Checking…";
      const r = await invoke("run_capture", { cwd: ".", program: "dotnet", args: ["workload", "list"], timeoutMs: 120000 }).catch(() => null);
      tools.workloads = parseWorkloads(r?.out);
      rerender(true);
      return;
    }
    if (act === "workload-install") {
      const id = a.dataset.id, have = hasWorkload(id);
      ctx.runTask("dotnet", ["workload", have ? "update" : "install", ...(have ? [] : [id])], `${have ? "Updating" : "Installing"} the ${id} workload`, async () => {
        const r = await invoke("run_capture", { cwd: ".", program: "dotnet", args: ["workload", "list"], timeoutMs: 120000 }).catch(() => null);
        tools.workloads = parseWorkloads(r?.out);
        rerender(true);
      });
      return;
    }
    if (act === "ef-install") {
      ctx.runTask("dotnet", ["tool", tools.ef ? "update" : "install", "--global", "dotnet-ef"], "Installing dotnet-ef", async () => { await invoke("refresh_path").catch(() => {}); await refreshTools(); rerender(true); });
      return;
    }
    if (act === "cas-install" || act === "cas-look") {
      if (casStep) return;
      const show = (t) => { casStep = t; rerender(true); };
      casProblem = "";
      try {
        if (act === "cas-look") { show("Looking for the newest Cas…"); await lookForCas(); }
        else { const v = await installCas(show); casStep = ""; await refreshTools(); ctx.toast(`Cas ${v} is ready.`); }
      } catch (e) { casProblem = e.message || String(e); }
      casStep = "";
      rerender(true);
      return;
    }
    if (act === "lust-install") {
      // On Windows, Lust's releases carry a ready-made lust.exe, so nothing is compiled (compiling
      // needs Visual Studio's build tools): Update runs Lust's own updater, and Install runs Lust's
      // installer. Then Lust's libraries for built programs get ready, when Rust is there.
      if (navigator.userAgent.includes("Windows")) {
        const ready = async () => {
          await invoke("refresh_path").catch(() => {});
          if (settings.lust && settings.lust !== "lust" && (await invoke("tool_info", { name: "lust" }).catch(() => null))) setSetting("lust", "lust");
          await refreshTools();
          rerender(true);
          if (!tools.lust) { ctx.toast("Lust didn't install. Check the Output panel.", 7000); return; }
          ctx.toast((tools.lustVersion || "Lust") + " is ready.");
          if (tools.cargo) ctx.runTask(settings.lust || "lust", ["warm-up"], "Getting Lust's libraries for built programs ready", () => {}, () => {});
        };
        if (tools.lust) ctx.runTask(settings.lust || "lust", ["update"], "Updating Lust", ready, ready);
        else ctx.runTask("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", LUST_SETUP], "Installing Lust", ready, ready);
        return;
      }
      // Elsewhere there's no release to download: cargo install builds lust into ~/.cargo/bin,
      // which Ledger already looks in.
      const go = () => {
        const after = async () => {
          // A path set by hand (an old lust.exe) would hide the one just installed: use the installed one.
          if (settings.lust && settings.lust !== "lust" && (await invoke("tool_info", { name: "lust" }).catch(() => null))) setSetting("lust", "lust");
          await refreshTools();
          rerender(true);
          if (tools.lust) ctx.toast((tools.lustVersion || "Lust") + " is ready.");
        };
        ctx.runTask("cargo", ["install", "--git", "https://github.com/Rhyslos/Lust", "--locked", "--force", "lust"], "Installing Lust", after, after);
      };
      if (tools.cargo) go(); else installTool("rust", (ok) => (ok ? go() : ctx.toast("Lust needs Rust, and Rust didn't install. Check the Output panel.", 7000)));
      return;
    }
    if (act === "shell-menu") {
      try { await invoke("shell_menu", { on: !tools.shellMenu }); ctx.toast(tools.shellMenu ? "Removed from the right-click menu." : "Added to the right-click menu."); }
      catch (e) { ctx.toast(String(e), 6000); }
      await refreshTools(); rerender(true);
      return;
    }
    if (act === "update-check") { ctx.checkUpdate?.(); return; }
    if (act === "godot-browse") {
      const p = await openDialog({ title: "Find the Godot program", multiple: false, directory: false, filters: [{ name: "Programs", extensions: ["exe", "x86_64", "app", "*"] }] });
      if (p) { setSetting("godot", String(p)); await refreshTools(); rerender(true); refocus("#sGodotPath"); }
    }
    if (act === "cs-install") {
      // csharp-ls runs on .NET 10: get that SDK first if it's missing, then the tool.
      const go = async () => {
        await ctx.stopServer("csharp"); // Windows can't replace a running .exe
        const after = () => { refreshTools().then(() => rerender(true)); ctx.restartServer("csharp"); };
        const roslyn = settings.csharpKind === "roslyn";
        const have = roslyn ? tools.roslyn : tools.cs, pkg = roslyn ? "roslyn-language-server" : "csharp-ls";
        // Roslyn's server only comes as a prerelease.
        ctx.runTask("dotnet", ["tool", have ? "update" : "install", "--global", pkg, ...(roslyn ? ["--prerelease"] : [])], "Installing " + (roslyn ? "Roslyn" : "csharp-ls"), after, after);
      };
      if (hasSdk(10)) go();
      else { ctx.toast("The C# language server needs the .NET 10 SDK, so that's installed first.", 6000); installTool("dotnet", (ok) => (ok ? go() : ctx.toast("The .NET 10 SDK didn't install. Check the Output panel.", 7000))); }
      return;
    }
    if (act === "ra-install") await ctx.stopServer("rust");
    // The server comes back whether the install worked or not (it was stopped to replace its files).
    const raBack = () => { refreshTools().then(() => rerender(true)); ctx.restartServer("rust"); };
    if (act === "ra-install") ctx.runTask("rustup", ["component", "add", "rust-analyzer", "rust-src"], "Installing rust-analyzer", raBack, raBack);
    if (act === "restart-rust") ctx.restartServer("rust");
    if (act === "snippets") ctx.editSnippets?.();
    if (act === "dbg-install-rust" || act === "dbg-install-csharp") {
      a.disabled = true;
      a.textContent = "Downloading…";
      try { await ctx.installDebugger(act.endsWith("rust") ? "rust" : "csharp"); } catch (e) { ctx.toast(String(e), 8000); }
      await refreshTools();
      rerender(true);
    }
    if (act === "restart-csharp") ctx.restartServer("csharp");
    if (act === "keys-reset") { setSetting("keys", {}); rerender(true); }
    if (act === "open-json") { try { const p = await invoke("settings_write", { json: JSON.stringify(settings, null, 2) }); ctx.openFile(p); } catch (e) { ctx.toast(String(e)); } }
    if (act === "reset-all") {
      if ((await ctx.choose("Reset every setting to its default?", ["Reset", "Cancel"])) !== "Reset") return;
      for (const k of Object.keys(settings)) delete settings[k];
      Object.assign(settings, structuredClone(DEFAULTS));
      save(true);
      for (const k of Object.keys(DEFAULTS)) ctx.apply(k);
      rerender(true);
    }
  };
  // Recording a shortcut: capture before anything else sees the keys.
  root.addEventListener("keydown", (ev) => {
    if (!recording) return;
    const k = keyString(ev);
    if (!k) return;
    ev.preventDefault();
    ev.stopPropagation();
    const id = recording;
    recording = null;
    if (k === "Esc") { rerender(true); refocus(`[data-rec="${CSS.escape(id)}"]`); return; }
    const keys = { ...settings.keys };
    const km = ctx.keymap, others = k === "Backspace" || k === "Delete" ? [] : km.conflicts(k, id);
    const done = () => { setSetting("keys", keys); rerender(true); refocus(`[data-rec="${CSS.escape(id)}"]`); };
    keys[id] = k === "Backspace" || k === "Delete" ? [] : [k];
    if (!others.length) { done(); return; }
    // The key belongs to another command: move it here, or keep it on both (the first one wins).
    const names = others.map((o) => km.cmds.get(o)?.title || o).join(", ");
    ctx.choose(`${showKey(k)} already runs “${names}”. Use it for “${km.cmds.get(id)?.title}” instead?`, ["Move it here", "Keep it on both", "Cancel"]).then((c) => {
      if (!c || c === "Cancel") { rerender(true); refocus(`[data-rec="${CSS.escape(id)}"]`); return; }
      if (c === "Move it here") for (const o of others) keys[o] = km.keysFor(o).filter((x) => x !== k);
      done();
    });
  }, true);
  root.addEventListener("focusout", (ev) => {
    if (!painting && recording && ev.target.closest?.("[data-rec]") && !root.contains(ev.relatedTarget)) { recording = null; rerender(true); }
  });
}
