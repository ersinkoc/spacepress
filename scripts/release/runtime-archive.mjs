// Packages the GPL-2.0-or-later WordPress PHP runtime plugins into a deterministic,
// versioned, SHA-256-pinned archive (`spacepress-runtime-v<version>.tar.gz` + `.sha256`),
// separate from the MIT-licensed Rust compiler binary.
//
//   node scripts/release/runtime-archive.mjs <output-directory> <source-revision> [--working-tree]
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, open, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join, posix, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { gzipSync } from 'node:zlib';
import { releaseVersion, root } from './version.mjs';

const exec = promisify(execFile);

/** Top-level directories under `runtime/` that belong to the GPL-2.0-or-later PHP runtime. */
export const RUNTIME_DIRS = Object.freeze([
  'SpacePress',
  'admin',
  'identity',
  'spacepress-plugin',
  'wp-plugin',
]);

export function runtimeAssetName({ version }) {
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
    throw new Error(`Invalid SpacePress release version: ${version}`);
  }
  return `spacepress-runtime-v${version}.tar.gz`;
}

const NOTICE_FILE = /^(?:LICEN[CS]E|COPYING|NOTICE|COPYRIGHT|AUTHORS)(?:[.-].*)?$/i;

/** Matches `src/runtime_assets.rs::should_skip` identically so archive & checkout produce the same tree. */
export function shouldSkip(relPosix, name) {
  const vendor = relPosix.split('/').includes('vendor-prefixed');
  if (name.startsWith('.') && name !== '.manifest.json') return true;
  if ([
    'vendor',
    'node_modules',
    'apps',
    'upstream-metadata',
    'upstream-inventory.json',
    'composer.json',
    'composer.lock',
    'vendor.sh',
    'vendor-metadata.php',
  ].includes(name)) return true;
  if (vendor && (/^(?:tests|docs)$/i.test(name) || (/\.md$/i.test(name) && !NOTICE_FILE.test(name)))) return true;
  return false;
}

export async function collectFiles(dir, prefix, out, tracked = null) {
  const entries = (await readdir(dir, { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (shouldSkip(rel, entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isSymbolicLink()) {
      if (tracked && !tracked.files.has(rel) && !tracked.dirs.has(rel)) continue;
      throw new Error(`Refusing symlink in runtime tree: ${rel}`);
    }
    if (entry.isDirectory()) {
      if (tracked && !tracked.dirs.has(rel)) continue;
      await collectFiles(full, rel, out, tracked);
    } else if (entry.isFile()) {
      if (tracked && !tracked.files.has(rel)) continue;
      out.push({ path: rel, data: await readFile(full) });
    }
  }
}

function tarHeader(name, size, typeflag = '0') {
  const header = Buffer.alloc(512, 0);
  const nameBytes = Buffer.from(name, 'utf8');
  nameBytes.copy(header, 0, 0, Math.min(nameBytes.length, 99));
  header.write('0000644\0', 100, 'ascii');
  header.write('0000000\0', 108, 'ascii');
  header.write('0000000\0', 116, 'ascii');
  header.write(`${size.toString(8).padStart(11, '0')}\0`, 124, 'ascii');
  header.write('00000000000\0', 136, 'ascii');
  header.write('        ', 148, 'ascii');
  header[156] = typeflag.charCodeAt(0);
  header.write('ustar\0', 257, 'ascii');
  header.write('00', 263, 'ascii');
  let sum = 0;
  for (let i = 0; i < 512; i++) sum += header[i];
  header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'ascii');
  return header;
}

function paxRecord(key, value) {
  const body = ` ${key}=${value}\n`;
  let len = Buffer.byteLength(body) + 1;
  while (true) {
    const record = `${len}${body}`;
    const actual = Buffer.byteLength(record);
    if (actual === len) return Buffer.from(record, 'utf8');
    len = actual;
  }
}

function pad512(buf) {
  const rem = buf.length % 512;
  return rem === 0 ? buf : Buffer.concat([buf, Buffer.alloc(512 - rem, 0)]);
}

/** Deterministic POSIX ustar + PAX tar.gz archive (identical bytes across OSes and runs). */
function buildDeterministicTarGz(entries) {
  const sorted = [...entries].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const chunks = [];
  for (const entry of sorted) {
    const normalized = posix.normalize(entry.path);
    if (normalized.startsWith('/') || normalized.startsWith('../') || normalized.includes('/../')) {
      throw new Error(`Unsafe archive path: ${entry.path}`);
    }
    if (Buffer.byteLength(normalized, 'utf8') > 99) {
      const pax = paxRecord('path', normalized);
      chunks.push(tarHeader('PaxHeader', pax.length, 'x'), pad512(pax));
    }
    chunks.push(tarHeader(normalized, entry.data.length, '0'), pad512(entry.data));
  }
  chunks.push(Buffer.alloc(1024, 0));
  const gz = gzipSync(Buffer.concat(chunks), { level: 9 });
  // Zero the OS byte (offset 9) and mtime (offsets 4..8) in the gzip header for cross-OS determinism.
  gz[4] = 0;
  gz[5] = 0;
  gz[6] = 0;
  gz[7] = 0;
  gz[9] = 255;
  return gz;
}

export async function runtimeArchive({ output, revision, workingTree = false }) {
  const version = await releaseVersion();
  if (!/^[0-9a-f]{40}$/.test(revision)) throw new Error('Supply the exact 40-character Git source revision.');
  const repoDir = fileURLToPath(root);
  const observed = (await exec('git', ['rev-parse', 'HEAD'], { cwd: repoDir })).stdout.trim();
  if (observed !== revision) throw new Error('Source revision differs from the observed checkout HEAD.');

  const sourceInputs = [...RUNTIME_DIRS.map((d) => `runtime/${d}`), 'LICENSING.md', 'licenses/GPL-2.0-or-later.txt'];
  const untracked = (await exec('git', ['ls-files', '--others', '--exclude-standard', '--', ...sourceInputs], { cwd: repoDir })).stdout.trim();
  if (untracked && !workingTree) {
    throw new Error('Uncommitted runtime source files exist; commit the release sources or use --working-tree only for a local test archive.');
  }
  try {
    await exec('git', ['diff', '--quiet', 'HEAD', '--', ...sourceInputs], { cwd: repoDir });
  } catch (error) {
    if (error.code !== 1 || !workingTree) {
      throw new Error('Runtime sources differ from HEAD. Commit the release sources first; --working-tree is only for explicitly labelled local test artifacts.');
    }
  }

  const name = runtimeAssetName({ version });
  let tracked = null;
  if (!workingTree) {
    const { stdout } = await exec(
      'git',
      ['ls-files', '-z', '--', ...RUNTIME_DIRS.map((d) => `runtime/${d}`)],
      { cwd: repoDir, maxBuffer: 64 * 1024 * 1024 },
    );
    const files = new Set();
    const dirs = new Set();
    for (const raw of stdout.split('\0')) {
      if (!raw) continue;
      const rel = raw.replace(/^runtime\//, '');
      files.add(rel);
      const parts = rel.split('/');
      for (let i = 1; i < parts.length; i += 1) {
        dirs.add(parts.slice(0, i).join('/'));
      }
    }
    tracked = { files, dirs };
  }

  await mkdir(output, { recursive: true });
  const destination = join(output, name);
  const reserve = await open(destination, 'wx');
  try {
    await reserve.close();
    const entries = [];
    for (const dir of RUNTIME_DIRS) {
      await collectFiles(join(repoDir, 'runtime', dir), dir, entries, tracked);
    }
    for (const file of ['LICENSING.md', 'licenses/GPL-2.0-or-later.txt']) {
      entries.push({ path: file, data: await readFile(join(repoDir, file)) });
    }
    entries.push({
      path: 'SOURCE.json',
      data: Buffer.from(
        JSON.stringify({
          version,
          revision,
          sourceKind: workingTree ? 'local-working-tree-test' : 'git-commit',
          source: `https://github.com/spacefast/spacepress/tree/${revision}`,
          license: 'GPL-2.0-or-later',
          licenses: 'This archive contains the GPL-2.0-or-later WordPress PHP runtime plugins for SpacePress, distributed separately from the MIT-licensed CLI compiler binary. See LICENSING.md and licenses/GPL-2.0-or-later.txt.',
        }, null, 2) + '\n',
        'utf8',
      ),
    });

    const tarGz = buildDeterministicTarGz(entries);
    await writeFile(destination, tarGz);
    const sha256 = createHash('sha256').update(tarGz).digest('hex');
    await writeFile(`${destination}.sha256`, `${sha256}  ${name}\n`, { flag: 'wx' });
    return { name, sha256, version, revision };
  } catch (error) {
    await rm(destination, { force: true });
    throw error;
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [output, revision, mode] = process.argv.slice(2);
  if (!output || !revision) {
    throw new Error('Usage: node scripts/release/runtime-archive.mjs <output-directory> <source-revision> [--working-tree]');
  }
  if (mode && mode !== '--working-tree') throw new Error('Unknown archive option.');
  process.stdout.write(
    JSON.stringify(await runtimeArchive({ output: resolve(output), revision, workingTree: mode === '--working-tree' })) + '\n',
  );
}
