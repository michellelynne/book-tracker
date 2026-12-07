// Small helpers for Lambda-style Netlify functions.

export function jsonResponse(statusCode, body) {
  return {
    statusCode: statusCode,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  };
}

// Netlify Identity puts the signed-in user here when the browser sends
// "Authorization: Bearer <token>" from the Identity widget.
export function signedInUser(context) {
  const clientContext = context && context.clientContext;
  if (clientContext && clientContext.user) {
    return clientContext.user;
  }
  return localTestUser();
}

// Local testing only: `netlify dev` sets NETLIFY_DEV, and Netlify Identity can't sign you in on
// localhost, so every request acts as one test reader. Never active on the deployed site.
export function localTestUser() {
  if (process.env.NETLIFY_DEV !== "true") {
    return null;
  }
  return { sub: "local-test-reader", email: process.env.LOCAL_TEST_EMAIL || "local test reader" };
}

export function readJsonBody(event) {
  if (!event.body) {
    return {};
  }
  const rawBody = event.isBase64Encoded ? Buffer.from(event.body, "base64").toString("utf8") : event.body;
  try {
    return JSON.parse(rawBody);
  } catch (error) {
    return {};
  }
}

// Admins are readers given the "admin" role in Netlify: Site configuration > Identity > Users >
// (pick the user) > Edit settings > Roles. Locally, under `netlify dev`, the test reader is an admin.
export function isAdmin(user) {
  if (!user) {
    return false;
  }
  if (user.sub === "local-test-reader" && process.env.NETLIFY_DEV === "true") {
    return true;
  }
  const roles = user.app_metadata && Array.isArray(user.app_metadata.roles) ? user.app_metadata.roles : [];
  return roles.includes("admin");
}
