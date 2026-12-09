// The English-edition check that keeps other languages' titles off the shelves. A bug here makes
// it fail quietly and fall back to checking only the alphabet, so French or Spanish titles slip in.

import { test } from "node:test";
import assert from "node:assert/strict";
import { booksInPreferredLanguage, looksNonEnglish, bestEditionTitle } from "../netlify/lib/hardcover.mjs";

test("finds which books have an English edition, with Kindle ASINs and ISBNs", async function () {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async function () {
    return new Response(JSON.stringify({ data: { editions: [
      { book_id: 1, asin: "B0ABCDEFGH", isbn_13: "9781250000014" },
      { book_id: 3, asin: "", isbn_13: "" }
    ] } }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const englishBookIds = await booksInPreferredLanguage([1, 2, 3]);
    assert.ok(englishBookIds, "the check answered instead of falling back");
    assert.deepEqual([...englishBookIds].sort(), [1, 3]);
    assert.equal(englishBookIds.asins[1], "B0ABCDEFGH");
    assert.equal(englishBookIds.isbns[1], "9781250000014");
  } finally {
    globalThis.fetch = realFetch;
  }
});

// Answers Hardcover and Open Library requests from a small made-up series.
function stubLookups() {
  return async function (url, options) {
    const address = String(url);
    const json = function (body) {
      return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    };
    if (address.includes("openlibrary.org/search.json")) {
      const title = new URL(address).searchParams.get("title");
      if (title === "Keskiyön kirjasto") {
        return json({ docs: [{ key: "/works/OL3W", language: ["fin", "eng"] }] });
      }
      if (title === "Untitled Zamonien Book") {
        return json({ docs: [] });
      }
      return json({ docs: title === "Die Stadt der Träumenden Bücher" ? [{ key: "/works/OL1W", language: ["ger", "eng"] }] : [{ key: "/works/OL2W", language: ["spa"] }] });
    }
    if (address.includes("openlibrary.org/works/OL3W/editions.json")) {
      return json({ entries: [{ title: "The Midnight Library", languages: [{ key: "/languages/eng" }] }] });
    }
    if (address.includes("openlibrary.org/works/OL1W/editions.json")) {
      return json({ entries: [
        { title: "Die Stadt der Träumenden Bücher", languages: [{ key: "/languages/ger" }] },
        { title: "The City of Dreaming Books", languages: [{ key: "/languages/eng" }], isbn_13: ["9781590202005"] }
      ] });
    }
    const query = JSON.parse(options.body).query;
    if (query.includes("SeriesBooks")) {
      return json({ data: { series_by_pk: { id: 77, name: "Zamonien", is_completed: false, author: { name: "Walter Moers" }, book_series: [
        { position: 1, book: { id: 10, title: "Der Schrecksenmeister", release_date: "2007-01-01", compilation: false, description: "", cached_tags: {} } },
        { position: 2, book: { id: 20, title: "Die Stadt der Träumenden Bücher", release_date: "2004-01-01", compilation: false, description: "", cached_tags: {} } },
        { position: 3, book: { id: 30, title: "Kalpa Imperial. Libro II", release_date: "1984-01-01", compilation: false, description: "", cached_tags: {} } },
        { position: 4, book: { id: 40, title: "Untitled Zamonien Book", release_date: null, compilation: false, description: "", cached_tags: {} } },
        { position: 5, book: { id: 50, title: "Keskiyön kirjasto", release_date: "2020-01-01", compilation: false, description: "", cached_tags: {} } }
      ] } } });
    }
    if (query.includes("BooksInLanguage")) {
      return json({ data: { editions: [
        { book_id: 10, title: "The Alchemaster's Apprentice", asin: "", isbn_13: "" },
        { book_id: 50, title: "Keskiyön kirjasto", asin: "", isbn_13: "9780525559474" }
      ] } });
    }
    if (query.includes("BooksWithAudiobook")) {
      return json({ data: { editions: [] } });
    }
    if (query.includes("BookCovers")) {
      return json({ data: { books: [] } });
    }
    return json({ data: {} });
  };
}

test("a series keeps only English titles: Hardcover's English edition, then Open Library, else marked", async function () {
  const { fetchSeries } = await import("../netlify/lib/hardcover.mjs");
  const realFetch = globalThis.fetch;
  globalThis.fetch = stubLookups();
  try {
    const record = await fetchSeries(77);
    const byPosition = {};
    record.books.forEach(function (seriesBook) {
      byPosition[seriesBook.position] = seriesBook;
    });
    assert.equal(byPosition[1].title, "The Alchemaster's Apprentice", "the English edition's title replaces the original");
    assert.equal(byPosition[2].title, "The City of Dreaming Books", "Open Library supplies an English title Hardcover lacks");
    assert.equal(byPosition[2].isbn, "9781590202005");
    assert.equal(byPosition[3].notEnglish, true, "no English anywhere: marked, so only your own import can show it");
    assert.equal(byPosition[1].notEnglish, undefined);
    assert.equal(byPosition[4].title, "Untitled Zamonien Book", "a book nobody knows yet (often announced) stays");
    assert.equal(byPosition[4].notEnglish, undefined);
    assert.equal(byPosition[5].title, "The Midnight Library", "an English edition with a foreign title is double-checked");
    assert.equal(byPosition[5].isbn, "9780525559474", "and keeps Hardcover's English ISBN");
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("spots titles that are probably not English, without flagging English ones", function () {
  ["Der Schrecksenmeister", "Keskiyön kirjasto", "Les Cités des Anciens - L'Intégrale 2", "Kalpa Imperial. Libro II", "Ensel und Krete"].forEach(function (title) {
    assert.ok(looksNonEnglish(title), title);
  });
  ["The City of Dreaming Books", "Dragon Wing", "Arrows of the Queen", "The Throne of Bone and Ash", "A Court of Thorns and Roses"].forEach(function (title) {
    assert.ok(!looksNonEnglish(title), title);
  });
});

test("picks the English editions' usual title", function () {
  assert.equal(bestEditionTitle(["Royal Assassin Clothbound Edition", "Royal Assassin", "Royal Assassin"]), "Royal Assassin");
  assert.equal(bestEditionTitle(["Keskiyön kirjasto", "The Midnight Library"]), "The Midnight Library");
  assert.equal(bestEditionTitle(["The Farseer: Assassin's Quest", "Assassin's Quest"]), "Assassin's Quest", "a tie goes to the shorter title");
  assert.equal(bestEditionTitle(["Les Cités des Anciens"]), "Les Cités des Anciens", "with nothing else, the foreign title is all there is");
});
