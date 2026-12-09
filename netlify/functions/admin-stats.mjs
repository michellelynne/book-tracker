// GET /api/admin-stats  (admins only)
// Totals for the admin stats page: readers, series tracked, where readers are, and notifications.
// Only counts and rough locations leave this function; no reader's books or email are returned.

import { connectStorage, getWatchedSeries, getSeries, listReaderIds, listChangeLogs } from "../lib/storage.mjs";
import { jsonResponse, signedInUser, isAdmin } from "../lib/http.mjs";
import { loadLibrary } from "../lib/reader-library.mjs";
import { withProblemLog } from "../lib/problems.mjs";

function countInto(counts, key) {
  const label = key || "Unknown";
  counts[label] = (counts[label] || 0) + 1;
}

function sortedEntries(counts, limit) {
  return Object.entries(counts)
    .sort(function (firstEntry, secondEntry) {
      return secondEntry[1] - firstEntry[1];
    })
    .slice(0, limit)
    .map(function (entry) {
      return { label: entry[0], count: entry[1] };
    });
}

export const handler = withProblemLog("admin-stats", async function (event, context) {
  const user = signedInUser(context);
  if (!isAdmin(user)) {
    return jsonResponse(403, { error: "Admins only" });
  }
  connectStorage(event);

  // Readers
  const readerIds = await listReaderIds();
  const countries = {};
  const regions = {};
  const libraries = {};
  let totalBooks = 0;
  let activeLast30Days = 0;
  let alertsSent = 0;
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  for (const readerId of readerIds) {
    const library = await loadLibrary(readerId);
    totalBooks = totalBooks + library.books.length;
    const lastSeen = library.lastSeen || {};
    countInto(countries, lastSeen.country);
    countInto(regions, lastSeen.region ? lastSeen.region + ", " + (lastSeen.country || "") : "");
    if (lastSeen.date && lastSeen.date >= thirtyDaysAgo) {
      activeLast30Days = activeLast30Days + 1;
    }
    (library.libraries || []).forEach(function (libraryKey) {
      countInto(libraries, libraryKey);
    });
    alertsSent = alertsSent + (Array.isArray(library.alertsSent) ? library.alertsSent.length : 0);
  }

  // Series
  const watchedSeries = await getWatchedSeries();
  const watchedKeys = Object.keys(watchedSeries);
  let totalWatchers = 0;
  watchedKeys.forEach(function (seriesKey) {
    totalWatchers = totalWatchers + watchedSeries[seriesKey];
  });
  const topSeries = [];
  for (const entry of sortedEntries(watchedSeries, 10)) {
    const record = await getSeries(entry.label);
    topSeries.push({ label: record ? record.name : entry.label, count: entry.count });
  }

  // Notifications: what the scheduled check found, and alerts sent once email alerts exist.
  const changeLogs = await listChangeLogs();
  const changesByType = {};
  let totalChanges = 0;
  changeLogs.forEach(function (changeLog) {
    changeLog.changes.forEach(function (change) {
      countInto(changesByType, change.type);
      totalChanges = totalChanges + 1;
    });
  });
  const recentChecks = changeLogs.slice(-10).reverse().map(function (changeLog) {
    return { label: changeLog.date, count: changeLog.changes.length };
  });

  return jsonResponse(200, {
    generatedAt: new Date().toISOString(),
    readers: { total: readerIds.length, activeLast30Days: activeLast30Days, totalBooks: totalBooks },
    series: { tracked: watchedKeys.length, totalWatchers: totalWatchers, top: topSeries },
    places: { countries: sortedEntries(countries, 20), regions: sortedEntries(regions, 20), libraries: sortedEntries(libraries, 20) },
    notifications: { changesFound: totalChanges, byType: sortedEntries(changesByType, 10), recentChecks: recentChecks, alertsSent: alertsSent }
  });
});
