import { act, fireEvent, render, screen } from '@testing-library/react';
import { store as coreStore } from '@wordpress/core-data';
import { dispatch, select } from '@wordpress/data';
import { store as editorStore } from '@wordpress/editor';
import { getPlugin } from '@wordpress/plugins';
import '../content-fields-panel';
import { useRedirectOnSave } from '../use-redirect-on-save';
import { entityEditorPath } from '@spacepress-admin/schema';


// Keep the real editor, entity and field draft stores. Stand in for the
// surrounding router, sidebar slot and admin bundle.
let mockPath = '/types/post/new';
jest.mock('@wordpress/fields', () => ({}));
jest.mock('@wordpress/route', () => ({
	useNavigate: () => ({ to }) => { mockPath = to; },
	useParams: ({ from }) => {
		if (mockPath === '/types/post/new' && from === '/types/$type/new') return { type: 'post' };
		if (mockPath === '/collections/articles/9' && from === '/collections/$collection/$slug') {
			return { collection: 'articles', slug: '9' };
		}
	},
}));
jest.mock('@wordpress/editor', () => ({
	store: jest.requireActual('@wordpress/editor').store,
	PluginDocumentSettingPanel: ({ children }) => children,
}));
jest.mock('@spacepress-admin/admin-toolkit', () => ({
	useEntityValidity: () => ({ setIsEntityValid: () => {} }),
}));
jest.mock('@spacepress-admin/schema', () => ({
	...jest.requireActual('../../../../../schema/src/model'),
	...jest.requireActual('../../../../../schema/src/api'),
	...jest.requireActual('../../../../../schema/src/fields'),
	Loading: () => null,
}));

it('shows create fields and validates them against the same Gutenberg auto-draft', async () => {
	window.spAdmin = {
		role: 'editor', readable: ['articles'],
		native: { articles: { path: '/wp/v2/posts', postType: 'post' } },
		schema: {
			kinds: {
				articles: {
					type: 'post', content: 'body', title: 'headline', access: {},
					columns: {
						body: { type: 'richText' }, headline: { type: 'text' },
						kicker: { type: 'text', default: { value: 'Notes' }, access: { update: false } },
						config: { type: 'json' },
						private: { type: 'text', access: { create: false } },
					},
				},
			}, globals: {},
		},
	};
	const entity = ['postType', 'post', 9] as const;
	const core = dispatch(coreStore);
	core.addEntities([{ kind: 'postType', name: 'post', baseURL: '/wp/v2/posts' }]);
	core.receiveEntityRecords('postType', 'post', { id: 9, status: 'auto-draft', meta: { kicker: null, private: null } });
	await dispatch(editorStore).setEditedPost('post', 9);
	const Panel = getPlugin('spacepress-admin-content-fields').render;
	function Editor() {
		useRedirectOnSave('post', '9', entityEditorPath);
		return <Panel />;
	}
	const { rerender } = render(<Editor />);
	const kicker = await screen.findByRole('textbox', { name: 'Kicker' });
	expect(kicker).toHaveValue('Notes');
	expect(screen.queryByText('Private')).toBeNull();
	expect(select(editorStore).isEditedPostDirty()).toBe(false);
	fireEvent.change(kicker, { target: { value: 'News' } });
	const config = screen.getByRole('textbox', { name: 'Config' });
	fireEvent.change(config, { target: { value: '{' } });
	expect(select(editorStore).isPostSavingLocked()).toBe(true);
	expect(select(editorStore).isPostAutosavingLocked()).toBe(true);
	fireEvent.change(config, { target: { value: '{"badge":false}' } });
	expect(select(editorStore).isPostSavingLocked()).toBe(false);
	expect(select(editorStore).isPostAutosavingLocked()).toBe(false);
	expect(select(coreStore).getEntityRecordEdits(...entity).meta)
		.toEqual({ kicker: 'News', config: { badge: false } });

	// Switching status in the editor cannot redirect before REST accepts the first save.
	await act(async () => { await core.editEntityRecord(...entity, { status: 'draft' }); });
	expect(mockPath).toBe('/types/post/new');
	expect(kicker).toBeEnabled();
	await act(async () => {
		core.receiveEntityRecords('postType', 'post', { id: 9, status: 'draft', meta: { kicker: 'News', private: 'Saved' } });
	});
	expect(mockPath).toBe('/collections/articles/9');
	rerender(<Editor />);
	expect(await screen.findByRole('textbox', { name: 'Kicker' })).toBeDisabled();
	expect(screen.getByRole('textbox', { name: 'Private' })).toHaveValue('Saved');
});
