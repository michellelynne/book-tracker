// Reading and updating one reader's library, and keeping the shared watched-series list in step.

import { getReaderDocument, saveReaderDocument, getWatchedSeries, saveWatchedSeries } from "./storage.mjs";

export const SERIES_STATES = ["watching", "muted", "archived"];

export async function loadLibrary(userId) {
  const library = await getReaderDocument(userId, "library", { books: [], libraries: [], seriesStates: {} });
  if (!library.manualMarks) {
    library.manualMarks = {};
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
