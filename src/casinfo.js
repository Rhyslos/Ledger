// What `cas info` says about a Cas program (Cas 0.14 and newer), and the smart editing Ledger
// builds on it: go to definition, rename everywhere, a name's type on hover, and suggestions that
// know a value's type. `cas format --stdin` mistakes are read here too.
//
// Everything here works on the JSON alone (its shape is Cas's docs/editor-json.md), so it can be
// tested without Ledger; casnav.js runs cas and wires it into the editor.
//
// Lines and columns are counted from 1, as Cas writes them, and a column counts letters, not the
// UTF-16 units the editor counts in: unitCol and letterCol turn one into the other.
import { casBlank } from "./cas.js";
import { hostField, madeByHost } from "./cashost.js";

/** The first Cas with `cas info` and `cas format`. */
export const CAS_SMART_FROM = "0.14.0";
/** What an older Cas gets when asked for one of these. */
export const CAS_UPDATE = "Update Cas in Settings › Cas to use this: going to a definition, renaming, types on hover, suggestions after a dot and Format need Cas 0.14 or newer.";

// Cas's own words, which couldn't be names before Cas 0.20 (Cas's src/words.rs), and the names
// Cas keeps for a module with a state of its own. single, private, static and base came in Cas
// 0.17, which also kept can and ability for 0.18's abilities; self was never a name (before 0.21 it
// was a mistake saying Cas has none, and since 0.21 it's the module itself). Since 0.20, `cas info` lists its
// words itself (words.kept, never names, and words.inPlace, names outside their place), and those
// are used instead: this list is only for an older Cas, which kept all of these.
export const CAS_WORDS = new Set(`int bigInt float bool string Array key Timer Cooldown Task Grid Vector2 Vector3 Rotation
  Colour Color true false nothing delta dt print end lock is then or not check when state loop stop skip return in by
  either module assembly has method new like destroy data attach update enter exit event send link unlink async await
  wait after every all first tween over ease try error assert test export import from init quit strict Maths Random
  Save Ease single private static base ability can self`.split(/\s+/).filter(Boolean));
const KEPT = new Set(["state", "stateTime", "stateOrigin"]);

/** Whether a word is a name Cas allows: letters (a to z), digits and _, not starting with a digit. */
export const isCasName = (s) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(String(s ?? ""));

const slash = (f) => String(f ?? "").replace(/\\/g, "/").replace(/^\.\//, "");

/**
 * `cas info`'s JSON, checked and tidied: { format, cas, file, files, definitions, uses, mistakes,
 * tools }, with file names using /. Gives null when the text isn't that JSON (an older Cas, or it
 * couldn't run), or when its "format" is one Ledger doesn't know.
 */
export function parseCasInfo(text) {
  const s = String(text ?? "");
  const at = s.indexOf("{");
  if (at < 0) return null;
  let j;
  try { j = JSON.parse(s.slice(at, s.lastIndexOf("}") + 1)); } catch { return null; }
  if (!j || typeof j !== "object" || j.format !== 1 || !Array.isArray(j.definitions) || !Array.isArray(j.uses)) return null;
  const definitions = j.definitions.filter((d) => d && typeof d.name === "string" && typeof d.file === "string")
    .map((d) => ({ ...d, file: slash(d.file), visible: d.visible ? { ...d.visible, file: slash(d.visible.file) } : null, members: Array.isArray(d.members) ? d.members : undefined }));
  const byId = new Map(definitions.map((d) => [d.id, d]));
  const uses = j.uses.filter((u) => u && typeof u.file === "string" && byId.has(u.definition)).map((u) => ({ ...u, file: slash(u.file) }));
  const tools = (Array.isArray(j.tools) ? j.tools : []).filter((t) => t && typeof t.name === "string" && typeof t.type === "string");
  const mistakes = (Array.isArray(j.mistakes) ? j.mistakes : []).filter((m) => m && typeof m.message === "string").map((m) => ({ ...m, file: slash(m.file) }));
  // Cas 0.20's words: null from an older Cas, which doesn't list them.
  const strings = (x) => (Array.isArray(x) ? new Set(x.filter((w) => typeof w === "string")) : null);
  const kept = strings(j.words?.kept), inPlace = strings(j.words?.inPlace);
  const words = kept ? { kept, inPlace: inPlace ?? new Set() } : null;
  return { format: 1, cas: String(j.cas ?? ""), file: slash(j.file), files: (Array.isArray(j.files) ? j.files : []).map(slash), definitions, byId, uses, mistakes, listsMistakes: Array.isArray(j.mistakes), tools, words };
}

/**
 * The mistakes and hints in `cas info`'s answer, as `cas check --json` gives them (parseCasCheck's
 * { kind, file, line, column, message }), for showing while typing. A mistake that names no file is
 * the file asked about's. Null when the answer doesn't list mistakes at all, so nothing is cleared.
 */
export function typedMistakes(info) {
  if (!info?.listsMistakes) return null;
  return info.mistakes.map((m) => ({
    kind: m.kind === "hint" ? "hint" : "mistake", file: m.file || info.file,
    line: Math.max(1, +m.line || 1), column: Math.max(1, +m.column || 1), message: m.message,
  })).filter((m) => m.file);
}

/** Whether the cas command's words say it doesn't have this command (an older Cas). */
export const isOldCasAnswer = (text) => /doesn't know that command|doesn't know `--stdin`|doesn't know `info`|doesn't know `format`/i.test(String(text ?? ""));

// ----- columns: Cas counts letters, the editor counts UTF-16 units -----

/** The editor's column (from 0, in UTF-16 units) of Cas's column `col` (from 1, in letters) on `line`. */
export function unitCol(line, col) {
  let units = 0, letters = 1;
  for (const ch of String(line ?? "")) {
    if (letters >= col) break;
    units += ch.length;
    letters++;
  }
  return units + Math.max(0, col - letters);
}
/** Cas's column (from 1, in letters) of the editor's column `units` (from 0) on `line`. */
export function letterCol(line, units) {
  return [...String(line ?? "").slice(0, units)].length + 1;
}

// ----- finding names -----

const covers = (x, line, col) => x.line === line && col >= x.column && col <= x.column + x.length;
const defSpot = (d) => ({ file: d.file, line: d.line, column: d.column, length: (d.endColumn ?? d.column + d.name.length) - d.column });

/**
 * The name at a place in a file (line and column from 1, column in letters; the place just after
 * a name counts too): { def, spot, isDefinition }, or null when nothing Cas knows is there.
 */
export function nameAt(info, file, line, col) {
  if (!info) return null;
  file = slash(file);
  for (const d of info.definitions) {
    const s = defSpot(d);
    if (s.file === file && covers(s, line, col)) return { def: d, spot: s, isDefinition: true };
  }
  for (const u of info.uses) if (u.file === file && covers(u, line, col)) return { def: info.byId.get(u.definition), spot: u, isDefinition: false };
  return null;
}

/** A definition's key, the same across two runs of cas info (ids aren't): where its name is written. */
export const defKey = (d) => `${d.file}:${d.line}:${d.column}:${d.name}`;
/** The same definition in another run's info, or null. */
export const sameDef = (info, d) => info?.definitions.find((x) => defKey(x) === defKey(d)) ?? null;

/** Every place a definition's name is written: its definition and its uses, in each run given, once each. */
export function placesOf(infos, def) {
  const out = new Map();
  for (const info of infos) {
    const d = info && sameDef(info, def);
    if (!d) continue;
    const s = defSpot(d);
    out.set(`${s.file}:${s.line}:${s.column}`, s);
    for (const u of info.uses) if (u.definition === d.id) out.set(`${u.file}:${u.line}:${u.column}`, { file: u.file, line: u.line, column: u.column, length: u.length });
  }
  return [...out.values()].sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line || a.column - b.column));
}

/** Whether a name can be used from another file: it's exported, or it belongs to something exported. */
export function usedElsewhere(info, def) {
  for (let d = def, i = 0; d && i < 16; d = info.byId.get(d.inside), i++) if (d.exported) return true;
  return false;
}

// ----- what a name is -----

/**
 * "hp — field, int": the name, what it is, and its type (left out when it says no more than the
 * kind). Cas 0.17's marks come before the kind: "count — static field, int", "rage — private
 * field, int", "Game — single module".
 */
export function describe(def) {
  const type = String(def.type ?? "");
  const shown = !type || type === def.kind ? "" : `, ${type}`;
  const marks = [def.private === true && "private", def.static === true && "static", def.single === true && "single"].filter(Boolean);
  return `${def.kind === "option" && def.path ? def.path : def.name} — ${[...marks, def.kind].join(" ")}${shown}`;
}

/** A starting value as Cas would write it (`cas info`'s "start", Cas 0.19), or "" when it's worked out. */
export function startText(start) {
  if (!start || typeof start !== "object") return "";
  const v = start.value;
  const list = (x) => `[${x.map((n) => (typeof n === "number" ? String(Math.round(n * 1e4) / 1e4) : String(n))).join(", ")}]`;
  switch (start.kind) {
    case "nothing": return "nothing";
    case "string": return typeof v === "string" ? JSON.stringify(v) : "";
    case "option": return typeof v === "string" ? (start.state ? `${start.state}.${v}` : v) : "";
  }
  if (Array.isArray(v)) return list(v);
  return typeof v === "number" || typeof v === "string" || typeof v === "boolean" ? String(v) : "";
}

/**
 * A field's hover line with its starting value and its hints for a Properties panel (Cas 0.19's
 * "start" and 0.20's "range" and "tip"): `speed — field, float = 5, 0 to 10, "How fast it walks"`.
 */
export function summary(def) {
  let out = describe(def);
  const start = startText(def.start);
  if (start) out += ` = ${start}`;
  if (Array.isArray(def.range) && def.range.length === 2) out += `, ${def.range[0]} to ${def.range[1]}`;
  if (typeof def.tip === "string" && def.tip) out += `, "${def.tip}"`;
  return out.replace(/`/g, "'");
}

/** Whether a type is a module's or an assembly's (Goblin, not a data block, a list or a number): what can be a key from Cas 0.22. */
export const isModuleType = (info, type) => {
  const d = typeDef(info, type);
  return !!d && (d.kind === "module" || d.kind === "assembly");
};

/**
 * The note hover adds to a loop's key named by a module's type (Cas 0.22): in
 * `loop (Goblin g, int n in loot)`, `g` is each key, checked to be a Goblin as it's taken out.
 * `lineText` is the line the name is defined on. "" for anything else.
 */
export function loopKeyNote(info, def, lineText) {
  if (def?.kind !== "variable" || !isModuleType(info, def.type)) return "";
  const m = new RegExp(`\\bloop\\s*\\(\\s*${def.type}\\s+${def.name}\\s*,\\s*[\\w()]+\\s+\\w+\\s+in\\s+([\\w.]+)`).exec(String(lineText ?? ""));
  return m ? `Each key of \`${m[1]}\`, a ${def.type}: every key is checked to be one as it's taken out. When a ${def.type} is destroyed, its item leaves the array.` : "";
}

/** What hover says about the type `key`: what a key can hold, modules too from Cas 0.22. */
export function keyMarkdown(cas) {
  return "`key` — the type of an array's keys\n\nIt holds text, a state's option, a whole number" + (atLeast(cas, "0.22.0") ? " or a module (`loot[goblin]: 3;`). When a module is destroyed, its item leaves every array keyed by it; a loop can name such keys by the module's type: `loop (Goblin g, int n in loot)`." : ".") +
    " Used in a loop to go through keys and values together: `loop (key k, int price in prices)`.";
}

/**
 * What can go between `[ ]` after an array (`loot[`), or as the key in `loot.get(`: the values in
 * reach that hold a module, which can be keys from Cas 0.22, as
 * suggestions to put first. [] when the chain isn't an array, or for an older Cas.
 */
export function keySuggestions(info, file, line, chain, first) {
  if (!info || !atLeast(info.cas, "0.22.0") || !chain.length) return [];
  const found = resolveChain(info, file, line, chain, first);
  if (found?.type !== "Array") return [];
  return moduleValues(info, file, line).map((d) => ({ label: d.name, detail: d.type, kind: d.kind, info: "A module as a key", insert: d.name }));
}

/** The values in reach at a line (variables, a method's values, fields) that hold a module: goblin, not Goblin. */
function moduleValues(info, file, line) {
  return namesHere(info, file, line).filter((d) => ["variable", "parameter", "field"].includes(d.kind) && isModuleType(info, d.type));
}

/**
 * What can go second in `Save.read("game", …)` (Cas 0.22), or in `Json.read(text, …)` when `from`
 * is "json" (Cas 0.36): the single modules (`Game`), then the module values in reach (`hero`), each
 * of which a save, or JSON text, can be put into. [] for a Cas too old for it.
 */
export function saveIntoSuggestions(info, file, line, from = "save") {
  const json = from === "json";
  if (!info || !atLeast(info.cas, json ? "0.36.0" : "0.22.0")) return [];
  const say = json ? "Put the text's values into it" : "Put the save back into it";
  const singles = info.definitions.filter((d) => (d.kind === "module" || d.kind === "assembly") && d.single === true && d.inside == null);
  return [
    ...singles.map((d) => ({ label: d.name, detail: `single ${d.kind}`, kind: d.kind, info: say, insert: d.name })),
    ...moduleValues(info, file, line).map((d) => ({ label: d.name, detail: d.type, kind: d.kind, info: say, insert: d.name })),
  ];
}

/**
 * The word a Cas writes for a module's name as a value: `Blueprint` from Cas 0.24, `Kind` from
 * 0.20 to 0.23 (Cas's decision 177 renamed it, and `Kind` is a plain name again). An unknown Cas is new.
 */
export const blueprintWord = (cas) => (atLeast(cas, "0.24.0") ? "Blueprint" : "Kind");
/**
 * What a blueprint type can name: `Blueprint(Component)` → "Component", a plain `Blueprint` → null
 * (any module), and undefined when the type isn't a blueprint. An older Cas's `Kind…` counts.
 */
export function blueprintOf(info, type) {
  const m = new RegExp(`^${blueprintWord(info?.cas)}(?:\\((\\w+)\\))?$`).exec(String(type ?? "").trim());
  return m ? m[1] ?? null : undefined;
}

/** The modules a blueprint can name (Cas 0.20): `Blueprint` any module, `Blueprint(Component)` those that fit Component. */
export function blueprintFits(info, of) {
  const templates = info.definitions.filter((d) => (d.kind === "module" || d.kind === "assembly") && d.single !== true && d.inside == null);
  if (!of) return templates;
  const target = info.definitions.find((d) => d.name === of && (d.kind === "ability" || d.kind === "module" || d.kind === "assembly") && d.inside == null);
  if (!target) return [];
  if (target.kind === "ability") return templates.filter((d) => abilitiesOf(d).includes(of));
  // A module: itself, and those built on it with like (which get its parts, marked as from it).
  return templates.filter((d) => d === target || d.members?.some((m) => m.from === of));
}

/** A blueprint's type in plain words: "a blueprint, naming Health, Mana, or any module that can Component". */
export function blueprintWords(info, type) {
  const of = blueprintOf(info, type) ?? null;
  if (!of) return "a blueprint, naming any module";
  const target = info?.definitions.find((d) => d.name === of && d.inside == null && ["ability", "module", "assembly"].includes(d.kind));
  const fits = info ? blueprintFits(info, of).map((d) => d.name).filter((n) => n !== of) : [];
  const some = fits.slice(0, 6).join(", ") + (fits.length > 6 ? ", …" : "");
  if (target?.kind === "module" || target?.kind === "assembly") return `a blueprint, naming ${of}${some ? `, ${some}` : ""}, or any module built on ${of} with like`;
  return `a blueprint, naming ${some ? `${some}, or ` : ""}any module that can ${of}`;
}

/** The abilities a module has, or an ability builds on, in words: "Hittable", "Burnable and Hittable". */
const andList = (xs) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
const abilitiesOf = (def) => (Array.isArray(def.can) ? def.can.filter((x) => typeof x === "string") : []);

/** Where a definition is and what it belongs to, in words: "Goblin's, in enemies.cas, line 3". */
export function whereIs(info, def) {
  const owner = def.inside != null ? info.byId.get(def.inside) : null;
  const host = madeByHost(info, def);
  if (host) return owner ? `${owner.name}'s, from ${host}` : `From ${host}`;
  return `${owner ? `${owner.name}'s, in ` : "In "}${def.file}, line ${def.line}`;
}

/** The Markdown shown on hover and on Ctrl K for a name a program defines. */
export function definitionMarkdown(info, def) {
  // What the comment right above it says (Cas 0.41): the words the game's author, or an engine, gave it.
  const about = aboutOf(def);
  const text = definitionFacts(info, def);
  if (!about) return text;
  const i = text.indexOf("\n\n");
  return text.slice(0, i) + "\n\n" + escapeMd(about).replace(/\n/g, "  \n") + text.slice(i);
}
/** What the comment right above a definition says, or "". */
export const aboutOf = (def) => (typeof def?.about === "string" ? def.about.trim() : "");
// A comment is plain words, so what Markdown would read as marks (<, *, _, #, [) is shown as written; `code` stays code.
const escapeMd = (t) => t.split(/(`[^`\n]*`)/).map((part, i) => (i % 2 ? part : part.replace(/[\\<>*_#[\]|~]/g, "\\$&"))).join("");
function definitionFacts(info, def) {
  const can = abilitiesOf(def);
  const what = [];
  if (can.length) what.push(def.kind === "ability" ? `Builds on ${andList(can)}: it lists their methods too.` : `Can ${andList(can)}: it fits wherever ${can.length === 1 ? "that is" : "one of those is"} asked for.`);
  if (def.kind === "ability") what.push("An ability lists methods that different modules can all have; a module promises them with `can`.");
  if (def.single === true) what.push(`One of a kind, used by its name: \`${def.name}.\``);
  if (def.static === true) {
    const owner = info.byId.get(def.inside);
    what.push(`Shared by every ${owner?.name ?? "one"}, used with the module's name${owner ? `: \`${owner.name}.${def.name}\`` : ""}.`);
  }
  if (def.private === true) {
    const owner = info.byId.get(def.inside);
    what.push(`Only ${owner?.name ?? "its module"}'s own code (and modules built on it with \`like\`) can use it.`);
  }
  if (typeof def.group === "string" && def.group) what.push(`Under **${def.group}** in a Properties panel.`);
  if (Array.isArray(def.range) && def.range.length === 2) what.push(`A Properties panel's slider goes from ${def.range[0]} to ${def.range[1]}; Cas never holds the value to it.`);
  // Blueprints (Cas 0.20's kinds, renamed in 0.24), each read plainly.
  const word = blueprintWord(info?.cas), type = String(def.type ?? "");
  const blueprints = [...new Set(type.match(new RegExp(`\\b${word}(?:\\(\\w+\\))?`, "g")) ?? [])];
  for (const k of blueprints) what.push(`\`${k}\` is ${blueprintWords(info, k)}: a module's name, written as it is (no quotes).`);
  // What `new` makes from it (Cas 0.23).
  const makes = atLeast(info?.cas, "0.23.0");
  if (def.kind === "parameter" && blueprints.length) what.push(`Inside its method, \`${def.name}\` also stands for the module named, as a type${makes ? `, and \`new ${def.name}\` makes exactly one` : ""}.`);
  else if (makes && def.kind !== "method" && blueprintOf(info, type) !== undefined) {
    const of = blueprintOf(info, type);
    what.push(`\`new ${def.name}\` makes a module from it${of ? `, kept as a ${of}` : ""}; ask what it really is with \`is … like …?\`.`);
  } else if (makes && def.kind !== "method" && blueprintOf(info, /^Array\((.*)\)$/.exec(type.trim())?.[1]) !== undefined) {
    what.push(`\`new ${def.name}[0]\` makes a module from one of its blueprints.`);
  }
  // Modules that take a type (Cas 0.25): what one takes, and a filled-in one's members with it put in.
  if (def.takes?.length) {
    const lim = def.takes.filter((t) => t.like || t.can).map((t) => (t.like ? `\`${t.name}\` must be ${t.like} or a module built on it` : `\`${t.name}\` must be a module that can ${t.can}`));
    what.push(`Takes ${def.takes.length === 1 ? "a type" : `${def.takes.length} types`}: \`${headText(def)}\`. Give ${def.takes.length === 1 ? "it" : "them"} where it's used, as \`${def.name}(${def.takes.map((t) => t.like ?? "Bullet").join(", ")}) x: new ${def.name};\`: \`new ${def.name}\` takes its type from the variable.${lim.length ? ` ${lim.join("; ")}.` : ""}`);
  }
  if (def.kind !== "module" && def.kind !== "assembly") {
    for (const t of filledTypesIn(info, type).slice(0, 2)) {
      const f = filledIn(info, t);
      const put = [...f.map].map(([k, v]) => `\`${k}\` as \`${v}\``).join(", ");
      const list = f.members.filter((m) => m.kind !== "kept" && m.static !== true).slice(0, 8).map((m) => `\`${m.name}\` (\`${m.type}\`)`);
      what.push(`\`${t}\` is ${f.def.name} with ${put}${list.length ? `: ${andList(list)}` : ""}.`);
    }
  }
  // Cas 0.26's values that keep going: a Spring, a Tween kept as a value, and a game's own Random.
  const extra = def.kind !== "method" && def.kind !== "module" ? valueTypeNote(type, info?.cas, def.name) : "";
  if (extra) what.push(extra);
  const gives = /^(?:async\s+)?method\s+(.+?)\(/.exec(type)?.[1];
  const named = [...type.matchAll(new RegExp(`\\b${word}(?:\\(\\w+\\))?\\s+(\\w+)`, "g"))].map((m) => m[1]);
  if (gives && named.some((k) => new RegExp(`\\b${k}\\b`).test(gives))) what.push("Called with a module's name, it gives back that very module (or `nothing`), known before running.");
  return `\`${summary(def)}\`\n\n${whereIs(info, def)}${def.exported && !madeByHost(info, def) ? " (exported)" : ""}${def.locked ? " (locked: can't be given a new value)" : ""}` +
    (what.length ? "\n\n" + what.join(" ") : "");
}
/**
 * What a value of one of Cas 0.26's new types does, for hover on a name holding one (`name`, as
 * the examples use it): a `Spring`, a `Tween` kept as a value, or a game's own `Random`. "" for
 * any other type, or a Cas older than 0.26.
 */
export function valueTypeNote(type, cas, name) {
  const t = String(type ?? "").trim();
  if (!atLeast(cas, "0.26.0")) return "";
  const n = name || { Spring: "smooth", Tween: "slide", Random: "dice" }[t];
  if (t === "Spring") return `A spring: \`${n}.follow(now, target, delta)\` moves a number or a vector smoothly towards a target that may move, never past it, and is put back in the value it follows (\`at: ${n}.follow(at, target, delta);\`). \`${n}.reset();\` takes its speed away, for a camera cut. Made from about how many seconds it takes to catch up (\`Spring ${n}: 0.3;\`); one spring follows one value, and a save doesn't keep it.`;
  if (t === "Tween") return `A tween kept as a value (\`Tween ${n}: tween door.at: [0, 5, 0] over 1.5;\`): \`${n}.stop();\` stops it, leaving the value where it's got to, \`${n}.done()\` says whether it's no longer sliding (arrived, stopped or replaced), and \`await ${n};\` waits until it's done. A save doesn't keep it.`;
  if (t === "Random") return `A random generator of the game's own, made from a seed (\`Random ${n}: 42;\`): \`${n}.int(1, 6)\`, \`${n}.pick(loot)\`, \`loot.shuffle(${n})\` and the rest of Random's tools but \`seed\`. The same numbers every run, on every computer, and apart from the shared \`Random\` and \`Random.seed\`. A save keeps where it's got to; \`${n}: 7;\` starts it again from a new seed.`;
  return "";
}

/** What hover says on the word `Spring` or `Tween` (Cas 0.26), or on `Random` written as a type (`Random dice: 42;`). */
export function typeWordMarkdown(word, cas) {
  const head = { Spring: "`Spring` — a value's smooth follower", Tween: "`Tween` — a tween kept as a value", Random: "`Random` — a random generator of the game's own" }[word];
  const note = head ? valueTypeNote(word, cas) : "";
  return note ? `${head}\n\n${note}` : "";
}

/**
 * What hover and Ctrl K say about `self` (Cas 0.21) on a line of a file: "self — this Goblin
 * itself", the module whose own code holds the line, or how `self` is used when no module's does.
 */
export function selfMarkdown(info, file, line) {
  const here = moduleAt(info, file, line);
  if (!here) return "`self` — the module whose code is running\n\nIt only means something inside a module's own code: its methods, `init`, `update`, `enter`, `exit` and its fields' starting values.";
  if (here.single === true) return `\`self — ${here.name} itself\`\n\n${here.name} is a single module, so \`self\` is the same as \`${here.name}\`. Use it as a value (\`send Started(self);\`), or \`self.\` for its fields and methods.`;
  return `\`self — this ${here.name} itself\`\n\nThe very ${here.name} whose code is running. Use it as a value (\`World.foes.add(self);\`, \`other == self\`), or \`self.hp\` for a field, even when a method's value has the same name.`;
}

/** Whether `cas` (a version, "0.22.1") is `want` or newer; an empty or odd version counts as new. */
const atLeast = (cas, want) => {
  const a = /^(\d+)\.(\d+)\.(\d+)/.exec(String(cas ?? "")), b = /^(\d+)\.(\d+)\.(\d+)/.exec(want);
  if (!a) return true;
  for (let i = 1; i <= 3; i++) if (+a[i] !== +b[i]) return +a[i] > +b[i];
  return true;
};

/**
 * What Cas 0.22 added to Save's tools, which `cas info` doesn't list in their signatures: saving
 * a module and reading one back (decision 172). Said on hover and in the suggestion's help, so
 * `Save.read("game", Game)` is known while typing; and for `Json.write` (Cas 0.36), what it leaves
 * out of a module. Cas 0.38's sum, min and max on an array list a rule in their signature that can
 * be left out, so that's said too, and convert says it's what other languages call map.
 * "" for other tools, or an older Cas.
 */
export function toolNote(tool, cas) {
  // Json (Cas 0.36): its help says what read does with text that doesn't fit; write's leaves out what isn't written.
  if (tool?.type === "Json" && tool.box && tool.name === "write") return "A module is written as its public fields, `\"state\"` first: private and static fields are left out, and a field holding another module is written as `null`.";
  if (tool?.type === "Array" && !tool.box && atLeast(cas, "0.38.0")) {
    if (tool.name === "sum") return "The rule can be left out: `scores.sum()` adds up the numbers themselves, and `units.sum(Unit u => u.cost)` what the rule gives.";
    if (tool.name === "min" || tool.name === "max") return `The rule can be left out: \`scores.${tool.name}()\` is the ${tool.name === "min" ? "smallest" : "largest"} number, and \`units.${tool.name}(Unit u => u.at.distanceSquared(me))\` the ${tool.name === "min" ? "nearest" : "furthest"} unit itself.`;
    if (tool.name === "convert") return "What other languages call `map`: `units.convert(Unit u => u.at)` is every unit's place.";
    return "";
  }
  // A state's from (Cas 0.45, and a place from 0.47): what to fall back on, and how a path is written.
  if (tool?.type === "State" && tool.box && tool.name === "from") return "It gives one of that state's options, so `Item.from(name) ?? Oak` has one to fall back on. An option inside another is named by its path (`Item.from(\"Fruit.Apple\")`), and capitals matter. A number counts the options in the order a loop goes in, a group not counted, and past either end it's `nothing`.";
  if (tool?.type !== "Save" || !tool.box || !atLeast(cas, "0.22.0")) return "";
  if (tool.name === "read" && !/,/.test(tool.signature)) return "A module comes back too: `Hero h: Save.read(\"hero\");` makes a new Hero with the saved values, without running its `init` or `enter`. `Save.read(\"game\", Game);` puts a save back into a module already made (a single module, or any you have), and a missing save changes nothing.";
  if (tool.name === "write") return "A module can be saved: its fields (private and locked ones too, not static ones), its parts and its state's option. A field holding another module comes back as `nothing`, and an array of modules empty (`cas check` names each with a hint). An array with a module as a key can't be saved.";
  return "";
}

/** The Markdown for one of Cas's ready-made tools: its signature and short help (and what `toolNote` adds). */
export function toolMarkdown(tool, cas) {
  const note = toolNote(tool, cas);
  const on = tool.box && tool.type === "State" ? "every state, after its name (`Item.from`)" : tool.box ? tool.type : tool.type === "Random" ? "a game's own Random generator (`Random dice: 42;`), from its own numbers, apart from the shared `Random`" : `any ${tool.type}`;
  return "```cas\n" + tool.signature + "\n```\n\n" + (tool.help ? tool.help[0].toUpperCase() + tool.help.slice(1) + "." : "") +
    (note ? " " + note : "") + `\n\n*Cas's own tool, on ${on}.*`;
}

// ----- what follows a dot -----

/** The type a value's type is used as for its tools: Array(int) and Array(Goblin) → Array, Grid(int) → Grid. */
export function typeBase(type) {
  const t = String(type ?? "").trim();
  if (!t || /^(async\s+)?method\b|^event\b/.test(t)) return "";
  return /^[A-Za-z_]\w*/.exec(t)?.[0] ?? "";
}

/** The definitions named `name` that can be used by name alone at this line of this file, the nearest first. */
function inScope(info, file, line, name) {
  const here = info.definitions.filter((d) => d.name === name && d.visible && d.visible.file === file && d.visible.from <= line && line <= d.visible.to)
    .sort((a, b) => (a.visible.to - a.visible.from) - (b.visible.to - b.visible.from));
  if (here.length) return here;
  // Something imported from another file: a module, a state, a data block or an exported name.
  return info.definitions.filter((d) => d.name === name && d.inside == null && (d.exported || ["module", "assembly", "ability", "data", "state"].includes(d.kind)));
}

const HOLDS = new Set(["module", "assembly", "data", "state"]);
const VALUE_KINDS = new Set(["module", "assembly", "ability", "data"]);
/** What a value of this type has after its dot: a module's, ability's or data block's definition (with members), or null. */
const typeDef = (info, type) => {
  const t = String(type ?? "").trim(), base = typeBase(t);
  if (!base) return null;
  const def = info.definitions.find((d) => d.name === base && VALUE_KINDS.has(d.kind) && d.inside == null) ?? null;
  if (!def) return null;
  // A module that takes a type (Cas 0.25), filled in: Pool(Bullet) has Pool's members with T as Bullet.
  if (base !== t) {
    const filled = filledIn(info, t);
    return filled ? { ...def, members: filled.members, filledIn: t } : null;
  }
  // A module built on a filled-in one (module BulletPool like Pool(Bullet)) has those members filled in too.
  return info.typed && def.members ? { ...def, members: fillMembers(info, def, new Map()) } : def;
};

// ----- modules that take a type (Cas 0.25) -----
// `cas info` lists a module that takes a type once, with its members typed `T`, and gives a
// variable its filled-in type (`Pool(Bullet)`), but doesn't say what a module takes, so its head is
// read from the code (moduleHead), and addTypeParams marks each module with what it takes.

/** The pieces of a list split by commas outside brackets: "Bullet, Array(int)" → ["Bullet", "Array(int)"]. */
function topSplit(s) {
  const parts = [];
  let depth = 0, start = 0;
  for (let i = 0; i <= s.length; i++) {
    const c = s[i];
    if (c === "(") depth++;
    else if (c === ")") depth--;
    else if ((c === "," && depth === 0) || i === s.length) { const p = s.slice(start, i).trim(); if (p) parts.push(p); start = i + 1; }
  }
  return parts;
}
/** What's inside the brackets opening at `s[i]`, and the index just after them; null when they don't close. */
function bracketed(s, i) {
  if (s[i] !== "(") return null;
  let depth = 0;
  for (let j = i; j < s.length; j++) {
    if (s[j] === "(") depth++;
    else if (s[j] === ")" && --depth === 0) return { inside: s.slice(i + 1, j), end: j + 1 };
  }
  return null;
}
/** A type split into its name and the types given in its brackets: "Pool(Bullet)" → { base: "Pool", args: ["Bullet"] }. */
export function splitType(type) {
  const t = String(type ?? "").trim();
  const m = /^[A-Za-z_]\w*/.exec(t);
  if (!m) return null;
  const b = bracketed(t, m[0].length);
  return { base: m[0], args: b && b.end === t.length ? topSplit(b.inside) : [] };
}

/**
 * A module's head, read from the line it's written on (`column`: where its name starts, in letters):
 * `module Pool(T)`, `module Deck(T like Card)`, `module Targets(T can Hittable)`, `module Pair(K, V)`,
 * `module BulletPool like Pool(Bullet)`. Gives { takes: [{ name, like, can }], like: { name, args } | null }.
 */
export function moduleHead(text, column) {
  const s = String(text ?? "").slice(unitCol(text, column));
  const name = /^[A-Za-z_]\w*/.exec(s);
  if (!name) return null;
  let i = name[0].length;
  const takes = [];
  const own = bracketed(s, s.slice(i).search(/\S/) + i);
  if (own && /^\s*\(/.test(s.slice(i))) {
    for (const p of topSplit(own.inside)) {
      const m = /^([A-Za-z_]\w*)(?:\s+(like|can)\s+([A-Za-z_]\w*))?$/.exec(p);
      if (m) takes.push({ name: m[1], ...(m[2] ? { [m[2]]: m[3] } : {}) });
    }
    i = own.end;
  }
  const like = /^\s*like\s+([A-Za-z_]\w*)/.exec(s.slice(i));
  let likeHead = null;
  if (like) {
    const at = i + like[0].length, b = /^\(/.test(s.slice(at)) ? bracketed(s, at) : null;
    likeHead = { name: like[1], args: b ? topSplit(b.inside) : [] };
  }
  return { takes, like: likeHead };
}

/**
 * Marks each module with what it takes (`takes`) and the filled-in module it's built on (`likeHead`),
 * reading each module's head with `lineOf(file, line)` (its text, or null when it can't be read).
 * Sets `info.typed` when any module takes a type or builds on a filled-in one. Gives the info.
 */
export function addTypeParams(info, lineOf) {
  if (!info) return info;
  for (const d of info.definitions) {
    if ((d.kind !== "module" && d.kind !== "assembly") || d.inside != null) continue;
    const text = lineOf(d.file, d.line);
    const head = text == null ? null : moduleHead(text, d.column);
    if (!head) continue;
    if (head.takes.length) { d.takes = head.takes; info.typed = true; }
    if (head.like) { d.likeHead = head.like; if (head.like.args.length) info.typed = true; }
  }
  return info;
}

/** A type with names put in for others: fillType("Array(T)", T → Bullet) → "Array(Bullet)". Once, so a filled-in name isn't filled again. */
export function fillType(type, map) {
  if (!map?.size) return String(type ?? "");
  return String(type ?? "").replace(/\b[A-Za-z_]\w*\b/g, (w) => (map.has(w) ? map.get(w) : w));
}
const moduleNamed = (info, name) => info.definitions.find((d) => d.name === name && (d.kind === "module" || d.kind === "assembly") && d.inside == null) ?? null;
/** A module's members with its types filled in (`map`: its own names → the types given), and those it gets through like, through each filled-in module up the chain. */
function fillMembers(info, def, map) {
  return (def.members ?? []).map((m) => {
    let holder = def, cur = map;
    for (let i = 0; i < 16 && holder && holder.name !== m.from && holder.likeHead; i++) {
      const next = moduleNamed(info, holder.likeHead.name);
      if (!next) break;
      const nm = new Map();
      (next.takes ?? []).forEach((t, k) => nm.set(t.name, fillType(holder.likeHead.args[k] ?? t.name, cur)));
      holder = next;
      cur = nm;
    }
    const type = fillType(m.type, cur);
    return type === m.type ? m : { ...m, type };
  });
}
/** A filled-in module's type (`Pool(Bullet)`): { def, map, members } with T filled in, or null when it isn't one. */
export function filledIn(info, type) {
  const sp = splitType(type);
  if (!sp?.args.length) return null;
  const def = moduleNamed(info, sp.base);
  if (!def?.takes?.length || def.takes.length !== sp.args.length) return null;
  const map = new Map(def.takes.map((t, i) => [t.name, sp.args[i]]));
  return { def, map, members: fillMembers(info, def, map) };
}
/** Every filled-in module named in a type, outermost first: "Array(Pool(Bullet))" → ["Pool(Bullet)"]. */
export function filledTypesIn(info, type) {
  const t = String(type ?? ""), out = [];
  for (const m of t.matchAll(/\b([A-Za-z_]\w*)\(/g)) {
    const b = bracketed(t, m.index + m[1].length);
    if (!b) continue;
    const whole = t.slice(m.index, b.end);
    if (filledIn(info, whole) && !out.includes(whole)) out.push(whole);
  }
  return out;
}
/** The module that takes a type named `name` at a line (in its head or its body), and that type: { module, param }, or null. */
export function typeParamAt(info, file, line, name) {
  if (!info?.typed) return null;
  file = slash(file);
  const inside = moduleAt(info, file, line);
  for (const d of info.definitions) {
    if (!d.takes || d.file !== file) continue;
    if (d.line !== line && d !== inside) continue;
    const param = d.takes.find((t) => t.name === name);
    if (param) return { module: d, param };
  }
  return null;
}
/** A module's head as written: "Pool(T)", "Deck(T like Card)". */
const headText = (def) => `${def.name}(${def.takes.map((t) => t.name + (t.like ? ` like ${t.like}` : t.can ? ` can ${t.can}` : "")).join(", ")})`;
/** What hover says about a type a module takes (`T` in `module Pool(T)`). */
export function typeParamMarkdown(info, found) {
  const { module: m, param: p } = found;
  const limit = p.like ? `With its limit, \`like ${p.like}\`, a \`${p.name}\` is always ${p.like} or a module built on it, so it has what every one of them has: its fields and methods can be used here.`
    : p.can ? `With its limit, \`can ${p.can}\`, a \`${p.name}\` is always a module that can ${p.can}, so ${p.can}'s methods can be used here.`
    : `With no limit, a \`${p.name}\` could be any type, even \`int\`, so it has no fields or methods to use. To use them, give it one: \`${p.name} like Card\` or \`${p.name} can Hittable\`.`;
  // An example from the program itself: the first place it's used filled in.
  const used = info?.definitions.flatMap((d) => filledTypesIn(info, d.type)).find((t) => splitType(t)?.base === m.name);
  const k = m.takes.indexOf(p), given = used ? splitType(used).args[k] : null;
  const example = used ? ` \`${used}\` makes every \`${p.name}\` in it ${/^[aeiouAEIOU]/.test(given) ? "an" : "a"} \`${given}\`.` : "";
  return `\`${p.name} — a type ${m.name} takes\`\n\nWritten \`${headText(m)}\`, and filled in where ${m.name} is used, in brackets after its name.${example} Inside, only another \`${p.name}\` or \`nothing\` fits one, so what ${m.name} gives back is always the type it was given.\n\n${limit}`;
}
/** A type a module takes, at a line, used as the limit it has: `T` in `module Deck(T like Card)` → Card (or Hittable for `can`). */
function limitAt(info, file, line, type) {
  const t = String(type ?? "").trim();
  if (!/^[A-Za-z_]\w*$/.test(t)) return null;
  const found = typeParamAt(info, file, line, t);
  return found ? found.param.like ?? found.param.can ?? null : null;
}

/**
 * The module (or assembly) whose own code holds this line of this file, found from its fields'
 * and methods' lines (Cas gives each the module's lines): the innermost, or null at the top.
 */
export function moduleAt(info, file, line) {
  if (!info) return null;
  file = slash(file);
  let best = null, span = Infinity;
  for (const d of info.definitions) {
    const v = d.visible;
    if (d.inside == null || !v || v.file !== file || v.from > line || line > v.to) continue;
    const owner = info.byId.get(d.inside);
    if (owner?.kind !== "module" && owner?.kind !== "assembly") continue;
    if (v.to - v.from < span) { best = owner; span = v.to - v.from; }
  }
  return best;
}

/**
 * What can really follow the dot (Cas 0.17): after a template's own name (`Goblin.`) only its
 * static fields and methods, after a value (`g.`) everything but those, and a private one only in
 * the module's own code (`here`), or in a module built on it with `like`. A single module's name
 * (`Game.`) offers all it has, as it's the one thing itself.
 */
function reachable(info, members, holder, byName, here) {
  const isModule = holder && (holder.kind === "module" || holder.kind === "assembly");
  // Before 0.17 nothing was marked, and a module never made with `new` was used by its name.
  if (!isModule || beforeMarks(info)) return members;
  const own = (m) => !!here && (here.name === m.from || here.members?.some((x) => x.from === m.from));
  return members.filter((m) => {
    if (byName && holder.single !== true) { if (m.static !== true) return false; }
    else if (m.static === true) return false;
    return m.private !== true || own(m);
  });
}
/** Whether this info came from a Cas older than 0.17, which didn't mark single, private and static. */
const beforeMarks = (info) => {
  const m = /^(\d+)\.(\d+)\./.exec(String(info?.cas ?? ""));
  return !!m && +m[1] === 0 && +m[2] < 17;
};

/**
 * What a chain of names before a dot is (`goblin`, `goblin.pos`, `Maths`), at a line of a file:
 * { members } for a module, assembly, data block or state (or a value of one), { tools, box } for
 * one of Cas's types or tool boxes, or null when it isn't known. `first` is where the chain's
 * first name is written ({ line, column }), so the very use there can be followed when the info
 * is current.
 */
export function resolveChain(info, file, line, chain, first) {
  if (!info || !chain.length) return null;
  file = slash(file);
  // `self.` (Cas 0.21): the module whose own code this is, as a value of it, so everything but its
  // static parts, private ones included (its own code may use them).
  if (chain[0] === "self") {
    const here = moduleAt(info, file, line);
    if (!here) return null;
    return followChain(info, file, line, { def: here, self: true }, chain);
  }
  let d = first ? nameAt(info, file, first.line, first.column)?.def : null;
  if (d && d.name !== chain[0]) d = null;
  d ??= inScope(info, file, line, chain[0])[0] ?? null;
  let cur;
  if (d) cur = HOLDS.has(d.kind) ? { def: d } : { type: d.type };
  // `entity.` in a game an engine runs: the field it gives every module.
  else if (hostField(info, chain[0])) cur = { type: hostField(info, chain[0]).type };
  else if (chain[0] !== "State" && info.tools.some((t) => t.box && t.type === chain[0])) return chain.length === 1 ? { tools: info.tools.filter((t) => t.box && t.type === chain[0]), box: chain[0], cas: info.cas } : null;
  else return null;
  return followChain(info, file, line, cur, chain);
}

/** The rest of resolveChain: from what the chain's first name is (`cur`), through the names after it. */
function followChain(info, file, line, cur, chain) {
  // A state's options by their path: after Mood.Awake. come Awake's own options, Alert and Angry.
  if (cur.def?.kind === "state" && chain.length > 1) {
    const prefix = chain.slice(1).join(".") + ".";
    const members = (cur.def.members ?? []).filter((m) => m.name.startsWith(prefix) && !m.name.slice(prefix.length).includes("."))
      .map((m) => ({ ...m, name: m.name.slice(prefix.length) }));
    return members.length ? { members, of: cur.def } : null;
  }
  for (const name of chain.slice(1)) {
    let members;
    if (cur.def) members = cur.def.members;
    else members = typeDef(info, limitAt(info, file, line, cur.type) ?? cur.type)?.members;
    const m = members?.find((x) => x.name === name);
    if (m) { cur = m.definition != null && HOLDS.has(info.byId.get(m.definition)?.kind) ? { def: info.byId.get(m.definition) } : { type: m.type }; continue; }
    const base = typeBase(cur.type);
    const tool = base && info.tools.find((t) => !t.box && t.type === base && t.name === name);
    if (!tool || /^method\b/.test(tool.signature)) return null;
    cur = { type: tool.signature.replace(new RegExp(`\\s*\\b${name}$`), "") }; // a value: "float x" → float
  }
  // Right after a state's name, only its top options: Mood. offers Calm and Awake, not Awake.Alert.
  // Then what every state has by its name, as cas info lists it (Cas 0.45's `from`: Item.from("Oak")).
  if (cur.def?.kind === "state") {
    const tools = info.tools.filter((t) => t.box && t.type === "State");
    return { members: (cur.def.members ?? []).filter((m) => !m.name.includes(".")), of: cur.def, ...(tools.length && chain.length === 1 ? { tools, cas: info.cas } : {}) };
  }
  const here = moduleAt(info, file, line);
  if (cur.def) return { members: reachable(info, cur.def.members ?? [], cur.def, !cur.self, here), of: cur.def };
  const td = typeDef(info, limitAt(info, file, line, cur.type) ?? cur.type);
  if (td) return { members: reachable(info, td.members ?? [], td, false, here), of: td };
  const base = typeBase(cur.type);
  const tools = info.tools.filter((t) => !t.box && t.type === base);
  return tools.length ? { tools, type: base } : null;
}

/** A method's values, by name, from its type or signature: "method int(int a, int b)" → ["a", "b"]. */
export function paramNames(sig) {
  const s = String(sig ?? "");
  if (!/^(async\s+)?method\b/.test(s) || / or /.test(s)) return null;
  // The values are in the last brackets at the top level.
  let depth = 0, open = -1, last = null;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "(") { if (depth++ === 0) open = i; }
    else if (s[i] === ")" && --depth === 0) last = s.slice(open + 1, i);
  }
  if (last == null) return null;
  const parts = [];
  depth = 0;
  let start = 0;
  for (let i = 0; i <= last.length; i++) {
    const c = last[i];
    if (c === "(") depth++;
    else if (c === ")") depth--;
    else if ((c === "," && depth === 0) || i === last.length) { const p = last.slice(start, i).trim(); if (p) parts.push(p); start = i + 1; }
  }
  return parts.map((p) => /(\w+)\s*(?::.*)?$/.exec(p.replace(/\s*:.*$/, ""))?.[1] ?? "value");
}

/**
 * Suggestions for what follows a dot: { label, detail, info, kind, insert } each, where insert is
 * a snippet ("hit(${1:damage})") for methods and plain text for the rest.
 */
export function dotSuggestions(found, info = null) {
  if (!found) return [];
  const call = (name, sig) => {
    const ps = paramNames(sig);
    if (ps) return `${name}(${ps.map((p, i) => "${" + (i + 1) + ":" + p + "}").join(", ")})`;
    return /^(async\s+)?method\b/.test(sig) ? `${name}(\${1})` : name;
  };
  const tools = (found.tools ?? []).map((t) => ({ label: t.name, detail: t.signature, kind: /^(async\s+)?method\b/.test(t.signature) ? "method" : "value", info: [t.help, toolNote(t, found.cas)].filter(Boolean).join(". "), insert: call(t.name, t.signature) }));
  if (found.members) {
    return [...found.members.map((m) => ({
      label: m.name, detail: m.type, kind: m.kind,
      info: [aboutOf(m.definition != null ? info?.byId.get(m.definition) : null), m.from && found.of && m.from !== found.of.name ? `From ${m.from}` : ""].filter(Boolean).join("\n"),
      insert: m.kind === "method" ? call(m.name, m.type) : m.name,
    })), ...tools];
  }
  return tools;
}

/** The names a program defines that can be used by name alone at this line: for suggestions anywhere. */
export function namesHere(info, file, line) {
  if (!info) return [];
  file = slash(file);
  const seen = new Map();
  for (const d of info.definitions) {
    if (d.kind === "option" || d.kind === "value") continue; // reached with a dot: Mood.Calm, move.speed
    const here = d.visible && d.visible.file === file && d.visible.from <= line && line <= d.visible.to;
    const imported = d.inside == null && d.file !== file && info.uses.some((u) => u.file === file && u.definition === d.id);
    if ((here || imported) && !seen.has(d.name)) seen.set(d.name, d);
  }
  return [...seen.values()];
}

/**
 * The type of the value a chain names: `mood` → "Mood", `guard.mood` → "Mood", and `state` inside a
 * module with a state of its own → that state. Null when it can't be told.
 */
function chainType(info, file, line, chain, first) {
  if (!info || !chain.length) return null;
  file = slash(file);
  if (chain.length === 1 && chain[0] === "state") return moduleAt(info, file, line)?.members?.find((m) => m.name === "state")?.type ?? null;
  if (chain.length === 1) {
    let d = first ? nameAt(info, file, first.line, first.column)?.def : null;
    if (d && d.name !== chain[0]) d = null;
    d ??= inScope(info, file, line, chain[0])[0] ?? null;
    if (!d) return hostField(info, chain[0])?.type ?? null;
    return !HOLDS.has(d.kind) && d.kind !== "option" ? d.type ?? null : null;
  }
  const found = resolveChain(info, file, line, chain.slice(0, -1), first);
  return found?.members?.find((m) => m.name === chain.at(-1) && m.kind !== "option")?.type ?? null;
}

/**
 * Cas 0.27: where a place holds a state, its options can be written without the state's name
 * (`mood: Busy;`, `mood: Awake.Wary;`, `is mood == Calm?`, `state: Angry;`). After `mood: `,
 * `mood == `, `mood != ` or `mood in ` (or `Mood mood: `, given `type`), the options of mood's
 * state, written short: every option a value can be, and for `in` (`groups`) the groups too
 * (`Awake`, which has options inside it). [] when the place doesn't hold a state.
 */
export function optionSuggestions(info, file, line, chain, first, { type = null, groups = false } = {}) {
  if (!info || !atLeast(info.cas, "0.27.0")) return [];
  const t = String(type ?? chainType(info, file, line, chain, first) ?? "").trim();
  const st = t && info.definitions.find((d) => d.kind === "state" && d.name === t && d.inside == null);
  if (!st) return [];
  const all = (st.members ?? []).filter((m) => m.kind === "option" && typeof m.name === "string");
  const isGroup = (m) => all.some((x) => x.name.startsWith(m.name + "."));
  return all.filter((m) => groups || !isGroup(m)).map((m) => ({
    label: m.name, detail: `option of ${st.name}`, kind: "option", insert: m.name,
    info: isGroup(m) ? `A group: \`in ${m.name}\` asks whether it's any of the options inside it` : `Short for ${st.name}.${m.name}`,
  }));
}

/** The tool named `name` that follows this chain, for hovering `scores.find` or `Maths.sqrt`. */
export function toolAfter(info, file, line, chain, name, first) {
  const found = resolveChain(info, file, line, chain, first);
  return found?.tools?.find((t) => t.name === name) ?? null;
}

/** A method's values' types, from its type or signature: "method K(Blueprint(Component) K, int n)" → ["Blueprint(Component)", "int"]. */
export function paramTypes(sig) {
  const names = paramNames(sig);
  if (!names) return null;
  const s = String(sig);
  let depth = 0, open = -1, last = "";
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "(") { if (depth++ === 0) open = i; }
    else if (s[i] === ")" && --depth === 0) last = s.slice(open + 1, i);
  }
  const parts = [];
  depth = 0;
  let start = 0;
  for (let i = 0; i <= last.length; i++) {
    const c = last[i];
    if (c === "(") depth++;
    else if (c === ")") depth--;
    else if ((c === "," && depth === 0) || i === last.length) { const p = last.slice(start, i).trim(); if (p) parts.push(p); start = i + 1; }
  }
  return parts.map((p) => p.replace(/\s*:.*$/, "").replace(/\s*\w+$/, "").trim());
}

/**
 * The modules that fit a method's first value when it takes a blueprint (Cas 0.20): for
 * `other.get(` with `method K get(Blueprint(Component) K)`, the modules that can Component, as
 * suggestions. `chain` is the names before the method (`["other"]`, or `[]` for a method called by
 * its name alone inside its module). Gives [] when the first value isn't a blueprint.
 */
export function blueprintSuggestions(info, file, line, chain, name, first) {
  if (!info) return [];
  const want = paramTypes(calledType(info, file, line, chain, name, first))?.[0];
  const of = blueprintOf(info, want);
  if (of === undefined) return [];
  return blueprintFits(info, of).map((d) => ({ label: d.name, detail: want, kind: d.kind, info: d.can?.length ? `Can ${andList(abilitiesOf(d))}` : "", insert: d.name }));
}

/**
 * The type (or a tool's signature) of the method `name` called after `chain` (`["other"]` for
 * `other.get(`, `["deck"]` for `deck.shuffle(`, `[]` for a method called by its name alone), or null.
 */
function calledType(info, file, line, chain, name, first) {
  if (chain.length) {
    const found = resolveChain(info, file, line, chain, first);
    return found?.members?.find((m) => m.name === name && m.kind === "method")?.type
      ?? found?.tools?.find((t) => t.name === name && /^(async\s+)?method\b/.test(t.signature))?.signature ?? null;
  }
  const d = inScope(info, slash(file), line, name).find((x) => x.kind === "method");
  const here = d ? null : moduleAt(info, file, line);
  return d?.type ?? here?.members?.find((m) => m.name === name && m.kind === "method")?.type ?? null;
}

/**
 * A game's own random generators in reach (Cas 0.26: `Random dice: 42;`), when the method called
 * takes one first: after `deck.shuffle(`, and a method of the program's own taking a `Random`.
 * [] for anything else, or an older Cas.
 */
export function generatorSuggestions(info, file, line, chain, name, first) {
  if (!info || !atLeast(info.cas, "0.26.0")) return [];
  if (paramTypes(calledType(info, file, line, chain, name, first))?.[0] !== "Random") return [];
  return namesHere(info, file, line).filter((d) => ["variable", "parameter", "field"].includes(d.kind) && String(d.type ?? "").trim() === "Random")
    .map((d) => ({ label: d.name, detail: "Random", kind: d.kind, info: "A generator of the game's own: the same order from the same seed", insert: d.name }));
}

/** An array of blueprints' type (`Array(Blueprint(Card))`): what its blueprints can name, as blueprintOf says. */
const arrayOfBlueprints = (info, type) => blueprintOf(info, /^Array\((.*)\)$/.exec(String(type ?? "").trim())?.[1]);

/**
 * What can follow `new ` (Cas 0.23): the modules that can be made (templates, not single modules),
 * then the values in reach holding a blueprint (`new b`), and arrays of them as `pool[…]`
 * (`new pool[0]`). Before Cas 0.23, only the modules.
 */
export function newSuggestions(info, file, line) {
  if (!info) return [];
  const modules = blueprintFits(info, null).map((d) => ({ label: d.name, detail: d.kind, kind: d.kind, info: d.can?.length ? `Can ${andList(abilitiesOf(d))}` : "", insert: d.name }));
  if (!atLeast(info.cas, "0.23.0")) return modules;
  const values = [];
  for (const d of namesHere(info, file, line)) {
    if (!["variable", "parameter", "field"].includes(d.kind)) continue;
    const of = blueprintOf(info, d.type);
    if (of !== undefined) values.push({ label: d.name, detail: d.type, kind: d.kind, info: `Makes a module from this blueprint${of ? `, kept as a ${of}` : ""}`, insert: d.name });
    else if (arrayOfBlueprints(info, d.type) !== undefined) values.push({ label: d.name, detail: d.type, kind: d.kind, info: "Makes a module from one of its blueprints: name the item", insert: `${d.name}[\${1:0}]` });
  }
  return [...modules, ...values];
}

/**
 * A field given a new starting value written short (Cas 0.23): `cost: 7;` straight in
 * `module LichKing like Card` (Cas 0.28; before it, in the module's `has`). `cas info` gives it no definition of its own: its name is a use of
 * Card's field (`def`), and LichKing's member for that field carries the starting value given there
 * (`start`, with `startIn` naming LichKing). `before` is the file's text up to the name. Gives
 * { module, member } (LichKing and its member), or null when the name isn't one (a field given in
 * `new Card { cost: 3 }`, or used in code).
 */
export function regivenAt(info, file, line, def, before) {
  if (!info || def?.kind !== "field" || def.inside == null) return null;
  // The { the name is inside must be the module's own (or, before Cas 0.28, a has's): text and
  // comments left out, braces counted back.
  const text = casBlank(before, { texts: true });
  let depth = 0, open = -1;
  for (let i = text.length - 1; i >= 0; i--) {
    if (text[i] === "}") depth++;
    else if (text[i] === "{") { if (depth === 0) { open = i; break; } depth--; }
  }
  const head = text.slice(0, open);
  if (open < 0 || !(/\bhas\s*$/.test(head) || /(?:^|[;{}])\s*(?:export\s+)?(?:single\s+)?(?:module|assembly)\s+\w+[^;{}]*$/.test(head))) return null;
  // The module it's in: the nearest one written above it in this file.
  file = slash(file);
  const here = info.definitions.filter((d) => (d.kind === "module" || d.kind === "assembly") && d.inside == null && d.file === file && d.line <= line)
    .sort((a, b) => b.line - a.line)[0];
  const member = here?.members?.find((m) => m.definition === def.id && m.startIn === here.name);
  return member ? { module: here, member } : null;
}

/**
 * What hover says about a short re-given field (regivenAt's `found`): Card's `cost`, re-given here,
 * with its type, its starting value and hints there, and what it keeps from Card.
 */
export function regivenMarkdown(info, def, found) {
  const { module: here, member: m } = found;
  const owner = info.byId.get(def.inside)?.name ?? m.from ?? "the module it's built on";
  const shown = summary({ ...def, start: m.start, range: m.range, tip: m.tip, group: m.group });
  const start = startText(m.start);
  const kept = [`its type, \`${def.type}\``, def.private === true && "`private`", def.locked && "`lock`"].filter(Boolean);
  const what = [`${owner}'s \`${def.name}\`, re-given here: a ${here.name} starts with ${start ? `\`${start}\`` : "the value written here"}. It keeps ${andList(kept)} from ${owner}, and its hints for a Properties panel unless it writes its own.`];
  if (typeof m.group === "string" && m.group) what.push(`Under **${m.group}** in a Properties panel.`);
  if (Array.isArray(m.range) && m.range.length === 2) what.push(`A Properties panel's slider goes from ${m.range[0]} to ${m.range[1]}; the starting value must be inside it.`);
  return `\`${shown}\`\n\n${what.join(" ")}\n\nWritten in ${owner}: ${def.file}, line ${def.line} (F12 goes there).`;
}

// ----- renaming -----

/**
 * Why `def` can't be renamed to `to`, in plain words with a way forward, or "" when it can.
 * `infos` are the runs of cas info that see it (the file's, and the project's main.cas's).
 */
export function renameProblem(infos, def, to) {
  to = String(to ?? "");
  if (!isCasName(to)) return `\`${to}\` isn't a name Cas allows. A name is letters (a to z), digits and _, and starts with a letter or _, like \`bestScore\` or \`hp2\`.`;
  // Cas 0.20 lists its words: those kept can never be names, those with a job in one place can.
  const listed = infos.find((i) => i?.words)?.words;
  if (listed ? listed.kept.has(to) : CAS_WORDS.has(to)) return `\`${to}\` is one of Cas's own words, so it can't be a name. Give it another name, like \`my${to[0].toUpperCase()}${to.slice(1)}\`.`;
  if (KEPT.has(to)) return `\`${to}\` is kept by Cas for every module with a state of its own, so it can't be a name. Give it another name, like \`my${to[0].toUpperCase()}${to.slice(1)}\`.`;
  for (const info of infos) {
    const d = info && sameDef(info, def);
    if (!d) continue;
    // Something else in the same module (its own or through like), data block or state.
    for (const holder of info.definitions) {
      if (!holder.members?.some((m) => m.definition === d.id)) continue;
      const newPath = d.kind === "option" && d.path ? d.path.replace(/[^.]+$/, to) : to;
      const other = holder.members.find((m) => m.name === newPath && m.definition !== d.id);
      if (other) return `${holder.name} already has ${an(other.kind)} called \`${newPath}\`, so renaming ${def.name} to it would mix the two up. Pick another name.`;
    }
    // Something with that name that can be seen where this can.
    const clash = info.definitions.find((e) => e.id !== d.id && e.name === to && overlaps(e, d, info));
    if (clash) return `\`${to}\` is already ${an(clash.kind)} in ${clash.file}, line ${clash.line}, so renaming ${def.name} to it would mix the two up. Pick another name.`;
  }
  return "";
}
const an = (kind) => (/^[aeiou]/.test(kind) ? "an " : "a ") + kind;
function overlaps(e, d, info) {
  if (e.kind === "option" || d.kind === "option") return false; // options are checked within their state
  // Members of different modules (or values of different methods) can share a name.
  if (e.inside != null && d.inside != null && e.inside !== d.inside) return false;
  const ev = e.visible, dv = d.visible;
  if (!ev || !dv) return false;
  if (ev.file === dv.file && ev.from <= dv.to && dv.from <= ev.to) return true;
  // An exported name is seen in each file that uses it.
  if (d.inside == null && e.inside == null && d.exported && info.uses.some((u) => u.definition === d.id && u.file === ev.file)) return true;
  return false;
}

/**
 * The places to change to rename `def` to `to`, by file: Map(file → [{ line, column, length }]),
 * from every run given, once each.
 */
export function renamePlaces(infos, def) {
  const byFile = new Map();
  for (const p of placesOf(infos, def)) {
    if (!byFile.has(p.file)) byFile.set(p.file, []);
    byFile.get(p.file).push(p);
  }
  return byFile;
}

// ----- cas format --stdin -----

/**
 * The mistakes `cas format --stdin` writes when it leaves the code as it is:
 * "(standard input), line 1: A `;` is missing…" → [{ line, message }], line from 1.
 */
export function parseFormatMistakes(text) {
  const out = [];
  for (const raw of String(text ?? "").replace(/\r/g, "").split("\n")) {
    const m = /^(?:\(standard input\)|.+?\.cas), line (\d+)(?:, column (\d+))?: (.+)$/.exec(raw.trim());
    if (m) out.push({ line: Math.max(1, +m[1]), column: m[2] ? Math.max(1, +m[2]) : 0, message: m[3] });
  }
  return out;
}

// ----- libraries and import (Cas 0.25) -----

/**
 * The names a file shares (`cas info` run on it): what it exports at its top, as suggestions after
 * `import ` in `import … from "cas-kit";`. A library shares what its main.cas exports.
 */
export function sharedNames(info, file) {
  if (!info) return [];
  file = slash(file);
  const seen = new Set();
  return info.definitions.filter((d) => d.file === file && d.inside == null && d.exported && !seen.has(d.name) && seen.add(d.name))
    .map((d) => ({ label: d.name, detail: d.type === d.kind ? d.kind : `${d.kind}, ${d.type}`, kind: d.kind, info: aboutOf(d) || "Shared by it", insert: d.name }));
}

/**
 * Where `import … from "name"` looks (Cas 0.25), from the project folder: a library's main.cas when
 * the game has `libraries/<name>/` (`hasLibrary(name)`), else a file named from the project folder,
 * or, for a file inside a library, from the library's own folder. `from` is the importing file's
 * path from the project folder. Gives the path from the project folder, with its `.cas`.
 */
export function importTarget(name, from, hasLibrary) {
  const n = String(name ?? "").replace(/\\/g, "/").replace(/\.cas$/, "");
  if (!n) return null;
  if (!n.includes("/") && hasLibrary(n)) return `libraries/${n}/main.cas`;
  const lib = /^libraries\/([^/]+)\//.exec(slash(from));
  return lib ? `libraries/${lib[1]}/${n}.cas` : `${n}.cas`;
}
