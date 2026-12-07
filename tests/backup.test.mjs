// The app's own backup file: downloading one and restoring it must bring everything back, and a
// restore must never overwrite a choice already made on this site.

import { test } from "node:test";
import assert from "node:assert/strict";
import { buildBackup, mergeBackupIntoLibrary, isBackup, seriesKeysForBackup, setFormatMark } from "../netlify/lib/reader-library.mjs";

function sampleLibrary() {
  return {
    books: [
      { key: "lantern-keeper-finch", title: "The Lantern Keeper", author: "Ada Finch", isbns: ["9781250000014"], formats: ["ebook"], lastDate: "2024-03-05", link: { seriesKey: "hardcover-1", position: 1, version: 2 } },
      { key: "tide-ember-finch", title: "Tide & Ember", author: "Ada Finch", isbns: [], formats: [], lastDate: "2024-04-10", link: { seriesKey: "hardcover-1", position: 2, version: 2 } }
    ],
    libraries: ["examplecity"],
    seriesStates: { "hardcover-1": "watching", "hardcover-2": "archived" },
    manualMarks: { "hardcover-1#3": { read: true, title: "Salt, Stone, and Starlight", markedAt: "2024-06-01T00:00:00.000Z" } },
    formatMarks: { "hardcover-1#2": { format: "audiobook", title: "Tide & Ember", markedAt: "2024-06-02T00:00:00.000Z" } },
    seriesFinished: { "hardcover-2": true },
    preferences: { theme: "dark", sortOrder: "author", seriesOrders: { "hardcover-1": "publication" } }
  };
}

const seriesRecords = { "hardcover-1": { seriesKey: "hardcover-1", name: "Harbor Lights", books: [], lastCheckedAt: "2024-06-01" } };

function emptyLibrary() {
  return { books: [], libraries: [], seriesStates: {}, manualMarks: {}, formatMarks: {} };
}

// A backup goes through a file, so round-trip it through JSON the way a download and upload would.
function throughFile(backup) {
  return JSON.parse(JSON.stringify(backup));
}

test("a backup is recognized, and other files aren't", function () {
  assert.ok(isBackup(throughFile(buildBackup(sampleLibrary(), seriesRecords))));
  assert.ok(!isBackup({ books: [] }));
  assert.ok(!isBackup({ format: "book-tracker-export" }));
  assert.ok(!isBackup(null));
});

test("restoring a backup into an empty account brings everything back", function () {
  const original = sampleLibrary();
  const backup = throughFile(buildBackup(original, seriesRecords));
  const restored = emptyLibrary();
  const result = mergeBackupIntoLibrary(restored, backup);
  assert.equal(result.booksAdded, 2);
  assert.deepEqual(restored.books, original.books);
  assert.deepEqual(restored.libraries, original.libraries);
  assert.deepEqual(restored.manualMarks, original.manualMarks);
  assert.deepEqual(restored.formatMarks, original.formatMarks);
  assert.deepEqual(restored.seriesFinished, original.seriesFinished);
  assert.deepEqual(restored.preferences, original.preferences);
  // Series states are handed back to apply, since applying them also updates the watched list.
  assert.deepEqual(result.statesToApply, [
    { seriesKey: "hardcover-1", state: "watching" },
    { seriesKey: "hardcover-2", state: "archived" }
  ]);
});

test("a restore never overwrites marks, choices or preferences made here", function () {
  const backup = throughFile(buildBackup(sampleLibrary(), seriesRecords));
  const current = emptyLibrary();
  current.manualMarks["hardcover-1#3"] = { read: false, title: "Salt, Stone, and Starlight", markedAt: "2024-07-01T00:00:00.000Z" };
  current.formatMarks["hardcover-1#2"] = { format: "ebook", title: "Tide & Ember", markedAt: "2024-07-01T00:00:00.000Z" };
  current.seriesStates["hardcover-2"] = "watching";
  current.seriesFinished = { "hardcover-2": false };
  current.preferences = { theme: "teal-lilac" };
  const result = mergeBackupIntoLibrary(current, backup);
  assert.equal(current.manualMarks["hardcover-1#3"].read, false);
  assert.equal(current.formatMarks["hardcover-1#2"].format, "ebook");
  assert.equal(current.seriesFinished["hardcover-2"], false);
  assert.deepEqual(current.preferences, { theme: "teal-lilac" });
  assert.deepEqual(result.statesToApply, [{ seriesKey: "hardcover-1", state: "watching" }]);
});

test("restoring the same backup twice adds nothing the second time", function () {
  const backup = throughFile(buildBackup(sampleLibrary(), seriesRecords));
  const library = emptyLibrary();
  mergeBackupIntoLibrary(library, backup);
  const afterFirst = JSON.stringify(library);
  const secondResult = mergeBackupIntoLibrary(library, backup);
  assert.equal(secondResult.booksAdded, 0);
  assert.equal(JSON.stringify(library), afterFirst);
});

test("bad entries in a backup are skipped", function () {
  const backup = throughFile(buildBackup(sampleLibrary(), seriesRecords));
  backup.books.push({ title: "No key" }, null);
  backup.formatMarks["hardcover-9#1"] = { format: "scroll" };
  backup.manualMarks["hardcover-9#2"] = { read: "yes" };
  backup.seriesStates["hardcover-9"] = "deleted-everything";
  const library = emptyLibrary();
  const result = mergeBackupIntoLibrary(library, backup);
  assert.equal(library.books.length, 2);
  assert.ok(!library.formatMarks["hardcover-9#1"]);
  assert.ok(!library.manualMarks["hardcover-9#2"]);
  assert.ok(!result.statesToApply.some(function (change) {
    return change.seriesKey === "hardcover-9";
  }));
});

test("the backup includes series you only marked books in", function () {
  const library = sampleLibrary();
  library.manualMarks["hardcover-7#1"] = { read: true, title: "Elsewhere", markedAt: "2024-06-01T00:00:00.000Z" };
  assert.deepEqual(seriesKeysForBackup(library).sort(), ["hardcover-1", "hardcover-7"]);
});

test("setting and clearing how you read a book", function () {
  const library = emptyLibrary();
  setFormatMark(library, "hardcover-1", "2", "audiobook", "Tide & Ember");
  assert.equal(library.formatMarks["hardcover-1#2"].format, "audiobook");
  setFormatMark(library, "hardcover-1", "2", null);
  assert.ok(!library.formatMarks["hardcover-1#2"]);
});
