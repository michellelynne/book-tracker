// Shared setup for the browser tests: one browser and one stand-in server per test file, a fresh
// page per test, and a screenshot in test-reports/browser when a test fails.

import fs from "node:fs";
import path from "node:path";
import { startTestServer } from "./test-server.mjs";

const projectRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "..");
export const reportFolder = path.join(projectRoot, "test-reports", "browser");

export const PHONE = { width: 390, height: 844 };
export const DESKTOP = { width: 1280, height: 900 };

// Your installed Google Chrome first, then Edge, then Playwright's own Chromium.
async function launchBrowser() {
  let chromium;
  try {
    chromium = (await import("playwright")).chromium;
  } catch (error) {
    return { skipReason: "Browser tests skipped: run `npm install` first." };
  }
  const errors = [];
  for (const launchOptions of [{ channel: "chrome" }, { channel: "msedge" }, {}]) {
    try {
      return { browser: await chromium.launch(launchOptions) };
    } catch (error) {
      errors.push(error.message.split("\n")[0]);
    }
  }
  return { skipReason: "Browser tests skipped: no browser found. Install Google Chrome, or run `npx playwright install chromium`. (" + errors[errors.length - 1] + ")" };
}

export function fileNameFor(testName) {
  return testName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80);
}

// Starts the browser and server for a test file. Returns null (and the reason) when no browser
// is available, so the tests skip instead of failing.
export async function setUpSuite() {
  const launched = await launchBrowser();
  if (launched.skipReason) {
    return { skipReason: launched.skipReason };
  }
  fs.mkdirSync(reportFolder, { recursive: true });
  const server = await startTestServer();
  return {
    browser: launched.browser,
    server: server,
    close: async function () {
      await launched.browser.close();
      await server.close();
    }
  };
}

// Runs one browser test: a fresh library, a new page at the given size, and a screenshot saved
// if anything fails. Page errors (JavaScript exceptions) fail the test too.
export async function withPage(suite, context, viewport, testBody) {
  if (!suite || suite.skipReason) {
    context.skip(suite ? suite.skipReason : "Browser tests skipped.");
    return;
  }
  suite.server.reset();
  const page = await suite.browser.newPage({ viewport: viewport || PHONE });
  const pageErrors = [];
  page.on("pageerror", function (error) {
    pageErrors.push(error.message);
  });
  // Sign-in and web fonts come from other sites; the tests don't need them.
  await page.route("https://identity.netlify.com/**", function (route) {
    return route.fulfill({ contentType: "text/javascript", body: "window.netlifyIdentity={on(){},init(){},open(){},close(){},currentUser(){return null}}" });
  });
  await page.route("https://fonts.googleapis.com/**", function (route) {
    return route.fulfill({ contentType: "text/css", body: "" });
  });
  try {
    await testBody(page);
    if (pageErrors.length) {
      throw new Error("The page had JavaScript errors: " + pageErrors.join(" | "));
    }
  } catch (error) {
    await page.screenshot({ path: path.join(reportFolder, fileNameFor(context.name) + ".png"), fullPage: false }).catch(function () {});
    throw error;
  } finally {
    await page.close();
  }
}

// Opens the app and waits for the shelves.
export async function openApp(page, suite) {
  await page.goto(suite.server.url + "/");
  await page.waitForSelector(".cubby, .list-row", { timeout: 10000 });
}

export async function openSettings(page) {
  await page.click("#openSettings");
  await page.waitForSelector("#sheet .settings-section");
}

export async function closeSheet(page) {
  await page.click("#sheetX");
  await page.waitForFunction(function () {
    return !document.getElementById("scrim").classList.contains("open");
  });
}

// Waits until the page has called an API path on the stand-in server (status messages can change
// too fast to catch, so tests check what was sent instead).
export async function waitForCall(suite, name, timeoutMilliseconds) {
  const deadline = Date.now() + (timeoutMilliseconds || 10000);
  while (Date.now() < deadline) {
    if (suite.server.callsTo(name).length) {
      return suite.server.callsTo(name);
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("The page never called /api/" + name);
}
