// A stand-in for the deployed site, for the browser tests: serves the real pages from public/ and
// answers the /api/ calls from an in-memory copy of the fake library, the way the Netlify
// functions would. Every API call is recorded, so tests can check what the page sent.
// The real functions are covered by the unit tests; these tests are about what people see and do.

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { buildFakeLibrary } from "./fake-library.mjs";

const projectRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "..");
const publicFolder = path.join(projectRoot, "public");
const contentTypes = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml" };

function readBody(request) {
  return new Promise(function (resolve) {
    let text = "";
    request.on("data", function (chunk) {
      text = text + chunk;
    });
    request.on("end", function () {
      try {
        resolve(text ? JSON.parse(text) : {});
      } catch (error) {
        resolve({});
      }
    });
  });
}

// What each API path does with the library. Paths not listed answer {}.
const apiHandlers = {
  "local-session": function (library, body, alphaRequests, serverState) {
    if (serverState.pretendLive) {
      return {};
    }
    return { localTest: true, email: "reader@example.com" };
  },
  library: function (library) {
    return library;
  },
  "mark-read": function (library, body) {
    (body.marks || []).forEach(function (mark) {
      library.manualMarks[mark.seriesKey + "#" + mark.position] = { read: mark.read !== false, title: mark.title || "", markedAt: new Date().toISOString() };
    });
    return { manualMarks: library.manualMarks };
  },
  "book-format": function (library, body) {
    const markKey = body.seriesKey + "#" + body.position;
    if (body.format) {
      library.formatMarks[markKey] = { format: body.format, title: body.title || "", markedAt: new Date().toISOString() };
    } else {
      delete library.formatMarks[markKey];
    }
    return { formatMarks: library.formatMarks };
  },
  "series-state": function (library, body) {
    if (body.state) {
      library.seriesStates[body.seriesKey] = body.state;
    }
    if ("finished" in body) {
      if (body.finished === null) {
        delete library.seriesFinished[body.seriesKey];
      } else {
        library.seriesFinished[body.seriesKey] = body.finished;
      }
    }
    return { seriesStates: library.seriesStates, seriesFinished: library.seriesFinished };
  },
  settings: function (library, body) {
    library.preferences = Object.assign({}, library.preferences, body.preferences || {});
    return { libraries: library.libraries, preferences: library.preferences };
  },
  "world-structure": function (library, body) {
    return { world: library.series[body.worldKey] };
  },
  "refresh-series": function (library, body) {
    const keys = body.seriesKeys || [];
    return { doneKeys: keys, refreshedKeys: keys.slice(0, 2), rateLimited: false };
  },
  "import-books": function (library, body) {
    const books = body.books || [];
    return { added: books.length, total: library.books.length + books.length };
  },
  // A big backup is restored over several calls: this one says 3 series are left the first time.
  "restore-data": function (library, body, alphaRequests, serverState) {
    serverState.restoreCalls = serverState.restoreCalls + 1;
    const partial = serverState.restoreCalls === 1;
    if ((body.books || []).length) {
      library.books = body.books;
    }
    library.series = Object.assign({}, library.series, body.series || {});
    const seriesKeys = Object.keys(body.series || {});
    // The first call saves all but three series; the second saves the rest.
    const doneKeys = partial ? seriesKeys.slice(0, Math.max(0, seriesKeys.length - 3)) : seriesKeys;
    return { booksAdded: (body.books || []).length, seriesAdded: doneKeys.length, seriesRemaining: seriesKeys.length - doneKeys.length, doneKeys: doneKeys, partial: partial, totalBooks: library.books.length };
  },
  "find-series": function (library, body, alphaRequests, serverState) {
    if (serverState.findSeriesFails) {
      return { statusCode: 503, error: "Series lookup isn't available right now" };
    }
    return { remaining: 0, processed: 0 };
  },
  "admin-stats": function () {
    return {
      generatedAt: new Date().toISOString(),
      readers: { total: 1, activeLast30Days: 1, totalBooks: 6 },
      series: { tracked: 6, totalWatchers: 6, top: [] },
      places: { countries: [], regions: [], libraries: [] },
      notifications: { changesFound: 0, byType: [], recentChecks: [], alertsSent: 0 }
    };
  },
  "alpha-requests": function (library, body, alphaRequests) {
    if (body.id) {
      const request = alphaRequests.requests.find((candidate) => candidate.id === body.id);
      if (body.decision === "resend") {
        return { request: request, invite: "email-failed", error: "Zoho Mail isn't set up", link: "http://localhost/#setup=resent-link-for-tests-0001" };
      }
      request.status = body.decision === "approve" ? "approved" : "declined";
      request.decidedAt = new Date().toISOString();
      if (request.status === "approved") {
        request.inviteSentAt = request.decidedAt;
        request.inviteEmailSent = true;
      }
      return { request: request, invite: request.status === "approved" ? "sent" : null };
    }
    return alphaRequests;
  },
  "admin-accounts": function (library, body, alphaRequests, serverState) {
    if (body.userId) {
      const account = serverState.accounts.find((candidate) => candidate.id === body.userId);
      if (body.action === "confirm") {
        account.status = "confirmed";
        account.confirmedAt = new Date().toISOString();
        return { message: "Confirmed " + account.email + "." };
      }
      if (body.action === "make-setup-link") {
        return { link: "http://localhost/#setup=copied-link-for-tests-0001", message: "New set-up link for " + account.email + "." };
      }
      account.setupLinkSentAt = new Date().toISOString();
      return { message: "Emailed a new set-up link to " + account.email + "." };
    }
    return { accounts: serverState.accounts };
  },
  "admin-problems": function (library, body, alphaRequests, serverState) {
    if (body.id) {
      const problem = serverState.problems.find((candidate) => candidate.id === body.id);
      problem.status = "fixed";
      problem.fixedAt = new Date().toISOString();
      return { problem: problem };
    }
    return { problems: serverState.problems };
  },
  "admin-health": function (library, body, alphaRequests, serverState, method) {
    if (method === "POST") {
      serverState.settingsCheck = {
        checkedAt: new Date().toISOString(), allOk: true, trigger: "run from the admin page",
        checks: [{ name: "Hardcover (finding series)", ok: true, detail: "Hardcover accepted the token." }]
      };
    }
    return { check: serverState.settingsCheck };
  },
  "account-setup": function (library, body) {
    if (body.token !== "good-setup-token-for-tests-0001") {
      return { statusCode: 410, error: "This set-up link has expired or was already used. Ask for a new one by replying to your invite email." };
    }
    if (body.action === "finish" && String(body.password || "").length < 8) {
      return { statusCode: 400, error: "Choose a password of at least 8 characters." };
    }
    return { email: "caryn@example.com" };
  }
};

function sampleAccounts() {
  return [
    { id: "user-0001-caryn", email: "caryn@example.com", name: "Caryn Reader", status: "invited", roles: [], createdAt: "2026-12-08T18:35:00.000Z", invitedAt: "2026-12-08T18:35:00.000Z", confirmedAt: null, lastSignInAt: null, setupLinkSentAt: null },
    { id: "user-0002-admin", email: "admin@example.com", name: "Admin Person", status: "confirmed", roles: ["admin"], createdAt: "2026-12-07T12:00:00.000Z", invitedAt: null, confirmedAt: "2026-12-07T12:00:00.000Z", lastSignInAt: "2026-12-08T12:00:00.000Z", setupLinkSentAt: null }
  ];
}

// The last check after a deploy: the Hardcover token was missing.
function sampleSettingsCheck() {
  return {
    checkedAt: "2026-12-09T07:00:00.000Z", allOk: false, trigger: "after a production main deploy",
    checks: [
      { name: "Hardcover (finding series)", ok: false, detail: "HARDCOVER_TOKEN isn't set, so no series can be found." },
      { name: "Zoho Mail (invites and alerts)", ok: true, detail: "Zoho Mail accepted the settings." }
    ]
  };
}

function sampleProblems() {
  return [
    { id: "a1b2c3d4e5f6a1b2c3d4e5f6", area: "invite", title: "An alpha invite email didn't send", details: "Zoho Mail answered 500", email: "dana@example.com", firstSeenAt: "2026-12-08T18:00:00.000Z", lastSeenAt: "2026-12-08T18:00:00.000Z", count: 1, status: "open" }
  ];
}

function sampleAlphaRequests() {
  return { requests: [
    { id: "request-1", name: "Dana Reader", email: "dana@example.com", apps: ["libby"], note: "Big fantasy reader.", requestedAt: "2026-12-06T12:00:00.000Z", status: "pending", decidedAt: null },
    { id: "request-2", name: "Eli Pages", email: "eli@example.com", apps: ["goodreads", "storygraph"], note: "", requestedAt: "2026-12-05T12:00:00.000Z", status: "pending", decidedAt: null }
  ] };
}

// The form-encoded body a Netlify form sends.
function readFormBody(request) {
  return new Promise(function (resolve) {
    let text = "";
    request.on("data", function (chunk) {
      text = text + chunk;
    });
    request.on("end", function () {
      resolve(Object.fromEntries(new URLSearchParams(text)));
    });
  });
}

export async function startTestServer() {
  let library = buildFakeLibrary();
  let alphaRequests = sampleAlphaRequests();
  const serverState = { restoreCalls: 0, accounts: sampleAccounts(), problems: sampleProblems(), settingsCheck: sampleSettingsCheck() };
  const calls = [];
  const server = http.createServer(async function (request, response) {
    const requestPath = decodeURIComponent(request.url.split("?")[0]);
    if (requestPath.startsWith("/api/")) {
      const name = requestPath.slice("/api/".length);
      const body = request.method === "POST" ? await readBody(request) : {};
      calls.push({ name: name, body: body });
      const handler = apiHandlers[name];
      response.setHeader("Content-Type", "application/json");
      const answer = handler ? handler(library, body, alphaRequests, serverState, request.method) : {};
      // A handler can answer with an error status by including statusCode.
      if (answer && answer.statusCode) {
        response.statusCode = answer.statusCode;
        delete answer.statusCode;
      }
      response.end(JSON.stringify(answer));
      return;
    }
    // Netlify Forms: a form posted to a page is recorded as "form:<form-name>".
    if (request.method === "POST" && !requestPath.startsWith("/api/")) {
      const fields = await readFormBody(request);
      calls.push({ name: "form:" + fields["form-name"], body: fields });
      response.end("ok");
      return;
    }
    const filePath = path.join(publicFolder, requestPath === "/" ? "index.html" : requestPath);
    if (!filePath.startsWith(publicFolder) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      response.statusCode = 404;
      response.end();
      return;
    }
    response.setHeader("Content-Type", contentTypes[path.extname(filePath)] || "application/octet-stream");
    response.end(fs.readFileSync(filePath));
  });
  await new Promise(function (resolve) {
    server.listen(0, "127.0.0.1", resolve);
  });
  return {
    // localhost (not 127.0.0.1's name) so the app uses its local test sign-in.
    url: "http://localhost:" + server.address().port,
    calls: calls,
    callsTo: function (name) {
      return calls.filter(function (call) {
        return call.name === name;
      });
    },
    // A fresh copy of the fake library and an empty call list, for the next test.
    reset: function () {
      library = buildFakeLibrary();
      alphaRequests = sampleAlphaRequests();
      serverState.restoreCalls = 0;
      serverState.findSeriesFails = false;
      serverState.settingsCheck = sampleSettingsCheck();
      serverState.pretendLive = false;
      serverState.accounts = sampleAccounts();
      serverState.problems = sampleProblems();
      calls.length = 0;
    },
    // Series lookup answers 503, and one book still needs its series found, so the lookup runs.
    failSeriesLookup: function () {
      serverState.findSeriesFails = true;
      library.books.push({ key: "unmatched-book", title: "A Book Not Looked Up", author: "New Author", isbns: [], formats: ["ebook"], lastDate: "2024-06-01" });
    },
    // The local sign-in is off, so the page uses the Netlify sign-in widget like the live site.
    pretendLiveSite: function () {
      serverState.pretendLive = true;
    },
    // A book that's in the world but in none of its smaller series is linked to the world's own
    // record, which then loads as an ordinary series (like Sartorias-deles).
    // The same series again under a translation's name in another script, with one of the
    // reader's books linked to it (like 死亡之門 and The Death Gate Cycle).
    addForeignDuplicateSeries: function () {
      library.series["hardcover-109"] = {
        seriesKey: "hardcover-109", name: "灯塔传奇", author: "Ada Finch", status: "ongoing", lastCheckedAt: "2026-11-01T00:00:00.000Z",
        books: [
          { position: 1, title: "Le Gardien du Phare", releaseDate: "2019-01-15" },
          { position: 2, title: "Marea y Brasa", releaseDate: "2020-01-15" },
          { position: 3, title: "Sal y Estrellas", releaseDate: "2021-01-15" },
          { position: 4, title: "La Cloche Noyée", releaseDate: "2022-01-15" }
        ]
      };
      library.books.find((book) => book.key === "tide-ember-finch").link = { seriesKey: "hardcover-109", position: 2, version: 2 };
    },
    // Books only available in another language: one you own (shown with your import's title) and
    // one you don't (left off the shelf). Plus a series only named in another alphabet.
    addUntranslatedBooks: function () {
      const zephyr = library.series["hardcover-103"];
      zephyr.books = zephyr.books.concat([
        { position: 4, title: "Zéphyr en Mer Profonde", releaseDate: "2021-01-01", notEnglish: true },
        { position: 5, title: "Zéphyr et le Phare", releaseDate: "2022-01-01", notEnglish: true }
      ]);
      library.books.push({ key: "zephyr-deep-abbott", title: "Zephyr in the Deep", author: "Zoe Abbott", isbns: [], formats: ["ebook"], lastDate: "2022-06-01", link: { seriesKey: "hardcover-103", position: 4, version: 2 } });
      library.series["hardcover-110"] = { seriesKey: "hardcover-110", name: "Вигнанець", author: "Someone Else", status: "ongoing", lastCheckedAt: "2026-12-01T00:00:00.000Z", books: [{ position: 1, title: "Alchemised" }] };
      library.books.push({ key: "alchemised-senlinyu", title: "Alchemised", author: "SenLinYu", isbns: [], formats: ["ebook"], lastDate: "2025-10-01", link: { seriesKey: "hardcover-110", position: 1, version: 2 } });
    },
    renameWorld: function (newName) {
      library.series["hardcover-200"].name = newName;
      ["hardcover-201", "hardcover-202"].forEach(function (seriesKey) {
        library.series[seriesKey].universeName = newName;
      });
    },
    linkBookToWorldItself: function () {
      const world = library.series["hardcover-200"];
      delete world.isUniverse;
      world.books = world.books.concat([{ position: 7, title: "A Tale Apart", releaseDate: "2018-03-01" }]);
      library.books.push({ key: "tale-apart-wells", title: "A Tale Apart", author: "Cara Wells", isbns: [], formats: ["ebook"], lastDate: "2021-03-01", link: { seriesKey: "hardcover-200", position: 7, version: 2 } });
    },
    // For tests of a brand-new account: no books yet.
    emptyLibrary: function () {
      library.books = [];
      library.series = {};
      library.manualMarks = {};
    },
    // What a backup download of the fake library looks like.
    backupOfFakeLibrary: function () {
      const fake = buildFakeLibrary();
      return { format: "book-tracker-export", version: 1, exportedAt: new Date().toISOString(), books: fake.books, libraries: fake.libraries, seriesStates: fake.seriesStates, manualMarks: fake.manualMarks, formatMarks: {}, seriesFinished: {}, preferences: {}, series: fake.series };
    },
    close: function () {
      return new Promise(function (resolve) {
        server.close(resolve);
      });
    }
  };
}
