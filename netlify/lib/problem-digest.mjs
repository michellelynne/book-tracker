// What goes in Michelle's daily problem email for Sequel Keeper. The email itself is sent by the
// uptime monitor (uptime-monitor/worker.js in the missing-cipher repo): every morning it asks
// problem-digest.mjs for the problems seen since the morning before, adds the same from The
// Missing Cipher and its own site checks, and sends one email. On Mondays it also asks for the
// weekly health summary (weekly-health.mjs), which used to be its own email.
//
// The monitor proves who it is with DIGEST_KEY, a long random value set both here (Netlify) and
// on the Worker.

import crypto from "node:crypto";
import { listProblems, problemsSeenBetween } from "./problems.mjs";
import { currentWeeklyHealth } from "./weekly-health.mjs";

export const SITE_NAME = "Sequel Keeper";
export const PROBLEMS_PAGE = "https://sequel-keeper.netlify.app/admin.html#problems";
const MOST_DETAILS_IN_DIGEST = 300;

// True only when the given key is the DIGEST_KEY. Compares hashes, so the time taken says
// nothing about the key.
export function digestKeyMatches(givenKey, expectedKey) {
  if (!expectedKey || !givenKey) {
    return false;
  }
  const givenHash = crypto.createHash("sha256").update(String(givenKey)).digest();
  const expectedHash = crypto.createHash("sha256").update(String(expectedKey)).digest();
  return crypto.timingSafeEqual(givenHash, expectedHash);
}

// since and until are Dates. Each problem says whether it's new (first seen in the window) or an
// older one that happened again.
export async function buildProblemDigest(since, until, includeWeekly) {
  const sinceTime = since.getTime();
  const problems = (await problemsSeenBetween(since, until)).map(function (problem) {
    return {
      title: problem.title,
      area: problem.area,
      email: problem.email,
      count: problem.count,
      firstSeenAt: problem.firstSeenAt,
      lastSeenAt: problem.lastSeenAt,
      status: problem.status,
      isNew: Date.parse(problem.firstSeenAt) > sinceTime,
      details: String(problem.details || "").slice(0, MOST_DETAILS_IN_DIGEST)
    };
  });
  const weekly = includeWeekly ? await currentWeeklyHealth(until.getTime()) : null;
  const openCount = (await listProblems()).filter(function (problem) {
    return problem.status === "open";
  }).length;
  return { site: SITE_NAME, problemsPage: PROBLEMS_PAGE, since: since.toISOString(), until: until.toISOString(), problems: problems, openCount: openCount, weekly: weekly };
}
