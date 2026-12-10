// Hardcover GraphQL client: finds a book's series and lists every book in a series.
//
// Rules from Hardcover's API guide that this file follows:
//   - server only, token kept in the HARDCOVER_TOKEN environment variable
//   - 60 requests a minute, 30-second timeout, query depth of 3 or less
//   - public facts only (books, editions, series); no other readers' ratings or reviews
//
// The field names below follow Hardcover's schema as documented; check them in the
// GraphQL console (docs.hardcover.app) if a query starts failing.

const HARDCOVER_ENDPOINT = "https://api.hardcover.app/v1/graphql";
const MAX_REQUESTS_PER_MINUTE = 60;

let requestTimestamps = [];
let requestsMade = 0;

// How many Hardcover requests this instance has made; callers diff it to pace themselves.
export function hardcoverRequestCount() {
  return requestsMade;
}

export function hardcoverConfigured() {
  return Boolean(process.env.HARDCOVER_TOKEN);
}

function authorizationHeader() {
  const token = String(process.env.HARDCOVER_TOKEN || "").trim();
  return token.toLowerCase().startsWith("bearer ") ? token : "Bearer " + token;
}

// Hardcover allows 60 requests a minute but only a burst of 10 at once, so requests are also
// spaced a little over a second apart instead of sent in a rush.
const MINIMUM_SPACING_MILLISECONDS = 1050;
let lastRequestAt = 0;

async function waitForRateLimit() {
  const spacingWait = lastRequestAt + MINIMUM_SPACING_MILLISECONDS - Date.now();
  if (spacingWait > 0) {
    await new Promise(function (resolve) {
      setTimeout(resolve, spacingWait);
    });
  }
  lastRequestAt = Date.now();
  const oneMinuteAgo = Date.now() - 60000;
  requestTimestamps = requestTimestamps.filter(function (timestamp) {
    return timestamp > oneMinuteAgo;
  });
  if (requestTimestamps.length >= MAX_REQUESTS_PER_MINUTE) {
    const waitMilliseconds = requestTimestamps[0] - oneMinuteAgo + 50;
    await new Promise(function (resolve) {
      setTimeout(resolve, waitMilliseconds);
    });
  }
  requestTimestamps.push(Date.now());
  requestsMade = requestsMade + 1;
}

// Hardcover's newer tokens (hc_pat_...) only do what they were given permission for. A request
// that needs a permission the token lacks gets a 403 with error "insufficient_scope" and the
// missing permission in "scope". Returns that permission's name, or "" for any other answer.
async function missingScopeFrom(response) {
  if (response.status !== 403) {
    return "";
  }
  const text = await response.text().catch(function () {
    return "";
  });
  try {
    const payload = JSON.parse(text);
    if (payload.error === "insufficient_scope") {
      return String(payload.scope || "unnamed");
    }
  } catch (parseError) {
    return "";
  }
  return "";
}

async function runQuery(query, variables) {
  await waitForRateLimit();
  const response = await fetch(HARDCOVER_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      authorization: authorizationHeader(),
      "User-Agent": process.env.APP_CONTACT || "book-tracker"
    },
    body: JSON.stringify({ query: query, variables: variables })
  });
  if (response.status === 429) {
    throw new Error("Hardcover rate limit reached");
  }
  if (!response.ok) {
    const missingScope = await missingScopeFrom(response);
    if (missingScope) {
      throw new Error("Hardcover refused the token: it's missing the \"" + missingScope + "\" permission. Make a new token with it on hardcover.app (Account settings, API).");
    }
    throw new Error("Hardcover request failed with status " + response.status);
  }
  const payload = await response.json();
  if (payload.errors && payload.errors.length) {
    throw new Error("Hardcover error: " + payload.errors[0].message);
  }
  return payload.data;
}

const FIND_BOOK_BY_ISBN = `
  query FindBookByIsbn($isbn: String!) {
    editions(where: { _or: [{ isbn_13: { _eq: $isbn } }, { isbn_10: { _eq: $isbn } }] }, limit: 1) {
      book_id
    }
  }`;

const SEARCH_BOOKS = `
  query SearchBooks($searchText: String!) {
    search(query: $searchText, query_type: "Book", per_page: 5, page: 1) {
      results
    }
  }`;

const BOOK_SERIES = `
  query BookSeries($bookId: Int!) {
    books_by_pk(id: $bookId) {
      id
      title
      book_series {
        position
        featured
        series { id name }
      }
    }
  }`;

const SERIES_BOOKS = `
  query SeriesBooks($seriesId: Int!) {
    series_by_pk(id: $seriesId) {
      id
      name
      is_completed
      author { name }
      book_series(order_by: { position: asc }) {
        position
        book { id title release_date compilation description cached_tags }
      }
    }
  }`;

// Hardcover keeps community tags grouped by kind ("Genre", "Mood", ...), most-voted first.
function topTags(cachedTags, category, limit) {
  const tags = cachedTags && Array.isArray(cachedTags[category]) ? cachedTags[category] : [];
  return tags.slice(0, limit).map(function (tagEntry) {
    return tagEntry.tag;
  }).filter(Boolean);
}

// Returns a Hardcover book id, or null when no match is found.
export async function findBookId(book) {
  for (const isbn of book.isbns || []) {
    const isbnResult = await runQuery(FIND_BOOK_BY_ISBN, { isbn: isbn });
    const edition = isbnResult && isbnResult.editions && isbnResult.editions[0];
    if (edition && edition.book_id) {
      return edition.book_id;
    }
  }
  const searchResult = await runQuery(SEARCH_BOOKS, { searchText: (book.title + " " + (book.author || "")).trim() });
  const results = searchResult && searchResult.search ? searchResult.search.results : null;
  const hits = results && results.hits ? results.hits : [];
  if (!hits.length) {
    return null;
  }
  const bestHit = hits[0].document || {};
  return bestHit.id ? Number(bestHit.id) : null;
}

// Returns { seriesId, seriesName, position } for the book's main series, or null for a standalone.
export async function findBookSeries(bookId) {
  const result = await runQuery(BOOK_SERIES, { bookId: Number(bookId) });
  const memberships = result && result.books_by_pk ? result.books_by_pk.book_series || [] : [];
  const numbered = memberships.filter(function (membership) {
    return membership.series && membership.position !== null && membership.position !== undefined;
  });
  if (!numbered.length) {
    return null;
  }
  const featured = numbered.find(function (membership) {
    return membership.featured;
  });
  const chosen = featured || numbered[0];
  return {
    seriesId: chosen.series.id,
    seriesName: chosen.series.name,
    position: chosen.position,
    // Every numbered series the book is in, e.g. both "Valdemar" and "The Last Herald-Mage".
    memberships: numbered.map(function (membership) {
      return { seriesId: membership.series.id, seriesName: membership.series.name, position: membership.position };
    })
  };
}

// Returns a catalog record for the series: main numbered entries only, one book per position.
// Series list every language's edition of a volume, and sometimes volumes that only exist in the
// original language so far. We keep one book per position in the reader's language. For now
// that is always English; when the app is translated this becomes a reader setting.
export const PREFERRED_LANGUAGE = "en";

const BOOKS_IN_LANGUAGE = `
  query BooksInLanguage($bookIds: [Int!], $languageCode: String!) {
    editions(where: { book_id: { _in: $bookIds }, language: { code2: { _eq: $languageCode } } }) {
      book_id
      title
      asin
      isbn_13
    }
  }`;

// Hardcover's reading_format_id 2 is audiobook.
const BOOKS_WITH_AUDIOBOOK = `
  query BooksWithAudiobook($bookIds: [Int!]) {
    editions(where: { book_id: { _in: $bookIds }, reading_format_id: { _eq: 2 } }, distinct_on: book_id) {
      book_id
    }
  }`;

// Which books have an audiobook edition. Returns null when Hardcover can't answer, so the app
// keeps showing audiobook links rather than hiding them by mistake.
async function booksWithAudiobook(bookIds) {
  try {
    const result = await runQuery(BOOKS_WITH_AUDIOBOOK, { bookIds: bookIds });
    return new Set((result.editions || []).map(function (edition) {
      return edition.book_id;
    }));
  } catch (error) {
    console.warn("Audiobook check failed: " + error.message);
    return null;
  }
}

const BOOK_COVERS = `
  query BookCovers($bookIds: [Int!]) {
    books(where: { id: { _in: $bookIds } }) { id cached_image }
  }`;

// Cover image URLs by book id. Returns {} when Hardcover can't answer.
async function bookCovers(bookIds) {
  try {
    const result = await runQuery(BOOK_COVERS, { bookIds: bookIds });
    const covers = {};
    (result.books || []).forEach(function (book) {
      const image = book.cached_image || {};
      const url = typeof image === "string" ? image : image.url;
      if (url && /^https:\/\//.test(url)) {
        covers[book.id] = url;
      }
    });
    return covers;
  } catch (error) {
    console.warn("Cover lookup failed: " + error.message);
    return {};
  }
}

const BOOK_READER_COUNTS = `
  query BookReaderCounts($bookIds: [Int!]) {
    books(where: { id: { _in: $bookIds } }) { id users_count }
  }`;

const LATIN_TITLE = /^[\p{Script=Latin}\p{N}\p{P}\p{S}\s]+$/u;

// The title most English editions share. Foreign-looking titles only count when there's no other.
// Ties go to the shorter title, which leaves off edition notes like "Clothbound Edition".
export function bestEditionTitle(editionTitles) {
  const englishLooking = editionTitles.filter(function (title) {
    return !looksNonEnglish(title);
  });
  const pool = englishLooking.length ? englishLooking : editionTitles;
  const counts = {};
  pool.forEach(function (title) {
    counts[title] = (counts[title] || 0) + 1;
  });
  return Object.keys(counts).sort(function (firstTitle, secondTitle) {
    return counts[secondTitle] - counts[firstTitle] || firstTitle.length - secondTitle.length;
  })[0];
}

// Which of these books have an edition in the preferred language. Returns null when Hardcover
// can't answer, so callers fall back to checking the title's alphabet.
export async function booksInPreferredLanguage(bookIds) {
  try {
    const result = await runQuery(BOOKS_IN_LANGUAGE, { bookIds: bookIds, languageCode: PREFERRED_LANGUAGE });
    const englishBookIds = new Set();
    const asins = {};
    const isbns = {};
    const titles = {};
    (result.editions || []).forEach(function (edition) {
      englishBookIds.add(edition.book_id);
      // The English edition's title. A book's own title on Hardcover is often the original
      // language's ("Der Schrecksenmeister"), even when it has English editions.
      const editionTitle = String(edition.title || "").trim();
      if (editionTitle) {
        titles[edition.book_id] = (titles[edition.book_id] || []).concat([editionTitle]);
      }
      // Kindle editions have ASINs starting with B0; prefer those for "buy on Kindle" links.
      const asin = String(edition.asin || "").trim().toUpperCase();
      if (/^B0[A-Z0-9]{8}$/.test(asin) && !asins[edition.book_id]) {
        asins[edition.book_id] = asin;
      }
      // An English-edition ISBN, used for Open Library covers when Hardcover has no cover.
      const isbn = String(edition.isbn_13 || "").replace(/[^0-9]/g, "");
      if (isbn.length === 13 && !isbns[edition.book_id]) {
        isbns[edition.book_id] = isbn;
      }
    });
    englishBookIds.asins = asins;
    englishBookIds.isbns = isbns;
    // One title per book: the English editions' most common title, skipping ones that look
    // foreign ("Royal Assassin" over "Royal Assassin Clothbound Edition"; "The Midnight Library"
    // over an "English" edition still titled "Keskiyön kirjasto").
    englishBookIds.titles = {};
    Object.keys(titles).forEach(function (bookId) {
      englishBookIds.titles[bookId] = bestEditionTitle(titles[bookId]);
    });
    return englishBookIds;
  } catch (error) {
    console.warn("Language check failed, falling back to the title's alphabet: " + error.message);
    return null;
  }
}

async function readerCounts(bookIds) {
  try {
    const result = await runQuery(BOOK_READER_COUNTS, { bookIds: bookIds });
    const counts = {};
    (result.books || []).forEach(function (book) {
      counts[book.id] = book.users_count || 0;
    });
    return counts;
  } catch (error) {
    return {};
  }
}

// ---------- Open Library: English titles Hardcover doesn't have ----------

// Words and letters that mark a title as probably not English ("Der Schrecksenmeister",
// "Keskiyön kirjasto", "Les Cités des Anciens"). Only used to decide when to double-check a
// title with Open Library, so a false alarm costs one lookup, not a wrong title.
const FOREIGN_WORDS = /(?:^|[\s:,.(])(der|das|und|ein|eine|les|des|une|du|aux|el|los|las|una|del|il|gli|della|het|een|och|och|tome|band|livre|libro|teil|partie|intégrale|volumen)(?=$|[\s:,.)])/i;
const FOREIGN_LETTERS = /[äöüßàâçèêëîïôûùœæñãõåøæ¿¡]/i;

export function looksNonEnglish(title) {
  const text = String(title || "");
  return FOREIGN_WORDS.test(text) || FOREIGN_LETTERS.test(text);
}

const OPEN_LIBRARY = "https://openlibrary.org";

// Looks up the English edition of a book on Open Library, for books Hardcover only has in
// another language. Returns { title, isbn } for an English edition, { otherLanguagesOnly: true }
// when Open Library knows the book but not in English, or null when it doesn't know the book
// (often a new or announced one). Never throws.
export async function openLibraryEnglishEdition(title, author) {
  try {
    const searchUrl = OPEN_LIBRARY + "/search.json?" + new URLSearchParams({ title: title, author: author || "", fields: "key,language", limit: "3" });
    const searchResponse = await fetch(searchUrl, { headers: { "User-Agent": process.env.APP_CONTACT || "book-tracker" } });
    if (!searchResponse.ok) {
      return null;
    }
    const search = await searchResponse.json();
    const knownWorks = (search.docs || []).filter(function (doc) {
      return Array.isArray(doc.language) && doc.language.length && doc.key;
    });
    const work = knownWorks.find(function (doc) {
      return doc.language.includes("eng");
    });
    if (!work) {
      return knownWorks.length ? { otherLanguagesOnly: true } : null;
    }
    const editionsResponse = await fetch(OPEN_LIBRARY + work.key + "/editions.json?limit=50", { headers: { "User-Agent": process.env.APP_CONTACT || "book-tracker" } });
    if (!editionsResponse.ok) {
      return null;
    }
    const editions = await editionsResponse.json();
    const english = (editions.entries || []).find(function (edition) {
      return (edition.languages || []).some(function (language) {
        return language.key === "/languages/eng";
      }) && edition.title;
    });
    if (!english) {
      return { otherLanguagesOnly: true };
    }
    return { title: String(english.title).trim(), isbn: (english.isbn_13 || [])[0] || null };
  } catch (error) {
    console.warn("Open Library lookup failed for " + title + ": " + error.message);
    return null;
  }
}

export async function fetchSeries(seriesId) {
  const result = await runQuery(SERIES_BOOKS, { seriesId: Number(seriesId) });
  const series = result ? result.series_by_pk : null;
  if (!series) {
    return null;
  }
  const candidatesByPosition = {};
  (series.book_series || []).forEach(function (membership) {
    const book = membership.book;
    const position = membership.position;
    const isMainEntry = position !== null && position !== undefined && Number.isInteger(Number(position));
    if (!book || book.compilation || !isMainEntry) {
      return;
    }
    if (!candidatesByPosition[position]) {
      candidatesByPosition[position] = [];
    }
    candidatesByPosition[position].push(book);
  });
  const allBookIds = [];
  let hasDuplicates = false;
  Object.values(candidatesByPosition).forEach(function (candidates) {
    candidates.forEach(function (book) {
      allBookIds.push(book.id);
    });
    if (candidates.length > 1) {
      hasDuplicates = true;
    }
  });
  const inLanguage = allBookIds.length ? await booksInPreferredLanguage(allBookIds) : null;
  const counts = hasDuplicates ? await readerCounts(allBookIds) : {};
  const withAudiobook = allBookIds.length ? await booksWithAudiobook(allBookIds) : null;
  const covers = allBookIds.length ? await bookCovers(allBookIds) : {};

  const booksByPosition = {};
  const author = series.author ? series.author.name : "";
  // Open Library is only asked about a few books per series, so a long untranslated series
  // doesn't slow a refresh down.
  const MOST_OPEN_LIBRARY_LOOKUPS = 12;
  let openLibraryLookups = 0;
  const bookRecord = function (book, position, overrides) {
    return Object.assign({
      position: Number(position),
      title: book.title,
      releaseDate: book.release_date || null,
      hardcoverBookId: book.id,
      asin: inLanguage && inLanguage.asins ? inLanguage.asins[book.id] || null : null,
      hasAudiobook: withAudiobook ? withAudiobook.has(book.id) : null,
      coverUrl: covers[book.id] || null,
      isbn: inLanguage && inLanguage.isbns ? inLanguage.isbns[book.id] || null : null,
      genres: topTags(book.cached_tags, "Genre", 4),
      description: (book.description || "").slice(0, 1500)
    }, overrides || {});
  };
  for (const position of Object.keys(candidatesByPosition)) {
    const allCandidates = candidatesByPosition[position].slice().sort(function (firstBook, secondBook) {
      return (counts[secondBook.id] || 0) - (counts[firstBook.id] || 0);
    });
    // Hardcover couldn't answer the language question: keep titles in the Latin alphabet.
    if (!inLanguage) {
      const latin = allCandidates.filter(function (book) {
        return LATIN_TITLE.test(book.title || "");
      });
      if (latin.length) {
        booksByPosition[position] = bookRecord(latin[0], position);
      }
      continue;
    }
    const english = allCandidates.filter(function (book) {
      return inLanguage.has(book.id);
    });
    if (english.length) {
      const book = english[0];
      const englishTitle = (inLanguage.titles && inLanguage.titles[book.id]) || book.title;
      // Some "English" editions on Hardcover still carry the original title. When a title looks
      // foreign, Open Library gets a say.
      if (looksNonEnglish(englishTitle) && openLibraryLookups < MOST_OPEN_LIBRARY_LOOKUPS) {
        openLibraryLookups = openLibraryLookups + 1;
        const checked = await openLibraryEnglishEdition(englishTitle, author);
        if (checked && checked.title && checked.title !== englishTitle) {
          booksByPosition[position] = bookRecord(book, position, { title: checked.title, isbn: (inLanguage.isbns && inLanguage.isbns[book.id]) || checked.isbn || null, titleSource: "openlibrary" });
          continue;
        }
      }
      // Every English edition is titled in another language and Open Library had nothing better:
      // treat it like a book with no English edition.
      booksByPosition[position] = bookRecord(book, position, looksNonEnglish(englishTitle) ? { title: englishTitle, notEnglish: true } : { title: englishTitle });
      continue;
    }
    // No English edition on Hardcover: try Open Library. If it has none either, the book is kept
    // but marked, and the app shows it only if your own import has it (using your import's title).
    const original = allCandidates[0];
    openLibraryLookups = openLibraryLookups + 1;
    const openLibrary = openLibraryLookups <= MOST_OPEN_LIBRARY_LOOKUPS ? await openLibraryEnglishEdition(original.title, author) : null;
    if (openLibrary && openLibrary.title) {
      booksByPosition[position] = bookRecord(original, position, { title: openLibrary.title, isbn: openLibrary.isbn || null, titleSource: "openlibrary" });
    } else if ((openLibrary && openLibrary.otherLanguagesOnly) || !LATIN_TITLE.test(original.title || "")) {
      booksByPosition[position] = bookRecord(original, position, { notEnglish: true });
    } else {
      // Nobody knows the book in any language yet: usually a new or announced English book
      // ("Untitled book about Kel and her Squire"), so it stays.
      booksByPosition[position] = bookRecord(original, position);
    }
  }
  const books = Object.values(booksByPosition).sort(function (firstBook, secondBook) {
    return firstBook.position - secondBook.position;
  });
  return {
    seriesKey: "hardcover-" + series.id,
    source: "hardcover",
    sourceId: series.id,
    name: series.name,
    author: author,
    status: series.is_completed ? "complete" : "ongoing",
    books: books,
    genres: seriesGenres(books),
    language: PREFERRED_LANGUAGE,
    lastCheckedAt: new Date().toISOString()
  };
}

// The genres tagged most often across the books in a series.
function seriesGenres(books) {
  const votes = {};
  books.forEach(function (book) {
    (book.genres || []).forEach(function (genre, rank) {
      votes[genre] = (votes[genre] || 0) + (4 - rank);
    });
  });
  return Object.keys(votes).sort(function (firstGenre, secondGenre) {
    return votes[secondGenre] - votes[firstGenre];
  }).slice(0, 3);
}

const BOOK_MEMBERSHIPS = `
  query BookMemberships($bookIds: [Int!]) {
    books(where: { id: { _in: $bookIds } }) {
      id
      book_series { position series { id name } }
    }
  }`;

// For a list of books, every numbered series each one belongs to: { bookId: [{ seriesId, name, position }] }.
export async function fetchBookMemberships(bookIds) {
  const memberships = {};
  for (let start = 0; start < bookIds.length; start = start + 50) {
    const chunk = bookIds.slice(start, start + 50);
    const result = await runQuery(BOOK_MEMBERSHIPS, { bookIds: chunk });
    (result.books || []).forEach(function (book) {
      memberships[book.id] = (book.book_series || []).filter(function (entry) {
        return entry.series && entry.position !== null && entry.position !== undefined;
      }).map(function (entry) {
        return { seriesId: entry.series.id, name: entry.series.name, position: Number(entry.position) };
      });
    });
  }
  return memberships;
}

// What's wrong with how the token was pasted, if anything (never the value itself).
export function hardcoverTokenShapeProblem(rawValue) {
  const trimmed = String(rawValue || "").trim();
  if (/^["']|["']$/.test(trimmed)) {
    return "The token has quote marks around it. Paste it without the quotes.";
  }
  const withoutBearer = trimmed.replace(/^bearer\s+/i, "");
  if (/\s/.test(withoutBearer)) {
    return "The token has a space or line break inside it. Paste it as one line.";
  }
  // Hardcover's tokens start with hc_pat_ now; ones made before that are long with two dots.
  const isPersonalAccessToken = withoutBearer.startsWith("hc_pat_");
  const isOlderToken = withoutBearer.split(".").length === 3;
  if (!isPersonalAccessToken && !isOlderToken) {
    return "The token doesn't look like a Hardcover API token (those start with hc_pat_, or are long with two dots in them). Copy it again from hardcover.app.";
  }
  return null;
}

// For the settings check: does Hardcover accept this site's token for the kind of lookup the
// app does (public book facts)? One small request. It doesn't ask about the token's owner: the
// app never needs that, and a token without that permission would fail for no reason.
export async function checkHardcoverToken() {
  if (!hardcoverConfigured()) {
    return { ok: false, detail: "HARDCOVER_TOKEN isn't set, so no series can be found." };
  }
  const shapeProblem = hardcoverTokenShapeProblem(process.env.HARDCOVER_TOKEN);
  try {
    await waitForRateLimit();
    const response = await fetch(HARDCOVER_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json", authorization: authorizationHeader(), "User-Agent": process.env.APP_CONTACT || "book-tracker" },
      body: JSON.stringify({ query: "query CheckToken { books(limit: 1) { id } }" })
    });
    const missingScope = await missingScopeFrom(response.clone());
    if (missingScope) {
      return {
        ok: false,
        detail: "Hardcover answered 403: the token is missing the \"" + missingScope + "\" permission. On hardcover.app (Account settings, API), make a new token with that permission and paste it in."
      };
    }
    const text = await response.text().catch(function () {
      return "";
    });
    let payload = {};
    try {
      payload = JSON.parse(text);
    } catch (parseError) {
      payload = {};
    }
    const hasErrors = Boolean(payload.errors && payload.errors.length);
    if (response.ok && !hasErrors && payload.data && Array.isArray(payload.data.books)) {
      return { ok: true, detail: "Hardcover accepted the token." };
    }
    const answer = (payload.errors && payload.errors[0] && payload.errors[0].message) || payload.error || text.replace(/\s+/g, " ").slice(0, 160) || "no details";
    return {
      ok: false,
      detail: "Hardcover answered " + response.status + " (" + answer + "). " +
        (shapeProblem || "Copy the token again from hardcover.app (Account settings, API); tokens there expire after a year.")
    };
  } catch (error) {
    return { ok: false, detail: "Couldn't reach Hardcover: " + error.message + "." };
  }
}
