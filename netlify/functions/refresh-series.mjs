// POST /api/refresh-series  { seriesKeys: ["hardcover-123", ...] }
// Refreshes the reader's series from Hardcover (English titles, covers, new books), a batch at a
// time. The app calls this again and again until every series is done, so no single call runs
// past Netlify's time limit. Hardcover allows about 60 requests a minute; when that limit is hit
// this stops early and says so, and the app waits a minute before asking for the rest.

import { connectStorage, getSeries, saveSeries, appendChanges } from "../lib/storage.mjs";
import { jsonResponse, signedInUser, readJsonBody } from "../lib/http.mjs";
import { hardcoverConfigured, fetchSeries } from "../lib/hardcover.mjs";
import { findSeriesChanges, indexSeriesBooks } from "../lib/series-lookup.mjs";
import { withProblemLog } from "../lib/problems.mjs";

const TIME_BUDGET_MILLISECONDS = 18000;
const MOST_KEYS_PER_CALL = 100;
// A series refreshed this recently (and already in English) counts as done.
const FRESH_FOR_MILLISECONDS = 12 * 60 * 60 * 1000;

export const handler = withProblemLog("refresh-series", async function (event, context) {
  if (event.httpMethod !== "POST") {
    return jsonResponse(405, { error: "Use POST" });
  }
  const user = signedInUser(context);
  if (!user) {
    return jsonResponse(401, { error: "Please sign in" });
  }
  if (!hardcoverConfigured()) {
    return jsonResponse(503, { error: "Series updates aren't set up on this copy of the app." });
  }
  connectStorage(event);
  const body = readJsonBody(event);
  const requestedKeys = (Array.isArray(body.seriesKeys) ? body.seriesKeys : []).filter(function (seriesKey) {
    return typeof seriesKey === "string" && /^hardcover-\d{1,12}$/.test(seriesKey);
  }).slice(0, MOST_KEYS_PER_CALL);

  const startedAt = Date.now();
  const doneKeys = [];
  const refreshedKeys = [];
  let rateLimited = false;
  let allChanges = [];
  for (const seriesKey of requestedKeys) {
    if (Date.now() - startedAt > TIME_BUDGET_MILLISECONDS) {
      break;
    }
    const previousRecord = await getSeries(seriesKey);
    // Only series already in the catalog can be refreshed from here.
    if (!previousRecord) {
      doneKeys.push(seriesKey);
      continue;
    }
    const checkedAt = Date.parse(previousRecord.lastCheckedAt || "") || 0;
    if (previousRecord.language && Date.now() - checkedAt < FRESH_FOR_MILLISECONDS) {
      doneKeys.push(seriesKey);
      continue;
    }
    try {
      const currentRecord = await fetchSeries(seriesKey.replace("hardcover-", ""));
      if (currentRecord) {
        allChanges = allChanges.concat(findSeriesChanges(previousRecord, currentRecord));
        if (previousRecord.universeKey) {
          currentRecord.universeKey = previousRecord.universeKey;
          currentRecord.universeName = previousRecord.universeName;
        }
        if (previousRecord.structure) {
          currentRecord.structure = previousRecord.structure;
        }
        await saveSeries(currentRecord);
        await indexSeriesBooks(currentRecord);
        refreshedKeys.push(seriesKey);
      }
      doneKeys.push(seriesKey);
    } catch (error) {
      if (/rate limit/i.test(error.message)) {
        rateLimited = true;
        break;
      }
      console.log("Could not refresh " + seriesKey + ": " + error.message);
      // Count it as done so one broken series can't stall the rest.
      doneKeys.push(seriesKey);
    }
  }
  await appendChanges(allChanges);
  return jsonResponse(200, { doneKeys: doneKeys, refreshedKeys: refreshedKeys, rateLimited: rateLimited });
});
