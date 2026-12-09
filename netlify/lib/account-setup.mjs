// Set-up links: how an approved alpha reader gets into their account.
//
// Approving a request makes the account (or finds the one Netlify's old invite made), then the site
// emails a link to /#setup=<token>. That page asks for a password; account-setup.mjs sets it and
// confirms the account, and they sign in. Only a hash of each token is kept, so the stored list
// can't be used to set anyone's password. A link works for LINK_LIFETIME_DAYS and only once; a
// new link replaces the old one.

import crypto from "node:crypto";
import { getAdminDocument, saveAdminDocument, deleteAdminDocument } from "./storage.mjs";
import { sendEmail } from "./zoho-mail.mjs";

export const LINK_LIFETIME_DAYS = 7;
const SITE_ADDRESS = "https://sequel-keeper.netlify.app";
export const SHORTEST_PASSWORD = 8;

function tokenDocument(token) {
  return "setup-links/" + crypto.createHash("sha256").update(String(token)).digest("hex");
}

function latestLinkDocument(userId) {
  return "setup-latest/" + userId;
}

export function siteAddress() {
  return String(process.env.URL || SITE_ADDRESS).replace(/\/$/, "");
}

export function randomSecret() {
  return crypto.randomBytes(24).toString("base64url");
}

// Makes a new link for an account, replacing its last one. Returns the link.
export async function createSetupLink(user, siteOrigin) {
  const token = randomSecret();
  const previous = await getAdminDocument(latestLinkDocument(user.id), null);
  if (previous && previous.tokenDocument) {
    await deleteAdminDocument(previous.tokenDocument).catch(function () {
      return null;
    });
  }
  const createdAt = new Date().toISOString();
  await saveAdminDocument(tokenDocument(token), { userId: user.id, email: user.email, createdAt: createdAt });
  await saveAdminDocument(latestLinkDocument(user.id), { tokenDocument: tokenDocument(token), createdAt: createdAt });
  return (siteOrigin || siteAddress()) + "/#setup=" + token;
}

// The saved details for a token, or null when it's unknown or expired.
export async function readSetupLink(token, now) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(String(token || ""))) {
    return null;
  }
  const saved = await getAdminDocument(tokenDocument(token), null);
  if (!saved) {
    return null;
  }
  const ageMilliseconds = (now || Date.now()) - Date.parse(saved.createdAt);
  if (ageMilliseconds > LINK_LIFETIME_DAYS * 24 * 60 * 60 * 1000) {
    return null;
  }
  return saved;
}

export async function useUpSetupLink(token, userId) {
  await deleteAdminDocument(tokenDocument(token));
  await deleteAdminDocument(latestLinkDocument(userId)).catch(function () {
    return null;
  });
}

export async function lastSetupLinkSentAt(userId) {
  const latest = await getAdminDocument(latestLinkDocument(userId), null);
  return latest ? latest.createdAt : null;
}

function firstName(fullName) {
  const trimmed = String(fullName || "").trim();
  return trimmed ? trimmed.split(/\s+/)[0] : "there";
}

export function inviteEmail(fullName, link) {
  return {
    subject: "Sequel Keeper: your alpha invite",
    body:
      "Hi " + firstName(fullName) + ",\n\n" +
      "You're in! Thanks for helping test Sequel Keeper.\n\n" +
      "Choose your password here to finish setting up your account:\n\n" +
      link + "\n\n" +
      "The link works for " + LINK_LIFETIME_DAYS + " days. After that, sign in at " + siteAddress() + " with your email and that password.\n\n" +
      "Bring in your reading history from Libby, Goodreads or StoryGraph, and Sequel Keeper sorts it into worlds and series and tells you when the next book is coming.\n\n" +
      "If anything doesn't work, just reply to this email.\n\n" +
      "Michelle\n"
  };
}

export function newPasswordEmail(fullName, link) {
  return {
    subject: "Sequel Keeper: choose a new password",
    body:
      "Hi " + firstName(fullName) + ",\n\n" +
      "Here's your link to choose a new password for Sequel Keeper:\n\n" +
      link + "\n\n" +
      "It works for " + LINK_LIFETIME_DAYS + " days, once. If you didn't ask for this, you can ignore it and your password stays the same.\n\n" +
      "Michelle\n"
  };
}

// Makes a link and emails it: an invite for someone who hasn't set up their account yet, a new
// password link for someone who has. Answers { link, sent, error }: the link is always returned, so an
// admin can pass it on another way when the email doesn't send.
export async function sendSetupLink(user, siteOrigin) {
  const link = await createSetupLink(user, siteOrigin);
  const fullName = user.user_metadata && user.user_metadata.full_name;
  const message = user.confirmed_at ? newPasswordEmail(fullName, link) : inviteEmail(fullName, link);
  const result = await sendEmail(user.email, message.subject, message.body);
  return { link: link, sent: result.sent, error: result.error || "" };
}
