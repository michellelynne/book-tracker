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
      ? '<div class="request-meta">' + approvedText(request) + "</div>" +
        (request.status === "approved" && !request.accountReadyAt && !request.alreadyHadAccount
          ? '<div class="button-row" style="justify-content:flex-start"><button class="secondary" data-request="' + escapeHtml(request.id) + '" data-decision="resend">Resend invite</button></div>'
          : "")
      : '<div class="button-row" style="justify-content:flex-start"><button class="primary" data-request="' + escapeHtml(request.id) + '" data-decision="approve">Approve and send invite</button>' +
        '<button class="secondary" data-request="' + escapeHtml(request.id) + '" data-decision="decline">Decline</button></div>') +
    "</li>"
  );
}

function shortDate(isoTime) {
  return isoTime ? new Date(isoTime).toLocaleDateString() : "";
}

function approvedText(request) {
  if (request.status !== "approved") {
    return "Declined " + escapeHtml(shortDate(request.decidedAt));
  }
  if (request.alreadyHadAccount) {
    return "Approved " + escapeHtml(shortDate(request.decidedAt)) + ". They already had an account.";
  }
  const parts = ["Approved " + escapeHtml(shortDate(request.decidedAt))];
  if (request.inviteSentAt) {
    parts.push(request.inviteEmailSent === false
      ? '<strong class="warning-text">the invite email didn\'t send</strong>'
      : "invite emailed " + escapeHtml(shortDate(request.inviteSentAt)));
  } else {
    parts.push("invite sent by Netlify (may not have arrived)");
  }
  parts.push(request.accountReadyAt ? "account set up " + escapeHtml(shortDate(request.accountReadyAt)) : "not set up yet");
  return parts.join(", ") + ".";
}

// A set-up link to copy and send another way, when the email didn't go out.
function linkBoxHtml(link) {
  return (
    '<div class="link-box"><label class="field-label" for="setupLinkText">Set-up link (works for a week, once)</label>' +
    '<input class="text-input" id="setupLinkText" readonly value="' + escapeHtml(link) + '">' +
    '<div class="button-row" style="justify-content:flex-start"><button class="secondary" id="copySetupLink">Copy link</button></div></div>'
  );
}

function wireLinkBox() {
  const copyButton = document.getElementById("copySetupLink");
  if (!copyButton) {
    return;
  }
  copyButton.onclick = async function () {
    const linkField = document.getElementById("setupLinkText");
    try {
      await navigator.clipboard.writeText(linkField.value);
      copyButton.textContent = "Copied";
    } catch (error) {
      linkField.select();
      copyButton.textContent = "Press Ctrl+C or Cmd+C to copy";
    }
  };
}

function inviteResultText(result) {
  const email = result.request.email;
  if (result.request.status === "declined") {
    return "Declined " + email + ".";
  }
  if (result.invite === "already-registered") {
    return "Approved. " + email + " already has an account, so no invite was needed.";
  }
  if (result.invite === "email-failed") {
    return "Approved, but the invite email to " + email + " didn't send (" + (result.error || "no details") + "). Copy the link below and send it yourself.";
  }
  return "Invite sent to " + email + ".";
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
    '<p class="note" style="margin-top:0">Approving emails the person a link from info@michellebrenner.com to choose their password. Declining sends nothing.</p>' +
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
      statusLine.textContent = button.dataset.decision === "decline" ? "Declining..." : "Sending the invite...";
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
      const newStatusLine = document.getElementById("requestStatus");
      newStatusLine.textContent = inviteResultText(result);
      if (result.link) {
        newStatusLine.insertAdjacentHTML("afterend", linkBoxHtml(result.link));
        wireLinkBox();
      }
      loadAccounts();
    };
  });
}

/* ---------- Accounts ---------- */

const STATUS_LABELS = {
  confirmed: "Set up",
  invited: "Invited, hasn't chosen a password",
  waiting: "Waiting: hasn't chosen a password or confirmed"
};

function accountRowHtml(account) {
  const notReady = account.status !== "confirmed";
  const details = [];
  details.push("Created " + escapeHtml(shortDate(account.createdAt)));
  if (account.setupLinkSentAt) {
    details.push("set-up link sent " + escapeHtml(shortDate(account.setupLinkSentAt)));
  }
  if (account.lastSignInAt) {
    details.push("last signed in " + escapeHtml(shortDate(account.lastSignInAt)));
  }
  return (
    '<li class="request-row">' +
    '<div class="request-who"><strong>' + escapeHtml(account.name || "(no name)") + "</strong> " + escapeHtml(account.email) +
    (account.roles.length ? " · " + escapeHtml(account.roles.join(", ")) : "") + "</div>" +
    '<div class="request-meta">' + (notReady ? '<strong class="warning-text">' + escapeHtml(STATUS_LABELS[account.status]) + "</strong>" : "Set up") + ". " + details.join(", ") + ".</div>" +
    (notReady
      ? '<div class="button-row" style="justify-content:flex-start">' +
        '<button class="primary" data-account="' + escapeHtml(account.id) + '" data-action="send-setup-link">Email a set-up link</button>' +
        '<button class="secondary" data-account="' + escapeHtml(account.id) + '" data-action="make-setup-link">Copy a set-up link</button>' +
        '<button class="secondary" data-account="' + escapeHtml(account.id) + '" data-action="confirm">Confirm email</button></div>'
      : '<div class="button-row" style="justify-content:flex-start">' +
        '<button class="secondary" data-account="' + escapeHtml(account.id) + '" data-action="send-setup-link">Email a new password link</button>' +
        '<button class="secondary" data-account="' + escapeHtml(account.id) + '" data-action="make-setup-link">Copy a new password link</button></div>') +
    "</li>"
  );
}

function accountsHtml(payload) {
  if (payload.error) {
    return '<section class="stat-section" id="accounts"><h2>Accounts</h2><p>' + escapeHtml(payload.error) + "</p></section>";
  }
  const accounts = (payload.accounts || []).slice().sort(function (firstAccount, secondAccount) {
    return String(secondAccount.createdAt).localeCompare(String(firstAccount.createdAt));
  });
  const notReady = accounts.filter(function (account) {
    return account.status !== "confirmed";
  });
  const ready = accounts.filter(function (account) {
    return account.status === "confirmed";
  });
  return (
    '<section class="stat-section" id="accounts"><h2>Accounts</h2>' +
    '<p class="note" style="margin-top:0">A set-up link lets someone choose their password, which also confirms their email. For someone already set up, the same link lets them choose a new password (Netlify\'s own reset emails don\'t arrive). ' +
    "Confirm email is for someone who already has a password but can't sign in because their email isn't confirmed.</p>" +
    '<p class="status-line" id="accountStatus" role="status"></p>' +
    (notReady.length ? "<h3>Not set up yet (" + notReady.length + ')</h3><ul class="request-list">' + notReady.map(accountRowHtml).join("") + "</ul>" : "<p>Everyone invited has set up their account.</p>") +
    (ready.length ? "<details><summary>Set up (" + ready.length + ')</summary><ul class="request-list">' + ready.map(accountRowHtml).join("") + "</ul></details>" : "") +
    "</section>"
  );
}

function placeSection(sectionId, html, afterId) {
  const existing = document.getElementById(sectionId);
  if (existing) {
    existing.outerHTML = html;
    return;
  }
  const anchor = afterId ? document.getElementById(afterId) : null;
  if (anchor) {
    anchor.insertAdjacentHTML("afterend", html);
  } else {
    statsElement.insertAdjacentHTML("afterbegin", html);
  }
}

function adminHeaders(withBody) {
  return Object.assign(withBody ? { "Content-Type": "application/json" } : {}, adminToken ? { Authorization: "Bearer " + adminToken } : {});
}

async function loadAccounts() {
  const response = await fetch("/api/admin-accounts", { headers: adminHeaders(false) });
  const payload = await response.json().catch(function () {
    return { error: "The accounts list didn't load." };
  });
  placeSection("accounts", accountsHtml(response.ok ? payload : { error: payload.error || "The accounts list didn't load." }), "alphaRequests");
  document.querySelectorAll("[data-account]").forEach(function (button) {
    button.onclick = async function () {
      const statusLine = document.getElementById("accountStatus");
      button.disabled = true;
      statusLine.textContent = "Working...";
      const actionResponse = await fetch("/api/admin-accounts", {
        method: "POST",
        headers: adminHeaders(true),
        body: JSON.stringify({ userId: button.dataset.account, action: button.dataset.action })
      });
      const result = await actionResponse.json().catch(function () {
        return {};
      });
      if (!actionResponse.ok) {
        statusLine.textContent = result.error || "That didn't work. Try again.";
        button.disabled = false;
        return;
      }
      await loadAccounts();
      const newStatusLine = document.getElementById("accountStatus");
      newStatusLine.textContent = result.message || "Done.";
      if (result.link) {
        newStatusLine.insertAdjacentHTML("afterend", linkBoxHtml(result.link));
        wireLinkBox();
      }
    };
  });
}

/* ---------- Problems ---------- */

function problemRowHtml(problem) {
  const open = problem.status === "open";
  return (
    '<li class="request-row">' +
    '<div class="request-who"><strong>' + escapeHtml(problem.title) + "</strong></div>" +
    '<div class="request-meta">' + escapeHtml(problem.area) + (problem.email ? " · " + escapeHtml(problem.email) : "") +
    " · " + problem.count + (problem.count === 1 ? " time" : " times") + ", last " + escapeHtml(new Date(problem.lastSeenAt).toLocaleString()) +
    (open ? "" : " · fixed " + escapeHtml(shortDate(problem.fixedAt))) + "</div>" +
    (problem.details ? "<details><summary>Details</summary><pre class=\"problem-details\">" + escapeHtml(problem.details) + "</pre></details>" : "") +
    (open ? '<div class="button-row" style="justify-content:flex-start"><button class="secondary" data-problem="' + escapeHtml(problem.id) + '">Mark fixed</button></div>' : "") +
    "</li>"
  );
}

function problemsHtml(problems) {
  const open = problems.filter(function (problem) {
    return problem.status === "open";
  });
  const fixed = problems.filter(function (problem) {
    return problem.status !== "open";
  });
  return (
    '<section class="stat-section" id="problems"><h2>Problems' + (open.length ? " (" + open.length + " open)" : "") + "</h2>" +
    '<p class="note" style="margin-top:0">Anything that went wrong for a reader or the site. The digest email each morning lists the last day of problems, with a weekly summary on Mondays.</p>' +
    (open.length ? '<ul class="request-list">' + open.map(problemRowHtml).join("") + "</ul>" : "<p>No open problems. Everything's working.</p>") +
    (fixed.length ? "<details><summary>Fixed (" + fixed.length + ')</summary><ul class="request-list">' + fixed.map(problemRowHtml).join("") + "</ul></details>" : "") +
    "</section>"
  );
}

async function loadProblems() {
  const response = await fetch("/api/admin-problems", { headers: adminHeaders(false) });
  if (!response.ok) {
    return;
  }
  const payload = await response.json();
  placeSection("problems", problemsHtml(payload.problems || []), null);
  document.querySelectorAll("[data-problem]").forEach(function (button) {
    button.onclick = async function () {
      button.disabled = true;
      await fetch("/api/admin-problems", { method: "POST", headers: adminHeaders(true), body: JSON.stringify({ id: button.dataset.problem }) });
      await loadProblems();
    };
  });
}

/* ---------- Settings check ---------- */

function settingsCheckHtml(check, running) {
  let body;
  if (running) {
    body = '<p role="status">Checking...</p>';
  } else if (!check) {
    body = "<p>No check yet. It runs after every deploy, or run it now.</p>";
  } else {
    const rows = check.checks.map(function (item) {
      return (
        '<li class="request-row"><div class="request-who"><strong>' + escapeHtml(item.name) + "</strong>: " +
        (item.ok ? "Working" : '<strong class="warning-text">Needs attention</strong>') + "</div>" +
        '<div class="request-meta">' + escapeHtml(item.detail) + "</div></li>"
      );
    }).join("");
    body =
      "<p>" + (check.allOk ? "Everything works." : "Something needs attention.") + " Checked " + escapeHtml(new Date(check.checkedAt).toLocaleString()) +
      (check.trigger ? ", " + escapeHtml(check.trigger) : "") + ".</p>" +
      '<ul class="request-list">' + rows + "</ul>";
  }
  return (
    '<section class="stat-section" id="settingsCheck"><h2>Settings check</h2>' +
    '<p class="note" style="margin-top:0">Tests the Hardcover token, Zoho Mail and the other settings for real, without showing their values. Runs after every deploy and emails you if something is wrong.</p>' +
    body +
    '<div class="button-row" style="justify-content:flex-start"><button class="secondary" id="runSettingsCheck"' + (running ? " disabled" : "") + ">Run the check now</button></div>" +
    "</section>"
  );
}

async function loadSettingsCheck(runNow) {
  if (runNow) {
    placeSection("settingsCheck", settingsCheckHtml(null, true), null);
  }
  const response = await fetch("/api/admin-health", { method: runNow ? "POST" : "GET", headers: adminHeaders(false) });
  if (!response.ok) {
    return;
  }
  const payload = await response.json();
  placeSection("settingsCheck", settingsCheckHtml(payload.check, false), null);
  document.getElementById("runSettingsCheck").onclick = function () {
    loadSettingsCheck(true);
  };
  if (runNow) {
    loadProblems();
  }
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
  await loadAccounts();
  await loadProblems();
  await loadSettingsCheck(false);
  if (window.location.hash === "#problems" || window.location.hash === "#accounts") {
    const target = document.getElementById(window.location.hash.slice(1));
    if (target) {
      target.scrollIntoView();
    }
  }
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
