// Fuller, made-up exports in each app's real column layout (tests/fixtures). They cover the messy
// parts of real files: a byte-order mark, quotes and commas in titles, several authors, rereads,
// Goodreads' ="..." ISBNs, missing dates, and shelves that shouldn't be imported.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { parseReadingExport } from "../public/lib/reading-imports.js";

function readFixture(fileName) {
  return fs.readFileSync(new URL("./fixtures/" + fileName, import.meta.url), "utf8");
}

function byTitle(books) {
  const found = {};
  books.forEach(function (book) {
    found[book.title] = book;
  });
  return found;
}

test("Goodreads: imports only the read shelf, with clean titles, ISBNs and dates", function () {
  const result = parseReadingExport(readFixture("goodreads_library_export.csv"));
  assert.equal(result.source, "goodreads");
  const books = byTitle(result.books);
  assert.deepEqual(Object.keys(books).sort(), [
    "Tide & Ember: A Novel (Harbor Lights, #2)",
    "The Clockwork Orchard",
    "The Lantern Keeper (Harbor Lights, #1)"
  ].sort());
  const lantern = books["The Lantern Keeper (Harbor Lights, #1)"];
  assert.equal(lantern.author, "Ada Finch");
  assert.deepEqual(lantern.isbns, ["9781250000014"]);
  assert.equal(lantern.lastDate, "2024-03-05");
  // Goodreads never says how you read a book, so no format is guessed.
  assert.deepEqual(lantern.formats, []);
  // No "Date Read": falls back to the date it was added.
  assert.equal(books["Tide & Ember: A Novel (Harbor Lights, #2)"].lastDate, "2024-04-10");
});

test("StoryGraph: imports read books with their format and skips the other statuses", function () {
  const result = parseReadingExport(readFixture("storygraph_export.csv"));
  assert.equal(result.source, "storygraph");
  const books = byTitle(result.books);
  assert.equal(result.books.length, 3);
  assert.deepEqual(books["The Lantern Keeper"].formats, ["audiobook"]);
  assert.deepEqual(books["Tide & Ember: A Novel"].formats, ["ebook"]);
  assert.deepEqual(books["The Clockwork Orchard"].formats, ["print"]);
  // Several authors: the first one is the book's author.
  assert.equal(books["Tide & Ember: A Novel"].author, "Ada Finch");
  assert.equal(books["Tide & Ember: A Novel"].lastDate, "2024-05-01");
  assert.ok(!books["An Unfinished Map"], "did-not-finish is skipped");
  assert.ok(!books["Salt Stone and Starlight"], "currently-reading is skipped");
});

test("Libby: merges ebook and audiobook loans of one book, skips holds and magazines", function () {
  const result = parseReadingExport(readFixture("libby_timeline.json"));
  assert.equal(result.source, "libby");
  const books = byTitle(result.books);
  assert.deepEqual(Object.keys(books).sort(), ["Tide & Ember: A Novel", "The Lantern Keeper"].sort());
  assert.deepEqual(books["The Lantern Keeper"].formats.slice().sort(), ["audiobook", "ebook"]);
  assert.equal(books["The Lantern Keeper"].isbns.length, 2);
  assert.deepEqual(books["Tide & Ember: A Novel"].formats, ["audiobook"]);
  assert.deepEqual(result.libraries.slice().sort(), ["examplecity", "examplecounty"]);
});

test("the same book from different apps gets the same key, so imports merge", function () {
  const goodreadsKeys = parseReadingExport(readFixture("goodreads_library_export.csv")).books.map(function (book) {
    return book.key;
  });
  const storygraphKeys = parseReadingExport(readFixture("storygraph_export.csv")).books.map(function (book) {
    return book.key;
  });
  const libbyKeys = parseReadingExport(readFixture("libby_timeline.json")).books.map(function (book) {
    return book.key;
  });
  assert.deepEqual(goodreadsKeys.slice().sort(), storygraphKeys.slice().sort());
  libbyKeys.forEach(function (libbyKey) {
    assert.ok(goodreadsKeys.includes(libbyKey), libbyKey + " should match a Goodreads book");
  });
});
