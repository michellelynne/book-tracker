// The list of the day's problems the uptime monitor collects every morning
// (netlify/functions/problem-digest.mjs), including the weekly health summary on Mondays.

import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { useMemoryStorageForTests, saveAdminDocument } from "../netlify/lib/storage.mjs";
import { recordProblem, markProblemFixed } from "../netlify/lib/problems.mjs";
import { handler as problemDigest } from "../netlify/functions/problem-digest.mjs";

const DIGEST_KEY = "test-digest-key-0123456789";
const HOUR_MILLISECONDS = 60 * 60 * 1000;
const originalLog = console.log;
const originalNow = Date.now;
const RealDate = Date;

beforeEach(function () {
  useMemoryStorageForTests();
  console.log = function () {};
  process.env.DIGEST_KEY = DIGEST_KEY;
});

afterEach(function () {
  console.log = originalLog;
  delete process.env.DIGEST_KEY;
  globalThis.Date = RealDate;
  Date.now = originalNow;
});

// Pretends the clock says isoTime, for new Date() and Date.now().
function setClock(isoTime) {
  const pretendTime = RealDate.parse(isoTime);
  globalThis.Date = class extends RealDate {
    constructor(...dateArguments) {
      super(...(dateArguments.length ? dateArguments : [pretendTime]));
    }
    static now() {
      return pretendTime;
    }
  };
}

function ask(key, query, httpMethod) {
  return problemDigest({ httpMethod: httpMethod || "GET", headers: { authorization: "Bearer " + key }, queryStringParameters: query || {} }, {});
}

test("the problem list answers 404 to anyone without the key, and when no key is set", async function () {
  assert.equal((await ask("guess")).statusCode, 404);
  assert.equal((await problemDigest({ httpMethod: "GET", headers: {} }, {})).statusCode, 404);
  delete process.env.DIGEST_KEY;
  assert.equal((await ask(DIGEST_KEY)).statusCode, 404);
  process.env.DIGEST_KEY = DIGEST_KEY;
  assert.equal((await ask(DIGEST_KEY)).statusCode, 200);
});

test("the problem list holds the window's problems, new and repeated, and not older ones", async function () {
  setClock("2026-12-07T10:00:00Z");
  await recordProblem({ area: "series", title: "Series lookup failed" });
  await recordProblem({ area: "server", title: "An old problem, not seen since" });
  setClock("2026-12-08T15:00:00Z");
  await recordProblem({ area: "series", title: "Series lookup failed" });
  await recordProblem({ area: "invite", title: "An alpha invite email didn't send", email: "caryn@example.com", details: "Zoho said no\nCopy their set-up link" });
  setClock("2026-12-09T13:00:00Z");

  const response = await ask(DIGEST_KEY, { since: "2026-12-08T13:00:00Z", until: "2026-12-09T13:00:00Z" });
  assert.equal(response.statusCode, 200);
  const digest = JSON.parse(response.body);
  assert.equal(digest.site, "Sequel Keeper");
  assert.equal(digest.problemsPage, "https://sequel-keeper.netlify.app/admin.html#problems");
  const listed = digest.problems.map((problem) => [problem.title, problem.isNew, problem.count]).sort();
  assert.deepEqual(listed, [["An alpha invite email didn't send", true, 1], ["Series lookup failed", false, 2]]);
  assert.equal(digest.problems.find((problem) => problem.email === "caryn@example.com").details, "Zoho said no\nCopy their set-up link");
  assert.equal(digest.openCount, 3);
  assert.equal(digest.weekly, null);
});

test("the problem list adds the weekly health summary when asked, and counts only open problems", async function () {
  const fixedOne = await recordProblem({ area: "server", title: "Fixed already" });
  await markProblemFixed(fixedOne.id, "done");
  await saveAdminDocument("alpha-requests", { requests: [{ name: "Dana", email: "dana@example.com", status: "pending", requestedAt: new Date().toISOString() }] });
  const digest = JSON.parse((await ask(DIGEST_KEY, { weekly: "1" })).body);
  assert.equal(digest.openCount, 0);
  assert.equal(digest.problems.length, 1);
  assert.equal(digest.problems[0].status, "fixed");
  assert.equal(digest.weekly.subject, "Sequel Keeper weekly health: all good");
  assert.match(digest.weekly.body, /Alpha requests: 1 new, 1 waiting for you\./);
});

test("the problem list refuses a window that's backwards, unreadable or longer than 8 days", async function () {
  const now = Date.now();
  assert.equal((await ask(DIGEST_KEY, { since: "yesterday" })).statusCode, 400);
  assert.equal((await ask(DIGEST_KEY, { since: new Date(now).toISOString(), until: new Date(now - HOUR_MILLISECONDS).toISOString() })).statusCode, 400);
  assert.equal((await ask(DIGEST_KEY, { since: new Date(now - 9 * 24 * HOUR_MILLISECONDS).toISOString() })).statusCode, 400);
  assert.equal((await ask(DIGEST_KEY, {}, "POST")).statusCode, 405);
});
