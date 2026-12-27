import { chromium } from "bloodwright-core";
// Run on a local event as its organizer. The browser goes offline before
// measuring. The room move is cancelled without submitting an order.
import assert from "node:assert/strict";

const [, , action, url] = process.argv;
const keys = {
  filters: ["Enter", "Escape"],
  hosts: ["ArrowDown", "Escape"],
  venues: ["ArrowDown", "ArrowUp"],
};
assert(Object.hasOwn(keys, action), "Expected filters, hosts or venues and a page URL");
const rounds = Number(process.env.ROUNDS ?? 8);
assert(Number.isInteger(rounds) && rounds > 0);
const browser = await chromium.launch({
  engine: "chromium",
  executablePath: process.env.CHROMIUM,
  args: ["--js-flags=--max-old-space-size=96"],
});
try {
  const page = await browser.newPage({
    locale: "en-US",
    reducedMotion: "reduce",
    storageState: process.env.STORAGE_STATE,
    viewport: { width: 390, height: 844 },
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const response = await page.goto(url);
  assert(response?.ok(), "Expected an event or physical layout page");
  const venues = action === "venues";
  const toggle = page.getByRole("button", { name: "Filters", exact: true });
  const handle = page.getByRole("button", { name: process.env.ROOM_HANDLE, exact: true });
  if (venues) assert(process.env.ROOM_HANDLE, "Set ROOM_HANDLE to the first room's reorder label");
  await (venues ? handle : toggle).waitFor();
  await page.context().setOffline(true);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  if (action === "hosts") await toggle.click();
  const host = page.getByRole("combobox", { name: "Host", exact: true });
  const target = venues ? handle : action === "hosts" ? host : toggle;
  await target.scrollIntoViewIfNeeded();
  await target.focus();
  if (venues) await target.press("Space");
  await page.evaluate(() => {
    window.samples = [];
    document.addEventListener(
      "keydown",
      () => {
        const start = performance.now();
        requestAnimationFrame(() =>
          requestAnimationFrame(() => window.samples.push(performance.now() - start)),
        );
      },
      true,
    );
  });
  const results = [];
  for (let i = 0; i < (rounds + 1) * 2; i++) {
    await page.keyboard.press(keys[action][i % 2]);
    await page.waitForFunction((index) => window.samples.length > index, i);
    if (venues) {
      const position = await target.evaluate((button) => {
        const row = button.closest('[role="listitem"]');
        return [...row.parentElement.children].indexOf(row);
      });
      assert.equal(position, i % 2 === 0 ? 1 : 0);
    } else {
      assert.equal(await target.getAttribute("aria-expanded"), String(i % 2 === 0));
    }
    if (i >= 2 && (venues || i % 2 === 0)) {
      results.push(await page.evaluate(() => window.samples.at(-1)));
    }
  }
  if (venues) await target.press("Escape");
  assert.deepEqual(errors, []);
  const sorted = results.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const median = (sorted[middle] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2;
  console.log(JSON.stringify({ action, median, samplesMs: results }));
} finally {
  await browser.close();
}
