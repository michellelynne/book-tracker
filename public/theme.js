// Applies the reader's saved theme before the page draws, on pages without the app script.
(function () {
  var prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
  var theme = prefersDark ? "dark" : "teal-lilac";
  try {
    theme = localStorage.getItem("theme") || theme;
  } catch (error) {
    // Storage unavailable: the default theme is fine.
  }
  document.documentElement.dataset.theme = theme;
})();
