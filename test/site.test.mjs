// The hub is hand-written and deployed verbatim — the checkout minus dev files, no build step
// that would catch a typo first. So the things worth testing are the ones a hand edit breaks
// silently: a renamed asset still referenced, a host that drifts from CNAME, an og.png whose
// real size stops matching the dimensions the meta tags promise.
//
// Deliberately dependency-free (node: builtins only), like the repo itself.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const root = path.join(import.meta.dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const html = read("index.html");
const legal = read("legal.html");
const css = read("style.css");
const documents = { "index.html": html, "legal.html": legal, "style.css": css };
const host = read("CNAME").trim();
const origin = `https://${host}`;

/** Local (repo-served) targets of every href, src, srcset and url(), ignoring data:, external and fragments. */
function localRefs(markup) {
  return [...markup.matchAll(/(?:(?:href|src|srcset)=|url\()"([^"]+)"/g)]
    .map((m) => m[1])
    .filter((ref) => !/^(?:https?:|data:|mailto:|tel:|#)/.test(ref));
}

test("every local href/src resolves to a file that is committed", () => {
  // Pages and stylesheet: nothing here builds or crawls the pages before they are live, so a renamed
  // asset is only ever caught by this.
  for (const [name, markup] of Object.entries(documents)) {
    const refs = localRefs(markup);
    assert.ok(refs.length > 0, `sanity: ${name} should reference at least one local asset`);
    for (const ref of refs) {
      const rel = ref.replace(/^\//, "").split(/[?#]/)[0];
      const target = rel === "" ? "index.html" : rel;
      assert.ok(fs.existsSync(path.join(root, target)), `${name}: ${ref} → missing file ${target}`);
    }
  }
});

test("every picture ships as AVIF with a WebP fallback, and none is unused", () => {
  const refs = new Set([...localRefs(html), ...localRefs(css)]);
  const images = fs.readdirSync(path.join(root, "img"));
  for (const file of images) {
    assert.ok(refs.has(`/img/${file}`), `img/${file} is not used by any page`);
    const twin = file.endsWith(".avif") ? file.replace(".avif", ".webp") : file.replace(".webp", ".avif");
    assert.ok(images.includes(twin), `img/${file} has no ${twin}`);
  }
});

test("every absolute self-link uses the host in CNAME", () => {
  // Catches the hub pointing at a stale domain after a rename — the failure mode that
  // silently breaks canonical, og:url and the sitemap all at once.
  const selfLinks = [...html.matchAll(/https:\/\/([a-z0-9.-]*metzner\.uk)/g)].map((m) => m[1]);
  const foreign = [...new Set(selfLinks)].filter((h) => h !== host && !h.endsWith(`.${host}`));
  assert.deepEqual(foreign, [], `hosts that are neither ${host} nor a subdomain of it`);
});

test("canonical, og:url and og:image agree with each other and with CNAME", () => {
  const meta = (prop) =>
    html.match(new RegExp(`<meta property="${prop}" content="([^"]+)"`))?.[1] ??
    assert.fail(`missing <meta property="${prop}">`);
  const canonical = html.match(/<link rel="canonical" href="([^"]+)"/)?.[1];

  assert.equal(canonical, `${origin}/`);
  assert.equal(meta("og:url"), `${origin}/`);
  assert.equal(meta("og:image"), `${origin}/og.png`);
});

test("the sitemap lists only URLs on this host that actually exist", () => {
  const sitemap = read("sitemap.xml");
  assert.match(sitemap, /^<\?xml version="1\.0" encoding="UTF-8"\?>/, "XML declaration");
  assert.match(sitemap, /xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9"/);

  const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  assert.ok(locs.length > 0, "a sitemap with no <loc> is worse than none");
  for (const loc of locs) {
    const url = new URL(loc);
    assert.equal(url.origin, origin, `${loc} is not on ${origin}`);
    const rel = url.pathname.replace(/^\//, "");
    const target = rel === "" ? "index.html" : rel;
    assert.ok(fs.existsSync(path.join(root, target)), `${loc} → missing file ${target}`);
  }
});

test("robots.txt points at the sitemap on the right host", () => {
  const robots = read("robots.txt");
  assert.match(robots, /^User-agent: \*/m);
  assert.ok(
    robots.includes(`Sitemap: ${origin}/sitemap.xml`),
    `robots.txt should advertise ${origin}/sitemap.xml`
  );
});

test("og.png is a real PNG whose size matches the dimensions the meta tags promise", () => {
  // gen-og.mjs has to be run by hand (it borrows til-blog's sharp), so the card and the
  // declared width/height can drift apart. Read the IHDR directly rather than add a dep.
  const png = fs.readFileSync(path.join(root, "og.png"));
  assert.deepEqual(
    [...png.subarray(0, 8)],
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    "og.png is not a PNG"
  );
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);

  const declared = (prop) =>
    Number(html.match(new RegExp(`<meta property="${prop}" content="(\\d+)"`))?.[1]);
  assert.equal(width, declared("og:image:width"));
  assert.equal(height, declared("og:image:height"));
  assert.equal(`${width}x${height}`, "1200x630", "the OG card aspect every scraper expects");
});

test("the document carries the head tags a shared link depends on", () => {
  assert.match(html, /^<!doctype html>/i);
  assert.match(html, /<html lang="[a-z]{2}(?:-[A-Z]{2})?"/, "a lang attribute");
  assert.match(html, /<meta charset="UTF-8"\s*\/>/i);
  assert.match(html, /<meta name="viewport"/);
  const title = html.match(/<title>([^<]+)<\/title>/)?.[1];
  assert.ok(title && title.trim().length > 0, "a non-empty <title>");
  assert.match(html, /<meta name="twitter:card" content="summary_large_image"/);
});

test("exactly one h1 — the hub is a single page", () => {
  assert.equal((html.match(/<h1[\s>]/g) ?? []).length, 1);
});

test("every product is a heading that starts with its name", () => {
  const headings = [...html.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>/g)]
    .map((m) => m[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
  for (const name of ["Riddlewisp", "DailyPresent", "Mulatschak", "Verso"]) {
    assert.ok(headings.some((heading) => heading.startsWith(`${name} `)), `no heading for ${name}`);
  }
});

test("no style depends on the window's height, which a phone's toolbar changes while scrolling", () => {
  const queries = [...css.matchAll(/@media ([^{]+)\{/g)].map((m) => m[1]);
  assert.ok(queries.length > 0, "sanity: the stylesheet has media queries");
  for (const query of queries) {
    if (!query.includes("landscape")) assert.doesNotMatch(query, /height/, `@media ${query.trim()}`);
  }
  // A phone on its side never flies, so its block may ask for the height, but only for the plain page.
  const sideways = css.match(/@media \(orientation: landscape\)[^{]+\{\n([\s\S]*?)\n\}/)[1];
  for (const [rule] of sideways.matchAll(/^  \S.*[{,]$/gm)) assert.match(rule, /^  :root:not\(\.flying\) /);
  assert.match(read("main.js"), /height: 100svh/, "main.js measures the height that stays the same");
});

test("the page has a button that pauses the motion", () => {
  assert.match(html, /<button class="pause" type="button" hidden>/, "main.js shows it once there is motion");
});

test("preloaded fonts are actually used by a @font-face", () => {
  // A preload for a font nothing references costs a request and warns in the console.
  const preloads = [...html.matchAll(/<link rel="preload" href="([^"]+)" as="font"/g)].map(
    (m) => m[1]
  );
  assert.ok(preloads.length > 0, "sanity: the page preloads its fonts");
  for (const href of preloads) {
    assert.ok(css.includes(`url("${href}")`),
      `${href} is preloaded but no @font-face src uses it`);
  }
});

/** Hosts of the sibling sites the page links to. */
const linkedHosts = [
  ...new Set([...html.matchAll(/<a[^>]* href="https:\/\/([a-z0-9-]+\.metzner\.uk)/g)].map((m) => m[1])),
];

test("the JSON-LD sameAs list and the page's links name the same sites", () => {
  // A crawler follows the sameAs list across hosts; a human follows the links. If they drift, one
  // of the two audiences silently stops being told about a site.
  const ld = JSON.parse(
    html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1] ??
      assert.fail("no JSON-LD block")
  );
  assert.equal(ld["@type"], "Person");
  assert.ok(linkedHosts.length > 0, "sanity: the page links at least one site");
  assert.deepEqual(ld.sameAs.map((url) => new URL(url).host).sort(), [...linkedHosts].sort());
});

// ── legal surfaces ───────────────────────────────────────────────────────────────────────
//
// The apex domain is the one page an Austrian § 5 ECG / § 25 MedienG obligation attaches to, and
// the first address anybody tries. These tests keep it present, and — more usefully — keep it from
// drifting into saying something untrue about what this site loads.

test("the imprint is reachable from the hub", () => {
  assert.match(html, /href="\/legal\.html"/, "index.html must link the imprint");
});

test("the imprint states the responsible person and one contact address", () => {
  assert.match(legal, /Daniel Metzner/);
  assert.match(legal, /8010 Graz/);
  // § 5 ECG wants a contact that WORKS, and the cheapest way to ship a broken one is to leave a
  // second, older address behind on one of the two halves of this page. So: exactly one distinct
  // address across the whole document, whatever it is.
  const addresses = new Set([...legal.matchAll(/[a-z0-9._%+-]+@metzner\.uk/g)].map((m) => m[0]));
  assert.equal(addresses.size, 1, `expected one contact address, found ${[...addresses].join(", ")}`);
});

test("German is present and declared binding", () => {
  // An Austrian imprint in English only is a courtesy translation with nothing behind it.
  assert.match(legal, /<html lang="de"/);
  assert.match(legal, /verbindlich/);
  assert.match(legal, /§ 5 ECG/);
});

test("every third party the site loads is disclosed on the legal page", () => {
  // The invariant worth having: not "are the pages consistent" but "is the privacy policy TRUE of
  // this site". Adding a script to index.html without naming its vendor here is what this catches,
  // and it is the one that turns a privacy policy into a false statement.
  if (/goatcounter/i.test(html + legal)) assert.match(legal, /GoatCounter/);
  // Hosting needs no reference in the markup to be a processor: the host sees every request.
  assert.match(legal, /GitHub, Inc\./);
});

test("the legal page claims no more privacy than the site delivers", () => {
  // It says there are no cookies and no external font service. Those are checkable.
  assert.doesNotMatch(html + css + legal, /fonts\.googleapis|fonts\.gstatic/, "claims self-hosted fonts");
  assert.doesNotMatch(html + legal, /document\.cookie/, "claims to set no cookies");
});

test("every site the page links is named in both halves of the legal page", () => {
  // The drift that actually happened: the hub grew from two linked sites to six while the
  // "Externe Links" paragraph kept naming the first two. Check DE and EN separately — the EN
  // half is a translation, and a translation that lags is the same untrue statement.
  const hosts = [...linkedHosts, ...(html.includes("https://play.google.com/") ? ["play.google.com"] : [])];
  // German half = from <main> to the English div, so nothing in <head> can satisfy it.
  const [de, en] = (legal.split("<main>")[1] ?? assert.fail("legal.html has no <main>")).split('<div lang="en">');
  assert.ok(en, 'legal.html has no <div lang="en"> half');
  for (const h of hosts) {
    assert.ok(de.includes(h), `${h} is linked from the hub but not named in the German legal text`);
    assert.ok(en.includes(h), `${h} is linked from the hub but not named in the English legal text`);
  }
});

test("the legal page's 'no local storage' claim is true of the scripts the site ships", () => {
  // legal.html says the site uses no local storage. count.js is GoatCounter's script, self-hosted;
  // upstream reads localStorage for its #toggle-goatcounter opt-out, which was removed here. A
  // re-vendored count.js would bring it back silently.
  assert.match(legal, /keinen lokalen Speicher/);
  for (const [name, src] of [["count.js", read("count.js")], ["main.js", read("main.js")], ["index.html", html], ["legal.html", legal]]) {
    assert.doesNotMatch(src, /\b(?:localStorage|sessionStorage|indexedDB)\b/, `${name} touches browser storage`);
  }
});

test("the donate link is a plain link to the canonical URL, disclosed in both halves of the legal page", () => {
  // URL and wording are canonical across the estate (~/me/setup/identity/me.json → donate). A plain
  // link, never a script or widget, and no query string: a tracking parameter here would quietly
  // contradict the privacy page.
  assert.match(html, /<a href="https:\/\/buymeacoffee\.com\/metzner">☕ Buy me a coffee<\/a>/);
  assert.deepEqual(html.match(/buymeacoffee\.com[^"\s<]*/g), ["buymeacoffee.com/metzner"], "exactly one link, no ?/# suffix");
  assert.doesNotMatch(html + legal, /<script[^>]+buymeacoffee/);
  const [de, en] = legal.split("<main>")[1].split('<div lang="en">');
  assert.ok(de.includes("buymeacoffee.com"), "the German legal text should name buymeacoffee.com");
  assert.ok(en.includes("buymeacoffee.com"), "the English legal text should name buymeacoffee.com");
});

test("security.txt is present, canonical to this host, and not about to expire", () => {
  // No build step here to roll Expires forward (til/portfolio regenerate theirs on every build),
  // so this goes red a month before RFC 9116's Expires lapses — bump the date by a year then.
  const txt = read(".well-known/security.txt");
  assert.match(txt, /^Contact: /m);
  assert.ok(txt.includes(`Canonical: ${origin}/.well-known/security.txt`));
  const expires = new Date(txt.match(/^Expires: (.+)$/m)?.[1] ?? assert.fail("no Expires"));
  const days = (expires - Date.now()) / 86_400_000;
  assert.ok(days > 30, `security.txt Expires in ${Math.floor(days)} days — move it a year out`);
});

test("the Pages artifact holds the site but none of the dev files", async () => {
  // deploy.yml uploads what scripts/stage-site.sh stages, so run the same script here.
  const { execFileSync } = await import("node:child_process");
  const os = await import("node:os");
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "hub-site-"));
  try {
    execFileSync(path.join(root, "scripts/stage-site.sh"), [out], { cwd: root });
    for (const dev of ["package.json", "package-lock.json", "README.md", "test", "scripts", ".github", ".git", "node_modules"]) {
      assert.ok(!fs.existsSync(path.join(out, dev)), `dev file published: ${dev}`);
    }
    const needed = [".well-known/security.txt", "CNAME", "robots.txt", "sitemap.xml", "og.png"];
    for (const [name, markup] of Object.entries(documents)) {
      needed.push(name, ...localRefs(markup).map((ref) => ref.replace(/^\//, "").split(/[?#]/)[0] || "index.html"));
    }
    for (const file of needed) assert.ok(fs.existsSync(path.join(out, file)), `missing from the artifact: ${file}`);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});

test("app-ads.txt names the AdMob publisher (AdMob reads it from the developer website)", () => {
	const line = fs.readFileSync(path.join(root, "app-ads.txt"), "utf8").trim();
	assert.match(line, /^google\.com, pub-\d{16}, DIRECT, f08c47fec0942fa0$/);
});
