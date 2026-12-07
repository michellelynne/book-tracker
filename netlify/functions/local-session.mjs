// GET /api/local-session
// Tells the page whether it's running under `netlify dev`, so it can skip the login for local testing.

import { jsonResponse } from "../lib/http.mjs";
import { localTestUser } from "../lib/http.mjs";

export const handler = async function () {
  const testUser = localTestUser();
  return jsonResponse(200, { localTest: Boolean(testUser), email: testUser ? testUser.email : null });
};
