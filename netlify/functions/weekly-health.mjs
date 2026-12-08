// Monday mornings (the schedule is in netlify.toml): emails Michelle how alpha requests and invites
// went last week, and every open problem. See lib/weekly-health.mjs.

import { connectStorage } from "../lib/storage.mjs";
import { sendWeeklyHealthEmail } from "../lib/weekly-health.mjs";
import { recordProblem, describeError, logEvent } from "../lib/problems.mjs";

export const handler = async function (event) {
  try {
    connectStorage(event);
    const result = await sendWeeklyHealthEmail();
    logEvent("health", result.sent ? "weekly-email-sent" : "weekly-email-failed", { error: result.error || "" });
    if (!result.sent) {
      await recordProblem({ area: "email", title: "The weekly health email didn't send", details: result.error, sameAs: "weekly-health-email", emailAlert: false });
    }
  } catch (error) {
    console.error("[sequel-keeper] weekly health email failed:", error);
    await recordProblem({ area: "server", title: "The weekly health email couldn't be put together", details: describeError(error), sameAs: "weekly-health-failed" });
  }
  return { statusCode: 200 };
};
