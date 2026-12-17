import path, { _makeLong, posix, sep, delimiter } from "node:path";
import querystring, { decode, encode, escape, parse, stringify, unescape, unescapeBuffer } from "node:querystring";
import { StringDecoder } from "node:string_decoder";
import util, { callbackify, deprecate, format, inherits, inspect, isDeepStrictEqual, promisify, TextDecoder, TextEncoder, types } from "node:util";
import EventEmitter, { addAbortListener, captureRejections, captureRejectionSymbol, defaultMaxListeners, EventEmitter as NamedEmitter, errorMonitor, getEventListeners, getMaxListeners, listenerCount, once, setMaxListeners } from "node:events";
import { createSecretKey, webcrypto } from "node:crypto";
import { eventClassIdentity } from "./events.cjs";

const pathConstants = [path.sep, path.delimiter, sep, delimiter, path.posix === posix, _makeLong === path.toNamespacedPath];

const caught = (run) => {
  try {
    return run();
  } catch (error) {
    return [error.name, error.code];
  }
};

class FormatInput {
  constructor(history, withDir) { this.history = history; this.withDir = withDir; }
  get dir() { this.history.push("dir"); return this.withDir ? "/d" : ""; }
  get root() { this.history.push("root"); return "/"; }
  get base() { this.history.push("base"); return "file"; }
}

class FormatName {
  constructor(history) { this.history = history; }
  get name() { return { toString: () => { this.history.push("name"); return "file"; } }; }
  get ext() { this.history.push("ext"); return [".php"]; }
}

export function nodePathFormatAccessors() {
  const withDirectory = [];
  const withoutDirectory = [];
  const nameOrder = [];
  return [
    path.format(new FormatInput(withDirectory, true)), withDirectory,
    path.format(new FormatInput(withoutDirectory, false)), withoutDirectory,
    path.format(new FormatName(nameOrder)), nameOrder,
  ];
}

export function nodePath() {
  return [
    pathConstants, path === posix, path.posix.join("a", "b"), path["sep"],
    path.join("/foo", "bar", "baz/asdf", "quux", ".."), path.join("", "0"),
    path.resolve("/foo/bar", "./baz", "../here"), path.resolve("/a", "/b", "..", "x"),
    path.normalize("/foo/bar//baz/asdf/quux/.."), path.normalize("a/../"),
    path.normalize("../../a/"), path.normalize(""), path.normalize("///../../."),
    path.relative("/data/orandea/test/aaa", "/data/orandea/impl/bbb"),
    path.relative("/", "/a"), path.relative("/a/b", "/a"), path.relative("/a", "/a"),
    path.dirname("/foo/bar/baz/asdf/quux"), path.dirname("//x"), path.dirname("abc"),
    path.basename("/foo/bar/baz/asdf/quux.html", ".html"), path.basename("/foo", "foo"),
    path.basename("foo", "foo"), path.basename("a/0"), path.basename("//", "😀"), path.extname("index."), path.extname(".index"),
    path.extname(".index.md"), path.extname(".."), path.extname("a/b///"),
    path.isAbsolute(""), path.isAbsolute("/foo/.."), path.isAbsolute("C:\\foo"),
    path.parse("/home/user/dir/file.txt"), path.parse("/.."), path.parse("//x"), path.parse("relative"),
    path.format({ root: "/", dir: "/home/user/dir", base: "file.txt" }),
    path.format({ root: "/", name: "file", ext: "txt" }), path.format({ root: "/", name: "file", ext: ".txt" }),
    path.toNamespacedPath("/home/user"), path.toNamespacedPath(0),
    _makeLong === path.toNamespacedPath, path._makeLong("/legacy"), path._makeLong(0),
    path.format(new Date(0)), caught(() => path.format([])),
    caught(() => path.join("a", 1)), caught(() => path.basename("a", null)),
    caught(() => path.resolve(1, "/a")), caught(() => path.parse(null)),
  ];
}

class QueryOptions {
  constructor() { this.calls = []; }
  get maxKeys() { this.calls.push("max"); return 1; }
  get decodeURIComponent() { this.calls.push("decode"); return value => value; }
  get encodeURIComponent() { this.calls.push("encode"); return value => value; }
}

class ChangingCodec {
  constructor() { this.read = false; }
  get encodeURIComponent() {
    if (this.read) return null;
    this.read = true;
    return value => value;
  }
  get decodeURIComponent() { return this.encodeURIComponent; }
}

export function nodeQueryStringOptions() {
  const options = new QueryOptions();
  return [
    parse("a=b&c=d", "&", "=", options), stringify({ a: 1 }, "&", "=", options), options.calls,
    parse("a=+", "&", "=", new ChangingCodec()),
    caught(() => stringify({ a: 1 }, "&", "=", new ChangingCodec())),
  ];
}

export function nodeQueryStringCustomDecode() {
  const calls = [];
  const result = parse("a=+&b&c=%GG&&=d&d=", "&", "=", {
    decodeURIComponent(value) { calls.push(value); return "<" + value + ">"; },
  });
  return [
    result, calls,
    parse("a=+%zz", "&", "=", { decodeURIComponent: unescape }),
    parse("%41%41=é%zz"),
    caught(() => parse("a=3&a=4", "&", "=", { decodeURIComponent: v => v === "3" ? null : v })),
  ];
}

export function nodeQueryStringCustomEncode() {
  const calls = [];
  const result = stringify({ a: [], key: [1, {}, null, true], c: "x" }, "&", "=", {
    encodeURIComponent(value) { calls.push(value); return "<" + value + ">"; },
  });
  const values = ["one", "two"];
  const live = stringify({ key: values }, "&", "=", {
    encodeURIComponent(value) {
      if (value === "one") { values[1] = "changed"; values.push("extra"); }
      return value;
    },
  });
  return [result, calls, live];
}

export function nodeQueryStringSeparatorCoercion() {
  const emptyTrace = [];
  const separator = { toString() { emptyTrace.push("sep"); return "&"; } };
  const unusedAssignment = { toString() { emptyTrace.push("eq"); return "="; } };
  const assignmentTrace = [];
  let assignmentIndex = 0;
  const assignment = { toString() { assignmentTrace.push(`eq${assignmentIndex}`); return `=${++assignmentIndex}`; } };
  const ordered = { calls: 0, valueOf() { this.calls++; return "="; } };
  const pairTrace = [];
  let pairIndex = 0;
  let pairAssignmentIndex = 0;
  const pairSeparator = { toString() { pairTrace.push(`sep${pairIndex}`); return `&${++pairIndex}`; } };
  const pairAssignment = { toString() { pairTrace.push(`eq${pairAssignmentIndex}`); return `=${++pairAssignmentIndex}`; } };
  return [
    stringify({}, separator, unusedAssignment), emptyTrace,
    stringify({ a: "x", b: "y" }, "&", ordered, { encodeURIComponent: s => `${ordered.calls}:${s}` }),
    stringify({ a: 1, b: 2, c: 3 }, "&", assignment), assignmentTrace,
    stringify({ a: 1, b: 2, c: 3 }, pairSeparator, pairAssignment), pairTrace,
  ];
}

export function nodeQueryStringUnescapeFallback() {
  return [
    ["%A+%zz%2b+😀ĥ41", "hello+world", "%FF", "%4%41"].map(value => unescapeBuffer(value, true).toString("hex")),
    [{ length: 0 }, { length: 2 }, [1, 2]].map(value => unescapeBuffer(value).toString("hex")),
    caught(() => unescapeBuffer({ length: -1 })),
    caught(() => unescapeBuffer()), caught(() => unescapeBuffer(12)),
    [unescapeBuffer("a+%FF", true).toString("hex"), unescapeBuffer("a+%FF", false).toString("hex")],
    ["+%zz", "a+%FF", "%2B+%zz", "+%20", "é+%zz", "ĥ41+%zz"].map(value => unescape(value, true)),
  ];
}

export function nodeQueryString() {
  const parsed = parse("x=a+x&x=b%20c&__proto__=key&constructor=plain&x[]=%E0%A4%A");
  return [
    parsed, Object.keys(parsed), "hasOwnProperty" in parsed, decode === parse, encode === stringify,
    querystring.parse("?a=x+y"),
    parse("a==1&&b==2&&c==3", "&&", "==", { maxKeys: 2 }),
    parse("a&&b", "&", "=", { maxKeys: 2 }), parse("a&&b", "&", "=", { maxKeys: 0 }),
    parse("aab", "ab", "a"), parse("x😀=y😀z", "😀", "="),
    parse(null), parse("0=zero&2=two&1=one&01=leading"), parse("a=b==&=x&c&&"),
    stringify({ foo: "bar baz", baz: ["qux", "quux"], corge: "" }),
    encode({ word: ["é", "😀"], flag: true, nil: null, nope: undefined, n: NaN, inf: Infinity, big: 12n }, ";", ":"),
    encode({ a: [], b: [true, {}, 1], c: "!" }), escape("a+ b/é!'()*~"), unescape("+%FF%E2%82%AC%no"),
  ];
}

export function nodeStringDecoder() {
  const decoder = new StringDecoder("UTF-8");
  const euro = Buffer.from("€");
  const utf8 = [decoder.write(euro.subarray(0, 1)), decoder.write(euro.subarray(1, 2)), decoder.write(euro.subarray(2)), decoder.end()];
  const utf16 = new StringDecoder("ucs-2");
  const couple = Buffer.from("😀a", "utf16le");
  const split = [utf16.write(couple.subarray(0, 2)), utf16.write(couple.subarray(2, 5)), utf16.end(couple.subarray(5))];
  const base64 = new StringDecoder("base64");
  return [
    decoder instanceof StringDecoder, decoder.encoding, utf8, split,
    base64.write(Buffer.from("a")), base64.write(Buffer.from("bcde")), base64.end(),
    base64.write(Buffer.from("ab")), base64.end(Buffer.from("c")),
    decoder.write(Buffer.from([0xe2, 0x82])), decoder.end(), decoder.write("abc"),
    new StringDecoder("binary").end(Buffer.from([255, 233])), new StringDecoder("hex").end(Buffer.from([97, 255])),
    new StringDecoder().end(new Uint8Array([0x61])), caught(() => decoder.write(null)),
    caught(() => decoder.end(null)), caught(() => new StringDecoder("bad")),
    caught(() => new StringDecoder(false)), caught(() => new StringDecoder(0)),
  ];
}

class UtilityBase {
  method() { return "base"; }
  static staticMethod() { return "static"; }
}
class UtilityChild {}

export function nodeUtil() {
  const nested = { a: { b: { c: { d: 1 } } } };
  const circular = { name: "circle" };
  circular.self = circular;
  inherits(UtilityChild, UtilityBase);
  const child = new UtilityChild();
  const deprecated = deprecate((x) => x * 2, "the fixture uses deprecate");
  return [
    format("%s:%d:%j", "a", 1.5, { x: 1 }), format("%d:%i:%f:%s:%%", "2.5", "10x", "1.23x", Symbol("y")),
    format("%o|%O", [1], { a: 2 }), format("%j", circular), format(nested, "tail"), format("%%"), format(undefined, "x"),
    inspect(nested, { depth: 2 }), inspect(nested, { depth: 0 }), inspect(nested, { depth: null }), inspect(circular),
    inspect(new Map([["a", 1]])), inspect(new Set(["a", 1])), inspect(new Date(0)), inspect(Buffer.from("ab")),
    inspect(undefined), inspect(false), inspect(-0), inspect(12n), inspect("one\ntwo"),
    inspect(createSecretKey(Buffer.from("secret"))), util.format === format,
    [...new TextEncoder().encode("café")], new TextDecoder().decode(new Uint8Array([0x61])),
    types.isUint8Array(Buffer.from("x")), types.isUint8Array(new Uint16Array(1)), types.isArrayBuffer(new ArrayBuffer(0)),
    types.isDate(new Date(0)), types.isRegExp(/a/), types.isPromise(Promise.resolve(1)), types.isKeyObject(createSecretKey("key")),
    isDeepStrictEqual({ a: [1, NaN], b: 2 }, { b: 2, a: [1, NaN] }),
    isDeepStrictEqual({ a: 0 }, { a: -0 }), isDeepStrictEqual(new Set([{ x: 1 }, 2]), new Set([2, { x: 1 }])),
    isDeepStrictEqual(new Map([[{ k: 1 }, "v"]]), new Map([[{ k: 1 }, "v"]])),
    isDeepStrictEqual(Buffer.from("abc"), new Uint8Array([97, 98, 99])),
    child.method(), child instanceof UtilityBase, UtilityChild.super_ === UtilityBase, "super_" in UtilityChild, typeof UtilityChild.staticMethod,
    typeof deprecated, inspect(new TypeError("invalid")).split("\n")[0].replace(/^\[|\]$/g, ""),
  ];
}

export function utilTypesIsTypedArray() {
  return [
    types.isTypedArray(new Uint8Array(1)), types.isTypedArray(new Float64Array(1)),
    types.isTypedArray(new DataView(new ArrayBuffer(1))), types.isTypedArray(new ArrayBuffer(1)),
  ];
}

export function utilTypesIsArrayBufferView() {
  return [
    types.isArrayBufferView(new Uint16Array(1)), types.isArrayBufferView(new DataView(new ArrayBuffer(1))),
    types.isArrayBufferView(new ArrayBuffer(1)), types.isArrayBufferView(Buffer.from("x")),
  ];
}

export function utilTypesIsDataView() {
  return [
    types.isDataView(new DataView(new ArrayBuffer(1))),
    types.isDataView(new Uint8Array(1)), types.isDataView(new ArrayBuffer(1)),
  ];
}

export function utilTypesIsMap() {
  return [types.isMap(new Map()), types.isMap(new Set()), types.isMap(new WeakMap()), types.isMap({})];
}

export function utilTypesIsSet() {
  return [types.isSet(new Set()), types.isSet(new Map()), types.isSet(new WeakSet()), types.isSet({})];
}

export function utilTypesIsNativeError() {
  return [
    types.isNativeError(new Error("x")), types.isNativeError(new TypeError("x")),
    types.isNativeError(new UtilityComparisonError("custom")), types.isNativeError(),
    types.isNativeError({ name: "Error", message: "x" }), types.isNativeError(null),
  ];
}

export function utilTypesIsArgumentsObject() {
  return [
    types.isArgumentsObject(arguments), types.isArgumentsObject([1]),
    types.isArgumentsObject({ 0: 1, length: 1 }),
  ];
}

export function utilTypesIsUint16Array() {
  return [
    types.isUint16Array(new Uint16Array(1)), types.isUint16Array(new Uint8Array(2)),
    types.isUint16Array(new Int16Array(1)), types.isUint16Array(new DataView(new ArrayBuffer(2))),
  ];
}

export async function nodeUtilAsync() {
  const object = {
    n: 3,
    add(value, callback) { callback(null, this.n + value); },
  };
  object.asyncAdd = promisify(object.add);
  const failed = promisify((cb) => { cb(new Error("failed")); });
  let failure;
  try { await failed(); } catch (error) { failure = error.message; }
  object.callbackAdd = callbackify(async function (x) { return this.n + x; });
  const called = await new Promise((resolve) => object.callbackAdd(5, (err, value) => resolve([err, value])));
  const rejected = callbackify(() => Promise.reject(null));
  const reason = await new Promise((resolve) => rejected((error) => resolve([error.code, error.reason, error instanceof Error])));
  const key = await webcrypto.subtle.importKey("raw", Buffer.from("secret"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return [await object.asyncAdd(2), failure, called, reason, types.isCryptoKey(key), types.isKeyObject(key)];
}

class Counter extends EventEmitter {
  constructor(n) {
    super();
    this.n = n;
  }
  increment() {
    this.n += 1;
    return this.emit("count", this.n);
  }
}
class DefaultCounter extends NamedEmitter {
  value = 7;
}

export function nodeEvents() {
  const result = [];
  const counter = new Counter(0);
  const listener = function (n) { result.push(`normal:${n}:${this === counter}`); };
  const first = (n) => result.push(`first:${n}`);
  const single = (n) => result.push(`once:${n}`);
  const chain = counter.setMaxListeners(4).on("count", listener).once("count", single).prependListener("count", first);
  const before = [counter.listeners("count").length, counter.listeners("count")[2] === single, counter.listenerCount("count"), counter.listenerCount("count", null)];
  counter.increment();
  counter.removeListener("count", first);
  counter.increment();
  counter.off("count", listener);
  const empty = counter.increment();
  const event = Symbol("event");
  counter.on(event, () => {});
  counter.addListener("extra", () => {});
  const events = counter.eventNames().map((x) => String(x));
  counter.removeAllListeners(event);
  const leftover = counter.eventNames();
  counter.removeAllListeners();
  let propagated;
  const error = new RangeError("bad");
  try { counter.emit("error", error); } catch (caught) { propagated = caught === error; }
  return [
    EventEmitter === NamedEmitter, EventEmitter.EventEmitter === NamedEmitter, EventEmitter.once === once, eventClassIdentity(),
    EventEmitter.defaultMaxListeners, counter.getMaxListeners(), chain === counter,
    caught(() => counter.setMaxListeners("4")), caught(() => counter.setMaxListeners(-1)),
    counter.on === counter.addListener, counter.off === counter.removeListener,
    counter instanceof EventEmitter, counter instanceof Counter, new DefaultCounter().value, before, result, empty,
    events, leftover, counter.eventNames(), propagated, caught(() => counter.emit("error", "bad")),
  ];
}

export function nodePrependOnceListener() {
  const emitter = new EventEmitter();
  const calls = [];
  const regular = value => calls.push(`regular:${value}`);
  const onceFirst = value => calls.push(`once:${value}`);
  const chain = emitter.on("tick", regular).prependOnceListener("tick", onceFirst);
  const before = emitter.listeners("tick");
  return [
    chain === emitter, before[0] === onceFirst, before[1] === regular,
    emitter.emit("tick", 1), emitter.emit("tick", 2), calls, emitter.listenerCount("tick"),
  ];
}

export function nodeRawEventListeners() {
  const emitter = new EventEmitter();
  const calls = [];
  const onceListener = value => calls.push(`once:${value}`);
  const regular = value => calls.push(`regular:${value}`);
  emitter.once("tick", onceListener).on("tick", regular);
  const first = emitter.rawListeners("tick");
  const stable = emitter.rawListeners("tick");
  const firstWrapper = first[0];
  const count = emitter.listenerCount("tick", firstWrapper);
  firstWrapper.listener("direct");
  firstWrapper("manual");
  firstWrapper("again");
  emitter.emit("tick", "emit");
  const removable = new EventEmitter();
  removable.once("tick", onceListener);
  const wrapper = removable.rawListeners("tick")[0];
  removable.off("tick", wrapper);
  return [
    first.length, first[0] !== onceListener, first[1] === regular, first[0] === stable[0],
    Object.keys(firstWrapper), Object.hasOwn(firstWrapper, "listener"), "listener" in firstWrapper, firstWrapper.listener === onceListener, count, calls, emitter.listenerCount("tick"), removable.listenerCount("tick"),
  ];
}

export function nodeGetEventListeners() {
  const emitter = new EventEmitter();
  const first = () => {};
  const second = () => {};
  emitter.on("tick", first).once("tick", second);
  const snapshot = getEventListeners(emitter, "tick");
  snapshot.pop();
  return [
    snapshot.length, snapshot[0] === first, getEventListeners(emitter, "tick")[1] === second,
    emitter.listenerCount("tick"), caught(() => getEventListeners({}, "tick")),
  ];
}

export function nodeGetMaxListeners() {
  const emitter = new EventEmitter();
  const signal = new AbortController().signal;
  const defaultLimit = getMaxListeners(signal);
  setMaxListeners(5, signal);
  const initial = getMaxListeners(emitter);
  emitter.setMaxListeners(3);
  return [initial, getMaxListeners(emitter), defaultLimit, getMaxListeners(signal), caught(() => getMaxListeners({}))];
}

export function nodeDefaultMaxListenersExport() {
  const before = [defaultMaxListeners, EventEmitter.defaultMaxListeners];
  EventEmitter.defaultMaxListeners = 12;
  const after = [defaultMaxListeners, EventEmitter.defaultMaxListeners];
  EventEmitter.defaultMaxListeners = 10;
  return [before, after];
}

export function nodeCaptureRejectionSymbol() {
  return [
    captureRejectionSymbol === EventEmitter.captureRejectionSymbol,
    captureRejectionSymbol === Symbol.for("nodejs.rejection"),
    String(captureRejectionSymbol),
  ];
}

export function nodeCaptureRejectionsFlag() {
  const before = [captureRejections, EventEmitter.captureRejections];
  EventEmitter.captureRejections = true;
  const after = [captureRejections, EventEmitter.captureRejections];
  const invalid = caught(() => { EventEmitter.captureRejections = 1; });
  EventEmitter.captureRejections = false;
  return [before, after, invalid];
}

export async function nodeEventsGlobalCapture() {
  EventEmitter.captureRejections = true;
  const emitter = new EventEmitter();
  EventEmitter.captureRejections = false;
  const failed = once(emitter, "error");
  emitter.on("work", value => Promise.reject(new Error(`failed:${value}`)));
  const emitted = emitter.emit("work", 7);
  const [reason] = await failed;
  return [emitted, reason.message, EventEmitter.captureRejections, emitter.eventNames()];
}

export async function nodeEventsInstanceCapture() {
  const emitter = new EventEmitter({ captureRejections: true });
  const failed = once(emitter, "error");
  emitter.on("work", value => Promise.reject(new Error(`instance:${value}`)));
  const emitted = emitter.emit("work", 8);
  const [reason] = await failed;
  const invalid = caught(() => new EventEmitter({ captureRejections: 1 }));
  return [emitted, reason.message, invalid, EventEmitter.captureRejections];
}

export async function nodeEventsCustomCapture() {
  const emitter = new EventEmitter({ captureRejections: true });
  const seen = [];
  let resolveCaptured;
  const captured = new Promise(resolve => { resolveCaptured = resolve; });
  emitter[captureRejectionSymbol] = function (reason, name, value) {
    seen.push([reason.message, name, value, this === emitter]);
    resolveCaptured();
  };
  emitter.on("error", () => seen.push("error"));
  emitter.on("work", value => Promise.reject(new Error("custom")));
  emitter.emit("work", 9);
  await captured;
  return [seen, emitter.listenerCount("error")];
}

export async function nodeAddAbortListener() {
  const removedController = new AbortController();
  const removedCalls = [];
  const removed = addAbortListener(removedController.signal, () => removedCalls.push("removed"));
  const disposable = [typeof removed, Object.getOwnPropertySymbols(removed).map(String), typeof removed[Symbol.dispose]];
  removed[Symbol.dispose]();
  removedController.abort();

  const activeController = new AbortController();
  const activeCalls = [];
  const active = addAbortListener(activeController.signal, (...args) => activeCalls.push(args.length));
  const before = getEventListeners(activeController.signal, "abort").length;
  activeController.abort();
  const after = getEventListeners(activeController.signal, "abort").length;
  active[Symbol.dispose]();

  const earlyCalls = [];
  addAbortListener(AbortSignal.abort("early"), (...args) => earlyCalls.push(args.length));
  await Promise.resolve();
  return [disposable, removedCalls, before, activeCalls, after, earlyCalls];
}

export function nodeSetMaxListeners() {
  const first = new EventEmitter();
  const second = new EventEmitter();
  const result = setMaxListeners(3, first, second);
  const previous = EventEmitter.defaultMaxListeners;
  const reset = new EventEmitter().setMaxListeners(2);
  setMaxListeners(undefined, reset);
  setMaxListeners(7);
  const changedDefault = new EventEmitter().getMaxListeners();
  EventEmitter.defaultMaxListeners = previous;
  const partial = new EventEmitter();
  const invalid = caught(() => setMaxListeners(4, partial, {}));
  return [
    result, first.getMaxListeners(), second.getMaxListeners(), changedDefault, invalid, partial.getMaxListeners(),
    reset.getMaxListeners(), getEventListeners === EventEmitter.getEventListeners,
    getMaxListeners === EventEmitter.getMaxListeners, setMaxListeners === EventEmitter.setMaxListeners,
  ];
}

class CustomEmitter extends EventEmitter {
  listeners(name) { return [name, this.limit]; }
  listenerCount() { return this.limit; }
  setMaxListeners(limit) { this.limit = limit; }
}

export function nodeLegacyListenerCount() {
  const custom = new CustomEmitter();
  setMaxListeners(4, custom);
  const emitter = new EventEmitter();
  const listener = () => {};
  emitter.on("tick", listener).once("tick", listener);
  return [
    listenerCount === EventEmitter.listenerCount,
    getEventListeners(custom, "tick"), listenerCount(custom, "tick"),
    listenerCount(emitter, "tick"), EventEmitter.listenerCount(emitter, "tick"),
    listenerCount({}, "tick"), listenerCount({ listenerCount() { return 42; } }, "tick"),
    caught(() => listenerCount(null, "tick")),
  ];
}

export function nodeErrorMonitor() {
  const unhandled = new EventEmitter();
  const calls = [];
  const error = new Error("failed");
  unhandled.on(errorMonitor, value => calls.push(`monitor:${value.message}`));
  let propagated = false;
  try { unhandled.emit("error", error); } catch (caughtError) { propagated = caughtError === error; }
  const handled = new EventEmitter();
  handled.on(errorMonitor, () => calls.push("monitor:handled"));
  handled.on("error", () => calls.push("error:handled"));
  return [
    errorMonitor === EventEmitter.errorMonitor, propagated,
    handled.emit("error", new Error("handled")), calls,
  ];
}

export function nodeEventRegistrationName() {
  const emitter = new EventEmitter();
  const names = [];
  emitter.on("newListener", name => names.push([typeof name, name]));
  const removed = [];
  const listener = () => {};
  emitter.on("removeListener", name => removed.push([typeof name, name]));
  emitter.on("1", listener);
  emitter.off(1, listener);
  emitter.once(2, listener);
  emitter.emit("2");
  emitter.on(3, listener);
  once(emitter, 3);
  emitter.emit(3);
  emitter.on("label", () => {});
  emitter.on(4, listener);
  emitter.removeAllListeners(4);
  return [names, removed, emitter.eventNames(), emitter.listenerCount("3")];
}

export function nodeEventRemovalSnapshot() {
  const emitter = new EventEmitter();
  const removed = [];
  const listener = () => {};
  emitter.on("x", listener);
  emitter.on("removeListener", name => {
    removed.push(name);
    if (name === "x") emitter.on("z", listener);
  });
  emitter.removeAllListeners();
  return [removed, emitter.eventNames()];
}

export function nodeRemoveAllOnceIdentity() {
  const emitter = new EventEmitter();
  const removed = [];
  const regular = () => {};
  const onceListener = () => {};
  emitter.on("removeListener", (name, listener) => removed.push([
    name,
    listener === regular,
    listener === onceListener,
    Object.hasOwn(listener, "listener"),
    listener.listener === onceListener,
  ]));
  emitter.on("x", regular).once("x", onceListener);
  emitter.once("y", onceListener);
  emitter.removeAllListeners("x");
  emitter.removeAllListeners("y");
  return [removed, emitter.eventNames()];
}

export async function nodeEventsAsync() {
  const emitter = new EventEmitter();
  const pending = once(emitter, "ready");
  emitter.emit("ready", "a", 2);
  const resolved = await pending;
  const failed = once(emitter, "data");
  emitter.emit("error", new Error("failed"));
  let message;
  try { await failed; } catch (error) { message = error.message; }
  const pendingError = once(emitter, "error");
  emitter.emit("error", "caught");
  const failedSetup = new EventEmitter();
  failedSetup.on("newListener", name => {
    if (name === "error") throw new Error("registration");
  });
  let registration;
  let mode = "synchronous";
  try {
    const rejectedRegistration = once(failedSetup, "data");
    mode = "promise";
    await rejectedRegistration;
  } catch (error) {
    registration = [mode, error.message, failedSetup.listenerCount("data")];
  }
  return [resolved, message, await pendingError, emitter.eventNames(), registration];
}

export async function nodeEventsAbortSignal() {
  const aborted = new EventEmitter();
  const controller = new AbortController();
  const pending = once(aborted, "ready", { signal: controller.signal });
  const before = [aborted.listenerCount("ready"), aborted.listenerCount("error")];
  controller.abort("stop");
  let abortError;
  try { await pending; } catch (error) { abortError = [error.name, error.code, Object.hasOwn(error, "cause"), "cause" in error, error.cause]; }

  const resolved = new EventEmitter();
  const later = new AbortController();
  const order = [];
  const skipped = () => order.push("skipped");
  later.signal.addEventListener("abort", () => {
    order.push("first");
    later.signal.removeEventListener("abort", skipped);
  });
  const value = once(resolved, "ready", { signal: later.signal });
  later.signal.addEventListener("abort", skipped);
  later.signal.addEventListener("abort", () => order.push("last"));
  resolved.emit("ready", "done");
  const remaining = getEventListeners(later.signal, "abort").length;
  later.abort("late");

  let preAborted;
  try { await once(new EventEmitter(), "ready", { signal: AbortSignal.abort("early") }); }
  catch (error) { preAborted = [error.name, error.code, Object.hasOwn(error, "cause"), "cause" in error, error.cause]; }
  let invalid;
  try { await once(new EventEmitter(), "ready", { signal: 0 }); }
  catch (error) { invalid = [error.name, error.code]; }

  const early = new AbortController();
  const racing = new EventEmitter();
  early.signal.addEventListener("abort", () => racing.emit("ready", "early"));
  const winner = once(racing, "ready", { signal: early.signal });
  early.abort();

  const interrupted = [];
  for (const event of ["ready", "error"]) {
    const emitter = new EventEmitter();
    const source = new AbortController();
    const wait = once(emitter, "ready", { signal: source.signal });
    emitter.on("removeListener", name => {
      if (name !== event) throw new Error("cleanup");
    });
    try { emitter.emit(event, "value"); } catch (error) { interrupted.push(error.message); }
    source.abort("after cleanup");
    try { await wait; } catch (error) { interrupted.push([error.code, error.cause]); }
  }

  return [before, abortError, aborted.eventNames(), await value, resolved.eventNames(), remaining, order, preAborted, invalid, await winner, interrupted];
}

class ThrowingEventOptions {
  get signal() { throw new Error("signal getter"); }
}

export async function nodeOnceOptions() {
  const results = [];
  for (const options of [null, [], 2, new ThrowingEventOptions()]) {
    const emitter = new EventEmitter();
    let mode = "sync";
    try {
      const pending = once(emitter, "ready", options);
      mode = "promise";
      const names = emitter.eventNames();
      emitter.emit("ready");
      results.push([names, await pending]);
    } catch (error) {
      results.push([mode, error.code || error.message, emitter.eventNames()]);
    }
  }
  return results;
}

export function utilFormatCssModifier() {
  return [
    format("%c%s", "color:red", "hello"),
    format("%s %c %%", "hello"),
    format("%c alone"),
    format("%cx", {}, "tail"),
    format("%%c", "blue"),
  ];
}

class UtilityComparisonError extends Error {}

class ObservedError extends Error {
  reads = [];
  get message() { this.reads.push("message"); return ""; }
  get name() { this.reads.push("name"); return "Error"; }
  get cause() { this.reads.push("cause"); return undefined; }
  get errors() { this.reads.push("errors"); return []; }
}

export function utilDeepEqualErrorFields() {
  const observed = new ObservedError();
  const explicit = new ObservedError(undefined, { cause: undefined });
  const withCause = new UtilityComparisonError("message", { cause: { code: 1 } });
  const matching = new UtilityComparisonError("message", { cause: { code: 1 } });
  withCause.stack = "one";
  matching.stack = "two";
  return [
    isDeepStrictEqual(observed, explicit), observed.reads, explicit.reads,
    isDeepStrictEqual(new UtilityComparisonError("first"), new UtilityComparisonError("second")),
    isDeepStrictEqual(new UtilityComparisonError(), new UtilityComparisonError("")),
    isDeepStrictEqual(new UtilityComparisonError("message"), new UtilityComparisonError("message", { cause: undefined })),
    isDeepStrictEqual(withCause, matching),
    isDeepStrictEqual(withCause, new UtilityComparisonError("message", { cause: { code: 2 } })),
  ];
}

export function utilDeepEqualUrlValues() {
  const left = new URL("https://example.test/a");
  const right = new URL("HTTPS://EXAMPLE.TEST:443/a");
  const normalized = isDeepStrictEqual({ url: left }, { url: right });
  right.searchParams.set("x", "1");
  const changed = isDeepStrictEqual(left, right);
  left.search = "x=1";
  return [normalized, changed, isDeepStrictEqual(left, right), isDeepStrictEqual(left, right.href)];
}

export function utilInspectHiddenSymbolKeys() {
  const hidden = {};
  const visible = { [Symbol("shown")]: 2 };
  Object.defineProperty(hidden, Symbol("flag"), { value: 1 });
  return [
    inspect(hidden),
    inspect(visible),
    inspect(hidden, { showHidden: true }),
    format("%o", hidden),
    inspect({ x: hidden }, { depth: 0 }),
    inspect({ x: hidden }, { depth: 0, showHidden: true }),
  ];
}

export function utilInspectArrayBufferContents() {
  const bytes = new Uint8Array([0, 31, 255]).buffer;
  return [
    inspect(bytes),
    inspect(new ArrayBuffer(0)),
    inspect({ bytes }, { depth: 0 }),
    inspect(new ArrayBuffer(7)),
    inspect(new ArrayBuffer(101)),
    inspect(bytes, { maxArrayLength: 2 }),
    inspect([1, 2, 3], { maxArrayLength: 1e19 }),
    inspect(bytes, { maxArrayLength: 1e19 }),
    caught(() => inspect(bytes, { maxArrayLength: -1 })),
    inspect({ bytes }, { maxArrayLength: 0 }),
    inspect(Buffer.from([4, 5, 6, 7]).subarray(1, 3)),
    inspect([1, 2, 3], { maxArrayLength: 1 }),
    inspect(new Uint8Array([0, 1]), { maxArrayLength: 0 }),
    inspect(new Map([[1, 2], [3, 4]]), { maxArrayLength: 1 }),
    inspect(new Set([1, 2, 3]), { maxArrayLength: 1 }),
  ];
}
