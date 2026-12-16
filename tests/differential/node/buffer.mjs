// Buffer and node:buffer in imported JavaScript: each export runs under Node and as compiled PHP
// (tests/compiler_contracts.rs `binary_data_matches_node_through_generated_php`), with equal results.
// Errors are compared by name and code, not message. Buffers here never share Node's 8 KiB pool, so
// no case reads `buf.buffer` of a small Buffer made by from, concat or allocUnsafe.
import { Buffer as Imported, constants, kMaxLength, atob, btoa, isUtf8, isAscii } from "node:buffer";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

const caught = (f) => {
  try {
    const value = f();
    return value instanceof Uint8Array ? [...value] : value;
  } catch (error) {
    return `${error.name}:${error.code}`;
  }
};
const ENCODINGS = ["utf8", "utf-8", "hex", "base64", "base64url", "latin1", "binary", "ascii", "utf16le", "ucs2"];

export function bufferEncodings() {
  const text = "é😀 ok";
  const out = ENCODINGS.map((e) => Buffer.from(text).toString(e));
  out.push(ENCODINGS.map((e) => [...Buffer.from(text, e)].join(".")).join("|"));
  out.push([...Buffer.from("abc", "hex")], [...Buffer.from("abzz12", "HEX")], [...Buffer.from("YQ", "base64")]);
  out.push([...Buffer.from("YQ==", "base64url")], [...Buffer.from("-_8", "base64")], [...Buffer.from("+/8=", "base64url")]);
  out.push([...Buffer.from(" Y Q\n= =", "base64")], [...Buffer.from("YQ==YQ==", "base64")], [...Buffer.from("YWJjZ", "base64")]);
  out.push([...Buffer.from("Y", "base64")], [...Buffer.from("Y!Q", "base64")]);
  const latin = Buffer.from("\xff\x00", "latin1");
  out.push([...latin], latin.toString("latin1") === "\xff\x00", Buffer.from([0xff, 0x41, 0x80]).toString("ascii"));
  out.push([...Buffer.from("\xffĀé😀", "latin1")], Buffer.from([0xe2, 0x82, 0x41, 0xff]).toString());
  out.push(Buffer.from([0xef, 0xbb, 0xbf, 0x61]).toString().length, Buffer.from([0x61, 0, 0x62]).toString("utf16le"));
  out.push(Buffer.from("hello").toString("utf8", 1, 3), Buffer.from("hello").toString(undefined, 2), Buffer.from("hello").toString("hex", 3, 1));
  out.push(Buffer.byteLength("YQ==", "base64"), Buffer.byteLength("Y!Q", "base64"), Buffer.byteLength("abc", "hex"));
  out.push(Buffer.byteLength("é😀", "latin1"), Buffer.byteLength("é😀", "utf16le"), Buffer.byteLength("é😀"), Buffer.byteLength("abc", "nope"));
  out.push(Buffer.byteLength(new Uint16Array(2)), Buffer.byteLength(new ArrayBuffer(3)));
  out.push(caught(() => Buffer.from("a", "nope")), caught(() => Buffer.from("a").toString("nope")), caught(() => Buffer.from("a").toString(null)));
  out.push(Buffer.from("YQ==", "").length, Buffer.from("YQ==", null).length, Buffer.from("AQID", "BASE64").length);
  out.push(["UTF-8", "binary", "ucs-2", "nope", ""].map((e) => Buffer.isEncoding(e)));
  // Hex and base64 read the low byte of each UTF-16 unit, so "😀" ends base64 at its "=" byte.
  out.push(["😀YQ", "YWĀJj", "YWJţ", "YWJjZAĀ=="].map((t) => [...Buffer.from(t, "base64")].join(".")));
  out.push(["aŢ", "Ţa"].map((t) => [...Buffer.from(t, "hex")].join(".")), Buffer.byteLength("aŢ", "base64"));
  return out;
}

export function byteValidation() {
  const boundary = new Uint8Array([255, 0, 127, 0xf0, 0x9f, 0x98, 0x80, 255]);
  const inputs = [
    Buffer.alloc(0), Buffer.from("plain"), Buffer.from("é😀"),
    boundary.buffer, boundary.subarray(1, 3), boundary.subarray(3, 7), boundary.subarray(4, 7),
    new Uint8Array([0xc0, 0x80]), new Uint8Array([0xed, 0xa0, 0x80]),
    new Uint16Array([0, 65]), new Uint16Array([0xffff]), new DataView(boundary.buffer),
    "hello", null, undefined,
  ];
  return inputs.map(input => [caught(() => isUtf8(input)), caught(() => isAscii(input))]);
}

export function bufferInterop() {
  const joined = Buffer.concat([Buffer.from("a"), new Uint8Array([98]), Buffer.alloc(2, 1)]);
  const copied = new Uint8Array(Buffer.from("x"));
  const ab = new Uint8Array([1, 2, 3, 4]).buffer;
  const view = Buffer.from(ab, 1, 2);
  view[0] = 9;
  const s = Buffer.from("abc");
  const sub = s.subarray(1);
  sub[0] = 0x7a;
  const sliced = s.slice(2);
  sliced[0] = 0x79;
  const bytes = Buffer.from("payload");
  return [
    joined.toString("hex"),
    Buffer.isBuffer(new Uint8Array(1)), Buffer.isBuffer(joined), Buffer.isBuffer("x"),
    copied instanceof Uint8Array, Buffer.isBuffer(copied), joined instanceof Uint8Array, joined instanceof Buffer,
    Imported === Buffer, typeof Buffer, Buffer.name, Object.prototype.toString.call(joined),
    [...new Uint8Array(ab)], view.length, view.byteOffset, Buffer.from(Buffer.alloc(3).buffer).length,
    s.toString(), Buffer.isBuffer(sub), Buffer.isBuffer(sliced), Buffer.isBuffer(s.map((x) => x)), Buffer.isBuffer(new Uint8Array(s).subarray(1)),
    [...Buffer.concat([Buffer.from("ab"), Buffer.from("c")], 5)], [...Buffer.concat([Buffer.from("ab"), Buffer.from("c")], 2)],
    caught(() => Buffer.concat([Buffer.from("a"), "b"])), caught(() => Buffer.concat("ab")),
    [...Buffer.from([256, -1, 1.9, "7", null, "x"])], [...Buffer.from(new Uint16Array([256, 1]))], [...Buffer.from({ length: 2, 0: 300, 1: -1 })],
    [...Buffer.from({ type: "Buffer", data: [1, 2] })], [...Buffer.from({ length: "2" })], caught(() => Buffer.from({})), caught(() => Buffer.from(1)),
    caught(() => Buffer.from(ab, 5)), [...Buffer.of(1, 2)], Buffer.isBuffer(Buffer.of(1)),
    createHash("sha256").update(bytes).update(new Uint8Array([1])).update(new DataView(new ArrayBuffer(2))).digest("hex"),
    createHmac("sha256", Buffer.from("key")).update("x").digest().toString("base64"),
    createHmac("sha256", new Uint8Array([1, 2])).update(Buffer.from("x")).digest("hex"),
    createHash("sha1").update("ff", "hex").digest("hex") === createHash("sha1").update(Buffer.from([255])).digest("hex"),
    Buffer.isBuffer(createHash("md5").digest()), createHash("md5").digest().length,
    timingSafeEqual(Buffer.from("ab"), new Uint8Array([97, 98])), timingSafeEqual(new ArrayBuffer(2), new Uint16Array(1)),
    caught(() => timingSafeEqual("a", "a")), caught(() => createHash("sha256").update(new ArrayBuffer(1))),
    `${Buffer.from("tpl")}`, String(Buffer.from("hé")), Buffer.from("x") + "y",
    btoa("hi"), atob("aGk="), constants.MAX_LENGTH === kMaxLength, typeof constants.MAX_STRING_LENGTH,
  ];
}

export function bufferJson() {
  return [
    JSON.stringify({ b: Buffer.from([1, 2]) }), JSON.stringify(Buffer.alloc(0)), JSON.stringify(Buffer.from("ab").toJSON()),
    JSON.stringify(new Uint8Array([1])), JSON.stringify(structuredClone(Buffer.from("a"))), Buffer.isBuffer(structuredClone(Buffer.from("a"))),
  ];
}

export function bufferSwap16() {
  const buffer = Buffer.from([1, 2, 3, 4]);
  const same = buffer.swap16() === buffer;
  const empty = Buffer.alloc(0);
  return [[...buffer], same, empty.swap16() === empty, caught(() => Buffer.alloc(3).swap16())];
}

export function bufferSwap32() {
  const backing = Buffer.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  const buffer = backing.subarray(1, 9);
  const same = buffer.swap32() === buffer;
  return [[...backing], same, [...Buffer.alloc(0).swap32()], caught(() => Buffer.alloc(6).swap32())];
}

export function bufferSwap64() {
  const buffer = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
  const same = buffer.swap64() === buffer;
  return [[...buffer], same, [...Buffer.alloc(0).swap64()], caught(() => Buffer.alloc(12).swap64())];
}

export function bufferReadFloat() {
  const buffer = Buffer.from("0000c03fc01000000000807f000080ff00000080", "hex");
  return [
    buffer.readFloatLE(0), buffer.readFloatBE(4),
    buffer.readFloatLE(8) === Infinity, buffer.readFloatLE(12) === -Infinity,
    1 / buffer.readFloatLE(16) === -Infinity, caught(() => Buffer.alloc(3).readFloatLE()),
  ];
}

export function bufferWriteFloat() {
  const buffer = Buffer.alloc(12);
  const offsets = [buffer.writeFloatLE(1.5, 0), buffer.writeFloatBE(-2.25, 4), buffer.writeFloatLE("1.5", 8)];
  const nan = Buffer.alloc(4);
  nan.writeFloatLE(undefined);
  return [offsets, [...buffer], Number.isNaN(nan.readFloatLE()), caught(() => Buffer.alloc(3).writeFloatLE(1)), caught(() => buffer.writeFloatLE(1n, -1))];
}

export function bufferReadDouble() {
  const buffer = Buffer.from("182d4454fb2109408000000000000000000000000000f07f7ff8000000000000", "hex");
  return [
    buffer.readDoubleLE(0), 1 / buffer.readDoubleBE(8) === -Infinity,
    buffer.readDoubleLE(16) === Infinity, Number.isNaN(buffer.readDoubleBE(24)),
    caught(() => Buffer.alloc(7).readDoubleBE()),
  ];
}

export function bufferWriteDouble() {
  const backing = Buffer.alloc(26, 255);
  const buffer = backing.subarray(1, 25);
  const offsets = [buffer.writeDoubleLE(Math.PI, 0), buffer.writeDoubleBE(-0, 8), buffer.writeDoubleLE("1.5", 16)];
  const nan = Buffer.alloc(8);
  nan.writeDoubleLE(undefined);
  return [offsets, backing.toString("hex"), Number.isNaN(nan.readDoubleLE()), caught(() => Buffer.alloc(7).writeDoubleBE(1))];
}

export function bufferReadBigInt64() {
  const be = Buffer.from("ffffffffffffffff80000000000000007fffffffffffffff", "hex");
  const le = Buffer.from("ffffffffffffffff0000000000000080ffffffffffffff7f", "hex");
  return [
    [0, 8, 16].map(offset => be.readBigInt64BE(offset).toString()),
    [0, 8, 16].map(offset => le.readBigInt64LE(offset).toString()),
    be.readBigUInt64BE(0).toString(), be.readBigUInt64BE(16).toString(), caught(() => Buffer.alloc(7).readBigInt64LE()),
  ];
}

export function bufferInts() {
  const b = Buffer.alloc(8);
  const writes = [
    b.writeUInt8(0xab, 0), b.writeUInt8(0x12, 3), b.writeUInt16BE(0x1234, 0), b.writeUInt16LE(0x1234, 3),
    b.writeUInt32BE(0xdeadbeef, 0), b.writeUInt32LE(0xdeadbeef, 3), b.writeInt32BE(-2, 0), b.writeInt32LE(-2, 3),
    b.writeInt8(-1, 7), b.writeInt16LE(-2.5, 0), b.writeUInt8(1.7, 2), b.writeUInt8("9", 1), b.writeUInt8(NaN, 6),
  ];
  const r = Buffer.from([1, 2, 3, 4, 5, 6, 7, 0xff]);
  const reads = [
    r.readUInt8(0), r.readUInt8(3), r.readUInt16BE(0), r.readUInt16LE(3), r.readUInt32BE(0), r.readUInt32LE(3),
    r.readInt32BE(0), r.readInt32LE(3), r.readInt8(7), r.readInt16BE(6), r.readUint8(), r.readUint32LE(),
    Buffer.from([0xff, 0xff, 0xff, 0xff]).readInt32LE(), Buffer.from([0x80, 0, 0, 0]).readInt32BE(),
    r.readBigUInt64BE(0).toString(), r.readBigUInt64LE().toString(), typeof r.readBigUInt64BE(),
  ];
  const errors = [
    caught(() => Buffer.alloc(2).readUInt8(5)), caught(() => Buffer.alloc(1).readUInt16LE(0)),
    caught(() => Buffer.alloc(4).readUInt8(1.5)), caught(() => Buffer.alloc(4).readUInt8("1")),
    caught(() => Buffer.alloc(4).readUInt32BE(1)), caught(() => Buffer.alloc(4).writeUInt8(256, 0)),
    caught(() => Buffer.alloc(4).writeUInt8(-1, 0)), caught(() => Buffer.alloc(4).writeUInt32BE(2 ** 32, 0)),
    caught(() => Buffer.alloc(4).writeUInt16BE(1, 3)), caught(() => Buffer.alloc(4).readInt8(-1)),
  ];
  return [writes, [...b], reads, errors];
}

export function bufferMethods() {
  const w = Buffer.alloc(6);
  const writes = [w.write("héllo", 1), [...w], w.write("ff", 0, "hex"), w.write("abc", 4, 1), w.write("x", "latin1")];
  const enc = Buffer.alloc(4);
  const coerced = [enc.write("ff", undefined, 1, "hex"), enc.write("ff", 2, 1, ["hex"]), enc.write("ee", 3, 1, { valueOf: () => "hex" }), [...enc]];
  const falsy = Buffer.alloc(5);
  const writesWithDefault = [false, 0, -0, NaN, 0n].map((encoding, i) => falsy.write("a", i, 1, encoding));
  const room = Buffer.alloc(4);
  room.write("€€", 1);
  const small = Buffer.alloc(3);
  small.write("😀");
  const b = Buffer.from("abcabc");
  const t = Buffer.alloc(6);
  return [
    writes, coerced, writesWithDefault, falsy.toString(), [...room], [...small], Buffer.alloc(4).write("abcdef", "hex"), Buffer.alloc(4).write("abcdef", 1, 2, "hex"),
    caught(() => Buffer.alloc(4).write("a", 10)), Buffer.alloc(4).write("a", 4), caught(() => Buffer.alloc(4).write(1)),
    [b.indexOf("c"), b.indexOf("c", 3), b.indexOf(Buffer.from("bc")), b.indexOf(98), b.includes("ca"), b.indexOf("62", 0, "hex")],
    [b.lastIndexOf("b"), b.indexOf("", 9), b.lastIndexOf("c", -1), b.lastIndexOf("b", 3), b.indexOf("b", -2), b.indexOf(354), b.lastIndexOf(""), b.indexOf("c", "latin1"), b.indexOf("zz"), b.includes(new Uint8Array([99, 97]))],
    [Buffer.from("abcd").copy(t, 1, 1, 3), [...t], Buffer.alloc(4).copy(Buffer.alloc(2), 3), caught(() => Buffer.alloc(4).copy(Buffer.alloc(2), 0, 5)), caught(() => Buffer.alloc(1).copy("x"))],
    [Buffer.compare(Buffer.from("a"), Buffer.from("b")), Buffer.from("b").compare(Buffer.from("a")), Buffer.from("ab").equals(Buffer.from("ab")), Buffer.from("ab").equals(new Uint8Array([97, 99]))],
    [Buffer.from("abc").compare(Buffer.from("xbcx"), 1, 3, 1, 3), Buffer.from("abc").compare(Buffer.from("b"), 5), caught(() => Buffer.from("a").equals("a")), caught(() => Buffer.compare("a", Buffer.from("a")))],
    [Buffer.alloc(4).fill("a", 1, 3).toString("hex"), Buffer.alloc(4).fill("ab", "latin1").toString(), [...Buffer.alloc(4).fill(1, 5)], [...Buffer.alloc(5, "ab")], [...Buffer.alloc(3, "")]],
    [[...Buffer.alloc(2, 300)], [...Buffer.alloc(2, -1)], Buffer.alloc(3, Buffer.from("ab")).toString(), Buffer.alloc(4, "6162", "hex").toString(), Buffer.allocUnsafe(3).length],
    [caught(() => Buffer.alloc(3, "zz", "hex")), caught(() => Buffer.alloc(-1)), caught(() => Buffer.alloc("3")), caught(() => Buffer.alloc(NaN)), Buffer.alloc(1.5).length],
    [JSON.stringify(Buffer.from("ab").toJSON()), Buffer.from("ab").reverse().toString(), Buffer.from("abc").at(-1), [...Buffer.from("ab").entries()].join(";")],
  ];
}

export function bufferArrayBounds() {
  const source = new ArrayBuffer(8);
  let offsetError = "";
  try { Buffer.from(source, -1); } catch (error) { offsetError = error.name; }
  return [
    offsetError,
    Buffer.from(source, -0.5).length,
    Buffer.from({length: 4, 2: 255}).toString("hex"),
    Buffer.concat([], 40 * 1024 * 1024).length,
  ];
}

export function bufferCopyDataView() {
  const backing = new ArrayBuffer(6);
  new Uint8Array(backing).fill(9);
  const target = new DataView(backing, 1, 3);
  const copied = Buffer.from("-abcd").subarray(1).copy(target, 1, 1);
  const beyond = Buffer.from("xy").copy(target, 2 ** 53);
  return [copied, beyond, Buffer.from(backing).toString("hex")];
}

export function bufferFillUnusedPattern() {
  const pattern = { valueOf() { throw new Error("coerced"); } };
  return [
    Buffer.alloc(2).fill("zz", 1, 1, "hex").toString("hex"),
    Buffer.alloc(0).fill("zz", "hex").length,
    Buffer.alloc(2).fill(pattern, 0, 0).toString("hex"),
    Buffer.alloc(2).fill(Buffer.alloc(0), 2, 2).toString("hex"),
    Buffer.alloc(1).fill("zz", undefined, undefined, "hex").toString("hex"),
    caught(() => Buffer.alloc(1).fill("zz", 0, 2, "hex")),
    caught(() => Buffer.alloc(1).fill("zz", 0, 1, "hex")),
    caught(() => Buffer.alloc(0).fill(pattern)),
    caught(() => Buffer.alloc(1).fill("a", 0, 1, false)),
  ];
}

export function bufferBase64ByteLength() {
  const values = ["😀", "xx😀", "😀=", "😀==", "a=", "==", "===", "", "YWI="];
  return [
    values.map((value) => Buffer.byteLength(value, "base64")),
    values.map((value) => Buffer.byteLength(value, "base64url")),
  ];
}

class BufferArrayLike {
  reads = [];
  get length() { this.reads.push("length"); return 2; }
  get 1() { this.reads.push(1); return 5; }
  get 0() { this.reads.push(0); return 4; }
}

class BufferRecord {
  type = "Buffer";
  reads = 0;
  get data() { return ++this.reads === 1 ? [1] : "7"; }
}

export function bufferArrayLikeProperties() {
  const value = new BufferArrayLike();
  return [
    Buffer.from(value).toString("hex"),
    value.reads,
    Buffer.from(new BufferRecord()).toString("hex"),
    Buffer.from({ length: 2, type: "Buffer", data: [1, 2] }).toString("hex"),
    Buffer.from({ length: "2", 0: 4 }).length,
    caught(() => Buffer.from({ length: undefined })),
  ];
}

class ValueOfAccessor {
  reads = 0;
  get valueOf() { this.reads++; return () => "ab"; }
}

export function bufferFromCustomValueOf() {
  const accessor = new ValueOfAccessor();
  const changing = { length: 2, 1: 2 };
  changing[0] = { valueOf() { changing[1] = 9; return 7; } };
  const array = [0, 2];
  array[0] = { valueOf() { array[1] = 9; array.push(4); return 7; } };
  const large = [...Buffer.alloc(4096, 2)];
  large[0] = { valueOf() { large[1] = 9; return 7; } };
  const custom = [3, 4];
  custom.valueOf = () => [5, 7];
  const preferred = { length: 1, 0: 4, valueOf() { return this.length === 1 ? "ab" : "cd"; } };
  const chain = { valueOf() { return { valueOf() { return [7, 8]; } }; } };
  return [
    Buffer.from(preferred).toString("hex"),
    Buffer.from(accessor).toString(), accessor.reads,
    Buffer.from(changing).toString("hex"),
    Buffer.from(array).toString("hex"),
    Buffer.from(large)[1],
    Buffer.from(custom).toString("hex"),
    Buffer.from({ type: "Buffer", data: custom }).toString("hex"),
    Buffer.from({ length: 4, 2: 255 }).toString("hex"),
    Buffer.from({ valueOf() { return "ff"; } }, "hex").toString("hex"),
    Buffer.from(chain).toString("hex"),
    Buffer.from({ length: 1, 0: 4, valueOf() { return 99; } }).toString("hex"),
    caught(() => Buffer.from({ length: 1, 0: 4, valueOf: true })),
  ];
}
