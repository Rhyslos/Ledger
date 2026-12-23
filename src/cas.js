// Cas (.cas): the new game-first language (github.com/Rhyslos/Cas), the one after Lust.
// Its words come from Cas's RULEBOOK.md. This file colours Cas code and offers its words, and
// reads what the cas command says (step L2): its mistakes, its tests and its project folder.
//
// Cas's colours: green for the words that give a program its shape (module, method, init…),
// a softer green for questions, loops and waiting (is, then, loop, wait…), blue for states (the
// word state, a state's name and its options) and for values (text, numbers, true, nothing),
// teal for modules and other names with a capital, and types in a lighter blue. `self` (Cas
// 0.21) is a value, the module itself, so it's blue like `nothing` and `true`. Structure words
// and states are a touch heavier (500), never fully bold. The tokens are --cas-* in style.css.
import { HighlightStyle, StringStream } from "@codemirror/language";
import { Tag } from "@lezer/highlight";
import { completeFromList, snippetCompletion } from "@codemirror/autocomplete";

const set = (s) => new Set(s.split(/\s+/).filter(Boolean));

// The words that give a program its shape: modules and what's in them, reacting over time,
// sharing between files, `strict;` at the top of main.cas, and the `end` every file finishes with.
// Cas 0.17 added single, private, static and base, 0.18 ability and can, and 0.20 group (a
// heading over a module's fields). `has` isn't one of them: since Cas 0.28 fields are written
// straight in the module, and `has { }` is only a mistake Cas explains, so it's a plain name.
export const CAS_STRUCTURE = `module assembly data attach state method new init lock like update enter exit event send
  link unlink async tween destroy test export import from all strict end single private static base ability can group`;
// Questions, loops, jumps, and waiting: the words that steer which code runs, and when (quit ends it).
export const CAS_FLOW = "is then or either check when loop stop skip return quit not in by try error assert wait await after every over ease first";
// Blueprint (Cas 0.24; called Kind from 0.20 to 0.23) is a module's name as a value:
// Blueprint(Component) K. Since 0.24 `Kind` is a plain name again, so it isn't one of Cas's words here.
// Spring (a value's smooth follower) and Tween (a tween kept as a value) came in Cas 0.26.
export const CAS_TYPES = "int bigInt float bool string Array Vector2 Vector3 Rotation Colour Color key Grid Timer Cooldown Task Blueprint Spring Tween";
// self (Cas 0.21) is a value too: the module whose code is running, so it's coloured as one.
export const CAS_VALUES = "true false nothing delta dt self";
// Cas's own modules, used by name: Maths.sqrt(16), Random.int(1, 6), Save.read("slot1"), Ease.Out,
// and Json.write(hero) (Cas 0.36: values as JSON text and back).
export const CAS_MODULES = "Maths Random Save Ease Json";

// Since Cas 0.20 these words have a job in only one place, and are names everywhere else
// (`int first: 1;`, `string error: "";`, `method bool has(Blueprint K)`), as `cas info` lists them under
// words.inPlace. They're coloured as Cas's words only where they do their job (inPlace below).
// `has` is in cas info's list too, but since Cas 0.28 its only place is the mistake `has { }`, so
// Ledger never colours it as Cas's.
export const CAS_IN_PLACE = "from by over ease then when error all first strict can group";
const IN_PLACE = set(CAS_IN_PLACE);
// A tween that goes round again (Cas 0.26): `… over 0.8 ease Ease.InOut back and forth forever;`,
// `… over 0.2 repeat 3;`. Cas keeps none of these words: they're names everywhere else, so
// they're coloured as Cas's only in a tween line, after its `over` (tweenLoopWord below).
export const CAS_TWEEN_LOOP = "back and forth repeat forever";
const TWEEN_LOOP = set(CAS_TWEEN_LOOP);

const W = { structure: set(CAS_STRUCTURE), flow: set(CAS_FLOW), types: set(CAS_TYPES), values: set(CAS_VALUES), modules: set(CAS_MODULES) };
// After these, the next name is a state's option: when Calm, update Battle.Melee, enter Fighting.
const OPTION_NEXT = set("when update enter exit");
// A when naming a state's options (Calm, Battle.Melee, several split by commas), before its block or
// =>. Since Cas 0.22 a when can also name values (when 0, when 1, 2, when 3..9, when "yes") or ask
// a question (when hp <= 0), and then what follows it isn't an option.
const WHEN_OPTIONS = /^\s+[A-Z][\w.]*(?:\s*,\s*[A-Z][\w.]*)*\s*(?:\{|=>|$)/;
// After these, the next name is a new module, data block, event or the like (an ability's
// name, after ability or can, is coloured as a module's is).
const NAMES_NEXT = set("module assembly data attach event like ability can");

const VT = {
  structure: Tag.define(),  // module method init state end …
  flow: Tag.define(),       // is then or loop wait not in ?? => ..
  name: Tag.define(),       // the method being declared: method greet(…)
  type: Tag.define(),       // int float string Array Vector3 …
  value: Tag.define(),      // "text", 42, true, nothing, delta
  comment: Tag.define(),
  punct: Tag.define(),
  plain: Tag.define(),
  state: Tag.define(),      // state, a state's name, its options: Calm, GameState.MainMenu
  cls: Tag.define(),        // modules and other names with a capital: Dog, Maths
  pattern: Tag.define(),    // a number's pattern in text (Cas 0.25): the 000 in "{gold:000}"
};
export const casStyle = HighlightStyle.define([
  { tag: VT.structure, color: "var(--cas-struct)", fontWeight: "500" },
  { tag: VT.flow, color: "var(--cas-flow)" },
  { tag: VT.name, color: "var(--ink)", fontWeight: "500" },
  { tag: VT.state, color: "var(--cas-state)", fontWeight: "500" },
  { tag: VT.cls, color: "var(--cas-class)" },
  { tag: VT.type, color: "var(--cas-type)" },
  { tag: VT.value, color: "var(--cas-value)" },
  { tag: VT.pattern, color: "var(--cas-value)", fontWeight: "600" },
  { tag: VT.comment, color: "var(--cas-comment)", fontStyle: "italic" },
  { tag: VT.punct, color: "var(--cas-punct)" },
  { tag: VT.plain, color: "var(--ink)" },
]);

const capital = (w) => /^[A-Z]/.test(w);

export const casMode = {
  name: "cas",
  // depth: open { and [ for indenting. def: what the next name is ("fn" after method, "type"
  // after module and the like, "state" after the word state, "list" once a state's name is
  // read and its [ options ] may follow). after: "." when the last thing was a dot. opts: the
  // depth of a state's [ options ] while inside them. option: the next name is a state's option
  // (after when, update, enter, exit). text: inside "text". holes: for each { value } open
  // inside text, how many plain { } are open inside it, and quotes: the quote each of those texts
  // started with, to go back into (Cas 0.29: "…" or '…'; text holds its own quote while inside).
  // comment: inside a comment over several lines (Cas 0.29: --[[ … ]]), until its ]]. known: the
  // options of the states written so far in the file, so one written on its own (Cas 0.27:
  // mood: Busy;) is coloured as an option. prev: the word just before (or "?"), for
  // the words that are Cas's only in their place (then after a question, all after await…).
  // tp: the names a module takes as types (Cas 0.25: T in module Pool(T)), coloured as types in its
  // head and body; tpHead: "open" before the ( of module Pool(, "in" inside it, "after" up to the
  // module's {; tpBody: the depth of that module's body. pattern: where a number's pattern in text
  // ends ("{gold:000}"), once its : is read.
  startState: () => ({ depth: 0, def: null, after: null, prev: null, opts: null, option: false, text: false, holes: [], quotes: [], comment: false, known: [], tp: [], tpHead: null, tpBody: null, pattern: null }),
  copyState: (s) => ({ ...s, holes: [...s.holes], quotes: [...s.quotes], known: [...s.known], tp: [...s.tp] }),
  tokenTable: { casStruct: VT.structure, casFlow: VT.flow, casName: VT.name, casType: VT.type, casValue: VT.value, casComment: VT.comment, casPunct: VT.punct, casPlain: VT.plain, casState: VT.state, casClass: VT.cls, casPattern: VT.pattern },
  token(stream, st) {
    // Text stays on one line: a new line starts outside it. A comment over several lines doesn't.
    if (stream.sol()) { st.text = false; st.holes = []; st.quotes = []; st.pattern = null; }
    if (st.comment) return blockComment(stream, st);
    if (st.text) return textPart(stream, st);
    if (st.pattern != null) {
      const end = st.pattern;
      st.pattern = null;
      if (stream.pos < end) { stream.pos = end; return "casPattern"; }
    }
    if (stream.eatSpace()) return null;
    // A comment over several lines (Cas 0.29): --[[ written together, up to the first ]]. Anything
    // else after -- (---[[, -- [[, --[==[) is a comment to the end of the line.
    if (stream.match("--[[")) { st.comment = true; return blockComment(stream, st); }
    if (stream.match("--")) { stream.skipToEnd(); return "casComment"; }
    // Text in double or single quotes (Cas 0.29), the same either way.
    const q = stream.eat('"') || stream.eat("'");
    if (q) { st.text = q; return textPart(stream, st, true); }
    const after = st.after, prev = st.prev;
    st.after = null;
    st.prev = null;
    if (stream.match(/^\d+(?:\.\d+)?/)) return "casValue";
    const m = stream.match(/^[A-Za-z_]\w*/);
    if (m) { st.prev = m[0]; return word(m[0], stream, st, after, prev); }
    // Signs with two characters first: ranges, fallbacks, one-line blocks, joins, +: and -:.
    if (stream.match("..") || stream.match("??") || stream.match("=>") || stream.match("&&") || stream.match("||")) { st.option = false; return "casFlow"; }
    if (stream.match("+:") || stream.match("-:") || stream.match("==") || stream.match("!=") || stream.match("<=") || stream.match(">=")) { st.option = false; return "casPunct"; }
    const ch = stream.next();
    if (ch !== ".") st.option = false;
    // One when can name several options: when Calm, Busy { … }
    // (also on one line: check mood { when Calm, Busy => …; }), but a comma inside its block isn't.
    if (ch === "," && /(?:^|[{;}])\s*when\s+[A-Z][\w.]*(?:\s*,\s*[A-Z][\w.]*)*$/.test(stream.string.slice(0, stream.start))) st.option = true;
    // A number's pattern after the last : in a text's braces (Cas 0.25): "{gold:000}".
    if (ch === ":" && st.holes.length) {
      const p = casPatterns(stream.string).find((x) => x.colon === stream.start);
      if (p && p.to > p.from) st.pattern = p.to;
      return "casPunct";
    }
    if (ch === "{" || ch === "[") {
      if (ch === "{" && st.holes.length) { st.holes[st.holes.length - 1]++; return "casPunct"; }
      st.depth++;
      if (ch === "{" && st.tpHead === "after") { st.tpHead = null; st.tpBody = st.depth; }
      if (ch === "[" && st.def === "list" && st.opts == null) st.opts = st.depth;
      if (st.def !== "list") st.def = null;
      return "casPunct";
    }
    if (ch === "}" || ch === "]") {
      if (ch === "}" && st.holes.length) {
        // The } that ends a { value } in text: back into the text.
        if (st.holes[st.holes.length - 1] === 0) { st.holes.pop(); st.text = st.quotes.pop() || '"'; return "casPunct"; }
        st.holes[st.holes.length - 1]--;
        return "casPunct";
      }
      st.depth = Math.max(0, st.depth - 1);
      if (st.opts != null && st.depth < st.opts) { st.opts = null; st.def = null; }
      if (st.tpBody != null && st.depth < st.tpBody) { st.tp = []; st.tpBody = null; }
      return "casPunct";
    }
    if (ch === "?") { st.prev = "?"; return "casFlow"; }
    if (ch === ".") { st.after = "."; return "casPunct"; }
    if (ch === "(" && st.tpHead === "open") st.tpHead = "in";
    else if (ch === ")" && st.tpHead === "in") st.tpHead = "after";
    else if (ch === ";" && st.tpHead) { st.tpHead = null; st.tp = []; }
    if (ch === "(" || ch === ")" || ch === ";") { st.def = null; return "casPunct"; }
    return "casPunct";
  },
  indent(st, textAfter, cx) {
    return Math.max(0, st.depth - (/^\s*[}\]]/.test(textAfter) ? 1 : 0)) * cx.unit;
  },
  languageData: {
    commentTokens: { line: "--" },
    closeBrackets: { brackets: ["(", "[", "{", '"', "'"] },
    indentOnInput: /^\s*[}\]]$/,
  },
};

/**
 * A piece of text, up to its closing quote (the one it opened with, `st.text`: " or ', Cas 0.29),
 * a { value } inside it, or the end of the line. \{ \} \" \' are plain signs, and the other quote is
 * just a letter: 'She said "hi"', "it's".
 */
function textPart(stream, st, opened = false) {
  if (!opened && stream.peek() === "{") {
    stream.next();
    st.quotes.push(st.text);
    st.text = false;
    st.holes.push(0);
    return "casPunct";
  }
  const q = st.text;
  while (!stream.eol()) {
    const ch = stream.peek();
    if (ch === "\\") { stream.next(); stream.next(); continue; }
    if (ch === "{") break;
    stream.next();
    if (ch === q) { st.text = false; break; }
  }
  return "casValue";
}

/** Inside a comment over several lines (Cas 0.29): up to and with its `]]`, or to the end of the line. They don't nest. */
function blockComment(stream, st) {
  const rest = stream.string.slice(stream.pos), end = rest.indexOf("]]");
  if (end < 0) stream.skipToEnd();
  else { stream.pos += end + 2; st.comment = false; }
  return "casComment";
}

/**
 * Cas code with its comments blanked out with spaces (`--` to the end of the line, and `--[[ … ]]`
 * over as many lines as it takes, Cas 0.29), and with `texts` the inside of its texts too (in
 * double or single quotes, their { values } and all; the outer quotes stay). New lines stay, so
 * every place in it is the same place in the code.
 */
export function casBlank(code, { texts = false } = {}) {
  const s = String(code ?? "");
  let out = "", i = 0, comment = null;
  // What's open: a text ({ q }) or a { value } inside one ({ brace }).
  let stack = [];
  const blank = (c) => (c === "\n" ? c : " ");
  while (i < s.length) {
    const c = s[i];
    if (comment === "line") {
      if (c === "\n") { comment = null; out += c; } else out += " ";
      i++; continue;
    }
    if (comment === "block") {
      if (c === "]" && s[i + 1] === "]") { out += "  "; i += 2; comment = null; continue; }
      out += blank(c); i++; continue;
    }
    if (c === "\n") { stack = []; out += c; i++; continue; }
    const top = stack[stack.length - 1];
    if (top?.q) {
      if (c === "\\") {
        const two = s.slice(i, i + 2);
        out += texts ? two.replace(/[^\n]/g, " ") : two;
        i += two.length; continue;
      }
      if (c === top.q) { stack.pop(); out += stack.length && texts ? " " : c; i++; continue; }
      if (c === "{") stack.push({ brace: 0 });
      out += texts ? " " : c; i++; continue;
    }
    if (c === "-" && s[i + 1] === "-") {
      comment = s[i + 2] === "[" && s[i + 3] === "[" ? "block" : "line";
      const n = comment === "block" ? 4 : 2;
      out += " ".repeat(n); i += n; continue;
    }
    if (c === '"' || c === "'") { out += stack.length && texts ? " " : c; stack.push({ q: c }); i++; continue; }
    if (top) {
      if (c === "{") top.brace++;
      else if (c === "}") { if (top.brace) top.brace--; else stack.pop(); }
      out += texts ? " " : c; i++; continue;
    }
    out += c; i++;
  }
  return out;
}

// ----- number patterns in text (Cas 0.25) -----

/**
 * The number patterns on a line of Cas: `"{gold:000}"`, `"{price:0.00}"`, `"{hp:3}"`, `"{d:+0}"`.
 * A `:` in a text's braces gives a pattern when it's the last `:` there, outside brackets and texts,
 * not part of `+:` and the like, and no `?` comes before it (so a one-line check's `:`s stay its
 * own), as Cas's RULEBOOK says. Each is { colon, from, to, text }: the `:`'s index, and the
 * pattern's, from just after the `:` to the `}` (indexes into the line, in UTF-16 units).
 */
export function casPatterns(line) {
  const s = String(line ?? ""), out = [];
  // stack: what each open thing is. A text ({ q }, its quote: " or ', Cas 0.29), or a hole: { paren, brace, colon, question }.
  const stack = [];
  let i = 0;
  const top = () => stack[stack.length - 1];
  while (i < s.length) {
    const c = s[i], t = top();
    if (t?.q) {
      if (c === "\\") { i += 2; continue; }
      if (c === t.q) stack.pop();
      else if (c === "{") stack.push({ start: i, paren: 0, brace: 0, colon: -1, question: -1 });
      i++;
      continue;
    }
    // Code: at the top of the line, or inside a text's braces.
    if (c === "-" && s[i + 1] === "-") {
      // A comment over several lines (Cas 0.29) that ends on this line: code may follow its ]].
      const end = s.slice(i, i + 4) === "--[[" ? s.indexOf("]]", i + 4) : -1;
      if (end < 0) break;
      i = end + 2;
      continue;
    }
    if (c === '"' || c === "'") { stack.push({ q: c }); i++; continue; }
    if (t) {
      if (c === "(" || c === "[") t.paren++;
      else if (c === ")" || c === "]") t.paren--;
      else if (c === "{") t.brace++;
      else if (c === "}") {
        if (t.brace > 0) t.brace--;
        else {
          stack.pop();
          if (t.colon >= 0 && (t.question < 0 || t.question > t.colon)) out.push({ colon: t.colon, from: t.colon + 1, to: i, text: s.slice(t.colon + 1, i) });
        }
      } else if (t.paren === 0 && t.brace === 0) {
        if (c === "?" && t.question < 0) t.question = i;
        else if (c === ":" && !/[-+*/:]/.test(s[i - 1] ?? "") && s[i + 1] !== ":") t.colon = i;
      }
    }
    i++;
  }
  return out;
}

/**
 * A number's pattern read (Cas 0.25): { plus, zeros, width, decimals }, or { problem } in plain
 * words when Cas won't take it. `+` first shows the sign always; zeros (`000`) pad the whole part
 * with zeros; a width (`3`) pads the whole text with spaces in front; `.00` gives decimals.
 */
export function readPattern(text) {
  const p = String(text ?? "").trim();
  if (/,/.test(p)) return { problem: `\`${p}\` asks for thousands split with \`,\`, which Cas's patterns don't do yet.` };
  const m = /^(\+)?(?:(0+)|([1-9]\d*))?(?:\.(0+))?$/.exec(p);
  if (!m || !p || p === "+") {
    if (/^\+?0+[1-9]/.test(p)) return { problem: `\`${p}\` mixes zeros and a width. Write zeros for zeros in front (\`000\`), or a width for spaces in front (\`3\`), not both.` };
    return { problem: `\`${p}\` isn't a number's pattern.` };
  }
  const zeros = m[2] ? m[2].length : 0, width = m[3] ? +m[3] : 0, decimals = m[4] ? m[4].length : 0;
  if (zeros > 99 || width > 99 || decimals > 99) return { problem: `\`${p}\` asks for more than 99 places; Cas's patterns go up to 99.` };
  return { plus: !!m[1], zeros, width, decimals };
}

/** A number shown with a pattern read by readPattern, as Cas shows it (for hover's examples; no halves). */
export function applyPattern(n, pat) {
  const neg = n < 0 && Math.abs(n) >= 0.5 * 10 ** -pat.decimals;
  let body = Math.abs(n).toFixed(pat.decimals);
  const [whole, dec] = body.split(".");
  body = whole.padStart(pat.zeros, "0") + (dec != null ? "." + dec : "");
  const out = (neg ? "-" : pat.plus ? "+" : "") + body;
  return out.padStart(pat.width, " ");
}

/** What hover says about a number's pattern (Cas 0.25), in plain words with examples. */
export function patternMarkdown(text) {
  const p = readPattern(text);
  const forms = "A pattern is written with zeros (`000`: at least that many digits, zeros in front), or a width (`3`: spaces in front), then `.00` for that many decimals, and `+` first to always show the sign.";
  if (p.problem) return `**Not a number's pattern**\n\n${p.problem} ${forms}`;
  const parts = [];
  if (p.zeros > 1) parts.push(`padded with zeros to ${p.zeros} digits`);
  if (p.width) parts.push(`at least ${p.width} wide, with spaces in front`);
  if (p.decimals) parts.push(`shown with ${p.decimals} decimal${p.decimals === 1 ? "" : "s"}`);
  if (p.plus) parts.push("the sign always shown");
  const head = parts.join(", ") || "shown as a whole number";
  const show = (n) => `\`${String(n).includes(".") ? n.toFixed(1) : n}\` → \`"${applyPattern(n, p)}"\``;
  const samples = p.decimals ? [3.5, 7] : [7];
  if (p.plus || p.zeros > 1 || p.width) samples.push(-7);
  if (p.plus) samples.push(0);
  const notes = [];
  if (p.zeros > 1 || p.width) notes.push("A number longer than the pattern is shown whole.");
  if (p.zeros > 1) notes.push("The sign comes first, before the zeros.");
  if (p.width) notes.push("The width counts the sign and the decimals.");
  if (p.decimals) notes.push("Rounded as `.decimals` rounds; a whole number gets zeros.");
  else notes.push("With no decimals in the pattern, a `float` is rounded to a whole number.");
  return `**Number pattern \`:${String(text).trim()}\`** — ${head[0].toUpperCase() + head.slice(1)}.\n\n${samples.map(show).join(", ")}\n\n${notes.join(" ")}${notes.length ? " " : ""}Only numbers take a pattern.`.trim();
}

/**
 * Whether a word Cas frees outside its place (CAS_IN_PLACE) is doing its job here, read from the
 * word before it and the text around it on its line. Kept simple: `from` before a file's name in
 * quotes, `by` after a range (`..`) on the line, `over` and `ease` on a line with `tween`, `then`
 * straight after a `?`, `when` starting a statement (Cas 0.22: before an option, a value or a question,
 * as in `when Calm`, `when 0`, `when hp <= 0`), not before `:`, `.`, `)` and the like, `error` before `(string`, `{` or
 * `;`, `all` and `first` straight after `await` (and `import all from`, `export all;`), `strict`
 * alone at the start of a line before `;`, `can` before an ability's name (a capital), and `group`
 * before its heading in quotes. Text can be in single quotes too (Cas 0.29).
 */
function inPlace(w, stream, st, prev) {
  const ahead = (re) => stream.match(re, false);
  const before = stream.string.slice(0, stream.start);
  switch (w) {
    case "from": return !!ahead(/^\s*["']/);
    case "by": return before.includes("..") && !ahead(/^\s*[:.(),;]/);
    case "over": case "ease": return /\btween\b/.test(before) && !ahead(/^\s*[:.(),;]/);
    case "then": return prev === "?";
    case "when": return whenInPlace(stream, before);
    case "error": return !!ahead(/^\s*(?:\(\s*string\b|\{|;)/);
    case "all": return prev === "await" || (prev === "import" && !!ahead(/^\s+from\b/)) || (prev === "export" && !!ahead(/^\s*;/));
    case "first": return prev === "await";
    case "strict": return !before.trim() && !!ahead(/^\s*;/);
    case "can": return !!ahead(/^\s+[A-Z]/);
    case "group": return !!ahead(/^\s*["']/);
  }
  return true;
}

/** The name just before the dot before this word: `Ease` in `Ease.Out`, or "". */
function prevDot(stream) {
  return /([A-Za-z_]\w*)\s*\.\s*$/.exec(stream.string.slice(0, stream.start))?.[1] ?? "";
}

/**
 * Whether one of a looping tween's words (Cas 0.26) is doing its job: on a line with `tween`, after
 * its `over`, as `back and forth`, `repeat` before its count, or `forever` at the end. Used as a
 * name (`int repeat: 3;`, `tween x: 1 over forever;`, `back.y`) it's plain.
 */
function tweenLoopWord(w, stream, prev) {
  const line = stream.string.slice(0, stream.start), before = line.slice(line.lastIndexOf(";") + 1);
  if (!/\btween\b.*\bover\b/.test(before) || prev === "over" || prev === "ease" || prev === "repeat") return false;
  const ahead = (re) => !!stream.match(re, false);
  switch (w) {
    case "back": return ahead(/^\s+and\s+forth\b/);
    case "and": return prev === "back" && ahead(/^\s+forth\b/);
    case "forth": return prev === "and" && /\bback\s+and\s+$/.test(before);
    case "repeat": return !ahead(/^\s*(?:[:.,;)\]]|[-+*/]:|$)/);
    case "forever": return ahead(/^\s*(?:[;),]|$)/);
  }
  return false;
}

/**
 * Whether `when` is doing its job: in a `check`, it starts a statement (at the start of its line,
 * or after `{`, `;` or `}`: `check lives { when 0 => "out"; or => "in"; }`), followed by an
 * option, a value or a question. Used as a name it's followed by `:`, `.`, `;`, `,`, `)`, `]`, `[`,
 * `+:` and the like, or it's a call (`when(…)` with no `=>` or block after it).
 */
function whenInPlace(stream, before) {
  if (!/(?:^|[{;}])\s*$/.test(before)) return false;
  if (stream.match(/^\s*(?:[:.;,)\]\[|?]|[-+*/]:|=(?!>)|!=)/, false)) return false;
  if (stream.match(/^\(/, false)) return /=>|\{\s*$/.test(stream.string.slice(stream.pos).split(";")[0]);
  return true;
}

function word(w, stream, st, after, prev) {
  // A link's event isn't a state's option: link front.Opened: alarm.ring;
  const linkLine = /^\s*(?:export\s+)?(?:link|unlink)\b/.test(stream.string);
  if (after === ".") {
    if (w === "state") return "casState";                     // front.state
    // Easing as a tool (Cas 0.26): Ease.Out(0.5) is a call, as Maths.sqrt(16) is; Ease.Out alone is a tween's way.
    if (prevDot(stream) === "Ease" && stream.match(/^\s*\(/, false)) return "casPlain";
    if (st.option || (capital(w) && !linkLine)) return "casState"; // GameState.MainMenu, update Battle.Melee
    if (capital(w)) return "casClass";                        // link front.Opened: an event
    return "casPlain";                                        // pet.name, Vector3.up
  }
  if (st.option) { st.option = false; return "casState"; }   // when Calm, enter Fighting
  if (st.opts != null && st.depth >= st.opts) { if (!st.known.includes(w)) st.known.push(w); return "casState"; } // state Mood = [Calm, Angry]
  if (w === "state") {
    // state Mood = [ … ] names a state; state: Door.Locked sets a module's own.
    st.def = stream.match(/^\s*:/, false) ? null : "state";
    return "casState";
  }
  if (st.def === "state") { st.def = "list"; return "casState"; }
  // A module that takes a type (Cas 0.25): module Pool(T), module Deck(T like Card). The names in its
  // brackets are types, there and all through its body (Array(T) free, method T take()).
  if (st.tpHead === "in" && st.def !== "type" && !W.structure.has(w)) { st.tp.push(w); return "casType"; }
  if (st.tp.includes(w) && !W.structure.has(w)) return "casType";
  // A freed word used as a name (Cas 0.20): first, error, has(…) and the rest, outside their place.
  if (IN_PLACE.has(w) && !inPlace(w, stream, st, prev)) {
    if (st.def === "fn" && stream.match(/^\s*\(/, false)) { st.def = null; return "casName"; }
    return "casPlain";
  }
  if (TWEEN_LOOP.has(w) && tweenLoopWord(w, stream, prev)) return "casFlow";
  if (W.values.has(w)) return "casValue";
  if (W.flow.has(w)) {
    // when Calm names an option; when 0 and when hp <= 0 (Cas 0.22) don't.
    if (OPTION_NEXT.has(w) && (w !== "when" || stream.match(WHEN_OPTIONS, false))) st.option = true;
    return "casFlow";
  }
  if (W.structure.has(w)) {
    if (OPTION_NEXT.has(w)) st.option = true;
    st.def = w === "method" ? "fn" : NAMES_NEXT.has(w) ? "type" : null;
    return "casStruct";
  }
  // has(key: 2) and remove(key: 1) name their value key, like value: beside it; it isn't the type there.
  if (w === "key" && stream.match(/^\s*:(?!:)/, false)) return "casPlain";
  if (W.types.has(w)) return "casType";
  if (W.modules.has(w)) return "casClass";
  if (st.def === "type") {
    // module Pool( takes a type: what's in its brackets are its type's names.
    if (prev === "module" && stream.match(/^\s*\(/, false)) { st.tpHead = "open"; st.tp = []; st.tpBody = null; }
    st.def = null;
    return "casClass"; // module Dog, attach Move: Pose
  }
  // An option named before its value: mood is? Calm: "relaxed" | Busy: "busy", and attach's Idle: { … }.
  if (capital(w) && !linkLine && stream.match(/^\s*:(?!:)/, false)) return "casState";
  // …and several options sharing one value: mood is? Calm, Busy: "fine" | Angry: "furious".
  if (capital(w) && /\bis\?/.test(stream.string.slice(0, stream.start)) && stream.match(/^\s*,/, false)) return "casState";
  // An option written without its state's name (Cas 0.27): mood: Busy;, mood: Awake.Wary;, == Calm.
  // Known from the states written above it in the file; a call (Busy(…)) or a link's event isn't one.
  if (capital(w) && st.known.includes(w) && !linkLine && !stream.match(/^\s*\(/, false)) return "casState";
  if (capital(w)) return "casClass";
  if (st.def === "fn" && stream.match(/^\s*\(/, false)) { st.def = null; return "casName"; }
  return "casPlain";
}

// ----- completions -----
// Cas's own modules and what's in them (RULEBOOK.md, sections 9, 14 and 15).
// Without Cas 0.14's `cas info` to ask, these are offered as they are. Cas 0.26 added smoothStep,
// the angle tools, bezier, Random.range, insideCircle and insideSphere, and easing as a tool (Ease.Out(t)).
// Cas 0.38 added tan, asin, acos, atan, log (with a base or without), exp, snap and infinity.
const LIB = {
  Maths: ["sqrt(x)", "pow(x, power)", "abs(x)", "sign(x)", "min(a, b)", "max(a, b)", "clamp(x, low, high)", "lerp(a, b, t)", "inverseLerp(a, b, x)", "remap(x, fromLow, fromHigh, toLow, toHigh)", "moveTowards(now, target, step)", "wrap(i, count)", "smoothStep(a, b, x)", "deltaAngle(a, b)", "moveTowardsAngle(now, target, step)", "lerpAngle(a, b, t)", "bezier(start, bend, end, t)", "sin(x)", "cos(x)", "tan(degrees)", "asin(x)", "acos(x)", "atan(x)", "atan2(y, x)", "log(x)", "log(x, base)", "exp(x)", "snap(x, step)", "noise(x, y, z)", "pi", "infinity"],
  Random: ["int(low, high)", "float()", "range(low, high)", "chance(odds)", "pick(items)", "weighted(weights)", "direction()", "insideCircle()", "insideSphere()", "seed(number)"],
  // read(name, module) (Cas 0.22) puts a save back into a module already made: Save.read("game", Game).
  Save: ["write(name, value)", "read(name)", "read(name, module)", "has(name)", "delete(name)"],
  Ease: ["Linear", "In", "Out", "InOut", "Bounce", "Elastic", "Back"],
  // Cas 0.36: read(text, module) puts the values into a module already made: Json.read(text, Game).
  Json: ["write(value)", "read(text)", "read(text, module)"],
};
const option = (sig, owner) => {
  const open = sig.indexOf("(");
  if (open < 0) return { label: sig, detail: owner, type: owner === "Ease" ? "enum" : "constant" };
  const name = sig.slice(0, open), args = sig.slice(open + 1, -1);
  let n = 0;
  const fields = args ? args.split(", ").map((a) => "${" + ++n + ":" + a + "}").join(", ") : "";
  return snippetCompletion(name + "(" + fields + ")", { label: name, detail: owner + " · " + sig, type: "method" });
};
const LIB_OPTIONS = Object.fromEntries(Object.entries(LIB).map(([o, l]) => [o, l.map((s) => option(s, o))]));

/** Ready-made `check` blocks (Cas 0.22): Tab goes from one gap to the next. */
export const CHECK_SNIPPETS = [
  snippetCompletion("check ${1:lives} {\n\twhen ${2:0} => ${3};\n\tor => { }\n}", { label: "check", detail: "on a value: when 0 => …; or => …", type: "keyword", boost: -1 }),
  snippetCompletion("check {\n\twhen ${1:hp <= 0} => ${2};\n\tor => ${3};\n}", { label: "check", detail: "with questions: the first yes wins", type: "keyword", boost: -1 }),
];

const casWords = completeFromList([
  ...CAS_STRUCTURE.split(/\s+/).filter(Boolean).map((l) => ({ label: l, type: "keyword" })),
  ...CAS_FLOW.split(" ").map((l) => ({ label: l, type: "keyword" })),
  ...CAS_TYPES.split(" ").map((l) => ({ label: l, type: "type" })),
  ...CAS_VALUES.split(" ").map((l) => ({ label: l, type: "constant", ...(l === "self" ? { detail: "this module itself" } : {}) })),
  ...CAS_MODULES.split(" ").map((l) => ({ label: l, type: "class", detail: "Cas's own" })),
  { label: "print", type: "function", apply: "print()", detail: "shows a value" },
  // Cas 0.22's check on a value and check with questions, each with the `or =>` it must have.
  ...CHECK_SNIPPETS,
]);

// Suggestions that know the program (Cas 0.14's `cas info`, wired in by casnav.js): what follows
// `goblin.` or `scores.`, and the program's own names. Null until wired, or when cas can't say.
let smart = null;
/**
 * `hook.dot(ctx, match)` gives suggestions after a dot (or null); `hook.names(ctx)` the names in
 * reach; `hook.blueprints(ctx, match)` (optional) the modules that fit when `match` is a call whose
 * first value is a blueprint (`other.get(`); `hook.made(ctx)` (optional) what can follow `new `:
 * the modules that can be made, and the blueprints in reach (Cas 0.23); `hook.libraries(ctx)` (optional)
 * the libraries after `from "`, and `hook.shared(ctx, name)` what the library or file `name` shares
 * (Cas 0.25); `hook.options(ctx, chain, { type, groups, at })` (optional) a state's options written short
 * where the place holds that state (Cas 0.27: `mood: `, `state: `), `at` being where the chain starts.
 */
export const setCasSmart = (hook) => { smart = hook; };
const KIND_TYPE = { keyword: "keyword", field: "property", method: "method", event: "event", kept: "property", option: "enum", value: "property", variable: "variable", parameter: "variable", module: "class", assembly: "class", ability: "interface", data: "class", state: "enum" };
/** casinfo.js's suggestions as the editor's: methods fill in their values to tab through. */
export function smartOptions(list, boost = 0) {
  return list.map((s) => {
    const o = { label: s.label, detail: s.detail, type: KIND_TYPE[s.kind] || "property", boost, info: s.info || undefined };
    return s.insert && s.insert !== s.label ? snippetCompletion(s.insert, o) : o;
  });
}

/**
 * After `goblin.` what a Goblin has, after `scores.` the array tools, after Maths. (and the other
 * tool boxes) what's in it; anywhere else, Cas's words and the program's own names. Without
 * Cas 0.14 to ask, Maths., Random., Save., Ease. and Json. still offer what's in them.
 */
export async function casComplete(ctx) {
  // Libraries (Cas 0.25): after `from "` in an import (or `from '`, Cas 0.29), the libraries in the game's libraries/ folder.
  const libs = smart?.libraries ? ctx.matchBefore(/\bimport\b[^"']*\bfrom\s+["'][\w\-./]*$/) : null;
  if (libs) {
    const r = await smart.libraries(ctx).catch(() => null);
    if (ctx.aborted) return null;
    const typed = /[\w\-./]*$/.exec(libs.text)[0];
    return r?.length ? { from: ctx.pos - typed.length, options: smartOptions(r, 20), validFor: /^[\w\-./]*$/ } : null;
  }
  // …and after `import ` (with `from "cas-kit"` further on the line), what that library or file shares.
  const imp = smart?.shared ? ctx.matchBefore(/^\s*import\s+(?:\w+\s*,\s*)*\w*$/) : null;
  if (imp) {
    const line = ctx.state.doc.lineAt(ctx.pos);
    const from = /^\w*(?:\s*,\s*\w+)*\s+from\s+(?:"([^"]+)"|'([^']+)')/.exec(line.text.slice(ctx.pos - line.from));
    if (from) {
      const r = await smart.shared(ctx, from[1] ?? from[2]).catch(() => null);
      if (ctx.aborted) return null;
      const typed = /\w*$/.exec(imp.text)[0];
      const listed = new Set(line.text.replace(/\bfrom\b.*$/, "").replace(/^\s*import\s+/, "").split(/\s*,\s*/).map((x) => x.trim()));
      listed.delete(typed);
      const left = (r ?? []).filter((s) => !listed.has(s.label));
      if (left.length) {
        const all = left.length > 1 && /^\s*import\s+\w*$/.test(imp.text) ? [{ label: "all", detail: "everything it shares", kind: "keyword", insert: "all" }] : [];
        return { from: ctx.pos - typed.length, options: smartOptions([...left, ...all], 20), validFor: /^\w*$/ };
      }
    }
  }
  const dot =ctx.matchBefore(/\b[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*\.\w*$/);
  if (dot && smart) {
    const r = await smart.dot(ctx, dot).catch(() => null);
    if (ctx.aborted) return null;
    if (r?.length) return { from: dot.to - /\w*$/.exec(dot.text)[0].length, options: smartOptions(r), validFor: /^\w*$/ };
  }
  const lib = ctx.matchBefore(/\b(Maths|Random|Save|Ease|Json)\.\w*$/);
  if (lib) {
    const dot = lib.text.indexOf(".");
    return { from: lib.from + dot + 1, options: LIB_OPTIONS[lib.text.slice(0, dot)], validFor: /^\w*$/ };
  }
  // Straight after `other.get(`, when get's first value is a blueprint (Cas 0.20): the modules that fit.
  const call = smart?.blueprints && !dot ? ctx.matchBefore(/\b[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*\(\s*\w*$/) : null;
  let upFront = call ? await smart.blueprints(ctx, call).catch(() => null) : null;
  if (ctx.aborted) return null;
  // After `new ` (not `x.new`): the modules that can be made, and from Cas 0.23 the blueprints in
  // reach (`new b`, `new pool[…]`).
  const made = !upFront?.length && !dot && smart?.made ? ctx.matchBefore(/(?:^|[^\w.])new\s+\w*$/) : null;
  if (made) upFront = await smart.made(ctx).catch(() => null);
  if (ctx.aborted) return null;
  // Cas 0.22: a module as an array's key (`loot[`, `loot.get(`, `loot.has(key: `), and the module a
  // save is put back into (`Save.read("game", `), or JSON text is read into (Cas 0.36: `Json.read(text, `).
  // Their values in reach come first.
  if (!upFront?.length && !dot && smart?.keys) {
    const key = ctx.matchBefore(/\b[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*(?:\[|\.get\(|\.(?:has|remove)\(\s*key:)\s*\w*$/);
    if (key) upFront = await smart.keys(ctx, key).catch(() => null);
    if (ctx.aborted) return null;
  }
  // Cas 0.27: a state's options written short where the place holds that state: after `mood: `,
  // `mood == `, `mood != `, `mood in `, `Mood mood: ` and, in a module with a state of its own, `state: `.
  if (!upFront?.length && !dot && smart?.options) {
    const opt = ctx.matchBefore(/(?:^|[^\w.:+\-*/])(?:([A-Z]\w*)\s+)?([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)\s*(:|==|!=|\sin(?=\s))\s*\w*$/);
    if (opt && !/^\s*(?:loop|return)\b/.test(opt.text)) {
      const m = /(?:([A-Z]\w*)\s+)?([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)\s*(:|==|!=|\sin(?=\s))\s*\w*$/.exec(opt.text);
      const type = m[3] === ":" && m[1] && !["Array", "Blueprint", "Grid"].includes(m[1]) ? m[1] : null;
      upFront = await smart.options(ctx, m[2].split("."), { type, groups: m[3].trim() === "in", at: opt.to - m[0].length + (m[1] ? m[0].indexOf(m[2], m[1].length) : m[0].indexOf(m[2])) }).catch(() => null);
      if (ctx.aborted) return null;
    }
  }
  const into = !upFront?.length && !dot && smart?.saveInto ? ctx.matchBefore(/\b(?:Save\.read\(\s*(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|Json\.read\(\s*(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[A-Za-z_][\w.]*))\s*,\s*\w*$/) : null;
  if (into) upFront = await smart.saveInto(ctx, into.text.startsWith("Json") ? "json" : "save").catch(() => null);
  if (ctx.aborted) return null;
  const words = casWords(ctx);
  const names = smart && words && !dot ? await smart.names(ctx).catch(() => null) : null;
  if (ctx.aborted) return null;
  if (upFront?.length) {
    const typed = /\w*$/.exec(ctx.matchBefore(/\w*$/)?.text ?? "")[0];
    const have = new Set(upFront.map((k) => k.label));
    const rest = words ? words.options.filter((o) => !have.has(o.label)) : [];
    return { from: ctx.pos - typed.length, options: [...smartOptions(upFront, 20), ...rest, ...smartOptions((names ?? []).filter((n) => !have.has(n.label)), 5)], validFor: /^\w*$/ };
  }
  if (!names?.length) return words;
  const have = new Set(words.options.map((o) => o.label));
  return { ...words, options: [...words.options, ...smartOptions(names.filter((n) => !have.has(n.label)), 5)] };
}

// ----- running and checking (step L2) -----
// Ledger runs Cas through its `cas` command: `cas run`, `cas check --json` and `cas test`.
// What's below reads their output and finds things; main.js and tests.js do the running.

/** Where Ledger keeps a cas.exe it installed, inside its own data folder (Settings › Cas installs it there). */
export const CAS_OWN = (windows) => "cas/" + (windows ? "cas.exe" : "cas");

/**
 * The language was called Veer until 0.35, and Ledger kept its settings under Veer's names. This
 * reads those old settings once into Cas's, for each Cas setting the file doesn't have yet, so the
 * project lead's choices carry over. A path set by hand to veer.exe (or veer) is left behind: that's
 * the old program, and Install Cas gets the new one. Shortcuts set for the two Veer commands move to
 * their Cas commands. Gives only the settings to change; the old ones stay in the file untouched.
 */
export const OLD_SETTINGS = { veer: "cas", veerFormatOnSave: "casFormatOnSave", veerReloadOnSave: "casReloadOnSave", veerTyping: "casTyping", veerColours: "casColours" };
const OLD_COMMANDS = { "veer.reload": "cas.reload", "docs.veer": "docs.cas" };
export function carryOverOldSettings(saved) {
  const out = {};
  if (!saved || typeof saved !== "object") return out;
  for (const [old, now] of Object.entries(OLD_SETTINGS)) {
    if (!(old in saved) || now in saved) continue;
    let v = saved[old];
    if (old === "veer") {
      if (typeof v !== "string") continue;
      const name = v.trim().replace(/^"|"$/g, "").split(/[\\/]/).pop().toLowerCase();
      if (name === "veer" || name === "veer.exe") continue;
    }
    if (old === "veerColours") v = v === "veer" ? "cas" : v;
    out[now] = v;
  }
  const keys = saved.keys && typeof saved.keys === "object" ? saved.keys : null;
  if (keys && Object.keys(OLD_COMMANDS).some((k) => k in keys && !(OLD_COMMANDS[k] in keys))) {
    out.keys = { ...keys };
    for (const [old, now] of Object.entries(OLD_COMMANDS)) if (old in keys && !(now in keys)) out.keys[now] = keys[old];
  }
  return out;
}

/** The cas program to run: the one set in Settings › Cas, else the one Ledger installed, else cas on PATH. */
export function pickCas(setting, own) {
  return String(setting ?? "").trim() || own || "cas";
}

/** What to say when cas can't be found, and how to get it. */
export const CAS_MISSING = "Ledger can't find Cas (cas.exe). Press Install Cas in Settings › Cas and Ledger downloads it for you, or download it yourself from github.com/Rhyslos/Cas/releases and put the full path to cas.exe there.";

/**
 * The folders that could be a Cas file's project folder, nearest first: its own folder and every
 * one above it. Cas's project folder is the nearest of these with a main.cas in it.
 */
export function casFolders(path) {
  const up = (x) => {
    const i = x.lastIndexOf("/");
    if (i < 0) return "";
    if (i === 0) return "/";
    return /^[A-Za-z]:$/.test(x.slice(0, i)) ? x.slice(0, i) + "/" : x.slice(0, i);
  };
  const out = [];
  for (let d = up(String(path).replace(/\\/g, "/").replace(/\/+$/, "")), i = 0; d && i < 32; i++) {
    out.push(d);
    const next = up(d.replace(/\/$/, "") || "/");
    if (!next || next === d) break;
    d = next;
  }
  return out;
}

/**
 * A Cas file's project folder: the nearest folder up holding a main.cas, the same rule `cas`
 * itself follows, or the file's own folder when there's none. `hasMain(folder)` says whether a
 * folder holds a main.cas. A game another program runs (cashost.js) is the folder that program
 * left its library in (`hasHost(folder)`), whatever main.cas is inside.
 */
export function casRoot(path, hasMain, hasHost = () => false) {
  const dirs = casFolders(path);
  const hosted = dirs.find(hasHost);
  if (hosted != null) return hosted;
  const found = dirs.find(hasMain);
  if (found == null) return dirs[0] ?? ".";
  // A library (Cas 0.25) has its own main.cas, but a file of one inside a game's `libraries/`
  // folder is named from the game around it, as Cas itself does: game/libraries/cas-kit/… is
  // the game's when game/ holds a main.cas.
  const game = libraryGame(found);
  return game != null && dirs.includes(game) && hasMain(game) ? game : found;
}

/** The folder a library folder (`game/libraries/cas-kit`) sits in, `game`, or null when it isn't one. */
function libraryGame(dir) {
  const m = /^(.*)\/libraries\/[^/]+$/.exec(String(dir).replace(/\\/g, "/").replace(/\/$/, ""));
  if (!m) return null;
  return m[1] === "" ? "/" : /^[A-Za-z]:$/.test(m[1]) ? m[1] + "/" : m[1];
}

/**
 * What a folder is in a Cas game (Cas 0.25), for the explorer: "libraries" for the game's
 * `libraries/` folder, "library" for a library in it, or null. `hasMain(folder)` says whether a
 * folder holds a main.cas, so a `libraries` folder in some other kind of project is left alone.
 */
export function casLibraryFolder(path, hasMain) {
  const p = String(path).replace(/\\/g, "/").replace(/\/$/, "");
  const up = (x) => x.slice(0, Math.max(0, x.lastIndexOf("/")));
  const name = p.slice(p.lastIndexOf("/") + 1);
  if (name.toLowerCase() === "libraries" && hasMain(up(p))) return "libraries";
  const parent = up(p);
  if (parent.slice(parent.lastIndexOf("/") + 1).toLowerCase() === "libraries" && hasMain(up(parent))) return "library";
  return null;
}

/** A path from the project folder, the way cas is given it and names files back. */
export function casRel(root, path) {
  const r = String(root).replace(/\\/g, "/").replace(/\/$/, ""), p = String(path).replace(/\\/g, "/");
  return p.toLowerCase().startsWith(r.toLowerCase() + "/") ? p.slice(r.length + 1) : p;
}

/**
 * `cas check --json`: a list of { kind, file, line, column, message }, line and column counted from 1.
 * kind is "mistake" (the program won't run) or "hint" (something that might be wrong, but runs).
 * Cas 0.10 names the kind of each; older Cas versions had only mistakes, so an entry without one is a mistake.
 * Gives null when the output isn't that list (an old cas, or it couldn't run), so the caller
 * leaves the problems as they were instead of clearing them.
 */
export function parseCasCheck(text) {
  const s = String(text ?? "");
  const at = s.indexOf("[");
  if (at < 0) return null;
  let list;
  try { list = JSON.parse(s.slice(at, s.lastIndexOf("]") + 1)); } catch { return null; }
  if (!Array.isArray(list)) return null;
  return list
    .filter((m) => m && typeof m.file === "string" && typeof m.message === "string")
    .map((m) => ({ kind: m.kind === "hint" ? "hint" : "mistake", file: m.file.replace(/^\.[\\/]/, ""), line: Math.max(1, +m.line || 1), column: Math.max(1, +m.column || 1), message: m.message }));
}

/**
 * How Problems shows an entry: a mistake as an error (1), a warning shown while the game ran (Cas
 * 0.36) as a warning (2), and a hint in the lighter info style (3); only mistakes count as errors.
 */
export const casSeverity = (kind) => (kind === "hint" ? 3 : kind === "warning" ? 2 : 1);

/**
 * A warning as Cas shows it (Cas 0.36): `main.cas, line 12: Warning: Json.read gave nothing: …`.
 * Something went wrong that the code carried on from: it stops nothing, even with `strict;`, `try`
 * doesn't catch it, and it never fails a test.
 */
const WARNING = /^(.+?\.cas)(?:, line (\d+))?: Warning: (.*)$/;
/** The file, line (from 1, or null) and words of a warning line, or null when the line isn't one. */
export function casWarningIn(text) {
  const m = WARNING.exec(String(text ?? "").replace(/\r$/, ""));
  return m ? { file: m[1].replace(/^\.[\\/]/, ""), line: m[2] ? +m[2] : null, message: m[3] } : null;
}

/** What Check (Ctrl Alt C) says when it's done: the mistakes count, and hints are only mentioned. */
export function casCheckSummary(list, name) {
  const hints = list.filter((m) => m.kind === "hint").length, mistakes = list.length - hints;
  const n = (k, w) => `${k} ${w}${k === 1 ? "" : "s"}`;
  if (mistakes) return { panel: true, text: `${n(mistakes, "mistake")} in ${name}` + (hints ? `, and ${n(hints, "hint")}.` : ".") };
  if (hints) return { panel: true, text: `No mistakes in ${name}, but ${n(hints, "hint")} to look at in Problems.` };
  return { panel: false, text: `No mistakes in ${name}.` };
}

/**
 * The tests in a Cas file: each `test "what it shows" { … }` (or `test 'what it shows'`, Cas 0.29),
 * with its name and line (from 0). One inside a comment over several lines isn't a test.
 */
export function casTestsIn(text) {
  const out = [], code = casBlank(text).split("\n");
  String(text ?? "").split("\n").forEach((line, i) => {
    if (!/^\s*test\b/.test(code[i] ?? "")) return;
    const m = /^\s*test\s+(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')/.exec(line);
    if (m) out.push({ name: (m[1] ?? m[2]).replace(/\\(.)/g, "$1"), line: i });
  });
  return out;
}

/**
 * What `cas test` printed, as one entry per file:
 *   { file, tests: [{ name, line, passed, printed, warnings, message, at }], mistakes: [{ file, line, message }] }
 * line is from 1 as cas writes it; `at` is where a failed test went wrong ({ file, line } or null);
 * warnings (Cas 0.36) are the lines `cas test` shows under what the test printed, each as Cas wrote
 * it: they never fail a test, so they're never its `at` or `message`; mistakes are the file's
 * mistakes when it couldn't run at all ("Nothing was run.").
 */
export function parseCasTests(text) {
  const files = [];
  let file = null, test = null;
  const where = /^(.+?\.cas), line (\d+): (.*)$/;
  for (const raw of String(text ?? "").replace(/\r/g, "").split("\n")) {
    const head = /^(\S.*\.cas):$/.exec(raw);
    if (head) { file = { file: head[1].replace(/^\.[\\/]/, ""), tests: [], mistakes: [] }; files.push(file); test = null; continue; }
    if (!file) continue;
    const t = /^ {2}(passed|failed): (.*) \(line (\d+)\)$/.exec(raw);
    if (t) { test = { name: t[2], line: +t[3], passed: t[1] === "passed", printed: [], warnings: [], message: "", at: null }; file.tests.push(test); continue; }
    if (test && raw.startsWith("    ")) {
      const body = raw.slice(4);
      if (body.startsWith("| ") || body === "|") { test.printed.push(body.slice(2)); continue; }
      if (casWarningIn(body)) { test.warnings.push(body); continue; }
      const w = where.exec(body);
      if (w && !test.at) { test.at = { file: w[1].replace(/^\.[\\/]/, ""), line: +w[2] }; test.message = w[3]; continue; }
      // "t.cas: The test was still running…": a problem with no line.
      const f = /^(\S+\.cas): (.*)$/.exec(body);
      test.message += (test.message ? "\n" : "") + (f && !test.message ? f[2] : body);
      continue;
    }
    if (raw.startsWith("  ") && !raw.startsWith("    ")) {
      test = null;
      if (casWarningIn(raw.slice(2))) continue; // a warning is never a mistake
      const w = where.exec(raw.slice(2));
      if (w) file.mistakes.push({ file: w[1].replace(/^\.[\\/]/, ""), line: +w[2], message: w[3] });
    }
  }
  return files;
}

/** The whole failure of a test as the Tests panel shows it: what it printed, its warnings, then what went wrong. */
export function casFailure(t) {
  return [...t.printed.map((l) => "| " + l), ...(t.warnings || []), t.message].filter(Boolean).join("\n");
}

/** What a passed test shows in the Tests panel: what it printed, then its warnings (Cas 0.36). */
export const casPassedOutput = (t) => [...t.printed, ...(t.warnings || [])].join("\n");

// ----- installing and updating Cas (step L3) -----
// Settings › Cas downloads Cas's ready-made release from GitHub: the zip for this computer,
// checked against the release's SHA256SUMS, with cas.exe unpacked into Ledger's own data folder
// (CAS_OWN). What's below picks the release and reads its checksums; settings.js asks GitHub
// and the backend (install_cas) downloads, checks and swaps the file in.

/** Cas's releases, newest first. Versions below 1.0 are pre-releases, which GitHub's "latest" skips. */
export const CAS_RELEASES = "https://api.github.com/repos/Rhyslos/Cas/releases?per_page=30";
/** Where every Cas zip must come from: the backend refuses any other address. */
export const CAS_DOWNLOADS = "https://github.com/Rhyslos/Cas/releases/download/";
/**
 * Whether an address is one of Cas's release downloads. GitHub treats the owner and repository
 * names in an address without regard to capitals, and gives them back as the repository is named
 * (Rhyslos/Cas), so only that part is compared that way; the rest must match exactly.
 */
export const isCasDownload = (url) =>
  typeof url === "string" && url.length > CAS_DOWNLOADS.length &&
  url.slice(0, CAS_DOWNLOADS.length).toLowerCase() === CAS_DOWNLOADS.toLowerCase();

/** The version in what `cas --version` says ("Cas 0.9.0"), or "" when it doesn't say one. */
export function casVersion(text) {
  return /\b(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/.exec(String(text ?? ""))?.[1] ?? "";
}

/**
 * Compares two versions like 0.9.0 and 1.0.0-beta.1: below 0 when a is older, above 0 when newer,
 * 0 when the same. A test label makes a version older than the same one without it
 * (1.0.0-beta.1 comes before 1.0.0), as Cas's releases treat it.
 */
export function compareVersions(a, b) {
  const split = (v) => {
    const [main, ...label] = String(v ?? "").trim().replace(/^v/i, "").split("-");
    return { nums: main.split(".").map((n) => parseInt(n, 10) || 0), label: label.join("-") };
  };
  const x = split(a), y = split(b);
  for (let i = 0; i < Math.max(x.nums.length, y.nums.length, 3); i++) {
    const d = (x.nums[i] || 0) - (y.nums[i] || 0);
    if (d) return Math.sign(d);
  }
  if (x.label === y.label) return 0;
  if (!x.label) return 1;
  if (!y.label) return -1;
  // Both have labels (beta.1, beta.2, rc.1): part by part, numbers as numbers.
  const p = x.label.split("."), q = y.label.split(".");
  for (let i = 0; i < Math.max(p.length, q.length); i++) {
    if (p[i] === undefined) return -1;
    if (q[i] === undefined) return 1;
    const m = /^\d+$/.test(p[i]), n = /^\d+$/.test(q[i]);
    const d = m && n ? +p[i] - +q[i] : m ? -1 : n ? 1 : p[i] < q[i] ? -1 : p[i] > q[i] ? 1 : 0;
    if (d) return Math.sign(d);
  }
  return 0;
}

/**
 * Settings › Cas › Colours: the colour sets .cas files can use, as [value, label]. Cas's own is the
 * default; Lust's is Lust's colours role for role; Mix is the project lead's mix of the two. The
 * colours themselves are --cas-* in style.css, switched by data-cas-colours on the root.
 */
export const CAS_COLOUR_SETS = [["cas", "Cas"], ["lust", "Lust"], ["mix", "Mix (Cas and Lust)"]];
/** The colour set a setting names, or Cas's own when it names none of them. */
export const casColourSet = (v) => (CAS_COLOUR_SETS.some(([k]) => k === v) ? v : "cas");

// Each of Cas's colourings as the style the preview below gives it (casStyle's, as plain CSS).
const PREVIEW_STYLE = {
  casStruct: "color: var(--cas-struct); font-weight: 500", casFlow: "color: var(--cas-flow)", casName: "color: var(--ink); font-weight: 500",
  casState: "color: var(--cas-state); font-weight: 500", casClass: "color: var(--cas-class)", casType: "color: var(--cas-type)",
  casValue: "color: var(--cas-value)", casPattern: "color: var(--cas-value); font-weight: 600",
  casComment: "color: var(--cas-comment); font-style: italic", casPunct: "color: var(--cas-punct)",
};
const htmlEsc = (t) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** Cas code as HTML coloured the way the editor colours it (one line of HTML per line), from the --cas-* colours. */
export function casPreviewHtml(code) {
  const st = casMode.startState();
  return code.split("\n").map((line) => {
    const s = new StringStream(line, 4, 4);
    let out = "";
    while (!s.eol()) {
      const style = casMode.token(s, st);
      if (s.pos === s.start) s.next(); // never stand still on a line
      const t = htmlEsc(s.current()), css = PREVIEW_STYLE[style];
      out += css ? `<span style="${css}">${t}</span>` : t;
      s.start = s.pos;
    }
    return out;
  }).join("\n");
}
/** The few lines Settings › Cas › Colours shows in the colours picked. */
export const CAS_PREVIEW_CODE = 'state Mood = [Calm, Angry];\nmodule Hero {\n    int hp: 10;\n    method hurt() { is hp < 3? then { print("Ouch!"); } }  -- low\n}';

/** The zip a Cas release holds for this computer: cas-0.9.0-windows-x64.zip (or linux-x64). */
export const casZipName = (version, windows) => `cas-${version}-${windows ? "windows" : "linux"}-x64.zip`;

/**
 * The newest Cas release in GitHub's list of releases (pre-releases count; drafts don't) that has
 * this computer's zip and SHA256SUMS: { version, tag, zip, zipUrl, sumsUrl }, or null when there's
 * none yet.
 */
export function newestCasRelease(list, windows) {
  let best = null;
  for (const r of Array.isArray(list) ? list : []) {
    if (!r || r.draft) continue;
    const m = /^v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/.exec(String(r.tag_name ?? ""));
    if (!m) continue;
    const version = m[1], zip = casZipName(version, windows);
    const assets = Array.isArray(r.assets) ? r.assets : [];
    const z = assets.find((a) => a?.name === zip), s = assets.find((a) => a?.name === "SHA256SUMS");
    if (!z?.browser_download_url || !s?.browser_download_url) continue;
    if (best && compareVersions(version, best.version) <= 0) continue;
    best = { version, tag: r.tag_name, zip, zipUrl: z.browser_download_url, sumsUrl: s.browser_download_url };
  }
  return best;
}

/**
 * SHA256SUMS as written by sha256sum: one "checksum  file name" per line (a * before the name
 * means it was read as binary). Gives a Map from file name to checksum, in small letters.
 */
export function parseSums(text) {
  const out = new Map();
  for (const line of String(text ?? "").replace(/\r/g, "").split("\n")) {
    const m = /^([0-9a-fA-F]{64}) [ *](.+)$/.exec(line.trim());
    if (m) out.set(m[2].trim().replace(/^\.\//, ""), m[1].toLowerCase());
  }
  return out;
}

// What to say when getting Cas goes wrong, each with what to do next.
export const CAS_GET = {
  offline: "Ledger couldn't reach GitHub to look for Cas. Check you're online (and, at work or school, that Windows' proxy setting is right), then try again.",
  none: "Cas hasn't been released yet, so there's nothing to download. Once its first release is out on github.com/Rhyslos/Cas/releases, Install Cas here will get it.",
  elsewhere: "The newest Cas release points somewhere other than github.com/Rhyslos/Cas/releases, so Ledger won't download it. Tell the Cas project, or download Cas yourself and put the full path to cas.exe in Settings › Cas.",
  noSums: "The newest Cas release has no checksum for its zip, so Ledger won't install it unchecked. Try again later, or tell the Cas project.",
  busy: "Cas is running (a program or the tests). Stop it first, then install the new Cas.",
};

/**
 * Finds the newest Cas release and its checksum, asking GitHub with `get(url)` (which gives the
 * page's text or throws). Gives { version, zip, zipUrl, sha256 }, or throws an Error whose message
 * says in plain words what went wrong and what to do.
 */
export async function findCasRelease(get, windows) {
  let list;
  try { list = JSON.parse(await get(CAS_RELEASES)); } catch { throw new Error(CAS_GET.offline); }
  const r = newestCasRelease(list, windows);
  if (!r) throw new Error(CAS_GET.none);
  if (!isCasDownload(r.zipUrl) || !isCasDownload(r.sumsUrl)) throw new Error(CAS_GET.elsewhere);
  let sums;
  try { sums = parseSums(await get(r.sumsUrl)); } catch { throw new Error(CAS_GET.offline); }
  const sha256 = sums.get(r.zip);
  if (!sha256) throw new Error(CAS_GET.noSums);
  return { version: r.version, zip: r.zip, zipUrl: r.zipUrl, sha256 };
}

/**
 * What Settings › Cas offers: "install" when no Cas is found, "update" when a newer release than
 * the installed version is out (or the installed one doesn't say its version), and "" when it's up
 * to date or nothing newer is known.
 */
export function casOffer(found, installed, newest) {
  if (!found) return "install";
  if (!newest) return "";
  return !installed || compareVersions(newest, installed) > 0 ? "update" : "";
}
