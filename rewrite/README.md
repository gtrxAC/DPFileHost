# Dumbphone File Host

A self-hostable temporary file hosting service for transferring files to old feature
phones and J2ME devices.

Public instance: <http://gtrxac.fi/fh>

## What it is for

Many old feature phones cannot easily receive files over Bluetooth, USB, or a memory
card. Often the only practical way to load content such as apps, ringtones, graphics,
or themes is to download it with the phone's built-in browser.

DP File Host lets you upload a file temporarily and gives you a short link that can be
opened on the phone. Links use short, T9-friendly file IDs, and the pages are simple
HTML/CSS that work without JavaScript.

## Requirements

- Node.js 22.5 or newer (Node.js 24 is recommended)
- No separate database server

The database uses Node's built-in `node:sqlite` module. In current Node.js releases it
may still print an `ExperimentalWarning` on startup. This is expected. You can suppress
it with `NODE_NO_WARNINGS=1` if desired, but the warning does not affect operation.

## Setup

```sh
npm install
npm start
```

The server listens on port 3000 by default. Open <http://localhost:3000/fh/>.

For development and testing:

```sh
npm test
```

## Configuration

Configuration is read from environment variables. No `.env` file is required.

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `BASE_URL` | empty | Public origin, for example `https://files.example.com` |
| `UPLOAD_DIR` | `./uploads` | Upload storage directory |
| `DB_PATH` | `./data/filehost.sqlite` | SQLite database file |
| `MAX_FILES` | `10` | Maximum files per upload |
| `MAX_TOTAL_SIZE` | `10485760` | Maximum total bytes per upload (10 MB) |
| `RATE_LIMIT_BYTES` | `52428800` | Upload bytes allowed per IP per window (50 MB) |
| `RATE_LIMIT_WINDOW_MS` | `3600000` | Rate-limit window (one hour) |
| `SIGNING_KEY_PATH` | `./exp.pem` | Darkman private key |
| `SIGNING_CERT_PATH` | `./static/fh/exp.cer` | Darkman certificate |
| `TRUST_PROXY` | `false` | Express trust-proxy setting |
| `CLEANUP_INTERVAL_MS` | `60000` | Expired-file cleanup interval |

`BASE_URL` should include the scheme and host, but no trailing slash. Set it to the
public address of the service in production. If it is not set, the app derives the
origin from each request; the host is validated, but production deployments should set
`BASE_URL` explicitly.

If the app is behind a reverse proxy, set `BASE_URL` to the public URL and set
`TRUST_PROXY=true` so client IP addresses and the request scheme are handled correctly.
The proxy should forward `X-Forwarded-For` and `X-Forwarded-Proto`.

## Limits and expiry

- Up to 10 files per upload.
- Up to 10 MB total per upload.
- Up to 50 MB per IP address per hour.
- Expiry choices: 15 minutes, 30 minutes, or 1 hour. The default is 1 hour.
- Expiry is checked on every download, even if the cleanup timer has not run yet.

Files are stored in `uploads/` using only their generated ID. The database stores the
original filename, size, selected permissions, and expiry time. A cleanup job removes
expired files and database rows. At startup, temporary uploads and files without a
matching database row are removed.

Old uploads from a previous installation are intentionally not migrated.

## How JAD generation works

For an uploaded JAR, the service can generate:

- a normal JAD at `/<id>.jad`
- a signed JAD at `/<id>.sjad`

The generated JAD uses the JAR's manifest, fills in `MIDlet-Jar-Size`,
`MIDlet-Jar-URL`, and `MIDlet-Info-URL`, and can sign the JAR with RSA-SHA1.

Signed JADs use the Darkman certificate by default:

- private key: `exp.pem`
- certificate: `static/fh/exp.cer`

Both paths can be changed with `SIGNING_KEY_PATH` and `SIGNING_CERT_PATH`. The key and
certificate are loaded only when a signed JAD is requested. If they are missing or
invalid, signed JAD generation returns an error, but the rest of the service keeps
working.

If an uploaded file that is already a JAD is requested at `/<id>.jad`, it is served
as-is. A signed JAD cannot be generated from an uploaded JAD; upload the JAR instead.

## Signed JAD permissions

The upload form includes common and advanced permission checkboxes. These are stored as
a list of stable permission IDs in the database, not as an order-dependent bitfield.

When a signed JAD is generated:

- the JAR manifest's `MIDlet-Permissions` (required permissions) are kept unchanged;
- the selected permission patterns are added to `MIDlet-Permissions-Opt`;
- duplicates are removed against both required and optional lists;
- if no permissions are selected, the manifest's permission attributes are left alone;
- selected permissions are never applied to unsigned JADs.

The permission catalog lives in `permissions.json`. It is not a complete list of all
J2ME permissions. If an app needs a permission that is not in the catalog, it should
already be declared in the app's manifest, and that declaration is preserved.

The default common selections are HTTP, Socket, Read files, Write files, BT client,
and BT server.

## Certificates and installation help

The certificate page is available at `/fh/cert`, and the certificate itself at
`/fh/exp.cer`. A generic J2ME installation guide, covering Nokia Series 40 and Sony
Ericsson phones, is available at `/fh/install`.

Sony Ericsson devices may also need `default_upgrade.xml`, and Nokia devices using the
MobiMB/Gammu method may need `ext_info.sys`. Both are provided under `/fh/`.

## No-JavaScript and old-browser behavior

- The upload form works without JavaScript.
- Advanced settings are rendered visible by default. A small ES5 script hides them and
  shows a toggle button only when JavaScript is available.
- Expiry times are always rendered as a complete UTC time on the server. When
  JavaScript is available, the page upgrades them to local time.
- Client scripts use ES5 syntax for compatibility with old phone browsers.

## Routes

| Route | Behavior |
|---|---|
| `GET /` | Redirect to `/fh/` |
| `GET /fh` | Upload form |
| `POST /fh` | Handle an upload |
| `GET /<id>` | Download with the original filename |
| `GET /<id>.<ext>` | Download named `<id>.<ext>` with the forced MIME type |
| `GET /<id>.jad` | Generate a JAD for a JAR, or serve an uploaded JAD |
| `GET /<id>.sjad` | Generate and sign a JAD for a JAR |
| `GET /<id>/d` | Minimal intermediate download page |
| `GET /fh/cert` | Certificate information |
| `GET /fh/exp.cer` | Darkman certificate |
| `GET /fh/install` | Installation guide |

## File and database locations

By default:

- uploaded files: `uploads/<id>`
- temporary uploads: `uploads/.tmp/<request>/`
- database: `data/filehost.sqlite`

The `uploads/` and `data/` directories are created automatically and are excluded from
git. The SQLite database can be backed up by copying the database file while the
service is stopped, along with any `-wal` and `-shm` files.

## Replacing the database adapter

All SQL lives under `lib/db/`. Routes and upload code use only the driver-agnostic API
from `lib/db/index.js`:

```js
openDatabase({ path }) -> {
  insertFile(record),
  getFile(id),
  deleteFile(id),
  deleteMany(ids),
  listExpired(now),
  listAll(),
  listIds(),
  transaction(fn),
  close()
}
```

`lib/db/node-sqlite.js` implements this API with `node:sqlite`. To use another database,
add a module with the same methods and change the export in `lib/db/index.js`. The schema
and transaction semantics are intended to stay the same.
