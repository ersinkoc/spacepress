import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { assetName, releaseTargets } from '../../packages/cli/lib/release.mjs';
import { writeCompilerAssets } from './compiler-assets.mjs';
import { runtimeAssetName } from './runtime-archive.mjs';
import { includeSourcePath, packageSourceZip } from './source-zip.mjs';
import { releaseVersion, root } from './version.mjs';

const repoRoot = fileURLToPath(root);

test('includeSourcePath keeps compiler/runtime inputs and drops site, docs, and composer vendor trees', () => {
  for (const included of [
    'Cargo.toml',
    'build.rs',
    'LICENSE',
    'LICENSING.md',
    'licenses/GPL-2.0-or-later.txt',
    'src/host.rs',
    'scripts/dev/studio-download.mjs',
    'packages/frontend/src/index.mjs',
    'packages/frontend/src/react-fields.mjs',
    'packages/frontend/package-lock.json',
    'packages/ui/src/index.mjs',
    'crates/oxc-browserslist/Cargo.toml',
    'types/spacepress/index.d.ts',
    'packages/client/src/index.d.ts',
    'types/node/index.d.ts',
    'types/node/fs/promises.d.ts',
    'types/node/package.json',
    'types/node/LICENSE',
    'types/undici-types/index.d.ts',
    'types/undici-types/package.json',
    'types/undici-types/LICENSE',
    'runtime/SpacePress/Wp/Plugin.php',
    'runtime/admin/.manifest.json',
    'tests/fixtures/platform.json',
    'examples/pantry/spacepress.config.ts',
  ]) {
    assert.equal(includeSourcePath(included), true, included);
  }
  for (const excluded of [
    'www/index.html',
    'docs/getting-started.md',
    'packages/cli/package.json',
    'packages/frontend/test/frontend.test.mjs',
    'packages/frontend/README.md',
    'packages/client/src/index.mjs',
    'types/spacepress/tests/commerce.ts',
    'runtime/vendor/autoload.php',
    'runtime/composer.json',
    'runtime/admin/.gitignore',
    'runtime/admin/upstream-inventory.json',
    'runtime/SpacePress/vendor-prefixed/pkg/README.md',
    'runtime/SpacePress/vendor-prefixed/pkg/tests/FooTest.php',
    'runtime/client/index.test.ts',
    'runtime/client/commerce.test.ts',
  ]) {
    assert.equal(includeSourcePath(excluded), false, excluded);
  }
});

test('packageSourceZip emits a deterministic, unzippable trimmed archive with SOURCE.json', async () => {
  const git = (...args) => execFileSync('git', ['-C', repoRoot, ...args], { encoding: 'utf8' });
  const revision = git('rev-parse', 'HEAD').trim();
  const { version } = JSON.parse(git('show', `${revision}:packages/cli/package.json`));
  const dir = await mkdtemp(path.join(tmpdir(), 'spacepress-source-zip-test-'));
  try {
    const out1 = path.join(dir, 'run1');
    const out2 = path.join(dir, 'run2');
    const previousMask = process.umask(0o022);
    let first;
    let second;
    try {
      first = await packageSourceZip({ output: out1, revision });
      process.umask(0o077);
      second = await packageSourceZip({ output: out2, revision });
    } finally {
      process.umask(previousMask);
    }

    assert.equal(first.sha256, second.sha256, 'archive bytes must be deterministic across umasks');
    assert.equal(first.fileCount, second.fileCount);
    assert.ok(first.fileCount > 100, `expected >100 files, got ${first.fileCount}`);

    execFileSync('unzip', ['-t', '-q', first.archivePath]);
    const zipInfo = execFileSync('unzip', ['-Z', first.archivePath, 'SOURCE.json'], {
      encoding: 'utf8',
    });
    assert.match(zipInfo, /^-rw-r--r--/);
    const extracted = path.join(dir, 'extracted');
    execFileSync('unzip', ['-q', first.archivePath, '-d', extracted]);

    const provenance = JSON.parse(await readFile(path.join(extracted, 'SOURCE.json'), 'utf8'));
    assert.deepEqual(provenance, {
      repository: 'spacefast/spacepress',
      revision,
      version,
      sourceKind: 'git-commit',
    });

    const manifest = await readFile(path.join(extracted, 'Cargo.toml'), 'utf8');
    assert.doesNotMatch(manifest, /^\[workspace\]$/m);
    assert.match(manifest, /^name = "spacepress"$/m);

    await readFile(path.join(extracted, 'src/host.rs'), 'utf8');
    await readFile(path.join(extracted, 'types/spacepress/stubs/app.mjs'), 'utf8');
    await readFile(path.join(extracted, 'scripts/dev/studio-download.mjs'), 'utf8');
    await readFile(path.join(extracted, 'runtime/SpacePress/Wp/Plugin.php'), 'utf8');
    const vendor = path.join(extracted, 'runtime/SpacePress/vendor-prefixed/wp-php-toolkit/markdown');
    await readFile(path.join(vendor, 'LICENSE.md'), 'utf8');
    await readFile(path.join(vendor, 'vendor-patched/nette/utils/license.md'), 'utf8');
    await assert.rejects(readFile(path.join(vendor, 'README.md'), 'utf8'), { code: 'ENOENT' });
    await assert.rejects(readFile(path.join(extracted, 'CONTRIBUTING.md'), 'utf8'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('packageSourceZip strips the workspace, normalizes file modes and rejects symlinks', async () => {
  const { chmod, mkdir, symlink } = await import('node:fs/promises');
  const dir = await mkdtemp(path.join(tmpdir(), 'spacepress-source-zip-git-'));
  try {
    const repo = path.join(dir, 'repo');
    await mkdir(path.join(repo, 'src'), { recursive: true });
    const pkg = '[package]\nname = "spacepress"\nversion = "0.3.2"\n\n';
    const workspace = '[workspace]\nmembers = [".", "migrate"]\nresolver = "2"\n\n';
    const dependencies = '[dependencies]\nserde = "1"\n';
    await writeFile(path.join(repo, 'Cargo.toml'), pkg + workspace + dependencies);
    await writeFile(path.join(repo, 'src/host.rs'), 'pub fn host() {}\n');
    await writeFile(path.join(repo, 'src/run.sh'), '#!/bin/sh\necho ok\n');
    await chmod(path.join(repo, 'src/run.sh'), 0o755);
    const git = (args) =>
      execFileSync('git', ['-C', repo, ...args], {
        encoding: 'utf8',
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: 'Test',
          GIT_AUTHOR_EMAIL: 'test@example.com',
          GIT_COMMITTER_NAME: 'Test',
          GIT_COMMITTER_EMAIL: 'test@example.com',
        },
      });
    git(['init', '-q']);
    for (const dir of ['packages/cli', 'packages/create-spacepress']) {
      await mkdir(path.join(repo, dir), { recursive: true });
      await writeFile(path.join(repo, dir, 'package.json'), JSON.stringify({ version: '0.3.2' }));
    }
    git(['add', '.']);
    git(['commit', '-q', '-m', 'release manifests']);
    const cleanRev = git(['rev-parse', 'HEAD']).trim();
    await writeFile(path.join(repo, 'Cargo.toml'), (pkg + workspace + dependencies).replace('0.3.2', '0.3.3'));

    const cleanOut = path.join(dir, 'out-clean');
    const clean = await packageSourceZip({
      output: cleanOut,
      revision: cleanRev,
      checkout: repo,
    });
    assert.equal(clean.version, '0.3.2');
    const manifest = execFileSync('unzip', ['-p', clean.archivePath, 'Cargo.toml'], { encoding: 'utf8' });
    assert.equal(manifest, pkg + dependencies);
    const modes = execFileSync('unzip', ['-Z', clean.archivePath], { encoding: 'utf8' });
    assert.match(modes, /^-rwxr-xr-x.*src\/run\.sh$/m);
    assert.match(modes, /^-rw-r--r--.*src\/host\.rs$/m);
    assert.match(modes, /^-rw-r--r--.*SOURCE\.json$/m);

    await symlink('/etc/hosts', path.join(repo, 'src/link.rs'));
    git(['add', 'src/link.rs']);
    git(['commit', '-q', '-m', 'symlink']);
    const linkRev = git(['rev-parse', 'HEAD']).trim();

    await assert.rejects(
      packageSourceZip({
        output: path.join(dir, 'out-link'),
        revision: linkRev,
        checkout: repo,
        version: '0.3.2',
      }),
      /Refusing non-regular Git entry in source archive: src\/link\.rs \(120000 blob\)/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('compiler-assets.mjs requires spacepress-source.zip and records its checksum', async () => {
  const revision = 'a'.repeat(40);
  const version = await releaseVersion();
  const dir = await mkdtemp(path.join(tmpdir(), 'spacepress-compiler-assets-test-'));
  try {
    await writeFile(path.join(dir, 'spacepress.wasm'), 'wasm-bytes');
    for (const target of releaseTargets) {
      const name = assetName({ version, target });
      const bytes = Buffer.from(`archive-${target}`);
      const digest = createHash('sha256').update(bytes).digest('hex');
      await writeFile(path.join(dir, name), bytes);
      await writeFile(path.join(dir, `${name}.sha256`), `${digest}  ${name}\n`);
    }
    const runtimeName = runtimeAssetName({ version });
    const runtimeBytes = Buffer.from('runtime-archive-bytes');
    const runtimeDigest = createHash('sha256').update(runtimeBytes).digest('hex');
    await writeFile(path.join(dir, runtimeName), runtimeBytes);
    await writeFile(path.join(dir, `${runtimeName}.sha256`), `${runtimeDigest}  ${runtimeName}\n`);

    await assert.rejects(
      writeCompilerAssets(dir, revision, version),
      /Release assets missing: spacepress-source\.zip/,
    );

    const zipBytes = Buffer.from('source-zip-bytes');
    const zipHash = createHash('sha256').update(zipBytes).digest('hex');
    await writeFile(path.join(dir, 'spacepress-source.zip'), zipBytes);

    const manifest = await writeCompilerAssets(dir, revision, version);
    assert.equal(manifest.version, version);
    assert.equal(manifest.revision, revision);
    assert.equal(manifest.files['spacepress-source.zip'], zipHash);
    assert.equal(manifest.files[runtimeName], runtimeDigest);
    assert.equal(
      manifest.files['spacepress.wasm'],
      createHash('sha256').update('wasm-bytes').digest('hex'),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
