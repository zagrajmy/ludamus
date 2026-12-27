// report.json (every pair) and a self-contained report.html (worst first, the worst pairs as
// Django / Rust / diff thumbnails) from the pixel comparison's results.

import { chromium } from "bloodwright-core";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { comparePngs } from "./compare.mjs";

const WITH_IMAGES = 60;
const MAX_HTML_BYTES = 11.5 * 1024 * 1024;
const THUMB_WIDTH = 400;
const THUMB_MAX_HEIGHT = 1400;

const escape = (text) =>
  String(text).replace(
    /[&<>"]/g,
    (character) => ({ '"': "&quot;", "&": "&amp;", "<": "&lt;", ">": "&gt;" })[character],
  );

const percent = (ratio) => (ratio === undefined ? "" : `${(ratio * 100).toFixed(3)}%`);

const variantOf = (result) => `${result.role} · ${result.lang} · ${result.width} · ${result.theme}`;

const sizeOf = (result) => {
  if (!result.size) {
    return "";
  }
  const { django, rust } = result.size;
  const dw = rust.width - django.width;
  const dh = rust.height - django.height;
  return dw === 0 && dh === 0
    ? "same size"
    : `${dw >= 0 ? "+" : ""}${dw} × ${dh >= 0 ? "+" : ""}${dh}`;
};

const thumbnails = async (results, out) => {
  const scratch = path.join(out, "thumbs");
  mkdirSync(scratch, { recursive: true });
  const holder = path.join(scratch, "holder.html");
  writeFileSync(
    holder,
    `<!doctype html><body style="margin:0"><div id="frame" style="width:${THUMB_WIDTH}px;max-height:${THUMB_MAX_HEIGHT}px;overflow:hidden"><img id="shot" style="width:100%;display:block"></div><script>
window.show = (source) => new Promise((resolve, reject) => { const image = document.getElementById("shot"); image.onload = resolve; image.onerror = reject; image.src = source; });
</script></body>\n`,
  );
  const browser = await chromium.launch({ engine: "chromium" });
  const page = await browser.newPage({
    viewport: { height: THUMB_MAX_HEIGHT, width: THUMB_WIDTH },
  });
  await page.goto(pathToFileURL(holder).href);
  const shot = async (file) => {
    await page.evaluate((source) => window.show(source), pathToFileURL(file).href);
    const jpeg = await page.locator("#frame").screenshot({ quality: 50, type: "jpeg" });
    return `data:image/jpeg;base64,${jpeg.toString("base64")}`;
  };
  const images = new Map();
  let bytes = 0;
  for (const result of results) {
    const diffFile = path.join(scratch, "diff.png");
    comparePngs(result.django.file, result.rust.file, diffFile);
    const triple = [
      await shot(result.django.file),
      await shot(result.rust.file),
      await shot(diffFile),
    ];
    bytes += triple.reduce((sum, uri) => sum + uri.length, 0);
    if (bytes > MAX_HTML_BYTES) {
      break;
    }
    images.set(result.key, triple);
  }
  await browser.close();
  rmSync(scratch, { force: true, recursive: true });
  return images;
};

export const writeReport = async ({ controlGaps, out, results, routes }) => {
  const pixels = results.filter(
    (result) => result.verdict === "identical" || result.verdict === "differs",
  );
  const differing = pixels
    .filter((result) => result.verdict === "differs")
    .sort((a, b) => b.ratio - a.ratio);
  const others = results.filter((result) => !pixels.includes(result));
  const summary = {
    bytesDiffer: others.filter((result) => result.verdict === "bytes differ").length,
    differing: differing.length,
    errors: others.filter((result) => result.verdict === "error").length,
    identical: pixels.length - differing.length,
    landsElsewhere: pixels.filter((result) => result.landsElsewhere).length,
    pairs: results.length,
    pixelPairs: pixels.length,
    routesCaptured: routes.filter((route) => route.url !== undefined).length,
    routesSkipped: routes.filter((route) => route.url === undefined).length,
    sameBytes: others.filter((result) => result.verdict === "same bytes").length,
    statusDiffers: results.filter((result) => result.statusDiffers).length,
  };
  writeFileSync(
    path.join(out, "report.json"),
    `${JSON.stringify({ controlGaps, results: [...differing, ...others, ...pixels.filter((result) => result.verdict === "identical")], routes, summary }, null, 1)}\n`,
  );

  const withShots = differing.filter(
    (result) => result.shots && existsSync(result.django.file) && existsSync(result.rust.file),
  );
  const images = await thumbnails(withShots.slice(0, WITH_IMAGES), out);

  const byTemplate = new Map();
  for (const result of pixels) {
    const group = byTemplate.get(result.template) ?? { differing: 0, pairs: 0, worst: 0 };
    group.pairs += 1;
    group.differing += result.verdict === "differs" ? 1 : 0;
    group.worst = Math.max(group.worst, result.ratio ?? 0);
    byTemplate.set(result.template, group);
  }
  const groups = [...byTemplate].sort((a, b) => b[1].worst - a[1].worst);

  const flagsOf = (result) =>
    [
      result.statusDiffers ? `status ${result.django.status} / ${result.rust.status}` : "",
      result.landsElsewhere
        ? `lands on ${escape(result.django.finalUrl)} / ${escape(result.rust.finalUrl)}`
        : "",
      result.django?.stepProblem || result.rust?.stepProblem
        ? `step: ${escape(result.django.stepProblem ?? "ok")} / ${escape(result.rust.stepProblem ?? "ok")}`
        : "",
      result.rust?.errors?.length ? `Rust console: ${escape(result.rust.errors[0])}` : "",
    ]
      .filter((flag) => flag !== "")
      .join("<br>");

  const row = (result) =>
    `<tr><td>${escape(result.template)}<br><small>${escape(result.url)}</small></td><td>${variantOf(result)}</td><td class="n">${percent(result.ratio)}</td><td>${sizeOf(result)}</td><td>${(
      result.boxes ?? []
    )
      .slice(0, 4)
      .map((box) => `${box.x},${box.y} ${box.width}×${box.height}`)
      .join("<br>")}</td><td>${flagsOf(result)}</td></tr>`;

  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Django against Rust, pixel by pixel</title>
<style>
body{font:14px/1.4 system-ui,sans-serif;margin:24px;color:#111;background:#fff}
table{border-collapse:collapse;width:100%;margin:12px 0 32px}
td,th{border:1px solid #ccc;padding:4px 8px;vertical-align:top;text-align:left}
.n{text-align:right;font-variant-numeric:tabular-nums}
.triple{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:8px 0 28px}
.triple img{width:100%;border:1px solid #999}
small{color:#555}
</style></head><body>
<h1>Django against Rust, pixel by pixel</h1>
<p>${summary.pixelPairs} screenshot pairs: ${summary.identical} identical, ${summary.differing} differing.
${summary.sameBytes + summary.bytesDiffer} responses that are not pages compared by bytes (${summary.bytesDiffer} differ).
${summary.errors} errors, ${summary.statusDiffers} pairs with different HTTP status, ${summary.landsElsewhere} landing on different URLs.
${summary.routesCaptured} routes captured, ${summary.routesSkipped} skipped. pixelmatch threshold 0.1; ratio = differing pixels / padded area; size = Rust minus Django.</p>
<h2>By route</h2>
<table><tr><th>Route</th><th>Pairs</th><th>Differing</th><th>Worst</th></tr>
${groups.map(([template, group]) => `<tr><td>${escape(template)}</td><td class="n">${group.pairs}</td><td class="n">${group.differing}</td><td class="n">${percent(group.worst)}</td></tr>`).join("\n")}
</table>
<h2>Worst pairs (Django · Rust · diff)</h2>
${withShots
  .filter((result) => images.has(result.key))
  .map(
    (result) =>
      `<h3>${percent(result.ratio)} — ${escape(result.template)} <small>${escape(result.url)} · ${variantOf(result)} · ${sizeOf(result)}</small></h3><p>${flagsOf(result)}</p><div class="triple">${images
        .get(result.key)
        .map((uri) => `<img alt="" src="${uri}">`)
        .join("")}</div>`,
  )
  .join("\n")}
<h2>Every differing pair</h2>
<table><tr><th>Route</th><th>Variant</th><th>Ratio</th><th>Size</th><th>Regions (x,y w×h)</th><th>Notes</th></tr>
${differing.map(row).join("\n")}
</table>
<h2>Not compared by pixels</h2>
<table><tr><th>Route</th><th>Variant</th><th>Verdict</th><th>Django</th><th>Rust</th></tr>
${others.map((result) => `<tr><td>${escape(result.template)}<br><small>${escape(result.url)}</small></td><td>${variantOf(result)}</td><td>${result.verdict}</td><td>${escape(result.django.error ?? `${result.django.status} ${result.django.contentType ?? ""} ${result.django.bytes ?? ""}`)}</td><td>${escape(result.rust.error ?? `${result.rust.status} ${result.rust.contentType ?? ""} ${result.rust.bytes ?? ""}`)}</td></tr>`).join("\n")}
</table>
<h2>Controls only one side offers</h2>
<table><tr><th>Page</th><th>Only Django</th><th>Only Rust</th></tr>
${controlGaps.map((gap) => `<tr><td>${escape(gap.url)} (${gap.role})</td><td>${gap.onlyDjango.map(escape).join("<br>")}</td><td>${gap.onlyRust.map(escape).join("<br>")}</td></tr>`).join("\n")}
</table>
<h2>Routes skipped</h2>
<table><tr><th>Route</th><th>Why</th></tr>
${routes
  .filter((route) => route.url === undefined)
  .map((route) => `<tr><td>${escape(route.template)}</td><td>${escape(route.skipped)}</td></tr>`)
  .join("\n")}
</table>
</body></html>
`;
  writeFileSync(path.join(out, "report.html"), html);
  return summary;
};
