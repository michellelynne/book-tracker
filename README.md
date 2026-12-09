# book-tracker

Tracks the book series you read and tells you when the next one is coming. Working name: Sequel Keeper. The design doc covers the full plan.

## What works in this first milestone

- Sign in with Netlify Identity (email or Google).
- Import a Libby timeline export (CSV or JSON). Ebook and audiobook loans of the same title merge into one book.
- Look up each book's series on Hardcover and store every series once in a shared catalog.
- Bookshelf view with New for you, All series and Archive tabs. Each series can be Watching, Muted or Archived, and that choice survives re-imports.
- Series detail with Libby links and plain buy links (Amazon, Barnes & Noble, Bookshop.org, Libro.fm).
- A scheduled check that refreshes every watched series and logs what changed (new book announced, release date moved, book released).

Not yet: email alerts, notification settings, other import sources, affiliate codes, OverDrive's official API.

## Layout

```
public/                  Static site
  index.html, styles.css, app.js
  lib/libby-import.js    Libby export parser (shared with tests)
  lib/book-keys.js       Title matching helpers (shared with the server)
netlify/functions/       Server functions, reached at /api/<name>
  import-books.mjs       Saves imported books to the reader's library
  find-series.mjs        Matches a small batch of books to series per call
  library.mjs            Returns the reader's books, series and series states
  series-state.mjs       Sets a series to watching, muted or archived
  scheduled-check.mjs    Refreshes watched series on a schedule
netlify/lib/             Shared server code (storage, Hardcover client, series matching)
tests/                   node --test
netlify.toml             Build settings, API paths, and how often the check runs
```

### Storage (Netlify Blobs)

- `catalog` store, shared: `series/<seriesKey>` (one record per series), `watched-series` (series with at least one watcher), `changes/<date>` (what the scheduled check found).
- `readers` store, private: `<userId>/library` (books, libraries, series states).

## Setup

1. **Install:** `npm install`
2. **Connect to Netlify:** in Netlify, add a new site from this GitHub repo. No build command is needed; the publish folder is `public` (already in `netlify.toml`).
3. **Turn on logins:** in the site's settings, enable Identity. Under registration, choose open or invite only, and turn on Google as an external provider if you want it.
4. **Add the Hardcover token:** create one at hardcover.app (Account settings, Hardcover API). In Netlify, add environment variables `HARDCOVER_TOKEN` and `APP_CONTACT` (see `.env.example`). The token only ever lives on the server.
5. **Run locally:** `npx netlify-cli dev` (or `npm run dev` with the Netlify CLI installed). Copy `.env.example` to `.env` first.
6. **Test:** `npm test`

## Backups and moving data

The **+** sheet has **Download a backup** and **Restore from a backup**. A backup holds your books (with their series matches), libraries, series choices and a copy of each series record. Restoring merges: books are added, choices you've already made on that site are kept, and series records are only filled in when missing or older. Use it to move what you built in local testing onto the live site.

## Admin stats

`/admin.html` shows readers, series tracked, where readers are (country and state or region from each reader's latest visit, never a city), libraries, series updates found by the scheduled check, and alerts sent (0 until email alerts exist). Only accounts with the `admin` role can load it: in Netlify, go to Identity, open your user, and add the role `admin`. Under `netlify dev` the local test reader counts as an admin.

## Invites, accounts and the problem log

Netlify Identity's own emails (invites, confirmations, password resets) stopped arriving in
November 2026, and sending them from your own address needs Netlify Pro. So Sequel Keeper sends
its own, from info@michellebrenner.com through Zoho Mail, the same way missingcipher.com does:

- **Approving an alpha request** makes the account and emails a set-up link
  (`/#setup=<token>`). The person chooses a password there, which also confirms the account.
  Links work for a week, once. If the email doesn't send, the admin page shows the link to copy.
- **Accounts** on the admin page lists everyone not set up yet, with *Email a set-up link*,
  *Copy a set-up link* and *Confirm email* (for someone with a password who's stuck at "Email not
  confirmed"). Accounts already set up get *Email a new password link* instead of Netlify's reset.
- **Problems** on the admin page: every function's crashes and 500s, invite emails that didn't
  send, and errors from readers' browsers. Nothing is emailed when it happens. Every morning at
  8 AM New York time, the uptime monitor (`uptime-monitor/` in the missing-cipher repo) reads the
  last 24 hours of problems from `problem-digest` and sends one email covering all your sites. On
  Mondays that email also has the weekly health summary: alpha requests, invites, open problems,
  and invites that were approved but never set up. `problem-digest` only answers the monitor,
  which sends `DIGEST_KEY` (a Netlify setting here, and a Worker secret there, with the same value).
- **Settings check:** after every successful deploy, `deploy-succeeded` tests the settings for
  real (one Hardcover request, one Zoho token), checks for a pasted asterisk mask, a missing
  encryption key, and an alert address that isn't an email, and logs anything wrong as a problem.
  The admin page shows the last result and can run it again. Values are never shown.
- **Logs:** functions write lines starting `[sequel-keeper]` (Netlify: Logs > Functions), with
  email addresses shortened, so you can follow each request, invite and set-up.

Settings (Project configuration > Environment variables), the same values as missing-cipher:
`ZOHO_CLIENT_ID`, `ZOHO_CLIENT_SECRET`, `ZOHO_REFRESH_TOKEN`, `ZOHO_MAIL_ACCOUNT_ID`, and
optionally `ZOHO_MAIL_FROM`, `ZOHO_ACCOUNTS_URL`, `ZOHO_MAIL_API_URL`, and `ALERT_EMAIL` (where
alerts go; defaults to the email address inside `APP_CONTACT`, then info@michellebrenner.com).

## Changing how often the scheduled check runs

Edit the `schedule` line in `netlify.toml` (for example `@daily`, `@weekly`, or a cron like `0 6 * * 1`) and redeploy. Nothing else changes.

## Notes and limits

- Hardcover allows 60 requests a minute. The browser calls `find-series` in small batches and pauses when the limit is near, so a large first import takes a few minutes. Every series is fetched once and shared by all readers, so later imports are faster.
- Hardcover hasn't yet confirmed in writing that a public app may use one server token. Ask on their Discord before launch (see the design doc).
- The Hardcover GraphQL field names in `netlify/lib/hardcover.mjs` follow their docs. Run one import against the real API early and adjust if a query errors.

## Tests, accessibility and security

`npm test` runs everything:

- Unit tests for imports, series changes and encryption.
- Security checks: no secrets in the code, sign-in required on every private endpoint, admin-only stats, test mode only under `netlify dev`, no inline scripts, `rel="noopener"` on new-tab links, and security headers in `netlify.toml`.
- An accessibility scan (axe, WCAG 2.1 AA) of every page and the main pop-ups in a headless browser. It uses your installed Google Chrome; without Chrome, run `npx playwright install chromium` once. With neither, the scan is skipped with a note.
- `npm audit` on the packages the site ships (development tools are left out).

Run only the accessibility scan with `npm run test:accessibility`.

`npm test` and `npm run test:browser` show a running count ("Tests: 12 of 46") and then a summary, naming only tests that failed or were skipped. `npm run test:verbose` lists every test by name.

`npm run test:browser` runs the browser tests: the real pages in Chrome against a stand-in server with a made-up library (`tests/browser`). They cover the shelves, book and series pages, worlds, sorting, Settings, imports, restore, the signed-out alpha form and the admin requests list. The report, with a screenshot of any failure, is `test-reports/browser/index.html`. `npm run test:all` runs everything.

### Tests run on every push

`npm install` turns on the pre-push hook (`.githooks/pre-push`; or once by hand: `git config core.hooksPath .githooks`). Every `git push` then:

1. Checks that the branch has at least as many tests as `origin/main` (`npm run check-tests`), and names any that went missing. No test is removed without Michelle agreeing first; when she has, push with `ALLOW_FEWER_TESTS=1 git push`.
2. Runs `npm run test:all` and stops the push if anything fails.

To push anyway (for example a work-in-progress branch): `git push --no-verify`.

## Accessibility

- Shelves and List layouts; List view is plain horizontal text with large tap targets.
- Status is never shown by color alone: every bookcase, tag and spine state has text or a shape.
- Lato for all small text; Josefin Sans only for large headings.
- Keyboard: one tab stop per shelf with arrow keys between books, skip links between bookcases, focus kept inside pop-ups and returned when they close.
- Honors the device's reduce-motion and dark-mode settings.
- `npm test` scans every page and pop-up, in light and dark mode and in both layouts, and checks the keyboard behavior.
- For what automation can't catch, see `docs/accessibility-testing.md` (VoiceOver checklist and a short script for testing with people).
