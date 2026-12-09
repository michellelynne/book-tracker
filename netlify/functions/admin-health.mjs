// GET  /api/admin-health          (admins only) the last settings check (from the last deploy)
// POST /api/admin-health          (admins only) runs the settings check now
// See lib/settings-check.mjs. Values are never shown, only whether each setting works.

import { connectStorage } from "../lib/storage.mjs";
import { jsonResponse, signedInUser, isAdmin } from "../lib/http.mjs";
import { runAndRecordSettingsCheck, lastSettingsCheck } from "../lib/settings-check.mjs";
import { withProblemLog } from "../lib/problems.mjs";

export const handler = withProblemLog("admin-health", async function (event, context) {
  const user = signedInUser(context);
  if (!isAdmin(user)) {
    return jsonResponse(403, { error: "Admins only" });
  }
  connectStorage(event);
  if (event.httpMethod === "GET") {
    return jsonResponse(200, { check: await lastSettingsCheck() });
  }
  if (event.httpMethod !== "POST") {
    return jsonResponse(405, { error: "Use GET or POST" });
  }
  return jsonResponse(200, { check: await runAndRecordSettingsCheck("run from the admin page") });
});
