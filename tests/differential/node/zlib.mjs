import * as zlib from "node:zlib";

const exportTypes = [typeof zlib.constants, typeof zlib.codes, typeof zlib.crc32];

function errorOf(run) {
  try {
    run();
  } catch (error) {
    return `${error.name}:${error.code}`;
  }
  return "no error";
}

export function zlibRoundTrips() {
  const text = "hello".repeat(100);
  const gzip1 = zlib.gzipSync(text, { level: zlib.constants.Z_BEST_SPEED });
  const gzip6 = zlib.gzipSync(text, { level: 6 });
  const gzip9 = zlib.gzipSync(text, { level: zlib.constants.Z_BEST_COMPRESSION });
  const deflated = zlib.deflateSync(text, { windowBits: 9, memLevel: 2, strategy: zlib.constants.Z_FIXED });
  const raw = zlib.deflateRawSync(text, { windowBits: 8 });
  const fromNode = Buffer.from("1f8b0800000000000003cb48cdc9c9070086a6103605000000", "hex");
  const multiMember = Buffer.concat([fromNode, gzip9, Buffer.from([0, 255])]);
  return [
    gzip1.toString("base64"), gzip6.toString("base64"), gzip9.toString("base64"), deflated.toString("base64"), raw.toString("base64"),
    zlib.gunzipSync(gzip9).toString() === text, zlib.inflateSync(deflated).toString() === text,
    zlib.inflateRawSync(raw).toString() === text, zlib.unzipSync(gzip6).toString() === text, zlib.unzipSync(deflated).toString() === text,
    zlib.gunzipSync(fromNode).toString(), zlib.unzipSync(multiMember).toString() === "hello" + text,
    zlib.gunzipSync(Buffer.concat([zlib.gzipSync("a".repeat(10000), { level: 0 }), fromNode])).toString() === "a".repeat(10000) + "hello",
  ];
}

export function zlibErrors() {
  return [
    errorOf(() => zlib.inflateSync(Buffer.from("xx"))), errorOf(() => zlib.inflateSync(Buffer.from("x"))),
    errorOf(() => zlib.inflateSync(Buffer.alloc(0))), errorOf(() => zlib.gzipSync("hello", { windowBits: 8 })),
    errorOf(() => zlib.gzipSync("hello", { level: "9" })), errorOf(() => zlib.deflateSync("hello", { memLevel: 10 })),
    errorOf(() => zlib.gzipSync("hello", { maxOutputLength: 2 })), errorOf(() => zlib.gzipSync(1)),
  ];
}

export function zlibCallbacks() {
  return new Promise((resolve) => {
    const order = [];
    zlib.gzip("callback payload", { level: 1 }, (compressionError, compressed) => {
      order.push("gzip");
      zlib.gunzip(compressed, (decompressionError, decoded) => {
        order.push("gunzip");
        zlib.inflate(Buffer.from("xx"), (badInput, missingOutput) => {
          resolve([order, compressionError, decompressionError, decoded.toString(), badInput.code, missingOutput === undefined]);
        });
      });
    });
    order.push("sync");
  });
}

export function phpOnlyZlibOutputCap() {
  const compressed = zlib.gzipSync("a".repeat(16 * 1024 * 1024 + 1), { level: 9 });
  return errorOf(() => zlib.gunzipSync(compressed));
}

export function zlibNumericOptionValidation() {
  return ["level", "memLevel", "windowBits", "strategy", "maxOutputLength"].map((name) => [
    errorOf(() => zlib.deflateSync("a", { [name]: Infinity })),
    errorOf(() => zlib.deflateSync("a", { [name]: -Infinity })),
    errorOf(() => zlib.deflateSync("a", { [name]: null })),
    zlib.deflateSync("a", { [name]: NaN }).toString("hex"),
    zlib.deflateSync("a", { [name]: undefined }).toString("hex"),
  ]);
}

class ZlibGetterOptions {
  reads = 0;
  get windowBits() { return ++this.reads === 3 ? 9 : 15; }
  get level() { this.reads++; return 0; }
}

export function zlibInheritedOptionGetters() {
  const options = new ZlibGetterOptions();
  const text = "abc".repeat(20);
  const compressed = zlib.deflateSync(text, options);
  const raw = { windowBits: 8 };
  zlib.deflateRawSync(text, raw);
  return [compressed[0], compressed.length, zlib.inflateSync(compressed).toString(), options.reads, raw.windowBits];
}

export function zlibPresetDictionaries() {
  const storage = Uint8Array.from(Buffer.from("!one two three four?"));
  const dictionary = new DataView(storage.buffer, 1, 18);
  const text = "one two three four one two three four";
  const encoded = Buffer.from("78bb401706d1cbc71051c0140200040e0dc1", "hex");
  const raw = Buffer.from("cbc71051c0140200", "hex");
  return [
    zlib.inflateSync(encoded, { dictionary }).toString(),
    zlib.deflateSync(text, { dictionary }).toString("hex"),
    zlib.inflateRawSync(raw, { dictionary }).toString(),
    zlib.deflateRawSync(text, { dictionary }).toString("hex"),
    errorOf(() => zlib.inflateSync(encoded)),
    errorOf(() => zlib.inflateSync(encoded, { dictionary: Buffer.from("wrong") })),
    errorOf(() => zlib.deflateSync(text, { dictionary: "wrong" })),
  ];
}

export function zlibFinishFlushModes() {
  const packed = zlib.gzipSync("hello world");
  const truncated = packed.subarray(0, packed.length - 4);
  const partial = { finishFlush: zlib.constants.Z_SYNC_FLUSH };
  const compressed = zlib.gzipSync("hello", partial);
  // Two stored blocks. The first ends exactly at the decoder's read boundary.
  const blocks = Buffer.concat([Buffer.from("00fa0f05f0", "hex"), Buffer.alloc(4090), Buffer.from("010100feff30", "hex")]);
  return [
    errorOf(() => zlib.gunzipSync(truncated)),
    zlib.gunzipSync(truncated, partial).toString(),
    zlib.gunzipSync(compressed, partial).toString(),
    compressed.toString("hex"),
    zlib.gunzipSync(zlib.gzipSync("x".repeat(5000), { level: 0 }), { finishFlush: zlib.constants.Z_BLOCK }).length,
    zlib.inflateRawSync(blocks, { finishFlush: zlib.constants.Z_BLOCK }).length,
    zlib.inflateRawSync(blocks, { finishFlush: zlib.constants.Z_BLOCK, chunkSize: 4090 }).length,
    zlib.gzipSync("", partial).toString("hex"),
    zlib.deflateSync("", { finishFlush: zlib.constants.Z_PARTIAL_FLUSH }).toString("hex"),
    zlib.deflateRawSync("", { finishFlush: zlib.constants.Z_BLOCK }).toString("hex"),
    errorOf(() => zlib.deflateSync("", { ...partial, maxOutputLength: 2 })),
    errorOf(() => zlib.gzipSync("hi", { flush: 6 })),
    zlib.gunzipSync(packed, { windowBits: null }).toString(),
    errorOf(() => zlib.gunzipSync(Buffer.from("xx"), partial)),
    errorOf(() => zlib.gzipSync("hi", { finishFlush: 6 })),
  ];
}

export function zlibChunkSizeValidation() {
  return [
    errorOf(() => zlib.deflateSync("a", { chunkSize: 63 })),
    errorOf(() => zlib.gzip("a", { chunkSize: null }, () => {})),
    errorOf(() => zlib.deflateSync("a", { chunkSize: "64" })),
    zlib.deflateSync("a", { chunkSize: 64 }).toString("hex"),
    zlib.deflateSync("a", { chunkSize: NaN }).toString("hex"),
  ];
}

export function zlibPublicSurface() {
  return [
    zlib.constants.Z_OK, zlib.constants.Z_STREAM_END, zlib.constants.Z_NEED_DICT,
    zlib.constants.Z_ERRNO, zlib.constants.Z_STREAM_ERROR, zlib.constants.Z_DATA_ERROR,
    zlib.constants.Z_MEM_ERROR, zlib.constants.Z_BUF_ERROR, zlib.constants.Z_VERSION_ERROR,
    zlib.constants.Z_MIN_WINDOWBITS, zlib.constants.Z_MAX_WINDOWBITS, zlib.constants.Z_DEFAULT_WINDOWBITS,
    zlib.constants.Z_MIN_CHUNK, zlib.constants.Z_MAX_CHUNK, zlib.constants.Z_DEFAULT_CHUNK,
    zlib.constants.Z_MIN_MEMLEVEL, zlib.constants.Z_MAX_MEMLEVEL, zlib.constants.Z_DEFAULT_MEMLEVEL,
    zlib.constants.Z_MIN_LEVEL, zlib.constants.Z_MAX_LEVEL, zlib.constants.Z_DEFAULT_LEVEL,
    exportTypes, Object.keys(zlib.codes),
    zlib.codes.Z_OK, zlib.codes.Z_STREAM_END, zlib.codes.Z_NEED_DICT,
    zlib.codes[0], zlib.codes[1], zlib.codes[2], zlib.codes[-1], zlib.codes[-6],
    zlib.crc32("hello"), zlib.crc32("hello", 1), zlib.crc32(Uint8Array.of(1, 2)),
    zlib.crc32(new DataView(Uint8Array.of(3, 4, 5, 6).buffer, 1, 2), 0x80000000),
    zlib.crc32("world", zlib.crc32("hello")), zlib.crc32("helloworld"),
    zlib.crc32(new DataView(new ArrayBuffer(0)), 42), zlib.crc32(new Uint8Array(0), 42), zlib.crc32(new DataView(new ArrayBuffer(4), 1, 0), 42),
    zlib.crc32("", 0xffffffff), zlib.crc32("☃", 0xffffffff),
    errorOf(() => zlib.crc32("", NaN)), errorOf(() => zlib.crc32("", 0x100000000)),
    errorOf(() => zlib.crc32("x", -1)), errorOf(() => zlib.crc32("x", 1.5)),
    errorOf(() => zlib.crc32("x", "1")), errorOf(() => zlib.crc32(new ArrayBuffer(0))),
  ];
}
