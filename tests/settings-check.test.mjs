// The settings check: the live site's settings are tested after every deploy and from the admin
// page, so a missing Hardcover token, a pasted asterisk mask, or an alert address that isn't an
// email address (each of which broke the alpha once) is caught, logged, and in the next morning's
// problem email.

import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { useMemoryStorageForTests } from "../netlify/lib/storage.mjs";
import { forgetZohoTokenForTests } from "../netlify/lib/zoho-mail.mjs";
import { listProblems } from "../netlify/lib/problems.mjs";
import { looksMasked, checkSettingsOffline, checkSettings, runAndRecordSettingsCheck, lastSettingsCheck } from "../netlify/lib/settings-check.mjs";
import { handler as deploySucceeded } from "../netlify/functions/deploy-succeeded.mjs";
import { handler as adminHealth } from "../netlify/functions/admin-health.mjs";

const GOOD_SETTINGS = {
  HARDCOVER_TOKEN: "hardcover-token-for-tests",
  DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString("base64"),
  APP_CONTACT: "book-tracker (owner@example.com)",
  ZOHO_CLIENT_ID: "1000.client",
  ZOHO_CLIENT_SECRET: "client-secret",
  ZOHO_REFRESH_TOKEN: "1000.refresh",
  ZOHO_MAIL_ACCOUNT_ID: "12345"
};
const SETTING_NAMES = Object.keys(GOOD_SETTINGS).concat(["ALERT_EMAIL"]);
const ADMIN_CONTEXT = { clientContext: { user: { sub: "admin-1", app_metadata: { roles: ["admin"] } } } };

let fake;
let savedSettings;
const originalFetch = globalThis.fetch;
const originalLog = console.log;
const originalError = console.error;

beforeEach(function () {
  useMemoryStorageForTests();
  forgetZohoTokenForTests();
  savedSettings = {};
  SETTING_NAMES.forEach(function (name) {
    savedSettings[name] = process.env[name];
    delete process.env[name];
  });
  Object.assign(process.env, GOOD_SETTINGS);
  fake = { hardcoverAccepts: true, hardcoverMissingScope: "", zohoAccepts: true, emails: [] };
  globalThis.fetch = async function (address, options) {
    const reply = function (status, payload) {
      return new Response(JSON.stringify(payload), { status: status, headers: { "Content-Type": "application/json" } });
    };
    if (address === "https://api.hardcover.app/v1/graphql") {
      if (fake.hardcoverMissingScope) {
        return reply(403, { error: "insufficient_scope", error_description: "Token lacks a required scope", scope: fake.hardcoverMissingScope });
      }
      return fake.hardcoverAccepts ? reply(200, { data: { books: [{ id: 1 }] } }) : reply(401, { error: "invalid token" });
    }
    if (address === "https://accounts.zoho.com/oauth/v2/token") {
      return fake.zohoAccepts ? reply(200, { access_token: "zoho-access", expires_in: 3600 }) : reply(400, { error: "invalid_client" });
    }
    if (address === "https://mail.zoho.com/api/accounts/12345/messages") {
      fake.emails.push(JSON.parse(options.body));
      return reply(200, {});
    }
    return reply(404, {});
  };
  console.log = function () {};
  console.error = function () {};
});

afterEach(function () {
  globalThis.fetch = originalFetch;
  console.log = originalLog;
  console.error = originalError;
  SETTING_NAMES.forEach(function (name) {
    if (savedSettings[name] === undefined) {
      delete process.env[name];
    } else {
      process.env[name] = savedSettings[name];
    }
  });
});

function failing(result) {
  return result.checks.filter((check) => !check.ok).map((check) => check.name);
}

test("a copied Netlify mask is recognized as not the real value", function () {
  assert.equal(looksMasked("****************abcd"), true);
  assert.equal(looksMasked("********************"), true);
  assert.equal(looksMasked("1000.ABCDEFGHIJKLMNOP"), false);
  assert.equal(looksMasked(""), false);
});

test("the offline checks catch a mask, a missing encryption key and an alert address that isn't an email", function () {
  assert.deepEqual(checkSettingsOffline().filter((check) => !check.ok), [], "good settings pass");
  process.env.ZOHO_REFRESH_TOKEN = "****************1a2b";
  delete process.env.DATA_ENCRYPTION_KEY;
  process.env.ALERT_EMAIL = "book-tracker";
  const problems = checkSettingsOffline().filter((check) => !check.ok);
  assert.deepEqual(problems.map((check) => check.name), ["Secret values", "Data encryption", "Alert address"]);
  assert.match(problems[0].detail, /ZOHO_REFRESH_TOKEN/);
  assert.doesNotMatch(JSON.stringify(problems), /1a2b/, "a value is never shown");
});

test("good settings pass every check, with one real request each to Hardcover and Zoho", async function () {
  const result = await checkSettings();
  assert.equal(result.allOk, true, JSON.stringify(result.checks));
});

test("a missing Hardcover token fails the check", async function () {
  delete process.env.HARDCOVER_TOKEN;
  const result = await checkSettings();
  assert.deepEqual(failing(result), ["Hardcover (finding series)"]);
  assert.match(result.checks[0].detail, /HARDCOVER_TOKEN isn't set/);
});

test("a token Hardcover refuses fails the check", async function () {
  fake.hardcoverAccepts = false;
  assert.deepEqual(failing(await checkSettings()), ["Hardcover (finding series)"]);
});

test("Zoho settings that Zoho refuses, or that are missing, fail the check", async function () {
  fake.zohoAccepts = false;
  assert.deepEqual(failing(await checkSettings()), ["Zoho Mail (invites and alerts)"]);
  forgetZohoTokenForTests();
  delete process.env.ZOHO_CLIENT_SECRET;
  const missing = await checkSettings();
  assert.match(missing.checks[1].detail, /missing/);
});

test("after a deploy, a broken setting is logged for the morning email, and saved for the admin page", async function () {
  delete process.env.HARDCOVER_TOKEN;
  await deploySucceeded({ body: JSON.stringify({ payload: { context: "production", branch: "main" } }) });
  const problems = await listProblems();
  assert.equal(problems.length, 1);
  assert.equal(problems[0].title, "Setting problem: Hardcover (finding series)");
  assert.match(problems[0].details, /HARDCOVER_TOKEN isn't set/);
  assert.equal(fake.emails.length, 0, "nothing is emailed right away");
  const saved = await lastSettingsCheck();
  assert.equal(saved.allOk, false);
  assert.equal(saved.trigger, "after a production main deploy");
});

test("after a deploy with good settings, nothing is logged or emailed", async function () {
  await deploySucceeded({ body: "{}" });
  assert.equal((await listProblems()).length, 0);
  assert.equal(fake.emails.length, 0);
  assert.equal((await lastSettingsCheck()).allOk, true);
});

test("the admin page can read the last check and run a new one, and only admins can", async function () {
  await runAndRecordSettingsCheck("test");
  const last = JSON.parse((await adminHealth({ httpMethod: "GET" }, ADMIN_CONTEXT)).body).check;
  assert.equal(last.allOk, true);
  delete process.env.HARDCOVER_TOKEN;
  const ranNow = JSON.parse((await adminHealth({ httpMethod: "POST" }, ADMIN_CONTEXT)).body).check;
  assert.equal(ranNow.allOk, false);
  assert.equal(ranNow.trigger, "run from the admin page");
  const reader = { clientContext: { user: { sub: "reader-1", app_metadata: {} } } };
  assert.equal((await adminHealth({ httpMethod: "GET" }, reader)).statusCode, 403);
});

test("the check says what's wrong with how the token was pasted, without showing it", async function () {
  const { hardcoverTokenShapeProblem } = await import("../netlify/lib/hardcover.mjs");
  assert.equal(hardcoverTokenShapeProblem("aaa.bbb.ccc"), null);
  assert.equal(hardcoverTokenShapeProblem("Bearer aaa.bbb.ccc"), null, "a Bearer prefix is fine");
  assert.equal(hardcoverTokenShapeProblem("hc_pat_6abcdefghijklmnop"), null, "Hardcover's newer tokens have no dots");
  assert.equal(hardcoverTokenShapeProblem("Bearer hc_pat_6abcdefghijklmnop"), null);
  assert.match(hardcoverTokenShapeProblem('"aaa.bbb.ccc"'), /quote marks/);
  assert.match(hardcoverTokenShapeProblem("aaa.bbb\nccc"), /space or line break/);
  assert.match(hardcoverTokenShapeProblem("not-a-token"), /doesn't look like a Hardcover API token/);
  fake.hardcoverAccepts = false;
  process.env.HARDCOVER_TOKEN = '"secret.token.value"';
  const result = await checkSettings();
  assert.match(result.checks[0].detail, /Hardcover answered 401 \(invalid token\)/);
  assert.match(result.checks[0].detail, /quote marks/);
  assert.doesNotMatch(result.checks[0].detail, /secret\.token\.value/);
});

test("a token missing a permission says which one to add", async function () {
  process.env.HARDCOVER_TOKEN = "hc_pat_secretvalue";
  fake.hardcoverMissingScope = "read:books";
  const result = await checkSettings();
  assert.deepEqual(failing(result), ["Hardcover (finding series)"]);
  assert.match(result.checks[0].detail, /missing the "read:books" permission/);
  assert.doesNotMatch(result.checks[0].detail, /secretvalue/);
});
