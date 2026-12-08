// GET  /api/admin-problems                  (admins only) the problem log, newest first
// POST /api/admin-problems  { id, note }    (admins only) marks a problem fixed
// See lib/problems.mjs for what gets logged.

import { connectStorage } from "../lib/storage.mjs";
import { jsonResponse, signedInUser, isAdmin, readJsonBody } from "../lib/http.mjs";
import { withProblemLog, listProblems, markProblemFixed } from "../lib/problems.mjs";

export const handler = withProblemLog("admin-problems", async function (event, context) {
  const user = signedInUser(context);
  if (!isAdmin(user)) {
    return jsonResponse(403, { error: "Admins only" });
  }
  connectStorage(event);
  if (event.httpMethod === "GET") {
    return jsonResponse(200, { problems: await listProblems() });
  }
  if (event.httpMethod !== "POST") {
    return jsonResponse(405, { error: "Use GET or POST" });
  }
  const body = readJsonBody(event);
  const problem = await markProblemFixed(body.id, body.note);
  if (!problem) {
    return jsonResponse(404, { error: "No problem with that id." });
  }
  return jsonResponse(200, { problem: problem });
});
