// How Ledger's Veer colouring reads a line, word by word, and how .vr files are recognised.
// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { StringStream } from "@codemirror/language";
import { veerMode, VEER_STRUCTURE, VEER_FLOW, VEER_TYPES, VEER_VALUES, VEER_MODULES, VEER_IN_PLACE } from "../src/veer.js";
import { langOf, dotOf, LANGS, fenceLanguage } from "../src/langs.js";

// Each line's words with their colour. Lines share one state, as in the editor.
function colours(text) {
  const st = veerMode.startState();
  const out = [];
  for (const line of text.split("\n")) {
    const s = new StringStream(line, 4, 4);
    while (!s.eol()) {
      const style = veerMode.token(s, st);
      const t = s.current().trim();
      if (t) out.push([t, style]);
      s.start = s.pos;
    }
  }
  return out;
}
const of = (c, word, nth = 0) => c.filter(([t]) => t === word)[nth]?.[1];

test(".vr files open as Veer, with Veer's dot", () => {
  assert.equal(langOf("C:/game/hero.vr"), "veer");
  assert.equal(langOf("main.VR"), "veer");
  assert.equal(dotOf("src/main.vr"), "veer");
  assert.equal(LANGS.veer.name, "Veer");
  assert.ok(fenceLanguage("veer"), "```veer fences in Markdown are coloured too");
  // Lust's files stay Lust's.
  assert.equal(langOf("main.lst"), "lust");
});

test("Veer's word lists hold the rulebook's words, each in one list", () => {
  const all = [VEER_STRUCTURE, VEER_FLOW, VEER_TYPES, VEER_VALUES, VEER_MODULES].flatMap((s) => s.split(/\s+/).filter(Boolean));
  for (const w of ["module", "assembly", "data", "attach", "state", "method", "has", "new", "lock", "like", "update", "enter", "exit", "event", "send", "link", "unlink", "async", "await", "wait", "after", "every", "tween", "over", "ease", "destroy", "try", "error", "assert", "test", "export", "import", "from", "all", "either", "is", "then", "or", "check", "when", "loop", "stop", "skip", "return", "not", "in", "by", "end", "init", "quit", "strict", "single", "private", "static", "base", "ability", "can", "group", "first"])
    assert.ok(all.includes(w), w);
  for (const w of ["int", "bigInt", "float", "bool", "string", "Array", "Vector2", "Vector3", "Rotation", "Colour", "Color", "key", "Grid", "Timer", "Cooldown", "Task", "Blueprint"]) assert.ok(VEER_TYPES.split(" ").includes(w), w);
  // Veer 0.24 renamed Kind to Blueprint, and Kind is a plain name again.
  assert.ok(!all.includes("Kind"));
  for (const w of ["true", "false", "nothing", "delta", "dt"]) assert.ok(VEER_VALUES.split(" ").includes(w), w);
  for (const w of ["Maths", "Random", "Save", "Ease"]) assert.ok(VEER_MODULES.split(" ").includes(w), w);
  assert.equal(new Set(all).size, all.length, "no word is in two lists");
  // Lust's words that Veer dropped aren't coloured as Veer's.
  for (const w of ["class", "object", "fetch", "pass", "vec3", "if"]) assert.ok(!all.includes(w), w);
});

test("a module, its fields and a method", () => {
  const c = colours("module Dog {\n    has {\n        string name: \"Rex\";\n        int hp: 10;\n    }\n    method bark() {\n        print(name + \" says woof!\");\n    }\n}\nend");
  assert.equal(of(c, "module"), "veerStruct");
  assert.equal(of(c, "Dog"), "veerClass");
  assert.equal(of(c, "has"), "veerStruct");
  assert.equal(of(c, "string"), "veerType");
  assert.equal(of(c, "name"), "veerPlain");
  assert.equal(of(c, '"Rex"'), "veerValue");
  assert.equal(of(c, "10"), "veerValue");
  assert.equal(of(c, "bark"), "veerName");
  assert.equal(of(c, "end"), "veerStruct");
});

test("-- starts a comment that runs to the end of the line", () => {
  const c = colours("int lives: 3;      -- how many tries are left");
  assert.deepEqual(c.at(-1), ["-- how many tries are left", "veerComment"]);
  assert.equal(of(c, "lives"), "veerPlain");
  assert.equal(of(c, ":"), "veerPunct");
});

test("a state's name and its options, inside options too", () => {
  const c = colours("state GameState = [\n    MainMenu,\n    ActiveGame [\n        Exploration,\n        Combat\n    ]\n];\nGameState now: GameState.MainMenu;");
  assert.equal(of(c, "state"), "veerState");
  assert.equal(of(c, "GameState"), "veerState");
  for (const o of ["MainMenu", "ActiveGame", "Exploration", "Combat"]) assert.equal(of(c, o), "veerState", o);
  // After the list, the state used as a type is a name with a capital, and its option after . is a state.
  assert.equal(of(c, "GameState", 1), "veerClass");
  assert.equal(of(c, "now"), "veerPlain");
  assert.equal(of(c, "MainMenu", 1), "veerState");
});

test("Veer 0.10's words: init, quit and strict", () => {
  const c = colours("strict;\nmodule Hero {\n    init {\n        quit;\n    }\n}\nend");
  assert.equal(of(c, "strict"), "veerStruct");
  assert.equal(of(c, "init"), "veerStruct");
  assert.equal(of(c, "quit"), "veerFlow");
});

test("Veer 0.17's words: single, private, static and base, coloured like module, lock and init", () => {
  const c = colours("single module Game {\n    has { private static lock int most: 3; }\n}\nmodule Wizard like Hero {\n    static method spawnWave(int size) { }\n    private method growl() { }\n    init { base.init(); }\n    method attack() { base.attack(); }\n}\nend");
  for (const w of ["single", "private", "static", "lock", "module", "init", "base"]) assert.equal(of(c, w), "veerStruct", w);
  assert.equal(of(c, "Game"), "veerClass", "single module Game: Game is the module's name");
  assert.equal(of(c, "int"), "veerType", "the type after private static lock");
  assert.equal(of(c, "most"), "veerPlain");
  assert.equal(of(c, "spawnWave"), "veerName", "static method spawnWave(…): its name");
  assert.equal(of(c, "growl"), "veerName", "private method growl(): its name");
  assert.equal(of(c, "static", 1), "veerStruct");
  assert.equal(of(c, "base", 1), "veerStruct");
  assert.equal(of(c, "init", 1), "veerPlain", "base.init(): init after the dot is the method's name");
  assert.equal(of(c, "attack", 1), "veerPlain");
});

test("Veer 0.18's abilities: ability and can, with abilities' names coloured like modules' names", () => {
  const c = colours("ability Hittable {\n    method hit(int damage);\n}\nability Burnable can Hittable { method burn(); }\nmodule Goblin like Enemy can Hittable, Burnable { }\nArray(Hittable) things: [crate, goblin];\nis thing can Hittable? then { thing.hit(1); }\nend");
  assert.equal(of(c, "ability"), "veerStruct");
  assert.equal(of(c, "can"), "veerStruct");
  assert.equal(of(c, "like"), "veerStruct");
  for (let i = 0; i < 5; i++) assert.equal(of(c, "Hittable", i), "veerClass", `Hittable ${i}`);
  assert.equal(of(c, "Burnable"), "veerClass");
  assert.equal(of(c, "Burnable", 1), "veerClass", "the second ability after can");
  assert.equal(of(c, "Goblin"), "veerClass");
  assert.equal(of(c, "Enemy"), "veerClass");
  assert.equal(of(c, "can", 2), "veerStruct", "is thing can Hittable?");
  assert.equal(of(c, "hit"), "veerName", "an ability's method head");
  assert.equal(of(c, "thing"), "veerPlain");
});

test("Veer 0.20's freed words are names outside their place, and Veer's words in it", () => {
  const all = [VEER_STRUCTURE, VEER_FLOW].flatMap((s) => s.split(/\s+/));
  for (const w of VEER_IN_PLACE.split(" ")) assert.ok(all.includes(w), `${w} is coloured in its place`);
  const c = colours([
    "strict;",                                    // 0
    "import all from \"tools\";",
    "import from, by from \"tools\";",
    "export all;",
    "int first: 1;",
    "string error: \"none\";",
    "loop (int i in first..9 by 2) { }",
    "await first(openA, openB);",
    "x.all(Health);",
    "tween x: 5 over 1 ease Ease.Out;",
    "is a? then { }",
    "bool then: true;",
    "module Hero can Component {",
    "    has {",
    "        group \"Movement\";",
    "        int group: 2;",
    "    }",
    "    method bool has(Blueprint(Component) K) { }",
    "}",
    "check m { when Calm { } }",
    "int when: 3;",
    "try { } error (string message) { }",
    "bool can: true;",
    "int over: strict;",
    "end",
  ].join("\n"));
  const nth = (w) => c.filter(([t]) => t === w).map(([, s]) => s);
  assert.deepEqual(nth("strict"), ["veerStruct", "veerPlain"], "strict; on its own line, then a name");
  assert.deepEqual(nth("all"), ["veerStruct", "veerStruct", "veerPlain"], "import all from, export all;, then x.all(…)");
  assert.deepEqual(nth("from"), ["veerStruct", "veerPlain", "veerStruct"], "import from, by from \"tools\": the first from is a name");
  assert.deepEqual(nth("by"), ["veerPlain", "veerFlow"]);
  assert.deepEqual(nth("first"), ["veerPlain", "veerPlain", "veerFlow"], "int first, first..9, await first(…)");
  assert.deepEqual(nth("error"), ["veerPlain", "veerFlow"]);
  assert.deepEqual(nth("over"), ["veerFlow", "veerPlain"]);
  assert.deepEqual(nth("ease"), ["veerFlow"]);
  assert.deepEqual(nth("then"), ["veerFlow", "veerPlain"]);
  assert.deepEqual(nth("can"), ["veerStruct", "veerPlain"]);
  assert.deepEqual(nth("group"), ["veerStruct", "veerPlain"]);
  assert.deepEqual(nth("has"), ["veerStruct", "veerName"], "has { and method bool has(…)");
  assert.deepEqual(nth("when"), ["veerFlow", "veerPlain"]);
  assert.equal(of(c, "Calm"), "veerState", "when Calm still names an option");
  assert.equal(of(c, "Component"), "veerClass", "can Component: the ability's name");
  assert.equal(of(c, "Blueprint"), "veerType");
  assert.equal(of(c, "K"), "veerClass");
  assert.equal(of(c, "3"), "veerValue", "int when: 3 doesn't think 3 is an option");
});

test("Veer 0.24: Blueprint is a type, Kind a plain name of the program's own", () => {
  const c = colours("state Kind = [Fire, Ice];\nKind k: Kind.Fire;\nArray(Blueprint(Card)) pool: [Undead, LichKing];\nCard c: new pool[0];\nCard top: new (pool.first());\nend");
  const all = (w) => c.filter(([t]) => t === w).map(([, s]) => s);
  assert.deepEqual(all("Kind"), ["veerState", "veerClass", "veerClass"], "a state called Kind, then its name as a type and before its option");
  assert.equal(of(c, "Fire"), "veerState");
  assert.equal(of(c, "Blueprint"), "veerType");
  assert.deepEqual(all("new"), ["veerStruct", "veerStruct"]);
});

test("Veer 0.23's short re-given fields: the name plain, its value and hints as any field's", () => {
  const c = colours("module LichKing like Card {\n    has { cost: 7 (5..10); attack: 5; }\n}");
  assert.equal(of(c, "LichKing"), "veerClass");
  assert.equal(of(c, "Card"), "veerClass");
  assert.equal(of(c, "has"), "veerStruct");
  assert.equal(of(c, "cost"), "veerPlain");
  assert.equal(of(c, "attack"), "veerPlain");
  assert.equal(of(c, "7"), "veerValue");
});

test("Veer 0.20's field hints: a range and a tip after the value", () => {
  const c = colours("has {\n    float speed: 5 (0..10, \"How fast it walks\");\n}");
  assert.equal(of(c, "speed"), "veerPlain");
  assert.equal(of(c, "0"), "veerValue");
  assert.equal(of(c, ".."), "veerFlow");
  assert.equal(of(c, "\"How fast it walks\""), "veerValue");
});

test("one when, or one line of a check, naming several options", () => {
  const c = colours("check mood {\n    when Calm, Busy { print(\"fine\"); }\n    when Angry { }\n}\nstring s: mood is? Calm, Busy: \"fine\" | Angry: \"furious\";");
  assert.equal(of(c, "Calm"), "veerState");
  assert.equal(of(c, "Busy"), "veerState");
  assert.equal(of(c, "Calm", 1), "veerState");
  assert.equal(of(c, "Busy", 1), "veerState");
  assert.equal(of(c, "Angry", 1), "veerState");
  // A comma inside the when's block isn't another option.
  const d = colours("when Calm { print(Dog, Cat); }");
  assert.equal(of(d, "Cat"), "veerClass");
});

test("options after when, update, enter and exit, with their paths", () => {
  const c = colours("check mood {\n    when Calm { }\n}\nupdate Battle.Melee { hp +: 1 * delta; }\nenter Fighting { }\nexit Fighting { }\nupdate { }");
  assert.equal(of(c, "when"), "veerFlow");
  assert.equal(of(c, "check"), "veerFlow");
  assert.equal(of(c, "Calm"), "veerState");
  assert.equal(of(c, "Battle"), "veerState");
  assert.equal(of(c, "Melee"), "veerState");
  assert.equal(of(c, "Fighting"), "veerState");
  assert.equal(of(c, "Fighting", 1), "veerState");
  assert.equal(of(c, "update"), "veerStruct");
  assert.equal(of(c, "delta"), "veerValue");
  assert.equal(of(c, "+:"), "veerPunct");
  // update { } with no option: the { doesn't leave the next name thinking it's an option.
  const d = colours("update { hp: 1; }");
  assert.equal(of(d, "hp"), "veerPlain");
});

test("a module's own state is set with :, and its option is a state", () => {
  const c = colours("state: DoorState.Locked;\nprint(front.state);");
  assert.deepEqual(c[0], ["state", "veerState"]);
  assert.equal(of(c, "DoorState"), "veerClass");
  assert.equal(of(c, "Locked"), "veerState");
  assert.equal(of(c, "state", 1), "veerState");
});

test("a one-line check names its options before their values", () => {
  const c = colours('string text: mood is? Calm: "relaxed" | Busy: "busy";');
  assert.equal(of(c, "is"), "veerFlow");
  assert.equal(of(c, "?"), "veerFlow");
  assert.equal(of(c, "Calm"), "veerState");
  assert.equal(of(c, "Busy"), "veerState");
  assert.equal(of(c, "text"), "veerPlain");
});

test("text with { values }, \\{ braces and text inside a value", () => {
  const c = colours('print("{name} has {hp + 1} hp \\{ok\\}");');
  assert.equal(of(c, "name"), "veerPlain");
  assert.equal(of(c, "hp"), "veerPlain");
  assert.equal(of(c, "1"), "veerValue");
  assert.equal(of(c, "{"), "veerPunct");
  assert.equal(of(c, "}"), "veerPunct");
  assert.ok(c.some(([t, s]) => t === "hp \\{ok\\}\"" && s === "veerValue"), "escaped braces stay part of the text");
  const d = colours('print("You feel {either hp > 5? "fine" or "hurt"}!"); int x: 1;');
  assert.equal(of(d, "either"), "veerFlow");
  assert.equal(of(d, '"fine"'), "veerValue");
  assert.equal(of(d, "or"), "veerFlow");
  assert.equal(of(d, "x"), "veerPlain", "the text closed properly");
});

test("text that isn't closed stops at the end of its line", () => {
  const c = colours('print("oops\nint x: 1;');
  assert.equal(of(c, "int"), "veerType");
  assert.equal(of(c, "x"), "veerPlain");
});

test("ranges, fallbacks, one-line blocks and by", () => {
  const c = colours("loop (int i in 10..0 by -2) { }\nint best: bestLap ?? 0;\nscores.sortBy(int a, int b => a > b);");
  assert.equal(of(c, "loop"), "veerFlow");
  assert.equal(of(c, "in"), "veerFlow");
  assert.equal(of(c, "10"), "veerValue");
  assert.equal(of(c, ".."), "veerFlow");
  assert.equal(of(c, "0"), "veerValue");
  assert.equal(of(c, "by"), "veerFlow");
  assert.equal(of(c, "??"), "veerFlow");
  assert.equal(of(c, "=>"), "veerFlow");
  assert.equal(of(c, "sortBy"), "veerPlain");
});

test("types, Veer's own modules and ready-made values", () => {
  const c = colours("Vector3 at: Vector3.up;\nfloat r: Maths.sqrt(16);\ntween hp: 0 over 2 ease Ease.Out;\nColour sky: \"#87ceeb\";");
  assert.equal(of(c, "Vector3"), "veerType");
  assert.equal(of(c, "up"), "veerPlain");
  assert.equal(of(c, "Maths"), "veerClass");
  assert.equal(of(c, "sqrt"), "veerPlain");
  assert.equal(of(c, "tween"), "veerStruct");
  assert.equal(of(c, "over"), "veerFlow");
  assert.equal(of(c, "Ease"), "veerClass");
  assert.equal(of(c, "Out"), "veerState");
  assert.equal(of(c, "Colour"), "veerType");
});

test("building on a module, data blocks and attaching data to a state", () => {
  const c = colours("module Wizard like Hero { }\ndata Move { float speed; }\nattach Move: Pose {\n    Idle: { speed: 0 };\n}");
  assert.equal(of(c, "Wizard"), "veerClass");
  assert.equal(of(c, "like"), "veerStruct");
  assert.equal(of(c, "Hero"), "veerClass");
  assert.equal(of(c, "Move"), "veerClass");
  assert.equal(of(c, "Move", 1), "veerClass", "attach Move: is the data block, not an option");
  assert.equal(of(c, "Pose"), "veerClass");
  assert.equal(of(c, "Idle"), "veerState");
});

test("a link's event isn't taken for a state's option", () => {
  const c = colours("link front.Opened: alarm.ring;\nlink Paused: menu.show;");
  assert.equal(of(c, "link"), "veerStruct");
  assert.equal(of(c, "Opened"), "veerClass");
  assert.equal(of(c, "Paused"), "veerClass");
});

test("a method's name, after its type and async", () => {
  const c = colours("async method int doubleIt(int value: 1) { }\nmethod int(int n) triple: int n => n * 3;");
  assert.equal(of(c, "async"), "veerStruct");
  assert.equal(of(c, "doubleIt"), "veerName");
  assert.equal(of(c, "triple"), "veerPlain", "a method kept as a value is a variable");
});

test("an array's has and remove name key: or value:, which aren't types there", () => {
  const c = colours("is scores.has(key: 2)? then { scores.remove(value: 20); }\nloop (key k, int s in scores) { }\nend");
  assert.equal(of(c, "has"), "veerPlain");
  assert.equal(of(c, "key"), "veerPlain");
  assert.equal(of(c, "remove"), "veerPlain");
  assert.equal(of(c, "value"), "veerPlain");
  assert.equal(of(c, "key", 1), "veerType", "key k in a loop is still the type");
});

test("indenting follows { and [", () => {
  const st = veerMode.startState();
  const s = new StringStream("module Dog {", 4, 4);
  while (!s.eol()) { veerMode.token(s, st); s.start = s.pos; }
  assert.equal(veerMode.indent(st, "", { unit: 4 }), 4);
  assert.equal(veerMode.indent(st, "}", { unit: 4 }), 0);
});

test("broken and random lines never stop the colouring", () => {
  const bits = ['"', "{", "}", "[", "]", "\\", "--", "..", "??", "=>", ".", ":", "state", "when", "method", "Dog", "x", "1", " ", "(", ")", "|", "?"];
  let seed = 7;
  const rand = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  for (let i = 0; i < 300; i++) {
    const line = Array.from({ length: 1 + rand(20) }, () => bits[rand(bits.length)]).join("");
    const st = veerMode.startState();
    const s = new StringStream(line, 4, 4);
    let steps = 0;
    while (!s.eol()) {
      veerMode.token(s, st);
      assert.ok(s.pos > s.start || s.eol(), `the colouring moved on in ${JSON.stringify(line)}`);
      s.start = s.pos;
      assert.ok(++steps < 1000);
    }
  }
});

test("Veer's colours are set for light and dark, and .vr files get the Vr icon", () => {
  const css = readFileSync(new URL("../src/style.css", import.meta.url), "utf8");
  // Veer's own colours, the default (Settings › Veer › Colours; the other sets are in veercoloursets.test.js).
  for (const [name, light, dark] of [["struct", "#17864f", "#4fd18a"], ["flow", "#3f9473", "#8fd9b6"], ["value", "#1f6f9a", "#74c3ea"], ["comment", "#6d8796", "#7f9aa8"], ["type", "#2f7fa8", "#7fb8dc"], ["state", "#2563b8", "#7aa9ff"], ["class", "#1a7f86", "#5cc8cc"]]) {
    assert.ok(css.includes(`--veer-${name}: ${light};`), `light ${name}`);
    assert.ok(css.split(`--veer-${name}: ${dark};`).length >= 3, `dark ${name}, in both dark blocks`);
  }
  assert.ok(css.includes("--t-veer: #17864f;"));
  assert.equal(css.split("--t-veer: #4fd18a;").length, 3);
  assert.match(css, /--t-veer\)"\] > \.dot, \.dot\[style\*="--t-veer\)"\] \{ background-image: url\("\.\/assets\/veer-vr\.svg"\)/);
  const icons = readFileSync(new URL("../src/icons.js", import.meta.url), "utf8");
  assert.match(icons, /\\\.vr\$\/\.test\(name\)\) return "veer"/);
  // The icon in the explorer and the one in the app's assets are the same picture.
  assert.equal(readFileSync(new URL("../public/fileicons/veer.svg", import.meta.url), "utf8"), readFileSync(new URL("../src/assets/veer-vr.svg", import.meta.url), "utf8"));
});

test("self (Veer 0.21) is coloured as a value, like nothing and true, wherever it's written", () => {
  assert.ok(VEER_VALUES.split(" ").includes("self"));
  const c = colours("module Goblin {\n    method setHp(int hp) {\n        self.hp: hp;\n        World.foes.add(self);\n        link self.Hurt: groan;\n        is self like Wizard? then { destroy self; }\n    }\n}");
  for (let i = 0; i < 5; i++) assert.equal(of(c, "self", i), "veerValue", `self number ${i + 1}`);
  assert.equal(of(c, "nothing"), undefined);
  assert.equal(of(colours("nothing"), "nothing"), "veerValue", "the same colour as nothing");
  // What follows its dot is a field (plain) or, in a link, an event (as link front.Opened's is).
  assert.equal(of(c, "hp", 1), "veerPlain");
  assert.equal(of(c, "Hurt"), "veerClass");
  // A field someone else calls self is still a word after a dot: other.self isn't Veer's self.
  assert.equal(of(colours("other.self"), "self"), "veerPlain");
});

test("Veer 0.22's check on a value and with questions: when, => and or => coloured as in every check", () => {
  const c = colours([
    "check lives {",
    "    when 0 => gameOver();",
    "    when 1, 2 => warn();",
    "    when 3..9 => {",
    "        hud.show();",
    "    }",
    "    or => { }",
    "}",
    "state: check { when hp <= 0 => Mood.Dead; or => Mood.Calm; };",
    "check { when World.level > 3 => a(); when not done => b(); when (hp > 0) => c(); or => d(); }",
  ].join("\n"));
  const all = (w) => c.filter(([t]) => t === w).map(([, s]) => s);
  assert.ok(all("when").length === 7 && all("when").every((s) => s === "veerFlow"), "every when, before a value or a question, is Veer's word");
  assert.ok(all("=>").every((s) => s === "veerFlow") && all("or").every((s) => s === "veerFlow"), "=> and or => as Veer's other arrows");
  assert.deepEqual(["0", "1", "2", "3", "9"].map((n) => of(c, n)), Array(5).fill("veerValue"), "the values a when names are values, not options");
  assert.equal(of(c, ".."), "veerFlow");
  // What a when asks isn't a state's option: hp, done and World are what they always are.
  assert.equal(of(c, "hp"), "veerPlain");
  assert.equal(of(c, "done"), "veerPlain");
  assert.equal(of(c, "World"), "veerClass");
  assert.equal(of(c, "level"), "veerPlain");
  // The value it gives is: Mood.Dead.
  assert.equal(of(c, "Mood"), "veerClass");
  assert.equal(of(c, "Dead"), "veerState");
  assert.equal(of(c, "Calm"), "veerState");
  // A state's check, written short on one line, still names options, several split by commas.
  const d = colours("check mood { when Calm => a(); when Busy, Angry => b(); }");
  assert.deepEqual(["Calm", "Busy", "Angry"].map((w) => of(d, w)), ["veerState", "veerState", "veerState"]);
});

test("when used as a name (Veer 0.20 freed it) stays a name beside Veer 0.22's checks", () => {
  const c = colours("int when: 3;\nwhen: 4;\nwhen +: 1;\nprint(when);\nx.when;\nwhen(3);\nlist[when];\nwhen\n");
  assert.deepEqual(c.filter(([t]) => t === "when").map(([, s]) => s), ["veerPlain", "veerPlain", "veerPlain", "veerPlain", "veerPlain", "veerPlain", "veerPlain", "veerFlow"],
    "only the when alone on its line, as while typing `when …`, is Veer's word");
});

test("a module that takes a type (Veer 0.25): its type's names are types in its head and body", () => {
  const c = colours([
    "module Pool(T) {",
    "    has {",
    "        Array(T) free: [];",
    "    }",
    "",
    "    method T take() {",
    "        T last: free.last();",
    "        return last;",
    "    }",
    "}",
    "module Deck(T like Card) { }",
    "module Pair(K, V) {",
    "    has {",
    "        K first: nothing;",
    "    }",
    "}",
    "module Targets(T can Hittable) { }",
    "module Stack(T) like Pool(T) { }",
    "Pool(Bullet) bullets: new Pool;",
    "T: 3;",
  ].join("\n"));
  const all = (w) => c.filter(([t]) => t === w).map(([, s]) => s);
  assert.equal(of(c, "Pool"), "veerClass", "the module's own name is a module's");
  assert.deepEqual(all("T").slice(0, 4), ["veerType", "veerType", "veerType", "veerType"], "T in the head, in Array(T), as what a method gives back and as a variable's type (not an option before its :)");
  assert.equal(of(c, "Card"), "veerClass", "a limit after like is a module");
  assert.equal(of(c, "Hittable"), "veerClass", "a limit after can is an ability, coloured as modules are");
  assert.deepEqual([of(c, "K"), of(c, "V"), of(c, "K", 1)], ["veerType", "veerType", "veerType"], "several types, and their use in the body");
  assert.deepEqual(all("T").slice(4, 8), ["veerType", "veerType", "veerType", "veerType"], "Deck's, Targets' and Stack's T, and Pool(T) after like");
  // Outside the module, T is what it always was: a name with a capital.
  assert.equal(of(c, "Bullet"), "veerClass");
  assert.equal(all("T").at(-1), "veerState", "after the modules' bodies, T is no longer a type");
});

test("a number's pattern in text (Veer 0.25) is coloured as one, and a one-line check's : aren't", () => {
  const c = colours('print("{gold:000} {price:0.00} [{hp:3}] {d:+0} {mood is? Calm: 1 | Angry: 2} {(mood is? Calm: 1 | Angry: 2):00} {x:abc}");');
  const pats = c.filter(([, s]) => s === "veerPattern").map(([t]) => t);
  assert.deepEqual(pats, ["000", "0.00", "3", "+0", "00", "abc"], "each pattern after the last : in braces, a wrong one too (Veer says why)");
  assert.equal(of(c, "gold"), "veerPlain", "the value before the pattern stays code");
  assert.equal(of(c, "1"), "veerValue", "the one-line check's values are values, not patterns");
  assert.equal(of(c, "Calm"), "veerState");
  // Outside text, : sets a value as always.
  const d = colours("int gold: 7;\nprint(\"\\{x:1\\}\");");
  assert.ok(!d.some(([, s]) => s === "veerPattern"), "no pattern outside text's braces, nor in written-out braces");
});
