// Runs when Netlify Forms accepts a form submission (Netlify calls functions with this name for
// every verified submission, after its spam check). For the "alpha-request" form it adds the
// person to the list of alpha invite requests that admins approve on the admin page.
// Netlify also emails the submission to you, if a form notification is set up.
//
// This name is also reachable as a URL, so it never trusts more than a form could send: it only
// adds a pending request, which still needs an admin to approve it.

import { connectStorage, getAdminDocument, saveAdminDocument } from "../lib/storage.mjs";
import { jsonResponse, readJsonBody } from "../lib/http.mjs";
import { requestFromSubmission, addRequest } from "../lib/alpha-requests.mjs";
import { withProblemLog, logEvent } from "../lib/problems.mjs";

export const handler = withProblemLog("submission-created", async function (event) {
  const body = readJsonBody(event);
  const payload = body.payload || {};
  if (payload.form_name !== "alpha-request") {
    return jsonResponse(200, { ignored: true });
  }
  const request = requestFromSubmission(payload.data, payload.id, payload.created_at);
  if (!request) {
    return jsonResponse(200, { ignored: true });
  }
  connectStorage(event);
  const requestList = await getAdminDocument("alpha-requests", { requests: [] });
  const result = addRequest(requestList, request);
  await saveAdminDocument("alpha-requests", result.list);
  logEvent("invite", result.added ? "request-received" : "request-repeated", { email: request.email });
  return jsonResponse(200, { added: result.added });
});
