import { test } from "node:test";
import assert from "node:assert/strict";
import { parseReadingExport } from "../public/lib/reading-imports.js";

const goodreadsCsv = [
  "Book Id,Title,Author,Author l-f,Additional Authors,ISBN,ISBN13,My Rating,Average Rating,Publisher,Binding,Number of Pages,Year Published,Original Publication Year,Date Read,Date Added,Bookshelves,Bookshelves with positions,Exclusive Shelf,My Review,Spoiler,Private Notes,Read Count,Owned Copies",
  '1,"All Systems Red (The Murderbot Diaries, #1)",Martha Wells,"Wells, Martha",,"=""0765397536""","=""9780765397539""",5,4.1,Tor,Paperback,144,2017,2017,2024/03/05,2024/02/01,,,read,,,,1,0',
  '2,Rogue Protocol,Martha Wells,"Wells, Martha",,"=""""","=""""",0,4.2,Tor,Kindle Edition,158,2018,2018,,2024/02/01,to-read,to-read (#1),to-read,,,,0,0'
].join("\n");

const storygraphCsv = [
  "Title,Authors,Contributors,ISBN/UID,Format,Read Status,Date Added,Last Date Read,Dates Read,Read Count,Moods,Pace,Character- or Plot-Driven?,Strong Character Development?,Loveable Characters?,Diverse Characters?,Flawed Characters?,Star Rating,Review,Content Warnings,Content Warning Description,Tags,Owned?",
  'Gideon the Ninth,Tamsyn Muir,,9781250313188,audio,read,2025/01/02,2025/01/20,2025/01/05-2025/01/20,1,,,,,,,,4.5,,,,,No',
  'Harrow the Ninth,"Tamsyn Muir, Someone Else",,9781250313225,digital,to-read,2025/01/02,,,0,,,,,,,,,,,,,No'
].join("\n");

test("reads finished books from a Goodreads export and skips to-read", function () {
  const result = parseReadingExport(goodreadsCsv);
  assert.equal(result.source, "goodreads");
  assert.equal(result.books.length, 1);
  assert.equal(result.books[0].author, "Martha Wells");
  assert.deepEqual(result.books[0].isbns, ["9780765397539"]);
  assert.equal(result.books[0].lastDate, "2024-03-05");
});

test("reads finished books from a StoryGraph export with their format", function () {
  const result = parseReadingExport(storygraphCsv);
  assert.equal(result.source, "storygraph");
  assert.equal(result.books.length, 1);
  assert.deepEqual(result.books[0].formats, ["audiobook"]);
  assert.equal(result.books[0].lastDate, "2025-01-20");
});

test("reads a Libby Data (JSON) export", function () {
  const libbyJson = JSON.stringify({ version: 1, timeline: [{
    cover: { format: "audiobook" }, title: { text: "All Systems Red", titleId: "1" }, author: "Martha Wells",
    isbn: "9780765397539", timestamp: 1794780684000, activity: "Borrowed", library: { text: "LAPL", key: "lapl" }
  }] });
  const result = parseReadingExport(libbyJson);
  assert.equal(result.source, "libby");
  assert.deepEqual(result.books[0].formats, ["audiobook"]);
});

test("asks for Libby's JSON when given Libby's Spreadsheet export", function () {
  const libbyCsv = [
    "cover,title,author,publisher,isbn,timestamp,activity,details,library",
    ',"All Systems Red","Martha Wells",Tor,9780765397539,10/01/25 10:00,Borrowed,,Los Angeles Public Library'
  ].join("\n");
  const result = parseReadingExport(libbyCsv);
  assert.equal(result.books, undefined);
  assert.match(result.error, /Data \(JSON\)/);
});

test("asks for Libby's JSON when given Libby's Table (HTML) export", function () {
  const result = parseReadingExport("<!DOCTYPE html><html><head><title>Timeline - Libby Data Export</title></head></html>");
  assert.match(result.error, /Data \(JSON\)/);
});

test("rejects files from apps it doesn't know", function () {
  const result = parseReadingExport("name,score\nSomething,5");
  assert.match(result.error, /isn't one Sequel Keeper recognizes/);
});
