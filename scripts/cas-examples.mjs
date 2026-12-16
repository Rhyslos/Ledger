// Checks every Cas example in the Cas guide (guides/cas.html) with the real cas command, so
// the guide never shows code that doesn't work.
//
//   node scripts/cas-examples.mjs                 check them with cas from PATH
//   node scripts/cas-examples.mjs path/to/cas    or with that cas
//   CAS=path/to/cas npm test                     npm test does it too, when it can find cas
//
// How the guide marks its examples (all on the <pre>):
//   <pre data-lang="cas">                   must pass `cas check`
//   data-file="enemies.cas"                   its file's name (main.cas when there's none), with its
//                                            folders when it's in one: data-file="libraries/
//                                            cas-kit/main.cas" puts a library in the project
//   data-group="sharing"                     blocks with the same group are files of one project,
//                                            checked together; the last one is the one run
//   data-check="mistake"                     shows a mistake on purpose: `cas check` must find one,
//                                            and its output is what `cas run` says
//   data-check="hint"                        runs, but shows a hint on purpose: `cas check` must find
//                                            no mistakes and at least one hint, and its output is what
//                                            `cas check` says
//   data-check="no"                          a fragment, not checked (keep these few)
//   data-step="0.5"                          seconds per frame for `cas run --step` (0.25 if not)
// and the block straight after it, when it's <pre data-lang="text" data-output>, is exactly what
// running it shows: `cas run`, or `cas test` for an example marked data-run="test". With Cas
// 0.21.1 or newer, every example must also be laid out as `cas format` lays it out.
import { readFileSync, mkdtempSync, writeFileSync, rmSync, openSync, closeSync, mkdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const unescape = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
function dedent(s) {
  s = s.replace(/^\n+/, "").replace(/\s+$/, "");
  const lines = s.split("\n");
  const pad = Math.min(...lines.filter((l) => l.trim()).map((l) => l.match(/^ */)[0].length));
  return lines.map((l) => l.slice(pad)).join("\n");
}
const attr = (attrs, name) => (new RegExp(`\\s${name}="([^"]*)"`).exec(attrs) || [])[1];

/** The guide's Cas examples, each with its line in the guide, and what it should show. */
export function casExamples(html) {
  html = html.replace(/\r\n/g, "\n");
  const out = [];
  const re = /<pre data-lang="cas"([^>]*)>([\s\S]*?)<\/pre>(\s*<pre data-lang="text"([^>]*)>([\s\S]*?)<\/pre>)?/g;
  let m;
  while ((m = re.exec(html))) {
    const [, attrs, body, after, outAttrs, outBody] = m;
    const wantsOutput = after && /\sdata-output\b/.test(outAttrs);
    out.push({
      line: html.slice(0, m.index).split("\n").length,
      file: attr(attrs, "data-file") || "main.cas",
      group: attr(attrs, "data-group") || null,
      check: attr(attrs, "data-check") || "yes",
      run: attr(attrs, "data-run") || "run",
      step: attr(attrs, "data-step") || "0.25",
      code: dedent(unescape(body)) + "\n",
      output: wantsOutput ? dedent(unescape(outBody)) : null,
    });
  }
  return out;
}

/** Runs cas with these arguments in a folder; everything it wrote, in order, and its exit code. */
function cas(program, dir, args) {
  const log = join(dir, ".out");
  const fd = openSync(log, "w");
  const r = spawnSync(program, args, { cwd: dir, stdio: ["ignore", fd, fd], timeout: 60000 });
  closeSync(fd);
  if (r.error) throw new Error(`Couldn't run ${program}: ${r.error.message}`);
  return { code: r.status, text: readFileSync(log, "utf8").replace(/\r\n/g, "\n").replace(/\s+$/, "") };
}

/** Whether a cas can be run: its version, or null. */
export function casVersion(program) {
  const r = spawnSync(program, ["--version"], { encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : null;
}

/** Checks every example; a list of what's wrong (empty when all is well). */
export function checkCasExamples(program, html = readFileSync(join(ROOT, "guides", "cas.html"), "utf8")) {
  const bad = [];
  const examples = casExamples(html).filter((e) => e.check !== "no");
  const v = /(\d+)\.(\d+)\.(\d+)/.exec(casVersion(program) ?? "");
  const formats = !!v && (+v[1] > 0 || +v[2] > 21 || (+v[2] === 21 && +v[3] >= 1));
  // Blocks of one group are one project; every other block is a project of its own.
  const projects = [];
  for (const e of examples) {
    const last = projects[projects.length - 1];
    if (e.group && last && last.group === e.group) last.files.push(e);
    else projects.push({ group: e.group, files: [e] });
  }
  for (const p of projects) {
    const dir = mkdtempSync(join(tmpdir(), "cas-guide-"));
    try {
      for (const f of p.files) { mkdirSync(dirname(join(dir, f.file)), { recursive: true }); writeFileSync(join(dir, f.file), f.code); }
      for (const f of p.files) {
        const where = `guides/cas.html line ${f.line} (${f.file})`;
        // From Cas 0.21.1 every example is laid out as `cas format` lays it out, so the guide
        // shows what format on save gives (a file with mistakes is left as it is, so it passes).
        if (formats && / would change\./.test(cas(program, dir, ["format", "--check", f.file]).text)) bad.push(`${where}: isn't laid out the way cas format lays it out (run cas format on it and paste it back).`);
        const checked = cas(program, dir, ["check", f.file]);
        if (f.check === "mistake") {
          // Shown as Run (F5) shows it: the mistakes, then "Nothing was run."
          const ran = cas(program, dir, ["run", f.file]);
          if (checked.code !== 1) bad.push(`${where}: should show a mistake, but cas check found none.`);
          else if (f.output != null && ran.text !== f.output) bad.push(`${where}: cas run says\n${ran.text}\n  but the guide shows\n${f.output}`);
          continue;
        }
        if (checked.code !== 0) { bad.push(`${where}: cas check found mistakes:\n${checked.text}`); continue; }
        if (f.check === "hint") {
          // Shown as `cas check` shows it: each hint, then "No mistakes found in …".
          if (!/: Hint: /.test(checked.text)) bad.push(`${where}: should show a hint, but cas check found none.`);
          else if (f.output != null && checked.text !== f.output) bad.push(`${where}: cas check says\n${checked.text}\n  but the guide shows\n${f.output}`);
          continue;
        }
        if (f.output == null) continue;
        const args = f.run === "test" ? ["test", "--step", f.step, f.file] : ["run", "--step", f.step, "--frames", "2000", f.file];
        const ran = cas(program, dir, args);
        if (ran.text !== f.output) bad.push(`${where}: cas ${args[0]} shows\n${ran.text}\n  but the guide shows\n${f.output}`);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  return bad;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const program = process.argv[2] || process.env.CAS || "cas";
  const version = casVersion(program);
  if (!version) { console.error(`Couldn't run ${program}. Give the path to cas: node scripts/cas-examples.mjs path/to/cas`); process.exit(2); }
  const n = casExamples(readFileSync(join(ROOT, "guides", "cas.html"), "utf8")).filter((e) => e.check !== "no").length;
  const bad = checkCasExamples(program);
  if (bad.length) { console.error(bad.join("\n\n")); console.error(`\n${bad.length} of ${n} examples need looking at (${version}).`); process.exit(1); }
  console.log(`All ${n} Cas examples in the guide work with ${version}.`);
}
