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
