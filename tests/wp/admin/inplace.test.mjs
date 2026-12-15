// Run after cargo build and installing the admin's Playwright Chromium.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { DEV_PLUGIN } from '../../../scripts/dev/studio.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const { chromium, expect } = createRequire(join(root, 'runtime/admin/apps/package.json'))('@playwright/test');

test('edit the visible block, insert content, review revisions and return to the page', async (t) => {
  const app = await mkdtemp(join(tmpdir(), 'sp-inplace-'));
  t.after(() => rm(app, { recursive: true, force: true }));
  await mkdir(join(app, 'sp/app/about'), { recursive: true });
  await mkdir(join(app, 'sp/components'));
  await writeFile(join(app, 'spacepress.config.ts'), 'export default { name: "canvas" };');
  await writeFile(join(app, 'sp/schema.ts'), `
    import { extend, f } from "spacepress";
    export const posts = extend("posts", { fields: {
      byline: f.text().optional(),
      thumbnail: f.media({ accept: "image" }).optional(),
      image: f.group({
        src: f.text().optional(), alt: f.text().optional(),
        width: f.integer().optional(), height: f.integer().optional(),
      }).optional(),
    } });
  `);
  await mkdir(join(app, 'sp/app/blog/[slug]'), { recursive: true });
  await writeFile(join(app, 'sp/app/blog/[slug]/layout.tsx'), `
    import { type LayoutProps, notFound } from "spacepress/app";
    export default async function Layout({ children, params, db }: LayoutProps<"blog/[slug]">) {
      const post = await db.posts.get({ slug: params.slug });
      if (!post) notFound();
      return <article>
        <header>
          <h1 data-sp-title="">{post.title}</h1>
          <p>{post.byline || post.title} <time>Today</time></p>
        </header>
        {post.image && post.image.src
          ? <img data-sp-image-field="image" src={post.image.src} alt={post.image.alt ?? ""} />
          : <div data-sp-image-field="image" hidden />}
        <div hidden data-sp-image-field="thumbnail" />
        {children}
      </article>;
    }
  `);
  await writeFile(join(app, 'sp/app/blog/[slug]/page.tsx'), `
    import { Content, notFound, type PageProps } from "spacepress/app";
    export const canonical = "posts";
    export default async function Post({ params, db }: PageProps<"blog/[slug]">) {
      const post = await db.posts.get({ slug: params.slug });
      if (!post) notFound();
      return <Content value={post.content ?? ""} />;
    }
  `);
  await writeFile(join(app, 'sp/app/layout.tsx'), `
    import type { LayoutProps } from "spacepress/app";
    import "./page.css";
    export const template = "blank";
    export default function Layout({ children }: LayoutProps) { return <div className="paper">
      <header><a href="/about/">Site navigation</a></header>
      <main>{children}</main><footer>Site footer</footer>
    </div>; }
  `);
  await writeFile(join(app, 'sp/app/page.css'), '.paper .slide { min-height: 100vh; color: rgb(17, 119, 68) }');
  await writeFile(join(app, 'sp/components/slides.tsx'), `
    export const blocks = ["Slide", "DeckSlide"];
    export function DeckSlide({ title }: { title: string }) {
      return <section className="slide" data-slug="chapter"><h2>{title}</h2></section>;
    }
    export function Slide({ text }: { text: string }) {
      return <section className="slide"><h2>{text}</h2></section>;
    }
  `);
  await writeFile(join(app, 'sp/app/about/page.md'),
    '---\ntitle: About\n---\n\n<Slide text="Opening" />\n\n<Slide text="Mission" />\n\nFirst paragraph.\n');
  await mkdir(join(app, 'sp/app/deck'));
  await writeFile(join(app, 'sp/app/deck/page.md'),
    '---\ntitle: Deck\n---\n\n<DeckSlide title="Intro" />\n\n<DeckSlide title="Conclusion" />\n');
  await mkdir(join(app, 'sp/app/grid'));
  await writeFile(join(app, 'sp/app/grid/page.md'), `---
title: Grid example
---

<!-- wp:group {"layout":{"type":"grid","columnCount":3}} -->
<div class="wp-block-group"><!-- wp:paragraph -->
<p>Grid child</p>
<!-- /wp:paragraph --></div>
<!-- /wp:group -->

<!-- wp:group -->
<div class="wp-block-group"><!-- wp:separator -->
<hr class="wp-block-separator has-alpha-channel-opacity"/>
<!-- /wp:separator -->

<!-- wp:paragraph -->
<p>Between blocks</p>
<!-- /wp:paragraph -->

<!-- wp:image -->
<figure class="wp-block-image"><img src="/wp-includes/images/blank.gif" alt="After text"/></figure>
<!-- /wp:image --></div>
<!-- /wp:group -->

<!-- wp:group -->
<div class="wp-block-group"><!-- wp:paragraph -->
<p>Next section</p>
<!-- /wp:paragraph --></div>
<!-- /wp:group -->
`);
  const compiler = join(process.env.CARGO_TARGET_DIR ?? join(root, 'target'), 'debug/spacepress');
  execFileSync(compiler, ['build', app], { cwd: root, stdio: 'inherit' });
  const content = join(app, 'sp/dist/wp-content');
  await mkdir(join(content, 'mu-plugins'), { recursive: true });
  await writeFile(join(content, 'mu-plugins/dev.php'), DEV_PLUGIN);
  await writeFile(join(content, 'mu-plugins/offline.php'),
    "<?php add_filter('pre_http_request', static fn () => new WP_Error('offline'));");
  const wp = spawn('php', ['tests/php/wp.php', 'serve', content, 'reader=subscriber'], {
    cwd: root, env: { ...process.env, SP_WP_THEMES: '1' }, stdio: ['ignore', 'pipe', 'inherit'],
  });
  const finished = once(wp, 'exit');
  t.after(async () => { wp.kill(); await finished; });
  const lines = createInterface({ input: wp.stdout });
  const first = await lines[Symbol.asyncIterator]().next();
  assert.ok(!first.done, 'WordPress started');
  const { url, users } = JSON.parse(first.value);
  const browser = await chromium.launch();
  t.after(() => browser.close());

  async function visit(name) {
    const page = await browser.newPage();
    page.setDefaultTimeout(60000);
    await page.goto(url + '/about/');
    await page.getByText('Sign in to edit', { exact: true }).click();
    await page.locator('#user_login').fill(name);
    await page.locator('#user_pass').fill('spacepress-test-' + name);
    const lookup = page.waitForResponse((response) => response.url().includes('action=sp_dev_bar'));
    await page.locator('#wp-submit').click();
    await page.waitForURL(url + '/about/');
    const links = await (await lookup).json();
    assert.equal(Boolean(links.edit), name === 'admin');
    return page;
  }
  const viewer = await visit('reader');
  await expect(viewer.getByRole('link', { name: 'Edit', exact: true })).toHaveCount(0);
  await viewer.close();

  const page = await visit('admin');
  const edit = page.getByRole('link', { name: 'Edit', exact: true });
  await expect(edit).toHaveAttribute('href', /return=%2Fabout%2F/);
  const aboutEditor = await edit.getAttribute('href');
  await page.evaluate(() => {
    history.pushState(null, '', '/grid/');
    document.dispatchEvent(new CustomEvent('sp:navigated'));
  });
  await expect(edit).toHaveAttribute('href', /return=%2Fgrid%2F/);
  const gridEditor = await edit.getAttribute('href');
  await page.goBack();
  await expect(edit).toHaveAttribute('href', aboutEditor);
  await page.goForward();
  await expect(edit).toHaveAttribute('href', gridEditor);

  await page.goto(url + '/about/?section=slides');
  await page.getByText('Mission', { exact: true }).evaluate((node) => node.closest('.slide').scrollIntoView());
  await page.getByRole('link', { name: 'Edit', exact: true }).click();
  const host = page.frameLocator('iframe[title="Edit page"]');
  const canvas = host.frameLocator('iframe[name="editor-canvas"]');
  const selected = canvas.locator('.is-selected .slide');
  await expect(selected).toHaveText('Mission', { timeout: 60000 });
  await expect(selected).toBeInViewport();
  await expect(canvas.locator('header')).toHaveText('Site navigation');
  await expect(canvas.locator('header a')).not.toHaveAttribute('href');
  await expect(canvas.locator('footer')).toHaveText('Site footer');
  const placement = host.getByRole('button', { name: 'Block placement', exact: true });
  const action = (name) => host.getByRole('button', { name, exact: true });
  const focus = action('Focus section');
  await expect(focus).toHaveAttribute('aria-pressed', 'false');
  await focus.click();
  await expect(canvas.locator('.slide:visible')).toHaveText(['Mission']);
  await action('Previous section').click();
  await expect(canvas.locator('.slide:visible')).toHaveText(['Opening']);
  await expect(action('Previous section')).toBeDisabled();
  await action('Next section').click();
  await expect(canvas.locator('.slide:visible')).toHaveText(['Mission']);
  await focus.click();
  await expect(canvas.locator('.slide:visible')).toHaveCount(2);
  await expect(selected).toBeInViewport();
  await page.emulateMedia({ colorScheme: 'dark' });
  const inserter = action('Block Inserter');
  await inserter.click();
  const tile = host.locator('.block-editor-block-types-list__item').first();
  await expect(tile.locator('.block-editor-block-types-list__item-title')).toHaveCSS('color', 'rgb(255, 255, 255)');
  await expect(tile.locator('svg').first()).toHaveCSS('color', 'rgb(255, 255, 255)');
  await expect(inserter).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await placement.click();
  await expect(tile).toBeHidden();
  await expect(host.getByRole('menuitem', { name: 'Insert after' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(selected).toHaveCSS('color', 'rgb(17, 119, 68)');
  const styles = host.getByRole('button', { name: 'Use page styles' });
  await styles.click();
  await expect(canvas.locator('header')).toHaveCount(0);
  await expect(selected).not.toHaveCSS('color', 'rgb(17, 119, 68)');
  await styles.click();
  const heading = selected.locator('[data-sp-edit="text"]');
  const middle = await heading.evaluate((el) => {
    const range = el.ownerDocument.createRange();
    range.setStart(el.firstChild, 3);
    range.setEnd(el.firstChild, 4);
    const letter = range.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    return { x: letter.left - box.left + 1, y: letter.top - box.top + letter.height / 2 };
  });
  await heading.click({ position: middle });
  await page.keyboard.type('X');
  await expect(heading).toHaveText('MisXsion');
  await heading.fill('Edited mission');
  await page.keyboard.press('Enter');
  await expect(selected).toHaveText('Edited mission');
  await focus.click();
  await action('Duplicate section').click();
  await expect(canvas.locator('.slide')).toHaveCount(3);
  await expect(action('Toggle List View')).toHaveText('3 / 4');
  await expect(canvas.locator('.slide:visible')).toHaveText(['Edited mission']);
  await action('Undo').first().click();
  await expect(canvas.locator('.slide')).toHaveCount(2);
  await focus.click();
  await canvas.locator('.is-root-container > [data-block]:has(.slide)').last().focus();
  await page.keyboard.press('ControlOrMeta+Shift+d');
  await expect(canvas.locator('.slide')).toHaveCount(3);
  const added = canvas.locator('.slide').last().getByText('Edited mission', { exact: true });
  await added.click();
  await added.fill('New slide');
  await page.keyboard.press('Enter');
  await canvas.getByText('First paragraph.', { exact: true }).click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('New paragraph.');
  await focus.click();
  const paragraph = canvas.locator('.is-root-container > p:visible');
  await paragraph.click();
  await page.keyboard.press('Home');
  await page.keyboard.press('Backspace');
  await expect(paragraph).toHaveText('New paragraph.');
  await action('Previous section').click();
  await paragraph.click();
  await page.keyboard.press('End');
  await page.keyboard.press('Delete');
  await expect(paragraph).toHaveText('First paragraph.');
  await focus.click();
  await host.getByRole('button', { name: 'Save', exact: true }).first().click();
  await host.getByText('updated.', { exact: false }).first().waitFor();
  const nav = host.getByRole('navigation', { name: 'Page editing' });
  await nav.getByRole('button', { name: /Revisions/ }).click();
  const history = host.locator('.editor-revisions-canvas__content').frameLocator('iframe[name="editor-canvas"]');
  await expect(history.locator('header')).toHaveText('Site navigation');
  await expect(history.locator('.slide').first()).toHaveCSS('color', 'rgb(17, 119, 68)');
  await expect(history.getByText('Edited mission', { exact: true })).toHaveCSS('color', 'rgb(17, 119, 68)', { timeout: 30000 });
  await host.getByRole('button', { name: 'Exit', exact: true }).click();
  await expect(canvas.locator('.slide').first()).toHaveCSS('color', 'rgb(17, 119, 68)');
  await nav.getByRole('button', { name: 'Create page from this' }).click();
  const dialog = host.getByRole('dialog');
  const title = dialog.getByRole('textbox', { name: 'Page title' });
  await title.click();
  await title.fill('Another deck');
  await expect(title).toHaveValue('Another deck');
  await dialog.getByRole('button', { name: 'Create draft' }).click();
  const link = dialog.getByRole('link', { name: 'Open draft in a new tab' });
  const popup = page.context().waitForEvent('page');
  await link.click();
  const draft = await popup;
  const draftCanvas = draft.frameLocator('iframe[name="editor-canvas"]');
  await expect(draftCanvas.getByText('Another deck', { exact: true })).toBeVisible({ timeout: 30000 });
  await expect(draftCanvas.locator('header')).toHaveText('Site navigation');
  await expect(draftCanvas.locator('footer')).toHaveText('Site footer');
  await expect(draftCanvas.locator('.slide')).toHaveText(['Opening', 'Edited mission', 'New slide'], { timeout: 30000 });
  await expect(draft.getByRole('button', { name: 'Publish', exact: true }).first()).toBeVisible();
  await draft.close();
  await nav.getByRole('button', { name: 'Back to page' }).click();
  await expect(page.getByText('Edited mission', { exact: true })).toBeVisible();
  await expect(page.getByText('New slide', { exact: true })).toBeVisible();
  await expect(page).toHaveURL(url + '/about/?section=slides');
  await expect(page.getByText('New paragraph.', { exact: true })).toBeVisible();

  await page.goto(url + '/deck/');
  await page.getByText('Conclusion', { exact: true }).evaluate((node) => node.closest('.slide').scrollIntoView());
  await edit.click();
  await expect(action('Focus slide')).toHaveAttribute('aria-pressed', 'true', { timeout: 30000 });
  await expect(canvas.locator('.slide:visible')).toHaveText(['Conclusion']);
  await expect(action('Next slide')).toBeDisabled();
  await page.setViewportSize({ width: 800, height: 900 });
  await expect(action('Save').first()).toBeInViewport({ ratio: 1 });
  await action('Toggle List View').click();
  const tree = host.getByRole('treegrid');
  await expect(tree.getByText('Conclusion', { exact: true })).toHaveCSS('color', 'rgb(20, 20, 20)');
  await tree.getByText('Intro', { exact: true }).click();
  await expect(canvas.locator('.slide:visible')).toHaveText(['Intro']);
  await action('Toggle List View').click();
  const mode = action('Editing mode');
  const library = action('Component library');
  await expect(mode).toBeInViewport({ ratio: 1 });
  await expect(library).toBeInViewport({ ratio: 1 });
  const switchTo = async (name) => {
    await mode.click();
    await host.getByRole('menuitemradio', { name, exact: true }).click();
    await expect(canvas.locator('body')).toHaveAttribute('data-sp-editor-mode', name.toLowerCase());
  };
  await switchTo('Content');
  await expect(placement).toBeHidden();
  await expect(action('Duplicate slide')).toBeHidden();
  const intro = canvas.getByText('Intro', { exact: true });
  await intro.click();
  await expect(intro).toHaveAttribute('contenteditable', /true|plaintext-only/);
  await page.keyboard.press('Escape');
  await switchTo('Design');
  await expect(action('Duplicate slide')).toBeVisible();
  await library.click();
  const components = host.getByRole('dialog', { name: 'Component library' });
  const sample = components.frameLocator('iframe').locator('.slide');
  await expect(sample).toHaveText('Intro');
  await expect(sample).toHaveCSS('color', 'rgb(17, 119, 68)');
  await components.getByRole('button', { name: 'Insert Deck Slide' }).click();
  await expect(canvas.locator('.slide')).toHaveText(['Intro', 'Intro', 'Conclusion']);
  await expect(action('Toggle List View')).toHaveText('2 / 3');
  await action('Undo').first().click();
  await expect(canvas.locator('.slide')).toHaveText(['Intro', 'Conclusion']);

  // The dialog closes before the page reloads. Edit can still belong to the old document.
  const deckReload = page.waitForEvent('load');
  await nav.getByRole('button', { name: 'Back to page' }).click();
  await deckReload;
  await expect(edit).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 720 });

  await page.goto(url + '/grid/');
  await page.getByRole('link', { name: 'Edit', exact: true }).click();
  await canvas.getByText('Grid child', { exact: true }).click();
  await placement.click();
  await host.getByRole('menuitem', { name: /Parent/ }).click();
  await expect(canvas.locator('.wp-block-group.is-selected')).toBeVisible();
  const manual = host.getByRole('radio', { name: 'Manual', exact: true });
  await expect(manual).toBeVisible();
  await manual.click();
  await expect(manual).toHaveAttribute('aria-checked', 'true');
  await expect(canvas.getByText('Grid child', { exact: true })).toBeVisible();
  const rows = host.getByRole('spinbutton', { name: 'Rows', exact: true });
  await expect(rows).toHaveValue('1');
  await rows.fill('2');
  await rows.press('Enter');
  await expect(rows).toHaveValue('2');
  await host.getByRole('button', { name: 'Save', exact: true }).first().click();
  await host.getByText('updated.', { exact: false }).first().waitFor();

  // Textless blocks are still valid neighbors inside a focused section.
  const between = canvas.getByText('Between blocks', { exact: true });
  await between.click();
  await focus.click();
  await expect(canvas.getByText('Grid child', { exact: true })).toBeHidden();
  await between.click();
  await page.keyboard.press('Home');
  await page.keyboard.press('Backspace');
  await expect(canvas.locator('[data-type="core/separator"].is-selected')).toBeVisible();
  await between.click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Delete');
  await expect(canvas.locator('.is-selected img[alt="After text"]')).toBeVisible();
  await expect(between).toBeVisible();
  await expect(canvas.getByText('Next section', { exact: true })).toBeHidden();
  await action('Next section').click();
  await expect(canvas.getByText('Next section', { exact: true })).toBeVisible();

  const sync = (mode) => execFileSync(compiler, ['sync', app, '--site', url, mode, '--json'], {
    cwd: root, env: { ...process.env, SP_APP_PASSWORD: users.admin.appPassword },
  });
  sync('--no-commit');
  const deck = await readFile(join(app, 'sp/app/about/page.md'), 'utf8');
  assert.match(deck, /Edited mission/);
  assert.match(deck, /New slide/);
  assert.match(deck, /New paragraph/);
  assert.doesNotMatch(deck, /Site navigation|Site footer/);
  const grid = await readFile(join(app, 'sp/app/grid/page.md'), 'utf8');
  assert.match(grid, /"isManualPlacement":\s*true/);
  assert.match(grid, /"rowCount":\s*2/);
  sync('--check');

  // A stale launch opens the ordinary document editor. Keep the dialog's own exit available.
  const exit = page.getByRole('button', { name: 'Back to page', exact: true });
  await expect(exit).toBeHidden();
  await page.locator('iframe[title="Edit page"]').evaluate((frame) => {
    const url = new URL(frame.src);
    url.searchParams.set('return', '/about/');
    frame.src = url.href;
  });
  await expect(host.getByRole('navigation', { name: 'Page editing' })).toBeVisible();
  await expect(exit).toBeVisible();
  await exit.click();
  await expect(page.getByRole('link', { name: 'Edit', exact: true })).toBeVisible();

  const headers = { Authorization: 'Basic ' + Buffer.from(users.admin.appPassword).toString('base64') };
  const upload = await fetch(url + '/wp-json/wp/v2/media?alt_text=New%20cover', {
    method: 'POST',
    headers: { ...headers, 'Content-Disposition': 'attachment; filename="replacement.png"', 'Content-Type': 'image/png' },
    body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64'),
  });
  assert.equal(upload.status, 201);
  const media = await upload.json();
  async function createPost(data) {
    const created = await fetch(url + '/wp-json/wp/v2/posts', {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    assert.equal(created.status, 201);
    return created.json();
  }
  async function pickImage(editor) {
    const library = editor.getByRole('dialog', { name: 'Media Library' });
    await library.getByRole('option', { name: /replacement/i }).click();
    await library.getByRole('button', { name: 'Select', exact: true }).click();
  }

  await t.test('edit the post title and cover in the layout without changing the body', async () => {
    const meta = { byline: 'Editor', image: { src: '/wp-includes/images/blank.gif', alt: 'Original cover', width: 40, height: 20 } };
    const body = '<!-- wp:paragraph -->\n<p>Article body</p>\n<!-- /wp:paragraph -->';
    const post = await createPost({ title: 'Field notes', slug: 'field-notes', status: 'publish', content: body, meta });
    await page.goto(url + '/blog/field-notes/');
    await expect(page.getByAltText('Original cover')).toBeVisible();
    await edit.click();
    const title = canvas.locator('h1');
    await expect(canvas.locator('time')).toHaveText('Today', { timeout: 30000 });
    await expect(canvas.getByText('Editor Today')).toBeVisible();
    await expect(canvas.locator('header a')).not.toHaveAttribute('href');
    await expect(canvas.locator('footer')).toHaveText('Site footer');
    await expect(title).toHaveText('Field notes');
    await expect(title).toHaveAttribute('contenteditable', 'true');
    const replace = canvas.getByRole('button', { name: 'Replace image' });
    await expect(replace).toBeVisible();
    await expect(canvas.locator('h1, time, img, .is-root-container p')).toHaveText(['Field notes', 'Today', '', 'Article body']);
    await title.fill('Updated notes');
    // At phone widths the full editor must still receive clicks above the list view.
    await page.setViewportSize({ width: 390, height: 844 });
    await replace.click();
    await pickImage(host);
    await expect(canvas.locator('img')).toHaveAttribute('src', media.source_url);
    await page.setViewportSize({ width: 1280, height: 720 });
    await canvas.getByRole('button', { name: 'Add image' }).click();
    await pickImage(host);
    await expect(replace.getByAltText('New cover')).toHaveCount(2);
    await action('Save').first().click();
    await host.getByText('updated.', { exact: false }).first().waitFor();
    await styles.click();
    await expect(replace).toHaveCount(0);
    await styles.click();
    await expect(replace.getByAltText('New cover').first()).toHaveAttribute('src', media.source_url);
    await nav.getByRole('button', { name: 'Back to page' }).click();
    await expect(page.locator('h1')).toHaveText('Updated notes');
    await expect(page.getByAltText('New cover')).toHaveAttribute('src', media.source_url);
    const saved = await fetch(url + '/wp-json/wp/v2/posts/' + post.id + '?context=edit', { headers });
    assert.equal(saved.status, 200);
    const record = await saved.json();
    assert.deepEqual(record.meta.image, { src: media.source_url, alt: 'New cover', width: 1, height: 1 });
    assert.equal(record.meta.thumbnail, media.id);
    assert.equal(record.meta.byline, meta.byline);
    assert.equal(record.content.raw, post.content.raw);
  });

  await t.test('a slugless draft uses its own post layout before publication', async () => {
    const post = await createPost({
      title: 'New field notes', status: 'draft', meta: { byline: 'Draft author' },
      content: '<!-- wp:paragraph -->\n<p>Draft body</p>\n<!-- /wp:paragraph -->',
    });
    assert.equal(post.slug, '');
    await page.goto(url + '/wp-admin/new/collections/posts/' + post.id);
    const editor = page.frameLocator('iframe[name="editor-canvas"]');
    await expect(editor.locator('header a')).toHaveText('Site navigation', { timeout: 30000 });
    await expect(editor.getByText('Draft author Today')).toBeVisible();
    await expect(editor.locator('footer')).toHaveText('Site footer');
    await expect(editor.locator('h1')).toHaveText('New field notes');
    const title = editor.getByRole('textbox', { name: 'Add title', exact: true });
    await title.fill('Unpublished notes');
    await editor.getByText('Draft body', { exact: true }).fill('Unpublished body');
    await editor.getByRole('button', { name: 'Add image' }).first().click();
    await pickImage(page);
    await expect(editor.getByAltText('New cover')).toHaveAttribute('src', media.source_url);
    const saved = page.waitForResponse(response =>
      new URL(response.url()).pathname.endsWith('/wp/v2/posts/' + post.id) &&
      ['POST', 'PUT'].includes(response.request().method()));
    await page.getByRole('button', { name: 'Save draft', exact: true }).click();
    assert.equal((await saved).status(), 200);
    const postUrl = url + '/wp-json/wp/v2/posts/' + post.id;
    const persisted = await fetch(postUrl + '?context=edit', { headers });
    assert.equal(persisted.status, 200);
    const record = await persisted.json();
    assert.equal(record.status, 'draft');
    assert.equal(record.title.raw, 'Unpublished notes');
    assert.match(record.content.raw, /Unpublished body/);
    assert.equal(record.meta.image.src, media.source_url);
    assert.equal(record.meta.byline, 'Draft author');
    assert.equal((await fetch(postUrl)).status, 404);
    assert.equal((await fetch(url + '/wp-json/spacepress-admin/v1/page-canvas/' + post.id)).status, 401);
  });

  await t.test('a draft sharing a slug with a published post keeps its own byline', async () => {
    // Core's REST endpoint suffixes duplicate slugs even on drafts. The collection API lets WordPress keep one.
    const created = await fetch(url + '/wp-json/spacepress/v1/posts', {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Private notes', slug: 'field-notes', status: 'draft', byline: 'Another author' }),
    });
    assert.equal(created.status, 201);
    const { data: draft } = await created.json();
    assert.equal(draft.slug, 'field-notes');
    assert.equal(draft.status, 'draft');
    await page.goto(url + '/wp-admin/new/collections/posts/' + draft.id);
    const editor = page.frameLocator('iframe[name="editor-canvas"]');
    await expect(editor.getByText('Another author Today')).toBeVisible({ timeout: 30000 });
    await expect(editor.locator('h1')).toHaveText('Private notes');
    const published = await fetch(url + '/blog/field-notes/', { redirect: 'manual' });
    assert.equal(published.status, 200);
    const html = await published.text();
    assert.match(html, /Updated notes/);
    assert.doesNotMatch(html, /Another author|Private notes/);
  });

  await t.test('New Post opens a blank Gutenberg title and cover inside the post layout', async () => {
    await page.goto(url + '/wp-admin/new/collections/posts');
    await page.getByRole('button', { name: 'New Post', exact: true }).click();
    const editor = page.frameLocator('iframe[name="editor-canvas"]');
    await expect(editor.locator('header a')).toHaveText('Site navigation', { timeout: 30000 });
    const title = editor.getByRole('textbox', { name: 'Add title', exact: true });
    await expect(title).toHaveText('');
    await expect(title).toBeEditable();
    await expect(editor.getByRole('button', { name: 'Add image' }).first()).toBeVisible();
    await expect(editor.locator('footer')).toHaveText('Site footer');
    const styles = await editor.locator('head link[rel="stylesheet"][href*="spacepress-app-"]').first().elementHandle();
    await title.fill('First save');
    await page.getByRole('button', { name: 'Save draft', exact: true }).click();
    await expect(editor.getByText('First save Today')).toBeVisible({ timeout: 15000 });
    await expect(title).toHaveText('First save');
    assert.equal(await styles.evaluate(sheet => sheet.isConnected), true, 'the saved layout keeps its loaded stylesheet');
  });
});
