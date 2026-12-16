import { allowed, getAdminClient } from '@spacepress-admin/schema';
export const route = {
	canvas: async ({
		params, search,
	}: {
		search?: { review?: string };
		params: { collection: string; slug: string };
	}) => {
		if (search?.review === 'proposal') return undefined;
		const client = getAdminClient();
		const transport = client.nativeConfig(params.collection);
		if (!transport) return undefined;
		const c = await client.collectionSpec(params.collection);
		if (!c.content || (!allowed(c.access.update, client.role) && client.contributorId(c) === undefined))
			return undefined;
		try {
			const { row, editable } = await client.read(c, params.slug);
			if (!client.usesNativeEditor(c, row, editable)) return undefined;
		} catch {
			// The document screen presents transport/permission failures in its
			// normal loading/error state rather than breaking the whole router.
			return undefined;
		}
		return {
			postType: transport.postType,
			postId: params.slug,
			editLink: `/collections/${params.collection}/${encodeURIComponent(params.slug)}`,
		};
	},
};
