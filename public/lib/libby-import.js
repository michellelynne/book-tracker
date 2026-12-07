// Parses a Libby timeline export (CSV "Spreadsheet" or JSON "Data") into a list of books.
// Runs in the browser; also imported by the tests.

import { bookKey } from "./book-keys.js";

const READ_ACTIVITIES = /borrow|return|renew|read|listen/;

function flattenValue(value) {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "object") {
    return value.text || value.name || value.title || "";
  }
  return String(value);
}

export function parseCsv(csvText) {
  const rows = [];
  let currentRow = [];
  let currentField = "";
  let insideQuotes = false;
  for (let index = 0; index < csvText.length; index = index + 1) {
    const character = csvText[index];
    if (insideQuotes) {
      if (character === '"' && csvText[index + 1] === '"') {
        currentField = currentField + '"';
        index = index + 1;
      } else if (character === '"') {
        insideQuotes = false;
      } else {
        currentField = currentField + character;
      }
    } else if (character === '"') {
      insideQuotes = true;
    } else if (character === ",") {
      currentRow.push(currentField);
      currentField = "";
    } else if (character === "\n" || character === "\r") {
      if (character === "\r" && csvText[index + 1] === "\n") {
        index = index + 1;
      }
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = "";
    } else {
      currentField = currentField + character;
    }
  }
  if (currentField || currentRow.length) {
    currentRow.push(currentField);
    rows.push(currentRow);
  }
  const headerRow = rows.shift() || [];
  const headers = headerRow.map(function (header) {
    return header.trim().toLowerCase().replace(/[^a-z]/g, "");
  });
  return rows
    .filter(function (row) {
      return row.some(function (cell) {
        return cell.trim();
      });
    })
    .map(function (row) {
      const record = {};
      headers.forEach(function (header, headerIndex) {
        record[header] = row[headerIndex] || "";
      });
      return record;
    });
}

function recordsFromJson(parsed) {
  const list = Array.isArray(parsed) ? parsed : parsed.timeline || parsed.activities || parsed.items || [];
  return list.map(function (item) {
    const titleObject = item.title && typeof item.title === "object" ? item.title : {};
    const libraryObject = item.library && typeof item.library === "object" ? item.library : {};
    return {
      title: flattenValue(item.title),
      author: flattenValue(item.author),
      isbn: flattenValue(item.isbn),
      activity: flattenValue(item.activity),
      timestamp: item.timestamp,
      library: flattenValue(item.library),
      librarykey: libraryObject.key || item.libraryKey || "",
      titleid: titleObject.titleId || item.titleId || "",
      // Libby's Data export keeps format, cover color and the cover image inside "cover".
      format: flattenValue(item.format) || (item.cover && item.cover.format) || "",
      color: flattenValue(item.color) || (item.cover && item.cover.color) || "",
      coverurl: (item.cover && item.cover.url) || "",
      publisher: flattenValue(item.publisher)
    };
  });
}

function toIsoDate(rawValue) {
  if (rawValue === null || rawValue === undefined || rawValue === "") {
    return null;
  }
  const numericValue = Number(rawValue);
  const parsedDate = !isNaN(numericValue) && String(rawValue).length >= 10 ? new Date(numericValue) : new Date(rawValue);
  return isNaN(parsedDate) ? null : parsedDate.toISOString().slice(0, 10);
}

function formatFamily(rawFormat) {
  const format = String(rawFormat || "").toLowerCase();
  if (format.includes("audio")) {
    return "audiobook";
  }
  if (format.includes("magazine")) {
    return "magazine";
  }
  if (format) {
    return "ebook";
  }
  return "";
}

// Returns { books, libraries } where books are merged across formats and repeat loans.
export function parseLibbyExport(exportText) {
  const trimmedText = String(exportText || "").trim();
  let records;
  if (trimmedText.startsWith("{") || trimmedText.startsWith("[")) {
    records = recordsFromJson(JSON.parse(trimmedText));
  } else {
    records = parseCsv(trimmedText);
  }

  const booksByKey = {};
  const libraryCounts = {};
  records.forEach(function (record) {
    const title = (record.title || "").trim();
    if (!title) {
      return;
    }
    const activity = (record.activity || "").toLowerCase();
    if (activity && !READ_ACTIVITIES.test(activity)) {
      return;
    }
    const format = formatFamily(record.format);
    if (format === "magazine") {
      return;
    }
    const author = (record.author || record.creator || "").trim();
    const key = bookKey(title, author);
    const libraryKey = record.librarykey || record.libraryid || "";
    if (libraryKey) {
      libraryCounts[libraryKey] = (libraryCounts[libraryKey] || 0) + 1;
    }
    const date = toIsoDate(record.timestamp || record.date);
    const isbn = String(record.isbn || "").replace(/[^0-9Xx]/g, "");
    const existing = booksByKey[key];
    if (existing) {
      if (date && (!existing.lastDate || date > existing.lastDate)) {
        existing.lastDate = date;
      }
      if (format && !existing.formats.includes(format)) {
        existing.formats.push(format);
      }
      if (isbn && !existing.isbns.includes(isbn)) {
        existing.isbns.push(isbn);
      }
      if (!existing.color && record.color) {
        existing.color = record.color;
      }
      if (!existing.coverUrl && record.coverurl) {
        existing.coverUrl = record.coverurl;
      }
      if (!existing.libraryKey && libraryKey) {
        existing.libraryKey = libraryKey;
      }
      if (!existing.libbyTitleId && record.titleid) {
        existing.libbyTitleId = record.titleid;
      }
      return;
    }
    booksByKey[key] = {
      key: key,
      title: title,
      author: author,
      isbns: isbn ? [isbn] : [],
      formats: format ? [format] : [],
      libraryKey: libraryKey,
      libbyTitleId: record.titleid || "",
      color: record.color || "",
      coverUrl: record.coverurl || "",
      publisher: record.publisher || "",
      lastDate: date,
      source: "libby"
    };
  });

  const libraries = Object.keys(libraryCounts).sort(function (firstKey, secondKey) {
    return libraryCounts[secondKey] - libraryCounts[firstKey];
  });
  return { books: Object.values(booksByKey), libraries: libraries };
}
