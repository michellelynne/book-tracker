// GET  /api/alpha-requests                         (admins only) the list of alpha invite requests
// POST /api/alpha-requests  { id, decision }        (admins only) decision: "approve", "decline" or "resend"
//
// Approving makes the person's account and emails them a set-up link from Michelle's Zoho Mail
// (see lib/account-setup.mjs), where they choose a password. Netlify Identity's own invite
// emails aren't used: they stopped arriving in November 2026. "resend" emails a new link to
// someone already approved. Declining sends nothing.
//
// When the email doesn't send, the request is still approved, the problem is logged, and the
// answer includes the link so the admin page can show it to copy and send another way.

import { connectStorage, getAdminDocument, saveAdminDocument } from "../lib/storage.mjs";
import { jsonResponse, signedInUser, isAdmin, readJsonBody } from "../lib/http.mjs";
import { decideRequest, noteInvite } from "../lib/alpha-requests.mjs";
import { identityAdmin, findUserByEmail, createUser } from "../lib/identity-admin.mjs";
import { sendSetupLink, randomSecret } from "../lib/account-setup.mjs";
import { withProblemLog, recordProblem, logEvent, describeError } from "../lib/problems.mjs";

// Makes (or finds) the account and emails the set-up link.
// Answers { invite: "sent" | "email-failed" | "already-registered", link, error }.
async function inviteToAccount(identity, request, siteOrigin) {
  let user = await findUserByEmail(identity, request.email);
  if (user && user.confirmed_at) {
    return { invite: "already-registered" };
  }
  if (!user) {
    user = await createUser(identity, request.email, request.name, randomSecret());
  }
  const result = await sendSetupLink(user, siteOrigin);
  noteInvite(request, result);
  logEvent("invite", result.sent ? "emailed" : "email-failed", { email: request.email, error: result.error });
  if (!result.sent) {
    await recordProblem({
      area: "invite",
      title: "An alpha invite email didn't send",
      details: result.error + "\nCopy their set-up link from Accounts on the admin page and send it another way, or try Resend invite.",
      email: request.email,
      emailAlert: false
    });
    return { invite: "email-failed", link: result.link, error: result.error };
  }
  return { invite: "sent" };
}

function siteOriginFrom(event) {
  const host = event.headers && (event.headers["x-forwarded-host"] || event.headers.host);
  return host ? "https://" + host : "";
}

export const handler = withProblemLog("alpha-requests", async function (event, context) {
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
  const decision = { approve: "approved", decline: "declined", resend: "resend" }[body.decision] || "";
  const request = (requestList.requests || []).find(function (candidate) {
    return candidate.id === body.id;
  });
  if (!decision || !request) {
    return jsonResponse(400, { error: "Send the request's id and a decision: approve, decline or resend." });
  }
  if (decision === "resend" && request.status !== "approved") {
    return jsonResponse(400, { error: "Only approved requests can get a new invite." });
  }

  let inviteResult = { invite: null };
  if (decision !== "declined") {
    const identity = identityAdmin(context);
    if (!identity) {
      return jsonResponse(502, { error: "Invites only work on the live site, with Netlify Identity turned on." });
    }
    try {
      inviteResult = await inviteToAccount(identity, request, siteOriginFrom(event));
    } catch (error) {
      await recordProblem({ area: "invite", title: "An alpha invite couldn't be sent", details: describeError(error), email: request.email, emailAlert: false });
      return jsonResponse(502, { error: "Netlify Identity didn't take the invite: " + error.message });
    }
    request.alreadyHadAccount = inviteResult.invite === "already-registered";
  }
  if (decision !== "resend") {
    decideRequest(requestList, request.id, decision);
    logEvent("invite", decision, { email: request.email });
  }
  await saveAdminDocument("alpha-requests", requestList);
  return jsonResponse(200, Object.assign({ request: request }, inviteResult));
});
