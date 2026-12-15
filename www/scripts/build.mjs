// Builds what the SpacePress site (www/) needs beside its hand-written source:
//
//   sp/data/sources.ts      source listings for the guide and homepage (scripts/sources.mjs)
//   public/site.js             navigation and widget loader
//   public/interactive-*.js    editors and <sp-play>
//   public/trees-*.js          lazy file trees
//   public/play-data-*.js      one module per Playground example
//   public/highlight-worker-*.js   syntax highlighting for files and diffs
//   public/compiler-worker-*.js   shared background compiler
//   public/compiler.wasm       the compiler built for the browser
//   public/play-data-v2.json   the apps the playground can load (scripts/run-data.ts)
//   public/play-data.json      the text-only catalog for older tabs
//   public/playground-plugins/ SpacePress's shared plugins as zips, for "Run in WordPress"
//
// All of it is git-ignored. Run `bun scripts/build.mjs` after changing browser/, examples/ or the homepage demo components;
// `spacepress dev` rebuilds the pages itself. Build the compiler wasm and showcase zips first
// with `npm run wasm && npm run showcase` in www/.
import { readFileSync, writeFileSync, statSync, mkdirSync, copyFileSync, existsSync, readdirSync, rmSync, renameSync } from "node:fs";
import { join, relative, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { writeHashedModule, writeSplitCatalog } from "./catalog.mjs";
import { generateAiAssets } from "./generate-ai-assets.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const site = join(here, "..");
const out = join(site, "public");
const buildDir = join(site, ".build");
const wasm = join(buildDir, "compiler.wasm");
const zips = join(buildDir, "files", "plugins");
if (!existsSync(wasm) || !existsSync(zips)) throw new Error("www/.build has no compiler.wasm or files/plugins; run `npm run build` in www/");
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "playground-plugins"), { recursive: true });

const sources = Bun.spawnSync(["node", join(here, "sources.mjs")]);
if (sources.exitCode !== 0) throw new Error(`sources.mjs failed:\n${sources.stderr.toString()}`);

// Bun 1.3 links local dependencies back to their source tree. Stage this package's
// current files inside node_modules so both the native and browser compilers can read them.
const docsSource = join(site, "..", "packages", "docs");
const docsPackage = join(site, "node_modules", "@spacepress", "docs");
const packageFiles = ["package.json"];
for (const entry of readdirSync(join(docsSource, "src"), { recursive: true, withFileTypes: true })) {
  if (entry.isFile()) packageFiles.push(relative(docsSource, join(entry.parentPath, entry.name)));
}
for (const file of packageFiles) {
  const target = join(docsPackage, file);
  mkdirSync(dirname(target), { recursive: true });
  const temporary = `${target}.copy-${process.pid}`;
  copyFileSync(join(docsSource, file), temporary);
  renameSync(temporary, target);
}

const aiStats = await generateAiAssets();
const runData = Bun.spawnSync(["node", join(here, "run-data.ts"), join(out, "play-data.json")], { cwd: site });
if (runData.exitCode !== 0) throw new Error(`run-data.ts failed:\n${runData.stderr.toString()}`);
writeFileSync(join(out, "play-data-v2.json"), runData.stdout);
const playIndex = writeSplitCatalog(out, runData.stdout);
copyFileSync(wasm, join(out, "compiler.wasm"));
const mono = join(site, "node_modules", "@fontsource-variable", "jetbrains-mono");
const monoFile = "jetbrains-mono-latin-wght-normal.woff2";
mkdirSync(join(out, "fonts"), { recursive: true });
copyFileSync(join(mono, "files", monoFile), join(out, "fonts", monoFile));
for (const slug of ["spacepress-runtime", "spacepress-identity", "spacepress-admin"]) copyFileSync(join(zips, `${slug}.zip`), join(out, "playground-plugins", `${slug}.zip`));

// One file for all interactive widgets. The highlighter ships 240 grammars and 70 themes, each behind its own
// `import()`; under `spacepress dev` every file costs a WordPress request, and 28 of them delayed the
// code panes. So only the grammars these apps and their build output use, and their themes, are
// kept, and without `splitting` Bun puts them in the same file. Any other language is shown as
// plain text by the library.
const keep = {
  "@shikijs/langs": ["typescript", "tsx", "javascript", "jsx", "json", "css", "sql", "php", "html", "xml", "markdown", "yaml", "shellscript"],
  "@pierre/theme": ["pierre-dark", "pierre-light"],
  "@shikijs/themes": ["github-dark-default"],
  "@pierre/highlights/themes": [],
};
// The library can also highlight with a second engine (oniguruma as 600 KB of wasm) and a second
// highlighter; this site asks for neither, so they are left out too.
const unused = ['import("shiki/wasm")', 'import("shiki/engine/oniguruma")', 'import("./backends/highlights.js")'];
const missing = (name) => `Promise.reject(new Error(${JSON.stringify(`${name} is not in this build`)}))`;
const onlyKept = {
  name: "only-kept-grammars",
  setup(build) {
    // The worker receives grammars from the UI bundle. Skip the duplicate
    // theme and language catalogs and the two engines that the site does not use.
    build.onLoad({ filter: /diffs\/dist\/worker\/.*\.js$/ }, (args) => {
      const contents = readFileSync(args.path, "utf8").replace(
        /import\("(?:\.\/highlights-[^"]+\.js|@pierre\/(?:theming\/themes|highlights\/themes\/loader)|shiki\/(?:langs|wasm|engine\/oniguruma))"\)/g,
        (request) => missing(request.slice(8, -2)),
      );
      return { loader: "js", contents };
    });
    build.onLoad({ filter: /(shiki\/dist\/langs-bundle-full[^/]*\.mjs|@pierre\/theming\/dist\/collections\/(pierre|shiki)\.js|@pierre\/highlights\/dist\/themes\/loader\.js|@pierre\/diffs\/dist\/highlighter\/(backends\/shiki|shared_highlighter)\.js)$/ }, (args) => {
      let contents = readFileSync(args.path, "utf8").replace(/import\("(@shikijs\/langs|@shikijs\/themes|@pierre\/theme|@pierre\/highlights\/themes)\/([^"]+)"\)/g, (whole, pkg, name) => keep[pkg].includes(name) ? whole : missing(name));
      for (const call of unused) contents = contents.replaceAll(call, missing(call.slice(8, -2)));
      return { loader: "js", contents };
    });
  },
};
async function script(name, define) {
  const bundle = await Bun.build({
    entrypoints: [join(site, "browser", name)],
    minify: true,
    target: "browser",
    format: "esm",
    plugins: [onlyKept],
    define,
  });
  if (!bundle.success) throw new AggregateError(bundle.logs, `${name} did not bundle`);
  if (bundle.outputs.length !== 1) throw new Error(`${name} came out as ${bundle.outputs.length} files, expected one`);
  return bundle.outputs[0].text();
}
const highlightWorker = writeHashedModule(out, "highlight-worker", await script("highlight-worker.js", { __DIFFS_WORKER__: "true" }));
const compilerWorker = writeHashedModule(out, "compiler-worker", await script("compiler-worker.js", {}));
const trees = writeHashedModule(out, "trees", await script("trees.js", {}));
const interactive = writeHashedModule(out, "interactive", await script("interactive.js", {
  SP_PLAY_INDEX: JSON.stringify(playIndex),
  SP_TREES: JSON.stringify(trees),
  SP_HIGHLIGHT_WORKER: JSON.stringify(highlightWorker),
  SP_COMPILER_WORKER: JSON.stringify(compilerWorker),
}));
writeFileSync(join(out, "site.js"), await script("site.js", {
  SP_INTERACTIVE: JSON.stringify(interactive),
}));

const libraries = [
  "@pierre/diffs", "@pierre/trees", "@pierre/theme", "@pierre/theming", "@pierre/patches", "@pierre/highlights",
];
const notice = libraries.map((pkg) => {
  const dir = join(site, "node_modules", pkg);
  const version = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).version;
  const license = existsSync(join(dir, "LICENSE.md")) ? "LICENSE.md" : "LICENSE";
  const parts = [`${pkg} ${version}`, readFileSync(join(dir, license), "utf8")];
  // Pierre ships third-party artwork and derived code attributions separately.
  const attribution = join(dir, "NOTICE.md");
  if (existsSync(attribution)) parts.push(readFileSync(attribution, "utf8"));
  return parts.join("\n\n");
}).join("\n\n----------------------------------------\n\n");
const wapuu = "Wapuu © Kazuko Kaneuchi, GPL-2.0-or-later\nhttps://github.com/jawordpressorg/wapuu\n\n" +
  "SpacePress astronaut, site logo and pixel art rocket badge adapted from Wapuu, 2026-12-12. WordPress logo from WordPress core.\n" +
  "Blender source: https://github.com/spacefast/spacepress/blob/main/www/art/spacepress-wapuu.blend\n\n" +
  readFileSync(join(site, "..", "licenses", "GPL-2.0-or-later.txt"), "utf8");
const fontLicense = readFileSync(join(mono, "LICENSE"), "utf8");
writeFileSync(join(out, "third-party-licenses.txt"), `Libraries included in site.js, ${interactive} and ${trees}\n\n${notice}\n\nJetBrains Mono\n\n${fontLicense}\n\n${wapuu}\n`);

console.log(`   generated llms.txt, llms-full.txt, search-index.json (${aiStats.searchItems} items), and ${aiStats.docs + aiStats.posts + 3} markdown twins`);

const catalogFiles = Object.values(playIndex.examples).map(({ file }) => join(out, file));
const kb = (f) => `${String(Math.round(statSync(f).size / 1024)).padStart(7)} KB  ${relative(site, f)}`;
for (const f of [join(site, "sp", "data", "sources.ts"), join(out, "site.js"), join(out, interactive), join(out, compilerWorker), join(out, highlightWorker), join(out, trees), ...catalogFiles, join(out, "play-data-v2.json"), join(out, "compiler.wasm"), join(out, "llms.txt"), join(out, "search-index.json")]) console.log(kb(f));
