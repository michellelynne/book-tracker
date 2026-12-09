// Security checks that run with the rest of the tests: no secrets in the code, sign-in required on
// every private endpoint, admin-only stats, test mode only in local development, and the site's
// security headers. Dependency vulnerabilities are checked by `npm audit` in `npm test`.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const projectRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");

function filesUnder(folder) {
  const found = [];
  for (const entry of fs.readdirSync(path.join(projectRoot, folder), { withFileTypes: true })) {
    const relativePath = path.join(folder, entry.name);
    if (entry.isDirectory()) {
      found.push(...filesUnder(relativePath));
    } else if (/\.(m?js|html|css|toml|json)$/.test(entry.name)) {
      found.push(relativePath);
    }
  }
  return found;
}

const sourceFiles = filesUnder("public").concat(filesUnder("netlify"), ["netlify.toml"]);

test("no secrets are written into the code", function () {
  const secretPatterns = [
    { name: "a bearer token", pattern: /Bearer\s+[A-Za-z0-9\-_.]{20,}/ },
    { name: "a JSON web token", pattern: /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/ },
    { name: "a private key", pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
    { name: "an API key", pattern: /(sk|pk|rk)_(live|test)_[A-Za-z0-9]{16,}|AKIA[0-9A-Z]{16}/ },
    { name: "a token assigned in code", pattern: /(HARDCOVER_TOKEN|DATA_ENCRYPTION_KEY|ZOHO_CLIENT_SECRET|ZOHO_REFRESH_TOKEN)\s*[:=]\s*["'][^"']{8,}["']/ }
  ];
  const problems = [];
  sourceFiles.forEach(function (relativePath) {
    const text = fs.readFileSync(path.join(projectRoot, relativePath), "utf8");
    secretPatterns.forEach(function (check) {
      if (check.pattern.test(text)) {
        problems.push(relativePath + " looks like it contains " + check.name);
      }
    });
  });
  assert.deepEqual(problems, []);
});

test(".env files are never committed", function () {
  const ignored = fs.readFileSync(path.join(projectRoot, ".gitignore"), "utf8").split("\n").map(function (line) {
    return line.trim();
  });
  assert.ok(ignored.includes(".env"), ".gitignore must list .env");
});

test("every private endpoint requires sign-in", function () {
  // submission-created runs for Netlify form submissions (the alpha request form, filled in by
  // people who aren't signed in yet); it can only add a pending request that an admin must approve.
  // account-setup is opened from the invite email's link, before the person has a password; the
  // long random token in the link is its proof. client-problem takes error reports from any
  // browser and only adds to the problem log. problem-digest answers only the uptime monitor,
  // which proves who it is with DIGEST_KEY (tested in problem-digest.test.mjs), and
  // deploy-succeeded runs when Netlify finishes a deploy and only checks and reports.
  const publicEndpoints = ["local-session.mjs", "scheduled-check.mjs", "submission-created.mjs", "account-setup.mjs", "client-problem.mjs", "problem-digest.mjs", "deploy-succeeded.mjs"];
  const problems = [];
  fs.readdirSync(path.join(projectRoot, "netlify/functions")).forEach(function (fileName) {
    if (publicEndpoints.includes(fileName)) {
      return;
    }
    const text = fs.readFileSync(path.join(projectRoot, "netlify/functions", fileName), "utf8");
    if (!/signedInUser\(context\)/.test(text)) {
      problems.push(fileName + " doesn't check who is signed in");
    }
  });
  assert.deepEqual(problems, []);
});

test("the stats endpoint is admins only", function () {
  const text = fs.readFileSync(path.join(projectRoot, "netlify/functions/admin-stats.mjs"), "utf8");
  assert.match(text, /if \(!isAdmin\(user\)\)/);
});

test("the accounts, problems and alpha request endpoints are admins only", function () {
  ["admin-accounts.mjs", "admin-problems.mjs", "alpha-requests.mjs", "admin-health.mjs"].forEach(function (fileName) {
    const text = fs.readFileSync(path.join(projectRoot, "netlify/functions", fileName), "utf8");
    assert.match(text, /if \(!isAdmin\((user|signedIn)\)\)/, fileName + " must check for an admin");
  });
});

test("every function records its failures in the problem log", function () {
  const loggedSeparately = ["client-problem.mjs", "local-session.mjs", "deploy-succeeded.mjs"];
  const problems = [];
  fs.readdirSync(path.join(projectRoot, "netlify/functions")).forEach(function (fileName) {
    if (loggedSeparately.includes(fileName)) {
      return;
    }
    const text = fs.readFileSync(path.join(projectRoot, "netlify/functions", fileName), "utf8");
    if (!/export const handler = withProblemLog\(/.test(text)) {
      problems.push(fileName + " isn't wrapped in withProblemLog");
    }
  });
  assert.deepEqual(problems, []);
});

test("the local test reader only exists under netlify dev", async function () {
  const { localTestUser, signedInUser } = await import("../netlify/lib/http.mjs");
  const savedValue = process.env.NETLIFY_DEV;
  try {
    delete process.env.NETLIFY_DEV;
    assert.equal(localTestUser(), null);
    assert.equal(signedInUser({ clientContext: {} }), null);
    process.env.NETLIFY_DEV = "true";
    assert.ok(localTestUser());
  } finally {
    if (savedValue === undefined) {
      delete process.env.NETLIFY_DEV;
    } else {
      process.env.NETLIFY_DEV = savedValue;
    }
  }
});

test("pages load no inline scripts", function () {
  const problems = [];
  sourceFiles.filter(function (relativePath) {
    return relativePath.endsWith(".html");
  }).forEach(function (relativePath) {
    const text = fs.readFileSync(path.join(projectRoot, relativePath), "utf8");
    if (/<script(?![^>]*\bsrc=)[^>]*>/i.test(text)) {
      problems.push(relativePath + " has an inline <script>");
    }
  });
  assert.deepEqual(problems, []);
});

test("the site sends security headers", function () {
  const config = fs.readFileSync(path.join(projectRoot, "netlify.toml"), "utf8");
  ["X-Content-Type-Options", "X-Frame-Options", "Referrer-Policy", "Strict-Transport-Security", "Content-Security-Policy"].forEach(function (headerName) {
    assert.ok(config.includes(headerName), "netlify.toml is missing " + headerName);
  });
});

test("links that open a new tab can't reach back into the app", function () {
  const problems = [];
  sourceFiles.forEach(function (relativePath) {
    const text = fs.readFileSync(path.join(projectRoot, relativePath), "utf8");
    const newTabLinks = text.match(/target=\\?"_blank\\?"[^>]*/g) || [];
    newTabLinks.forEach(function (link) {
      if (!/noopener/.test(link)) {
        problems.push(relativePath + ": " + link.slice(0, 60));
      }
    });
  });
  assert.deepEqual(problems, []);
});

test("alpha invite requests are admins only", function () {
  const text = fs.readFileSync(path.join(projectRoot, "netlify/functions/alpha-requests.mjs"), "utf8");
  assert.match(text, /if \(!isAdmin\(user\)\)\s*\{\s*return jsonResponse\(403/);
});
