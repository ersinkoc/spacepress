import { Link } from "spacepress/app";
import { CopyButton } from "./CopyButton";

type FeatureHref = `/docs/${string}` | `/play?${string}` | "/handbook" | "/examples";

interface FeatureSection {
  id: string;
  title: string;
  bullets: string[];
  links: { label: string; href: FeatureHref }[];
}

const sections: FeatureSection[] = [
  {
    id: "database",
    title: "Database & Storage",
    bullets: [
      "Typed SQL tables with indexes, unique keys and foreign keys on MySQL 8.0, MariaDB 10.11 and SQLite.",
      "Nested relation loading in SQL, keyset pagination and automatic dead-column projection.",
      "One InnoDB transaction across tables, posts, hooks, jobs, webhooks and queued email.",
      "Forward-only crash-resumable migrations that block accidental drops; opt-in CLI cleanup with archival.",
      "DB-backed rate limits, idempotency keys, optimistic concurrency and soft deletes with cascade restore.",
      "Private file buckets with signed PUT uploads, expiring downloads, exposure probes and optional S3 storage.",
    ],
    links: [
      { label: "Schema & storage", href: "/docs/core/schema-and-storage" },
      { label: "Migrations", href: "/docs/reference/storage-migrations-revisions" },
      { label: "Tasks example", href: "/play?example=tasks" },
    ],
  },
  {
    id: "sync",
    title: "Collections & Sync",
    bullets: [
      "Editorial collections, hierarchical taxonomies, site globals and native WordPress post/page extensions.",
      "Typed InnoDB shadow indexes alongside WordPress post meta for fast SQL queries with Gutenberg and SCF.",
      "Rich text, repeaters, conditional groups, polymorphic blocks, drafts and signed staged previews.",
      "Two-way Git + Markdown/JSON sync with 3-way merge, conflict markers and auto GitHub PRs on save.",
      "Field-level localization (custom tables + Polylang), comment policies with Akismet and zero-config Markdown folders.",
    ],
    links: [
      { label: "Markdown sync", href: "/docs/integrations/markdown-sync" },
      { label: "Field Notes example", href: "/play?example=full-site" },
    ],
  },
  {
    id: "auth",
    title: "Auth & Permissions",
    bullets: [
      "Built-in OIDC / OAuth 2.0 provider with PKCE, rotating RS256 keys and refresh token replay revocation.",
      "Passwords (IP + account brute-force limits across API and wp-login.php), WebAuthn passkeys, TOTP MFA and email OTP.",
      "Google and custom OIDC sign-in, multi-email accounts and anonymous-to-registered guest accounts.",
      "Row- and field-level permissions enforced across REST, MCP/Abilities, Gutenberg, wp-admin, /wp/v2/*, search, feeds, sitemaps and XML-RPC; hidden fields cannot be queried.",
      "Organizations with role invites, two-step GDPR export/erasure and an immutable security log.",
    ],
    links: [
      { label: "Queries & access", href: "/docs/core/queries-and-access" },
      { label: "Editorial example", href: "/play?example=full-site" },
    ],
  },
  {
    id: "frontends",
    title: "Frontends",
    bullets: [
      "TSX pages and <form action> mutations render in PHP with zero client JS and cache-safe flash validation.",
      "File-system App Router for TSX, Markdown, nested layouts, HTTP routes, custom login and typed links.",
      "Interactivity API islands (0 KB React, deferred loading) and full React 19 islands with npm packages and build-time SSR.",
      "Built-in Vite + Tailwind v4 with Fast Refresh, CSS Modules, theme.json token sync and React/Preact/Solid/Vue entries.",
      "Build-time Rust OG images, responsive WebP/JPEG variants, WOFF2 font subsetting, static HTML export and Astro/EmDash integration.",
    ],
    links: [
      { label: "Pages & islands", href: "/docs/core/pages-and-islands" },
      { label: "Astro & clients", href: "/docs/integrations/astro-and-clients" },
      { label: "Docs example", href: "/play?example=docs-site" },
    ],
  },
  {
    id: "editing",
    title: "In-site editing",
    bullets: [
      "React DataViews admin alongside classic wp-admin, with iframe embed mode for hosted dashboards.",
      "In-place visual editor: Content (layout-locked), Design (component library, section/slide focus) and Interact (live React draft controls).",
      "Exported TSX components work as Markdown tags and native Gutenberg dynamic blocks with generated sidebar controls.",
      "Inline prop editing on React 19 islands in Gutenberg; import existing HTML or TSX pages into editable blocks.",
      "Declarative TypeScript admin screens, widgets and dashboards, plus revision diffs and collaborative editing guardrails.",
    ],
    links: [
      { label: "Admin & editing", href: "/docs/operations/admin" },
      { label: "Handbook", href: "/handbook" },
      { label: "spacepress.dev example", href: "/play?example=website" },
    ],
  },
  {
    id: "apis",
    title: "APIs, Jobs, Search & Commerce",
    bullets: [
      "Typed queries and mutations generate REST routes, input validation, OpenAPI 3.1 and a zero-dependency TypeScript client.",
      "Stateless live queries and live HTML regions (HTTP 304 or opt-in SSE) with optimistic mutation rollback.",
      "Transactional Action Scheduler jobs and cron with deduplication keys, fencing tokens and exponential backoff.",
      "Signed inbound/outbound webhooks, SSRF-hardened concurrent fetch(), React Email templates and permission-safe full-text search.",
      "Native WooCommerce: shipping, Markdown product sync, inventory, reviews, private fields, row-locked fulfillment and React cart hooks.",
    ],
    links: [
      { label: "Actions & jobs", href: "/docs/core/actions-jobs-routes" },
      { label: "Task board example", href: "/play?example=todo" },
      { label: "WooCommerce example", href: "/play?example=drive-store" },
    ],
  },
  {
    id: "agents",
    title: "AI & Agents",
    bullets: [
      "WordPress Abilities with JSON Schemas exposed over MCP under the same row- and field-level permissions.",
      "Scoped Application Passwords restrict write access, allowed Abilities and statically detected personal data.",
      "Every public route serves a .md twin, Accept: text/markdown negotiation, Content-Signal headers and /llms.txt.",
      "Local dev MCP server with version-matched docs, live type/schema checks, coding skills and auto-updated AGENTS.md.",
    ],
    links: [
      { label: "MCP & agents", href: "/docs/operations/mcp-and-agents" },
    ],
  },
  {
    id: "wordpress",
    title: "WordPress-compatible",
    bullets: [
      "Rust compiler turns TS, TSX, JS and Node built-ins into PHP 8 plugins with source maps, no-Fiber sync lowering and OPcache chunking.",
      "Built-in Rust type checker and linter (no tsconfig); works natively with posts, users, menus, feeds, sitemaps, hooks, SCF and Block Bindings.",
      "Compile-time npm plugin capability lockfile, SHA-256-pinned WordPress plugins, sealed allowlists and reversible hardening.",
      "Per-route DB-read cache purging for Batcache, WP Cloud Edge, WordPress VIP Edge, Jetpack Boost and Nginx static mirrors.",
      "Local dev via WordPress Studio, browser WebAssembly Playground, chunked immutable deploys with rollbacks and MIT compiler / GPL runtime licensing.",
    ],
    links: [
      { label: "Self-hosting", href: "/docs/operations/deploy-self-hosted" },
      { label: "WP Cloud", href: "/docs/operations/deploy-wp-cloud" },
      { label: "Spacefast", href: "/docs/operations/deploy-spacefast" },
      { label: "All examples", href: "/examples" },
    ],
  },
];

const plainFeatureList = [
  "SpacePress — Full-stack TypeScript & React framework that compiles to WordPress.",
  "Runs everywhere PHP runs with no server-side JavaScript.",
  ...sections.map((section) =>
    [
      section.title,
      ...section.bullets.map((item) => "• " + item),
      ...section.links.map((link) => `${link.label} — https://spacepress.dev${link.href}`),
    ].join("\n"),
  ),
].join("\n\n");

export function HomeFeatures() {
  return (
    <section className="home-features" id="features" aria-labelledby="features-title">
      <div className="home-wrap">
        <div className="home-features-head">
          <h2 id="features-title">What’s included</h2>
          <CopyButton text={plainFeatureList} label="Copy as text" description="Copy feature list as text" />
        </div>
        <div className="home-index">
          {sections.map((section) => (
            <section key={section.id} id={section.id} aria-labelledby={`${section.id}-heading`}>
              <h3 id={`${section.id}-heading`}>{section.title}</h3>
              <ul>
                {section.bullets.map((bullet) => (
                  <li key={bullet}>{bullet}</li>
                ))}
              </ul>
              <div className="home-docs">
                {section.links.map((link) => (
                  <Link key={link.href + link.label} href={link.href}>
                    {link.label} <span aria-hidden="true">↗</span>
                  </Link>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
    </section>
  );
}
