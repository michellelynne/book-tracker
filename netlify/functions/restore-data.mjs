// POST /api/restore-data  (body: a file from /api/export-data)
// Merges a backup into the signed-in reader's library. Nothing already here is overwritten:
// books merge by key, series choices you've already made here are kept, and shared series records
// are only filled in when this site doesn't have them or has an older copy.

import { connectStorage, getSeries, saveSeries } from "../lib/storage.mjs";
import { jsonResponse, signedInUser, readJsonBody } from "../lib/http.mjs";
import { indexSeriesBooks } from "../lib/series-lookup.mjs";
import { loadLibrary, saveLibrary, changeSeriesStates, isBackup, mergeBackupIntoLibrary } from "../lib/reader-library.mjs";
import { withProblemLog } from "../lib/problems.mjs";

// Netlify stops a function after about 10 seconds, and a big backup has hundreds of series to
// save. Each call saves what fits in this budget and says how many are left; the app calls again.
const SERIES_TIME_BUDGET_MILLISECONDS = 7000;
// How many series are saved at the same time.
const SERIES_SAVED_AT_ONCE = 8;

export const handler = withProblemLog("restore-data", async function (event, context) {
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

  // 2. Shared series records, as many as fit in the time budget, several at once. Ones already
  // saved (here or by an earlier call) are skipped, so each call picks up where the last stopped.
  // The keys that are done go back to the app, which leaves them out of its next call.
  const records = Object.values(backup.series || {}).filter(function (record) {
    return record && typeof record.seriesKey === "string" && Array.isArray(record.books);
  });
  const doneKeys = [];
  let seriesAddedCount = 0;
  let nextRecord = 0;
  const saveOne = async function (record) {
    const existing = await getSeries(record.seriesKey);
    if (!existing || String(existing.lastCheckedAt) < String(record.lastCheckedAt)) {
      await saveSeries(record);
      await indexSeriesBooks(record);
      seriesAddedCount = seriesAddedCount + 1;
    }
    doneKeys.push(record.seriesKey);
  };
  const worker = async function () {
    while (nextRecord < records.length && Date.now() - startedAt < SERIES_TIME_BUDGET_MILLISECONDS) {
      const record = records[nextRecord];
      nextRecord = nextRecord + 1;
      await saveOne(record);
    }
  };
  const workers = [];
  for (let workerNumber = 0; workerNumber < SERIES_SAVED_AT_ONCE; workerNumber = workerNumber + 1) {
    workers.push(worker());
  }
  await Promise.all(workers);
  const seriesRemaining = records.length - doneKeys.length;

  return jsonResponse(200, {
    booksAdded: booksAddedCount,
    seriesAdded: seriesAddedCount,
    seriesRemaining: seriesRemaining,
    doneKeys: doneKeys,
    partial: seriesRemaining > 0,
    totalBooks: library.books.length
  });
});
