import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearch } from '@wordpress/route';
import {
	AdminClientProvider,
	CollectionList as SharedCollectionList,
	CollectionOverview as SharedCollectionOverview,
	DocumentForm as SharedDocumentForm,
	EditDocumentView as SharedEditDocumentView,
	ProposalReview,
	GlobalDocumentView as SharedGlobalDocumentView,
	GlobalsOverview as SharedGlobalsOverview,
	LoadingState,
	NewDocumentView as SharedNewDocumentView,
	collectionListColumns,
	formatErrorMessage,
	type CollectionListQuery,
	type DocumentChangeHandle,
} from '@spacepress/admin-ui';
import '@spacepress/admin-ui/styles.css';
import {
	useEntityValidity,
	useRouter,
} from '@spacepress-admin/admin-toolkit';
import type { View } from '@spacepress-admin/dataviews';
import { useView } from '@spacepress-admin/views';
import {
	object,
	text,
	type Collection,
	type Columns,
	type Row,
} from './model';
import {
	claimInitialInlineSchema,
	getAdminClient,
	native,
	peekUseInitialInlineSchema,
	screenCollectionSpec,
	useLoad,
	type Load,
} from './api';
import './style.scss';

export function Loading({ state }: { state: Load<unknown> }) {
	const normalized =
		state.kind === 'error'
			? { kind: 'error' as const, message: state.message, error: state.error }
			: state;
	return (
		<div className="sp-ui-root">
			<LoadingState state={normalized} />
		</div>
	);
}

function useRouteHref() {
	const router = useRouter() as
		| {
				buildLocation?: (opts: {
					to: string;
					search?: Record<string, unknown>;
				}) => { href?: string };
				history?: { createHref?: (href: string) => string };
		  }
		| undefined;
	return useCallback(
		(to: string, search?: Record<string, unknown>): string => {
			try {
				const built =
					router?.buildLocation?.(search ? { to, search } : { to })
						?.href ?? to;
				return router?.history?.createHref?.(built) ?? built;
			} catch {
				return to;
			}
		},
		[router]
	);
}

/**
 * Bridges `@spacepress/admin-ui` form dirty/valid/saving state into SpacePress Admin's
 * shared `EntityValidityProvider` leave-blocker and delays post-save navigation until
 * the blocker has observed the clean state.
 */
function useDocumentChangeBridge(onSaved?: (result: Row) => Promise<void> | void) {
	const { documentChanges, setDocumentChanges } = useEntityValidity();
	const [pendingSaved, setPendingSaved] = useState<Row | null>(null);
	const [savedError, setSavedError] = useState('');
	const onSavedRef = useRef(onSaved);
	onSavedRef.current = onSaved;
	const handledSavedRef = useRef<Row | null>(null);

	const onChangeState = useCallback(
		(state: DocumentChangeHandle) => {
			setDocumentChanges(state);
		},
		[setDocumentChanges]
	);

	useLayoutEffect(
		() => () => {
			setDocumentChanges(null);
		},
		[setDocumentChanges]
	);

	useEffect(() => {
		if (
			!pendingSaved ||
			!onSavedRef.current ||
			!documentChanges ||
			documentChanges.dirty ||
			documentChanges.saving ||
			!documentChanges.valid
		) {
			return;
		}
		if (handledSavedRef.current === pendingSaved) return;
		handledSavedRef.current = pendingSaved;
		setPendingSaved(null);
		setSavedError('');
		void Promise.resolve()
			.then(() => onSavedRef.current?.(pendingSaved))
			.catch((err: unknown) => {
				setSavedError(formatErrorMessage(err));
			});
	}, [pendingSaved, documentChanges]);

	const handleSaved = useCallback((result: Row) => {
		if (onSavedRef.current) setPendingSaved(result);
	}, []);

	return { onChangeState, handleSaved, savedError };
}

function useScreenInstanceToken(): symbol {
	const ref = useRef<symbol | null>(null);
	if (ref.current === null) {
		ref.current = Symbol();
	}
	return ref.current;
}

function useRefreshScreenSchema(screenKey: string): boolean {
	const instanceToken = useScreenInstanceToken();
	const refreshSchema = !peekUseInitialInlineSchema(screenKey, instanceToken);
	useLayoutEffect(() => {
		claimInitialInlineSchema(screenKey, instanceToken);
	}, [screenKey, instanceToken]);
	return refreshSchema;
}

export function Overview() {
	const navigate = useNavigate();
	const href = useRouteHref();
	const client = getAdminClient();
	const refreshSchema = useRefreshScreenSchema('overview');
	return (
		<AdminClientProvider client={client}>
			<SharedCollectionOverview
				refreshSchema={refreshSchema}
				onSelectCollection={(collection) => {
					void navigate({ to: `/collections/${collection}` });
				}}
				getCollectionHref={(collection) => href(`/collections/${collection}`)}
			/>
		</AdminClientProvider>
	);
}

export function CollectionList() {
	const { collection } = useParams({ from: '/collections/$collection' });
	const instanceToken = useScreenInstanceToken();
	const state = useLoad(
		() => screenCollectionSpec(collection, `collection:${collection}:list`, instanceToken),
		[collection, instanceToken]
	);
	if (state.kind !== 'ready') {
		return (
			<div className="sp-ui-root sp-ui-page">
				<header className="sp-ui-header">
					<div className="sp-ui-header-text">
						<h1 className="sp-ui-title">Loading…</h1>
					</div>
				</header>
				<Loading state={state} />
			</div>
		);
	}
	return <CollectionTable key={collection} c={state.value} />;
}

function CollectionTable({ c }: { c: Collection }) {
	const collection = c.name;
	const search = object(useSearch({ from: '/collections/$collection' }));
	const navigate = useNavigate();
	const href = useRouteHref();
	const client = getAdminClient();
	const statusFilter = text(search.status);
	const page = Math.max(1, Number(search.page) || 1);
	const searchText = text(search.search) ?? '';

	const defaultView = useMemo<View>(() => {
		const { titleField, defaults } = collectionListColumns(c, client.role, Boolean(native(c.name)));
		return {
			type: 'table',
			titleField,
			fields: defaults,
			perPage: 20,
			sort: { field: c.primaryKey, direction: 'desc' },
		};
	}, [c, client.role]);

	const { view: savedView, updateView, isModified, resetToDefault } = useView({
		kind: 'spCollection',
		name: collection,
		slug: 'all',
		defaultView,
		queryParams: {
			page,
			search: searchText,
		},
	});

	const query: CollectionListQuery = {
		page,
		perPage: Math.min(100, Math.max(1, savedView.perPage ?? 20)),
		search: searchText,
		status: statusFilter,
		orderBy: savedView.sort?.field ?? c.primaryKey,
		direction: savedView.sort?.direction === 'asc' ? 'asc' : 'desc',
	};

	const handleQueryChange = useCallback(
		(next: CollectionListQuery) => {
			const nextPage = Math.max(1, next.page ?? 1);
			const nextSearch = next.search || undefined;
			const nextStatus = next.status && next.status !== 'all' ? next.status : undefined;
			if (
				nextPage !== page ||
				(nextSearch ?? '') !== searchText ||
				nextStatus !== statusFilter
			) {
				void navigate({
					to: `/collections/${collection}`,
					search: {
						page: nextPage,
						search: nextSearch,
						status: nextStatus,
					},
				});
			}
			const nextPerPage = next.perPage ?? savedView.perPage ?? 20;
			const nextSort = next.orderBy
				? {
						field: next.orderBy,
						direction:
							next.direction === 'asc' ? ('asc' as const) : ('desc' as const),
					}
				: savedView.sort;
			if (
				nextPerPage !== savedView.perPage ||
				nextSort?.field !== savedView.sort?.field ||
				nextSort?.direction !== savedView.sort?.direction
			) {
				updateView({
					...savedView,
					perPage: nextPerPage,
					sort: nextSort,
				});
			}
		},
		[collection, navigate, page, savedView, searchText, statusFilter, updateView]
	);

	return (
		<AdminClientProvider client={client}>
			<SharedCollectionList
				collection={c}
				query={query}
				onQueryChange={handleQueryChange}
				onCreate={() => {
					void navigate({ to: `/collections/${collection}/-/new` });
				}}
				onEdit={(row) => {
					void navigate({
						to: `/collections/${collection}/${encodeURIComponent(String(row[c.primaryKey]))}`,
					});
				}}
				getRowHref={(row) =>
					href(`/collections/${collection}/${encodeURIComponent(String(row[c.primaryKey]))}`)
				}
				getReviewHref={(row) =>
					href(`/collections/${collection}/${encodeURIComponent(String(row[c.primaryKey]))}`, { review: 'proposal' })
				}
				onReview={(row) => {
					void navigate({
						to: `/collections/${collection}/${encodeURIComponent(String(row[c.primaryKey]))}`,
						search: { review: 'proposal' },
					});
				}}
				visibleColumns={savedView.fields}
				onVisibleColumnsChange={(fields) => {
					updateView({ ...savedView, fields });
				}}
				isViewModified={isModified}
				onResetView={() => {
					resetToDefault();
					void navigate({
						to: `/collections/${collection}`,
						search: { page: 1, search: query.search || undefined },
					});
				}}
			/>
		</AdminClientProvider>
	);
}

export function DocumentForm({
	fields,
	initial,
	editing,
	omit = [],
	disabled,
	submit,
	label = 'Save changes',
	onSaved,
}: {
	fields: Columns;
	initial: Row;
	editing: boolean;
	omit?: string[];
	disabled: boolean;
	submit: (changes: Row) => Promise<Row | void>;
	label?: string;
	onSaved?: (result: Row) => Promise<void>;
}) {
	const client = getAdminClient();
	const { onChangeState, handleSaved, savedError } = useDocumentChangeBridge(onSaved);
	return (
		<AdminClientProvider client={client}>
			<div className="sp-ui-root">
				{savedError ? (
					<div role="alert" className="sp-ui-notice sp-ui-notice-error">
						<span>{savedError}</span>
					</div>
				) : null}
				<SharedDocumentForm
					fields={fields}
					initial={initial}
					editing={editing}
					omit={omit}
					disabled={disabled}
					submit={submit}
					label={label}
					onSaved={onSaved ? handleSaved : undefined}
					onChangeState={onChangeState}
				/>
			</div>
		</AdminClientProvider>
	);
}

export function NewDocument() {
	const { collection } = useParams({ from: '/collections/$collection/-/new' });
	const instanceToken = useScreenInstanceToken();
	const state = useLoad(
		() => screenCollectionSpec(collection, `collection:${collection}:new`, instanceToken),
		[collection, instanceToken]
	);
	const navigate = useNavigate();
	const href = useRouteHref();
	const client = getAdminClient();
	const [createdId, setCreatedId] = useState<string | null>(null);
	const [navError, setNavError] = useState('');

	useEffect(() => {
		setCreatedId(null);
		setNavError('');
	}, [collection]);

	const openCreatedRecord = useCallback(
		async (id: string) => {
			setNavError('');
			try {
				await navigate({
					to: `/collections/${collection}/${encodeURIComponent(id)}`,
				});
			} catch (err: unknown) {
				setNavError(formatErrorMessage(err));
			}
		},
		[collection, navigate]
	);

	const onCreated = useCallback(
		async (row: Row) => {
			if (state.kind !== 'ready') return;
			const id = String(row[state.value.primaryKey]);
			setCreatedId(id);
			await openCreatedRecord(id);
		},
		[openCreatedRecord, state]
	);
	const { onChangeState, handleSaved, savedError } = useDocumentChangeBridge(onCreated);

	if (state.kind !== 'ready') {
		return (
			<div className="sp-ui-root sp-ui-page">
				<header className="sp-ui-header">
					<div className="sp-ui-header-text">
						<h1 className="sp-ui-title">New record</h1>
					</div>
				</header>
				<Loading state={state} />
			</div>
		);
	}

	const createdPath =
		createdId !== null
			? `/collections/${collection}/${encodeURIComponent(createdId)}`
			: null;
	const failureMessage = navError || savedError;

	return (
		<AdminClientProvider client={client}>
			{failureMessage ? (
				<div className="sp-ui-root" style={{ padding: '16px 24px 0' }}>
					<div role="alert" className="sp-ui-notice sp-ui-notice-error">
						<span>
							{createdId !== null
								? `Record created, but navigation failed: ${failureMessage}`
								: failureMessage}
						</span>
						{createdId !== null && createdPath ? (
							<a
								href={href(createdPath)}
								className="sp-ui-btn sp-ui-btn-secondary sp-ui-btn-sm"
								onClick={(e) => {
									if (
										!e.metaKey &&
										!e.ctrlKey &&
										!e.shiftKey &&
										!e.altKey &&
										e.button === 0
									) {
										e.preventDefault();
										void openCreatedRecord(createdId);
									}
								}}
							>
								Open created record
							</a>
						) : null}
					</div>
				</div>
			) : null}
			<SharedNewDocumentView
				collection={state.value}
				backHref={href(`/collections/${collection}`)}
				onBack={() => {
					void navigate({ to: `/collections/${collection}` });
				}}
				onCreated={handleSaved}
				onChangeState={onChangeState}
			/>
		</AdminClientProvider>
	);
}

export function PlainDocument() {
	const search = object(useSearch({ from: '/collections/$collection/$slug' }));
	const { collection, slug: id } = useParams({
		from: '/collections/$collection/$slug',
	});
	const instanceToken = useScreenInstanceToken();
	const state = useLoad(
		() => screenCollectionSpec(collection, `collection:${collection}:${id}`, instanceToken),
		[collection, id, instanceToken]
	);
	const navigate = useNavigate();
	const href = useRouteHref();
	const client = getAdminClient();
	const { onChangeState } = useDocumentChangeBridge();

	if (state.kind !== 'ready') {
		return (
			<div className="sp-ui-root sp-ui-page">
				<header className="sp-ui-header">
					<div className="sp-ui-header-text">
						<h1 className="sp-ui-title">Edit record</h1>
					</div>
				</header>
				<Loading state={state} />
			</div>
		);
	}

	if (search.review === 'proposal') {
		const back = () => { void navigate({ to: `/collections/${collection}` }); };
		return (
			<AdminClientProvider client={client}>
				<ProposalReview collection={state.value} id={id} onBack={back}
					backHref={href(`/collections/${collection}`)} onReviewed={back} />
			</AdminClientProvider>
		);
	}

	return (
		<AdminClientProvider client={client}>
			<SharedEditDocumentView
				collection={state.value}
				id={id}
				backHref={href(`/collections/${collection}`)}
				onBack={() => {
					void navigate({ to: `/collections/${collection}` });
				}}
				onNativeEditorRequired={() => null}
				onChangeState={onChangeState}
			/>
		</AdminClientProvider>
	);
}

export function Globals() {
	const navigate = useNavigate();
	const href = useRouteHref();
	const client = getAdminClient();
	const refreshSchema = useRefreshScreenSchema('globals');
	return (
		<AdminClientProvider client={client}>
			<SharedGlobalsOverview
				refreshSchema={refreshSchema}
				onSelectGlobal={(name) => {
					void navigate({ to: `/globals/${name}` });
				}}
				getGlobalHref={(name) => href(`/globals/${name}`)}
			/>
		</AdminClientProvider>
	);
}

export function GlobalDocument() {
	const { name } = useParams({ from: '/globals/$name' });
	const client = getAdminClient();
	const refreshSchema = useRefreshScreenSchema(`global:${name}`);
	const { onChangeState } = useDocumentChangeBridge();
	return (
		<AdminClientProvider client={client}>
			<SharedGlobalDocumentView
				name={name}
				refreshSchema={refreshSchema}
				onChangeState={onChangeState}
			/>
		</AdminClientProvider>
	);
}
