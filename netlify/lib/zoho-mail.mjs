// Email sent by the site itself, from Michelle's Zoho Mail account (info@michellebrenner.com by
// default). Used for alpha invites and for alerts about problems.
//
// Why not Netlify Identity's own emails: they stopped arriving in November 2026 (the same thing
// happened on missingcipher.com), and sending them from your own address needs Netlify Pro.
//
// Settings (Netlify: Project configuration > Environment variables), the same values the
// missing-cipher site uses:
//   ZOHO_CLIENT_ID, ZOHO_CLIENT_SECRET, ZOHO_REFRESH_TOKEN   the Zoho API app and its refresh token
//   ZOHO_MAIL_ACCOUNT_ID                                     the Zoho Mail account that sends
//   ZOHO_MAIL_FROM        optional, defaults to info@michellebrenner.com
//   ZOHO_ACCOUNTS_URL     optional, defaults to https://accounts.zoho.com
//   ZOHO_MAIL_API_URL     optional, defaults to https://mail.zoho.com
//
// Zoho allows only about 10 new access tokens per refresh token every 10 minutes, so one is kept
// and reused (in memory, and in the admin store for other function instances) until it's close
// to expiring.

import crypto from "node:crypto";
import { getAdminDocument, saveAdminDocument } from "./storage.mjs";

const DEFAULT_FROM_ADDRESS = "info@michellebrenner.com";
const TOKEN_DOCUMENT = "zoho-access-token";
const TOKEN_REFRESH_MARGIN_MILLISECONDS = 5 * 60 * 1000;

let tokenInMemory = null;

function settingValue(name) {
  return String(process.env[name] || "").trim();
}

export function zohoMailSettings() {
  const clientId = settingValue("ZOHO_CLIENT_ID");
  const clientSecret = settingValue("ZOHO_CLIENT_SECRET");
  const refreshToken = settingValue("ZOHO_REFRESH_TOKEN");
  const accountId = settingValue("ZOHO_MAIL_ACCOUNT_ID");
  if (!clientId || !clientSecret || !refreshToken || !accountId) {
    return null;
  }
  return {
    clientId: clientId,
    clientSecret: clientSecret,
    refreshToken: refreshToken,
    accountId: accountId,
    fromAddress: settingValue("ZOHO_MAIL_FROM") || DEFAULT_FROM_ADDRESS,
    accountsUrl: settingValue("ZOHO_ACCOUNTS_URL") || "https://accounts.zoho.com",
    mailApiUrl: settingValue("ZOHO_MAIL_API_URL") || "https://mail.zoho.com"
  };
}

export function zohoMailConfigured() {
  return zohoMailSettings() !== null;
}

function stillFresh(savedToken, refreshToken) {
  return Boolean(
    savedToken &&
      savedToken.accessToken &&
      savedToken.refreshTokenHash === hashRefreshToken(refreshToken) &&
      savedToken.expiresAt - Date.now() > TOKEN_REFRESH_MARGIN_MILLISECONDS
  );
}

// The refresh token itself is never saved; a hash tells whether a saved access token came from it.
function hashRefreshToken(refreshToken) {
  return crypto.createHash("sha256").update("zoho|" + refreshToken).digest("hex").slice(0, 16);
}

async function accessToken(settings) {
  if (stillFresh(tokenInMemory, settings.refreshToken)) {
    return tokenInMemory.accessToken;
  }
  const savedToken = await getAdminDocument(TOKEN_DOCUMENT, null).catch(function () {
    return null;
  });
  if (stillFresh(savedToken, settings.refreshToken)) {
    tokenInMemory = savedToken;
    return savedToken.accessToken;
  }
  const tokenResponse = await fetch(settings.accountsUrl + "/oauth/v2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      refresh_token: settings.refreshToken,
      client_id: settings.clientId,
      client_secret: settings.clientSecret,
      grant_type: "refresh_token"
    }).toString()
  });
  const tokenBody = await tokenResponse.json().catch(function () {
    return {};
  });
  if (!tokenResponse.ok || !tokenBody.access_token) {
    throw new Error("Zoho wouldn't give an access token: " + (tokenBody.error || tokenResponse.status));
  }
  const lifetimeSeconds = Number(tokenBody.expires_in) > 0 ? Number(tokenBody.expires_in) : 3600;
  tokenInMemory = {
    accessToken: tokenBody.access_token,
    refreshTokenHash: hashRefreshToken(settings.refreshToken),
    expiresAt: Date.now() + lifetimeSeconds * 1000
  };
  await saveAdminDocument(TOKEN_DOCUMENT, tokenInMemory).catch(function (error) {
    console.error("[email] Couldn't save the Zoho access token for reuse:", error.message);
  });
  return tokenInMemory.accessToken;
}

// Sends a plain-text email. Never throws: answers { sent: true } or { sent: false, error }.
export async function sendEmail(toAddress, subject, bodyText) {
  const settings = zohoMailSettings();
  if (!settings) {
    return { sent: false, error: "Zoho Mail isn't set up for this site (the ZOHO_ settings are missing)." };
  }
  try {
    const token = await accessToken(settings);
    const response = await fetch(settings.mailApiUrl + "/api/accounts/" + encodeURIComponent(settings.accountId) + "/messages", {
      method: "POST",
      headers: { Authorization: "Zoho-oauthtoken " + token, "Content-Type": "application/json" },
      body: JSON.stringify({ fromAddress: settings.fromAddress, toAddress: toAddress, subject: subject, content: bodyText, mailFormat: "plaintext" })
    });
    if (!response.ok) {
      const details = await response.text().catch(function () {
        return "";
      });
      return { sent: false, error: "Zoho Mail answered " + response.status + ": " + details.slice(0, 300) };
    }
    return { sent: true };
  } catch (error) {
    return { sent: false, error: error.message };
  }
}

export function forgetZohoTokenForTests() {
  tokenInMemory = null;
}

// For the settings check: can this site get a Zoho access token? Sends nothing.
export async function checkZohoAccess() {
  const settings = zohoMailSettings();
  if (!settings) {
    return { ok: false, detail: "ZOHO_CLIENT_ID, ZOHO_CLIENT_SECRET, ZOHO_REFRESH_TOKEN or ZOHO_MAIL_ACCOUNT_ID is missing." };
  }
  try {
    await accessToken(settings);
    return { ok: true, detail: "Zoho Mail accepted the settings." };
  } catch (error) {
    return { ok: false, detail: error.message + ". A value may be a pasted mask (asterisks) instead of the real secret." };
  }
}
