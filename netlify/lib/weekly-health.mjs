// The weekly health email, Monday mornings (netlify/functions/weekly-health.mjs): how alpha
// requests and invites went last week, and every problem from the problem log, so a slow leak
// shows up even when no single problem was loud enough to notice.
//
// Invites approved more than STUCK_AFTER_DAYS days ago whose account was never set up are listed
// by name: it usually means the invite email didn't arrive (the reason this email exists).

import { getAdminDocument } from "./storage.mjs";
import { listProblems, alertAddress, deleteOldFixedProblems } from "./problems.mjs";
import { stuckInvites } from "./alpha-requests.mjs";
import { sendEmail } from "./zoho-mail.mjs";

const WEEK_MILLISECONDS = 7 * 24 * 60 * 60 * 1000;
export const STUCK_AFTER_DAYS = 2;

function inLastWeek(isoTime, now) {
  return Boolean(isoTime) && now - Date.parse(isoTime) <= WEEK_MILLISECONDS;
}

export function measureWeeklyHealth(requestList, problems, now) {
  const requests = (requestList && requestList.requests) || [];
  return {
    newRequests: requests.filter(function (request) {
      return inLastWeek(request.requestedAt, now);
    }).length,
    approved: requests.filter(function (request) {
      return request.status === "approved" && inLastWeek(request.decidedAt, now);
    }).length,
    setUp: requests.filter(function (request) {
      return inLastWeek(request.accountReadyAt, now);
    }).length,
    pending: requests.filter(function (request) {
      return request.status === "pending";
    }).length,
    stuck: stuckInvites(requestList, STUCK_AFTER_DAYS, now),
    problemsThisWeek: problems.filter(function (problem) {
      return inLastWeek(problem.lastSeenAt, now);
    }),
    openProblems: problems.filter(function (problem) {
      return problem.status === "open";
    })
  };
}

export function weeklyHealthEmail(health) {
  const lines = ["Last 7 days on Sequel Keeper:", ""];
  lines.push("Alpha requests: " + health.newRequests + " new, " + health.pending + " waiting for you.");
  lines.push("Invites: " + health.approved + " approved, " + health.setUp + " accounts set up.");
  if (health.stuck.length) {
    lines.push("");
    lines.push("Approved but never set up (the invite may not have arrived):");
    health.stuck.forEach(function (request) {
      lines.push("  - " + (request.name ? request.name + " " : "") + request.email + (request.inviteEmailSent === false ? " (the email didn't send)" : ""));
    });
    lines.push("Resend from Accounts on https://sequel-keeper.netlify.app/admin.html, or copy their set-up link.");
  }
  lines.push("");
  if (!health.problemsThisWeek.length) {
    lines.push("Problems this week: none.");
  } else {
    lines.push("Problems this week: " + health.problemsThisWeek.length + ".");
    const countsByArea = {};
    health.problemsThisWeek.forEach(function (problem) {
      countsByArea[problem.area] = (countsByArea[problem.area] || 0) + problem.count;
    });
    Object.keys(countsByArea).sort().forEach(function (area) {
      lines.push("  " + area + ": " + countsByArea[area] + (countsByArea[area] === 1 ? " time" : " times"));
    });
  }
  lines.push("");
  if (!health.openProblems.length) {
    lines.push("Open problems: none. Everything's working.");
  } else {
    lines.push("Open problems (" + health.openProblems.length + "). See them at https://sequel-keeper.netlify.app/admin.html#problems");
    health.openProblems.slice(0, 15).forEach(function (problem) {
      lines.push("  - " + problem.title + (problem.email ? " (" + problem.email + ")" : "") + ", " + problem.count + (problem.count === 1 ? " time" : " times"));
    });
  }
  const attentionCount = health.openProblems.length + health.stuck.length;
  return {
    subject: attentionCount === 0
      ? "Sequel Keeper weekly health: all good"
      : "Sequel Keeper weekly health: " + attentionCount + (attentionCount === 1 ? " thing" : " things") + " to look at",
    body: lines.join("\n") + "\n"
  };
}

export async function sendWeeklyHealthEmail(now) {
  const nowMilliseconds = now || Date.now();
  await deleteOldFixedProblems(nowMilliseconds);
  const requestList = await getAdminDocument("alpha-requests", { requests: [] });
  const message = weeklyHealthEmail(measureWeeklyHealth(requestList, await listProblems(), nowMilliseconds));
  return sendEmail(alertAddress(), message.subject, message.body);
}
