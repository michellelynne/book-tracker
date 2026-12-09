// GET /api/problem-digest?since=<ISO time>&until=<ISO time>&weekly=1
//   Authorization: Bearer <DIGEST_KEY>
// The problems seen in a window (default: the last 24 hours), for the uptime monitor's daily
// email. weekly=1 adds the weekly health summary. See lib/problem-digest.mjs.
// Without DIGEST_KEY set, or with the wrong key, it answers 404, so it says nothing to anyone else.

import { connectStorage } from "../lib/storage.mjs";
import { jsonResponse } from "../lib/http.mjs";
import { withProblemLog } from "../lib/problems.mjs";
import { buildProblemDigest, digestKeyMatches } from "../lib/problem-digest.mjs";

const DAY_MILLISECONDS = 24 * 60 * 60 * 1000;
const LONGEST_WINDOW_DAYS = 8;

function readTime(rawValue, fallback) {
  if (!rawValue) {
    return fallback;
  }
  const parsedTime = Date.parse(rawValue);
  return Number.isNaN(parsedTime) ? null : new Date(parsedTime);
}

export const handler = withProblemLog("problem-digest", async function (event) {
  const headers = event.headers || {};
  const authorizationHeader = String(headers.authorization || headers.Authorization || "").trim();
  const keyMatch = /^Bearer\s+(.+)$/i.exec(authorizationHeader);
  if (!digestKeyMatches(keyMatch ? keyMatch[1] : "", process.env.DIGEST_KEY)) {
    return jsonResponse(404, { error: "Not found" });
  }
  if (event.httpMethod !== "GET") {
    return jsonResponse(405, { error: "Use GET" });
  }
  const query = event.queryStringParameters || {};
  const until = readTime(query.until, new Date());
  const since = until ? readTime(query.since, new Date(until.getTime() - DAY_MILLISECONDS)) : null;
  if (!until || !since || since.getTime() >= until.getTime() || until.getTime() - since.getTime() > LONGEST_WINDOW_DAYS * DAY_MILLISECONDS) {
    return jsonResponse(400, { error: "since and until must be times, since first, at most " + LONGEST_WINDOW_DAYS + " days apart" });
  }
  connectStorage(event);
  return jsonResponse(200, await buildProblemDigest(since, until, query.weekly === "1"));
});
