// POST /api/settings  { libraries: ["nypl", ...], preferences: { theme, sortOrder, formatFilter } }
// Saves reader settings. For now: which Libby libraries to search, in order.

import { connectStorage } from "../lib/storage.mjs";
import { jsonResponse, signedInUser, readJsonBody } from "../lib/http.mjs";
import { loadLibrary, saveLibrary } from "../lib/reader-library.mjs";
import { withProblemLog } from "../lib/problems.mjs";

export const handler = withProblemLog("settings", async function (event, context) {
  if (event.httpMethod !== "POST") {
    return jsonResponse(405, { error: "Use POST" });
  }
  const user = signedInUser(context);
  if (!user) {
    return jsonResponse(401, { error: "Please sign in" });
  }
  connectStorage(event);
  const body = readJsonBody(event);
  const library = await loadLibrary(user.sub);
  if (Array.isArray(body.libraries)) {
    library.libraries = body.libraries
      .map(function (libraryKey) {
        return String(libraryKey).trim().toLowerCase().replace(/[^a-z0-9-]/g, "");
      })
      .filter(Boolean)
      .slice(0, 10);
  }
  // Display preferences (theme, sort order, format filter), saved so they follow the reader.
  if (body.preferences && typeof body.preferences === "object") {
    if (!library.preferences) {
      library.preferences = {};
    }
    if (Array.isArray(body.preferences.storeLinks)) {
      const allowedLinks = ["libby", "kindle", "amazon-print", "barnes-noble", "bookshop", "librofm"];
      library.preferences.storeLinks = body.preferences.storeLinks.filter(function (linkId) {
        return allowedLinks.includes(linkId);
      });
    }
    // How each series is sorted: { seriesKey: "number" | "publication" | "timeline" }.
    const seriesOrders = body.preferences.seriesOrders;
    if (seriesOrders && typeof seriesOrders === "object") {
      const cleanOrders = {};
      Object.keys(seriesOrders).slice(0, 2000).forEach(function (seriesKey) {
        if (/^[a-z0-9-]{1,60}$/.test(seriesKey) && ["number", "publication", "timeline"].includes(seriesOrders[seriesKey])) {
          cleanOrders[seriesKey] = seriesOrders[seriesKey];
        }
      });
      library.preferences.seriesOrders = cleanOrders;
    }
    const notifications = body.preferences.notifications;
    if (notifications && typeof notifications === "object") {
      library.preferences.notifications = {
        email: notifications.email === true,
        announced: notifications.announced === true,
        released: notifications.released === true,
        dateChanged: notifications.dateChanged === true,
        frequency: notifications.frequency === "immediately" ? "immediately" : "weekly"
      };
    }
    ["theme", "sortOrder", "formatFilter", "shelfSize", "layout"].forEach(function (name) {
      if (typeof body.preferences[name] === "string" && body.preferences[name].length < 40) {
        library.preferences[name] = body.preferences[name];
      }
    });
  }
  await saveLibrary(user.sub, library);
  return jsonResponse(200, { libraries: library.libraries, preferences: library.preferences || {} });
});
