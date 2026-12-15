// Shared lazy singleton loaders for the in-browser Rust/OXC WASM compiler, file tree bundle,
// and per-example Playground catalog modules. Both <sp-play> and <sp-sandbox> reuse the same
// instantiated compiler so compiler.wasm is fetched once.
const base = new URL(".", import.meta.url);
let compilerPromise;
let treesPromise;
let legacyCatalogPromise;
const examplePromises = new Map();

// Multiple sandboxes can compile concurrently. Route replies to the initiating
// widget, and let existing widgets reconnect if a worker fails after startup.
function startCompiler() {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(SP_COMPILER_WORKER, base), { type: "module", name: "SpacePress compiler" });
    const pending = new Map();
    let nextId = 0;
    let stopped = false;

    function stop(error) {
      if (stopped) return;
      stopped = true;
      worker.terminate();
      compilerPromise = undefined;
      reject(error);
      for (const job of pending.values()) job.reject(error);
      pending.clear();
    }

    function compile(request) {
      if (stopped) return loadCompiler().then(compiler => compiler.compile(request));
      return new Promise((resolve, reject) => {
        const id = ++nextId;
        worker.postMessage({ id, request });
        pending.set(id, { resolve, reject });
      });
    }

    worker.onmessage = ({ data }) => {
      if (data.ready) return resolve({ compile });
      if (data.id === undefined) return stop(new Error(data.error));
      const job = pending.get(data.id);
      if (!job) return;
      pending.delete(data.id);
      if (data.error) job.reject(new Error(data.error));
      else job.resolve(data.result);
    };
    worker.onerror = event => {
      event.preventDefault();
      stop(new Error(event.message || "The compiler worker failed to start."));
    };
    worker.addEventListener("messageerror", () => stop(new Error("Could not read the compiler response.")));
  });
}

export function loadCompiler() {
  if (!compilerPromise) {
    const starting = startCompiler();
    compilerPromise = starting;
    // Playground starts loading before it awaits the example. Observe early
    // failures and allow a fresh attempt, including synchronous Worker errors.
    starting.catch(() => { if (compilerPromise === starting) compilerPromise = undefined; });
  }
  return compilerPromise;
}

export function loadTrees() {
  // An older tab can outlive the hashed tree bundle. Use native file controls then.
  treesPromise ??= import(new URL(SP_TREES, base).href).catch(() => null);
  return treesPromise;
}

export function filePicker(host, label, paths, selected, onSelect) {
  const picker = document.createElement("select");
  picker.setAttribute("aria-label", label);
  picker.style.maxWidth = "100%";
  picker.append(...paths.map((path) => new Option(path, path)));
  picker.value = selected;
  picker.onchange = () => onSelect(picker.value);
  host.replaceChildren(picker);
}

export function getPlayIndex() {
  return SP_PLAY_INDEX;
}

async function fetchLegacyCatalog() {
  let response = await fetch(new URL("play-data-v2.json", base));
  // A tab can outlive a rollback to a release with only the text catalog.
  if (response.status === 404) response = await fetch(new URL("play-data.json", base));
  if (!response.ok) throw new Error(`Could not load playground data (HTTP ${response.status})`);
  return response.json();
}

async function fetchExample(name) {
  const entry = SP_PLAY_INDEX.examples[name];
  try {
    const mod = await import(new URL(entry.file, base).href);
    return { example: mod.default, plugins: SP_PLAY_INDEX.plugins, platform: SP_PLAY_INDEX.platform };
  } catch {
    // Older releases or rollbacks only have the JSON catalogs.
    legacyCatalogPromise ??= fetchLegacyCatalog().catch((error) => {
      legacyCatalogPromise = undefined;
      throw error;
    });
    const data = await legacyCatalogPromise;
    if (!Object.hasOwn(data.examples, name)) throw new Error(`Unknown playground example "${name}"`);
    return { example: data.examples[name], plugins: data.plugins, platform: data.platform };
  }
}

export function loadPlayExample(name) {
  if (!examplePromises.has(name)) {
    const promise = fetchExample(name);
    examplePromises.set(name, promise);
    promise.catch(() => examplePromises.delete(name));
  }
  return examplePromises.get(name);
}
