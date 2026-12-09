// POST /api/delete-account  { confirm: "delete" }
// Deletes everything stored for the signed-in reader: books, marks, settings and location.
// Shared series records stay, since they hold no personal data. The sign-in account itself is
// removed in Netlify Identity (the app's "Delete my sign-in" step on the privacy page explains how).

import { connectStorage, deleteReaderDocument } from "../lib/storage.mjs";
import { jsonResponse, signedInUser, readJsonBody } from "../lib/http.mjs";
import { loadLibrary, changeSeriesState } from "../lib/reader-library.mjs";
import { withProblemLog } from "../lib/problems.mjs";

export const handler = withProblemLog("delete-account", async function (event, context) {
  if (event.httpMethod !== "POST") {
    return jsonResponse(405, { error: "Use POST" });
  }
  const user = signedInUser(context);
  if (!user) {
    return jsonResponse(401, { error: "Please sign in" });
  }
  connectStorage(event);
  const body = readJsonBody(event);
  if (body.confirm !== "delete") {
    return jsonResponse(400, { error: "Send confirm: \"delete\" to delete your data." });
  }
  // Take this reader out of the shared watch counts before deleting.
  const library = await loadLibrary(user.sub);
  for (const seriesKey of Object.keys(library.seriesStates || {})) {
    await changeSeriesState(library, seriesKey, "archived");
  }
  await deleteReaderDocument(user.sub, "library");
  return jsonResponse(200, { deleted: true });
});
