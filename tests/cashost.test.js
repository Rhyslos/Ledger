// A Cas game an engine runs (src/cashost.js): Ledger finds the game's folder by the library the
// engine left there, and knows `entity` and the engine's names on hover, in suggestions, for F12
// and when renaming. tests/fixtures/cas-info-hosted.json is what Cas 0.41 wrote for
// tests/fixtures/cas-hosted/code/Hero.cas (with its tools cut down); with a real one
// (CAS=path/to/cas npm test) the last tests run it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { EditorState } from "@codemirror/state";
import { CompletionContext } from "@codemirror/autocomplete";
import { initCasNav } from "../src/casnav.js";
import { casComplete, casRoot, compareVersions, casVersion, parseCasCheck, setCasSmart } from "../src/cas.js";
import { CAS_HOST, CAS_HOST_FROM, casHostUpdate, hostRuns, isHostFile, parseCasHost } from "../src/cashost.js";

const slash = (p) => String(p).replace(/\\/g, "/");
const GAME = slash(fileURLToPath(new URL("./fixtures/cas-hosted", import.meta.url)));
const read = (rel) => readFileSync(join(GAME, rel), "utf8").replace(/\r\n/g, "\n");
const HOST = parseCasHost(read(".cas-host/host.json"));
const INFO = readFileSync(new URL("./fixtures/cas-info-hosted.json", import.meta.url), "utf8");
const HERO = read("code/Hero.cas"), PATH = `${GAME}/code/Hero.cas`;

test("host.json is read, and anything else is no host", () => {
  assert.deepEqual(HOST, { program: "Cascade Engine", library: "game", whole: "whole-game", fields: [{ name: "entity", type: "Entity" }] });
  for (const bad of ["", "{", "[]", "null", '{"format": 2, "program": "X", "library": "game"}', '{"format": 1, "library": "game"}']) assert.equal(parseCasHost(bad), null, bad);
  assert.match(casHostUpdate(HOST), /Update Cas in Settings › Cas/);
  assert.match(hostRuns(HOST), /press Play there/);
});

test("the game's folder is where the engine left its library, whatever main.cas is inside", () => {
  const host = (d) => d === "C:/game", main = (d) => d === "C:/game/code";
  assert.equal(casRoot("C:/game/code/deep/a.cas", main, host), "C:/game");
  assert.equal(casRoot("C:/game/.cas-host/game.cas", () => false, host), "C:/game");
  assert.equal(casRoot("C:/other/code/a.cas", () => false, host), "C:/other/code");
  assert.equal(casRoot("C:/game/code/deep/a.cas", main), "C:/game/code");
  assert.ok(isHostFile("C:\\game\\.cas-host\\game.cas") && isHostFile(".cas-host/game.cas") && !isHostFile("C:/game/cas-host/a.cas"));
});

/** Ledger's stand-in for the hosted game, asking `run` for what cas says. */
function ledger(run, answers = {}) {
  const said = { toasts: [], opened: [], locations: null, edits: null };
  const S = { bufs: new Map(), root: GAME };
  const app = {
    S, said, norm: slash, join: (a, b) => slash(join(a, b)), base: (p) => slash(p).split("/").pop(), isUnder: () => true,
    esc: String, renderMd: (md) => md, pathToUri: (p) => p,
    bufListeners: [], activeHooks: [], saveHooks: [], settingHooks: [], extraExt: [], settings: {},
    get view() { return { state: S.bufs.get(app.active).state }; },
    casProgram: () => "cas", haveCas: async () => true,
    casProjectOf: async () => ({ root: GAME, main: `${GAME}/${CAS_HOST}/whole-game.cas`, host: HOST }),
    toast: (m) => said.toasts.push(m),
    promptText: async () => { said.prompted = true; return answers.name; },
    choose: async (_, opts) => opts[0],
    openFile: async (path, at) => said.opened.push({ path, line: at?.line }),
    showLocations: async (_, locs) => { said.locations = locs; },
    applyWorkspaceEdit: async (we) => { said.edits = we.changes; return Object.keys(we.changes).length; },
    async invoke(cmd, a) {
      if (cmd === "tool_info") return "cas";
      if (cmd === "read_file") return readFileSync(a.path, "utf8");
      if (cmd === "run_capture") return run(a);
      if (cmd === "list_dir") throw new Error("no folder");
      if (cmd === "file_stats") return a.paths.map((p) => (existsSync(p) ? 1 : null));
      throw new Error("not here: " + cmd);
    },
    open(path, doc) { S.bufs.set(path, { lang: "cas", dirty: false, state: EditorState.create({ doc }) }); app.active = path; return path; },
  };
  app.nav = initCasNav(app, []);
  return app;
}
const recorded = (a) => (a.args[0] === "--version" ? { code: 0, out: "Cas 0.41.0\n", err: "" } : { code: 0, out: INFO, err: "" });
const at = (word, text = HERO) => text.indexOf(word) + 1;
const suggest = async (app, doc, upTo) => {
  app.open(PATH, doc);
  const r = await casComplete(new CompletionContext(app.S.bufs.get(PATH).state, doc.indexOf(upTo) + upTo.length, true));
  return r?.options ?? [];
};

test("hover says what the engine's names are for, and the game's own comments", async () => {
  const app = ledger(recorded);
  app.open(PATH, HERO);
  assert.match(await app.nav.info(PATH, at("entity.position")), /^`entity — field, Entity`\n\nGiven to every module by Cascade Engine/);
  const position = await app.nav.info(PATH, at("position: Input"));
  assert.match(position, /^`position — field, Vector2[^`]*`\n\nWhere it is, in units; relative to its parent, if it has one\.\n\nEntity's, from Cascade Engine/);
  assert.doesNotMatch(position, /\.cas-host/);
  assert.match(await app.nav.info(PATH, at("Input.pointer")), /What the player presses[^]*From Cascade Engine/);
  const speed = await app.nav.info(PATH, at("speed: 5"));
  assert.match(speed, /How fast it walks, in units a second\.\n\nHero's, in code\/Hero\.cas, line 5/);
  setCasSmart(null);
});

test("after entity. come the engine's fields and methods with their words, and entity itself is offered", async () => {
  const app = ledger(recorded);
  const names = await suggest(app, HERO.replace("entity.position:", "entity."), "        entity.");
  const position = names.find((o) => o.label === "position");
  assert.match(position.info, /^Where it is, in units/);
  assert.ok(names.some((o) => o.label === "hasTag" && o.info === "Whether it has this tag."));
  assert.ok((await suggest(app, HERO.replace("entity.parent.hasTag", "entity.parent."), "is entity.parent.")).some((o) => o.label === "hasTag"));
  const given = (await suggest(app, HERO.replace("        entity.position:", "        en"), "        en")).find((o) => o.label === "entity");
  assert.equal(given?.detail, "Entity");
  assert.ok((await suggest(app, 'import Input from "\nend\n', 'from "')).some((o) => o.label === "game" && o.detail === "Cascade Engine's library"));
  setCasSmart(null);
});

test("F12 goes into the engine's library, from its names, from entity and from \"game\"", async () => {
  const app = ledger(recorded);
  app.open(PATH, HERO);
  const lines = read(".cas-host/game.cas").split("\n"), line = (t) => lines.findIndex((l) => l.includes(t));
  await app.nav.definition(PATH, at("position: Input"));
  await app.nav.definition(PATH, at("entity.position"));
  await app.nav.definition(PATH, at('game"'));
  const file = `${GAME}/.cas-host/game.cas`;
  assert.deepEqual(app.said.opened, [{ path: file, line: line("position:") }, { path: file, line: line("module Entity") }, { path: file, line: undefined }]);
  setCasSmart(null);
});

test("the engine's names, its tags and entity aren't renamed here, and it says why", async () => {
  const app = ledger(recorded, { name: "place" });
  app.open(PATH, HERO);
  for (const [word, want] of [
    ["position: Input", /position is one of Cascade Engine's own names/],
    ["Enemy", /Enemy comes from the game in Cascade Engine: rename the thing itself there/],
    ["entity.position", /entity is given to every module by Cascade Engine/],
  ]) {
    await app.nav.rename(PATH, at(word));
    assert.match(app.said.toasts.at(-1), want);
  }
  assert.ok(!app.said.prompted && !app.said.edits);
  setCasSmart(null);
});

// ---------- with a real Cas (0.41 or newer) ----------
const CAS = process.env.CAS || "cas";
const real = (a) => { const r = spawnSync(CAS, a.args, { cwd: a.cwd === "." ? undefined : a.cwd, input: a.input, encoding: "utf8" }); return { code: r.status, out: r.stdout ?? "", err: r.stderr ?? "" }; };
const version = casVersion(spawnSync(CAS, ["--version"], { encoding: "utf8" }).stdout ?? "");
const skip = version && compareVersions(version, CAS_HOST_FROM) >= 0 ? false : "no Cas 0.41 here";

test("real Cas: every file of the game checks clean from Ledger", { skip }, () => {
  for (const f of ["code/Hero.cas", "code/Door.cas", ".cas-host/whole-game.cas", ".cas-host/game.cas"]) {
    assert.deepEqual(parseCasCheck(real({ cwd: GAME, args: ["check", "--json", f] }).out), [], f);
  }
});

test("real Cas: uses in files that don't import each other are found through the whole game", { skip }, async () => {
  const app = ledger(real);
  app.open(PATH, HERO);
  await app.nav.references(PATH, at("speed: 5"));
  assert.deepEqual([...new Set(app.said.locations.map((l) => l.path.slice(GAME.length + 1)))].sort(), ["code/Door.cas", "code/Hero.cas"]);
  setCasSmart(null);
});

test("real Cas: a rename reaches the game's other files, but not code kept inside an entity's file", { skip }, async () => {
  const app = ledger(real, { name: "pace" });
  app.open(PATH, HERO);
  await app.nav.rename(PATH, at("speed: 5"));
  assert.deepEqual(Object.keys(app.said.edits).map((p) => p.slice(GAME.length + 1)).sort(), ["code/Door.cas", "code/Hero.cas"]);
  assert.match(app.said.toasts.at(-1), /Entities already using speed in Cascade Engine keep its old name/);
  app.said.edits = null;
  await app.nav.rename(PATH, at("Hero {"));
  assert.equal(app.said.edits, null);
  assert.match(app.said.toasts.at(-1), /Hero is also in the code kept inside enemies\/slime\.centity/);
  setCasSmart(null);
});
