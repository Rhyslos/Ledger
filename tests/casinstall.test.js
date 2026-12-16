// Installing and updating Cas from Settings › Cas: picking the newest release (pre-releases
// count, since every Cas below 1.0 is one), reading SHA256SUMS, comparing versions, and what's
// said when there's no release yet or GitHub can't be reached. GitHub is pretended here: nothing
// goes over the network. Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { isCasDownload, compareVersions, newestCasRelease, parseSums, casVersion, casZipName, casOffer, findCasRelease, CAS_RELEASES, CAS_GET } from "../src/cas.js";

const DL = "https://github.com/Rhyslos/Cas/releases/download/";
// A release as GitHub's list of releases describes it (only the parts Ledger reads).
const release = (version, { pre = true, draft = false, assets } = {}) => ({
  tag_name: "v" + version,
  name: "Cas " + version,
  draft,
  prerelease: pre,
  assets: (assets ?? [`cas-${version}-windows-x64.zip`, `cas-${version}-linux-x64.zip`, "SHA256SUMS"]).map((name) => ({ name, browser_download_url: `${DL}v${version}/${name}` })),
});
const SUM_A = "a".repeat(64), SUM_B = "0123456789abcdef".repeat(4);

// ---------- versions ----------
test("cas --version: the version in what it says", () => {
  assert.equal(casVersion("Cas 0.9.0\n"), "0.9.0");
  assert.equal(casVersion("Cas 1.0.0-beta.1\r\n"), "1.0.0-beta.1");
  assert.equal(casVersion(""), "");
  assert.equal(casVersion("cas: unknown option"), "");
  assert.equal(casVersion(null), "");
});

test("versions compare by each number, not as text", () => {
  assert.ok(compareVersions("0.10.0", "0.9.0") > 0);
  assert.ok(compareVersions("0.9.0", "0.10.0") < 0);
  assert.ok(compareVersions("1.0.0", "0.99.99") > 0);
  assert.equal(compareVersions("0.9.0", "0.9.0"), 0);
  assert.equal(compareVersions("v0.9.0", "0.9.0"), 0);
});

test("a test label comes before the version without it", () => {
  assert.ok(compareVersions("1.0.0-beta.1", "1.0.0") < 0);
  assert.ok(compareVersions("1.0.0", "1.0.0-rc.1") > 0);
  assert.ok(compareVersions("1.0.0-beta.2", "1.0.0-beta.10") < 0);
  assert.ok(compareVersions("1.0.0-beta.1", "1.0.0-rc.1") < 0);
  assert.ok(compareVersions("1.0.0-beta", "1.0.0-beta.1") < 0);
  assert.ok(compareVersions("1.0.0-beta.1", "0.9.0") > 0);
});

// ---------- picking the release ----------
test("the newest release is picked, pre-releases included, whatever order GitHub lists them in", () => {
  const list = [release("0.9.0"), release("0.10.0"), release("0.9.5")];
  const r = newestCasRelease(list, true);
  assert.equal(r.version, "0.10.0");
  assert.equal(r.zip, "cas-0.10.0-windows-x64.zip");
  assert.equal(r.zipUrl, DL + "v0.10.0/cas-0.10.0-windows-x64.zip");
  assert.equal(r.sumsUrl, DL + "v0.10.0/SHA256SUMS");
});

test("a full release beats the pre-release of the same version", () => {
  const r = newestCasRelease([release("1.0.0-rc.1"), release("1.0.0", { pre: false }), release("0.9.0")], true);
  assert.equal(r.version, "1.0.0");
});

test("drafts, odd tags and releases without this computer's zip or SHA256SUMS are skipped", () => {
  const list = [
    release("2.0.0", { draft: true }),
    { tag_name: "nightly", draft: false, assets: [] },
    release("1.5.0", { assets: ["cas-1.5.0-linux-x64.zip", "SHA256SUMS"] }),
    release("1.4.0", { assets: ["cas-1.4.0-windows-x64.zip"] }),
    release("0.9.0"),
  ];
  assert.equal(newestCasRelease(list, true).version, "0.9.0");
  assert.equal(newestCasRelease(list, false).version, "1.5.0");
});

test("Linux gets the Linux zip", () => {
  assert.equal(casZipName("0.9.0", false), "cas-0.9.0-linux-x64.zip");
  assert.equal(newestCasRelease([release("0.9.0")], false).zip, "cas-0.9.0-linux-x64.zip");
});

test("no release yet: nothing is picked", () => {
  assert.equal(newestCasRelease([], true), null);
  assert.equal(newestCasRelease(null, true), null);
  assert.equal(newestCasRelease({ message: "Not Found" }, true), null);
});

// ---------- SHA256SUMS ----------
test("SHA256SUMS: each zip's checksum, as sha256sum writes it", () => {
  const sums = parseSums(`${SUM_A}  cas-0.9.0-linux-x64.zip\n${SUM_B.toUpperCase()}  cas-0.9.0-windows-x64.zip\n`);
  assert.equal(sums.size, 2);
  assert.equal(sums.get("cas-0.9.0-windows-x64.zip"), SUM_B);
  assert.equal(sums.get("cas-0.9.0-linux-x64.zip"), SUM_A);
});

test("SHA256SUMS: Windows line endings, binary marks and stray lines", () => {
  const sums = parseSums(`${SUM_A} *cas-0.9.0-windows-x64.zip\r\n\r\nnot a checksum\r\n${"f".repeat(63)}  short.zip\r\n`);
  assert.deepEqual([...sums], [["cas-0.9.0-windows-x64.zip", SUM_A]]);
  assert.equal(parseSums("").size, 0);
});

// ---------- what Settings offers ----------
test("Install when Cas isn't found, Update only when a newer one is out", () => {
  assert.equal(casOffer(false, "", null), "install");
  assert.equal(casOffer(false, "", "0.9.0"), "install");
  assert.equal(casOffer(true, "0.9.0", "0.10.0"), "update");
  assert.equal(casOffer(true, "0.9.0", "0.9.0"), "");
  assert.equal(casOffer(true, "0.10.0", "0.9.0"), "");
  assert.equal(casOffer(true, "0.9.0", null), "");
  assert.equal(casOffer(true, "", "0.9.0"), "update"); // a cas that doesn't say its version
});

// ---------- asking GitHub (pretended) ----------
// A pretend GitHub: answers each address from `pages`, and fails like a dropped line otherwise.
const github = (pages) => {
  const asked = [];
  const get = async (url) => {
    asked.push(url);
    if (!(url in pages)) throw new Error("Connection Failed: Connect error: no route to host");
    return pages[url];
  };
  return { get, asked };
};

test("the newest release and its zip's checksum", async () => {
  const gh = github({
    [CAS_RELEASES]: JSON.stringify([release("0.9.0"), release("0.9.1")]),
    [DL + "v0.9.1/SHA256SUMS"]: `${SUM_A}  cas-0.9.1-linux-x64.zip\n${SUM_B}  cas-0.9.1-windows-x64.zip\n`,
  });
  const r = await findCasRelease(gh.get, true);
  assert.deepEqual(r, { version: "0.9.1", zip: "cas-0.9.1-windows-x64.zip", zipUrl: DL + "v0.9.1/cas-0.9.1-windows-x64.zip", sha256: SUM_B });
  assert.deepEqual(gh.asked, [CAS_RELEASES, DL + "v0.9.1/SHA256SUMS"]);
});

test("no release yet says so plainly, with what happens next", async () => {
  const gh = github({ [CAS_RELEASES]: "[]" });
  await assert.rejects(findCasRelease(gh.get, true), (e) => e.message === CAS_GET.none);
  assert.match(CAS_GET.none, /hasn't been released yet/);
  assert.match(CAS_GET.none, /Install Cas/);
});

test("offline: says to check the connection", async () => {
  await assert.rejects(findCasRelease(github({}).get, true), (e) => e.message === CAS_GET.offline);
  assert.match(CAS_GET.offline, /online/);
});

test("GitHub answering with something that isn't a list (rate limit, error page) counts as no release", async () => {
  const gh = github({ [CAS_RELEASES]: JSON.stringify({ message: "API rate limit exceeded" }) });
  await assert.rejects(findCasRelease(gh.get, true), (e) => e.message === CAS_GET.none);
  await assert.rejects(findCasRelease(github({ [CAS_RELEASES]: "<html>" }).get, true), (e) => e.message === CAS_GET.offline);
});

test("a release whose SHA256SUMS misses the zip isn't installed unchecked", async () => {
  const gh = github({
    [CAS_RELEASES]: JSON.stringify([release("0.9.0")]),
    [DL + "v0.9.0/SHA256SUMS"]: `${SUM_A}  cas-0.9.0-linux-x64.zip\n`,
  });
  await assert.rejects(findCasRelease(gh.get, true), (e) => e.message === CAS_GET.noSums);
});

test("SHA256SUMS that can't be downloaded is the offline message", async () => {
  const gh = github({ [CAS_RELEASES]: JSON.stringify([release("0.9.0")]) });
  await assert.rejects(findCasRelease(gh.get, true), (e) => e.message === CAS_GET.offline);
});

test("a zip from anywhere but Cas's releases is never offered", async () => {
  const odd = release("0.9.0");
  odd.assets[0].browser_download_url = "https://example.com/cas-0.9.0-windows-x64.zip";
  const gh = github({ [CAS_RELEASES]: JSON.stringify([odd]) });
  await assert.rejects(findCasRelease(gh.get, true), (e) => e.message === CAS_GET.elsewhere);
});

test("every message says what to do next", () => {
  for (const m of Object.values(CAS_GET)) assert.match(m, /try again|Install Cas|Stop it first|tell the Cas project/i);
});

test("the release's links work however GitHub writes the repository's name (Rhyslos/Cas)", async () => {
  const up = "https://github.com/Rhyslos/Cas/releases/download/";
  const rel = { tag_name: "v0.10.0", draft: false, prerelease: true, assets: [
    { name: "cas-0.10.0-windows-x64.zip", browser_download_url: up + "v0.10.0/cas-0.10.0-windows-x64.zip" },
    { name: "SHA256SUMS", browser_download_url: up + "v0.10.0/SHA256SUMS" },
  ] };
  const gh = github({ [CAS_RELEASES]: JSON.stringify([rel]), [up + "v0.10.0/SHA256SUMS"]: `${SUM_B}  cas-0.10.0-windows-x64.zip\n` });
  const r = await findCasRelease(gh.get, true);
  assert.equal(r.version, "0.10.0");
  assert.equal(r.zipUrl, up + "v0.10.0/cas-0.10.0-windows-x64.zip");
});

test("only Cas's own release downloads are trusted", async () => {
  assert.ok(isCasDownload("https://github.com/rhyslos/CAS/releases/download/v1.0.0/x.zip"));
  for (const bad of ["https://github.com/Rhyslos/casx/releases/download/v1/x.zip", "https://example.com/Rhyslos/cas/releases/download/x.zip", "https://github.com/Rhyslos/Cas/releases/download/", "", null])
    assert.ok(!isCasDownload(bad), String(bad));
  const rel = { tag_name: "v0.10.0", assets: [
    { name: "cas-0.10.0-windows-x64.zip", browser_download_url: "https://example.com/cas-0.10.0-windows-x64.zip" },
    { name: "SHA256SUMS", browser_download_url: "https://example.com/SHA256SUMS" },
  ] };
  await assert.rejects(findCasRelease(github({ [CAS_RELEASES]: JSON.stringify([rel]) }).get, true), (e) => e.message === CAS_GET.elsewhere);
});
