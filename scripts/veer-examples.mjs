// Checks every Veer example in the Veer guide (guides/veer.html) with the real veer command, so
// the guide never shows code that doesn't work.
//
//   node scripts/veer-examples.mjs                 check them with veer from PATH
//   node scripts/veer-examples.mjs path/to/veer    or with that veer
//   VEER=path/to/veer npm test                     npm test does it too, when it can find veer
//
// How the guide marks its examples (all on the <pre>):
//   <pre data-lang="veer">                   must pass `veer check`
//   data-file="enemies.vr"                   its file's name (main.vr when there's none), with its
//                                            folders when it's in one: data-file="libraries/
//                                            veer-kit/main.vr" puts a library in the project
//   data-group="sharing"                     blocks with the same group are files of one project,
//                                            checked together; the last one is the one run
//   data-check="mistake"                     shows a mistake on purpose: `veer check` must find one,
//                                            and its output is what `veer run` says
//   data-check="hint"                        runs, but shows a hint on purpose: `veer check` must find
//                                            no mistakes and at least one hint, and its output is what
//                                            `veer check` says
//   data-check="no"                          a fragment, not checked (keep these few)
//   data-step="0.5"                          seconds per frame for `veer run --step` (0.25 if not)
// and the block straight after it, when it's <pre data-lang="text" data-output>, is exactly what
// running it shows: `veer run`, or `veer test` for an example marked data-run="test". With Veer
// 0.21.1 or newer, every example must also be laid out as `veer format` lays it out.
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

/** The guide's Veer examples, each with its line in the guide, and what it should show. */
export function veerExamples(html) {
  html = html.replace(/\r\n/g, "\n");
  const out = [];
  const re = /<pre data-lang="veer"([^>]*)>([\s\S]*?)<\/pre>(\s*<pre data-lang="text"([^>]*)>([\s\S]*?)<\/pre>)?/g;
  let m;
  while ((m = re.exec(html))) {
    const [, attrs, body, after, outAttrs, outBody] = m;
    const wantsOutput = after && /\sdata-output\b/.test(outAttrs);
    out.push({
      line: html.slice(0, m.index).split("\n").length,
      file: attr(attrs, "data-file") || "main.vr",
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

/** Runs veer with these arguments in a folder; everything it wrote, in order, and its exit code. */
function veer(program, dir, args) {
  const log = join(dir, ".out");
  const fd = openSync(log, "w");
  const r = spawnSync(program, args, { cwd: dir, stdio: ["ignore", fd, fd], timeout: 60000 });
  closeSync(fd);
  if (r.error) throw new Error(`Couldn't run ${program}: ${r.error.message}`);
  return { code: r.status, text: readFileSync(log, "utf8").replace(/\r\n/g, "\n").replace(/\s+$/, "") };
}

/** Whether a veer can be run: its version, or null. */
export function veerVersion(program) {
  const r = spawnSync(program, ["--version"], { encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : null;
}

/** Checks every example; a list of what's wrong (empty when all is well). */
export function checkVeerExamples(program, html = readFileSync(join(ROOT, "guides", "veer.html"), "utf8")) {
  const bad = [];
  const examples = veerExamples(html).filter((e) => e.check !== "no");
  const v = /(\d+)\.(\d+)\.(\d+)/.exec(veerVersion(program) ?? "");
  const formats = !!v && (+v[1] > 0 || +v[2] > 21 || (+v[2] === 21 && +v[3] >= 1));
  // Blocks of one group are one project; every other block is a project of its own.
  const projects = [];
  for (const e of examples) {
    const last = projects[projects.length - 1];
    if (e.group && last && last.group === e.group) last.files.push(e);
    else projects.push({ group: e.group, files: [e] });
  }
  for (const p of projects) {
    const dir = mkdtempSync(join(tmpdir(), "veer-guide-"));
    try {
      for (const f of p.files) { mkdirSync(dirname(join(dir, f.file)), { recursive: true }); writeFileSync(join(dir, f.file), f.code); }
      for (const f of p.files) {
        const where = `guides/veer.html line ${f.line} (${f.file})`;
        // From Veer 0.21.1 every example is laid out as `veer format` lays it out, so the guide
        // shows what format on save gives (a file with mistakes is left as it is, so it passes).
        if (formats && / would change\./.test(veer(program, dir, ["format", "--check", f.file]).text)) bad.push(`${where}: isn't laid out the way veer format lays it out (run veer format on it and paste it back).`);
        const checked = veer(program, dir, ["check", f.file]);
        if (f.check === "mistake") {
          // Shown as Run (F5) shows it: the mistakes, then "Nothing was run."
          const ran = veer(program, dir, ["run", f.file]);
          if (checked.code !== 1) bad.push(`${where}: should show a mistake, but veer check found none.`);
          else if (f.output != null && ran.text !== f.output) bad.push(`${where}: veer run says\n${ran.text}\n  but the guide shows\n${f.output}`);
          continue;
        }
        if (checked.code !== 0) { bad.push(`${where}: veer check found mistakes:\n${checked.text}`); continue; }
        if (f.check === "hint") {
          // Shown as `veer check` shows it: each hint, then "No mistakes found in …".
          if (!/: Hint: /.test(checked.text)) bad.push(`${where}: should show a hint, but veer check found none.`);
          else if (f.output != null && checked.text !== f.output) bad.push(`${where}: veer check says\n${checked.text}\n  but the guide shows\n${f.output}`);
          continue;
        }
        if (f.output == null) continue;
        const args = f.run === "test" ? ["test", "--step", f.step, f.file] : ["run", "--step", f.step, "--frames", "2000", f.file];
        const ran = veer(program, dir, args);
        if (ran.text !== f.output) bad.push(`${where}: veer ${args[0]} shows\n${ran.text}\n  but the guide shows\n${f.output}`);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  return bad;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const program = process.argv[2] || process.env.VEER || "veer";
  const version = veerVersion(program);
  if (!version) { console.error(`Couldn't run ${program}. Give the path to veer: node scripts/veer-examples.mjs path/to/veer`); process.exit(2); }
  const n = veerExamples(readFileSync(join(ROOT, "guides", "veer.html"), "utf8")).filter((e) => e.check !== "no").length;
  const bad = checkVeerExamples(program);
  if (bad.length) { console.error(bad.join("\n\n")); console.error(`\n${bad.length} of ${n} examples need looking at (${version}).`); process.exit(1); }
  console.log(`All ${n} Veer examples in the guide work with ${version}.`);
}
