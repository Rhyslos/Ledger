# Ledger roadmap

Ideas that are planned but not built yet.

## Database viewer: more databases

SQLite is built in (open any `.db` or `.sqlite` file).

Still to come:

- **LustQL** (`.lql`): Lust's own query language, still being designed in Lust. `.lql` files already open in Ledger with their own icon; highlighting and checking come once the language exists.
- DuckDB files, `.sql` dump files, and connections to PostgreSQL and MySQL servers.

## Veer

Veer (`.vr`), the language after Lust, is coming to Ledger in steps. Built so far:

- L1: colours, the Vr icon, New project › Veer program.
- L2: mistakes in Problems from `veer check --json` on every save, Run and the Tests panel.
- L3 (done): **installing and updating Veer** from Settings › Veer, downloading its release and checking it against SHA256SUMS.
- L4 (done): **the Veer guide** (`guides/veer.html`), every example checked against Veer itself.
- Veer 0.10 (done): the guide brought up to 0.10 (setup and `init`, `quit`, `strict`, groups, hints, letters, ranges counting down and the rest), Veer's hints shown in Problems as hints rather than mistakes, and `init`, `quit` and `strict` coloured and completed.
- Veer 0.12 (done): the guide brought up to 0.12: arrays' `has` and `remove` saying `key:` or `value:` (no `contains` on arrays), methods kept in a list, a `;` after a block, words from other languages, `destroy` leaving arrays, each loop round's own copy, the limits and `%` with negative numbers; `key:` in `has(key: …)` coloured as a name, not a type.

- Veer 0.14 (done): **smart editing** from `veer info` and `veer format`: go to definition (F12, Ctrl+click), find all references (Shift F12), rename everywhere (F2), kind and type on hover and Ctrl K, suggestions after a dot that know the value's type, Format (Shift Alt F) and format on save (Settings › Veer, off at first). The guide's examples checked with Veer 0.14 (0.13's new way of printing modules and data blocks).

- Veer 0.15 (done): **debugging Veer files** with `veer run --debug`, in Ledger's own debugger (breakpoints, stepping, the call stack, values in Veer's three groups, big arrays a range at a time, pausing on problems). The guide brought up to 0.13's language (`stateTime`, `stateOrigin`, readable printing, `*:` and `/:`, `Maths.noise`, `Random.weighted`, `Maths.inverseLerp` and `Maths.remap`), with a Debugging section.

- Veer 0.16 (done): **changing a running game's code**: saving a `.vr` file puts the new code into the game running from Ledger (Run, now `veer run --reload`, or the debugger), keeping its values; what changed, was reset, taken out or kept in the output, mistakes turned down while the game runs on, breakpoints placed again. Settings › Veer › Change the running game when you save, and Veer: apply changes to the running game. The guide's "Changing code while the game runs".

- Veer 0.17 and 0.18 (done): `single`, `private`, `static`, `base`, `ability` and `can` coloured and completed; hover saying what's private, static or single, and what an ability or a module can; suggestions that leave out private parts outside the module, offer only static parts after a template's name, and an ability's methods after a value kept as one; rename refusing the new words; Run and the debugger using Veer's own `"stopped"` on problems (the `strict;` guess kept for older Veers); static fields in the debugger's top as `Goblin.count`. The guide's single, private, static, base and abilities sections, its examples brought up to 0.17 (modules used by name are `single` now), and both tables of words from elsewhere.

- Veer 0.19 and 0.20 (done): hover showing a field's starting value, range, tip and group, and kinds in plain words; suggestions after `hero.get(` offering the modules that fit a kind; `Kind` and `group` coloured and completed; the words 0.20 frees outside their place coloured only in their place, and allowed as new names in rename (from `veer info`'s words). The guide's kinds, hints for a Properties panel, keys that must be there (`get`, with a "Changing your code" note) and freed words, its examples brought up to 0.20 (a missing key now stops).

- Veer 0.21 (done): **`self`** coloured as a value (like `nothing`) and completed, hover on it (`self — this Goblin itself`), suggestions after `self.` (the module's own, private ones included, static ones left out), rename refusing it, and the debugger looking up `self.hp` and `self` as it did `this.hp`. **Braces as you type** (the project lead's to-do of 2026-12-06): a space before a `{` typed straight after a character, and Enter between `{` and `}` opening a clean block with the `}` on its own line, each one undo step; `veer format` matches from Veer 0.21.1. **Veer's mistakes while typing**, from `veer info`'s mistakes once typing pauses (Settings › Veer › Show mistakes while typing, on at first), with the full check still on save. The guide's `self` and `destroy self` sections, and `this`/`self` in its words from other languages.
- Veer 0.22 (done): **`check` on a value and with questions** coloured like every `check` (`when 0`, `when 1, 2`, `when 3..9`, `when hp <= 0`, `=>` and `or =>` as Veer's arrows; `when` as a name stays plain) and offered ready-made with the `or =>` Veer requires. **Braces as you type and `veer format` 0.21.1 agree:** a `{` comes with its `}` and a space between (`{ }`, as format writes an empty block), so format on save leaves what was typed as it is; a test types a whole program and checks it against `veer format`, and the guide's examples are now all laid out as `veer format` lays them out (checked with each run of the examples). **Smart editing:** suggestions after `loot[`, `loot.get(` and `loot.has(key: ` offer the modules in reach as keys, and after `Save.read("game", ` the modules a save can be put back into; hover on `Save.write`/`Save.read` says what saving a module does (`veer info` lists only `read(string name)`), on `key` what a key can hold, and on `g` in `loop (Goblin g, int n in loot)` that it's each key. The guide's `check` on values and with questions (`or =>` required, values answered once, only values written out, the first yes wins), modules as keys, saving modules (what's saved, what comes back as `nothing`, the hint, `Save.read("game", Game)`), what happens when a module goes (its last events heard first, then `exit`, then gone, from 0.22.1; the old note that listeners get `nothing` replaced), and how `veer format` lays out blocks since 0.21.1.
- Veer 0.23 and 0.24 (done): **`Kind` is `Blueprint`** (Veer 0.24): `Blueprint` coloured and completed as a type, `Kind` a plain name again (renaming to it allowed, to `Blueprint` refused, from `veer info`'s words), hover saying "a blueprint, naming Health, Mana, or any module that can Component" (an older Veer's `Kind` still read). **Smart editing for 0.23:** suggestions after `new ` offer the modules that can be made, then the blueprints in reach (`new b`, and `new pool[0]` for an array of them); hover on a field given a new start written short (`cost: 7;` in `module LichKing like Card`) says it's Card's `cost`, re-given here, with its type, its new start and the hints it keeps (from `veer info`'s `startIn`), and F12 on it goes to Card's field. The guide's kinds section is now **Blueprints**, with a "Changing your code" note for `Kind` → `Blueprint`; new sections on making modules from a blueprint (`new pool[n]`, `new b`, `new (…)`, braces, `is c like LichKing?`, `new K` in a method) and giving a field a new start written short (hints kept piece by piece, the misspelt-name message); and a **"Which one do I use?"** table at the top of the questions chapter. Every example checked with Veer 0.24.0.
- Veer 0.25 (done): **libraries**: a library's files (`libraries/veer-kit/…`, which have a `main.vr` of their own) are the game's around them, as Veer names them, so Check, mistakes while typing, Run, Debug, the Tests panel, Format, rename and changing the running game work on them; the explorer gives the `libraries` folder a library icon and each library a **library** label; suggestions after `from "` offer the game's libraries, and after `import ` what the library named after `from` shares (from `veer info` on its `main.vr`); F12 goes into a library's files, and on `"veer-kit"` opens its `main.vr`. **Modules that take a type** (`module Pool(T)`): the type's names coloured as types in the module's head and body; hover on a `Pool(Bullet)` variable shows Pool's parts with `T` filled in, on the module what it takes and its limits, on `T` what it is with an example from the program; suggestions after `bullets.` with `T` filled in (through `like Pool(Bullet)` and `Stack(T) like Pool(T)` too), and after `c.` inside `Deck(T like Card)` Card's parts. `veer info` doesn't say what a module takes, so Ledger reads each module's head from its line. **Number patterns in text** (`"{gold:000}"`): coloured on their own (after the last `:` in the braces, never a one-line check's), and hover says what one does with examples worked out as Veer shows them (checked against Veer), or why Veer won't take it. New project › Veer program doesn't make a `libraries/` folder (an empty folder would only be clutter until a library is copied in). The guide's number patterns, modules that take a type and libraries sections (with a game and two libraries as a checked example), and the "Veer in Ledger" table; nothing to change from 0.24. Every example checked with Veer 0.25.0.

Still to come:

- Keeping the Veer guide up to date as Veer grows: after each new Veer, run `npm run veer-examples` with it and add what's new.
- Watches and the debug console working out Veer expressions, once Veer can while paused (for now they show plain names and their fields).

To do, from the project lead (2026-12-06), not started:

- **Veer's colours mixed with Lust's (done, 2026-12-08):** chosen by the project lead in a colour mixer: leaf green structure, Veer's sea green flow, Lust's gold values, Lust's green comments, Lust's red types and states, Veer's teal module names, grey punctuation.

## Smaller ideas

- Live Server reloading when other programs change files, not only on save in Ledger.
- Publishing Ledger on winget, so installing it shows no SmartScreen warning.
- A default shortcut and a "+ New project" button in the explorer.
