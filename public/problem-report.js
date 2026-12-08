// Tells the site when something breaks in this browser, so it shows up in the problem log on the
// admin page: a script error, or a call to the site that couldn't get through at all (the site's
// own errors are logged by the server). Sends only the page's path and the error, never form
// contents, and never the part of the address after # (a set-up link's token is there).
// At most a few reports per page visit.

(function () {
  const MOST_REPORTS_PER_VISIT = 5;
  let reportsSent = 0;
  const originalFetch = window.fetch.bind(window);

  function report(kind, message, details) {
    if (reportsSent >= MOST_REPORTS_PER_VISIT) {
      return;
    }
    reportsSent = reportsSent + 1;
    originalFetch("/api/client-problem", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: kind,
        message: String(message || "").slice(0, 300),
        details: String(details || "").slice(0, 1500),
        page: window.location.pathname,
        browser: navigator.userAgent
      }),
      keepalive: true
    }).catch(function () {
      // Nowhere left to report it.
    });
  }

  window.addEventListener("error", function (event) {
    // Errors from other sites' scripts (the sign-in widget) show only as "Script error.".
    if (!event.message || event.message === "Script error.") {
      return;
    }
    report("script-error", event.message, (event.filename || "") + ":" + (event.lineno || "") + "\n" + (event.error && event.error.stack ? event.error.stack : ""));
  });

  window.addEventListener("unhandledrejection", function (event) {
    const reason = event.reason;
    report("script-error", reason && reason.message ? reason.message : String(reason), reason && reason.stack ? reason.stack : "");
  });

  // A call to the site's own /api/ that never got an answer (offline, or the site was down).
  window.fetch = function (resource, options) {
    const address = typeof resource === "string" ? resource : (resource && resource.url) || "";
    return originalFetch(resource, options).catch(function (error) {
      if (address.indexOf("/api/") === 0 && address.indexOf("/api/client-problem") !== 0 && navigator.onLine !== false) {
        report("request-failed", "Couldn't reach " + address.split("?")[0], error && error.message);
      }
      throw error;
    });
  };
})();
