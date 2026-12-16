import apiFetch from '@wordpress/api-fetch';
import { getAdminClient, nativeEditor, resetSchemaCache, schema } from './api';

jest.mock('@wordpress/api-fetch', () => jest.fn());

const mockedApiFetch = apiFetch as unknown as jest.Mock;

const describedPayload = {
	name: 'demo',
	kinds: {
		articles: {
			type: 'post',
			label: 'Articles',
			primaryKey: 'id',
			title: 'title',
			columns: {
				id: { type: 'integer', autoIncrement: true },
				title: { type: 'text', notNull: true },
			},
			access: { read: 'anyone' },
		},
		settings: {
			type: 'builtin',
			route: '/wp/v2/settings',
		},
	},
	globals: {},
};

beforeEach(() => {
	resetSchemaCache();
	mockedApiFetch.mockReset();
	window.spAdmin = {
		native: {},
		readable: ['articles'],
		role: 'admin',
		api: '/wp-json/spacepress/v1',
	};
});

test('schema() reads inlined window.spAdmin.schema without calling apiFetch', async () => {
	window.spAdmin = {
		native: {},
		readable: ['articles'],
		role: 'admin',
		api: '/wp-json/spacepress/v1',
		schema: describedPayload,
	};

	const first = await schema();
	const second = await schema();

	expect(mockedApiFetch).not.toHaveBeenCalled();
	expect(first).toBe(second);
	expect(Object.keys(first.collections)).toEqual(['articles']);
});

test('schema() memoizes in-flight and resolved apiFetch calls', async () => {
	let resolveFetch!: (value: unknown) => void;
	mockedApiFetch.mockImplementationOnce(
		() =>
			new Promise((resolve) => {
				resolveFetch = resolve;
			})
	);

	const p1 = schema();
	const p2 = schema();
	expect(p1).toBe(p2);
	expect(mockedApiFetch).toHaveBeenCalledTimes(1);

	resolveFetch({ data: describedPayload });
	const [s1, s2] = await Promise.all([p1, p2]);
	expect(s1).toBe(s2);
	expect(Object.keys(s1.collections)).toEqual(['articles']);

	const s3 = await schema();
	expect(s3).toBe(s1);
	expect(mockedApiFetch).toHaveBeenCalledTimes(1);
});

test('schema() clears cache on rejection so transient errors retry', async () => {
	mockedApiFetch
		.mockRejectedValueOnce(new Error('Network down'))
		.mockResolvedValueOnce({ data: describedPayload });

	await expect(schema()).rejects.toThrow('Network down');

	const recovered = await schema();
	expect(mockedApiFetch).toHaveBeenCalledTimes(2);
	expect(Object.keys(recovered.collections)).toEqual(['articles']);
});

test('resetSchemaCache() bypasses the initial page-load inline schema and fetches fresh from API', async () => {
	window.spAdmin = {
		native: {},
		readable: ['articles'],
		role: 'admin',
		api: '/wp-json/spacepress/v1',
		schema: describedPayload,
	};

	const initial = await schema();
	expect(mockedApiFetch).not.toHaveBeenCalled();
	expect(Object.keys(initial.collections)).toEqual(['articles']);

	const updatedPayload = {
		...describedPayload,
		kinds: {
			...describedPayload.kinds,
			notes: {
				type: 'table',
				label: 'Notes',
				primaryKey: 'id',
				columns: {
					id: { type: 'integer', autoIncrement: true },
				},
				access: { read: 'anyone' },
			},
		},
	};
	mockedApiFetch.mockResolvedValueOnce({ data: updatedPayload });

	resetSchemaCache();
	const refreshed = await schema();

	expect(mockedApiFetch).toHaveBeenCalledTimes(1);
	expect(Object.keys(refreshed.collections)).toEqual(['articles', 'notes']);
});

test('a scoped grant opens Gutenberg for new articles and the writer’s drafts only', async () => {
	window.spAdmin = {
		native: { articles: { path: '/wp/v2/sp_articles', postType: 'sp_articles' } },
		readable: ['articles'],
		role: 'subscriber',
		contributions: { articles: 42 },
		schema: {
			...describedPayload,
			kinds: {
				articles: {
					...describedPayload.kinds.articles,
					content: 'body',
					access: { read: 'anyone', create: 'contributor', update: 'contributor' },
					columns: {
						...describedPayload.kinds.articles.columns,
						body: { type: 'richText' },
					},
				},
			},
		},
	};
	const { articles } = (await schema()).collections;
	expect(getAdminClient().canCreate(articles)).toBe(true);
	expect(nativeEditor(articles, null, true)).toBe(true);
	const draft = { title: 'Start here', body: 'Hello', author: 42, status: 'draft' };
	expect(nativeEditor(articles, draft, true)).toBe(true);
	expect(nativeEditor(articles, { ...draft, author: 43 }, true)).toBe(false);
	expect(nativeEditor(articles, { ...draft, status: 'published' }, true)).toBe(false);
	expect(nativeEditor(articles, { title: 'Start here', body: 'Hello' }, true)).toBe(false);
});
