# SpacePress

**Full-stack TypeScript & React toolkit that compiles to WordPress.**

Runs everywhere PHP runs with no server-side JavaScript.

[spacepress.dev](https://spacepress.dev) · [Docs](https://spacepress.dev/docs) · [Handbook](https://spacepress.dev/handbook) · [Playground](https://spacepress.dev/play) · [llms.txt](https://spacepress.dev/llms.txt) · [Contributing](CONTRIBUTING.md)

---

## Quick Start

Requires **Node.js 22+** and npm. Local development on Linux requires glibc. Prebuilt native Rust binaries install via npm on macOS and Linux (`arm64` / `x64`) — no Rust toolchain or Docker needed.

```bash
npm create spacepress@latest my-app
cd my-app
npm run dev
```

`npm run dev` compiles your TypeScript to WordPress PHP plugins, boots a local WordPress + SQLite site via WordPress Studio, and rebuilds on save. Open the printed URL for the site and `/wp-admin/new/` for SpacePress Admin.

- **Zero-config Markdown:** A folder of `.md` files builds with `spacepress build` without `spacepress.config.ts` or `package.json`.
- **Coding agents:** `create-spacepress` generates `AGENTS.md`, `.mcp.json`, and agent skills automatically. Run `spacepress mcp` for version-matched docs and live checks, or point any agent at [`spacepress.dev/llms.txt`](https://spacepress.dev/llms.txt).

See the [Quick Start](https://spacepress.dev/quick-start) and [Installation & Setup](www/content/docs/getting-started/installation.md) for full details.

---

## Example

Write schemas, mutations, and server-rendered TSX pages in TypeScript. SpacePress compiles them into PHP 8 plugins, forward-only SQL migrations, OpenAPI 3.1, and a typed client — and `<form action>` submissions work even with JavaScript disabled.

```ts
// sp/rsvp.ts
import { f, mutation, table } from "spacepress";

export const rsvps = table(
  {
    email: f.email(),
    seats: f.integer().min(1).max(6).default(2),
  },
  { access: { read: "editor", create: "anyone" }, api: { create: false } },
);

export const reserve = mutation(
  { access: "anyone", input: { email: rsvps.email, seats: rsvps.seats } },
  async ({ db }, { email, seats }) => {
    await db.rsvps.create({ email, seats });
    return { seats };
  },
);
```

```tsx
// sp/app/page.tsx
import { useFormState } from "spacepress/app";
import { reserve } from "../rsvp";

export default function Page() {
  const { result, error } = useFormState(reserve);
  return (
    <form action={reserve}>
      <input name="email" type="email" required />
      <input name="seats" type="number" defaultValue={2} min={1} max={6} />
      <button type="submit">Reserve</button>
      {result && <p role="status">Reserved {result.seats} seats.</p>}
      {error && <p role="alert">{error.message}</p>}
    </form>
  );
}
```

---

## What's Included

Every capability is documented in [`www/content/docs/`](www/content/docs/) (published at [spacepress.dev/docs](https://spacepress.dev/docs) and embedded into `spacepress mcp`):

- **Database & storage:** Typed SQL tables with indexes and foreign keys on MySQL 8.0, MariaDB 10.11, and SQLite; single InnoDB transactions across tables, posts, hooks, jobs, and email; forward-only migrations; private file buckets with signed URLs and optional S3. → [Schema & Storage](www/content/docs/core/schema-and-storage.md) · [Migrations & Revisions](www/content/docs/reference/storage-migrations-revisions.md)
- **Collections & Git sync:** WordPress collections, taxonomies, globals, and native post/page extensions with typed InnoDB shadow indexes; two-way Git + Markdown/JSON sync with three-way merge; field-level localization. → [Markdown Sync](www/content/docs/integrations/markdown-sync.md)
- **Auth & permissions:** Built-in OIDC / OAuth 2.0 provider, passwords, WebAuthn passkeys, TOTP MFA, email OTP, organizations, and row- and field-level permissions enforced across REST, MCP/Abilities, Gutenberg, `wp-admin`, `/wp/v2/*`, search, feeds, sitemaps, and XML-RPC. → [Queries & Access](www/content/docs/core/queries-and-access.md)
- **Frontends:** Zero-JS PHP-rendered TSX pages and `<form action>` mutations, file-system App Router, Interactivity API islands (0 KB React), full React 19 islands with built-in Vite + Tailwind v4, build-time OG images and font subsetting, static HTML export, and Astro/EmDash loaders. → [Pages & Islands](www/content/docs/core/pages-and-islands.md) · [Astro & Typed Clients](www/content/docs/integrations/astro-and-clients.md)
- **In-site editing:** React DataViews admin at `/wp-admin/new/`, in-place visual editing (Content, Design, Interact modes), exported TSX components registered as Markdown tags and native Gutenberg dynamic blocks, and declarative admin screens. → [SpacePress Admin](www/content/docs/operations/admin.md) · [Contributor review](www/content/docs/operations/admin.md#let-contributors-write-for-review)
- **APIs, jobs, search & commerce:** Generated REST endpoints, OpenAPI 3.1, zero-dependency TypeScript client, stateless live queries, transactional Action Scheduler jobs and cron, signed webhooks, React Email templates, permission-safe search, and native WooCommerce configuration and cart hooks. → [Actions, Jobs & Routes](www/content/docs/core/actions-jobs-routes.md) · [WooCommerce](www/content/docs/integrations/woocommerce.md) · [React Email](www/content/docs/integrations/react-email.md)
- **AI & agents:** WordPress Abilities with JSON Schemas over MCP under scoped credentials, `.md` twins and `Accept: text/markdown` negotiation on public routes, `/llms.txt`, and local `spacepress mcp`. → [MCP & AI Agents](www/content/docs/operations/mcp-and-agents.md)
- **WordPress-compatible deployment:** Compiles TS, TSX, JS, and supported Node built-ins to standard PHP 8 WordPress plugins with pinned plugin lockfiles and cache purging. Deploy to [Spacefast](www/content/docs/operations/deploy-spacefast.md), [Pressable / WordPress.com](www/content/docs/operations/deploy-wp-cloud.md), or [any self-hosted WordPress 7.2+ / PHP 8.2+ host](www/content/docs/operations/deploy-self-hosted.md). → [CLI & Deployment](www/content/docs/operations/cli-and-deploy.md) · [Compiler Compatibility](www/content/docs/reference/language-support.md)

---

## Repository

| Path | What |
|---|---|
| `src/`, `crates/` | Rust compiler, type checker, linter, WASM compiler, and CLI (`spacepress`) |
| `runtime/` | WordPress PHP runtime, identity, admin UI, plugin templates, and typed JS client |
| `packages/` | Published npm packages (`spacepress`, `create-spacepress`, plus per-platform `@spacepress/cli-*`), GitHub release adapter tarballs (`@spacepress/astro`, `@spacepress/blocks`), and internal modules (`docs`, `frontend`, `client`, `todo`, `admin-ui`, `ui`) |
| [`examples/`](examples/) | Complete apps: `todo`, `drive-store`, `docs-site`, `full-site`, `blog`, `kitchen-sink`, `astro-garden`, `tauri-notes-with-signin` |
| [`migrate/`](migrate/README.md) | Standalone `spacepress-migrate` importer (Astro, EmDash, Payload, Sanity, Zero) |
| `skills/` | Agent skills embedded in `spacepress init` |
| [`www/`](www/README.md) | `spacepress.dev` website, canonical docs (`www/content/docs/`), and browser WASM Playground |

---

## Building From Source

Requires Rust (`rust-toolchain`) and Node.js 22+ (`.node-version`). See [`CONTRIBUTING.md`](CONTRIBUTING.md) for test suites, architecture, and release details.

```bash
# Native CLI binary (embeds skills/ and www/content/docs/ via build.rs)
cargo build --locked --release
./target/release/spacepress --help

# Browser WebAssembly compiler
cargo build --locked --lib --no-default-features --profile wasm --target wasm32-unknown-unknown
```

---

## Licensing

SpacePress is licensed by component: **MIT** ([`LICENSE`](LICENSE)) for the Rust compiler, CLI, npm packages, typed client, examples, docs, and website (except the Wapuu artwork), and **GPL-2.0-or-later** ([`licenses/GPL-2.0-or-later.txt`](licenses/GPL-2.0-or-later.txt)) for the Wapuu artwork and WordPress PHP runtime plugins (`spacepress-runtime`, `spacepress-identity`, `spacepress-admin`). Generated app plugins keep your chosen license. See [`LICENSING.md`](LICENSING.md) for the complete path-by-path map and third-party notices.
