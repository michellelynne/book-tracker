// A small made-up library for the browser tests. Every book, author and series here is invented.
// It covers: a series with read, unread and announced books (one read as an audiobook), a series
// whose name starts with "A", one starting with "The", a book marked read by hand, and a world
// split into two series with a story-timeline reading order.

const announcedYear = new Date().getFullYear() + 3;

// A plain colored cover, so list rows and name plates have an image without any network.
function coverImage(color) {
  const svg = "<svg xmlns='http://www.w3.org/2000/svg' width='60' height='90'><rect width='60' height='90' fill='" + color + "'/></svg>";
  return "data:image/svg+xml," + encodeURIComponent(svg);
}

export function buildFakeLibrary() {
  const worldBooks = [
    { position: 1, title: "The Gate at Dawn", releaseDate: "2010-03-01" },
    { position: 2, title: "Wardens of the Gate", releaseDate: "2011-03-01" },
    { position: 3, title: "The Last Warden", releaseDate: "2012-03-01" },
    { position: 4, title: "Tales Before the Gate", releaseDate: "2015-03-01" },
    { position: 5, title: "Older Tales", releaseDate: "2016-03-01" },
    { position: 6, title: "The First Tale", releaseDate: "2017-03-01" }
  ];
  return {
    books: [
      { key: "lantern-keeper-finch", title: "The Lantern Keeper", author: "Ada Finch", isbns: [], formats: ["ebook"], lastDate: "2024-03-05", coverUrl: coverImage("#2b4c6f"), link: { seriesKey: "hardcover-101", position: 1, version: 2 } },
      { key: "tide-ember-finch", title: "Tide and Ember", author: "Ada Finch", isbns: [], formats: ["audiobook"], lastDate: "2024-05-01", link: { seriesKey: "hardcover-101", position: 2, version: 2 } },
      { key: "harbor-one-ortiz", title: "Harbor Lights", author: "Ben Ortiz", isbns: [], formats: ["ebook"], lastDate: "2023-01-01", link: { seriesKey: "hardcover-102", position: 2, version: 2 } },
      { key: "zephyr-one-abbott", title: "Case of the Zephyr", author: "Zoe Abbott", isbns: [], formats: ["ebook"], lastDate: "2022-01-01", link: { seriesKey: "hardcover-103", position: 1, version: 2 } },
      { key: "gate-dawn-wells", title: "The Gate at Dawn", author: "Cara Wells", isbns: [], formats: ["ebook"], lastDate: "2021-01-01", link: { seriesKey: "hardcover-201", position: 1, version: 2, universeKey: "hardcover-200" } },
      { key: "tales-before-wells", title: "Tales Before the Gate", author: "Cara Wells", isbns: [], formats: ["ebook"], lastDate: "2021-02-01", link: { seriesKey: "hardcover-202", position: 1, version: 2, universeKey: "hardcover-200" } }
    ],
    libraries: ["examplecity"],
    seriesStates: { "hardcover-101": "watching", "hardcover-102": "watching", "hardcover-103": "watching", "hardcover-201": "watching", "hardcover-202": "watching" },
    // Book 1 of A Quiet Harbor was marked read by hand, so its format isn't known.
    manualMarks: { "hardcover-102#1": { read: true, title: "Quiet Waters", markedAt: "2024-06-01T00:00:00.000Z" } },
    formatMarks: {},
    seriesFinished: {},
    preferences: { layout: "shelf", sortOrder: "series", theme: "teal-lilac" },
    series: {
      "hardcover-101": {
        seriesKey: "hardcover-101", name: "The Lantern Saga", author: "Ada Finch", status: "ongoing", language: "en", lastCheckedAt: "2026-12-01T00:00:00.000Z",
        books: [
          { position: 1, title: "The Lantern Keeper", releaseDate: "2019-01-15", description: "A keeper tends the last lantern on the coast.", genres: ["Fantasy"] },
          { position: 2, title: "Tide and Ember", releaseDate: "2020-01-15", genres: ["Fantasy"] },
          { position: 3, title: "Salt and Starlight", releaseDate: "2021-01-15", genres: ["Fantasy"] },
          { position: 4, title: "The Drowned Bell", releaseDate: "2022-01-15", genres: ["Fantasy"] },
          { position: 5, title: "The Last Lantern", releaseDate: announcedYear + "-06-01", genres: ["Fantasy"] }
        ]
      },
      "hardcover-102": {
        seriesKey: "hardcover-102", name: "A Quiet Harbor", author: "Ben Ortiz", status: "complete", language: "en", lastCheckedAt: "2026-12-01T00:00:00.000Z",
        books: [
          { position: 1, title: "Quiet Waters", releaseDate: "2015-01-01", coverUrl: coverImage("#7a3b2e") },
          { position: 2, title: "Harbor Lights", releaseDate: "2016-01-01" }
        ]
      },
      "hardcover-103": {
        seriesKey: "hardcover-103", name: "The Zephyr Files", author: "Zoe Abbott", status: "ongoing", language: "en", lastCheckedAt: "2026-12-01T00:00:00.000Z",
        books: [
          { position: 1, title: "Case of the Zephyr", releaseDate: "2018-01-01" },
          { position: 2, title: "Zephyr Returns", releaseDate: "2019-01-01" },
          { position: 3, title: "Zephyr at Sea", releaseDate: "2020-01-01" }
        ]
      },
      "hardcover-200": {
        seriesKey: "hardcover-200", name: "Kingdom of Wells", author: "Cara Wells", status: "ongoing", isUniverse: true, language: "en", lastCheckedAt: "2026-12-01T00:00:00.000Z",
        books: worldBooks,
        structure: {
          checkedAt: new Date().toISOString(),
          series: [
            { seriesKey: "hardcover-201", name: "Wells: The Gate Trilogy", books: [{ position: 1, worldPosition: 1 }, { position: 2, worldPosition: 2 }, { position: 3, worldPosition: 3 }] },
            { seriesKey: "hardcover-202", name: "Wells: Tales", books: [{ position: 1, worldPosition: 4 }, { position: 2, worldPosition: 5 }, { position: 3, worldPosition: 6 }] }
          ],
          otherBooks: [],
          // In story order, the Tales come first, newest tale first.
          readingOrders: [{ seriesKey: "hardcover-299", name: "Kingdom of Wells (Chronological)", positions: { 6: 1, 5: 2, 4: 3, 1: 4, 2: 5, 3: 6 } }]
        }
      },
      "hardcover-201": {
        seriesKey: "hardcover-201", name: "Wells: The Gate Trilogy", author: "Cara Wells", status: "complete", language: "en", universeKey: "hardcover-200", universeName: "Kingdom of Wells", lastCheckedAt: "2026-12-01T00:00:00.000Z",
        books: worldBooks.slice(0, 3).map(function (worldBook, offset) {
          return Object.assign({}, worldBook, { position: offset + 1 });
        })
      },
      "hardcover-202": {
        seriesKey: "hardcover-202", name: "Wells: Tales", author: "Cara Wells", status: "complete", language: "en", universeKey: "hardcover-200", universeName: "Kingdom of Wells", lastCheckedAt: "2026-12-01T00:00:00.000Z",
        books: worldBooks.slice(3).map(function (worldBook, offset) {
          return Object.assign({}, worldBook, { position: offset + 1 });
        })
      }
    }
  };
}
