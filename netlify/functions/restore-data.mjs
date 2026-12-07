// POST /api/restore-data  (body: a file from /api/export-data)
// Merges a backup into the signed-in reader's library. Nothing already here is overwritten:
// books merge by key, series choices you've already made here are kept, and shared series records
// are only filled in when this site doesn't have them or has an older copy.

import { connectStorage, getSeries, saveSeries } from "../lib/storage.mjs";
import { jsonResponse, signedInUser, readJsonBody } from "../lib/http.mjs";
import { indexSeriesBooks } from "../lib/series-lookup.mjs";
import { loadLibrary, saveLibrary, changeSeriesState, rememberNewSeries, SERIES_STATES } from "../lib/reader-library.mjs";

export const handler = async function (event, context) {
  if (event.httpMethod !== "POST") {
    return jsonResponse(405, { error: "Use POST" });
  }
  const user = signedInUser(context);
  if (!user) {
    return jsonResponse(401, { error: "Please sign in" });
  }
  connectStorage(event);

  const backup = readJsonBody(event);
  if (backup.format !== "book-tracker-export" || !Array.isArray(backup.books)) {
    return jsonResponse(400, { error: "That file isn't a book tracker backup." });
  }

  // 1. Shared series records.
  let seriesAddedCount = 0;
  for (const record of Object.values(backup.series || {})) {
    if (!record || !record.seriesKey || !Array.isArray(record.books)) {
      continue;
    }
    const existing = await getSeries(record.seriesKey);
    if (!existing || String(existing.lastCheckedAt) < String(record.lastCheckedAt)) {
      await saveSeries(record);
      await indexSeriesBooks(record);
      seriesAddedCount = seriesAddedCount + 1;
    }
  }

  // 2. Books.
  const library = await loadLibrary(user.sub);
  const booksByKey = {};
  library.books.forEach(function (book) {
    booksByKey[book.key] = book;
  });
  let booksAddedCount = 0;
  backup.books.forEach(function (book) {
    if (!book || !book.key || !book.title) {
      return;
    }
    const existing = booksByKey[book.key];
    if (!existing) {
      booksByKey[book.key] = book;
      booksAddedCount = booksAddedCount + 1;
      return;
    }
    if (!existing.link && book.link) {
      existing.link = book.link;
    }
  });
  library.books = Object.values(booksByKey);
  (backup.libraries || []).forEach(function (libraryKey) {
    if (libraryKey && !library.libraries.includes(libraryKey)) {
      library.libraries.push(libraryKey);
    }
  });

  // 3. Series choices: keep anything already set here, take the backup's choice otherwise.
  const backupStates = backup.seriesStates || {};
  for (const seriesKey of Object.keys(backupStates)) {
    if (!library.seriesStates[seriesKey] && SERIES_STATES.includes(backupStates[seriesKey])) {
      await changeSeriesState(library, seriesKey, backupStates[seriesKey]);
    }
  }
  for (const book of library.books) {
    if (book.link && book.link.seriesKey) {
      await rememberNewSeries(library, book.link.seriesKey);
    }
  }

  // 4. Hand marks: a backup only adds marks for books you haven't marked here. A mark made on
  // this site always wins, even when the backup is restored later.
  const backupMarks = backup.manualMarks || {};
  Object.keys(backupMarks).forEach(function (markKey) {
    if (!library.manualMarks[markKey] && backupMarks[markKey] && typeof backupMarks[markKey].read === "boolean") {
      library.manualMarks[markKey] = backupMarks[markKey];
    }
  });

  // 5. "Series finished" calls: same rule, the backup only fills in series not set here.
  if (!library.seriesFinished) {
    library.seriesFinished = {};
  }
  const backupFinished = backup.seriesFinished || {};
  Object.keys(backupFinished).forEach(function (seriesKey) {
    if (!(seriesKey in library.seriesFinished) && typeof backupFinished[seriesKey] === "boolean") {
      library.seriesFinished[seriesKey] = backupFinished[seriesKey];
    }
  });

  // 6. Preferences: only filled in when this account has none yet.
  if (!library.preferences && backup.preferences && typeof backup.preferences === "object") {
    library.preferences = backup.preferences;
  }

  await saveLibrary(user.sub, library);
  return jsonResponse(200, { booksAdded: booksAddedCount, seriesAdded: seriesAddedCount, totalBooks: library.books.length });
};
