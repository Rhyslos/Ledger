// Braces while typing in Veer files (.vr), the project lead's layout (2026-12-06), kept the same as
// `veer format` lays code out from Veer 0.21.1:
//
// - Typing `{` straight after a character puts a space before it: `then{` becomes `then {`, and
//   `method heal(){` becomes `method heal() {`.
// - Its `}` comes with it, a space between, and the cursor just inside: `then { |}`. Left
//   empty, that's `{ }`, the way `veer format` writes an empty block (it turns `{}` into `{ }`);
//   typing `}` there steps over the `}` as auto-close does, giving `{ }`.
// - Enter between a `{` and its `}` (with only spaces between) opens a clean block: the cursor on
//   a new line inside, indented one step, and the `}` on its own line below, at the line's own
//   indentation:
//       something {
//           |
//       }
//   which is how `veer format` lays out every block with something in it.
//
// - Backspace inside an empty `{ |}` takes the whole `{ }` out, as it does `{|}`.
//
// Each is one change, so Ctrl Z undoes it in one step. Nothing happens inside text ("hp: {hp}"
// holes stay as they are), after a comment's `--` or inside a comment over several lines
// (`--[[ … ]]`, Veer 0.29), and where auto-close wouldn't add a `}` (straight before a word),
// only the space is added.
//
// Quotes (Veer 0.29 takes text in '…' as well as "…"): typing either quote pairs it as auto-close
// does, except inside a comment, where it's typed alone (`-- the hero's sword`), and inside text
// in the other quote, where it's only a letter ("it's", 'She said "hi"').
import { EditorSelection, Prec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { insertBracket, completionStatus } from "@codemirror/autocomplete";
import { indentUnit } from "@codemirror/language";

/**
 * Where the end of `before` (the code up to the cursor: its line, or every line before it too) is:
 * "comment" (after `--`, or inside `--[[ … ]]`), the quote of the text it's in (" or '), or ""
 * in code (a { value } inside text is code).
 */
export function whereAtEnd(before) {
  const s = String(before ?? "");
  let comment = null, stack = [];
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (comment === "line") { if (c === "\n") comment = null; continue; }
    if (comment === "block") { if (c === "]" && s[i + 1] === "]") { comment = null; i++; } continue; }
    if (c === "\n") { stack = []; continue; }
    const top = stack[stack.length - 1];
    if (top?.q) {
      if (c === "\\") i++;
      else if (c === top.q) stack.pop();
      else if (c === "{") stack.push({ brace: 0 });
      continue;
    }
    if (c === "-" && s[i + 1] === "-") { comment = s.startsWith("--[[", i) ? "block" : "line"; i += comment === "block" ? 3 : 1; continue; }
    if (c === '"' || c === "'") stack.push({ q: c });
    else if (top && c === "{") top.brace++;
    else if (top && c === "}") { if (top.brace) top.brace--; else stack.pop(); }
  }
  if (comment) return "comment";
  return stack[stack.length - 1]?.q ?? "";
}

/** Whether `before` (a line up to the cursor, or more) ends inside text or a comment, where braces are left alone. */
export const inTextOrComment = (before) => whereAtEnd(before) !== "";

/**
 * The code before `pos` that decides where it is: its line, or, when a comment over several lines
 * (`--[[`) is written somewhere above, everything from the top.
 */
export function codeBefore(state, pos) {
  const line = state.doc.lineAt(pos), above = state.doc.sliceString(0, line.from);
  return (above.includes("--[[") ? above : "") + state.doc.sliceString(line.from, pos);
}

/** Whether typing `{` after `before` (the line up to the cursor) should put a space first. */
export function spaceBeforeBrace(before) {
  const last = before.slice(-1);
  if (!last || /\s/.test(last) || "([{.".includes(last)) return false;
  return !inTextOrComment(before);
}

/**
 * The transaction for typing `{` at the cursor: a space first when it follows a character, then
 * `{ }` with the cursor before the space, as Ledger's auto-close would type `{}` (so typing `}`
 * steps over it), all one change. Null when there's nothing special to do (several cursors, a
 * selection, inside text or a comment), so the brace is typed as usual.
 */
export function braceTyped(state) {
  if (state.selection.ranges.length !== 1) return null;
  const r = state.selection.main;
  if (!r.empty) return null;
  const line = state.doc.lineAt(r.head);
  const before = line.text.slice(0, r.head - line.from);
  if (inTextOrComment(codeBefore(state, r.head))) return null;
  const space = spaceBeforeBrace(before) ? " " : "";
  const spaced = space ? state.update({ changes: { from: r.head, insert: space }, selection: EditorSelection.cursor(r.head + 1) }).state : state;
  const closed = insertBracket(spaced, "{");
  const opened = r.head + space.length + 1;
  if (!closed) {
    if (!space) return null;
    return state.update({ changes: { from: r.head, insert: " {" }, selection: EditorSelection.cursor(opened), scrollIntoView: true, userEvent: "input.type" });
  }
  // Auto-close marks where its } went, so typing } steps over it; that's one further on now.
  const effects = closed.effects.map((e) => (typeof e.value === "number" ? e.type.of(e.value + 1) : e));
  return state.update({ changes: { from: r.head, insert: space + "{ }" }, selection: EditorSelection.cursor(opened + 1), effects, scrollIntoView: true, userEvent: "input.type" });
}

/**
 * The transaction for Enter between `{` and `}` (only spaces between them): the spaces go, the
 * cursor sits on a new line inside, one step in, and `}` (with whatever followed it) on the line
 * below at the line's own indentation. Null anywhere else, so Enter does what it always does.
 */
export function braceEnter(state) {
  if (state.selection.ranges.length !== 1) return null;
  const r = state.selection.main;
  if (!r.empty) return null;
  const line = state.doc.lineAt(r.head);
  const before = line.text.slice(0, r.head - line.from), after = line.text.slice(r.head - line.from);
  const open = /\{[ \t]*$/.exec(before), close = /^[ \t]*\}/.exec(after);
  if (!open || !close || inTextOrComment(codeBefore(state, line.from + open.index))) return null;
  const indent = /^[ \t]*/.exec(line.text)[0], inner = indent + state.facet(indentUnit);
  const from = line.from + open.index + 1, to = r.head + close[0].length - 1;
  return state.update({
    changes: { from, to, insert: "\n" + inner + "\n" + indent },
    selection: EditorSelection.cursor(from + 1 + inner.length),
    scrollIntoView: true, userEvent: "input",
  });
}

/**
 * The transaction for Backspace inside an empty `{ |}`: the whole `{ }` goes, as Backspace inside
 * `{|}` takes both braces out. Null anywhere else.
 */
export function braceBackspace(state) {
  if (state.selection.ranges.length !== 1) return null;
  const r = state.selection.main;
  if (!r.empty || state.doc.sliceString(r.head - 2, r.head + 1) !== "{ }") return null;
  if (inTextOrComment(codeBefore(state, r.head - 2))) return null;
  return state.update({ changes: { from: r.head - 2, to: r.head + 1 }, selection: EditorSelection.cursor(r.head - 2), scrollIntoView: true, userEvent: "delete.backward" });
}

/**
 * The transaction for typing a quote (`"` or `'`) where it should go in alone, not paired: inside a
 * comment, or inside text in the other quote. Null anywhere else, so auto-close pairs it (or
 * steps over the one it added) as usual.
 */
export function quoteTyped(state, quote) {
  if (state.selection.ranges.length !== 1) return null;
  const r = state.selection.main;
  if (!r.empty) return null;
  const at = whereAtEnd(codeBefore(state, r.head));
  if (at !== "comment" && (at === "" || at === quote)) return null;
  return state.update({ changes: { from: r.head, insert: quote }, selection: EditorSelection.cursor(r.head + 1), scrollIntoView: true, userEvent: "input.type" });
}

/** The editor extension for .vr files. */
export const veerBraces = () => [
  // Before auto-close's own handler, which would otherwise type the brace first.
  Prec.high(EditorView.inputHandler.of((view, from, to, text) => {
    if (!["{", '"', "'"].includes(text) || from !== to || view.composing || view.state.readOnly) return false;
    const tr = text === "{" ? braceTyped(view.state) : quoteTyped(view.state, text);
    if (!tr) return false;
    view.dispatch(tr);
    return true;
  })),
  Prec.high(keymap.of([{ key: "Enter", run: (view) => {
    if (view.state.readOnly || completionStatus(view.state) === "active") return false;
    const tr = braceEnter(view.state);
    if (!tr) return false;
    view.dispatch(tr);
    return true;
  } }, { key: "Backspace", run: (view) => {
    if (view.state.readOnly) return false;
    const tr = braceBackspace(view.state);
    if (!tr) return false;
    view.dispatch(tr);
    return true;
  } }])),
];
