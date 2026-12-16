import { notFound } from '@wordpress/route';
import { store as coreStore } from '@wordpress/core-data';
import { resolveSelect } from '@wordpress/data';
import { MediaEditor } from './media-editor';

export const route = {
	canvas: ( { params }: { params: { id: string } } ) => ( {
		postType: 'attachment',
		postId: params.id,
		component: MediaEditor,
	} ),
	beforeLoad: async () => {
		const attachment = await resolveSelect( coreStore ).getPostType( 'attachment' );
		if ( ! attachment?.visibility?.show_ui ) {
			throw notFound();
		}
	},
};
