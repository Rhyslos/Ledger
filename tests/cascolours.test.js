// How Ledger's Cas colouring reads a line, word by word, and how .cas files are recognised.
// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { StringStream } from "@codemirror/language";
import { casMode, CAS_STRUCTURE, CAS_FLOW, CAS_TYPES, CAS_VALUES, CAS_MODULES, CAS_IN_PLACE } from "../src/cas.js";
import { langOf, dotOf, LANGS, fenceLanguage } from "../src/langs.js";

// Each line's words with their colour. Lines share one state, as in the editor.
function colours(text) {
  const st = casMode.startState();
  const out = [];
  for (const line of text.split("\n")) {
    const s = new StringStream(line, 4, 4);
    while (!s.eol()) {
      const style = casMode.token(s, st);
      const t = s.current().trim();
      if (t) out.push([t, style]);
      s.start = s.pos;
    }
  }
  return out;
}
const of = (c, word, nth = 0) => c.filter(([t]) => t === word)[nth]?.[1];

test(".cas files open as Cas, with Cas's dot", () => {
  assert.equal(langOf("C:/game/hero.cas"), "cas");
  assert.equal(langOf("main.CAS"), "cas");
  assert.notEqual(langOf("hero.vr"), "cas", "the old .vr ending is no longer Cas");
  assert.equal(dotOf("src/main.cas"), "cas");
  assert.equal(LANGS.cas.name, "Cas");
  assert.ok(fenceLanguage("cas"), "```cas fences in Markdown are coloured too");
  // Lust's files stay Lust's.
  assert.equal(langOf("main.lst"), "lust");
});

test("Cas's word lists hold the rulebook's words, each in one list", () => {
  const all = [CAS_STRUCTURE, CAS_FLOW, CAS_TYPES, CAS_VALUES, CAS_MODULES].flatMap((s) => s.split(/\s+/).filter(Boolean));
  for (const w of ["module", "assembly", "data", "attach", "state", "method", "new", "lock", "like", "update", "enter", "exit", "event", "send", "link", "unlink", "async", "await", "wait", "after", "every", "tween", "over", "ease", "destroy", "try", "error", "assert", "test", "export", "import", "from", "all", "either", "is", "then", "or", "check", "when", "loop", "stop", "skip", "return", "not", "in", "by", "end", "init", "quit", "strict", "single", "private", "static", "base", "ability", "can", "group", "first"])
    assert.ok(all.includes(w), w);
  for (const w of ["int", "bigInt", "float", "bool", "string", "Array", "Vector2", "Vector3", "Rotation", "Colour", "Color", "key", "Grid", "Timer", "Cooldown", "Task", "Blueprint"]) assert.ok(CAS_TYPES.split(" ").includes(w), w);
  // Cas 0.24 renamed Kind to Blueprint, and Kind is a plain name again. Since Cas 0.28 fields are
  // written straight in the module, and `has { }` is only a mistake, so has isn't Cas's word.
  assert.ok(!all.includes("Kind"));
  assert.ok(!all.includes("has"));
  for (const w of ["true", "false", "nothing", "delta", "dt"]) assert.ok(CAS_VALUES.split(" ").includes(w), w);
  for (const w of ["Maths", "Random", "Save", "Ease"]) assert.ok(CAS_MODULES.split(" ").includes(w), w);
  assert.equal(new Set(all).size, all.length, "no word is in two lists");
  // Lust's words that Cas dropped aren't coloured as Cas's.
  for (const w of ["class", "object", "fetch", "pass", "vec3", "if"]) assert.ok(!all.includes(w), w);
});

test("a module, its fields and a method", () => {
  const c = colours("module Dog {\n    string name: \"Rex\";\n    int hp: 10;\n\n    method bark() {\n        print(name + \" says woof!\");\n    }\n}\nend");
  assert.equal(of(c, "module"), "casStruct");
  assert.equal(of(c, "Dog"), "casClass");
  assert.equal(of(c, "string"), "casType");
  assert.equal(of(c, "name"), "casPlain");
  assert.equal(of(c, '"Rex"'), "casValue");
  assert.equal(of(c, "10"), "casValue");
  assert.equal(of(c, "bark"), "casName");
  assert.equal(of(c, "end"), "casStruct");
});

test("-- starts a comment that runs to the end of the line", () => {
  const c = colours("int lives: 3;      -- how many tries are left");
  assert.deepEqual(c.at(-1), ["-- how many tries are left", "casComment"]);
  assert.equal(of(c, "lives"), "casPlain");
  assert.equal(of(c, ":"), "casPunct");
});

test("a state's name and its options, inside options too", () => {
  const c = colours("state GameState = [\n    MainMenu,\n    ActiveGame [\n        Exploration,\n        Combat\n    ]\n];\nGameState now: GameState.MainMenu;");
  assert.equal(of(c, "state"), "casState");
  assert.equal(of(c, "GameState"), "casState");
  for (const o of ["MainMenu", "ActiveGame", "Exploration", "Combat"]) assert.equal(of(c, o), "casState", o);
  // After the list, the state used as a type is a name with a capital, and its option after . is a state.
  assert.equal(of(c, "GameState", 1), "casClass");
  assert.equal(of(c, "now"), "casPlain");
  assert.equal(of(c, "MainMenu", 1), "casState");
});

test("Cas 0.10's words: init, quit and strict", () => {
  const c = colours("strict;\nmodule Hero {\n    init {\n        quit;\n    }\n}\nend");
  assert.equal(of(c, "strict"), "casStruct");
  assert.equal(of(c, "init"), "casStruct");
  assert.equal(of(c, "quit"), "casFlow");
});

test("Cas 0.17's words: single, private, static and base, coloured like module, lock and init", () => {
  const c = colours("single module Game {\n    private static lock int most: 3;\n}\nmodule Wizard like Hero {\n    static method spawnWave(int size) { }\n    private method growl() { }\n    init { base.init(); }\n    method attack() { base.attack(); }\n}\nend");
  for (const w of ["single", "private", "static", "lock", "module", "init", "base"]) assert.equal(of(c, w), "casStruct", w);
  assert.equal(of(c, "Game"), "casClass", "single module Game: Game is the module's name");
  assert.equal(of(c, "int"), "casType", "the type after private static lock");
  assert.equal(of(c, "most"), "casPlain");
  assert.equal(of(c, "spawnWave"), "casName", "static method spawnWave(…): its name");
  assert.equal(of(c, "growl"), "casName", "private method growl(): its name");
  assert.equal(of(c, "static", 1), "casStruct");
  assert.equal(of(c, "base", 1), "casStruct");
  assert.equal(of(c, "init", 1), "casPlain", "base.init(): init after the dot is the method's name");
  assert.equal(of(c, "attack", 1), "casPlain");
});

test("Cas 0.18's abilities: ability and can, with abilities' names coloured like modules' names", () => {
  const c = colours("ability Hittable {\n    method hit(int damage);\n}\nability Burnable can Hittable { method burn(); }\nmodule Goblin like Enemy can Hittable, Burnable { }\nArray(Hittable) things: [crate, goblin];\nis thing can Hittable? then { thing.hit(1); }\nend");
  assert.equal(of(c, "ability"), "casStruct");
  assert.equal(of(c, "can"), "casStruct");
  assert.equal(of(c, "like"), "casStruct");
  for (let i = 0; i < 5; i++) assert.equal(of(c, "Hittable", i), "casClass", `Hittable ${i}`);
  assert.equal(of(c, "Burnable"), "casClass");
  assert.equal(of(c, "Burnable", 1), "casClass", "the second ability after can");
  assert.equal(of(c, "Goblin"), "casClass");
  assert.equal(of(c, "Enemy"), "casClass");
  assert.equal(of(c, "can", 2), "casStruct", "is thing can Hittable?");
  assert.equal(of(c, "hit"), "casName", "an ability's method head");
  assert.equal(of(c, "thing"), "casPlain");
});

test("Cas 0.20's freed words are names outside their place, and Cas's words in it", () => {
  const all = [CAS_STRUCTURE, CAS_FLOW].flatMap((s) => s.split(/\s+/));
  for (const w of CAS_IN_PLACE.split(" ")) assert.ok(all.includes(w), `${w} is coloured in its place`);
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
    "    group \"Movement\";",
    "    int group: 2;",
    "    method bool has(Blueprint(Component) K) { }",
    "    has { int hp: 1; }",
    "}",
    "check m { when Calm { } }",
    "int when: 3;",
    "try { } error (string message) { }",
    "bool can: true;",
    "int over: strict;",
    "end",
  ].join("\n"));
  const nth = (w) => c.filter(([t]) => t === w).map(([, s]) => s);
  assert.deepEqual(nth("strict"), ["casStruct", "casPlain"], "strict; on its own line, then a name");
  assert.deepEqual(nth("all"), ["casStruct", "casStruct", "casPlain"], "import all from, export all;, then x.all(…)");
  assert.deepEqual(nth("from"), ["casStruct", "casPlain", "casStruct"], "import from, by from \"tools\": the first from is a name");
  assert.deepEqual(nth("by"), ["casPlain", "casFlow"]);
  assert.deepEqual(nth("first"), ["casPlain", "casPlain", "casFlow"], "int first, first..9, await first(…)");
  assert.deepEqual(nth("error"), ["casPlain", "casFlow"]);
  assert.deepEqual(nth("over"), ["casFlow", "casPlain"]);
  assert.deepEqual(nth("ease"), ["casFlow"]);
  assert.deepEqual(nth("then"), ["casFlow", "casPlain"]);
  assert.deepEqual(nth("can"), ["casStruct", "casPlain"]);
  assert.deepEqual(nth("group"), ["casStruct", "casPlain"]);
  assert.deepEqual(nth("has"), ["casName", "casPlain"], "method bool has(…), and has { }, a mistake since Cas 0.28, is plain");
  assert.deepEqual(nth("when"), ["casFlow", "casPlain"]);
  assert.equal(of(c, "Calm"), "casState", "when Calm still names an option");
  assert.equal(of(c, "Component"), "casClass", "can Component: the ability's name");
  assert.equal(of(c, "Blueprint"), "casType");
  assert.equal(of(c, "K"), "casClass");
  assert.equal(of(c, "3"), "casValue", "int when: 3 doesn't think 3 is an option");
});

test("Cas 0.24: Blueprint is a type, Kind a plain name of the program's own", () => {
  const c = colours("state Kind = [Fire, Ice];\nKind k: Kind.Fire;\nArray(Blueprint(Card)) pool: [Undead, LichKing];\nCard c: new pool[0];\nCard top: new (pool.first());\nend");
  const all = (w) => c.filter(([t]) => t === w).map(([, s]) => s);
  assert.deepEqual(all("Kind"), ["casState", "casClass", "casClass"], "a state called Kind, then its name as a type and before its option");
  assert.equal(of(c, "Fire"), "casState");
  assert.equal(of(c, "Blueprint"), "casType");
  assert.deepEqual(all("new"), ["casStruct", "casStruct"]);
});

test("Cas 0.23's short re-given fields: the name plain, its value and hints as any field's", () => {
  const c = colours("module LichKing like Card {\n    cost: 7 (5..10);\n    attack: 5;\n}");
  assert.equal(of(c, "LichKing"), "casClass");
  assert.equal(of(c, "Card"), "casClass");
  assert.equal(of(c, "cost"), "casPlain");
  assert.equal(of(c, "attack"), "casPlain");
  assert.equal(of(c, "7"), "casValue");
});

test("Cas 0.20's field hints: a range and a tip after the value", () => {
  const c = colours("module Hero {\n    float speed: 5 (0..10, \"How fast it walks\");\n}");
  assert.equal(of(c, "speed"), "casPlain");
  assert.equal(of(c, "0"), "casValue");
  assert.equal(of(c, ".."), "casFlow");
  assert.equal(of(c, "\"How fast it walks\""), "casValue");
});

test("one when, or one line of a check, naming several options", () => {
  const c = colours("check mood {\n    when Calm, Busy { print(\"fine\"); }\n    when Angry { }\n}\nstring s: mood is? Calm, Busy: \"fine\" | Angry: \"furious\";");
  assert.equal(of(c, "Calm"), "casState");
  assert.equal(of(c, "Busy"), "casState");
  assert.equal(of(c, "Calm", 1), "casState");
  assert.equal(of(c, "Busy", 1), "casState");
  assert.equal(of(c, "Angry", 1), "casState");
  // A comma inside the when's block isn't another option.
  const d = colours("when Calm { print(Dog, Cat); }");
  assert.equal(of(d, "Cat"), "casClass");
});

test("options after when, update, enter and exit, with their paths", () => {
  const c = colours("check mood {\n    when Calm { }\n}\nupdate Battle.Melee { hp +: 1 * delta; }\nenter Fighting { }\nexit Fighting { }\nupdate { }");
  assert.equal(of(c, "when"), "casFlow");
  assert.equal(of(c, "check"), "casFlow");
  assert.equal(of(c, "Calm"), "casState");
  assert.equal(of(c, "Battle"), "casState");
  assert.equal(of(c, "Melee"), "casState");
  assert.equal(of(c, "Fighting"), "casState");
  assert.equal(of(c, "Fighting", 1), "casState");
  assert.equal(of(c, "update"), "casStruct");
  assert.equal(of(c, "delta"), "casValue");
  assert.equal(of(c, "+:"), "casPunct");
  // update { } with no option: the { doesn't leave the next name thinking it's an option.
  const d = colours("update { hp: 1; }");
  assert.equal(of(d, "hp"), "casPlain");
});

test("a module's own state is set with :, and its option is a state", () => {
  const c = colours("state: DoorState.Locked;\nprint(front.state);");
  assert.deepEqual(c[0], ["state", "casState"]);
  assert.equal(of(c, "DoorState"), "casClass");
  assert.equal(of(c, "Locked"), "casState");
  assert.equal(of(c, "state", 1), "casState");
});

test("a one-line check names its options before their values", () => {
  const c = colours('string text: mood is? Calm: "relaxed" | Busy: "busy";');
  assert.equal(of(c, "is"), "casFlow");
  assert.equal(of(c, "?"), "casFlow");
  assert.equal(of(c, "Calm"), "casState");
  assert.equal(of(c, "Busy"), "casState");
  assert.equal(of(c, "text"), "casPlain");
});

test("text with { values }, \\{ braces and text inside a value", () => {
  const c = colours('print("{name} has {hp + 1} hp \\{ok\\}");');
  assert.equal(of(c, "name"), "casPlain");
  assert.equal(of(c, "hp"), "casPlain");
  assert.equal(of(c, "1"), "casValue");
  assert.equal(of(c, "{"), "casPunct");
  assert.equal(of(c, "}"), "casPunct");
  assert.ok(c.some(([t, s]) => t === "hp \\{ok\\}\"" && s === "casValue"), "escaped braces stay part of the text");
  const d = colours('print("You feel {either hp > 5? "fine" or "hurt"}!"); int x: 1;');
  assert.equal(of(d, "either"), "casFlow");
  assert.equal(of(d, '"fine"'), "casValue");
  assert.equal(of(d, "or"), "casFlow");
  assert.equal(of(d, "x"), "casPlain", "the text closed properly");
});

test("text that isn't closed stops at the end of its line", () => {
  const c = colours('print("oops\nint x: 1;');
  assert.equal(of(c, "int"), "casType");
  assert.equal(of(c, "x"), "casPlain");
});

test("ranges, fallbacks, one-line blocks and by", () => {
  const c = colours("loop (int i in 10..0 by -2) { }\nint best: bestLap ?? 0;\nscores.sortBy(int a, int b => a > b);");
  assert.equal(of(c, "loop"), "casFlow");
  assert.equal(of(c, "in"), "casFlow");
  assert.equal(of(c, "10"), "casValue");
  assert.equal(of(c, ".."), "casFlow");
  assert.equal(of(c, "0"), "casValue");
  assert.equal(of(c, "by"), "casFlow");
  assert.equal(of(c, "??"), "casFlow");
  assert.equal(of(c, "=>"), "casFlow");
  assert.equal(of(c, "sortBy"), "casPlain");
});

test("types, Cas's own modules and ready-made values", () => {
  const c = colours("Vector3 at: Vector3.up;\nfloat r: Maths.sqrt(16);\ntween hp: 0 over 2 ease Ease.Out;\nColour sky: \"#87ceeb\";");
  assert.equal(of(c, "Vector3"), "casType");
  assert.equal(of(c, "up"), "casPlain");
  assert.equal(of(c, "Maths"), "casClass");
  assert.equal(of(c, "sqrt"), "casPlain");
  assert.equal(of(c, "tween"), "casStruct");
  assert.equal(of(c, "over"), "casFlow");
  assert.equal(of(c, "Ease"), "casClass");
  assert.equal(of(c, "Out"), "casState");
  assert.equal(of(c, "Colour"), "casType");
});

test("building on a module, data blocks and attaching data to a state", () => {
  const c = colours("module Wizard like Hero { }\ndata Move { float speed; }\nattach Move: Pose {\n    Idle: { speed: 0 };\n}");
  assert.equal(of(c, "Wizard"), "casClass");
  assert.equal(of(c, "like"), "casStruct");
  assert.equal(of(c, "Hero"), "casClass");
  assert.equal(of(c, "Move"), "casClass");
  assert.equal(of(c, "Move", 1), "casClass", "attach Move: is the data block, not an option");
  assert.equal(of(c, "Pose"), "casClass");
  assert.equal(of(c, "Idle"), "casState");
});

test("a link's event isn't taken for a state's option", () => {
  const c = colours("link front.Opened: alarm.ring;\nlink Paused: menu.show;");
  assert.equal(of(c, "link"), "casStruct");
  assert.equal(of(c, "Opened"), "casClass");
  assert.equal(of(c, "Paused"), "casClass");
});

test("a method's name, after its type and async", () => {
  const c = colours("async method int doubleIt(int value: 1) { }\nmethod int(int n) triple: int n => n * 3;");
  assert.equal(of(c, "async"), "casStruct");
  assert.equal(of(c, "doubleIt"), "casName");
  assert.equal(of(c, "triple"), "casPlain", "a method kept as a value is a variable");
});

test("an array's has and remove name key: or value:, which aren't types there", () => {
  const c = colours("is scores.has(key: 2)? then { scores.remove(value: 20); }\nloop (key k, int s in scores) { }\nend");
  assert.equal(of(c, "has"), "casPlain");
  assert.equal(of(c, "key"), "casPlain");
  assert.equal(of(c, "remove"), "casPlain");
  assert.equal(of(c, "value"), "casPlain");
  assert.equal(of(c, "key", 1), "casType", "key k in a loop is still the type");
});

test("indenting follows { and [", () => {
  const st = casMode.startState();
  const s = new StringStream("module Dog {", 4, 4);
  while (!s.eol()) { casMode.token(s, st); s.start = s.pos; }
  assert.equal(casMode.indent(st, "", { unit: 4 }), 4);
  assert.equal(casMode.indent(st, "}", { unit: 4 }), 0);
});

test("broken and random lines never stop the colouring", () => {
  const bits = ['"', "{", "}", "[", "]", "\\", "--", "..", "??", "=>", ".", ":", "state", "when", "method", "Dog", "x", "1", " ", "(", ")", "|", "?"];
  let seed = 7;
  const rand = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  for (let i = 0; i < 300; i++) {
    const line = Array.from({ length: 1 + rand(20) }, () => bits[rand(bits.length)]).join("");
    const st = casMode.startState();
    const s = new StringStream(line, 4, 4);
    let steps = 0;
    while (!s.eol()) {
      casMode.token(s, st);
      assert.ok(s.pos > s.start || s.eol(), `the colouring moved on in ${JSON.stringify(line)}`);
      s.start = s.pos;
      assert.ok(++steps < 1000);
    }
  }
});

test("Cas's colours are set for light and dark, and .cas files get the Cas icon", () => {
  const css = readFileSync(new URL("../src/style.css", import.meta.url), "utf8");
  // Cas's own colours, the default (Settings › Cas › Colours; the other sets are in cascoloursets.test.js).
  for (const [name, light, dark] of [["struct", "#17864f", "#4fd18a"], ["flow", "#3f9473", "#8fd9b6"], ["value", "#1f6f9a", "#74c3ea"], ["comment", "#6d8796", "#7f9aa8"], ["type", "#2f7fa8", "#7fb8dc"], ["state", "#2563b8", "#7aa9ff"], ["class", "#1a7f86", "#5cc8cc"]]) {
    assert.ok(css.includes(`--cas-${name}: ${light};`), `light ${name}`);
    assert.ok(css.split(`--cas-${name}: ${dark};`).length >= 3, `dark ${name}, in both dark blocks`);
  }
  assert.ok(css.includes("--t-cas: #17864f;"));
  assert.equal(css.split("--t-cas: #4fd18a;").length, 3);
  assert.match(css, /--t-cas\)"\] > \.dot, \.dot\[style\*="--t-cas\)"\] \{ background-image: url\("\.\/assets\/cas\.svg"\)/);
  const icons = readFileSync(new URL("../src/icons.js", import.meta.url), "utf8");
  assert.match(icons, /\\\.cas\$\/\.test\(name\)\) return "cas"/);
  // The icon in the explorer and the one in the app's assets are the same picture.
  assert.equal(readFileSync(new URL("../public/fileicons/cas.svg", import.meta.url), "utf8"), readFileSync(new URL("../src/assets/cas.svg", import.meta.url), "utf8"));
});

test("self (Cas 0.21) is coloured as a value, like nothing and true, wherever it's written", () => {
  assert.ok(CAS_VALUES.split(" ").includes("self"));
  const c = colours("module Goblin {\n    method setHp(int hp) {\n        self.hp: hp;\n        World.foes.add(self);\n        link self.Hurt: groan;\n        is self like Wizard? then { destroy self; }\n    }\n}");
  for (let i = 0; i < 5; i++) assert.equal(of(c, "self", i), "casValue", `self number ${i + 1}`);
  assert.equal(of(c, "nothing"), undefined);
  assert.equal(of(colours("nothing"), "nothing"), "casValue", "the same colour as nothing");
  // What follows its dot is a field (plain) or, in a link, an event (as link front.Opened's is).
  assert.equal(of(c, "hp", 1), "casPlain");
  assert.equal(of(c, "Hurt"), "casClass");
  // A field someone else calls self is still a word after a dot: other.self isn't Cas's self.
  assert.equal(of(colours("other.self"), "self"), "casPlain");
});

test("Cas 0.22's check on a value and with questions: when, => and or => coloured as in every check", () => {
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
  assert.ok(all("when").length === 7 && all("when").every((s) => s === "casFlow"), "every when, before a value or a question, is Cas's word");
  assert.ok(all("=>").every((s) => s === "casFlow") && all("or").every((s) => s === "casFlow"), "=> and or => as Cas's other arrows");
  assert.deepEqual(["0", "1", "2", "3", "9"].map((n) => of(c, n)), Array(5).fill("casValue"), "the values a when names are values, not options");
  assert.equal(of(c, ".."), "casFlow");
  // What a when asks isn't a state's option: hp, done and World are what they always are.
  assert.equal(of(c, "hp"), "casPlain");
  assert.equal(of(c, "done"), "casPlain");
  assert.equal(of(c, "World"), "casClass");
  assert.equal(of(c, "level"), "casPlain");
  // The value it gives is: Mood.Dead.
  assert.equal(of(c, "Mood"), "casClass");
  assert.equal(of(c, "Dead"), "casState");
  assert.equal(of(c, "Calm"), "casState");
  // A state's check, written short on one line, still names options, several split by commas.
  const d = colours("check mood { when Calm => a(); when Busy, Angry => b(); }");
  assert.deepEqual(["Calm", "Busy", "Angry"].map((w) => of(d, w)), ["casState", "casState", "casState"]);
});

test("when used as a name (Cas 0.20 freed it) stays a name beside Cas 0.22's checks", () => {
  const c = colours("int when: 3;\nwhen: 4;\nwhen +: 1;\nprint(when);\nx.when;\nwhen(3);\nlist[when];\nwhen\n");
  assert.deepEqual(c.filter(([t]) => t === "when").map(([, s]) => s), ["casPlain", "casPlain", "casPlain", "casPlain", "casPlain", "casPlain", "casPlain", "casFlow"],
    "only the when alone on its line, as while typing `when …`, is Cas's word");
});

test("a module that takes a type (Cas 0.25): its type's names are types in its head and body", () => {
  const c = colours([
    "module Pool(T) {",
    "    Array(T) free: [];",
    "",
    "    method T take() {",
    "        T last: free.last();",
    "        return last;",
    "    }",
    "}",
    "module Deck(T like Card) { }",
    "module Pair(K, V) {",
    "    K first: nothing;",
    "}",
    "module Targets(T can Hittable) { }",
    "module Stack(T) like Pool(T) { }",
    "Pool(Bullet) bullets: new Pool;",
    "T: 3;",
  ].join("\n"));
  const all = (w) => c.filter(([t]) => t === w).map(([, s]) => s);
  assert.equal(of(c, "Pool"), "casClass", "the module's own name is a module's");
  assert.deepEqual(all("T").slice(0, 4), ["casType", "casType", "casType", "casType"], "T in the head, in Array(T), as what a method gives back and as a variable's type (not an option before its :)");
  assert.equal(of(c, "Card"), "casClass", "a limit after like is a module");
  assert.equal(of(c, "Hittable"), "casClass", "a limit after can is an ability, coloured as modules are");
  assert.deepEqual([of(c, "K"), of(c, "V"), of(c, "K", 1)], ["casType", "casType", "casType"], "several types, and their use in the body");
  assert.deepEqual(all("T").slice(4, 8), ["casType", "casType", "casType", "casType"], "Deck's, Targets' and Stack's T, and Pool(T) after like");
  // Outside the module, T is what it always was: a name with a capital.
  assert.equal(of(c, "Bullet"), "casClass");
  assert.equal(all("T").at(-1), "casState", "after the modules' bodies, T is no longer a type");
});

test("a number's pattern in text (Cas 0.25) is coloured as one, and a one-line check's : aren't", () => {
  const c = colours('print("{gold:000} {price:0.00} [{hp:3}] {d:+0} {mood is? Calm: 1 | Angry: 2} {(mood is? Calm: 1 | Angry: 2):00} {x:abc}");');
  const pats = c.filter(([, s]) => s === "casPattern").map(([t]) => t);
  assert.deepEqual(pats, ["000", "0.00", "3", "+0", "00", "abc"], "each pattern after the last : in braces, a wrong one too (Cas says why)");
  assert.equal(of(c, "gold"), "casPlain", "the value before the pattern stays code");
  assert.equal(of(c, "1"), "casValue", "the one-line check's values are values, not patterns");
  assert.equal(of(c, "Calm"), "casState");
  // Outside text, : sets a value as always.
  const d = colours("int gold: 7;\nprint(\"\\{x:1\\}\");");
  assert.ok(!d.some(([, s]) => s === "casPattern"), "no pattern outside text's braces, nor in written-out braces");
});
