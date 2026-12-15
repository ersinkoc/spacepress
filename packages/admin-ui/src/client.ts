import {
  allowed,
  decodeHtmlEntities,
  isRow,
  map,
  object,
  parseDescribedSchema,
  safeHref,
  text,
  type Collection,
  type Row,
  type Schema,
} from "./model.js";

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export type AdminRequest = {
  method?: HttpMethod;
  /** Path relative to the WordPress REST root, e.g. `/spacepress/v1/tags` or `/wp/v2/posts`. */
  path: string;
  body?: unknown;
  formData?: FormData;
  signal?: AbortSignal;
  /** When true, transport should include HTTP response headers (e.g. `X-WP-Total`). */
  needsHeaders?: boolean;
};

export type AdminResponse = {
  status: number;
  headers: Record<string, string>;
  body: unknown;
};

export type AdminTransport = {
  request: (request: AdminRequest) => Promise<AdminResponse>;
};

export type NativeCollectionTransport = {
  path: string;
  postType: string;
  terms: Record<string, string>;
};

export type NativeCollectionMap = Record<string, NativeCollectionTransport>;

export class AdminApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly pointer?: string;
  readonly body: unknown;

  constructor(status: number, body: unknown) {
    super(
      status === 409 && isRow(body) && body.code === "stale_revision"
        ? "Someone changed this record. Copy your edits before reloading the latest version."
        : formatErrorMessage(body),
    );
    this.name = "AdminApiError";
    this.status = status;
    this.body = body;
    if (isRow(body)) {
      this.code = text(body.code);
      const data = isRow(body.data) ? body.data : {};
      this.pointer = text(body.pointer) ?? text(data.pointer);
    }
  }
}

export function formatErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  try {
    const e = object(error);
    const d = isRow(e.data) ? e.data : {};
    return (
      [text(e.detail) ?? text(e.message) ?? "Request failed.", text(e.pointer) ?? text(d.pointer)]
        .filter(Boolean)
        .join(" ") || "Request failed."
    );
  } catch {
    return "Request failed.";
  }
}

export function unwrapEnvelope(value: unknown): unknown {
  if (!isRow(value)) return value;
  return "data" in value ? value.data : value;
}

function headerValue(headers: Record<string, string>, name: string): string | undefined {
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lower) return value;
  }
  return undefined;
}

export type ListOptions = {
  page: number;
  perPage: number;
  search?: string;
  status?: string;
  orderBy?: string;
  direction?: "asc" | "desc" | string;
};

export type ListResult = {
  rows: Row[];
  hasMore: boolean;
  total?: number;
};

export type SpacepressAdminClientOptions = {
  transport: AdminTransport;
  /** Relative REST namespace prefix for SpacePress Facade. Defaults to `/spacepress/v1`. */
  apiPrefix?: string;
  /** Viewer's SpacePress role (`admin` | `editor` | `author` | `subscriber` | `guest`). */
  role?: string;
  /** Optional native WordPress post-type transport map (when talking directly to `/wp/v2/*`). */
  native?: NativeCollectionMap;
  /** The host's published origin. Only local, runtime-resolved destinations are joined to it. */
  publicUrl?: string | null;
  /**
   * When true (e.g. external hosts without a `native` post-type map), treat
   * `kindType === "post"` collections with a writable content column as
   * Gutenberg-edited.
   */
  inferNativePostEditor?: boolean;
  /** Optional readable collection whitelist for Overview screens. */
  readable?: string[];
  /** Optional preloaded `/wp-json/spacepress/v1` describe payload. */
  initialSchema?: unknown;
  /** Already validated bootstrap for hosts that cache the parsed schema. */
  parsedSchema?: Schema;
};

/**
 * Transport-agnostic client for SpacePress collections, records, globals, media, and files.
 * Works identically inside WordPress (`/wp-admin/new/` via `apiFetch`) and inside external
 * dashboards (`apps/my` via Spacefast's authenticated REST proxy).
 */
export class SpacepressAdminClient {
  private readonly transport: AdminTransport;
  readonly apiPrefix: string;
  private currentRole: string;
  private readonly publicUrl?: string | null;
  private readonly nativeMap: NativeCollectionMap;
  private readonly inferNativePostEditor: boolean;
  readonly readable?: string[];
  private schemaPromise: Promise<Schema> | null = null;
  private rolePromise: Promise<string> | null = null;

  constructor(options: SpacepressAdminClientOptions) {
    this.transport = options.transport;
    this.apiPrefix = (options.apiPrefix ?? "/spacepress/v1").replace(/\/+$/, "");
    this.currentRole = options.role ?? "subscriber";
    this.publicUrl = options.publicUrl;
    this.nativeMap = options.native ?? {};
    this.inferNativePostEditor = options.inferNativePostEditor ?? false;
    this.readable = options.readable;
    if (options.parsedSchema) {
      this.schemaPromise = Promise.resolve(options.parsedSchema);
    } else if (options.initialSchema !== undefined) {
      try {
        this.schemaPromise = Promise.resolve(parseDescribedSchema(options.initialSchema));
      } catch {
        this.schemaPromise = null;
      }
    }
  }

  get role(): string {
    return this.currentRole;
  }

  setRole(role: string): void {
    this.currentRole = role;
  }

  nativeConfig(collection: string): NativeCollectionTransport | undefined {
    return this.nativeMap[collection];
  }

  collectionForPostType(postType: string): string {
    return (
      Object.entries(this.nativeMap).find(([, entry]) => entry.postType === postType)?.[0] ??
      postType
    );
  }

  clearSchemaCache(): void {
    this.schemaPromise = null;
  }

  resetSchemaCache(): void {
    this.clearSchemaCache();
  }

  /** Resolve the viewer's live SpacePress role via `GET <apiPrefix>/me` if needed. */
  async resolveRole(): Promise<string> {
    if (this.rolePromise) return this.rolePromise;
    this.rolePromise = this.requestJson({ path: `${this.apiPrefix}/me` })
      .then((payload) => {
        const me = object(unwrapEnvelope(payload));
        const resolved = text(me.role);
        if (resolved) this.currentRole = resolved;
        return this.currentRole;
      })
      .catch(() => this.currentRole);
    return this.rolePromise;
  }

  async requestRaw(request: AdminRequest): Promise<AdminResponse> {
    const res = await this.transport.request(request);
    if (res.status < 200 || res.status >= 300) {
      throw new AdminApiError(res.status, res.body);
    }
    return res;
  }

  async requestJson(request: AdminRequest): Promise<unknown> {
    const res = await this.requestRaw(request);
    return res.body;
  }

  schema(options?: { force?: boolean }): Promise<Schema> {
    if (!options?.force && this.schemaPromise) return this.schemaPromise;
    const pending = this.requestJson({ path: this.apiPrefix })
      .then((described) => parseDescribedSchema(described))
      .catch((error: unknown) => {
        if (this.schemaPromise === pending) this.schemaPromise = null;
        throw error;
      });
    this.schemaPromise = pending;
    return pending;
  }

  async collectionSpec(name: string, options?: { force?: boolean }): Promise<Collection> {
    const c = (await this.schema(options)).collections[name];
    if (!c) throw new Error("Collection not found.");
    return c;
  }

  targetPath(collection: string, suffix = ""): string {
    const n = this.nativeConfig(collection);
    return n ? `${n.path}${suffix}` : `${this.apiPrefix}/${encodeURIComponent(collection)}${suffix}`;
  }

  fromNative(c: Collection, value: unknown): Row {
    const terms = this.nativeConfig(c.name)?.terms ?? {};
    const r = object(value);
    const result: Row = Object.fromEntries(
      Object.entries(map(r.meta ?? {})).filter(
        ([key]) =>
          key in c.columns &&
          !(key in terms) &&
          key !== c.primaryKey &&
          ![c.title, c.content, c.slug, c.excerpt, "status", "publishedAt"].includes(key),
      ),
    );
    for (const [column, key] of Object.entries(terms)) {
      if (column in c.columns && key in r) result[column] = r[key];
    }
    const core = (key: string, col: string | undefined, decode = false) => {
      if (!col || !(key in r)) return;
      const v = r[key];
      if (v && typeof v === "object") {
        const obj = object(v);
        if (obj.raw !== undefined) {
          result[col] = obj.raw;
        } else if (typeof obj.rendered === "string") {
          result[col] = decode ? decodeHtmlEntities(obj.rendered) : obj.rendered;
        } else {
          result[col] = obj.rendered;
        }
      } else {
        result[col] = v;
      }
    };
    core("id", c.primaryKey);
    core("title", c.title, true);
    core("content", c.content, false);
    core("slug", c.slug, true);
    core("excerpt", c.excerpt, true);
    core("status", "status");
    core("date_gmt", "publishedAt");
    if (c.columns.author?.system && c.columns.author.generated) {
      result.author = r.author ?? null;
    }
    if (typeof r.modified_gmt === "string" && r.modified_gmt) {
      result._modified = r.modified_gmt;
    }
    if (!("_link" in c.columns) && typeof r.link === "string" && r.link) {
      result._link = r.link;
    }
    if (result.status === "publish") result.status = "published";
    if (result.status === "future") result.status = "scheduled";
    return result;
  }

  private recordPath(c: Collection, suffix: string): string {
    const path = this.targetPath(c.name, suffix);
    return this.publicUrl && c.kindType === "post" && !this.nativeConfig(c.name)
      ? `${path}?viewPath=1`
      : path;
  }

  private fromFacadeRecord(c: Collection, payload: unknown): Row {
    return isRow(payload) && "data" in payload
      ? this.fromFacade(c, payload.data, payload.viewPath)
      : this.fromFacade(c, payload);
  }

  /** Never treat a field authored in the app as navigation metadata. */
  private fromFacade(c: Collection, value: unknown, viewPath?: unknown): Row {
    const row = object(value);
    if ("_link" in c.columns) return row;
    const path = safeHref(viewPath);
    if (!path && !("_link" in row)) return row;
    const fields = { ...row };
    delete fields._link;
    if (path?.startsWith("/") && !/[?#\\]/.test(path)) fields._link = path;
    return fields;
  }

  viewLink(c: Collection, row: Row): string | undefined {
    if (row.status !== "published" || "_link" in c.columns) return undefined;
    const link = safeHref(row._link);
    if (!link) return undefined;
    if (this.nativeConfig(c.name)) return link;
    if (c.kindType !== "post" || !link.startsWith("/") || !this.publicUrl) return undefined;
    try {
      const base = new URL(this.publicUrl);
      const url = new URL(link, base);
      return url.origin === base.origin && !url.username && !url.password ? safeHref(url.href) : undefined;
    } catch {
      return undefined;
    }
  }

  toNative(c: Collection, values: Row): Row {
    const terms = this.nativeConfig(c.name)?.terms ?? {};
    const result: Row = {};
    const meta: Row = {};
    for (const [key, v] of Object.entries(values)) {
      if (key === c.primaryKey) continue;
      if (key in terms) result[terms[key]] = v;
      else if (key === c.title) result.title = v;
      else if (key === c.content) result.content = v;
      else if (key === c.slug) result.slug = v;
      else if (key === c.excerpt) result.excerpt = v;
      else if (key === "status") {
        result.status = v === "published" ? "publish" : v === "scheduled" ? "future" : v;
      } else if (key === "publishedAt") result.date_gmt = v;
      else meta[key] = v;
    }
    if (Object.keys(meta).length) result.meta = meta;
    return result;
  }

  /** A null row means Add New. No record exists yet to resolve conditional rules. */
  usesNativeEditor(c: Collection, row: Row | null, editable: boolean): boolean {
    const role = this.currentRole;
    const isStaticWritableRule = (rule: unknown) =>
      (rule === undefined ||
        rule === true ||
        rule === "anyone" ||
        (typeof rule === "string" &&
          ["guest", "subscriber", "author", "editor", "admin"].includes(rule))) &&
      allowed(rule, role);
    const isPostCollection =
      Boolean(this.nativeConfig(c.name)) ||
      (this.inferNativePostEditor &&
        c.kindType === "post" &&
        typeof c.route === "string" &&
        c.route.startsWith("/wp/v2/") &&
        isStaticWritableRule(c.access.update));
    if (!isPostCollection || !c.content || !editable) return false;
    if (row === null && ![c.access.create, c.access.read, c.access.update].every(isStaticWritableRule)) {
      return false;
    }
    // Gutenberg submits the core fields together, so fall back to the form
    // when any of them is masked, read-only or conditional.
    return [c.content, c.title, c.slug, c.excerpt, "status", "publishedAt"].every((key) => {
      if (!key || !c.columns[key]) return true;
      const column = c.columns[key];
      return row === null
        ? [column.read, column.create, column.write].every(isStaticWritableRule)
        : key in row && isStaticWritableRule(column.write);
    });
  }

  async list(c: Collection, opts: ListOptions, signal?: AbortSignal): Promise<ListResult> {
    const q = new URLSearchParams();
    const isNative = Boolean(this.nativeConfig(c.name));
    if (isNative) {
      q.set("context", "view");
      const statuses = c.columns.status?.options ?? [];
      const wpStatus = (s: string) =>
        s === "published" ? "publish" : s === "scheduled" ? "future" : s;
      if (opts.status && opts.status !== "all") {
        q.set("status", wpStatus(opts.status));
      } else if (
        statuses.length &&
        allowed(c.access.update, this.currentRole) &&
        ["author", "editor", "admin"].includes(this.currentRole)
      ) {
        q.set("status", statuses.map(wpStatus).join(","));
      }
      q.set("per_page", String(opts.perPage));
      q.set("page", String(opts.page));
      if (opts.search) q.set("search", opts.search);
      if (opts.orderBy) {
        q.set(
          "orderby",
          opts.orderBy === c.title ? "title" : opts.orderBy === "_modified" ? "modified" : "id",
        );
      }
      q.set("order", opts.direction ?? "desc");
    } else {
      q.set("limit", String(opts.perPage + 1));
      q.set("offset", String((opts.page - 1) * opts.perPage));
      const where: Row = {};
      if (opts.search && c.title) {
        where[c.title] = { like: `%${opts.search}%` };
      }
      if (opts.status && opts.status !== "all" && "status" in c.columns) {
        where.status = opts.status;
      }
      if (Object.keys(where).length) {
        q.set("where", JSON.stringify(where));
      }
      if (opts.orderBy) {
        q.set("orderBy", `${opts.direction === "asc" ? "" : "-"}${opts.orderBy}`);
      }
    }
    let result: AdminResponse;
    try {
      result = await this.requestRaw({
        signal,
        path: this.targetPath(c.name, `?${q}`),
        ...(isNative ? { needsHeaders: true } : {}),
      });
    } catch (error) {
      // A deleted last page is empty on the facade but out of range on the posts API.
      if (
        isNative &&
        opts.page > 1 &&
        error instanceof AdminApiError &&
        error.status === 400 &&
        error.code === "rest_post_invalid_page_number"
      ) {
        return { rows: [], hasMore: false };
      }
      throw error;
    }
    const envelope = !isNative && isRow(result.body) ? result.body : null;
    const cursor = envelope ? (text(envelope.cursor) ?? text(envelope.nextCursor)) : undefined;
    const rows = isNative ? result.body : unwrapEnvelope(result.body);
    if (!Array.isArray(rows)) throw new Error("Expected a list from the API.");
    const totalHeader = headerValue(result.headers, "X-WP-Total");
    const envelopeTotal =
      envelope && typeof envelope.total === "number" && Number.isFinite(envelope.total)
        ? envelope.total
        : undefined;
    const total = isNative
      ? totalHeader !== undefined
        ? Number(totalHeader)
        : undefined
      : envelopeTotal;
    return {
      hasMore: Boolean(cursor) || rows.length > opts.perPage,
      rows: rows
        .slice(0, opts.perPage)
        .map((r: unknown) => (isNative ? this.fromNative(c, r) : this.fromFacade(c, r))),
      total: typeof total === "number" && Number.isFinite(total) ? total : undefined,
    };
  }

  async read(c: Collection, id: string, signal?: AbortSignal): Promise<{ row: Row; editable: boolean }> {
    const one = `/${encodeURIComponent(id)}`;
    let editable = allowed(c.access.update, this.currentRole);
    const nativeTransport = this.nativeConfig(c.name);
    if (!nativeTransport) {
      const payload = await this.requestJson({ path: this.recordPath(c, one), signal });
      return { row: this.fromFacadeRecord(c, payload), editable };
    }
    const basePath = `${nativeTransport.path}${one}`;
    let value: unknown;
    try {
      value = await this.requestJson({
        signal,
        path: `${basePath}?context=${editable ? "edit" : "view"}`,
      });
    } catch (error: unknown) {
      const status = error instanceof AdminApiError ? error.status : undefined;
      if (!editable || (status !== 401 && status !== 403)) throw error;
      value = await this.requestJson({ path: `${basePath}?context=view`, signal });
      editable = false;
    }
    return { row: this.fromNative(c, value), editable };
  }

  async save(c: Collection, values: Row, id?: string): Promise<Row> {
    const isNative = Boolean(this.nativeConfig(c.name));
    const payload = await this.requestJson({
      path: this.recordPath(c, id ? `/${encodeURIComponent(id)}` : ""),
      method: id && !isNative ? "PATCH" : "POST",
      body: isNative ? this.toNative(c, values) : values,
    });
    return isNative
      ? this.fromNative(c, payload)
      : this.fromFacadeRecord(c, payload);
  }

  async remove(c: Collection, id: string): Promise<void> {
    await this.requestRaw({
      path: this.targetPath(c.name, `/${encodeURIComponent(id)}`),
      method: "DELETE",
    });
  }

  async readGlobal(name: string): Promise<Row> {
    const payload = await this.requestJson({
      path: `${this.apiPrefix}/${encodeURIComponent(name)}`,
    });
    return object(unwrapEnvelope(payload));
  }

  async saveGlobal(name: string, changes: Row): Promise<Row> {
    const payload = await this.requestJson({
      path: `${this.apiPrefix}/${encodeURIComponent(name)}`,
      method: "PATCH",
      body: changes,
    });
    return object(unwrapEnvelope(payload));
  }

  async searchMedia(search: string, signal?: AbortSignal): Promise<Array<{ value: string; label: string }>> {
    const response = await this.requestJson({
      signal,
      path: `/wp/v2/media?per_page=30&search=${encodeURIComponent(search)}`,
    });
    if (!Array.isArray(response)) throw new Error("Expected media results.");
    return response.map((entry: unknown) => {
      const r = object(entry);
      const titleObj = isRow(r.title) ? r.title : {};
      const rendered = text(titleObj.rendered);
      return {
        value: String(r.id),
        label: rendered ? decodeHtmlEntities(rendered) : `#${String(r.id)}`,
      };
    });
  }

  async getFile(bucket: string, id: string | number): Promise<Row> {
    const payload = await this.requestJson({
      path: `${this.apiPrefix}/files/${encodeURIComponent(bucket)}/${encodeURIComponent(String(id))}`,
    });
    return object(unwrapEnvelope(payload));
  }

  async uploadFile(bucket: string, file: File): Promise<Row> {
    const formData = new FormData();
    formData.append("file", file);
    const payload = await this.requestJson({
      path: `${this.apiPrefix}/files/${encodeURIComponent(bucket)}`,
      method: "POST",
      formData,
    });
    return object(unwrapEnvelope(payload));
  }
}

export type RestProxyCaller = (input: {
  method: HttpMethod;
  path: string;
  body?: Record<string, unknown>;
  signal?: AbortSignal;
}) => Promise<AdminResponse>;

/**
 * Adapt a Spacefast control-plane REST proxy (`POST /v1/spaces/{spaceId}/content/rest`)
 * into an `AdminTransport`.
 */
export function createRestProxyTransport(callRest: RestProxyCaller): AdminTransport {
  return {
    request: async (req) => {
      if (req.formData) {
        throw new Error(
          "Direct file uploads require the Space's editor session. Open the record in the full admin to upload files.",
        );
      }
      return callRest({
        method: req.method ?? "GET",
        path: req.path,
        body: isRow(req.body) ? req.body : undefined,
        signal: req.signal,
      });
    },
  };
}

export type ApiFetchLike = (options: {
  path?: string;
  url?: string;
  method?: string;
  data?: unknown;
  body?: FormData;
  parse?: boolean;
  signal?: AbortSignal;
}) => Promise<unknown>;

/**
 * Adapt WordPress's `@wordpress/api-fetch` into an `AdminTransport`.
 * Routes under `apiPrefix` (default `/spacepress/v1`) are sent to `apiBaseUrl` via `url`
 * so `api-fetch` preserves nonce/cookie middleware for custom namespaces.
 */
export function createApiFetchTransport(
  apiFetchFn: ApiFetchLike,
  options: { apiBaseUrl: string; apiPrefix?: string },
): AdminTransport {
  const apiPrefix = (options.apiPrefix ?? "/spacepress/v1").replace(/\/+$/, "");
  const apiBaseUrl = options.apiBaseUrl.replace(/\/+$/, "");
  return {
    request: async (req) => {
      const target =
        req.path === apiPrefix || req.path.startsWith(`${apiPrefix}/`) || req.path.startsWith(`${apiPrefix}?`)
          ? { url: `${apiBaseUrl}${req.path.slice(apiPrefix.length)}` }
          : { path: req.path };
      const fetchOptions: Parameters<ApiFetchLike>[0] = {
        ...target,
        method: req.method,
        data: req.formData ? undefined : req.body,
        body: req.formData,
        signal: req.signal,
      };
      if (req.needsHeaders) {
        fetchOptions.parse = false;
      }
      try {
        const raw = await apiFetchFn(fetchOptions);
        if (typeof Response !== "undefined" && raw instanceof Response) {
          const headers: Record<string, string> = {};
          raw.headers.forEach((value, key) => {
            headers[key] = value;
          });
          const body = raw.status === 204 ? null : await raw.json().catch(() => null);
          return { status: raw.status, headers, body };
        }
        return { status: 200, headers: {}, body: raw };
      } catch (error: unknown) {
        if (typeof Response !== "undefined" && error instanceof Response) {
          const headers: Record<string, string> = {};
          error.headers.forEach((value, key) => {
            headers[key] = value;
          });
          const body = await error.json().catch(() => ({ message: error.statusText || "Request failed." }));
          return { status: error.status, headers, body };
        }
        if (isRow(error)) {
          const data = isRow(error.data) ? error.data : {};
          const status = Number(error.status ?? data.status);
          if (Number.isFinite(status) && status >= 400 && status < 600) {
            return { status, headers: {}, body: error };
          }
        }
        throw error;
      }
    },
  };
}
