// POST /api/book-format  { seriesKey, position, title, format }
// Records how the reader read a book: "audiobook", "ebook" or "print", or null to clear it.
// Used when an import didn't say (Goodreads never does) or got it wrong. Always wins over imports.

import { connectStorage } from "../lib/storage.mjs";
import { jsonResponse, signedInUser, readJsonBody } from "../lib/http.mjs";
import { loadLibrary, saveLibrary, setFormatMark, BOOK_FORMATS } from "../lib/reader-library.mjs";
import { withProblemLog } from "../lib/problems.mjs";

export const handler = withProblemLog("book-format", async function (event, context) {
  if (event.httpMethod !== "POST") {
    return jsonResponse(405, { error: "Use POST" });
  }
  const user = signedInUser(context);
  if (!user) {
    return jsonResponse(401, { error: "Please sign in" });
  }
  connectStorage(event);
  const body = readJsonBody(event);
  const seriesKey = typeof body.seriesKey === "string" ? body.seriesKey : "";
  const position = body.position;
  if (!/^[a-z0-9-]{1,60}$/.test(seriesKey) || position === undefined || position === null || String(position).length > 20) {
    return jsonResponse(400, { error: "Send seriesKey and position" });
  }
  const format = body.format === null ? null : String(body.format || "");
  if (format !== null && !BOOK_FORMATS.includes(format)) {
    return jsonResponse(400, { error: "format must be audiobook, ebook, print or null" });
  }
  const library = await loadLibrary(user.sub);
  setFormatMark(library, seriesKey, String(position), format, typeof body.title === "string" ? body.title.slice(0, 300) : "");
  await saveLibrary(user.sub, library);
  return jsonResponse(200, { formatMarks: library.formatMarks });
});
