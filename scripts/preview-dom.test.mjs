// The preview's cleaning (ui/lib/preview.ts `cleanPage`) run for real: node has no DOMParser, so a
// headless Edge or Chrome loads the module and a hostile page (preview-hostile.mjs) in a frame set
// up as the editor sets it up, under the app's own content policy. A server on this computer
// records every request and every connection:
//   - the cleaned page, in the locked frame, makes none;
//   - the same page uncleaned, in a frame with only the sandbox, makes many, so the recorder
//     would have said so (a deliberately weakened frame is caught).
// Skipped where no Edge or Chrome is installed.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import { stripTypeScriptTypes } from "node:module";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { hostile } from "./preview-hostile.mjs";

const BROWSERS = [
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
];
const browser = BROWSERS.find((p) => existsSync(p));

/** The app's own policy (tauri.conf.json), which the frame's page is under. */
const APP_CSP = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https: http:; connect-src 'self'; script-src 'self' 'unsafe-inline'; frame-ancestors 'none'";

const listen = (server) => new Promise((ok) => server.listen(0, "127.0.0.1", () => ok(server.address().port)));

const PAGE = `<!doctype html><title>app</title><body><script type="module">
import { cleanPage, SANDBOX } from "/preview.js";
const [clean, raw] = await (await fetch("/hostile")).json();
const frame = (html) => new Promise((ok) => {
  const f = document.createElement("iframe");
  f.setAttribute("sandbox", SANDBOX);
  f.onload = () => ok(f);
  f.srcdoc = html;
  document.body.append(f);
});
const out = {};
const cleaned = cleanPage(clean);
out.cleaned = cleaned;
out.again = cleanPage(cleaned.html);
out.auto = cleanPage('<p>a</p><ul><li>b</li></ul><pre>c</pre><p dir="ltr">d</p>', { auto: true }).html;
const f = await frame(cleaned.html);
const d = f.contentDocument;
out.frame = {
  colour: getComputedStyle(d.getElementById("p")).color,
  pixel: d.getElementById("ok")?.naturalWidth,
  place: !!d.getElementById("place"),
  title: document.title,
  boxes: d.querySelectorAll("input[type=checkbox][checked][disabled]").length,
  inputs: d.querySelectorAll("input").length,
  metas: d.querySelectorAll("meta").length,
  firstInHead: d.head.firstElementChild?.localName,
  policy: d.querySelector("meta")?.getAttribute("content"),
  styles: [...d.querySelectorAll("style")].map((e) => e.textContent).concat([...d.querySelectorAll("[style]")].map((e) => e.getAttribute("style"))),
  addressed: [...d.querySelectorAll("*")].flatMap((e) => [...e.attributes].filter((a) => /127\\.0\\.0\\.1|^(?:https?|mailto|javascript|data|file):/i.test(a.value) && !/^data:image\\//.test(a.value)).map((a) => [e.localName, a.name, a.value])),
  tags: [...new Set([...d.querySelectorAll("*")].map((e) => e.localName))].sort(),
  attributes: [...new Set([...d.querySelectorAll("*")].flatMap((e) => [...e.attributes].map((a) => a.name)))].sort(),
};
// Clicks on what is left: a script would show as a request, a navigation as a changed frame.
for (const e of d.querySelectorAll("a, area")) e.click();
d.getElementById("p").click();
// The weakened frame: the same page, uncleaned, with the sandbox alone.
await frame(raw);
setTimeout(() => fetch("/done", { method: "POST", body: JSON.stringify(out) }), 3500);
</script></body>`;

test("the cleaned page loads and runs nothing, in a frame set up as the editor does", { skip: !browser && "no Edge or Chrome here", timeout: 90000 }, async (t) => {
  // The recorder: one http server for every request, and four more ports for connections.
  const hits = [];
  const recorder = http.createServer((q, r) => (hits.push(q.url), r.end("x")));
  const recorderPort = await listen(recorder);
  const taps = [];
  const tapPorts = [];
  for (let i = 0; i < 4; i++) {
    const tap = net.createServer((s) => (hits.push(`CONNECT ${tapPorts[i]}`), s.on("error", () => {}), s.end()));
    tapPorts.push(await listen(tap));
    taps.push(tap);
  }
  const from = `http://127.0.0.1:${recorderPort}/`;
  const sources = [hostile(`${from}clean/`, tapPorts.slice(0, 2)), hostile(`${from}raw/`, tapPorts.slice(2))];
  const module = stripTypeScriptTypes(readFileSync(new URL("../ui/lib/preview.ts", import.meta.url), "utf8"));

  let done;
  const finished = new Promise((ok) => (done = ok));
  const app = http.createServer((q, r) => {
    if (q.url === "/done") {
      let s = "";
      q.on("data", (c) => (s += c));
      q.on("end", () => (r.end(), done(JSON.parse(s))));
    } else if (q.url === "/preview.js") (r.setHeader("content-type", "text/javascript"), r.end(module));
    else if (q.url === "/hostile") (r.setHeader("content-type", "application/json"), r.end(JSON.stringify(sources)));
    else (r.setHeader("content-security-policy", APP_CSP), r.setHeader("content-type", "text/html"), r.end(PAGE));
  });
  const appPort = await listen(app);

  const profile = mkdtempSync(join(tmpdir(), "xt-prev-"));
  const b = spawn(browser, ["--headless=new", "--disable-gpu", "--no-first-run", "--remote-debugging-port=0", `--user-data-dir=${profile}`, `http://127.0.0.1:${appPort}/`], { stdio: "ignore" });
  let out;
  let giveUp;
  try {
    out = await Promise.race([finished, new Promise((_, no) => (giveUp = setTimeout(() => no(new Error("the page never reported")), 60000)))]);
  } finally {
    clearTimeout(giveUp);
    // The browser starts its own processes and leaves them: those that were given this run's
    // profile folder go, and no others.
    if (process.platform === "win32") spawnSync("powershell", ["-NoProfile", "-Command", `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*${profile.replaceAll("'", "''")}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`]);
    else spawnSync("pkill", ["-f", profile]);
    b.kill();
    for (const s of [recorder, app, ...taps]) s.close();
    await new Promise((ok) => setTimeout(ok, 1500));
    try {
      rmSync(profile, { recursive: true, force: true });
    } catch {}
  }

  // 1. Nothing got out of the locked frame; the weakened one was caught.
  const clean = hits.filter((h) => h.startsWith("/clean/") || tapPorts.slice(0, 2).some((p) => h === `CONNECT ${p}`));
  const raw = hits.filter((h) => h.startsWith("/raw/") || tapPorts.slice(2).some((p) => h === `CONNECT ${p}`));
  t.diagnostic(`cleaned page: ${clean.length} requests or connections; the same page uncleaned in a bare sandbox: ${raw.length}`);
  assert.deepEqual(clean, [], "the cleaned page reached out");
  assert.ok(raw.length >= 5, `the uncleaned page in a bare sandbox should be caught reaching out, saw ${JSON.stringify(raw)}`);

  // 2. What the page became, read from the frame's own document (a page's text and attribute
  // values may still name an address: it is data there, as in a page about this very file).
  const html = out.cleaned.html;
  const { frame } = out;
  const tags = "a abbr address area article aside b bdi bdo big blockquote body br caption center cite code col colgroup dd del details dfn div dl dt em figcaption figure font footer h1 h2 h3 h4 h5 h6 head header hgroup hr html i img input ins kbd li main map mark meta nav ol p pre q rp rt ruby s samp section small span strike strong style sub summary sup table tbody td tfoot th thead time tr tt u ul var wbr".split(" ");
  assert.deepEqual(frame.tags.filter((t) => !tags.includes(t)), [], "an element that isn't allowed");
  const attributes = "checked disabled type align alt bgcolor class content dir hidden href http-equiv id lang name open src style title usemap coords shape".split(" ");
  assert.deepEqual(frame.attributes.filter((a) => !attributes.includes(a) && !a.startsWith("aria-")), [], "an attribute that isn't allowed");
  // An address is only ever a link's, or a title's text.
  assert.deepEqual(frame.addressed.filter(([tag, name]) => !(name === "href" && ["a", "area"].includes(tag)) && name !== "title"), []);
  assert.deepEqual(frame.addressed.filter(([, name, value]) => name === "href" && !/^(?:https?:|mailto:|#)/.test(value)), []);
  // Styles: only pictures in the page, no way to load anything else.
  for (const css of frame.styles) {
    for (const m of css.matchAll(/url\(([^)]*)\)/gi)) assert.match(m[1].replace(/^["']|["']$/g, ""), /^data:image\//i, `url(${m[1]})`);
    assert.doesNotMatch(css, /@import|@font-face|@keyframes|@namespace|@page|image-set|cross-fade|element\(|src\(|expression|behavior|binding|<|\\/i);
  }
  // Its policy is first in its head, and the only meta.
  assert.equal(frame.metas, 1);
  assert.equal(frame.firstInHead, "meta");
  assert.equal(frame.policy, "default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'");
  assert.match(html, /^<!doctype html>/i);
  // What a person should still see.
  assert.equal(frame.colour, "rgb(1, 2, 3)");
  assert.equal(frame.pixel, 1);
  assert.ok(frame.place);
  // A task list's box stays, ticked and unchangeable; no other control does.
  assert.deepEqual([frame.boxes, frame.inputs], [1, 1]);
  assert.match(html, /href="https:\/\/example\.com\/a\?b=1#c"/);
  assert.match(html, /href="#place"/);
  assert.equal(frame.title, "app", "the page didn't reach the app's title");
  // Counted: pictures, styles and scripts it would have loaded or run.
  assert.ok(out.cleaned.left >= 40, `left out: ${out.cleaned.left}`);
  // Markdown's blocks take their direction from their text; a given one stays, code has none.
  assert.match(out.auto, /<p dir="auto">a<\/p><ul dir="auto"><li dir="auto">b<\/li><\/ul><pre>c<\/pre><p dir="ltr">d<\/p>/);
  // Parsed twice, it is the same: nothing in it changes into something else.
  assert.equal(out.again.html, html);
  assert.equal(out.again.left, 0);
});
