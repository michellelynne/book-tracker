// Requests to join the alpha: someone fills in the form on the signed-out home page, an admin
// approves or declines it on the admin page, and approving sends a Netlify Identity invite email.
// The list is one document: { requests: [{ id, name, email, apps, note, requestedAt, status, decidedAt }] }.

export const REQUEST_STATUSES = ["pending", "approved", "declined"];
const MOST_REQUESTS_KEPT = 2000;
const KNOWN_APPS = ["libby", "goodreads", "storygraph"];

function cleanText(value, maximumLength) {
  return String(value || "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, maximumLength);
}

export function isEmailAddress(text) {
  return /^[^\s@<>"]{1,64}@[^\s@<>"]{1,190}\.[a-z]{2,}$/i.test(String(text || ""));
}

// Turns a form submission into a request, or null when it isn't usable (no valid email, or the
// hidden honeypot field was filled in, which only bots do).
export function requestFromSubmission(submissionData, submissionId, createdAt) {
  const data = submissionData || {};
  if (cleanText(data["bot-field"], 10)) {
    return null;
  }
  const email = cleanText(data.email, 254).toLowerCase();
  if (!isEmailAddress(email)) {
    return null;
  }
  const apps = KNOWN_APPS.filter(function (appName) {
    return Boolean(cleanText(data["uses_" + appName], 20));
  });
  return {
    id: cleanText(submissionId, 60) || "request-" + Date.now(),
    name: cleanText(data.name, 120),
    email: email,
    apps: apps,
    note: cleanText(data.note, 1000),
    requestedAt: cleanText(createdAt, 40) || new Date().toISOString(),
    status: "pending",
    decidedAt: null
  };
}

// Adds a request. Someone who asks twice keeps one entry: a pending one is updated with the
// newest details, and an approved or declined one is left as it was.
export function addRequest(requestList, newRequest) {
  const list = requestList && Array.isArray(requestList.requests) ? requestList : { requests: [] };
  const existing = list.requests.find(function (request) {
    return request.email === newRequest.email;
  });
  if (existing) {
    if (existing.status === "pending") {
      existing.name = newRequest.name || existing.name;
      existing.apps = newRequest.apps.length ? newRequest.apps : existing.apps;
      existing.note = newRequest.note || existing.note;
      existing.requestedAt = newRequest.requestedAt;
    }
    return { list: list, added: false };
  }
  list.requests.push(newRequest);
  if (list.requests.length > MOST_REQUESTS_KEPT) {
    list.requests = list.requests.slice(list.requests.length - MOST_REQUESTS_KEPT);
  }
  return { list: list, added: true };
}

// Records an admin's decision. Returns the request, or null when the id isn't on the list.
export function decideRequest(requestList, requestId, status) {
  if (!REQUEST_STATUSES.includes(status)) {
    return null;
  }
  const request = (requestList.requests || []).find(function (candidate) {
    return candidate.id === requestId;
  });
  if (!request) {
    return null;
  }
  request.status = status;
  request.decidedAt = new Date().toISOString();
  return request;
}
