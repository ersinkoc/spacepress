import { lazy, Suspense, useEffect, useState } from 'react';
import { useEntityValidity } from '@spacepress-admin/admin-toolkit';
import { registerPlugin } from '@wordpress/plugins';
import { PluginDocumentSettingPanel, store as editorStore } from '@wordpress/editor';
import { useParams } from '@wordpress/route';
import { useSelect, useDispatch } from '@wordpress/data';
import { store as coreStore } from '@wordpress/core-data';

type SchemaModule = typeof import('@spacepress-admin/schema');

function ContentFieldsPanel() {
	const params = useParams({
		from: '/collections/$collection/$slug',
		shouldThrow: false,
	});
	const create = useParams({ from: '/types/$type/new', shouldThrow: false });
	const { postId, postType, creating } = useSelect((select) => {
		const editor = select(editorStore);
		const id = editor.getCurrentPostId();
		const type = editor.getCurrentPostType();
		return {
			postId: id,
			postType: type,
			creating: !!id && type === create?.type && editor.isEditedPostNew(),
		};
	}, [create?.type]);
	// PluginArea also renders before the native editor mounts. Resolving its record
	// then would cache empty blocks before the editor's block types are registered.
	if (!postId || !postType) return null;
	if (!creating && (!params?.collection || String(postId) !== params.slug)) return null;
	return (
		<Suspense fallback={null}>
			<LazyDocumentFields
				key={`${postType}/${postId}`}
				collection={params?.collection}
				postType={postType}
				id={String(postId)}
				editing={!creating}
			/>
		</Suspense>
	);
}
function DocumentFields({
	collection,
	postType,
	id,
	editing,
	schemaMod,
}: {
	collection: string;
	postType: string;
	id: string;
	editing: boolean;
	schemaMod: SchemaModule;
}) {
	const {
		EditingObjects,
		Fields,
		useFieldDrafts,
		Loading,
		allowed,
		bootstrap,
		collectionSpec,
		defaults,
		fromNative,
		toNative,
		useLoad,
		object,
		map,
	} = schemaMod;
	const [objects] = useState(() => new EditingObjects());
	const { setIsEntityValid } = useEntityValidity();
	const { lockPostSaving, unlockPostSaving, lockPostAutosaving, unlockPostAutosaving } = useDispatch(editorStore);
	const state = useLoad(() => collectionSpec(collection), [collection]);
	const { base, edited, pending } = useSelect((select) => {
		const core = select(coreStore);
		return {
			base: core.getEntityRecord('postType', postType, id),
			edited: core.getEditedEntityRecord('postType', postType, id),
			pending: core.getEntityRecordEdits('postType', postType, id),
		};
	}, [postType, id]);
	const record = base && edited && {
		...edited,
		meta: {
			...map(object(base).meta ?? {}),
			...map(object(edited).meta ?? {}),
		},
	};
	const { editEntityRecord } = useDispatch(coreStore);
	const values = state.kind === 'ready' && record ? fromNative(state.value, record) : undefined;
	if (!editing && state.kind === 'ready' && values) {
		// WordPress returns null for uninitialized meta on an auto-draft. The
		// server fills defaults on first save, so don't dirty an untouched post.
		const { role } = bootstrap();
		const initial = defaults(state.value.columns, (column) => allowed(column.create, role));
		const changes = fromNative(state.value, pending ?? {});
		for (const [key, value] of Object.entries(initial)) {
			if (values[key] == null && !(key in changes)) values[key] = value;
		}
	}
	const omit = state.kind === 'ready' ? [state.value.primaryKey, state.value.title ?? '', state.value.content ?? '', state.value.slug ?? '', 'status', 'publishedAt'] : [];
	const jsonDrafts = useFieldDrafts(state.kind === 'ready' && values ? { fields: state.value.columns, values, objects, omit, editing } : undefined);
	const valid = jsonDrafts.valid;
	useEffect(() => {
		const lock = `spacepress-fields:${collection}/${id}`;
		setIsEntityValid(valid);
		if (!valid) {
			void lockPostSaving(lock);
			void lockPostAutosaving(lock);
		}
		return () => {
			void unlockPostSaving(lock);
			void unlockPostAutosaving(lock);
			setIsEntityValid(true);
		};
	}, [valid, collection, id, setIsEntityValid, lockPostSaving, unlockPostSaving, lockPostAutosaving, unlockPostAutosaving]);
	if (!record) return null;
	return (
		<PluginDocumentSettingPanel name="spacepress-admin-content-fields" title="Fields">
			{state.kind !== 'ready' ? (
				<Loading state={state} />
			) : (
				<Fields
					fields={state.value.columns}
					editing={editing}
					values={values ?? {}}
					objects={objects}
					jsonDrafts={jsonDrafts}
					omit={omit}
					onChange={(key, value) => {
						const edits = toNative(state.value, { [key]: value });
						void editEntityRecord('postType', postType, id, {
							...edits,
							...(edits.meta ? { meta: {
								...map(object(pending ?? {}).meta ?? {}),
								...object(edits.meta ?? {}),
							} } : {}),
						});
					}}
				/>
			)}
		</PluginDocumentSettingPanel>
	);
}

const LazyDocumentFields = lazy(async () => {
	const schemaMod = await import('@spacepress-admin/schema');
	return {
		default: function BoundDocumentFields(props: { collection?: string; postType: string; id: string; editing: boolean }) {
			const collection = props.collection ?? schemaMod.collectionForPostType(props.postType);
			if (schemaMod.native(collection)?.postType !== props.postType) return null;
			return <DocumentFields {...props} collection={collection} schemaMod={schemaMod} />;
		},
	};
});

registerPlugin('spacepress-admin-content-fields', { render: ContentFieldsPanel });
