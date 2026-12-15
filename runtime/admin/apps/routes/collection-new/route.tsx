import { collectionSpec, native, nativeEditor } from '@spacepress-admin/schema';
import { store as coreStore } from '@wordpress/core-data';
import { resolveSelect } from '@wordpress/data';
import { redirect } from '@wordpress/route';

async function newPostType(collection: string) {
	const transport = native(collection);
	if (!transport) return;
	const spec = await collectionSpec(collection);
	if (!nativeEditor(spec, null, true)) return;
	const { postType } = transport;
	const core = resolveSelect(coreStore);
	const type = await core.getPostType(postType);
	if (!type?.visibility?.show_ui || !type.supports?.editor) return;
	if (await core.canUser('create', { kind: 'postType', name: postType })) return postType;
}

export const route = {
	beforeLoad: async ({ params, preload }: { params: { collection: string }; preload?: boolean }) => {
		// The native New route creates an auto-draft. Never follow it on hover.
		if (preload) return;
		let type;
		try {
			type = await newPostType(params.collection);
		} catch {
			// Let NewDocument display schema and permission errors normally.
			return;
		}
		if (type) throw redirect({ to: '/types/$type/new', params: { type }, replace: true });
	},
};
