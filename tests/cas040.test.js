// Cas 0.40 in Ledger: names spelt like Cas's words with other capitals (`timer`, `task`) work
// everywhere, and the rest of 0.40 is for game engines. Nothing new to colour or suggest; the Cas
// guide says which version it follows and that such names are free.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const guide = readFileSync(new URL("../guides/cas.html", import.meta.url), "utf8");

test("the Cas guide follows Cas 0.41, checked with 0.41.0", () => {
  assert.ok(guide.includes("This guide follows Cas 0.41"));
  assert.ok(guide.includes("checked with Cas 0.41.0"));
});

test("the Cas guide says names like timer are free", () => {
  assert.ok(guide.includes("<code>timer</code>, <code>task</code> and <code>json</code> are free"));
});
