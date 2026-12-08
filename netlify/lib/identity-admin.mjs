// Talking to Netlify Identity as an admin, from a function. Netlify hands every function an admin
// token for the site's Identity service in context.clientContext.identity ({ url, token }), but
// only on the deployed site with Identity turned on.

export function identityAdmin(context) {
  const identity = context && context.clientContext && context.clientContext.identity;
  if (!identity || !identity.url || !identity.token) {
    return null;
  }
  return { url: identity.url, token: identity.token };
}

async function callIdentity(identity, method, path, body) {
  const response = await fetch(identity.url + path, {
    method: method,
    headers: Object.assign({ Authorization: "Bearer " + identity.token }, body ? { "Content-Type": "application/json" } : {}),
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await response.text().catch(function () {
    return "";
  });
  let parsed = {};
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch (parseError) {
    parsed = { raw: text };
  }
  if (!response.ok) {
    const message = parsed.msg || parsed.error_description || parsed.error || text.slice(0, 200) || "no details";
    throw new Error("Netlify Identity answered " + response.status + " to " + method + " " + path.split("?")[0] + ": " + message);
  }
  return parsed;
}

// Every account, newest first. Netlify pages them 100 at a time.
export async function listUsers(identity) {
  const users = [];
  for (let pageNumber = 1; pageNumber <= 50; pageNumber = pageNumber + 1) {
    const page = await callIdentity(identity, "GET", "/admin/users?per_page=100&page=" + pageNumber);
    const pageUsers = Array.isArray(page.users) ? page.users : [];
    pageUsers.forEach(function (user) {
      users.push(user);
    });
    if (pageUsers.length < 100) {
      break;
    }
  }
  return users;
}

export async function findUserByEmail(identity, email) {
  const wantedEmail = String(email || "").toLowerCase();
  const users = await listUsers(identity);
  return users.find(function (user) {
    return String(user.email || "").toLowerCase() === wantedEmail;
  }) || null;
}

export async function getUser(identity, userId) {
  return callIdentity(identity, "GET", "/admin/users/" + encodeURIComponent(userId));
}

// A new, unconfirmed account. Its password is random and never shared: the person picks their
// own on the set-up page, which also confirms the account.
export async function createUser(identity, email, fullName, randomPassword) {
  return callIdentity(identity, "POST", "/admin/users", {
    email: email,
    password: randomPassword,
    confirm: false,
    user_metadata: { full_name: fullName || "" }
  });
}

// changes: { password, confirm: true, ... }
export async function updateUser(identity, userId, changes) {
  return callIdentity(identity, "PUT", "/admin/users/" + encodeURIComponent(userId), changes);
}

// What the admin page shows about an account.
export function accountStatus(user) {
  if (user.confirmed_at) {
    return "confirmed";
  }
  if (user.invited_at) {
    return "invited";
  }
  return "waiting";
}
