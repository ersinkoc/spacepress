// Byte values in imported JavaScript: each exported function runs under Node and as compiled PHP, and the
// results must be identical. Results are strings so the comparison is exact.
const textEncoder = new TextEncoder();
const SINES = Uint32Array.of(3614090360, 4294967295, -1, 4294967296.5);
const SHIFTS = Uint8Array.of(7, 12, 256, -1);

const caught = (f) => {
  try {
  return `ok:${f()}`;
  } catch (error) {
  return error.name;
  }
};

export function wraparound() {
  const a = new Uint8Array(6);
  a[0] = 256; a[1] = -129; a[2] = 3.9; a[3] = -0.5; a[4] = NaN; a[5] = 1e20;
  const i = new Int8Array(3);
  i[0] = 200; i[1] = -200; i[2] = 128;
  const c = new Uint8ClampedArray(5);
  c[0] = 300; c[1] = -5; c[2] = 2.5; c[3] = 3.5; c[4] = 0.5000001;
  const w = new Uint16Array(2);
  w[0] = 70000; w[1] = -1;
  const s = new Int32Array(2);
  s[0] = 2147483648; s[1] = -2147483649;
  const f = new Float32Array(2);
  f[0] = 0.1; f[1] = -0;
  return [...a, "|", ...i, "|", ...c, "|", ...w, "|", ...s, "|", f[0], 1 / f[1], "|", ...SINES, "|", ...SHIFTS].join(",");
}
export function sharedViews() {
  const buf = new ArrayBuffer(8);
  const all = new Uint8Array(buf);
  const mid = all.subarray(2, 6);
  const copy = all.slice(2, 6);
  mid.fill(7, 1, 3);
  mid[0] = 9;
  mid[10] = 1;
  const view = new Uint8Array(buf, 4);
  view[1] = 5;
  const dv = new DataView(buf, 1);
  dv.setUint16(0, 0x0102);
  dv.setInt8(6, -2);
  const u32 = new Uint32Array(buf);
  return [
    [...all], [...copy], mid.byteOffset, view.byteOffset, view.length, mid.buffer === buf,
    u32[0], u32[1], dv.getUint32(0, true), dv.getInt16(5), dv.getFloat32(0),
    JSON.stringify(mid), Object.keys(mid), mid[10], mid["-0"], mid.length,
  ].join("|");
}
export function setAndSearch() {
  const a = Uint8Array.of(1, 2, 3, 4, 5, 6);
  a.set(a.subarray(0, 4), 2);
  const wide = new Uint16Array([1, 2, 65535]);
  const narrowed = new Uint8Array(wide);
  const refused = caught(() => a.set([1, 2], 5));
  return [
    [...a], [...narrowed], refused, a.indexOf(3), a.indexOf(3, 3), a.lastIndexOf(1), a.includes(9), a.indexOf(256),
    a.indexOf("1"), Uint8Array.from("123", (x) => x * 2).join("-"), a.at(-1), new Float64Array([NaN]).includes(NaN),
    new Float64Array([NaN]).indexOf(NaN),
  ].join("|");
}
export function iteration() {
  const a = Uint8Array.of(5, 6, 7);
  let sum = 0;
  for (const x of a) sum += x;
  return [
    sum, [...a.entries()].join(";"), [...a.keys()].join(""), Array.from(a).length, a.map((x) => x * 100).join("-"),
    a.filter((x) => x > 5).length, a.reduce((p, x) => p + x), a.join(), a.some((x) => x === 7), a.every((x) => x > 4),
    a.find((x) => x > 5), a.findIndex((x) => x > 9), String(a), String(a.subarray(1).reverse()), [...a].join(""),
    typeof a, a.BYTES_PER_ELEMENT, Uint32Array.BYTES_PER_ELEMENT, a instanceof Uint8Array, a instanceof Uint16Array,
    ArrayBuffer.isView(a), ArrayBuffer.isView(a.buffer), typeof Uint8Array, Uint8Array.name,
  ].join(",");
}
export function buffers() {
  const b = new ArrayBuffer(5);
  new Uint8Array(b).set([1, 2, 3, 4, 5]);
  const c = b.slice(1, -1);
  new Uint8Array(c)[0] = 9;
  const cloned = structuredClone(new Uint8Array(b, 1, 2));
  cloned[0] = 0;
  return [
    b.byteLength, c.byteLength, [...new Uint8Array(b)].join(""), [...new Uint8Array(c)].join(""), JSON.stringify(b),
    JSON.stringify({ u: new Uint8Array(2), d: new DataView(b) }), b instanceof ArrayBuffer, cloned.byteOffset,
    new Uint8Array(b)[1], new Uint8Array(new Uint16Array([258]).buffer).join(),
  ].join(",");
}
export function nullBlobSequence() {
  return [caught(() => new Blob(null)), caught(() => new File(null, "x")), new Blob().size, new File(undefined, "x").size].join(",");
}
export function blobSourceValidation() {
  const options = { endings: { toString() { throw new RangeError(); } } };
  return [{}, Symbol.iterator, "text", [], new Set()].map(parts => caught(() => new Blob(parts, options))).join(",");
}
export async function nativeBlobEndings() {
  const blob = new Blob(["A\rB\r\nC", { toString() { return "D\r\nE"; } }, Uint8Array.of(13, 10)], { endings: "native" });
  return blob.text();
}
class BlobOptions {
  constructor(trace) { this.trace = trace; }
  get type() { this.trace.push("get type"); return "text/plain"; }
  get endings() { this.trace.push("get endings"); return "transparent"; }
  get lastModified() { this.trace.push("get lastModified"); return 0; }
}
export async function blobConversionOrder() {
  const trace = [];
  const parts = [];
  parts.push({ toString() { trace.push("part"); parts.push("new"); return "first"; } });
  const tagged = (name, value) => ({ toString() { trace.push(name); return value; } });
  const result = new File(parts, tagged("name", "f.txt"), {
    endings: tagged("endings", "transparent"),
    type: tagged("type", "text/plain"),
    lastModified: { valueOf() { trace.push("modified"); return 0; } },
  });
  new File([], "x", new BlobOptions(trace));
  return [await result.text(), trace.join(",")].join("|");
}
export function fileTimestampNumber() {
  const values = [3.8, -1.7, Infinity, -Infinity, NaN, -0, null];
  const result = values.map(lastModified => new File([], "x", { lastModified }).lastModified);
  return [result.join(","), 1 / result[5]].join("|");
}
export function decoderOptionsShape() {
  const values = [true, "options", Symbol.iterator, 1n, null, {}, () => {}, { fatal: true }];
  return values.map(options => [
    caught(() => new TextDecoder("utf-8", options).fatal), caught(() => new Blob([], options).size),
  ]).join(",");
}
export function invalidUtf8() {
  const decoder = new TextDecoder();
  const sequences = [
    [0xc0, 0xaf], [0xe0, 0x80, 0x80], [0xed, 0xa0, 0x80], [0xf4, 0x90, 0x80, 0x80], [0xf0, 0x9f, 0x98], [0xe2, 0x82],
    [0x80, 0xbf], [0xfe, 0xff], [0xef, 0xbb, 0xbf, 0x41], [0xf0, 0x9f, 0x98, 0x80], [0xc2], [0xe1, 0x80, 0x41],
    [0xf1, 0x80, 0x80, 0xc0], [0xc3, 0xa9, 0xff, 0x41], [0xf5, 0x80], [0xe0, 0xa0], [0xef, 0xbf, 0xbf],
  ];
  const decoded = sequences.map((bytes) => [...textEncoder.encode(decoder.decode(new Uint8Array(bytes)))].join("."));
  const keepBom = new TextDecoder("utf-8", { ignoreBOM: true }).decode(Uint8Array.of(0xef, 0xbb, 0xbf, 0x41));
  const fatal = caught(() => new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.of(0xc3)));
  return [
    ...decoded, keepBom.length, decoder.decode(new Uint8Array(0)).length, decoder.decode().length, fatal,
    new TextDecoder(" UTF8 ").encoding, new TextDecoder("unicode-1-1-utf-8").encoding, new TextDecoder("utf-8", { fatal: true }).fatal,
    decoder.decode(new DataView(textEncoder.encode("dv").buffer)),
  ].join("|");
}
export function textRoundTrip() {
  const input = "h\u00e9llo \u{1F600}";
  const bytes = textEncoder.encode(input);
  const into = new Uint8Array(5);
  const result = textEncoder.encodeInto(input, into);
  return [bytes.length, new TextDecoder().decode(bytes), [...bytes.subarray(0, 3)], result.read, result.written, [...into]].join("|");
}
export function blobs() {
  const file = new File(["ab", new Uint8Array([99, 100]), new Blob(["é"])], "n.txt", { type: "TEXT/Plain", lastModified: 42 });
  const tail = file.slice(-3);
  return [
    file.size, file.type, file.name, file.lastModified, file instanceof Blob, file instanceof File, tail.size, tail.type,
    tail instanceof File, JSON.stringify(file), new Blob([], { type: "aé" }).type === "", String(new Blob()),
    new Blob(["x"]).name, typeof file.arrayBuffer, file.slice(1, 4, "q/R").type, typeof new File([], "x").lastModified,
    new Blob(["a\r\nb\rc\n", new Uint8Array([13])], { endings: "native" }).size, caught(() => new Blob([], { endings: "crlf" })), caught(() => new File(["x"])),
  ].join(",");
}
export function base64() {
  return [btoa(""), btoa("abÿ"), atob(" YW Jj "), atob("YQ=="), atob(btoa("ÿé")) === "ÿé", caught(() => atob("a")), caught(() => btoa("Ā"))].join(",");
}
export function errors() {
  return [
    () => new Uint8Array(-1), () => new Uint8Array(new ArrayBuffer(3), 1, 4), () => new Uint16Array(new ArrayBuffer(3)),
    () => new DataView(new ArrayBuffer(2)).getUint32(0), () => new Uint16Array(new ArrayBuffer(4), 1),
    () => new DataView(new ArrayBuffer(2), 3), () => (255).toString(37),
  ].map(caught).join(",");
}
export function radix() {
  return [(255).toString(16), (-255).toString(2), (0).toString(36), (35).toString(36), (4294967295).toString(16).padStart(8, "0")].join(",");
}

// files-sdk's own MD5 ETag code (its memory adapter hashes every upload with it). The inputs cover
// the empty body, the 55/56/64-byte padding boundaries, multi-block input and non-ASCII text.
import { md5Hex } from "./files-sdk-md5.mjs";
export function filesSdkMd5() {
  const inputs = ["", "a", "abc", "x".repeat(55), "y".repeat(56), "z".repeat(63), "w".repeat(64), "v".repeat(65), "q".repeat(130), "héllo wörld \u{1F600} 中文"];
  const bytes = inputs.map((text) => textEncoder.encode(text));
  const offset = new Uint8Array(70);
  offset.set(textEncoder.encode("prefix-and-body"), 3);
  return [...bytes.map(md5Hex), md5Hex(offset.subarray(3, 18)), md5Hex(Uint8Array.from({ length: 200 }, (_, i) => (i * 37) & 255))].join(",");
}
export async function blobReads() {
  const blob = new Blob(["hé", new Uint8Array([33])], { type: "text/plain" });
  const text = await blob.text();
  const buffer = await blob.arrayBuffer();
  const bytes = await blob.bytes();
  const chunks = [];
  const reader = blob.stream().getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(`${value instanceof Uint8Array}:${value.byteLength}:${value.join(".")}`);
  }
  const empty = await new Blob([]).stream().getReader().read();
  let streamed = 0;
  for await (const chunk of new Blob([new Uint8Array(70000)]).stream()) streamed += chunk.byteLength;
  const pending = blob.text();
  return [text, buffer instanceof ArrayBuffer, buffer.byteLength, bytes instanceof Uint8Array, bytes.join("."), chunks.join(";"), empty.done, empty.value, streamed, pending instanceof Promise, typeof FileReader].join("|");
}
export function memoryAdapterShapes() {
  // The type tests files-sdk's normalizeBody and memory adapter use on every upload.
  const bodies = ["text", textEncoder.encode("u8"), new Uint8Array([1, 2]).buffer, new DataView(new ArrayBuffer(3)), new Blob(["b"]), new Uint16Array(2)];
  return bodies.map((body) => [
    typeof body, body instanceof Uint8Array, body instanceof ArrayBuffer, ArrayBuffer.isView(body), body instanceof Blob,
    ArrayBuffer.isView(body) ? new Uint8Array(body.buffer, body.byteOffset, body.byteLength).byteLength : "-",
    String(body),
  ].join(":")).join(";");
}
export async function blobChunks() {
  // Node streams an in-memory Blob as one chunk per non-empty part; slices cut the parts they span.
  const lengths = async (blob) => {
    const out = [];
    for await (const chunk of blob.stream()) out.push(chunk.byteLength);
    return out.join("+");
  };
  const blobs = [
    new Blob(["ab", "cd"]), new Blob(["ab", new Uint8Array(2), "cd"]), new Blob([new Blob(["ab", "c"]), "d"]),
    new Blob(["abc", "def", "ghi"]).slice(2, 7), new Blob(["", "a", ""]), new File(["a", "b"], "n"),
    new Blob([new ArrayBuffer(3), new DataView(new ArrayBuffer(2))]), new Blob(["abc"]).slice(5), new Blob([new Blob([])]),
  ];
  const out = [];
  for (const blob of blobs) out.push(await lengths(blob));
  const reader = new Blob(["first", "second"]).stream().getReader();
  const head = await reader.read();
  await reader.cancel();
  out.push(new TextDecoder().decode(head.value));
  return out.join(",");
}

export async function pipeToRejectsWithoutLeakingReader() {
  let finish;
  const source = new ReadableStream({
    start(controller) { return new Promise((resolve) => { finish = () => { controller.close(); resolve(); }; }); },
  });
  const destination = new WritableStream();
  const writer = destination.getWriter();
  let rejected;
  try { await source.pipeTo(destination); } catch (error) { rejected = error.name; }
  const rejectedLocks = [source.locked, destination.locked];
  writer.releaseLock();
  const pipe = source.pipeTo(destination);
  const activeLocks = [source.locked, destination.locked];
  finish();
  await pipe;
  return [rejected, rejectedLocks, activeLocks, [source.locked, destination.locked]];
}

export async function pipeThroughValidatesPairBeforePiping() {
  const output = new ReadableStream();
  const destination = new WritableStream();
  const source = new ReadableStream({ start(controller) { controller.close(); } });
  const errors = [];
  for (const pair of [{}, { readable: {}, writable: destination }]) {
    try { source.pipeThrough(pair); } catch (error) { errors.push(error.name); }
  }
  const writer = destination.getWriter();
  try { source.pipeThrough({ readable: output, writable: destination }); } catch (error) { errors.push(error.name); }
  const sourceLocked = source.locked;
  writer.releaseLock();
  return [errors, sourceLocked, source.pipeThrough({ readable: output, writable: destination }) === output];
}

export async function releasedStreamHandleMethodsReject() {
  const reader = new ReadableStream().getReader();
  const writer = new WritableStream().getWriter();
  reader.releaseLock();
  writer.releaseLock();
  const results = [];
  for (const call of [() => reader.read(), () => reader.cancel(), () => writer.write("x"), () => writer.close(), () => writer.abort()]) {
    try {
      const result = call();
      try { await result; results.push("fulfilled"); } catch (error) { results.push("rejected " + error.name); }
    } catch (error) {
      results.push("threw " + error.name);
    }
  }
  return results;
}

export function streamHighWaterMarkBounds() {
  const checks = [];
  for (const highWaterMark of [-1, -Infinity, NaN, 0, null, Infinity]) {
    const make = (constructor) => {
      try { return constructor().locked; } catch (error) { return error.name; }
    };
    checks.push(make(() => new ReadableStream({}, { highWaterMark })));
    checks.push(make(() => new WritableStream({}, { highWaterMark })));
  }
  for (const invalid of [false, { size: null }]) {
    checks.push(caught(() => new ReadableStream({}, invalid).locked));
    checks.push(caught(() => new WritableStream({}, invalid).locked));
  }
  return checks;
}

class BrokenPipeOptions {
  get preventClose() { throw new RangeError("bad option"); }
}

export async function pipeSetupErrors() {
  const results = [];
  for (const options of [new BrokenPipeOptions(), false, { signal: null }]) {
    const source = new ReadableStream({ start(c) { c.close(); } });
    const pair = { readable: new ReadableStream(), writable: new WritableStream() };
    try { source.pipeThrough(pair, options); } catch (error) { results.push(error.name); }
    results.push(source.locked, pair.writable.locked);
    const pipe = source.pipeTo(pair.writable, options);
    try { await pipe; } catch (error) { results.push(error.name); }
  }
  return results;
}

class PipeToOptionsFixture {
  reads = 0;
  prevent = false;
  get preventClose() { this.reads++; return this.prevent; }
}

export async function pipeToCapturesOptionsAtCallTime() {
  let finish;
  let closed = 0;
  const source = new ReadableStream({
    start(controller) { return new Promise((resolve) => { finish = () => { controller.close(); resolve(); }; }); },
  });
  const destination = new WritableStream({ close() { closed++; } });
  const options = new PipeToOptionsFixture();
  const pending = source.pipeTo(destination, options);
  const initialReads = options.reads;
  options.prevent = true;
  finish();
  await pending;
  return [initialReads, options.reads, closed];
}

export function streamConstructorValidationOrder() {
  const invalid = { size: null, highWaterMark: -1 };
  return [
    caught(() => new ReadableStream(null, invalid).locked),
    caught(() => new WritableStream(false, invalid).locked),
    caught(() => new ReadableStream({}, invalid).locked),
    caught(() => new WritableStream({}, invalid).locked),
    caught(() => new ReadableStream({ type: null }).locked),
    caught(() => new WritableStream({ type: null }).locked),
    caught(() => new ReadableStream(...[null]).locked),
    caught(() => new WritableStream(...[null]).locked),
  ];
}

export async function pipeToStoppedDestination() {
  const results = [];
  for (const mode of ["closed", "aborted", "start", "close"]) {
    for (const preventCancel of [false, true]) {
      let canceled = "no";
      const r = new ReadableStream({ cancel(e) { canceled = e.name || e; } });
      const w = new WritableStream({
        start() { if (mode === "start") return Promise.reject("start"); },
        close() { if (mode === "close") throw "close"; },
      });
      if (mode === "close") await w.close().catch(e => e);
      if (mode === "closed") await w.close();
      if (mode === "aborted") await w.abort("aborted");
      try { await r.pipeTo(w, { preventCancel }); } catch (e) { results.push(e.name || e); }
      results.push(canceled, r.locked, w.locked);
    }
  }
  const done = new ReadableStream({ start(c) { c.close(); } });
  const closed = new WritableStream();
  await closed.close();
  await done.pipeTo(closed);
  const failed = new ReadableStream({ start(c) { c.error("source"); } });
  const aborted = new WritableStream();
  await aborted.abort("destination");
  results.push(await failed.pipeTo(aborted).catch(e => e));
  return results;
}

export async function pipeToFailingSinkKeepsUnreadData() {
  const source = new ReadableStream({ start(c) { c.enqueue("first"); c.close(); } });
  const sink = new WritableStream({ start(c) { c.error("failed"); } });
  const pipe = source.pipeTo(sink, { preventCancel: true });
  const locked = [source.locked, sink.locked];
  const reason = await pipe.catch(e => e);
  const chunk = await source.getReader().read();
  return [locked, reason, chunk.value, chunk.done];
}

export async function writableStartupErrorOrder() {
  const results = [];
  for (const duringStart of [true, false]) {
    let fail, rejectStart;
    const sink = new WritableStream({
      start(c) {
        fail = () => c.error("first");
        if (duringStart) fail();
        return new Promise((resolve, reject) => { rejectStart = reject; });
      },
    });
    if (!duringStart) fail();
    const writer = sink.getWriter();
    const write = writer.write("x").catch(e => results.push("write:" + e));
    const close = writer.close().catch(e => results.push("close:" + e));
    await Promise.resolve();
    results.push("reject start");
    rejectStart("second");
    await write;
    await close;
  }
  return results;
}

export async function pipeToClosingSink() {
  const results = [];
  for (const failed of [false, true]) {
    let rejectClose, started;
    const ready = new Promise(resolve => { started = resolve; });
    const sink = new WritableStream({
      close() { started(); return new Promise((resolve, reject) => { rejectClose = reject; }); },
      abort() { results.push("aborted"); },
    });
    const original = sink.close().catch(e => e);
    await ready;
    const source = new ReadableStream({ start(c) { if (failed) c.error("source"); else c.close(); } });
    const pipe = source.pipeTo(sink).catch(e => e);
    if (!failed) await pipe;
    results.push(source.locked, sink.locked);
    rejectClose("late");
    results.push(await original, await pipe);
  }
  return results;
}

export async function writableAbortWaitsForStartup() {
  const events = [];
  for (const erroring of [false, true]) {
    let finish;
    const sink = new WritableStream({
      start(c) {
        if (erroring) c.error("first");
        return new Promise(resolve => { finish = resolve; });
      },
      abort(reason) { events.push(reason); },
    });
    const abort = sink.abort("stop");
    events.push(abort === sink.abort("again"));
    const result = abort.catch(e => events.push(e));
    await Promise.resolve();
    events.push("start");
    finish();
    await result;
  }
  return events;
}

export async function transformFlushFailureRejectsBothSides() {
  let entered;
  let rejectFlush;
  const started = new Promise((resolve) => { entered = resolve; });
  const flushGate = new Promise((_, reject) => { rejectFlush = reject; });
  const reason = new Error("flush failed");
  const stream = new TransformStream({ flush() { entered(); return flushGate; } });
  const read = stream.readable.getReader().read().catch((error) => error === reason);
  const close = stream.writable.getWriter().close().catch((error) => error === reason);
  await started;
  rejectFlush(reason);
  return [await close, await read];
}

export function transformValidatesCallbacksBeforeStart() {
  let starts = 0;
  let error;
  try {
    new TransformStream({ start() { starts++; }, flush: 5 });
  } catch (caught) {
    error = caught.name;
  }
  return [error, starts, new TransformStream({ transform: null }).readable.locked];
}

export async function transformWaitsForStartup() {
  let finish;
  const startup = new Promise((resolve) => { finish = resolve; });
  const events = [];
  const stream = new TransformStream({
    start() { events.push("start"); return startup; },
    transform(value, controller) { events.push("transform"); controller.enqueue(value); },
  });
  const read = stream.readable.getReader().read();
  const write = stream.writable.getWriter().write("x");
  await Promise.resolve();
  await Promise.resolve();
  const before = events.join(",");
  finish();
  const value = (await read).value;
  await write;
  return [before, events, value];
}

export async function writableWriteResolvesWithUndefined() {
  const sink = new WritableStream({ write() { return Promise.resolve("internal"); } });
  const result = await sink.getWriter().write("x");
  return result === undefined;
}

export async function transformControllerOutcomes() {
  const reason = new Error("first");
  const failed = new TransformStream({
    start(c) { c.error(reason); return Promise.reject(new Error("second")); },
  });
  const read = failed.readable.getReader().read().catch(e => e === reason);
  const write = failed.writable.getWriter().write("x").catch(e => e === reason);
  const errored = new TransformStream({ flush(c) { c.error(reason); c.terminate(); return true; } });
  const closed = errored.writable.getWriter().close().catch(e => e === reason);
  const ended = new TransformStream({ flush(c) { c.terminate(); c.terminate(); } });
  await ended.writable.getWriter().close();
  return [await read, await write, await closed, (await ended.readable.getReader().read()).done];
}

export function transformConstructorValidation() {
  const outcomes = [];
  for (const input of [null, { readableType: 0 }, { writableType: null }, { start: false }, { cancel: 1 }]) {
    try { new TransformStream(input); outcomes.push("accepted"); } catch (e) { outcomes.push(e.name); }
  }
  const args = [null];
  try { new TransformStream(...args); } catch (e) { outcomes.push(e.name); }
  return outcomes;
}

export async function transformStartupRejection() {
  let reject;
  const gate = new Promise((_, fail) => { reject = fail; });
  const stream = new TransformStream({ start() { return gate; } });
  const read = stream.readable.getReader().read().catch(e => e);
  const write = stream.writable.getWriter().write("x").catch(e => e);
  reject("startup");
  return [await read, await write];
}

class ReadablePullFixture {
  reads = 0;
  constructor(value) { this.value = value; }
  get pull() { this.reads++; return this.value; }
}

export function readableStreamExtractsPullAtConstruction() {
  const valid = new ReadablePullFixture(() => {});
  new ReadableStream(valid);
  const invalid = new ReadablePullFixture(7);
  return [valid.reads, caught(() => new ReadableStream(invalid)), invalid.reads, new ReadableStream({ pull: false }).locked];
}

class ReadableCancelFixture {
  reads = 0;
  constructor(value) { this.value = value; }
  get cancel() { this.reads++; return this.value; }
}

export function readableStreamExtractsCancelAtConstruction() {
  const valid = new ReadableCancelFixture(() => {});
  new ReadableStream(valid);
  const invalid = new ReadableCancelFixture(7);
  return [valid.reads, caught(() => new ReadableStream(invalid)), invalid.reads, new ReadableStream({ cancel: false }).locked];
}

class WritableWriteFixture {
  reads = 0;
  constructor(value) { this.value = value; }
  get write() { this.reads++; return this.value; }
}

export function writableStreamExtractsWriteAtConstruction() {
  const valid = new WritableWriteFixture(() => {});
  new WritableStream(valid);
  const invalid = new WritableWriteFixture(7);
  return [valid.reads, caught(() => new WritableStream(invalid)), invalid.reads, new WritableStream({ write: false }).locked];
}

class WritableCloseFixture {
  reads = 0;
  constructor(value) { this.value = value; }
  get close() { this.reads++; return this.value; }
}

export function writableStreamExtractsCloseAtConstruction() {
  const valid = new WritableCloseFixture(() => {});
  new WritableStream(valid);
  const invalid = new WritableCloseFixture(7);
  return [valid.reads, caught(() => new WritableStream(invalid)), invalid.reads, new WritableStream({ close: false }).locked];
}

class WritableAbortFixture {
  reads = 0;
  constructor(value) { this.value = value; }
  get abort() { this.reads++; return this.value; }
}

export function writableStreamExtractsAbortAtConstruction() {
  const valid = new WritableAbortFixture(() => {});
  new WritableStream(valid);
  const invalid = new WritableAbortFixture(7);
  return [valid.reads, caught(() => new WritableStream(invalid)), invalid.reads, new WritableStream({ abort: false }).locked];
}

export function transformStreamValidatesWritableStrategy() {
  return [
    caught(() => new TransformStream({}, { highWaterMark: -1 })),
    caught(() => new TransformStream({}, false)),
    new TransformStream({}, { highWaterMark: 0 }).writable.locked,
  ];
}

export function transformStreamValidatesReadableStrategy() {
  return [
    caught(() => new TransformStream({}, {}, { highWaterMark: -1 })),
    caught(() => new TransformStream({}, {}, false)),
    new TransformStream({}, {}, { highWaterMark: 0 }).readable.locked,
  ];
}

export async function writableWriterClosedTracksLifecycle() {
  const stream = new WritableStream();
  const writer = stream.getWriter();
  let settled = false;
  writer.closed.then(() => { settled = true; });
  await Promise.resolve();
  const pending = settled;
  await writer.close();
  const closed = await writer.closed.then(() => "fulfilled", error => error.name);

  const reason = { failed: true };
  const failed = new WritableStream({ write() { throw reason; } }).getWriter();
  await failed.write("x").catch(() => {});
  const rejected = await failed.closed.catch(error => error === reason);

  const released = new WritableStream().getWriter();
  const releasedClosed = released.closed;
  released.releaseLock();
  const releaseError = await releasedClosed.catch(error => error.name);
  return [typeof writer.closed.then, pending, closed, rejected, releaseError];
}

export function nullBinaryArguments() {
  const b = new ArrayBuffer(8);
  const view = new DataView(b);
  view.setFloat64(0, null);
  return [new DataView(b, 0, null).byteLength, b.slice(0, null).byteLength, view.getFloat64(0), b.slice(1).byteLength].join(",");
}

export function nullTypedArrayArguments() {
  const b = new ArrayBuffer(3);
  return [new Uint8Array(b, 1, null).length, new Uint16Array(b, 0, null).length, caught(() => Uint8Array.from([1], null))].join(",");
}

export function typedSearchBounds() {
  const values = Uint16Array.of(7, 7);
  const empty = new Uint16Array();
  const from = { valueOf() { throw new TypeError("unexpected conversion"); } };
  return [values.lastIndexOf(7), values.lastIndexOf(7, undefined), values.lastIndexOf(7, -Infinity),
    values.includes(7, Infinity), values.indexOf(7, Infinity), empty.indexOf(7, from),
    values.lastIndexOf(7, null), values.indexOf(7, 1, from)].join(",");
}

export function typedSetArrayLikeBounds() {
  const values = Uint8Array.of(3, 5);
  const empty = { length: -5, 0: 99 };
  return [caught(() => values.set(empty, 2)), caught(() => values.set(empty, 3)), values.join()].join("|");
}

export function liveTypedArrayIterators() {
  const values = Uint8Array.of(7, 8);
  const view = values.subarray(1);
  const iterator = view.values();
  const entries = view.entries();
  const keys = view.keys();
  const remaining = values.values();
  remaining.next();
  values[1] = 9;
  return [iterator.next().value, iterator.next().done, [...iterator].length,
    entries.next().value.join(":"), entries.next().done, keys.next().value, keys.next().done,
    new Uint8Array(remaining).join(), remaining.next().done, Uint8Array.from(values.keys()).join()].join(",");
}

export function typedReversePreservesFloatBits() {
  const values = new Uint32Array([0x12345678, 0x7f800123, 0x7fc00100, 0xabcdef00]);
  const view = new Float32Array(values.buffer, 4, 2);
  const copy = Float32Array.from(view);
  return [view.reverse() === view, [...values], [...new Uint32Array(copy.buffer)]];
}

export function typedReverseAcrossChunks() {
  const values = new Uint16Array(16387);
  values.set([1, 2, 3]);
  values.set([4, 5], 16385);
  values.subarray(1, 16386).reverse();
  return [...values.slice(0, 3), ...values.slice(-3)];
}

export function typedPrimitiveLengths() {
  return [caught(() => new Uint8Array(3n)), caught(() => new Uint8Array(Symbol("length"))), new Uint8Array(null).length];
}

export function typedFromMapsArrayLikeValuesAsTheyAreRead() {
  const source = { length: 2, 0: 5, 1: 9 };
  const values = Uint8Array.from(source, (value, index) => {
    if (index === 0) source[1] = 7;
    return value;
  });
  const array = [5, 9];
  const snapshot = Uint8Array.from(array, (value, index) => {
    if (index === 0) array[1] = 7;
    return value;
  });
  const typed = Uint8Array.of(5, 9);
  const mapped = Uint8Array.from(typed, (value, index) => {
    if (index === 0) typed[1] = 7;
    return value;
  });
  return [[...values], [...snapshot], [...mapped]];
}

export function typedArraysConsumeCustomIterables() {
  const source = {
    length: 0,
    *[Symbol.iterator]() { yield 7; yield 8; },
  };
  function* generate() { yield 7; yield 8; }
  return [[...new Uint8Array(source)], [...Uint8Array.from(source, (value) => value * 2)],
    [...new Uint8Array(generate())], [...Uint8Array.from(generate())]];
}

export function typedArrayCallbacksHonorThisArg() {
  const receiver = { limit: 2 };
  const values = Uint8Array.of(1, 2, 3);
  function above(value) { return value > this.limit; }
  function add(value) { return value + this.limit; }
  let visits = 0;
  values.forEach(function () { if (this === receiver) visits++; }, receiver);
  return [
    [...values.map(add, receiver)], [...values.filter(above, receiver)], values.some(above, receiver),
    values.every(above, receiver), values.find(above, receiver), values.findIndex(above, receiver),
    values.findLast(above, receiver), values.findLastIndex(above, receiver), visits,
  ];
}

export function typedArrayFromHonorsThisArg() {
  const receiver = { scale: 3 };
  return [caught(() => Uint8Array.from([7], null, receiver)), ...Uint8Array.from([2, 4], function (value, index) {
    return value * this.scale + index;
  }, receiver)];
}

export function typedArrayNegativeIndicesStayOutOfBounds() {
  const values = Uint8Array.of(10, 20);
  const before = values["-1"];
  values["-1"] = 99;
  return [before, values[-1], [...values], Object.hasOwn(values, "-1")];
}

export function typedArrayConstructorConvertsArrayLikeInOrder() {
  const source = { length: 2, 1: 9 };
  source[0] = { valueOf: () => { source[1] = 7; return 5; } };
  return [...new Uint8Array(source)];
}
