// POST /api/restore-data  (body: a file from /api/export-data)
// Merges a backup into the signed-in reader's library. Nothing already here is overwritten:
// books merge by key, series choices you've already made here are kept, and shared series records
// are only filled in when this site doesn't have them or has an older copy.

import { connectStorage, getSeries, saveSeries } from "../lib/storage.mjs";
import { jsonResponse, signedInUser, readJsonBody } from "../lib/http.mjs";
import { indexSeriesBooks } from "../lib/series-lookup.mjs";
import { loadLibrary, saveLibrary, changeSeriesStates, isBackup, mergeBackupIntoLibrary } from "../lib/reader-library.mjs";

// Netlify stops a function after about 10 seconds, and a big backup has hundreds of series to
// save. Each call saves what fits in this budget and says how many are left; the app calls again.
const SERIES_TIME_BUDGET_MILLISECONDS = 7000;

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

  const startedAt = Date.now();

  // 1. Books, marks, choices and preferences: the backup only fills in what isn't set here.
  // A mark or choice made on this site always wins, even when the backup is restored later.
  // Safe to repeat: a second call adds nothing new.
  const library = await loadLibrary(user.sub);
  const merged = mergeBackupIntoLibrary(library, backup);
  const booksAddedCount = merged.booksAdded;
  const stateChanges = merged.statesToApply.slice();
  // Series your books are in start as "watching", unless the backup or this account says otherwise.
  library.books.forEach(function (book) {
    const seriesKey = book.link && book.link.seriesKey;
    if (seriesKey && !library.seriesStates[seriesKey] && !stateChanges.some(function (change) {
      return change.seriesKey === seriesKey;
    })) {
      stateChanges.push({ seriesKey: seriesKey, state: "watching" });
    }
  });
  await changeSeriesStates(library, stateChanges);
  await saveLibrary(user.sub, library);

  // 2. Shared series records, as many as fit in the time budget. Ones already saved (here or by
  // an earlier call) are skipped, so each call picks up where the last one stopped.
  let seriesAddedCount = 0;
  let seriesRemaining = 0;
  for (const record of Object.values(backup.series || {})) {
    if (!record || !record.seriesKey || !Array.isArray(record.books)) {
      continue;
    }
    if (Date.now() - startedAt > SERIES_TIME_BUDGET_MILLISECONDS) {
      seriesRemaining = seriesRemaining + 1;
      continue;
    }
    const existing = await getSeries(record.seriesKey);
    if (!existing || String(existing.lastCheckedAt) < String(record.lastCheckedAt)) {
      await saveSeries(record);
      await indexSeriesBooks(record);
      seriesAddedCount = seriesAddedCount + 1;
    }
  }

  return jsonResponse(200, { booksAdded: booksAddedCount, seriesAdded: seriesAddedCount, seriesRemaining: seriesRemaining, partial: seriesRemaining > 0, totalBooks: library.books.length });
};
