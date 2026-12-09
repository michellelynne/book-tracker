// The scheduled check. How often it runs is set in netlify.toml, not here.
//
// Refreshes every series at least one reader watches, oldest first, and records what changed in
// the shared catalog. Sending alerts from those changes is the next milestone.
//
// Scheduled functions have a short run-time limit, so each run handles as many series as fit in
// its time budget and picks up where it left off next time (oldest checked first).

import { connectStorage, getSeries, saveSeries, getWatchedSeries, appendChanges } from "../lib/storage.mjs";
import { hardcoverConfigured, fetchSeries } from "../lib/hardcover.mjs";
import { findSeriesChanges, indexSeriesBooks } from "../lib/series-lookup.mjs";
import { withProblemLog, recordProblem } from "../lib/problems.mjs";

const TIME_BUDGET_MILLISECONDS = 25000;

export const handler = withProblemLog("scheduled-check", async function (event) {
  if (!hardcoverConfigured()) {
    console.log("Scheduled check skipped: HARDCOVER_TOKEN is not set");
    connectStorage(event);
    await recordProblem({ area: "series", title: "The scheduled series check can't run", details: "HARDCOVER_TOKEN isn't set in Netlify (Project configuration > Environment variables), so no new books are being found.", sameAs: "hardcover-token-missing-scheduled" });
    return { statusCode: 200 };
  }
  connectStorage(event);

  const startedAt = Date.now();
  const watchedSeries = await getWatchedSeries();
  const seriesRecords = [];
  for (const seriesKey of Object.keys(watchedSeries)) {
    const record = await getSeries(seriesKey);
    seriesRecords.push(record || { seriesKey: seriesKey, lastCheckedAt: "" });
  }
  // Series saved before the English-only filter go first, then oldest first.
  seriesRecords.sort(function (firstRecord, secondRecord) {
    const firstNeedsLanguage = firstRecord.language ? 1 : 0;
    const secondNeedsLanguage = secondRecord.language ? 1 : 0;
    if (firstNeedsLanguage !== secondNeedsLanguage) {
      return firstNeedsLanguage - secondNeedsLanguage;
    }
    return String(firstRecord.lastCheckedAt).localeCompare(String(secondRecord.lastCheckedAt));
  });

  let refreshedCount = 0;
  let allChanges = [];
  for (const previousRecord of seriesRecords) {
    if (Date.now() - startedAt > TIME_BUDGET_MILLISECONDS) {
      break;
    }
    if (!previousRecord.seriesKey.startsWith("hardcover-")) {
      continue;
    }
    try {
      const currentRecord = await fetchSeries(previousRecord.seriesKey.replace("hardcover-", ""));
      if (!currentRecord) {
        continue;
      }
      allChanges = allChanges.concat(findSeriesChanges(previousRecord, currentRecord));
      if (previousRecord.universeKey) {
        currentRecord.universeKey = previousRecord.universeKey;
        currentRecord.universeName = previousRecord.universeName;
      }
      if (previousRecord.structure) {
        // Keep the world's split into series; ensureWorldStructure redoes it when it's 30 days old.
        currentRecord.structure = previousRecord.structure;
      }
      await saveSeries(currentRecord);
      await indexSeriesBooks(currentRecord);
      refreshedCount = refreshedCount + 1;
    } catch (error) {
      console.log("Could not refresh " + previousRecord.seriesKey + ": " + error.message);
      if (/rate limit/i.test(error.message)) {
        break;
      }
    }
  }
  await appendChanges(allChanges);
  console.log("Scheduled check refreshed " + refreshedCount + " of " + seriesRecords.length + " series, " + allChanges.length + " changes");
  return { statusCode: 200 };
});
