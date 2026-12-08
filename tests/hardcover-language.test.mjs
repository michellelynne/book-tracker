// The English-edition check that keeps other languages' titles off the shelves. A bug here makes
// it fail quietly and fall back to checking only the alphabet, so French or Spanish titles slip in.

import { test } from "node:test";
import assert from "node:assert/strict";
import { booksInPreferredLanguage } from "../netlify/lib/hardcover.mjs";

test("finds which books have an English edition, with Kindle ASINs and ISBNs", async function () {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async function () {
    return new Response(JSON.stringify({ data: { editions: [
      { book_id: 1, asin: "B0ABCDEFGH", isbn_13: "9781250000014" },
      { book_id: 3, asin: "", isbn_13: "" }
    ] } }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const englishBookIds = await booksInPreferredLanguage([1, 2, 3]);
    assert.ok(englishBookIds, "the check answered instead of falling back");
    assert.deepEqual([...englishBookIds].sort(), [1, 3]);
    assert.equal(englishBookIds.asins[1], "B0ABCDEFGH");
    assert.equal(englishBookIds.isbns[1], "9781250000014");
  } finally {
    globalThis.fetch = realFetch;
  }
});
