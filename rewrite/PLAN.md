# DP File Host — Rewrite Plan

**Status:** planning only; implementation has not started.
**Rewrite location:** `rewrite/` (self-contained replacement app).
**Original app:** the repository root (`../`).
**Date:** 2026-12-03.

This document is intended to be self-contained. It records the confirmed requirements,
the problems in the current code, the design decisions, and the implementation order.

---

## 1. Purpose

Build a clean rewrite of **The Dumbphone File Host**, a temporary file host for old
feature phones and J2ME devices.

The service must:

- run on Node.js and Express
- store uploaded files in the local `uploads/` folder
- store metadata in a local database, with no separately hosted database server
- use short, T9-friendly file IDs in URLs
- work well on basic phone browsers with simple HTML/CSS
- be fully usable without JavaScript
- generate JAD files for JAR uploads on demand
- generate signed JAD files using the commonly available Darkman certificate/key
- support file expiry choices (15 minutes, 30 minutes, 1 hour)
- support selecting signed-JAD permissions
- hide the advanced settings by default when JavaScript is available, while keeping
  them visible and usable when JavaScript is unavailable

The rewrite must preserve the existing minimal UI and URL scheme, but not the current
implementation.

---

## 2. Confirmed decisions

These are the decisions agreed for the rewrite.

| Area | Decision | Status vs. first draft |
|---|---|---|
| Runtime | Node.js, current version preferred | unchanged |
| Web framework | Express latest (Express 5.x) | confirmed |
| Metadata store | `node:sqlite`, isolated in a modular DB adapter | **changed to `node:sqlite`** |
| DB backup plan | Keep a driver-agnostic DB module so another DB can replace it if/when necessary | added |
| File storage | Files in `uploads/`, named only by generated ID | unchanged |
| MIME types | Loaded from `mime.json` for easy additions | **new** |
| Templates | EJS with HTML in separate files | **new** |
| Upload limits | 10 files max, 10 MB total per upload | confirmed |
| Rate limit | 50 MB per IP per hour | unchanged |
| File expiry | 15 minutes, 30 minutes, or 1 hour; default 1 hour | unchanged |
| Advanced settings | Hidden by JS when available; always visible without JS | **changed** |
| Signed permissions | Merge selected permissions into `MIDlet-Permissions-Opt` | confirmed |
| Signing material | Darkman key/cert kept in source tree, configurable | confirmed |
| Legacy uploads | Not migrated or kept | confirmed |
| Expiry display | UTC fallback rendered by server; JS upgrades to local time | **new** |
| UI JavaScript | Optional; client scripts must be ES5 for old browsers | unchanged |

---

## 3. What the current code does, and why it cannot be patched safely

The current worktree contains an incomplete modification that changes the stored
filename format to:

```text
originalname_ID_permissionBitfield_expiry
```

but most of the rest of the code still expects:

```text
originalname_ID_expiry
```

Specific failures in the current branch:

1. **Downloads are broken.**
   `findFileFromID()` reads `parts[parts.length - 2]`, which is now the permission
   bitfield instead of the file ID. Files uploaded by the current branch cannot be
   found by their download links.

2. **Filename parsing is inconsistent.**
   `downloadFile()` uses `slice(0, -2)` to recover the original name, which now leaves
   the file ID in the name. JAD route regular expressions also still expect the old
   filename layout.

3. **Collision detection is broken.**
   `generateFileID()` still checks `_\w{6}_\d+$`, which no longer matches the new
   filename format.

4. **The upload pipeline uses two multer passes.**
   The first `multer().fields(fields)` consumes the request stream, so the second
   `upload` middleware sees an already-consumed body. It also does not accept the
   actual file field. The commented-out error handler turns these failures into
   generic 500 responses.

5. **Permissions are read too early.**
   The multer `filename` callback reads `req.body`, but body fields are not reliably
   available there. The form also places the file input before the permission fields,
   so the bitfield would be all zeros in practice.

6. **The permission helper is both unused and broken.**
   `permissionsAttributeFromBitfield()` is never called, and inside it
   `result.concat(...permValue)` discards the returned array. It would always return
   an empty string.

7. **`duration` is ignored.**
   The form submits it, but every file still expires after one hour.

8. **The settings menu depends on JavaScript.**
   Without JS the menu is visible but the button does nothing; with JS it works.
   The requirement is to keep it usable without JS and hidden when JS is available.

9. **The HTML contains invalid markup.**
   Checkboxes use `<input ...>Text</input>` instead of proper labels.

10. **There are unrelated security and reliability problems.**
    User-controlled filenames and the `Host` header are inserted into HTML, temp
    copies are made in `/tmp`, expiry is not checked during downloads, rate limits leak
    memory, and JAD generation has hardcoded config.

The rewrite should discard this incomplete diff rather than trying to repair it.

---

## 4. Problems to fix from the original implementation

The following list combines the original code review with the confirmed rewrite goals.
Items marked **unchanged** were already part of the first plan.

### Security

| Problem | Fix |
|---|---|
| Original filename is inserted unescaped into result HTML (stored XSS) | EJS `<%= %>` escaping for every user value |
| `Host` header is used directly in links and JAD URLs | Prefer `BASE_URL`; validate fallback host |
| User filename is embedded in filesystem paths and `/tmp` paths | Store files as `uploads/<id>` only |
| Downloads copy files to `/tmp` and then delete them | Stream directly from `uploads/` |
| No explicit `Content-Disposition` | Set it explicitly for old-phone compatibility |
| Private key/cert are hardcoded | Keep Darkman defaults but make paths configurable |
| Invalid JARs produce 500s | Catch JAD errors and return clean 4xx responses |
| No multipart size/field/part limits | Configure multer limits and aggregate byte counting |
| Rate-limit map never pruned | Prune, cap, and reserve in-flight bytes |
| Expiry is only checked by periodic cleanup | Check `expires_at` on every download |

### Correctness

| Problem | Fix |
|---|---|
| Filename is the database | SQLite row keyed by ID; original name stored separately |
| ID collision race | DB primary key + retry |
| ID collision regex uses stateful `/g` `.test()` | Remove regex scanning; use DB uniqueness |
| Multiple files get separate expiry times | Compute one `expiresAt` per request |
| `duration` ignored | Strict allowlist parsing |
| Permission bitfield is order-dependent | Store JSON array of stable permission IDs |
| PIM read-only/read-write mappings are swapped | Correct patterns and test them |
| Manifest parser can drop the final attribute | Rewrite line-by-line parser |
| JAD URL is hardcoded to `http://` | Use `BASE_URL` |
| `.jar` checks are partly case-sensitive | Normalize extensions |
| Uploaded JAD handling is inconsistent | Explicit type handling from stored filename |

### Reliability / UX

| Problem | Fix |
|---|---|
| No custom error handler | Central error middleware and friendly error page |
| No graceful shutdown | Close server, timer, and DB on SIGINT/SIGTERM |
| Aborted uploads leave temp files | Per-request temp dir; cleanup on error and startup |
| Old-browser CSS relies on flexbox/fit-content | Simple block layout with fallbacks |
| Settings only work with JS | JS hides them; no-JS keeps them visible and usable |
| Limited MIME handling | `mime.json` map with overrides |
| Temp download copies race | Remove temp copies entirely |
| Cleanup interval allows 15-minute files to live much longer | Enforce at request time and clean every minute |

---

## 5. Architecture overview

```text
Upload:
  POST /fh
    -> rate-limit precheck
    -> multer writes files to uploads/.tmp/<request>/
    -> validate count/size/duration/permissions
    -> allocate T9 ID for each file
    -> insert metadata row
    -> atomically rename temp file to uploads/<id>
    -> render result page

Download:
  GET /<id> or /<id>.<ext>
    -> validate ID
    -> look up metadata
    -> reject if missing/expired
    -> stream uploads/<id> with explicit MIME and disposition

JAD:
  GET /<id>.jad or /<id>.sjad
    -> look up metadata
    -> verify original file is a JAR (or serve uploaded JAD for .jad)
    -> generate JAD string from JAR manifest
    -> optionally sign it and merge selected permissions
    -> send as text/vnd.sun.j2me.app-descriptor
```

The rewrite is a self-contained Node project inside `rewrite/`. It will not modify the
original app until it is ready to replace it.

---

## 6. Proposed directory layout

```text
rewrite/
  PLAN.md
  package.json
  package-lock.json
  index.js                 # starts the server, graceful shutdown
  filehost.js              # Express router
  jadmaker2.js             # ported/refactored JAD generator
  permissions.json         # permission catalog data
  mime.json                # extension -> MIME type
  exp.pem                  # default Darkman private key
  lib/
    config.js
    db/
      index.js             # driver-agnostic DB API
      node-sqlite.js       # node:sqlite adapter
      schema.js            # schema and migrations
    ids.js
    permissions.js
    mime.js
    uploads.js
    download.js
    jad.js
    rate-limit.js
    cleanup.js
    views.js              # small view helpers only
  views/
    upload.ejs
    result.ejs
    download.ejs
    error.ejs
    partials/
      head.ejs
      footer.ejs
      expiry-script.ejs
      settings-script.ejs
  static/
    fh/
      style.css
      cert/
        index.html
      exp.cer
  data/                    # gitignored; SQLite database
  uploads/                 # gitignored; uploaded files and .tmp/
  test/
    db.test.js
    ids.test.js
    permissions.test.js
    mime.test.js
    jad.test.js
    routes.test.js
```

Assets to copy or port from the original project:

- `exp.pem`
- `static/fh/exp.cer`
- `static/fh/cert/index.html`
- `jadmaker2.js` (then refactor)
- `permissions.json` (then restructure)
- certificate-related text/links

The original code had a guide to Discord J2ME installation guide after uploading a JAR, which showed how to install certificate for installing signed JADs. This external link should not be used anymore. Instead, a guide based on the https://github.com/gtrxAC/Discofi/blob/master/INSTALL.md Discofi installation guide (Nokia S40 and Sony Ericsson) should be included as a static HTML, reformatted to have more generic wording applicable to all J2ME apps, not just Discofi.

---

## 7. Configuration

Use environment variables with defaults. No `.env` dependency is required.

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `BASE_URL` | empty | Public origin, e.g. `https://files.example.com` |
| `UPLOAD_DIR` | `./uploads` | Upload storage |
| `DB_PATH` | `./data/filehost.sqlite` | SQLite file |
| `MAX_FILES` | `10` | Files per upload |
| `MAX_TOTAL_SIZE` | `10485760` | 10 MB total per upload |
| `RATE_LIMIT_BYTES` | `52428800` | 50 MB per IP per window |
| `RATE_LIMIT_WINDOW_MS` | `3600000` | One hour |
| `SIGNING_KEY_PATH` | `./exp.pem` | Darkman private key |
| `SIGNING_CERT_PATH` | `./static/fh/exp.cer` | Darkman certificate |
| `TRUST_PROXY` | `false` | Express trust-proxy setting |
| `CLEANUP_INTERVAL_MS` | `60000` | Expiry cleanup interval |

Notes:

- `BASE_URL` should include scheme and host but no trailing slash.
- If `BASE_URL` is unset, derive it from the request, but validate the host and escape
  all rendered values. Production deployments should set it explicitly.
- If the app is behind a reverse proxy, set `TRUST_PROXY` and `BASE_URL` correctly.

---

## 8. Database design

### 8.1 Schema

```sql
CREATE TABLE files (
  id            TEXT PRIMARY KEY,
  original_name TEXT NOT NULL,
  size          INTEGER NOT NULL,
  permissions   TEXT NOT NULL DEFAULT '[]',
  expires_at    INTEGER NOT NULL,
  created_at    INTEGER NOT NULL
);

CREATE INDEX idx_files_expires_at ON files(expires_at);
```

- `id`: 6-character T9 ID.
- `original_name`: sanitized display/download name.
- `size`: bytes, used for limits and diagnostics.
- `permissions`: JSON array of permission IDs.
- `expires_at`: epoch milliseconds.
- `created_at`: epoch milliseconds.
- The file on disk is `UPLOAD_DIR/<id>`; no extension and no user-controlled path.
- `PRAGMA user_version` is used for schema versioning.

### 8.2 Modular adapter

`lib/db/index.js` should expose a driver-agnostic API:

```js
openDatabase({ path }) -> {
  insertFile(record),
  getFile(id),
  deleteFile(id),
  deleteMany(ids),
  listExpired(now),
  listAll(),
  close()
}
```

`lib/db/node-sqlite.js` implements it with `node:sqlite`:

```js
const { DatabaseSync } = require("node:sqlite");
```

Implementation requirements:

- `PRAGMA journal_mode = WAL` for file databases
- `PRAGMA busy_timeout = 5000`
- prepared statements
- a transaction helper (`BEGIN` / `COMMIT` / `ROLLBACK`)
- unique-constraint errors surfaced to the upload layer so ID generation can retry
- `:memory:` support for tests
- clean `close()` for shutdown

### 8.3 Backup plan

`node:sqlite` is the confirmed primary driver. To limit risk:

- no route or upload code calls SQLite directly
- all SQL lives in `lib/db/`
- a future `lib/db/*.js` can implement the same API with another DB driver if e.g. `node:sqlite` ever gets discontinued
- the schema and transaction semantics stay unchanged

Document in the README that Node’s SQLite API is currently experimental/RC and may
produce an `ExperimentalWarning`. A deployment can suppress the warning if desired.

---

## 9. File IDs

Keep the existing T9-friendly scheme.

```js
const alphabet = ["a", "d", "g", "j", "m", "p", "t", "w"];
```

Rules:

- exactly 6 characters
- only letters that are the first letter of a T9 key
- no two identical letters in a row
- lowercase in generated URLs
- accept uppercase IDs in requests and normalize to lowercase
- validate with `^[adgjmptw]{6}$`
- insert into SQLite and retry on a primary-key collision (for example, up to 20 times)
- do not scan the uploads directory

The six-character space is small (8 × 7⁵ = 134,456 combinations), but the service is
short-lived and collisions are handled by the DB constraint. Keep six characters for
typability.

---

## 10. Permissions catalog

Replace the positional bitfield with a stable catalog in `permissions.json`.

Suggested structure:

```json
[
  {
    "id": "http",
    "label": "HTTP",
    "patterns": [
      "javax.microedition.io.Connector.http",
      "javax.microedition.io.Connector.https"
    ],
    "advanced": false
  }
]
```

Rules:

- form field names are `perm_<id>`
- selected IDs are stored as a JSON array in `files.permissions`
- unknown IDs are ignored
- order is not significant
- duplicate patterns are deduplicated
- group rendering uses the `advanced` flag
- keep the current default common selections:
  - HTTP
  - Socket
  - Read files
  - Write files
  - BT client
  - BT server

Fix these existing catalog errors while restructuring:

- PIM read-only must use `.readonly` patterns.
- PIM read-write must use `.readwrite` patterns.

The permissions catalog JSON is not a full list of all permissions available in all J2ME devices, so if the app being uploaded contains any permissions not listed in the JSON, they should be kept as-is. Only the permission IDs defined by the uploader are checked for their existence.

### Signed JAD merge semantics

J2ME has two types of app permissions that can be selected by the app dev or the user of the service when uploading:
* `MIDlet-Permissions` (permissions required for the app to function at all)
* `MIDlet-Permissions-Opt` (permissions that the app can use, but the app can function without them, just with degraded functionality).

Not all apps will have these already defined, as these are generally more needed for signed JADs. These are comma separated, generally with a space after the comma. DP File Host will only touch the optional permissions.

For signed JAD generation:

1. Read the manifest’s existing `MIDlet-Permissions` (required) and
   `MIDlet-Permissions-Opt` (optional) values.
2. Keep required permissions unchanged.
3. Add the user-selected permission patterns to `MIDlet-Permissions-Opt`.
4. Remove duplicates against both required and optional sets.
5. If no permissions are selected, leave the manifest values unchanged.
6. Do not apply selected permissions to unsigned JADs.

---

## 11. Upload pipeline

### 11.1 Limits

- maximum 10 files per request
- maximum 10 MB total per request
- maximum 50 MB per IP per hour
- file parts and form fields have defensive limits
- the page text is: **“up to 10 files / 10 MB total”**

### 11.2 Multer

Use one multer pass only:

```js
upload.array("file", MAX_FILES)
```

Storage:

- destination: `uploads/.tmp/<request-id>/`
- filename: a random temporary name

Use a custom storage engine or counting transform that tracks the aggregate number of
bytes across all files and aborts the request as soon as the total exceeds 10 MB. A
post-parse size check alone is not sufficient because it allows temporary disk
exhaustion.

Set multer limits for:

- `fileSize` (10 MB maximum for a single file)
- `files`
- `fields`
- `fieldSize`
- `parts`

### 11.3 Validation

- At least one file must be present.
- At most 10 files.
- Total bytes must be between 1 byte and 10 MB.
- `duration` must be one of `15m`, `30m`, `1h`; default to `1h`.
- Original filenames are sanitized for display/download:
  - remove path separators and control characters
  - cap length
  - preserve a useful extension
  - never use the name as a filesystem path
- JAR/JAD detection uses a lowercased extension.

### 11.4 Persistence

Compute one `expiresAt` for the entire request.

For each uploaded file:

1. Generate a unique ID.
2. Insert the DB row.
3. Atomically rename the temp file to `uploads/<id>`.
4. If the rename or insert fails, remove the row/file and fail the whole request.

Use a transaction where possible and clean up filesystem artifacts on failure. Remove
the request temp directory after success or failure.

### 11.5 Rate limiting

Per-IP fixed window:

- store `{ windowStart, bytes, pending }`
- prune expired entries periodically
- cap map size
- reserve bytes for in-flight requests
- release the reservation and charge actual bytes only after a successful upload
- return `429` with `Retry-After` when the limit is exceeded

This prevents parallel uploads from bypassing the byte limit.

---

## 12. Routes

Use explicit regex routes compatible with Express 5.

| Route | Behavior |
|---|---|
| `GET /` | Redirect to `/fh/` |
| `GET /fh`, `GET /fh/` | Render upload form |
| `POST /fh` | Handle upload, render result |
| `GET /:id` | Download with original filename |
| `GET /:id.:ext` | Download named `id.ext`, MIME based on `ext` |
| `GET /:id.jad` | Generate JAD for JAR; serve uploaded JAD as-is |
| `GET /:id.sjad` | Generate and sign JAD for JAR; 400 otherwise |
| `GET /:id/d` | Minimal download-links page |
| `GET /fh/cert` | Static certificate instructions |
| `GET /fh/exp.cer` | Static certificate |

Route rules:

- IDs are case-insensitive on input and normalized to lowercase.
- Use regex routes, for example:

```js
/^\/([adgjmptw]{6})$/i
/^\/([adgjmptw]{6})\.([a-z0-9]{1,12})$/i
/^\/([adgjmptw]{6})\/(d)$/i
```

- Check expiry on every download.
- If the DB row exists but the file is missing, delete the row and return 404.
- If expired, delete asynchronously and return 404.
- Set `Cache-Control: no-store` for result/download responses where appropriate.
- Add a custom 404 and error handler.

---

## 13. Download behavior

Serve directly from `uploads/<id>`; do not copy to `/tmp`.

### Content type

Load `mime.json` once and expose:

```js
getMimeForExtension(ext)
getMimeForFilename(name)
```

Rules:

- `GET /:id` uses the original filename’s extension.
- `GET /:id.ext` uses the URL extension, preserving the current “force a file
  name/type” behavior.
- unknown extensions fall back to `application/octet-stream`.
- generated JAD and signed JAD use `text/vnd.sun.j2me.app-descriptor`.
- keep `.nth` and `.thm` overrides in the JSON.

### Content-Disposition

- `GET /:id` → original filename (sanitized)
- `GET /:id.ext` → `id.ext`
- generated JAD / signed JAD → sanitized original base name + `.jad`
- fallback for generated JADs → `id.jad`

This gives modern browsers the original name while old phones that ignore
`Content-Disposition` still receive a usable extension.

Use Express’s `res.sendFile` with explicit headers. Express handles ranges and
streaming.

---

## 14. JAD and signing

### 14.1 `jadmaker2.js` changes

Keep the existing signing approach, but refactor:

```js
createJadFromJar(jarPath, {
  jarUrl,
  infoUrl,
  sign,
  permissions,
  privateKey,
  certificate
}) -> jadString
```

Changes:

- return the JAD as a string instead of writing a temp file
- accept key/cert/URLs as options
- read signing material from config
- set `MIDlet-Jar-Size`
- set `MIDlet-Jar-URL` from `BASE_URL + "/" + id + ".jar"`
- set `MIDlet-Info-URL` from `BASE_URL`
- merge permissions as described in section 10
- for signed JADs:
  - sign the JAR bytes with RSA-SHA1
  - add `MIDlet-Jar-RSA-SHA1`
  - add `MIDlet-Certificate-1-1` as base64 DER
- preserve the manifest’s required permissions
- treat invalid JARs / missing manifests as client errors (422)
- limit accepted manifest size
- keep `parseJad` and `createJad` exported for tests if useful

### 14.2 Manifest parser

Rewrite `parseJad()` line by line:

- normalize CRLF/CR to LF
- support continuation lines beginning with a space
- split on the first colon
- preserve attribute order
- reject duplicate attributes with a clear error
- correctly parse the final attribute even without a trailing newline

### 14.3 Signing material

Defaults in the rewrite:

- `exp.pem`
- `static/fh/exp.cer`

Both can be overridden with `SIGNING_KEY_PATH` and `SIGNING_CERT_PATH`.

Load lazily:

- If signing material is missing or invalid, only `.sjad` fails.
- The rest of the service still runs.
- Return 503 for signed-JAD requests with a clear message.

---

## 15. Views and UI

### 15.1 EJS templates

Use EJS and keep HTML out of JavaScript:

- `views/upload.ejs`
- `views/result.ejs`
- `views/download.ejs`
- `views/error.ejs`
- `views/partials/head.ejs`
- `views/partials/footer.ejs`
- `views/partials/expiry-script.ejs`
- `views/partials/settings-script.ejs`

Express setup:

```js
app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));
```

Use `<%= %>` for every user-controlled value. Never use raw output for filenames,
messages, host names, or URLs.

Remove `static/fh/index.html`; the upload page is rendered by EJS. Keep the certificate
page and certificate file under `static/fh/`.

### 15.2 Upload page

Keep the existing minimal structure:

- title: “The Dumbphone File Host”
- subtitle: “up to 10 files / 10 MB total”
- multipart form posting to `/fh`
- file input (`multiple`, but usable with one file)
- advanced settings section
- submit button

Advanced settings contain:

- expiry select: 15 minutes / 30 minutes / 1 hour (default 1 hour)
- common permission checkboxes
- advanced permission checkboxes
- a short note about signed apps and the Darkman certificate

### 15.3 Advanced settings visibility

Do **not** use a checkbox hack or `<details>` for this.

Server-render the settings section **visible** and the toggle button **hidden**.

A small ES5 script at the end of the page then:

1. hides the settings section
2. reveals the “Settings” button
3. wires up the open/close toggle

Result:

- JS available: settings hidden by default and toggleable.
- JS disabled or script fails: settings stay visible, and no inert button is shown.
- Old browsers: form remains fully usable.

Client scripts must be ES5:

- `var`, not `let`/`const`
- function expressions, not arrow functions
- no template literals
- no optional chaining
- no required `Intl` APIs

### 15.4 Result page

For each uploaded file show:

- escaped original filename
- usable absolute URL(s)
- for JARs: JAR, JAD, and signed-JAD links
- for JAD uploads: JAD link
- expiry information
- certificate/guide note when JARs are present
- “Upload another file” link

Prefer the `/:id.ext` URL form for files with extensions because it is the most reliable
for old devices. `GET /:id` remains available for the original filename.

### 15.5 Download page (`/:id/d`)

Keep a minimal page for devices that need an intermediate page:

- escaped filename
- download link(s)
- JAR/JAD/signed-JAD links when applicable
- expiry fallback
- back link

The user should be aware of the download intermediate page, there should be a note that if download doesnt work, they could try intermediate page if the error message possibly suggests so, for example "Unsupported file type".

### 15.6 CSS

Use simple, old-browser-friendly CSS:

- system `sans-serif`
- no external font
- block layout, not flexbox-dependent
- simple borders, padding, and max width
- graceful fallback if `max-width`, `border-radius`, etc. are unsupported

---

## 16. Expiry display and local time

The server must always render a complete UTC fallback.

Template shape:

```html
File expires at
<span class="expiry" data-expires-at="<%= expiresAt %>">
  <%= utcTimeLabel %>
</span>
```

- `expiresAt` is epoch milliseconds.
- `utcTimeLabel` is complete on its own, for example `12:34 UTC`.
- If the UTC date differs from the current UTC date, include the date, for example
  `2026-12-04 00:05 UTC`.

Shared ES5 script:

```js
(function () {
  var els = document.getElementsByClassName("expiry");
  for (var i = 0; i < els.length; i++) {
    var el = els[i];
    var ms = Number(el.getAttribute("data-expires-at"));
    if (!ms) continue;
    try {
      var d = new Date(ms);
      el.textContent = d.toLocaleString() + " (your time)";
    } catch (e) {
      // Leave the UTC fallback in place.
    }
  }
})();
```

Graceful fallback:

- no JS → UTC remains
- JS error or unsupported locale API → UTC remains
- local time is used only when the browser can format it

Use the same partial on the result page and download page.

---

## 17. Expiry and cleanup

### On every request

- look up the row
- if missing: 404
- if `expires_at <= Date.now()`: 404 and schedule deletion

### Periodic cleanup

- run at startup and every 60 seconds by default
- query `listExpired(now)`
- delete the file, then the row
- treat missing files as already deleted
- log unexpected deletion errors and keep the row for retry

### Startup cleanup

- ensure `UPLOAD_DIR`, `UPLOAD_DIR/.tmp`, and the DB directory exist
- remove all contents of `UPLOAD_DIR/.tmp`
- load all DB IDs
- remove files in `UPLOAD_DIR` that have no matching row (legacy files or crash
  orphans)
- never remove files that have valid rows

Legacy files are intentionally not migrated. Because old files expire within an hour,
removing them is acceptable.

---

## 18. Security checklist

- EJS auto-escaping for all user-controlled values.
- Prefer `BASE_URL`; validate any request-derived host.
- Files named only by generated IDs.
- No user-controlled path components.
- Prepared SQL statements only.
- Explicit `Content-Disposition` and MIME headers.
- Multipart limits and aggregate byte counting.
- Rate limiting with in-flight reservation.
- Limit JAR manifest size.
- Catch JAR/zip errors and return 4xx.
- No stack traces in HTTP responses.
- Do not serve the uploads directory statically.
- Keep signing keys out of HTTP responses and logs.
- Add minimal security headers:
  - `X-Content-Type-Options: nosniff`
  - `X-Frame-Options: DENY`
  - `Referrer-Policy: no-referrer`
- Optionally add a CSP later; inline ES5 scripts would require a nonce or external files.

---

## 19. Error handling and logging

- Central Express error middleware.
- Map multer errors to friendly 400/413 responses.
- Return:
  - 400 for missing fields, invalid duration, bad requests
  - 404 for missing/expired files
  - 413 for size limits
  - 422 for invalid JARs
  - 429 for rate limits
  - 503 for unavailable signing material
- Log unexpected errors server-side without exposing internals to clients.
- Log cleanup failures.
- On SIGINT/SIGTERM:
  - stop accepting requests
  - clear cleanup timer
  - close the database
  - exit

Each error HTML should be user-friendly, not just rely on an error code but also tell the user what happened and if there are possible solutions.

---

## 20. Dependencies

Target current versions:

```json
{
  "dependencies": {
    "adm-zip": "^0.5.16",
    "ejs": "^3.x",
    "express": "^5.x",
    "multer": "^2.x"
  },
  "devDependencies": {
    "supertest": "^7.x"
  },
  "engines": {
    "node": ">=22.5"
  }
}
```

No database dependency is needed because `node:sqlite` is built in.

The rewrite folder should have its own `package.json`, lockfile, `.gitignore`, and
node_modules (ignored).

---

## 21. Testing plan

### Unit tests

- ID generation: alphabet, length, no consecutive duplicates, retry behavior
- duration parsing and defaulting
- permission selection, unknown IDs, deduplication
- PIM read-only/read-write mappings
- MIME lookup and fallbacks
- filename sanitization
- JAD manifest parsing:
  - final attribute without trailing newline
  - continuation lines
  - duplicate attribute error
- JAD generation:
  - Jar-Size, Jar-URL, Info-URL
  - required permissions preserved
  - selected permissions merged into optional
  - signature and certificate present when signing
- DB adapter against `:memory:`
- transaction rollback behavior

### Integration tests with supertest

- upload one file and multiple files
- result page contains escaped filename and correct links
- download via `/:id` and `/:id.ext`
- MIME overrides for `.nth`, `.thm`, `.jar`, `.jad`
- JAR → `.jad`
- JAR → `.sjad`
- uploaded JAD served by `.jad`
- `.sjad` on non-JAR returns 400
- expired file returns 404 before cleanup runs
- missing file row is handled
- path-traversal-style filenames cannot escape `uploads/`
- XSS-style filenames are escaped
- oversized file, too many files, too much total data
- rate limit returns 429 with `Retry-After`
- missing file field and unknown fields
- invalid duration
- ID collisions retry successfully

### Manual checks

- upload page without JavaScript: settings are visible and form works
- upload page with JavaScript: settings are hidden and toggle works
- result page without JavaScript: UTC expiry is shown
- result page with JavaScript: local-time expiry replaces UTC when supported
- layout at narrow feature-phone widths
- certificate page and signed-JAD instructions still work

---

## 22. README / documentation updates

The rewrite README must cover:

- what the service is for (like in the original readme)
- a mention of the public instance (same url, like in original)
- Node version and `node:sqlite` status
- setup and `npm install`
- environment variables
- `BASE_URL` and reverse-proxy setup
- upload limits and expiry policy
- where files and DB live
- Darkman key/cert defaults and how to replace them
- how signed JAD permissions work
- no-JS and old-browser behavior
- replacement path for the DB adapter

---

## 23. Implementation order

1. Create the self-contained `rewrite/` project with `package.json`, config, and
   gitignore entries.
2. Copy and inspect the existing assets:
   - `jadmaker2.js`
   - `exp.pem`
   - `static/fh/exp.cer`
   - certificate page
   - original `permissions.json`
3. Implement `lib/db/` (`node:sqlite` adapter, schema, transactions) and its tests.
4. Implement ID generation, MIME loading, and the permission catalog.
5. Create EJS views, partials, and old-browser CSS which are visually similar to the ones in the old code (plain white background, black text).
6. Implement upload handling:
   - multer + temp storage
   - aggregate byte limit
   - validation
   - DB rows
   - atomic renames
   - rate limiting
7. Implement download routes, MIME/disposition headers, and the `/:id/d` page.
8. Refactor JAD generation, manifest parsing, signing, and permission merging.
9. Add expiry cleanup, startup orphan cleanup, error handling, and graceful shutdown.
10. Write unit and integration tests.
11. Update README and run manual no-JS/old-browser checks.

---

## 24. Non-goals / assumptions

- No user accounts, authentication, or admin UI.
- No long-term storage; files are intentionally temporary.
- No migration of old upload files.
- No manual deletion or editing of already uploaded files.
- The first version assumes a single Node process.
- The in-memory rate limiter is per process.
- No S3/object storage.
- No client-side upload progress required.
- Scalability is not a large concern; the service has a relatively small user base.