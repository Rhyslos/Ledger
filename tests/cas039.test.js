// Cas 0.39 in Ledger: `slice` takes where to stop, included, for text and lists. Suggestions and
// hover come from `cas info`, so they follow Cas word for word; the Cas guide's examples show the
// new answers. tests/fixtures/cas-info-tools-039.json is what Cas 0.39.0 wrote for
// tests/fixtures/cas-tools/main.cas.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseCasInfo, resolveChain, dotSuggestions } from "../src/casinfo.js";

const fixture = (p) => readFileSync(new URL(`./fixtures/${p}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const SRC = fixture("cas-tools/main.cas");
const INFO = parseCasInfo(fixture("cas-info-tools-039.json"));
const END = SRC.split("\n").findIndex((l) => l.includes("end")) + 1;
const after = (chain) => dotSuggestions(resolveChain(INFO, "main.cas", END - 1, chain));

test("the fixture's info is Cas 0.39.0's", () => {
  assert.equal(INFO.cas, "0.39.0");
  assert.equal(INFO.mistakes.length, 0);
});

test("text's slice takes a start and a stop, the stop included", () => {
  const slice = after(["line"]).find((x) => x.label === "slice");
  assert.equal(slice.detail, "method string slice(int start, int stop)");
  assert.equal(slice.insert, "slice(${1:start}, ${2:stop})");
  assert.match(slice.info, /both included/);
});

test("a list's slice takes a start and a stop, the stop included", () => {
  for (const chain of [["scores"], ["units"]]) {
    const slice = after(chain).find((x) => x.label === "slice");
    assert.equal(slice.detail, "method Array(T) slice(int start, int stop)");
    assert.equal(slice.insert, "slice(${1:start}, ${2:stop})");
    assert.match(slice.info, /both included/);
  }
});

test("the Cas guide shows the new slice, and how to change 0.38 code", () => {
  const guide = readFileSync(new URL("../guides/cas.html", import.meta.url), "utf8");
  assert.ok(guide.includes("This guide follows Cas 0.39"));
  assert.ok(guide.includes("checked with Cas 0.39.0"));
  assert.ok(guide.includes("<code>name.slice(start, stop)</code>"));
  assert.ok(guide.includes("<code>scores.slice(start, stop)</code>"));
  assert.ok(!guide.includes("<code>name.slice(start, count)</code>"));
  assert.ok(guide.includes("x.slice(start, start + count - 1)"));
});
