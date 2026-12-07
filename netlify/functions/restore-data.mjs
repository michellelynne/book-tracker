// POST /api/restore-data  (body: a file from /api/export-data)
// Merges a backup into the signed-in reader's library. Nothing already here is overwritten:
// books merge by key, series choices you've already made here are kept, and shared series records
// are only filled in when this site doesn't have them or has an older copy.

import { connectStorage, getSeries, saveSeries } from "../lib/storage.mjs";
import { jsonResponse, signedInUser, readJsonBody } from "../lib/http.mjs";
import { indexSeriesBooks } from "../lib/series-lookup.mjs";
import { loadLibrary, saveLibrary, changeSeriesState, rememberNewSeries, isBackup, mergeBackupIntoLibrary } from "../lib/reader-library.mjs";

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
  if (!isBackup(backup)) {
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

  // 2. Books, marks, choices and preferences: the backup only fills in what isn't set here.
  // A mark or choice made on this site always wins, even when the backup is restored later.
  const library = await loadLibrary(user.sub);
  const merged = mergeBackupIntoLibrary(library, backup);
  const booksAddedCount = merged.booksAdded;
  for (const change of merged.statesToApply) {
    await changeSeriesState(library, change.seriesKey, change.state);
  }
  for (const book of library.books) {
    if (book.link && book.link.seriesKey) {
      await rememberNewSeries(library, book.link.seriesKey);
    }
  }

  await saveLibrary(user.sub, library);
  return jsonResponse(200, { booksAdded: booksAddedCount, seriesAdded: seriesAddedCount, totalBooks: library.books.length });
};
