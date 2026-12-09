// Runs by itself after every successful deploy (Netlify calls functions with this name on the
// deploy-succeeded event). Checks that the site's settings work, and emails Michelle about any
// that don't, so a missing token is found minutes after a deploy instead of by a reader.

import { connectStorage } from "../lib/storage.mjs";
import { runAndRecordSettingsCheck } from "../lib/settings-check.mjs";
import { recordProblem, describeError } from "../lib/problems.mjs";

export const handler = async function (event) {
  try {
    connectStorage(event);
  } catch (connectError) {
    console.error("[sequel-keeper] settings check couldn't open storage:", connectError.message);
  }
  let deployContext = "deploy";
  try {
    const payload = JSON.parse(event.body || "{}").payload || {};
    deployContext = [payload.context, payload.branch].filter(Boolean).join(" ") || "deploy";
  } catch (parseError) {
    // The check still runs; only the label is generic.
  }
  try {
    await runAndRecordSettingsCheck("after a " + deployContext + " deploy");
  } catch (error) {
    await recordProblem({ area: "server", title: "The settings check after a deploy crashed", details: describeError(error), sameAs: "settings-check-crashed" });
  }
  return { statusCode: 200 };
};
