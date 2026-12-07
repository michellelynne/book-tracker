// The alpha invite request list: what the signed-out form sends, and approving or declining.

import { test } from "node:test";
import assert from "node:assert/strict";
import { requestFromSubmission, addRequest, decideRequest, isEmailAddress } from "../netlify/lib/alpha-requests.mjs";

const formData = { name: "Ada Finch", email: "Ada@Example.com ", uses_libby: "yes", uses_storygraph: "yes", note: "I read a lot of fantasy series." };

test("a form submission becomes a pending request", function () {
  const request = requestFromSubmission(formData, "sub-1", "2026-12-07T21:00:00Z");
  assert.equal(request.email, "ada@example.com");
  assert.deepEqual(request.apps, ["libby", "storygraph"]);
  assert.equal(request.status, "pending");
  assert.equal(request.id, "sub-1");
});

test("bots and bad emails are ignored", function () {
  assert.equal(requestFromSubmission(Object.assign({}, formData, { "bot-field": "spam" }), "sub-2"), null);
  assert.equal(requestFromSubmission(Object.assign({}, formData, { email: "not an email" }), "sub-3"), null);
  assert.equal(requestFromSubmission({}, "sub-4"), null);
  assert.ok(isEmailAddress("reader@example.com"));
  assert.ok(!isEmailAddress("reader@example"));
  assert.ok(!isEmailAddress("<script>@example.com"));
});

test("asking twice keeps one request, and a decision isn't undone by asking again", function () {
  let list = { requests: [] };
  list = addRequest(list, requestFromSubmission(formData, "sub-1", "2026-12-07T21:00:00Z")).list;
  const second = addRequest(list, requestFromSubmission(Object.assign({}, formData, { note: "Updated note" }), "sub-2", "2026-12-08T21:00:00Z"));
  assert.equal(second.added, false);
  assert.equal(list.requests.length, 1);
  assert.equal(list.requests[0].note, "Updated note");
  decideRequest(list, "sub-1", "declined");
  addRequest(list, requestFromSubmission(formData, "sub-3", "2026-12-09T21:00:00Z"));
  assert.equal(list.requests.length, 1);
  assert.equal(list.requests[0].status, "declined");
});

test("approving and declining", function () {
  const list = addRequest({ requests: [] }, requestFromSubmission(formData, "sub-1")).list;
  assert.equal(decideRequest(list, "missing", "approved"), null);
  assert.equal(decideRequest(list, "sub-1", "deleted"), null);
  const request = decideRequest(list, "sub-1", "approved");
  assert.equal(request.status, "approved");
  assert.ok(request.decidedAt);
});
