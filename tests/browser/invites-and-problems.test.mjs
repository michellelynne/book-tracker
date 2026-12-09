// Browser tests: setting up an account from the invite email's link, and the admin page's
// Accounts and Problems sections (resend, copy a set-up link, confirm an email, mark fixed).

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { setUpSuite, withPage, PHONE, DESKTOP } from "./helpers.mjs";

let suite;
before(async function () {
  suite = await setUpSuite();
});
after(async function () {
  if (suite && suite.close) {
    await suite.close();
  }
});

const GOOD_TOKEN = "good-setup-token-for-tests-0001";

test("the invite link asks for a password, sets it, then offers Sign in", async function (context) {
  await withPage(suite, context, PHONE, async function (page) {
    await page.goto(suite.server.url + "/#setup=" + GOOD_TOKEN);
    await page.waitForSelector("#setupPassword");
    assert.match(await page.textContent("#setupView"), /caryn@example.com/);
    assert.equal(new URL(page.url()).hash, "", "the token is taken out of the address");
    await page.fill("#setupPassword", "short");
    await page.fill("#setupPasswordAgain", "short");
    await page.click("#setupSubmit");
    assert.match(await page.textContent("#setupError"), /at least 8 characters/);
    await page.fill("#setupPassword", "a-good-password");
    await page.fill("#setupPasswordAgain", "a-different-one");
    await page.click("#setupSubmit");
    assert.match(await page.textContent("#setupError"), /don't match/);
    await page.fill("#setupPasswordAgain", "a-good-password");
    await page.click("#setupSubmit");
    await page.waitForSelector("#setupSignIn");
    assert.match(await page.textContent("#setupView"), /You're all set/);
    const finishCall = suite.server.callsTo("account-setup").find((call) => call.body.action === "finish");
    assert.deepEqual(finishCall.body, { action: "finish", token: GOOD_TOKEN, password: "a-good-password" });
  });
});

test("an expired invite link says so and offers Sign in", async function (context) {
  await withPage(suite, context, PHONE, async function (page) {
    await page.goto(suite.server.url + "/#setup=an-old-token-that-expired-0001");
    await page.waitForSelector("#setupSignIn");
    assert.match(await page.textContent("#setupView"), /expired or was already used/);
    assert.equal(await page.$("#setupPassword"), null);
  });
});

test("the admin page lists accounts that aren't set up, and emails a set-up link", async function (context) {
  await withPage(suite, context, DESKTOP, async function (page) {
    await page.goto(suite.server.url + "/admin.html");
    await page.waitForSelector("#accounts .request-row");
    assert.match(await page.textContent("#accounts"), /Not set up yet \(1\)/);
    assert.match(await page.textContent("#accounts"), /caryn@example.com/);
    await page.click('[data-account="user-0001-caryn"][data-action="send-setup-link"]');
    await page.waitForFunction(() => /Emailed a new set-up link to caryn@example.com/.test(document.getElementById("accountStatus").textContent));
    assert.match(await page.textContent("#accounts"), /set-up link sent/);
  });
});

test("an admin can copy a set-up link to send another way", async function (context) {
  await withPage(suite, context, DESKTOP, async function (page) {
    await page.goto(suite.server.url + "/admin.html");
    await page.waitForSelector('[data-action="make-setup-link"]');
    await page.click('[data-account="user-0001-caryn"][data-action="make-setup-link"]');
    await page.waitForSelector("#setupLinkText");
    assert.equal(await page.inputValue("#setupLinkText"), "http://localhost/#setup=copied-link-for-tests-0001");
    assert.ok(await page.$("#copySetupLink"));
  });
});

test("an admin can confirm an account's email by hand", async function (context) {
  await withPage(suite, context, DESKTOP, async function (page) {
    await page.goto(suite.server.url + "/admin.html");
    await page.waitForSelector('[data-action="confirm"]');
    await page.click('[data-account="user-0001-caryn"][data-action="confirm"]');
    await page.waitForFunction(() => /Confirmed caryn@example.com/.test(document.getElementById("accountStatus").textContent));
    assert.match(await page.textContent("#accounts"), /Everyone invited has set up their account/);
  });
});

test("resending an invite whose email fails shows the link to copy", async function (context) {
  await withPage(suite, context, DESKTOP, async function (page) {
    await page.goto(suite.server.url + "/admin.html");
    await page.waitForSelector('[data-request="request-1"][data-decision="approve"]');
    await page.click('[data-request="request-1"][data-decision="approve"]');
    await page.waitForFunction(() => /Invite sent to dana@example.com/.test(document.getElementById("requestStatus").textContent));
    await page.click("#alphaRequests details summary");
    await page.click('[data-request="request-1"][data-decision="resend"]');
    await page.waitForFunction(() => /didn't send/.test(document.getElementById("requestStatus").textContent));
    assert.equal(await page.inputValue("#setupLinkText"), "http://localhost/#setup=resent-link-for-tests-0001");
  });
});

test("the problem log lists open problems and marks them fixed", async function (context) {
  await withPage(suite, context, DESKTOP, async function (page) {
    await page.goto(suite.server.url + "/admin.html");
    await page.waitForSelector("#problems [data-problem]");
    assert.match(await page.textContent("#problems h2"), /1 open/);
    assert.match(await page.textContent("#problems"), /An alpha invite email didn't send/);
    await page.click("#problems [data-problem]");
    await page.waitForFunction(() => /No open problems/.test(document.getElementById("problems").textContent));
    assert.match(await page.textContent("#problems"), /Fixed \(1\)/);
  });
});

test("the settings check shows what needs attention and can be run again", async function (context) {
  await withPage(suite, context, DESKTOP, async function (page) {
    await page.goto(suite.server.url + "/admin.html");
    await page.waitForSelector("#settingsCheck .request-row");
    const before = await page.textContent("#settingsCheck");
    assert.match(before, /Something needs attention/);
    assert.match(before, /HARDCOVER_TOKEN isn't set/);
    assert.match(before, /after a production main deploy/);
    await page.click("#runSettingsCheck");
    await page.waitForFunction(() => /Everything works/.test(document.getElementById("settingsCheck").textContent));
    assert.equal(suite.server.callsTo("admin-health").length, 2, "one read, then one run");
  });
});
