// Connects a reader's books to the shared series catalog, and finds changes in a series.

import { findBookId, findBookSeries, fetchSeries, fetchBookMemberships } from "./hardcover.mjs";
import { getSeries, saveSeries, getIndexedBook, saveIndexedBook } from "./storage.mjs";
import { bookKey } from "../../public/lib/book-keys.js";

const CATALOG_MAX_AGE_DAYS = 7;
const DAY_MILLISECONDS = 24 * 60 * 60 * 1000;
// How long a shared book match is trusted before it's looked up again.
const MATCH_MAX_AGE_DAYS = 180;
const NOT_FOUND_MAX_AGE_DAYS = 30;
// Bumped when links gain new information (2: worlds like Valdemar). Older series links are redone.
export const LINK_VERSION = 2;

function isUsableMatch(indexedLink) {
  if (!indexedLink || !indexedLink.checkedAt) {
    return false;
  }
  if (indexedLink.seriesKey && (indexedLink.version || 1) < LINK_VERSION) {
    return false;
  }
  const maxAgeDays = indexedLink.notFound ? NOT_FOUND_MAX_AGE_DAYS : MATCH_MAX_AGE_DAYS;
  return Date.now() - new Date(indexedLink.checkedAt).getTime() < maxAgeDays * DAY_MILLISECONDS;
}

function indexKeysFor(book) {
  const keys = (book.isbns || []).map(function (isbn) {
    return "isbn/" + isbn;
  });
  keys.push("key/" + (book.key || bookKey(book.title, book.author)));
  return keys;
}

async function findInSharedIndex(book) {
  for (const indexKey of indexKeysFor(book)) {
    const indexedLink = await getIndexedBook(indexKey);
    if (isUsableMatch(indexedLink)) {
      return indexedLink;
    }
  }
  return null;
}

async function rememberInSharedIndex(book, link) {
  for (const indexKey of indexKeysFor(book)) {
    await saveIndexedBook(indexKey, link);
  }
}

// When a series is fetched, every book in it goes into the shared index too, so a reader's other
// books in that series match by title without another lookup.
export async function indexSeriesBooks(seriesRecord) {
  // The index entries are independent, so they're saved at the same time rather than one by one.
  await Promise.all(seriesRecord.books.map(function (seriesBook) {
    const link = {
      seriesKey: seriesRecord.seriesKey,
      position: seriesBook.position,
      hardcoverBookId: seriesBook.hardcoverBookId || null,
      universeKey: seriesRecord.universeKey || null,
      version: LINK_VERSION,
      checkedAt: seriesRecord.lastCheckedAt,
      source: "series-index"
    };
    return saveIndexedBook("key/" + bookKey(seriesBook.title, seriesRecord.author), link);
  }));
}

function isFresh(seriesRecord) {
  if (!seriesRecord || !seriesRecord.lastCheckedAt) {
    return false;
  }
  // Records saved before the language filter may hold other-language editions.
  if (!seriesRecord.language) {
    return false;
  }
  const ageMilliseconds = Date.now() - new Date(seriesRecord.lastCheckedAt).getTime();
  return ageMilliseconds < CATALOG_MAX_AGE_DAYS * 24 * 60 * 60 * 1000;
}

// Fetches a series record, using the shared catalog copy while it's fresh.
async function freshSeries(seriesId) {
  const seriesKey = "hardcover-" + seriesId;
  const existing = await getSeries(seriesKey);
  if (isFresh(existing)) {
    return existing;
  }
  const refreshed = await fetchSeries(seriesId);
  if (refreshed) {
    if (existing && existing.universeKey) {
      refreshed.universeKey = existing.universeKey;
      refreshed.universeName = existing.universeName;
    }
    await saveSeries(refreshed);
    await indexSeriesBooks(refreshed);
    return refreshed;
  }
  return existing;
}

// A book in several numbered series (Valdemar: the whole world, plus "The Last Herald-Mage"
// trilogy) is shelved in the smallest one, and that series remembers the larger world it belongs
// to, so the shelves can group the trilogies together under "Valdemar".
const LATIN_NAME = /^[\p{Script=Latin}\p{N}\p{P}\p{S}\s]+$/u;

async function linkThroughMemberships(membership, hardcoverBookId) {
  const memberships = membership.memberships && membership.memberships.length ? membership.memberships : [membership];
  const candidates = [];
  for (const seriesMembership of memberships.slice(0, 4)) {
    const record = await freshSeries(seriesMembership.seriesId);
    if (record && record.books.length) {
      candidates.push({ record: record, position: seriesMembership.position });
    }
  }
  if (!candidates.length) {
    return { standalone: true, hardcoverBookId: hardcoverBookId, checkedAt: new Date().toISOString() };
  }
  // Series only named in another alphabet are a translation's series (or a mistake, like
  // Alchemised listed in a Ukrainian series): a book only found there is shelved as a standalone.
  const latinCandidates = candidates.filter(function (candidate) {
    return LATIN_NAME.test(candidate.record.name || "");
  });
  if (!latinCandidates.length) {
    return { standalone: true, hardcoverBookId: hardcoverBookId, checkedAt: new Date().toISOString() };
  }
  candidates.splice(0, candidates.length, ...latinCandidates);
  candidates.sort(function (firstCandidate, secondCandidate) {
    return firstCandidate.record.books.length - secondCandidate.record.books.length;
  });
  const shelf = candidates[0];
  const world = candidates[candidates.length - 1];
  if (candidates.length > 1 && world.record.books.length > shelf.record.books.length && shelf.record.universeKey !== world.record.seriesKey) {
    shelf.record.universeKey = world.record.seriesKey;
    shelf.record.universeName = world.record.name;
    await saveSeries(shelf.record);
    await indexSeriesBooks(shelf.record);
  }
  return {
    seriesKey: shelf.record.seriesKey,
    position: Number(shelf.position),
    universeKey: shelf.record.universeKey || null,
    version: LINK_VERSION,
    hardcoverBookId: hardcoverBookId,
    checkedAt: new Date().toISOString()
  };
}

// Looks up one book. Returns a link: { seriesKey, position } or { standalone: true } or { notFound: true }.
// Checks the shared book index first; only books nobody has looked up go to Hardcover.
// True when a book has never been looked up, or its series link predates LINK_VERSION.
export function needsLookup(book) {
  return !book.link || Boolean(book.link.seriesKey && (book.link.version || 1) < LINK_VERSION);
}

export async function linkBookToSeries(book) {
  const sharedMatch = await findInSharedIndex(book);
  if (sharedMatch) {
    return Object.assign({}, sharedMatch, { fromSharedIndex: true });
  }

  const hardcoverBookId = await findBookId(book);
  let link;
  if (!hardcoverBookId) {
    link = { notFound: true, checkedAt: new Date().toISOString() };
  } else {
    const membership = await findBookSeries(hardcoverBookId);
    if (!membership) {
      link = { standalone: true, hardcoverBookId: hardcoverBookId, checkedAt: new Date().toISOString() };
    } else {
      link = await linkThroughMemberships(membership, hardcoverBookId);
    }
  }
  await rememberInSharedIndex(book, link);
  return link;
}

// Compares two copies of a series and lists what changed.
export function findSeriesChanges(previousRecord, currentRecord) {
  const changes = [];
  const today = new Date().toISOString().slice(0, 10);
  const previousBooks = {};
  ((previousRecord && previousRecord.books) || []).forEach(function (book) {
    previousBooks[book.position] = book;
  });
  (currentRecord.books || []).forEach(function (book) {
    const before = previousBooks[book.position];
    const base = { seriesKey: currentRecord.seriesKey, seriesName: currentRecord.name, position: book.position, title: book.title };
    if (!before) {
      changes.push(Object.assign({ type: "announced", releaseDate: book.releaseDate }, base));
      return;
    }
    if (before.releaseDate !== book.releaseDate && book.releaseDate) {
      changes.push(Object.assign({ type: "date-changed", previousDate: before.releaseDate, releaseDate: book.releaseDate }, base));
    }
    const wasUpcoming = before.releaseDate && before.releaseDate > (previousRecord.lastCheckedAt || "").slice(0, 10);
    const isOutNow = book.releaseDate && book.releaseDate <= today;
    if (wasUpcoming && isOutNow) {
      changes.push(Object.assign({ type: "released", releaseDate: book.releaseDate }, base));
    }
  });
  return changes;
}

const WORLD_STRUCTURE_MAX_AGE_DAYS = 30;

// Splits a world (like Valdemar) into the smaller series its books belong to, so the world can be
// shown series by series. Other reading orders of the whole world (a "Chronological" list with
// most of the same books) are left out, and books in no smaller series are grouped as "Other books".
// Saved on the world's record and reused for every reader for 30 days.
export async function ensureWorldStructure(worldRecord) {
  const checkedAt = worldRecord.structure && worldRecord.structure.checkedAt;
  if (checkedAt && Date.now() - new Date(checkedAt).getTime() < WORLD_STRUCTURE_MAX_AGE_DAYS * DAY_MILLISECONDS) {
    return worldRecord;
  }
  const worldBooks = worldRecord.books.filter(function (book) {
    return book.hardcoverBookId;
  });
  const memberships = await fetchBookMemberships(worldBooks.map(function (book) {
    return book.hardcoverBookId;
  }));
  const worldSeriesId = String(worldRecord.sourceId || worldRecord.seriesKey.replace("hardcover-", ""));
  const groups = {};
  worldBooks.forEach(function (worldBook) {
    (memberships[worldBook.hardcoverBookId] || []).forEach(function (membership) {
      if (String(membership.seriesId) === worldSeriesId || !Number.isInteger(membership.position)) {
        return;
      }
      if (!groups[membership.seriesId]) {
        groups[membership.seriesId] = { seriesKey: "hardcover-" + membership.seriesId, name: membership.name, books: [] };
      }
      groups[membership.seriesId].books.push({ position: membership.position, worldPosition: worldBook.position, title: worldBook.title });
    });
  });
  const worldSize = worldBooks.length;
  const series = Object.values(groups).filter(function (group) {
    // Two or more books, and not another reading order covering most of the world.
    return group.books.length >= 2 && group.books.length < worldSize * 0.6;
  });
  // Other reading orders of the whole world (like "Valdemar (Chronological)"), kept as
  // { name, positions: { worldPosition: positionInThatOrder } } for sorting by story timeline.
  const readingOrders = Object.values(groups).filter(function (group) {
    return group.books.length >= worldSize * 0.6;
  }).map(function (group) {
    const positions = {};
    group.books.forEach(function (book) {
      positions[book.worldPosition] = book.position;
    });
    return { seriesKey: group.seriesKey, name: group.name, positions: positions };
  });
  // A book in several small series is listed under the smallest one only.
  series.sort(function (firstGroup, secondGroup) {
    return firstGroup.books.length - secondGroup.books.length;
  });
  const placed = {};
  series.forEach(function (group) {
    group.books = group.books.filter(function (book) {
      if (placed[book.worldPosition]) {
        return false;
      }
      placed[book.worldPosition] = true;
      return true;
    }).sort(function (firstBook, secondBook) {
      return firstBook.position - secondBook.position;
    });
  });
  const kept = series.filter(function (group) {
    return group.books.length > 0;
  }).sort(function (firstGroup, secondGroup) {
    const firstStart = Math.min.apply(null, firstGroup.books.map(function (book) { return book.worldPosition; }));
    const secondStart = Math.min.apply(null, secondGroup.books.map(function (book) { return book.worldPosition; }));
    return firstStart - secondStart;
  });
  const otherBooks = worldRecord.books.filter(function (book) {
    return !placed[book.position];
  }).map(function (book) {
    return { position: book.position, worldPosition: book.position, title: book.title };
  });
  worldRecord.structure = { checkedAt: new Date().toISOString(), series: kept, otherBooks: otherBooks, readingOrders: readingOrders };
  await saveSeries(worldRecord);
  return worldRecord;
}
