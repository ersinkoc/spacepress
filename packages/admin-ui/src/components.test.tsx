import { useState } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { SpacepressAdminClient, type AdminRequest, type AdminResponse } from "./client.js";
import { CollectionList, collectionListOptions, CollectionListView, type CollectionListQuery } from "./components/CollectionList.js";
import {
  CollectionOverview,
  EditDocumentContent,
  EditDocumentView,
  GlobalDocumentView,
  GlobalsOverview,
  NewDocumentView,
  ProposalReview,
} from "./components/CollectionScreens.js";
import { DocumentForm, type DocumentChangeHandle } from "./components/DocumentForm.js";
import { Fields } from "./components/Fields.js";
import { AdminClientProvider } from "./components/context.js";
import { columns, object, type Collection, type Row } from "./model.js";

function makeClient(
  handler: (req: AdminRequest) => Promise<AdminResponse> | AdminResponse,
  options?: {
    role?: string;
    native?: Record<string, { path: string; postType: string; terms: Record<string, string> }>;
    readable?: string[];
  },
) {
  return new SpacepressAdminClient({
    transport: {
      request: async (req) => handler(req),
    },
    role: options?.role ?? "admin",
    native: options?.native,
    readable: options?.readable,
  });
}

const SAMPLE_COLLECTION: Collection = {
  name: "articles",
  label: "Articles",
  primaryKey: "id",
  title: "title",
  slug: "slug",
  ui: { description: "Editorial articles" },
  access: { read: "anyone", create: "editor", update: "editor", delete: "admin" },
  columns: columns({
    id: { type: "integer", autoIncrement: true },
    title: { type: "text", notNull: true },
    slug: { type: "text" },
    status: { type: "text", enum: ["draft", "published"], default: { value: "draft" } },
    featured: { type: "boolean", default: { value: false } },
    authorId: { type: "integer", references: { collection: "authors", column: "id" } },
    meta: { type: "json" },
  }),
};

const NOTES: Collection = {
  name: "notes",
  label: "Notes",
  primaryKey: "id",
  title: "title",
  kindType: "post",
  access: { create: "editor", update: "editor" },
  columns: columns({
    title: { type: "text" },
    status: {
      type: "text",
      system: true,
      notNull: true,
      enum: ["draft", "published", "scheduled"],
      default: { value: "published" },
    },
    publishedAt: { type: "timestamp", system: true },
  }),
};

describe("@spacepress/admin-ui components", () => {
  test("a writer proposes changes to a published document using the exact revision they opened", async () => {
    const live = { id: 8, title: "First title", status: "published", _rev: "live" };
    const collection = { ...NOTES, access: { create: "contributor", update: "contributor" } };
    let staged: Row | null = null;
    const client = new SpacepressAdminClient({
      role: "subscriber",
      contributions: { notes: 42 },
      transport: {
        async request({ path, method, body }) {
          if (path === "/spacepress/v1/notes/8" && !method) return { status: 200, headers: {}, body: { data: live } };
          if (path !== "/spacepress/v1/notes/8/staged") throw new Error("Unexpected route");
          if (method === "PATCH") {
            const patch = object(body);
            expect(patch).toEqual({ title: expect.any(String), _rev: staged?._rev ?? live._rev });
            staged = { row: { ...live, title: patch.title }, _rev: "staged:" + patch.title };
          }
          return { status: staged ? 200 : 404, headers: {}, body: { data: staged } };
        },
      },
    });
    const mount = () => render(
      <AdminClientProvider client={client}>
        <EditDocumentView collection={collection} id="8" />
      </AdminClientProvider>,
    );
    const first = mount();
    const title = await screen.findByDisplayValue("First title");
    expect(screen.queryByText("Publishing")).toBeNull();
    fireEvent.change(title, { target: { value: "A suggestion" } });
    fireEvent.click(screen.getByRole("button", { name: "Submit for review" }));
    const update = await screen.findByRole("button", { name: "Update suggestion" });
    fireEvent.change(title, { target: { value: "A revision" } });
    fireEvent.click(update);
    await screen.findByText("Saved.");
    first.unmount();
    mount();
    await screen.findByDisplayValue("A revision");
    expect(live.title).toBe("First title");
  });

  test("editors discover proposals and must review the new revision after a conflict", async () => {
    const collection = { ...NOTES, access: { update: "contributor" } };
    const post = { id: 8, title: "First title", status: "published" };
    let proposed = "A suggestion";
    let revision = "stage:1";
    const client = makeClient(({ path, method, body }) => {
      if (path.startsWith("/spacepress/v1/notes?") && new URLSearchParams(path.split("?")[1]).get("sp_review") === "1") {
        return { status: 200, headers: {}, body: { data: [post], proposalIds: [8] } };
      }
      if (path === "/spacepress/v1/notes/8/staged/compare") {
        const changes = [{ field: "title", live: post.title, staged: proposed }];
        return { status: 200, headers: {}, body: { data: { proposal: true, _rev: revision, changes, by: { name: "Alex" } } } };
      }
      if (method === "POST" && path === "/spacepress/v1/notes/8/staged/promote") {
        if (object(body)._rev !== revision) return { status: 409, headers: {}, body: { detail: "Out of date" } };
        post.title = proposed;
        return { status: 200, headers: {}, body: { data: post } };
      }
      throw new Error("Unexpected route");
    }, { role: "editor" });
    const list = render(
      <AdminClientProvider client={client}>
        <CollectionList collection={collection} query={{ page: 1, perPage: 20 }}
          onQueryChange={() => undefined} onCreate={() => undefined} onEdit={() => undefined}
          getReviewHref={(row) => "/notes/" + row.id + "?review=proposal"} />
      </AdminClientProvider>,
    );
    expect(await screen.findByRole("link", { name: "Review changes" })).toHaveAttribute("href", "/notes/8?review=proposal");
    list.unmount();
    render(
      <AdminClientProvider client={client}>
        <ProposalReview collection={collection} id="8" />
      </AdminClientProvider>,
    );
    await screen.findByText("A suggestion");
    expect(screen.getByText("Last edited by")).toHaveTextContent("Last edited by Alex");
    expect(screen.getByText("First title")).toBeInTheDocument();
    post.status = "draft";
    proposed = "Final suggestion";
    revision = "stage:2";
    fireEvent.click(screen.getByRole("button", { name: "Accept changes" }));
    fireEvent.click(await screen.findByRole("button", { name: "Reload changes" }));
    expect(post.title).toBe("First title");
    await screen.findByText("Final suggestion");
    expect(screen.getByText("Current")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Accept changes" }));
    await screen.findByText("Changes accepted.");
    expect(post).toMatchObject({ title: "Final suggestion", status: "draft" });
  });

  test("an ordinary staged update cannot be reviewed as a suggestion", async () => {
    const client = makeClient(() => ({ status: 200, headers: {}, body: { data: { _rev: "stage", changes: [] } } }));
    render(
      <AdminClientProvider client={client}>
        <ProposalReview collection={NOTES} id="8" />
      </AdminClientProvider>,
    );
    await screen.findByText("This suggestion is no longer waiting for review.");
    expect(screen.queryByRole("button", { name: "Accept changes" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Decline" })).toBeNull();
  });

  test("Fields renders searchable ARIA combobox for references and clears selection", async () => {
    const reset = Promise.withResolvers<AdminResponse>();
    let waitForReset = false;
    const client = makeClient((req) => {
      if (req.path === "/spacepress/v1") {
        return {
          status: 200,
          headers: {},
          body: {
            data: {
              kinds: {
                authors: {
                  type: "table",
                  label: "Authors",
                  primaryKey: "id",
                  title: "name",
                  columns: { id: { type: "integer" }, name: { type: "text" } },
                  access: { read: "anyone" },
                },
              },
              globals: {},
            },
          },
        };
      }
      if (req.path.startsWith("/spacepress/v1/authors?")) {
        if (waitForReset && !req.path.includes("where=")) return reset.promise;
        const rows = req.path.includes("Grace")
          ? [{ id: 7, name: "Grace Hopper" }]
          : [{ id: 42, name: "Ada Lovelace" }];
        return { status: 200, headers: {}, body: { data: rows } };
      }
      return { status: 404, headers: {}, body: {} };
    });

    function Harness() {
      const [values, setValues] = useState<Row>({ authorId: null, featured: false });
      return (
        <AdminClientProvider client={client}>
          <Fields
            fields={columns({
              authorId: { type: "integer", references: { collection: "authors", column: "id" } },
              featured: { type: "boolean" },
            })}
            values={values}
            onChange={(key, value) => setValues((prev) => ({ ...prev, [key]: value }))}
          />
          <output data-testid="values">{JSON.stringify(values)}</output>
        </AdminClientProvider>
      );
    }

    const user = userEvent.setup();
    render(<Harness />);

    const combo = screen.getByRole("combobox", { name: "Author Id" });
    await user.click(combo);
    await user.type(combo, "Ada");
    const option = await screen.findByRole("option", { name: "Ada Lovelace" });
    await user.click(option);
    expect(combo).toHaveValue("Ada Lovelace");
    expect(JSON.parse(screen.getByTestId("values").textContent ?? "")).toEqual({
      authorId: 42,
      featured: false,
    });

    await user.click(combo);
    await user.keyboard("{Control>}a{/Control}Grace");
    const replacement = await screen.findByRole("option", { name: "Grace Hopper" });
    expect(combo).toHaveValue("Grace");
    waitForReset = true;
    await user.click(replacement);
    expect(combo).toHaveValue("Grace Hopper");
    expect(JSON.parse(screen.getByTestId("values").textContent ?? "").authorId).toBe(7);

    // The chosen author is outside the unfiltered first page.
    await act(async () => {
      reset.resolve({ status: 200, headers: {}, body: { data: [{ id: 42, name: "Ada Lovelace" }] } });
    });
    const clear = screen.getByRole("button", { name: "Clear Author Id" });
    await user.click(combo);
    await screen.findByRole("option", { name: "Ada Lovelace" });
    expect(combo).toHaveValue("Grace Hopper");
    await user.keyboard("{Control>}a{/Control}Ada");
    expect(combo).toHaveValue("Ada");
    await user.click(clear);
    expect(combo).toHaveValue("");
    expect(JSON.parse(screen.getByTestId("values").textContent ?? "")).toEqual({
      authorId: null,
      featured: false,
    });
  });

  test("DocumentForm submits scalar, boolean and multi-value choices as schema values", async () => {
    const client = makeClient(() => ({ status: 200, headers: {}, body: {} }));
    const saved: Row[] = [];
    const user = userEvent.setup();
    render(
      <AdminClientProvider client={client}>
        <DocumentForm
          fields={columns({
            status: { type: "text", enum: ["draft", "published"] },
            featured: { type: "boolean" },
            tags: { type: "select", multiple: true, enum: ["news", "guide"] },
          })}
          initial={{ status: "draft", featured: false, tags: ["news"] }}
          editing
          disabled={false}
          submit={async (changes) => { saved.push(changes); }}
        />
      </AdminClientProvider>,
    );

    await user.click(screen.getByRole("checkbox", { name: "Featured" }));
    await user.click(screen.getByRole("combobox", { name: "Status" }));
    await user.click(await screen.findByRole("option", { name: "published" }));
    expect(screen.getByRole("combobox", { name: "Status" })).toHaveTextContent("published");
    const tags = screen.getByRole("combobox", { name: "Tags" });
    await user.type(tags, "missing");
    expect(await screen.findByText("No results found.")).toBeVisible();
    expect(tags).toHaveAttribute("aria-expanded", "true");
    await user.clear(tags);
    await user.type(tags, "gui");
    await user.click(await screen.findByRole("option", { name: "guide" }));
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(saved).toEqual([
      { status: "published", featured: true, tags: ["news", "guide"] },
    ]));
  });

  test("Published At shows local time and changes the UTC value only on explicit edits", async () => {
    const client = makeClient(() => ({ status: 200, headers: {}, body: {} }));
    const changes: unknown[] = [];
    const user = userEvent.setup();
    const utc = "2026-07-12T23:15:39";
    const local = new Date(utc + "Z");
    render(
      <AdminClientProvider client={client}>
        <Fields
          fields={columns({ publishedAt: { type: "timestamp", system: true } })}
          values={{ publishedAt: utc }}
          onChange={(_, value) => changes.push(value)}
        />
      </AdminClientProvider>,
    );
    const trigger = screen.getByRole("button", { name: /Published At/ });
    expect(trigger).toHaveTextContent(
      local.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }),
    );
    await user.click(trigger);
    const time = await screen.findByLabelText("Time");
    expect(time).toHaveValue(local.toTimeString().slice(0, 8));
    await user.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(screen.queryByLabelText("Time")).not.toBeInTheDocument());
    expect(changes).toEqual([]);
    await user.click(trigger);
    const staged = await screen.findByLabelText("Time");
    await user.click(staged);
    fireEvent.change(staged, { target: { value: "16:37:29" } });
    expect(fireEvent.keyDown(staged, { key: "Enter" })).toBe(false);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByLabelText("Time")).not.toBeInTheDocument());
    expect(changes).toEqual([]);
    await user.click(trigger);
    const clock = await screen.findByLabelText("Time");
    expect(clock).toHaveValue(local.toTimeString().slice(0, 8));
    await user.click(within(screen.getByRole("application")).getByText("21"));
    fireEvent.change(clock, { target: { value: "16:37:29" } });
    await user.click(screen.getByRole("button", { name: "Apply" }));
    local.setDate(21);
    local.setHours(16, 37, 29);
    expect(changes).toEqual([local.toISOString()]);
  });

  test("editing minutes keeps the saved occurrence of a repeated local hour", async () => {
    // With TZ=America/New_York, this is the second 01:30 after the clocks fall back.
    const saved = "2017-11-05T06:30:00.123Z";
    const edited = "2017-11-05T06:45:00.123Z";
    const client = makeClient(() => ({ status: 200, headers: {}, body: {} }));
    const changes: unknown[] = [];
    const user = userEvent.setup();
    render(
      <AdminClientProvider client={client}>
        <Fields
          fields={NOTES.columns}
          values={{ publishedAt: saved }}
          onChange={(_, value) => changes.push(value)}
        />
      </AdminClientProvider>,
    );
    await user.click(screen.getByRole("button", { name: /Published At/ }));
    fireEvent.change(await screen.findByLabelText("Time"), {
      target: { value: new Date(edited).toTimeString().slice(0, 8) },
    });
    await user.click(screen.getByRole("button", { name: "Apply" }));
    expect(changes).toEqual([edited]);
  });

  test("an overdue schedule permits a title patch but clearing the date requires leaving Scheduled", async () => {
    const client = makeClient(() => ({ status: 200, headers: {}, body: {} }));
    const sent: Row[] = [];
    const states: DocumentChangeHandle[] = [];
    const user = userEvent.setup();
    render(
      <AdminClientProvider client={client}>
        <DocumentForm
          fields={NOTES.columns}
          kindType="table"
          initial={{ title: "Old", status: "scheduled", publishedAt: "2017-11-05T06:30:00Z" }}
          editing
          disabled={false}
          submit={async (changes) => { sent.push(changes); }}
          onChangeState={(state) => states.push(state)}
        />
      </AdminClientProvider>,
    );
    const save = screen.getByRole("button", { name: "Save changes" });
    await user.type(screen.getByRole("textbox", { name: "Title" }), " news");
    expect(save).toBeEnabled();
    await act(async () => { await states.at(-1)?.save(); });
    expect(sent).toEqual([{ title: "Old news" }]);

    await user.click(screen.getByRole("button", { name: /Published At/ }));
    await user.click(await screen.findByRole("button", { name: "Clear" }));
    expect(screen.getByRole("button", { name: /Published At/ })).toHaveTextContent("Set date and time");
    expect(screen.getByRole("alert")).toHaveTextContent("Choose a future date and time");
    expect(save).toBeDisabled();
    await act(async () => {
      await expect(states.at(-1)?.save()).rejects.toThrow("schedule publication");
    });
    await user.click(screen.getByRole("combobox", { name: "Status" }));
    await user.click(await screen.findByRole("option", { name: "Draft" }));
    await user.click(save);
    await waitFor(() => expect(sent).toEqual([
      { title: "Old news" }, { status: "draft", publishedAt: null },
    ]));
  });

  test("a scoped writer can submit a draft for review without publication controls", async () => {
    const sent: unknown[] = [];
    const client = new SpacepressAdminClient({
      role: "subscriber",
      contributions: { notes: 42 },
      native: { notes: { path: "/wp/v2/sp_notes", postType: "sp_notes", terms: {} } },
      transport: { request: async (req) => {
        sent.push(req.body);
        return { status: 201, headers: {}, body: { id: 1, author: 42, status: "pending" } };
      } },
    });
    const notes = {
      ...NOTES,
      slug: "permalink",
      access: { create: "contributor", update: "contributor" },
      columns: {
        ...NOTES.columns,
        ...columns({ permalink: { type: "slug", source: "title" } }),
        status: { ...NOTES.columns.status, options: [...NOTES.columns.status.options, "pending"] },
      },
    };
    const user = userEvent.setup();
    render(
      <AdminClientProvider client={client}>
        <NewDocumentView collection={notes} onCreated={() => {}} />
      </AdminClientProvider>,
    );
    const status = screen.getByRole("combobox", { name: "Status" });
    expect(status).toHaveTextContent("Draft");
    expect(screen.queryByRole("button", { name: /Published At/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Permalink" })).not.toBeInTheDocument();
    await user.type(screen.getByRole("textbox", { name: "Title" }), "First guide");
    await user.click(status);
    const pending = await screen.findByRole("option", { name: "Pending review" });
    expect(screen.queryByRole("option", { name: /Published|Scheduled/ })).not.toBeInTheDocument();
    await user.click(pending);
    await user.click(screen.getByRole("button", { name: "Create Note" }));
    await waitFor(() => expect(sent).toEqual([{ title: "First guide", status: "pending" }]));
  });

  test.each(["post", "table"])("new %s notes start as drafts and cannot schedule without a date", async (kindType) => {
    const sent: unknown[] = [];
    const native = kindType === "post";
    const client = makeClient((req) => {
      sent.push(req.body);
      const row = { id: 1, title: "Private", status: "draft" };
      return { status: 201, headers: {}, body: native ? row : { data: row } };
    }, native ? { native: { notes: { path: "/wp/v2/sp_notes", postType: "sp_notes", terms: {} } } } : {});
    const states: DocumentChangeHandle[] = [];
    const user = userEvent.setup();
    render(
      <AdminClientProvider client={client}>
        <NewDocumentView
          collection={{ ...NOTES, kindType }}
          onCreated={() => {}}
          onChangeState={(state) => states.push(state)}
        />
      </AdminClientProvider>,
    );
    const status = screen.getByRole("combobox", { name: "Status" });
    const save = screen.getByRole("button", { name: "Create Note" });
    expect(status).toHaveTextContent("Draft");
    await user.type(screen.getByRole("textbox", { name: "Title" }), "Private");
    await user.click(status);
    await user.click(await screen.findByRole("option", { name: "Scheduled" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/future to schedule publication|future date and time/);
    expect(save).toBeDisabled();
    expect(states.at(-1)).toMatchObject({ valid: false, dirty: true });
    await act(async () => {
      await expect(states.at(-1)?.save()).rejects.toThrow("schedule publication");
    });
    expect(sent).toEqual([]);
    await user.click(status);
    await user.click(await screen.findByRole("option", { name: "Draft" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(states.at(-1)).toMatchObject({ valid: true });
    await user.click(save);
    await waitFor(() => expect(sent).toEqual([{ title: "Private", status: "draft" }]));
  });

  test("a post schedule is rechecked at save time, even through the navigation guard", async () => {
    const client = makeClient(() => ({ status: 200, headers: {}, body: {} }));
    const states: DocumentChangeHandle[] = [];
    const sent: Row[] = [];
    const when = Date.now() + 120_000;
    const user = userEvent.setup();
    render(
      <AdminClientProvider client={client}>
        <DocumentForm
          fields={NOTES.columns}
          kindType="post"
          initial={{ title: "Old", status: "draft", publishedAt: new Date(when).toISOString().slice(0, 19) }}
          editing
          disabled={false}
          submit={async (changes) => { sent.push(changes); }}
          onChangeState={(state) => states.push(state)}
        />
      </AdminClientProvider>,
    );
    const status = screen.getByRole("combobox", { name: "Status" });
    await user.click(status);
    await user.click(await screen.findByRole("option", { name: "Scheduled" }));
    const save = screen.getByRole("button", { name: "Save changes" });
    expect(save).toBeEnabled();
    const clock = jest.spyOn(Date, "now").mockReturnValue(when - 30_000);
    try {
      fireEvent.click(save);
      expect(screen.getByRole("alert")).toHaveTextContent("at least one minute in the future");
      expect(save).toBeDisabled();
      await act(async () => {
        await expect(states.at(-1)?.save()).rejects.toThrow("at least one minute");
      });
      expect(sent).toEqual([]);
    } finally {
      clock.mockRestore();
    }
    await user.click(status);
    await user.click(await screen.findByRole("option", { name: "Draft" }));
    await user.click(status);
    await user.click(await screen.findByRole("option", { name: "Scheduled" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await user.click(save);
    await waitFor(() => expect(sent).toEqual([{ status: "scheduled" }]));
  });

  test("a derived slug changes only on request, and invalid input blocks the navigation guard", async () => {
    const sent: unknown[] = [];
    const states: DocumentChangeHandle[] = [];
    const row = { id: 1, headline: "Journal", handle: "first" };
    const client = makeClient((req) => {
      if (req.method === "PATCH") {
        sent.push(req.body);
        Object.assign(row, req.body);
      }
      return { status: 200, headers: {}, body: { data: { ...row } } };
    });
    const collection = {
      ...NOTES,
      kindType: "table",
      title: "headline",
      slug: "handle",
      columns: columns({
        headline: { type: "text", label: "Title" },
        handle: { type: "slug", source: "headline", notNull: true, help: "Short identifier" },
      }),
    };
    const user = userEvent.setup();
    render(
      <AdminClientProvider client={client}>
        <EditDocumentView collection={collection} id="1" onChangeState={(state) => states.push(state)} />
      </AdminClientProvider>,
    );
    const title = await screen.findByRole("textbox", { name: "Title" });
    const slug = screen.getByRole("textbox", { name: "Handle" });
    expect(slug).not.toBeRequired();
    expect(slug).toHaveAccessibleDescription("Short identifier");
    await user.clear(title);
    await user.type(title, "Café by the river");
    expect(slug).toHaveValue("first");
    const save = screen.getByRole("button", { name: "Save changes" });
    await user.click(save);
    await waitFor(() => expect(sent).toEqual([{ headline: "Café by the river" }]));
    expect(await screen.findByText("Saved.")).toBeVisible();
    await user.type(slug, "!");
    expect(screen.queryByText("Saved.")).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("single hyphens");
    expect(save).toBeDisabled();
    expect(states.at(-1)).toMatchObject({ valid: false, dirty: true });
    await expect(states.at(-1)?.save()).rejects.toThrow("Fix errors");
    await user.click(screen.getByRole("button", { name: "Use Title" }));
    expect(slug).toHaveValue("cafe-by-the-river");
    expect(states.at(-1)).toMatchObject({ valid: true });
    await user.click(save);
    await waitFor(() => expect(sent).toEqual([
      { headline: "Café by the river" },
      { handle: "cafe-by-the-river" },
    ]));
  });

  test("edits use the last saved revision and keep the draft when the next save conflicts", async () => {
    const user = userEvent.setup();
    let live = { id: 1, title: "First", status: "published", _rev: "original" };
    const client = makeClient(({ method, body }) => {
      if (method === "PATCH") {
        const patch = object(body);
        if (patch._rev !== live._rev) {
          return { status: 409, headers: {}, body: { code: "stale_revision", _rev: live._rev } };
        }
        live = { ...live, title: String(patch.title), _rev: "saved" };
      }
      return { status: 200, headers: {}, body: { data: live } };
    });
    const states: DocumentChangeHandle[] = [];
    const editor = () => (
      <AdminClientProvider client={client}>
        <EditDocumentContent
          collection={NOTES}
          id="1"
          state={{ kind: "ready", value: { row: live, editable: true } }}
          onChangeState={(state) => states.push(state)}
        />
      </AdminClientProvider>
    );
    const { rerender } = render(editor());
    const title = await screen.findByDisplayValue("First");
    const save = screen.getByRole("button", { name: "Save changes" });
    await user.type(title, " draft");
    await user.click(save);
    await waitFor(() => expect(live.title).toBe("First draft"));
    await user.type(title, " revised");
    await user.click(save);
    await waitFor(() => expect(live.title).toBe("First draft revised"));

    await user.type(title, " again");
    live = { ...live, title: "Another editor", _rev: "other" };
    rerender(editor());
    await user.click(save);
    expect(await screen.findByRole("alert")).toHaveTextContent("Copy your edits");
    expect(title).toHaveValue("First draft revised again");
    expect(states.at(-1)).toMatchObject({ dirty: true, saving: false });
    expect(live.title).toBe("Another editor");
  });

  test("Publishing shows the saved author without sending a name or ID on edits", async () => {
    const collection = {
      ...NOTES,
      columns: { ...NOTES.columns, ...columns({ author: { type: "integer", system: true, readOnly: true } }) },
    };
    const row = { id: 1, title: "First", author: 27, status: "published", publishedAt: null };
    const sent: unknown[] = [];
    const client = makeClient(({ path, method, body }) => {
      if (path === "/wp/v2/users/27?context=view&_fields=id,name") {
        return { status: 200, headers: {}, body: { id: 27, name: "Alex &amp; Sam" } };
      }
      if (path === "/wp/v2/users/28?context=view&_fields=id,name") {
        return { status: 403, headers: {}, body: { message: "Private user" } };
      }
      if (method === "PATCH") sent.push(body);
      const data = path.endsWith("/2") ? { ...row, id: 2, title: "Next", author: 28 } : row;
      return { status: 200, headers: {}, body: { data } };
    });
    const note = (id: string) => (
      <AdminClientProvider client={client}>
        <EditDocumentView collection={collection} id={id} />
      </AdminClientProvider>
    );
    const user = userEvent.setup();
    const { rerender } = render(note("1"));
    const publishing = within(await screen.findByRole("group", { name: "Publishing" }));
    expect(await publishing.findByText("Alex & Sam")).toBeVisible();
    expect(publishing.getByText("Author")).toBeVisible();
    await user.type(screen.getByRole("textbox", { name: "Title" }), " draft");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(sent).toEqual([{ title: "First draft" }]));
    rerender(note("2"));
    expect(await screen.findByDisplayValue("Next")).toBeEnabled();
    expect(screen.queryByText("Alex & Sam")).not.toBeInTheDocument();
    expect(screen.queryByText("Private user")).not.toBeInTheDocument();
    expect(screen.queryByText("Author")).not.toBeInTheDocument();
  });

  test("a late save from the previous note cannot revert the current View link", async () => {
    let finishFirst: () => void;
    const firstSave = new Promise<void>((resolve) => { finishFirst = resolve; });
    const client = new SpacepressAdminClient({
      role: "editor",
      publicUrl: "https://example.test/",
      transport: {
        request: async ({ method, path }) => {
          const id = path.includes("/notes/1?") ? 1 : 2;
          const saving = method === "PATCH";
          if (id === 1 && saving) await firstSave;
          const title = `note-${id}${saving ? "-updated" : ""}`;
          const data = { id, title, status: "published" };
          return { status: 200, headers: {}, body: { data, viewPath: `/${title}/` } };
        },
      },
    });
    const saved: Row[] = [];
    const note = (id: string) => (
      <AdminClientProvider client={client}>
        <EditDocumentView collection={NOTES} id={id} onRecordSaved={(row) => saved.push(row)} />
      </AdminClientProvider>
    );
    const user = userEvent.setup();
    const edit = async () => {
      await user.type(await screen.findByRole("textbox", { name: "Title" }), "-updated");
      await user.click(screen.getByRole("button", { name: "Save changes" }));
    };
    const { rerender } = render(note("1"));
    await edit();
    rerender(note("2"));
    await edit();
    const currentLink = () => expect(screen.getByRole("link", { name: /^View/ }))
      .toHaveAttribute("href", "https://example.test/note-2-updated/");
    await waitFor(currentLink);
    await act(async () => { finishFirst(); });
    expect(saved.map((row) => row.id)).toEqual([2, 1]);
    currentLink();
  });

  test("new records allow server-generated slugs while unrelated text keeps its own rules", async () => {
    const sent: unknown[] = [];
    const client = makeClient((req) => {
      sent.push(req.body);
      return { status: 201, headers: {}, body: { data: { id: 1 } } };
    });
    const collection = {
      ...NOTES,
      slug: "handle",
      columns: columns({
        title: { type: "text" },
        handle: { type: "slug", source: "title", notNull: true },
        slug: { type: "text" },
      }),
    };
    const user = userEvent.setup();
    render(
      <AdminClientProvider client={client}>
        <NewDocumentView collection={collection} onCreated={() => {}} />
      </AdminClientProvider>,
    );
    await user.type(screen.getByRole("textbox", { name: "Title" }), "My note");
    await user.type(screen.getByRole("textbox", { name: "Slug" }), "Garden slug!");
    expect(screen.getByRole("textbox", { name: "Handle" })).toHaveValue("");
    await user.click(screen.getByRole("button", { name: "Create Note" }));
    await waitFor(() => expect(sent).toEqual([{ title: "My note", slug: "Garden slug!" }]));
  });

  test("authored status and publishedAt fields retain their own defaults and optional controls", async () => {
    const sent: unknown[] = [];
    const client = makeClient((req) => {
      sent.push(req.body);
      return { status: 201, headers: {}, body: { data: { id: 1 } } };
    });
    const user = userEvent.setup();
    const custom = {
      ...NOTES,
      kindType: "table",
      columns: columns({
        title: { type: "text" },
        status: { type: "text", enum: ["draft", "scheduled"], default: { value: "scheduled" } },
        publishedAt: { type: "timestamp" },
      }),
    };
    render(
      <AdminClientProvider client={client}>
        <NewDocumentView collection={custom} onCreated={() => {}} />
      </AdminClientProvider>,
    );
    expect(screen.queryByText("Publishing")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Published At/ })).toHaveTextContent("Set date and time");
    const status = screen.getByRole("combobox", { name: "Status" });
    expect(status).toHaveTextContent("scheduled");
    await user.click(status);
    expect(await screen.findByRole("option", { name: "—" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Create Note" }));
    await waitFor(() => expect(sent).toEqual([{ status: "scheduled" }]));
  });

  test("DocumentForm tracks dirty/invalid JSON, sends only diffs on edit, and reports onChangeState", async () => {
    const client = makeClient(() => ({ status: 200, headers: {}, body: {} }));
    const submitted: Row[] = [];
    const savedResults: Row[] = [];
    const states: DocumentChangeHandle[] = [];

    const user = userEvent.setup();
    render(
      <AdminClientProvider client={client}>
        <DocumentForm
          fields={columns({
            title: { type: "text" },
            meta: { type: "json" },
          })}
          initial={{ title: "Original", meta: { ok: true } }}
          editing
          disabled={false}
          submit={async (changes) => {
            submitted.push(changes);
            return { title: String(changes.title ?? "Original"), meta: changes.meta ?? { ok: true } };
          }}
          onSaved={(result) => {
            savedResults.push(result);
          }}
          onChangeState={(s) => {
            states.push(s);
          }}
        />
      </AdminClientProvider>,
    );

    const submitBtn = screen.getByRole("button", { name: "Save changes" });
    expect(submitBtn).toBeDisabled();

    const jsonBox = screen.getByRole("textbox", { name: "Meta" });
    await user.clear(jsonBox);
    await user.type(jsonBox, "not json");
    expect(screen.getByRole("alert")).toHaveTextContent("Enter valid JSON");
    expect(states[states.length - 1]?.valid).toBe(false);
    expect(states[states.length - 1]?.dirty).toBe(true);
    expect(submitBtn).toBeDisabled();

    await user.clear(jsonBox);
    await user.click(jsonBox);
    await user.paste('{"fixed":true}');
    const titleBox = screen.getByRole("textbox", { name: "Title" });
    await user.clear(titleBox);
    await user.type(titleBox, "Updated");
    expect(submitBtn).toBeEnabled();

    await user.click(submitBtn);
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Saved."));
    expect(submitted).toEqual([{ meta: { fixed: true }, title: "Updated" }]);
    await waitFor(() =>
      expect(savedResults).toEqual([{ title: "Updated", meta: { fixed: true } }]),
    );
    expect(states[states.length - 1]?.dirty).toBe(false);
  });

  test.each(["native", "facade"])("the %s list resolves visible post authors in one scoped request", async (source) => {
    const collection = {
      ...NOTES,
      columns: { ...NOTES.columns, ...columns({ author: { type: "integer", system: true, readOnly: true } }) },
    };
    const rows = [
      { id: 1, title: "First", author: 27 },
      { id: 2, title: "Second", author: 14 },
      { id: 3, title: "Third", author: 27 },
      { id: 4, title: "Private", author: 35 },
    ];
    const lookups: URLSearchParams[] = [];
    const client = makeClient(({ path }) => {
      const url = new URL(path, "https://example.test");
      if (url.pathname === "/wp/v2/users") {
        lookups.push(url.searchParams);
        return { status: 200, headers: {}, body: [{ id: 14, name: "Sam &lt;Lee&gt;" }, { id: 27, name: "Alex" }] };
      }
      if (url.pathname === "/wp/v2/notes") return { status: 200, headers: {}, body: rows };
      if (url.pathname === "/spacepress/v1/notes") return { status: 200, headers: {}, body: { data: rows } };
      throw new Error(`Unexpected request ${path}`);
    }, source === "native" ? { native: { notes: { path: "/wp/v2/notes", postType: "note", terms: {} } } } : {});
    const list = (visibleColumns: string[]) => (
      <AdminClientProvider client={client}>
        <CollectionList
          collection={collection}
          query={{}}
          onQueryChange={() => undefined}
          onCreate={() => undefined}
          onEdit={() => undefined}
          visibleColumns={visibleColumns}
        />
      </AdminClientProvider>
    );
    const { rerender } = render(list([]));
    await screen.findByRole("button", { name: "First" });
    expect(lookups).toEqual([]);
    rerender(list(["author"]));
    await screen.findByText("Sam <Lee>");
    const authors = screen.getAllByRole("row").slice(1).map((row) =>
      within(row).getAllByRole("cell").at(-2)?.textContent,
    );
    expect(authors).toEqual(["Alex", "Sam <Lee>", "Alex", "—"]);
    expect(lookups.map((q) => Object.fromEntries(q))).toEqual([
      { context: "view", _fields: "id,name", include: "27,14,35", per_page: "3" },
    ]);
    expect(screen.queryByRole("button", { name: "Author" })).toBeNull();
    expect(collectionListOptions(client, collection, { orderBy: "author" }).orderBy).toBe("id");
  });

  test("CollectionList supports status tabs, search, sorting, column visibility, links, and delete", async () => {
    let rows: Row[] = [
      { id: 1, title: "Alpha", slug: "alpha", status: "published", featured: true },
      { id: 2, title: "Beta", slug: "beta", status: "draft", featured: false },
    ];
    const deleted: string[] = [];
    const client = makeClient((req) => {
      if (req.method === "DELETE") {
        const id = req.path.split("/").pop() ?? "";
        deleted.push(id);
        rows = rows.filter((r) => String(r.id) !== id);
        return { status: 204, headers: {}, body: null };
      }
      if (req.path.startsWith("/spacepress/v1/articles?")) {
        return { status: 200, headers: {}, body: { data: rows } };
      }
      return { status: 404, headers: {}, body: {} };
    });

    const edited: Row[] = [];
    let createdCount = 0;

    function ListHarness() {
      const [query, setQuery] = useState<CollectionListQuery>({ page: 1, perPage: 20 });
      const [cols, setCols] = useState<string[]>(["status", "slug", "featured"]);
      return (
        <AdminClientProvider client={client}>
          <CollectionList
            collection={SAMPLE_COLLECTION}
            query={query}
            onQueryChange={setQuery}
            onCreate={() => {
              createdCount++;
            }}
            onEdit={(r) => edited.push(r)}
            getRowHref={(r) => `/collections/articles/${String(r.id)}`}
            visibleColumns={cols}
            onVisibleColumnsChange={setCols}
            isViewModified={cols.length !== 3}
            onResetView={() => setCols(["status", "slug", "featured"])}
          />
        </AdminClientProvider>
      );
    }

    const user = userEvent.setup();
    render(<ListHarness />);

    const alphaLink = await screen.findByRole("link", { name: "Alpha" });
    expect(alphaLink).toHaveAttribute("href", "/collections/articles/1");
    await user.click(alphaLink);
    expect(edited).toHaveLength(1);

    await user.click(screen.getByRole("button", { name: "New Article" }));
    expect(createdCount).toBe(1);

    const status = screen.getByRole("tab", { name: "Draft" });
    await user.click(status);
    expect(status).toHaveAttribute("aria-selected", "true");
    const panel = await screen.findByRole("tabpanel", { name: "Draft" });
    expect(await within(panel).findByRole("link", { name: "Beta" })).toHaveAttribute(
      "href", "/collections/articles/2",
    );
    await user.click(screen.getByRole("tab", { name: "All" }));
    await screen.findByRole("link", { name: "Alpha" });

    // Column visibility toggle & reset
    expect(screen.getByRole("columnheader", { name: "Featured" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "View options" }));
    const popover = screen.getByRole("dialog", { name: "View options" });
    await user.click(within(popover).getByRole("button", { name: "Featured" }));
    expect(screen.queryByRole("columnheader", { name: "Featured" })).not.toBeInTheDocument();
    await user.click(within(popover).getByRole("button", { name: "Reset view" }));
    expect(screen.getByRole("columnheader", { name: "Featured" })).toBeInTheDocument();

    // Delete with confirmation dialog
    const betaRow = screen.getByRole("row", { name: /Beta/ });
    await user.click(within(betaRow).getByRole("button", { name: /^Actions for / }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
    const dialog = screen.getByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(deleted).toEqual(["2"]));
    await waitFor(() => expect(screen.queryByRole("link", { name: "Beta" })).not.toBeInTheDocument());
  });

  test("CollectionList ignores saved columns and filters unavailable to the current role", async () => {
    const collection = {
      ...SAMPLE_COLLECTION,
      columns: columns({
        id: { type: "integer", autoIncrement: true, label: "Number" },
        title: { type: "text", access: { read: "admin" } },
        slug: { type: "text", access: { read: false } },
        status: { type: "text", enum: ["draft", "published"], access: { read: "admin" } },
        summary: { type: "text", access: { read: "rule" } },
      }),
    };
    const client = makeClient(({ path }) => {
      const params = new URL(path, "https://example.test").searchParams;
      if (params.has("where") || params.get("orderBy") !== "-id") {
        return { status: 403, headers: {}, body: { message: "Field is unavailable" } };
      }
      return { status: 200, headers: {}, body: { data: [{ id: 8, summary: "Visible here" }] } };
    }, { role: "editor" });
    expect(collectionListOptions(client, collection, { orderBy: "constructor" }).orderBy).toBe("id");
    const user = userEvent.setup();
    render(
      <AdminClientProvider client={client}>
        <CollectionList
          collection={collection}
          query={{ search: "orchid", status: "draft", orderBy: "slug" }}
          visibleColumns={["slug", "summary", "status"]}
          onVisibleColumnsChange={() => {}}
          onQueryChange={() => {}}
          onCreate={() => {}}
          onEdit={() => {}}
        />
      </AdminClientProvider>,
    );
    expect(await screen.findByText("Visible here")).toBeVisible();
    expect(screen.getByRole("button", { name: "8" })).toBeVisible();
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Draft" })).not.toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: /Slug|Status|Title/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Summary" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "View options" }));
    const picker = within(screen.getByRole("dialog", { name: "View options" }));
    expect(picker.queryByRole("button", { name: /Slug|Status|Title/ })).not.toBeInTheDocument();
    expect(picker.getByRole("button", { name: "Summary" })).toHaveAttribute("aria-pressed", "true");
  });

  test("CollectionList hides New button when listing fails with 403", async () => {
    const client = makeClient(
      () => ({ status: 403, headers: {}, body: { message: "Forbidden collection" } }),
      { role: "subscriber" },
    );
    render(
      <AdminClientProvider client={client}>
        <CollectionList
          collection={SAMPLE_COLLECTION}
          query={{}}
          onQueryChange={() => undefined}
          onCreate={() => undefined}
          onEdit={() => undefined}
        />
      </AdminClientProvider>,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("Forbidden collection");
    expect(screen.queryByRole("button", { name: /New Article/i })).not.toBeInTheDocument();
  });

  test("CollectionScreens render Overview, New, Edit, GlobalsOverview, and GlobalDocumentView", async () => {
    const client = makeClient(
      (req) => {
        if (req.path === "/spacepress/v1") {
          return {
            status: 200,
            headers: {},
            body: {
              data: {
                kinds: {
                  articles: {
                    type: "table",
                    label: "Articles",
                    columns: { id: { type: "integer", autoIncrement: true }, title: { type: "text" } },
                    access: { read: "anyone", create: "editor", update: "editor" },
                  },
                },
                globals: {
                  settings: {
                    label: "Site Settings",
                    fields: { tagline: { type: "text" } },
                    access: { update: "editor" },
                  },
                  secret: {
                    label: "Secret",
                    fields: { token: { type: "text" } },
                    access: { update: "admin" },
                  },
                },
              },
            },
          };
        }
        if (req.path === "/spacepress/v1/settings" && req.method === "PATCH") {
          return { status: 200, headers: {}, body: { data: { tagline: "Updated" } } };
        }
        if (req.path === "/spacepress/v1/settings") {
          return { status: 200, headers: {}, body: { data: { tagline: "Hello" } } };
        }
        if (req.path === "/spacepress/v1/secret") {
          return { status: 403, headers: {}, body: { message: "Forbidden" } };
        }
        if (req.path === "/spacepress/v1/articles" && req.method === "POST") {
          return { status: 201, headers: {}, body: { data: { id: 99, title: "Fresh" } } };
        }
        if (req.path === "/spacepress/v1/articles/99") {
          return { status: 200, headers: {}, body: { data: { id: 99, title: "Fresh" } } };
        }
        return { status: 404, headers: {}, body: {} };
      },
      { role: "editor", readable: ["articles"] },
    );

    const user = userEvent.setup();
    const selected: string[] = [];
    const { unmount } = render(
      <AdminClientProvider client={client}>
        <CollectionOverview
          onSelectCollection={(name) => selected.push(name)}
          getCollectionHref={(name) => `/collections/${name}`}
        />
      </AdminClientProvider>,
    );
    const card = await screen.findByRole("link", { name: /Articles/ });
    await user.click(card);
    expect(selected).toEqual(["articles"]);
    unmount();

    const created: Row[] = [];
    const newView = render(
      <AdminClientProvider client={client}>
        <NewDocumentView
          collection={SAMPLE_COLLECTION}
          backHref="/collections/articles"
          onBack={() => undefined}
          onCreated={(row) => {
            created.push(row);
          }}
        />
      </AdminClientProvider>,
    );
    expect(screen.getByRole("link", { name: "Back to Articles" })).toHaveAttribute(
      "href",
      "/collections/articles",
    );
    await user.type(screen.getByRole("textbox", { name: "Title" }), "Fresh");
    await user.click(screen.getByRole("button", { name: "Create Article" }));
    await waitFor(() => expect(created).toEqual([{ id: 99, title: "Fresh" }]));
    newView.unmount();

    const editView = render(
      <AdminClientProvider client={client}>
        <EditDocumentView
          collection={SAMPLE_COLLECTION}
          id="99"
          backHref="/collections/articles"
          onBack={() => undefined}
        />
      </AdminClientProvider>,
    );
    expect(await screen.findByRole("textbox", { name: "Title" })).toHaveValue("Fresh");
    editView.unmount();

    const globalsView = render(
      <AdminClientProvider client={client}>
        <GlobalsOverview onSelectGlobal={(name) => selected.push(name)} />
      </AdminClientProvider>,
    );
    expect(await screen.findByRole("button", { name: /Site Settings/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Secret/ })).not.toBeInTheDocument();
    globalsView.unmount();

    render(
      <AdminClientProvider client={client}>
        <GlobalDocumentView name="settings" />
      </AdminClientProvider>,
    );
    const tagline = await screen.findByRole("textbox", { name: "Tagline" });
    expect(tagline).toHaveValue("Hello");
    await user.clear(tagline);
    await user.type(tagline, "Updated");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Saved."));
  });

  test("NewDocumentView with state-backed onChangeState does not render-loop and saves cleanly", async () => {
    const client = makeClient((req) => {
      if (req.path === "/spacepress/v1/articles" && req.method === "POST") {
        return { status: 201, headers: {}, body: { data: { id: 101, ...(req.body as Row) } } };
      }
      return { status: 404, headers: {}, body: {} };
    });

    let parentRenders = 0;
    let bridgeUpdates = 0;
    const created: Row[] = [];
    let latestHandle: DocumentChangeHandle | null = null;

    function BridgedHost() {
      parentRenders++;
      const [handle, setHandle] = useState<DocumentChangeHandle | null>(null);
      latestHandle = handle;
      return (
        <AdminClientProvider client={client}>
          <NewDocumentView
            collection={SAMPLE_COLLECTION}
            onBack={() => undefined}
            onCreated={(row) => {
              created.push(row);
            }}
            onChangeState={(next) => {
              bridgeUpdates++;
              setHandle(next);
            }}
          />
          <output data-testid="dirty-flag">{String(Boolean(handle?.dirty))}</output>
        </AdminClientProvider>
      );
    }

    const user = userEvent.setup();
    render(<BridgedHost />);

    expect(parentRenders).toBeLessThan(6);
    expect(bridgeUpdates).toBe(1);
    expect(screen.getByTestId("dirty-flag")).toHaveTextContent("false");
    const initialSaveFn = latestHandle?.save;

    await user.type(screen.getByRole("textbox", { name: "Title" }), "Stable");
    expect(screen.getByTestId("dirty-flag")).toHaveTextContent("true");
    expect(latestHandle?.save).toBe(initialSaveFn);
    expect(parentRenders).toBeLessThan(12);

    await user.click(screen.getByRole("button", { name: "Create Article" }));
    await waitFor(() => expect(created).toEqual([{ id: 101, title: "Stable", status: "draft", featured: false }]));
    await waitFor(() => expect(screen.getByTestId("dirty-flag")).toHaveTextContent("false"));
    expect(parentRenders).toBeLessThan(20);
  });

  test("DocumentForm preserves edits/uploads arriving during an in-flight save and stays dirty", async () => {
    let resolveUpload!: (res: AdminResponse) => void;
    let resolveSave!: (row: Row) => void;
    const saveCalls: Row[] = [];

    const client = makeClient((req) => {
      if (req.path === "/spacepress/v1/files/docs" && req.method === "POST") {
        return new Promise<AdminResponse>((resolve) => {
          resolveUpload = resolve;
        });
      }
      if (req.path === "/spacepress/v1/files/docs/55") {
        return {
          status: 200,
          headers: {},
          body: { data: { id: 55, filename: "late.pdf", url: "https://example.test/late.pdf" } },
        };
      }
      return { status: 404, headers: {}, body: {} };
    });

    const states: DocumentChangeHandle[] = [];
    const user = userEvent.setup();
    const { container } = render(
      <AdminClientProvider client={client}>
        <DocumentForm
          fields={columns({
            title: { type: "text" },
            attachment: { type: "file", bucket: "docs" },
          })}
          initial={{ title: "Initial", attachment: null }}
          editing
          disabled={false}
          submit={(changes) => {
            saveCalls.push(changes);
            return new Promise<Row>((resolve) => {
              resolveSave = resolve;
            });
          }}
          onChangeState={(s) => states.push(s)}
        />
      </AdminClientProvider>,
    );

    const titleBox = screen.getByRole("textbox", { name: "Title" });
    await user.clear(titleBox);
    await user.type(titleBox, "Edited");

    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(saveCalls).toEqual([{ title: "Edited" }]);

    // A file upload starts and completes while the save request is still in flight.
    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(fileInput, {
      target: { files: [new File(["pdf"], "late.pdf", { type: "application/pdf" })] },
    });
    await act(async () => {
      resolveUpload({ status: 201, headers: {}, body: { data: { id: 55, filename: "late.pdf" } } });
    });

    // Save request now resolves with server state that predates the late upload.
    await act(async () => {
      resolveSave({ title: "Edited", attachment: null });
    });

    // The late upload must survive on the form, keep it dirty, and not be wiped as Saved.
    expect(await screen.findByRole("link", { name: /late\.pdf/ })).toHaveAttribute(
      "href",
      "https://example.test/late.pdf",
    );
    expect(states[states.length - 1]?.dirty).toBe(true);
    expect(screen.getByRole("button", { name: "Save changes" })).toBeEnabled();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    // A second save submits only the surviving attachment change.
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(saveCalls[1]).toEqual({ attachment: 55 });
    await act(async () => {
      resolveSave({ title: "Edited", attachment: 55 });
    });
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Saved."));
    expect(states[states.length - 1]?.dirty).toBe(false);
  });

  test("CollectionList keeps search input mounted and focused while reloading", async () => {
    let resolveSearch!: (res: AdminResponse) => void;
    const filters: (string | null)[] = [];
    const client = makeClient((req) => {
      if (req.path.includes("where=")) {
        filters.push(new URL(req.path, "https://example.test").searchParams.get("where"));
        return new Promise<AdminResponse>((resolve) => {
          resolveSearch = resolve;
        });
      }
      return {
        status: 200,
        headers: {},
        body: { data: [{ id: 1, title: "Alpha", slug: "alpha", status: "published" }] },
      };
    });

    function SearchHarness() {
      const [query, setQuery] = useState<CollectionListQuery>({ page: 1, perPage: 20 });
      return (
        <AdminClientProvider client={client}>
          <CollectionList
            collection={SAMPLE_COLLECTION}
            query={query}
            onQueryChange={setQuery}
            onCreate={() => undefined}
            onEdit={() => undefined}
          />
        </AdminClientProvider>
      );
    }

    const user = userEvent.setup();
    render(<SearchHarness />);

    await screen.findByRole("button", { name: "Alpha" });
    const searchInput = screen.getByRole("searchbox", { name: "Search Articles" });
    await user.click(searchInput);
    const heading = screen.getByRole("columnheader", { name: "Title" });
    await user.type(searchInput, "Beta");
    expect(searchInput).toHaveValue("Beta");

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Loading"));
    expect(filters).toEqual([JSON.stringify({ title: { like: "%Beta%" } })]);
    expect(screen.getByRole("table")).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("columnheader", { name: "Title" })).toBe(heading);
    expect(document.activeElement).toBe(searchInput);

    await act(async () => {
      resolveSearch({
        status: 200,
        headers: {},
        body: { data: [{ id: 2, title: "Beta", slug: "beta", status: "draft" }] },
      });
    });

    await screen.findByRole("button", { name: "Beta" });
    expect(document.activeElement).toBe(searchInput);
    expect(searchInput).toHaveValue("Beta");
    expect(screen.getByRole("table")).toHaveAttribute("aria-busy", "false");
    expect(screen.getByRole("columnheader", { name: "Title" })).toBe(heading);
  });

  test("CollectionList keeps newer typing when the host applies an earlier search", () => {
    jest.useFakeTimers();
    const client = makeClient(() => ({ status: 200, headers: {}, body: {} }));
    const searches: string[] = [];
    const list = (search: string) => (
      <AdminClientProvider client={client}>
        <CollectionListView
          collection={SAMPLE_COLLECTION}
          query={{ search }}
          onQueryChange={(next) => searches.push(next.search ?? "")}
          onCreate={() => undefined}
          onEdit={() => undefined}
          onRefresh={() => undefined}
          state={{ kind: "ready", value: { rows: [], hasMore: false } }}
        />
      </AdminClientProvider>
    );
    try {
      const { rerender } = render(list(""));
      const input = screen.getByRole("searchbox", { name: "Search Articles" });
      const debounce = () => act(() => { jest.advanceTimersByTime(250); });
      fireEvent.change(input, { target: { value: "co" } });
      debounce();
      expect(searches).toEqual(["co"]);

      fireEvent.change(input, { target: { value: "coast" } });
      rerender(list("co"));
      expect(input).toHaveValue("coast");
      debounce();
      fireEvent.change(input, { target: { value: "" } });
      debounce();
      expect(searches).toEqual(["co", "coast", ""]);
      rerender(list("coast"));
      expect(input).toHaveValue("");
      rerender(list(""));

      // The host ignores navigation to its current URL, so wait for the pending search.
      fireEvent.change(input, { target: { value: "bay" } });
      debounce();
      fireEvent.change(input, { target: { value: "" } });
      debounce();
      expect(searches.at(-1)).toBe("bay");
      rerender(list("bay"));
      expect(input).toHaveValue("");
      debounce();
      expect(searches.at(-1)).toBe("");
      rerender(list(""));

      // Reusing a search while the router is behind must not consume its later occurrence.
      for (const value of ["co", "coast", "co"]) {
        fireEvent.change(input, { target: { value } });
        debounce();
      }
      expect(searches.slice(-3)).toEqual(["co", "coast", "co"]);
      rerender(list("co"));
      rerender(list("coast"));
      expect(input).toHaveValue("co");
      rerender(list("co"));

      // A search restored by browser history is authoritative.
      rerender(list("coast"));
      expect(input).toHaveValue("coast");

      // The router can coalesce three requests into a single matching URL.
      for (const value of ["a", "ab", "a"]) {
        fireEvent.change(input, { target: { value } });
        debounce();
      }
      rerender(list("a"));
      act(() => { window.dispatchEvent(new PopStateEvent("popstate")); });
      rerender(list("ab"));
      expect(screen.getByRole("searchbox", { name: "Search Articles" })).toHaveValue("ab");
    } finally {
      jest.useRealTimers();
    }
  });

  test("CollectionList keeps a pending search when switching status before the debounce", () => {
    jest.useFakeTimers();
    const client = makeClient(() => ({ status: 200, headers: {}, body: {} }));
    const queries: CollectionListQuery[] = [];
    const list = (query: CollectionListQuery) => (
      <AdminClientProvider client={client}>
        <CollectionListView
          collection={SAMPLE_COLLECTION}
          query={query}
          onQueryChange={(next) => queries.push(next)}
          onCreate={() => undefined}
          onEdit={() => undefined}
          onRefresh={() => undefined}
          state={{ kind: "ready", value: { rows: [{ id: 1, title: "Coast" }], hasMore: false } }}
        />
      </AdminClientProvider>
    );

    try {
      const { rerender } = render(list({ page: 2, perPage: 50 }));
      const input = screen.getByRole("searchbox", { name: "Search Articles" });
      fireEvent.change(input, { target: { value: "co" } });
      act(() => { jest.advanceTimersByTime(200); });
      const draftTab = screen.getByRole("tab", { name: "Draft" });
      fireEvent.click(draftTab);
      rerender(list(queries[0]));
      expect(screen.getByRole("searchbox", { name: "Search Articles" })).toBe(input);
      expect(input).toHaveValue("co");
      const panel = screen.getByRole("tabpanel", { name: "Draft" });
      expect(draftTab).toHaveAttribute("aria-controls", panel.id);
      expect(within(panel).queryByRole("searchbox")).not.toBeInTheDocument();
      expect(within(panel).getByRole("table")).toBeInTheDocument();
      act(() => { jest.advanceTimersByTime(50); });
      expect(queries.at(-1)).toEqual({ page: 1, perPage: 50, status: "draft", search: "co" });

      // The next status may take longer than the debounce to reach the address bar.
      fireEvent.click(screen.getByRole("tab", { name: "Published" }));
      expect(queries.at(-1)).toMatchObject({ status: "published", search: "co" });
      fireEvent.change(input, { target: { value: "coast" } });
      // The first search arrives while Published is still pending.
      rerender(list(queries[1]));
      act(() => { jest.advanceTimersByTime(250); });
      expect(queries.at(-1)).toEqual({ page: 1, perPage: 50, status: "published", search: "coast" });

      // Sorting while the router is catching up must keep both filters.
      fireEvent.click(screen.getByRole("button", { name: "Title" }));
      expect(queries.at(-1)).toEqual({
        page: 1,
        perPage: 50,
        status: "published",
        search: "coast",
        orderBy: "title",
        direction: "desc",
      });
    } finally {
      jest.useRealTimers();
    }
  });

  test("FileField exposes a keyboard-focusable upload button and rejects unsafe file URLs", async () => {
    const client = makeClient((req) => {
      if (req.path === "/spacepress/v1/files/docs/9") {
        return {
          status: 200,
          headers: {},
          body: { data: { id: 9, filename: "evil.pdf", url: "javascript:alert(1)" } },
        };
      }
      return { status: 404, headers: {}, body: {} };
    });

    const { container } = render(
      <AdminClientProvider client={client}>
        <Fields
          fields={columns({
            doc: { type: "file", bucket: "docs" },
          })}
          values={{ doc: 9 }}
          onChange={() => undefined}
        />
      </AdminClientProvider>,
    );

    // Unsafe javascript: URL must render as plain text, not an anchor tag.
    expect(await screen.findByText("evil.pdf")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /evil\.pdf/ })).not.toBeInTheDocument();

    const uploadButton = screen.getByRole("button", { name: "Replace file" });
    uploadButton.focus();
    expect(document.activeElement).toBe(uploadButton);

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(fileInput).toHaveAttribute("tabindex", "-1");
    expect(fileInput).toHaveAttribute("aria-hidden", "true");
    expect(fileInput).toHaveClass("sp-ui-sr-only");
  });

  test("ReferenceField prevents form submission when pressing Enter while open", async () => {
    const client = makeClient((req) => {
      if (req.path === "/spacepress/v1") {
        return {
          status: 200,
          headers: {},
          body: {
            data: {
              kinds: {
                authors: {
                  type: "table",
                  label: "Authors",
                  primaryKey: "id",
                  title: "name",
                  columns: { id: { type: "integer" }, name: { type: "text" } },
                  access: { read: "anyone" },
                },
              },
              globals: {},
            },
          },
        };
      }
      if (req.path.startsWith("/spacepress/v1/authors?")) {
        return { status: 200, headers: {}, body: { data: [] } };
      }
      return { status: 404, headers: {}, body: {} };
    });

    let formSubmitted = 0;
    const user = userEvent.setup();
    render(
      <AdminClientProvider client={client}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            formSubmitted++;
          }}
        >
          <Fields
            fields={columns({
              authorId: { type: "integer", references: { collection: "authors", column: "id" } },
            })}
            values={{ authorId: null }}
            onChange={() => undefined}
          />
          <button type="submit">Submit</button>
        </form>
      </AdminClientProvider>,
    );

    const combo = screen.getByRole("combobox", { name: "Author Id" });
    await user.click(combo);
    await user.type(combo, "Unknown{Enter}");
    expect(formSubmitted).toBe(0);
  });

  test("CollectionList delete dialog focuses Cancel, closes on Escape restoring focus, refreshes on partial delete, and limits View to published post links", async () => {
    let rows: Row[] = [
      {
        id: 1,
        title: "Alpha",
        slug: "alpha",
        status: "publish",
        link: "https://example.test/alpha",
      },
      {
        id: 2,
        title: "Beta",
        slug: "beta",
        status: "draft",
        link: "https://example.test/beta",
      },
    ];
    const client = makeClient((req) => {
      if (req.method === "DELETE" && req.path.endsWith("/1")) {
        rows = rows.filter((r) => r.id !== 1);
        return { status: 204, headers: {}, body: null };
      }
      if (req.method === "DELETE" && req.path.endsWith("/2")) {
        return { status: 500, headers: {}, body: { message: "Locked record" } };
      }
      if (req.path.startsWith("/wp/v2/articles?")) {
        return { status: 200, headers: {}, body: rows };
      }
      return { status: 404, headers: {}, body: {} };
    }, { native: { articles: { path: "/wp/v2/articles", postType: "articles", terms: {} } } });

    const user = userEvent.setup();
    render(
      <AdminClientProvider client={client}>
        <CollectionList
          collection={{ ...SAMPLE_COLLECTION, kindType: "post" }}
          query={{ page: 1, perPage: 20 }}
          onQueryChange={() => undefined}
          onCreate={() => undefined}
          onEdit={() => undefined}
        />
      </AdminClientProvider>,
    );

    const alphaRow = await screen.findByRole("row", { name: /Alpha/ });
    const trigger = within(alphaRow).getByRole("button", { name: "Actions for Alpha" });
    trigger.focus();
    await user.keyboard("{ArrowDown}");
    expect(await screen.findByRole("menuitem", { name: /^View\b/ })).toHaveAttribute(
      "href",
      "https://example.test/alpha",
    );
    await user.keyboard("{Escape}");
    await waitFor(() => expect(trigger).toHaveFocus());
    const betaRow = screen.getByRole("row", { name: /Beta/ });
    const deleteTrigger = within(betaRow).getByRole("button", { name: "Actions for Beta" });
    await user.click(deleteTrigger);
    const menu = await screen.findByRole("menu");
    expect(within(menu).queryByRole("menuitem", { name: /^View\b/ })).not.toBeInTheDocument();

    // The trigger outlives the menu, so Cancel can return focus to the row.
    await user.click(within(menu).getByRole("menuitem", { name: "Delete" }));

    const dialog = screen.getByRole("alertdialog", { name: "Delete Article" });
    const cancelBtn = within(dialog).getByRole("button", { name: "Cancel" });
    await waitFor(() => expect(cancelBtn).toHaveFocus());

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("alertdialog", { name: "Delete Article" })).not.toBeInTheDocument());
    await waitFor(() => expect(deleteTrigger).toHaveFocus());

    // Partial bulk delete: item 1 succeeds, item 2 fails -> error shown AND list reloads without item 1.
    await user.click(screen.getByRole("checkbox", { name: "Select all Articles" }));
    await user.click(screen.getByRole("button", { name: "Delete 2 selected" }));
    const bulkDialog = screen.getByRole("alertdialog", { name: "Delete 2 Articles" });
    await user.click(within(bulkDialog).getByRole("button", { name: "Delete" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Locked record");
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Alpha" })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("button", { name: "Beta" })).toBeInTheDocument();
  });

  test("NewDocumentView blocks submit while a FileField upload is in flight, submits once with the uploaded ID, and never double-POSTs", async () => {
    let resolveUpload!: (res: AdminResponse) => void;
    const postBodies: Row[] = [];
    const created: Row[] = [];
    let latestHandle: DocumentChangeHandle | null = null;

    const uploadCollection: Collection = {
      name: "docs",
      label: "Docs",
      primaryKey: "id",
      title: "title",
      access: { read: "anyone", create: "editor", update: "editor" },
      columns: columns({
        id: { type: "integer", autoIncrement: true },
        title: { type: "text", notNull: true },
        attachment: { type: "file", bucket: "docs" },
      }),
    };

    const client = makeClient((req) => {
      if (req.path === "/spacepress/v1/files/docs" && req.method === "POST") {
        return new Promise<AdminResponse>((resolve) => {
          resolveUpload = resolve;
        });
      }
      if (req.path === "/spacepress/v1/files/docs/77") {
        return {
          status: 200,
          headers: {},
          body: { data: { id: 77, filename: "spec.pdf", url: "https://example.test/spec.pdf" } },
        };
      }
      if (req.path === "/spacepress/v1/docs" && req.method === "POST") {
        const body = req.body as Row;
        postBodies.push(body);
        return { status: 201, headers: {}, body: { data: { id: 201, ...body } } };
      }
      return { status: 404, headers: {}, body: {} };
    });

    const user = userEvent.setup();
    const { container } = render(
      <AdminClientProvider client={client}>
        <NewDocumentView
          collection={uploadCollection}
          onBack={() => undefined}
          onCreated={(row) => {
            created.push(row);
          }}
          onChangeState={(handle) => {
            latestHandle = handle;
          }}
        />
      </AdminClientProvider>,
    );

    await user.type(screen.getByRole("textbox", { name: "Title" }), "Spec");

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(fileInput, {
      target: { files: [new File(["pdf"], "spec.pdf", { type: "application/pdf" })] },
    });

    const createBtn = screen.getByRole("button", { name: "Create Doc" });
    expect(createBtn).toBeDisabled();
    expect(latestHandle?.saving).toBe(true);

    // Programmatic save (e.g. leave-dialog Save) is also rejected while upload is pending.
    await act(async () => {
      await expect(latestHandle!.save()).rejects.toThrow(/Wait for file uploads to finish/);
    });
    expect(postBodies).toHaveLength(0);

    // Once upload resolves, submit re-enables and sends a single POST with attachment: 77.
    await act(async () => {
      resolveUpload({ status: 201, headers: {}, body: { data: { id: 77, filename: "spec.pdf" } } });
    });

    expect(createBtn).toBeEnabled();
    expect(latestHandle?.saving).toBe(false);

    await user.click(createBtn);
    await waitFor(() =>
      expect(created).toEqual([{ id: 201, title: "Spec", attachment: 77 }]),
    );
    expect(postBodies).toEqual([{ title: "Spec", attachment: 77 }]);

    // Create button is disabled after creation and any extra save call cannot double-POST.
    expect(createBtn).toBeDisabled();
    await act(async () => {
      await expect(latestHandle!.save()).rejects.toThrow();
    });
    expect(postBodies).toHaveLength(1);
  });

  test("CollectionList stays on a refilled page and steps back only after deleting the last item", async () => {
    let rows = [
      { id: 1, title: "First", slug: "first", status: "published" },
      { id: 2, title: "Second", slug: "second", status: "draft" },
      { id: 3, title: "Third", slug: "third", status: "draft" },
    ];
    const client = makeClient((req) => {
      if (req.method === "DELETE") {
        rows = rows.filter((row) => req.path !== `/spacepress/v1/articles/${row.id}`);
        return { status: 204, headers: {}, body: null };
      }
      if (req.path.startsWith("/spacepress/v1/articles?")) {
        const params = new URLSearchParams(req.path.split("?")[1] ?? "");
        const offset = Number(params.get("offset") ?? "0");
        return {
          status: 200,
          headers: {},
          body: { data: rows.slice(offset, offset + Number(params.get("limit"))) },
        };
      }
      return { status: 404, headers: {}, body: {} };
    });

    function PagedHarness() {
      const [query, setQuery] = useState<CollectionListQuery>({ page: 2, perPage: 1 });
      return (
        <AdminClientProvider client={client}>
          <CollectionList
            collection={SAMPLE_COLLECTION}
            query={query}
            onQueryChange={setQuery}
            onCreate={() => undefined}
            onEdit={() => undefined}
          />
          <output data-testid="current-page">{String(query.page ?? 1)}</output>
        </AdminClientProvider>
      );
    }

    const user = userEvent.setup();
    render(<PagedHarness />);

    const deleteRow = async (row: HTMLElement) => {
      await user.click(within(row).getByRole("button", { name: /^Actions for / }));
      await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
      const dialog = screen.getByRole("alertdialog", { name: "Delete Article" });
      await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    };
    const second = await screen.findByRole("row", { name: /Second/ });
    expect(screen.getByRole("button", { name: "Previous" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Next" })).toBeEnabled();
    await deleteRow(second);
    const third = await screen.findByRole("row", { name: /Third/ });
    expect(screen.getByTestId("current-page")).toHaveTextContent("2");
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
    await deleteRow(third);

    await waitFor(() => expect(screen.getByTestId("current-page")).toHaveTextContent("1"));
    expect(await screen.findByRole("button", { name: "First" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Pagination" })).not.toBeInTheDocument();
    expect(screen.getByText("1 item shown")).toHaveAttribute("role", "status");
  });

  test("CollectionList empty page > 1 still renders a Previous page button if host does not change page", async () => {
    const client = makeClient(() => ({ status: 200, headers: {}, body: { data: [] } }));
    const queries: CollectionListQuery[] = [];
    const user = userEvent.setup();
    render(
      <AdminClientProvider client={client}>
        <CollectionList
          collection={SAMPLE_COLLECTION}
          query={{ page: 2, perPage: 20 }}
          onQueryChange={(next) => queries.push(next)}
          onCreate={() => undefined}
          onEdit={() => undefined}
        />
      </AdminClientProvider>,
    );

    const prevBtn = await screen.findByRole("button", { name: "Previous page" });
    expect(queries.some((q) => q.page === 1)).toBe(true);
    await user.click(prevBtn);
    expect(queries[queries.length - 1]?.page).toBe(1);
  });

  test("CollectionList delete dialog traps focus inside dialog while deletion is pending", async () => {
    let resolveDelete!: (res: AdminResponse) => void;
    const client = makeClient((req) => {
      if (req.method === "DELETE") {
        return new Promise<AdminResponse>((resolve) => {
          resolveDelete = resolve;
        });
      }
      return {
        status: 200,
        headers: {},
        body: { data: [{ id: 1, title: "Alpha", slug: "alpha", status: "published" }] },
      };
    });

    const user = userEvent.setup();
    render(
      <AdminClientProvider client={client}>
        <CollectionList
          collection={SAMPLE_COLLECTION}
          query={{ page: 1, perPage: 20 }}
          onQueryChange={() => undefined}
          onCreate={() => undefined}
          onEdit={() => undefined}
        />
      </AdminClientProvider>,
    );

    const row = await screen.findByRole("row", { name: /Alpha/ });
    await user.click(within(row).getByRole("button", { name: /^Actions for / }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
    const dialogBackdrop = screen.getByRole("alertdialog", { name: "Delete Article" });
    await user.click(within(dialogBackdrop).getByRole("button", { name: "Delete" }));

    // WPDS keeps disabled actions focusable while the request is pending.
    expect(within(dialogBackdrop).getByRole("button", { name: "Cancel" })).toHaveAttribute("aria-disabled", "true");
    expect(within(dialogBackdrop).getByRole("button", { name: "Delete" })).toHaveAttribute("aria-disabled", "true");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(dialogBackdrop).toContainElement(document.activeElement));

    // Tab and Shift+Tab must remain trapped inside the dialog while deleting.
    await user.tab();
    await waitFor(() => expect(dialogBackdrop).toContainElement(document.activeElement));
    await user.tab({ shift: true });
    await waitFor(() => expect(dialogBackdrop).toContainElement(document.activeElement));

    await act(async () => {
      resolveDelete({ status: 204, headers: {}, body: null });
    });
    await waitFor(() =>
      expect(screen.queryByRole("alertdialog", { name: "Delete Article" })).not.toBeInTheDocument(),
    );
  });

  test("nested FileField upload inside a group preserves sibling edits and marks a clean form dirty immediately", async () => {
    let resolveUpload!: (res: AdminResponse) => void;
    const submitted: Row[] = [];
    const handles: DocumentChangeHandle[] = [];

    const client = makeClient((req) => {
      if (req.path === "/spacepress/v1/files/media" && req.method === "POST") {
        return new Promise<AdminResponse>((resolve) => {
          resolveUpload = resolve;
        });
      }
      if (req.path === "/spacepress/v1/files/media/91") {
        return {
          status: 200,
          headers: {},
          body: { data: { id: 91, filename: "hero.png", url: "https://example.test/hero.png" } },
        };
      }
      return { status: 404, headers: {}, body: {} };
    });

    const user = userEvent.setup();
    const { container } = render(
      <AdminClientProvider client={client}>
        <DocumentForm
          fields={columns({
            hero: {
              type: "group",
              fields: {
                image: { type: "file", bucket: "media" },
                caption: { type: "text" },
              },
            },
          })}
          initial={{ hero: { image: null, caption: "Original" } }}
          editing
          disabled={false}
          submit={async (changes) => {
            submitted.push(changes);
            return changes;
          }}
          onChangeState={(handle) => handles.push(handle)}
        />
      </AdminClientProvider>,
    );

    expect(handles[handles.length - 1]?.dirty).toBe(false);

    // Start upload on a previously clean form: must immediately guard navigation (dirty + saving).
    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(fileInput, {
      target: { files: [new File(["png"], "hero.png", { type: "image/png" })] },
    });
    expect(handles[handles.length - 1]?.dirty).toBe(true);
    expect(handles[handles.length - 1]?.saving).toBe(true);

    // Edit sibling caption while upload is in flight.
    const captionInput = screen.getByRole("textbox", { name: "Caption" });
    await user.clear(captionInput);
    await user.type(captionInput, "Updated caption");

    // Resolve upload: must merge image=91 WITHOUT clobbering the sibling caption edit.
    await act(async () => {
      resolveUpload({ status: 201, headers: {}, body: { data: { id: 91, filename: "hero.png" } } });
    });

    expect(captionInput).toHaveValue("Updated caption");
    expect(await screen.findByRole("link", { name: /hero\.png/ })).toHaveAttribute(
      "href",
      "https://example.test/hero.png",
    );

    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(submitted).toEqual([{ hero: { image: 91, caption: "Updated caption" } }]),
    );
  });

  test("DocumentForm catches synchronous onSaved throws without crashing", async () => {
    const client = makeClient(() => ({ status: 200, headers: {}, body: {} }));
    const user = userEvent.setup();
    render(
      <AdminClientProvider client={client}>
        <DocumentForm
          fields={columns({ title: { type: "text" } })}
          initial={{ title: "" }}
          editing={false}
          disabled={false}
          submit={async (values) => ({ id: 1, ...values })}
          onSaved={() => {
            throw new Error("Sync boom");
          }}
        />
      </AdminClientProvider>,
    );

    await user.type(screen.getByRole("textbox", { name: "Title" }), "Hello");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Sync boom");
    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("Hello");
  });

  test("CollectionList empty-page recovery steps 3 -> 2 and stops on populated page 2", async () => {
    const requestedOffsets: number[] = [];
    const client = makeClient(async (req) => {
      const params = new URLSearchParams(req.path.split("?")[1] ?? "");
      const offset = Number(params.get("offset") ?? "0");
      requestedOffsets.push(offset);
      // Delay page 2 slightly so stale page 3 empty state is observed across the page=2 render.
      if (offset === 1) {
        await Promise.resolve();
        return {
          status: 200,
          headers: {},
          body: { data: [{ id: 2, title: "Page Two Item", slug: "p2", status: "published" }] },
        };
      }
      if (offset === 0) {
        return {
          status: 200,
          headers: {},
          body: { data: [{ id: 1, title: "Page One Item", slug: "p1", status: "published" }] },
        };
      }
      return { status: 200, headers: {}, body: { data: [] } };
    });

    function Page3Harness() {
      const [query, setQuery] = useState<CollectionListQuery>({ page: 3, perPage: 1 });
      return (
        <AdminClientProvider client={client}>
          <CollectionList
            collection={SAMPLE_COLLECTION}
            query={query}
            onQueryChange={setQuery}
            onCreate={() => undefined}
            onEdit={() => undefined}
          />
          <output data-testid="page-num">{String(query.page)}</output>
        </AdminClientProvider>
      );
    }

    render(<Page3Harness />);
    expect(await screen.findByRole("button", { name: "Page Two Item" })).toBeInTheDocument();
    expect(screen.getByTestId("page-num")).toHaveTextContent("2");
    expect(requestedOffsets).toEqual([2, 1]);
  });

  test("CollectionList View options exposes Items per page control and resets to page 1", async () => {
    const requestedLimits: string[] = [];
    const client = makeClient((req) => {
      const params = new URLSearchParams(req.path.split("?")[1] ?? "");
      requestedLimits.push(params.get("limit") ?? "");
      return {
        status: 200,
        headers: {},
        body: { data: [{ id: 1, title: "Alpha", slug: "alpha", status: "published" }] },
      };
    });

    function PerPageHarness() {
      const [query, setQuery] = useState<CollectionListQuery>({ page: 2, perPage: 20 });
      return (
        <AdminClientProvider client={client}>
          <CollectionList
            collection={SAMPLE_COLLECTION}
            query={query}
            onQueryChange={setQuery}
            onCreate={() => undefined}
            onEdit={() => undefined}
          />
          <output data-testid="query-out">{JSON.stringify(query)}</output>
        </AdminClientProvider>
      );
    }

    const user = userEvent.setup();
    render(<PerPageHarness />);
    await screen.findByRole("button", { name: "Alpha" });

    await user.click(screen.getByRole("button", { name: "View options" }));
    const popover = screen.getByRole("dialog", { name: "View options" });
    const sizes = within(popover).getByRole("radiogroup", { name: "Items per page" });
    const twenty = within(sizes).getByRole("radio", { name: "20" });
    const fifty = within(sizes).getByRole("radio", { name: "50" });
    expect(twenty).toBeChecked();
    twenty.focus();
    await user.keyboard("{ArrowRight}");
    expect(fifty).toHaveFocus();
    expect(fifty).toBeChecked();
    expect(twenty).not.toBeChecked();

    expect(JSON.parse(screen.getByTestId("query-out").textContent ?? "")).toMatchObject({
      page: 1,
      perPage: 50,
    });
    await waitFor(() => expect(requestedLimits).toContain("51"));
    await user.click(twenty);
    expect(twenty).toBeChecked();
    expect(JSON.parse(screen.getByTestId("query-out").textContent ?? "")).toMatchObject({
      page: 1,
      perPage: 20,
    });
  });

  test("CollectionList restricts sorting to SQL-sortable columns, formats array values as item counts, and renders null booleans as em dash", async () => {
    const richCollection: Collection = {
      name: "guides",
      label: "Guides",
      primaryKey: "id",
      title: "title",
      ui: { defaultColumns: ["tags", "featured", "steps", "meta", "sections", "summary"] },
      access: { read: "anyone" },
      columns: columns({
        id: { type: "integer", autoIncrement: true },
        title: { type: "text" },
        tags: { type: "select", multiple: true, enum: ["news", "guide", "tutorial"] },
        featured: { type: "boolean" },
        steps: { type: "repeater", fields: { label: { type: "text" } } },
        meta: { type: "group", fields: { note: { type: "text" } } },
        sections: { type: "blocks", layouts: { text: { body: { type: "text" } } } },
        summary: { type: "text" },
      }),
    };

    const client = makeClient(() => ({
      status: 200,
      headers: {},
      body: {
        data: [
          {
            id: 1,
            title: "Guide A",
            tags: ["news", "guide"],
            featured: true,
            steps: [{ label: "Step 1" }],
            meta: { note: "hi" },
            sections: [],
            summary: "First",
          },
          {
            id: 2,
            title: "Guide B",
            tags: ["news"],
            featured: false,
            steps: [],
            meta: null,
            sections: [],
            summary: "Second",
          },
          {
            id: 3,
            title: "Guide C",
            tags: [],
            featured: null,
            steps: [],
            meta: null,
            sections: [],
            summary: "Third",
          },
          {
            id: 4,
            title: "Guide D",
            tags: ["news", "guide", "tutorial"],
            // featured omitted -> undefined
            steps: [],
            meta: null,
            sections: [],
            summary: "Fourth",
          },
        ],
      },
    }));

    const queryChanges: CollectionListQuery[] = [];
    const user = userEvent.setup();
    render(
      <AdminClientProvider client={client}>
        <CollectionList
          collection={richCollection}
          query={{ page: 1, perPage: 20 }}
          onQueryChange={(next) => queryChanges.push(next)}
          onCreate={() => undefined}
          onEdit={() => undefined}
        />
      </AdminClientProvider>,
    );

    const rowA = await screen.findByRole("row", { name: /Guide A/ });
    const rowB = screen.getByRole("row", { name: /Guide B/ });
    const rowC = screen.getByRole("row", { name: /Guide C/ });
    const rowD = screen.getByRole("row", { name: /Guide D/ });

    // Array values (e.g. select().many()) render as item counts / em dash when empty.
    expect(within(rowA).getByText("2 items")).toBeInTheDocument();
    expect(within(rowB).getByText("1 item")).toBeInTheDocument();
    expect(within(rowD).getByText("3 items")).toBeInTheDocument();

    // Booleans render Yes for true, No for false, and em dash for null / undefined.
    expect(within(rowA).getByText("Yes")).toBeInTheDocument();
    expect(within(rowB).getByText("No")).toBeInTheDocument();
    expect(within(rowC).queryByText("No")).not.toBeInTheDocument();
    expect(within(rowC).queryByText("Yes")).not.toBeInTheDocument();
    expect(within(rowD).queryByText("No")).not.toBeInTheDocument();
    expect(within(rowD).queryByText("Yes")).not.toBeInTheDocument();
    expect(within(rowC).getAllByText("—").length).toBeGreaterThanOrEqual(2);

    // Non-SQL-sortable columns (repeater, group, blocks, select/multiple) have plain text headers, not sort buttons.
    for (const label of ["Steps", "Meta", "Sections", "Tags"]) {
      const header = screen.getByRole("columnheader", { name: label });
      expect(within(header).queryByRole("button")).not.toBeInTheDocument();
      await user.click(header);
    }
    expect(queryChanges).toHaveLength(0);

    // Scalar columns (Summary, Featured, Title) remain sortable.
    const summaryHeader = screen.getByRole("columnheader", { name: "Summary" });
    await user.click(within(summaryHeader).getByRole("button", { name: "Summary" }));
    expect(queryChanges).toEqual([
      expect.objectContaining({ page: 1, orderBy: "summary", direction: "desc" }),
    ]);
  });

  test("CollectionList honors commerce sort allowlists (paidAt non-sortable, createdAt sortable on orders; authored meta sortable, url non-sortable on products)", async () => {
    const ordersCollection: Collection = {
      name: "orders",
      label: "Orders",
      primaryKey: "id",
      commerce: "order",
      ui: { defaultColumns: ["status", "createdAt", "paidAt", "paymentMethod", "total"] },
      access: { read: "admin" },
      columns: columns({
        id: { type: "integer", autoIncrement: true },
        status: { type: "text" },
        createdAt: { type: "timestamp" },
        paidAt: { type: "timestamp" },
        paymentMethod: { type: "text" },
        total: { type: "text" },
      }),
    };
    const productsCollection: Collection = {
      name: "products",
      label: "Products",
      primaryKey: "id",
      title: "name",
      commerce: "product",
      ui: { defaultColumns: ["price", "url", "brand"] },
      access: { read: "anyone" },
      columns: columns({
        id: { type: "integer", autoIncrement: true },
        name: { type: "text" },
        price: { type: "text" },
        url: { type: "url" },
        brand: { type: "text", commerceMeta: true },
      }),
    };

    const client = makeClient((req) => {
      if (req.path.startsWith("/spacepress/v1/orders?")) {
        return {
          status: 200,
          headers: {},
          body: {
            data: [
              {
                id: 10,
                status: "completed",
                createdAt: "2026-05-01T10:00:00Z",
                paidAt: "2026-05-01T10:05:00Z",
                paymentMethod: "stripe",
                total: "42.00",
              },
            ],
          },
        };
      }
      return {
        status: 200,
        headers: {},
        body: {
          data: [
            { id: 1, name: "Mug", price: "15.00", url: "https://example.test/mug", brand: "Acme" },
          ],
        },
      };
    });

    const queryChanges: CollectionListQuery[] = [];
    const user = userEvent.setup();
    const { unmount } = render(
      <AdminClientProvider client={client}>
        <CollectionList
          collection={ordersCollection}
          query={{ page: 1, perPage: 20 }}
          onQueryChange={(next) => queryChanges.push(next)}
          onCreate={() => undefined}
          onEdit={() => undefined}
        />
      </AdminClientProvider>,
    );

    await screen.findByRole("button", { name: "10" });

    // Non-allowed order columns render plain text headers without sort buttons.
    for (const label of ["Paid At", "Payment Method"]) {
      const header = screen.getByRole("columnheader", { name: label });
      expect(within(header).queryByRole("button")).not.toBeInTheDocument();
      await user.click(header);
    }
    expect(queryChanges).toHaveLength(0);

    // Allowed order column (Created At) remains sortable.
    const createdHeader = screen.getByRole("columnheader", { name: "Created At" });
    await user.click(within(createdHeader).getByRole("button", { name: "Created At" }));
    expect(queryChanges).toEqual([
      expect.objectContaining({ page: 1, orderBy: "createdAt", direction: "desc" }),
    ]);
    unmount();

    // Products: url is not sortable; price and commerceMeta brand are sortable.
    queryChanges.length = 0;
    render(
      <AdminClientProvider client={client}>
        <CollectionList
          collection={productsCollection}
          query={{ page: 1, perPage: 20 }}
          onQueryChange={(next) => queryChanges.push(next)}
          onCreate={() => undefined}
          onEdit={() => undefined}
        />
      </AdminClientProvider>,
    );

    await screen.findByRole("button", { name: "Mug" });
    const urlHeader = screen.getByRole("columnheader", { name: "Url" });
    expect(within(urlHeader).queryByRole("button")).not.toBeInTheDocument();

    const brandHeader = screen.getByRole("columnheader", { name: "Brand" });
    await user.click(within(brandHeader).getByRole("button", { name: "Brand" }));
    expect(queryChanges).toEqual([
      expect.objectContaining({ page: 1, orderBy: "brand", direction: "desc" }),
    ]);
  });
});
