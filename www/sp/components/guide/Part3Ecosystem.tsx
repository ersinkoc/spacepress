import { Link } from "spacepress/app";
import { HeadingAnchor } from "../HeadingAnchor";
import { Cmd, Code, Sandbox } from "../Code";

const WOO_GUIDE_SANDBOX = `import { defineConfig } from "spacepress";
import { store, product, productCategory, productTag, order } from "spacepress/commerce";

export const shop = store({
	currency: "EUR",
	country: "DE",
	address: { line1: "Torstrasse 1", city: "Berlin", postcode: "10119" },
	sellTo: ["DE"],
	shipping: [
		{
			name: "Germany",
			countries: ["DE"],
			methods: [
				{ type: "flatRate", title: "Tracked delivery", cost: "5.00" },
				{ type: "freeShipping", title: "Free delivery", minimum: "50.00" },
			],
		},
	],
	payments: ["cod"],
});

export const products = product({ sync: "content/products/*.md" });
export const categories = productCategory();
export const tags = productTag();
export const orders = order();

export default defineConfig({
	name: "print-shop",
	permalinks: { products: "/products/[slug]", categories: "/shop/[...path]" },
});`;

const EMAIL_TEMPLATE = `import { Body, Button, Html, Text } from "react-email";

export default function Invitation({ name, url }: { name: string; url: string }) {
	return (
		<Html lang="en">
			<Body>
				<Text>Hello, {name}. Join us for a reading with our authors.</Text>
				<Button href={url}>View event details</Button>
			</Body>
		</Html>
	);
}`;

const INVITE_MUTATION = `import { f, mutation } from "spacepress";
import Invitation from "../emails/invitation";

export const invite = mutation(
	{ access: "admin", input: { to: f.email(), name: f.text() } },
	async ({ mail }, { to, name }) => {
		const rendered = mail.render(Invitation, {
			name,
			url: "https://example.com/events/reading",
		});
		await mail.send({
			to,
			subject: "An evening with our authors",
			html: rendered.html,
			text: rendered.text,
		});
		return { queued: true };
	},
);`;

const ADMIN_SCREEN_SANDBOX = `import { table, query, mutation, defineConfig, f } from "spacepress";
import { adminScreen, item } from "spacepress/admin";

export const tickets = table({
	subject: f.text().max(160),
	state: f.text().default("open"),
}, {
	access: { read: "editor", create: "editor", update: "editor", delete: "admin" },
});

export const listOpenTickets = query({ access: "editor" }, async ({ db }) =>
	await db.tickets.list({ where: { state: "open" } }));

export const closeTicket = mutation(
	{ access: "editor", input: { id: tickets.id } },
	async ({ db }, { id }) => {
		return await db.tickets.update(id, { state: "closed" });
	},
);

export const openTickets = adminScreen({
	title: "Open tickets",
	access: "editor",
	view: {
		action: listOpenTickets,
		fields: {
			subject: { label: "Subject", type: "text" },
			state: { label: "State", type: "text" },
		},
		layout: { type: "table", titleField: "subject", fields: ["subject", "state"] },
	},
	actions: [
		{
			id: "close",
			label: "Close ticket",
			action: closeTicket,
			input: { id: item("id") },
			confirm: "Mark this ticket as closed?",
		},
	],
});

export default defineConfig({ name: "support-desk" });`;

const SYNC_MD_EXAMPLE = `---
title: A guide to the night sky
summary: Find the North Star on your next clear night.
status: draft
---

Start with the two stars at the outer edge of the Big Dipper’s bowl.
Follow the line from the lower star through the upper one toward Polaris.`;

export function Part3Ecosystem() {
  return (
    <>
      <section id="woocommerce" className="sp-guide-section">
        <span className="sp-guide-num">09</span>
        <h2>WooCommerce stores<HeadingAnchor id="woocommerce" label="WooCommerce stores" /></h2>
        <p>
          To sell print issues alongside the magazine, add a WooCommerce storefront to the project.
          The CLI writes the store settings and catalog declarations to <code>sp/shop.ts</code>.
        </p>
        <Cmd command="npx spacepress add shop" />
        <p>
          This example sells in Germany. The store offers tracked delivery for €5 and free delivery
          on qualifying orders of €50 or more. Change <code>minimum</code> to see how the shipping method
          appears in the generated schema.
        </p>
        <Sandbox
          title="Configure delivery for print issues"
          defaultTab="schema.php"
          presets={[{ label: "Print shop", code: WOO_GUIDE_SANDBOX }]}
        />
        <p>
          The <code>product()</code> declaration connects the catalog to Markdown files. WooCommerce handles
          orders. For a cart in an external React app, import <code>createCartHooks</code> from the generated <code>sp/_generated/client/cart-react.ts</code> and pass in React. The resulting <code>useCartCount()</code> hook gives you the count for a cart link. See the <Link href="/docs/integrations/woocommerce">WooCommerce guide</Link>.
        </p>
      </section>

      <section id="react-email" className="sp-guide-section">
        <span className="sp-guide-num">10</span>
        <h2>Email templates<HeadingAnchor id="react-email" label="Email templates" /></h2>
        <p>
          For an invitation to a reading, put the message and button in a React Email component.
          The caller supplies the guest’s name and the event URL.
        </p>
        <Code file="emails/invitation.tsx" code={EMAIL_TEMPLATE} />
        <p>
          Import the template in a mutation. Replace the event URL with your own. The server renders
          the HTML and plain text versions together, then queues one message.
        </p>
        <Code file="sp/server.ts" code={INVITE_MUTATION} />
        <p>
          The response means the message is queued. After the transaction commits, SpacePress hands the
          message to the site’s mail transport. Delivery can still fail. See <Link href="/docs/integrations/react-email">React Email templates</Link>.
        </p>
      </section>

      <section id="admin-plugins" className="sp-guide-section">
        <span className="sp-guide-num">11</span>
        <h2>Admin screens and plugins<HeadingAnchor id="admin-plugins" label="Admin screens and plugins" /></h2>
        <p>
          Open <code>/wp-admin/new/</code> to edit an article in SpacePress Admin. The WordPress block
          editor handles the body, and the fields panel shows the article’s other fields. Classic
          WordPress admin remains available. Set <code>admin: false</code> in your config to turn off SpacePress Admin.
        </p>
        <h3>Give editors a support queue</h3>
        <p>
          An <code>adminScreen()</code> can combine a query with an action on each row.
          Here the query lists open tickets. When an editor confirms a close, <code>item("id")</code> passes the selected ticket’s ID to the mutation. The next query omits the closed ticket.
        </p>
        <Sandbox
          title="List and close support tickets"
          defaultTab="schema.php"
          presets={[{ label: "Support queue", code: ADMIN_SCREEN_SANDBOX }]}
        />
        <p>
          Declare third-party WordPress plugins under <code>plugins</code> in the project config.
          Review the exact versions and checksums in <code>sp/_generated/wp-plugins.lock.json</code> before
          committing the lockfile. See <Link href="/docs/operations/admin">SpacePress Admin</Link> for editing
          features and <Link href="/docs/operations/cli-and-deploy">plugin packaging</Link> for installation rules.
        </p>
      </section>

      <section id="markdown-sync" className="sp-guide-section">
        <span className="sp-guide-num">12</span>
        <h2>Markdown sync<HeadingAnchor id="markdown-sync" label="Markdown sync" /></h2>
        <p>
          The magazine’s schema matches files under <code>content/articles/*.md</code>. Create a draft
          there. The front matter supplies the title, summary, and publication status. The Markdown
          below it goes into the field named by <code>content: "body"</code>.
        </p>
        <Code file="content/articles/night-sky.md" lang="md" code={SYNC_MD_EXAMPLE} />
        <p>Preview the differences between the project files and the local development site. Use <code>--site</code> to select a remote site.</p>
        <Cmd command="npx spacepress sync --check" />
        <p>
          Run <code>npx spacepress sync</code> to merge changes in both directions. Keep the <code>uid</code> that sync writes into the front matter. It links the file to its WordPress record even if you
          rename the file or change its slug.
        </p>
        <p>
          If an editor and an author change the same field, review the draft in <code>.sp/conflicts/&lt;uid&gt;.md</code>.
          Edit below the header lines, then run <code>npx spacepress sync resolve &lt;uid&gt;</code> with the
          file’s UID. See <Link href="/docs/integrations/markdown-sync">Markdown sync</Link> for conflict handling.
        </p>
      </section>

      <section id="mcp-agents" className="sp-guide-section">
        <span className="sp-guide-num">13</span>
        <h2>Agents and WordPress Abilities<HeadingAnchor id="mcp-agents" label="Agents and WordPress Abilities" /></h2>
        <p>
          Give a coding agent the <Link href="/#prompt">starter prompt</Link> or ask it to work on an
          existing project. Run <code>npx spacepress init</code> to set up project instructions, agent skills,
          and a local Model Context Protocol (MCP) server in <code>.mcp.json</code>. Use <code>npx spacepress init --check</code> in CI to catch stale setup files.
        </p>
        <p>
          The local server can inspect the schema, search the bundled docs, and run compiler checks.
          It starts with read-only access. Connect only trusted agents because the local query tool can
          read drafts that a visitor can’t see.
        </p>
        <h3>Let an agent work with a running site</h3>
        <p>
          With the WordPress MCP Adapter active, the site exposes WordPress Abilities as tools.
          The signed-in user’s access rules govern the actions that agent can take.
          Use <code>agents: false</code> to hide a mutation from discovery. The app can still call it.
        </p>
        <p>
          Mark destructive mutations with <code>destructive: true</code> to tell agents to ask for
          confirmation. The annotation alone can’t enforce that step. Keep authorization checks in
          the handler. See <Link href="/docs/operations/mcp-and-agents">MCP and agents</Link> for credentials
          and importing typed Abilities from other plugins.
        </p>
      </section>

      <section id="deploy-cli" className="sp-guide-section">
        <span className="sp-guide-num">14</span>
        <h2>Build and deployment<HeadingAnchor id="deploy-cli" label="Build and deployment" /></h2>
        <p>
          After cloning a project, run <code>npx spacepress generate</code> to recreate editor types and the typed client. The checker compiles the project in memory and reports type errors
          and lint warnings. Add <code>--json</code> for diagnostics a coding agent can read.
        </p>
        <Cmd command="npx spacepress check" />
        <p>
          Run <code>npx spacepress dev</code> to try the site locally. Publish an article in SpacePress Admin and leave another as a draft. Open the published article as a signed-out
          reader, clap, and reload the page to verify the count persists. Confirm a draft stays private.
          When the behavior matches your expectations, build the plugin files.
        </p>
        <Cmd command="npx spacepress build" />
        <p>
          Inspect <code>sp/dist/wp-content/plugins/</code> and review changes to migrations and lockfiles.
          Run <code>npx spacepress doctor</code> to check the build. For a self-hosted site, check the <Link href="/docs/operations/deploy-self-hosted">hosting requirements</Link>, including WordPress
          7.2 or later and PHP 8.2 or later.
        </p>
        <p>
          For a site with synced content, review editor changes separately. Replace the example URL
          in both commands with the same target.
        </p>
        <Cmd command={"npx spacepress sync status --site https://staging.example.com\nnpx spacepress push --site https://staging.example.com --dry-run"} />
        <p>
          A dry run can upload
          a private build to prepare a plan, but leaves the active build unchanged. If it reports missing
          plugins, resolve those first and run the preview again. A regular <code>push</code> activates
          the build. See <Link href="/docs/operations/cli-and-deploy">the deployment guide</Link>.
        </p>
        <p>
          For a read-only site, set <code>output: "static"</code> and run <code>npx spacepress export</code>.
          The files go to <code>sp/dist/static/</code>. A live feature such as the clap counter still
          needs a server to handle writes.
        </p>
        <h3>Try the complete site</h3>
        <p>
          In Field Notes, follow a story from its collection to its page. Choose <strong>Run in WordPress</strong> to
          open the site in WordPress Playground. Visit <code>/applause/</code> and cheer for a note.
        </p>
        <sp-play
          example="full-site"
          hint="Edit Field Notes, compile the project, and run it in WordPress Playground."
        />
      </section>
    </>
  );
}
