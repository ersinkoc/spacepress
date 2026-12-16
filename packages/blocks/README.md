# `@spacepress/blocks`

Author valid Gutenberg block content and complete WordPress block themes in **TSX** for **SpacePress** (`spacepress.dev`).

Components, imports, loops, and conditionals execute once at build time and serialize into standard Gutenberg block markup that opens cleanly without validation errors in the WordPress Block Editor and Site Editor.

## Requirements

- **Node.js 22+**

## Installation

Download the Blocks archive from the [SpacePress release](https://github.com/spacefast/spacepress/releases) that matches your CLI. Releases can reuse the same filename. Save the archive in your project and substitute its filename below if the adapter version differs.

```bash
npm install ./spacepress-blocks-0.1.0.tgz @wordpress/blocks @wordpress/block-library @wordpress/element
```

Configure TSX to use `@spacepress/blocks` in `tsconfig.json`:

```json
{
  "compilerOptions": {
    "jsx": "react-jsx",
    "jsxImportSource": "@spacepress/blocks"
  }
}
```

## Start an editable SpacePress project

Run the importer on trusted browser source. It reads one entry and creates a new project directory. The source stays untouched. Preview the field count and warnings with `--dry-run`.

```bash
npx spacepress-blocks editable public/index.html --assets public --dry-run
npx spacepress-blocks editable public/index.html --assets public --out site
npx spacepress-blocks editable src/Report.tsx --out report
```

For HTML, each direct child of the main element becomes a block. Without a single top-level main, the importer uses the body. The layout keeps surrounding navigation and page styles. Supply only a public directory to `--assets`. Its web files can be served to visitors. Check warnings for unsupported elements, external styles and scripts. Inline handlers and inline scripts are omitted.

For JSX and TSX, choose a synchronous default page function without parameters. The importer keeps its hook tree together as a React island. It moves literal copy, common image and link attributes and simple mapped lists into typed props. Computed expressions, shared lists, identifiers and handlers stay in code. Relative modules must be browser files under the entry directory. Install the generated project's React dependencies and any listed third-party packages before building. Framework loaders and server components require an adapter.

Run `spacepress dev` in the new directory. Edit the page in Gutenberg and use `spacepress sync` to bring saved edits back to `sp/app/page.md`. Review the changes before publishing. The importer does not rewrite the original application.

## Authoring Blocks in TSX

Standard HTML elements map directly to WordPress core blocks (for example `<p>` → `core/paragraph`, `<h2>` → `core/heading`, `<ul>` → `core/list`). Use `blockComponent()` for typed block wrappers or `<Block />` as an escape hatch for any registered or third-party block:

```tsx
import { Block, blockComponent } from "@spacepress/blocks";

const Group = blockComponent<{ layout?: { type: string } }>("core/group");

export default function HeroSection() {
  return (
    <Group layout={{ type: "constrained" }}>
      <h2>Built with SpacePress</h2>
      <p>Standard HTML compiles cleanly to native Gutenberg blocks.</p>
      <Block name="core/separator" attrs={{ opacity: "css" }} />
    </Group>
  );
}
```

## Import an HTML article into SpacePress

From a SpacePress project, choose an unused route and create its directory.

```bash
mkdir -p sp/app/news
npx spacepress-blocks import article.html --out sp/app/news/page.md
```

The importer accepts a UTF-8 HTML document or article fragment and creates
a draft WordPress Page source file. Start `spacepress dev`, sign in, and open
Pages in SpacePress Admin to edit the draft.

For documents, the importer reads `<title>` and the description meta tag. It
accepts the HTML5 doctype, UTF-8 charset and the default device viewport
(`width=device-width, initial-scale=1`). A language on `<html>` triggers a
reminder to check the site's language, which applies to the whole document.

The Page renders its title as a heading. A leading plain `<h1>` supplies a
missing title or, if it matches the document title, appears just once. A
different or styled heading stays in the body below the Page title. Pass
`--title "News"` to choose a Page title and retain all the original headings.

Paragraphs, headings, lists, images, tables and sections become native
Gutenberg blocks. Links and emphasis stay editable within text. The importer
keeps asset URLs as written. Check relative URLs at the new route and provide
any styles the original classes need in your layout.

The importer reports scripts, event handlers, comments, linked stylesheets,
inline styles and unsupported metadata or attributes before writing. If a
document depends on those features, keep them in the layout and import just
the editable article. Use `--json` for machine-readable diagnostics. Omit `--out` to
preview the result on stdout. Import refuses to replace an existing file.
The HTML stays separate after import. Subsequent edits belong to the Page.

## CLI & Exports

- CLI binary: `spacepress-blocks` (`./bin/spacepress-blocks.mjs`)
- Main entry: `@spacepress/blocks` (`Block`, `blockComponent`, `Fragment`, `createElement`, AST & diagnostic types)
- Compiler entry: `@spacepress/blocks/compiler` (`compileContent(file)`, `importPage(file, title?)`)
- JSX runtimes: `@spacepress/blocks/jsx-runtime`, `@spacepress/blocks/jsx-dev-runtime`

## Licensing

`MIT`. `@spacepress/blocks` ships no bundled WordPress code; it resolves `@wordpress/blocks`, `@wordpress/block-library`, and `@wordpress/element` (GPL-2.0-or-later) from your installed peer dependencies at runtime.
