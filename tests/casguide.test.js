// The Cas guide (guides/cas.html): its code is coloured as Ledger colours .cas files, its examples
// are read the way scripts/cas-examples.mjs says, and, when cas can be found, every example
// passes `cas check` and prints exactly what the guide shows.
//
// cas isn't installed on the build machines (Cas isn't released yet), so that last test runs
// only where cas is: set CAS to its path (CAS=../cas/target/release/cas npm test), or have
// cas on PATH. `npm run cas-examples` runs the same check on its own.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { highlightCas } from "../scripts/guides.mjs";
import { casExamples, checkCasExamples, casVersion } from "../scripts/cas-examples.mjs";

const guide = readFileSync(new URL("../guides/cas.html", import.meta.url), "utf8");
const CAS = process.env.CAS || "cas";
const version = casVersion(CAS);

test("Cas code in the guides is coloured the way Ledger colours it", () => {
  const h = highlightCas('state Mood = [Calm, Angry];\nint hp: 3; -- note\nis hp < 5? then { print("{hp} left"); }\nend');
  assert.match(h, /<span class="cas-state">state<\/span> <span class="cas-state">Mood<\/span>/);
  assert.match(h, /<span class="cas-state">Calm<\/span>/);
  assert.match(h, /<span class="cas-type">int<\/span> hp/);
  assert.match(h, /<span class="cas-comment">-- note<\/span>/);
  assert.match(h, /<span class="cas-flow">is<\/span> hp <span class="cas-punct">&lt;<\/span>/);
  assert.match(h, /<span class="cas-value">3<\/span>/);
  assert.match(h, /<span class="cas-struct">end<\/span>/);
  // Nothing is lost or added: without the colours, it's the code as written (escaped).
  const src = 'module Dog { has { string name: "Rex"; } }\nDog d: new Dog;';
  assert.equal(highlightCas(src).replace(/<[^>]+>/g, ""), src.replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/&(?!lt;|gt;)/g, "&amp;"));
});

test("the Cas guide's examples are read with their files, groups and output", () => {
  const ex = casExamples(guide);
  assert.ok(ex.length >= 60, `only ${ex.length} examples`);
  for (const e of ex.filter((x) => x.check !== "no")) assert.match(e.code, /^end\s*$/m, `the example at line ${e.line} ends with end`);
  const short = casExamples('<pre data-lang="cas" data-file="a.cas" data-group="g">\n  print("a &lt; b");\n  end\n</pre>\n<pre data-lang="text" data-output>\n  a &lt; b\n</pre>\n<pre data-lang="cas" data-check="mistake">x;\nend</pre>');
  assert.equal(short.length, 2);
  assert.deepEqual([short[0].file, short[0].group, short[0].code, short[0].output], ["a.cas", "g", 'print("a < b");\nend\n', "a < b"]);
  assert.deepEqual([short[1].file, short[1].check, short[1].output], ["main.cas", "mistake", null]);
  // Every chapter has at least one example that's run, with what it prints.
  const chapters = [...guide.matchAll(/<section class="chapter" id="([^"]+)">([\s\S]*?)(?=<section class="chapter"|$)/g)];
  for (const [, id, body] of chapters) {
    if (["commands", "from-lust"].includes(id)) continue;
    assert.ok(casExamples(body).some((e) => e.output != null), `chapter ${id} shows what an example prints`);
  }
});

test("every Cas example in the guide works with cas, and prints what the guide shows", { skip: version ? false : "cas isn't installed here (set CAS to its path to run this)" }, () => {
  const bad = checkCasExamples(CAS);
  assert.deepEqual(bad, [], bad.join("\n\n"));
  // And a guide showing the wrong output is caught.
  const wrong = '<pre data-lang="cas">\nprint(1 + 1);\nend\n</pre>\n<pre data-lang="text" data-output>\n3\n</pre>\n<pre data-lang="cas" data-check="mistake">\nprint(1);\nend\n</pre>';
  assert.equal(checkCasExamples(CAS, wrong).length, 2);
  // An example marked as showing a hint must show one, exactly as the guide says.
  const hint = '<pre data-lang="cas" data-check="hint">\nint hp: 3;\nloop (int i in hp..0) {\n    print(i);\n}\nend\n</pre>\n<pre data-lang="text" data-output>\nsomething else\n</pre>\n<pre data-lang="cas" data-check="hint">\nprint(1);\nend\n</pre>';
  assert.equal(checkCasExamples(CAS, hint).length, 2);
  // From Cas 0.21.1, an example not laid out as cas format lays it out is caught too.
  const v = /(\d+)\.(\d+)\.(\d+)/.exec(version);
  if (v && (+v[1] > 0 || +v[2] > 21 || (+v[2] === 21 && +v[3] >= 1))) {
    const loose = checkCasExamples(CAS, '<pre data-lang="cas">\nis 1 < 2? then { print("yes"); }\nend\n</pre>\n<pre data-lang="text" data-output>\nyes\n</pre>');
    assert.equal(loose.length, 1);
    assert.match(loose[0], /isn't laid out the way cas format lays it out/);
  }
});
