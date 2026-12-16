# spacepress.dev

The site runs on SpacePress. The homepage, handbook and examples live in `sp/app/`.
The interactive feature demos live in `sp/components/`. The RSVP form and its
client button both call `previewRsvp` in `sp/rsvp.ts`. It validates the request
and returns a preview without storing a booking.

## Updating the site

| Change | Source |
|---|---|
| Reference pages and blog posts | `content/docs/` and `content/posts/` |
| Handbook chapters | `sp/components/guide/` and the chapter list in `sp/data/handbook-sections.ts` |
| Quick Start text and commands | `sp/data/quick-start.ts`, `sp/app/quick-start/page.tsx`, and the Markdown twin in `scripts/generate-ai-assets.mjs` |
| Quick Start form handler | `../packages/create-spacepress/template/sp/server.ts` |
| Playground projects | `lib/site-examples.ts` and each project's `playground.json` |
| Browser editor and WordPress Playground runner | `browser/` and `lib/` |

Run `bun run bundle` in `www/` after changing source listings, content or
browser code. The build includes published Markdown in search, the agent
index and the full reference. It serves the index at `/docs-index.txt` because
WordPress handles `/llms.txt` in Studio. The build also writes the standard
`public/llms.txt` for static hosting.

On an existing site, review `spacepress sync status` before syncing. WordPress
keeps existing editable content during a build. Resolve conflicting editor
changes before publishing the corresponding search and Markdown files.
The example seeder preserves custom titles and descriptions.

## Deploying the reviewed website content

To publish reviewed content, run **Deploy www** and select **Publish reviewed
docs and blog changes**. With the ref blank, this uses the commit selected
by **Use workflow from** at dispatch time. To publish a specific reviewed
commit, enter its SHA as the ref. With content sync off, a blank ref still
selects the latest release.

The workflow reads the current records and deploy user through the authenticated
site API. It sends reviewed updates to WP-CLI over the same pinned SSH host
used for static assets. Large guides travel on standard input because the public
HTTP endpoint rejected a guide with a non-JSON 406. The WordPress sync abilities
check the expected digest and permissions for each record. The workflow then
reads back the records over HTTP before uploading code. If a later step fails,
rerun the same ref. Each completed record is recognized by its stored digest.
An unexpected WordPress edit requires review before continuing.

The review file in `tools/www-sync` pins each UID, the previous WordPress
sync digest, the digest of the Git source as a canonical JSON string, and
the expected WordPress digest after syncing to a disposable site. The old
draft may be absent, but a trashed record must stay trashed. Release jobs
cannot authorize writes. After the rollout, capture the agreed files and
bases through normal sync and retire this migration before the next content
change. The ordinary push check still runs.

## Build and run locally

Install the Node.js version in `../.node-version`, Bun 1.3.14, and the Rust
toolchain in `../rust-toolchain` with the `wasm32-unknown-unknown` target. From
the repository root, run:

```bash
PLUGINS_URL=http://localhost:8960 npm run build --prefix www
```

The command installs the locked dependencies, builds the native compiler and
WASM from this checkout, builds the featured examples and shared plugin ZIPs,
then bundles, checks, and compiles the website. WordPress is only needed to run
the compiled site.

```bash
cd www
../target/debug/spacepress dev --port 8960 --detach
../target/debug/spacepress sync --no-commit
SP_APP_PASSWORD="admin:<app-password>" npm run seed
```

Stop the local server with `../target/debug/spacepress dev stop`. The dev site and
its content remain on disk.

## Test a fresh WordPress install

Run these commands from the repository root after building with the local
`PLUGINS_URL` above. Keep port 8960 free for the suite.

```bash
(cd www && bun x --no-install playwright-core install chromium-headless-shell)
npm exec --yes --package=typescript@5.9.3 -- tsc --project www/tsconfig.json
node scripts/check-www-examples.mjs
php -d memory_limit=768M tools/www-sync/test.php
npm test --prefix www
```

The content sync test uses PHP with SQLite and the pinned WP-CLI download.
CI installs Chromium with `--with-deps` on Linux. The suite copies the site into
a temporary project, starts WordPress on SQLite, syncs Markdown, and seeds the
examples before running Chromium. It stops and removes its own site afterward.
To use another port, set `SP_WWW_PORT` for the tests and use the same port in
`PLUGINS_URL` when building.

## Serve the Playground ZIPs

Publish `site.js`, the hashed `interactive-*.js`, `trees-*.js`, `compiler-worker-*.js`,
`highlight-worker-*.js` and `play-data-*.js` modules, `compiler.wasm` and both JSON catalogs together.
Serve both workers from the same origin as the page. Quick Start displays
source until a visitor chooses **Edit & run**. Selecting a sandbox preset
also starts the editor. Playground starts on open. These editors and the
homepage demos share a Web Worker that loads and runs the compiler.
A separate worker highlights files and diffs before the editor attaches.
Incremental edits still use the editor’s local tokenizer. If the highlighting
worker cannot start, the editor falls back to local rendering.
File trees load separately. Playground imports only the selected
example as a module so the host can cache it like other static scripts. Keep
`play-data-v2.json` and the text-only `play-data.json` available for older
tabs and rollbacks.

**Run in WordPress** fetches ZIPs from `/playground-plugins/` at the origin
recorded in `public/play-data-v2.json`. Set `PLUGINS_URL` to the destination's
origin when building. The default is `https://spacepress.dev`. The destination
must send CORS headers that allow `https://playground.wordpress.net` to fetch
the ZIPs. The browser suite checks cross-origin fetches against the local build.
Chrome may prompt for local network access when you open WordPress Playground
with ZIPs hosted on localhost or a private network.
