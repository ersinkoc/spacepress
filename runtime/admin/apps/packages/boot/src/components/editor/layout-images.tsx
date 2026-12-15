import { createPortal } from '@wordpress/element';
import { useRegistry, useSelect } from '@wordpress/data';
import { store as coreStore } from '@wordpress/core-data';
import { store as editorStore } from '@wordpress/editor';
import { __ } from '@wordpress/i18n';
import { MediaModal } from '../media-modal';
import { localImage, type ImageSlot } from './site-layout';

type Image = { src?: string; alt?: string; width?: number; height?: number };

function record( value: unknown ): value is Record< string, unknown > {
	return !! value && typeof value === 'object' && ! Array.isArray( value );
}

function image( value: unknown ): Image {
	if ( ! record( value ) ) return {};
	return {
		src: typeof value.src === 'string' ? value.src : undefined,
		alt: typeof value.alt === 'string' ? value.alt : undefined,
		width: typeof value.width === 'number' ? value.width : undefined,
		height: typeof value.height === 'number' ? value.height : undefined,
	};
}

function attachmentImage( media: unknown ) {
	if ( ! record( media ) ) return {};
	return image( { ...image( media.media_details ), src: media.source_url, alt: media.alt_text } );
}

type Props = { postType: string; postId: string; slot: ImageSlot; interact: boolean };

// The cached layout can outlive a save or a collaborative edit. Read the
// image from the same entity as the Fields panel, even after a style toggle.
export function LayoutImage( { postType, postId, slot, interact }: Props ) {
	const registry = useRegistry();
	const { field, kind, target, original } = slot;
	const { value, attachment, writable, loaded } = useSelect( ( select ) => {
		const core = select( coreStore );
		const base = core.getEntityRecord( 'postType', postType, postId );
		const pending = core.getEntityRecordEdits( 'postType', postType, postId )?.meta;
		const meta = base && 'meta' in base && record( base.meta ) ? base.meta : undefined;
		const value = pending && Object.hasOwn( pending, field ) ? pending[ field ] : meta?.[ field ];
		const attachment = kind === 'media' && typeof value === 'number' && value > 0
			? core.getEntityRecord( 'postType', 'attachment', value ) : null;
		return {
			loaded: !! meta, value, attachment,
			writable: !! meta && Object.hasOwn( meta, field ) &&
				core.canUser( 'update', { kind: 'postType', name: postType, id: postId } ) === true,
		};
	}, [ postType, postId, field, kind ] );
	const item = ! loaded ? image( original ) :
		kind === 'media' ? attachmentImage( attachment ) : image( value );
	const src = localImage( item.src );
	const picture = src && <img className={ original.className } src={ src } alt={ item.alt ?? '' }
		width={ item.width } height={ item.height } />;
	if ( ! writable || interact ) return createPortal( picture, target );
	return (
		<MediaModal allowedTypes={ [ 'image' ] }
			render={ ( { open } ) => createPortal(
				<button type="button" data-sp-image={ src ? 'replace' : 'add' } onClick={ open }
					aria-label={ src ? __( 'Replace image', 'spacepress-admin' ) : __( 'Add image', 'spacepress-admin' ) }>
					{ picture || __( 'Add image', 'spacepress-admin' ) }
				</button>, target
			) }
			onSelect={ ( selection ) => {
				const media = Array.isArray( selection ) ? selection[ 0 ] : selection;
				if ( ! media || media.media_type !== 'image' || ! localImage( media.url ) ) return;
				const editor = registry.select( editorStore );
				const core = registry.select( coreStore );
				if ( ! target.isConnected || editor.getCurrentPostType() !== postType ||
					String( editor.getCurrentPostId() ) !== postId ||
					core.canUser( 'update', { kind: 'postType', name: postType, id: postId } ) !== true ) return;
				const pending = core.getEntityRecordEdits( 'postType', postType, postId )?.meta;
				const { width, height } = image( media.media_details );
				const next = kind === 'media' ? media.id : { src: media.url, alt: media.alt ?? '',
					...( typeof width === 'number' && { width } ),
					...( typeof height === 'number' && { height } ) };
				void registry.dispatch( coreStore ).editEntityRecord( 'postType', postType, postId, {
					meta: { ...pending, [ field ]: next },
				} );
			} }
		/>
	);
}
