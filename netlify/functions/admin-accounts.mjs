// GET  /api/admin-accounts                        (admins only) every account and where it stands
// POST /api/admin-accounts  { userId, action }     (admins only)
//   "send-setup-link"  emails them a new set-up link (choose a password, which also confirms them)
//   "make-setup-link"  makes a new link without emailing it, to send another way (text, your own email)
//   "confirm"          confirms their email now. For someone who already has a password but is
//                      stuck at "Email not confirmed". Someone who never chose a password needs a
//                      set-up link instead.

import { connectStorage } from "../lib/storage.mjs";
import { jsonResponse, signedInUser, isAdmin, readJsonBody } from "../lib/http.mjs";
import { identityAdmin, listUsers, getUser, updateUser, accountStatus } from "../lib/identity-admin.mjs";
import { sendSetupLink, createSetupLink, lastSetupLinkSentAt } from "../lib/account-setup.mjs";
import { withProblemLog, recordProblem, logEvent } from "../lib/problems.mjs";

function siteOriginFrom(event) {
  const host = event.headers && (event.headers["x-forwarded-host"] || event.headers.host);
  return host ? "https://" + host : "";
}

async function accountSummary(user) {
  return {
    id: user.id,
    email: user.email,
    name: (user.user_metadata && user.user_metadata.full_name) || "",
    status: accountStatus(user),
    roles: (user.app_metadata && user.app_metadata.roles) || [],
    createdAt: user.created_at || null,
    invitedAt: user.invited_at || null,
    confirmedAt: user.confirmed_at || null,
    lastSignInAt: user.last_sign_in_at || null,
    setupLinkSentAt: await lastSetupLinkSentAt(user.id)
  };
}

export const handler = withProblemLog("admin-accounts", async function (event, context) {
  const signedIn = signedInUser(context);
  if (!isAdmin(signedIn)) {
    return jsonResponse(403, { error: "Admins only" });
  }
  connectStorage(event);
  const identity = identityAdmin(context);
  if (!identity) {
    return jsonResponse(502, { error: "Accounts can only be listed on the live site, with Netlify Identity turned on." });
  }
  if (event.httpMethod === "GET") {
    const users = await listUsers(identity);
    const accounts = [];
    for (const user of users) {
      accounts.push(await accountSummary(user));
    }
    return jsonResponse(200, { accounts: accounts });
  }
  if (event.httpMethod !== "POST") {
    return jsonResponse(405, { error: "Use GET or POST" });
  }
  const body = readJsonBody(event);
  if (!/^[A-Za-z0-9-]{8,64}$/.test(String(body.userId || ""))) {
    return jsonResponse(400, { error: "Send the account's userId." });
  }
  const user = await getUser(identity, body.userId);

  if (body.action === "confirm") {
    if (user.confirmed_at) {
      return jsonResponse(400, { error: user.email + " is already confirmed." });
    }
    await updateUser(identity, user.id, { confirm: true });
    logEvent("account", "confirmed-by-admin", { email: user.email });
    return jsonResponse(200, { message: "Confirmed " + user.email + "." + (user.invited_at ? " They were invited and may not have a password yet: send them a set-up link too." : "") });
  }
  if (body.action === "make-setup-link") {
    const link = await createSetupLink(user, siteOriginFrom(event));
    logEvent("account", "setup-link-made", { email: user.email });
    return jsonResponse(200, { link: link, message: "New set-up link for " + user.email + ". It works for a week, once. Any earlier link stops working." });
  }
  if (body.action === "send-setup-link") {
    const result = await sendSetupLink(user, siteOriginFrom(event));
    logEvent("account", result.sent ? "setup-link-emailed" : "setup-link-email-failed", { email: user.email, error: result.error });
    if (!result.sent) {
      await recordProblem({ area: "email", title: "A set-up link email didn't send", details: result.error, email: user.email, emailAlert: false });
      return jsonResponse(200, { link: result.link, message: "The email didn't send (" + result.error + "). Copy this link and send it another way." });
    }
    return jsonResponse(200, { message: "Emailed a new set-up link to " + user.email + "." });
  }
  return jsonResponse(400, { error: "Send an action: confirm, send-setup-link or make-setup-link." });
});
