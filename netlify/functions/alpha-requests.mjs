// GET  /api/alpha-requests                         (admins only) the list of alpha invite requests
// POST /api/alpha-requests  { id, decision }        (admins only) decision: "approve" or "decline"
//
// Approving sends the person a Netlify Identity invite email. The link in it opens Sequel Keeper,
// where they choose a password and their account is created. Declining sends nothing.

import { connectStorage, getAdminDocument, saveAdminDocument } from "../lib/storage.mjs";
import { jsonResponse, signedInUser, isAdmin, readJsonBody } from "../lib/http.mjs";
import { decideRequest } from "../lib/alpha-requests.mjs";

// Netlify gives functions an Identity admin token when Identity is turned on for the site.
async function sendInvite(context, request) {
  const identity = context && context.clientContext && context.clientContext.identity;
  if (!identity || !identity.url || !identity.token) {
    throw new Error("Invites only work on the live site, with Netlify Identity turned on.");
  }
  const response = await fetch(identity.url + "/invite", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + identity.token },
    body: JSON.stringify({ email: request.email, data: { full_name: request.name } })
  });
  if (!response.ok) {
    const details = await response.text().catch(function () {
      return "";
    });
    // Someone who already has an account doesn't need an invite.
    if (response.status === 422 && /already/i.test(details)) {
      return "already-registered";
    }
    throw new Error("Netlify couldn't send the invite (" + response.status + ").");
  }
  return "invited";
}

export const handler = async function (event, context) {
  const user = signedInUser(context);
  if (!isAdmin(user)) {
    return jsonResponse(403, { error: "Admins only" });
  }
  connectStorage(event);
  const requestList = await getAdminDocument("alpha-requests", { requests: [] });
  if (event.httpMethod === "GET") {
    return jsonResponse(200, requestList);
  }
  if (event.httpMethod !== "POST") {
    return jsonResponse(405, { error: "Use GET or POST" });
  }
  const body = readJsonBody(event);
  const decision = body.decision === "approve" ? "approved" : body.decision === "decline" ? "declined" : "";
  const request = (requestList.requests || []).find(function (candidate) {
    return candidate.id === body.id;
  });
  if (!decision || !request) {
    return jsonResponse(400, { error: "Send the request's id and a decision: approve or decline." });
  }
  let inviteResult = null;
  if (decision === "approved") {
    try {
      inviteResult = await sendInvite(context, request);
    } catch (error) {
      return jsonResponse(502, { error: error.message });
    }
  }
  decideRequest(requestList, request.id, decision);
  await saveAdminDocument("alpha-requests", requestList);
  return jsonResponse(200, { request: request, invite: inviteResult });
};
