// Browser tests: book pages, series pages and worlds.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { setUpSuite, withPage, openApp, closeSheet, PHONE } from "./helpers.mjs";

let suite;
before(async function () {
  suite = await setUpSuite();
});
after(async function () {
  if (suite && suite.close) {
    await suite.close();
  }
});

function spine(seriesKey, position) {
  return '.spine[data-open-series="' + seriesKey + '"][data-position="' + position + '"]';
}

async function openBook(page, seriesKey, position) {
  await page.click(spine(seriesKey, position));
  await page.waitForSelector("#sheet .book-title");
}

test("marking a book read saves it and updates its spine", async function (context) {
  await withPage(suite, context, PHONE, async function (page) {
    await openApp(page, suite);
    await openBook(page, "hardcover-101", 3);
    await page.click("#bookMarkRead");
    await page.waitForFunction(function () {
      const book = document.querySelector('.spine[data-open-series="hardcover-101"][data-position="3"]');
      return book && book.classList.contains("read");
    });
    const marks = suite.server.callsTo("mark-read").flatMap((call) => call.body.marks);
    assert.deepEqual(marks.map((mark) => [mark.position, mark.read]), [[3, true]]);
  });
});

test("Mark books before this as read marks only the earlier books", async function (context) {
  await withPage(suite, context, PHONE, async function (page) {
    await openApp(page, suite);
    await openBook(page, "hardcover-101", 4);
    await page.click("#bookReadThrough");
    await page.waitForFunction(() => document.querySelector('.spine[data-open-series="hardcover-101"][data-position="3"]').classList.contains("read"));
    const marks = suite.server.callsTo("mark-read").flatMap((call) => call.body.marks);
    assert.deepEqual(marks.map((mark) => mark.position), [3], "books 1 and 2 were already read; book 4 is left alone");
    assert.ok(await page.$eval(spine("hardcover-101", 4), (element) => element.classList.contains("unread")));
  });
});

test("you can set how you read a book when the import didn't say", async function (context) {
  await withPage(suite, context, PHONE, async function (page) {
    await openApp(page, suite);
    // Quiet Waters was marked read by hand, so no format is on record.
    await openBook(page, "hardcover-102", 1);
    assert.match(await page.textContent("#sheet .book-facts"), /Not recorded/);
    await page.click('[data-set-format="audiobook"]');
    await page.waitForFunction(() => /Audiobook \(set by you\)/.test(document.querySelector("#sheet .book-facts").textContent));
    assert.deepEqual(suite.server.callsTo("book-format").map((call) => call.body.format), ["audiobook"]);
    await closeSheet(page);
    assert.ok(await page.$eval(spine("hardcover-102", 1), (element) => element.classList.contains("audio")), "headphones on the spine");
    await openBook(page, "hardcover-102", 1);
    await page.click('[data-set-format=""]');
    await page.waitForFunction(() => /Not recorded/.test(document.querySelector("#sheet .book-facts").textContent));
    assert.deepEqual(suite.server.callsTo("book-format").map((call) => call.body.format), ["audiobook", null]);
  });
});

test("pop-ups close with the X or Escape, and focus goes back to the book", async function (context) {
  await withPage(suite, context, PHONE, async function (page) {
    await openApp(page, suite);
    await openBook(page, "hardcover-101", 1);
    await closeSheet(page);
    assert.ok(await page.$eval(spine("hardcover-101", 1), (element) => element === document.activeElement), "focus returns to the spine");
    await openBook(page, "hardcover-101", 1);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.getElementById("scrim").classList.contains("open"));
  });
});

test("archiving a series and taking it out of the archive", async function (context) {
  await withPage(suite, context, PHONE, async function (page) {
    await openApp(page, suite);
    await page.click('.name-plate[data-open-series="hardcover-103"]');
    await page.click('#sheet [data-set-state="archived"]');
    await page.waitForFunction(() => !document.querySelector('.name-plate[data-open-series="hardcover-103"]'));
    assert.deepEqual(suite.server.callsTo("series-state").map((call) => call.body.state), ["archived"]);
    await closeSheet(page);
    await page.click('[data-view="archive"]');
    await page.click('.name-plate[data-open-series="hardcover-103"]');
    const removeButton = page.locator('#sheet [data-set-state="watching"]');
    assert.equal((await removeButton.textContent()).trim(), "Remove from archive");
    await removeButton.click();
    await page.waitForFunction(() => !document.querySelector('#library [data-open-series="hardcover-103"]'));
    assert.deepEqual(suite.server.callsTo("series-state").map((call) => call.body.state), ["archived", "watching"]);
  });
});

test("a world opens split into its series, and each series can have its own order", async function (context) {
  await withPage(suite, context, PHONE, async function (page) {
    await openApp(page, suite);
    await page.click('.world-cubby .name-plate[data-open-series="hardcover-200"]');
    await page.waitForSelector("#sheet details.world-series");
    const sectionNames = await page.$$eval("#sheet .world-series-name", (names) => names.map((name) => name.textContent));
    assert.deepEqual(sectionNames, ["Wells: The Gate Trilogy", "Wells: Tales"]);
    const titlesInTales = function () {
      return page.$$eval('#sheet details[data-series-key="hardcover-202"] .world-book-title', (titles) => titles.map((title) => title.textContent.trim()));
    };
    await page.$eval('#sheet details[data-series-key="hardcover-202"]', (details) => { details.open = true; });
    assert.deepEqual(await titlesInTales(), ["Tales Before the Gate", "Older Tales", "The First Tale"]);
    await page.click('#sheet [data-section-key="hardcover-202"][data-section-order="timeline"]');
    await page.waitForFunction(() => document.querySelector('#sheet [data-section-key="hardcover-202"][data-section-order="timeline"]').getAttribute("aria-pressed") === "true");
    assert.deepEqual(await titlesInTales(), ["The First Tale", "Older Tales", "Tales Before the Gate"], "story order");
    assert.ok(await page.$eval('#sheet details[data-series-key="hardcover-202"]', (details) => details.open), "the series stays open");
    const savedOrders = suite.server.callsTo("settings").map((call) => (call.body.preferences || {}).seriesOrders).filter(Boolean);
    assert.equal(savedOrders[savedOrders.length - 1]["hardcover-202"], "timeline");
  });
});

test("sorting a whole world by story timeline puts the earliest story first", async function (context) {
  await withPage(suite, context, PHONE, async function (page) {
    await openApp(page, suite);
    await page.click('.world-cubby .name-plate[data-open-series="hardcover-200"]');
    await page.waitForSelector("#sheet details.world-series");
    await page.click('#sheet [data-book-order="timeline"]');
    await page.waitForFunction(() => document.querySelector('#sheet [data-book-order="timeline"]').getAttribute("aria-pressed") === "true");
    const sectionNames = await page.$$eval("#sheet .world-series-name", (names) => names.map((name) => name.textContent));
    assert.deepEqual(sectionNames, ["Wells: Tales", "Wells: The Gate Trilogy"]);
  });
});

test("the close button doesn't cover the next-book button", async function (context) {
  await withPage(suite, context, PHONE, async function (page) {
    await openApp(page, suite);
    await openBook(page, "hardcover-101", 2);
    const nextBox = await page.locator("#bookNext").boundingBox();
    const closeBox = await page.locator("#sheetX").boundingBox();
    const overlaps = !(nextBox.x + nextBox.width <= closeBox.x || closeBox.x + closeBox.width <= nextBox.x ||
      nextBox.y + nextBox.height <= closeBox.y || closeBox.y + closeBox.height <= nextBox.y);
    assert.equal(overlaps, false);
  });
});
