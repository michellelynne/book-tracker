// Sequel Keeper front end: sign-in, Libby import, and the series shelves.

import { parseReadingExport, IMPORT_SOURCES } from "./lib/reading-imports.js";
import { normalizeTitle } from "./lib/book-keys.js";

// The Netlify sign-in widget. It loads from identity.netlify.com, which some ad and tracker
// blockers stop. When it's missing, start() tries once more, then falls back to a stand-in that
// explains what to do instead of breaking the page (see identityStandIn).
let identity = window.netlifyIdentity || null;
const IDENTITY_WIDGET_URL = "https://identity.netlify.com/v1/netlify-identity-widget.js";
const IDENTITY_MISSING_MESSAGE = "Sign-in couldn't load. If you use an ad or tracker blocker, allow identity.netlify.com on this site, then reload the page.";

const state = {
  user: null,
  books: [],
  libraries: [],
  seriesStates: {},
  series: {},
  view: "all",
  statusFilter: "all",
  formatFilter: "any",
  genreFilter: "",
  searchQuery: "",
  sortOrder: "to-read",
  shelfSize: "medium",
  layout: "shelf",
  bookOrder: "number",
  filtersOpen: false,
  manualMarks: {},
  formatMarks: {},
  seriesFinished: {},
  lookupRunning: false,
  lookupStatus: null,
  preferences: {}
};

const libraryElement = document.getElementById("library");
const scrim = document.getElementById("scrim");
const sheet = document.getElementById("sheet");

/* ---------- Theme ---------- */

const THEMES = ["teal-lilac", "dark", "cozy", "soft", "linen", "evening"];

function applyTheme() {
  const requested = new URLSearchParams(window.location.search).get("theme");
  let theme = THEMES.includes(requested) ? requested : null;
  try {
    if (theme) {
      localStorage.setItem("theme", theme);
      window.setTimeout(function () {
        savePreference("theme", theme);
      }, 3000);
    } else {
      theme = localStorage.getItem("theme");
    }
  } catch (error) {
    // Storage can be unavailable; the default theme still works.
  }
  if (!THEMES.includes(theme)) {
    // No choice saved yet: follow the device's light or dark setting.
    const prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    theme = prefersDark ? "dark" : "teal-lilac";
  }
  document.documentElement.dataset.theme = theme;
}

applyTheme();

try {
  const savedLayout = localStorage.getItem("layout");
  if (savedLayout === "shelf" || savedLayout === "list") {
    state.layout = savedLayout;
  }
} catch (error) {
  // Shelf layout is the default.
}

try {
  const savedSize = localStorage.getItem("shelfSize");
  if (savedSize) {
    state.shelfSize = savedSize;
  }
} catch (error) {
  // Default size is fine.
}
applyShelfSize();

try {
  const savedSort = localStorage.getItem("sortOrder");
  if (savedSort) {
    state.sortOrder = savedSort;
  }
} catch (error) {
  // No saved sort; the default is fine.
}

/* ---------- Dark mode button ---------- */

function updateThemeToggle() {
  const toggle = document.getElementById("themeToggle");
  if (!toggle) {
    return;
  }
  const isDark = document.documentElement.dataset.theme === "dark";
  toggle.textContent = isDark ? "Light mode" : "Dark mode";
  toggle.setAttribute("aria-pressed", String(isDark));
}

function setTheme(nextTheme) {
  document.documentElement.dataset.theme = nextTheme;
  try {
    localStorage.setItem("theme", nextTheme);
  } catch (error) {
    // The account copy is enough.
  }
  savePreference("theme", nextTheme);
  updateThemeToggle();
}

document.getElementById("themeToggle").onclick = function () {
  setTheme(document.documentElement.dataset.theme === "dark" ? "teal-lilac" : "dark");
};
document.getElementById("openSettings").onclick = openSettingsSheet;
updateThemeToggle();

/* ---------- Keyboard on the shelves ---------- */

// Each shelf is one tab stop. Arrow keys move between its books, Home and End jump to the first
// and last book, and Enter opens the focused book. Saves tabbing through hundreds of spines.
function setUpShelfKeyboard() {
  libraryElement.querySelectorAll(".cubby-shelf").forEach(function (shelf) {
    const spines = Array.from(shelf.querySelectorAll(".spine"));
    spines.forEach(function (spine, spineIndex) {
      spine.setAttribute("tabindex", spineIndex === 0 ? "0" : "-1");
    });
    const plateName = shelf.parentElement.querySelector(".plate-name");
    shelf.setAttribute("role", "group");
    shelf.setAttribute("aria-label", "Books in " + (plateName ? plateName.textContent : "this series") + ". Use the arrow keys to move between books.");
    shelf.onkeydown = function (event) {
      const current = spines.indexOf(document.activeElement);
      if (current === -1) {
        return;
      }
      let target = current;
      if (event.key === "ArrowRight" || event.key === "ArrowDown") {
        target = Math.min(spines.length - 1, current + 1);
      } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
        target = Math.max(0, current - 1);
      } else if (event.key === "Home") {
        target = 0;
      } else if (event.key === "End") {
        target = spines.length - 1;
      } else {
        return;
      }
      event.preventDefault();
      spines[current].setAttribute("tabindex", "-1");
      spines[target].setAttribute("tabindex", "0");
      spines[target].focus();
    };
  });
}

/* ---------- Libby library setup ---------- */

// Any "Find in Libby" link without a saved library opens the setting.
document.addEventListener("click", function (event) {
  const link = event.target.closest && event.target.closest('a[href="#set-library"]');
  if (!link) {
    return;
  }
  event.preventDefault();
  openSettingsSheet();
  const libraryInput = document.getElementById("libraryInput");
  if (libraryInput) {
    libraryInput.scrollIntoView({ block: "center" });
    libraryInput.focus();
  }
  showToast("Add your Libby library first, then Find in Libby opens a search there.");
});

/* ---------- Book title tooltips ---------- */

const spineTip = document.createElement("div");
spineTip.className = "spine-tip";
spineTip.setAttribute("role", "tooltip");
document.body.appendChild(spineTip);

function showSpineTip(spine) {
  spineTip.textContent = spine.dataset.tip;
  spineTip.style.display = "block";
  const spineBox = spine.getBoundingClientRect();
  const tipBox = spineTip.getBoundingClientRect();
  const left = Math.min(Math.max(8, spineBox.left + spineBox.width / 2 - tipBox.width / 2), window.innerWidth - tipBox.width - 8);
  const top = spineBox.top - tipBox.height - 10 < 8 ? spineBox.bottom + 8 : spineBox.top - tipBox.height - 10;
  spineTip.style.left = left + "px";
  spineTip.style.top = top + "px";
}

function hideSpineTip() {
  spineTip.style.display = "none";
}

document.addEventListener("pointerover", function (event) {
  const spine = event.target.closest && event.target.closest(".spine[data-tip]");
  if (spine && event.pointerType === "mouse") {
    showSpineTip(spine);
  }
});
document.addEventListener("pointerout", function (event) {
  if (event.target.closest && event.target.closest(".spine[data-tip]")) {
    hideSpineTip();
  }
});
document.addEventListener("focusin", function (event) {
  const spine = event.target.closest && event.target.closest(".spine[data-tip]");
  if (spine) {
    showSpineTip(spine);
  } else {
    hideSpineTip();
  }
});
document.addEventListener("scroll", hideSpineTip, true);

/* ---------- Helpers ---------- */

function escapeHtml(rawText) {
  return String(rawText === null || rawText === undefined ? "" : rawText)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function hashNumber(text) {
  let hashValue = 0;
  for (let index = 0; index < text.length; index = index + 1) {
    hashValue = (hashValue * 31 + text.charCodeAt(index)) % 1000003;
  }
  return hashValue;
}

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function formatDate(isoDate) {
  if (!isoDate) {
    return "";
  }
  const parsedDate = new Date(isoDate + (isoDate.length === 10 ? "T12:00:00" : ""));
  if (isNaN(parsedDate)) {
    return isoDate;
  }
  return parsedDate.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function showToast(message) {
  const toast = document.getElementById("toast");
  toast.textContent = message;
  toast.style.display = "block";
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(function () {
    toast.style.display = "none";
  }, 2800);
}

function wait(milliseconds) {
  return new Promise(function (resolve) {
    setTimeout(resolve, milliseconds);
  });
}

/* ---------- Links out ---------- */

function libbyLink(title, author) {
  const query = encodeURIComponent((title + " " + (author || "")).trim());
  const libraryKey = state.libraries[0];
  if (libraryKey) {
    return "https://libbyapp.com/search/" + encodeURIComponent(libraryKey) + "/search/query-" + query + "/page-1";
  }
  // No library saved yet: "#set-library" opens the setting instead of a dead-end link.
  return "#set-library";
}

// Amazon Associates tag (Quill & Coin). Amazon links earn a small commission; see the Help page.
const AMAZON_TAG = "quillandcoin-20";

function kindleLink(title, author, asin) {
  if (asin) {
    return "https://www.amazon.com/dp/" + encodeURIComponent(asin) + "?tag=" + AMAZON_TAG;
  }
  const query = encodeURIComponent((title + " " + (author || "")).trim());
  return "https://www.amazon.com/s?k=" + query + "&i=digital-text&tag=" + AMAZON_TAG;
}

// Book stores for "book", Libro.fm for "audio". The reader's format choice decides which show.
function buyLinks(title, author, asin) {
  const query = encodeURIComponent((title + " " + (author || "")).trim());
  return [
    { label: "Kindle", kind: "book", url: kindleLink(title, author, asin) },
    { label: "Amazon print", kind: "book", url: "https://www.amazon.com/s?k=" + query + "&i=stripbooks&tag=" + AMAZON_TAG },
    { label: "Barnes & Noble", kind: "book", url: "https://www.barnesandnoble.com/s/" + query },
    { label: "Bookshop.org", kind: "book", url: "https://bookshop.org/search?keywords=" + query },
    { label: "Libro.fm", kind: "audio", url: "https://libro.fm/search?q=" + query }
  ];
}

// Every link the app can show; readers pick which ones in settings ("Links to show").
function linkChoices() {
  return [
    { id: "libby", label: "Libby" },
    { id: "kindle", label: "Kindle" },
    { id: "amazon-print", label: "Amazon print" },
    { id: "barnes-noble", label: "Barnes & Noble" },
    { id: "bookshop", label: "Bookshop.org" },
    { id: "librofm", label: "Libro.fm" }
  ];
}

function linkIdFor(label) {
  const match = linkChoices().find(function (choice) {
    return choice.label === label;
  });
  return match ? match.id : label;
}

function linkEnabled(linkId) {
  const chosen = state.preferences.storeLinks;
  return !Array.isArray(chosen) || chosen.includes(linkId);
}

function libbyRowHtml(title, author) {
  if (!linkEnabled("libby")) {
    return "";
  }
  return '<div class="store-row"><span class="store-kind">Library</span><a class="secondary" target="_blank" rel="noopener" href="' + escapeHtml(libbyLink(title, author)) + '">' + (state.libraries.length ? "Find in Libby" : "Set up Libby") + "</a></div>";
}

function storeRowsHtml(title, author, asin, hasAudiobook) {
  const links = buyLinks(title, author, asin).filter(function (link) {
    return linkEnabled(linkIdFor(link.label));
  });
  const rowFor = function (kind, label) {
    const kindLinks = links.filter(function (link) {
      return link.kind === kind;
    });
    if (!kindLinks.length) {
      return "";
    }
    let row = '<div class="store-row"><span class="store-kind">' + label + "</span>";
    kindLinks.forEach(function (link) {
      row = row + '<a class="secondary" target="_blank" rel="noopener" href="' + escapeHtml(link.url) + '">' + escapeHtml(link.label) + "</a>";
    });
    return row + "</div>";
  };
  let html = "";
  if (state.formatFilter !== "audiobook") {
    html = html + rowFor("book", "Book");
  }
  if (state.formatFilter !== "ebook" && hasAudiobook !== false) {
    html = html + rowFor("audio", "Audiobook");
  }
  return html;
}

function linkSettingsHtml() {
  let boxes = "";
  linkChoices().forEach(function (choice) {
    boxes =
      boxes +
      '<label class="link-choice"><input type="checkbox" data-link-choice="' + choice.id + '"' + (linkEnabled(choice.id) ? " checked" : "") + "> " + escapeHtml(choice.label) + "</label>";
  });
  return "<h4>Links to show</h4>" +
    '<p class="note" style="margin-top:0">Pick the library and store buttons you want on each book.</p>' +
    '<div class="link-choices">' + boxes + "</div>";
}

/* ---------- API ---------- */

async function api(path, options) {
  const requestOptions = options || {};
  const token = state.user ? await state.user.jwt() : null;
  const response = await fetch("/api/" + path, {
    method: requestOptions.method || "GET",
    headers: Object.assign(
      { "Content-Type": "application/json" },
      token ? { Authorization: "Bearer " + token } : {}
    ),
    body: requestOptions.body ? JSON.stringify(requestOptions.body) : undefined
  });
  const payload = await response.json().catch(function () {
    return {};
  });
  if (!response.ok) {
    throw new Error(payload.error || "Request failed (" + response.status + ")");
  }
  return payload;
}

// Series saved before the English-only filter can hold other-language editions. Until the
// scheduled check refreshes them, hide titles that aren't in the Latin alphabet.
const LATIN_TITLE = /^[\p{Script=Latin}\p{N}\p{P}\p{S}\s]+$/u;

function hideOtherLanguageBooks(seriesRecords) {
  Object.values(seriesRecords).forEach(function (seriesRecord) {
    if (seriesRecord.language || !Array.isArray(seriesRecord.books)) {
      return;
    }
    seriesRecord.books = seriesRecord.books.filter(function (seriesBook) {
      return LATIN_TITLE.test((seriesBook.title || "").replace(/\u200b/g, ""));
    });
  });
  return seriesRecords;
}

// Theme, sort order and filters are saved to the reader's account, so they follow them to any
// device. The browser keeps a copy so the page looks right before the library loads.
function applyPreferences(preferences) {
  state.preferences = preferences;
  if (preferences.theme && THEMES.includes(preferences.theme)) {
    document.documentElement.dataset.theme = preferences.theme;
    updateThemeToggle();
    try {
      localStorage.setItem("theme", preferences.theme);
    } catch (error) {
      // The account copy is enough.
    }
  }
  if (preferences.sortOrder) {
    state.sortOrder = preferences.sortOrder;
  }
  if (preferences.formatFilter) {
    state.formatFilter = preferences.formatFilter;
  }
  if (preferences.shelfSize) {
    state.shelfSize = preferences.shelfSize;
    applyShelfSize();
  }
  if (preferences.layout === "shelf" || preferences.layout === "list") {
    state.layout = preferences.layout;
  }
}

function savePreference(name, value) {
  state.preferences[name] = value;
  if (!state.user) {
    return;
  }
  const update = {};
  update[name] = value;
  api("settings", { method: "POST", body: { preferences: update } }).catch(function () {
    // Saving a preference is best effort; the choice still applies for this visit.
  });
}

// Hardcover has no author for a few series. Fill it in from the reader's own books in that series
// (the author listed most often), so every series shows who wrote it.
function fillMissingAuthors(seriesRecords, books) {
  const authorCounts = {};
  books.forEach(function (book) {
    const seriesKey = book.link && book.link.seriesKey;
    if (!seriesKey || !book.author) {
      return;
    }
    if (!authorCounts[seriesKey]) {
      authorCounts[seriesKey] = {};
    }
    authorCounts[seriesKey][book.author] = (authorCounts[seriesKey][book.author] || 0) + 1;
  });
  Object.values(seriesRecords).forEach(function (seriesRecord) {
    if (seriesRecord.author || !authorCounts[seriesRecord.seriesKey]) {
      return;
    }
    const counts = authorCounts[seriesRecord.seriesKey];
    seriesRecord.author = Object.keys(counts).sort(function (firstAuthor, secondAuthor) {
      return counts[secondAuthor] - counts[firstAuthor];
    })[0];
  });
  return seriesRecords;
}

// Hardcover sometimes has the same series twice: once under its English name, and once under a
// translation's name in another script (The Death Gate Cycle and 死亡之門). If a book got linked
// to the translated copy, the series showed up twice. The copy with a non-Latin name is dropped
// when the same author has a Latin-named series with the same numbered books, and your books in
// it move to that series at the same number.
function mergeForeignDuplicateSeries(seriesRecords, books) {
  const records = Object.values(seriesRecords).filter(function (seriesRecord) {
    return Array.isArray(seriesRecord.books) && !seriesRecord.isUniverse;
  });
  const authorKey = function (seriesRecord) {
    return String(seriesRecord.author || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
  };
  const positionsOf = function (seriesRecord) {
    return new Set(seriesRecord.books.map(function (seriesBook) {
      return String(seriesBook.position);
    }));
  };
  records.forEach(function (foreignRecord) {
    if (LATIN_TITLE.test(foreignRecord.name || "") || !authorKey(foreignRecord)) {
      return;
    }
    const foreignPositions = positionsOf(foreignRecord);
    const match = records.find(function (candidate) {
      if (candidate === foreignRecord || !LATIN_TITLE.test(candidate.name || "") || authorKey(candidate) !== authorKey(foreignRecord)) {
        return false;
      }
      const candidatePositions = positionsOf(candidate);
      let shared = 0;
      foreignPositions.forEach(function (position) {
        if (candidatePositions.has(position)) {
          shared = shared + 1;
        }
      });
      return foreignPositions.size > 0 && shared / foreignPositions.size >= 0.8;
    });
    // With no English series to move to, your books in it are shown as standalones.
    books.forEach(function (book) {
      if (book.link && book.link.seriesKey === foreignRecord.seriesKey) {
        book.link = match
          ? Object.assign({}, book.link, { seriesKey: match.seriesKey, universeKey: match.universeKey || null })
          : { standalone: true, hardcoverBookId: book.link.hardcoverBookId || null, version: book.link.version };
      }
    });
    delete seriesRecords[foreignRecord.seriesKey];
  });
  return seriesRecords;
}

// Books Hardcover and Open Library only have in another language are marked notEnglish. If you
// imported the book, it shows with your import's title; otherwise it's left off the shelf.
function keepEnglishBooks(seriesRecords, books) {
  const ownByPosition = {};
  books.forEach(function (book) {
    if (book.link && book.link.seriesKey) {
      ownByPosition[book.link.seriesKey + "#" + book.link.position] = book;
    }
  });
  Object.values(seriesRecords).forEach(function (seriesRecord) {
    if (!Array.isArray(seriesRecord.books)) {
      return;
    }
    seriesRecord.books = seriesRecord.books.filter(function (seriesBook) {
      if (!seriesBook.notEnglish) {
        return true;
      }
      const ownBook = ownByPosition[seriesRecord.seriesKey + "#" + seriesBook.position];
      if (!ownBook) {
        return false;
      }
      seriesBook.title = ownBook.title;
      return true;
    });
  });
  return seriesRecords;
}

async function loadLibrary() {
  const payload = await api("library");
  state.books = payload.books || [];
  state.libraries = payload.libraries || [];
  state.seriesStates = payload.seriesStates || {};
  state.series = keepEnglishBooks(mergeForeignDuplicateSeries(fillMissingAuthors(hideOtherLanguageBooks(payload.series || {}), state.books), state.books), state.books);
  state.manualMarks = payload.manualMarks || {};
  state.formatMarks = payload.formatMarks || {};
  state.seriesFinished = payload.seriesFinished || {};
  applyPreferences(payload.preferences || {});
  render();
}

/* ---------- Series status ---------- */

function readerBookIndex() {
  const byTitle = {};
  const byPosition = {};
  state.books.forEach(function (book) {
    byTitle[normalizeTitle(book.title)] = book;
    if (book.link && book.link.seriesKey) {
      byPosition[book.link.seriesKey + "#" + book.link.position] = book;
    }
  });
  // Hand marks also match by title, so a book marked in a world's reading order (Valdemar)
  // shows on its trilogy's shelf too.
  const markByTitle = {};
  Object.keys(state.manualMarks).forEach(function (markKey) {
    const manualMark = state.manualMarks[markKey];
    if (manualMark.title) {
      markByTitle[normalizeTitle(manualMark.title)] = manualMark;
    }
  });
  const formatByTitle = {};
  Object.keys(state.formatMarks).forEach(function (markKey) {
    const formatMark = state.formatMarks[markKey];
    if (formatMark.title) {
      formatByTitle[normalizeTitle(formatMark.title)] = formatMark;
    }
  });
  return { byTitle: byTitle, byPosition: byPosition, markByTitle: markByTitle, formatByTitle: formatByTitle };
}

// Mirrors the server's LINK_VERSION: series links older than this get looked up again.
const LINK_VERSION = 2;

function needsLookup(book) {
  return !book.link || Boolean(book.link.seriesKey && (book.link.version || 1) < LINK_VERSION);
}

// How you said you read a book, set by hand on its page. Wins over what the import said.
function formatMarkFor(seriesRecord, seriesBook, index) {
  return state.formatMarks[seriesRecord.seriesKey + "#" + seriesBook.position] || (index.formatByTitle || {})[normalizeTitle(seriesBook.title)] || null;
}

function bookStatus(seriesRecord, seriesBook, index) {
  const result = rawBookStatus(seriesRecord, seriesBook, index);
  const formatMark = result.status === "read" ? formatMarkFor(seriesRecord, seriesBook, index) : null;
  if (formatMark && result.ownBook) {
    result.ownBook = Object.assign({}, result.ownBook, { formats: [formatMark.format] });
    result.formatSetByYou = true;
  }
  return result;
}

function rawBookStatus(seriesRecord, seriesBook, index) {
  // A book marked by hand always wins over imports and backups.
  const manualMark = state.manualMarks[seriesRecord.seriesKey + "#" + seriesBook.position] || (index.markByTitle || {})[normalizeTitle(seriesBook.title)];
  if (manualMark && manualMark.read) {
    return { status: "read", ownBook: { title: seriesBook.title, formats: [], lastDate: manualMark.markedAt.slice(0, 10) }, manual: true };
  }
  if (manualMark && !manualMark.read) {
    return { status: seriesBook.releaseDate && seriesBook.releaseDate > todayIso() ? "upcoming" : "unread", ownBook: null, manual: true };
  }
  const ownBook = index.byPosition[seriesRecord.seriesKey + "#" + seriesBook.position] || index.byTitle[normalizeTitle(seriesBook.title)];
  if (ownBook) {
    return { status: "read", ownBook: ownBook };
  }
  if (seriesBook.releaseDate && seriesBook.releaseDate > todayIso()) {
    return { status: "upcoming", ownBook: null };
  }
  // No release date, numbered after the newest book that's out: announced, not available yet.
  if (!seriesBook.releaseDate && Number(seriesBook.position) > lastReleasedPosition(seriesRecord)) {
    return { status: "upcoming", ownBook: null };
  }
  return { status: "unread", ownBook: null };
}

// The highest-numbered book in a series with a release date on or before today.
function lastReleasedPosition(seriesRecord) {
  const today = todayIso();
  if (seriesRecord.releasedPositionCache && seriesRecord.releasedPositionCache.date === today) {
    return seriesRecord.releasedPositionCache.position;
  }
  let highest = 0;
  seriesRecord.books.forEach(function (seriesBook) {
    if (seriesBook.releaseDate && seriesBook.releaseDate <= today) {
      highest = Math.max(highest, Number(seriesBook.position) || 0);
    }
  });
  seriesRecord.releasedPositionCache = { date: today, position: highest };
  return highest;
}

function seriesSummary(seriesRecord, index) {
  let readCount = 0;
  let unreadCount = 0;
  let upcomingCount = 0;
  seriesRecord.books.forEach(function (seriesBook) {
    const result = bookStatus(seriesRecord, seriesBook, index);
    if (result.status === "read") {
      readCount = readCount + 1;
    } else if (result.status === "upcoming") {
      upcomingCount = upcomingCount + 1;
    } else {
      unreadCount = unreadCount + 1;
    }
  });
  return { readCount: readCount, unreadCount: unreadCount, upcomingCount: upcomingCount };
}

/* ---------- Shelf size ---------- */

// Makes books, spine text, cubbies and name plates bigger or smaller. Saved to the account.
// A function rather than a constant so it can be used by startup code earlier in the file.
function shelfSizes() {
  return [
    { value: "small", label: "Small", scale: 0.85 },
    { value: "medium", label: "Medium", scale: 1 },
    { value: "large", label: "Large", scale: 1.25 },
    { value: "extra-large", label: "Extra large", scale: 1.5 }
  ];
}

// The reader's book size, adjusted for the screen: a bit smaller on phones so more fits, a bit
// bigger on wide monitors so the shelves fill the space.
function screenScale() {
  const width = window.innerWidth || 1024;
  if (width < 480) {
    return 0.9;
  }
  if (width >= 1600) {
    return 1.2;
  }
  if (width >= 1200) {
    return 1.1;
  }
  return 1;
}

function shelfScale() {
  const size = shelfSizes().find(function (option) {
    return option.value === state.shelfSize;
  });
  return (size ? size.scale : 1) * screenScale();
}

// Resize the shelves when the window moves between phone, laptop and wide-monitor sizes.
let lastScreenScale = null;
window.addEventListener("resize", function () {
  const currentScale = screenScale();
  if (currentScale !== lastScreenScale) {
    lastScreenScale = currentScale;
    applyShelfSize();
    if (state.user && state.books.length) {
      render();
    }
  }
});

function applyShelfSize() {
  document.documentElement.style.setProperty("--shelf-scale", String(shelfScale()));
}

function shelfSizeHtml() {
  let options = "";
  shelfSizes().forEach(function (option) {
    options = options + '<option value="' + option.value + '"' + (state.shelfSize === option.value ? " selected" : "") + ">" + option.label + "</option>";
  });
  return '<label for="shelfSize">Book size</label><select id="shelfSize">' + options + "</select>";
}

/* ---------- Updating all series from Hardcover ---------- */

// One update run at a time, shared with the settings page so it can show progress.
const refreshRun = { running: false, stopRequested: false, message: "" };

function setRefreshMessage(message) {
  refreshRun.message = message;
  const statusLine = document.getElementById("refreshStatus");
  if (statusLine) {
    statusLine.textContent = message;
  }
  const button = document.getElementById("refreshSeries");
  if (button) {
    button.textContent = refreshRun.running ? "Stop updating" : "Update all my series now";
  }
}

function waitMilliseconds(milliseconds) {
  return new Promise(function (resolve) {
    setTimeout(resolve, milliseconds);
  });
}

// Asks the server to refresh the reader's series a batch at a time, oldest first, waiting a
// minute whenever Hardcover's rate limit is reached. Reloads the shelves at the end.
async function refreshAllSeries() {
  const seriesRecords = Object.values(state.series).filter(function (seriesRecord) {
    return /^hardcover-\d+$/.test(seriesRecord.seriesKey);
  });
  seriesRecords.sort(function (firstRecord, secondRecord) {
    const firstNeedsLanguage = firstRecord.language ? 1 : 0;
    const secondNeedsLanguage = secondRecord.language ? 1 : 0;
    if (firstNeedsLanguage !== secondNeedsLanguage) {
      return firstNeedsLanguage - secondNeedsLanguage;
    }
    return String(firstRecord.lastCheckedAt || "").localeCompare(String(secondRecord.lastCheckedAt || ""));
  });
  let remainingKeys = seriesRecords.map(function (seriesRecord) {
    return seriesRecord.seriesKey;
  });
  const totalCount = remainingKeys.length;
  let updatedCount = 0;
  refreshRun.running = true;
  refreshRun.stopRequested = false;
  setRefreshMessage("Starting the update of " + totalCount + " series...");
  try {
    while (remainingKeys.length && !refreshRun.stopRequested) {
      const result = await api("refresh-series", { method: "POST", body: { seriesKeys: remainingKeys.slice(0, 100) } });
      const doneKeys = result.doneKeys || [];
      updatedCount = updatedCount + (result.refreshedKeys || []).length;
      remainingKeys = remainingKeys.filter(function (seriesKey) {
        return !doneKeys.includes(seriesKey);
      });
      const checkedCount = totalCount - remainingKeys.length;
      setRefreshMessage("Checked " + checkedCount + " of " + totalCount + " series" + (updatedCount ? ", " + updatedCount + " updated" : "") + ".");
      if (!remainingKeys.length || refreshRun.stopRequested) {
        break;
      }
      if (result.rateLimited || !doneKeys.length) {
        setRefreshMessage("Checked " + checkedCount + " of " + totalCount + " series. Hardcover needs a short break, continuing in a minute...");
        await waitMilliseconds(61000);
      }
    }
    refreshRun.running = false;
    const finished = !remainingKeys.length;
    setRefreshMessage(finished
      ? "All " + totalCount + " series are up to date" + (updatedCount ? " (" + updatedCount + " updated)." : ".")
      : "Stopped. " + (totalCount - remainingKeys.length) + " of " + totalCount + " series checked. Update again to finish the rest.");
    if (updatedCount) {
      await loadLibrary();
      render();
    }
    showToast(finished ? "Your series are up to date" : "Update stopped");
  } catch (error) {
    refreshRun.running = false;
    setRefreshMessage("The update stopped: " + error.message + " Try again in a few minutes.");
  }
}

/* ---------- Sorting and worlds ---------- */

const SORT_OPTIONS = [
  { value: "to-read", label: "Most to read" },
  { value: "series", label: "Series name" },
  { value: "author", label: "Author last name" },
  { value: "author-first", label: "Author first name" },
  { value: "recent", label: "Recently read" },
  { value: "coming", label: "Next release" },
  { value: "nearly-done", label: "Closest to finished" }
];

// Titles sort the way libraries file them: a leading "The", "A" or "An" (an article) is skipped,
// so "The Way of Kings" files under W.
function titleSortName(title) {
  return String(title || "").trim().replace(/^(?:the|an|a)\s+(?=\S)/i, "").toLowerCase();
}

// The first author's name, last name first ("sanderson brandon") or as written ("brandon sanderson").
// Suffixes like "Jr." and notes like "(eds.)" are left out so they don't count as the last name.
function authorSortName(author, byFirstName) {
  const firstAuthor = String(author || "").split(/,|&| and /)[0].replace(/\(.*?\)/g, "").trim();
  const nameParts = firstAuthor.split(/\s+/).filter(function (part) {
    return part && !/^(?:jr\.?|sr\.?|ii|iii|iv)$/i.test(part);
  });
  if (!nameParts.length) {
    return "\uffff";
  }
  if (byFirstName) {
    return nameParts.join(" ").toLowerCase();
  }
  const lastName = nameParts[nameParts.length - 1];
  return (lastName + " " + nameParts.slice(0, -1).join(" ")).toLowerCase();
}

function lastReadDate(seriesRecord, index) {
  let latest = "";
  seriesRecord.books.forEach(function (seriesBook) {
    const result = bookStatus(seriesRecord, seriesBook, index);
    if (result.status === "read" && result.ownBook && result.ownBook.lastDate && result.ownBook.lastDate > latest) {
      latest = result.ownBook.lastDate;
    }
  });
  return latest;
}

function nextReleaseDate(seriesRecord) {
  const today = todayIso();
  const upcoming = seriesRecord.books.map(function (seriesBook) {
    return seriesBook.releaseDate;
  }).filter(function (releaseDate) {
    return releaseDate && releaseDate > today;
  }).sort();
  return upcoming[0] || "9999";
}

function sortSeries(items, index) {
  const sortKey = function (item) {
    const record = item.record;
    const summary = item.summary;
    const seriesName = titleSortName(record.universeName || record.name);
    const ownName = titleSortName(record.name);
    if (state.sortOrder === "series") {
      return [seriesName, ownName];
    }
    if (state.sortOrder === "author" || state.sortOrder === "author-first") {
      return [authorSortName(record.author, state.sortOrder === "author-first"), seriesName, ownName];
    }
    if (state.sortOrder === "recent") {
      return [-Number(lastReadDate(record, index).replace(/-/g, "") || 0), record.name];
    }
    if (state.sortOrder === "coming") {
      return [nextReleaseDate(record), record.name];
    }
    if (state.sortOrder === "nearly-done") {
      const remaining = summary.unreadCount;
      return [remaining === 0 ? 9999 : remaining, -summary.readCount, record.name];
    }
    return [record.status === "ongoing" ? 0 : 1, -(summary.unreadCount + summary.upcomingCount), record.name];
  };
  return items.slice().sort(function (firstItem, secondItem) {
    const firstKey = sortKey(firstItem);
    const secondKey = sortKey(secondItem);
    for (let position = 0; position < firstKey.length; position = position + 1) {
      if (firstKey[position] === secondKey[position]) {
        continue;
      }
      if (typeof firstKey[position] === "number") {
        return firstKey[position] - secondKey[position];
      }
      return String(firstKey[position]).localeCompare(String(secondKey[position]));
    }
    return 0;
  });
}

// Keeps the sorted order, but pulls series from the same world (Valdemar's trilogies) together,
// at the spot where the world's first series appears.
// A world's name without Hardcover's ordering note: "Sartorias-deles (Timeline Order)" shows
// as "Sartorias-deles".
function worldDisplayName(name) {
  return String(name || "").replace(/\s*\((?:publication|timeline|chronological|reading|story|internal)?\s*order\)\s*$/i, "").trim() || String(name || "");
}

// How many series a world group holds, not counting its "Other books in this world".
function worldSeriesCount(group) {
  return group.items.filter(function (item) {
    return !item.record.worldItself;
  }).length;
}

// Series in a world (like Valdemar) share one group. Some books belong to the world but to none
// of its smaller series; they're linked to the world's own record, which then shows up as a
// series too. That record joins its world's group holding only those leftover books, instead of
// getting a second cubby that repeats every book in the world.
function groupIntoWorlds(sortedItems, index) {
  const groups = [];
  const groupsByWorld = {};
  const worldKeys = new Set();
  sortedItems.forEach(function (item) {
    if (item.record.universeKey) {
      worldKeys.add(item.record.universeKey);
    }
  });
  const groupFor = function (worldKey, worldName) {
    if (!groupsByWorld[worldKey]) {
      groupsByWorld[worldKey] = { worldKey: worldKey, worldName: worldDisplayName(worldName), items: [] };
      groups.push(groupsByWorld[worldKey]);
    }
    return groupsByWorld[worldKey];
  };
  const worldItselfItems = [];
  sortedItems.forEach(function (item) {
    if (worldKeys.has(item.record.seriesKey)) {
      worldItselfItems.push(item);
      groupFor(item.record.seriesKey, item.record.name);
      return;
    }
    const worldKey = item.record.universeKey;
    if (!worldKey) {
      groups.push({ items: [item] });
      return;
    }
    groupFor(worldKey, item.record.universeName).items.push(item);
  });
  // The world's own record keeps only books no smaller series on the shelf already holds.
  worldItselfItems.forEach(function (item) {
    const group = groupsByWorld[item.record.seriesKey];
    const titlesInSeries = new Set();
    group.items.forEach(function (seriesItem) {
      seriesItem.record.books.forEach(function (seriesBook) {
        titlesInSeries.add(normalizeTitle(seriesBook.title));
      });
    });
    const otherBooks = item.record.books.filter(function (seriesBook) {
      return !titlesInSeries.has(normalizeTitle(seriesBook.title));
    });
    if (!otherBooks.length) {
      return;
    }
    const otherRecord = Object.assign({}, item.record, { books: otherBooks, name: "Other books in this world", worldItself: true });
    group.items.push(Object.assign({}, item, {
      record: otherRecord,
      summary: index ? seriesSummary(otherRecord, index) : item.summary
    }));
  });
  groups.forEach(function (group) {
    if (group.worldKey && group.items.length === 1) {
      group.single = true;
    }
  });
  return groups.filter(function (group) {
    return group.items.length;
  });
}

/* ---------- Signed out: request an alpha invite ---------- */

// Sequel Keeper is invite-only during the alpha. People ask to join with this form (a Netlify
// form, so you get an email); you approve them on the admin page, which emails them an invite.
// What this browser remembers about the visitor, so a returning reader sees Sign in first instead
// of the alpha form: "account" once they've signed in here, "requested" once they've asked to join.
// Kept in localStorage (never sent anywhere); clearing site data resets it.
function rememberedVisitor() {
  try {
    return localStorage.getItem("sequelKeeperVisitor") || "";
  } catch (error) {
    return "";
  }
}

function rememberVisitor(kind) {
  try {
    // An account outranks a request.
    if (kind === "account" || rememberedVisitor() !== "account") {
      localStorage.setItem("sequelKeeperVisitor", kind);
    }
  } catch (error) {
    // Without storage, the alpha form shows first; Sign in is still right there.
  }
}

// Signed out: returning readers get Sign in first; everyone else gets the alpha form.
function signedOutView() {
  const notice = state.identityMissing ? '<p class="form-error sign-in-missing" role="alert">' + escapeHtml(IDENTITY_MISSING_MESSAGE) + "</p>" : "";
  return notice + signedOutPage();
}

function signedOutPage() {
  const visitor = state.showAlphaForm ? "" : rememberedVisitor();
  if (visitor === "account") {
    return (
      '<div class="empty signed-out">' +
      "<h2>Welcome back</h2>" +
      "<p>Sign in to see your shelves.</p>" +
      '<div class="button-row"><button class="primary" id="signInCta">Sign in</button></div>' +
      '<p class="note">Not you, or new here? <button class="link-button" id="showAlphaForm">Ask to join the alpha</button></p>' +
      "</div>"
    );
  }
  if (visitor === "requested") {
    return (
      '<div class="empty signed-out">' +
      "<h2>Your request is in</h2>" +
      "<p>You'll get an email with a link to create your account once you're approved. The link opens Sequel Keeper, where you choose your password.</p>" +
      '<p class="already-invited">Already invited? <button class="secondary" id="signInCta">Sign in</button></p>' +
      '<p class="note"><button class="link-button" id="showAlphaForm">Send another request</button></p>' +
      "</div>"
    );
  }
  return signedOutHtml();
}

function signedOutHtml() {
  const appBox = function (value, label) {
    return '<label class="choice"><input type="checkbox" name="uses_' + value + '" value="yes"> ' + label + "</label>";
  };
  return (
    '<div class="empty signed-out">' +
    "<h2>Never miss the next book</h2>" +
    "<p>Bring in your reading history, and Sequel Keeper organizes every book by world and series. It shows what you haven't read yet, and keeps you posted when the next one is coming. Never miss the next book again!</p>" +
    '<p class="already-invited">Already invited? <button class="secondary" id="signInCta">Sign in</button></p>' +
    '<section class="alpha-request" aria-labelledby="alphaHeading">' +
    '<h3 id="alphaHeading">Join the alpha</h3>' +
    '<p id="alphaIntro">Sequel Keeper is invite-only while it\'s in alpha. Ask to join, and you\'ll get an email with a link to create your account once you\'re approved.</p>' +
    '<form id="alphaForm" name="alpha-request" method="POST" novalidate>' +
    '<input type="hidden" name="form-name" value="alpha-request">' +
    // Netlify uses this field as the notification email's subject, so the emails are easy to filter.
    '<input type="hidden" name="subject" value="Sequel Keeper: new alpha request">' +
    '<p class="visually-hidden"><label>Leave this empty <input name="bot-field" tabindex="-1" autocomplete="off"></label></p>' +
    '<label class="field-label" for="alphaName">Your name</label><input class="text-input" id="alphaName" name="name" autocomplete="name" maxlength="120">' +
    '<label class="field-label" for="alphaEmail">Email (required)</label><input class="text-input" id="alphaEmail" name="email" type="email" autocomplete="email" required maxlength="254" aria-describedby="alphaError">' +
    '<fieldset class="choice-group"><legend>Where do you track your reading?</legend>' +
    appBox("libby", "Libby") + appBox("goodreads", "Goodreads") + appBox("storygraph", "StoryGraph") + "</fieldset>" +
    '<label class="field-label" for="alphaNote">Anything you\'d like me to know? (optional)</label><textarea class="text-input" id="alphaNote" name="note" rows="3" maxlength="1000"></textarea>' +
    '<p class="form-error" id="alphaError" role="alert"></p>' +
    '<div class="button-row"><button class="primary" type="submit" id="alphaSubmit">Ask to join</button></div>' +
    "</form>" +
    '<p class="form-done hidden" id="alphaDone" role="status" tabindex="-1">Thanks! Your request is in. You\'ll get an email with a link to create your account once you\'re approved.</p>' +
    "</section>" +
    "</div>"
  );
}

function wireSignedOut() {
  document.getElementById("signInCta").onclick = signIn;
  const showFormButton = document.getElementById("showAlphaForm");
  if (showFormButton) {
    showFormButton.onclick = function () {
      state.showAlphaForm = true;
      render();
      const nameField = document.getElementById("alphaName");
      if (nameField) {
        nameField.focus();
      }
    };
  }
  const form = document.getElementById("alphaForm");
  if (!form) {
    return;
  }
  form.onsubmit = async function (event) {
    event.preventDefault();
    const errorLine = document.getElementById("alphaError");
    const emailInput = document.getElementById("alphaEmail");
    if (!emailInput.value.trim() || !emailInput.checkValidity()) {
      errorLine.textContent = "Please enter your email address so I can send your invite.";
      emailInput.setAttribute("aria-invalid", "true");
      emailInput.focus();
      return;
    }
    emailInput.removeAttribute("aria-invalid");
    errorLine.textContent = "";
    const submitButton = document.getElementById("alphaSubmit");
    submitButton.disabled = true;
    submitButton.textContent = "Sending...";
    try {
      // Netlify Forms takes the submission at any page of the site, as form-encoded fields.
      const response = await fetch("/", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(new FormData(form)).toString()
      });
      if (!response.ok) {
        throw new Error("Request failed (" + response.status + ")");
      }
      // Once sent, only the thank-you shows, so the same message isn't there twice.
      form.classList.add("hidden");
      document.getElementById("alphaIntro").classList.add("hidden");
      rememberVisitor("requested");
      const done = document.getElementById("alphaDone");
      done.classList.remove("hidden");
      done.focus();
    } catch (error) {
      errorLine.textContent = "That didn't go through. Please try again in a moment.";
      submitButton.disabled = false;
      submitButton.textContent = "Ask to join";
    }
  };
}

function signIn() {
  if (localTestSignedOut()) {
    // Local testing only: go back to the test reader.
    try {
      sessionStorage.removeItem("localSignedOut");
    } catch (error) {
      // Nothing saved, nothing to clear.
    }
    window.location.reload();
    return;
  }
  identity.open("login");
}

// Local testing only (`netlify dev`): you're signed in as a test reader automatically. "Sign out"
// switches to the signed-out page for this browser tab so you can test it; "Sign in" switches back.
function localTestSignedOut() {
  try {
    return sessionStorage.getItem("localSignedOut") === "yes";
  } catch (error) {
    return false;
  }
}

/* ---------- Rendering ---------- */

/* ---------- Setting up an account from the invite email ---------- */

// The invite email links to /#setup=<token>. The token is taken out of the address right away,
// so it isn't left in the browser's history or shared by accident.
function takeSetupToken() {
  const match = /^#setup=([A-Za-z0-9_-]{20,64})$/.exec(window.location.hash || "");
  if (!match) {
    return "";
  }
  try {
    history.replaceState(null, "", window.location.pathname + window.location.search);
  } catch (error) {
    // Leaving the address as it is only affects the history.
  }
  return match[1];
}

function setupViewHtml() {
  const setup = state.setup;
  if (setup.stage === "done") {
    return (
      '<div class="empty signed-out" id="setupView">' +
      "<h2>You're all set</h2>" +
      '<p role="status">Your account is ready. Sign in with ' + escapeHtml(setup.email) + " and the password you just chose.</p>" +
      '<div class="button-row"><button class="primary" id="setupSignIn">Sign in</button></div>' +
      "</div>"
    );
  }
  if (setup.stage === "expired") {
    return (
      '<div class="empty signed-out" id="setupView">' +
      "<h2>This link has expired</h2>" +
      "<p>" + escapeHtml(setup.error) + "</p>" +
      '<p class="already-invited">Already chose your password? <button class="secondary" id="setupSignIn">Sign in</button></p>' +
      "</div>"
    );
  }
  if (setup.stage === "checking") {
    return '<div class="empty signed-out" id="setupView"><h2>Choose your password</h2><p role="status">Checking your link...</p></div>';
  }
  return (
    '<div class="empty signed-out" id="setupView">' +
    "<h2>Choose your password</h2>" +
    "<p>Choose a password for " + escapeHtml(setup.email) + ". You'll use it with your email to sign in.</p>" +
    '<form id="setupForm" class="alpha-request" novalidate>' +
    '<input type="email" name="username" autocomplete="username" value="' + escapeHtml(setup.email) + '" class="visually-hidden" tabindex="-1" aria-hidden="true">' +
    '<label class="field-label" for="setupPassword">Password (at least 8 characters)</label>' +
    '<input class="text-input" id="setupPassword" type="password" autocomplete="new-password" minlength="8" required aria-describedby="setupError">' +
    '<label class="field-label" for="setupPasswordAgain">Type it again</label>' +
    '<input class="text-input" id="setupPasswordAgain" type="password" autocomplete="new-password" minlength="8" required aria-describedby="setupError">' +
    '<p class="form-error" id="setupError" role="alert">' + escapeHtml(setup.error || "") + "</p>" +
    '<div class="button-row"><button class="primary" type="submit" id="setupSubmit">Set my password</button></div>' +
    "</form>" +
    "</div>"
  );
}

async function setupRequest(body) {
  const response = await fetch("/api/account-setup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  const payload = await response.json().catch(function () {
    return {};
  });
  return { ok: response.ok, status: response.status, payload: payload };
}

async function checkSetupLink() {
  const result = await setupRequest({ action: "check", token: state.setup.token }).catch(function () {
    return { ok: false, status: 0, payload: { error: "Couldn't reach Sequel Keeper. Check your connection and reload the page." } };
  });
  if (result.ok) {
    state.setup.stage = "choose";
    state.setup.email = result.payload.email;
  } else {
    state.setup.stage = "expired";
    state.setup.error = result.payload.error || "This set-up link didn't work.";
  }
  render();
  const passwordField = document.getElementById("setupPassword");
  if (passwordField) {
    passwordField.focus();
  }
}

function wireSetupView() {
  const signInButton = document.getElementById("setupSignIn");
  if (signInButton) {
    signInButton.onclick = function () {
      state.setup = null;
      render();
      signIn();
    };
  }
  const form = document.getElementById("setupForm");
  if (!form) {
    return;
  }
  form.onsubmit = async function (event) {
    event.preventDefault();
    const password = document.getElementById("setupPassword").value;
    const passwordAgain = document.getElementById("setupPasswordAgain").value;
    const errorLine = document.getElementById("setupError");
    if (password.length < 8) {
      errorLine.textContent = "Choose a password of at least 8 characters.";
      document.getElementById("setupPassword").focus();
      return;
    }
    if (password !== passwordAgain) {
      errorLine.textContent = "The two passwords don't match.";
      document.getElementById("setupPasswordAgain").focus();
      return;
    }
    const submitButton = document.getElementById("setupSubmit");
    submitButton.disabled = true;
    submitButton.textContent = "Setting it up...";
    const result = await setupRequest({ action: "finish", token: state.setup.token, password: password }).catch(function () {
      return { ok: false, status: 0, payload: { error: "Couldn't reach Sequel Keeper. Check your connection and try again." } };
    });
    if (result.ok) {
      state.setup.stage = "done";
      rememberVisitor("account");
    } else if (result.status === 410) {
      state.setup.stage = "expired";
      state.setup.error = result.payload.error;
    } else {
      state.setup.error = result.payload.error || "That didn't work. Please try again.";
    }
    render();
    const focusTarget = document.getElementById("setupSignIn") || document.getElementById("setupPassword");
    if (focusTarget) {
      focusTarget.focus();
    }
  };
}

function render() {
  if (state.setup) {
    document.getElementById("toolbar").classList.add("hidden");
    libraryElement.innerHTML = setupViewHtml();
    wireSetupView();
    return;
  }
  // Keep Filter and sort open or closed as the reader left it. Its toggle event can arrive after a
  // redraw has already replaced the panel, so read the panel itself before replacing it.
  const currentFilterPanel = document.getElementById("filterPanel");
  if (currentFilterPanel) {
    state.filtersOpen = currentFilterPanel.open;
  }
  const toolbar = document.getElementById("toolbar");
  if (!state.user) {
    toolbar.classList.add("hidden");
    libraryElement.innerHTML = signedOutView();
    wireSignedOut();
    return;
  }
  if (!state.books.length) {
    toolbar.classList.add("hidden");
    libraryElement.innerHTML =
      '<div class="empty"><h2>An empty reading room</h2>' +
      "<p>Bring in your reading history from Libby, Goodreads or StoryGraph. Used Sequel Keeper before? Restore your backup file instead.</p>" +
      '<div class="button-row"><button class="primary" id="emptyImport">Add books</button>' +
      '<label class="secondary" style="cursor:pointer">Restore from a backup<input type="file" id="emptyRestore" accept=".json,application/json" class="visually-hidden"></label></div>' +
      '<div class="progress" id="progressBar"><div></div></div><div class="status-line" id="statusLine" role="status"></div>' +
      '<p class="note"><button class="link-button" id="emptySettings">Settings</button></p></div>';
    document.getElementById("emptyImport").onclick = openImportSheet;
    document.getElementById("emptySettings").onclick = openSettingsSheet;
    document.getElementById("emptyRestore").onchange = async function (event) {
      const file = event.target.files[0];
      if (file) {
        await restoreBackup(file);
      }
    };
    return;
  }
  toolbar.classList.remove("hidden");

  const index = readerBookIndex();
  const decorated = Object.values(state.series).filter(function (seriesRecord) {
    return !seriesRecord.isUniverse;
  }).map(function (seriesRecord) {
    return {
      record: seriesRecord,
      summary: seriesSummary(seriesRecord, index),
      seriesState: state.seriesStates[seriesRecord.seriesKey] || "watching"
    };
  });
  // Series where you've only read a side story (a novella at #0.5, an anthology) and none of the
  // main books aren't really started; they get their own short list instead of a cubby.
  const sideStoryOnly = decorated.filter(function (item) {
    return item.summary.readCount === 0 && item.seriesState !== "archived";
  });
  const active = decorated.filter(function (item) {
    return item.seriesState !== "archived" && item.summary.readCount > 0;
  });
  const archived = decorated.filter(function (item) {
    return item.seriesState === "archived";
  });
  document.getElementById("countAll").textContent = active.length;
  document.getElementById("countArchive").textContent = archived.length;
  const nextBooks = nextUpBooks(active, index);
  document.getElementById("countNext").textContent = nextBooks.length;
  document.querySelectorAll(".tab").forEach(function (tab) {
    tab.classList.toggle("active", tab.dataset.view === state.view);
  });

  let visible = state.view === "archive" ? archived : active;
  visible = visible.filter(function (item) {
    return seriesMatchesFormat(item.record, index);
  });
  if (state.view === "all" && state.statusFilter !== "all") {
    visible = visible.filter(function (item) {
      return seriesStatusGroup(item) === state.statusFilter;
    });
  }
  const genreCounts = {};
  active.forEach(function (item) {
    (item.record.genres || []).forEach(function (genre) {
      genreCounts[genre] = (genreCounts[genre] || 0) + 1;
    });
  });
  const genreMatches = function (seriesRecord) {
    return !state.genreFilter || (seriesRecord.genres || []).includes(state.genreFilter);
  };
  visible = visible.filter(function (item) {
    return genreMatches(item.record) && seriesMatchesSearch(item.record);
  });
  visible = sortSeries(visible, index);
  const searchedNextBooks = nextBooks.filter(function (nextItem) {
    return genreMatches(nextItem.seriesRecord) && seriesMatchesSearch(nextItem.seriesRecord);
  });

  const unmatchedCount = state.books.filter(needsLookup).length;
  // Search comes first, so it's the first thing you reach on a phone.
  let html = searchBarHtml(state.view === "next" ? searchedNextBooks.length : visible.length);
  if (state.view === "all" && active.length) {
    html = html + statusKeyHtml(active);
  }
  if (unmatchedCount && !state.lookupRunning) {
    html =
      html +
      '<div class="empty" style="margin:16px auto"><p>' + unmatchedCount + (unmatchedCount === 1 ? " book still needs its" : " books still need their") + " series looked up.</p>" +
      '<div class="button-row"><button class="secondary" id="resumeLookup">Find series</button></div></div>';
  }
  const genreNames = Object.keys(genreCounts).sort(function (firstGenre, secondGenre) {
    return genreCounts[secondGenre] - genreCounts[firstGenre];
  }).slice(0, 12);
  html = html + viewBarHtml(genreNames);
  if (state.view === "next") {
    html = html + nextUpHtml(searchedNextBooks);
  } else if (!visible.length) {
    const messages = {
      all: state.searchQuery.trim() ? "No series match \u201c" + escapeHtml(state.searchQuery.trim()) + "\u201d. Try an author, a book title, or fewer words." : state.statusFilter === "all" ? "No series yet. Once series are found they'll be shelved here." : "No series match this filter right now.",
      archive: state.searchQuery.trim() ? "No archived series match \u201c" + escapeHtml(state.searchQuery.trim()) + "\u201d." : "Your archive is empty. Archived series stay archived, even when you import again."
    };
    html = html + '<div class="empty"><p>' + messages[state.view] + "</p></div>";
  } else {
    const statusRank = { ready: 0, coming: 1, waiting: 2, finished: 3 };
    const buckets = { ready: [], coming: [], waiting: [], finished: [] };
    groupIntoWorlds(visible, index).forEach(function (group) {
      let bestStatus = "finished";
      group.items.forEach(function (item) {
        const itemStatus = seriesStatusGroup(item);
        if (statusRank[itemStatus] < statusRank[bestStatus]) {
          bestStatus = itemStatus;
        }
      });
      buckets[bestStatus].push(group);
    });
    const filledGroups = STATUS_GROUPS.filter(function (statusGroup) {
      return buckets[statusGroup.value].length > 0;
    });
    filledGroups.forEach(function (statusGroup, groupPosition) {
      const groups = buckets[statusGroup.value];
      let contents = "";
      groups.forEach(function (group) {
        if (state.layout === "list") {
          contents = contents + listGroupHtml(group, index);
          return;
        }
        const isWorld = group.worldKey && group.items.length > 1;
        contents = contents + (isWorld ? worldCubbyHtml(group, index) : cubbyHtml(group.items[0].record, group.items[0].summary, index));
      });
      const nextSection = filledGroups[groupPosition + 1];
      const skipTarget = nextSection ? "#bookcase-" + nextSection.value : "#after-bookcases";
      const skipLabel = nextSection ? "Skip to " + nextSection.label : "Skip past the bookcases";
      html =
        html +
        '<section class="bookcase-section status-' + statusGroup.value + '" id="bookcase-' + statusGroup.value + '" aria-labelledby="heading-' + statusGroup.value + '" tabindex="-1">' +
        '<h2 class="section-title" id="heading-' + statusGroup.value + '"><span class="key-swatch key-' + statusGroup.value + '" aria-hidden="true"></span>' + statusGroup.label +
        '<span class="section-count">' + groups.length + (groups.length === 1 ? " series" : " series") + "</span>" + '<span class="section-description">' + statusGroup.description + "</span></h2>" +
        '<a class="skip-link" href="' + skipTarget + '">' + skipLabel + "</a>" +
        (state.layout === "list" ? '<ul class="series-list-view">' + contents + "</ul>" : '<div class="cubby-wall">' + contents + "</div>") +
        "</section>";
    });
    html = html + '<div id="after-bookcases" tabindex="-1"></div>';
  }
  if (state.view === "all" && state.statusFilter === "all") {
    html = html + sideStoryHtml(sideStoryOnly);
    html = html + standaloneShelfHtml();
  }
  libraryElement.innerHTML = lookupBannerHtml() + html;
  updateLookupBanner();

  libraryElement.querySelectorAll("[data-layout]").forEach(function (button) {
    button.onclick = function () {
      state.layout = button.dataset.layout;
      savePreference("layout", state.layout);
      try {
        localStorage.setItem("layout", state.layout);
      } catch (error) {
        // The account copy is enough.
      }
      render();
      const sameButton = libraryElement.querySelector('[data-layout="' + state.layout + '"]');
      if (sameButton) {
        sameButton.focus();
      }
    };
  });
  const filterPanel = document.getElementById("filterPanel");
  if (filterPanel) {
    filterPanel.addEventListener("toggle", function () {
      state.filtersOpen = filterPanel.open;
    });
  }
  const clearFilters = document.getElementById("clearFilters");
  if (clearFilters) {
    clearFilters.onclick = function () {
      state.genreFilter = "";
      state.formatFilter = "any";
      state.sortOrder = "to-read";
      savePreference("formatFilter", "any");
      savePreference("sortOrder", "to-read");
      render();
    };
  }
  setUpShelfKeyboard();
  wireSearch();
  const sizeSelect = document.getElementById("shelfSize");
  if (sizeSelect) {
    sizeSelect.onchange = function () {
      state.shelfSize = sizeSelect.value;
      applyShelfSize();
      savePreference("shelfSize", state.shelfSize);
      try {
        localStorage.setItem("shelfSize", state.shelfSize);
      } catch (error) {
        // The account copy is enough.
      }
      render();
    };
  }
  const sortSelect = document.getElementById("sortOrder");
  if (sortSelect) {
    sortSelect.onchange = function () {
      state.sortOrder = sortSelect.value;
      savePreference("sortOrder", state.sortOrder);
      try {
        localStorage.setItem("sortOrder", state.sortOrder);
      } catch (error) {
        // Sorting still works for this visit without storage.
      }
      render();
    };
  }
  libraryElement.querySelectorAll("[data-status-filter]").forEach(function (button) {
    button.onclick = function () {
      state.statusFilter = state.statusFilter === button.dataset.statusFilter ? "all" : button.dataset.statusFilter;
      render();
    };
  });
  libraryElement.querySelectorAll("[data-genre-filter]").forEach(function (button) {
    button.onclick = function () {
      state.genreFilter = button.dataset.genreFilter;
      render();
    };
  });
  libraryElement.querySelectorAll("[data-format-filter]").forEach(function (button) {
    button.onclick = function () {
      state.formatFilter = button.dataset.formatFilter;
      savePreference("formatFilter", state.formatFilter);
      render();
    };
  });
  libraryElement.querySelectorAll("[data-next-read]").forEach(function (button) {
    button.onclick = function () {
      markBooks([{ seriesKey: button.dataset.nextRead, position: Number(button.dataset.nextPosition), title: button.dataset.nextTitle, read: true }]);
    };
  });
  const copyButton = document.getElementById("copyNextList");
  if (copyButton) {
    copyButton.onclick = async function () {
      const lines = nextBooks.filter(formatMatches).map(function (nextItem) {
        return nextItem.book.title + " by " + (nextItem.seriesRecord.author || "") + " (" + nextItem.seriesRecord.name + " #" + nextItem.book.position + ")";
      });
      await navigator.clipboard.writeText(lines.join("\n"));
      showToast("Copied " + lines.length + " books");
    };
  }

  const resumeButton = document.getElementById("resumeLookup");
  if (resumeButton) {
    resumeButton.onclick = function () {
      openImportSheet();
      runSeriesLookup();
    };
  }
  libraryElement.querySelectorAll("[data-archive]").forEach(function (button) {
    button.onclick = function () {
      const seriesKey = button.dataset.archive;
      const currentState = state.seriesStates[seriesKey] || "watching";
      setSeriesState(seriesKey, currentState === "archived" ? "watching" : "archived");
    };
  });
  libraryElement.querySelectorAll("[data-open-series]").forEach(function (element) {
    element.onclick = function (event) {
      event.stopPropagation();
      if (element.classList.contains("spine") && element.dataset.position !== undefined) {
        openBookSheet(element.dataset.openSeries, element.dataset.position);
        return;
      }
      openSeriesSheet(element.dataset.openSeries, element.dataset.position);
    };
  });
}

/* ---------- Next up: the next released book in each series ---------- */

// For each watched series, the first released book after the highest one you've read
// (read 4 of 6 and it picks book 5). Falls back to the first unread released book.
function nextUpBooks(activeItems, index) {
  const nextBooks = [];
  activeItems.forEach(function (item) {
    if (item.seriesState !== "watching") {
      return;
    }
    const seriesRecord = item.record;
    let highestReadPosition = 0;
    const formatsUsed = {};
    seriesRecord.books.forEach(function (seriesBook) {
      const result = bookStatus(seriesRecord, seriesBook, index);
      if (result.status === "read") {
        highestReadPosition = Math.max(highestReadPosition, Number(seriesBook.position) || 0);
        (result.ownBook.formats || []).forEach(function (format) {
          formatsUsed[format] = true;
        });
      }
    });
    // Only books that are already out: a release date on or before today, or no date but
    // numbered before a book that's already out (older books often have no date on record).
    const today = todayIso();
    let lastReleasedPosition = 0;
    seriesRecord.books.forEach(function (seriesBook) {
      if (seriesBook.releaseDate && seriesBook.releaseDate <= today) {
        lastReleasedPosition = Math.max(lastReleasedPosition, Number(seriesBook.position) || 0);
      }
    });
    const unreadReleased = seriesRecord.books.filter(function (seriesBook) {
      if (bookStatus(seriesRecord, seriesBook, index).status !== "unread") {
        return false;
      }
      if (seriesBook.releaseDate) {
        return seriesBook.releaseDate <= today;
      }
      return Number(seriesBook.position) <= lastReleasedPosition;
    });
    const nextBook = unreadReleased.find(function (seriesBook) {
      return Number(seriesBook.position) > highestReadPosition;
    }) || unreadReleased[0];
    if (nextBook) {
      nextBooks.push({ seriesRecord: seriesRecord, book: nextBook, formats: Object.keys(formatsUsed) });
    }
  });
  return nextBooks;
}

function formatMatches(nextItem) {
  if (state.formatFilter === "any") {
    return true;
  }
  const formatsText = nextItem.formats.join(" ").toLowerCase();
  if (state.formatFilter === "audiobook") {
    return formatsText.includes("audio");
  }
  return !formatsText || formatsText.includes("book") && !formatsText.includes("audio") || formatsText.includes("ebook");
}

// Next up shows Libby plus the first store link the reader has turned on for their format.
function nextUpLinksHtml(nextItem, title, author) {
  let html = "";
  if (linkEnabled("libby")) {
    html = html + '<a class="secondary" target="_blank" rel="noopener" href="' + escapeHtml(libbyLink(title, author)) + '">' + (state.libraries.length ? "Libby" : "Set up Libby") + "</a>";
  }
  const wantsAudio = state.formatFilter === "audiobook" && nextItem.book.hasAudiobook !== false;
  const store = buyLinks(title, author, nextItem.book.asin).find(function (link) {
    return link.kind === (wantsAudio ? "audio" : "book") && linkEnabled(linkIdFor(link.label));
  });
  if (store) {
    html = html + '<a class="secondary" target="_blank" rel="noopener" href="' + escapeHtml(store.url) + '">' + escapeHtml(store.label) + "</a>";
  }
  return html;
}

function nextUpHtml(nextBooks) {
  const filtered = nextBooks.filter(formatMatches);
  const filterButton = function (value, label) {
    return '<button class="tab' + (state.formatFilter === value ? " active" : "") + '" data-format-filter="' + value + '">' + label + "</button>";
  };
  let rows = "";
  filtered.forEach(function (nextItem) {
    const title = nextItem.book.title;
    const author = nextItem.seriesRecord.author;
    rows =
      rows +
      '<li><span class="position">' + escapeHtml(nextItem.book.position) + "</span>" +
      '<span class="title-cell"><strong>' + escapeHtml(title) + "</strong><br><span class=\"series-meta\">" + escapeHtml(nextItem.seriesRecord.name) + (author ? " &middot; " + escapeHtml(author) : "") + "</span>" +
      '<span class="buy-row">' + nextUpLinksHtml(nextItem, title, author) +
      '<button class="secondary" data-next-read="' + escapeHtml(nextItem.seriesRecord.seriesKey) + '" data-next-position="' + escapeHtml(nextItem.book.position) + '" data-next-title="' + escapeHtml(title) + '">Already read</button></span></span></li>';
  });
  return (
    '<section class="bookcase" style="padding:18px 20px">' +
    '<div class="series-name">Next up</div>' +
    '<div class="series-meta">The next book that\'s already out in each series you\'re watching. Announced books stay off this list until they\'re released.</div>' +
    '<div class="pill-row" style="margin:12px 0 4px">' + filterButton("any", "Books and audiobooks") + filterButton("ebook", "Books only") + filterButton("audiobook", "Audiobooks only") + "</div>" +
    (filtered.length ? '<ul class="series-list">' + rows + "</ul>" : '<p class="note">Nothing waiting with this filter.</p>') +
    (filtered.length ? '<div class="button-row" style="justify-content:flex-start"><button class="secondary" id="copyNextList">Copy this list</button></div>' : "") +
    "</section>"
  );
}

function shortMonth(isoDate) {
  if (!isoDate) {
    return "Date TBA";
  }
  const parsedDate = new Date(isoDate + "T12:00:00");
  if (isNaN(parsedDate)) {
    return "Soon";
  }
  return parsedDate.toLocaleDateString(undefined, { month: "short", year: "numeric" });
}

/* ---------- Layout switch and the Filter and sort panel ---------- */

function activeFilterCount() {
  let count = 0;
  if (state.genreFilter) {
    count = count + 1;
  }
  if (state.formatFilter !== "any") {
    count = count + 1;
  }
  if (state.sortOrder !== "to-read") {
    count = count + 1;
  }
  return count;
}

/* ---------- Search ---------- */

// Lowercase, accents and punctuation removed, so "Valdemar's" finds "Valdemar" and "café" finds "cafe".
function searchText(text) {
  return String(text || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

// A series matches when every word of the search appears in its name, its world's name, its
// author, or any of its book titles. "lackey arrows" finds Valdemar's Arrows trilogy.
function seriesMatchesSearch(seriesRecord) {
  const words = searchText(state.searchQuery).split(" ").filter(Boolean);
  if (!words.length) {
    return true;
  }
  const worldRecord = seriesRecord.universeKey ? state.series[seriesRecord.universeKey] : null;
  const haystack = " " + searchText([
    seriesRecord.name,
    seriesRecord.universeName,
    worldRecord ? worldRecord.name : "",
    seriesRecord.author
  ].concat((seriesRecord.books || []).map(function (seriesBook) {
    return seriesBook.title;
  })).join(" ")) + " ";
  return words.every(function (word) {
    return haystack.includes(word);
  });
}

function searchBarHtml(matchCount) {
  const query = state.searchQuery;
  return (
    '<div class="search-bar" role="search">' +
    '<label class="visually-hidden" for="searchBox">Search your series</label>' +
    '<input class="text-input" type="search" id="searchBox" placeholder="Search by author, book, series or world" value="' + escapeHtml(query) + '" autocomplete="off" aria-describedby="searchCount">' +
    (query ? '<button class="link-button" id="clearSearch">Clear search</button>' : "") +
    '<span class="search-count" id="searchCount" role="status">' +
    (query.trim() ? matchCount + (matchCount === 1 ? " series matches" : " series match") + " \u201c" + escapeHtml(query.trim()) + "\u201d" : "") +
    "</span></div>"
  );
}

let searchTimer = null;
function wireSearch() {
  const searchBox = document.getElementById("searchBox");
  if (!searchBox) {
    return;
  }
  searchBox.oninput = function () {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(function () {
      state.searchQuery = searchBox.value;
      render();
      // The page is redrawn, so put the cursor back where it was.
      const redrawnBox = document.getElementById("searchBox");
      if (redrawnBox) {
        redrawnBox.focus();
        redrawnBox.setSelectionRange(redrawnBox.value.length, redrawnBox.value.length);
      }
    }, 200);
  };
  searchBox.onkeydown = function (event) {
    if (event.key === "Escape" && searchBox.value) {
      event.preventDefault();
      event.stopPropagation();
      state.searchQuery = "";
      render();
      const redrawnBox = document.getElementById("searchBox");
      if (redrawnBox) {
        redrawnBox.focus();
      }
    }
  };
  const clearButton = document.getElementById("clearSearch");
  if (clearButton) {
    clearButton.onclick = function () {
      state.searchQuery = "";
      render();
      const redrawnBox = document.getElementById("searchBox");
      if (redrawnBox) {
        redrawnBox.focus();
      }
    };
  }
}

function viewBarHtml(genreNames) {
  const layoutButton = function (value, label) {
    const selected = state.layout === value;
    return '<button class="layout-option' + (selected ? " selected" : "") + '" data-layout="' + value + '" aria-pressed="' + selected + '">' + label + "</button>";
  };
  let sortOptions = "";
  SORT_OPTIONS.forEach(function (option) {
    sortOptions = sortOptions + '<option value="' + option.value + '"' + (state.sortOrder === option.value ? " selected" : "") + ">" + option.label + "</option>";
  });
  let genreChips = "";
  if (genreNames.length && state.view !== "archive") {
    genreChips = '<button class="tab' + (state.genreFilter ? "" : " active") + '" data-genre-filter="" aria-pressed="' + !state.genreFilter + '">All genres</button>';
    genreNames.forEach(function (genre) {
      const selected = state.genreFilter === genre;
      genreChips = genreChips + '<button class="tab' + (selected ? " active" : "") + '" data-genre-filter="' + escapeHtml(genre) + '" aria-pressed="' + selected + '">' + escapeHtml(genre) + "</button>";
    });
  }
  const activeCount = activeFilterCount();
  return (
    '<div class="view-bar">' +
    (state.view === "next" ? "" : '<div class="layout-switch" role="group" aria-label="Layout">' + layoutButton("shelf", "Shelves") + layoutButton("list", "List") + "</div>") +
    '<details class="filter-panel" id="filterPanel"' + (state.filtersOpen ? " open" : "") + ">" +
    "<summary>Filter and sort" + (activeCount ? '<span class="filter-count">' + activeCount + " on</span>" : "") + "</summary>" +
    '<div class="filter-body">' +
    formatSwitchHtml() +
    (state.view === "next" ? "" : '<div class="filter-field"><label for="sortOrder">Sort by</label><select id="sortOrder">' + sortOptions + "</select></div>") +
    (state.layout === "shelf" && state.view !== "next" ? '<div class="filter-field">' + shelfSizeHtml() + "</div>" : "") +
    (genreChips ? '<div class="filter-field"><span class="field-legend" id="genreLabel">Genre</span><div class="genre-row" role="group" aria-labelledby="genreLabel">' + genreChips + "</div></div>" : "") +
    (activeCount ? '<button class="link-button" id="clearFilters">Clear filters and sort</button>' : "") +
    "</div></details></div>"
  );
}

/* ---------- List view ---------- */

// The next book to read: the first released, unread book after the highest one read, else the
// next announced book.
function nextBookFor(seriesRecord, index) {
  let highestRead = 0;
  seriesRecord.books.forEach(function (seriesBook) {
    if (bookStatus(seriesRecord, seriesBook, index).status === "read") {
      highestRead = Math.max(highestRead, Number(seriesBook.position) || 0);
    }
  });
  const unread = seriesRecord.books.filter(function (seriesBook) {
    return bookStatus(seriesRecord, seriesBook, index).status === "unread";
  });
  const next = unread.find(function (seriesBook) {
    return Number(seriesBook.position) > highestRead;
  }) || unread[0];
  if (next) {
    return { book: next, upcoming: false };
  }
  const upcoming = seriesRecord.books.find(function (seriesBook) {
    return bookStatus(seriesRecord, seriesBook, index).status === "upcoming";
  });
  return upcoming ? { book: upcoming, upcoming: true } : null;
}

function listRowHtml(seriesRecord, summary, index) {
  const total = seriesRecord.books.length;
  const readPercent = total ? Math.round((summary.readCount / total) * 100) : 0;
  let progressText = summary.readCount + " of " + total + " read";
  if (summary.unreadCount) {
    progressText = progressText + " · " + summary.unreadCount + " to read";
  }
  if (summary.upcomingCount) {
    progressText = progressText + " · " + summary.upcomingCount + " coming";
  }
  const next = nextBookFor(seriesRecord, index);
  let nextText = "";
  if (next) {
    nextText = (next.upcoming ? "Coming " + (next.book.releaseDate ? formatDate(next.book.releaseDate) : "soon") + ": " : "Next: ") +
      "Book " + next.book.position + ", " + next.book.title;
  }
  return (
    '<li class="list-row tone-' + seriesLook(seriesRecord.seriesKey).tone + '">' +
    '<button class="list-open" data-open-series="' + escapeHtml(seriesRecord.seriesKey) + '">' +
    plateCoverHtml(seriesRecord, index, "list-cover") +
    '<span class="list-text">' +
    '<span class="list-name">' + escapeHtml(seriesRecord.name) + "</span>" +
    '<span class="list-author">' + escapeHtml(seriesRecord.author || "") + "</span>" +
    '<span class="list-progress-text">' + escapeHtml(progressText) + "</span>" +
    (nextText ? '<span class="list-next">' + escapeHtml(nextText) + "</span>" : "") +
    '<span class="list-progress" aria-hidden="true"><span style="width:' + readPercent + '%"></span></span>' +
    "</span></button></li>"
  );
}

function listGroupHtml(group, index) {
  if (!group.worldKey || group.items.length < 2) {
    return listRowHtml(group.items[0].record, group.items[0].summary, index);
  }
  const worldRecord = state.series[group.worldKey];
  let rows = "";
  group.items.forEach(function (item) {
    rows = rows + listRowHtml(item.record, item.summary, index);
  });
  return (
    '<li class="list-world"><button class="list-world-name" data-open-series="' + escapeHtml(group.worldKey) + '">' +
    plateCoverHtml(worldCoverRecords(group), index, "list-cover") +
    '<span class="list-text">' + escapeHtml(group.worldName || (worldRecord ? worldRecord.name : "")) +
    '<span class="list-world-note">A world of ' + worldSeriesCount(group) + " series</span></span></button>" +
    '<ul class="series-list-view">' + rows + "</ul></li>"
  );
}

/* ---------- Cubbies and spines ---------- */

const SPINE_DESIGNS = ["bands", "cap", "emblem", "label"];
const SERIES_TONE_COUNT = 6;

// Spine color comes from the author, so every series by the same author shares a color
// (sage, slate blue or dusty rose, each in a lighter and a deeper shade). The spine design comes
// from the series, so two series by one author still look different.
function authorColorKey(author) {
  const firstAuthor = String(author || "").split(/,|&| and /)[0].trim().toLowerCase();
  return firstAuthor.replace(/[^a-z]+/g, " ").trim() || "unknown";
}

function seriesLook(seriesKey) {
  const seriesRecord = state.series[seriesKey] || {};
  return {
    tone: hashNumber("author:" + authorColorKey(seriesRecord.author)) % SERIES_TONE_COUNT,
    design: SPINE_DESIGNS[hashNumber(seriesKey + "design") % SPINE_DESIGNS.length]
  };
}

// What to print on a spine: the title without the series name in front, so
// "Ascendance of a Bookworm, Part 3, Volume 2" becomes "Part 3, Volume 2". The full title is
// still in the hover label, the book pop-up and for screen readers.
// Many series repeat the same words at the start of every title ("A Late-Start Tamer's Laid-Back
// Life: Volume 1", "...: Volume 2"). Those words are shown once on a shelf label, and each spine
// shows only what's different. Curly and straight apostrophes count as the same.
function normalizeForCompare(text) {
  return String(text || "").replace(/[\u2018\u2019\u02bc]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2010-\u2015]/g, "-");
}

function seriesTitleParts(seriesRecord) {
  if (seriesRecord.titlePartsCache) {
    return seriesRecord.titlePartsCache;
  }
  const titles = seriesRecord.books.map(function (seriesBook) {
    return normalizeForCompare(seriesBook.title);
  });
  let sharedWords = 0;
  if (titles.length >= 2) {
    const wordLists = titles.map(function (title) {
      return title.split(/\s+/);
    });
    const shortest = Math.min.apply(null, wordLists.map(function (words) {
      return words.length;
    }));
    while (sharedWords < shortest - 1 && wordLists.every(function (words) {
      // Compare words without punctuation, so "Bookworm," and "Bookworm:" match.
      const wordKey = function (word) {
        return String(word || "").toLowerCase().replace(/[^a-z0-9']/g, "");
      };
      return wordKey(words[sharedWords]) === wordKey(wordLists[0][sharedWords]);
    })) {
      sharedWords = sharedWords + 1;
    }
    // Only split at a natural break: right after punctuation ("Life: Volume 1") or right before a
    // word like Volume, Part or Book ("Trash Vol. 1"). That keeps "Volume" with its number and never
    // leaves a label like "The Primal of".
    const structuralWord = /^(?:(?:vol|volume|part|book|no|season|arc|chapter)(?![a-z])\.?|#\d+)/i;
    const isNaturalBreak = function (count) {
      return wordLists.every(function (words) {
        const lastShared = words[count - 1] || "";
        const firstDifferent = words[count] || "";
        return /[,:;\-–—)]$/.test(lastShared) || structuralWord.test(firstDifferent);
      });
    };
    while (sharedWords > 0) {
      const lastShared = wordLists[0][sharedWords - 1] || "";
      if (structuralWord.test(lastShared) || !isNaturalBreak(sharedWords)) {
        sharedWords = sharedWords - 1;
      } else {
        break;
      }
    }
  }
  const labels = {};
  let shelfLabel = "";
  if (sharedWords >= 2) {
    const firstWords = seriesRecord.books[0].title.split(/\s+/).slice(0, sharedWords).join(" ");
    shelfLabel = firstWords.replace(/\s*\([^)]*\)/g, "").replace(/\s*\([^)]*$/, "").replace(/[\s:,.\-–—#(]+$/, "").trim();
    seriesRecord.books.forEach(function (seriesBook) {
      const rest = seriesBook.title.split(/\s+/).slice(sharedWords).join(" ").replace(/^[\s:,.\-–—#]+/, "").trim();
      labels[seriesBook.position] = rest || seriesBook.title;
    });
  }
  seriesRecord.titlePartsCache = { shelfLabel: shelfLabel, labels: labels };
  return seriesRecord.titlePartsCache;
}

// The shelf label is skipped when it just repeats the series name on the name plate.
function shelfLabelHtml(seriesRecord) {
  const shelfLabel = seriesTitleParts(seriesRecord).shelfLabel;
  if (!shelfLabel) {
    return "";
  }
  const simplify = function (text) {
    return normalizeForCompare(text).toLowerCase().replace(/\([^)]*\)/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  };
  if (simplify(shelfLabel) === simplify(seriesRecord.name)) {
    return "";
  }
  return '<div class="shelf-label">' + escapeHtml(shelfLabel) + "</div>";
}

function spineLabel(seriesName, title) {
  const cleanSeries = String(seriesName || "").replace(/\s*\([^)]*\)\s*$/, "").trim();
  const fullTitle = String(title || "");
  if (cleanSeries.length > 3 && fullTitle.toLowerCase().startsWith(cleanSeries.toLowerCase())) {
    const rest = fullTitle.slice(cleanSeries.length).replace(/^\s*\([^)]*\)/, "").replace(/^[\s:,.\-–—#]+/, "").replace(/\s*\((light novel|manga)\)\s*$/i, "").trim();
    if (rest.length >= 2) {
      return rest;
    }
  }
  return fullTitle;
}

// Headphones, marking a book you listened to as an audiobook.
const HEADPHONES_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 14v-2a8 8 0 0 1 16 0v2" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><rect x="3" y="13" width="5" height="8" rx="2" fill="currentColor"/><rect x="16" y="13" width="5" height="8" rx="2" fill="currentColor"/></svg>';

// True when your own copy of a book was an audiobook (on its own or alongside the ebook).
function listenedTo(ownBook) {
  return Boolean(ownBook && Array.isArray(ownBook.formats) && ownBook.formats.includes("audiobook"));
}

function spineHtml(options) {
  const look = options.look || { tone: hashNumber(options.seed) % SERIES_TONE_COUNT, design: "bands" };
  const scale = shelfScale();
  // Books in a series are a matched set: same height, so their tops line up.
  const height = Math.round(options.baseHeight * scale);
  // Wide enough for two lines of title text plus a little room on each side.
  const width = Math.round((34 + (hashNumber(options.seed + "w") % 4)) * scale);
  const classes = "spine " + options.status + " tone-" + look.tone + " design-" + look.design + (options.audio ? " audio" : "");
  const label = (options.status === "upcoming" ? "coming " + options.comingLabel : options.status === "unread" ? "not read yet" : "read") + (options.audio ? ", audiobook" : "");
  let decoration = "";
  if (options.status !== "upcoming") {
    if (look.design === "bands") {
      decoration = '<span class="band band-top"></span><span class="band band-top2"></span><span class="band band-bottom"></span>';
    } else if (look.design === "cap") {
      decoration = '<span class="cap"></span>';
    } else if (look.design === "emblem") {
      decoration = '<span class="emblem"></span>';
    }
  }
  return (
    '<button class="' + classes + '" style="height:' + height + "px;width:" + width + 'px" ' + options.dataAttributes +
    ' data-tip="' + escapeHtml(options.title + (options.number ? " · " + options.number : "") + " · " + (options.status === "upcoming" ? "Coming " + options.comingLabel : options.status === "unread" ? "Not read yet" : "Read") + (options.audio ? " · Audiobook" : "")) + '"' +
    ">" +
    '<span class="visually-hidden">' + escapeHtml(options.title) + ", " + escapeHtml(label) + ", </span>" +
    (options.status === "unread" ? '<span class="page-tab"></span>' : "") +
    decoration +
    '<span class="spine-title" aria-hidden="true">' + escapeHtml(options.label || options.title) + "</span>" +
    (options.audio ? '<span class="spine-audio">' + HEADPHONES_ICON + "</span>" : "") +
    (options.status === "upcoming"
      ? '<span class="spine-coming">' + escapeHtml(options.comingLabel) + "</span>"
      : options.number ? '<span class="spine-number">' + escapeHtml(options.number) + "</span>" : "") +
    "</button>"
  );
}

// The reader's own call wins over Hardcover's "complete" flag.
function isSeriesFinished(seriesRecord) {
  const readerCall = state.seriesFinished[seriesRecord.seriesKey];
  if (typeof readerCall === "boolean") {
    return readerCall;
  }
  return seriesRecord.status === "complete";
}

// Which key group a series falls in: ready to read, coming soon, waiting for more, or finished.
function seriesStatusGroup(item) {
  if (item.summary.unreadCount > 0) {
    return "ready";
  }
  if (item.summary.upcomingCount > 0) {
    return "coming";
  }
  return isSeriesFinished(item.record) ? "finished" : "waiting";
}

const STATUS_GROUPS = [
  { value: "ready", label: "Ready to read", description: "Books out now you haven't read" },
  { value: "coming", label: "Coming soon", description: "Caught up, next book announced" },
  { value: "waiting", label: "Waiting for more", description: "Caught up, nothing announced yet" },
  { value: "finished", label: "Finished series", description: "Series is complete and you've read it all" }
];

// The key at the top: each entry shows what it looks like on the shelves and filters to it.
// One switch for how you read: it filters shelves and Next up by the format you read each series
// in, and decides which store buttons show (book stores, or Libro.fm for audiobooks).
function formatSwitchHtml() {
  const option = function (value, label) {
    const selected = state.formatFilter === value;
    return '<button class="format-option' + (selected ? " selected" : "") + '" data-format-filter="' + value + '" aria-pressed="' + selected + '">' + label + "</button>";
  };
  return (
    '<div class="format-switch" role="group" aria-label="Format">' +
    '<span class="format-label">I read</span>' +
    option("any", "Books and audiobooks") + option("ebook", "Books") + option("audiobook", "Audiobooks") +
    "</div>"
  );
}

// Whether a series was read in the chosen format. Series with no format on record always match.
function seriesMatchesFormat(seriesRecord, index) {
  if (state.formatFilter === "any") {
    return true;
  }
  const formats = [];
  seriesRecord.books.forEach(function (seriesBook) {
    const result = bookStatus(seriesRecord, seriesBook, index);
    if (result.status === "read" && result.ownBook) {
      (result.ownBook.formats || []).forEach(function (format) {
        formats.push(format);
      });
    }
  });
  return formatMatches({ formats: formats });
}

function statusKeyHtml(activeItems) {
  const counts = { ready: 0, coming: 0, waiting: 0, finished: 0 };
  let booksToRead = 0;
  activeItems.forEach(function (item) {
    counts[seriesStatusGroup(item)] = counts[seriesStatusGroup(item)] + 1;
    booksToRead = booksToRead + item.summary.unreadCount;
  });
  let chips = "";
  STATUS_GROUPS.forEach(function (group) {
    const selected = state.statusFilter === group.value;
    chips =
      chips +
      '<button class="key-chip key-chip-' + group.value + (selected ? " selected" : "") + '" data-status-filter="' + group.value + '" aria-pressed="' + selected + '">' +
      '<span class="key-swatch key-' + group.value + '" aria-hidden="true"></span>' +
      '<span class="key-text"><span class="key-label"><span class="key-count">' + counts[group.value] + "</span> " + group.label + '</span><span class="key-description">' + group.description + "</span></span></button>";
  });
  return (
    '<div class="status-key">' +
    '<div class="key-summary"><span class="key-big">' + booksToRead + "</span> books ready to read across " + counts.ready + " series. Choose a group to show only those series.</div>" +
    '<div class="key-chips">' + chips + "</div>" +
    (state.layout === "list" ? "" : '<div class="marker-key"><span class="marker-key-title">On the spines:</span><span><span class="mini-spine unread" aria-hidden="true"><span class="page-tab"></span></span>Not read yet</span>' +
    '<span><span class="mini-spine" aria-hidden="true"></span>Read</span>' +
    '<span><span class="mini-spine ghost" aria-hidden="true"></span>Announced</span>' +
    '<span><span class="mini-spine audio" aria-hidden="true"><span class="spine-audio">' + HEADPHONES_ICON + "</span></span>Audiobook</span></div>") +
    "</div>"
  );
}

function seriesSpinesHtml(seriesRecord, index) {
  const look = seriesLook(seriesRecord.seriesKey);
  const baseHeight = 104 + (hashNumber(seriesRecord.seriesKey) % 10);
  let spines = "";
  orderedSeriesBooks(seriesRecord).forEach(function (seriesBook) {
    const result = bookStatus(seriesRecord, seriesBook, index);
    spines =
      spines +
      spineHtml({
        seed: seriesRecord.seriesKey + seriesBook.title,
        look: look,
        baseHeight: baseHeight,
        status: result.status,
        audio: listenedTo(result.ownBook),
        title: seriesBook.title,
        label: seriesTitleParts(seriesRecord).labels[seriesBook.position] || spineLabel(seriesRecord.name, seriesBook.title),
        number: "#" + seriesBook.position,
        comingLabel: shortMonth(seriesBook.releaseDate),
        dataAttributes: 'data-open-series="' + escapeHtml(seriesRecord.seriesKey) + '" data-position="' + escapeHtml(seriesBook.position) + '"'
      });
  });
  return spines;
}

// A world like Valdemar: one wide cubby, its series separated by small bookends.
function worldCubbyHtml(group, index) {
  const worldRecord = state.series[group.worldKey];
  let spines = "";
  let unreadTotal = 0;
  let upcomingTotal = 0;
  const seriesNames = [];
  group.items.forEach(function (item, itemIndex) {
    if (itemIndex > 0) {
      spines = spines + '<span class="bookend" aria-hidden="true"></span>';
    }
    spines = spines + seriesSpinesHtml(item.record, index);
    unreadTotal = unreadTotal + item.summary.unreadCount;
    upcomingTotal = upcomingTotal + item.summary.upcomingCount;
    seriesNames.push(item.record.name);
  });
  const hasNew = unreadTotal > 0;
  let plateStatus = hasNew ? unreadTotal + " to read" : "Caught up";
  if (upcomingTotal) {
    plateStatus = plateStatus + " &middot; " + upcomingTotal + " coming";
  }
  return (
    '<section class="cubby world-cubby' + (hasNew ? " has-new" : "") + '" data-open-series="' + escapeHtml(group.worldKey) + '">' +
    (hasNew ? '<span class="new-tag">' + unreadTotal + " new</span>" : "") +
    '<div class="cubby-shelf">' + spines + "</div>" +
    '<div class="cubby-ledge"></div>' +
    '<button class="name-plate" data-open-series="' + escapeHtml(group.worldKey) + '">' +
    plateCoverHtml(worldCoverRecords(group), index) +
    '<span class="plate-text">' +
    '<span class="plate-eyebrow">A world of ' + worldSeriesCount(group) + " series</span>" +
    '<span class="plate-name">' + escapeHtml(group.worldName || (worldRecord ? worldRecord.name : "")) + "</span>" +
    '<span class="plate-author">' + escapeHtml(seriesNames.join(" \u00b7 ")) + "</span>" +
    '<span class="plate-status ' + (hasNew ? "new" : "done") + '">' + plateStatus + "</span></span></button>" +
    "</section>"
  );
}

// A cover on a series' name plate, so a series is easy to spot. Uses the first book's cover when
// there is one, otherwise the next book in the series that has one. Covers known to exist (your
// Libby loans, Hardcover) come before Open Library guesses, and if an image fails to load the next
// one is tried before falling back to the colored placeholder.
// A world passes several records (the world itself, then each of its series) and the first cover
// found in any of them is used. coverClass lets the list view use its own size.
function plateCoverHtml(seriesRecords, index, coverClass) {
  const records = (Array.isArray(seriesRecords) ? seriesRecords : [seriesRecords]).filter(Boolean);
  const className = coverClass || "plate-cover";
  const tone = records.length ? seriesLook(records[0].seriesKey).tone : 0;
  const knownCovers = [];
  const guessedCovers = [];
  records.forEach(function (seriesRecord) {
    (seriesRecord.books || []).forEach(function (seriesBook) {
      const ownBook = bookStatus(seriesRecord, seriesBook, index).ownBook;
      if (ownBook && ownBook.coverUrl) {
        knownCovers.push(ownBook.coverUrl);
      } else if (seriesBook.coverUrl) {
        knownCovers.push(seriesBook.coverUrl);
      } else if (seriesBook.isbn) {
        guessedCovers.push(bookCoverUrl(null, seriesBook));
      }
    });
  });
  const uniqueCovers = knownCovers.concat(guessedCovers).filter(function (coverUrl, position, allCovers) {
    return allCovers.indexOf(coverUrl) === position;
  });
  const candidates = uniqueCovers.slice(0, 4);
  if (!candidates.length) {
    return '<span class="' + className + ' cover-placeholder tone-' + tone + '" aria-hidden="true"></span>';
  }
  return '<img class="' + className + '" src="' + escapeHtml(candidates[0]) + '" alt="" loading="lazy"' +
    ' data-fallback-urls="' + escapeHtml(JSON.stringify(candidates.slice(1))) + '"' +
    ' data-placeholder-tone="' + tone + '" data-placeholder-class="' + className + ' cover-placeholder">';
}

// The records to look through for a world's cover: the world itself, then the series you have.
function worldCoverRecords(group) {
  return [state.series[group.worldKey]].concat(group.items.map(function (item) {
    return item.record;
  }));
}

function cubbyHtml(seriesRecord, summary, index) {
  const spines = seriesSpinesHtml(seriesRecord, index);
  const hasNew = summary.unreadCount > 0;
  let plateStatus = hasNew ? summary.unreadCount + " to read" : isSeriesFinished(seriesRecord) && !summary.upcomingCount ? "Finished" : "Caught up";
  if (summary.upcomingCount) {
    plateStatus = plateStatus + " &middot; " + summary.upcomingCount + " coming";
  }
  return (
    '<section class="cubby' + (hasNew ? " has-new" : "") + '" data-open-series="' + escapeHtml(seriesRecord.seriesKey) + '">' +
    (hasNew ? '<span class="new-tag">' + summary.unreadCount + " new</span>" : "") +
    shelfLabelHtml(seriesRecord) +
    '<div class="cubby-shelf">' + spines + "</div>" +
    '<div class="cubby-ledge"></div>' +
    '<button class="name-plate" data-open-series="' + escapeHtml(seriesRecord.seriesKey) + '">' +
    plateCoverHtml(seriesRecord, index) +
    '<span class="plate-text">' +
    '<span class="plate-name">' + escapeHtml(seriesRecord.name) + "</span>" +
    '<span class="plate-author">' + escapeHtml(seriesRecord.author || "") + "</span>" +
    '<span class="plate-status ' + (hasNew ? "new" : "done") + '">' + plateStatus + "</span></span></button>" +
    "</section>"
  );
}

function sideStoryHtml(items) {
  if (!items.length) {
    return "";
  }
  const titlesBySeries = {};
  state.books.forEach(function (book) {
    if (book.link && book.link.seriesKey) {
      if (!titlesBySeries[book.link.seriesKey]) {
        titlesBySeries[book.link.seriesKey] = [];
      }
      titlesBySeries[book.link.seriesKey].push(book.title);
    }
  });
  let rows = "";
  items.slice().sort(function (firstItem, secondItem) {
    return titleSortName(firstItem.record.name).localeCompare(titleSortName(secondItem.record.name));
  }).forEach(function (item) {
    rows =
      rows +
      '<li><button class="link-button" data-open-series="' + escapeHtml(item.record.seriesKey) + '">' + escapeHtml(item.record.name) + "</button>" +
      '<span class="series-meta"> &middot; you read ' + escapeHtml((titlesBySeries[item.record.seriesKey] || []).join(", ") || "a side story") + "</span></li>";
  });
  return (
    '<details class="side-stories"><summary>Series you\'ve only read a side story from (' + items.length + ")</summary>" +
    '<p class="note">You read a novella, short story or anthology from these series, but none of the main books. Open one and mark the books you\'ve read to shelve it.</p>' +
    '<ul class="side-story-list">' + rows + "</ul></details>"
  );
}

function standaloneShelfHtml() {
  const standalones = state.books.filter(function (book) {
    return book.link && (book.link.standalone || book.link.notFound);
  });
  if (!standalones.length) {
    return "";
  }
  let spines = "";
  standalones.forEach(function (book) {
    spines = spines + spineHtml({ seed: book.key, baseHeight: 108, status: "read", title: book.title, number: "", dataAttributes: "" });
  });
  return (
    '<section class="bookcase standalones"><div class="plate-row"><div class="plate">' +
    '<span class="series-name">Standalones</span><span class="series-meta">' + standalones.length + " books</span>" +
    '</div></div><div class="shelf">' + spines + '</div><div class="plank"></div></section>'
  );
}

/* ---------- Sheets ---------- */

function openSheet(html) {
  sheet.onkeydown = null;
  // Every pop-up gets a close button in its top corner, which stays put while the pop-up scrolls.
  sheet.innerHTML = '<div class="sheet-close-bar"><button class="sheet-x" id="sheetX" aria-label="Close"><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" fill="none"/></svg></button></div>' + html;
  document.getElementById("sheetX").onclick = closeSheet;
  sheet.setAttribute("role", "dialog");
  sheet.setAttribute("aria-modal", "true");
  sheet.setAttribute("tabindex", "-1");
  const heading = sheet.querySelector("h3");
  if (heading) {
    heading.id = "sheetHeading";
    sheet.setAttribute("aria-labelledby", "sheetHeading");
  }
  scrim.classList.add("open");
  setBackgroundInert(true);
  sheet.focus();
}

// While a pop-up is open, the page behind it can't be tabbed to or read by screen readers.
let focusBeforeSheet = null;
function setBackgroundInert(isInert) {
  if (isInert && !document.querySelector("main").inert) {
    focusBeforeSheet = document.activeElement;
  }
  ["header", "main", "footer", "#toolbar", ".brand-strip"].forEach(function (selector) {
    document.querySelectorAll(selector).forEach(function (element) {
      element.inert = isInert;
      if (isInert) {
        element.setAttribute("aria-hidden", "true");
      } else {
        element.removeAttribute("aria-hidden");
      }
    });
  });
  if (!isInert && focusBeforeSheet && document.body.contains(focusBeforeSheet)) {
    focusBeforeSheet.focus();
    focusBeforeSheet = null;
  }
}

document.addEventListener("keydown", function (event) {
  if (event.key === "Escape" && scrim.classList.contains("open")) {
    closeSheet();
  }
});

function closeSheet() {
  scrim.classList.remove("open");
  setBackgroundInert(false);
}

scrim.addEventListener("click", function (event) {
  if (event.target === scrim) {
    closeSheet();
  }
});

/* ---------- One book's details ---------- */

// Where a book's cover comes from: your Libby loan, then Hardcover, then Open Library by ISBN.
// Open Library answers "not found" for books it has no cover for, and the image then falls back
// to the colored placeholder (see the error listener below).
function bookCoverUrl(ownBook, seriesBook) {
  if (ownBook && ownBook.coverUrl) {
    return ownBook.coverUrl;
  }
  if (seriesBook.coverUrl) {
    return seriesBook.coverUrl;
  }
  if (seriesBook.isbn) {
    return "https://covers.openlibrary.org/b/isbn/" + encodeURIComponent(seriesBook.isbn) + "-M.jpg?default=false";
  }
  return "";
}

document.addEventListener("error", function (event) {
  const image = event.target;
  if (!image || image.tagName !== "IMG" || !image.dataset.placeholderTone) {
    return;
  }
  // Try the next cover before giving up.
  let fallbacks = [];
  try {
    fallbacks = JSON.parse(image.dataset.fallbackUrls || "[]");
  } catch (error) {
    fallbacks = [];
  }
  if (fallbacks.length) {
    image.dataset.fallbackUrls = JSON.stringify(fallbacks.slice(1));
    image.src = fallbacks[0];
    return;
  }
  const placeholder = document.createElement("span");
  placeholder.className = image.dataset.placeholderClass + " tone-" + image.dataset.placeholderTone;
  placeholder.setAttribute("aria-hidden", "true");
  if (image.dataset.placeholderTitle) {
    const titleText = document.createElement("span");
    titleText.textContent = image.dataset.placeholderTitle;
    placeholder.appendChild(titleText);
  }
  image.replaceWith(placeholder);
}, true);

// Whether any book numbered before this one is still unread (so "Mark books before this as read"
// has something to do).
function hasUnreadBefore(seriesRecord, seriesBook, index) {
  return seriesRecord.books.some(function (candidate) {
    return Number(candidate.position) < Number(seriesBook.position) && bookStatus(seriesRecord, candidate, index).status === "unread";
  });
}

function openBookSheet(seriesKey, position) {
  const seriesRecord = state.series[seriesKey];
  if (!seriesRecord) {
    return;
  }
  const seriesBook = seriesRecord.books.find(function (candidate) {
    return String(candidate.position) === String(position);
  });
  if (!seriesBook) {
    openSeriesSheet(seriesKey, position);
    return;
  }
  const index = readerBookIndex();
  const result = bookStatus(seriesRecord, seriesBook, index);
  const statusLabels = {
    read: "Read" + (result.ownBook && result.ownBook.lastDate ? " in " + shortMonth(result.ownBook.lastDate) : ""),
    unread: "Not read yet",
    upcoming: seriesBook.releaseDate ? "Coming " + formatDate(seriesBook.releaseDate) : "Announced, date not set"
  };
  const ownFormats = result.ownBook && result.ownBook.formats && result.ownBook.formats.length
    ? result.ownBook.formats.map(function (format) {
      return format === "audiobook" ? "Audiobook" : format === "ebook" ? "Ebook" : "Print";
    }).join(" and ")
    : "";
  const coverUrl = bookCoverUrl(result.ownBook, seriesBook);
  const cover = coverUrl
    ? '<img class="book-cover" src="' + escapeHtml(coverUrl) + '" alt="Cover of ' + escapeHtml(seriesBook.title) + '" data-placeholder-tone="' + seriesLook(seriesRecord.seriesKey).tone + '" data-placeholder-class="book-cover cover-placeholder" data-placeholder-title="' + escapeHtml(seriesBook.title) + '">'
    : '<div class="book-cover cover-placeholder tone-' + seriesLook(seriesRecord.seriesKey).tone + '" aria-hidden="true"><span>' + escapeHtml(seriesBook.title) + "</span></div>";
  let facts = "";
  if (seriesBook.releaseDate) {
    facts = facts + "<li><span>Published</span>" + escapeHtml(formatDate(seriesBook.releaseDate)) + "</li>";
  }
  if (result.status === "read") {
    facts = facts + "<li><span>You read it as</span>" + (ownFormats ? escapeHtml(ownFormats) + (result.formatSetByYou ? " (set by you)" : "") : "Not recorded") + "</li>";
  }
  if (result.ownBook && result.ownBook.publisher) {
    facts = facts + "<li><span>Publisher</span>" + escapeHtml(result.ownBook.publisher) + "</li>";
  }
  if (seriesBook.hasAudiobook === true) {
    facts = facts + "<li><span>Audiobook</span>Available</li>";
  } else if (seriesBook.hasAudiobook === false) {
    facts = facts + "<li><span>Audiobook</span>None found</li>";
  }
  const genres = (seriesBook.genres || []).map(function (genre) {
    return '<span class="genre-chip">' + escapeHtml(genre) + "</span>";
  }).join("");
  let actions = "";
  let formatChoice = "";
  if (result.status === "read") {
    actions = '<button class="mark-button" id="bookMarkUnread">Mark not read</button>';
    // Imports don't always say how you read a book (Goodreads never does), so you can set it here.
    const currentFormat = result.formatSetByYou && result.ownBook ? result.ownBook.formats[0] : "";
    const formatButton = function (value, label) {
      const selected = currentFormat === value;
      return '<button class="format-option' + (selected ? " selected" : "") + '" data-set-format="' + value + '" aria-pressed="' + selected + '">' + label + "</button>";
    };
    formatChoice =
      '<div class="format-switch book-format-choice" role="group" aria-label="How you read this book">' +
      '<span class="format-label">' + (ownFormats ? "Change how you read it" : "How did you read it?") + "</span>" +
      formatButton("audiobook", "Audiobook") + formatButton("ebook", "Ebook") + formatButton("print", "Print") +
      (result.formatSetByYou ? '<button class="link-button" data-set-format="">Clear my choice</button>' : "") +
      "</div>";
  } else if (result.status === "unread") {
    actions = '<button class="primary" id="bookMarkRead">Mark read</button>' +
      (hasUnreadBefore(seriesRecord, seriesBook, index) ? '<button class="mark-button" id="bookReadThrough">Mark books before this as read</button>' : "");
  }
  const stores = result.status === "read" ? "" :
    libbyRowHtml(seriesBook.title, seriesRecord.author) +
    storeRowsHtml(seriesBook.title, seriesRecord.author, seriesBook.asin, seriesBook.hasAudiobook);
  const bookIndex = seriesRecord.books.indexOf(seriesBook);
  const previousBook = seriesRecord.books[bookIndex - 1];
  const nextBook = seriesRecord.books[bookIndex + 1];
  const navigation =
    '<div class="book-nav">' +
    (previousBook ? '<button class="secondary" id="bookPrevious">&larr; #' + escapeHtml(previousBook.position) + '<span class="visually-hidden"> previous book, ' + escapeHtml(previousBook.title) + "</span></button>" : "<span></span>") +
    '<button class="link-button" id="bookSeriesTop">' + escapeHtml(seriesRecord.name) + "</button>" +
    (nextBook ? '<button class="secondary" id="bookNext">#' + escapeHtml(nextBook.position) + ' &rarr;<span class="visually-hidden"> next book, ' + escapeHtml(nextBook.title) + "</span></button>" : "<span></span>") +
    "</div>";
  openSheet(
    navigation +
    '<div class="book-detail">' + cover +
    '<div class="book-heading">' +
    '<span class="book-eyebrow">Book ' + escapeHtml(seriesBook.position) + " of " + escapeHtml(seriesRecord.name) + "</span>" +
    '<h3 class="book-title">' + escapeHtml(seriesBook.title) + "</h3>" +
    '<div class="book-author">' + escapeHtml(seriesRecord.author || "") + "</div>" +
    '<span class="book-status ' + result.status + '">' + escapeHtml(statusLabels[result.status]) + (result.manual ? " (set by you)" : "") + "</span>" +
    "</div></div>" +
    (genres ? '<div class="genre-chips">' + genres + "</div>" : "") +
    (facts ? '<ul class="book-facts">' + facts + "</ul>" : "") +
    formatChoice +
    (seriesBook.description ? '<p class="book-description">' + escapeHtml(seriesBook.description) + "</p>" : "") +
    (actions ? '<div class="button-row" style="justify-content:flex-start">' + actions + "</div>" : "") +
    stores +
    '<div class="button-row" style="justify-content:flex-start"><button class="secondary" id="bookSeries">See the whole series</button><button class="secondary" id="sheetClose">Done</button></div>'
  );
  document.getElementById("sheetClose").onclick = closeSheet;
  document.getElementById("bookSeries").onclick = function () {
    openSeriesSheet(seriesKey, position);
  };
  document.getElementById("bookSeriesTop").onclick = function () {
    openSeriesSheet(seriesKey, position);
  };
  sheet.querySelectorAll("[data-set-format]").forEach(function (button) {
    button.onclick = async function () {
      const chosenFormat = button.dataset.setFormat || null;
      await setBookFormat(seriesKey, seriesBook, chosenFormat);
      openBookSheet(seriesKey, position);
      const sameButton = sheet.querySelector('[data-set-format="' + (chosenFormat || "audiobook") + '"]');
      if (sameButton) {
        sameButton.focus();
      }
    };
  });
  const goTo = function (otherBook) {
    if (otherBook) {
      openBookSheet(seriesKey, otherBook.position);
    }
  };
  const previousButton = document.getElementById("bookPrevious");
  if (previousButton) {
    previousButton.onclick = function () {
      goTo(previousBook);
    };
  }
  const nextButton = document.getElementById("bookNext");
  if (nextButton) {
    nextButton.onclick = function () {
      goTo(nextBook);
    };
  }
  // Left and right arrow keys move between books while the book is open.
  sheet.onkeydown = function (event) {
    if (event.key === "ArrowLeft") {
      goTo(previousBook);
    } else if (event.key === "ArrowRight") {
      goTo(nextBook);
    }
  };
  const markRead = document.getElementById("bookMarkRead");
  if (markRead) {
    markRead.onclick = async function () {
      await markBooks([{ seriesKey: seriesKey, position: seriesBook.position, title: seriesBook.title, read: true }]);
      openBookSheet(seriesKey, position);
    };
  }
  const markUnread = document.getElementById("bookMarkUnread");
  if (markUnread) {
    markUnread.onclick = async function () {
      await markBooks([{ seriesKey: seriesKey, position: seriesBook.position, title: seriesBook.title, read: false }]);
      openBookSheet(seriesKey, position);
    };
  }
  const readThrough = document.getElementById("bookReadThrough");
  if (readThrough) {
    readThrough.onclick = async function () {
      const marks = seriesRecord.books.filter(function (candidate) {
        return Number(candidate.position) < Number(seriesBook.position) && bookStatus(seriesRecord, candidate, index).status === "unread";
      }).map(function (candidate) {
        return { seriesKey: seriesKey, position: candidate.position, title: candidate.title, read: true };
      });
      await markBooks(marks);
      openBookSheet(seriesKey, position);
    };
  }
}

/* ---------- Book order: by number, publication date or story timeline ---------- */

function releaseSortKey(releaseDate) {
  return releaseDate || "9999-12-31";
}

// The world's story-timeline reading order, when Hardcover has one (like "Valdemar (Chronological)").
function timelineOrder(worldRecord) {
  const orders = (worldRecord.structure && worldRecord.structure.readingOrders) || [];
  return orders.find(function (order) {
    return /chrono|timeline|internal|story order/i.test(order.name);
  }) || null;
}

// Each series (or world) keeps its own order: "number", "publication" or "timeline".
function seriesOrder(seriesKey) {
  const chosen = (state.preferences.seriesOrders || {})[seriesKey];
  return ["number", "publication", "timeline"].includes(chosen) ? chosen : "number";
}

// The books of a series in the reader's chosen order for that series.
function orderedSeriesBooks(seriesRecord) {
  if (seriesOrder(seriesRecord.seriesKey) !== "publication") {
    return seriesRecord.books;
  }
  return seriesRecord.books.slice().sort(function (firstBook, secondBook) {
    return releaseSortKey(firstBook.releaseDate).localeCompare(releaseSortKey(secondBook.releaseDate)) || Number(firstBook.position) - Number(secondBook.position);
  });
}

function bookOrderSwitchHtml(options, seriesKey, label) {
  let buttons = "";
  const current = seriesOrder(seriesKey);
  options.forEach(function (option) {
    const selected = current === option.value;
    buttons = buttons + '<button class="format-option' + (selected ? " selected" : "") + '" data-book-order="' + option.value + '" aria-pressed="' + selected + '">' + option.label + "</button>";
  });
  const groupLabel = label || "Sort this series by";
  return '<div class="format-switch book-order" role="group" aria-label="' + groupLabel + '"><span class="format-label">' + groupLabel + "</span>" + buttons + "</div>";
}

function wireBookOrderSwitch(seriesKey, reopen) {
  sheet.querySelectorAll("[data-book-order]").forEach(function (button) {
    button.onclick = function () {
      const orders = Object.assign({}, state.preferences.seriesOrders || {});
      orders[seriesKey] = button.dataset.bookOrder;
      state.preferences.seriesOrders = orders;
      savePreference("seriesOrders", orders);
      render();
      reopen();
      const sameButton = sheet.querySelector('[data-book-order="' + button.dataset.bookOrder + '"]');
      if (sameButton) {
        sameButton.focus();
      }
    };
  });
}

/* ---------- A world, split into its series ---------- */

function isWorldKey(seriesKey) {
  const record = state.series[seriesKey];
  if (record && record.isUniverse) {
    return true;
  }
  return Object.values(state.series).some(function (seriesRecord) {
    return seriesRecord.universeKey === seriesKey;
  });
}

async function openWorldSheet(worldKey) {
  let worldRecord = state.series[worldKey];
  if (!worldRecord) {
    return;
  }
  if (!worldRecord.structure || !worldRecord.language) {
    openSheet(
      "<h3>" + escapeHtml(worldDisplayName(worldRecord.name)) + "</h3>" +
      '<p class="note" role="status">Sorting ' + worldRecord.books.length + " books into their series. This takes a few seconds the first time.</p>"
    );
    try {
      const result = await api("world-structure", { method: "POST", body: { worldKey: worldKey } });
      if (result.world) {
        worldRecord = Object.assign(worldRecord, {
          structure: result.world.structure,
          books: result.world.books || worldRecord.books,
          language: result.world.language,
          releasedPositionCache: null
        });
        state.series[worldKey] = worldRecord;
      }
    } catch (error) {
      // Fall through: the plain list below still works.
    }
    if (!scrim.classList.contains("open")) {
      return;
    }
  }
  const index = readerBookIndex();
  const look = seriesLook(worldKey);
  const bookByPosition = {};
  worldRecord.books.forEach(function (worldBook) {
    bookByPosition[worldBook.position] = worldBook;
  });
  let totalRead = 0;
  worldRecord.books.forEach(function (worldBook) {
    if (bookStatus(worldRecord, worldBook, index).status === "read") {
      totalRead = totalRead + 1;
    }
  });
  const rowHtml = function (entry) {
    const worldBook = bookByPosition[entry.worldPosition];
    if (!worldBook) {
      return "";
    }
    const result = bookStatus(worldRecord, worldBook, index);
    const label = result.status === "read" ? "Read" : result.status === "upcoming" ? (worldBook.releaseDate ? "Coming " + formatDate(worldBook.releaseDate) : "Announced") : "Not read yet";
    return (
      '<li class="world-book ' + result.status + '"><button class="world-book-open" data-world-book="' + escapeHtml(worldBook.position) + '">' +
      '<span class="world-book-number">Book ' + escapeHtml(entry.position) + "</span>" +
      '<span class="world-book-title">' + escapeHtml(worldBook.title) +
      (listenedTo(result.ownBook) ? ' <span class="format-tag">' + HEADPHONES_ICON + "Audiobook</span>" : "") + "</span>" +
      '<span class="book-status ' + result.status + '">' + label + "</span></button></li>"
    );
  };
  const timeline = timelineOrder(worldRecord);
  const worldOrder = seriesOrder(worldKey) === "timeline" && !timeline ? "publication" : seriesOrder(worldKey);
  // A series inside the world can have its own order; otherwise it follows the world's order.
  const orderForSection = function (seriesKey) {
    const saved = seriesKey ? (state.preferences.seriesOrders || {})[seriesKey] : null;
    const chosen = ["number", "publication", "timeline"].includes(saved) ? saved : worldOrder;
    return chosen === "timeline" && !timeline ? "publication" : chosen;
  };
  const entrySortKey = function (entry, order) {
    const sortBy = order || worldOrder;
    const worldBook = bookByPosition[entry.worldPosition] || {};
    if (sortBy === "publication") {
      return releaseSortKey(worldBook.releaseDate) + "|" + String(entry.worldPosition).padStart(5, "0");
    }
    if (sortBy === "timeline" && timeline) {
      const timelinePosition = timeline.positions[entry.worldPosition];
      return String(timelinePosition === undefined ? 99999 : timelinePosition).padStart(5, "0");
    }
    return String(entry.position).padStart(5, "0");
  };
  const sortEntries = function (entries, order) {
    return entries.slice().sort(function (firstEntry, secondEntry) {
      return entrySortKey(firstEntry, order).localeCompare(entrySortKey(secondEntry, order));
    });
  };
  const sectionOrderOptions = [{ value: "number", label: "Book number" }, { value: "publication", label: "Publication date" }].concat(timeline ? [{ value: "timeline", label: "Story timeline" }] : []);
  const sectionOrderSwitchHtml = function (seriesKey, seriesName) {
    const current = orderForSection(seriesKey);
    let buttons = "";
    sectionOrderOptions.forEach(function (option) {
      const selected = current === option.value;
      buttons = buttons + '<button class="format-option' + (selected ? " selected" : "") + '" data-section-order="' + option.value + '" data-section-key="' + escapeHtml(seriesKey) + '" aria-pressed="' + selected + '">' + option.label + "</button>";
    });
    return '<div class="format-switch book-order section-order" role="group" aria-label="Sort ' + escapeHtml(seriesName) + ' by"><span class="format-label">Sort this series by</span>' + buttons + "</div>";
  };
  const sectionHtml = function (name, unsortedEntries, seriesKey) {
    const entries = sortEntries(unsortedEntries, orderForSection(seriesKey));
    let readCount = 0;
    let rows = "";
    entries.forEach(function (entry) {
      const worldBook = bookByPosition[entry.worldPosition];
      if (worldBook && bookStatus(worldRecord, worldBook, index).status === "read") {
        readCount = readCount + 1;
      }
      rows = rows + rowHtml(entry);
    });
    const started = readCount > 0;
    const keepOpen = seriesKey && (openWorldSheet.openSections || []).includes(seriesKey);
    const progress = readCount === entries.length ? "All " + entries.length + " read" : started ? readCount + " of " + entries.length + " read" : "Not started · " + entries.length + " books";
    return (
      '<details class="world-series"' + (started || keepOpen ? " open" : "") + (seriesKey ? ' data-series-key="' + escapeHtml(seriesKey) + '"' : "") + ">" +
      '<summary><span class="world-series-name">' + escapeHtml(name) + '</span><span class="world-series-meta">' + progress + "</span></summary>" +
      (seriesKey && state.series[seriesKey] && !state.series[seriesKey].isUniverse ? '<button class="link-button world-series-open" data-open-subseries="' + escapeHtml(seriesKey) + '">Open this series</button>' : "") +
      (seriesKey && entries.length > 1 ? sectionOrderSwitchHtml(seriesKey, name) : "") +
      '<ul class="world-books">' + rows + "</ul></details>"
    );
  };
  let sections = "";
  const structure = worldRecord.structure;
  if (structure && structure.series && structure.series.length) {
    // Series come in the order of their first book (by publication or timeline).
    const orderedSeries = structure.series.slice().sort(function (firstGroup, secondGroup) {
      const firstKey = sortEntries(firstGroup.books)[0];
      const secondKey = sortEntries(secondGroup.books)[0];
      const keyFor = function (entry) {
        return worldOrder === "number" ? String(entry.worldPosition).padStart(5, "0") : entrySortKey(entry);
      };
      return keyFor(firstKey).localeCompare(keyFor(secondKey));
    });
    orderedSeries.forEach(function (group) {
      sections = sections + sectionHtml(group.name, group.books, group.seriesKey);
    });
    if (structure.otherBooks && structure.otherBooks.length) {
      sections = sections + sectionHtml("Other books in this world", structure.otherBooks, null);
    }
  } else {
    sections = sectionHtml("All books, in reading order", worldRecord.books.map(function (worldBook) {
      return { position: worldBook.position, worldPosition: worldBook.position };
    }), null);
  }
  const seriesCount = structure && structure.series ? structure.series.length : 0;
  const readPercent = worldRecord.books.length ? Math.round((totalRead / worldRecord.books.length) * 100) : 0;
  openSheet(
    '<div class="series-hero tone-' + look.tone + '">' +
    '<span class="book-eyebrow">A world of ' + (seriesCount ? seriesCount + " series · " : "") + worldRecord.books.length + " books</span>" +
    '<h3 class="book-title">' + escapeHtml(worldDisplayName(worldRecord.name)) + "</h3>" +
    '<div class="book-author">' + escapeHtml(worldRecord.author || "") + "</div>" +
    '<div class="series-progress"><div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + readPercent + '" aria-label="Read ' + totalRead + " of " + worldRecord.books.length + '"><div style="width:' + readPercent + '%"></div></div>' +
    '<span class="progress-label">' + totalRead + " of " + worldRecord.books.length + " read</span></div>" +
    "</div>" +
    bookOrderSwitchHtml([{ value: "number", label: "Book number" }, { value: "publication", label: "Publication date" }].concat(timeline ? [{ value: "timeline", label: "Story timeline" }] : []), worldKey, "Sort this world by") +
    '<p class="note">This sets the order of the series and their books. Open a series to sort it its own way.</p>' +
    (timeline && worldOrder === "timeline" ? '<p class="note">Timeline order follows Hardcover\'s list "' + escapeHtml(timeline.name) + '".</p>' : "") +
    '<p class="note">Series you\'ve started are open. Tap any other series to see its books.</p>' +
    sections +
    '<div class="button-row" style="justify-content:flex-start"><button class="secondary" id="worldFlatList">See all books in one list</button><button class="secondary" id="sheetClose">Done</button></div>'
  );
  document.getElementById("sheetClose").onclick = closeSheet;
  wireBookOrderSwitch(worldKey, function () {
    openWorldSheet(worldKey);
  });
  openWorldSheet.openSections = [];
  sheet.querySelectorAll("[data-section-order]").forEach(function (button) {
    button.onclick = function () {
      const seriesKey = button.dataset.sectionKey;
      const orders = Object.assign({}, state.preferences.seriesOrders || {});
      orders[seriesKey] = button.dataset.sectionOrder;
      state.preferences.seriesOrders = orders;
      savePreference("seriesOrders", orders);
      // Keep the series the reader had open still open after the sheet redraws.
      openWorldSheet.openSections = Array.from(sheet.querySelectorAll("details.world-series[open][data-series-key]")).map(function (details) {
        return details.dataset.seriesKey;
      });
      render();
      openWorldSheet(worldKey).then(function () {
        const sameButton = sheet.querySelector('[data-section-key="' + seriesKey + '"][data-section-order="' + button.dataset.sectionOrder + '"]');
        if (sameButton) {
          sameButton.focus();
        }
      });
    };
  });
  document.getElementById("worldFlatList").onclick = function () {
    openSeriesSheet.flatWorld = true;
    openSeriesSheet(worldKey);
    openSeriesSheet.flatWorld = false;
  };
  sheet.querySelectorAll("[data-world-book]").forEach(function (button) {
    button.onclick = function () {
      openBookSheet(worldKey, button.dataset.worldBook);
    };
  });
  sheet.querySelectorAll("[data-open-subseries]").forEach(function (button) {
    button.onclick = function () {
      openSeriesSheet.flatWorld = true;
      openSeriesSheet(button.dataset.openSubseries);
      openSeriesSheet.flatWorld = false;
    };
  });
}

function openSeriesSheet(seriesKey, focusPosition) {
  const seriesRecord = state.series[seriesKey];
  if (!seriesRecord) {
    return;
  }
  if (isWorldKey(seriesKey) && !openSeriesSheet.flatWorld) {
    openWorldSheet(seriesKey);
    return;
  }
  const index = readerBookIndex();
  const summary = seriesSummary(seriesRecord, index);
  const look = seriesLook(seriesKey);
  let rows = "";
  const orderedBooks = orderedSeriesBooks(seriesRecord);
  orderedBooks.forEach(function (seriesBook) {
    const result = bookStatus(seriesRecord, seriesBook, index);
    const label =
      result.status === "read" ? "Read"
        : result.status === "upcoming" ? (seriesBook.releaseDate ? "Coming " + formatDate(seriesBook.releaseDate) : "Announced, date not set")
        : "Not read yet";
    const focused = focusPosition !== undefined && String(seriesBook.position) === String(focusPosition);
    const coverUrl = bookCoverUrl(result.ownBook, seriesBook);
    const thumbnail = coverUrl
      ? '<img class="row-cover" src="' + escapeHtml(coverUrl) + '" alt="" loading="lazy" data-placeholder-tone="' + look.tone + '" data-placeholder-class="row-cover row-spine ' + result.status + '">'
      : '<span class="row-cover row-spine tone-' + look.tone + " " + result.status + '" aria-hidden="true"></span>';
    const markButton = result.status === "read"
      ? '<button class="mark-button" data-mark="' + escapeHtml(seriesBook.position) + '" data-mark-read="false">Mark not read</button>'
      : result.status === "unread"
        ? '<button class="mark-button" data-mark="' + escapeHtml(seriesBook.position) + '" data-mark-read="true">Mark read</button>' +
          (hasUnreadBefore(seriesRecord, seriesBook, index) ? '<button class="mark-button" data-mark-through="' + escapeHtml(seriesBook.position) + '">Mark books before this as read</button>' : "")
        : "";
    rows =
      rows +
      '<li class="series-row ' + result.status + (focused ? " focused" : "") + '">' +
      '<button class="row-open" data-open-book="' + escapeHtml(seriesBook.position) + '">' +
      thumbnail +
      '<span class="row-text"><span class="row-position">Book ' + escapeHtml(seriesBook.position) + "</span>" +
      '<span class="row-title">' + escapeHtml(seriesBook.title) + "</span>" +
      (listenedTo(result.ownBook) ? '<span class="format-tag">' + HEADPHONES_ICON + "Audiobook</span>" : "") +
      (seriesBook.releaseDate ? '<span class="row-year">' + escapeHtml(seriesBook.releaseDate.slice(0, 4)) + "</span>" : "") +
      "</span></button>" +
      '<span class="row-side"><span class="book-status ' + result.status + '">' + escapeHtml(label) + (result.manual ? " (you)" : "") + "</span>" +
      '<span class="mark-row">' + markButton + "</span></span></li>";
  });
  const currentState = state.seriesStates[seriesKey] || "watching";
  // Actions, worded as what each button does, with the series' current state said in a sentence.
  const stateSentences = {
    watching: "You're watching this series. It's on your shelves and you'll get alerts about new books.",
    muted: "Alerts are off for this series. It stays on your shelves.",
    archived: "This series is in your archive. It's off your shelves and won't send alerts. Remove it from the archive to put it back."
  };
  const stateActions = {
    watching: [{ state: "muted", label: "Turn off alerts" }, { state: "archived", label: "Archive series" }],
    muted: [{ state: "watching", label: "Turn on alerts" }, { state: "archived", label: "Archive series" }],
    archived: [{ state: "watching", label: "Remove from archive" }]
  };
  const stateButtons = stateActions[currentState].map(function (action) {
    return '<button class="secondary" data-set-state="' + action.state + '">' + action.label + "</button>";
  }).join("");
  const today = todayIso();
  const releasedUnread = seriesRecord.books.filter(function (seriesBook) {
    return bookStatus(seriesRecord, seriesBook, index).status === "unread" && (!seriesBook.releaseDate || seriesBook.releaseDate <= today);
  });
  const finishedByYou = typeof state.seriesFinished[seriesKey] === "boolean";
  const seriesActions =
    '<p class="note" style="margin-top:0">' + stateSentences[currentState] + "</p>" +
    '<div class="action-list">' +
    (releasedUnread.length ? '<button class="secondary" id="markAllRead">Mark all ' + releasedUnread.length + " unread books as read</button>" : "") +
    (isSeriesFinished(seriesRecord)
      ? '<button class="secondary" data-set-finished="false">Mark as ongoing (more books coming)</button>'
      : '<button class="secondary" data-set-finished="true">Mark series as finished</button>') +
    (finishedByYou ? '<button class="secondary" data-set-finished="reset">Use Hardcover\'s finished status</button>' : "") +
    stateButtons +
    "</div>";
  const readPercent = seriesRecord.books.length ? Math.round((summary.readCount / seriesRecord.books.length) * 100) : 0;
  const genres = (seriesRecord.genres || []).map(function (genre) {
    return '<span class="genre-chip">' + escapeHtml(genre) + "</span>";
  }).join("");
  let pills = "";
  if (summary.unreadCount) {
    pills = pills + '<span class="book-status unread">' + summary.unreadCount + " to read now</span>";
  }
  if (summary.upcomingCount) {
    pills = pills + '<span class="book-status upcoming">' + summary.upcomingCount + " coming</span>";
  }
  if (!summary.unreadCount && !summary.upcomingCount) {
    pills = '<span class="book-status read">' + (isSeriesFinished(seriesRecord) ? "Finished" : "Caught up") + "</span>";
  }
  openSheet(
    '<div class="series-hero tone-' + look.tone + '">' +
    '<span class="book-eyebrow">' + (isSeriesFinished(seriesRecord) ? "Complete series" : "Ongoing series") +
    (typeof state.seriesFinished[seriesKey] === "boolean" ? " (set by you)" : "") + " &middot; " + seriesRecord.books.length + " books</span>" +
    '<h3 class="book-title">' + escapeHtml(seriesRecord.name) + "</h3>" +
    '<div class="book-author">' + escapeHtml(seriesRecord.author || "") + "</div>" +
    '<div class="series-progress"><div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + readPercent + '" aria-label="Read ' + summary.readCount + " of " + seriesRecord.books.length + '"><div style="width:' + readPercent + '%"></div></div>' +
    '<span class="progress-label">' + summary.readCount + " of " + seriesRecord.books.length + " read</span></div>" +
    '<div class="pill-row">' + pills + "</div>" +
    (genres ? '<div class="genre-chips">' + genres + "</div>" : "") +
    "</div>" +
    (seriesRecord.universeKey && state.series[seriesRecord.universeKey]
      ? '<p class="note">Part of <a href="#" data-open-world="' + escapeHtml(seriesRecord.universeKey) + '">' + escapeHtml(seriesRecord.universeName || state.series[seriesRecord.universeKey].name) + "</a>, a world of several series. Tap it for the full reading order.</p>"
      : "") +
    bookOrderSwitchHtml([{ value: "number", label: "Book number" }, { value: "publication", label: "Publication date" }], seriesKey) +
    '<ul class="series-rows">' + rows + "</ul>" +
    "<h4>Series actions</h4>" +
    seriesActions +
    '<div class="button-row" style="justify-content:flex-start"><button class="secondary" id="sheetClose">Done</button></div>'
  );
  wireBookOrderSwitch(seriesKey, function () {
    openSeriesSheet(seriesKey, focusPosition);
  });
  sheet.querySelectorAll("[data-open-book]").forEach(function (button) {
    button.onclick = function () {
      openBookSheet(seriesKey, button.dataset.openBook);
    };
  });
  const focusedRow = sheet.querySelector(".series-row.focused");
  if (focusedRow) {
    focusedRow.scrollIntoView({ block: "center" });
  }
  document.getElementById("sheetClose").onclick = closeSheet;
  sheet.querySelectorAll("[data-open-world]").forEach(function (worldLink) {
    worldLink.onclick = function (event) {
      event.preventDefault();
      openSeriesSheet(worldLink.dataset.openWorld);
    };
  });
  sheet.querySelectorAll("[data-mark]").forEach(function (button) {
    button.onclick = async function () {
      const seriesBook = seriesRecord.books.find(function (candidate) {
        return String(candidate.position) === button.dataset.mark;
      });
      await markBooks([{ seriesKey: seriesKey, position: seriesBook.position, title: seriesBook.title, read: button.dataset.markRead === "true" }]);
      openSeriesSheet(seriesKey, focusPosition);
    };
  });
  sheet.querySelectorAll("[data-mark-through]").forEach(function (button) {
    button.onclick = async function () {
      const throughPosition = Number(button.dataset.markThrough);
      const marks = seriesRecord.books.filter(function (seriesBook) {
        return Number(seriesBook.position) < throughPosition && bookStatus(seriesRecord, seriesBook, index).status === "unread";
      }).map(function (seriesBook) {
        return { seriesKey: seriesKey, position: seriesBook.position, title: seriesBook.title, read: true };
      });
      await markBooks(marks);
      openSeriesSheet(seriesKey, focusPosition);
    };
  });
  sheet.querySelectorAll("[data-set-finished]").forEach(function (button) {
    button.onclick = async function () {
      const choice = button.dataset.setFinished;
      try {
        const result = await api("series-state", { method: "POST", body: { seriesKey: seriesKey, finished: choice === "reset" ? null : choice === "true" } });
        state.seriesFinished = result.seriesFinished || {};
        showToast(choice === "true" ? "Marked finished" : choice === "false" ? "Marked ongoing" : "Back to Hardcover's status");
        render();
        openSeriesSheet(seriesKey, focusPosition);
      } catch (error) {
        showToast(error.message);
      }
    };
  });
  sheet.querySelectorAll("[data-set-state]").forEach(function (button) {
    button.onclick = async function () {
      await setSeriesState(seriesKey, button.dataset.setState);
      openSeriesSheet(seriesKey, focusPosition);
    };
  });
  const markAllRead = document.getElementById("markAllRead");
  if (markAllRead) {
    markAllRead.onclick = async function () {
      await markBooks(releasedUnread.map(function (seriesBook) {
        return { seriesKey: seriesKey, position: seriesBook.position, title: seriesBook.title, read: true };
      }));
      openSeriesSheet(seriesKey, focusPosition);
    };
  }
}

// Saves how you read a book. The shelves update right away; the save happens in the background.
async function setBookFormat(seriesKey, seriesBook, format) {
  const markKey = seriesKey + "#" + seriesBook.position;
  const previousMarks = state.formatMarks;
  const nextMarks = Object.assign({}, state.formatMarks);
  if (format) {
    nextMarks[markKey] = { format: format, title: seriesBook.title, markedAt: new Date().toISOString() };
  } else {
    delete nextMarks[markKey];
  }
  state.formatMarks = nextMarks;
  render();
  try {
    const result = await api("book-format", { method: "POST", body: { seriesKey: seriesKey, position: seriesBook.position, title: seriesBook.title, format: format } });
    state.formatMarks = result.formatMarks || state.formatMarks;
    showToast(format ? "Saved: " + (format === "audiobook" ? "audiobook" : format === "ebook" ? "ebook" : "print") : "Choice cleared");
  } catch (error) {
    state.formatMarks = previousMarks;
    render();
    showToast(error.message);
  }
}

async function markBooks(marks) {
  if (!marks.length) {
    return;
  }
  try {
    const result = await api("mark-read", { method: "POST", body: { marks: marks } });
    state.manualMarks = result.manualMarks || state.manualMarks;
    showToast(marks.length === 1 ? (marks[0].read ? "Marked read" : "Marked not read") : "Marked " + marks.length + " books read");
    render();
  } catch (error) {
    showToast(error.message);
  }
}

async function setSeriesState(seriesKey, newState) {
  const previousState = state.seriesStates[seriesKey];
  state.seriesStates[seriesKey] = newState;
  render();
  try {
    await api("series-state", { method: "POST", body: { seriesKey: seriesKey, state: newState } });
    const name = state.series[seriesKey] ? state.series[seriesKey].name : "Series";
    showToast(name + ": " + newState);
  } catch (error) {
    state.seriesStates[seriesKey] = previousState;
    render();
    showToast(error.message);
  }
}

function openImportSheet() {
  openSheet(
    "<h3>Add or update books</h3>" +
    '<div class="sub">Import from Libby, Goodreads or StoryGraph, as often as you like. Each import only adds what\'s new: books you already have are merged, and your marks, archive and other choices are never changed.</div>' +
    '<p class="note" style="margin-top:0">Download your export file from the app first. <a href="/help.html#import" target="_blank" rel="noopener">Step-by-step instructions for each app</a>.</p>' +
    '<div class="import-sources">' +
    '<button class="import-source" data-import-source="libby" data-accept=".json,application/json"><strong>Import from Libby</strong><span>The Data (JSON) file from Libby\'s timeline</span></button>' +
    '<button class="import-source" data-import-source="goodreads" data-accept=".csv,text/csv"><strong>Import from Goodreads</strong><span>The CSV file from Goodreads\' Import and export page</span></button>' +
    '<button class="import-source" data-import-source="storygraph" data-accept=".csv,text/csv"><strong>Import from StoryGraph</strong><span>The CSV file from StoryGraph\'s Manage account page</span></button>' +
    "</div>" +
    '<label class="file-drop"><input type="file" id="fileInput" accept=".json,.csv,.html,application/json,text/csv,text/html">' +
    '<strong>Or drag any of those files here</strong><br><span style="font-size:12px">Libby: the Data (JSON) export. Goodreads or StoryGraph: their CSV export.</span></label>' +
    '<div class="progress" id="progressBar"><div></div></div>' +
    '<div class="status-line" id="statusLine"></div>' +
    '<p class="note">Back up your Sequel Keeper library in <button class="link-button" id="openSettingsFromImport">Settings</button>.</p>' +
    '<div class="button-row" style="justify-content:flex-start"><button class="secondary" id="sheetClose">Done</button></div>'
  );
  document.getElementById("sheetClose").onclick = closeSheet;
  document.getElementById("openSettingsFromImport").onclick = function () {
    openSettingsSheet();
  };
  // Each source button opens the file picker showing that app's kind of file. The file itself
  // decides how it's read, so picking the "wrong" button still imports correctly.
  sheet.querySelectorAll("[data-import-source]").forEach(function (button) {
    button.onclick = function () {
      const fileInput = document.getElementById("fileInput");
      fileInput.accept = button.dataset.accept;
      fileInput.click();
      fileInput.accept = ".json,.csv,.html,application/json,text/csv,text/html";
    };
  });
  document.getElementById("fileInput").onchange = async function (event) {
    const file = event.target.files[0];
    if (!file) {
      return;
    }
    await importFile(file);
  };
  // Drag a CSV or JSON export onto the box to import it.
  const dropZone = document.querySelector(".file-drop");
  ["dragenter", "dragover"].forEach(function (eventName) {
    dropZone.addEventListener(eventName, function (event) {
      event.preventDefault();
      dropZone.classList.add("dragging");
    });
  });
  ["dragleave", "dragend"].forEach(function (eventName) {
    dropZone.addEventListener(eventName, function () {
      dropZone.classList.remove("dragging");
    });
  });
  dropZone.addEventListener("drop", async function (event) {
    event.preventDefault();
    dropZone.classList.remove("dragging");
    const file = event.dataTransfer && event.dataTransfer.files[0];
    if (file) {
      await importFile(file);
    }
  });
}

/* ---------- Settings ---------- */

function notificationPreferences() {
  const saved = state.preferences.notifications || {};
  return {
    email: saved.email !== false,
    announced: saved.announced !== false,
    released: saved.released !== false,
    dateChanged: saved.dateChanged === true,
    frequency: saved.frequency || "weekly"
  };
}

function radioGroupHtml(name, legend, options, selectedValue) {
  let html = '<fieldset class="choice-group"><legend>' + legend + "</legend>";
  options.forEach(function (option) {
    html =
      html +
      '<label class="choice' + (option.disabled ? " unavailable" : "") + '"><input type="radio" name="' + name + '" value="' + option.value + '"' + (option.value === selectedValue ? " checked" : "") + (option.disabled ? " disabled" : "") + "> " + option.label +
      (option.note ? ' <span class="choice-note">' + option.note + "</span>" : "") + "</label>";
  });
  return html + "</fieldset>";
}

function openSettingsSheet() {
  const notifications = notificationPreferences();
  const isDark = document.documentElement.dataset.theme === "dark";
  let sizeOptions = "";
  shelfSizes().forEach(function (option) {
    sizeOptions = sizeOptions + '<option value="' + option.value + '"' + (state.shelfSize === option.value ? " selected" : "") + ">" + option.label + "</option>";
  });
  openSheet(
    "<h3>Settings</h3>" +
    '<div class="sub">Saved to your account, so they follow you to any device.</div>' +

    '<section class="settings-section"><h4>Appearance</h4>' +
    radioGroupHtml("colorMode", "Color mode", [{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }], isDark ? "dark" : "light") +
    radioGroupHtml("settingsLayout", "Show my series as", [{ value: "shelf", label: "Shelves" }, { value: "list", label: "A list" }], state.layout) +
    '<label class="field-label" for="settingsSize">Book size on shelves</label><select id="settingsSize">' + sizeOptions + "</select>" +
    "</section>" +

    '<section class="settings-section"><h4>Your libraries</h4>' +
    '<p class="note" style="margin-top:0">The short name Libby uses for each library, so "Find in Libby" searches there. Open your library on libbyapp.com and copy the word after <strong>/library/</strong>, like <strong>nypl</strong>. Separate libraries with commas; the first one is searched.</p>' +
    '<div class="button-row" style="justify-content:flex-start;margin-top:8px"><label class="visually-hidden" for="libraryInput">Libby libraries</label><input id="libraryInput" class="text-input" placeholder="nypl" value="' + escapeHtml(state.libraries.join(", ")) + '"><button class="secondary" id="saveLibraries">Save</button></div>' +
    "</section>" +

    '<section class="settings-section"><h4>Add books</h4>' +
    '<p class="note" style="margin-top:0">Import from Libby, Goodreads or StoryGraph any time. You can also use the Add books button at the top.</p>' +
    '<div class="button-row" style="justify-content:flex-start;margin-top:8px"><button class="secondary" id="settingsImport">Import books</button></div>' +
    "</section>" +

    '<section class="settings-section">' + linkSettingsHtml() + "</section>" +

    '<section class="settings-section"><h4>Notifications</h4>' +
    '<p class="note" style="margin-top:0">Email alerts are being built. Your choices are saved now and used as soon as they start, sent to the email you sign in with.</p>' +
    '<p class="note">Series with alerts turned off never send any. Turn alerts off or on from a series page.</p>' +
    '<label class="choice"><input type="checkbox" id="notifyEmail"' + (notifications.email ? " checked" : "") + "> Email me about series I'm watching</label>" +
    '<fieldset class="choice-group"><legend>Tell me when</legend>' +
    '<label class="choice"><input type="checkbox" id="notifyAnnounced"' + (notifications.announced ? " checked" : "") + "> A new book is announced</label>" +
    '<label class="choice"><input type="checkbox" id="notifyReleased"' + (notifications.released ? " checked" : "") + "> A book comes out</label>" +
    '<label class="choice"><input type="checkbox" id="notifyDateChanged"' + (notifications.dateChanged ? " checked" : "") + "> A release date changes</label>" +
    "</fieldset>" +
    // Only the weekly summary is available for now; "As it happens" is shown so readers know it's coming.
    radioGroupHtml("notifyFrequency", "How often", [{ value: "immediately", label: "As it happens", disabled: true, note: "(coming later)" }, { value: "weekly", label: "Weekly summary", note: "(the only option for now)" }], "weekly") +
    "</section>" +

    '<section class="settings-section"><h4>Series updates</h4>' +
    '<p class="note" style="margin-top:0">Sequel Keeper checks your series for new books on its own. Update now to get the latest titles, covers and release dates for all your series right away. Hardcover only allows so many lookups a minute, so a big library can take a while. You can keep using the app, but keep this page open.</p>' +
    '<div class="button-row" style="justify-content:flex-start;margin-top:8px"><button class="secondary" id="refreshSeries">' + (refreshRun.running ? "Stop updating" : "Update all my series now") + "</button></div>" +
    '<div class="status-line" id="refreshStatus" role="status" aria-live="polite">' + escapeHtml(refreshRun.message || "") + "</div>" +
    "</section>" +

    '<section class="settings-section"><h4>Your account</h4>' +
    '<p class="note" style="margin-top:0">Signed in as ' + escapeHtml(state.user && state.user.email ? state.user.email : "") + ".</p>" +
    '<div class="button-row" style="justify-content:flex-start;margin-top:8px"><button class="secondary" id="settingsSignOut">Sign out</button></div>' +
    "</section>" +

    '<section class="settings-section"><h4>Your data</h4>' +
    '<p class="note" style="margin-top:0">Download a backup of your books, series and choices, then restore it here or on another copy of the app. Restoring adds to what\'s there and never overwrites choices you\'ve made.</p>' +
    '<div class="button-row" style="justify-content:flex-start;margin-top:8px"><button class="secondary" id="downloadBackup">Download a backup</button>' +
    '<label class="secondary" style="cursor:pointer">Restore from a backup<input type="file" id="restoreInput" accept=".json,application/json" class="visually-hidden"></label></div>' +
    '<div class="progress" id="progressBar"><div></div></div><div class="status-line" id="statusLine"></div>' +
    '<p class="note">Delete my data removes your books, marks and settings from Sequel Keeper for good. <a href="/privacy.html" target="_blank" rel="noopener">Privacy notice</a>.</p>' +
    '<div class="button-row" style="justify-content:flex-start;margin-top:4px"><button class="secondary danger" id="deleteAccount">Delete my data</button></div>' +
    "</section>" +

    '<div class="button-row" style="justify-content:flex-start"><button class="primary" id="sheetClose">Done</button></div>'
  );
  document.getElementById("sheetClose").onclick = closeSheet;
  document.getElementById("settingsImport").onclick = openImportSheet;
  document.getElementById("settingsSignOut").onclick = function () {
    closeSheet();
    document.getElementById("accountButton").click();
  };
  document.getElementById("refreshSeries").onclick = function () {
    if (refreshRun.running) {
      refreshRun.stopRequested = true;
      setRefreshMessage("Stopping after this batch...");
      return;
    }
    refreshAllSeries();
  };

  sheet.querySelectorAll('input[name="colorMode"]').forEach(function (radio) {
    radio.onchange = function () {
      setTheme(radio.value === "dark" ? "dark" : "teal-lilac");
    };
  });
  sheet.querySelectorAll('input[name="settingsLayout"]').forEach(function (radio) {
    radio.onchange = function () {
      state.layout = radio.value;
      savePreference("layout", state.layout);
      try {
        localStorage.setItem("layout", state.layout);
      } catch (error) {
        // The account copy is enough.
      }
      render();
    };
  });
  document.getElementById("settingsSize").onchange = function (event) {
    state.shelfSize = event.target.value;
    applyShelfSize();
    savePreference("shelfSize", state.shelfSize);
    render();
  };
  document.getElementById("saveLibraries").onclick = async function () {
    const libraryKeys = document.getElementById("libraryInput").value.split(",");
    const result = await api("settings", { method: "POST", body: { libraries: libraryKeys } });
    state.libraries = result.libraries;
    showToast(result.libraries.length ? "Libby will search " + result.libraries[0] : "Libraries cleared");
    render();
  };
  sheet.querySelectorAll("[data-link-choice]").forEach(function (checkbox) {
    checkbox.onchange = function () {
      const chosen = [];
      sheet.querySelectorAll("[data-link-choice]").forEach(function (box) {
        if (box.checked) {
          chosen.push(box.dataset.linkChoice);
        }
      });
      state.preferences.storeLinks = chosen;
      savePreference("storeLinks", chosen);
      showToast("Links updated");
    };
  });
  const saveNotifications = function () {
    const frequencyChoice = sheet.querySelector('input[name="notifyFrequency"]:checked');
    const choices = {
      email: document.getElementById("notifyEmail").checked,
      announced: document.getElementById("notifyAnnounced").checked,
      released: document.getElementById("notifyReleased").checked,
      dateChanged: document.getElementById("notifyDateChanged").checked,
      frequency: frequencyChoice ? frequencyChoice.value : "weekly"
    };
    state.preferences.notifications = choices;
    savePreference("notifications", choices);
    showToast("Notification settings saved");
  };
  ["notifyEmail", "notifyAnnounced", "notifyReleased", "notifyDateChanged"].forEach(function (elementId) {
    document.getElementById(elementId).onchange = saveNotifications;
  });
  sheet.querySelectorAll('input[name="notifyFrequency"]').forEach(function (radio) {
    radio.onchange = saveNotifications;
  });
  document.getElementById("downloadBackup").onclick = downloadBackup;
  document.getElementById("restoreInput").onchange = async function (event) {
    const file = event.target.files[0];
    if (file) {
      await restoreBackup(file);
    }
  };
  document.getElementById("deleteAccount").onclick = async function () {
    const typed = window.prompt("This deletes all your books, marks and settings. Type delete to confirm.");
    if (typed !== "delete") {
      return;
    }
    try {
      await api("delete-account", { method: "POST", body: { confirm: "delete" } });
      showToast("Your data was deleted");
      closeSheet();
      await loadLibrary();
    } catch (error) {
      showToast(error.message);
    }
  };
}


async function downloadBackup() {
  try {
    const backup = await api("export-data");
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
    const downloadLink = document.createElement("a");
    downloadLink.href = URL.createObjectURL(blob);
    downloadLink.download = "book-tracker-backup-" + new Date().toISOString().slice(0, 10) + ".json";
    document.body.appendChild(downloadLink);
    downloadLink.click();
    downloadLink.remove();
    setProgress(1, "Backup downloaded: " + backup.books.length + " books and " + Object.keys(backup.series).length + " series.");
  } catch (error) {
    setProgress(0, error.message);
  }
}

async function restoreBackup(file) {
  let backup;
  try {
    backup = JSON.parse(await file.text());
  } catch (error) {
    setProgress(0, "That file couldn't be read as a backup.");
    return;
  }
  try {
    setProgress(0.1, "Restoring your books...");
    // Big backups are saved over several calls; each one says how many series are left.
    let booksAdded = 0;
    let seriesAdded = 0;
    let result = { partial: true };
    const totalSeries = Object.keys(backup.series || {}).length || 1;
    // The first call sends the whole backup. Later calls send only the series still to save
    // (books and choices are already in), so each upload gets smaller and faster.
    let nextUpload = backup;
    for (let callCount = 0; result.partial && callCount < 60; callCount = callCount + 1) {
      result = await api("restore-data", { method: "POST", body: nextUpload });
      booksAdded = booksAdded + result.booksAdded;
      seriesAdded = seriesAdded + result.seriesAdded;
      if (result.partial) {
        const remainingSeries = Object.assign({}, nextUpload.series);
        (result.doneKeys || []).forEach(function (seriesKey) {
          delete remainingSeries[seriesKey];
        });
        nextUpload = { format: backup.format, version: backup.version, books: [], series: remainingSeries };
        setProgress(Math.max(0.1, 1 - result.seriesRemaining / totalSeries), "Restoring your series... " + result.seriesRemaining + " to go");
      }
    }
    setProgress(1, "Restored " + booksAdded + " new books and " + seriesAdded + " series (" + result.totalBooks + " books total).");
    showToast("Backup restored");
    await loadLibrary();
  } catch (error) {
    setProgress(0, error.message);
  }
}

function setProgress(fraction, message) {
  if (state.lookupRunning || (state.lookupStatus && fraction === 1)) {
    state.lookupStatus = { fraction: fraction, message: message, running: state.lookupRunning };
    updateLookupBanner();
  }
  const bar = document.querySelector("#progressBar > div");
  const line = document.getElementById("statusLine");
  if (bar) {
    bar.style.width = Math.round(fraction * 100) + "%";
  }
  if (line && message !== undefined) {
    line.textContent = message;
  }
}

async function importFile(file) {
  let parsed;
  try {
    parsed = parseReadingExport(await file.text());
  } catch (error) {
    setProgress(0, "That file couldn't be read. For Libby, upload the Data (JSON) export. For Goodreads or StoryGraph, upload their CSV export. See Help for the steps.");
    return;
  }
  if (parsed.error) {
    setProgress(0, parsed.error);
    return;
  }
  const sourceName = IMPORT_SOURCES[parsed.source] || "your app";
  if (!parsed.books.length) {
    setProgress(0, "No finished books were found in that " + sourceName + " file.");
    return;
  }
  setProgress(0.02, "Saving " + parsed.books.length + " finished books from " + sourceName + "...");
  try {
    const result = await api("import-books", { method: "POST", body: { books: parsed.books, libraries: parsed.libraries } });
    setProgress(0.05, sourceName + ": " + result.added + " new books added (" + result.total + " total). Finding series...");
    await loadLibrary();
    await runSeriesLookup();
  } catch (error) {
    setProgress(0, error.message);
  }
}

// A banner on the shelves while series are being found, so progress is visible after the
// import sheet is closed. Reloading the page picks the lookup back up automatically.
function lookupBannerHtml() {
  const status = state.lookupStatus;
  if (!status) {
    return "";
  }
  return (
    '<div class="lookup-banner' + (status.running ? "" : " done") + '" id="lookupBanner" role="status">' +
    '<div class="lookup-text">' + escapeHtml(status.message || "") +
    (status.running ? '<span class="lookup-hint">You can keep browsing. If you leave, it picks up where it stopped next time you open Sequel Keeper.</span>' : "") +
    "</div>" +
    '<div class="progress"><div style="width:' + Math.round((status.fraction || 0) * 100) + '%"></div></div>' +
    (status.running ? "" : '<button class="link-button" id="dismissLookup">Dismiss</button>') +
    "</div>"
  );
}

function updateLookupBanner() {
  const existing = document.getElementById("lookupBanner");
  if (existing) {
    existing.outerHTML = lookupBannerHtml();
  } else if (state.lookupStatus) {
    libraryElement.insertAdjacentHTML("afterbegin", lookupBannerHtml());
  }
  const dismissButton = document.getElementById("dismissLookup");
  if (dismissButton) {
    dismissButton.onclick = function () {
      state.lookupStatus = null;
      updateLookupBanner();
      const banner = document.getElementById("lookupBanner");
      if (banner) {
        banner.remove();
      }
    };
  }
}

async function runSeriesLookup() {
  if (state.lookupRunning) {
    return;
  }
  state.lookupRunning = true;
  setProgress(0.02, "Finding series for your books...");
  try {
    let remaining = state.books.filter(function (book) {
      return needsLookup(book);
    }).length;
    const startingCount = remaining || 1;
    while (remaining > 0) {
      const result = await api("find-series", { method: "POST" });
      remaining = result.remaining;
      const doneFraction = 1 - remaining / startingCount;
      setProgress(Math.max(0.05, doneFraction), "Finding series... " + remaining + " books to go");
      if (result.processed === 0) {
        setProgress(doneFraction, "Paused to stay within the book database's limits. Trying again shortly...");
        await wait(20000);
      } else {
        // Hardcover allows 60 requests a minute: wait about a second for each one this call used.
        await wait(Math.max(500, (result.hardcoverRequests || 0) * 1000));
      }
    }
    state.lookupRunning = false;
    setProgress(1, "Done: every book has been checked for its series. Your shelves are up to date.");
    await loadLibrary();
    showToast("Series lookup finished");
  } catch (error) {
    // Stop first, so the banner switches from "running" to a message with a Dismiss button.
    state.lookupRunning = false;
    const message = "Your books are saved, but finding their series didn't work this time (" + error.message + "). It will try again the next time you open Sequel Keeper.";
    state.lookupStatus = { fraction: 0, message: message, running: false };
    updateLookupBanner();
    setProgress(0, message);
  } finally {
    state.lookupRunning = false;
  }
}

/* ---------- Wiring ---------- */

document.querySelectorAll(".tab").forEach(function (tab) {
  tab.onclick = function () {
    state.view = tab.dataset.view;
    render();
  };
});
document.getElementById("openImport").onclick = openImportSheet;

function updateAccountRow() {
  document.getElementById("signedInAs").textContent = state.user ? state.user.email : "";
  document.getElementById("accountButton").textContent = state.user ? "Sign out" : "Sign in";
}

document.getElementById("accountButton").onclick = function () {
  if (state.user && state.user.localTest) {
    try {
      sessionStorage.setItem("localSignedOut", "yes");
    } catch (error) {
      // Private browsing without storage: the reload below still shows the shelves.
    }
    window.location.reload();
    return;
  }
  if (state.user) {
    identity.logout();
  } else {
    signIn();
  }
};

function wireIdentity() {
  identity.on("init", function (user) {
    state.user = user;
    if (user) {
      rememberVisitor("account");
    }
    updateAccountRow();
    render();
    if (user) {
      openLibrary();
    }
  });
  identity.on("login", function (user) {
    state.user = user;
    rememberVisitor("account");
    state.showAlphaForm = false;
    identity.close();
    updateAccountRow();
    openLibrary();
  });
  identity.on("error", function (error) {
    const message = String((error && error.message) || error || "");
    if (/not confirmed|invalid|no user|not found|signups not allowed/i.test(message)) {
      showToast("Can't sign in yet? Open your invite email from info@michellebrenner.com and choose your password first. If you haven't been invited, ask to join the alpha.");
    }
  });
  identity.on("logout", function () {
    state.user = null;
    state.books = [];
    state.series = {};
    updateAccountRow();
    render();
  });
}

// Loads the sign-in widget again if the first try was blocked. Gives up after a few seconds.
function loadIdentityWidget() {
  return new Promise(function (resolve) {
    const script = document.createElement("script");
    script.src = IDENTITY_WIDGET_URL;
    const timer = setTimeout(function () {
      resolve(window.netlifyIdentity || null);
    }, 6000);
    script.onload = function () {
      clearTimeout(timer);
      resolve(window.netlifyIdentity || null);
    };
    script.onerror = function () {
      clearTimeout(timer);
      resolve(null);
    };
    document.head.appendChild(script);
  });
}

// Used when the widget can't load: the page still works signed out, and Sign in explains why
// it can't open instead of throwing an error.
function identityStandIn() {
  return {
    on: function () {},
    init: function () {},
    close: function () {},
    logout: function () {},
    open: function () {
      showToast(IDENTITY_MISSING_MESSAGE);
    }
  };
}
// Loads the reader's library, then picks up any series lookup that was interrupted.
async function openLibrary() {
  try {
    await loadLibrary();
    if (state.books.some(needsLookup)) {
      runSeriesLookup();
    }
  } catch (error) {
    showToast(error.message);
  }
}

async function start() {
  const setupToken = takeSetupToken();
  if (setupToken) {
    state.setup = { token: setupToken, stage: "checking", email: "", error: "" };
    render();
    checkSetupLink();
  }
  const isLocal = ["localhost", "127.0.0.1"].includes(window.location.hostname);
  if (isLocal) {
    const session = await fetch("/api/local-session").then(function (response) {
      return response.json();
    }).catch(function () {
      return {};
    });
    if (session.localTest && localTestSignedOut()) {
      state.user = null;
      updateAccountRow();
      render();
      return;
    }
    if (session.localTest) {
      state.user = { email: session.email + " (local test)", localTest: true, jwt: async function () { return ""; } };
      rememberVisitor("account");
      updateAccountRow();
      render();
      openLibrary();
      return;
    }
  }
  if (!identity) {
    identity = await loadIdentityWidget();
  }
  if (!identity) {
    identity = identityStandIn();
    state.identityMissing = true;
    render();
    reportMissingIdentity();
  }
  wireIdentity();
  identity.init();
}

// Lets the problem log know sign-in was blocked for someone (once per visit).
function reportMissingIdentity() {
  fetch("/api/client-problem", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "script-error", message: "The sign-in widget didn't load (blocked or offline)", page: window.location.pathname, details: "", browser: navigator.userAgent })
  }).catch(function () {
    // Nowhere left to report it.
  });
}

start();
