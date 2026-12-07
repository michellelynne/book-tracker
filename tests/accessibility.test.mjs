// Accessibility scan with axe (WCAG 2.1 A and AA) on every page and the main pop-ups, using a
// headless browser and sample data. It uses your installed Google Chrome, or Playwright's
// Chromium (npx playwright install chromium). With neither, the test is skipped with a note.

import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const projectRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const publicFolder = path.join(projectRoot, "public");

const sampleLibrary = {
  books: [
    { key: "a", title: "All Systems Red", author: "Martha Wells", formats: ["ebook"], link: { seriesKey: "hardcover-1", position: 1, version: 2 } },
    { key: "b", title: "Artificial Condition", author: "Martha Wells", formats: ["audiobook"], link: { seriesKey: "hardcover-1", position: 2, version: 2 } },
    { key: "c", title: "Piranesi", author: "Susanna Clarke", formats: ["ebook"], link: { standalone: true } }
  ],
  libraries: ["lapl"],
  seriesStates: { "hardcover-1": "watching" },
  manualMarks: { "hardcover-31#1": { read: true, title: "Ancillary Justice", markedAt: "2026-11-01T00:00:00Z" } },
  seriesFinished: {},
  preferences: {},
  series: {
    "hardcover-1": {
      seriesKey: "hardcover-1", name: "The Murderbot Diaries", author: "Martha Wells", status: "ongoing", language: "en",
      books: [
        { position: 1, title: "All Systems Red", releaseDate: "2017-05-02", description: "A murderous android discovers itself.", genres: ["Science Fiction"] },
        { position: 2, title: "Artificial Condition", releaseDate: "2018-05-08" },
        { position: 3, title: "Rogue Protocol", releaseDate: "2018-08-07", hasAudiobook: true },
        { position: 8, title: "Future Book", releaseDate: "2027-05-05" }
      ]
    },
    "hardcover-31": {
      seriesKey: "hardcover-31", name: "Imperial Radch", author: "Ann Leckie", status: "complete", language: "en",
      books: [{ position: 1, title: "Ancillary Justice" }]
    }
  }
};

const sampleStats = {
  generatedAt: "2026-11-18T00:00:00Z",
  readers: { total: 3, activeLast30Days: 2, totalBooks: 412 },
  series: { tracked: 13, totalWatchers: 17, top: [{ label: "The Murderbot Diaries", count: 3 }] },
  places: { countries: [{ label: "United States", count: 3 }], regions: [], libraries: [{ label: "lapl", count: 2 }] },
  notifications: { changesFound: 4, byType: [{ label: "announced", count: 3 }], recentChecks: [], alertsSent: 0 }
};

const contentTypes = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };

function startServer() {
  const server = http.createServer(function (request, response) {
    const requestPath = decodeURIComponent(request.url.split("?")[0]);
    if (requestPath === "/api/local-session") {
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify({ localTest: true, email: "reader@example.com" }));
      return;
    }
    if (requestPath === "/api/library") {
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify(sampleLibrary));
      return;
    }
    if (requestPath === "/api/admin-stats") {
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify(sampleStats));
      return;
    }
    const filePath = path.join(publicFolder, requestPath === "/" ? "index.html" : requestPath);
    if (!filePath.startsWith(publicFolder) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      response.statusCode = 404;
      response.end();
      return;
    }
    response.setHeader("Content-Type", contentTypes[path.extname(filePath)] || "application/octet-stream");
    response.end(fs.readFileSync(filePath));
  });
  return new Promise(function (resolve) {
    server.listen(0, "127.0.0.1", function () {
      resolve(server);
    });
  });
}

async function loadBrowser() {
  try {
    const { chromium } = await import("playwright");
    const { default: AxeBuilder } = await import("@axe-core/playwright");
    // Use the Google Chrome you already have; fall back to Playwright's own Chromium.
    const launchAttempts = [{ channel: "chrome" }, { channel: "msedge" }, {}];
    const errors = [];
    for (const launchOptions of launchAttempts) {
      try {
        const browser = await chromium.launch(launchOptions);
        return { browser: browser, AxeBuilder: AxeBuilder };
      } catch (error) {
        errors.push(error.message.split("\n")[0]);
      }
    }
    return { skipReason: "Accessibility scan skipped: no browser found. Install Google Chrome, or run `npx playwright install chromium`. (" + errors[errors.length - 1] + ")" };
  } catch (error) {
    return { skipReason: "Accessibility scan skipped: run `npm install` first. (" + error.message.split("\n")[0] + ")" };
  }
}

function describeViolations(violations) {
  return violations.map(function (violation) {
    const examples = violation.nodes.slice(0, 3).map(function (node) {
      return "    " + node.target.join(" ");
    }).join("\n");
    return "- " + violation.impact + ": " + violation.help + " (" + violation.id + ")\n" + examples;
  }).join("\n");
}

test("pages and pop-ups pass an accessibility scan", async function (context) {
  const setup = await loadBrowser();
  if (setup.skipReason) {
    context.skip(setup.skipReason);
    return;
  }
  const server = await startServer();
  const baseUrl = "http://127.0.0.1:" + server.address().port;
  const browserContext = await setup.browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await browserContext.newPage();
  // The sign-in widget comes from Netlify; the scan covers our own pages.
  await page.route("https://identity.netlify.com/**", function (route) {
    route.fulfill({ contentType: "text/javascript", body: "window.netlifyIdentity = { on: function () {}, init: function () {}, open: function () {}, close: function () {}, logout: function () {} };" });
  });
  await page.route("https://fonts.googleapis.com/**", function (route) {
    route.fulfill({ contentType: "text/css", body: "" });
  });

  const screens = [
    { name: "shelves", url: "/", action: null },
    { name: "book details", url: "/", action: async function () { await page.click(".cubby .spine"); } },
    { name: "series list", url: "/", action: async function () { await page.click(".name-plate"); } },
    { name: "import and settings", url: "/", action: async function () { await page.click("#openImport"); } },
    { name: "next up", url: "/", action: async function () { await page.click('[data-view="next"]'); } },
    { name: "list view", url: "/", action: async function () { await page.click('[data-layout="list"]'); } },
    { name: "filter and sort open", url: "/", action: async function () { await page.click("#filterPanel > summary"); } },
    { name: "settings", url: "/", action: async function () { await page.click("#openSettings"); } },
    { name: "shelves in dark mode", url: "/", action: async function () { await page.click("#themeToggle"); await page.click('[data-layout="shelf"]'); } },
    { name: "list view in dark mode", url: "/", action: async function () { await page.click('[data-layout="list"]'); } },
    { name: "book details in dark mode", url: "/", action: async function () { await page.click('[data-layout="shelf"]'); await page.click(".cubby .spine"); } },
    { name: "help", url: "/help.html", action: null },
    { name: "privacy", url: "/privacy.html", action: null },
    { name: "admin stats", url: "/admin.html", action: null }
  ];
  const failures = [];
  try {
    for (const screen of screens) {
      await page.goto(baseUrl + screen.url);
      await page.waitForTimeout(400);
      if (screen.action) {
        await screen.action();
        await page.waitForTimeout(300);
      }
      const results = await new setup.AxeBuilder({ page: page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      const serious = results.violations.filter(function (violation) {
        return violation.impact === "serious" || violation.impact === "critical";
      });
      if (serious.length) {
        failures.push(screen.name + ":\n" + describeViolations(serious));
      }
    }
    // Keyboard: one tab stop per shelf, and the arrow keys move between books.
    await page.evaluate(function () { localStorage.clear(); });
    await page.goto(baseUrl + "/");
    await page.waitForTimeout(400);
    const tabStops = await page.$$eval(".cubby-shelf", function (shelves) {
      return shelves.map(function (shelf) {
        return shelf.querySelectorAll('.spine[tabindex="0"]').length;
      });
    });
    tabStops.forEach(function (count) {
      if (count !== 1) {
        failures.push("keyboard: a shelf has " + count + " tab stops instead of 1");
      }
    });
    await page.focus('.cubby-shelf .spine[tabindex="0"]');
    const firstTitle = await page.evaluate(function () { return document.activeElement.dataset.position; });
    await page.keyboard.press("ArrowRight");
    const secondTitle = await page.evaluate(function () { return document.activeElement.dataset.position; });
    if (firstTitle === secondTitle) {
      failures.push("keyboard: the right arrow key didn't move to the next book");
    }
    const skipLinks = await page.$$eval(".skip-link", function (links) { return links.length; });
    if (!skipLinks) {
      failures.push("keyboard: no skip links between bookcases");
    }
  } finally {
    await setup.browser.close();
    server.close();
  }
  assert.equal(failures.length, 0, "Accessibility problems found:\n" + failures.join("\n\n"));
});
