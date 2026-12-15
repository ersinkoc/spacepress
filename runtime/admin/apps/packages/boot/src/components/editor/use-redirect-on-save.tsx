import { useEffect, useRef } from 'react';
import { useNavigate } from '@wordpress/route';
import { useSelect } from '@wordpress/data';
import { store as coreStore } from '@wordpress/core-data';

/**
 * Hook that redirects to the edit URL when a new post is saved for the first time.
 *
 * When a post is created from a collection's "new" route, it starts with status 'auto-draft'.
 * After the user saves it (as draft or publishes it), we need to update the URL
 * to its /collections/$collection/$id route.
 *
 * @param postType The post type being edited
 * @param postId   The post ID being edited
 */
export function useRedirectOnSave(
	postType: string,
	postId: string,
	entityEditorPath: ( postType: string, postId: string ) => string
) {
	const navigate = useNavigate();
	const newRecord = useRef< string | null >( null );

	const postStatus = useSelect(
		( select ) => {
			const post = select( coreStore ).getEntityRecord(
				'postType',
				postType,
				postId
			);
			if ( ! post || ! ( 'status' in post ) ) {
				return null;
			}
			return String( post.status );
		},
		[ postType, postId ]
	);

	useEffect( () => {
		// A pending status change can still fail validation. Wait for the
		// server to save this auto-draft before navigating to its edit route.
		const key = postType + '/' + postId;
		if ( postStatus === 'auto-draft' ) {
			newRecord.current = key;
		} else if ( postStatus && newRecord.current === key ) {
			newRecord.current = null;
			navigate( {
				to: entityEditorPath( postType, postId ),
				replace: true,
			} );
		}
	}, [ postStatus, postType, postId, navigate, entityEditorPath ] );
}
