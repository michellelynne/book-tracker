// GET /api/export-data
// Downloads everything for the signed-in reader: books (with their series matches), libraries,
// series states, and a copy of each series record, so another copy of the app can restore it
// without looking anything up again.

import { connectStorage, getSeries } from "../lib/storage.mjs";
import { jsonResponse, signedInUser } from "../lib/http.mjs";
import { loadLibrary } from "../lib/reader-library.mjs";

export const EXPORT_FORMAT = "book-tracker-export";

export const handler = async function (event, context) {
  const user = signedInUser(context);
  if (!user) {
    return jsonResponse(401, { error: "Please sign in" });
  }
  connectStorage(event);

  const library = await loadLibrary(user.sub);
  const seriesRecords = {};
  for (const book of library.books) {
    const seriesKey = book.link && book.link.seriesKey;
    if (seriesKey && !seriesRecords[seriesKey]) {
      const record = await getSeries(seriesKey);
      if (record) {
        seriesRecords[seriesKey] = record;
      }
    }
  }
  return jsonResponse(200, {
    format: EXPORT_FORMAT,
    version: 1,
    exportedAt: new Date().toISOString(),
    books: library.books,
    libraries: library.libraries,
    seriesStates: library.seriesStates,
    manualMarks: library.manualMarks,
    seriesFinished: library.seriesFinished || {},
    preferences: library.preferences || {},
    series: seriesRecords
  });
};
