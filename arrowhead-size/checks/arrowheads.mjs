// Drives the built Excalidraw app in headless Chrome and measures arrowheads in the app's own
// "Export image... > SVG" output (the real export, downloaded as a file).
//
//   node arrowheads.mjs default  arrows whose size was never touched export exactly as in
//                                stock Excalidraw v0.18.1, for every arrowhead type   (guard)
//   node arrowheads.mjs size     choosing "Small" / "Large" under "Arrowhead size" in the
//                                properties panel makes that arrow's head smaller / larger,
//                                leaves other arrows alone, and is kept after a reload  (proof)
//
// Needs the app built into $MODJOLT_BUILD/app (the build command does that) and Google Chrome
// or Chromium (set CHROME to its path if it is somewhere unusual).
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";

const mode = process.argv[2];
if (mode !== "default" && mode !== "size") {
  console.error("usage: node arrowheads.mjs default|size");
  process.exit(2);
}
const ROOT = path.join(process.env.MODJOLT_BUILD || process.env.APEX_BUILD || "", "app");
if (!fs.existsSync(path.join(ROOT, "index.html"))) {
  console.error(`no built app at ${ROOT} (run the build first)`);
  process.exit(2);
}

const findChrome = () => {
  const candidates = [
    process.env.CHROME,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ].filter(Boolean);
  const found = candidates.find((c) => fs.existsSync(c));
  if (!found) {
    console.error("no Chrome/Chromium found; set CHROME");
    process.exit(2);
  }
  return found;
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let done = false;
const fail = (msg) => {
  console.error(`FAIL: ${msg}`);
  cleanup();
  process.exit(1);
};

// ---- a tiny static server for the build ------------------------------------------------
const TYPES = {
  ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json", ".wasm": "application/wasm",
};
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (p === "/__blank") {
    res.writeHead(200, { "content-type": "text/html" });
    return res.end("<!doctype html><title>blank</title>");
  }
  if (p.endsWith("/")) p += "index.html";
  const file = path.join(ROOT, path.normalize(p));
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404);
    return res.end();
  }
  res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const appUrl = `http://127.0.0.1:${server.address().port}/`;

// ---- headless Chrome over the DevTools protocol ----------------------------------------
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "arrowheads-chrome-"));
const downloads = fs.mkdtempSync(path.join(os.tmpdir(), "arrowheads-dl-"));
const chrome = spawn(
  findChrome(),
  [
    // --no-sandbox: the check already runs inside the operating-system sandbox, and Chrome
    // cannot start its own sandbox nested inside that one
    "--headless=new", "--no-sandbox", "--disable-gpu", "--disable-crash-reporter",
    "--disable-breakpad", "--no-first-run", "--no-default-browser-check",
    "--disable-extensions", "--disable-background-networking", "--disable-sync",
    "--hide-scrollbars", "--force-device-scale-factor=1", "--window-size=1200,800",
    `--user-data-dir=${profile}`, "--remote-debugging-port=0", "about:blank",
  ],
  { stdio: ["ignore", "ignore", "pipe"] },
);
let chromeErr = "";
chrome.stderr.on("data", (d) => (chromeErr += d));
function cleanup() {
  done = true;
  try { chrome.kill("SIGKILL"); } catch {}
  try { server.close(); } catch {}
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
  try { fs.rmSync(downloads, { recursive: true, force: true }); } catch {}
}
process.on("exit", cleanup);
process.on("unhandledRejection", (e) => fail(String(e?.stack || e)));
process.on("uncaughtException", (e) => fail(String(e?.stack || e)));
setTimeout(() => fail("timed out"), 280_000);
chrome.on("exit", (code, sig) => {
  if (!done) fail(`Chrome stopped (${code ?? sig}): ${chromeErr.slice(-800)}`);
});

let port;
for (let i = 0; i < 300 && !port; i++) {
  const f = path.join(profile, "DevToolsActivePort");
  if (fs.existsSync(f)) port = fs.readFileSync(f, "utf8").split("\n")[0].trim() || undefined;
  if (!port) await sleep(100);
}
if (!port) fail(`Chrome did not start: ${chromeErr.slice(-500)}`);
const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const page = targets.find((t) => t.type === "page");

const connect = async (url) => {
  const ws = new WebSocket(url);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let nextId = 1;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
    }
  };
  return (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`no answer from Chrome to ${method}`));
      }, 20_000);
      pending.set(id, {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      ws.send(JSON.stringify({ id, method, params }));
    });
};
const browser = await connect(version.webSocketDebuggerUrl);
const send = await connect(page.webSocketDebuggerUrl);

const evaluate = async (expr) => {
  const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};
const waitFor = async (expr, what, ms = 60_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { if (await evaluate(expr)) return; } catch {}
    await sleep(250);
  }
  fail(`waited ${ms / 1000}s for ${what}`);
};
const click = async (x, y) => {
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
  await sleep(300);
};
// click the element the given page expression returns (an Element); false if there is none
const clickEl = async (elExpr) => {
  const box = await evaluate(`(() => { const el = (${elExpr}); if (!el) return null;
    el.scrollIntoView({ block: "center" }); const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  if (!box) return false;
  await click(box.x, box.y);
  return true;
};
const key = async (k, code, keyCode) => {
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: keyCode });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: keyCode });
  await sleep(200);
};

await send("Page.enable");
await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false });
await browser("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: downloads });
// without the File System Access API the app saves exports as a normal download
await send("Page.addScriptToEvaluateOnNewDocument", {
  source: `for (const k of ["showSaveFilePicker", "showOpenFilePicker", "showDirectoryPicker"]) { try { delete window[k]; delete Window.prototype[k]; } catch {} }`,
});

// ---- the drawing ------------------------------------------------------------------------
// Arrows with fixed seeds so the export is the same on every run. Scene coordinates equal
// page coordinates (scroll 0, zoom 1).
let n = 0;
const arrow = (x, y, points, startArrowhead, endArrowhead, extra = {}) => ({
  type: "arrow", id: `arrow-${++n}`, x, y, width: 0, height: 0, angle: 0,
  strokeColor: "#1e1e1e", backgroundColor: "transparent", fillStyle: "solid",
  strokeWidth: 2, strokeStyle: "solid", roughness: 0, opacity: 100,
  groupIds: [], frameId: null, roundness: null, seed: 1000 + n, version: 1,
  versionNonce: 2000 + n, isDeleted: false, boundElements: null, updated: 1, link: null,
  locked: false, points, lastCommittedPoint: null, startBinding: null, endBinding: null,
  startArrowhead, endArrowhead, elbowed: false, ...extra,
});
const line = (x, y, len, s, e, extra) => arrow(x, y, [[0, 0], [len, 0]], s, e, extra);

const sceneDefault = [
  line(150, 150, 300, null, "arrow"),
  line(150, 200, 300, "arrow", "arrow"),
  line(150, 250, 300, "bar", "triangle"),
  line(150, 300, 300, "dot", "circle_outline"),
  line(150, 350, 300, "triangle_outline", "circle"),
  line(150, 400, 300, "diamond", "diamond_outline"),
  line(150, 450, 300, "crowfoot_one", "crowfoot_many"),
  line(150, 500, 300, "crowfoot_one_or_many", "arrow"),
  line(150, 550, 30, null, "arrow"), // short: the head is capped by the segment
  arrow(600, 150, [[0, 0], [150, 120], [300, 40]], "triangle", "arrow"), // multi-point
  arrow(600, 350, [[0, 0], [150, 120], [300, 40]], null, "arrow",
    { roundness: { type: 2 }, roughness: 1 }), // curved and sloppy
  line(600, 550, 300, null, "arrow", { roughness: 2, strokeWidth: 4 }),
];
const sceneSize = [
  line(200, 250, 400, null, "arrow"), // will be made small
  line(200, 450, 400, "triangle", "arrow"), // will be made large
  line(200, 650, 400, null, "arrow"), // left alone
];
const scene = mode === "default" ? sceneDefault : sceneSize;

const appState = {
  scrollX: 0, scrollY: 0, zoom: { value: 1 }, theme: "light", viewBackgroundColor: "#ffffff",
  exportBackground: true, exportWithDarkMode: false, exportEmbedScene: false, exportScale: 1,
  gridModeEnabled: false, name: "arrowheads",
};

const load = async (seed) => {
  if (seed) {
    // a blank page on the same origin, to put the drawing where the app keeps it
    await send("Page.navigate", { url: appUrl + "__blank" });
    await sleep(300);
    await evaluate(`localStorage.clear(); localStorage.setItem("excalidraw", ${JSON.stringify(JSON.stringify(scene))});
      localStorage.setItem("excalidraw-state", ${JSON.stringify(JSON.stringify(appState))}); true`);
  }
  await send("Page.navigate", { url: appUrl });
  await waitFor(`!!document.querySelector("canvas.excalidraw__canvas.static") && !document.querySelector(".LoadingMessage")`, "the canvas");
  await sleep(1500);
};

// Export image... > SVG, through the app's own menu, and return the downloaded file
const exportSvg = async () => {
  // nothing selected, so the whole drawing is exported: click an empty spot of the canvas
  await key("Escape", "Escape", 27);
  await click(1000, 360);
  for (const f of fs.readdirSync(downloads)) fs.rmSync(path.join(downloads, f), { force: true });
  if (!(await clickEl(`document.querySelector('[data-testid="main-menu-trigger"]')`))) fail("no main menu button");
  await waitFor(`[...document.querySelectorAll(".dropdown-menu-item")].some((el) => el.textContent.trim().startsWith("Export image"))`, "the main menu", 10_000);
  await clickEl(`[...document.querySelectorAll(".dropdown-menu-item")].find((el) => el.textContent.trim().startsWith("Export image"))`);
  await waitFor(`!!document.querySelector('button[aria-label="Export to SVG"]')`, "the export dialog", 10_000);
  await clickEl(`document.querySelector('button[aria-label="Export to SVG"]')`);
  const end = Date.now() + 30_000;
  let svg;
  while (Date.now() < end && !svg) {
    const f = fs.readdirSync(downloads).find((x) => x.endsWith(".svg"));
    if (f) {
      const s = fs.readFileSync(path.join(downloads, f), "utf8");
      if (s.includes("</svg>")) svg = s;
    }
    if (!svg) await sleep(250);
  }
  if (!svg) fail("Export to SVG did not produce a file");
  if (process.env.ARROWHEADS_SAVE_SVG) fs.writeFileSync(process.env.ARROWHEADS_SAVE_SVG, svg);
  await key("Escape", "Escape", 27);
  await sleep(300);
  return svg;
};

// The arrows of an exported SVG, in drawing order: their path data and arrowhead size.
// Each arrow is drawn horizontally, so the height of its drawing is the arrowhead's spread.
const arrowsOf = (svg) => {
  // each element is one <g stroke-linecap="round"> holding a <g> per part (line, arrowheads)
  const groups = svg.split('<g stroke-linecap="round">').slice(1).map((g) => g.split("<mask")[0]);
  return groups.map((g) => {
    const ds = [...g.matchAll(/ d="([^"]*)"/g)].map((m) => m[1]);
    const nums = ds.flatMap((d) => (d.match(/-?\d+(\.\d+)?(e-?\d+)?/g) || []).map(Number));
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let i = 0; i + 1 < nums.length; i += 2) {
      minX = Math.min(minX, nums[i]); maxX = Math.max(maxX, nums[i]);
      minY = Math.min(minY, nums[i + 1]); maxY = Math.max(maxY, nums[i + 1]);
    }
    return { paths: ds.length, d: ds.join("|"), spread: +(maxY - minY).toFixed(2), width: +(maxX - minX).toFixed(2) };
  });
};
const fingerprint = (arrows) => crypto.createHash("sha256").update(arrows.map((a) => a.d).join("\n")).digest("hex");

// ---- default: untouched arrows are byte-identical to stock v0.18.1 -----------------------
// Recorded from stock Excalidraw v0.18.1 (a2ec2889) with this same drawing.
const STOCK = {
  paths: [3, 5, 5, 5, 5, 5, 4, 6, 3, 5, 3, 3],
  fingerprint: "54af4df4ea02b5c99e699fa13cfe6ad22a87a5d5ad562ceb0ae0f75cffc2b9ea",
};

if (mode === "default") {
  await load(true);
  const svg = await exportSvg();
  const arrows = arrowsOf(svg);
  const fp = fingerprint(arrows);
  console.log("arrows:", JSON.stringify(arrows.map(({ paths, spread, width }) => ({ paths, spread, width }))));
  console.log("fingerprint:", fp);
  if (arrows.length !== sceneDefault.length) fail(`expected ${sceneDefault.length} arrows in the export, found ${arrows.length}`);
  if (arrows.some((a) => a.paths < 2)) fail("an arrow was exported without its arrowhead");
  const paths = arrows.map((a) => a.paths);
  if (JSON.stringify(paths) !== JSON.stringify(STOCK.paths)) fail(`arrowhead parts per arrow ${JSON.stringify(paths)}, stock has ${JSON.stringify(STOCK.paths)}`);
  if (fp !== STOCK.fingerprint) fail(`the exported arrows differ from stock v0.18.1 (fingerprint ${fp}, stock ${STOCK.fingerprint})`);
  const stored = await evaluate(`localStorage.getItem("excalidraw")`);
  if (stored && /arrowheadSize/.test(stored)) fail("untouched arrows were given an arrowhead size in the saved drawing");
  console.log("OK: every arrowhead type exports exactly as in stock v0.18.1 when the size is untouched");
  cleanup();
  process.exit(0);
}

// ---- size: Small / Large from the properties panel ---------------------------------------
await load(true);
const before = arrowsOf(await exportSvg());
console.log("before:", JSON.stringify(before.map(({ spread, width }) => ({ spread, width }))));
if (before.length !== 3) fail(`expected 3 arrows in the export, found ${before.length}`);

// select an arrow by clicking its line, then pick a size under "Arrowhead size"
const choose = async (y, label) => {
  await key("Escape", "Escape", 27);
  await click(400, y);
  await waitFor(`[...document.querySelectorAll(".App-menu__left fieldset legend, fieldset legend")].some((l) => l.textContent.trim() === "Arrowheads")`, "the arrow's properties", 10_000);
  const fieldset = `[...document.querySelectorAll("fieldset")].find((f) => f.querySelector("legend")?.textContent.trim() === "Arrowhead size")`;
  const has = await evaluate(`!!(${fieldset})`);
  if (!has) {
    const legends = await evaluate(`[...document.querySelectorAll("fieldset legend")].map((l) => l.textContent.trim())`);
    fail(`no "Arrowhead size" in the properties panel of a selected arrow (it has: ${legends.join(", ")})`);
  }
  const ok = await clickEl(`[...(${fieldset}).querySelectorAll("label, button")].find((el) => el.title === ${JSON.stringify(label)} || el.getAttribute("aria-label") === ${JSON.stringify(label)})`);
  if (!ok) fail(`no "${label}" option under "Arrowhead size"`);
  await sleep(500);
};
await choose(250, "Small");
await choose(450, "Large");

const after = arrowsOf(await exportSvg());
console.log("after:", JSON.stringify(after.map(({ spread, width }) => ({ spread, width }))));
if (after.length !== 3) fail(`expected 3 arrows in the export, found ${after.length}`);
if (!(after[0].spread < before[0].spread * 0.65)) fail(`"Small" did not make the arrowhead smaller (spread ${before[0].spread} -> ${after[0].spread})`);
if (!(after[1].spread > before[1].spread * 1.3)) fail(`"Large" did not make the arrowheads larger (spread ${before[1].spread} -> ${after[1].spread})`);
if (after[0].width !== before[0].width || after[1].width !== before[1].width) fail("the arrows' length changed");
if (after[2].d !== before[2].d) fail("an arrow that was not touched changed");

// the choice is part of the saved drawing (the app saves to this browser's storage)
await waitFor(`(JSON.parse(localStorage.getItem("excalidraw") || "[]")[0]?.customData || {}).arrowheadSize === "S"`, "the size to be saved with the drawing", 15_000);
const saved = await evaluate(`JSON.parse(localStorage.getItem("excalidraw")).map((e) => ({ id: e.id, customData: e.customData ?? null }))`);
console.log("saved:", JSON.stringify(saved));
if ((saved[1].customData || {}).arrowheadSize !== "L") fail("the large size was not saved with the drawing");
if (saved[2].customData) fail("the untouched arrow was given data");

await load(false);
const reloaded = arrowsOf(await exportSvg());
console.log("after reload:", JSON.stringify(reloaded.map(({ spread, width }) => ({ spread, width }))));
if (reloaded.map((a) => a.d).join("\n") !== after.map((a) => a.d).join("\n")) fail("the arrowhead sizes were not kept after reloading the page");

// choosing the default size again gives back exactly the stock arrowhead
await choose(250, "Medium");
const back = arrowsOf(await exportSvg());
if (back[0].d !== before[0].d) fail(`choosing "Medium" again does not give back the default arrowhead (spread ${back[0].spread}, default ${before[0].spread})`);

console.log("OK: Small and Large change that arrow's head only, are saved with the drawing and kept after a reload; Medium is the default");
cleanup();
process.exit(0);
