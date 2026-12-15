// npm reports a single pack as an array, or as an object keyed by package name.
export function parsePackReport(stdout) {
  const start = stdout.search(/^[\t ]*(?:\[\s*\{|\{\s*")/m);
  const report = JSON.parse(start < 0 ? stdout : stdout.slice(start));
  const entries = Array.isArray(report) ? report : Object.values(report ?? {});
  if (entries.length !== 1 || typeof entries[0]?.filename !== 'string' || !entries[0].filename) {
    throw new Error('Expected npm pack to report one tarball.');
  }
  return entries[0];
}
