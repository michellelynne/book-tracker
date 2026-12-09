// Alpha invites sent by the site itself (Zoho Mail, not Netlify's mailer), setting up an account
// from the emailed link, the admin page's account tools, and the problem log (which emails nothing
// itself: its problems go in the uptime monitor's morning email, see problem-digest.test.mjs).
// Netlify Identity and Zoho are stood in for by a fake fetch; storage is kept in memory.

import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { useMemoryStorageForTests, getAdminDocument, saveAdminDocument } from "../netlify/lib/storage.mjs";
import { forgetZohoTokenForTests } from "../netlify/lib/zoho-mail.mjs";
import { recordProblem, listProblems, markProblemFixed, withProblemLog, shortEmail, alertAddress } from "../netlify/lib/problems.mjs";
import { createSetupLink, readSetupLink, LINK_LIFETIME_DAYS } from "../netlify/lib/account-setup.mjs";
import { measureWeeklyHealth, weeklyHealthEmail } from "../netlify/lib/weekly-health.mjs";
import { handler as alphaRequests } from "../netlify/functions/alpha-requests.mjs";
import { handler as accountSetup } from "../netlify/functions/account-setup.mjs";
import { handler as adminAccounts } from "../netlify/functions/admin-accounts.mjs";
import { handler as clientProblem } from "../netlify/functions/client-problem.mjs";

const IDENTITY = { url: "https://identity.test/.netlify/identity", token: "identity-admin-token" };
const ADMIN = { sub: "admin-1", email: "admin@example.com", app_metadata: { roles: ["admin"] } };
const ZOHO_SETTINGS = { ZOHO_CLIENT_ID: "client", ZOHO_CLIENT_SECRET: "secret", ZOHO_REFRESH_TOKEN: "refresh", ZOHO_MAIL_ACCOUNT_ID: "12345" };

let fake;
const originalFetch = globalThis.fetch;
const originalLog = console.log;
const originalError = console.error;

// A pretend Netlify Identity and Zoho Mail. Records every call; emails land in fake.emails.
function startFakeServices() {
  fake = { users: [], emails: [], calls: [], tokenRequests: 0, zohoFails: false, nextUserNumber: 1 };
  globalThis.fetch = async function (address, options) {
    const method = (options && options.method) || "GET";
    const body = options && options.body ? options.body : "";
    fake.calls.push({ method: method, address: address, body: body });
    const reply = function (status, payload) {
      return new Response(JSON.stringify(payload), { status: status, headers: { "Content-Type": "application/json" } });
    };
    if (address.startsWith(IDENTITY.url + "/admin/users")) {
      const path = address.slice((IDENTITY.url + "/admin/users").length).split("?")[0];
      if (method === "GET" && path === "") {
        return reply(200, { users: fake.users });
      }
      if (method === "POST" && path === "") {
        const parsed = JSON.parse(body);
        const user = { id: "user-000" + fake.nextUserNumber, email: parsed.email, confirmed_at: null, invited_at: null, created_at: new Date().toISOString(), user_metadata: parsed.user_metadata, app_metadata: {} };
        fake.nextUserNumber = fake.nextUserNumber + 1;
        fake.users.push(user);
        return reply(200, user);
      }
      const user = fake.users.find((candidate) => "/" + candidate.id === path);
      if (!user) {
        return reply(404, { msg: "User not found" });
      }
      if (method === "PUT") {
        const changes = JSON.parse(body);
        if (changes.confirm) {
          user.confirmed_at = new Date().toISOString();
        }
        if (changes.password) {
          user.password = changes.password;
        }
      }
      return reply(200, user);
    }
    if (address === "https://accounts.zoho.com/oauth/v2/token") {
      fake.tokenRequests = fake.tokenRequests + 1;
      return reply(200, { access_token: "zoho-access", expires_in: 3600 });
    }
    if (address === "https://mail.zoho.com/api/accounts/12345/messages") {
      if (fake.zohoFails) {
        return reply(500, { status: { description: "Zoho is down" } });
      }
      fake.emails.push(JSON.parse(body));
      return reply(200, { status: { code: 200 } });
    }
    return reply(404, {});
  };
}

beforeEach(function () {
  useMemoryStorageForTests();
  forgetZohoTokenForTests();
  startFakeServices();
  Object.assign(process.env, ZOHO_SETTINGS);
  delete process.env.NETLIFY_DEV;
  console.log = function () {};
  console.error = function () {};
});

afterEach(function () {
  globalThis.fetch = originalFetch;
  console.log = originalLog;
  console.error = originalError;
  Object.keys(ZOHO_SETTINGS).forEach(function (name) {
    delete process.env[name];
  });
});

function adminContext() {
  return { clientContext: { user: ADMIN, identity: IDENTITY } };
}

function post(body) {
  return { httpMethod: "POST", body: JSON.stringify(body), headers: { host: "sequel-keeper.netlify.app" } };
}

async function addPendingRequest(email, name) {
  const list = await getAdminDocument("alpha-requests", { requests: [] });
  list.requests.push({ id: "request-" + email, name: name, email: email, apps: [], note: "", requestedAt: new Date().toISOString(), status: "pending", decidedAt: null });
  await saveAdminDocument("alpha-requests", list);
}

function linkFromEmail(email) {
  const match = /https:\/\/sequel-keeper\.netlify\.app\/#setup=([A-Za-z0-9_-]+)/.exec(email.content);
  return match ? match[1] : "";
}

test("approving makes the account and emails a set-up link from Zoho Mail, not Netlify", async function () {
  await addPendingRequest("caryn@example.com", "Caryn DiMarco");
  const response = await alphaRequests(post({ id: "request-caryn@example.com", decision: "approve" }), adminContext());
  const result = JSON.parse(response.body);
  assert.equal(response.statusCode, 200);
  assert.equal(result.invite, "sent");
  assert.equal(fake.users.length, 1, "the account was made");
  assert.equal(fake.users[0].confirmed_at, null, "not confirmed until they choose a password");
  assert.equal(fake.calls.filter((call) => call.address.endsWith("/invite")).length, 0, "Netlify's invite email isn't used");
  assert.equal(fake.emails.length, 1);
  assert.equal(fake.emails[0].toAddress, "caryn@example.com");
  assert.equal(fake.emails[0].fromAddress, "info@michellebrenner.com");
  assert.equal(fake.emails[0].subject, "Sequel Keeper: your alpha invite");
  assert.match(fake.emails[0].content, /^Hi Caryn,/);
  assert.ok(linkFromEmail(fake.emails[0]), "the email holds the set-up link");
  const saved = (await getAdminDocument("alpha-requests")).requests[0];
  assert.equal(saved.status, "approved");
  assert.equal(saved.inviteEmailSent, true);
});

test("someone Netlify already invited gets the site's email, without a second account", async function () {
  fake.users.push({ id: "user-netlify-1", email: "susan@example.com", invited_at: "2026-12-08T18:35:00Z", confirmed_at: null, user_metadata: { full_name: "Susan" } });
  await addPendingRequest("susan@example.com", "Susan");
  const response = await alphaRequests(post({ id: "request-susan@example.com", decision: "approve" }), adminContext());
  assert.equal(JSON.parse(response.body).invite, "sent");
  assert.equal(fake.users.length, 1);
  assert.equal(fake.emails[0].toAddress, "susan@example.com");
});

test("when the invite email doesn't send, the request is still approved, the link comes back, and it's logged", async function () {
  fake.zohoFails = true;
  await addPendingRequest("dana@example.com", "Dana");
  const response = await alphaRequests(post({ id: "request-dana@example.com", decision: "approve" }), adminContext());
  const result = JSON.parse(response.body);
  assert.equal(response.statusCode, 200);
  assert.equal(result.invite, "email-failed");
  assert.match(result.link, /^https:\/\/sequel-keeper\.netlify\.app\/#setup=/);
  assert.match(result.error, /500/);
  const saved = (await getAdminDocument("alpha-requests")).requests[0];
  assert.equal(saved.status, "approved");
  assert.equal(saved.inviteEmailSent, false);
  const problems = await listProblems();
  assert.equal(problems.length, 1);
  assert.equal(problems[0].area, "invite");
  assert.equal(problems[0].email, "dana@example.com");
});

test("without Zoho settings the invite still gives a link to send by hand", async function () {
  delete process.env.ZOHO_REFRESH_TOKEN;
  await addPendingRequest("eli@example.com", "Eli");
  const result = JSON.parse((await alphaRequests(post({ id: "request-eli@example.com", decision: "approve" }), adminContext())).body);
  assert.equal(result.invite, "email-failed");
  assert.match(result.error, /isn't set up/);
  assert.ok(result.link);
});

test("someone with a confirmed account isn't sent an invite", async function () {
  fake.users.push({ id: "user-existing-1", email: "ada@example.com", confirmed_at: "2026-12-01T00:00:00Z" });
  await addPendingRequest("ada@example.com", "Ada");
  const result = JSON.parse((await alphaRequests(post({ id: "request-ada@example.com", decision: "approve" }), adminContext())).body);
  assert.equal(result.invite, "already-registered");
  assert.equal(fake.emails.length, 0);
});

test("resend emails a new link and the old one stops working", async function () {
  await addPendingRequest("caryn@example.com", "Caryn");
  await alphaRequests(post({ id: "request-caryn@example.com", decision: "approve" }), adminContext());
  const firstToken = linkFromEmail(fake.emails[0]);
  const resent = JSON.parse((await alphaRequests(post({ id: "request-caryn@example.com", decision: "resend" }), adminContext())).body);
  assert.equal(resent.invite, "sent");
  const secondToken = linkFromEmail(fake.emails[1]);
  assert.notEqual(firstToken, secondToken);
  assert.equal(await readSetupLink(firstToken), null);
  assert.ok(await readSetupLink(secondToken));
  assert.equal(fake.tokenRequests, 1, "one Zoho access token is reused for every email");
});

test("only admins can approve, and only approved requests can be resent", async function () {
  await addPendingRequest("caryn@example.com", "Caryn");
  const reader = { clientContext: { user: { sub: "reader-1", app_metadata: {} }, identity: IDENTITY } };
  assert.equal((await alphaRequests(post({ id: "request-caryn@example.com", decision: "approve" }), reader)).statusCode, 403);
  assert.equal((await alphaRequests(post({ id: "request-caryn@example.com", decision: "resend" }), adminContext())).statusCode, 400);
});

test("the set-up link sets their password, confirms them, and only works once", async function () {
  await addPendingRequest("caryn@example.com", "Caryn");
  await alphaRequests(post({ id: "request-caryn@example.com", decision: "approve" }), adminContext());
  const token = linkFromEmail(fake.emails[0]);
  const noSignIn = { clientContext: { identity: IDENTITY } };

  const check = await accountSetup(post({ action: "check", token: token }), noSignIn);
  assert.equal(check.statusCode, 200);
  assert.equal(JSON.parse(check.body).email, "caryn@example.com");

  const tooShort = await accountSetup(post({ action: "finish", token: token, password: "short" }), noSignIn);
  assert.equal(tooShort.statusCode, 400);

  const finished = await accountSetup(post({ action: "finish", token: token, password: "a-good-password" }), noSignIn);
  assert.equal(finished.statusCode, 200);
  assert.equal(fake.users[0].password, "a-good-password");
  assert.ok(fake.users[0].confirmed_at);
  assert.ok((await getAdminDocument("alpha-requests")).requests[0].accountReadyAt, "the request shows the account is set up");

  const again = await accountSetup(post({ action: "finish", token: token, password: "another-password" }), noSignIn);
  assert.equal(again.statusCode, 410);
  assert.equal(fake.users[0].password, "a-good-password");
});

test("set-up links expire after a week, and made-up tokens are refused", async function () {
  const link = await createSetupLink({ id: "user-0001", email: "caryn@example.com" }, "https://sequel-keeper.netlify.app");
  const token = link.split("#setup=")[1];
  assert.ok(await readSetupLink(token));
  const pastLifetime = Date.now() + (LINK_LIFETIME_DAYS * 24 + 1) * 60 * 60 * 1000;
  assert.equal(await readSetupLink(token, pastLifetime), null);
  assert.equal(await readSetupLink("made-up-token-made-up-token"), null);
  assert.equal(await readSetupLink("../../etc"), null);
  const response = await accountSetup(post({ action: "check", token: "made-up-token-made-up-token" }), { clientContext: { identity: IDENTITY } });
  assert.equal(response.statusCode, 410);
});

test("the admin accounts list shows who hasn't set up, and an admin can confirm or send a link", async function () {
  fake.users.push({ id: "user-netlify-1", email: "caryn@example.com", invited_at: "2026-12-08T18:35:00Z", confirmed_at: null, created_at: "2026-12-08T18:35:00Z", user_metadata: { full_name: "Caryn" } });
  fake.users.push({ id: "user-admin-01", email: "admin@example.com", confirmed_at: "2026-12-07T00:00:00Z", created_at: "2026-12-07T00:00:00Z", app_metadata: { roles: ["admin"] } });
  const listed = JSON.parse((await adminAccounts({ httpMethod: "GET", headers: {} }, adminContext())).body).accounts;
  assert.deepEqual(listed.map((account) => [account.email, account.status]), [["caryn@example.com", "invited"], ["admin@example.com", "confirmed"]]);

  const made = JSON.parse((await adminAccounts(post({ userId: "user-netlify-1", action: "make-setup-link" }), adminContext())).body);
  assert.match(made.link, /#setup=/);
  assert.equal(fake.emails.length, 0, "making a link doesn't email it");

  const sent = JSON.parse((await adminAccounts(post({ userId: "user-netlify-1", action: "send-setup-link" }), adminContext())).body);
  assert.match(sent.message, /Emailed a new set-up link/);
  assert.equal(fake.emails.length, 1);

  const resetForAdmin = JSON.parse((await adminAccounts(post({ userId: "user-admin-01", action: "send-setup-link" }), adminContext())).body);
  assert.match(resetForAdmin.message, /Emailed/);
  assert.equal(fake.emails[1].subject, "Sequel Keeper: choose a new password", "someone already set up gets a new password email, not an invite");

  const confirmed = await adminAccounts(post({ userId: "user-netlify-1", action: "confirm" }), adminContext());
  assert.equal(confirmed.statusCode, 200);
  assert.match(JSON.parse(confirmed.body).message, /send them a set-up link too/);
  assert.ok(fake.users[0].confirmed_at);
  assert.equal((await adminAccounts(post({ userId: "user-netlify-1", action: "confirm" }), adminContext())).statusCode, 400);

  const reader = { clientContext: { user: { sub: "reader-1", app_metadata: {} }, identity: IDENTITY } };
  assert.equal((await adminAccounts({ httpMethod: "GET", headers: {} }, reader)).statusCode, 403);
});

test("a problem is logged once with a count, isn't emailed, and opens again if it comes back after a fix", async function () {
  process.env.ALERT_EMAIL = "alerts@example.com";
  try {
    const first = await recordProblem({ area: "import", title: "An import failed", email: "Reader@Example.com", details: "boom" });
    await recordProblem({ area: "import", title: "An import failed", email: "reader@example.com", details: "boom again" });
    const problems = await listProblems();
    assert.equal(problems.length, 1);
    assert.equal(problems[0].count, 2);
    assert.equal(problems[0].details, "boom again");
    assert.equal(fake.emails.length, 0, "it waits for the morning email");
    await markProblemFixed(first.id, "fixed it");
    await recordProblem({ area: "import", title: "An import failed", email: "reader@example.com" });
    assert.equal((await listProblems())[0].status, "open");
    assert.equal((await listProblems())[0].count, 1, "a fresh entry");
    assert.equal(fake.emails.length, 0);
  } finally {
    delete process.env.ALERT_EMAIL;
  }
});

test("an outage sends no emails, but every problem is still logged", async function () {
  for (let problemNumber = 1; problemNumber <= 8; problemNumber = problemNumber + 1) {
    await recordProblem({ area: "server", title: "Problem number " + problemNumber });
  }
  assert.equal((await listProblems()).length, 8);
  assert.equal(fake.emails.length, 0);
});

test("a function that crashes or answers 500 is logged, and the reader gets a plain message", async function () {
  const crashing = withProblemLog("import-books", async function () {
    throw new Error("Hardcover said no");
  });
  const crashed = await crashing({ httpMethod: "POST" }, {});
  assert.equal(crashed.statusCode, 500);
  assert.match(JSON.parse(crashed.body).error, /It's been logged/);
  assert.doesNotMatch(crashed.body, /Hardcover said no/, "the reader doesn't see the inside details");

  const failing = withProblemLog("library", async function () {
    return { statusCode: 502, body: JSON.stringify({ error: "Storage was busy" }) };
  });
  assert.equal((await failing({}, {})).statusCode, 502);

  const fine = withProblemLog("settings", async function () {
    return { statusCode: 400, body: "{}" };
  });
  await fine({}, {});

  const titles = (await listProblems()).map((problem) => problem.title).sort();
  assert.deepEqual(titles, ["import-books crashed: Hardcover said no", "library answered 502: Storage was busy"]);
});

test("browsers can report problems, without the address's hash, and made-up kinds are ignored", async function () {
  const sent = await clientProblem(post({ kind: "request-failed", message: "Couldn't reach /api/library", page: "/#setup=secret-token-value", details: "TypeError" }));
  assert.equal(sent.statusCode, 204);
  await clientProblem(post({ kind: "anything", message: "spam", page: "/" }));
  await clientProblem(post({ kind: "script-error", message: "x is undefined", page: "https://elsewhere.example/" }));
  const problems = await listProblems();
  assert.equal(problems.length, 1);
  assert.equal(problems[0].area, "browser");
  assert.doesNotMatch(problems[0].details, /secret-token-value/);
  assert.equal(fake.emails.length, 0, "a reader stuck on a failed request waits for the morning email too");
});

test("the weekly health email lists invites that were approved but never set up", function () {
  const now = Date.parse("2026-12-14T12:30:00Z");
  const requestList = { requests: [
    { name: "Caryn DiMarco", email: "caryn@example.com", status: "approved", requestedAt: "2026-12-08T10:00:00Z", decidedAt: "2026-12-08T18:35:00Z" },
    { name: "Dana", email: "dana@example.com", status: "approved", requestedAt: "2026-12-09T10:00:00Z", decidedAt: "2026-12-09T18:00:00Z", inviteSentAt: "2026-12-09T18:00:00Z", inviteEmailSent: true, accountReadyAt: "2026-12-09T19:00:00Z" },
    { name: "Eli", email: "eli@example.com", status: "pending", requestedAt: "2026-12-13T10:00:00Z" },
    { name: "Fern", email: "fern@example.com", status: "approved", requestedAt: "2026-12-13T10:00:00Z", decidedAt: "2026-12-14T09:00:00Z", inviteSentAt: "2026-12-14T09:00:00Z", inviteEmailSent: true }
  ] };
  const health = measureWeeklyHealth(requestList, [], now);
  assert.equal(health.newRequests, 4);
  assert.equal(health.approved, 3);
  assert.equal(health.setUp, 1);
  assert.equal(health.pending, 1);
  assert.deepEqual(health.stuck.map((request) => request.email), ["caryn@example.com"], "Fern was invited today, so isn't stuck yet");
  const email = weeklyHealthEmail(health);
  assert.equal(email.subject, "Sequel Keeper weekly health: 1 thing to look at");
  assert.match(email.body, /Approved but never set up[\s\S]*Caryn DiMarco caryn@example.com/);
  assert.equal(weeklyHealthEmail(measureWeeklyHealth({ requests: [] }, [], now)).subject, "Sequel Keeper weekly health: all good");
});

test("logs shorten email addresses", function () {
  assert.equal(shortEmail("caryndi@gmail.com"), "c***@gmail.com");
  assert.equal(shortEmail(""), "");
  assert.equal(shortEmail("nonsense"), "***");
});

test("alerts go to a real address, even when APP_CONTACT is Hardcover's label text", async function () {
  const savedContact = process.env.APP_CONTACT;
  try {
    process.env.APP_CONTACT = "book-tracker (owner@example.com)";
    assert.equal(alertAddress(), "owner@example.com");
    process.env.APP_CONTACT = "book-tracker";
    assert.equal(alertAddress(), "info@michellebrenner.com", "no address in it: the default");
    process.env.ALERT_EMAIL = "alerts@example.com";
    assert.equal(alertAddress(), "alerts@example.com", "ALERT_EMAIL wins");
    delete process.env.ALERT_EMAIL;

    process.env.APP_CONTACT = "book-tracker (owner@example.com)";
    const missingToken = withProblemLog("find-series", async function () {
      return { statusCode: 503, body: JSON.stringify({ error: "Series lookup isn't available right now", adminDetail: "HARDCOVER_TOKEN isn't set in Netlify" }) };
    });
    await missingToken({}, {});
    assert.equal(fake.emails.length, 0, "it waits for the morning email");
    assert.match((await listProblems())[0].details, /HARDCOVER_TOKEN isn't set in Netlify/, "the problem says how to fix it");
  } finally {
    if (savedContact === undefined) {
      delete process.env.APP_CONTACT;
    } else {
      process.env.APP_CONTACT = savedContact;
    }
    delete process.env.ALERT_EMAIL;
  }
});
