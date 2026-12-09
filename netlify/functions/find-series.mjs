// POST /api/find-series
// Looks up the series for a small batch of the reader's books that haven't been matched yet.
// The browser calls this repeatedly until "remaining" is 0, which keeps each call short and
// keeps Hardcover traffic under its 60-requests-a-minute limit.

import { connectStorage } from "../lib/storage.mjs";
import { jsonResponse, signedInUser } from "../lib/http.mjs";
import { loadLibrary, saveLibrary, rememberNewSeries } from "../lib/reader-library.mjs";
import { hardcoverConfigured, hardcoverRequestCount } from "../lib/hardcover.mjs";
import { linkBookToSeries, needsLookup } from "../lib/series-lookup.mjs";
import { withProblemLog } from "../lib/problems.mjs";

const BOOKS_PER_CALL = 25;
// Stop a call after this many Hardcover requests; the browser waits about a second per request.
const HARDCOVER_REQUESTS_PER_CALL = 12;
const TIME_BUDGET_MILLISECONDS = 8000;

export const handler = withProblemLog("find-series", async function (event, context) {
  if (event.httpMethod !== "POST") {
    return jsonResponse(405, { error: "Use POST" });
  }
  const user = signedInUser(context);
  if (!user) {
    return jsonResponse(401, { error: "Please sign in" });
  }
  if (!hardcoverConfigured()) {
    // Readers see the plain message; the problem log and alert get the fix (see withProblemLog).
    return jsonResponse(503, { error: "Series lookup isn't available right now", adminDetail: "HARDCOVER_TOKEN isn't set in Netlify (Project configuration > Environment variables), so no series can be looked up." });
  }
  connectStorage(event);

  const startedAt = Date.now();
  const requestsAtStart = hardcoverRequestCount();
  const library = await loadLibrary(user.sub);
  const pendingBooks = library.books.filter(function (book) {
    return needsLookup(book);
  });

  let processedCount = 0;
  const errors = [];
  for (const book of pendingBooks.slice(0, BOOKS_PER_CALL)) {
    if (Date.now() - startedAt > TIME_BUDGET_MILLISECONDS) {
      break;
    }
    if (hardcoverRequestCount() - requestsAtStart >= HARDCOVER_REQUESTS_PER_CALL) {
      break;
    }
    try {
      book.link = await linkBookToSeries(book);
      if (book.link.seriesKey) {
        await rememberNewSeries(library, book.link.seriesKey);
      }
      processedCount = processedCount + 1;
    } catch (error) {
      errors.push({ title: book.title, message: error.message });
      if (/rate limit/i.test(error.message)) {
        break;
      }
    }
  }

  await saveLibrary(user.sub, library);
  const remainingCount = library.books.filter(needsLookup).length;
  return jsonResponse(200, {
    processed: processedCount,
    remaining: remainingCount,
    hardcoverRequests: hardcoverRequestCount() - requestsAtStart,
    errors: errors
  });
});
