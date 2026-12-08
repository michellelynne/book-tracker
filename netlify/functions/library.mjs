// GET /api/library
// Returns the reader's books, the shared series records their books belong to, and their series states.

import { connectStorage, getSeries } from "../lib/storage.mjs";
import { jsonResponse, signedInUser } from "../lib/http.mjs";
import { loadLibrary, saveLibrary } from "../lib/reader-library.mjs";
import { noteReaderRegion } from "../lib/reader-region.mjs";
import { withProblemLog } from "../lib/problems.mjs";

export const handler = withProblemLog("library", async function (event, context) {
  const user = signedInUser(context);
  if (!user) {
    return jsonResponse(401, { error: "Please sign in" });
  }
  connectStorage(event);

  const library = await loadLibrary(user.sub);
  if (noteReaderRegion(library, event.headers)) {
    await saveLibrary(user.sub, library);
  }
  const seriesKeys = new Set();
  library.books.forEach(function (book) {
    if (book.link && book.link.seriesKey) {
      seriesKeys.add(book.link.seriesKey);
    }
  });
  const seriesRecords = {};
  for (const seriesKey of seriesKeys) {
    const record = await getSeries(seriesKey);
    if (record) {
      seriesRecords[seriesKey] = record;
    }
  }
  // Marked books can sit in series you have no imported books in.
  for (const markKey of Object.keys(Object.assign({}, library.manualMarks || {}, library.formatMarks || {}))) {
    const markedSeriesKey = markKey.split("#")[0];
    if (!seriesRecords[markedSeriesKey]) {
      const markedRecord = await getSeries(markedSeriesKey);
      if (markedRecord) {
        seriesRecords[markedSeriesKey] = markedRecord;
      }
    }
  }
  // Worlds that hold several series (like Valdemar), for grouping on the shelves.
  for (const record of Object.values(seriesRecords)) {
    if (record.universeKey && !seriesRecords[record.universeKey]) {
      const universeRecord = await getSeries(record.universeKey);
      if (universeRecord) {
        seriesRecords[record.universeKey] = Object.assign({}, universeRecord, { isUniverse: true });
      }
    }
  }
  return jsonResponse(200, {
    books: library.books,
    libraries: library.libraries,
    seriesStates: library.seriesStates,
    manualMarks: library.manualMarks || {},
    formatMarks: library.formatMarks || {},
    seriesFinished: library.seriesFinished || {},
    preferences: library.preferences || {},
    series: seriesRecords,
    lastImportAt: library.lastImportAt || null
  });
});
