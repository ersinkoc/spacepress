import { arrowLeft } from "@wordpress/icons";
import { Button, Icon, Link, ButtonLink, Notice, Text } from "@wordpress/ui";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { buttonProps } from "./buttonProps.js";
import { AdminApiError, type SpacepressAdminClient } from "../client.js";
import {
  allowed, authorDisplayName, defaults, hasPostAuthor, isAuthorId, isRow, singularLabel,
  type Collection, type Row,
} from "../model.js";
import { DocumentForm, DocumentHeader, type DocumentChangeHandle } from "./DocumentForm.js";
import { LoadingState, useAdminClient, useAsyncLoad, type LoadState } from "./context.js";

function documentHeader(
  c: Collection,
  editing: boolean,
  {
    onBack,
    backHref,
    headerActions,
  }: Pick<EditDocumentProps, "onBack" | "backHref" | "headerActions">,
) {
  const title = `${editing ? "Edit" : "New"} ${singularLabel(c)}`;
  const label = `Back to ${c.label}`;
  const icon = (
    <>
      <Icon icon={arrowLeft} size={20} aria-hidden />
      <span className="sp-ui-sr-only">{label}</span>
    </>
  );
  const props = {
    title: label,
    ...buttonProps("ghost", "compact", "sp-ui-document-back"),
  } as const;
  const back =
    onBack &&
    (backHref ? (
      <ButtonLink
        {...props}
        href={backHref}
        onClick={(event) => {
          if (
            !event.metaKey &&
            !event.ctrlKey &&
            !event.shiftKey &&
            !event.altKey &&
            event.button === 0
          ) {
            event.preventDefault();
            onBack();
          }
        }}
      >
        {icon}
      </ButtonLink>
    ) : (
      <Button {...props} type="button" onClick={onBack}>
        {icon}
      </Button>
    ));
  return { title, back, actions: headerActions };
}

function PostAuthor({ id }: { id: number }) {
  const client = useAdminClient();
  const author = useAsyncLoad(async (signal) => {
    const user = await client.requestJson({ path: `/wp/v2/users/${id}?context=view&_fields=id,name`, signal });
    return isRow(user) && user.id === id ? authorDisplayName(user.name) : undefined;
  }, [client, client.role, id]);
  if (author.kind !== "ready" || !author.value) return null;
  return (
    <div className="sp-ui-field">
      <Text className="sp-ui-label">Author</Text>
      <Text render={<bdi />} style={{ overflowWrap: "anywhere" }}>{author.value}</Text>
    </div>
  );
}

function formCollection(client: SpacepressAdminClient, c: Collection): Collection {
  if (client.contributorId(c) === undefined) return c;
  const columns = { ...c.columns };
  delete columns.publishedAt;
  if (c.slug) delete columns[c.slug];
  columns.status = { ...columns.status, options: client.statuses(c) };
  return { ...c, columns };
}

function publishingGroup(c: Collection, row?: Row) {
  const keys = ["status", "publishedAt"].filter((key) => c.columns[key]?.system);
  const id = row?.author;
  const footer = hasPostAuthor(c) && isAuthorId(id)
    ? <PostAuthor id={id} />
    : undefined;
  return keys.length || footer ? { legend: "Publishing", keys, footer } : undefined;
}

export function CollectionOverview({
  onSelectCollection,
  getCollectionHref,
  readable,
  refreshSchema = false,
}: {
  onSelectCollection: (collection: string) => void;
  getCollectionHref?: (collection: string) => string | undefined;
  readable?: string[];
  /** When true, bypasses the client's cached schema on mount so schema edits appear immediately. */
  refreshSchema?: boolean;
}) {
  const client = useAdminClient();
  const state = useAsyncLoad(
    () => client.schema({ force: refreshSchema }),
    [client, refreshSchema],
  );
  const allowedList = readable ?? client.readable;

  return (
    <div className="sp-ui-root sp-ui-page">
      <header className="sp-ui-header">
        <div className="sp-ui-header-text">
          <h1 className="sp-ui-title">Collections</h1>
          <p className="sp-ui-subtitle">Your app’s content and data.</p>
        </div>
      </header>
      <div className="sp-ui-body">
        {state.kind !== "ready" ? (
          <LoadingState state={state} />
        ) : (
          <div className="sp-ui-cards">
            {Object.values(state.value.collections)
              .filter((c) => !allowedList || allowedList.includes(c.name))
              .map((c) => {
                const href = getCollectionHref?.(c.name);
                const content = (
                  <>
                    <h2>{c.label}</h2>
                    {c.ui?.description ? <p>{c.ui.description}</p> : null}
                    <span className="sp-ui-card-meta">{Object.keys(c.columns).length} fields</span>
                  </>
                );
                return href ? (
                  <Link
                    variant="unstyled"
                    key={c.name}
                    href={href}
                    className="sp-ui-card"
                    onClick={(e) => {
                      if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && e.button === 0) {
                        e.preventDefault();
                        onSelectCollection(c.name);
                      }
                    }}
                  >
                    {content}
                  </Link>
                ) : (
                  <Button
                    variant="unstyled"
                    key={c.name}
                    type="button"
                    className="sp-ui-card"
                    onClick={() => onSelectCollection(c.name)}
                  >
                    {content}
                  </Button>
                );
              })}
          </div>
        )}
      </div>
    </div>
  );
}

export function NewDocumentView({
  collection,
  onBack,
  backHref,
  onCreated,
  onChangeState,
  headerActions,
}: {
  collection: Collection;
  /** Omit when the host already supplies a link back to the collection. */
  onBack?: () => void;
  backHref?: string;
  onCreated: (row: Row) => Promise<void> | void;
  onChangeState?: (state: DocumentChangeHandle) => void;
  headerActions?: ReactNode;
}) {
  const client = useAdminClient();
  const c = formCollection(client, collection);
  const singular = singularLabel(c);
  const canCreate = client.canCreate(c);
  const [createdRow, setCreatedRow] = useState<Row | null>(null);
  const createdRowRef = useRef<Row | null>(null);
  useEffect(() => {
    createdRowRef.current = null;
    setCreatedRow(null);
  }, [c.name]);
  const submit = useCallback(
    async (values: Row) => {
      if (createdRowRef.current) {
        return createdRowRef.current;
      }
      const result = await client.save(c, values);
      createdRowRef.current = result;
      setCreatedRow(result);
      return result;
    },
    [client, c],
  );
  const initial = defaults(c.columns, (column) => allowed(column.create, client.role));
  if (
    c.columns.status?.system &&
    !c.columns.status.generated &&
    c.columns.status.options.includes("draft") &&
    allowed(c.columns.status.create, client.role)
  ) {
    initial.status = "draft";
  }

  return (
    <div className="sp-ui-root sp-ui-page">
      <DocumentForm
        key={c.name}
        header={documentHeader(c, false, { onBack, backHref, headerActions })}
        group={publishingGroup(c)}
        collection={c}
        kindType={c.kindType}
        notice={
          !canCreate ? (
            <Notice.Root
              intent="warning"
              icon={null}
              role="alert"
              className="sp-ui-notice sp-ui-notice-warning"
            >
              <span>You cannot create records in this collection.</span>
            </Notice.Root>
          ) : null
        }
        fields={c.columns}
        initial={initial}
        editing={false}
        omit={[c.primaryKey]}
        disabled={!canCreate || createdRow !== null}
        label={`Create ${singular}`}
        submit={submit}
        onSaved={onCreated}
        onChangeState={onChangeState}
      />
    </div>
  );
}

export type EditDocumentProps = {
  collection: Collection;
  id: string;
  /** Omit when the host already supplies a link back to the collection. */
  onBack?: () => void;
  backHref?: string;
  /** Called when the record requires Gutenberg instead of the schema form. */
  onNativeEditorRequired?: (row: Row) => ReactNode;
  /** Hosts may open the saved destination with their own account handoff. */
  renderViewLink?: (url: string) => ReactNode;
  onRecordSaved?: (row: Row) => void;
  onChangeState?: (state: DocumentChangeHandle) => void;
  headerActions?: ReactNode;
};

export function EditDocumentView(props: EditDocumentProps) {
  const client = useAdminClient();
  const { collection, id } = props;
  const state = useAsyncLoad(
    (signal) => client.read(collection, id, signal),
    [client, collection, id],
  );
  return <EditDocumentContent {...props} state={state} />;
}

type EditDocumentContentProps = EditDocumentProps & {
  state: LoadState<{ row: Row; editable: boolean }>;
};

/** Hosts with a query cache can supply the record used to choose the editor. */
export function EditDocumentContent(props: EditDocumentContentProps) {
  // Keep the form and its saved View link together when a host switches records mid-save.
  return <RecordEditor key={JSON.stringify([props.collection.name, props.id])} {...props} />;
}

function RecordEditor({
  collection: c,
  id,
  onBack,
  backHref,
  onNativeEditorRequired,
  renderViewLink,
  onRecordSaved,
  onChangeState,
  headerActions,
  state,
}: EditDocumentContentProps) {
  const client = useAdminClient();
  const [saved, setSaved] = useState<{ initial: Row; row: Row }>();
  const initial = state.kind === "ready" ? state.value.row : undefined;
  const submit = useCallback(
    async (changes: Row) => {
      const row = await client.save(c, changes, id);
      if (initial) setSaved({ initial, row });
      onRecordSaved?.(row);
      return row;
    },
    [client, c, id, initial, onRecordSaved],
  );

  const header = documentHeader(c, true, { onBack, backHref, headerActions });
  if (state.kind !== "ready") {
    return (
      <div className="sp-ui-root sp-ui-page">
        <DocumentHeader
          {...header}
          actions={
            state.kind === "loading" && (
              <span className="sp-ui-placeholder sp-ui-placeholder-action" />
            )
          }
        />
        <LoadingState state={state} />
      </div>
    );
  }

  const { row, editable } = state.value;
  if (onNativeEditorRequired && client.usesNativeEditor(c, row, editable)) {
    return <>{onNativeEditorRequired(row)}</>;
  }

  const form = editable ? formCollection(client, c) : c;
  const current = saved?.initial === row ? saved.row : row;
  const url = client.viewLink(c, current);
  const view = url && (renderViewLink ? renderViewLink(url) : (
    <ButtonLink {...buttonProps("secondary", "compact")} href={url} openInNewTab rel="noopener noreferrer">
      View
    </ButtonLink>
  ));
  if (client.contributorId(c) !== undefined && row.status === "published" && typeof row._rev === "string") {
    return (
      <ProposalForm
        collection={c}
        id={id}
        row={row}
        header={{ ...header, title: "Suggest changes", actions: <>{headerActions}{view}</> }}
        onChangeState={onChangeState}
      />
    );
  }
  return (
    <div className="sp-ui-root sp-ui-page">
      <DocumentForm
        header={{ ...header, actions: <>{headerActions}{view}</> }}
        group={publishingGroup(form, current)}
        collection={form}
        kindType={form.kindType}
        fields={form.columns}
        initial={row}
        editing
        omit={[c.primaryKey]}
        disabled={!editable}
        submit={submit}
        onChangeState={onChangeState}
      />
    </div>
  );
}

function ProposalForm({
  collection: c, id, row, header, onChangeState,
}: Pick<EditDocumentProps, "collection" | "id" | "onChangeState"> & {
  row: Row;
  header: ReturnType<typeof documentHeader>;
}) {
  const client = useAdminClient();
  const proposal = useAsyncLoad((signal) => client.proposal(c, id, signal), [client, c.name, id]);
  const [submitted, setSubmitted] = useState(false);
  if (proposal.kind !== "ready") {
    return <div className="sp-ui-root sp-ui-page"><DocumentHeader {...header} /><LoadingState state={proposal} /></div>;
  }
  const initial = proposal.value ?? row;
  const fields = Object.fromEntries(Object.entries(c.columns).filter(([key, column]) =>
    [c.title, c.content].includes(key) && key in initial && allowed(column.write, client.role)
  ));
  const pending = submitted || proposal.value !== null;
  return (
    <div className="sp-ui-root sp-ui-page">
      <DocumentForm
        header={header}
        notice={<p className="sp-ui-subtitle">{pending
          ? "Your changes are waiting for review. The published version is unchanged."
          : "An editor will review your changes before they go live."}</p>}
        collection={c}
        kindType={c.kindType}
        fields={fields}
        initial={initial}
        editing
        disabled={false}
        label={pending ? "Update suggestion" : "Submit for review"}
        submit={async (changes) => {
          const saved = await client.propose(c, id, changes);
          setSubmitted(true);
          return saved;
        }}
        onChangeState={onChangeState}
      />
    </div>
  );
}

type ProposalReviewProps = Pick<EditDocumentProps, "collection" | "id" | "onBack" | "backHref"> & {
  onReviewed?: () => void;
};

export function ProposalReview(props: ProposalReviewProps) {
  return <ReviewContent key={JSON.stringify([props.collection.name, props.id])} {...props} />;
}

function ReviewContent({ collection: c, id, onBack, backHref, onReviewed }: ProposalReviewProps) {
  const client = useAdminClient();
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState("");
  const [declining, setDeclining] = useState(false);
  const review = useAsyncLoad((signal) => client.compareProposal(c, id, signal), [client, c.name, id, attempt]);
  const header = documentHeader(c, true, { onBack, backHref });
  const reload = () => {
    setError("");
    setDeclining(false);
    setAttempt((n) => n + 1);
  };
  const decide = async (accept: boolean) => {
    if (busy || result || review.kind !== "ready") return;
    setBusy(true);
    try {
      await client.decideProposal(c, id, review.value.revision, accept);
      setResult(accept ? "Changes accepted." : "Suggestion declined.");
      onReviewed?.();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save your decision.");
    } finally {
      setBusy(false);
    }
  };
  const display = (value: unknown) => typeof value === "string" ? value : JSON.stringify(value, null, 2);
  return (
    <div className="sp-ui-root sp-ui-page">
      <DocumentHeader {...header} title="Review changes" />
      <div className="sp-ui-document-content">
        {result ? <p role="status">{result}</p> : review.kind !== "ready" ? (
          <>
            <LoadingState state={review} />
            {review.kind === "error" && <div><Button {...buttonProps("secondary")} onClick={reload}>Try again</Button></div>}
          </>
        ) : (
          <>
            {review.value.author && <p className="sp-ui-subtitle">Last edited by <bdi>{review.value.author}</bdi></p>}
            <p>{review.value.changes.length
              ? "If the post is published, accepted changes go live immediately."
              : "No changes from the current version."}</p>
            {review.value.changes.map(({ label, live, staged }, index) => (
              <section key={index}>
                <h2>{label}</h2>
                <div className="sp-ui-review-columns">
                  <div><strong>Current</strong><pre>{display(live)}</pre></div>
                  <div><strong>Suggested</strong><pre>{display(staged)}</pre></div>
                </div>
              </section>
            ))}
            {error ? (
              <div><p role="alert">{error}</p><Button {...buttonProps("secondary")} onClick={reload}>Reload changes</Button></div>
            ) : declining ? (
              <div className="sp-ui-header-actions">
                <span>Decline this suggestion? The post will stay as it is.</span>
                <Button {...buttonProps("secondary")} disabled={busy} onClick={() => setDeclining(false)}>Cancel</Button>
                <Button {...buttonProps("danger")} disabled={busy} onClick={() => void decide(false)}>Confirm decline</Button>
              </div>
            ) : (
              <div className="sp-ui-header-actions">
                <Button {...buttonProps("primary")} disabled={busy || !review.value.changes.length}
                  onClick={() => void decide(true)}>Accept changes</Button>
                <Button {...buttonProps("secondary")} disabled={busy} onClick={() => setDeclining(true)}>Decline</Button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export function GlobalsOverview({
  onSelectGlobal,
  getGlobalHref,
  refreshSchema = false,
}: {
  onSelectGlobal: (name: string) => void;
  getGlobalHref?: (name: string) => string | undefined;
  /** When true, bypasses the client's cached schema on mount so schema edits appear immediately. */
  refreshSchema?: boolean;
}) {
  const client = useAdminClient();
  const state = useAsyncLoad(async () => {
    const s = await client.schema({ force: refreshSchema });
    return (
      await Promise.all(
        Object.entries(s.globals).map(async ([name, g]) => {
          try {
            await client.readGlobal(name);
            return { name, label: g.label, description: g.ui?.description };
          } catch (error: unknown) {
            if (error instanceof AdminApiError && (error.status === 401 || error.status === 403)) {
              return null;
            }
            throw error;
          }
        }),
      )
    ).filter((entry): entry is NonNullable<typeof entry> => entry !== null);
  }, [client, refreshSchema]);

  return (
    <div className="sp-ui-root sp-ui-page">
      <header className="sp-ui-header">
        <div className="sp-ui-header-text">
          <h1 className="sp-ui-title">Globals</h1>
          <p className="sp-ui-subtitle">Shared settings and content.</p>
        </div>
      </header>
      <div className="sp-ui-body">
        {state.kind !== "ready" ? (
          <LoadingState state={state} />
        ) : (
          <div className="sp-ui-cards">
            {state.value.map((g) => {
              const href = getGlobalHref?.(g.name);
              const content = (
                <>
                  <h2>{g.label}</h2>
                  {g.description ? <p>{g.description}</p> : null}
                </>
              );
              return href ? (
                <Link
                  variant="unstyled"
                  key={g.name}
                  href={href}
                  className="sp-ui-card"
                  onClick={(e) => {
                    if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && e.button === 0) {
                      e.preventDefault();
                      onSelectGlobal(g.name);
                    }
                  }}
                >
                  {content}
                </Link>
              ) : (
                <Button
                  variant="unstyled"
                  key={g.name}
                  type="button"
                  className="sp-ui-card"
                  onClick={() => onSelectGlobal(g.name)}
                >
                  {content}
                </Button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

export function GlobalDocumentView({
  name,
  onChangeState,
  refreshSchema = false,
}: {
  name: string;
  onChangeState?: (state: DocumentChangeHandle) => void;
  /** When true, bypasses the client's cached schema on mount so schema edits appear immediately. */
  refreshSchema?: boolean;
}) {
  const client = useAdminClient();
  const state = useAsyncLoad(async () => {
    const g = (await client.schema({ force: refreshSchema })).globals[name];
    if (!g) throw new Error("Global not found.");
    return { g, row: await client.readGlobal(name) };
  }, [client, name, refreshSchema]);
  const submit = useCallback((changes: Row) => client.saveGlobal(name, changes), [client, name]);

  if (state.kind !== "ready") {
    return (
      <div className="sp-ui-root sp-ui-page">
        <header className="sp-ui-header">
          <div className="sp-ui-header-text">
            <h1 className="sp-ui-title">Global</h1>
          </div>
        </header>
        <LoadingState state={state} />
      </div>
    );
  }

  const { g, row } = state.value;
  return (
    <div className="sp-ui-root sp-ui-page">
      <header className="sp-ui-header">
        <div className="sp-ui-header-text">
          <h1 className="sp-ui-title">{g.label}</h1>
          {g.ui?.description ? <p className="sp-ui-subtitle">{g.ui.description}</p> : null}
        </div>
      </header>
      <div className="sp-ui-body is-constrained">
        <DocumentForm
          key={name}
          fields={g.fields}
          initial={row}
          editing
          disabled={!allowed(g.access.update, client.role)}
          submit={submit}
          onChangeState={onChangeState}
        />
      </div>
    </div>
  );
}
