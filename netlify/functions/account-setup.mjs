// POST /api/account-setup
//   { action: "check", token }             is this set-up link still good? Answers { email } or 410.
//   { action: "finish", token, password }  sets their password and confirms the account. Answers { email }.
//
// The link comes from the invite email (lib/account-setup.mjs). Nobody is signed in yet, so the
// token is the only proof: it's long and random, stored only as a hash, works for a week, and is
// used up when the password is set. After this, they sign in with the Identity widget as usual.

import { connectStorage, getAdminDocument, saveAdminDocument } from "../lib/storage.mjs";
import { jsonResponse, readJsonBody } from "../lib/http.mjs";
import { readSetupLink, useUpSetupLink, SHORTEST_PASSWORD } from "../lib/account-setup.mjs";
import { identityAdmin, updateUser } from "../lib/identity-admin.mjs";
import { noteAccountReady } from "../lib/alpha-requests.mjs";
import { withProblemLog, recordProblem, logEvent, describeError } from "../lib/problems.mjs";

const EXPIRED = "This set-up link has expired or was already used. Ask for a new one by replying to your invite email.";

export const handler = withProblemLog("account-setup", async function (event, context) {
  if (event.httpMethod !== "POST") {
    return jsonResponse(405, { error: "Use POST" });
  }
  connectStorage(event);
  const body = readJsonBody(event);
  const link = await readSetupLink(body.token);
  if (!link) {
    logEvent("account", "setup-link-not-valid", { action: body.action });
    return jsonResponse(410, { error: EXPIRED });
  }
  if (body.action === "check") {
    return jsonResponse(200, { email: link.email });
  }
  if (body.action !== "finish") {
    return jsonResponse(400, { error: "Send action check or finish." });
  }
  const password = String(body.password || "");
  if (password.length < SHORTEST_PASSWORD) {
    return jsonResponse(400, { error: "Choose a password of at least " + SHORTEST_PASSWORD + " characters." });
  }
  const identity = identityAdmin(context);
  if (!identity) {
    return jsonResponse(502, { error: "Accounts can only be set up on the live site." });
  }
  try {
    await updateUser(identity, link.userId, { password: password, confirm: true });
  } catch (error) {
    await recordProblem({ area: "account", title: "An account couldn't be set up", details: describeError(error), email: link.email });
    return jsonResponse(502, { error: "Your account couldn't be set up just now. Please try again in a minute." });
  }
  await useUpSetupLink(body.token, link.userId);
  const requestList = await getAdminDocument("alpha-requests", { requests: [] });
  if (noteAccountReady(requestList, link.email)) {
    await saveAdminDocument("alpha-requests", requestList);
  }
  logEvent("account", "set-up", { email: link.email });
  return jsonResponse(200, { email: link.email });
});
