import type { Href } from "spacepress/app";

type Release = {
  id: string;
  title: string;
  date: string;
  dateLabel: string;
  compare: string;
  changes: { topic: string; href: Href; text: string }[];
};

export const releases: Release[] = [
  {
    id: "latest",
    title: "What’s new",
    date: "",
    dateLabel: "Changes since 1.0.1",
    compare: "v1.0.1...main",
    changes: [
      {
        topic: "Upgrade",
        href: "/docs/getting-started/installation#upgrade-an-existing-app",
        text: "Update the project CLI, then run `spacepress generate` to recreate local types, the client, OpenAPI and theme CSS. Commit migrations and locks alongside the source.",
      },
      {
        topic: "Action inputs",
        href: "/docs/core/actions-jobs-routes#server-functions",
        text: "Define query and mutation inputs with field builders or reuse a column’s constraints. SpacePress validates each call and uses the same fields for the typed client and OpenAPI.",
      },
      {
        topic: "Editable imports",
        href: "/docs/operations/admin#import-an-editable-page",
        text: "Preview an HTML or React page with `npx spacepress-blocks editable` and `--dry-run`. Generate a project to let editors change text, images and links in Gutenberg.",
      },
      {
        topic: "In-place editing",
        href: "/docs/operations/admin#edit-the-page-you-are-viewing",
        text: "Choose Edit on the page, then focus on one section in the site layout. Use Content to change fields, Design to move blocks and Interact to try a React component.",
      },
      {
        topic: "Page history",
        href: "/docs/integrations/markdown-sync#pull-page-edits",
        text: "Compare saved revisions, then run `spacepress sync status --site <url>` to see which edits need to come back to Git. A push can stop for pending edits even after a successful dry run.",
      },
      {
        topic: "Collection forms",
        href: "/docs/operations/admin#work-with-collection-records",
        text: "Choose a slug, check the saved author in Publishing and open the saved page. Collection forms and the block editor share controls for editing fields.",
      },
      {
        topic: "People",
        href: "/docs/operations/admin#manage-identity-and-access",
        text: "Use the shared People directory to find an account. Identity shows the account actions available to the signed-in user.",
      },
      {
        topic: "Site identity",
        href: "/docs/core/schema-and-storage#site-settings",
        text: "Set a public title, description and images in `meta` for WordPress and hosted builds. Move public defaults out of deprecated `global()` records. Page metadata can still override the defaults.",
      },
      {
        topic: "Changing feeds",
        href: "/docs/core/queries-and-access#page-a-changing-feed-by-id",
        text: "Use `keyset: \"desc\"` and pass the returned cursor to fetch older records by ID. Newer inserts won’t shift items across pages.",
      },
      {
        topic: "Related records",
        href: "/docs/integrations/astro-and-clients#filtered-relations",
        text: "Generated clients now type filtered relations as nullable. Guard unfiltered relations too if access rules can hide the target.",
      },
      {
        topic: "Live queries",
        href: "/docs/integrations/astro-and-clients#live-subscriptions",
        text: "Subscriptions defer follow-up reads while a tab is hidden. Call the function returned by `subscribe()` when a view closes.",
      },
      {
        topic: "Signed uploads",
        href: "/docs/core/actions-jobs-routes#delegate-one-upload",
        text: "Request a short-lived URL for one file and send the bytes with PUT. Retrying the same upload can recover its receipt. Local storage can reuse identical bytes across revisions.",
      },
      {
        topic: "Resuming downloads",
        href: "/docs/core/actions-jobs-routes#resume-a-verified-download",
        text: "Send `Range` and `If-Range` with the original strong ETag. Append bytes only after checking the partial response and its starting offset.",
      },
      {
        topic: "React islands",
        href: "/docs/core/pages-and-islands#publish-a-react-island-from-source",
        text: "Run `spacepress frontend` before a host captures source. The compiler flags missing bundles. Navigation and browser history reuse a mounted island without duplicating its server-rendered children.",
      },
      {
        topic: "Rendering",
        href: "/docs/operations/deploy-self-hosted#deploy-compiled-plugins-directly",
        text: "Rebuild to pick up smaller PHP chunks for OPcache, direct HTML output for more JSX and fewer waits in async code. Deploy the complete plugin tree so each route can load its chunks.",
      },
      {
        topic: "Database reads",
        href: "/docs/core/queries-and-access#read-one-record-or-a-page-of-results",
        text: "The compiler can omit unused columns across server helpers and branches. The runtime reuses prepared statements within a database session and invalidates them when the session changes.",
      },
      {
        topic: "Browser caching",
        href: "/docs/core/pages-and-islands#check-a-public-response",
        text: "Unchanged builds keep the same asset URLs. Test a public page with `If-None-Match` to check whether the browser can reuse its copy.",
      },
      {
        topic: "Prebuilt pages",
        href: "/docs/operations/deploy-wp-cloud#serve-prebuilt-pages-with-nginx",
        text: "Hosts can opt into a separate public mirror for nginx. Keep the private prebuild directory behind WordPress and check how the page cache handles updates.",
      },
      {
        topic: "Collection lists",
        href: "/docs/core/pages-and-islands#list-a-collection",
        text: "Use `CollectionLoop` to render typed items with the WordPress Query Loop. It handles pagination and automatically filters category and tag archives.",
      },
      {
        topic: "RSS and Atom",
        href: "/docs/core/pages-and-islands#feeds",
        text: "Collections with permalinks and their taxonomy terms get feeds automatically. Feeds only include content a signed-out visitor can read.",
      },
      {
        topic: "React links",
        href: "/docs/core/pages-and-islands#navigate-with-link",
        text: "Import `Link` from `spacepress/app` in React islands. Root-relative links stay on the preview host. On native pages, use `reloadDocument` for a full page load.",
      },
      {
        topic: "Document trees",
        href: "/docs/core/pages-and-islands#render-a-nested-document",
        text: "Server components can render nested blocks with recursive TypeScript aliases. A `switch` on a field like `block.kind` narrows the available properties in each case.",
      },
      {
        topic: "Block editing",
        href: "/docs/core/pages-and-islands#components-as-blocks",
        text: "Standalone and embedded editors load React blocks before opening saved content. Imported HTML stays in a Custom HTML block when conversion would change the markup.",
      },
      {
        topic: "Admin dashboard",
        href: "/docs/operations/admin#gutenberg-experiment-defaults",
        text: "The standalone dashboard shows shortcuts to your collections. Spacefast keeps its own dashboard and navigation on hosted sites.",
      },
      {
        topic: "Editor discovery",
        href: "/docs/operations/admin#find-the-editor-for-a-page",
        text: "Hosts can pass a local path to `<app>/editing-describe` to find the record behind a page and the editors available to the signed-in user.",
      },
      {
        topic: "Download tiles",
        href: "/docs/core/pages-and-islands#list-public-files",
        text: "The `FileList` component displays downloads as tiles. Ordinary lists of links keep their existing styles.",
      },
      {
        topic: "Image sizes",
        href: "/docs/operations/deploy-wp-cloud#wp-cloud-hosting-notes",
        text: "Public WP Cloud sites can serve named sizes and focal-point crops from the upload domain without storing extra image files.",
      },
      {
        topic: "WordPress REST API",
        href: "https://github.com/spacefast/spacepress/pull/746",
        text: "WordPress now handles requests that pass `rest_route` in the query string or a form submission, even when a SpacePress page matches the path.",
      },
      {
        topic: "Playground",
        href: "/play",
        text: "Choose Run in WordPress to try an async page in Playground. Async rendering works without PHP Fibers. Successful builds separate compiler hints and migration warnings from errors.",
      },
    ],
  },
  {
    id: "v1-0-1",
    title: "1.0.1",
    date: "2026-12-11",
    dateLabel: "December 11, 2026",
    compare: "v1.0.0...v1.0.1",
    changes: [
      {
        topic: "Type checking",
        href: "/docs/operations/cli-and-deploy#build-commands",
        text: "Run `spacepress check` without a `tsconfig.json`. Use `--json` to read TypeScript errors in `typeDiagnostics`.",
      },
      {
        topic: "Project layout",
        href: "/docs/getting-started/project-structure",
        text: 'Set `dir: "."` in `defineConfig` to keep application files at the project root instead of inside `sp/`.',
      },
      {
        topic: "Public downloads",
        href: "/docs/core/pages-and-islands#list-public-files",
        text: "Pass root-relative paths to `FileList` to link files in `public/`. Use the original filenames, including spaces.",
      },
      {
        topic: "Interactive lists",
        href: "/docs/core/pages-and-islands#use-client-interactive-islands",
        text: "List templates can filter a row’s children with `row.items.filter(item => item.done)` without reading an empty row during server rendering.",
      },
      {
        topic: "Markdown imports",
        href: "/docs/integrations/markdown-sync#references-and-terms",
        text: "With `seed: true`, `spacepress check` and `spacepress build` validate fields and resolve local references by slug. If a seed fails, all collections roll back together. Two-way sync still requires UIDs.",
      },
      {
        topic: "Private uploads",
        href: "/docs/reference/host-contract#hooks-a-host-implements-or-listens-to",
        text: "Hosts can set `sp_private_dir` to store private uploads outside the web root. Changing the directory leaves existing files in place.",
      },
      {
        topic: "Outgoing requests",
        href: "/docs/reference/host-contract#hooks-a-host-implements-or-listens-to",
        text: "Webhooks, Git dispatches and S3 uploads now follow the same network address restrictions as `fetch`.",
      },
      {
        topic: "Revision history",
        href: "/docs/reference/storage-migrations-revisions#revision-history",
        text: "Schema migrations keep the revisions table and restore it if a previous migration marked it as retired.",
      },
    ],
  },
  {
    id: "v1-0-0",
    title: "1.0.0",
    date: "2026-12-04",
    dateLabel: "December 4, 2026",
    compare: "v0.3.2...v1.0.0",
    changes: [
      {
        topic: "Upgrading from 0.3",
        href: "/docs/core/schema-and-storage#field-builders",
        text: "Use `f` for field builders, such as `f.text()`. Query and mutation handlers take context first and input second.",
      },
      {
        topic: "React islands",
        href: "/docs/core/pages-and-islands#react-islands-with-npm-packages",
        text: "Use React 19 and npm packages in interactive components. SpacePress can prerender islands with static props at build time and hydrate them in the browser.",
      },
      {
        topic: "Live updates",
        href: "/docs/integrations/astro-and-clients#react-hooks",
        text: "The `optimistic` callback in `useMutation` can read and update cached queries with `store.getQuery` and `store.setQuery`. Failed writes roll back those changes.",
      },
    ],
  },
];
