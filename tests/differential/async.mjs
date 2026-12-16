// Promise ordering, generators and async iteration. Every export runs under Node and through the
// generated PHP; the logs must match exactly, because job order is observable in JavaScript.
// See docs/decisions/2026-11-07-promises-generators-streams.md.

const tick = () => null;

// Interleaving of async bodies, reaction chains and the caller's own awaits.
export async function interleaving() {
  const log = [];
  const body = async (name) => {
    log.push(name + ":1");
    await tick();
    log.push(name + ":2");
    await null;
    log.push(name + ":3");
  };
  Promise.resolve().then(() => log.push("then:1")).then(() => log.push("then:2")).then(() => log.push("then:3"));
  body("a");
  body("b");
  log.push("sync");
  await Promise.resolve();
  log.push("root");
  await null;
  await null;
  await null;
  return log;
}

// Adoption costs: an async function returning a promise, a thenable, and Promise.resolve(promise).
export async function adoption() {
  const log = [];
  const returnsPromise = async () => Promise.resolve("p");
  const thenable = { then(resolve) { log.push("thenable.then"); resolve("t"); } };
  returnsPromise().then((v) => log.push("async-returned:" + v));
  Promise.resolve(thenable).then((v) => log.push("thenable:" + v));
  const native = Promise.resolve("n");
  log.push(Promise.resolve(native) === native ? "same" : "wrapped");
  native.then(() => log.push("n1")).then(() => log.push("n2")).then(() => log.push("n3")).then(() => log.push("n4"));
  for (let i = 0; i < 6; i++) await null;
  return log;
}

function thenableArguments() {
  arguments.then = resolve => resolve("arguments");
  return arguments;
}
class LoggedThenable {
  static then(resolve) { resolve("static"); }
  constructor(history) { this.history = history; }
  get then() {
    this.history.push("lookup");
    if (this.items) this.items[1] = 13;
    return resolve => { this.history.push("settle thenable"); resolve(10); };
  }
}

// Combinators with mixed values and rejection propagation.
export async function combinators() {
  const log = [];
  const later = async (v) => { await null; log.push("later:" + v); return v; };
  const all = await Promise.all([later(1), 2, Promise.resolve(3), later(4)]);
  log.push("all:" + all.join(","));
  const settled = await Promise.allSettled([Promise.reject("no"), later(5), 6]);
  log.push("settled:" + settled.map((s) => s.status + "=" + (s.status === "fulfilled" ? s.value : s.reason)).join(","));
  const raced = await Promise.race([later("slow"), "fast"]);
  log.push("race:" + raced);
  try {
    await Promise.all([later(7), Promise.reject(new Error("first")), Promise.reject(new Error("second"))]);
  } catch (error) {
    log.push("all-rejected:" + error.message);
  }
  const chained = await Promise.reject(new Error("boom"))
    .then(() => "skipped")
    .catch((error) => "caught:" + error.message)
    .finally(() => log.push("finally"));
  log.push(chained);
  try {
    await Promise.resolve(1).finally(() => { throw new Error("from-finally"); });
  } catch (error) {
    log.push("finally-throw:" + error.message);
  }
  const executed = await new Promise((resolve, reject) => {
    log.push("executor");
    resolve("first");
    reject(new Error("ignored"));
    resolve("ignored");
  });
  log.push(executed);
  try {
    await new Promise(() => { throw new TypeError("executor-throw"); });
  } catch (error) {
    log.push(error.name + ":" + error.message);
  }
  try { await Promise.reject("plain"); } catch (value) { log.push("non-error:" + typeof value + ":" + value); }
  log.push(await LoggedThenable, await thenableArguments());
  // A second settlement must not win while the first is being adopted.
  const value = {};
  const settledFirst = Promise.resolve(value);
  value.then = resolve => resolve("adopted first");
  log.push(await Promise.race([settledFirst, "later"]), await Promise.any([settledFirst, "later"]));
  // Lookup of a thenable may change the next array element before it is read.
  const items = [new LoggedThenable(log), 12];
  items[0].items = items;
  log.push((await Promise.all(items))[1]);
  function* iterable(history, throwOnSecond) {
    history.push("first item");
    yield new LoggedThenable(history);
    history.push("second item");
    if (throwOnSecond) throw new RangeError("iterator failed");
    yield 11;
  }
  log.push((await Promise.all(iterable(log, false))).join(","));
  try {
    await Promise.race(iterable(log, true));
  } catch (error) {
    log.push(error.name);
  }
  return log;
}

// A rejection handled in a later job is not unhandled; handler end drains the queue first.
export async function lateHandling() {
  const log = [];
  const rejected = Promise.reject(new Error("late"));
  await null;
  rejected.catch((error) => log.push("handled:" + error.message));
  Promise.resolve().then(() => log.push("drained-after-return"));
  return log;
}

// Sync generators: next/return/throw, yield*, finally on early exit.
function* counter(log, limit) {
  try {
    for (let i = 0; i < limit; i++) {
      const sent = yield i;
      if (sent !== undefined) log.push("sent:" + sent);
    }
    return "done";
  } finally {
    log.push("counter-finally");
  }
}
function* outer(log) {
  const inner = yield* counter(log, 2);
  log.push("inner-returned:" + inner);
  yield "tail";
}
function* cleanup(log) {
  try { yield 1; } finally { yield "from-finally"; log.push("cleanup-done"); }
}
class BrokenStep {
  get done() { throw new RangeError("done"); }
}
export function generators() {
  const log = [];
  const it = counter(log, 3);
  log.push(JSON.stringify(it.next("ignored")));
  log.push(JSON.stringify(it.next("x")));
  log.push(JSON.stringify(it.return("early")));
  log.push(JSON.stringify(it.next()));
  for (const v of counter(log, 10)) { log.push("loop:" + v); if (v === 1) break; }
  log.push([...outer(log)].join(","));
  const thrown = counter(log, 3);
  thrown.next();
  try { thrown.throw(new Error("into")); } catch (error) { log.push("rethrown:" + error.message); }
  log.push(JSON.stringify(thrown.next()));
  const c = cleanup(log);
  c.next();
  log.push(JSON.stringify(c.return("r")));
  log.push(JSON.stringify(c.next()));
  const wrap = iterator => ({ [Symbol.iterator]() { return iterator; } });
  log.push([...wrap([1, 2].values())].join(","));
  // The iterator record keeps the first next method, even if a step replaces it.
  let index = 0;
  const changing = {
    next() {
      if (++index === 1) this.next = () => ({ done: true });
      return index <= 2 ? { value: index } : { done: true };
    },
  };
  log.push([...wrap(changing)].join(","));
  const close = () => { log.push("closed"); return { done: true }; };
  const source = wrap({ next: () => ({ value: 9 }), return: close });
  const [one] = source;
  log.push(one);
  const broken = wrap({ next: () => new BrokenStep(), return: close });
  try { for (const value of broken) log.push(value); } catch (error) { log.push(error.name); }
  try {
    for (const value of wrap({ next: () => [], return: () => null })) { log.push(value); break; }
  } catch (error) { log.push(error.name); }
  function* delegate(input) { yield* input; }
  const delegated = delegate(source);
  delegated.next();
  try { delegated.throw("error"); } catch (error) { log.push(error.name); }
  const mapped = counter(log, 3);
  try { Array.from(mapped, () => { throw new RangeError("mapper"); }); } catch (error) { log.push(error.name); }
  log.push(mapped.next().done);
  const original = [1, 2];
  const copy = Array.from(original);
  original.push(3);
  log.push(copy.join(","));
  return log;
}

// Async generators and for await: pagination with yield*, early exit closes the source.
const store = { "a/1": "x", "a/2": "yy", "b/1": "zzz", "a/3": "w", c: "" };
function list(opts) {
  const keys = Object.keys(store).sort();
  const start = opts.cursor ? Number(opts.cursor) : 0;
  const items = keys.slice(start, start + opts.limit).map((key) => ({ key, size: store[key].length }));
  return Promise.resolve({ items, cursor: start + opts.limit < keys.length ? String(start + opts.limit) : undefined });
}
async function* listAll(limit) {
  let cursor;
  while (true) {
    const page = await list(cursor ? { limit, cursor } : { limit });
    yield* page.items;
    cursor = page.cursor;
    if (!cursor) return;
  }
}
async function* search(log, prefix, max) {
  let found = 0;
  try {
    for await (const file of listAll(2)) {
      if (file.key.startsWith(prefix)) {
        yield file.key;
        found += 1;
        if (found >= max) return;
      }
    }
  } finally {
    log.push("search-finally");
  }
}
class BrokenCleanup {
  get done() { throw new RangeError("cleanup done"); }
  get value() { throw new TypeError("cleanup value"); }
}
function* syncCleanup(history) {
  try {
    yield 1;
  } finally {
    yield Promise.resolve().then(() => history.push("sync cleanup"));
  }
}
export async function pagination() {
  const log = [];
  for await (const file of listAll(2)) log.push(file.key + ":" + file.size);
  for await (const key of search(log, "a/", 2)) log.push("found:" + key);
  for await (const key of search(log, "", 9)) { log.push("first:" + key); break; }
  for await (const v of [Promise.resolve("sync-source"), "plain"]) log.push(v);
  const it = listAll(10);
  const pair = await Promise.all([it.next(), it.next()]);
  log.push("queued:" + pair[0].value.key + "," + pair[1].value.key);
  log.push(JSON.stringify(await it.return("stop")));
  const source = {
    [Symbol.iterator]: () => ({
      next: () => ({ value: 1 }),
      return: () => ({ done: true, value: Promise.reject(new Error("cleanup failed")) }),
    }),
  };
  try { for await (const value of source) break; } catch (error) { log.push(error.message); }
  function* syncValues() {
    yield Promise.resolve(7);
    return Promise.resolve(9);
  }
  async function* delegateValues() {
    return yield* syncValues();
  }
  const delegate = delegateValues();
  log.push(["sync delegate", (await delegate.next()).value, (await delegate.next()).value].join(":"));
  function* syncReturnsRejection() {
    if (false) yield null;
    return Promise.reject(new Error("final return"));
  }
  try {
    for await (const ignored of syncReturnsRejection()) log.push(ignored);
    log.push("unexpected completion");
  } catch (error) {
    log.push(error.message);
  }
  for await (const ignored of syncCleanup(log)) {
    break;
  }
  log.push("after sync cleanup");
  // Await the adapted next result even for an exhausted iterator, and return on break.
  const consume = async values => {
    for await (const value of values) { log.push(value); break; }
    log.push("after");
  };
  const empty = consume([]);
  const first = consume([1]);
  const ticks = Promise.resolve().then(() => log.push("tick1")).then(() => log.push("tick2")).then(() => log.push("tick3"));
  await Promise.all([empty, first, ticks]);
  const broken = {
    [Symbol.iterator]: () => ({ next: () => ({ value: 1 }), return: () => new BrokenCleanup() }),
  };
  try { for await (const value of broken) break; } catch (error) { log.push(error.message); }
  return log;
}

// WHATWG streams as pull-driven chunk queues: pull on demand, transforms, tee and pipeTo.
export async function streams() {
  const log = [];
  let n = 0;
  const source = new ReadableStream({
    start() { log.push("start"); },
    async pull(controller) {
      log.push("pull" + n);
      await null;
      if (n < 3) controller.enqueue("c" + n++);
      else controller.close();
    },
  });
  const reader = source.getReader();
  while (true) {
    const result = await reader.read();
    if (result.done) break;
    log.push("read:" + result.value);
  }
  reader.releaseLock();
  const upper = new TransformStream({
    transform(chunk, controller) { controller.enqueue(chunk.toUpperCase()); },
    flush(controller) { controller.enqueue("END"); },
  });
  const letters = new ReadableStream({ start(controller) { controller.enqueue("a"); controller.enqueue("b"); controller.close(); } });
  for await (const chunk of letters.pipeThrough(upper)) log.push("piped:" + chunk);
  const branches = new ReadableStream({ start(controller) { controller.enqueue("x"); controller.close(); } }).tee();
  for await (const chunk of branches[0]) log.push("tee0:" + chunk);
  for await (const chunk of branches[1]) log.push("tee1:" + chunk);
  const sink = [];
  const writable = new WritableStream({
    async write(chunk) { await null; sink.push(chunk); },
    close() { log.push("sink:" + sink.join("")); },
  });
  await new ReadableStream({ start(controller) { for (const x of ["1", "2", "3"]) controller.enqueue(x); controller.close(); } }).pipeTo(writable);
  let cancelled = "no";
  const endless = new ReadableStream({ pull(controller) { controller.enqueue("tick"); }, cancel(reason) { cancelled = String(reason); } });
  for await (const chunk of endless) { log.push(chunk); break; }
  log.push("cancelled:" + cancelled);
  try { new ReadableStream().getReader(); source.getReader(); source.getReader(); } catch (error) { log.push(error.name); }
  return log;
}

// Failure paths: a failing transform errors the readable side, Promise.any keeps every reason,
// and throw() into `yield*` over a built-in iterator becomes a TypeError in the outer generator.
function* delegating(log) {
  try { yield* [1, 2]; } catch (error) { log.push("outer:" + error.name); }
}
export async function failures() {
  const log = [];
  const failing = new TransformStream({ transform() { throw new Error("bad"); } });
  const source = new ReadableStream({ start(controller) { controller.enqueue("a"); controller.close(); } });
  try {
    for await (const chunk of source.pipeThrough(failing)) log.push(chunk);
  } catch (error) {
    log.push("pipe:" + error.message);
  }
  try {
    await Promise.any([Promise.reject(1), Promise.reject(2)]);
  } catch (error) {
    log.push(error.name + ":" + JSON.stringify(error.errors) + ":" + error.message);
  }
  const it = delegating(log);
  it.next();
  it.throw(new Error("x"));
  return log;
}
