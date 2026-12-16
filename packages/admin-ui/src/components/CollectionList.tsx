import { moreHorizontal } from "@wordpress/icons";
import {
  AlertDialog,
  Badge,
  Button,
  Checkbox,
  EmptyState,
  Icon,
  Link,
  Menu,
  Notice,
  Popover,
  SearchInput,
  Tabs,
} from "@wordpress/ui";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type AnchorHTMLAttributes,
  type ReactNode,
} from "react";

import { buttonProps } from "./buttonProps.js";
import { formatErrorMessage, type ListResult, type SpacepressAdminClient } from "../client.js";
import {
  allowed,
  authorDisplayName,
  canQueryColumn,
  collectionListColumns,
  hasPostAuthor,
  isAuthorId,
  isRow,
  label as humanLabel,
  postStatusLabel,
  safeHref,
  singularLabel,
  stripHtml,
  type Collection,
  type Column,
  type Row,
} from "../model.js";
import { LoadingState, useAdminClient, useAsyncLoad, type LoadState } from "./context.js";

export type CollectionListQuery = {
  page?: number;
  perPage?: number;
  search?: string;
  status?: string;
  orderBy?: string;
  direction?: "asc" | "desc";
};

export type CollectionListProps = {
  collection: Collection;
  query: CollectionListQuery;
  onQueryChange: (next: CollectionListQuery) => void;
  onCreate: () => void;
  onEdit: (row: Row) => void;
  /** Optional href builder for row title links (enables native link navigation & open-in-new-tab). */
  getRowHref?: (row: Row) => string | undefined;
  getReviewHref?: (row: Row) => string | undefined;
  onReview?: (row: Row) => void;
  /** Mounted in the open menu when the list response has no public link. */
  renderRowView?: (row: Row) => ReactNode;
  /** Optional controlled visible secondary columns (for persisted table view preferences). */
  visibleColumns?: string[];
  onVisibleColumnsChange?: (columns: string[]) => void;
  onResetView?: () => void;
  isViewModified?: boolean;
  /** Optional extra header actions (e.g. "Open full admin"). */
  headerActions?: ReactNode;
};

const dateFormatter = new Intl.DateTimeFormat(undefined, {
  year: "numeric",
  month: "short",
  day: "numeric",
});

function formatDate(value: unknown): string {
  if (typeof value !== "string" || !value) return "—";
  const normalized =
    value.includes("T") && !/[zZ]|[+-]\d{2}:?\d{2}$/.test(value) ? `${value}Z` : value;
  const parsed = new Date(normalized);
  if (Number.isNaN(parsed.getTime())) return value;
  return dateFormatter.format(parsed);
}

function statusIntent(status: string) {
  switch (status.toLowerCase()) {
    case "published":
    case "publish":
    case "active":
    case "completed":
    case "paid":
      return "stable";
    case "scheduled":
    case "future":
    case "processing":
      return "informational";
    case "pending":
    case "review":
    case "private":
      return "medium";
    case "failed":
    case "cancelled":
    case "canceled":
    case "trash":
    case "archived":
      return "high";
    default:
      return "draft";
  }
}

const NON_SORTABLE_COLUMN_TYPES = new Set([
  "json",
  "group",
  "repeater",
  "blocks",
  "mediaList",
  "select",
  "refList",
]);

const COMMERCE_PRODUCT_SORTABLE = new Set([
  "id",
  "uid",
  "name",
  "slug",
  "description",
  "shortDescription",
  "status",
  "sku",
  "price",
  "availability",
  "virtual",
  "downloadable",
  "stockQuantity",
]);

const COMMERCE_ORDER_SORTABLE = new Set([
  "id",
  "status",
  "createdAt",
  "updatedAt",
  "customer",
  "total",
  "currency",
]);

function isSortableColumn(c: Collection, colId: string, isNative: boolean, role: string): boolean {
  if ((isNative && colId === "_modified") || colId === c.primaryKey) return true;
  if (!Object.hasOwn(c.columns, colId)) return false;
  const col = c.columns[colId];
  if (!canQueryColumn(col, role)) return false;
  // The backend can only order authors by their numeric IDs.
  if (colId === "author" && hasPostAuthor(c)) return false;
  if (isNative) return colId === c.title;
  if (col.multiple || NON_SORTABLE_COLUMN_TYPES.has(col.type)) return false;
  if (c.kindType === "post" && c.content === colId) return false;
  if (c.commerce === "order") {
    return COMMERCE_ORDER_SORTABLE.has(colId);
  }
  if (c.commerce === "product") {
    return COMMERCE_PRODUCT_SORTABLE.has(colId) || col.commerceMeta === true;
  }
  return true;
}

function formatCellText(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") return String(value);
  if (typeof value === "string") {
    const cleaned = value.includes("<") ? stripHtml(value) : value;
    return cleaned || "—";
  }
  if (Array.isArray(value)) {
    return value.length === 0 ? "—" : value.length === 1 ? "1 item" : `${value.length} items`;
  }
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function renderCellValue(id: string, col: Column | undefined, value: unknown): ReactNode {
  if (id === "_modified") {
    return <span className="sp-ui-cell-muted">{formatDate(value)}</span>;
  }
  if (value === null || value === undefined || value === "") {
    return <span className="sp-ui-cell-muted">—</span>;
  }
  if (!col) return <span className="sp-ui-cell-truncate">{formatCellText(value)}</span>;
  if (
    id === "status" ||
    ((col.type === "enum" || col.options.length > 0) && typeof value === "string")
  ) {
    if (typeof value !== "string" || !value) return <span className="sp-ui-cell-muted">—</span>;
    return (
      <Badge className="sp-ui-badge" intent={statusIntent(value)}>
        {id === "status" && col.system ? postStatusLabel(value) : humanLabel(value)}
      </Badge>
    );
  }
  if (col.type === "boolean") {
    const truthy = value === true || value === 1;
    return (
      <Badge className="sp-ui-badge" intent={truthy ? "stable" : "draft"}>
        {truthy ? "Yes" : "No"}
      </Badge>
    );
  }
  if (col.type === "date" || col.type === "timestamp" || col.type === "datetime") {
    return <span className="sp-ui-cell-muted">{formatDate(value)}</span>;
  }
  if (col.type === "slug" || col.type === "url" || col.type === "email") {
    const textVal = formatCellText(value);
    return textVal === "—" ? (
      <span className="sp-ui-cell-muted">—</span>
    ) : (
      <code className="sp-ui-cell-code">{textVal}</code>
    );
  }
  const formatted = formatCellText(value);
  return formatted === "—" ? (
    <span className="sp-ui-cell-muted">—</span>
  ) : (
    <span className="sp-ui-cell-truncate">{formatted}</span>
  );
}

const MAX_PAGE_SIZE = 100;

function usePostAuthorName(client: SpacepressAdminClient, rows: Row[] | undefined) {
  // WordPress treats an empty include as a request for all users.
  const ids = useMemo(
    () => new Set(rows?.slice(0, MAX_PAGE_SIZE).map((row) => row.author).filter(isAuthorId)),
    [rows],
  );
  const names = useAsyncLoad(async (signal) => {
    const query = new URLSearchParams({
      context: "view",
      _fields: "id,name",
      include: [...ids].join(","),
      per_page: String(ids.size),
    });
    const users = await client.requestJson({ path: `/wp/v2/users?${query}`, signal });
    if (!Array.isArray(users)) return;
    const byId = new Map<number, string>();
    for (const user of users) {
      if (!isRow(user) || !isAuthorId(user.id) || !ids.has(user.id)) continue;
      const name = authorDisplayName(user.name);
      if (name) byId.set(user.id, name);
    }
    return byId;
  }, [client, client.role, ids], ids.size > 0);

  return (id: unknown) =>
    names.kind === "ready" && isAuthorId(id) ? names.value?.get(id) : undefined;
}

/** Normalize the URL once for both the REST request and the host's query key. */
export function collectionListOptions(
  client: SpacepressAdminClient,
  c: Collection,
  query: CollectionListQuery,
) {
  const page = Math.max(1, query.page ?? 1);
  const perPage = Math.min(MAX_PAGE_SIZE, Math.max(1, query.perPage ?? 20));
  const canSearch = Boolean(c.title && canQueryColumn(c.columns[c.title], client.role));
  const search = canSearch ? query.search ?? "" : "";
  const statuses = ["all", ...client.listStatuses(c)];
  const statusFilter = query.status && statuses.includes(query.status) ? query.status : "all";
  const isNative = Boolean(client.nativeConfig(c.name));
  const orderBy = query.orderBy && isSortableColumn(c, query.orderBy, isNative, client.role)
    ? query.orderBy
    : c.primaryKey;
  const direction = query.direction ?? "desc";
  const canFilterStatus = Boolean(
    c.columns.status?.options?.length &&
    canQueryColumn(c.columns.status, client.role) &&
    statuses.length > 2 &&
    (!isNative || client.contributorId(c) !== undefined ||
      (allowed(c.access.update, client.role) &&
        ["author", "editor", "admin"].includes(client.role))),
  );

  return {
    page,
    perPage,
    search,
    status: canFilterStatus ? statusFilter : undefined,
    orderBy,
    direction,
  };
}

export function CollectionList(props: CollectionListProps) {
  const client = useAdminClient();
  const [revision, setRevision] = useState(0);
  const c = props.collection;
  const options = collectionListOptions(client, c, props.query);
  const { page, perPage, search, status, orderBy, direction } = options;
  const state = useAsyncLoad(
    (signal) => client.list(c, options, signal),
    [client, c, page, perPage, search, status, orderBy, direction, revision],
  );
  return (
    <CollectionListView {...props} state={state} onRefresh={() => setRevision((n) => n + 1)} />
  );
}

function useListFilters(
  collection: string,
  query: CollectionListQuery,
  onQueryChange: CollectionListProps["onQueryChange"],
) {
  const search = query.search ?? "";
  const statusFilter = query.status ?? "all";
  // A tab click and a debounced search may both run before the router responds.
  // Retire only the changes covered by the incoming URL.
  type Filters = Pick<CollectionListQuery, "search" | "status">;
  const pendingFilters = useRef<Filters[]>([]);
  const [historyRevision, setHistoryRevision] = useState(0);
  useEffect(() => {
    pendingFilters.current = [];
    // Back and Forward can revisit a value the router previously coalesced.
    // Cancel pending input even when the restored URL matches that value.
    const restore = () => {
      pendingFilters.current = [];
      setHistoryRevision((revision) => revision + 1);
    };
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, [collection]);
  useEffect(() => {
    const pending = pendingFilters.current;
    const applied = pending.findIndex(
      (item) => (item.search ?? "") === search && (item.status ?? "all") === statusFilter,
    );
    pending.splice(0, applied < 0 ? pending.length : applied + 1);
  }, [search, statusFilter]);
  const changeQuery = (patch: CollectionListQuery) => {
    const next = { ...query, ...pendingFilters.current.at(-1), ...patch };
    if ("search" in patch || "status" in patch) {
      pendingFilters.current.push({ search: next.search, status: next.status });
    }
    onQueryChange(next);
  };

  return { changeQuery, searchKey: `${collection}:${historyRevision}` };
}

// Keep typing local so each keystroke doesn't render all rows or start a navigation.
function ListSearch({
  label,
  search,
  onSearch,
}: {
  label: string;
  search: string;
  onSearch: (search: string) => void;
}) {
  const [draft, setDraft] = useState(search);
  const pending = useRef<string[]>([]);
  const commit = useRef(onSearch);
  commit.current = onSearch;
  useEffect(() => {
    // The same search can be pending twice. Acknowledge through the first match
    // so only an external navigation replaces the user's latest draft.
    const applied = pending.current.indexOf(search);
    if (applied !== -1) {
      pending.current.splice(0, applied + 1);
    } else {
      pending.current = [];
      setDraft(search);
    }
  }, [search]);
  useEffect(() => {
    if (draft === search || draft === pending.current.at(-1)) return;
    const timer = setTimeout(() => {
      pending.current.push(draft);
      commit.current(draft);
    }, 250);
    return () => clearTimeout(timer);
  }, [draft, search]);
  return (
    <SearchInput
      className="sp-ui-search"
      placeholder={`Search ${label.toLowerCase()}…`}
      aria-label={`Search ${label}`}
      value={draft}
      onValueChange={setDraft}
    />
  );
}

/** Keep focus and the position of Delete stable while the host resolves the address. */
export function CollectionViewMenuItem(
  { loading, ...props }: Pick<AnchorHTMLAttributes<HTMLAnchorElement>, "href" | "onClick" | "rel"> & {
    loading?: boolean;
  },
) {
  return (
    <Menu.LinkItem
      rel="noopener noreferrer"
      {...props}
      openInNewTab={Boolean(props.href)}
      aria-disabled={!props.href || undefined}
      aria-busy={loading}
      title={!props.href && !loading ? "Page unavailable" : undefined}
    >
      <Menu.ItemLabel>View</Menu.ItemLabel>
    </Menu.LinkItem>
  );
}

function RowActions({
  title,
  view,
  onEdit,
  onDelete,
}: {
  title: string;
  view: ReactNode;
  onEdit: () => void;
  onDelete?: (trigger: HTMLButtonElement | null) => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <Menu.Root>
      <Menu.Trigger
        ref={trigger}
        aria-label={`Actions for ${title}`}
        render={<Button type="button" {...buttonProps("ghost", "compact", "sp-ui-row-actions")} />}
      >
        <Icon icon={moreHorizontal} size={20} aria-hidden />
      </Menu.Trigger>
      <Menu.Popup
        className="sp-ui-root sp-ui-menu"
        positioner={<Menu.Positioner align="end" />}
      >
        <Menu.Item onClick={onEdit}>
          <Menu.ItemLabel>Edit</Menu.ItemLabel>
        </Menu.Item>
        {view}
        {onDelete && (
          <>
            <Menu.Separator />
            <Menu.Item className="sp-ui-delete" onClick={() => onDelete(trigger.current)}>
              <Menu.ItemLabel>Delete</Menu.ItemLabel>
            </Menu.Item>
          </>
        )}
      </Menu.Popup>
    </Menu.Root>
  );
}

export function CollectionListLoading({ title }: { title: string }) {
  return (
    <div className="sp-ui-root sp-ui-page" aria-busy="true">
      <header className="sp-ui-header">
        <h1 className="sp-ui-title">{title}</h1>
        <span className="sp-ui-placeholder sp-ui-placeholder-action" />
      </header>
      <div className="sp-ui-toolbar">
        <span className="sp-ui-placeholder sp-ui-search" />
        <span className="sp-ui-placeholder sp-ui-placeholder-action" />
      </div>
      <div role="status" className="sp-ui-sr-only">
        Loading…
      </div>
    </div>
  );
}

export function CollectionListView({
  collection: c,
  query,
  onQueryChange,
  onCreate,
  onEdit,
  getRowHref,
  getReviewHref,
  onReview,
  renderRowView,
  visibleColumns,
  onVisibleColumnsChange,
  onResetView,
  isViewModified,
  headerActions,
  state,
  onRefresh,
}: CollectionListProps & {
  state: LoadState<ListResult>;
  onRefresh: () => void;
}) {
  const client = useAdminClient();
  const [actionError, setActionError] = useState("");
  const [loaded, setLoaded] = useState<Collection>();
  useEffect(() => {
    if (state.kind === "ready") setLoaded(c);
    if (state.kind === "error") setLoaded(undefined);
  }, [state.kind, c]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [deleteDialog, setDeleteDialog] = useState<{ open: boolean; items: Row[] }>({
    open: false,
    items: [],
  });
  const deleteItems = deleteDialog.items;
  const deleteTriggerRef = useRef<HTMLElement | null>(null);

  const { page, perPage, search, status, orderBy, direction } = collectionListOptions(
    client,
    c,
    query,
  );
  const { changeQuery, searchKey } = useListFilters(c.name, query, onQueryChange);
  const canFilterStatus = status !== undefined;
  const statusFilter = status ?? "all";
  const statuses = ["all", ...client.listStatuses(c)];
  const singular = singularLabel(c);
  const isNative = Boolean(client.nativeConfig(c.name));
  const canCreate = client.canCreate(c);
  const canDelete = client.contributorId(c) === undefined && allowed(c.access.delete, client.role);

  const { titleField, available: availableSecondaryColumns, defaults: defaultSecondaryColumns } =
    useMemo(() => collectionListColumns(c, client.role, isNative), [c, client.role, isNative]);

  const secondaryColumns = useMemo(() => {
    if (visibleColumns) {
      return visibleColumns.filter(
        (id) => id !== titleField && availableSecondaryColumns.includes(id),
      );
    }
    return defaultSecondaryColumns;
  }, [visibleColumns, titleField, availableSecondaryColumns, defaultSecondaryColumns]);

  const implicitDate = !c.ui?.defaultColumns && !isViewModified &&
    secondaryColumns.length === 2 && secondaryColumns[0] === "status" &&
    secondaryColumns[1] === defaultSecondaryColumns[1] &&
    (isNative || c.columns.status?.system || c.columns.publishedAt?.system);

  const toggleColumn = (colId: string) => {
    if (!onVisibleColumnsChange) return;
    const next = secondaryColumns.includes(colId)
      ? secondaryColumns.filter((id) => id !== colId)
      : [...secondaryColumns, colId];
    onVisibleColumnsChange(next);
  };

  const changeQueryRef = useRef(changeQuery);
  changeQueryRef.current = changeQuery;
  const steppedBackValueRef = useRef<object | null>(null);

  useEffect(() => {
    if (state.kind !== "ready") return;
    if (state.value.rows.length > 0 || page <= 1) {
      steppedBackValueRef.current = null;
      return;
    }
    if (steppedBackValueRef.current === state.value) return;
    steppedBackValueRef.current = state.value;
    changeQueryRef.current({ page: page - 1 });
  }, [state, page]);

  const isCurrentReady = state.kind === "ready";
  const rows = isCurrentReady ? state.value.rows : [];
  const showPostAuthor = hasPostAuthor(c) && secondaryColumns.includes("author");
  const authorName = usePostAuthorName(client, showPostAuthor && isCurrentReady ? rows : undefined);
  const rowId = (row: Row) => String(row[c.primaryKey]);
  const selected = new Set(selectedIds);
  const visibleSelected = rows.map(rowId).filter((id) => selected.has(id));
  const allSelected = rows.length > 0 && visibleSelected.length === rows.length;

  const toggleSort = (field: string) => {
    const nextDir: "asc" | "desc" = orderBy === field && direction === "desc" ? "asc" : "desc";
    changeQuery({ page: 1, orderBy: field, direction: nextDir });
  };

  const openConfirmDelete = (items: Row[], trigger: HTMLElement | null) => {
    deleteTriggerRef.current = trigger;
    setDeleteDialog({ open: true, items });
  };

  const runDelete = async (items: Row[]) => {
    setActionError("");
    const results = await Promise.allSettled(
      items.map(async (item) => {
        const id = rowId(item);
        await client.remove(c, id);
        return id;
      }),
    );
    const succeededIds = new Set<string>();
    let firstError: unknown = null;
    for (const result of results) {
      if (result.status === "fulfilled") {
        succeededIds.add(result.value);
      } else if (firstError === null) {
        firstError = result.reason;
      }
    }
    if (succeededIds.size > 0) {
      setSelectedIds((prev) => prev.filter((id) => !succeededIds.has(id)));
      // Rows from later pages may move up. Only the refreshed list can tell us to step back.
      onRefresh();
    }
    if (firstError !== null) {
      setActionError(formatErrorMessage(firstError));
    }
  };

  const perPageName = useId();
  const perPageOptions = useMemo(() => {
    const base = [10, 20, 50, MAX_PAGE_SIZE];
    return base.includes(perPage) ? base : [...base, perPage].sort((a, b) => a - b);
  }, [perPage]);

  const totalItems = isCurrentReady
    ? (state.value.total ?? (page - 1) * perPage + rows.length + (state.value.hasMore ? 1 : 0))
    : 0;
  const totalPages = Math.max(1, Math.ceil(totalItems / perPage));
  const hasNext = isCurrentReady && (state.value.hasMore || page < totalPages);

  const toolbar = (
    <>
      <div className="sp-ui-toolbar">
        {c.title && canQueryColumn(c.columns[c.title], client.role) ? (
          <ListSearch
            key={searchKey}
            label={c.label}
            search={search}
            onSearch={(value) => changeQuery({ page: 1, search: value || undefined })}
          />
        ) : (
          <div />
        )}
        <div className="sp-ui-toolbar-right">
          {canDelete && visibleSelected.length > 0 ? (
            <Button
              type="button"
              {...buttonProps("danger", "compact")}
              onClick={(e) =>
                openConfirmDelete(
                  rows.filter((r) => selected.has(rowId(r))),
                  e.currentTarget,
                )
              }
            >
              Delete {visibleSelected.length} selected
            </Button>
          ) : null}
          <Popover.Root>
            <Popover.Trigger
              render={
                <Button
                  {...buttonProps("secondary", "compact")}
                />
              }
            >
              View options
            </Popover.Trigger>
            <Popover.Popup
              className="sp-ui-root sp-ui-view-config"
              positioner={<Popover.Positioner align="end" />}
            >
              <Popover.Title className="sp-ui-sr-only">View options</Popover.Title>
              <div className="sp-ui-view-config-title">Items per page</div>
              <div
                className="sp-ui-view-config-perpage"
                role="radiogroup"
                aria-label="Items per page"
              >
                {perPageOptions.map((size) => (
                  <label key={size} className="sp-ui-view-config-pill">
                    <input
                      type="radio"
                      className="sp-ui-sr-only"
                      name={perPageName}
                      value={size}
                      checked={perPage === size}
                      onChange={() => changeQuery({ page: 1, perPage: size })}
                    />
                    {size}
                  </label>
                ))}
              </div>
              {onVisibleColumnsChange ? (
                <>
                  <div className="sp-ui-view-config-title">Columns</div>
                  <div className="sp-ui-view-config-list">
                    {availableSecondaryColumns.map((colId) => {
                      const col = c.columns[colId];
                      const heading =
                        colId === "_modified" ? "Updated" : (col?.label ?? humanLabel(colId));
                      const active = secondaryColumns.includes(colId);
                      return (
                        <Button
                          variant="unstyled"
                          key={colId}
                          type="button"
                          aria-label={heading}
                          aria-pressed={active}
                          className={`sp-ui-view-config-item${active ? " is-active" : ""}`}
                          onClick={() => toggleColumn(colId)}
                        >
                          {heading}
                        </Button>
                      );
                    })}
                  </div>
                </>
              ) : null}
              {onResetView ? (
                <div className="sp-ui-view-config-footer">
                  <Button
                    focusableWhenDisabled={false}
                    type="button"
                    {...buttonProps("ghost", "compact")}
                    disabled={!isViewModified}
                    onClick={() => {
                      onResetView();
                    }}
                  >
                    Reset view
                  </Button>
                </div>
              ) : null}
            </Popover.Popup>
          </Popover.Root>
        </div>
      </div>

      {actionError ? (
        <div className="sp-ui-body" style={{ paddingBottom: 0 }}>
          <Notice.Root
            intent="error"
            icon={null}
            role="alert"
            className="sp-ui-notice sp-ui-notice-error"
          >
            <span>{actionError}</span>
            <Button
              type="button"
              {...buttonProps("ghost", "compact")}
              onClick={() => setActionError("")}
            >
              Dismiss
            </Button>
          </Notice.Root>
        </div>
      ) : null}
    </>
  );

  const results = (
    <>
      {state.kind === "error" ? (
        <LoadingState state={state} />
      ) : isCurrentReady && rows.length === 0 ? (
        <EmptyState.Root className="sp-ui-empty">
          <EmptyState.Description>
            {page > 1
              ? `No ${c.label.toLowerCase()} on page ${page}.`
              : search || statusFilter !== "all"
                ? `No matching ${c.label.toLowerCase()} found.`
                : `No ${c.label.toLowerCase()} yet.`}
          </EmptyState.Description>
          {page > 1 ? (
            <Button
              type="button"
              {...buttonProps("secondary", "compact")}
              onClick={() => changeQuery({ page: Math.max(1, page - 1) })}
            >
              Previous page
            </Button>
          ) : null}
        </EmptyState.Root>
      ) : (
        <>
          <div className="sp-ui-table-wrap">
            <table
              className={implicitDate ? "sp-ui-table sp-ui-auto-date" : "sp-ui-table"}
              aria-busy={!isCurrentReady}
              style={{
                minWidth: `calc(var(--sp-title-width) + ${secondaryColumns.length} * var(--sp-column-width) + var(--sp-action-width) + ${canDelete ? "var(--sp-selection-width)" : "0px"} - var(--sp-hidden-width, 0px))`,
              }}
            >
              <thead>
                <tr>
                  {canDelete ? (
                    <th className="sp-ui-selection">
                      <Checkbox
                        className="sp-ui-checkbox"
                        aria-label={`Select all ${c.label}`}
                        disabled={!isCurrentReady}
                        checked={allSelected}
                        indeterminate={visibleSelected.length > 0 && !allSelected}
                        onCheckedChange={(checked) =>
                          setSelectedIds(checked ? rows.map(rowId) : [])
                        }
                      />
                    </th>
                  ) : null}
                  {(() => {
                    const titleSortable = isSortableColumn(c, titleField, isNative, client.role);
                    const titleHeading = c.columns[titleField]?.label ?? humanLabel(titleField);
                    return (
                      <th
                        aria-sort={
                          titleSortable && orderBy === titleField
                            ? direction === "asc"
                              ? "ascending"
                              : "descending"
                            : undefined
                        }
                      >
                        {titleSortable ? (
                          <Button
                            variant="unstyled"
                            type="button"
                            className="sp-ui-sort-btn"
                            onClick={() => toggleSort(titleField)}
                          >
                            {titleHeading}
                            {orderBy === titleField ? (
                              <span aria-hidden="true">{direction === "asc" ? " ↑" : " ↓"}</span>
                            ) : null}
                          </Button>
                        ) : (
                          titleHeading
                        )}
                      </th>
                    );
                  })()}
                  {secondaryColumns.map((colId) => {
                    const col = c.columns[colId];
                    const sortable = isSortableColumn(c, colId, isNative, client.role);
                    const heading =
                      colId === "_modified" ? "Updated" : (col?.label ?? humanLabel(colId));
                    return (
                      <th
                        key={colId}
                        className="sp-ui-secondary"
                        aria-sort={
                          sortable && orderBy === colId
                            ? direction === "asc"
                              ? "ascending"
                              : "descending"
                            : undefined
                        }
                      >
                        {sortable ? (
                          <Button
                            variant="unstyled"
                            type="button"
                            className="sp-ui-sort-btn"
                            onClick={() => toggleSort(colId)}
                          >
                            {heading}
                            {orderBy === colId ? (
                              <span aria-hidden="true">{direction === "asc" ? " ↑" : " ↓"}</span>
                            ) : null}
                          </Button>
                        ) : (
                          heading
                        )}
                      </th>
                    );
                  })}
                  <th className="sp-ui-actions-column">
                    <span className="sp-ui-sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {!isCurrentReady &&
                  Array.from({ length: Math.min(5, perPage) }, (_, index) => (
                    <tr key={index} aria-hidden="true" className="sp-ui-placeholder-row">
                      {canDelete && <td />}
                      <td>
                        <span className="sp-ui-placeholder" />
                      </td>
                      {secondaryColumns.map((id) => (
                        <td key={id}>
                          <span className="sp-ui-placeholder" />
                        </td>
                      ))}
                      <td />
                    </tr>
                  ))}
                {rows.map((row) => {
                  const id = rowId(row);
                  const checked = selected.has(id);
                  const titleText = formatCellText(row[titleField]);
                  const href = safeHref(getRowHref?.(row));
                  const link = client.viewLink(c, row);
                  const review = state.kind === "ready" && state.value.proposalIds?.includes(Number(id))
                    ? safeHref(getReviewHref?.(row))
                    : undefined;
                  return (
                    <tr key={id}>
                      {canDelete ? (
                        <td className="sp-ui-selection">
                          <Checkbox
                            className="sp-ui-checkbox"
                            aria-label={`Select ${titleText}`}
                            checked={checked}
                            onCheckedChange={(next) =>
                              setSelectedIds((prev) =>
                                next
                                  ? [...new Set([...prev, id])]
                                  : prev.filter((item) => item !== id),
                              )
                            }
                          />
                        </td>
                      ) : null}
                      <td>
                        {href ? (
                          <Link
                            variant="unstyled"
                            href={href}
                            className="sp-ui-row-title"
                            onClick={(e) => {
                              if (
                                !e.metaKey &&
                                !e.ctrlKey &&
                                !e.shiftKey &&
                                !e.altKey &&
                                e.button === 0
                              ) {
                                e.preventDefault();
                                onEdit(row);
                              }
                            }}
                          >
                            {titleText}
                          </Link>
                        ) : (
                          <Button
                            variant="unstyled"
                            type="button"
                            className="sp-ui-row-title"
                            onClick={() => onEdit(row)}
                          >
                            {titleText}
                          </Button>
                        )}
                        {review && (
                          <Link href={review} className="sp-ui-review-link" onClick={(event) => {
                            if (onReview && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && event.button === 0) {
                              event.preventDefault();
                              onReview(row);
                            }
                          }}>Review changes</Link>
                        )}
                      </td>
                      {secondaryColumns.map((colId) => {
                        if (showPostAuthor && colId === "author") {
                          const name = authorName(row.author);
                          return (
                            <td key={colId}>
                              {name ? (
                                <bdi className="sp-ui-cell-truncate">{name}</bdi>
                              ) : (
                                <span className="sp-ui-cell-muted">—</span>
                              )}
                            </td>
                          );
                        }
                        return <td key={colId}>{renderCellValue(colId, c.columns[colId], row[colId])}</td>;
                      })}
                      <td>
                        <RowActions
                          title={titleText === "—" ? `${singular} #${id}` : titleText}
                          view={link ? <CollectionViewMenuItem href={link} /> : renderRowView?.(row)}
                          onEdit={() => onEdit(row)}
                          onDelete={canDelete ? (trigger) => openConfirmDelete([row], trigger) : undefined}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <span className="sp-ui-sr-only" role="status">
            {!isCurrentReady
              ? "Loading…"
              : `${rows.length} item${rows.length === 1 ? "" : "s"} shown`}
          </span>
          {isCurrentReady && (page > 1 || hasNext) && (
            <nav className="sp-ui-pagination" aria-label="Pagination">
              <span>
                {state.value.total !== undefined
                  ? `${state.value.total} item${state.value.total === 1 ? "" : "s"} · Page ${page} of ${totalPages}`
                  : `Page ${page}`}
              </span>
              <div className="sp-ui-pagination-controls">
                <Button
                  focusableWhenDisabled={false}
                  type="button"
                  {...buttonProps("secondary", "compact")}
                  disabled={page <= 1}
                  onClick={() => changeQuery({ page: Math.max(1, page - 1) })}
                >
                  Previous
                </Button>
                <Button
                  focusableWhenDisabled={false}
                  type="button"
                  {...buttonProps("secondary", "compact")}
                  disabled={!hasNext}
                  onClick={() => changeQuery({ page: page + 1 })}
                >
                  Next
                </Button>
              </div>
            </nav>
          )}
        </>
      )}
    </>
  );

  return (
    <div className="sp-ui-root sp-ui-page">
      <header className="sp-ui-header">
        <div className="sp-ui-header-text">
          <h1 className="sp-ui-title">{c.label}</h1>
          {c.ui?.description ? <p className="sp-ui-subtitle">{c.ui.description}</p> : null}
        </div>
        <div className="sp-ui-header-actions">
          {headerActions}
          {state.kind === "loading" && loaded !== c ? (
            <span className="sp-ui-placeholder sp-ui-placeholder-action" />
          ) : state.kind !== "error" ? (
            <Button
              focusableWhenDisabled={false}
              type="button"
              {...buttonProps("primary")}
              disabled={!canCreate}
              onClick={onCreate}
            >
              New {singular}
            </Button>
          ) : null}
        </div>
      </header>

      {canFilterStatus ? (
        <Tabs.Root
          value={statusFilter}
          onValueChange={(next) => {
            if (typeof next !== "string" || next === statusFilter) return;
            changeQuery({ page: 1, status: next === "all" ? undefined : next });
          }}
        >
          <Tabs.List className="sp-ui-tabs" aria-label="Filter by status">
            {statuses.map((status) => (
              <Tabs.Tab key={status} value={status} className="sp-ui-tab">
                {status === "all" && client.contributorId(c) !== undefined
                  ? "My submissions"
                  : c.columns.status?.system ? postStatusLabel(status) : humanLabel(status)}
              </Tabs.Tab>
            ))}
          </Tabs.List>
          {toolbar}
          {statuses.map((status) => (
            <Tabs.Panel key={status} value={status}>
              {status === statusFilter ? results : null}
            </Tabs.Panel>
          ))}
        </Tabs.Root>
      ) : (
        <>
          {toolbar}
          {results}
        </>
      )}

      <AlertDialog.Root
        open={deleteDialog.open}
        onOpenChange={(open) => {
          if (!open) setDeleteDialog((dialog) => ({ ...dialog, open: false }));
        }}
        onConfirm={() => runDelete(deleteItems)}
      >
        <AlertDialog.Popup
          className="sp-ui-root sp-ui-dialog"
          intent="irreversible"
          finalFocus={deleteTriggerRef}
          title={
            deleteItems.length === 1
              ? `Delete ${singular}`
              : `Delete ${deleteItems.length} ${c.label}`
          }
          description={
            deleteItems.length === 1
              ? `Delete "${formatCellText(deleteItems[0]?.[titleField])}"?`
              : `Delete ${deleteItems.length} selected items?`
          }
          confirmButtonText="Delete"
        />
      </AlertDialog.Root>
    </div>
  );
}
