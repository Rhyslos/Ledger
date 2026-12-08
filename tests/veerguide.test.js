// The Veer guide (guides/veer.html): its code is coloured as Ledger colours .vr files, its examples
// are read the way scripts/veer-examples.mjs says, and, when veer can be found, every example
// passes `veer check` and prints exactly what the guide shows.
//
// veer isn't installed on the build machines (Veer isn't released yet), so that last test runs
// only where veer is: set VEER to its path (VEER=../veer/target/release/veer npm test), or have
// veer on PATH. `npm run veer-examples` runs the same check on its own.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { highlightVeer } from "../scripts/guides.mjs";
import { veerExamples, checkVeerExamples, veerVersion } from "../scripts/veer-examples.mjs";

const guide = readFileSync(new URL("../guides/veer.html", import.meta.url), "utf8");
const VEER = process.env.VEER || "veer";
const version = veerVersion(VEER);

test("Veer code in the guides is coloured the way Ledger colours it", () => {
  const h = highlightVeer('state Mood = [Calm, Angry];\nint hp: 3; -- note\nis hp < 5? then { print("{hp} left"); }\nend');
  assert.match(h, /<span class="vr-state">state<\/span> <span class="vr-state">Mood<\/span>/);
  assert.match(h, /<span class="vr-state">Calm<\/span>/);
  assert.match(h, /<span class="vr-type">int<\/span> hp/);
  assert.match(h, /<span class="vr-comment">-- note<\/span>/);
  assert.match(h, /<span class="vr-flow">is<\/span> hp <span class="vr-punct">&lt;<\/span>/);
  assert.match(h, /<span class="vr-value">3<\/span>/);
  assert.match(h, /<span class="vr-struct">end<\/span>/);
  // Nothing is lost or added: without the colours, it's the code as written (escaped).
  const src = 'module Dog { has { string name: "Rex"; } }\nDog d: new Dog;';
  assert.equal(highlightVeer(src).replace(/<[^>]+>/g, ""), src.replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/&(?!lt;|gt;)/g, "&amp;"));
});

test("the Veer guide's examples are read with their files, groups and output", () => {
  const ex = veerExamples(guide);
  assert.ok(ex.length >= 60, `only ${ex.length} examples`);
  for (const e of ex.filter((x) => x.check !== "no")) assert.match(e.code, /^end\s*$/m, `the example at line ${e.line} ends with end`);
  const short = veerExamples('<pre data-lang="veer" data-file="a.vr" data-group="g">\n  print("a &lt; b");\n  end\n</pre>\n<pre data-lang="text" data-output>\n  a &lt; b\n</pre>\n<pre data-lang="veer" data-check="mistake">x;\nend</pre>');
  assert.equal(short.length, 2);
  assert.deepEqual([short[0].file, short[0].group, short[0].code, short[0].output], ["a.vr", "g", 'print("a < b");\nend\n', "a < b"]);
  assert.deepEqual([short[1].file, short[1].check, short[1].output], ["main.vr", "mistake", null]);
  // Every chapter has at least one example that's run, with what it prints.
  const chapters = [...guide.matchAll(/<section class="chapter" id="([^"]+)">([\s\S]*?)(?=<section class="chapter"|$)/g)];
  for (const [, id, body] of chapters) {
    if (["commands", "from-lust"].includes(id)) continue;
    assert.ok(veerExamples(body).some((e) => e.output != null), `chapter ${id} shows what an example prints`);
  }
});

test("every Veer example in the guide works with veer, and prints what the guide shows", { skip: version ? false : "veer isn't installed here (set VEER to its path to run this)" }, () => {
  const bad = checkVeerExamples(VEER);
  assert.deepEqual(bad, [], bad.join("\n\n"));
  // And a guide showing the wrong output is caught.
  const wrong = '<pre data-lang="veer">\nprint(1 + 1);\nend\n</pre>\n<pre data-lang="text" data-output>\n3\n</pre>\n<pre data-lang="veer" data-check="mistake">\nprint(1);\nend\n</pre>';
  assert.equal(checkVeerExamples(VEER, wrong).length, 2);
  // An example marked as showing a hint must show one, exactly as the guide says.
  const hint = '<pre data-lang="veer" data-check="hint">\nint hp: 3;\nloop (int i in hp..0) {\n    print(i);\n}\nend\n</pre>\n<pre data-lang="text" data-output>\nsomething else\n</pre>\n<pre data-lang="veer" data-check="hint">\nprint(1);\nend\n</pre>';
  assert.equal(checkVeerExamples(VEER, hint).length, 2);
  // From Veer 0.21.1, an example not laid out as veer format lays it out is caught too.
  const v = /(\d+)\.(\d+)\.(\d+)/.exec(version);
  if (v && (+v[1] > 0 || +v[2] > 21 || (+v[2] === 21 && +v[3] >= 1))) {
    const loose = checkVeerExamples(VEER, '<pre data-lang="veer">\nis 1 < 2? then { print("yes"); }\nend\n</pre>\n<pre data-lang="text" data-output>\nyes\n</pre>');
    assert.equal(loose.length, 1);
    assert.match(loose[0], /isn't laid out the way veer format lays it out/);
  }
});
