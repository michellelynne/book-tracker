// POST /api/world-structure  { worldKey }
// Returns a world's record split into its smaller series (see ensureWorldStructure).

import { connectStorage, getSeries, saveSeries } from "../lib/storage.mjs";
import { jsonResponse, signedInUser, readJsonBody } from "../lib/http.mjs";
import { hardcoverConfigured, fetchSeries } from "../lib/hardcover.mjs";
import { ensureWorldStructure } from "../lib/series-lookup.mjs";
import { withProblemLog } from "../lib/problems.mjs";

export const handler = withProblemLog("world-structure", async function (event, context) {
  if (event.httpMethod !== "POST") {
    return jsonResponse(405, { error: "Use POST" });
  }
  const user = signedInUser(context);
  if (!user) {
    return jsonResponse(401, { error: "Please sign in" });
  }
  connectStorage(event);
  const body = readJsonBody(event);
  const worldRecord = body.worldKey ? await getSeries(String(body.worldKey)) : null;
  if (!worldRecord) {
    return jsonResponse(404, { error: "That world wasn't found." });
  }
  if (!hardcoverConfigured()) {
    return jsonResponse(200, { world: worldRecord });
  }
  try {
    let current = worldRecord;
    // A world saved before the English-only filter gets refreshed first, so its books are in English.
    if (!current.language) {
      const refreshed = await fetchSeries(current.seriesKey.replace("hardcover-", ""));
      if (refreshed) {
        current = refreshed;
        await saveSeries(current);
      }
    }
    return jsonResponse(200, { world: await ensureWorldStructure(current) });
  } catch (error) {
    return jsonResponse(200, { world: worldRecord, error: error.message });
  }
});
