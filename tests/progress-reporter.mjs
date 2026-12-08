// A short test report: a running "Tests: 12 of 46" line while tests run, then a summary.
// Names are only shown for tests that fail (with why) or are skipped (with the reason).
// For every test name, run `npm run test:verbose` instead.

import fs from "node:fs";

// The test files are on the command line (the shell expands tests/*.test.mjs), so the total is
// known before anything runs: count test("...") in each file.
function expectedTotal() {
  let total = 0;
  process.argv.filter(function (argument) {
    return argument.endsWith(".test.mjs") && fs.existsSync(argument);
  }).forEach(function (filePath) {
    const matches = fs.readFileSync(filePath, "utf8").match(/^\s*test\(\s*["'`]/gm);
    total = total + (matches ? matches.length : 0);
  });
  return total;
}

function isTestItself(data) {
  // Leave out the files themselves and any steps nested inside a test.
  return data.nesting === 0 && !/\.m?js$/.test(data.name || "") && (!data.details || data.details.type !== "suite");
}

export default async function* progressReporter(source) {
  const startedAt = Date.now();
  const onTerminal = Boolean(process.stdout.isTTY);
  let total = expectedTotal();
  let finished = 0;
  let passed = 0;
  let skipped = 0;
  const failures = [];
  const skips = [];
  let lastPrinted = -1;

  const progressLine = function () {
    return "Tests: " + finished + " of " + total + (failures.length ? " (" + failures.length + " failed)" : "");
  };

  for await (const event of source) {
    const data = event.data || {};
    if ((event.type === "test:pass" || event.type === "test:fail") && isTestItself(data)) {
      finished = finished + 1;
      total = Math.max(total, finished);
      const error = data.details && data.details.error;
      if (event.type === "test:fail") {
        const cause = error && (error.cause || error);
        failures.push({ name: data.name, file: data.file || "", message: String((cause && cause.message) || cause || "failed").split("\n").slice(0, 6).join("\n") });
      } else if (data.skip !== undefined && data.skip !== false) {
        skipped = skipped + 1;
        skips.push(data.name + (typeof data.skip === "string" ? ": " + data.skip : ""));
      } else {
        passed = passed + 1;
      }
      if (onTerminal) {
        // Rewrite the same line in place.
        yield "\r" + progressLine();
      } else if (finished - lastPrinted >= 10 || finished === total) {
        lastPrinted = finished;
        yield progressLine() + "\n";
      }
    }
  }

  const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
  let summary = (onTerminal ? "\n" : "") + "\n" + finished + " tests: " + passed + " passed, " + failures.length + " failed, " + skipped + " skipped (" + seconds + "s)\n";
  skips.forEach(function (skipLine) {
    summary = summary + "  skipped: " + skipLine + "\n";
  });
  failures.forEach(function (failure) {
    summary = summary + "\nFAILED: " + failure.name + (failure.file ? "\n  in " + failure.file.replace(process.cwd() + "/", "") : "") + "\n  " + failure.message.split("\n").join("\n  ") + "\n";
  });
  yield summary;
}
