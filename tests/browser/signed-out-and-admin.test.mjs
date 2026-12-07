// Browser tests: the signed-out page (asking to join the alpha) and approving requests as an admin.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { setUpSuite, withPage, openApp, waitForCall, PHONE, DESKTOP } from "./helpers.mjs";

let suite;
before(async function () {
  suite = await setUpSuite();
});
after(async function () {
  if (suite && suite.close) {
    await suite.close();
  }
});

// Locally you're signed in as a test reader; "Sign out" shows the signed-out page instead.
// This browser has signed in before, so it shows Sign in first; "Ask to join" opens the form.
async function signOutLocally(page) {
  await openApp(page, suite);
  await page.click("#accountButton");
  await page.waitForSelector("#signInCta");
  const showForm = await page.$("#showAlphaForm");
  if (showForm) {
    await showForm.click();
  }
  await page.waitForSelector("#alphaForm");
}

test("someone who has signed in before sees Sign in first, not the alpha form", async function (context) {
  await withPage(suite, context, PHONE, async function (page) {
    await openApp(page, suite);
    await page.click("#accountButton");
    await page.waitForSelector("#signInCta");
    assert.match(await page.textContent("#library h2"), /Welcome back/);
    assert.equal(await page.$("#alphaForm"), null);
    await page.click("#showAlphaForm");
    await page.waitForSelector("#alphaForm");
    assert.ok(await page.$eval("#alphaName", (field) => field === document.activeElement), "the form's first field gets focus");
  });
});

test("after asking to join, coming back shows the request is in", async function (context) {
  await withPage(suite, context, PHONE, async function (page) {
    await page.goto(suite.server.url + "/");
    // A first-time visitor on this browser: nothing remembered, signed out.
    await page.evaluate(() => { localStorage.clear(); sessionStorage.setItem("localSignedOut", "yes"); });
    await page.reload();
    await page.waitForSelector("#alphaForm");
    await page.fill("#alphaEmail", "dana@example.com");
    await page.click("#alphaSubmit");
    await page.waitForSelector("#alphaDone:not(.hidden)");
    await page.reload();
    await page.waitForSelector("#signInCta");
    assert.match(await page.textContent("#library h2"), /Your request is in/);
  });
});

test("signing out locally shows the alpha request form, and Sign in comes back", async function (context) {
  await withPage(suite, context, PHONE, async function (page) {
    await signOutLocally(page);
    assert.equal((await page.textContent("#accountButton")).trim(), "Sign in");
    assert.ok(await page.$eval("#toolbar", (toolbar) => toolbar.classList.contains("hidden")), "no shelves toolbar when signed out");
    await page.click("#signInCta");
    await page.waitForSelector(".cubby");
  });
});

test("asking to join the alpha sends the form to Netlify Forms", async function (context) {
  await withPage(suite, context, PHONE, async function (page) {
    await signOutLocally(page);
    await page.fill("#alphaName", "Dana Reader");
    await page.fill("#alphaEmail", "dana@example.com");
    await page.check('input[name="uses_libby"]');
    await page.fill("#alphaNote", "I read a lot of series.");
    await page.click("#alphaSubmit");
    const fields = (await waitForCall(suite, "form:alpha-request"))[0].body;
    assert.equal(fields.email, "dana@example.com");
    assert.equal(fields.name, "Dana Reader");
    assert.equal(fields.uses_libby, "yes");
    assert.equal(fields["bot-field"], "");
    assert.equal(fields.subject, "Sequel Keeper: new alpha request", "the notification email subject starts with Sequel Keeper");
    await page.waitForSelector("#alphaDone:not(.hidden)");
    assert.ok(await page.$eval("#alphaDone", (done) => done === document.activeElement), "the thank-you message gets focus");
    assert.ok(await page.$eval("#alphaIntro", (intro) => intro.classList.contains("hidden")), "the intro is hidden so the message isn't repeated");
  });
});

test("the alpha form asks for an email before sending", async function (context) {
  await withPage(suite, context, PHONE, async function (page) {
    await signOutLocally(page);
    await page.click("#alphaSubmit");
    assert.match(await page.textContent("#alphaError"), /enter your email/);
    assert.equal(await page.getAttribute("#alphaEmail", "aria-invalid"), "true");
    assert.equal(suite.server.callsTo("form:alpha-request").length, 0);
  });
});

test("an admin approves one request and declines another", async function (context) {
  await withPage(suite, context, DESKTOP, async function (page) {
    await page.goto(suite.server.url + "/admin.html");
    await page.waitForSelector("#alphaRequests .request-row");
    assert.equal(await page.locator("#alphaRequests .request-row").count(), 2);
    await page.click('[data-request="request-1"][data-decision="approve"]');
    await page.waitForFunction(() => /Invite sent to dana@example.com/.test(document.getElementById("requestStatus").textContent));
    await page.click('[data-request="request-2"][data-decision="decline"]');
    await page.waitForFunction(() => /Declined eli@example.com/.test(document.getElementById("requestStatus").textContent));
    assert.match(await page.textContent("#alphaRequests"), /No requests waiting/);
    const decisions = suite.server.callsTo("alpha-requests").filter((call) => call.body.id).map((call) => [call.body.id, call.body.decision]);
    assert.deepEqual(decisions, [["request-1", "approve"], ["request-2", "decline"]]);
  });
});
