// POST /api/series-state  { seriesKey, state }  where state is "watching", "muted" or "archived".

import { connectStorage } from "../lib/storage.mjs";
import { jsonResponse, signedInUser, readJsonBody } from "../lib/http.mjs";
import { loadLibrary, saveLibrary, changeSeriesState, SERIES_STATES } from "../lib/reader-library.mjs";
import { withProblemLog } from "../lib/problems.mjs";

export const handler = withProblemLog("series-state", async function (event, context) {
  if (event.httpMethod !== "POST") {
    return jsonResponse(405, { error: "Use POST" });
  }
  const user = signedInUser(context);
  if (!user) {
    return jsonResponse(401, { error: "Please sign in" });
  }
  connectStorage(event);

  const body = readJsonBody(event);
  // { seriesKey, finished: true | false | null }: the reader's own call on whether a series is
  // over. null goes back to what Hardcover says. Imports and backups never change it.
  if (body.seriesKey && "finished" in body) {
    const finishedLibrary = await loadLibrary(user.sub);
    if (!finishedLibrary.seriesFinished) {
      finishedLibrary.seriesFinished = {};
    }
    if (body.finished === null) {
      delete finishedLibrary.seriesFinished[body.seriesKey];
    } else {
      finishedLibrary.seriesFinished[body.seriesKey] = Boolean(body.finished);
    }
    await saveLibrary(user.sub, finishedLibrary);
    return jsonResponse(200, { seriesKey: body.seriesKey, seriesFinished: finishedLibrary.seriesFinished });
  }
  if (!body.seriesKey || !SERIES_STATES.includes(body.state)) {
    return jsonResponse(400, { error: "Send a seriesKey and a state of watching, muted or archived" });
  }
  const library = await loadLibrary(user.sub);
  await changeSeriesState(library, body.seriesKey, body.state);
  await saveLibrary(user.sub, library);
  return jsonResponse(200, { seriesKey: body.seriesKey, state: body.state });
});
