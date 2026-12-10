// Settings › Veer › Colours: the three sets of colours .vr files can use (Veer's own, Lust's and the
// mix), each in the light and dark themes, the setting's default, and the preview under it.
// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { VEER_COLOUR_SETS, veerColourSet, veerPreviewHtml, VEER_PREVIEW_CODE } from "../src/veer.js";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const CSS = read("../src/style.css");

// ---------- a small reader for style.css's :root rules ----------
// The rules at the top level and inside @media (prefers-color-scheme: dark), in order, as
// { dark, selector, decls }. Only what's needed to work out the --veer-* and --lust-* colours.
function rootRules(css) {
  css = css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/@import[^;]*;/g, "");
  const out = [];
  const rules = (text, dark) => {
    let k = 0;
    while (k < text.length) {
      const open = text.indexOf("{", k);
      if (open < 0) break;
      const head = text.slice(k, open).trim();
      let depth = 0, end = open;
      for (; end < text.length; end++) { if (text[end] === "{") depth++; else if (text[end] === "}" && --depth === 0) break; }
      const body = text.slice(open + 1, end);
      if (head.startsWith("@media")) { if (/prefers-color-scheme:\s*dark/.test(head)) rules(body, true); }
      else if (!head.startsWith("@")) {
        const decls = {};
        for (const m of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) decls[m[1]] = m[2].trim();
        out.push({ dark, selector: head, decls });
      }
      k = end + 1;
    }
  };
  rules(css, false);
  return out;
}
// Whether a selector of only :root, [attr="v"] and :not([attr="v"]) matches the root's attributes;
// its specificity, or -1 when it doesn't match (or is any other kind of selector).
function matches(selector, attrs) {
  let best = -1;
  for (const one of selector.split(",").map((s) => s.trim())) {
    let rest = one, spec = 0, ok = true;
    if (!rest.startsWith(":root")) continue;
    rest = rest.slice(5); spec++;
    while (rest && ok) {
      let m;
      if ((m = /^\[([\w-]+)="([^"]*)"\]/.exec(rest))) { ok = attrs[m[1]] === m[2]; spec++; }
      else if ((m = /^:not\(\[([\w-]+)="([^"]*)"\]\)/.exec(rest))) { ok = attrs[m[1]] !== m[2]; spec++; }
      else { ok = false; break; }
      rest = rest.slice(m[0].length);
    }
    if (ok && !rest) best = Math.max(best, spec);
  }
  return best;
}
const RULES = rootRules(CSS);
/** The root's custom properties for a theme ("light", "dark" picked in Settings, or "system-dark") and Veer colour set. */
function rootVars(theme, set) {
  const attrs = { "data-veer-colours": set };
  if (theme === "light" || theme === "dark") attrs["data-theme"] = theme;
  const systemDark = theme === "system-dark";
  const hits = RULES.map((r, order) => ({ r, order, spec: r.dark && !systemDark ? -1 : matches(r.selector, attrs) }))
    .filter((h) => h.spec >= 0)
    .sort((a, b) => a.spec - b.spec || a.order - b.order);
  const vars = {};
  for (const { r } of hits) Object.assign(vars, r.decls);
  const resolve = (v, n = 0) => v.replace(/var\((--[\w-]+)\)/g, (_, name) => (n > 10 ? "" : resolve(vars[name] ?? "", n + 1)));
  return Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, resolve(v)]));
}
const ROLES = ["struct", "flow", "value", "comment", "type", "state", "class", "punct"];
const veerColours = (theme, set) => { const v = rootVars(theme, set); return Object.fromEntries(ROLES.map((r) => [r, v[`--veer-${r}`]])); };

const VEER = {
  light: { struct: "#17864f", flow: "#3f9473", value: "#1f6f9a", comment: "#6d8796", type: "#2f7fa8", state: "#2563b8", class: "#1a7f86", punct: "#9d9d99" },
  dark: { struct: "#4fd18a", flow: "#8fd9b6", value: "#74c3ea", comment: "#7f9aa8", type: "#7fb8dc", state: "#7aa9ff", class: "#5cc8cc", punct: "#7c7f83" },
};
const MIX = {
  light: { struct: "#2f7a3e", flow: "#3f9473", value: "#8a6a2b", comment: "#3f7f3f", type: "#d9433b", state: "#d9433b", class: "#1a7f86", punct: "#9d9d99" },
  dark: { struct: "#7fc98a", flow: "#8fd9b6", value: "#d7ba7d", comment: "#6a9955", type: "#ff5f56", state: "#ff5f56", class: "#5cc8cc", punct: "#7c7f83" },
};
// Lust's colours as Ledger has them for .lst files, and the Lust role each Veer role takes.
const LUST = {
  light: { red: "#d9433b", flow: "#b8635c", value: "#8a6a2b", comment: "#3f7f3f", type: "#6f8a69", punct: "#9d9d99", state: "#1f8a78", class: "#3566a8" },
  dark: { red: "#ff5f56", flow: "#f0a39e", value: "#d7ba7d", comment: "#6a9955", type: "#a1b59c", punct: "#7c7f83", state: "#4fc4ab", class: "#7fa9dc" },
};
const LUST_ROLE = { struct: "red", flow: "flow", value: "value", comment: "comment", type: "type", state: "state", class: "class", punct: "punct" };
const lustSet = (t) => Object.fromEntries(ROLES.map((r) => [r, LUST[t][LUST_ROLE[r]]]));
const THEMES = [["light", "light"], ["dark", "dark"], ["system-dark", "dark"]];

test("the three sets, Veer first, and anything else is Veer's own", () => {
  assert.deepEqual(VEER_COLOUR_SETS.map(([k]) => k), ["veer", "lust", "mix"]);
  for (const [k] of VEER_COLOUR_SETS) assert.equal(veerColourSet(k), k);
  for (const v of [undefined, null, "", "Veer", "LUST", "quiet", 3, {}, "mix "]) assert.equal(veerColourSet(v), "veer", String(v));
});

test("Veer's own colours are the default, in light and dark", () => {
  for (const [theme, t] of THEMES) {
    assert.deepEqual(veerColours(theme, undefined), VEER[t], `${theme}, no set named`);
    assert.deepEqual(veerColours(theme, "veer"), VEER[t], `${theme}, Veer`);
  }
});

test("the Lust set is Lust's colours, role for role, in light and dark", () => {
  for (const [theme, t] of THEMES) {
    assert.deepEqual(veerColours(theme, "lust"), lustSet(t), theme);
    // The same colours .lst files get.
    const v = rootVars(theme, "lust");
    for (const r of ROLES) assert.equal(v[`--veer-${r}`], v[`--lust-${LUST_ROLE[r]}`], `${theme} ${r}`);
  }
});

test("the mix is the project lead's mix from pull request 128, in light and dark", () => {
  for (const [theme, t] of THEMES) assert.deepEqual(veerColours(theme, "mix"), MIX[t], theme);
});

test("a light theme picked in Settings stays light while Windows is dark", () => {
  // Windows dark, Ledger set to Light: the system-dark rules don't apply to [data-theme="light"].
  const attrs = { "data-theme": "light", "data-veer-colours": "mix" };
  const darkHits = RULES.filter((r) => r.dark && matches(r.selector, attrs) >= 0 && Object.keys(r.decls).some((k) => k.startsWith("--veer-")));
  assert.deepEqual(darkHits, [], "no dark rule sets Veer's colours under a light theme");
});

test("the setting: Veer at first, in Settings › Veer, kept when loaded, and applied to the root at once", () => {
  const src = read("../src/settings.js");
  const defaults = Function(`return (${src.slice(src.indexOf("export const DEFAULTS = ") + 24, src.indexOf("};", src.indexOf("export const DEFAULTS")) + 1)});`)();
  assert.equal(defaults.veerColours, "veer");
  // Loading is DEFAULTS with settings.json over it: an older file without the setting gets Veer's,
  // a saved choice comes back, and a broken value falls back to Veer's when applied.
  const load = (file) => Object.assign(structuredClone(defaults), JSON.parse(file));
  assert.equal(veerColourSet(load("{}").veerColours), "veer");
  assert.equal(veerColourSet(load(JSON.stringify({ ...defaults, veerColours: "lust" })).veerColours), "lust");
  assert.equal(veerColourSet(load('{"veerColours":"mix"}').veerColours), "mix");
  assert.equal(veerColourSet(load('{"veerColours":"rainbow"}').veerColours), "veer");
  // The choice is in the Veer section, as a select bound to veerColours, with the preview.
  const veerSection = src.slice(src.indexOf('<h2 id="sVeer">'), src.indexOf("</section>", src.indexOf('<h2 id="sVeer">')));
  assert.match(veerSection, /row\("Colours", select\("sVeerColours", "veerColours", VEER_COLOUR_SETS\) \+ VEER_PREVIEW/);
  // main.js puts it on the root with the theme, and again whenever it changes.
  const main = read("../src/main.js");
  assert.match(main, /dataset\.veerColours = veerColourSet\(settings\.veerColours\);/);
  assert.match(main, /key === "theme" \|\| key === "codeColours" \|\| key === "veerColours"[^\n]*applyTheme\(\)/);
  // The minimap reads the colours again too.
  assert.match(read("../src/minimap.js"), /"codeColours", "veerColours"/);
});

test("the preview is Veer coloured as the editor colours it", () => {
  const html = veerPreviewHtml(VEER_PREVIEW_CODE);
  assert.equal(html.split("\n").length, VEER_PREVIEW_CODE.split("\n").length);
  assert.equal(html.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&quot;/g, '"').replace(/&amp;/g, "&"), VEER_PREVIEW_CODE, "the text is the code, unchanged");
  for (const r of ROLES) assert.ok(html.includes(`var(--veer-${r})`), `the preview shows ${r}`);
  assert.match(html, /<span style="color: var\(--veer-struct\); font-weight: 500">module<\/span> <span style="color: var\(--veer-class\)">Hero<\/span>/);
  assert.match(html, /<span style="color: var\(--veer-comment\); font-style: italic">-- low<\/span>/);
  // Anything that looks like HTML is shown as text.
  assert.equal(veerPreviewHtml('string s: "<b>&";'), '<span style="color: var(--veer-type)">string</span> s<span style="color: var(--veer-punct)">:</span> <span style="color: var(--veer-value)">&quot;&lt;b&gt;&amp;&quot;</span><span style="color: var(--veer-punct)">;</span>');
  assert.equal(veerPreviewHtml(""), "");
});

test("the Veer guide shows Veer's own colours, in light and dark", () => {
  const css = read("../guides/guide.css");
  for (const r of ROLES) {
    assert.ok(css.includes(`--veer-${r}: ${VEER.light[r]};`), `light ${r}`);
    assert.equal(css.split(`--veer-${r}: ${VEER.dark[r]};`).length, 3, `dark ${r}, in both dark blocks`);
  }
});
