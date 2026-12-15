/** @jest-environment node */
import { route } from '../route';

const mockGetPostType = jest.fn();
const mockCanUser = jest.fn();

jest.mock('@wordpress/core-data', () => ({ store: 'core' }));
jest.mock('@wordpress/data', () => ({
	...jest.requireActual('@wordpress/data'),
	resolveSelect: () => ({ getPostType: mockGetPostType, canUser: mockCanUser }),
}));
jest.mock('@spacepress-admin/schema', () => ({
	...jest.requireActual('../../../packages/schema/src/model'),
	...jest.requireActual('../../../packages/schema/src/api'),
}));

const params = { collection: 'articles' };
const articles = {
	type: 'post', content: 'body', title: 'headline',
	columns: { body: { type: 'richText' }, headline: { type: 'text' } },
	access: { create: 'author', update: 'editor' },
};

function setup(spec = articles, role = 'editor') {
	window.spAdmin = {
		role,
		readable: ['articles'],
		native: { articles: { path: '/wp/v2/posts', postType: 'post' } },
		schema: { kinds: { articles: spec }, globals: {} },
	};
}

beforeEach(() => {
	Object.defineProperty(globalThis, 'window', { value: globalThis, configurable: true });
	setup();
	mockGetPostType.mockResolvedValue({ visibility: { show_ui: true }, supports: { editor: true } });
	mockCanUser.mockImplementation((action, resource) => action === 'create' &&
		resource.kind === 'postType' && resource.name === 'post');
});

it('navigates to native New on activation only, leaving auto-draft creation to that route', async () => {
	await expect(route.beforeLoad({ params, preload: true })).resolves.toBeUndefined();
	await expect(route.beforeLoad({ params })).rejects.toMatchObject({
		options: { to: '/types/$type/new', params: { type: 'post' }, replace: true },
	});
});

it('preserves form creation for form-only collections or post types without the editor', async () => {
	await expect(route.beforeLoad({ params: { collection: 'orders' } })).resolves.toBeUndefined();
	setup({ ...articles, content: '' });
	await expect(route.beforeLoad({ params })).resolves.toBeUndefined();
	setup();
	mockGetPostType.mockResolvedValue({ visibility: { show_ui: true }, supports: {} });
	await expect(route.beforeLoad({ params })).resolves.toBeUndefined();
});

it('uses the schema form for restricted collection, field and WordPress create access', async () => {
	setup({ ...articles, access: { ...articles.access, update: 'owner' } });
	await expect(route.beforeLoad({ params })).resolves.toBeUndefined();
	setup(articles, 'subscriber');
	await expect(route.beforeLoad({ params })).resolves.toBeUndefined();
	const body = { type: 'richText', access: { create: false } };
	setup({ ...articles, columns: { ...articles.columns, body } });
	await expect(route.beforeLoad({ params })).resolves.toBeUndefined();
	setup();
	mockCanUser.mockResolvedValue(false);
	await expect(route.beforeLoad({ params })).resolves.toBeUndefined();
});
