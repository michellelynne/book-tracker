// Netlify Blobs storage.
//
// Two stores, matching the design doc:
//   "catalog"  shared by everyone: one record per series, the watched-series list, and change logs.
//   "readers"  private per reader: books, series states (watching, muted, archived), settings.

//
// Reader documents (their books, series states and settings) are encrypted with the site's key when
// DATA_ENCRYPTION_KEY is set (see data-encryption.mjs). The catalog is public series data, so it stays plain.

import { connectLambda, getStore } from "@netlify/blobs";
import { openValue, sealValue } from "./data-encryption.mjs";

export function connectStorage(event) {
  // Lambda-style functions must hand the request to Blobs before using a store.
  connectLambda(event);
}

// Strong consistency (a read always sees the latest write) matters for the import and
// series-lookup loop. The local `netlify dev` sandbox doesn't support it, so local runs use the
// default, and any environment that rejects it falls back the same way.
let strongConsistencyAvailable = process.env.NETLIFY_DEV !== "true";

function openStore(storeName) {
  if (strongConsistencyAvailable) {
    return getStore({ name: storeName, consistency: "strong" });
  }
  return getStore({ name: storeName });
}

function catalogStore() {
  return openStore("catalog");
}

function readersStore() {
  return openStore("readers");
}

async function withConsistencyFallback(operation) {
  try {
    return await operation();
  } catch (error) {
    if (strongConsistencyAvailable && /uncachedEdgeURL|strong consistency/i.test(error.message)) {
      strongConsistencyAvailable = false;
      return operation();
    }
    throw error;
  }
}

// ---------- Shared catalog ----------

export async function getSeries(seriesKey) {
  return withConsistencyFallback(function () {
    return catalogStore().get("series/" + seriesKey, { type: "json" });
  });
}

export async function saveSeries(seriesRecord) {
  await catalogStore().setJSON("series/" + seriesRecord.seriesKey, seriesRecord);
}

export async function getWatchedSeries() {
  const watched = await withConsistencyFallback(function () {
    return catalogStore().get("watched-series", { type: "json" });
  });
  return watched || {};
}

export async function saveWatchedSeries(watchedSeries) {
  await catalogStore().setJSON("watched-series", watchedSeries);
}

export async function appendChanges(changes) {
  if (!changes.length) {
    return;
  }
  const changeLogKey = "changes/" + new Date().toISOString().slice(0, 10);
  const stored = await withConsistencyFallback(function () {
    return catalogStore().get(changeLogKey, { type: "json" });
  });
  const existing = stored || { changes: [] };
  existing.changes = existing.changes.concat(changes);
  await catalogStore().setJSON(changeLogKey, existing);
}

// ---------- Per reader ----------

function readerKey(userId, documentName) {
  return userId + "/" + documentName;
}

export async function getReaderDocument(userId, documentName, fallbackValue) {
  const stored = await openValue(await withConsistencyFallback(function () {
    return readersStore().get(readerKey(userId, documentName), { type: "json" });
  }));
  return stored || fallbackValue;
}

export async function saveReaderDocument(userId, documentName, value) {
  await readersStore().setJSON(readerKey(userId, documentName), await sealValue(value));
}

export async function deleteReaderDocument(userId, documentName) {
  await readersStore().delete(readerKey(userId, documentName));
}

export async function listReaderIds() {
  const listing = await withConsistencyFallback(function () {
    return readersStore().list({ directories: true });
  });
  return (listing.directories || []).map(function (directoryName) {
    return directoryName.replace(/\/$/, "");
  });
}

// Change logs written by the scheduled check, oldest first: [{ date, changes: [...] }].
export async function listChangeLogs() {
  const listing = await withConsistencyFallback(function () {
    return catalogStore().list({ prefix: "changes/" });
  });
  const changeLogs = [];
  for (const blob of listing.blobs || []) {
    const stored = await withConsistencyFallback(function () {
      return catalogStore().get(blob.key, { type: "json" });
    });
    changeLogs.push({ date: blob.key.replace("changes/", ""), changes: stored ? stored.changes || [] : [] });
  }
  return changeLogs.sort(function (firstLog, secondLog) {
    return firstLog.date.localeCompare(secondLog.date);
  });
}

// ---------- Shared book index ----------
// Every book anyone has looked up, so the next reader with the same book skips Hardcover and
// Open Library. Keyed by ISBN ("books/isbn/<isbn>") and by title and author ("books/key/<bookKey>").

export async function getIndexedBook(indexKey) {
  return withConsistencyFallback(function () {
    return catalogStore().get("books/" + indexKey, { type: "json" });
  });
}

export async function saveIndexedBook(indexKey, bookLink) {
  await catalogStore().setJSON("books/" + indexKey, bookLink);
}

// ---------- Admin ----------
// Private documents only admins see, like the list of alpha invite requests. Kept in their own
// store (not "readers") so they're never counted as a reader. Encrypted like reader documents.

function adminStore() {
  return openStore("admin");
}

export async function getAdminDocument(documentName, fallbackValue) {
  const stored = await openValue(await withConsistencyFallback(function () {
    return adminStore().get(documentName, { type: "json" });
  }));
  return stored || fallbackValue;
}

export async function saveAdminDocument(documentName, value) {
  await adminStore().setJSON(documentName, await sealValue(value));
}
