// The settings check: does the live site have every setting it needs, and do the services
// accept them? Runs after every deploy (netlify/functions/deploy-succeeded.mjs, which emails
// Michelle about anything wrong) and on demand from the admin page (admin-health.mjs).
//
// It never shows a setting's value, only whether it works. Missing alert email (APP_CONTACT
// without an address), a token pasted as Netlify's asterisk mask, or a missing token have each
// broken the alpha once; each has a check here.

import { checkHardcoverToken } from "./hardcover.mjs";
import { checkZohoAccess } from "./zoho-mail.mjs";
import { alertAddress, recordProblem, logEvent } from "./problems.mjs";
import { getAdminDocument, saveAdminDocument } from "./storage.mjs";

const EMAIL_PATTERN = /^[^\s@<>()"']+@[^\s@<>()"']+\.[A-Za-z]{2,}$/;
const LAST_CHECK_DOCUMENT = "settings-check/last";

function settingValue(name) {
  return String(process.env[name] || "").trim();
}

// A value that's only asterisks with a few characters at the end is Netlify's mask of a
// secret, copied instead of the real value.
export function looksMasked(value) {
  return /^\*{4,}[^*]{0,6}$/.test(String(value || "").trim());
}

// Checks that need no network: what's set, and whether it looks right.
export function checkSettingsOffline() {
  const checks = [];
  const masked = ["HARDCOVER_TOKEN", "ZOHO_CLIENT_ID", "ZOHO_CLIENT_SECRET", "ZOHO_REFRESH_TOKEN", "DATA_ENCRYPTION_KEY"].filter(function (name) {
    return looksMasked(settingValue(name));
  });
  checks.push(masked.length
    ? { name: "Secret values", ok: false, detail: masked.join(", ") + " looks like Netlify's asterisk mask, not the real value. Paste the real value in Netlify." }
    : { name: "Secret values", ok: true, detail: "No setting holds a copied mask." });
  checks.push(settingValue("DATA_ENCRYPTION_KEY")
    ? { name: "Data encryption", ok: true, detail: "DATA_ENCRYPTION_KEY is set." }
    : { name: "Data encryption", ok: false, detail: "DATA_ENCRYPTION_KEY isn't set, so readers' libraries are saved without encryption." });
  const address = alertAddress();
  checks.push(EMAIL_PATTERN.test(address)
    ? { name: "Alert address", ok: true, detail: "Alerts go to " + address + "." }
    : { name: "Alert address", ok: false, detail: "Alerts would go to \"" + address + "\", which isn't an email address. Set ALERT_EMAIL." });
  return checks;
}

// Everything, including one real request each to Hardcover and Zoho.
export async function checkSettings() {
  const hardcover = await checkHardcoverToken();
  const zoho = await checkZohoAccess();
  const checks = [
    Object.assign({ name: "Hardcover (finding series)" }, hardcover),
    Object.assign({ name: "Zoho Mail (invites and alerts)" }, zoho)
  ].concat(checkSettingsOffline());
  return { checkedAt: new Date().toISOString(), allOk: checks.every(function (check) { return check.ok; }), checks: checks };
}

// Runs the check, saves the result for the admin page, and logs (and emails) each problem.
export async function runAndRecordSettingsCheck(trigger) {
  const result = await checkSettings();
  result.trigger = trigger;
  await saveAdminDocument(LAST_CHECK_DOCUMENT, result).catch(function (error) {
    console.error("[sequel-keeper] couldn't save the settings check:", error.message);
  });
  logEvent("health", result.allOk ? "settings-ok" : "settings-problem", { trigger: trigger, failing: result.checks.filter(function (check) { return !check.ok; }).map(function (check) { return check.name; }).join("; ") });
  for (const check of result.checks) {
    if (!check.ok) {
      await recordProblem({ area: "server", title: "Setting problem: " + check.name, details: check.detail + "\nFound by the settings check (" + trigger + ").", sameAs: "settings|" + check.name });
    }
  }
  return result;
}

export async function lastSettingsCheck() {
  return getAdminDocument(LAST_CHECK_DOCUMENT, null);
}
