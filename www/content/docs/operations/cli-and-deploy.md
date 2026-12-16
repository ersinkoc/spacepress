---
uid: zr_3f4039830d3c09ef98d3
title: CLI & Deployment
description: Build, check, export, push, doctor, plugin packaging, and production hosting options.
order: 1
status: published
publishedAt: 2026-11-21T09:14:00.000Z
---
## Build commands

Run the project's CLI with `npx spacepress` from the directory that contains `spacepress.config.ts`. For a command's arguments, run `npx spacepress help <command>`.

| Command | What it does |
|---|---|
| `spacepress dev` / `dev stop` / `dev status` | Start local WordPress and rebuild on save. Use `dev --detach` to run in the background. Check the URL with `dev status --json`. Stopping the site preserves its data. |
| `spacepress check [--json] [--frozen] [--fix]` | Compile and type-check in memory. Use `--json` for diagnostics, lint warnings, and route plans. Run `--fix` separately to apply supported lint fixes. |
| `spacepress generate [dir] [--quiet] [--frozen]` | Recreate editor types, API references, the typed client, OpenAPI and theme CSS. Leaves migrations, locks and WordPress plugins untouched. |
| `spacepress build [--frozen] [--quiet] [--out dir]` | Write the WordPress plugins to `sp/dist/wp-content/plugins/`, plus migrations, types, `api`, the typed client and OpenAPI. `--frozen` fails when a lock would change. |
| `spacepress frontend` | Bundle [browser entries and stylesheets](/docs/core/pages-and-islands#react-islands-with-npm-packages) into `public/` with Vite. Build, dev, push, and export run this step automatically. |
| `spacepress export [--site <url>] [--subset-fonts]` | Write [static pages](/docs/core/pages-and-islands#static-export) to `sp/dist/static/` (`output: "static"`). |
| `spacepress add <module>` | Copy `shop`, `db` or `api-reference` into the project as files you own. |
| `spacepress init [--github] [--check]` | Write `AGENTS.md`, `.mcp.json` and the agent skills. See [MCP & AI Agents](/docs/operations/mcp-and-agents). |
| `spacepress mcp [--allow-remote-read] [--allow-writes]` | Start the local stdio MCP server with embedded docs, schema inspection, and compiler checks. |
| `spacepress sync` | Sync content files with site records. See [Markdown sync](/docs/integrations/markdown-sync). |
| `spacepress plugin [--out spacepress.zip]` | Write the SpacePress plugin to upload in wp-admin. |
| `spacepress login <site-url>` / `spacepress logout <site-url>` | Approve an application password for a site in the browser, or forget it. |
| `spacepress push [--site <url>] [--dry-run]` | Compile, install the plugins the build needs, upload it, show what it changes, and make it live. |
| `spacepress deploy <inspect \| publish \| init \| status \| backup \| restore>` | Run the offline PHP deployment adapter against a local workspace. |
| `spacepress doctor [--site <url> [--links]]` | Check a build. Add `--site` to check a running site and `--links` to check internal links and anchors. |
| `spacepress pull` / `styles pull` / `abilities pull` | Write a site's runtime schema versions, Global Styles, or Abilities into `sp/`. |

## Build from a clean checkout

Use the project's lockfile to install the same CLI as the rest of the team. In an npm project with a committed `package-lock.json`, run the following from the project root.

```bash
npm ci
npx spacepress generate --frozen
npx spacepress check --frozen
npx spacepress build --frozen --quiet
npx spacepress doctor
```

Use `generate` when you only need the files for your editor or a typed client. Use `build` for a deployable WordPress tree. If a lock is out of date, run a normal build locally, review the [files to commit](/docs/getting-started/project-structure#what-to-commit) and retry CI with the reviewed changes. For a host that compiles uploaded source, [prepare browser assets](/docs/core/pages-and-islands#publish-a-react-island-from-source) before packaging.

## Preview a deployment

Install and activate the plugin from `npx spacepress plugin` on the target WordPress site. Run `npx spacepress login <site-url>` to link your project. Check the target URL before each push.

For an existing site with synced content, check for editor changes separately. Replace the example URL with the site you intend to update.

```bash
npx spacepress sync status --site https://staging.example.com
npx spacepress push --site https://staging.example.com --dry-run
```

A dry run skips the editor check. A real push to a running app checks collections tracked for that site and can also detect pending page edits. If it stops, review [sync changes and conflicts](/docs/integrations/markdown-sync) before retrying. `sync --no-commit` can still write files and WordPress records. Use `sync status` for a read-only preview.

`npx spacepress push --dry-run` can upload a private build for planning. It leaves the active build unchanged. If a required plugin is missing, the command lists the missing plugins and exits before uploading. A successful dry run in that case gives you no migration plan.

For CI, pass `--site <url>` and store `SP_APP_PASSWORD` as a secret in the format `user:application-password`. Deployment requires an application password. Other commands, such as `sync`, also accept a SpacePress Identity bearer token in `SP_TOKEN`. Set only one credential variable at a time.

## Publish and verify

After reviewing the plan, run the push against the same target. This changes the active build.

```bash
npx spacepress push --site https://staging.example.com
npx spacepress doctor --site https://staging.example.com --links
```

The site requests only the runtime and app trees it needs. The CLI splits each requested archive into parts based on the site's upload limit. If the connection drops, check the active site before retrying the same build. Completed trees can be reused. If the CLI reports a zero part size or too many parts, check PHP's `post_max_size` and MySQL's `max_allowed_packet` with the host.

Open a public page signed out, follow a link, then check an authenticated page with a test account. Rebuilding unchanged assets keeps their revision URLs stable. When testing a change, check the URL in the new HTML and the [response headers](/docs/core/pages-and-islands#check-a-public-response) before clearing a cache.

## Site commands (WP-CLI bridge)

These run as `wp spacepress <command>` on the project's dev site by default, or on another site with `--site <dir | workspace | @alias>`:

- `spacepress wp <args...>` runs any WP-CLI command.
- `migrate`, `seed`, `jobs`, `staged`, `publish-due`, `identity`, `abilities`, `run`, `action`, `find`, `insert`, `update`, `delete`, `git-dispatch` and `schema` manage the app's data and background work.
- `danger` (`status`, `plan`, `drop-column`, `drop-table`, `purge-deleted`, `raw-sql`) is the CLI-only escape hatch for destructive cleanup. It works only when `spacepress.config.ts` lists `destructiveMigrations()` from `spacepress/danger` in `use`.

`spacepress migrate` applies the project's pending database migrations, checked against live rows. To import an existing project from another stack, install the repository's standalone `migrate/` package and run `spacepress-migrate --from <source> <operation>`.

### Stage a change to a post

Use a local development site and a post-backed collection. These commands run with trusted CLI access. Choose an existing note with no pending edits, then replace `42` with its ID.

```bash
npx spacepress find notes
npx spacepress staged list notes
npx spacepress staged stage notes 42 '{"title":"Updated walk"}'
npx spacepress staged compare notes 42
npx spacepress staged show notes 42
```

The public page still shows the original title. Editors share one staged version per record. Compare its fields and copy the `_rev` from `show`. Replace `REVISION` in the following command to apply the reviewed fields. If someone changed the staged version, compare again.

```bash
npx spacepress staged promote notes 42 --rev=REVISION
```

To schedule promotion instead, add `--at=` with a future UTC timestamp. Changing the staged content cancels its schedule and expires its preview links. The reviewed version stays in the revision history. Compare the new version and schedule it again with its own `_rev`.

Use `staged promote notes 42 --cancel` to cancel the schedule and keep the staged changes. Promotion updates a record. To switch the deployed application, use your host's deployment controls.

### Inspect a build offline

With PHP 8.2 or newer, SQLite3 and ZipArchive available to the PHP CLI, inspect the compiled directory locally. Add `--baseline` with a previous build of the same app to check migration history.

```bash
npx spacepress deploy inspect --artifact sp/dist/wp-content
npx spacepress deploy inspect --artifact sp/dist/wp-content --baseline previous/wp-content
```

An offline workspace has its own WordPress installation. Use `spacepress deploy status --workspace <path>` to inspect one. These commands do not connect to your linked site.

## Hosting & deployment guides

Check the [server requirements](/docs/operations/deploy-self-hosted#server-requirements) and choose a deployment method for your host.

- **[Deploy on Spacefast](/docs/operations/deploy-spacefast)**
- **[Deploy on Pressable & WordPress.com (WP Cloud)](/docs/operations/deploy-wp-cloud)**
- **[Deploy on self-hosted WordPress](/docs/operations/deploy-self-hosted)**

## Sealed mode & plugin lockfile

Declare third-party WordPress plugins in `defineConfig({ plugins: { ... }, sealed: true })`. Exact versions and SHA-256 checksums are locked in `sp/_generated/wp-plugins.lock.json`, and sealed mode refuses activation of undeclared plugins.

A managed host that enforces the allow-list on single-site WordPress before plugins load can wire `SpacePress\Loader\Loader::sealed()` from a must-use plugin or `sunrise.php` (reading the unfiltered option before calling `keepUnlisted()`, so hidden entries stay stored; multisite hosts must also filter `site_option_active_sitewide_plugins`):

```php
$sealed = \SpacePress\Loader\Loader::sealed($root, $build);
if ($sealed !== null) {
    define('SP_SEALED_ENFORCED', true);
    $filter = static fn ($active) => \SpacePress\Loader\Loader::allowedPlugins((array) $active, $sealed);
    add_filter('option_active_plugins', $filter, PHP_INT_MAX);
    add_filter('pre_update_option_active_plugins', static function ($new) use ($filter, $sealed) {
        remove_filter('option_active_plugins', $filter, PHP_INT_MAX);
        $stored = (array) get_option('active_plugins', []);
        add_filter('option_active_plugins', $filter, PHP_INT_MAX);
        return \SpacePress\Loader\Loader::keepUnlisted((array) $new, $stored, $sealed);
    }, PHP_INT_MAX);
}
```

[Gutenberg](https://wordpress.org/plugins/gutenberg/) is optional. Add `gutenberg: "24.4.1"` under `plugins` to install the supported version. The allowed range is 24.4.1 up to, but excluding, 24.4.2. [Enable experimental collaboration in SpacePress Admin](/docs/operations/admin#enable-experimental-collaborative-editing).
