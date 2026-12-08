// POST /api/import-books  { books: [...], libraries: [...] }
// Merges parsed books (from the Libby import, search, or other sources) into the reader's library.

import { connectStorage } from "../lib/storage.mjs";
import { jsonResponse, signedInUser, readJsonBody } from "../lib/http.mjs";
import { loadLibrary, saveLibrary } from "../lib/reader-library.mjs";
import { withProblemLog } from "../lib/problems.mjs";

const MAX_BOOKS_PER_IMPORT = 5000;

function mergeBook(existing, incoming) {
  (incoming.formats || []).forEach(function (format) {
    if (!existing.formats.includes(format)) {
      existing.formats.push(format);
    }
  });
  (incoming.isbns || []).forEach(function (isbn) {
    if (!existing.isbns.includes(isbn)) {
      existing.isbns.push(isbn);
    }
  });
  if (incoming.lastDate && (!existing.lastDate || incoming.lastDate > existing.lastDate)) {
    existing.lastDate = incoming.lastDate;
  }
  if (!existing.color && incoming.color) {
    existing.color = incoming.color;
  }
  // Fill in details an earlier import didn't have (format, library, cover), never overwrite them.
  ["libraryKey", "libbyTitleId", "publisher"].forEach(function (fieldName) {
    if (!existing[fieldName] && incoming[fieldName]) {
      existing[fieldName] = String(incoming[fieldName]).slice(0, 200);
    }
  });
  if (!existing.coverUrl && /^https:\/\//.test(incoming.coverUrl || "")) {
    existing.coverUrl = String(incoming.coverUrl).slice(0, 500);
  }
}

export const handler = withProblemLog("import-books", async function (event, context) {
  if (event.httpMethod !== "POST") {
    return jsonResponse(405, { error: "Use POST" });
  }
  const user = signedInUser(context);
  if (!user) {
    return jsonResponse(401, { error: "Please sign in" });
  }
  connectStorage(event);

  const body = readJsonBody(event);
  const incomingBooks = Array.isArray(body.books) ? body.books.slice(0, MAX_BOOKS_PER_IMPORT) : [];
  const library = await loadLibrary(user.sub);

  const booksByKey = {};
  library.books.forEach(function (book) {
    booksByKey[book.key] = book;
  });
  let addedCount = 0;
  incomingBooks.forEach(function (incoming) {
    if (!incoming || !incoming.key || !incoming.title) {
      return;
    }
    const existing = booksByKey[incoming.key];
    if (existing) {
      mergeBook(existing, incoming);
      return;
    }
    booksByKey[incoming.key] = {
      key: incoming.key,
      title: String(incoming.title).slice(0, 300),
      author: String(incoming.author || "").slice(0, 300),
      isbns: Array.isArray(incoming.isbns) ? incoming.isbns.slice(0, 10) : [],
      formats: Array.isArray(incoming.formats) ? incoming.formats.slice(0, 5) : [],
      libraryKey: incoming.libraryKey || "",
      libbyTitleId: incoming.libbyTitleId || "",
      color: incoming.color || "",
      coverUrl: /^https:\/\//.test(incoming.coverUrl || "") ? String(incoming.coverUrl).slice(0, 500) : "",
      publisher: String(incoming.publisher || "").slice(0, 200),
      lastDate: incoming.lastDate || null,
      source: incoming.source || "manual",
      link: null
    };
    addedCount = addedCount + 1;
  });

  library.books = Object.values(booksByKey);
  (Array.isArray(body.libraries) ? body.libraries : []).forEach(function (libraryKey) {
    if (libraryKey && !library.libraries.includes(libraryKey)) {
      library.libraries.push(libraryKey);
    }
  });
  library.lastImportAt = new Date().toISOString();
  await saveLibrary(user.sub, library);

  const unlinkedCount = library.books.filter(function (book) {
    return !book.link;
  }).length;
  return jsonResponse(200, { added: addedCount, total: library.books.length, needsSeriesLookup: unlinkedCount });
});
