import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import apiFetch from '@wordpress/api-fetch';
import { attachCanvasStyles, mountCanvasStyles, onCanvasLoad, type ImageFields, type ImageSlot } from './site-layout';
import { BlockPlacement } from './block-placement';
import { SectionFocus } from './section-focus';
import { ModePicker, type useCanvasMode } from './canvas-mode';
import { ComponentLibrary } from './component-library';
import { RevisionVersions } from './revision-versions';
import { NewFromPage } from './new-from-page';
import { IconButton } from '@wordpress/ui';
import { arrowLeft, styles } from '@wordpress/icons';
import { PostLastRevision, store as editorStore } from '@wordpress/editor';
// @ts-expect-error - @wordpress/block-editor does not ship declarations.
import { store as blockStore } from '@wordpress/block-editor';
import { useDispatch, useSelect } from '@wordpress/data';
import { store as coreStore } from '@wordpress/core-data';
import { useRefEffect } from '@wordpress/compose';
import { __ } from '@wordpress/i18n';
import { store as adminStore } from '../../store';
import type { PageEditing } from '../../store/types';
import { isEmbedded } from '../../embed';
import { returnPath } from '../../return-link';

type SiteLayout = {
	imageFields?: ImageFields;
	versionId?: string | null;
	postId: string;
	postType: string;
	styles: string[];
	layout: string | null;
	canCopyPage: boolean;
};

// A server preview can grow by a full viewport. Wait for preceding previews
// before scrolling, and abandon the jump as soon as the user takes over.
function revealBlock(
	body: HTMLElement,
	find: () => HTMLElement | null,
	select?: ( node: HTMLElement ) => void,
	onCancel?: () => void
) {
	const observer = new MutationObserver( reveal );
	function reveal() {
		const node = find();
		if ( ! node ) return;
		for ( const spinner of body.querySelectorAll( '.sp-inline-block .components-spinner' ) ) {
			if ( node.contains( spinner ) || spinner.compareDocumentPosition( node ) & Node.DOCUMENT_POSITION_FOLLOWING ) return;
		}
		cleanup();
		select?.( node );
		node.scrollIntoView( { block: 'center' } );
	}
	function cancel() {
		cleanup();
		onCancel?.();
	}
	function cleanup() {
		observer.disconnect();
		body.removeEventListener( 'pointerdown', cancel );
		body.removeEventListener( 'keydown', cancel );
	}
	body.addEventListener( 'pointerdown', cancel );
	body.addEventListener( 'keydown', cancel );
	observer.observe( body, { childList: true, subtree: true } );
	reveal();
	return cleanup;
}

function revealAtIndex( body: HTMLElement, index: number ) {
	return revealBlock( body, () => body.querySelectorAll< HTMLElement >( '.is-root-container > [data-block]:not(.is-revision-removed)' )[ index ] ?? null );
}

export function usePageCanvas( postType: string, postId: string, preview: boolean ) {
	const target = useSelect( ( select ) => select( adminStore ).getDashboardContext().inplace, [] );
	const page = ! preview && target?.postType === postType && target.postId === postId ? target : null;
	const [ body, setBody ] = useState< HTMLElement | null >( null );
	const [ presentation, setPresentation ] = useState< PageEditing | null >( null );
	const [ styled, setStyled ] = useState( true );
	const [ resolved, setResolved ] = useState< SiteLayout | null >( null );
	const supported = ! preview && ! postType.startsWith( 'wp_' ) && /^[1-9][0-9]*$/.test( postId );
	// The same editor stays mounted after the first save. Refresh the layout
	// and field permissions only when the server confirms the new status or slug.
	const { status, slug } = useSelect( ( select ) => {
		const saved = supported && select( coreStore ).getEntityRecord( 'postType', postType, postId );
		return {
			status: saved && 'status' in saved ? saved.status : undefined,
			slug: saved && 'slug' in saved ? saved.slug : undefined,
		};
	}, [ supported, postType, postId ] );
	const site = supported && resolved?.postId === postId && resolved.postType === postType ? resolved : null;
	useEffect( () => {
		if ( ! supported ) return;
		const controller = new AbortController();
		void apiFetch< SiteLayout >( {
			path: '/spacepress-admin/v1/page-canvas/' + postId,
			signal: controller.signal,
		} ).then( ( value ) => {
			if ( ! controller.signal.aborted ) setResolved( value );
		} ).catch( () => {
			// A site can run a different runtime release. Keep the document editor available.
			if ( ! controller.signal.aborted ) setResolved( { postId, postType, styles: [], layout: null, canCopyPage: false } );
		} );
		return () => controller.abort();
	}, [ postId, postType, supported, status, slug ] );
	const focused = useRef< PageEditing | null >( null );
	const clientId = useSelect( ( select ) => {
		if ( page?.block == null || focused.current === page ) return null;
		const editor = select( editorStore );
		if ( editor.getCurrentPostType() !== postType || String( editor.getCurrentPostId() ) !== postId ) return null;
		return select( blockStore ).getBlockOrder()[ page.block ] ?? null;
	}, [ page, postType, postId ] );
	const { selectBlock } = useDispatch( blockStore );
	const [ images, setImages ] = useState< ImageSlot[] >( [] );
	const live = useRef< ReturnType< typeof attachCanvasStyles > >( undefined );
	useLayoutEffect( () => {
		setImages( [] );
		if ( ! body || ! styled || ( ! site && ! page ) ) {
			live.current?.dispose();
			live.current = undefined;
			return;
		}
		const styles = site?.styles.length ? site.styles : page?.styles ?? [];
		if ( ! live.current?.matches( body, styles ) ) {
			live.current?.dispose();
			live.current = attachCanvasStyles( body, styles );
		}
		live.current?.render( site?.layout, false, site?.imageFields ? { fields: site.imageFields, mount: setImages } : undefined );
	}, [ body, page, site, styled ] );
	const revisionBlock = useRef< number | null >( null );
	const lastSelection = useRef< number | null >( null );
	const styleRef = useRefEffect( ( body: HTMLElement ) => {
		return () => {
			live.current?.dispose();
			live.current = undefined;
			const blocks = Array.from( body.querySelectorAll( '.is-root-container > [data-block]' ) );
			const index = blocks.findIndex( ( block ) => block.matches( '.is-selected, .has-child-selected' ) );
			lastSelection.current = index < 0 ? null : index;
		};
	}, [] );
	const revisionsRef = useRefEffect( ( root: HTMLElement ) => {
		if ( ! site && ! page ) return;
		return onCanvasLoad( root, '.editor-revisions-canvas__content iframe[name="editor-canvas"]', ( body ) => {
			const unmount = styled ? mountCanvasStyles( body, site?.layout, site?.styles.length ? site.styles : page?.styles ?? [] ) : undefined;
			const index = lastSelection.current ?? page?.block ?? null;
			revisionBlock.current = index;
			const cancel = index === null ? undefined : revealAtIndex( body, index );
			return () => { cancel?.(); unmount?.(); };
		} );
	}, [ styled, page, site ] );
	const focusRef = useRefEffect( ( body: HTMLElement ) => {
		const index = revisionBlock.current;
		if ( index != null ) {
			revisionBlock.current = null;
			return revealAtIndex( body, index );
		}
		if ( page?.block == null || focused.current === page ) return;
		const consume = () => { focused.current = page; };
		return revealBlock(
			body,
			() => site && clientId ? body.querySelector< HTMLElement >( '[data-block="' + clientId + '"]' ) : null,
			( node ) => {
				// A block index alone also occurs on ordinary scrolling pages.
				if ( node.querySelector( ':scope > :is(.sp-inline-preview, .sp-react-island-canvas) > :is(.slide[data-slug], [aria-roledescription="slide"])' ) ) {
					setPresentation( page );
				}
				consume();
				void selectBlock( clientId, null );
			},
			consume
		);
	}, [ page, site, clientId, selectBlock ] );
	return { page, site, images, body, setBody, deck: presentation === page, styleRef, focusRef, revisionsRef, styled, setStyled };
}

export function PageNavigation( { page, site, styled, setStyled, body, deck, canvas, children }: {
	canvas: ReturnType< typeof useCanvasMode >;
	body: HTMLElement | null;
	deck: boolean;
	page: PageEditing | null;
	site: SiteLayout | null;
	children: ReactNode;
	styled: boolean;
	setStyled: ( value: boolean ) => void;
} ) {
	function leave() {
		if ( isEmbedded() && window.parent !== window ) {
			window.parent.postMessage( { type: 'spacepress:close-editor' }, window.location.origin );
		} else {
			try {
				window.sessionStorage.setItem( 'spacepress:back-to-page', '1' );
			} catch {
				// The hosting bar can restore scroll only if this tab permits storage.
			}
			window.location.assign( returnPath() ?? '/' );
		}
	}
	return (
		<nav className="spacepress-page-navigation" data-sp-page-exit={ page ? '' : undefined } aria-label={ __( 'Page editing', 'spacepress-admin' ) }>
			{ page ? (
				<IconButton variant="minimal" tone="neutral" icon={ arrowLeft }
					label={ __( 'Back to page', 'spacepress-admin' ) } onClick={ leave } />
			) : children }
			{ body && <ModePicker { ...canvas } /> }
			{ ( site?.layout || site?.styles.length || page?.styles.length ) ? (
				<IconButton variant="minimal" tone="neutral" icon={ styles }
					label={ __( 'Use page styles', 'spacepress-admin' ) }
					aria-pressed={ styled } onClick={ () => setStyled( ! styled ) } />
			) : null }
			{ page && body && <SectionFocus key={ page.postId } body={ body } deck={ deck }
				initial={ page.block } design={ canvas.mode === 'design' } /> }
			{ canvas.mode === 'design' && <>
				{ body && <ComponentLibrary layout={ site?.layout } styles={ site?.styles.length ? site.styles : page?.styles ?? [] } /> }
				<BlockPlacement />
			</> }
			{ site?.canCopyPage && <NewFromPage postId={ site.postId } postType={ site.postType } /> }
			{ site?.versionId && <RevisionVersions key={ site.postId } postId={ site.postId } current={ site.versionId } /> }
			{ page?.history && <PostLastRevision /> }
		</nav>
	);
}
