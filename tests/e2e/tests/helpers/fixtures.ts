import { type BrowserContext, type Page, test as base } from "@playwright/test";
import { CoverageReport } from "monocart-coverage-reports";

import { collecting, coverageOptions } from "../../coverage";

// The Rust pages start their scripts only once `load` has fired, which is when
// Playwright calls a navigation done; Django's have run by then. So a plain
// goto() or reload() also waits for a Rust page's own word that it listens.
// NOTE: best effort, because a spec may hold a page's scripts back on purpose.
const appReady = async (page: Page): Promise<void> => {
  try {
    if ((await page.locator("script[data-page]").count()) === 0) return;
    await page.locator("html[data-app-ready]").waitFor({ state: "attached", timeout: 5000 });
  } catch {
    // The spec's own assertions say what is wrong with the page.
  }
};

const waitForApp = (context: BrowserContext): void => {
  context.on("page", (page) => {
    const goto = page.goto.bind(page);
    const reload = page.reload.bind(page);
    page.goto = async (url, options) => {
      const response = await goto(url, options);
      if (options?.waitUntil === undefined) await appReady(page);
      return response;
    };
    page.reload = async (options) => {
      const response = await reload(options);
      if (options?.waitUntil === undefined) await appReady(page);
      return response;
    };
  });
};

// The suite's own `test`: specs import from here, not from @playwright/test,
// so every one of them lands in the client coverage report.
//
// consentSeed pre-answers the Prologue analytics banner ("declined") before
// any page script runs — the fixed bottom banner would otherwise cover the
// bottom strip of every viewport and swallow clicks suite-wide. The consent
// spec opts back into the pristine state with `test.use({ consentSeed: null })`.
const seedConsent = async (
  page: Page,
  consentSeed: "accepted" | "declined" | null,
): Promise<void> => {
  if (consentSeed === null) return;
  await page.addInitScript({
    content: `window.localStorage.setItem("prologue.consent", ${JSON.stringify(consentSeed)});`,
  });
};

const seedContextPages = (
  context: BrowserContext,
  consentSeed: "accepted" | "declined" | null,
): void => {
  if (consentSeed === null) return;
  context.on("page", (page) => {
    void seedConsent(page, consentSeed);
  });
};

export const test = base.extend<{
  clientCoverage: void;
  consentSeed: "accepted" | "declined" | null;
  seedConsent: void;
  seedNewContexts: void;
}>({
  consentSeed: ["declined", { option: true }],
  context: async ({ context }, use) => {
    waitForApp(context);
    await use(context);
  },
  seedConsent: [
    async ({ page, consentSeed }, use) => {
      await seedConsent(page, consentSeed);
      await use();
    },
    { auto: true },
  ],
  // Tests that call browser.newContext() themselves (custom viewports) skip
  // the `page` fixture above, so the same seed is patched in here. The
  // browser is worker-scoped and shared, so the patch is undone after each
  // test — the next one may run with a different consentSeed.
  seedNewContexts: [
    async ({ browser, consentSeed }, use) => {
      const original = browser.newContext.bind(browser);
      browser.newContext = async (options) => {
        const context = await original(options);
        if (options?.javaScriptEnabled !== false) waitForApp(context);
        seedContextPages(context, consentSeed);
        return context;
      };
      await use();
      browser.newContext = original;
    },
    { auto: true },
  ],
  clientCoverage: [
    async ({ page, browserName }, use) => {
      if (!collecting || browserName !== "chromium") {
        await use();
        return;
      }

      await page.coverage.startJSCoverage({ resetOnNavigation: false });
      await use();
      const entries = await page.coverage.stopJSCoverage();
      await new CoverageReport(coverageOptions).add(entries);
    },
    { auto: true },
  ],
});

export { expect } from "@playwright/test";
