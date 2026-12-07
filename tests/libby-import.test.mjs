import { test } from "node:test";
import assert from "node:assert/strict";
import { parseLibbyExport } from "../public/lib/libby-import.js";
import { bookKey } from "../public/lib/book-keys.js";

const sampleCsv = [
  "cover,title,author,publisher,isbn,timestamp,activity,details,library,libraryKey,format,color",
  ',"All Systems Red","Martha Wells",Tor,9780765397539,10/01/25 10:00,Borrowed,,NYPL,nypl,ebook,#334455',
  ',"All Systems Red","Martha Wells",Tor,9781980036302,10/20/25 10:00,Borrowed,,NYPL,nypl,audiobook,#334455',
  ',"Artificial Condition","Martha Wells",Tor,9781250186928,11/02/25 09:00,Placed Hold,,BCCLS,bccls,ebook,',
  ',"Some Magazine","Various",Pub,,11/03/25 09:00,Borrowed,,NYPL,nypl,magazine,'
].join("\n");

test("merges formats and loans of the same book", function () {
  const result = parseLibbyExport(sampleCsv);
  assert.equal(result.books.length, 1);
  const book = result.books[0];
  assert.equal(book.title, "All Systems Red");
  assert.deepEqual(book.formats.sort(), ["audiobook", "ebook"]);
  assert.equal(book.isbns.length, 2);
  assert.equal(book.lastDate, "2025-10-20");
});

test("skips holds that were never borrowed and magazines", function () {
  const result = parseLibbyExport(sampleCsv);
  const titles = result.books.map(function (book) {
    return book.title;
  });
  assert.ok(!titles.includes("Artificial Condition"));
  assert.ok(!titles.includes("Some Magazine"));
});

test("finds the libraries the reader uses", function () {
  const result = parseLibbyExport(sampleCsv);
  assert.deepEqual(result.libraries, ["nypl"]);
});

test("reads the JSON export", function () {
  const jsonExport = JSON.stringify({
    timeline: [
      {
        title: { text: "Network Effect", titleId: "123" },
        author: "Martha Wells",
        isbn: "9781250229861",
        activity: "Borrowed",
        timestamp: 1700000000000,
        library: { text: "NYPL", key: "nypl" },
        format: "ebook"
      }
    ]
  });
  const result = parseLibbyExport(jsonExport);
  assert.equal(result.books.length, 1);
  assert.equal(result.books[0].libbyTitleId, "123");
  assert.deepEqual(result.libraries, ["nypl"]);
});

test("book keys ignore subtitles, leading articles and formats", function () {
  assert.equal(bookKey("The Murderbot Diaries: All Systems Red", "Martha Wells"), bookKey("Murderbot Diaries", "Martha Wells"));
});

test("reads format, cover and library from Libby's Data (JSON) export", function () {
  const libbyJson = JSON.stringify({
    version: 1,
    timeline: [
      {
        cover: { url: "https://img1.od-cdn.com/cover.jpg", color: "#6E4B25", format: "ebook" },
        title: { text: "Rogue Protocol", url: "https://share.libbyapp.com/title/1", titleId: "1" },
        author: "Martha Wells", publisher: "Tor", isbn: "9781250191786", timestamp: 1794780684000,
        activity: "Borrowed", details: " 21 days ",
        library: { text: "Los Angeles Public Library", url: "https://libbyapp.com/library/lapl", key: "lapl" }
      },
      {
        cover: { url: "https://img1.od-cdn.com/cover2.jpg", color: "#6E4B25", format: "audiobook" },
        title: { text: "Rogue Protocol", url: "https://share.libbyapp.com/title/2", titleId: "2" },
        author: "Martha Wells", publisher: "Tor", isbn: "9781250191793", timestamp: 1794780684000,
        activity: "Borrowed", details: " 21 days ",
        library: { text: "LA County Library", url: "https://libbyapp.com/library/lacountylibrary", key: "lacountylibrary" }
      }
    ]
  });
  const result = parseLibbyExport(libbyJson);
  assert.equal(result.books.length, 1);
  assert.deepEqual(result.books[0].formats.sort(), ["audiobook", "ebook"]);
  assert.equal(result.books[0].coverUrl, "https://img1.od-cdn.com/cover.jpg");
  assert.equal(result.books[0].libraryKey, "lapl");
  assert.deepEqual(result.libraries.sort(), ["lacountylibrary", "lapl"]);
});
