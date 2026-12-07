// Records roughly where a reader is (country and state or province only, never the city or IP),
// from the location header Netlify adds to each request. Used only for the admin stats page.

function regionFromHeaders(headers) {
  const encoded = headers && (headers["x-nf-geo"] || headers["X-Nf-Geo"]);
  if (!encoded) {
    return null;
  }
  try {
    const geo = JSON.parse(Buffer.from(encoded, "base64").toString("utf8"));
    return {
      country: geo.country ? geo.country.name || geo.country.code || "" : "",
      region: geo.subdivision ? geo.subdivision.name || geo.subdivision.code || "" : ""
    };
  } catch (error) {
    return null;
  }
}

// Returns true when the library changed and should be saved (at most once a day per reader).
export function noteReaderRegion(library, headers) {
  const today = new Date().toISOString().slice(0, 10);
  if (library.lastSeen && library.lastSeen.date === today) {
    return false;
  }
  const region = regionFromHeaders(headers);
  library.lastSeen = {
    date: today,
    country: region ? region.country : (library.lastSeen ? library.lastSeen.country : ""),
    region: region ? region.region : (library.lastSeen ? library.lastSeen.region : "")
  };
  return true;
}
