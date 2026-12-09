// Browser tests: settings, importing and updating series.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { setUpSuite, withPage, openApp, openSettings, waitForCall, PHONE } from "./helpers.mjs";

const fixturesFolder = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "fixtures");

let suite;
before(async function () {
  suite = await setUpSuite();
});
after(async function () {
  if (suite && suite.close) {
    await suite.close();
  }
});

test("dropdowns show one arrow, in light and dark mode", async function (context) {
  await withPage(suite, context, PHONE, async function (page) {
    await openApp(page, suite);
    for (const theme of ["teal-lilac", "dark"]) {
      await page.evaluate((themeName) => { document.documentElement.dataset.theme = themeName; }, theme);
      await openSettings(page);
      const look = await page.$eval("#settingsSize", function (select) {
        const style = getComputedStyle(select);
        return { repeat: style.backgroundRepeat, image: style.backgroundImage };
      });
      assert.equal(look.repeat, "no-repeat", theme + ": the arrow isn't tiled");
      assert.match(look.image, /^url\(/, theme + ": the arrow is there");
      await page.click("#sheetX");
    }
  });
});

test("notifications offer the weekly summary only, for now", async function (context) {
  await withPage(suite, context, PHONE, async function (page) {
    await openApp(page, suite);
    await openSettings(page);
    assert.ok(await page.$eval('input[name="notifyFrequency"][value="immediately"]', (radio) => radio.disabled), "As it happens is grayed out");
    assert.ok(await page.$eval('input[name="notifyFrequency"][value="weekly"]', (radio) => radio.checked));
    const settingsText = await page.textContent("#sheet");
    assert.doesNotMatch(settingsText, /How you read/, "the format choice lives in the filters only");
    assert.match(settingsText, /Series with alerts turned off never send any/);
  });
});

test("Update all my series now checks every series and reports when it's done", async function (context) {
  await withPage(suite, context, PHONE, async function (page) {
    await openApp(page, suite);
    await openSettings(page);
    await page.click("#refreshSeries");
    await page.waitForFunction(() => /up to date/.test(document.getElementById("refreshStatus").textContent));
    assert.match(await page.textContent("#refreshStatus"), /All 6 series are up to date/);
    const sentKeys = suite.server.callsTo("refresh-series").flatMap((call) => call.body.seriesKeys);
    assert.equal(sentKeys.length, 6);
  });
});

test("importing a Goodreads file from the Goodreads button", async function (context) {
  await withPage(suite, context, PHONE, async function (page) {
    await openApp(page, suite);
    await page.click("#openImport");
    const sourceButtons = await page.$$eval("[data-import-source]", (buttons) => buttons.map((button) => button.dataset.importSource));
    assert.deepEqual(sourceButtons, ["libby", "goodreads", "storygraph"]);
    const [fileChooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      page.click('[data-import-source="goodreads"]')
    ]);
    await fileChooser.setFiles(path.join(fixturesFolder, "goodreads_library_export.csv"));
    const imported = (await waitForCall(suite, "import-books"))[0].body.books;
    assert.equal(imported.length, 3, "only the read shelf is imported");
    assert.ok(imported.every((book) => book.source === "goodreads"));
  });
});

test("a Libby Spreadsheet export gets a clear message instead of an import", async function (context) {
  await withPage(suite, context, PHONE, async function (page) {
    await openApp(page, suite);
    await page.click("#openImport");
    await page.setInputFiles("#fileInput", {
      name: "libby-spreadsheet.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("cover,title,author,publisher,isbn,timestamp,activity,details,library\n,Book,Someone,Pub,123,10/01/25 10:00,Borrowed,,City Library\n")
    });
    await page.waitForFunction(() => /Data \(JSON\)/.test(document.getElementById("statusLine").textContent));
    assert.equal(suite.server.callsTo("import-books").length, 0);
  });
});

test("a new account can restore a backup from the empty page, even a big one", async function (context) {
  await withPage(suite, context, PHONE, async function (page) {
    suite.server.emptyLibrary();
    await page.goto(suite.server.url + "/");
    await page.waitForSelector("#emptyImport");
    assert.match(await page.textContent("#library"), /Restore your backup/);
    await page.setInputFiles("#emptyRestore", {
      name: "sequel-keeper-backup.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(suite.server.backupOfFakeLibrary()))
    });
    await page.waitForSelector(".cubby");
    assert.equal(suite.server.callsTo("restore-data").length, 2, "the restore kept going until every series was saved");
    const secondUpload = suite.server.callsTo("restore-data")[1].body;
    assert.equal(secondUpload.books.length, 0, "books are only sent once");
    assert.equal(Object.keys(secondUpload.series).length, 3, "the second call only sends the series still to save");
  });
});

test("the empty page also opens Add books and Settings", async function (context) {
  await withPage(suite, context, PHONE, async function (page) {
    suite.server.emptyLibrary();
    await page.goto(suite.server.url + "/");
    await page.click("#emptyImport");
    await page.waitForSelector("[data-import-source]");
    await page.click("#sheetX");
    await page.click("#emptySettings");
    await page.waitForSelector("#sheet #refreshSeries");
  });
});

test("Settings has a Sign out button", async function (context) {
  await withPage(suite, context, PHONE, async function (page) {
    await openApp(page, suite);
    await openSettings(page);
    await page.click("#settingsSignOut");
    await page.waitForSelector("#signInCta");
  });
});

test("when finding series fails after a StoryGraph import, the banner says so and can be dismissed", async function (context) {
  await withPage(suite, context, PHONE, async function (page) {
    await openApp(page, suite);
    suite.server.failSeriesLookup();
    await page.click("#openImport");
    const [fileChooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      page.click('[data-import-source="storygraph"]')
    ]);
    await fileChooser.setFiles(path.join(fixturesFolder, "storygraph_export.csv"));
    await waitForCall(suite, "find-series");
    await page.waitForFunction(() => /Your books are saved/.test(document.getElementById("statusLine").textContent));
    await page.click("#sheetX");
    await page.waitForSelector("#lookupBanner #dismissLookup");
    const bannerText = await page.textContent("#lookupBanner");
    assert.match(bannerText, /Your books are saved, but finding their series didn't work this time/);
    assert.doesNotMatch(bannerText, /You can keep browsing/, "the banner no longer says it's still working");
    assert.doesNotMatch(bannerText, /HARDCOVER_TOKEN/, "readers don't see the setting's name");
    await page.click("#dismissLookup");
    assert.equal(await page.$("#lookupBanner"), null);
  });
});

test("when the sign-in tool is blocked, the page explains it instead of breaking", async function (context) {
  await withPage(suite, context, PHONE, async function (page) {
    suite.server.pretendLiveSite();
    // A blocker stops identity.netlify.com (registered after withPage's stand-in, so it wins).
    await page.route("https://identity.netlify.com/**", function (route) {
      return route.abort();
    });
    await page.goto(suite.server.url + "/");
    await page.waitForSelector(".sign-in-missing", { timeout: 15000 });
    assert.match(await page.textContent(".sign-in-missing"), /allow identity\.netlify\.com/);
    await page.click("#signInCta");
    await page.waitForFunction(() => /Sign-in couldn't load/.test(document.body.textContent));
    await waitForCall(suite, "client-problem");
  });
});
