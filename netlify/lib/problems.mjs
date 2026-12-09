// The problem log: anything that went wrong for a reader or for the site, kept where Michelle can
// see it (the Problems section of /admin.html). Modeled on the one on missingcipher.com. Nothing is
// emailed the moment it happens: every morning the uptime monitor (in the missing-cipher repo)
// collects the day's problems from problem-digest.mjs and sends Michelle one email.
//
// What records problems:
//   - every function, through withProblemLog below: a crash, or any answer of 500 or above;
//   - the known weak spots, with a plain description and who it happened to (an invite email
//     that didn't send, an account that couldn't be set up);
//   - readers' browsers (client-problem.mjs): script errors and calls to the site that failed.
//
// The same problem again (same kind, same person) adds to its count instead of making a new
// entry. Recording a problem never throws.
//
// logEvent writes one line to the function log (Netlify: Logs > Functions), so you can follow
// what happened even when nothing went wrong. Email addresses are shortened (c***@gmail.com).

import crypto from "node:crypto";
import { connectStorage, getAdminDocument, saveAdminDocument, listAdminDocumentNames, deleteAdminDocument } from "./storage.mjs";
import { jsonResponse } from "./http.mjs";

export const PROBLEM_AREAS = ["invite", "account", "email", "import", "series", "backup", "browser", "server"];
const MOST_DETAILS_LENGTH = 4000;
const KEEP_FIXED_DAYS = 90;
const SITE_ADDRESS = "https://sequel-keeper.netlify.app";

// Where emails about the site go: ALERT_EMAIL, else the email address inside APP_CONTACT (which is the
// label Hardcover asks for, like "book-tracker (someone@example.com)", not a plain address),
// else info@michellebrenner.com.
export function alertAddress() {
  const explicit = String(process.env.ALERT_EMAIL || "").trim();
  if (explicit) {
    return explicit;
  }
  const fromContact = /[^\s<>()"']+@[^\s<>()"']+\.[A-Za-z]{2,}/.exec(String(process.env.APP_CONTACT || ""));
  return fromContact ? fromContact[0] : "info@michellebrenner.com";
}

// "caryn@gmail.com" becomes "c***@gmail.com", for logs.
export function shortEmail(email) {
  const text = String(email || "");
  const atPosition = text.indexOf("@");
  if (atPosition < 1) {
    return text ? "***" : "";
  }
  return text.slice(0, 1) + "***" + text.slice(atPosition);
}

// One line in the function log: [sequel-keeper] invite approved email=c***@gmail.com result=sent
export function logEvent(area, what, details) {
  const parts = ["[sequel-keeper]", area, what];
  Object.keys(details || {}).forEach(function (name) {
    const value = name === "email" ? shortEmail(details[name]) : details[name];
    parts.push(name + "=" + String(value).replace(/\s+/g, " ").slice(0, 200));
  });
  console.log(parts.join(" "));
}

export function describeError(error) {
  if (error instanceof Error) {
    return String(error.stack || error.message).slice(0, MOST_DETAILS_LENGTH);
  }
  return String(error).slice(0, MOST_DETAILS_LENGTH);
}

function problemIdFor(text) {
  return crypto.createHash("sha256").update(text).digest("hex").slice(0, 24);
}

function problemDocumentName(problemId) {
  return "problems/" + problemId;
}

// Records a problem, or adds to the same open one.
// report: { area, title, details, email, sameAs }. Never throws.
export async function recordProblem(report) {
  try {
    const email = String(report.email || "").trim().toLowerCase();
    const area = PROBLEM_AREAS.includes(report.area) ? report.area : "server";
    const title = String(report.title || "Something went wrong").slice(0, 200);
    const details = String(report.details || "").slice(0, MOST_DETAILS_LENGTH);
    const problemId = problemIdFor(report.sameAs || [area, title, email].join("|"));
    const now = new Date().toISOString();
    const saved = await getAdminDocument(problemDocumentName(problemId), null);
    logEvent("problem", saved && saved.status === "open" ? "repeated" : "new", { area: area, title: title, email: email });

    if (saved && saved.status === "open") {
      saved.lastSeenAt = now;
      saved.count = saved.count + 1;
      saved.details = details || saved.details;
      await saveAdminDocument(problemDocumentName(problemId), saved);
      return saved;
    }

    // New, or back after being marked fixed: a fresh entry.
    const problem = { id: problemId, area: area, title: title, details: details, email: email, firstSeenAt: now, lastSeenAt: now, count: 1, status: "open" };
    await saveAdminDocument(problemDocumentName(problemId), problem);
    return problem;
  } catch (logError) {
    console.error("[sequel-keeper] couldn't record a problem:", report && report.title, logError);
    return null;
  }
}

export async function listProblems() {
  const problems = [];
  for (const documentName of await listAdminDocumentNames("problems/")) {
    const problem = await getAdminDocument(documentName, null);
    if (problem) {
      problems.push(problem);
    }
  }
  return problems.sort(function (firstProblem, secondProblem) {
    return String(secondProblem.lastSeenAt).localeCompare(String(firstProblem.lastSeenAt));
  });
}

// Problems last seen after since and up to until (Dates), newest first: what the daily email lists.
export async function problemsSeenBetween(since, until) {
  const sinceTime = since.getTime();
  const untilTime = until.getTime();
  return (await listProblems()).filter(function (problem) {
    const lastSeenTime = Date.parse(problem.lastSeenAt);
    return lastSeenTime > sinceTime && lastSeenTime <= untilTime;
  });
}

export async function markProblemFixed(problemId, note) {
  if (!/^[a-f0-9]{24}$/.test(String(problemId || ""))) {
    return null;
  }
  const problem = await getAdminDocument(problemDocumentName(problemId), null);
  if (!problem) {
    return null;
  }
  problem.status = "fixed";
  problem.fixedAt = new Date().toISOString();
  problem.fixedNote = String(note || "").slice(0, 500);
  await saveAdminDocument(problemDocumentName(problemId), problem);
  return problem;
}

// Fixed problems older than KEEP_FIXED_DAYS are dropped, so the list stays short.
export async function deleteOldFixedProblems(now) {
  const nowMilliseconds = now || Date.now();
  let deletedCount = 0;
  for (const problem of await listProblems()) {
    if (problem.status === "fixed" && problem.fixedAt && nowMilliseconds - Date.parse(problem.fixedAt) > KEEP_FIXED_DAYS * 24 * 60 * 60 * 1000) {
      await deleteAdminDocument(problemDocumentName(problem.id));
      deletedCount = deletedCount + 1;
    }
  }
  return deletedCount;
}

// Wraps a function's handler: logs each call that fails, and records a crash or an answer of 500
// or more in the problem log, so nothing breaks silently. The visitor gets a plain message.
export function withProblemLog(functionName, handler) {
  return async function (event, context) {
    // So the problem log can be written even when the handler fails before connecting.
    try {
      connectStorage(event);
    } catch (connectError) {
      // Not running on Netlify (unit tests), or no Blobs context: the log falls back to console only.
    }
    try {
      const response = await handler(event, context);
      if (response && response.statusCode >= 500) {
        let errorText = "";
        let adminDetail = "";
        try {
          const parsedBody = JSON.parse(response.body || "{}");
          errorText = parsedBody.error || "";
          adminDetail = parsedBody.adminDetail || "";
        } catch (parseError) {
          errorText = String(response.body || "").slice(0, 300);
        }
        logEvent("server", "failed", { function: functionName, status: response.statusCode, error: errorText });
        await recordProblem({
          area: "server",
          title: functionName + " answered " + response.statusCode + (errorText ? ": " + errorText.slice(0, 100) : ""),
          details: adminDetail ? errorText + "\n" + adminDetail : errorText,
          sameAs: "server|" + functionName + "|" + response.statusCode + "|" + errorText.slice(0, 100)
        });
      }
      return response;
    } catch (error) {
      console.error("[sequel-keeper] " + functionName + " crashed:", error);
      await recordProblem({
        area: "server",
        title: functionName + " crashed: " + String(error && error.message ? error.message : error).slice(0, 120),
        details: describeError(error),
        sameAs: "crash|" + functionName + "|" + String(error && error.message ? error.message : error).slice(0, 120)
      });
      return jsonResponse(500, { error: "Something went wrong on our side. It's been logged, so we can fix it." });
    }
  };
}
