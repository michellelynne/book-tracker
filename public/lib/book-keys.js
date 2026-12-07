// Helpers shared by the browser and the server functions for matching books by title.

export function normalizeTitle(rawTitle) {
  return String(rawTitle || "")
    .toLowerCase()
    .replace(/\(.*?\)/g, " ")
    .split(":")[0]
    .replace(/^(the|a|an)\s+/, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function slugify(rawText) {
  const slug = String(rawText || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80);
  return slug || "untitled";
}

export function firstAuthorSurname(rawAuthor) {
  const firstAuthor = String(rawAuthor || "").split(/,|&| and /)[0].trim();
  const nameParts = firstAuthor.split(/\s+/);
  return nameParts[nameParts.length - 1] || "";
}

// One key per book across formats, so the ebook and audiobook of the same title merge.
export function bookKey(title, author) {
  return slugify(normalizeTitle(title) + "-" + firstAuthorSurname(author));
}
