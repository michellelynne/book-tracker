// POST /api/client-problem  { kind, message, details, page }
// Where readers' browsers report problems (public/problem-report.js):
//   "script-error"    a script on the page broke. Logged on the admin page, no email.
//   "request-failed"  a call to the site failed, so a reader was stuck. Logged and emailed.
// Nothing about the reader is kept: no IP address, no cookies, no form contents. At most
// MOST_REPORTS_PER_HOUR are kept an hour, so nobody can flood the log. Always answers 204.

import { connectStorage, getAdminDocument, saveAdminDocument } from "../lib/storage.mjs";
import { readJsonBody } from "../lib/http.mjs";
import { recordProblem } from "../lib/problems.mjs";

const NOTHING_TO_SAY = { statusCode: 204, headers: { "Cache-Control": "no-store" }, body: "" };
const KNOWN_KINDS = ["script-error", "request-failed"];
const MOST_REPORTS_PER_HOUR = 100;

function cleanText(value, maximumLength) {
  return String(value || "").replace(/[\u0000-\u0008\u000b-\u001f]/g, " ").slice(0, maximumLength);
}

async function roomForAnotherReport() {
  const hourDocument = "client-report-counts/" + new Date().toISOString().slice(0, 13);
  const countSoFar = await getAdminDocument(hourDocument, { reports: 0 });
  if (countSoFar.reports >= MOST_REPORTS_PER_HOUR) {
    return false;
  }
  await saveAdminDocument(hourDocument, { reports: countSoFar.reports + 1 });
  return true;
}

export const handler = async function (event) {
  if (event.httpMethod !== "POST") {
    return NOTHING_TO_SAY;
  }
  const report = readJsonBody(event);
  const kind = cleanText(report.kind, 30);
  const message = cleanText(report.message, 300);
  // Only the page's path, never its query string or hash (a set-up link's token is in the hash).
  const pagePath = cleanText(report.page, 200).split("?")[0].split("#")[0];
  if (!KNOWN_KINDS.includes(kind) || !message || !pagePath.startsWith("/")) {
    return NOTHING_TO_SAY;
  }
  try {
    connectStorage(event);
    if (!(await roomForAnotherReport())) {
      return NOTHING_TO_SAY;
    }
  } catch (error) {
    console.error("[sequel-keeper] client problem report couldn't be counted:", error.message);
    return NOTHING_TO_SAY;
  }
  const isRequestFailure = kind === "request-failed";
  await recordProblem({
    area: "browser",
    title: (isRequestFailure ? "A reader's browser couldn't finish a request: " : "A script broke in a reader's browser: ") + message.slice(0, 120),
    details: "Page: " + pagePath + "\n" + cleanText(report.details, 1500) + "\nBrowser: " + cleanText(report.browser, 200),
    sameAs: "browser|" + kind + "|" + pagePath + "|" + message.slice(0, 200),
    emailAlert: isRequestFailure
  });
  return NOTHING_TO_SAY;
};
