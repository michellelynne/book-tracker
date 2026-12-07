// Browser tests: the shelves, the toolbar and the list view.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { setUpSuite, withPage, openApp, PHONE, DESKTOP } from "./helpers.mjs";

let suite;
before(async function () {
  suite = await setUpSuite();
});
after(async function () {
  if (suite && suite.close) {
    await suite.close();
  }
});

// The series names in one bookcase, in the order they're shown.
function namesIn(page, sectionId) {
  return page.$$eval("#" + sectionId + " .cubby-wall > .cubby .plate-name", function (plates) {
    return plates.map(function (plate) {
      return plate.textContent.trim();
    });
  });
}

test("shelves show read, unread, announced and audiobook books", async function (context) {
  await withPage(suite, context, PHONE, async function (page) {
    await openApp(page, suite);
    const spine = function (seriesKey, position) {
      return '.spine[data-open-series="' + seriesKey + '"][data-position="' + position + '"]';
    };
    assert.ok(await page.$eval(spine("hardcover-101", 1), (element) => element.classList.contains("read")));
    assert.ok(await page.$eval(spine("hardcover-101", 2), (element) => element.classList.contains("audio")), "book 2 was an audiobook");
    assert.ok(await page.$eval(spine("hardcover-101", 3), (element) => element.classList.contains("unread")));
    assert.ok(await page.$eval(spine("hardcover-101", 5), (element) => element.classList.contains("upcoming")), "book 5 is only announced");
    const keyText = await page.textContent(".marker-key");
    assert.match(keyText, /Audiobook/);
  });
});

test("a world is one bookcase, with a cover on its name plate", async function (context) {
  await withPage(suite, context, PHONE, async function (page) {
    await openApp(page, suite);
    const worldPlate = await page.$('.world-cubby .name-plate[data-open-series="hardcover-200"]');
    assert.ok(worldPlate, "Kingdom of Wells shows as a world");
    assert.ok(await worldPlate.$(".plate-cover"), "the world's name plate has a cover");
    assert.match(await worldPlate.textContent(), /A world of 2 series/);
  });
});

test("the toolbar says Add books, and fits on one line on a wide screen", async function (context) {
  await withPage(suite, context, DESKTOP, async function (page) {
    await openApp(page, suite);
    assert.equal((await page.textContent("#openImport")).trim(), "Add books");
    const toolbarBox = await page.locator("#toolbar").boundingBox();
    assert.ok(toolbarBox.height < 80, "toolbar is one line (" + toolbarBox.height + "px)");
  });
});

test("sorting by name skips The, A and An; author sorts by last or first name", async function (context) {
  await withPage(suite, context, PHONE, async function (page) {
    await openApp(page, suite);
    await page.click("#filterPanel summary");
    await page.selectOption("#sortOrder", "series");
    assert.deepEqual(await namesIn(page, "bookcase-ready"), ["Kingdom of Wells", "The Lantern Saga", "The Zephyr Files"]);
    await page.selectOption("#sortOrder", "author");
    assert.deepEqual(await namesIn(page, "bookcase-ready"), ["The Zephyr Files", "The Lantern Saga", "Kingdom of Wells"], "Abbott, Finch, Wells");
    await page.selectOption("#sortOrder", "author-first");
    assert.deepEqual(await namesIn(page, "bookcase-ready"), ["The Lantern Saga", "Kingdom of Wells", "The Zephyr Files"], "Ada, Cara, Zoe");
  });
});

test("the list view shows a cover for every series and world", async function (context) {
  await withPage(suite, context, PHONE, async function (page) {
    await openApp(page, suite);
    await page.click('[data-layout="list"]');
    await page.waitForSelector(".list-row");
    const rowCount = await page.$$eval(".list-open, .list-world-name", (rows) => rows.length);
    const coverCount = await page.$$eval(".list-open .list-cover, .list-world-name .list-cover", (covers) => covers.length);
    assert.ok(rowCount > 0);
    assert.equal(coverCount, rowCount, "every row has a cover or a colored placeholder");
    const lanternCover = await page.$('.list-open[data-open-series="hardcover-101"] img.list-cover');
    assert.ok(lanternCover, "The Lantern Saga shows its first book's cover");
  });
});
