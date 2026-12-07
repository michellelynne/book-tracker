// The site's own encryption of stored records (netlify/lib/data-encryption.mjs).
// Run: node --test tests/data-encryption.test.mjs

import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { ENCRYPTION_FORMAT, openValue, resetEncryptionKeysForTests, sealValue } from "../netlify/lib/data-encryption.mjs";

// Test keys only (32 bytes of a repeated letter), never used anywhere real.
const TEST_KEY = btoa("k".repeat(32));
const OTHER_TEST_KEY = btoa("o".repeat(32));

function useKey(currentKey, previousKey) {
  process.env.DATA_ENCRYPTION_KEY = currentKey || "";
  process.env.DATA_ENCRYPTION_KEY_PREVIOUS = previousKey || "";
  resetEncryptionKeysForTests();
}

afterEach(() => useKey(undefined));

test("without a key, values are saved as they are", async () => {
  useKey(undefined);
  assert.deepEqual(await sealValue({ email: "reader@example.com" }), { email: "reader@example.com" });
});

test("with a key, saved values are ciphertext and open back to the original", async () => {
  useKey(TEST_KEY);
  const sealedValue = await sealValue({ email: "reader@example.com" });
  assert.equal(sealedValue.encrypted, ENCRYPTION_FORMAT);
  assert.ok(!JSON.stringify(sealedValue).includes("reader@example.com"));
  assert.deepEqual(await openValue(sealedValue), { email: "reader@example.com" });
});

test("plain values saved before encryption still open", async () => {
  useKey(TEST_KEY);
  assert.deepEqual(await openValue({ title: "Old record" }), { title: "Old record" });
});

test("values sealed with the previous key still open after a key change", async () => {
  useKey(OTHER_TEST_KEY);
  const sealedWithOldKey = await sealValue({ chapters: [3] });
  useKey(TEST_KEY, OTHER_TEST_KEY);
  assert.deepEqual(await openValue(sealedWithOldKey), { chapters: [3] });
});

test("a value sealed with an unknown key does not open", async () => {
  useKey(OTHER_TEST_KEY);
  const sealedElsewhere = await sealValue({ secret: true });
  useKey(TEST_KEY);
  await assert.rejects(() => openValue(sealedElsewhere));
});

test("a key that isn't 32 bytes is refused", async () => {
  useKey(btoa("too short"));
  await assert.rejects(() => sealValue({ any: 1 }), /32 bytes/);
});
