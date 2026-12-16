import { Link } from "spacepress/app";
import { Code, ProjectExplorer, Sandbox } from "../Code";
import { HandbookChapter } from "./HandbookChapter";

const COMPILER_SANDBOX = `import { collection, defineConfig, f, table } from "spacepress";

export const articles = collection({
	title: f.text().min(1).max(140),
	slug: f.slug({ source: "title" }).optional(),
	body: f.richText().optional(),
}, {
	content: "body",
	access: { read: "anyone", create: "author", update: "editor", delete: "editor" },
});

export const claps = table({
	articleId: f.ref(articles).unique().onDelete("cascade"),
	count: f.integer().default(0),
}, {
	access: { read: "anyone", create: "admin", update: "admin", delete: "admin" },
});

export default defineConfig({ name: "editorial", meta: { title: "Editorial" } });`;

const MIGRATION_BASE_GUIDE = `import { table, defineConfig, f } from "spacepress";

export const bookmarks = table({
	title: f.text().max(140),
	url: f.text().max(191),
	archived: f.boolean().default(false),
});

export default defineConfig({ name: "bookmarks" });`;

const MIGRATION_EVOLVED_GUIDE = `import { table, defineConfig, f } from "spacepress";

export const bookmarks = table({
	title: f.text().max(140),
	url: f.text().max(191),
	archived: f.boolean().default(false),
	category: f.select(["docs", "article", "tool"]).default("article"),
}).index(["category", "archived"]);

export default defineConfig({ name: "bookmarks" });`;

const POSTS_QUERY = `import { extend, query } from "spacepress";

export const posts = extend("posts", {});

export const recentPosts = query({ access: "anyone" }, async ({ db }) => {
	return await db.posts.paginate({
		orderBy: { publishedAt: "desc" },
		limit: 20,
	});
});`;

const ACCESS_SANDBOX = `import { collection, defineConfig, f } from "spacepress";

const STAFF = ["author", "editor", "admin"];

export const articles = collection({
	title: f.text().max(140)
		.validate((value) => value.trim() === "" ? "Enter a title" : true),
	deskNotes: f.text({ multiline: true })
		.access({ read: "editor", create: "editor", update: "editor" })
		.optional(),
}, {
	access: {
		read: (ctx) => STAFF.includes(ctx.user?.role ?? "") ? true : { status: "published" },
		create: "author",
		update: "editor",
		delete: "editor",
	},
});

export default defineConfig({ name: "newsroom" });`;

export function Part1Foundation() {
  return (
    <>
      <HandbookChapter id="mental-model">
        <p>
          In this magazine, authors publish articles in WordPress and readers clap for stories they like.
          An article needs a title, an editor, and a public URL. A clap needs only a counter tied to that article.
        </p>
        <p>
          Start with <code>sp/schema.ts</code> below. The <code>articles</code> collection registers a WordPress
          custom post type. The <code>claps</code> table stores one count per article. Its unique reference
          prevents two rows from pointing to the same story.
        </p>
        <ProjectExplorer project="editorial" open="sp/schema.ts" />
        <p>
          Open <code>sp/app/articles/[slug]/page.tsx</code> to see how a URL selects a story. Follow
          the button to <code>sp/components/ClapButton.tsx</code>, then open <code>sp/actions.ts</code> to
          find the server code that changes the count.
        </p>
        <p>
          The root <code>spacepress.config.ts</code> names the project. SpacePress discovers the modules
          under <code>sp/</code> and writes generated types and clients to <code>sp/_generated/</code>.
          See the <Link href="/docs/getting-started/project-structure">project structure</Link> for the full file list.
        </p>
      </HandbookChapter>

      <HandbookChapter id="compiler">
        <p>
          SpacePress compiles the schema and server functions into a WordPress plugin. WordPress runs the
          resulting PHP. You can inspect the output in this browser without starting a WordPress site.
        </p>
        <p>
          Change the maximum title length from <code>140</code> to <code>80</code> and look for the new
          limit in <code>schema.php</code>. Then open <code>migration.sql</code> to see how the compiler
          stores the count and enforces the unique article reference.
        </p>
        <Sandbox
          title="Compile the article and clap schema"
          defaultTab="schema.php"
          presets={[{ label: "spacepress.config.ts", code: COMPILER_SANDBOX }]}
        />
        <p>
          The same declarations also produce TypeScript types for database calls and a client for other
          apps. When you rename a field, run <code>npx spacepress check</code> to find callers that still use the old name.
        </p>
      </HandbookChapter>

      <HandbookChapter id="data-modeling">
        <p>
          Use <code>collection()</code> when editors need WordPress publishing features. Use <code>extend()</code> to
          add fields to existing WordPress posts or pages. Set the public site title and description in <code>spacepress.config.ts</code> under <code>meta</code>.
          Choose <code>table()</code> when you need SQL columns and indexes, as the clap counter does.
        </p>
        <h3>Add a field to an existing table</h3>
        <p>
          Suppose readers have already saved bookmarks. You want to group them by category and filter out
          archived links. This migration adds a category with a default of <code>article</code> for existing
          rows and an index on both fields. The diff shows only the changes to the original table.
        </p>
        <Sandbox
          title="Add a category and an index"
          base={MIGRATION_BASE_GUIDE}
          defaultTab="migration.sql"
          diff
          presets={[{ label: "Bookmarks", output: "migration.sql", code: MIGRATION_EVOLVED_GUIDE }]}
        />
        <p>
          Try replacing <code>title: f.text().max(140)</code> with <code>label: f.text().max(140).column("title")</code>.
          TypeScript now uses <code>label</code>, while SQL keeps the existing <code>title</code> column.
        </p>
        <p>
          Review and commit each generated folder under <code>sp/_generated/migrations/</code>, including <code>ops.json</code> and <code>migration.sql</code>. To change a migration that has already run,
          make a new one. See <Link href="/docs/core/schema-and-storage">schema and storage</Link> for field
          types, defaults, and nullable columns.
        </p>
      </HandbookChapter>

      <HandbookChapter id="queries-access">
        <p>
          A query reads data on behalf of the caller. For example, this query returns the first page of
          built-in WordPress posts, newest first. Anyone can call it. The caller’s permissions still
          determine which posts and fields appear in the result.
        </p>
        <Code file="sp/server.ts" code={POSTS_QUERY} />
        <p>
          For the magazine, authors need to see drafts, while only editors and admins should see desk
          notes. The collection’s read rule filters rows. The rule on <code>deskNotes</code> restricts that
          field even when a reader can see the article. The validator rejects titles made entirely of spaces.
        </p>
        <Sandbox
          title="Keep desk notes private"
          defaultTab="functions.php"
          presets={[{ label: "Article permissions", code: ACCESS_SANDBOX }]}
        />
        <p>
          The clap action first reads the article through <code>db.articles.get</code>. If the reader can’t see
          it, the action stops. Only then does it use <code>db.system.claps</code> to update the protected counter.
          Keep that permission check close to the privileged write. See <Link href="/docs/core/queries-and-access">queries and access</Link>.
        </p>
      </HandbookChapter>
    </>
  );
}
