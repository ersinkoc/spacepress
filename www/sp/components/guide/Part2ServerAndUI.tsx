import { Link } from "spacepress/app";
import { Code, ProjectExplorer, Sandbox } from "../Code";
import { HandbookChapter } from "./HandbookChapter";

const HOOKS_SANDBOX = `import { defineConfig, f, table } from "spacepress";
import { HttpError } from "spacepress/server";

export const events = table({
	name: f.text().max(120),
}, {
	access: { read: "anyone", create: "editor", update: "editor", delete: "editor" },
}).on({
	beforeCreate({ data }) {
		data.name = data.name.trim();
		if (data.name === "") {
			throw new HttpError(422, "invalid_input", "Enter an event name");
		}
	},
});

export default defineConfig({ name: "events" });`;

const WP_HOOK_CODE = `import { wp } from "spacepress/server/wp";

export const excerptEnding = wp.filter("excerpt_more", () => "…");`;

const JOBS_SANDBOX = `import { defineConfig, f, job, mutation, table } from "spacepress";
import { HttpError } from "spacepress/server";

export const events = table({
	name: f.text().min(1).max(120),
	registrationOpen: f.boolean().default(false),
}, {
	access: { read: "anyone", create: "editor", update: "editor", delete: "editor" },
});

export const openRegistration = job({ retries: 2 }, async ({ db }, { id }: { id: number }) => {
	await db.events.update(id, { registrationOpen: true });
});

export const scheduleOpening = mutation(
	{ access: "editor", input: { id: events.id } },
	async ({ db }, { id }) => {
		const event = await db.events.get(id);
		if (!event) throw new HttpError(404, "not_found", "Event not found");
		await openRegistration.enqueue({ id }, { delay: 3600, key: "open-" + id });
		return { queued: true };
	},
);

export default defineConfig({ name: "events" });`;

const ROUTE_CODE = `import type { RouteCtx, RouteRequest, RouteResponse } from "spacepress/server";

export const access = "anyone";

export async function GET(_request: RouteRequest, { db }: RouteCtx): Promise<RouteResponse> {
	const articles = await db.articles.list({
		where: { status: "published" },
		orderBy: { publishedAt: "desc" },
		limit: 10,
	});
	return {
		status: 200,
		headers: { "content-type": "application/json" },
		body: JSON.stringify(articles.map((article) => ({
			title: article.title,
			slug: article.slug,
		}))),
	};
}`;

const CLIENT_HOOKS_CODE = `import * as React from "react";
import { createClient } from "./sp/_generated/client/index.ts";
import { createHooks } from "./sp/_generated/client/react.ts";

const client = createClient({ url: "https://cms.example.com/wp-json" });
const { useQuery } = createHooks(React);

export function Articles() {
	const { data, loading, error } = useQuery(client.articles.list({ limit: 10 }));
	if (loading) return <p>Loading articles…</p>;
	if (error) return <p>Couldn’t load articles.</p>;
	return <ul>{data?.map((article) => <li key={article.id}>{article.title}</li>)}</ul>;
}`;

export function Part2ServerAndUI() {
  return (
    <>
      <HandbookChapter id="hooks">
        <p>
          Suppose the magazine hosts events. An editor pastes a name with extra spaces into a form.
          The <code>beforeCreate</code> hook trims the name before saving it. If nothing remains, the hook
          throws an error and the editor gets a message they can act on.
        </p>
        <Sandbox
          title="Check an event name before saving"
          defaultTab="functions.php"
          presets={[{ label: "Create an event", code: HOOKS_SANDBOX }]}
        />
        <p>
          Both <code>beforeCreate</code> and <code>afterCreate</code> run inside the write transaction.
          Use <code>afterCreate</code> when you need the new row’s ID. If either hook throws, SpacePress
          rolls back the database changes and discards any jobs or mail queued in that transaction.
          An external HTTP request can’t be undone, so queue a job for that work.
        </p>
        <h3>Change a WordPress excerpt</h3>
        <p>
          WordPress hooks let you change what WordPress displays. This filter replaces the suffix on
          automatically shortened excerpts with an ellipsis. Use <code>wp.action()</code> when you
          need to respond to an event without replacing a value.
        </p>
        <Code file="sp/server.ts" code={WP_HOOK_CODE} />
      </HandbookChapter>

      <HandbookChapter id="actions-jobs-routes">
        <p>
          A mutation handles a request to change something. The first argument to its handler contains
          server tools such as <code>db</code>. The second contains the caller’s input. Here an editor
          supplies an event ID and asks to open registration in an hour.
        </p>
        <Sandbox
          title="Schedule registration for an event"
          defaultTab="functions.php"
          presets={[{ label: "Mutation and job", code: JOBS_SANDBOX }]}
        />
        <p>
          WordPress Action Scheduler runs the job after the transaction commits and the delay has elapsed.
          The delay is in seconds. A shared <code>key</code> combines duplicate requests while a job is
          waiting. A retry can still run the handler again, so the job sets the flag to <code>true</code> each time. Toggling the flag would close registration on the second attempt.
        </p>
        <h3>Accept private files</h3>
        <p>
          For a speaker’s PDF, declare a bucket with <code>files()</code>. Restrict uploads to <code>application/pdf</code>, set <code>maxBytes</code>, and choose who can read the file.
          Store its reference in an <code>f.file()</code> field. Loading that field through <code>with</code> gives an authorized reader a temporary signed URL. Save the reference so you can request a fresh URL later.
        </p>
        <h3>Give another app a JSON endpoint</h3>
        <p>
          To share the magazine’s headlines, add a route at <code>/api/headlines</code>. The handler
          selects published articles and returns just the title and slug of each one.
        </p>
        <Code file="sp/app/api/headlines/route.ts" code={ROUTE_CODE} />
        <p>See <Link href="/docs/core/actions-jobs-routes">actions, jobs, and routes</Link> for upload rules, job retries, and signed webhooks.</p>
      </HandbookChapter>

      <HandbookChapter id="pages-islands">
        <p>
          WordPress renders the article on the server. The shared <code>sp/app/layout.tsx</code> wraps
          the page. In <code>articles/[slug]/page.tsx</code>, the generated <code>PageProps</code> type from <code>./$types</code> describes the URL parameters and database. The page looks up the slug, calls <code>notFound()</code> for a missing article, and renders the body with <code>&lt;Content&gt;</code>.
        </p>
        <p>
          The clap button needs to respond to a click. Open its <code>onClick</code> handler below.
          The page passes in the starting count. The button waits for the mutation to finish and displays
          the count the server returns.
        </p>
        <ProjectExplorer project="editorial" open="sp/components/ClapButton.tsx" />
        <p>
          The <code>"use client"</code> directive marks the interactive component. By default, SpacePress
          compiles supported React patterns to PHP and the WordPress Interactivity API. You can opt into
          the React runtime for components that need it.
        </p>
        <p>
          For an ordinary submission, a server-rendered form can post directly to a mutation, even before
          JavaScript loads. See <Link href="/docs/core/pages-and-islands">pages and islands</Link> for
          form errors, metadata, and client components.
        </p>
      </HandbookChapter>

      <HandbookChapter id="clients-astro">
        <p>
          An external React app can use the client that <code>npx spacepress build</code> writes
          to <code>sp/_generated/client/</code>. This component lives next to the <code>sp/</code> directory.
          Replace the example URL with your WordPress REST root, including <code>/wp-json</code>.
        </p>
        <Code file="Articles.tsx" code={CLIENT_HOOKS_CODE} />
        <p>
          Pass your app’s own React instance to <code>createHooks</code>. The generated <code>useQuery</code> hook tracks loading, data, and errors. Outside React, await the same <code>client.articles.list()</code> call to read the list once.
        </p>
        <h3>Choose when Astro reads the articles</h3>
        <p>
          The <a href="https://github.com/spacefast/spacepress/tree/main/packages/astro">Astro integration source</a> includes
          two loaders. Use <code>spLoader</code> to read articles during a build or <code>spLiveLoader</code> to load them on demand. Set <code>SP_URL</code> to the WordPress site URL, such as <code>https://cms.example.com</code>. The loader adds the REST path.
        </p>
        <p>
          If Astro caches live articles, <code>spWebhook</code> verifies signed updates and invalidates
          the affected cache tags. See <Link href="/docs/integrations/astro-and-clients">Astro and generated clients</Link>.
        </p>
      </HandbookChapter>
    </>
  );
}
