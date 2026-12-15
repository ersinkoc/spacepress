// Builds the trimmed, deterministic `spacepress-source.zip` archive attached to releases for
// downstream hosts that compile SpacePress as a Rust library crate alongside its PHP runtime.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { deflateRawSync } from 'node:zlib';
import { releaseVersion, root } from './version.mjs';

const REPOSITORY = 'spacefast/spacepress';
const DOS_TIME_1980 = 0x0000;
const DOS_DATE_1980 = 0x0021; // 1980-01-01
const UTF8_FLAG = 0x0800;
const MODE_FILE = 0o100644;
const MODE_EXEC = 0o100755;
const NOTICE_FILE = /^(?:LICEN[CS]E|COPYING|NOTICE|COPYRIGHT|AUTHORS)(?:[.-].*)?$/i;

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let bit = 0; bit < 8; bit++) {
    c = (c & 1) !== 0 ? (0xedb88320 ^ (c >>> 1)) >>> 0 : c >>> 1;
  }
  CRC_TABLE[i] = c;
}

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/** Exact file filter for the trimmed downstream compiler/runtime source archive. */
export function includeSourcePath(name) {
  if (
    ['Cargo.toml', 'build.rs', 'rustfmt.toml', 'LICENSING.md'].includes(name) ||
    /^LICENSE[^/]*$/.test(name) ||
    name.startsWith('src/') ||
    [
      'scripts/dev/studio.mjs',
      'scripts/dev/setup.php',
      'scripts/deploy/local.php',
      'scripts/dev/frontend.mjs',
      'scripts/dev/live.mjs',
      'scripts/dev/live-client.js',
      'scripts/dev/studio-download.mjs',
      // The frontend build the binary carries (src/frontend.rs).
      'packages/frontend/package.json',
      'packages/frontend/package-lock.json',
      'packages/frontend/src/index.mjs',
      'packages/frontend/src/react-fields.mjs',
      'packages/frontend/src/index.d.ts',
      'packages/frontend/bin/spacepress-frontend.mjs',
      'packages/frontend/LICENSE',
      'packages/ui/src/index.mjs',
      'types/spacepress/stubs/app.mjs',
    ].includes(name) ||
    name.startsWith('crates/oxc-browserslist/') ||
    // Declarations embedded by build.rs (`embed_editor_types`) for `spacepress check`.
    /^types\/spacepress\/[^/]+\.d\.ts$/.test(name) ||
    /^packages\/client\/src\/[^/]+\.d\.ts$/.test(name) ||
    (/^types\/(?:node|undici-types)\//.test(name) &&
      (name.endsWith('.d.ts') ||
        name === 'types/node/package.json' ||
        name === 'types/undici-types/package.json' ||
        name === 'types/node/LICENSE' ||
        name === 'types/undici-types/LICENSE')) ||
    name === 'tests/fixtures/sync-file-uid.json' ||
    name === 'tests/compatibility/registry.json' ||
    name === 'tests/fixtures/platform.json' ||
    name.startsWith('tests/fixtures/canon/') ||
    name.startsWith('tests/runtime-schema/') ||
    name.startsWith('tests/differential/language/') ||
    name.startsWith('examples/pantry/') ||
    name.startsWith('examples/kitchen-sink/') ||
    name.startsWith('examples/blog/') ||
    name.startsWith('licenses/')
  ) {
    return true;
  }
  if (!name.startsWith('runtime/')) return false;
  const parts = name.slice(8).split('/');
  if (parts[0] === 'client' && name.endsWith('.test.ts')) return false;
  return !parts.some(
    (part) =>
      (part.startsWith('.') && part !== '.manifest.json') ||
      [
        'vendor',
        'node_modules',
        'apps',
        'composer.json',
        'composer.lock',
        'vendor.sh',
        'vendor-metadata.php',
      ].includes(part) ||
      (parts.includes('vendor-prefixed') &&
        (['tests', 'docs'].includes(part.toLowerCase()) || (/\.md$/i.test(part) && !NOTICE_FILE.test(part)))),
  );
}

/** Remove the root `[workspace]` section so the crate can join a downstream Cargo workspace. */
function stripCargoWorkspace(manifest) {
  return manifest.replace(/^\[workspace\]\n(?:(?!\[)[^\n]*\n)*/m, '');
}

/** Build a deterministic classic ZIP archive from `{ name, data, mode }` entries. */
export function buildZip(entries) {
  const ordered = [...entries].sort((left, right) =>
    left.name < right.name ? -1 : left.name > right.name ? 1 : 0,
  );
  if (ordered.length > 0xffff) {
    throw new Error(`ZIP entry count exceeds classic ZIP limit: ${ordered.length}`);
  }
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of ordered) {
    const nameBytes = Buffer.from(entry.name, 'utf8');
    const raw = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data);
    const deflated = deflateRawSync(raw, { level: 9 });
    const useDeflate = deflated.length < raw.length;
    const payload = useDeflate ? deflated : raw;
    const method = useDeflate ? 8 : 0;
    const checksum = crc32(raw);
    const externalAttrs = (((entry.mode ?? MODE_FILE) & 0xffff) << 16) >>> 0;

    if (offset > 0xffffffff || raw.length > 0xffffffff || payload.length > 0xffffffff) {
      throw new Error(`ZIP entry exceeds classic ZIP 4 GiB limit: ${entry.name}`);
    }

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(UTF8_FLAG, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(DOS_TIME_1980, 10);
    local.writeUInt16LE(DOS_DATE_1980, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(payload.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBytes, payload);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE((3 << 8) | 20, 4); // UNIX + PKZIP 2.0
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(UTF8_FLAG, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(DOS_TIME_1980, 12);
    central.writeUInt16LE(DOS_DATE_1980, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(payload.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(externalAttrs, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBytes);

    offset += local.length + nameBytes.length + payload.length;
  }

  const centralDirectory = Buffer.concat(centralParts);
  if (offset > 0xffffffff || centralDirectory.length > 0xffffffff) {
    throw new Error('ZIP central directory exceeds classic ZIP 4 GiB limit.');
  }
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(ordered.length, 8);
  eocd.writeUInt16LE(ordered.length, 10);
  eocd.writeUInt32LE(centralDirectory.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirectory, eocd]);
}

function readGitBlobs(checkout, selected) {
  const input = `${selected.map((entry) => entry.object).join('\n')}\n`;
  const output = execFileSync('git', ['-C', checkout, 'cat-file', '--batch'], {
    input,
    maxBuffer: 256 * 1024 * 1024,
  });
  const blobs = new Array(selected.length);
  let cursor = 0;
  for (let i = 0; i < selected.length; i++) {
    const newline = output.indexOf(0x0a, cursor);
    if (newline === -1) {
      throw new Error(`Unexpected EOF reading Git blob for ${selected[i].name}.`);
    }
    const header = output.subarray(cursor, newline).toString('utf8');
    const [oid, type, sizeText] = header.split(' ');
    const size = Number(sizeText);
    if (oid !== selected[i].object || type !== 'blob' || !Number.isInteger(size) || size < 0) {
      throw new Error(`Unexpected Git cat-file header for ${selected[i].name}: ${header}`);
    }
    const start = newline + 1;
    const end = start + size;
    if (end + 1 > output.length || output[end] !== 0x0a) {
      throw new Error(`Truncated Git blob for ${selected[i].name}.`);
    }
    blobs[i] = output.subarray(start, end);
    cursor = end + 1;
  }
  if (cursor !== output.length) {
    throw new Error(`Unexpected trailing bytes from git cat-file (${output.length - cursor}).`);
  }
  return blobs;
}

export async function packageSourceZip({
  output,
  revision,
  repository = REPOSITORY,
  checkout = fileURLToPath(root),
  version,
}) {
  if (!output || !/^[a-f0-9]{40}$/.test(revision ?? '')) {
    throw new Error('Usage: source-zip.mjs <output-directory> <source-revision>');
  }
  const rawTree = execFileSync('git', ['-C', checkout, 'ls-tree', '-rz', revision], {
    encoding: 'utf8',
    maxBuffer: 128 * 1024 * 1024,
  });

  const selected = [];
  for (const record of rawTree.split('\0')) {
    if (!record) continue;
    const tab = record.indexOf('\t');
    if (tab === -1) throw new Error(`Malformed git ls-tree record: ${record}`);
    const name = record.slice(tab + 1);
    if (!includeSourcePath(name)) continue;
    const [gitMode, type, object] = record.slice(0, tab).split(' ');
    if (type !== 'blob' || (gitMode !== '100644' && gitMode !== '100755')) {
      throw new Error(`Refusing non-regular Git entry in source archive: ${name} (${gitMode} ${type})`);
    }
    selected.push({ name, object, mode: gitMode === '100755' ? MODE_EXEC : MODE_FILE });
  }

  if (!selected.some((entry) => entry.name === 'src/host.rs')) {
    throw new Error(`Revision ${revision} has no src/host.rs host entry.`);
  }

  const resolvedVersion = version ?? await releaseVersion(undefined, (file) => (
    execFileSync('git', ['-C', checkout, 'show', `${revision}:${file}`], { encoding: 'utf8' })
  ));
  const blobs = readGitBlobs(checkout, selected);
  const entries = selected.map((entry, index) => {
    const data =
      entry.name === 'Cargo.toml'
        ? Buffer.from(stripCargoWorkspace(blobs[index].toString('utf8')), 'utf8')
        : blobs[index];
    return { name: entry.name, data, mode: entry.mode };
  });

  const provenance = {
    repository,
    revision,
    version: resolvedVersion,
    sourceKind: 'git-commit',
  };
  entries.push({
    name: 'SOURCE.json',
    data: Buffer.from(`${JSON.stringify(provenance, null, 2)}\n`, 'utf8'),
    mode: MODE_FILE,
  });

  const archive = buildZip(entries);
  const sha256 = createHash('sha256').update(archive).digest('hex');
  await mkdir(output, { recursive: true });
  const archivePath = path.join(output, 'spacepress-source.zip');
  await writeFile(archivePath, archive);
  return { archivePath, sha256, fileCount: entries.length, version: resolvedVersion, revision };
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const [output, revision] = process.argv.slice(2);
  packageSourceZip({ output, revision }).then(
    ({ fileCount, revision: rev, sha256 }) => {
      process.stdout.write(`Bundled ${fileCount} files from ${rev}: ${sha256}\n`);
    },
    (error) => {
      process.stderr.write(`${error.message}\n`);
      process.exitCode = 1;
    },
  );
}
