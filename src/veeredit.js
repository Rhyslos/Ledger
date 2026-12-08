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
// holes stay as they are) or after a comment's `--`, and where auto-close wouldn't add a `}`
// (straight before a word), only the space is added.
import { EditorSelection, Prec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { insertBracket, completionStatus } from "@codemirror/autocomplete";
import { indentUnit } from "@codemirror/language";

/** Whether `before` (a line up to the cursor) ends inside text or a comment, where braces are left alone. */
export function inTextOrComment(before) {
  let text = false;
  for (let i = 0; i < before.length; i++) {
    const ch = before[i];
    if (text) {
      if (ch === "\\") i++;
      else if (ch === '"') text = false;
      // A { value } inside text is code again until its }; kept simple: one level.
      else if (ch === "{") { const close = before.indexOf("}", i); if (close < 0) return false; i = close; }
    } else if (ch === '"') text = true;
    else if (ch === "-" && before[i + 1] === "-") return true;
  }
  return text;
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
  if (inTextOrComment(before)) return null;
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
  if (!open || !close || inTextOrComment(before.slice(0, open.index))) return null;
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
  const line = state.doc.lineAt(r.head);
  if (inTextOrComment(line.text.slice(0, r.head - 2 - line.from))) return null;
  return state.update({ changes: { from: r.head - 2, to: r.head + 1 }, selection: EditorSelection.cursor(r.head - 2), scrollIntoView: true, userEvent: "delete.backward" });
}

/** The editor extension for .vr files. */
export const veerBraces = () => [
  // Before auto-close's own handler, which would otherwise type the brace first.
  Prec.high(EditorView.inputHandler.of((view, from, to, text) => {
    if (text !== "{" || from !== to || view.composing || view.state.readOnly) return false;
    const tr = braceTyped(view.state);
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
