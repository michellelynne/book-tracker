// Reads a reading-history export from any supported app and returns books in one shape:
// { source, books: [{ key, title, author, isbns, formats, lastDate, source }], libraries }.
// Supported: Libby timeline (CSV or JSON), Goodreads library export (CSV), StoryGraph export (CSV).
// Only books you've finished are imported; to-read and currently-reading shelves are skipped.

import { parseCsv, parseLibbyExport } from "./libby-import.js";
import { bookKey } from "./book-keys.js";

export const IMPORT_SOURCES = {
  libby: "Libby",
  goodreads: "Goodreads",
  storygraph: "StoryGraph"
};

function cleanIsbn(rawIsbn) {
  // Goodreads wraps ISBNs as ="9780765397539" so spreadsheets keep the digits.
  const digits = String(rawIsbn || "").replace(/[^0-9Xx]/g, "").toUpperCase();
  return digits.length === 10 || digits.length === 13 ? digits : "";
}

function isoDate(rawDate) {
  const text = String(rawDate || "").trim();
  const match = text.match(/^(\d{4})[\/-](\d{1,2})[\/-](\d{1,2})/);
  if (!match) {
    return null;
  }
  return match[1] + "-" + match[2].padStart(2, "0") + "-" + match[3].padStart(2, "0");
}

function storygraphFormat(rawFormat) {
  const format = String(rawFormat || "").toLowerCase();
  if (format.includes("audio")) {
    return "audiobook";
  }
  if (format.includes("digital") || format.includes("ebook")) {
    return "ebook";
  }
  return format ? "print" : "";
}

function mergeInto(booksByKey, book) {
  const existing = booksByKey[book.key];
  if (!existing) {
    booksByKey[book.key] = book;
    return;
  }
  book.isbns.forEach(function (isbn) {
    if (!existing.isbns.includes(isbn)) {
      existing.isbns.push(isbn);
    }
  });
  book.formats.forEach(function (format) {
    if (!existing.formats.includes(format)) {
      existing.formats.push(format);
    }
  });
  if (book.lastDate && (!existing.lastDate || book.lastDate > existing.lastDate)) {
    existing.lastDate = book.lastDate;
  }
}

function parseGoodreads(records) {
  const booksByKey = {};
  records.forEach(function (record) {
    const shelf = String(record.exclusiveshelf || "").trim().toLowerCase();
    const title = String(record.title || "").trim();
    if (shelf !== "read" || !title) {
      return;
    }
    const author = String(record.author || "").trim();
    const isbns = [cleanIsbn(record.isbn)].filter(Boolean);
    mergeInto(booksByKey, {
      key: bookKey(title, author),
      title: title,
      author: author,
      isbns: isbns,
      formats: [],
      lastDate: isoDate(record.dateread) || isoDate(record.dateadded),
      source: "goodreads"
    });
  });
  return Object.values(booksByKey);
}

function parseStorygraph(records) {
  const booksByKey = {};
  records.forEach(function (record) {
    const status = String(record.readstatus || "").trim().toLowerCase();
    const title = String(record.title || "").trim();
    if (status !== "read" || !title) {
      return;
    }
    const author = String(record.authors || "").split(",")[0].trim();
    const format = storygraphFormat(record.format);
    mergeInto(booksByKey, {
      key: bookKey(title, author),
      title: title,
      author: author,
      isbns: [cleanIsbn(record.isbnuid)].filter(Boolean),
      formats: format ? [format] : [],
      lastDate: isoDate(record.lastdateread) || isoDate(record.dateadded),
      source: "storygraph"
    });
  });
  return Object.values(booksByKey);
}

// Libby only: the Data (JSON) export is required, because Libby's Spreadsheet and Table exports
// leave out whether each loan was a book or an audiobook.
export const LIBBY_JSON_REQUIRED =
  "That looks like a Libby Spreadsheet or Table export. Sequel Keeper needs Libby's Data (JSON) export instead, because it's the only one that says whether each book was an ebook or an audiobook. In Libby: Shelf, then Timeline, then Actions, then Export Timeline, then Data.";

export const UNKNOWN_FILE =
  "That file isn't one Sequel Keeper recognizes. Upload Libby's Data (JSON) export, or a CSV export from Goodreads or StoryGraph.";

function looksLikeLibbyTable(columns) {
  return ["activity", "library"].every(function (column) {
    return columns.includes(column);
  }) || columns.includes("librarykey");
}

// Returns { source, books, libraries } or { error } when the file can't be used.
export function parseReadingExport(exportText) {
  const trimmedText = String(exportText || "").replace(/^\uFEFF/, "").trim();
  if (trimmedText.startsWith("{") || trimmedText.startsWith("[")) {
    const libbyResult = parseLibbyExport(trimmedText);
    return { source: "libby", books: libbyResult.books, libraries: libbyResult.libraries };
  }
  if (/^<(!doctype|html)/i.test(trimmedText)) {
    return { error: /libby/i.test(trimmedText.slice(0, 5000)) ? LIBBY_JSON_REQUIRED : UNKNOWN_FILE };
  }
  const records = parseCsv(trimmedText);
  const columns = records.length ? Object.keys(records[0]) : [];
  if (columns.includes("exclusiveshelf")) {
    return { source: "goodreads", books: parseGoodreads(records), libraries: [] };
  }
  if (columns.includes("readstatus")) {
    return { source: "storygraph", books: parseStorygraph(records), libraries: [] };
  }
  if (looksLikeLibbyTable(columns)) {
    return { error: LIBBY_JSON_REQUIRED };
  }
  return { error: UNKNOWN_FILE };
}
