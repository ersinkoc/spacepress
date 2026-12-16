// Visitor journeys against the freshly installed site created by scripts/test-fresh.mjs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";
import { releaseVersion } from "../../scripts/release/version.mjs";

const base = new URL(process.env.SITE_URL).origin;
let browser;
before(async () => { browser = await chromium.launch({ executablePath: process.env.SP_CHROMIUM }); });
after(() => browser?.close());

async function open(t, path, options = {}) {
  const context = await browser.newContext(options);
  t.after(() => context.close());
  // The layout's optional fonts should not make this suite depend on an external service.
  await context.route("https://fonts-api.wp.com/**", (route) => route.fulfill({ contentType: "text/css", body: "" }));
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  const response = await page.goto(base + path);
  assert.equal(response.status(), 200, path);
  return page;
}

async function widgetRequests(page) {
  return (await page.requests()).map((request) => new URL(request.url()).pathname.split("/").pop())
    .filter((name) => /^(?:(?:interactive|trees|compiler-worker|highlight-worker).*\.js|compiler\.wasm|play-data.*\.(?:js|json))$/.test(name));
}

const sandbox = "sp-sandbox[default-tab='migration.sql']";

test("handbook shows its contents and highlights the inline examples", async (t) => {
  const page = await open(t, "/handbook/");
  const toc = page.getByRole("complementary", { name: "Handbook contents" });
  const chapters = await toc.locator("a").evaluateAll((links) => links.map((link) => link.hash.slice(1)));
  assert.ok(chapters.includes("data-modeling") && chapters.includes("deploy-cli"));
  for (const chapter of chapters) assert.equal(await page.locator(`[id="${chapter}"]`).count(), 1, chapter);
  await page.locator("#compiler").scrollIntoViewIfNeeded();
  await toc.locator('a[href="#compiler"][aria-current="location"]').waitFor();
  await page.locator("#mental-model").scrollIntoViewIfNeeded();
  await toc.locator('a[href="#mental-model"][aria-current="location"]').waitFor();
  const explorer = page.locator("sp-example").first();
  await explorer.getByRole("button", { name: "Browse files" }).click();
  await explorer.locator("sp-code.sp-drawn").first().waitFor();
  assert.equal(await page.locator("sp-example.sp-drawn").count(), 1);
  await explorer.locator("[data-line] [data-char]").first().waitFor();
  assert.equal(page.workers().length, 1);
  assert.match(page.workers()[0].url(), /\/highlight-worker-[a-f0-9]{16}\.js$/);
  await page.locator(sandbox).scrollIntoViewIfNeeded();
  await page.locator(sandbox).getByRole("button", { name: "Edit & run" }).click();
  await page.locator(`${sandbox}[data-ready]`).waitFor();
  const sql = await page.locator(sandbox).evaluate((element) => element.outputs[element.selectedOutput]);
  assert.match(sql, /ALTER TABLE/);
  assert.doesNotMatch(sql, /CREATE TABLE/);
});

test("desktop Quick Start stays readable until keyboard activation starts the compiler worker", async (t) => {
  const page = await open(t, "/quick-start/", { viewport: { width: 1350, height: 940 } });
  const widget = page.locator("sp-sandbox");
  await widget.scrollIntoViewIfNeeded();
  await page.waitForLoadState("networkidle");
  assert.match(await widget.locator("sp-preset:visible").innerText(), /Hello/);
  assert.deepEqual(await widgetRequests(page), []);
  const started = page.waitForEvent("worker", worker => /compiler-worker-[a-f0-9]{16}\.js$/.test(worker.url()));
  await widget.getByRole("button", { name: "Edit & run" }).press("Enter");
  const worker = await started;
  await page.locator("sp-sandbox[data-ready]").waitFor();
  assert.ok(await worker.evaluate(() => performance.getEntriesByType("resource")
    .some(entry => new URL(entry.name).pathname.endsWith("/compiler.wasm"))));
  assert.match(await widget.evaluate(el => el.outputs[el.selectedOutput]), /Hello,/);
});

test("the quick start and handbook examples compile as displayed", async (t) => {
  for (const path of ["/quick-start/", "/handbook/"]) {
    const page = await open(t, path, { viewport: { width: 390, height: 844 } });
    await page.waitForLoadState("networkidle");
    const sandboxes = page.locator("sp-sandbox");
    assert.deepEqual(await widgetRequests(page), [], path);
    assert.ok(await sandboxes.count() > 0, path);
    for (const widget of await sandboxes.all()) {
      await widget.scrollIntoViewIfNeeded();
      await widget.getByRole("button", { name: "Edit & run" }).click();
      await page.waitForFunction((node) => node.hasAttribute("data-ready"), await widget.elementHandle(), { timeout: 10000 });
      const { title, failures, selected } = await widget.evaluate(async (el) => {
        const failures = [];
        for (const { file, code, label } of el.presets) {
          const files = { ...el.buildFileMap(file, code), ...el.baseMigrations };
          const { check, output } = await el.compiler.compile({ name: "sandbox", files });
          if (!check.ok || !output) failures.push({ label, diagnostics: check.diagnostics });
        }
        return { title: el.title, failures, selected: el.outputs[el.selectedOutput] };
      });
      assert.deepEqual(failures, [], title);
      assert.ok(selected, title);
      if (path === "/quick-start/") assert.match(selected, /Hello,/);
    }
  }
});

test("search, navigation and Markdown cover the same published reference pages", async (t) => {
  const page = await open(t, "/docs/", { viewport: { width: 390, height: 800 } });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const links = await page.locator(".sp-doc-directory a").evaluateAll((nodes) =>
    nodes.map((node) => node.pathname.replace(/\/$/, "")).sort());
  const index = await (await fetch(base + "/search-index.json")).json();
  const docs = index.filter(({ href }) => href.startsWith("/docs/") && href !== "/docs/");
  assert.deepEqual(links, docs.map(({ href }) => href.slice(0, -1)).sort());
  const llms = await (await fetch(base + "/docs-index.txt")).text();
  assert.equal(llms, readFileSync(new URL("../public/llms.txt", import.meta.url), "utf8"));
  const full = await (await fetch(base + "/llms-full.txt")).text();
  const anchors = new Map();
  const references = [];
  for (const { href, title } of docs) {
    const md = "/md" + href.slice(0, -1) + ".md";
    assert.ok(llms.includes(md), md);
    const markdown = await fetch(base + md);
    assert.equal(markdown.status, 200, md);
    assert.ok(full.includes((await markdown.text()).trim()), md);
    const response = await fetch(base + href);
    assert.equal(response.status, 200, href);
    const result = await page.evaluate((html) => {
      const doc = new DOMParser().parseFromString(html, "text/html");
      return {
        titles: [...doc.querySelectorAll("h1")].map((node) => node.textContent),
        ids: [...doc.querySelectorAll("[id]")].map((node) => node.id),
        targets: [...doc.querySelectorAll(".sd-prose a[href]")].map((link) => link.getAttribute("href")),
      };
    }, await response.text());
    assert.deepEqual(result.titles, [title], href);
    anchors.set(href, new Set(result.ids));
    for (const target of result.targets) {
      const url = new URL(target, base + href);
      if (url.origin === base && url.pathname.startsWith("/docs/") && url.pathname !== "/docs/") {
        references.push({ href, target, path: url.pathname.replace(/\/?$/, "/"), id: decodeURIComponent(url.hash.slice(1)) });
      }
    }
  }
  assert.ok(references.length > 0);
  assert.deepEqual(references.filter(({ path, id }) => !anchors.has(path) || (id && !anchors.get(path).has(id))), []);
  await page.getByRole("button", { name: "Search documentation" }).click();
  await page.getByRole("searchbox").fill("Retry a mutation");
  await page.locator('.sp-search-results a[href="/docs/core/actions-jobs-routes/"]').waitFor();
});

test("Quick Start shows the matching starter command and form handler", async () => {
  const response = await fetch(base + "/md/quick-start.md");
  assert.equal(response.status, 200);
  const quickStart = await response.text();
  const starter = new URL("../../packages/create-spacepress/template/sp/server.ts", import.meta.url);
  assert.ok(quickStart.includes(`npm create spacepress@${await releaseVersion()} my-app`));
  assert.ok(quickStart.includes(readFileSync(starter, "utf8").trim()));
});

test("the changelog matches its Markdown export and links to published documentation", async (t) => {
  const page = await open(t, "/changelog/", { javaScriptEnabled: false, viewport: { width: 360, height: 800 } });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const markdown = await (await fetch(base + "/md/changelog.md")).text();
  const full = await (await fetch(base + "/llms-full.txt")).text();
  assert.ok(full.includes(markdown.trim()));
  const releases = page.locator(".sp-release-entry");
  const headings = await releases.locator("h2").allTextContents();
  assert.deepEqual(headings, [...markdown.matchAll(/^## (.+)$/gm)].map((match) => match[1]));
  assert.ok(headings.includes("1.0.1"));
  const changes = await releases.locator("dd").allTextContents();
  assert.deepEqual(changes, [...markdown.matchAll(/^### .+\n\n(.+)$/gm)].map((match) => match[1].replaceAll("`", "")));
  const docs = await releases.locator("dt a").evaluateAll((links) =>
    links.filter((link) => link.pathname.startsWith("/docs/")).map((link) => link.href));
  assert.ok(docs.length > 0);
  const pages = new Map();
  for (const href of new Set(docs)) {
    const { pathname, hash } = new URL(href);
    if (!pages.has(pathname)) {
      const response = await fetch(base + pathname);
      assert.equal(response.status, 200, href);
      pages.set(pathname, await response.text());
    }
    if (hash) assert.ok(pages.get(pathname).includes(`id="${hash.slice(1)}"`), href);
  }
});

test("handbook renders readable source without JavaScript", async (t) => {
  const page = await open(t, "/handbook/", { javaScriptEnabled: false });
  assert.match(await page.locator("h1").textContent(), /SpacePress Handbook/);
  assert.match(await page.locator("sp-code").first().textContent(), /spacepress/);
});

test("home and synced reference fit a narrow viewport", async (t) => {
  for (const path of ["/", "/docs/core/pages-and-islands/"]) {
    const page = await open(t, path, { viewport: { width: 390, height: 800 } });
    assert.ok(await page.locator("h1").isVisible());
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), path);
    if (path.startsWith("/docs/")) {
      const themeToggle = page.getByRole("button", { name: "Switch between light and dark" });
      assert.ok(await themeToggle.isVisible());
      await page.getByRole("navigation", { name: "Breadcrumbs" }).getByRole("link").last().evaluate((link) => {
        link.textContent = "WordPressPluginConfiguration".repeat(4);
      });
      assert.ok(await themeToggle.evaluate((toggle) => toggle.getBoundingClientRect().right <= innerWidth));
    }
  }
});

test("the homepage shows the hero highlights and copies an agent prompt", async (t) => {
  const page = await open(t, "/", {
    viewport: { width: 390, height: 800 },
    permissions: ["clipboard-read", "clipboard-write"],
  });
  assert.equal(await page.locator("h1").innerText(), "Full-stack TypeScript & React toolkit that compiles to WordPress.");
  assert.equal(await page.locator(".launch-intro").innerText(), "Runs everywhere PHP runs with no server-side JavaScript.");
  const hero = page.locator(".launchpad");
  const links = hero.getByRole("navigation", { name: "Feature highlights" }).getByRole("link");
  assert.deepEqual(await links.evaluateAll((items) => items.map((a) => [a.textContent, a.hash])), [
    ["Pages without JavaScript", "#server-form"],
    ["Typed SQL & jobs", "#tables-jobs"],
    ["Collections & Git sync", "#collections"],
    ["Auth, passkeys & access", "#auth"],
    ["In-site visual editing", "#blocks"],
    ["Native WooCommerce", "#store"],
    ["Typed APIs & live queries", "#rest-mcp"],
    ["Runs wherever PHP runs", "#wordpress"],
  ]);

  const prompt = "Check out https://spacepress.dev/llms.txt and tell me what I can build with SpacePress and how it is different from my current workflows.";
  const encoded = encodeURIComponent(prompt);
  const chatGPT = "https://chatgpt.com/?hints=search&prompt=" + encoded;
  assert.equal(await hero.getByRole("textbox").count(), 0);
  assert.ok(!(await hero.innerText()).includes(prompt));
  assert.equal(await hero.getByRole("button").count(), 1);
  assert.equal(await hero.getByRole("link", { name: /WordPress Studio/ }).getAttribute("href"), "https://wordpress.studio/");

  const picker = hero.getByRole("combobox", { name: "Choose AI agent" });
  const otherAgents = ["Claude Code", "Codex", "Cursor", "OpenCode", "Any agent"];
  assert.deepEqual(await picker.locator("option").allTextContents(), ["ChatGPT", "Claude", ...otherAgents]);
  assert.equal(await picker.inputValue(), "ChatGPT");

  async function checkLaunch(agent, href) {
    const link = hero.getByRole("link", { name: "Open in " + agent });
    await link.waitFor();
    assert.equal(await link.getAttribute("href"), href);
    assert.equal(await link.getAttribute("target"), "_blank");
    assert.equal(await link.getAttribute("rel"), "noopener noreferrer");
  }
  await checkLaunch("ChatGPT", chatGPT);
  await picker.selectOption({ label: "Claude" });
  await checkLaunch("Claude", "https://claude.ai/new?q=" + encoded);
  for (const agent of otherAgents) {
    await picker.selectOption({ label: agent });
    const destination = agent === "Any agent" ? "your agent" : agent;
    await hero.getByText("Copy prompt, then paste into " + destination + ".").waitFor();
    await checkLaunch("ChatGPT", chatGPT);
  }
  await picker.selectOption({ label: "ChatGPT" });
  await hero.getByText(/then paste into/).waitFor({ state: "hidden" });
  await checkLaunch("ChatGPT", chatGPT);

  const copy = hero.getByRole("button", { name: "Copy prompt" });
  assert.equal(await copy.getAttribute("aria-live"), "polite");
  await copy.click();
  await hero.getByRole("button", { name: "Copied" }).waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), prompt);

  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { value: undefined }));
  await copy.click();
  const dialog = hero.getByRole("dialog", { name: "Copy prompt manually" });
  const manual = dialog.getByRole("textbox", { name: /Clipboard unavailable/ });
  await manual.waitFor();
  assert.equal(await manual.inputValue(), prompt);
  assert.ok(await manual.evaluate((input) => input.readOnly && input.selectionStart === 0 && input.selectionEnd === input.value.length));
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
});

test("the CLI section copies a complete local setup", async (t) => {
  const page = await open(t, "/", { permissions: ["clipboard-read", "clipboard-write"] });
  const output = await page.locator(".cli-output").textContent();
  assert.ok(output.includes("http://localhost:8787/wp-admin/"));
  assert.ok(output.includes("Sources changed; rebuilding…"));
  await page.getByRole("button", { name: "Copy Terminal" }).click();
  const commands = await page.evaluate(() => navigator.clipboard.readText());
  assert.match(commands, /^npm create spacepress@\S+ my-app\ncd my-app\nnpx spacepress check\nnpm run dev$/);
});

test("Wapuu identifies the site in the header, footer and browser tab", async (t) => {
  const logo = readFileSync(new URL("../sp/art/wapuu-logo.webp", import.meta.url));
  for (const path of ["/", "/handbook/"]) {
    const page = await open(t, path);
    const header = page.getByRole("banner").getByRole("link", { name: "SpacePress", exact: true });
    const footer = page.getByRole("contentinfo").getByRole("link", { name: "SpacePress", exact: true });
    const src = await header.locator("img").getAttribute("src");
    const selected = await header.locator("img").evaluate(async (img) => {
      await img.decode();
      return img.currentSrc;
    });
    assert.match(selected, /-48-[a-f0-9]+\.webp$/);
    const small = await page.request.get(selected);
    assert.equal(small.status(), 200);
    assert.ok((await small.body()).length < logo.length);
    assert.equal(await footer.locator("img").getAttribute("src"), src);
    const icons = await page.locator('link[rel="icon"]').evaluateAll((links) => links.map((link) => link.href));
    assert.ok(icons.length > 0, "WordPress advertises the configured site icon");
    for (const url of new Set([src, ...icons])) {
      const response = await page.request.get(url);
      assert.deepEqual(await response.body(), logo);
    }
    const github = page.getByRole("banner").getByRole("link", { name: "GitHub", exact: true });
    assert.equal(await github.getAttribute("href"), "https://github.com/spacefast/spacepress");
    assert.deepEqual((await page.requests()).map(r => new URL(r.url()))
      .filter(u => u.hostname === "api.github.com" || u.pathname.endsWith("/gh-stars.json")), []);
    for (const width of [320, 961, 1151, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      assert.ok(await header.locator("img").isVisible());
      assert.ok(await page.locator(".sp-header").evaluate((el) =>
        el.querySelector(".sp-nav-actions").getBoundingClientRect().right <= el.getBoundingClientRect().right
      ), path + " at " + width);
    }
  }
});

test("Wapuu moves independently of the brand link and respects reduced motion", async (t) => {
  const page = await open(t, "/", { reducedMotion: "no-preference" });
  // Freeze the hop at 40% in CSS so reduced motion can still cancel it.
  await page.addStyleTag({ content: `
    .sp-brand img { animation-play-state: paused !important; animation-delay: -256ms !important; }
  ` });
  for (const brand of await page.locator(".sp-brand").all()) {
    await brand.evaluate((link) => link.scrollIntoView({ block: "center", behavior: "instant" }));
    const before = await brand.boundingBox();
    await brand.hover();
    const logo = brand.locator("img");
    assert.notEqual(await logo.evaluate((img) => getComputedStyle(img).transform), "none");
    assert.deepEqual(await brand.boundingBox(), before);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.waitForFunction((img) => img.getAnimations().length === 0, await logo.elementHandle());
    assert.equal(await logo.evaluate((img) => getComputedStyle(img).transform), "none");
    await page.mouse.move(0, 0);
    await page.emulateMedia({ reducedMotion: "no-preference" });
  }
});

test("the homepage reserves the mobile landscape before the images arrive", async (t) => {
  const page = await open(t, "/", { viewport: { width: 390, height: 844 } });
  let release;
  const images = new Promise((resolve) => { release = resolve; });
  await page.route("**/*-small-*.png", async (route) => {
    await images;
    await route.continue();
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  const scene = page.locator(".sky-peaks, .sky-valley");
  const bounds = () => scene.evaluateAll((layers) => layers.map((img) => [img.offsetTop, img.offsetHeight]));
  const before = await bounds();
  const waiting = await scene.evaluateAll((layers) => layers.every((img) => !img.complete));
  release();
  assert.ok(waiting && before.length === 2);
  await scene.evaluateAll((layers) => Promise.all(layers.map((img) => img.decode())));
  assert.deepEqual(await bounds(), before);
});

test("the homepage keeps each early reaction with its author on wide and narrow screens", async (t) => {
  const page = await open(t, "/", { reducedMotion: "reduce" });
  const reactions = page.getByRole("region", { name: "Early reactions" });
  const quotes = reactions.locator("figure");
  assert.equal(await quotes.count(), 2);
  const authors = [
    {
      name: "Seth Rubenstein", handle: "SethRubenstein", profile: "srubenstein",
      role: "Head of Engineering, Pew Research Center",
      quote: "“This is wildddddd”",
    },
    {
      name: "James LePage", handle: "jameswlepage", profile: "jameswlepage576d19b1f7",
      role: "Co-founder, Parisi Labs · ex-Head of AI, Automattic",
      quote: "“duuuude no fucking way [..] This is so exciting. [..] it's going to be a literally absurd”",
    },
  ];
  for (const [index, { name, handle, profile, role, quote }] of authors.entries()) {
    const figure = quotes.nth(index);
    assert.equal(await figure.locator("blockquote").innerText(), quote);
    assert.ok(await figure.getByText(role, { exact: true }).isVisible());
    assert.equal(await figure.getByRole("link", { name, exact: true }).getAttribute("href"), "https://gravatar.com/" + profile);
    assert.equal(await figure.getByRole("link", { name: "@" + handle }).getAttribute("href"), "https://x.com/" + handle);
  }
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 800 });
    const [first, second] = await quotes.evaluateAll((items) => items.map((item) => item.getBoundingClientRect().toJSON()));
    assert.ok(width === 1280 ? second.left >= first.right : second.top >= first.bottom);
    assert.ok(await reactions.evaluate((el) => el.scrollWidth <= el.clientWidth));
  }
});

test("the homepage fits across navigation breakpoints and respects reduced motion", async (t) => {
  const page = await open(t, "/", { reducedMotion: "no-preference" });
  for (const width of [961, 1151, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), String(width));
  }

  const sky = page.locator(".sky-saturn");
  const start = await sky.boundingBox();
  await page.evaluate(() => window.scrollTo({ top: 300, behavior: "instant" }));
  await page.waitForFunction((y) => document.querySelector(".sky-saturn").getBoundingClientRect().y + scrollY > y + 1, start.y);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForFunction((y) => Math.abs(document.querySelector(".sky-saturn").getBoundingClientRect().y + scrollY - y) < 1, start.y);
});

test("the homepage shows highlights, all six code examples, interactive demos and open feature sections", async (t) => {
  const page = await open(t, "/", {
    viewport: { width: 1280, height: 900 },
    permissions: ["clipboard-read", "clipboard-write"],
  });
  assert.deepEqual(await widgetRequests(page), []);

  const highlights = page.getByRole("navigation", { name: "Feature highlights" }).locator("a");
  assert.equal(await highlights.count(), 8);
  for (const hash of await highlights.evaluateAll((links) => links.map((link) => link.hash.slice(1)))) {
    assert.equal(await page.locator(`[id="${hash}"]`).count(), 1, hash);
  }

  assert.equal(await page.locator(".home-chapter").count(), 6);
  for (const id of ["server-form", "tables-jobs", "collections", "blocks", "store", "rest-mcp"]) {
    assert.ok(await page.locator(`#${id} .home-source pre`).isVisible(), id);
  }

  // Interactive local demos across chapters
  const stock = page.locator("#tables-jobs");
  await stock.locator("#demo-stock").fill("1");
  await stock.locator("#demo-stock").dispatchEvent("input");
  await stock.getByText("Low-stock alert queued.").waitFor();
  await stock.getByLabel("Throw in hook").check();
  await stock.getByText("Write rolled back. No job queued.").waitFor();

  const collections = page.locator("#collections");
  await collections.locator("#demo-role").selectOption("Editor");
  await collections.getByText("Check image credit").waitFor();
  await collections.getByText("Signed PDF link").waitFor();

  const blocks = page.locator("#blocks");
  await blocks.locator("#demo-kind").selectOption("warning");
  assert.equal(await blocks.locator(".home-demo-callout").getAttribute("data-kind"), "warning");

  const store = page.locator("#store");
  await store.locator("#demo-access").selectOption("Admin");
  await store.getByText("SSD-042").waitFor();

  const rest = page.locator("#rest-mcp");
  await rest.getByRole("button", { name: "Complete", exact: true }).click();
  await rest.getByText("done = true").waitFor();
  await rest.getByRole("button", { name: "Reset", exact: true }).click();
  await rest.getByText("done = false").waitFor();

  // Open feature sections (no accordions) + Copy as text
  const features = page.locator("#features");
  assert.equal(await features.locator("details").count(), 0);
  assert.equal(await features.locator(".home-index > section").count(), 8);
  await features.getByRole("button", { name: "Copy feature list as text" }).click();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  assert.ok(copied.includes("Database & Storage") && copied.includes("WordPress-compatible"));

  // Every feature doc/example link resolves cleanly
  const hrefs = await features.locator(".home-docs a").evaluateAll((links) => links.map((l) => l.getAttribute("href")));
  assert.ok(hrefs.length >= 16);
  for (const href of new Set(hrefs)) {
    const response = await fetch(new URL(href, base));
    assert.equal(response.status, 200, href);
  }

  // Homepage stays free of editor/compiler downloads until navigating to Playground
  assert.deepEqual(await widgetRequests(page), []);
  await page.locator("#store .home-exlink").click();
  const play = page.locator("sp-play[data-ready]");
  await play.waitFor();
  assert.equal(await play.evaluate((element) => element.name), "drive-store");
});

test("the server form posts the RSVP mutation without JavaScript and upgrades with JS", async (t) => {
  const plain = await open(t, "/#server-form", { javaScriptEnabled: false, reducedMotion: "reduce" });
  const card = plain.locator("#server-form .home-demo-rsvp");
  const seats = card.getByRole("spinbutton", { name: "Seats" });
  await seats.fill("3");
  const post = plain.waitForResponse("**/wp-json/spacepress/v1/actions/previewRsvp");
  await card.getByRole("button", { name: "Reserve seats" }).press("Enter");
  assert.equal((await post).status(), 303);
  await card.getByText(/Reserved 3 seats\. 2 of 5 left\./).waitFor();
  assert.equal(await seats.inputValue(), "3");

  const page = await open(t, "/#server-form", { viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
  const liveCard = page.locator("#server-form .home-demo-rsvp");
  const liveSeats = liveCard.getByRole("spinbutton", { name: "Seats" });
  await liveSeats.fill("4");
  const endpoint = "**/wp-json/wp-abilities/v1/abilities/spacepress-site/preview-rsvp/run";
  const request = page.waitForResponse(endpoint);
  await liveCard.getByRole("button", { name: "Reserve seats" }).click();
  assert.deepEqual(await (await request).json(), { seats: 4, remaining: 1 });
  await liveCard.getByText("Reserved 4 seats. 1 of 5 left.").waitFor();
  const invalid = await page.request.post(base + "/wp-json/spacepress/v1/actions/previewRsvp", { data: { seats: 1.5 } });
  assert.equal(invalid.status(), 422);
});

test("site chrome responds through its interactive components", async (t) => {
  const page = await open(t, "/", {
    viewport: { width: 390, height: 800 },
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const menu = page.getByRole("button", { name: "Toggle navigation" });
  const drawer = page.getByRole("navigation", { name: "Mobile navigation" });
  const search = page.getByRole("dialog", { name: "Search SpacePress" });
  await menu.click();
  await drawer.waitFor();
  await page.keyboard.press("Control+k");
  await search.waitFor();
  await page.keyboard.press("Escape");
  await search.waitFor({ state: "hidden" });
  assert.ok(await drawer.isVisible());
  await page.keyboard.press("Escape");
  await drawer.waitFor({ state: "hidden" });
  assert.equal(await menu.getAttribute("aria-expanded"), "false");

  await page.getByRole("button", { name: "Search documentation" }).click();
  await search.getByRole("searchbox").fill("Playground");
  const result = search.getByRole("link", { name: /Browser Playground/ }).first();
  await result.waitFor();
  await page.keyboard.press("ArrowDown");
  assert.equal(await page.evaluate(() => document.activeElement?.tagName), "A");
  await page.keyboard.press("Escape");
  await search.waitFor({ state: "hidden" });

  const timeOrigin = await page.evaluate(() => performance.timeOrigin);
  await menu.click();
  await drawer.getByRole("link", { name: "Handbook" }).click();
  await page.waitForURL("**/handbook/");
  await drawer.waitFor({ state: "hidden" });
  assert.equal(await page.evaluate(() => performance.timeOrigin), timeOrigin);
  const snippet = page.locator(".sp-code-copy").first();
  await snippet.getByRole("button", { name: /^Copy/ }).click();
  await snippet.getByRole("button", { name: "Copied" }).waitFor();
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /db\.posts\.paginate/);

  const actions = page.getByRole("button", { name: "More page actions" });
  const actionsMenu = page.getByRole("menu");
  await actions.click();
  await actionsMenu.waitFor();
  await page.keyboard.press("Control+k");
  await search.waitFor();
  await page.keyboard.press("Escape");
  await search.waitFor({ state: "hidden" });
  assert.ok(await actionsMenu.isVisible());
  await page.getByRole("menuitem", { name: /Copy as Markdown/ }).click();
  await page.getByRole("button", { name: "Copied Markdown" }).waitFor();
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /SpacePress Handbook/);
});

test("reference navigation opens synced Markdown and its code examples", async (t) => {
  const page = await open(t, "/docs/", { permissions: ["clipboard-read", "clipboard-write"] });
  await page.getByRole("link", { name: /Pages, Layouts & Interactive Islands/ }).click();
  await page.waitForURL("**/docs/core/pages-and-islands/");
  assert.equal(await page.locator("h1").textContent(), "Pages, Layouts & Interactive Islands");
  const reference = await page.locator(".sd-docs").boundingBox();
  const header = await page.locator(".sp-header").boundingBox();
  assert.ok(reference && header && Math.abs(reference.y - (header.y + header.height)) <= 1);
  assert.ok(await page.getByRole("navigation", { name: "Reference", exact: true }).locator("a").count() > 1);
  assert.ok(await page.getByRole("navigation", { name: "On this page" }).locator("a").count() > 0);
  const snippet = page.locator(".sd-prose figure.wp-block-code").filter({ hasText: 'extend("posts"' }).first();
  await snippet.getByRole("button", { name: "Copy", exact: true }).click();
  await snippet.getByRole("button", { name: "Copied" }).waitFor();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  assert.match(copied, /import \{ extend \} from "spacepress"/);
  assert.equal(copied, (await snippet.locator("code").textContent()).trimEnd());
  assert.deepEqual(await widgetRequests(page), []);
  assert.ok(await page.getByRole("navigation", { name: "Breadcrumbs" }).getByRole("link", { name: "Core", exact: true }).count());
  assert.ok(await page.getByRole("navigation", { name: "Previous and next pages" }).locator("a").count());

  const plain = await open(t, "/docs/core/pages-and-islands/", { javaScriptEnabled: false, viewport: { width: 390, height: 800 } });
  const code = plain.locator(".sd-prose pre code").filter({ hasText: 'extend("posts"' }).first();
  assert.match(await code.textContent(), /import \{ extend \} from "spacepress"/);
  await plain.locator(".sd-mobile-nav > summary").click();
  assert.ok(await plain.getByRole("navigation", { name: "Reference", exact: true }).getByRole("link", { name: "Pages, Layouts & Interactive Islands" }).isVisible());

  await page.locator(".sd-article-top").getByRole("button", { name: "Switch between light and dark" }).click();
  const theme = await page.locator("html").getAttribute("data-theme");
  assert.ok(theme === "dark" || theme === "light");
  await page.reload();
  await page.waitForFunction((value) => document.documentElement.dataset.theme === value, theme);
  await page.getByLabel("More page actions").click();
  const markdown = page.getByRole("link", { name: /View as Markdown/ });
  assert.equal(await markdown.getAttribute("href"), "/md/docs/core/pages-and-islands.md");
  const source = page.getByRole("link", { name: /Edit on GitHub/ });
  assert.match(await source.getAttribute("href"), /www\/content\/docs\/core\/pages-and-islands\.md$/);
  await page.getByLabel("More page actions").click();
  const anchor = page.getByRole("link", { name: /Copy link to/ }).first();
  const anchorUrl = await anchor.evaluate((link) => link.href);
  await anchor.focus();
  await anchor.press("Enter");
  await page.waitForFunction(async (value) => await navigator.clipboard.readText() === value, anchorUrl);
});

test("reference navigation keeps server-rendered code and loads the editor only on entering Playground", async (t) => {
  const page = await open(t, "/docs/core/pages-and-islands/", { viewport: { width: 1400, height: 900 } });
  const shown = () => page.locator(".sd-prose pre code").allTextContents();
  const arrived = async (path) => {
    await page.waitForURL(`**${path}`);
    const html = await (await fetch(base + path)).text();
    const title = html.match(/<h1>([^<]*)<\/h1>/)[1].replace(/&amp;/g, "&");
    const count = [...html.matchAll(/<pre[^>]*>/g)].length;
    assert.ok(count > 0);
    await page.waitForFunction(([heading, count]) => document.querySelector("h1")?.textContent === heading &&
      document.querySelectorAll(".sd-prose pre code").length === count &&
      document.querySelectorAll(".sd-prose .sd-copy-code").length === count, [title, count]);
  };
  const visit = async (path) => {
    await page.locator(`.sd-desktop-nav a[href$="${path}"]`).click();
    await arrived(path);
    const blocks = await shown();
    assert.ok(blocks.every((text) => text !== ""), `${path}: an empty code block`);
    assert.equal(await page.locator(".sd-action-menu").evaluate((menu) => menu.open), false, `${path}: the page menu stayed open`);
    return blocks;
  };
  await arrived("/docs/core/pages-and-islands/");
  const first = await shown();
  await page.getByLabel("More page actions").click();
  const other = await visit("/docs/core/actions-jobs-routes/");
  assert.notDeepEqual(other, first);
  // Back to a page the router has shown before, with the same code as on the first load.
  assert.deepEqual(await visit("/docs/core/pages-and-islands/"), first);
  await page.goBack();
  await arrived("/docs/core/actions-jobs-routes/");
  assert.deepEqual(await shown(), other);
  assert.deepEqual(await widgetRequests(page), []);
  const origin = await page.evaluate(() => performance.timeOrigin);
  await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Playground" }).click();
  await page.locator("sp-play[data-ready]").waitFor();
  assert.equal(await page.evaluate(() => performance.timeOrigin), origin);
  assert.equal((await widgetRequests(page)).filter((name) => /^interactive-[0-9a-f]{16}\.js$/.test(name)).length, 1);
});

test("Playground offers a reload if the editor bundle is no longer available", async (t) => {
  const page = await open(t, "/docs/");
  await page.route("**/interactive-*.js", route => route.fulfill({ status: 404 }), { times: 1 });
  await page.goto(base + "/play/?example=tasks");
  await page.getByRole("alert").getByRole("button", { name: "Reload page" }).click();
  await page.locator("sp-play[data-ready]").waitFor();
  assert.equal(await page.getByLabel("Example", { exact: true }).inputValue(), "tasks");
});

test("Playground retries the initial example after a temporary catalog failure", async (t) => {
  const page = await open(t, "/docs/");
  await page.route("**/play-data-tasks-*.js", route => route.fulfill({ status: 404 }));
  await page.route("**/play-data-v2.json", route => route.fulfill({ status: 503 }), { times: 1 });
  await page.goto(base + "/play/?example=tasks");
  const play = page.locator("sp-play");
  await play.getByRole("button", { name: "Retry example" }).click();
  await play.locator('.sp-status[data-state="ok"]').waitFor();
  assert.equal(await play.getByLabel("Example", { exact: true }).inputValue(), "tasks");
});

test("Playground keeps the active app after an example fails and can retry the catalog", { timeout: 60000 }, async (t) => {
  const page = await open(t, "/play/?example=tasks");
  const play = page.locator("sp-play[data-ready]");
  await play.waitFor();
  const picker = play.getByLabel("Example", { exact: true });
  const run = play.getByRole("button", { name: "Run in WordPress" });
  const share = play.getByRole("button", { name: "Share", exact: true });
  const summary = await play.locator(".sp-summary").textContent();
  const catalog = Promise.withResolvers();
  await page.route("**/play-data-todo-*.js", route => route.fulfill({ status: 404 }));
  await page.route("**/play-data-v2.json", route => catalog.resolve(route), { times: 1 });
  await picker.selectOption("todo");
  const pending = await catalog.promise;
  assert.equal(await run.isDisabled(), true);
  assert.equal(await share.isDisabled(), true);
  await pending.fulfill({ status: 503 });
  await play.locator('.sp-status[data-state="failed"]').waitFor();
  assert.equal(await picker.inputValue(), "tasks");
  assert.equal(new URL(page.url()).searchParams.get("example"), "tasks");
  assert.equal(await play.locator(".sp-summary").textContent(), summary);
  assert.equal(await run.isEnabled(), true);
  assert.equal(await share.isEnabled(), true);
  await picker.selectOption("todo");
  await play.locator('.sp-status[data-state="ok"]').waitFor();
  assert.equal(new URL(page.url()).searchParams.get("example"), "todo");
  assert.notEqual(await play.locator(".sp-summary").textContent(), summary);
});

test("closing Playground ignores an example that finishes loading later", { timeout: 60000 }, async (t) => {
  const page = await open(t, "/play/?example=tasks");
  const play = page.locator("sp-play[data-ready]");
  const download = Promise.withResolvers();
  await page.route("**/play-data-todo-*.js", route => download.resolve(route), { times: 1 });
  const selection = play.evaluate(element => element.loadExample("todo"));
  const pending = await download.promise;
  await play.evaluate(element => element.removeAttribute("data-open"));
  const closed = page.getByRole("button", { name: /Boot Live WordPress/ });
  await closed.waitFor();
  await pending.continue();
  await selection;
  assert.equal(new URL(page.url()).searchParams.get("example"), "tasks");
  assert.equal(await closed.isVisible(), true);
});

async function tasks(t) {
  const page = await open(t, "/play/?example=tasks");
  const play = page.locator("sp-play[data-ready]");
  await focusTaskSchema(play);
  return page;
}

async function focusTaskSchema(play) {
  const pane = play.locator(".sp-pane").first();
  await pane.getByRole("textbox").waitFor();
  await play.evaluate((element) => {
    const lines = element.files["sp/schema.ts"].split("\n");
    const line = lines.findIndex((text) => text.includes("done: f.boolean()"));
    element.editor.focus({ lineNumber: line + 1, character: lines[line].length });
  });
  await pane.locator('[role="textbox"]:focus').waitFor();
}

test("Playground highlights source and diffs in a worker and keeps the editor usable", async (t) => {
  const page = await open(t, "/docs/");
  await page.addInitScript(() => {
    window.highlighted = [];
    window.Worker = class extends Worker {
      constructor(url, options) {
        super(url, options);
        if (String(url).includes("/highlight-worker-")) {
          this.addEventListener("message", ({ data }) => {
            if (data.type === "success") window.highlighted.push(data.requestType);
          });
        }
      }
    };
  });
  await page.goto(base + "/play/?example=todo&file=sp%2Fserver.ts");
  const play = page.locator("sp-play[data-ready]");
  const pane = play.locator(".sp-pane").first();
  await pane.getByRole("textbox").waitFor();
  await pane.locator("[data-line] [data-char]").first().waitFor();
  assert.ok(await page.evaluate(() => window.highlighted.includes("file")));
  const diff = play.getByRole("button", { name: "My changes" });
  await diff.click();
  await page.waitForFunction(() => window.highlighted.includes("diff"));
  await diff.click();
  await pane.getByRole("textbox").waitFor();
  assert.equal(await play.evaluate(el => el.editor.getText()), await play.evaluate(el => el.files["sp/server.ts"]));
});

test("Playground still edits and compiles when the highlighting worker is unavailable", async (t) => {
  const page = await open(t, "/docs/");
  let unavailable = false;
  await page.context().route("**/highlight-worker-*.js", async route => {
    await route.fulfill({ status: 404 });
    unavailable = true;
  });
  await page.goto(base + "/play/?example=tasks");
  const play = page.locator("sp-play[data-ready]");
  await focusTaskSchema(play);
  assert.equal(unavailable, true);
  await page.keyboard.insertText("\n  priority: f.integer().default(0),");
  await page.waitForFunction(() => document.querySelector("sp-play").outputs["sp/app/schema.php"].includes("priority"));
});

test("Playground can reset source edits before the compiler downloads", { timeout: 60000 }, async (t) => {
  const page = await open(t, "/docs/");
  const download = Promise.withResolvers();
  await page.context().route("**/compiler.wasm", route => download.resolve(route), { times: 1 });
  await page.goto(base + "/play/?example=tasks");
  const pending = await download.promise;
  const play = page.locator("sp-play");
  await focusTaskSchema(play);
  const reset = play.getByRole("button", { name: "Reset", exact: true });
  const original = await play.evaluate(element => element.files["sp/schema.ts"]);
  await page.keyboard.insertText(" ((");
  await reset.click();
  await page.waitForFunction(source => document.querySelector("sp-play").files["sp/schema.ts"] === source, original);
  assert.equal(await play.getByRole("button", { name: "Run in WordPress" }).isDisabled(), true);
  await pending.continue();
  await play.locator('.sp-status[data-state="ok"]').waitFor();
});

test("Playground retries a failed compiler download and runs the edited app", { timeout: 60000 }, async (t) => {
  const page = await open(t, "/docs/");
  const download = Promise.withResolvers();
  await page.context().route("**/compiler.wasm", route => download.resolve(route), { times: 1 });
  await page.route("https://playground.wordpress.net/**", route => route.fulfill({ contentType: "text/html", body: "" }));
  await page.goto(base + "/play/?example=tasks");
  const pending = await download.promise;
  const play = page.locator("sp-play");
  await focusTaskSchema(play);
  await page.keyboard.insertText("\n  priority: f.integer().default(0),");
  await pending.fulfill({ status: 503 });
  await play.getByRole("button", { name: "Retry compiler" }).click();
  await play.locator('.sp-status[data-state="ok"]').waitFor();
  const schema = await play.evaluate(element => element.outputs["sp/app/schema.php"]);
  assert.match(schema, /priority/);
  const opened = page.waitForEvent("framenavigated", frame => frame.url().startsWith("https://playground.wordpress.net/#"));
  await play.getByRole("button", { name: "Run in WordPress" }).click();
  const { steps } = JSON.parse(decodeURIComponent(new URL((await opened).url()).hash.slice(1)));
  const app = steps.find(step => step.pluginData?.resource === "literal:directory");
  assert.equal(app.pluginData.files.sp.app["schema.php"], schema);
});

test("Playground reconnects after an unreadable compiler Worker response", async (t) => {
  const page = await open(t, "/docs/");
  await page.addInitScript(() => {
    window.Worker = class extends window.Worker {
      constructor(url, options) {
        super(url, options);
        if (options?.name !== "SpacePress compiler" || window.blockedWorker) return;
        this.postMessage = () => { window.blockedWorker = this; };
      }
    };
  });
  await page.goto(base + "/play/?example=tasks");
  const play = page.locator("sp-play");
  await page.waitForFunction(() => window.blockedWorker !== undefined);
  await page.evaluate(() => window.blockedWorker.dispatchEvent(new MessageEvent("messageerror")));
  await play.getByText(/Could not read the compiler response/).waitFor();
  await play.getByRole("button", { name: "Reset", exact: true }).click();
  await play.locator('.sp-status[data-state="ok"]').waitFor();
  assert.equal(await play.getByRole("button", { name: "Run in WordPress" }).isEnabled(), true);
});

test("reset ignores a worker result that arrives after the edited source is gone", async (t) => {
  const page = await tasks(t);
  const play = page.locator("sp-play");
  const original = await play.evaluate(el => {
    const compiler = el.compiler;
    const gate = Promise.withResolvers();
    el.releaseResult = gate.resolve;
    el.compiler = { async compile(request) {
      const result = await compiler.compile(request);
      el.compiler = compiler;
      el.resultWaiting = true;
      await gate.promise;
      return result;
    } };
    return el.outputs["sp/app/schema.php"];
  });
  await page.keyboard.insertText("\n  priority: f.integer().default(0),");
  await page.waitForFunction(() => document.querySelector("sp-play").resultWaiting);
  const run = play.getByRole("button", { name: "Run in WordPress" });
  assert.equal(await run.isDisabled(), true);
  await play.getByRole("button", { name: "Reset", exact: true }).click();
  await play.evaluate(el => el.releaseResult());
  await play.locator('.sp-status[data-state="ok"]').waitFor();
  assert.equal(await play.evaluate(el => el.outputs["sp/app/schema.php"]), original);
  assert.equal(await run.isEnabled(), true);
});

test("Playground ignores stale share responses after edits and example changes", async (t) => {
  const page = await tasks(t);
  const play = page.locator("sp-play");
  await page.keyboard.insertText("\n  priority: f.integer().default(0),");
  const shareThen = async (change) => {
    const share = Promise.withResolvers();
    await page.route("**/wp-json/spacepress/v1/actions/share", route => share.resolve(route), { times: 1 });
    const result = play.evaluate(element => element.shareEdit());
    const pending = await share.promise;
    await change();
    await pending.fulfill({ json: { data: { key: "0123456789" } } });
    await result;
    assert.equal(new URL(page.url()).searchParams.has("s"), false);
    assert.equal(await play.locator(".sp-shared").isHidden(), true);
  };
  await shareThen(() => page.keyboard.insertText("\n  memo: f.text(),"));
  await shareThen(() => play.getByLabel("Example", { exact: true }).selectOption("todo"));
  await play.locator('.sp-status[data-state="ok"]').waitFor();
  assert.equal(new URL(page.url()).searchParams.get("example"), "todo");
});

test("playground generates a migration and reopens a shared edit", async (t) => {
  const page = await tasks(t);
  const added = "priority: f.integer().default(0),";
  await page.keyboard.insertText(`\n  ${added}`);
  await page.waitForFunction(() => Object.values(document.querySelector("sp-play").outputs).some((text) => text.includes("ADD COLUMN `priority`")));
  const paths = await page.locator("sp-play").evaluate((element) => Object.keys(element.outputs).filter((path) => path.endsWith("/migration.sql")).sort());
  assert.equal(paths.length, 2, "the initial and incremental SQL migrations are both present");
  assert.match(paths[1], /\/\d{14}_[a-z0-9]+_.*\/migration\.sql$/);
  await page.getByRole("button", { name: "Share", exact: true }).click();
  const link = page.locator(".sp-shared a");
  await link.waitFor();
  const url = new URL(await link.getAttribute("href"), base);
  assert.match(url.search, /^\?s=[0-9a-f]{10}$/);
  const other = await open(t, url.pathname + url.search);
  await other.locator("sp-play[data-ready]").waitFor();
  assert.ok(await other.locator("sp-play").evaluate((element, text) => element.files["sp/schema.ts"].includes(text), added));
});

test("playground announces a syntax error with its source location", async (t) => {
  const page = await tasks(t);
  await page.keyboard.insertText(" ((");
  await page.getByRole("status").filter({ hasText: /\d+ problems?\. Showing output from the last passing build/ }).waitFor();
  await page.locator(".sp-inline-diag.is-error").first().waitFor();
  assert.equal(await page.getByRole("button", { name: "Run in WordPress" }).isDisabled(), true);
  const location = await page.locator("sp-play").evaluate((element) => element.lastDiagnostics[0].location);
  assert.equal(location.file, "sp/schema.ts");
  assert.ok(location.line > 0 && location.column > 0);

  await page.getByRole("button", { name: "Share", exact: true }).click();
  const url = new URL(await page.locator(".sp-shared a").getAttribute("href"), base);
  const reopened = await open(t, url.pathname + url.search);
  const play = reopened.locator("sp-play[data-ready]");
  await play.locator('.sp-status[data-state="problems"]').waitFor();
  await play.locator(".sp-out .sp-file diffs-container").first().waitFor();
  assert.equal(await play.evaluate((element) => element.output), "sp/app/schema.php");
});

test("playground keeps hints and migration warnings out of the error alert", async (t) => {
  const page = await tasks(t);
  const play = page.locator("sp-play");
  const source = await play.evaluate((element) => element.files["sp/schema.ts"]);
  // Only post_id collides with an internal shadow column and still needs postmeta.
  const edited = source.replace("f.boolean().default(false)", 'f.boolean().default(false).column("finished")') + `
    import { collection } from "spacepress";
    export const notes = collection({
      title: f.text(), code: f.integer().unique(), post_id: f.integer().unique(),
    }, { title: "title" });
  `;
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText(edited);
  await play.locator('.sp-status[data-state="warn"]').waitFor();
  assert.match(await play.locator(".sp-status").textContent(), /1 warning/);
  assert.match(await play.locator(".sp-warnings").textContent(), /retiring column "tasks"\."done"/);
  assert.match(await play.locator(".sp-hints li").textContent(), /"notes\.post_id" is filtered through postmeta/);
  assert.equal(await play.locator('[role="alert"]').textContent(), "");

  await play.getByRole("button", { name: "Reset" }).click();
  await play.locator('.sp-status[data-state="ok"]').waitFor();
  assert.equal(await play.locator(".sp-hints li, .sp-warnings li").count(), 0);
});

test("seeded examples match the JSON API and open in the playground", async (t) => {
  const page = await open(t, "/examples/");
  const cards = page.locator("article.sp-card");
  const response = await fetch(`${base}/api/examples.json`, { redirect: "manual" });
  assert.equal(response.status, 200);
  const { examples } = await response.json();
  assert.deepEqual(examples.map(({ name }) => name), ["website", "todo", "drive-store", "docs-site", "full-site"]);
  const rows = await (await fetch(`${base}/wp-json/spacepress/v1/examples`)).json();
  assert.ok(rows.data.length >= examples.length);
  for (const row of [...examples, ...rows.data]) {
    assert.equal("stars" in row || "starsAt" in row, false);
  }
  assert.deepEqual(await cards.locator("h2").allTextContents(), examples.map(({ title }) => title));
  assert.equal(await cards.first().getByRole("link", { name: /Source/ }).getAttribute("href"), examples[0].githubUrl);
  await cards.first().getByRole("link", { name: /Open in Playground/ }).click();
  await page.locator("sp-play[data-ready]").waitFor();
  const catalogs = await page.evaluate(() => performance.getEntriesByType("resource")
    .map(entry => new URL(entry.name).pathname.split("/").pop()).filter(name => name.startsWith("play-data")));
  assert.equal(catalogs.length, 1);
  assert.match(catalogs[0], /^play-data-website-[a-f0-9]{16}\.js$/);
  const picker = page.getByLabel("Example", { exact: true });
  assert.equal(await picker.inputValue(), "website");
  const options = await picker.locator("option").evaluateAll((items) => items.map((item) => item.value));
  assert.deepEqual(options, ["tasks", ...examples.map(({ name }) => name)]);
  const play = page.locator("sp-play");
  for (const name of options) {
    await picker.selectOption(name);
    await page.waitForFunction((expected) => new URL(location.href).searchParams.get("example") === expected, name);
    await play.locator('.sp-status[data-state="ok"]').waitFor();
    assert.equal(new URL(page.url()).searchParams.get("example"), name);
    assert.equal(await play.locator(".sp-status").getAttribute("data-state"), "ok", name);
    assert.match(await play.locator(".sp-status").textContent(), /^Built in \d+ ms: [1-9]\d* files/, name);
    assert.deepEqual(await play.locator(".sp-problems li, .sp-warnings li, .sp-hints li").allTextContents(), [], name);
  }
});

test("routes ship only their own stylesheets, lazy homepage art, lean handbook markup and per-example Playground data", async (t) => {
  const stylesOn = (page) => page.evaluate(() => [...document.querySelectorAll('link[rel="stylesheet"]')]
    .filter((link) => !link.disabled)
    .map((link) => new URL(link.href).pathname.split("/").pop())
    .filter((name) => /^(?:site|home|docs|icons)-[a-f0-9]+\.css$/.test(name)));

  const home = await open(t, "/");
  const homeStyles = await stylesOn(home);
  assert.ok(homeStyles.some((s) => s.startsWith("site-")), homeStyles.join(","));
  assert.ok(homeStyles.some((s) => s.startsWith("home-")), homeStyles.join(","));
  assert.ok(!homeStyles.some((s) => s.startsWith("docs-") || s.startsWith("icons-")), `home should omit docs/icons CSS: ${homeStyles.join(",")}`);
  const lazyArt = await home.locator("#examples img, #cli img").evaluateAll((imgs) => imgs.every((img) => img.getAttribute("loading") === "lazy"));
  assert.equal(lazyArt, true, "below-the-fold homepage artwork should be lazy-loaded");

  const handbook = await open(t, "/handbook/");
  const handbookStyles = await stylesOn(handbook);
  assert.ok(handbookStyles.some((s) => s.startsWith("site-")), handbookStyles.join(","));
  assert.ok(!handbookStyles.some((s) => s.startsWith("home-") || s.startsWith("docs-") || s.startsWith("icons-")), `handbook should load only site CSS: ${handbookStyles.join(",")}`);
  assert.equal(await handbook.locator(".sp-toc template").count(), 0, "HandbookContents renders static links without a data-wp-each template");
  const secondTocLink = handbook.locator(".sp-toc ol a").nth(1);
  await secondTocLink.click();
  assert.equal(await secondTocLink.getAttribute("aria-current"), "location");
  const copyContext = await handbook.locator(".sp-code-copy .sp-copy-btn").first().getAttribute("data-wp-context");
  assert.ok(!copyContext || copyContext.length < 160, `CopyButton context should not duplicate code text: ${copyContext}`);

  const docPage = await open(t, "/docs/core/pages-and-islands/");
  const docStyles = await stylesOn(docPage);
  assert.ok(docStyles.some((s) => s.startsWith("docs-")), docStyles.join(","));
  assert.ok(!docStyles.some((s) => s.startsWith("home-")), `docs page should omit home CSS: ${docStyles.join(",")}`);

  // Client-side <Link> navigation from /handbook/ (which draws <diffs-container><style> inside the
  // router region) to / and /docs/ must insert and activate destination per-route stylesheets in <head>.
  await handbook.getByRole("banner").getByRole("link", { name: "SpacePress", exact: true }).click();
  await handbook.locator("div.home").waitFor();
  const homeAfterNav = await handbook.evaluate(() => [...document.querySelectorAll('head link[rel="stylesheet"]')]
    .filter((link) => link.sheet && !link.sheet.disabled)
    .map((link) => new URL(link.href).pathname.split("/").pop()));
  assert.ok(homeAfterNav.some((s) => s.startsWith("home-")), `home.css must load in <head> on client nav: ${homeAfterNav.join(",")}`);

  const playPage = await open(t, "/play/");
  await playPage.locator("sp-play[data-ready]").waitFor();
  const initialCatalogs = await playPage.evaluate(() => performance.getEntriesByType("resource")
    .map((entry) => new URL(entry.name).pathname.split("/").pop())
    .filter((name) => name.startsWith("play-data")));
  assert.equal(initialCatalogs.length, 1, initialCatalogs.join(","));
  assert.match(initialCatalogs[0], /^play-data-tasks-[a-f0-9]{16}\.js$/);
});

test("the website opens in Playground with the original astronaut artwork", async (t) => {
  const page = await open(t, "/play/?example=website");
  await page.route("https://playground.wordpress.net/**", (route) => route.fulfill({ contentType: "text/html", body: "" }));
  const opened = page.waitForEvent("framenavigated", (frame) => frame.url().startsWith("https://playground.wordpress.net/#"));
  await page.getByRole("button", { name: "Run in WordPress", exact: true }).click();
  // Chromium blocks oversized URLs even when the iframe's src looks correct.
  const { steps } = JSON.parse(decodeURIComponent(new URL((await opened).url()).hash.slice(1)));
  const asset = steps.find(({ step, path }) => step === "writeFile" && /\/spacepress-wapuu-\w+\.webp$/.test(path));
  assert.ok(asset);
  const image = await fetch(asset.data.url);
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), readFileSync(new URL("../sp/art/spacepress-wapuu.webp", import.meta.url)));
});

test("the text-only Playground catalog still launches the site across a release change", async (t) => {
  const page = await open(t, "/");
  await page.route("**/trees-*.js", route => route.fulfill({ status: 404 }));
  await page.route("**/play-data-*.js", route => route.fulfill({ status: 404 }));
  await page.route("**/play-data-v2.json", route => route.fulfill({ status: 404 }));
  await page.route("https://playground.wordpress.net/**", route => route.fulfill({ contentType: "text/html", body: "" }));
  const legacy = page.waitForResponse("**/play-data.json");
  await page.goto(base + "/play/?example=website");
  const { examples } = await (await legacy).json();
  assert.equal(examples.website.run.ledger.binary, undefined);
  const play = page.locator("sp-play[data-ready]");
  const source = play.getByLabel("Source file", { exact: true });
  const other = "sp/app/page.tsx";
  await source.selectOption(other);
  assert.equal(new URL(page.url()).searchParams.get("file"), other);
  assert.equal(await play.getByLabel("Output file", { exact: true }).inputValue(), "sp/app/schema.php");
  const opened = page.waitForEvent("framenavigated", frame => frame.url().startsWith("https://playground.wordpress.net/#"));
  await page.getByRole("button", { name: "Run in WordPress", exact: true }).click();
  const blueprint = JSON.parse(decodeURIComponent(new URL((await opened).url()).hash.slice(1)));
  assert.equal(blueprint.landingPage, "/examples");
});

test("Run in WordPress points to ZIPs reachable across origins", async (t) => {
  const page = await open(t, "/play/?example=tasks");
  await page.route("https://playground.wordpress.net/**", (route) => route.fulfill({ contentType: "text/html", body: "" }));
  await page.getByRole("button", { name: "Run in WordPress", exact: true }).click();
  const frame = page.getByTitle("WordPress running your SpacePress app");
  const url = new URL(await frame.getAttribute("src"));
  assert.equal(url.origin, "https://playground.wordpress.net");
  const { steps } = JSON.parse(decodeURIComponent(url.hash.slice(1)));
  const zips = steps.filter(({ pluginData }) => pluginData?.url?.includes("/playground-plugins/")).map(({ pluginData }) => pluginData.url);
  assert.deepEqual(zips.sort(), ["admin", "identity", "runtime"].map((slug) => `${base}/playground-plugins/spacepress-${slug}.zip`));
  const index = await fetch(`${base}/playground-plugins/`);
  assert.equal(index.status, 200);
  assert.deepEqual((await index.json()).plugins.map((path) => new URL(path, base).href).sort(), zips);

  const crossOrigin = await page.context().newPage();
  const server = createServer((_request, response) => {
    response.setHeader("content-type", "text/html");
    response.end("<!doctype html><title>Cross-origin ZIP test</title>");
  });
  await new Promise((done, fail) => server.once("error", fail).listen(0, "127.0.0.1", done));
  t.after(() => new Promise((done) => server.close(done)));
  await crossOrigin.goto(`http://127.0.0.1:${server.address().port}/`);
  const errors = [];
  crossOrigin.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  crossOrigin.on("requestfailed", (request) => errors.push(`${request.url()}: ${request.failure()?.errorText}`));
  for (const zip of zips) {
    const response = await fetch(zip, { method: "HEAD", headers: { Origin: url.origin } });
    assert.equal(response.status, 200, zip);
    assert.ok(["*", url.origin].includes(response.headers.get("access-control-allow-origin")), zip);
    const result = await crossOrigin.evaluate(async (file) => {
      const r = await fetch(file, { credentials: "omit" });
      return [r.status, ...new Uint8Array(await r.arrayBuffer(), 0, 4)];
    }, zip).catch((error) => { throw new Error(errors.join("\n") || error.message, { cause: error }); });
    assert.deepEqual(result, [200, 0x50, 0x4b, 0x03, 0x04], zip);
  }
});

test("blog navigation shows a synced WordPress post and its comments", async (t) => {
  const page = await open(t, "/");
  await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Blog" }).click();
  await page.waitForURL("**/blog/");
  const post = page.locator("article h2 a").first();
  const title = await post.textContent();
  await post.click();
  await page.waitForURL(/\/blog\/[\w-]+\/$/);
  assert.equal(await page.locator("article h1").textContent(), title);
  assert.ok(await page.getByRole("heading", { name: "Comments", exact: true }).isVisible());
  const { data } = await (await fetch(`${base}/wp-json/spacepress/v1/posts`)).json();
  const listed = data.find(({ slug }) => page.url().endsWith(`/${slug}/`));
  assert.ok(listed);
  const core = await (await fetch(`${base}/wp-json/wp/v2/posts/${listed.id}`)).json();
  assert.equal(core.slug, listed.slug);
});

test("visitors cannot list shared edits", async () => {
  const shares = await fetch(`${base}/wp-json/spacepress/v1/shares`);
  assert.ok([401, 403].includes(shares.status), `shares answered ${shares.status}`);
});
