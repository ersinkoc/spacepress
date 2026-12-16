// Generates AI-friendly Markdown twins (/md/...), /start.md, /rules.md, /llms.txt,
// /llms-full.txt, /search-index.json, and /.well-known/{ai-catalog,agent-skills/index}.json
// inside www/public/ at build time.
import { readdirSync, readFileSync, writeFileSync, mkdirSync, statSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { releases } from "../sp/data/changelog.ts";
import { handbookSections } from "../sp/data/handbook-sections.ts";
import { quickStart } from "../sp/data/quick-start.ts";
import { releaseVersion } from "../../scripts/release/version.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const site = join(here, "..");
const out = join(site, "public");
const SITE_URL = "https://spacepress.dev";

function walkMd(dir, acc = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walkMd(full, acc);
    else if (name.endsWith(".md")) acc.push(full);
  }
  return acc;
}

function parseFrontmatter(raw) {
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) return { meta: {}, body: raw.trim() };
  const meta = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
    if (!kv) continue;
    let val = kv[2].trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    meta[kv[1]] = val;
  }
  return { meta, body: m[2].trim() };
}

function formatMarkdownDoc(title, description, body, url) {
  const lines = [];
  if (!body.startsWith("# ")) {
    lines.push(`# ${title}`, "");
  }
  if (description) {
    lines.push(`> ${description}`, "");
  }
  lines.push(`Source: ${url}`, "", body, "");
  return lines.join("\n");
}

function writeOut(relPath, content) {
  const target = join(out, relPath);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content, "utf8");
}

export async function generateAiAssets() {
  const scaffold = `npm create spacepress@${await releaseVersion()}`;
  const starterMutation = readFileSync(join(site, "../packages/create-spacepress/template/sp/server.ts"), "utf8").trim();
  const scaffoldCommand = `${scaffold} my-app`;
  const docsDir = join(site, "content", "docs");
  const postsDir = join(site, "content", "posts");

  const docEntries = [];
  const docSources = {};
  for (const file of walkMd(docsDir).sort()) {
    const rel = relative(docsDir, file).replace(/\\/g, "/");
    const raw = readFileSync(file, "utf8");
    const { meta, body } = parseFrontmatter(raw);
    if (meta.status !== "published") continue;
    const isIndex = rel.endsWith("/index.md") || rel === "index.md";
    const docPath = isIndex
      ? rel.replace(/(^|\/)index\.md$/, "")
      : rel.replace(/\.md$/, "");
    docSources[docPath] = rel;
    const section = docPath.split("/")[0];
    const title = meta.title || docPath.split("/").pop() || "Reference";
    const description = meta.description || "";
    const order = Number(meta.order ?? 999);
    const pageUrl = `${SITE_URL}/docs/${docPath}`;
    const mdRel = `md/docs/${docPath}.md`;
    const mdText = formatMarkdownDoc(title, description, body, pageUrl);

    writeOut(mdRel, mdText);
    if (isIndex && docPath) {
      writeOut(`md/docs/${docPath}/index.md`, mdText);
    }

    docEntries.push({
      title,
      description,
      section,
      keywords: body.replace(/^```[^\n]*\n[\s\S]*?^```\s*$/gm, "")
        .split("\n").filter((line) => /^(?:#{2,3} |Diagnostic `F\d+)/.test(line)).join(" ").replace(/[#`*]/g, ""),
      order,
      docPath,
      href: `/docs/${docPath}`,
      mdHref: `/${mdRel}`,
      mdText,
    });
  }

  const sourceDir = join(site, "sp", "data");
  mkdirSync(sourceDir, { recursive: true });
  writeFileSync(join(sourceDir, "scaffold.ts"),
    `export const scaffoldCommand = ${JSON.stringify(scaffoldCommand)};\nexport const starterMutation = ${JSON.stringify(starterMutation)};\n`);
  writeFileSync(join(sourceDir, "doc-sources.ts"), `export const docSources: Record<string, string> = ${JSON.stringify(docSources, null, 2)};\n`);

  const sections = new Map(docEntries.filter((d) => d.docPath === d.section).map((d) => [d.section, d]));
  docEntries.sort((a, b) => sections.get(a.section).order - sections.get(b.section).order ||
    Number(b.docPath === b.section) - Number(a.docPath === a.section) || a.order - b.order || a.title.localeCompare(b.title));

  const postEntries = [];
  for (const file of walkMd(postsDir).sort()) {
    const raw = readFileSync(file, "utf8");
    const { meta, body } = parseFrontmatter(raw);
    if (meta.status !== "published") continue;
    const slug = meta.slug || relative(postsDir, file).replace(/\.md$/, "");
    const title = meta.title || slug;
    const description = meta.excerpt || "";
    const pageUrl = `${SITE_URL}/blog/${slug}`;
    const mdRel = `md/blog/${slug}.md`;
    const mdText = formatMarkdownDoc(title, description, body, pageUrl);
    writeOut(mdRel, mdText);
    postEntries.push({
      title,
      description,
      slug,
      href: `/blog/${slug}`,
      mdHref: `/${mdRel}`,
      mdText,
    });
  }

  const quickStartMd = [
    `# ${quickStart.mdTitle}`,
    "",
    `Source: ${SITE_URL}/quick-start/`,
    "",
    quickStart.requirements,
    "",
    "```sh",
    scaffoldCommand,
    ...quickStart.devCommands,
    "```",
    "",
    "Open the Website URL, enter your name and select **Say hello**. The form in `sp/app/page.tsx` calls this mutation in `sp/server.ts`.",
    "",
    "```ts",
    starterMutation,
    "```",
    "",
    "Replace `Hello` with `Welcome`, save and submit the form again after the rebuild.",
    `In another terminal, run \`${quickStart.checkCommand}\` from \`my-app\`. Run \`${quickStart.stopCommand}\` when you finish.`,
    "",
  ].join("\n");
  writeOut("md/quick-start.md", quickStartMd);

  const handbookMd = [
    "# The SpacePress Handbook",
    "",
    `[Open the interactive examples](${SITE_URL}/handbook/)`,
    "",
    ...handbookSections.map((s) => `- [${s.num}. ${s.title}](${SITE_URL}/handbook/#${s.id}) ${s.desc}`),
    "",
    `[Read the full reference](${SITE_URL}/llms-full.txt)`,
    "",
  ].join("\n");
  writeOut("md/handbook.md", handbookMd);

  const changelogMd = [
    "# SpacePress Changelog",
    "",
    ...releases.flatMap((release) => [
      `## ${release.title}`,
      "",
      release.dateLabel,
      "",
      ...release.changes.flatMap(({ topic, href, text }) => [
        `### [${topic}](${new URL(href, SITE_URL).href})`,
        "",
        text,
        "",
      ]),
      `[Compare changes on GitHub](https://github.com/spacefast/spacepress/compare/${release.compare})`,
      "",
    ]),
    "[All releases on GitHub](https://github.com/spacefast/spacepress/releases)",
    "",
  ].join("\n");
  writeOut("md/changelog.md", changelogMd);

  // Publish skills under /.well-known/agent-skills/ and catalog at /.well-known/ai-catalog.json
  const repoRoot = join(site, "..");
  const skillsDir = join(repoRoot, "skills");
  const skillEntries = [];
  if (existsSync(skillsDir)) {
    for (const name of readdirSync(skillsDir).sort()) {
      const skillFile = join(skillsDir, name, "SKILL.md");
      if (!existsSync(skillFile)) continue;
      const raw = readFileSync(skillFile, "utf8");
      const { meta } = parseFrontmatter(raw);
      const digest = createHash("sha256").update(raw, "utf8").digest("hex");
      const relOut = `.well-known/agent-skills/${name}/SKILL.md`;
      writeOut(relOut, raw);
      skillEntries.push({
        name: meta.name || name,
        type: "skill-md",
        description: meta.description || "",
        url: `/${relOut}`,
        digest: `sha256:${digest}`,
      });
    }
  }

  const startMd = [
    "# Build a SpacePress app",
    "",
    "Inspect the workspace. In an existing project, follow AGENTS.md and use the installed compiler's MCP tools (`schema`, `docs_search`, `docs_read` and `check`). Preserve the user's files.",
    "",
    "For a new project, use Node.js 22 or later and npm. Choose an unused directory.",
    "",
    "```sh",
    scaffoldCommand,
    "cd my-app",
    "```",
    "",
    `Read the [compiler rules](${SITE_URL}/rules.md). Decide what editors manage in WordPress and which operations require permission.`,
    "",
    "1. Define the data and access rules. Add a page under `sp/app/` and a mutation for each write.",
    "2. Run `npx spacepress check` and address the diagnostics. Refresh project instructions with `npx spacepress init` after config changes.",
    "3. Run `npm run dev` in the starter. The first run downloads WordPress Studio and sets up WordPress and PHP.",
    "4. Open the Website URL. Test the requested behavior as a visitor and as an authorized user. Report the local URL and any unverified behavior.",
    "",
    "Ask before publishing or changing a live site.",
    "",
    `[Documentation](${SITE_URL}/docs-index.txt) | [Agent skills](${SITE_URL}/.well-known/agent-skills/index.json)`,
    "",
  ].join("\n");
  writeOut("start.md", startMd);

  const rulesMd = [
    "# SpacePress compiler rules",
    "",
    "Use the project's generated AGENTS.md and local MCP documentation for version-specific APIs.",
    "",
    "## Server code",
    "",
    "- Server TypeScript compiles to PHP. Check [language support](" + SITE_URL + "/md/docs/reference/language-support.md) before relying on Node APIs.",
    "- Import `defineConfig`, `collection`, `table`, `f`, `query`, `mutation` and `job` from `spacepress`. Export definitions from the config or app directory.",
    "- Store editorial content in a collection. Use `extend(\"posts\", {})` for native posts and `table()` for relational rows.",
    "- Use queries for reads, mutations for writes and `myJob.enqueue(input)` for background work. Query and mutation handlers take context first and input second.",
    "- Infer stored rows with `KindRow<\"tasks\">` or `InferSelectModel<typeof tasks>`. Use `InferInsertModel<typeof tasks>` for creates.",
    "- Choose the fields a caller may set with `input: { title: tasks.title }`. Share plain objects of fields. Use `f.input<typeof shape>` for caller input and `f.infer<typeof shape>` for validated values. Set action access separately.",
    "",
    "## Permissions",
    "",
    "- Set explicit access rules. Read the user from context. Filter owned records by that user's ID and restrict private fields with `.access()`.",
    "- Use the visitor-scoped `db` from the handler context or page props. Check authorization before using `db.system`, which bypasses those rules.",
    "- Set public site identity in `defineConfig({ meta })`. Keep private information out of `meta` even on a private Space.",
    "- Export `access` or `signature` from HTTP route handlers. Mark destructive operations with `destructive: true` and use `agents: false` to limit agent discovery.",
    "",
    "## Pages and components",
    "",
    "- Put server pages and layouts in `sp/app/` by default. Import `Link`, `Content` and `useFormState` from `spacepress/app`. Bind a form to a mutation with `<form action={save}>`.",
    "- Put interactive components in separate TSX files starting with `\"use client\"`. Import React state from `react`, `useMutation` from `spacepress/react` and `api` from `#sp/api`. Keep server imports out of the client.",
    "",
    "## Schema changes",
    "",
    "- Run `npx spacepress check` and `npx spacepress build`. Review the SQL before applying it. Under `sp/_generated/`, commit only migrations, plugin locks and pulled schema or ability files. Use `npx spacepress generate` after cloning. Keep `sp/dist/` and `.sp/` local.",
    "- Preserve existing migrations. To rename a field, keep the old SQL name with `.column()` and accept the old API name with `.alias()`.",
    "",
    `[Migration examples](${SITE_URL}/md/docs/reference/storage-migrations-revisions.md) | [Access rules](${SITE_URL}/md/docs/core/queries-and-access.md)`,
    "",
  ].join("\n");
  writeOut("rules.md", rulesMd);

  writeOut(
    ".well-known/agent-skills/index.json",
    JSON.stringify(
      {
        $schema: "https://schemas.agentskills.io/discovery/0.2.0/schema.json",
        skills: skillEntries,
      },
      null,
      2
    ) + "\n"
  );

  writeOut(
    ".well-known/ai-catalog.json",
    JSON.stringify(
      {
        specVersion: "0.9",
        host: {
          displayName: "SpacePress",
          identifier: "spacepress.dev",
          documentationUrl: `${SITE_URL}/docs/`,
        },
        entries: [
          {
            identifier: "urn:air:spacepress.dev:start:guide",
            displayName: "Build a SpacePress app",
            type: "text/markdown",
            url: `${SITE_URL}/start.md`,
            description: "Create and verify a local SpacePress app with a coding agent.",
            tags: ["spacepress", "wordpress", "typescript", "getting-started"],
          },
          {
            identifier: "urn:air:spacepress.dev:rules:guidelines",
            displayName: "SpacePress Coding Agent Rules",
            type: "text/markdown",
            url: `${SITE_URL}/rules.md`,
            description: "Concise TS-to-PHP compiler rules, import boundaries, access patterns, and migration conventions.",
            tags: ["spacepress", "rules", "compiler", "typescript", "php"],
          },
          {
            identifier: "urn:air:spacepress.dev:agent-skills:index",
            displayName: "SpacePress Agent Skills",
            type: "application/agent-skills+json",
            url: `${SITE_URL}/.well-known/agent-skills/index.json`,
            description: "Skills bundled with the SpacePress CLI.",
            tags: ["spacepress", "agent-skills", "wordpress", "mcp"],
          },
          {
            identifier: "urn:air:spacepress.dev:docs:llms-txt",
            displayName: "SpacePress documentation index",
            type: "text/plain",
            url: `${SITE_URL}/docs-index.txt`,
            description: "Links to the published SpacePress documentation.",
            tags: ["spacepress", "documentation", "llms.txt"],
          },
        ],
      },
      null,
      2
    ) + "\n"
  );

  // Build /llms.txt (grouped cleanly per llms.txt convention)
  const grouped = new Map();
  for (const d of docEntries) {
    if (!grouped.has(d.section)) grouped.set(d.section, []);
    grouped.get(d.section).push(d);
  }

  const llmsLines = [
    "# SpacePress",
    "",
    "> SpacePress compiles TypeScript and React components into WordPress plugins for full-stack apps, content sites and online stores.",
    "",
    `- [Agent setup](${SITE_URL}/start.md)`,
    `- [Compiler rules](${SITE_URL}/rules.md)`,
    `- [Agent skills](${SITE_URL}/.well-known/agent-skills/index.json)`,
    `- [Full reference](${SITE_URL}/llms-full.txt)`,
    "",
    "## Guides and tools",
    "",
    `- [Quick Start](${SITE_URL}/md/quick-start.md)`,
    `- [Handbook chapters](${SITE_URL}/md/handbook.md)`,
    `- [Changelog](${SITE_URL}/md/changelog.md)`,
    `- [Browser Playground](${SITE_URL}/play/)`,
    `- [Examples](${SITE_URL}/examples/)`,
    "",
  ];

  for (const [section, items] of grouped.entries()) {
    const label = sections.get(section).title;
    llmsLines.push(`## ${label}`, "");
    for (const d of items) {
      llmsLines.push(`- [${d.title}](${SITE_URL}${d.mdHref})${d.description ? `: ${d.description}` : ""}`);
    }
    llmsLines.push("");
  }

  if (postEntries.length > 0) {
    llmsLines.push("## Blog", "");
    for (const p of postEntries) {
      llmsLines.push(`- [${p.title}](${SITE_URL}${p.mdHref})${p.description ? `: ${p.description}` : ""}`);
    }
    llmsLines.push("");
  }

  const docsIndex = llmsLines.join("\n");
  writeOut("llms.txt", docsIndex);
  // WordPress reserves /llms.txt when PHP handles the request. This alias also works in Studio.
  writeOut("docs-index.txt", docsIndex);

  // Build /llms-full.txt
  const fullParts = [
    "# SpacePress documentation",
    "",
    `Index: ${SITE_URL}/docs-index.txt`,
    "",
    "---",
    "",
    startMd,
    "---",
    "",
    rulesMd,
    "---",
    "",
    quickStartMd,
    "---",
    "",
    handbookMd,
    "---", "", changelogMd,
    ...docEntries.flatMap((d) => ["---", "", d.mdText]),
    ...postEntries.flatMap((p) => ["---", "", p.mdText]),
  ];
  writeOut("llms-full.txt", fullParts.join("\n"));

  // Build /search-index.json
  const searchIndex = [
    { title: quickStart.title, description: "Start local WordPress and change a form handler.", href: "/quick-start/", group: "Start" },
    { title: "The SpacePress Handbook", description: "Follow a magazine app from schema to deployment.", href: "/handbook/", group: "Handbook" },
    { title: "Browser Playground", description: "Edit TypeScript apps, compile in WASM, and run in WordPress Playground.", href: "/play/", group: "Tools" },
    { title: "SpacePress Examples", description: "Explore a task board, store, docs site and blog.", href: "/examples/", group: "Examples" },
    { title: "SpacePress Reference", description: "Find guides, APIs and deployment instructions.", href: "/docs/", group: "Reference" },
    { title: "SpacePress Blog", description: "Engineering notes and announcements.", href: "/blog/", group: "Blog" },
    { title: "Changelog", description: "Release notes for SpacePress.", href: "/changelog/", group: "Project" },
    { title: "Agent Start Playbook (start.md)", description: "Set up and verify a local app.", href: "/start.md", group: "AI Agents" },
    { title: "Coding Agent Rules (rules.md)", description: "TS-to-PHP compiler rules, import boundaries, access control, and safe migrations.", href: "/rules.md", group: "AI Agents" },
    ...handbookSections.map((s) => ({
      title: `${s.num}. ${s.title}`,
      description: s.desc,
      href: `/handbook/#${s.id}`,
      group: "Handbook",
    })),
    ...docEntries.map((d) => ({
      title: d.title,
      description: d.description,
      href: `${d.href}/`,
      group: sections.get(d.section).title,
      keywords: d.keywords,
    })),
    ...postEntries.map((p) => ({
      title: p.title,
      description: p.description,
      href: `${p.href}/`,
      group: "Blog",
    })),
  ];
  writeOut("search-index.json", JSON.stringify(searchIndex));

  return { docs: docEntries.length, posts: postEntries.length, searchItems: searchIndex.length };
}
