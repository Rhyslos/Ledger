// Task output → HTML: ANSI colours become classes, and file locations from
// rustc, Lust, Cas, MSBuild (dotnet) and .NET stack traces become clickable links.
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const link = (file, line, col, text) => `<a data-file="${esc(file)}" data-line="${line}" data-col="${col || 1}" tabindex="0">${esc(text)}</a>`;

// rustc / panics: src/main.rs:14:20, and Lust: main.lust:3:5 or main.lust:3
// A full Windows path may have spaces in it (C:\Users\John Smith\proj\index.js:3:9), so that form
// is tried first, from the drive letter on; other paths stop at a space.
const EXT = String.raw`(?:rs|lust|lst|lsc|m?[jt]sx?|cjs|vue|svelte|s?css|lua)`;
const RS = new RegExp(String.raw`([A-Za-z]:[\\/](?:[^:*?"<>|\r\n\\/]+[\\/])*[^:*?"<>|\r\n\\/ ][^:*?"<>|\r\n\\/]*\.${EXT}|(?:[A-Za-z]:)?[\w.\-\/\\]*[\w\-]\.${EXT}):(\d+)(?::(\d+))?`, "g");
// Web addresses, such as the one a dev server prints when it starts.
const URLS = /https?:\/\/[^\s"'<>]*[^\s"'<>.,;:)\]]/g;
// MSBuild: C:\proj\Player.cs(12,5): error CS0103: ...   (may contain spaces, so anchored at line start)
const MSB = /^(\s*)(.+?\.(?:cs|csproj|props|targets|sln|slnx|xaml|[cm]?[jt]sx?|vue|svelte))\((\d+)(?:,(\d+))?(?:,\d+,\d+)?\)(.*)$/;
// .NET stack trace: at Player._Ready() in C:\proj\Player.cs:line 14
const TRACE = /( in )(.+?\.cs):line (\d+)/;
// Cas names a place in words: sub/hero.cas, line 14: …
const CAS = /((?:[A-Za-z]:[\\/])?[^\s,:*?"<>|]*[^\s,:*?"<>|.]\.cas), line (\d+)/g;
// …and its warnings (Cas 0.36): main.cas, line 12: Warning: …, at the start of the line, or under a test.
const CAS_WARNING = /^(\s*)((?:[A-Za-z]:[\\/])?[^\s,:*?"<>|]*[^\s,:*?"<>|.]\.cas)(?:, line (\d+))?: Warning: (.*)$/;

function linkify(text) {
  let m = MSB.exec(text);
  if (m) {
    const rest = esc(m[5]).replace(/: (error|warning) /, (_, w) => `: <span class="a-${w === "error" ? 31 : 33} a-b">${w}</span> `);
    return esc(m[1]) + link(m[2], m[3], m[4], `${m[2]}(${m[3]}${m[4] ? "," + m[4] : ""})`) + rest;
  }
  m = TRACE.exec(text);
  if (m) {
    const i = m.index;
    return esc(text.slice(0, i)) + esc(m[1]) + link(m[2], m[3], 1, `${m[2]}:line ${m[3]}`) + esc(text.slice(i + m[0].length));
  }
  // A Cas warning (Cas 0.36): something went wrong that the code carried on from. Its place links
  // to the line, and the rest is in the warning colour, so it reads apart from a problem.
  const warn = CAS_WARNING.exec(text);
  if (warn) {
    const place = warn[3] ? link(warn[2], warn[3], 1, `${warn[2]}, line ${warn[3]}`) : esc(warn[2]);
    return esc(warn[1]) + place + `: <span class="a-33 a-b">Warning:</span> <span class="a-33">${esc(warn[4])}</span>`;
  }
  if (/\.cas, line \d/.test(text)) {
    let out = "", last = 0;
    for (const v of text.matchAll(CAS)) {
      out += esc(text.slice(last, v.index)) + link(v[1], v[2], 1, v[0]);
      last = v.index + v[0].length;
    }
    return out + esc(text.slice(last));
  }
  let out = "", last = 0;
  for (const u of text.matchAll(URLS)) {
    out += files(text.slice(last, u.index)) + `<a href="${esc(u[0])}">${esc(u[0])}</a>`;
    last = u.index + u[0].length;
  }
  return out + files(text.slice(last));
}

function files(text) {
  let out = "", last = 0;
  for (const r of text.matchAll(RS)) {
    out += esc(text.slice(last, r.index)) + link(r[1], r[2], r[3], r[0]);
    last = r.index + r[0].length;
  }
  return out + esc(text.slice(last));
}

// Colour codes inside a web address or a file location would cut its link short: Vite prints the
// port in bold (http://localhost:<bold>5173</bold>/), TypeScript colours the file, line and column
// apart (<cyan>src/main.ts</cyan>:<yellow>3</yellow>:<yellow>7</yellow>), Vitest dims the ":12:5".
// So in each word that reads as one of those once the codes are gone, the codes move to just after
// it: the word is one link, and the colours after it are as they were.
const SGR = /\x1b\[[\d;]*m/g;
const RS_ONE = new RegExp(RS.source);
export const joinLinks = (s) => s.replace(/(?:\x1b\[[\d;]*m)*[^\s\x1b]*(?:\x1b\[[\d;]*m[^\s\x1b]*)+/g, (w) => {
  const lead = w.match(/^(?:\x1b\[[\d;]*m)*/)[0], rest = w.slice(lead.length);
  const plain = rest.replace(SGR, "");
  if (plain === rest || !(/https?:\/\//.test(plain) || RS_ONE.test(plain))) return w;
  return lead + plain + (rest.match(SGR) || []).join("");
});
export const joinUrls = joinLinks;

// ESLint and Stylelint name the file once, on a line of its own, then list "  12:5  error  …"
// lines under it. `ctx` (kept by the caller for the run) remembers that file, so those lines
// link to it.
const HEADER = new RegExp(String.raw`^\s*((?:[A-Za-z]:[\\/]|[\\/]|\.{1,2}[\\/])?[^\s:*?"<>|]*[^\s:*?"<>|.]\.(?:${EXT.slice(3, -1)}|json|html?|md))\s*$`);
const UNDER = /^(\s+)(\d+):(\d+)(\s+(?:error|warning|✖|⚠|×))/;

export function ansiToHtml(input, ctx = null) {
  if (ctx) {
    const plain = String(input).replace(/\x1b\[[\d;?]*[A-Za-z]/g, "");
    const h = HEADER.exec(plain);
    if (h) { ctx.file = h[1]; return link(h[1], 1, 1, plain.trim()).replace(/^/, esc(plain.match(/^\s*/)[0])); }
    const u = ctx.file && UNDER.exec(plain);
    if (u) {
      const html = ansiToHtml(input);
      const at = `${u[2]}:${u[3]}`;
      return html.replace(new RegExp(`(^|>|\\s)${at}(?=<|\\s)`), (m, pre) => pre + link(ctx.file, u[2], u[3], at));
    }
    if (/^\s*[✖×]\s*\d+ problems?/.test(plain)) ctx.file = null;
  }
  const s = joinLinks(String(input));
  // Plain lines (dotnet, Godot) get the smarter link pass on the whole line.
  if (!s.includes("\x1b[")) return linkify(s);
  let out = "", cls = new Set();
  const parts = s.split(/\x1b\[([\d;]*)m/);
  for (let i = 0; i < parts.length; i++) {
    if (i % 2 === 1) {
      const codes = parts[i] === "" ? [0] : parts[i].split(";").map(Number);
      for (let j = 0; j < codes.length; j++) {
        const c = codes[j];
        if (c === 0) cls.clear();
        else if (c === 1) cls.add("a-b");
        else if (c === 2) cls.add("a-d");
        else if (c === 3) cls.add("a-i");
        else if (c === 4) cls.add("a-u");
        else if (c === 22) { cls.delete("a-b"); cls.delete("a-d"); }
        else if (c === 39) [...cls].filter((k) => /^a-\d/.test(k)).forEach((k) => cls.delete(k));
        else if ((c >= 30 && c <= 37) || (c >= 90 && c <= 97)) { [...cls].filter((k) => /^a-\d/.test(k)).forEach((k) => cls.delete(k)); cls.add("a-" + c); }
        else if (c === 38 || c === 48) j += codes[j + 1] === 5 ? 2 : 4;
      }
      continue;
    }
    const t = parts[i].replace(/\x1b\[[\d;?]*[A-Za-z]/g, "");
    if (!t) continue;
    out += cls.size ? `<span class="${[...cls].join(" ")}">${linkify(t)}</span>` : linkify(t);
  }
  return out;
}
