// POST /api/mark-read  { marks: [{ seriesKey, position, title, read }] }
// Marks books read or not read by hand. These marks always win over imports and backups.

import { connectStorage } from "../lib/storage.mjs";
import { jsonResponse, signedInUser, readJsonBody } from "../lib/http.mjs";
import { loadLibrary, saveLibrary, setManualMark, rememberNewSeries } from "../lib/reader-library.mjs";
import { withProblemLog } from "../lib/problems.mjs";

export const handler = withProblemLog("mark-read", async function (event, context) {
  if (event.httpMethod !== "POST") {
    return jsonResponse(405, { error: "Use POST" });
  }
  const user = signedInUser(context);
  if (!user) {
    return jsonResponse(401, { error: "Please sign in" });
  }
  connectStorage(event);
  const body = readJsonBody(event);
  const marks = Array.isArray(body.marks) ? body.marks.slice(0, 200) : [];
  if (!marks.length) {
    return jsonResponse(400, { error: "Send marks: [{ seriesKey, position, read }]" });
  }
  const library = await loadLibrary(user.sub);
  for (const mark of marks) {
    if (!mark.seriesKey || mark.position === undefined || mark.position === null) {
      continue;
    }
    setManualMark(library, String(mark.seriesKey), mark.position, mark.read !== false, mark.title);
    if (mark.read !== false) {
      await rememberNewSeries(library, String(mark.seriesKey));
    }
  }
  await saveLibrary(user.sub, library);
  return jsonResponse(200, { manualMarks: library.manualMarks });
});
