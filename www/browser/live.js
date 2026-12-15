import { fileView, mountEditor } from "./highlight.js";
import { Editor } from "@pierre/diffs/edit";
import { loadCompiler } from "./compiler-shared.js";

let worker, sequence = 0;
const waiting = new Map();
function run(chapter, files, state) {
  if (!worker) {
    const active = new Worker(new URL("preview-worker.js", import.meta.url), { type: "module" });
    worker = active;
    active.onmessage = ({ data: { id, error, value } }) => {
      if (worker !== active) return;
      const job = waiting.get(id);
      if (!job) return;
      waiting.delete(id);
      if (error) job.reject(new Error(error));
      else job.resolve(value);
    };
    const fail = () => {
      if (worker !== active) return;
      for (const job of waiting.values()) job.reject(new Error("Couldn’t load the preview. Try again."));
      waiting.clear();
      active.terminate();
      worker = undefined;
    };
    active.onerror = (event) => {
      event.preventDefault();
      fail();
    };
    active.addEventListener("messageerror", fail);
  }
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    waiting.set(id, { resolve, reject });
    worker.postMessage({ id, chapter, files, state });
  });
}

async function check(files) {
  const sources = { "spacepress.config.ts": 'import { defineConfig } from "spacepress"; export default defineConfig({ name: "sandbox" });' };
  for (const [file, text] of Object.entries(files)) {
    if (text.length > 20000) throw new Error("Keep the example under 20,000 characters.");
    if (file === "client.js") continue;
    const path = file.endsWith(".tsx") ? "sp/components/" + file : file === "rsvp.ts" ? "sp/rsvp.ts" : file;
    sources[path] = text;
  }
  if (files["EventCard.tsx"]) sources["sp/app/page.tsx"] = 'import { EventCard } from "../components/EventCard"; export default function Home() { return <EventCard />; }';
  const compiler = await loadCompiler();
  const { check } = await compiler.compile({ name: "sandbox", files: sources });
  if (!check.ok) {
    const d = check.diagnostics[0];
    throw new Error(`${d.location ? d.location.file + " · line " + d.location.line + " · " : ""}${d.code} ${d.message}`);
  }
}

// Only inert text and form controls cross from the editable example to the document.
function element(node) {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node !== "object") return String(node);
  const { tag, props, children } = node;
  if (!["section", "div", "p", "span", "strong", "em", "small", "h2", "h3", "h4", "form", "label", "input", "button", "br"].includes(tag)) {
    throw new Error("Unsupported element in the local preview.");
  }
  const el = document.createElement(tag);
  if (props.className === "event-actions") el.className = "event-actions";
  if (tag === "input") {
    el.type = "number";
    el.name = "seats";
    el.value = props.defaultValue ?? "";
  }
  for (const key of ["min", "max", "step", "required", "disabled", "role", "aria-label"]) {
    if (props[key] != null && props[key] !== false) el.setAttribute(key, props[key]);
  }
  el.append(...children.map(element));
  return el;
}

function source(host, change) {
  const node = host.querySelector("sp-code");
  const name = node.getAttribute("file");
  const initial = node.dataset.spSource ??= node.textContent.trim();
  const view = fileView({ theme: "github-dark-default", themeType: "dark", overflow: "wrap", disableFileHeader: true });
  node.replaceChildren();
  node.classList.add("sp-drawn");
  const edit = host.querySelector(".live-edit");
  const reset = host.querySelector(".live-reset");
  const copy = host.querySelector(".live-copy");
  reset.hidden = true;
  edit.hidden = false;
  copy.textContent = "Copy";
  const editor = new Editor("file", {
    onChange({ file }) {
      reset.hidden = file.contents === initial;
      edit.hidden = !reset.hidden;
      change();
    },
  });
  let ready = false;
  edit.disabled = true;
  const detach = mountEditor(view, editor, node, name, initial, () => {
    ready = true;
    edit.disabled = false;
  });
  const read = () => ready ? editor.getText() : initial;
  edit.onclick = () => editor.focus();
  reset.onclick = () => {
    const lines = editor.getText().split("\n");
    const start = { line: 0, character: 0 };
    const end = { line: lines.length - 1, character: lines.at(-1).length };
    editor.applyEdits([{ range: { start, end }, newText: initial }]);
    node.scrollTop = 0;
  };
  let timer;
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(read());
      copy.textContent = "Copied";
    } catch { copy.textContent = "Copy failed"; }
    clearTimeout(timer);
    timer = setTimeout(() => { copy.textContent = "Copy"; }, 1400);
  };
  return { name, initial, read, dispose() { clearTimeout(timer); detach(); view.cleanUp(); } };
}

class LiveExample extends HTMLElement {
  connectedCallback() {
    this.chapter = this.closest("article").id;
    this.querySelectorAll(".live-status, .local-preview").forEach(el => el.remove());
    const original = this.querySelector(".event-demo");
    if (original) original.hidden = original.inert = false;
    this.roleName = "visitor";
    this.quantity = 1;
    this.revision ??= 0;
    this.model = null;
    this.inputs = [...this.querySelectorAll(".sp-code-copy")].map(host => source(host, () => this.update(true)));
    this.status = document.createElement("div");
    this.status.className = "live-status";
    this.status.setAttribute("role", "status");
    this.querySelector(".feature-source").append(this.status);
    this.addEventListener("click", this.clickDemo);
    this.addEventListener("change", this.delay);
    this.addEventListener("submit", this.submit);
    if (this.chapter === "api") {
      if (typeof IntersectionObserver === "undefined") return this.update();
      this.approaching = new IntersectionObserver((entries, observer) => {
        if (observer === this.approaching && entries.some((entry) => entry.isIntersecting)) this.update();
      }, { rootMargin: "320px" });
      this.approaching.observe(this.querySelector(".demo-api"));
    }
  }

  disconnectedCallback() {
    this.approaching?.disconnect();
    this.approaching = null;
    clearTimeout(this.timer);
    this.revision++;
    for (const input of this.inputs) input.dispose();
    this.status.remove();
    this.local?.remove();
    const original = this.querySelector(".event-demo");
    if (original) original.hidden = original.inert = false;
    this.removeEventListener("click", this.clickDemo);
    this.removeEventListener("change", this.delay);
    this.removeEventListener("submit", this.submit);
  }

  clickDemo = (event) => {
    const button = event.target.closest(".demo-surface button");
    if (!button || this.chapter === "react") return;
    if (this.chapter === "publishing") this.roleName = button.value;
    if (this.chapter === "commerce") this.quantity += Number(button.value);
    if (this.model) this.renderDemo(this.model);
    else this.update();
  };

  delay = (event) => {
    if (event.target.matches("select")) this.update();
  };

  submit = (event) => {
    if (!this.local?.contains(event.target)) return;
    event.preventDefault();
    this.update(false, { submit: true, seats: event.target.querySelector("input")?.value });
  };

  update(edit = false, state = {}) {
    this.approaching?.disconnect();
    this.approaching = null;
    clearTimeout(this.timer);
    const revision = ++this.revision;
    if (edit) {
      this.model = null;
      if (this.chapter === "react") this.querySelector(".event-demo").inert = true;
    }
    this.status.textContent = edit ? "Checking…" : "";
    this.timer = setTimeout(async () => {
      try {
        const files = Object.fromEntries(this.inputs.map(({ name, read }) => [name, read()]));
        const dirty = this.inputs.some(({ name, initial }) => files[name] !== initial);
        if (dirty) await check(files);
        if (revision !== this.revision) return;
        if (this.chapter === "react" && !dirty) {
          this.local?.remove();
          this.querySelector(".event-demo").hidden = false;
          this.querySelector(".event-demo").inert = false;
        } else {
          if (this.chapter === "jobs") state.minutes = Number(this.querySelector("select").value);
          const data = this.chapter === "api" && !dirty ? null : await run(this.chapter, files, state);
          if (revision !== this.revision) return;
          if (this.chapter === "api") await this.request(data, files, revision);
          else {
            this.renderDemo(data);
            if (this.chapter === "publishing" || this.chapter === "commerce") this.model = data;
          }
        }
        if (revision === this.revision) this.status.textContent = "";
      } catch (error) {
        if (revision === this.revision) this.status.textContent = error.message;
      }
    }, edit ? 180 : 0);
  }

  renderDemo(data) {
    const find = (selector) => this.querySelector(selector);
    if (this.chapter === "react") {
      const tree = element(data);
      this.local ??= document.createElement("div");
      this.local.className = "demo-surface event-demo local-preview";
      this.local.replaceChildren(tree);
      find(".event-demo").hidden = true;
      this.append(this.local);
    } else if (this.chapter === "publishing") {
      const { fields, read } = data.views[this.roleName];
      const names = fields.map(([name]) => name);
      for (const button of this.querySelectorAll(".demo-switch button")) button.setAttribute("aria-pressed", String(button.value === this.roleName));
      find(".demo-bar strong").textContent = data.label || "Field guides";
      let count = 0;
      for (const row of this.querySelectorAll("[data-status]")) {
        row.hidden = !(read === true || read?.status === row.dataset.status);
        row.querySelector("span").hidden = !names.includes("title");
        if (!row.hidden) count++;
      }
      const note = count > 0 && names.includes("deskNotes");
      find(".demo-private").hidden = !note;
      find(".demo-private small").textContent = data.views.visitor.fields.some(([name]) => name === "deskNotes") ? "deskNotes" : "Private · deskNotes";
      find(".demo-fields").textContent = count ? fields.filter(([name]) => !["title", "content", "deskNotes"].includes(name))
        .map(([name, value]) => name + (value == null ? "" : " · " + value)).join(", ") : "No guides visible";
      find(".demo-foot").textContent = [count + " guides", data.sync].filter(Boolean).join(" · ");
    } else if (this.chapter === "commerce") {
      const money = new Intl.NumberFormat("en-US", { style: "currency", currency: data.currency, maximumFractionDigits: 0 });
      const limit = data.inventory ? 12 : 99;
      const qty = Math.max(0, Math.min(this.quantity, limit));
      this.quantity = qty;
      find(".demo-bar span").textContent = `Cart (${qty})`;
      find(".demo-store p").textContent = "Archival paper · " + money.format(24) + " each";
      find(".demo-quantity span").textContent = qty;
      find(".demo-quantity button").disabled = qty === 0;
      find(".demo-quantity button:last-child").disabled = qty === limit;
      find(".demo-stock").hidden = !data.inventory;
      find(".demo-stock span:last-child").textContent = `${12 - qty} of 12`;
      find(".demo-store [role=status]").textContent = "Subtotal " + money.format(qty * 24);
    } else if (this.chapter === "jobs") {
      const due = new Date(Date.UTC(2026, 7, 12, 18, 0, data.delay));
      find(".job-times > span").textContent = data.delay + "s delay";
      find(".job-times div:last-child strong").textContent = due.toLocaleTimeString("en-US", { timeZone: "UTC", hour: "numeric", minute: "2-digit" });
      find(".demo-row:last-child code").textContent = JSON.stringify(data.args);
      find(".demo-foot").textContent = "Action Scheduler preview · Up to " + data.retries + " retries";
    }
  }

  async request(data, files, revision) {
    const path = data ? data.path : "/wp-json/spacepress/v1/posts?limit=3";
    if (typeof path !== "string" || !/^\/wp-json\/spacepress\/v1\/posts\?limit=([1-9]|[1-9]\d|100)$/.test(path)) {
      throw new Error("This preview only reads public posts. Set limit to a number from 1 to 100.");
    }
    const button = this.querySelector(".demo-api button");
    const status = this.querySelector(".demo-row span");
    const pre = this.querySelector("pre[role=status]");
    this.querySelector(".request-path span").textContent = path;
    button.disabled = true;
    status.textContent = "Sending…";
    try {
      const response = await fetch(path, { credentials: "omit", redirect: "error" });
      if (revision !== this.revision) return;
      if (!response.ok) {
        status.textContent = response.status;
        throw new Error();
      }
      const body = await response.json();
      const posts = data ? (await run("api", files, { body })).posts : body.data.map(({ title, slug }) => ({ title, slug }));
      if (revision !== this.revision) return;
      pre.textContent = JSON.stringify(posts, null, 2);
      status.textContent = response.status;
      this.querySelector(".demo-foot").textContent = data ? data.label + " · " + data.sync : "Public posts · title and slug";
    } catch {
      if (revision !== this.revision) return;
      if (status.textContent === "Sending…") status.textContent = "Failed";
      pre.textContent = "Couldn’t load the posts. Try sending the request again.";
    } finally {
      button.disabled = false;
    }
  }
}

customElements.define("sp-live", LiveExample);
