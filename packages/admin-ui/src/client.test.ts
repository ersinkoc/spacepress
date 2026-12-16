import {
  AdminApiError,
  SpacepressAdminClient,
  createApiFetchTransport,
  createRestProxyTransport,
  formatErrorMessage,
  type AdminRequest,
  type AdminResponse,
} from "./client.js";
import { columns, type Collection } from "./model.js";

function mockTransport(handler: (req: AdminRequest) => Promise<AdminResponse> | AdminResponse) {
  const calls: AdminRequest[] = [];
  return {
    calls,
    transport: {
      request: async (req: AdminRequest) => {
        calls.push(req);
        return handler(req);
      },
    },
  };
}

describe("@spacepress/admin-ui client & transports", () => {
  test("createRestProxyTransport forwards JSON requests and rejects FormData uploads", async () => {
    const forwarded: Array<{ method: string; path: string; body?: Record<string, unknown> }> = [];
    const transport = createRestProxyTransport(async (input) => {
      forwarded.push({ method: input.method, path: input.path, body: input.body });
      return { status: 200, headers: {}, body: { data: { ok: true } } };
    });

    const res = await transport.request({
      method: "PATCH",
      path: "/spacepress/v1/notes/7",
      body: { title: "Updated" },
    });
    expect(res.status).toBe(200);
    expect(forwarded).toEqual([
      { method: "PATCH", path: "/spacepress/v1/notes/7", body: { title: "Updated" } },
    ]);

    const formData = new FormData();
    await expect(
      transport.request({ method: "POST", path: "/spacepress/v1/files/docs", formData }),
    ).rejects.toThrow(/Direct file uploads require/);
  });

  test("createApiFetchTransport routes prefixes, preserves apiFetch parse default, and only uses parse:false when needsHeaders is set", async () => {
    class MockResponse {
      readonly status: number;
      readonly statusText = "OK";
      readonly headers: Map<string, string>;
      private readonly payload: unknown;
      constructor(payload: unknown, init: { status: number; headers: Record<string, string> }) {
        this.status = init.status;
        this.headers = new Map(
          Object.entries(init.headers).map(([k, v]) => [k.toLowerCase(), v]),
        );
        this.payload = payload;
      }
      async json() {
        return this.payload;
      }
    }
    const prevResponse = globalThis.Response;
    (globalThis as unknown as { Response: unknown }).Response = MockResponse;
    try {
      const calls: Array<Record<string, unknown>> = [];
      const apiFetch = async (opts: Record<string, unknown>) => {
        calls.push(opts);
        if (opts.path === "/wp/v2/forbidden") {
          throw { code: "rest_forbidden", message: "Nope", data: { status: 403 } };
        }
        if (opts.parse === false) {
          return new MockResponse([{ id: 1 }], {
            status: 200,
            headers: { "Content-Type": "application/json", "X-WP-Total": "42" },
          });
        }
        return { ok: true };
      };

      const transport = createApiFetchTransport(apiFetch, {
        apiBaseUrl: "https://example.test/wp-json/spacepress/v1/",
      });

      const r1 = await transport.request({ path: "/spacepress/v1/notes?limit=5", method: "GET" });
      expect(r1).toEqual({ status: 200, headers: {}, body: { ok: true } });
      expect(calls[0]).toMatchObject({
        url: "https://example.test/wp-json/spacepress/v1/notes?limit=5",
      });
      expect("path" in calls[0]).toBe(false);
      expect("parse" in calls[0]).toBe(false);

      const r2 = await transport.request({
        path: "/wp/v2/sp_posts/3",
        method: "POST",
        body: { title: "Hi" },
      });
      expect(r2.status).toBe(200);
      expect(calls[1]).toMatchObject({
        path: "/wp/v2/sp_posts/3",
        method: "POST",
        data: { title: "Hi" },
      });
      expect("parse" in calls[1]).toBe(false);

      const rHeaders = await transport.request({
        path: "/wp/v2/sp_posts?per_page=10",
        needsHeaders: true,
      });
      expect(calls[2]).toMatchObject({
        path: "/wp/v2/sp_posts?per_page=10",
        parse: false,
      });
      expect(rHeaders.status).toBe(200);
      expect(rHeaders.headers["x-wp-total"]).toBe("42");
      expect(rHeaders.body).toEqual([{ id: 1 }]);

      const r3 = await transport.request({ path: "/wp/v2/forbidden" });
      expect(r3.status).toBe(403);
      expect(r3.body).toEqual({ code: "rest_forbidden", message: "Nope", data: { status: 403 } });
    } finally {
      (globalThis as unknown as { Response: unknown }).Response = prevResponse;
    }
  });

  test("schema caching, initialSchema, resolveRole, and error formatting", async () => {
    const { calls, transport } = mockTransport((req) => {
      if (req.path === "/spacepress/v1") {
        return {
          status: 200,
          headers: {},
          body: {
            data: {
              kinds: {
                notes: {
                  type: "table",
                  label: "Notes",
                  columns: { id: { type: "integer", autoIncrement: true }, title: { type: "text" } },
                  access: { read: "anyone" },
                },
              },
              globals: {},
            },
          },
        };
      }
      if (req.path === "/spacepress/v1/me") {
        return { status: 200, headers: {}, body: { data: { role: "editor" } } };
      }
      return { status: 404, headers: {}, body: { detail: "Missing", pointer: "/title" } };
    });

    const preloaded = new SpacepressAdminClient({
      transport,
      initialSchema: {
        kinds: {
          cached: {
            type: "table",
            label: "Cached",
            columns: { id: { type: "integer" } },
            access: {},
          },
        },
        globals: {},
      },
    });
    expect(Object.keys((await preloaded.schema()).collections)).toEqual(["cached"]);
    expect(calls).toHaveLength(0);

    preloaded.resetSchemaCache();
    expect(Object.keys((await preloaded.schema()).collections)).toEqual(["notes"]);
    expect(Object.keys((await preloaded.schema()).collections)).toEqual(["notes"]);
    expect(calls).toHaveLength(1);

    preloaded.clearSchemaCache();
    expect(Object.keys((await preloaded.schema()).collections)).toEqual(["notes"]);
    expect(calls).toHaveLength(2);
    expect(Object.keys((await preloaded.schema({ force: true })).collections)).toEqual(["notes"]);
    expect(calls).toHaveLength(3);

    expect(await preloaded.resolveRole()).toBe("editor");
    expect(preloaded.role).toBe("editor");

    await expect(preloaded.requestJson({ path: "/spacepress/v1/missing" })).rejects.toThrow(
      AdminApiError,
    );
    expect(formatErrorMessage({ detail: "Invalid value", pointer: "/email" })).toBe(
      "Invalid value /email",
    );
    expect(formatErrorMessage({ message: "Denied", data: { pointer: "/status" } })).toBe(
      "Denied /status",
    );
    expect(formatErrorMessage(null)).toBe("Request failed.");
  });

  test("list, read with 403 fallback, save, remove, globals, media, and files", async () => {
    const posts: Collection = {
      name: "posts",
      label: "Posts",
      primaryKey: "id",
      title: "title",
      content: "body",
      slug: "slug",
      access: { read: "anyone", update: "editor", delete: "editor" },
      columns: columns({
        id: { type: "integer", autoIncrement: true },
        title: { type: "text" },
        body: { type: "richText" },
        slug: { type: "text" },
        status: { type: "text", enum: ["draft", "published", "scheduled"] },
        labels: { type: "refList" },
      }),
    };
    const notes: Collection = {
      name: "notes",
      label: "Notes",
      primaryKey: "id",
      title: "title",
      access: { read: "anyone", update: "editor", delete: "editor" },
      columns: columns({
        id: { type: "integer", autoIncrement: true },
        title: { type: "text" },
        status: { type: "text", enum: ["open", "closed"] },
      }),
    };

    const { calls, transport } = mockTransport((req) => {
      if (req.path.startsWith("/wp/v2/sp_posts?")) {
        const page = new URLSearchParams(req.path.split("?")[1]).get("page");
        if (page === "3") {
          return { status: 400, headers: {}, body: { code: "rest_post_invalid_page_number" } };
        }
        if (page === "2") {
          return { status: 400, headers: {}, body: { code: "rest_invalid_param" } };
        }
        return {
          status: 200,
          headers: { "X-WP-Total": "12" },
          body: [
            {
              id: 1,
              title: { rendered: "Hello &amp; World" },
              status: "publish",
              modified_gmt: "2026-05-01T10:00:00",
              sp_tags: [4],
            },
          ],
        };
      }
      if (req.path === "/wp/v2/sp_posts/9?context=edit") {
        return { status: 403, headers: {}, body: { message: "Forbidden" } };
      }
      if (req.path === "/wp/v2/sp_posts/9?context=view") {
        return {
          status: 200,
          headers: {},
          body: { id: 9, title: { rendered: "Read-only" }, status: "publish" },
        };
      }
      if (req.path.startsWith("/spacepress/v1/notes?")) {
        return {
          status: 200,
          headers: {},
          body: { data: [{ id: 1, title: "A" }, { id: 2, title: "B" }] },
        };
      }
      if (req.path === "/spacepress/v1/notes/1" && req.method === "PATCH") {
        return { status: 200, headers: {}, body: { data: { id: 1, title: "Edited" } } };
      }
      if (req.path === "/spacepress/v1/notes/1" && req.method === "DELETE") {
        return { status: 204, headers: {}, body: null };
      }
      if (req.path === "/spacepress/v1/settings" && req.method === "PATCH") {
        return { status: 200, headers: {}, body: { data: { tagline: "Fast" } } };
      }
      if (req.path === "/spacepress/v1/settings") {
        return { status: 200, headers: {}, body: { data: { tagline: "Old" } } };
      }
      if (req.path.startsWith("/wp/v2/media?")) {
        return {
          status: 200,
          headers: {},
          body: [{ id: 55, title: { rendered: "Hero &amp; Banner" } }],
        };
      }
      if (req.path === "/spacepress/v1/files/docs/3") {
        return { status: 200, headers: {}, body: { data: { id: 3, filename: "spec.pdf", url: "https://example.test/spec.pdf" } } };
      }
      if (req.path === "/spacepress/v1/files/docs" && req.method === "POST") {
        return { status: 201, headers: {}, body: { data: { id: 4, filename: "new.pdf" } } };
      }
      return { status: 404, headers: {}, body: { message: `Unhandled ${req.path}` } };
    });

    const client = new SpacepressAdminClient({
      transport,
      role: "editor",
      native: { posts: { path: "/wp/v2/sp_posts", postType: "sp_posts", terms: { labels: "sp_tags" } } },
    });

    const nativeList = await client.list(posts, {
      page: 1,
      perPage: 10,
      status: "all",
      orderBy: "_modified",
      direction: "desc",
    });
    expect(nativeList.total).toBe(12);
    expect(nativeList.rows[0]).toMatchObject({
      id: 1,
      title: "Hello & World",
      status: "published",
      labels: [4],
      _modified: "2026-05-01T10:00:00",
    });
    expect(calls[0].path).toContain("status=draft%2Cpublish%2Cfuture");
    expect(calls[0].path).toContain("orderby=modified");
    expect(calls[0].needsHeaders).toBe(true);
    await expect(client.list(posts, { page: 3, perPage: 10 })).resolves.toEqual({
      rows: [],
      hasMore: false,
    });
    await expect(client.list(posts, { page: 2, perPage: 10 })).rejects.toMatchObject({
      code: "rest_invalid_param",
    });

    const fallbackRead = await client.read(posts, "9");
    expect(fallbackRead).toEqual({
      row: { id: 9, title: "Read-only", status: "published" },
      editable: false,
    });
    expect(client.usesNativeEditor(posts, { id: 9, title: "x", body: "y", slug: "z", status: "draft" }, true)).toBe(true);
    expect(client.usesNativeEditor(notes, { id: 1, title: "x" }, true)).toBe(false);

    const externalClient = new SpacepressAdminClient({
      transport,
      role: "editor",
      inferNativePostEditor: true,
    });
    const postKind: Collection = { ...posts, kindType: "post", route: "/wp/v2/sp_posts" };
    const sampleRow = { id: 9, title: "x", body: "y", slug: "z", status: "draft" };
    expect(externalClient.usesNativeEditor(postKind, sampleRow, true)).toBe(true);
    expect(externalClient.usesNativeEditor(postKind, sampleRow, false)).toBe(false);
    expect(externalClient.usesNativeEditor(notes, { id: 1, title: "x" }, true)).toBe(false);
    // Missing or non-/wp/v2/ route must not infer Gutenberg
    expect(
      externalClient.usesNativeEditor({ ...postKind, route: undefined }, sampleRow, true),
    ).toBe(false);
    expect(
      externalClient.usesNativeEditor({ ...postKind, route: "/custom/v1/posts" }, sampleRow, true),
    ).toBe(false);
    // Dynamic record-level or insufficient update rules must not infer Gutenberg
    for (const rule of ["owner", "self", "rule", { authorId: "$viewer.id" }, false, "admin"]) {
      expect(
        externalClient.usesNativeEditor(
          { ...postKind, access: { ...postKind.access, update: rule } },
          sampleRow,
          true,
        ),
      ).toBe(false);
    }

    const tableList = await client.list(notes, {
      page: 1,
      perPage: 1,
      search: "A",
      status: "open",
      orderBy: "title",
      direction: "asc",
    });
    expect(tableList.hasMore).toBe(true);
    expect(tableList.rows).toEqual([{ id: 1, title: "A" }]);
    const notesCall = calls.find((req) => req.path.startsWith("/spacepress/v1/notes?"));
    expect(notesCall?.needsHeaders).toBeUndefined();

    expect(await client.save(notes, { title: "Edited" }, "1")).toEqual({ id: 1, title: "Edited" });
    await client.remove(notes, "1");
    expect(await client.readGlobal("settings")).toEqual({ tagline: "Old" });
    expect(await client.saveGlobal("settings", { tagline: "Fast" })).toEqual({ tagline: "Fast" });
    expect(await client.searchMedia("hero")).toEqual([{ value: "55", label: "Hero & Banner" }]);
    expect(await client.getFile("docs", 3)).toMatchObject({ id: 3, filename: "spec.pdf" });
    expect(await client.uploadFile("docs", new File(["hi"], "new.pdf"))).toMatchObject({ id: 4 });
  });

  test.each([true, false])("contributor can edit only their own drafts and submissions (native=%s)", async (native) => {
    const guides: Collection = {
      name: "guides",
      kindType: "post",
      label: "Guides",
      primaryKey: "id",
      content: "body",
      access: { read: "anyone", create: "contributor", update: "contributor" },
      columns: columns({
        author: { type: "integer", system: true, readOnly: true },
        status: { type: "text", system: true, enum: ["draft", "published", "scheduled", "pending"] },
        body: { type: "richText" },
      }),
    };
    const rows = [
      { id: 1, author: 42, status: "draft", _rev: "first" },
      { id: 2, author: 42, status: "pending" },
      { id: 3, author: 43, status: "draft" },
      { id: 4, author: 42, status: "published" },
      { id: 5, author: 42, status: "scheduled" },
    ];
    const { transport, calls } = mockTransport(({ path, method, body }) => {
      if (path === "/spacepress/v1/me") {
        const data = { id: 42, role: "subscriber", contributions: { guides: 42, other: "42" } };
        return { status: 200, headers: {}, body: { data } };
      }
      if (method === "PATCH") {
        expect(path).toBe("/spacepress/v1/guides/1");
        expect(body).toEqual({ status: "pending", _rev: "first" });
        return { status: 200, headers: {}, body: { data: { ...rows[0], status: "pending", _rev: "second" } } };
      }
      const url = new URL(path, "https://example.test");
      const data = rows.find((row) => url.pathname.endsWith("/" + row.id)) ?? rows.slice(0, 2);
      return { status: 200, headers: {}, body: path.startsWith("/wp/") ? data : { data } };
    });
    const client = new SpacepressAdminClient({
      transport,
      native: native ? { guides: { path: "/wp/v2/sp_guides", postType: "sp_guides", terms: {} } } : {},
    });
    expect(client.canCreate(guides)).toBe(false);
    await client.resolveRole();
    expect(client.canCreate(guides)).toBe(true);
    expect(client.canCreate({ ...guides, name: "other" })).toBe(false);
    expect(client.usesNativeEditor(guides, null, true)).toBe(native);
    await client.list(guides, { page: 1, perPage: 20 });
    const query = new URL(calls[1].path, "https://example.test").searchParams;
    if (native) {
      expect(query.get("status")).toBe("draft,pending");
      expect(query.get("author")).toBe("42");
    } else {
      expect(JSON.parse(query.get("where") ?? "null")).toEqual({ author: 42, status: { in: ["draft", "pending"] } });
    }
    expect(client.listStatuses(guides)).toEqual(["draft", "pending", "published"]);
    expect(client.statuses(guides)).toEqual(["draft", "pending"]);
    await client.list(guides, { page: 1, perPage: 20, status: "published" });
    const published = new URL(calls[2].path, "https://example.test").searchParams;
    if (native) {
      expect(published.get("author")).toBeNull();
      expect(published.get("status")).toBe("publish");
    } else {
      expect(JSON.parse(published.get("where") ?? "null")).toEqual({ status: "published" });
    }
    const records = await Promise.all(rows.map(({ id }) => client.read(guides, String(id))));
    expect(records.map(({ editable }) => editable)).toEqual([true, true, false, false, false]);
    expect(client.usesNativeEditor(guides, records[0].row, true)).toBe(false); // Missing body.
    expect(records.map(({ row }) => client.usesNativeEditor(guides, { ...row, body: "Ready" }, true)))
      .toEqual([native, native, false, false, false]);
    expect(client.usesNativeEditor({ ...guides, columns: {
      ...guides.columns, body: { ...guides.columns.body, write: "editor" },
    } }, null, true)).toBe(false);
    const saved = await client.save(guides, { status: "pending", _rev: records[0].row._rev }, "1");
    expect(saved).toMatchObject({ status: "pending", _rev: "second" });
    client.setRole("editor");
    expect(client.canCreate(guides)).toBe(true);
    expect((await client.read(guides, "4")).editable).toBe(true);
    expect(client.usesNativeEditor(guides, null, true)).toBe(native);
    client.setRole("subscriber");
    expect(client.canCreate(guides)).toBe(false);
  });

  test("native authors come only from the post when the schema provides a system author", () => {
    const { transport } = mockTransport(() => { throw new Error("Unexpected request"); });
    const client = new SpacepressAdminClient({ transport });
    const note: Collection = {
      name: "notes", label: "Notes", primaryKey: "id", kindType: "post", access: {},
      columns: columns({ author: { type: "integer", system: true, readOnly: true } }),
    };
    const meta = { author: "Guest writer" };
    expect(client.fromNative(note, { author: 42, meta }).author).toBe(42);
    expect(client.fromNative(note, { meta }).author).toBeNull();
    const custom = { ...note, columns: columns({ author: { type: "text" } }) };
    expect(client.fromNative(custom, { author: 42, meta }).author).toBe("Guest writer");
  });

  test("view links use the saved destination and never a field, draft, or foreign origin", async () => {
    const notes: Collection = {
      name: "notes", label: "Notes", primaryKey: "id", kindType: "post",
      columns: columns({ title: { type: "text" }, status: { type: "text" } }), access: {},
    };
    const data = { id: 8, slug: "first", status: "published", _link: "/untrusted", viewPath: "/field/" };
    let wrapped = false;
    let viewPath: string | undefined;
    const { transport } = mockTransport(({ path }) => {
      expect(path).toBe("/spacepress/v1/notes/8?viewPath=1");
      return { status: 200, headers: {}, body: wrapped ? { data, viewPath } : data };
    });
    const client = new SpacepressAdminClient({ transport, publicUrl: "https://example.test/" });
    const custom = { ...notes, columns: { ...notes.columns, ...columns({ viewPath: { type: "text" } }) } };
    expect(client.viewLink(custom, (await client.read(custom, "8")).row)).toBeUndefined();
    expect(client.viewLink(custom, await client.save(custom, { slug: "first" }, "8"))).toBeUndefined();
    wrapped = true;
    for (viewPath of [undefined, "//other.test", "https://other.test/", "/oops?preview=true", "/\\other.test"]) {
      expect(client.viewLink(notes, (await client.read(notes, "8")).row)).toBeUndefined();
    }
    viewPath = "/journal/2026/first-2/";
    const row = await client.save(notes, { slug: "first" }, "8");
    expect(client.viewLink(notes, row)).toBe("https://example.test/journal/2026/first-2/");
    expect(client.viewLink(notes, { ...row, status: "draft" })).toBeUndefined();
    expect(client.viewLink({ ...notes, kindType: "table" }, row)).toBeUndefined();
    expect(client.viewLink({ ...notes, columns: columns({ _link: { type: "text" } }) }, row)).toBeUndefined();
  });

  test("facade list reads continuation cursor when perPage=100 reaches the API limit cap", async () => {
    const notes: Collection = {
      name: "notes",
      label: "Notes",
      primaryKey: "id",
      title: "title",
      access: { read: "anyone" },
      columns: columns({ id: { type: "integer" }, title: { type: "text" } }),
    };
    const hundredRows = Array.from({ length: 100 }, (_, i) => ({ id: i + 1, title: `Note ${i + 1}` }));
    let responseBody: Record<string, unknown> = {
      data: hundredRows,
      cursor: "eyJvZmZzZXQiOjEwMH0",
    };
    const { transport } = mockTransport(() => ({
      status: 200,
      headers: {},
      body: responseBody,
    }));
    const client = new SpacepressAdminClient({ transport, role: "admin" });

    const withCursor = await client.list(notes, { page: 1, perPage: 100 });
    expect(withCursor.rows).toHaveLength(100);
    expect(withCursor.hasMore).toBe(true);

    responseBody = { data: hundredRows, nextCursor: "next-token" };
    const withNextCursor = await client.list(notes, { page: 1, perPage: 100 });
    expect(withNextCursor.hasMore).toBe(true);

    responseBody = { data: hundredRows, cursor: null };
    const withoutCursor = await client.list(notes, { page: 1, perPage: 100 });
    expect(withoutCursor.hasMore).toBe(false);
  });
});
