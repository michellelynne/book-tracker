// Reading and updating one reader's library, and keeping the shared watched-series list in step.

import { getReaderDocument, saveReaderDocument, getWatchedSeries, saveWatchedSeries } from "./storage.mjs";

export const SERIES_STATES = ["watching", "muted", "archived"];

export async function loadLibrary(userId) {
  const library = await getReaderDocument(userId, "library", { books: [], libraries: [], seriesStates: {} });
  if (!library.manualMarks) {
    library.manualMarks = {};
  }
  if (!library.formatMarks) {
    library.formatMarks = {};
  }
  return library;
}

export async function saveLibrary(userId, library) {
  library.updatedAt = new Date().toISOString();
  await saveReaderDocument(userId, "library", library);
}

// A series counts as watched when its state is "watching" or "muted": the scheduled check keeps
// muted series current so shelves stay right, it just doesn't send alerts for them.
function isChecked(state) {
  return state === "watching" || state === "muted";
}

export async function changeSeriesState(library, seriesKey, newState) {
  const previousState = library.seriesStates[seriesKey];
  library.seriesStates[seriesKey] = newState;
  const wasChecked = isChecked(previousState);
  const nowChecked = isChecked(newState);
  if (wasChecked === nowChecked) {
    return;
  }
  const watchedSeries = await getWatchedSeries();
  const currentCount = watchedSeries[seriesKey] || 0;
  const newCount = nowChecked ? currentCount + 1 : Math.max(0, currentCount - 1);
  if (newCount === 0) {
    delete watchedSeries[seriesKey];
  } else {
    watchedSeries[seriesKey] = newCount;
  }
  await saveWatchedSeries(watchedSeries);
}

// Many state changes at once (a backup restore can hold hundreds): the shared watched-series
// list is read and saved once instead of once per series.
export async function changeSeriesStates(library, changes) {
  if (!changes.length) {
    return;
  }
  const watchedSeries = await getWatchedSeries();
  let watchedChanged = false;
  changes.forEach(function (change) {
    const previousState = library.seriesStates[change.seriesKey];
    library.seriesStates[change.seriesKey] = change.state;
    const wasChecked = isChecked(previousState);
    const nowChecked = isChecked(change.state);
    if (wasChecked === nowChecked) {
      return;
    }
    const currentCount = watchedSeries[change.seriesKey] || 0;
    const newCount = nowChecked ? currentCount + 1 : Math.max(0, currentCount - 1);
    if (newCount === 0) {
      delete watchedSeries[change.seriesKey];
    } else {
      watchedSeries[change.seriesKey] = newCount;
    }
    watchedChanged = true;
  });
  if (watchedChanged) {
    await saveWatchedSeries(watchedSeries);
  }
}

// New series start as "watching". A series the reader already archived or muted keeps that
// state forever, so re-imports never ask again.
export async function rememberNewSeries(library, seriesKey) {
  if (library.seriesStates[seriesKey]) {
    return;
  }
  await changeSeriesState(library, seriesKey, "watching");
}

// Books the reader marked read or not read by hand. Kept apart from imported books so that no
// import or backup restore, whenever it happens, can change them. Keyed "<seriesKey>#<position>".
export function setManualMark(library, seriesKey, position, isRead, title) {
  library.manualMarks[seriesKey + "#" + position] = {
    read: Boolean(isRead),
    title: title || "",
    markedAt: new Date().toISOString()
  };
}

export const BOOK_FORMATS = ["audiobook", "ebook", "print"];

// How the reader says they read a book (audiobook, ebook or print), set by hand on a book page.
// Like read marks, these win over whatever an import says. A null format clears the choice.
// Keyed "<seriesKey>#<position>".
export function setFormatMark(library, seriesKey, position, format, title) {
  if (!library.formatMarks) {
    library.formatMarks = {};
  }
  const markKey = seriesKey + "#" + position;
  if (!format) {
    delete library.formatMarks[markKey];
    return;
  }
  library.formatMarks[markKey] = {
    format: format,
    title: title || "",
    markedAt: new Date().toISOString()
  };
}

// ---------- Backups ----------

export const BACKUP_FORMAT = "book-tracker-export";

// The series a reader's backup needs: those their books are in, and those they marked books in.
export function seriesKeysForBackup(library) {
  const seriesKeys = new Set();
  (library.books || []).forEach(function (book) {
    if (book.link && book.link.seriesKey) {
      seriesKeys.add(book.link.seriesKey);
    }
  });
  Object.keys(Object.assign({}, library.manualMarks || {}, library.formatMarks || {})).forEach(function (markKey) {
    seriesKeys.add(markKey.split("#")[0]);
  });
  return Array.from(seriesKeys);
}

// Everything a reader has, as one file: books, libraries, choices and a copy of each series.
export function buildBackup(library, seriesRecords, exportedAt) {
  return {
    format: BACKUP_FORMAT,
    version: 1,
    exportedAt: exportedAt || new Date().toISOString(),
    books: library.books || [],
    libraries: library.libraries || [],
    seriesStates: library.seriesStates || {},
    manualMarks: library.manualMarks || {},
    formatMarks: library.formatMarks || {},
    seriesFinished: library.seriesFinished || {},
    preferences: library.preferences || {},
    series: seriesRecords || {}
  };
}

export function isBackup(backup) {
  return Boolean(backup && backup.format === BACKUP_FORMAT && Array.isArray(backup.books));
}

// Merges a backup into a library without overwriting anything already there: new books are
// added, and marks, series choices and preferences are only filled in where this library has
// none. Returns the counts, plus the series states to apply (the caller applies them, since
// that also updates the shared watched-series list).
export function mergeBackupIntoLibrary(library, backup) {
  ["manualMarks", "formatMarks", "seriesFinished", "seriesStates"].forEach(function (name) {
    if (!library[name]) {
      library[name] = {};
    }
  });
  if (!Array.isArray(library.books)) {
    library.books = [];
  }
  if (!Array.isArray(library.libraries)) {
    library.libraries = [];
  }

  const booksByKey = {};
  library.books.forEach(function (book) {
    booksByKey[book.key] = book;
  });
  let booksAdded = 0;
  backup.books.forEach(function (book) {
    if (!book || !book.key || !book.title) {
      return;
    }
    const existing = booksByKey[book.key];
    if (!existing) {
      booksByKey[book.key] = book;
      booksAdded = booksAdded + 1;
      return;
    }
    if (!existing.link && book.link) {
      existing.link = book.link;
    }
  });
  library.books = Object.values(booksByKey);

  (backup.libraries || []).forEach(function (libraryKey) {
    if (typeof libraryKey === "string" && libraryKey && !library.libraries.includes(libraryKey)) {
      library.libraries.push(libraryKey);
    }
  });

  const statesToApply = [];
  const backupStates = backup.seriesStates || {};
  Object.keys(backupStates).forEach(function (seriesKey) {
    if (!library.seriesStates[seriesKey] && SERIES_STATES.includes(backupStates[seriesKey])) {
      statesToApply.push({ seriesKey: seriesKey, state: backupStates[seriesKey] });
    }
  });

  const backupMarks = backup.manualMarks || {};
  Object.keys(backupMarks).forEach(function (markKey) {
    if (!library.manualMarks[markKey] && backupMarks[markKey] && typeof backupMarks[markKey].read === "boolean") {
      library.manualMarks[markKey] = backupMarks[markKey];
    }
  });

  const backupFormats = backup.formatMarks || {};
  Object.keys(backupFormats).forEach(function (markKey) {
    const formatMark = backupFormats[markKey];
    if (!library.formatMarks[markKey] && formatMark && BOOK_FORMATS.includes(formatMark.format)) {
      library.formatMarks[markKey] = formatMark;
    }
  });

  const backupFinished = backup.seriesFinished || {};
  Object.keys(backupFinished).forEach(function (seriesKey) {
    if (!(seriesKey in library.seriesFinished) && typeof backupFinished[seriesKey] === "boolean") {
      library.seriesFinished[seriesKey] = backupFinished[seriesKey];
    }
  });

  const hasPreferences = library.preferences && Object.keys(library.preferences).length > 0;
  if (!hasPreferences && backup.preferences && typeof backup.preferences === "object" && !Array.isArray(backup.preferences)) {
    library.preferences = backup.preferences;
  }

  return { booksAdded: booksAdded, statesToApply: statesToApply };
}
