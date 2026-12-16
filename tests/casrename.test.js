// The language was called Veer until 0.35 and is Cas now (2026-12-16): a clean break, so .vr files
// are plain files and only `cas` is run. What carries over is the project lead's own choices: the
// settings saved under Veer's names are read once into Cas's (carryOverOldSettings in cas.js).
// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { carryOverOldSettings, CAS_RELEASES, CAS_OWN, casZipName, casVersion } from "../src/cas.js";
import { langOf } from "../src/langs.js";

test("Veer's saved settings are read into Cas's when Cas's aren't set", () => {
  const saved = { veerColours: "mix", veerFormatOnSave: true, veerReloadOnSave: false, veerTyping: false, veer: "D:/tools/odd/cas.exe", fontSize: 14 };
  assert.deepEqual(carryOverOldSettings(saved), { casColours: "mix", casFormatOnSave: true, casReloadOnSave: false, casTyping: false, cas: "D:/tools/odd/cas.exe" });
});

test("Veer's own colour set becomes Cas's own, and Lust's stays Lust's", () => {
  assert.deepEqual(carryOverOldSettings({ veerColours: "veer" }), { casColours: "cas" });
  assert.deepEqual(carryOverOldSettings({ veerColours: "lust" }), { casColours: "lust" });
});

test("a path to the old veer program is left behind: Install Cas gets the new one", () => {
  for (const p of ["C:/Users/me/AppData/Local/Ledger/veer/veer.exe", "C:\\tools\\VEER.EXE", "/usr/local/bin/veer", "veer", ' "C:/x/veer.exe" ']) {
    assert.deepEqual(carryOverOldSettings({ veer: p }), {}, p);
  }
  // An empty path (Ledger finds Cas itself) is carried over as it is.
  assert.deepEqual(carryOverOldSettings({ veer: "" }), { cas: "" });
});

test("Cas's settings already in the file win: the old ones are read once only", () => {
  assert.deepEqual(carryOverOldSettings({ veerColours: "mix", casColours: "cas", veerTyping: false, casTyping: true }), {});
  // Saving writes every Cas setting into the file, so after the first time there's nothing to carry.
  assert.deepEqual(carryOverOldSettings({ veerFormatOnSave: true, casFormatOnSave: false }), {});
  assert.deepEqual(carryOverOldSettings({}), {});
  assert.deepEqual(carryOverOldSettings(null), {});
  assert.deepEqual(carryOverOldSettings({ veer: 42 }), {}, "a path that isn't text is dropped");
});

test("shortcuts set for Veer's commands move to Cas's, keeping the rest", () => {
  const keys = { "veer.reload": "Ctrl+Alt+R", "docs.veer": "F1", "file.save": "Ctrl+S" };
  assert.deepEqual(carryOverOldSettings({ keys }).keys, { ...keys, "cas.reload": "Ctrl+Alt+R", "docs.cas": "F1" });
  assert.equal(carryOverOldSettings({ keys: { "veer.reload": "Ctrl+Alt+R", "cas.reload": "Ctrl+R" } }).keys, undefined, "one set for Cas already wins");
  assert.equal(carryOverOldSettings({ keys: { "file.save": "Ctrl+S" } }).keys, undefined);
});

test("only Cas is Cas: .cas files, cas.exe, Cas's releases", () => {
  assert.equal(langOf("main.cas"), "cas");
  assert.notEqual(langOf("main.vr"), "cas");
  assert.equal(CAS_OWN(true), "cas/cas.exe");
  assert.equal(casZipName("0.35.0", true), "cas-0.35.0-windows-x64.zip");
  assert.equal(casZipName("0.35.0", false), "cas-0.35.0-linux-x64.zip");
  assert.match(CAS_RELEASES, /^https:\/\/api\.github\.com\/repos\/Rhyslos\/Cas\/releases/);
  assert.equal(casVersion("Cas 0.35.0"), "0.35.0");
});

test("the settings migration runs when settings are read", () => {
  const src = readFileSync(new URL("../src/settings.js", import.meta.url), "utf8");
  assert.match(src, /const carried = carryOverOldSettings\(parsed\);/);
});

test("the Windows installer gives .cas files, not .vr, to Ledger, with the Cas icon", () => {
  const conf = JSON.parse(readFileSync(new URL("../src-tauri/tauri.conf.json", import.meta.url), "utf8"));
  const assoc = conf.bundle.fileAssociations.find((a) => a.name === "Cas.Program");
  assert.deepEqual(assoc.ext, ["cas"]);
  assert.ok(!conf.bundle.fileAssociations.some((a) => a.ext.includes("vr")));
  assert.equal(conf.bundle.resources["icons/cas.ico"], "cas.ico");
  const nsh = readFileSync(new URL("../src-tauri/windows/hooks.nsh", import.meta.url), "utf8");
  assert.match(nsh, /Cas\.Program\\DefaultIcon" "" "\$INSTDIR\\cas\.ico"/);
});
