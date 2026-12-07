import { test } from "node:test";
import assert from "node:assert/strict";
import { findSeriesChanges } from "../netlify/lib/series-lookup.mjs";

const previousRecord = {
  seriesKey: "hardcover-1",
  name: "Test Series",
  lastCheckedAt: "2026-01-01T00:00:00.000Z",
  books: [
    { position: 1, title: "Book One", releaseDate: "2020-01-01" },
    { position: 2, title: "Book Two", releaseDate: "2026-02-01" }
  ]
};

test("reports a newly announced book", function () {
  const currentRecord = Object.assign({}, previousRecord, {
    books: previousRecord.books.concat([{ position: 3, title: "Book Three", releaseDate: "2027-05-01" }])
  });
  const changes = findSeriesChanges(previousRecord, currentRecord);
  const announced = changes.filter(function (change) {
    return change.type === "announced";
  });
  assert.equal(announced.length, 1);
  assert.equal(announced[0].title, "Book Three");
});

test("reports a book that came out since the last check", function () {
  const changes = findSeriesChanges(previousRecord, previousRecord);
  const released = changes.filter(function (change) {
    return change.type === "released";
  });
  assert.equal(released.length, 1);
  assert.equal(released[0].position, 2);
});

test("reports a moved release date", function () {
  const currentRecord = Object.assign({}, previousRecord, {
    books: [previousRecord.books[0], { position: 2, title: "Book Two", releaseDate: "2027-03-01" }]
  });
  const changes = findSeriesChanges(previousRecord, currentRecord);
  assert.ok(
    changes.some(function (change) {
      return change.type === "date-changed" && change.previousDate === "2026-02-01";
    })
  );
});
