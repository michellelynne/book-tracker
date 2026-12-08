// GET /api/export-data
// Downloads everything for the signed-in reader: books (with their series matches), libraries,
// series states, marks, and a copy of each series record, so another copy of the app can restore
// it without looking anything up again. The file's shape is built by buildBackup.

import { connectStorage, getSeries } from "../lib/storage.mjs";
import { jsonResponse, signedInUser } from "../lib/http.mjs";
import { loadLibrary, buildBackup, seriesKeysForBackup, BACKUP_FORMAT } from "../lib/reader-library.mjs";
import { withProblemLog } from "../lib/problems.mjs";

export const EXPORT_FORMAT = BACKUP_FORMAT;

export const handler = withProblemLog("export-data", async function (event, context) {
  const user = signedInUser(context);
  if (!user) {
    return jsonResponse(401, { error: "Please sign in" });
  }
  connectStorage(event);

  const library = await loadLibrary(user.sub);
  const seriesRecords = {};
  for (const seriesKey of seriesKeysForBackup(library)) {
    const record = await getSeries(seriesKey);
    if (record) {
      seriesRecords[seriesKey] = record;
    }
  }
  return jsonResponse(200, buildBackup(library, seriesRecords));
});
