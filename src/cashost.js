// A Cas game that another program runs (a host), such as one made in Cascade Engine. That program
// leaves its library in the game's folder, in a hidden `.cas-host` (Cas's docs/host-api.md), and
// from Cas 0.41 the `cas` command checks the game's code with it. Ledger reads host.json there for
// the program's name, the fields it gives every module (`entity`) and the file that imports the
// whole game. Plain functions: main.js and casnav.js do the asking.

/** The hidden folder in a game's folder, and the file in it that says who runs the game. */
export const CAS_HOST = ".cas-host";
export const CAS_HOST_FILE = CAS_HOST + "/host.json";
export const CAS_HOST_FROM = "0.41.0";
export const casHostUpdate = (host) => `This game is made in ${host.program}. Update Cas in Settings › Cas (to 0.41 or newer) and Ledger knows ${host.program}'s own names in its code, instead of marking them as mistakes.`;

/** host.json's text as { program, library, whole, fields }, or null when it isn't one Ledger knows. */
export function parseCasHost(text) {
  let j;
  try { j = JSON.parse(String(text ?? "").replace(/^\uFEFF/, "")); } catch { return null; }
  if (!j || j.format !== 1 || typeof j.program !== "string" || typeof j.library !== "string" || !j.program || !j.library) return null;
  const fields = (Array.isArray(j.fields) ? j.fields : []).filter((f) => f && typeof f.name === "string" && typeof f.type === "string").map((f) => ({ name: f.name, type: f.type }));
  return { program: j.program, library: j.library, whole: typeof j.whole === "string" && j.whole ? j.whole : null, fields };
}

/** Whether a file (a full path, or one from the game's folder) is the host's, for reading only. */
export const isHostFile = (path) => /(^|[\\/])\.cas-host[\\/]/i.test(String(path ?? ""));

/** The host's library, as Cas names the file from the game's folder. */
export const hostLibrary = (host) => `${CAS_HOST}/${host.library}.cas`;

/** The program that made a definition, when it's in its library; null for the game's own names. */
export const madeByHost = (info, def) => (info?.host && String(def?.file).replace(/\\/g, "/") === hostLibrary(info.host) ? info.host.program : null);

/** The field a host gives every module, by its name (`entity`), or null. */
export const hostField = (info, name) => info?.host?.fields.find((f) => f.name === name) ?? null;

/** Hover on `entity`. */
export const hostFieldMarkdown = (info, field) => `\`${field.name} — field, ${field.type}\`\n\nGiven to every module by ${info.host.program}: the ${field.type} this code is on.`;

/** Why Run and Debug can't start the game here. */
export const hostRuns = (host) => `${host.program} runs this game: press Play there. Saving here while it plays puts your changes into it.`;

/**
 * Why a name can't be renamed from Ledger, or "": it's the host's own, or it's also written in code
 * only the host can change. `files` are the files the rename would write in.
 */
export function hostRenameProblem(info, def, files) {
  if (!info?.host) return "";
  const { program } = info.host;
  if (madeByHost(info, def)) return def.kind === "option" || def.kind === "state"
    ? `${def.name} comes from the game in ${program}: rename the thing itself there, and its name here follows.`
    : `${def.name} is one of ${program}'s own names, so it can't be renamed.`;
  const kept = [...files].find(isHostFile);
  if (!kept) return "";
  const file = String(kept).replace(/\\/g, "/").replace(CAS_HOST + "/", "").replace(/\.cas$/, "");
  return `Nothing was renamed: ${def.name} is also in the code kept inside ${file}, which is changed in ${program}. Rename it there.`;
}
