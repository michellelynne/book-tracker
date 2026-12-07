// Stops a push when a branch has fewer tests than main, and names the tests that went missing.
//
// Michelle's rule: no test is deleted without asking her first. This check catches it if one slips through.
//
// Usage:
//   node scripts/check-test-count.mjs               compare this branch with origin/main
//   node scripts/check-test-count.mjs origin/other  compare with another branch or commit
//
// To push anyway after Michelle has agreed to remove a test:
//   ALLOW_FEWER_TESTS=1 git push

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const projectFolder = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const testFolder = "tests";
// A test is test("name", ...) in a .test.mjs file.
const testPattern = /^\s*test\(\s*(["'`])(.+?)\1/gm;

function runGit(gitArguments) {
  try {
    return execFileSync("git", gitArguments, { cwd: projectFolder, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch (error) {
    return null;
  }
}

function testsInFile(filePath, fileText) {
  const found = new Set();
  if (!filePath.endsWith(".test.mjs")) {
    return found;
  }
  for (const match of fileText.matchAll(testPattern)) {
    found.add(filePath + " :: " + match[2]);
  }
  return found;
}

function testFilesIn(folder) {
  const files = [];
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    const entryPath = path.join(folder, entry.name);
    if (entry.isDirectory() && entry.name !== "node_modules") {
      files.push(...testFilesIn(entryPath));
    } else if (entry.isFile()) {
      files.push(entryPath);
    }
  }
  return files;
}

function testsInWorkingFolder() {
  let found = new Set();
  for (const filePath of testFilesIn(path.join(projectFolder, testFolder))) {
    const relativePath = path.relative(projectFolder, filePath).split(path.sep).join("/");
    found = new Set([...found, ...testsInFile(relativePath, fs.readFileSync(filePath, "utf8"))]);
  }
  return found;
}

function testsAtCommit(commit) {
  let found = new Set();
  const fileList = runGit(["ls-tree", "-r", "--name-only", commit, "--", testFolder]) || "";
  for (const relativePath of fileList.split("\n").filter(Boolean)) {
    const fileText = runGit(["show", commit + ":" + relativePath]);
    if (fileText !== null) {
      found = new Set([...found, ...testsInFile(relativePath, fileText)]);
    }
  }
  return found;
}

const compareWith = process.argv[2] || "origin/main";
if (runGit(["rev-parse", "--verify", "--quiet", compareWith]) === null) {
  console.log("Test count check skipped: " + compareWith + " isn't available here (run git fetch to include it).");
  process.exit(0);
}
const testsNow = testsInWorkingFolder();
const testsBefore = testsAtCommit(compareWith);
const missing = [...testsBefore].filter(function (testName) {
  return !testsNow.has(testName);
});
console.log("Tests: " + testsNow.size + " on this branch, " + testsBefore.size + " on " + compareWith + ".");
if (missing.length && process.env.ALLOW_FEWER_TESTS !== "1") {
  console.log("\nThese tests are on " + compareWith + " but not on this branch:");
  missing.forEach(function (testName) {
    console.log("  - " + testName);
  });
  console.log("\nNo test is removed without Michelle agreeing first. If she has (or a test was renamed), push with:");
  console.log("  ALLOW_FEWER_TESTS=1 git push");
  process.exit(1);
}
