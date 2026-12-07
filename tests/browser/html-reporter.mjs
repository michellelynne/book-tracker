// A small HTML report for the browser tests, like pytest-html: one row per test with its result,
// time and error, plus a link to the screenshot taken when a test fails.
// Used by `npm run test:browser`; the report is test-reports/browser/index.html.

import fs from "node:fs";
import path from "node:path";
import { reportFolder, fileNameFor } from "./helpers.mjs";

function escapeHtml(text) {
  return String(text).replace(/[&<>"]/g, function (character) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[character];
  });
}

export default async function* htmlReporter(source) {
  const results = [];
  for await (const event of source) {
    const data = event.data || {};
    // Only the tests themselves, not the files that hold them.
    if ((event.type === "test:pass" || event.type === "test:fail") && data.details && data.details.type !== "suite" && data.nesting === 0 && !/\.m?js$/.test(data.name)) {
      const skipped = data.skip !== undefined && data.skip !== false;
      const error = data.details.error;
      results.push({
        name: data.name,
        file: path.basename(data.file || ""),
        outcome: event.type === "test:fail" ? "failed" : skipped ? "skipped" : "passed",
        seconds: ((data.details.duration_ms || 0) / 1000).toFixed(1),
        message: error ? String((error.cause && error.cause.message) || error.message || error) : skipped && typeof data.skip === "string" ? data.skip : ""
      });
    }
  }
  const counts = { passed: 0, failed: 0, skipped: 0 };
  results.forEach(function (result) {
    counts[result.outcome] = counts[result.outcome] + 1;
  });
  const rows = results.map(function (result) {
    const screenshot = fileNameFor(result.name) + ".png";
    const hasScreenshot = result.outcome === "failed" && fs.existsSync(path.join(reportFolder, screenshot));
    return "<tr class=\"" + result.outcome + "\"><td>" + result.outcome + "</td><td>" + escapeHtml(result.file) + "</td><td>" + escapeHtml(result.name) +
      (result.message ? "<pre>" + escapeHtml(result.message) + "</pre>" : "") +
      (hasScreenshot ? '<a href="' + screenshot + '">Screenshot</a>' : "") +
      "</td><td>" + result.seconds + "s</td></tr>";
  }).join("\n");
  const html = "<!DOCTYPE html><html lang=\"en\"><head><meta charset=\"utf-8\"><title>Sequel Keeper browser tests</title><style>" +
    "body{font:15px/1.5 system-ui,sans-serif;margin:32px;color:#1f3346}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #dde3ea;padding:8px;text-align:left;vertical-align:top}" +
    "tr.passed td:first-child{color:#2e6b3a;font-weight:700}tr.failed td:first-child{color:#a3262c;font-weight:700}tr.skipped td:first-child{color:#6b7280}pre{white-space:pre-wrap;background:#f6f7f9;padding:8px;border-radius:6px}" +
    "</style></head><body><h1>Sequel Keeper browser tests</h1><p>" + new Date().toLocaleString() + ": " + counts.passed + " passed, " + counts.failed + " failed, " + counts.skipped + " skipped.</p>" +
    "<table><thead><tr><th>Result</th><th>File</th><th>Test</th><th>Time</th></tr></thead><tbody>" + rows + "</tbody></table></body></html>";
  fs.mkdirSync(reportFolder, { recursive: true });
  fs.writeFileSync(path.join(reportFolder, "index.html"), html);
  yield "Browser test report: " + path.join(reportFolder, "index.html") + "\n";
}
