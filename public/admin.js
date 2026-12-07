// Admin stats page: totals across all readers. The server only answers for readers with the
// "admin" role (or the local test reader under `netlify dev`).

const identity = window.netlifyIdentity;
const statsElement = document.getElementById("stats");

function escapeHtml(rawText) {
  return String(rawText === null || rawText === undefined ? "" : rawText)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function statCard(number, label) {
  return '<div class="stat-card"><div class="stat-number">' + escapeHtml(number) + '</div><div class="stat-label">' + escapeHtml(label) + "</div></div>";
}

function tableSection(title, rows, countLabel, emptyMessage) {
  let body = "";
  rows.forEach(function (row) {
    body = body + "<tr><td>" + escapeHtml(row.label) + '</td><td class="number">' + escapeHtml(row.count) + "</td></tr>";
  });
  if (!rows.length) {
    body = '<tr><td colspan="2">' + escapeHtml(emptyMessage) + "</td></tr>";
  }
  return (
    '<section class="stat-section"><h2>' + escapeHtml(title) + "</h2>" +
    '<table class="stat-table"><thead><tr><th></th><th style="text-align:right">' + escapeHtml(countLabel) + "</th></tr></thead><tbody>" + body + "</tbody></table></section>"
  );
}

function render(stats) {
  document.getElementById("generatedAt").textContent = "As of " + new Date(stats.generatedAt).toLocaleString();
  let html = '<div class="stat-grid">';
  html = html + statCard(stats.readers.total, "Readers");
  html = html + statCard(stats.readers.activeLast30Days, "Active in the last 30 days");
  html = html + statCard(stats.series.tracked, "Series tracked");
  html = html + statCard(stats.series.totalWatchers, "Series watches across readers");
  html = html + statCard(stats.readers.totalBooks, "Books in libraries");
  html = html + statCard(stats.notifications.changesFound, "Series updates found");
  html = html + statCard(stats.notifications.alertsSent, "Alerts sent");
  html = html + "</div>";
  html = html + tableSection("Most watched series", stats.series.top, "Readers", "No series tracked yet.");
  html = html + tableSection("Where readers are: countries", stats.places.countries, "Readers", "No locations yet.");
  html = html + tableSection("Where readers are: states and regions", stats.places.regions, "Readers", "No locations yet.");
  html = html + tableSection("Libraries", stats.places.libraries, "Readers", "No libraries yet.");
  html = html + tableSection("Series updates by type", stats.notifications.byType, "Updates", "The scheduled check hasn't found any updates yet.");
  html = html + tableSection("Recent scheduled checks with updates", stats.notifications.recentChecks, "Updates", "No checks with updates yet.");
  html = html + '<p class="note">Locations are the country and state or region from each reader\'s most recent visit, never a city or address. Alerts sent stays at 0 until email alerts are built.</p>';
  statsElement.innerHTML = html;
}

/* ---------- Alpha invite requests ---------- */

let adminToken = "";

function requestRowHtml(request) {
  const apps = (request.apps || []).map(function (appName) {
    return { libby: "Libby", goodreads: "Goodreads", storygraph: "StoryGraph" }[appName] || appName;
  }).join(", ");
  const decided = request.status !== "pending";
  return (
    '<li class="request-row">' +
    '<div class="request-who"><strong>' + escapeHtml(request.name || "(no name)") + "</strong> " + escapeHtml(request.email) + "</div>" +
    '<div class="request-meta">Asked ' + escapeHtml(new Date(request.requestedAt).toLocaleDateString()) + (apps ? " · Uses " + escapeHtml(apps) : "") + "</div>" +
    (request.note ? '<p class="request-note">' + escapeHtml(request.note) + "</p>" : "") +
    (decided
      ? '<div class="request-meta">' + (request.status === "approved" ? "Approved, invite sent " : "Declined ") + escapeHtml(new Date(request.decidedAt).toLocaleDateString()) + "</div>"
      : '<div class="button-row" style="justify-content:flex-start"><button class="primary" data-request="' + escapeHtml(request.id) + '" data-decision="approve">Approve and send invite</button>' +
        '<button class="secondary" data-request="' + escapeHtml(request.id) + '" data-decision="decline">Decline</button></div>') +
    "</li>"
  );
}

function requestsHtml(requestList) {
  const requests = (requestList.requests || []).slice().sort(function (firstRequest, secondRequest) {
    return String(secondRequest.requestedAt).localeCompare(String(firstRequest.requestedAt));
  });
  const pending = requests.filter(function (request) {
    return request.status === "pending";
  });
  const decided = requests.filter(function (request) {
    return request.status !== "pending";
  });
  return (
    '<section class="stat-section" id="alphaRequests"><h2>Alpha invite requests</h2>' +
    '<p class="note" style="margin-top:0">Approving emails the person an invite link to create their account. Declining sends nothing.</p>' +
    '<p class="status-line" id="requestStatus" role="status"></p>' +
    (pending.length ? '<ul class="request-list">' + pending.map(requestRowHtml).join("") + "</ul>" : "<p>No requests waiting.</p>") +
    (decided.length ? "<details><summary>Approved and declined (" + decided.length + ")</summary><ul class=\"request-list\">" + decided.map(requestRowHtml).join("") + "</ul></details>" : "") +
    "</section>"
  );
}

async function loadRequests() {
  const response = await fetch("/api/alpha-requests", { headers: adminToken ? { Authorization: "Bearer " + adminToken } : {} });
  if (!response.ok) {
    return;
  }
  const requestList = await response.json();
  const existing = document.getElementById("alphaRequests");
  if (existing) {
    existing.outerHTML = requestsHtml(requestList);
  } else {
    statsElement.insertAdjacentHTML("afterbegin", requestsHtml(requestList));
  }
  document.querySelectorAll("[data-request]").forEach(function (button) {
    button.onclick = async function () {
      button.disabled = true;
      const statusLine = document.getElementById("requestStatus");
      statusLine.textContent = button.dataset.decision === "approve" ? "Sending the invite..." : "Declining...";
      const decisionResponse = await fetch("/api/alpha-requests", {
        method: "POST",
        headers: Object.assign({ "Content-Type": "application/json" }, adminToken ? { Authorization: "Bearer " + adminToken } : {}),
        body: JSON.stringify({ id: button.dataset.request, decision: button.dataset.decision })
      });
      const result = await decisionResponse.json().catch(function () {
        return {};
      });
      if (!decisionResponse.ok) {
        statusLine.textContent = result.error || "That didn't work. Try again.";
        button.disabled = false;
        return;
      }
      await loadRequests();
      document.getElementById("requestStatus").textContent = result.invite === "already-registered"
        ? "Approved. " + result.request.email + " already has an account, so no invite was needed."
        : result.request.status === "approved" ? "Invite sent to " + result.request.email + "." : "Declined " + result.request.email + ".";
    };
  });
}

async function loadStats(token) {
  const response = await fetch("/api/admin-stats", {
    headers: token ? { Authorization: "Bearer " + token } : {}
  });
  const payload = await response.json().catch(function () {
    return {};
  });
  if (!response.ok) {
    statsElement.innerHTML = '<div class="empty"><h2>Admins only</h2><p>' + escapeHtml(payload.error || "Sign in with an admin account.") + '</p><div class="button-row"><button class="primary" id="signIn">Sign in</button></div></div>';
    document.getElementById("signIn").onclick = function () {
      identity.open();
    };
    return;
  }
  render(payload);
  adminToken = token;
  await loadRequests();
}

async function start() {
  const isLocal = ["localhost", "127.0.0.1"].includes(window.location.hostname);
  if (isLocal) {
    const session = await fetch("/api/local-session").then(function (response) {
      return response.json();
    }).catch(function () {
      return {};
    });
    if (session.localTest) {
      await loadStats("");
      return;
    }
  }
  identity.on("init", async function (user) {
    await loadStats(user ? await user.jwt() : "");
  });
  identity.on("login", async function (user) {
    identity.close();
    await loadStats(await user.jwt());
  });
  identity.init();
}

start();
