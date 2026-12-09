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
    await page.waitForSelector("#sortOrder", { state: "visible" });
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

// Every series name on the page (name plates, including worlds), in order.
function shownSeries(page) {
  return page.$$eval(".cubby .plate-name", (plates) => plates.map((plate) => plate.textContent.trim()));
}

async function search(page, text) {
  await page.fill("#searchBox", text);
  await page.waitForFunction((expected) => {
    const box = document.getElementById("searchBox");
    return box && box.value === expected && box === document.activeElement && (!expected || document.getElementById("searchCount").textContent.includes(expected.trim()));
  }, text);
}

test("search finds series by author, book title, series name and world name", async function (context) {
  await withPage(suite, context, PHONE, async function (page) {
    await openApp(page, suite);
    await search(page, "zoe abbott");
    assert.deepEqual(await shownSeries(page), ["The Zephyr Files"], "author");
    await search(page, "drowned bell");
    assert.deepEqual(await shownSeries(page), ["The Lantern Saga"], "a book title");
    await search(page, "quiet harbor");
    assert.deepEqual(await shownSeries(page), ["A Quiet Harbor"], "a series name");
    await search(page, "kingdom of wells");
    assert.deepEqual(await shownSeries(page), ["Kingdom of Wells"], "a world name shows the whole world");
    assert.match(await page.textContent("#searchCount"), /2 series match/);
  });
});

test("search ignores case and punctuation, and needs every word", async function (context) {
  await withPage(suite, context, PHONE, async function (page) {
    await openApp(page, suite);
    await search(page, "FINCH, lantern!");
    assert.deepEqual(await shownSeries(page), ["The Lantern Saga"]);
    await search(page, "finch zephyr");
    assert.deepEqual(await shownSeries(page), []);
    assert.match(await page.textContent("#library"), /No series match/);
  });
});

test("clearing the search shows everything again, and keeps typing in the box", async function (context) {
  await withPage(suite, context, PHONE, async function (page) {
    await openApp(page, suite);
    const allSeries = await shownSeries(page);
    await page.click("#searchBox");
    await page.keyboard.type("tide", { delay: 30 });
    await page.waitForFunction(() => /series match/.test(document.getElementById("searchCount").textContent));
    assert.equal(await page.inputValue("#searchBox"), "tide", "nothing typed was lost while the shelves redrew");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.getElementById("searchBox").value === "");
    assert.deepEqual(await shownSeries(page), allSeries);
  });
});

test("search works in the list view and in Next up", async function (context) {
  await withPage(suite, context, PHONE, async function (page) {
    await openApp(page, suite);
    await page.click('[data-layout="list"]');
    await page.waitForSelector(".list-row");
    await search(page, "zephyr");
    const listNames = await page.$$eval(".list-name", (names) => names.map((name) => name.textContent.trim()));
    assert.deepEqual(listNames, ["The Zephyr Files"]);
    await page.click('[data-view="next"]');
    await page.waitForSelector("#searchBox");
    assert.equal(await page.inputValue("#searchBox"), "zephyr", "the search stays when you switch tabs");
    assert.doesNotMatch(await page.textContent("#library"), /Lantern/);
  });
});

test("books linked to a world itself join the world's bookcase instead of a second one", async function (context) {
  await withPage(suite, context, PHONE, async function (page) {
    suite.server.linkBookToWorldItself();
    await openApp(page, suite);
    const plates = await page.$$eval(".cubby .plate-name", (names) => names.map((name) => name.textContent.trim()));
    assert.equal(plates.filter((name) => name.startsWith("Kingdom of Wells")).length, 1, "one bookcase for the world");
    const worldCubby = page.locator(".world-cubby").filter({ has: page.locator('.name-plate[data-open-series="hardcover-200"]') });
    const titles = await worldCubby.locator(".spine .visually-hidden").allTextContents();
    assert.equal(titles.filter((title) => title.startsWith("A Tale Apart")).length, 1, "the leftover book is in the world's bookcase once");
    assert.equal(titles.filter((title) => title.startsWith("The Gate at Dawn")).length, 1, "books already in a series aren't repeated");
    assert.match(await worldCubby.locator(".plate-author").textContent(), /Other books in this world/);
    assert.match(await worldCubby.locator(".plate-eyebrow").textContent(), /A world of 2 series/, "the leftover books aren't counted as a series");
  });
});

test("a world's name leaves off Hardcover's ordering note", async function (context) {
  await withPage(suite, context, PHONE, async function (page) {
    suite.server.renameWorld("Kingdom of Wells (Timeline Order)");
    await openApp(page, suite);
    const worldPlate = await page.textContent('.world-cubby .name-plate[data-open-series="hardcover-200"] .plate-name');
    assert.equal(worldPlate.trim(), "Kingdom of Wells");
  });
});

test("a copy of a series under a translated name is merged into the English series", async function (context) {
  await withPage(suite, context, PHONE, async function (page) {
    suite.server.addForeignDuplicateSeries();
    await openApp(page, suite);
    const plates = await page.$$eval(".cubby .plate-name", (names) => names.map((name) => name.textContent.trim()));
    assert.ok(!plates.includes("灯塔传奇"), "the translated copy doesn't get its own bookcase");
    const tideSpine = '.spine[data-open-series="hardcover-101"][data-position="2"]';
    assert.ok(await page.$eval(tideSpine, (spine) => spine.classList.contains("read")), "your book shows as read in the English series");
  });
});

test("books only available in another language: yours show with your import's title, the rest are left off", async function (context) {
  await withPage(suite, context, PHONE, async function (page) {
    suite.server.addUntranslatedBooks();
    await openApp(page, suite);
    const zephyrTitles = await page.$$eval('.spine[data-open-series="hardcover-103"] .visually-hidden', (labels) => labels.map((label) => label.textContent));
    assert.ok(zephyrTitles.some((title) => title.startsWith("Zephyr in the Deep")), "your book shows with your title");
    assert.ok(!zephyrTitles.some((title) => /Zéphyr/.test(title)), "no French titles on the shelf");
    assert.equal(zephyrTitles.length, 4, "the untranslated book you don't have is left off");
  });
});

test("a book only listed in a series named in another alphabet shows as a standalone", async function (context) {
  await withPage(suite, context, PHONE, async function (page) {
    suite.server.addUntranslatedBooks();
    await openApp(page, suite);
    const plates = await page.$$eval(".cubby .plate-name", (names) => names.map((name) => name.textContent.trim()));
    assert.ok(!plates.includes("Вигнанець"));
    assert.match(await page.textContent(".standalones"), /1 books|Standalones/);
  });
});
