import { Link, useFormState } from "spacepress/app";
import { previewRsvp } from "../rsvp";
import { CopyButton } from "./CopyButton";
import {
  CalloutDemo,
  RoleDemo,
  RsvpDemoButton,
  StockDemo,
  StoreAccessDemo,
  TaskDemo,
} from "./HomeDemos";
import camp from "../art/night-camp.png";
import dome from "../art/night-dome.png";
import pad from "../art/night-pad.png";
import storeArt from "../art/night-store.png";
import orbiter from "../art/night-orbiter.png";

const KEYWORDS = [
  "import", "from", "export", "const", "async", "await", "return", "default",
  "function", "if", "throw", "new", "type", "true", "false", "number", "string",
];

type TokenKind = "plain" | "comment" | "string" | "keyword" | "number" | "func";

interface Token {
  kind: TokenKind;
  text: string;
}

function isDigit(ch: string): boolean {
  return ch >= "0" && ch <= "9";
}

function isIdentStart(ch: string): boolean {
  return (ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || ch === "_";
}

function isIdentPart(ch: string): boolean {
  return isIdentStart(ch) || isDigit(ch);
}

function tokenizeLine(line: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  const n = line.length;
  const push = (kind: TokenKind, text: string) => {
    if (!text) return;
    const prev = out[out.length - 1];
    if (prev && prev.kind === kind) prev.text += text;
    else out.push({ kind, text });
  };
  while (i < n) {
    const ch = line.slice(i, i + 1);
    if (ch === "/" && line.slice(i + 1, i + 2) === "/") {
      push("comment", line.slice(i));
      break;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      let j = i + 1;
      while (j < n && line.slice(j, j + 1) !== ch) {
        if (line.slice(j, j + 1) === "\\") j += 2;
        else j += 1;
      }
      if (j < n) j += 1;
      push("string", line.slice(i, j));
      i = j;
      continue;
    }
    if (isDigit(ch)) {
      let j = i + 1;
      while (j < n) {
        const next = line.slice(j, j + 1);
        if (isDigit(next) || next === "_" || next === ".") j += 1;
        else break;
      }
      push("number", line.slice(i, j));
      i = j;
      continue;
    }
    if (isIdentStart(ch)) {
      let j = i + 1;
      while (j < n && isIdentPart(line.slice(j, j + 1))) {
        j += 1;
      }
      const word = line.slice(i, j);
      if (KEYWORDS.includes(word)) push("keyword", word);
      else if (line.slice(j, j + 1) === "(") push("func", word);
      else push("plain", word);
      i = j;
      continue;
    }
    push("plain", ch);
    i += 1;
  }
  return out;
}

function CodeBlock({ file, code }: { file: string; code: string }) {
  const lines = code.split("\n");
  return (
    <div className="home-source">
      <div className="home-file">
        <b>TS</b>
        <span>{file}</span>
        <CopyButton text={code} label="Copy" description={`Copy ${file}`} variant="code" />
      </div>
      <pre aria-label={`${file} source`}>
        <code>
          {lines.map((line, lineIndex) => (
            <span className="home-line" key={lineIndex}>
              {tokenizeLine(line).map((tok, tokIndex) =>
                tok.kind === "plain" ? (
                  <span key={tokIndex}>{tok.text}</span>
                ) : (
                  <span className={`tok-${tok.kind}`} key={tokIndex}>{tok.text}</span>
                ),
              )}
              {"\n"}
            </span>
          ))}
        </code>
      </pre>
    </div>
  );
}

function BlockSprite() {
  return (
    <svg className="home-sprite" viewBox="0 0 64 40" shapeRendering="crispEdges" aria-hidden="true">
      <path fill="#342b62" d="M12 34h40v1h-4v1H16v-1h-4z" />
      <path fill="#9388df" d="M5 24h1v5H5zm-2 2h5v1H3zM52 5h1v5h-1zm-2 2h5v1h-5zM10 12h1v1h-1zm35-9h1v1h-1zM56 30h1v1h-1z" />
      <path fill="#ffe2aa" d="M12 4h1v3h-1zm-1 1h3v1h-3zm47 16h1v3h-1zm-1 1h3v1h-3z" />
      <path fill="#6250ad" d="M18 7h26v26H18z" />
      <path fill="#bba9ff" d="M18 7h24v24H18z" />
      <path fill="#fff5f1" d="M20 9h20v20H20z" />
      <path fill="#9184d5" d="M22 12h14v2H22zm0 4h10v2H22zm0 4h6v2h-6z" />
      <g transform="translate(30 28)">
        <path fill="#453570" d="M0 0v-6h2v-2h2v-2h2v-2h2v-2h2v-2h2v-2h2v-2h4v2h2v4h-2v2h-2v2h-2v2h-2v2h-2v2H8v2H6v2z" />
        <path fill="#ffb258" d="M2-2v-4h2v-2h2v-2h2v-2h2v-2h4v4h-2v2h-2v2H8v2H6v2z" />
        <path fill="#ff8077" d="M14-18h4v4h-4z" />
        <path fill="#fff4b6" d="M2-2v-4h2v2h2v2zM12-16h2v2h-2zm2 2h2v2h-2z" />
      </g>
    </svg>
  );
}

const rsvpCode = `// rsvp.ts
import { f, mutation, table } from "spacepress";

export const rsvps = table({
  email: f.email().max(191),
  seats: f.integer().min(1).max(5),
}, { access: { read: "editor" } });

export const reserve = mutation(
  { access: "anyone", rateLimit: "30/min", input: { email: rsvps.email, seats: rsvps.seats } },
  async ({ db }, { email, seats }) => {
    await db.system.rsvps.create({ email, seats });
    return { seats, confirmed: true };
  },
);

// events/page.tsx  (0 KB client JS)
import { useFormState } from "spacepress/app";
import { reserve } from "../../rsvp";

export default function EventPage() {
  const { result, error } = useFormState(reserve);
  return (
    <form action={reserve}>
      <input name="email" type="email" required />
      <input name="seats" type="number" min={1} max={5} defaultValue={result?.seats ?? 1} />
      <button type="submit">Reserve seats</button>
      {result?.confirmed && <p>Reserved {result.seats} seats.</p>}
      {error && <p role="alert">{error.message}</p>}
    </form>
  );
}`;

const inventoryCode = `import { f, job, table } from "spacepress";
import { HttpError } from "spacepress/server";

export const items = table({
  name: f.text().min(1),
  quantity: f.integer().default(1),
  lowStockAt: f.integer().default(2),
}).on({
  beforeCreate({ data }) {
    data.name = data.name.trim();
    if (!data.name) throw new HttpError(422, "invalid_input", "Name required");
  },
  async afterUpdate({ row }) {
    if (row.quantity <= row.lowStockAt) {
      await notifyLowStock.enqueue({ itemId: row.id }, { key: \`low-\${row.id}\` });
    }
  },
});

export const notifyLowStock = job({ retries: 3 }, async ({ db }, { itemId }: { itemId: number }) => {
  const item = await db.items.get(itemId);
  if (item) await db.alerts.create({ itemId, message: \`\${item.name} is low (\${item.quantity})\` });
});`;

const collectionsCode = `import { collection, f, files } from "spacepress";

const STAFF = ["author", "editor", "admin"];

export const decks = files({
  accept: ["application/pdf"],
  maxBytes: 20_000_000,
  access: { read: "authenticated", create: "author", delete: "editor" },
});

export const posts = collection({
  title: f.text().min(1).max(120),
  slug: f.slug({ source: "title" }).optional(),
  body: f.richText().optional(),
  deskNotes: f.text({ multiline: true }).access({ read: "editor", update: "editor" }).optional(),
  deck: f.file(decks).optional(),
  seo: f.group({
    metaTitle: f.text().max(70).optional(),
    metaDescription: f.text().max(160).optional(),
  }).showIf({ status: "published" }).optional(),
}, {
  title: "title",
  content: "body",
  sync: "content/posts/*.md",
  access: {
    read: (ctx) => STAFF.includes(ctx.user?.role ?? "") ? true : { status: "published" },
    create: "author",
    update: "editor",
    delete: "editor",
  },
});`;

const calloutCode = `// Callout.tsx
import type { ReactNode } from "spacepress/app";

export const blocks = ["Callout"];

export function Callout({
  type,
  title,
  children,
}: {
  type: "note" | "tip" | "warning";
  title?: string;
  children?: ReactNode;
}) {
  return (
    <aside className={\`callout callout-\${type}\`} role="note">
      {title && <p className="callout-title">{title}</p>}
      <div className="callout-body">{children}</div>
    </aside>
  );
}

// guide/page.md
<Callout type="tip" title="Zero client JS">
  Edit this callout in Git or visually on the page in Gutenberg.
</Callout>`;

const storeCode = `import { f } from "spacepress";
import { order, product, store } from "spacepress/commerce";

export const shop = store({
  currency: "USD",
  country: "US",
  sellTo: ["US"],
  shipping: [{
    name: "United States",
    countries: ["US"],
    methods: [{ type: "flatRate", title: "Ground", cost: "8.00" }],
  }],
  payments: ["cod"],
});

export const drives = product({
  label: "Drives",
  sync: "content/drives/*.md",
  inventory: true,
  reviews: true,
  fields: {
    capacityGb: f.integer().min(1),
    condition: f.select(["like-new", "good", "fair"]),
    serial: f.text().access({ read: "admin" }).optional(),
  },
});

export const orders = order({ label: "Orders" });`;

const mutationCode = `// server.ts
import { f, mutation, table } from "spacepress";

export const tasks = table({
  title: f.text().min(1),
  done: f.boolean().default(false),
}, { access: { read: "authenticated", update: "authenticated" } });

export const completeTask = mutation(
  { access: "authenticated", idempotent: true, input: { id: tasks.id } },
  async ({ db }, { id }) => await db.tasks.update(id, { done: true }),
);

// CompleteButton.tsx  (compiles to WordPress Interactivity API — 0 KB React)
"use client";
import { useState } from "react";
import { useMutation } from "spacepress/react";
import { api } from "#sp/api";

export function CompleteButton({ id, done: initial }: { id: number; done: boolean }) {
  const [done, setDone] = useState(initial);
  const complete = useMutation(api.completeTask);
  return (
    <button disabled={done || complete.pending} onClick={async () => {
      await complete.mutate({ id });
      setDone(true);
    }}>
      {done ? "Done" : "Complete"}
    </button>
  );
}`;

function LiveRsvpForm() {
  const { result, error } = useFormState(previewRsvp);
  return (
    <section aria-label="Live form demo" className="home-demo home-demo-rsvp">
      <form action={previewRsvp}>
        <div className="home-demo-row">
          <strong>Stargazing night</strong>
          <span>Live PHP form</span>
        </div>
        <div className="home-demo-row home-demo-fields">
          <label className="home-demo-email">
            Email
            <input type="email" defaultValue="sky@example.org" maxLength={191} />
          </label>
          <label className="home-demo-seats">
            Seats
            <input
              name="seats"
              type="number"
              min={1}
              max={5}
              required
              autoFocus={!!(result || error)}
              defaultValue={result?.seats ?? 1}
            />
          </label>
        </div>
        <RsvpDemoButton initialLeft={result?.remaining ?? 5} initialReserved={result?.seats ?? 0} />
        {error && <p className="home-demo-err" role="alert">{error.message}</p>}
      </form>
    </section>
  );
}

const highlights = [
  {
    href: "#server-form", label: "Pages without JavaScript",
    body: "M2 1H9V2H10V3H11V4H12V14H2Z",
    detail: "M8 1V5H12M4 7H10M4 10H8",
  },
  {
    href: "#tables-jobs", label: "Typed SQL & jobs",
    body: "M2 3H3V2H5V1H10V2H12V3H13V12H12V13H10V14H5V13H3V12H2Z",
    detail: "M2 4H4V5H11V4H13M2 8H4V9H11V8H13",
  },
  {
    href: "#collections", label: "Collections & Git sync",
    body: "M7 1H8V2H10V3H12V4H14V5H12V6H10V7H8V8H7V7H5V6H3V5H1V4H3V3H5V2H7Z",
    detail: "M1 7V8H3V9H5V10H7V11H8V10H10V9H12V8H14V7M1 10V11H3V12H5V13H7V14H8V13H10V12H12V11H14V10",
  },
  {
    href: "#auth", label: "Auth, passkeys & access",
    body: "M2 6H13V14H2Z",
    detail: "M4 6V3H5V2H6V1H9V2H10V3H11V6M7 9H8V11H7Z",
  },
  {
    href: "#blocks", label: "In-site visual editing",
    body: "M1 1H6V6H1ZM9 1H14V6H9ZM1 9H6V14H1Z",
    detail: "M9 11H14M11 9V14",
  },
  {
    href: "#store", label: "Native WooCommerce",
    body: "M4 4H14V6H13V8H12V9H5V7H4Z",
    detail: "M1 2H3V4H4M5 9V11H12M5 13H6V14H5ZM11 13H12V14H11Z",
  },
  {
    href: "#rest-mcp", label: "Typed APIs & live queries",
    body: "M8 1H12V2H11V4H10V6H13V7H12V8H11V9H10V10H9V11H8V12H7V13H6V14H5V12H6V9H3V8H4V7H5V5H6V4H7V2H8Z",
  },
  {
    href: "#wordpress", label: "Runs wherever PHP runs",
    body: "M5 1H10V2H12V3H13V5H14V10H13V12H12V13H10V14H5V13H3V12H2V10H1V5H2V3H3V2H5Z",
    detail: "M3 5H5M4 6V7H5V9H6V11H7V8H8M7 5H9M8 6V7H9V9H10V11H11V8H12V5",
  },
];

export function HomeHighlights() {
  return (
    <nav className="launch-highlights" aria-label="Feature highlights">
      {highlights.map((item) => (
        <a key={item.href} href={item.href}>
          <svg className="home-icon" viewBox="-.5 -.5 16 16" shapeRendering="crispEdges"
            stroke="currentColor" strokeLinecap="square" aria-hidden="true">
            <path d={item.body} fill="#c4b8ff" />
            {item.detail && <path d={item.detail} fill="none" />}
          </svg>
          <span>{item.label}</span>
        </a>
      ))}
    </nav>
  );
}

export function HomeExamples() {
  return (
    <div className="home-lab" id="examples">
      <div className="home-wrap">
        <section className="home-chapter" id="server-form" aria-labelledby="server-form-title">
          <div className="home-explain">
            <div>
              <h2 id="server-form-title">Pages work without JavaScript.</h2>
              <p>
                Server TSX renders HTML in PHP. A form posts to a mutation with <code>&lt;form action&gt;</code> and returns validation errors or a confirmation. Add <code>"use interactive"</code> or <code>"use client"</code> where you need browser code.
              </p>
            </div>
            <img src={camp} alt="" className="home-camp" loading="lazy" decoding="async" />
          </div>
          <article className="home-panel" aria-label="Server form example">
            <CodeBlock file="rsvp.ts · events/page.tsx" code={rsvpCode} />
            <div className="home-out">
              <h3>Reserve seats without JavaScript</h3>
              <LiveRsvpForm />
              <h4>What SpacePress generates</h4>
              <ul>
                <li>Pure PHP HTML page with <strong>0 bytes of client JS</strong></li>
                <li><code>&lt;form&gt;</code> submits over standard HTTP POST and works with JavaScript disabled</li>
                <li>Validation, DB-backed <code>30/min</code> rate limit, and SQL insert run inside one InnoDB transaction</li>
                <li>Results and errors round-trip via a signed single-read flash cookie (safe behind page caches)</li>
              </ul>
              <Link className="home-exlink" href="/play?example=tasks">Open Tasks example in Playground <span aria-hidden="true">↗</span></Link>
            </div>
          </article>
        </section>

        <section className="home-chapter" id="tables-jobs" aria-labelledby="tables-jobs-title">
          <div className="home-explain">
            <div>
              <h2 id="tables-jobs-title">SQL writes and jobs share a transaction.</h2>
              <p>
                Define an inventory table in TypeScript. When stock runs low, an update hook queues an Action Scheduler job. If the hook throws, the write and the job both roll back.
              </p>
            </div>
            <img src={pad} alt="" className="home-art" loading="lazy" decoding="async" />
          </div>
          <article className="home-panel" aria-label="Tables and jobs example">
            <CodeBlock file="inventory.ts" code={inventoryCode} />
            <div className="home-out">
              <h3>Queue a job when stock runs low</h3>
              <StockDemo />
              <h4>What SpacePress generates</h4>
              <ul>
                <li>InnoDB SQL table and forward-only SQL migration</li>
                <li>Hooks compile to PHP inside the write’s InnoDB transaction</li>
                <li>Throwing in a hook rolls back the SQL write <em>and</em> cancels the queued Action Scheduler job</li>
                <li>Deduplication key prevents duplicate jobs; parameter types drive runtime input validation</li>
              </ul>
              <Link className="home-exlink" href="/play?example=todo&file=sp%2Fserver.ts">Open Task board jobs in Playground <span aria-hidden="true">↗</span></Link>
            </div>
          </article>
        </section>

        <section className="home-chapter" id="collections" aria-labelledby="collections-title">
          <div className="home-explain">
            <div>
              <h2 id="collections-title">Collections sync with Markdown in Git.</h2>
              <p>
                Set row and field permissions on a WordPress post type. Readers see published posts, signed-in users can download private PDFs, and only editors can read desk notes. Edits sync both ways.
              </p>
            </div>
            <img src={dome} alt="" className="home-art" loading="lazy" decoding="async" />
          </div>
          <article className="home-panel" aria-label="Collections example">
            <CodeBlock file="spacepress.config.ts" code={collectionsCode} />
            <div className="home-out">
              <h3>Protect editorial notes and files</h3>
              <RoleDemo />
              <h4>What SpacePress generates</h4>
              <ul>
                <li>WordPress post type + typed InnoDB shadow index table for fast SQL queries</li>
                <li><code>deskNotes</code> is hidden across REST, MCP, Gutenberg, wp-admin, <code>/wp/v2/*</code>, search, feeds, and XML-RPC — and cannot be filtered on</li>
                <li><code>deck</code> serves expiring signed downloads with a fail-closed exposure check</li>
                <li><code>content/posts/*.md</code> syncs both ways with wp-admin using a three-way merge</li>
              </ul>
              <Link className="home-exlink" href="/play?example=full-site">Open Field Notes example in Playground <span aria-hidden="true">↗</span></Link>
            </div>
          </article>
        </section>

        <section className="home-chapter" id="blocks" aria-labelledby="blocks-title">
          <div className="home-explain">
            <div>
              <h2 id="blocks-title">Use TSX in Markdown and Gutenberg.</h2>
              <p>
                Export a component once. Authors can write a <code>&lt;Callout&gt;</code> tag in Markdown or insert a block on the page. Its TypeScript props define the controls in Gutenberg.
              </p>
            </div>
            <BlockSprite />
          </div>
          <article className="home-panel" aria-label="Gutenberg block example">
            <CodeBlock file="Callout.tsx · guide/page.md" code={calloutCode} />
            <div className="home-out">
              <h3>Use a TSX component in Markdown</h3>
              <CalloutDemo />
              <h4>What SpacePress generates</h4>
              <ul>
                <li>Server-rendered PHP HTML with <strong>0 KB client JS</strong></li>
                <li>Auto-registered as a native Gutenberg dynamic block</li>
                <li>The union <code>"note" | "tip" | "warning"</code> generates the block’s sidebar dropdown; <code>children</code> becomes inner blocks</li>
                <li>Editable in place in Content / Design modes and synced back to Markdown</li>
              </ul>
              <Link className="home-exlink" href="/play?example=docs-site">Open Docs site example in Playground <span aria-hidden="true">↗</span></Link>
            </div>
          </article>
        </section>

        <section className="home-chapter" id="store" aria-labelledby="store-title">
          <div className="home-explain">
            <div>
              <h2 id="store-title">Configure a native WooCommerce store.</h2>
              <p>
                Define products, shipping zones and payment methods in TypeScript. Sync product details from Markdown and keep serial numbers visible only to administrators.
              </p>
            </div>
            <img src={storeArt} alt="" className="home-art" loading="lazy" decoding="async" />
          </div>
          <article className="home-panel" aria-label="WooCommerce example">
            <CodeBlock file="shop.ts" code={storeCode} />
            <div className="home-out">
              <h3>Define a WooCommerce store</h3>
              <StoreAccessDemo />
              <h4>What SpacePress generates</h4>
              <ul>
                <li>Configures real WooCommerce options, shipping zones, and checkout directly from TypeScript</li>
                <li>Products sync from <code>content/drives/*.md</code> with inventory and reviews enabled</li>
                <li><code>serial</code> is admin-only across REST, MCP, and templates</li>
                <li>Registers row-locked stock/order fulfillment Abilities and typed React cart hooks</li>
              </ul>
              <Link className="home-exlink" href="/play?example=drive-store">Open WooCommerce store in Playground <span aria-hidden="true">↗</span></Link>
            </div>
          </article>
        </section>

        <section className="home-chapter" id="rest-mcp" aria-labelledby="rest-mcp-title">
          <div className="home-explain">
            <div>
              <h2 id="rest-mcp-title">One mutation serves apps and agents.</h2>
              <p>
                Define <code>completeTask</code> once. SpacePress generates a REST endpoint and OpenAPI schema. A WordPress Interactivity API island and a live MCP tool call the same mutation.
              </p>
            </div>
            <img src={orbiter} alt="" className="home-art" loading="lazy" decoding="async" />
          </div>
          <article className="home-panel" aria-label="REST and MCP example">
            <CodeBlock file="server.ts · CompleteButton.tsx" code={mutationCode} />
            <div className="home-out">
              <h3>Expose a mutation to apps and agents</h3>
              <TaskDemo />
              <h4>What SpacePress generates</h4>
              <ul>
                <li>Authenticated REST endpoint with <code>Idempotency-Key</code> replay support + OpenAPI 3.1 spec</li>
                <li>WordPress Ability exposed automatically on the site’s live HTTP MCP server under scoped agent credentials</li>
                <li><code>CompleteButton</code> compiles to PHP SSR + a WordPress Interactivity API module (no React shipped to the browser)</li>
              </ul>
              <Link className="home-exlink" href="/play?example=website&file=sp%2Fschema.ts">Open spacepress.dev schema in Playground <span aria-hidden="true">↗</span></Link>
            </div>
          </article>
        </section>

        <div className="home-labfoot">
          <span>SpacePress · Edit and compile any example in your browser.</span>
          <Link href="/play">Try the compiler in Playground <span aria-hidden="true">↗</span></Link>
        </div>
      </div>
    </div>
  );
}
