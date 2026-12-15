import clsx from 'clsx';
import { IconButton } from '@wordpress/ui';
import { arrowLeft, external, search } from '@wordpress/icons';
import { reportEditor, requestNavigation, useNavigationHost } from '../../host-navigation';
import { lazy, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useNavigate, useLinkProps } from '@wordpress/route';
import { unlock, SiteIconBackButton } from '@spacepress-admin/admin-toolkit';
import { store as coreStore } from '@wordpress/core-data';
import { select, useDispatch, useSelect } from '@wordpress/data';
import { PluginMoreMenuItem, store as editorStore, privateApis as editorPrivateApis } from '@wordpress/editor';
import { __ } from '@wordpress/i18n';
import { addFilter, removeFilter } from '@wordpress/hooks';
import { useMediaQuery, useMergeRefs, useRefEffect, usePrevious } from '@wordpress/compose';
import '../media-modal';
import './content-fields-panel';
import './field-binding-revision';
import { LayoutImage } from './layout-images';
import { PageNavigation, usePageCanvas } from './page-canvas';
import { InteractExit, useCanvasMode } from './canvas-mode';
import './style.scss';
import { useNavigateToEntity } from './use-navigate-to-entity';
import useIconLabelsPreference from './use-icon-labels-preference';
import { useRedirectOnSave } from './use-redirect-on-save';

/* eslint-disable @typescript-eslint/no-unsafe-assignment -- unlock() returns untyped private APIs */
const { Editor, FullscreenMode, BackButton, PreferencesModal } =
	unlock( editorPrivateApis );
/* eslint-enable @typescript-eslint/no-unsafe-assignment */

type SiteEditorProps = {
	settings: Record< string, unknown >;
	postType: string;
	postId: string;
	templateId?: string;
	isPreview?: boolean;
	editLink?: string | null;
};

function PublishedLink() {
	const { permalink, label } = useSelect( ( select ) => {
		const editor = select( editorStore );
		const type = select( coreStore ).getPostType( editor.getCurrentPostType() );
		return {
			permalink: type && editor.isCurrentPostPublished() && editor.getPermalink(),
			label: type?.labels?.view_item,
		};
	}, [] );
	if ( ! permalink ) return null;
	const link = { href: permalink, target: '_blank', rel: 'noopener noreferrer' };
	return (
		<PluginMoreMenuItem icon={ external } { ...link }>
			{ label || __( 'View post', 'spacepress-admin' ) }
		</PluginMoreMenuItem>
	);
}

function EditorNavigation( { to }: { to: string } ) {
	const host = useNavigationHost();
	const showPublishedLink = useMediaQuery(
		host?.compact ? '(max-width: 600px)' : '(max-width: 360px)'
	);
	useEffect( () => {
		if ( ! host ) return;
		reportEditor( true );
		return () => reportEditor( false );
	}, [ host ] );

	// The narrow toolbar moves the permalink into Options even without a host.
	if ( ! host?.compact ) {
		return (
			<>
				{ ! host && <SiteIconBackButton to={ to } /> }
				{ showPublishedLink && <PublishedLink /> }
			</>
		);
	}
	return (
		<nav className="spacepress-editor-navigation" aria-label={ __( 'Dashboard', 'spacepress-admin' ) }>
			<IconButton
				variant="minimal"
				tone="neutral"
				icon={ arrowLeft }
				label={ __( 'Go back', 'spacepress-admin' ) }
				onClick={ () => requestNavigation( 'admin' ) }
			/>
			<PluginMoreMenuItem icon={ search } onClick={ () => requestNavigation( 'palette' ) }>
				{ __( 'Search', 'spacepress-admin' ) }
			</PluginMoreMenuItem>
			{ showPublishedLink && <PublishedLink /> }
		</nav>
	);
}

function backPath( postType: string, postId: string, editLink: string ) {
	if ( postType === 'wp_template_part' ) {
		return postId.endsWith( '//header' ) ? '/design/navigation/list' : '/';
	}
	if ( postType === 'wp_navigation' ) return '/design/navigation/list';
	if ( editLink.startsWith( '/types/' ) ) return `/types/${ encodeURIComponent( postType ) }`;
	return editLink.slice( 0, editLink.lastIndexOf( '/' ) ) || '/';
}

function SiteEditor( {
	settings,
	postType,
	postId,
	templateId,
	isPreview = false,
	editLink: requestedEditLink,
	entityEditorPath,
}: SiteEditorProps & {
	entityEditorPath: ( postType: string, postId: string ) => string;
} ) {
	const editLink = requestedEditLink ?? entityEditorPath(postType, postId);
	useIconLabelsPreference();
	useRedirectOnSave( postType, postId, entityEditorPath );
	const navigate = useNavigate();
	const iframeBodyRef = useRef< HTMLElement >();
	const inertRef = useRefEffect(
		( element: HTMLElement ) => {
			// We want the iframe contents to be scrollable, so we can't make
			// the iframe itself inert. This also means that clicks will be
			// captured by the iframe, inside the iframe instead of on the
			// button element.
			element.inert = true;
			function onClick() {
				if (requestedEditLink !== null) void navigate( { to: editLink } );
			}
			element.parentElement?.addEventListener( 'click', onClick );
			return () => {
				element.parentElement?.removeEventListener( 'click', onClick );
				element.inert = false;
			};
		},
		[ navigate, editLink, requestedEditLink ]
	);
	const { page, site, images, body, setBody, deck, styleRef, focusRef, revisionsRef, styled, setStyled } = usePageCanvas( postType, postId, isPreview );
	const canvas = useCanvasMode( body, postType, postId, isPreview );
	const contentRef = useMergeRefs( [
		styleRef,
		focusRef,
		isPreview ? inertRef : null,
		iframeBodyRef,
		setBody,
	] );
	const linkRef = useRef< HTMLAnchorElement >( null );
	const linkProps = useLinkProps( { to: editLink } );
	const previousIsPreview = usePrevious( isPreview ) ?? isPreview;
	// Move focus to the iframe manually when the link is used.
	useEffect( () => {
		if ( isPreview !== previousIsPreview ) {
			if ( ! isPreview ) {
				iframeBodyRef.current?.focus();
			} else {
				linkRef.current?.focus();
			}
		}
	}, [ isPreview, previousIsPreview ] );

	const navigationEditorSettings = useNavigateToEntity(
		{
			postType,
			postId,
		},
		isPreview,
		entityEditorPath
	);
	// Keep layout previews and saved template URLs working. Content editors
	// should only edit the document, including when a block theme is active.
	const contentOnly = Boolean( postType && postId && ! isPreview && postType !== 'wp_template' );
	// WordPress 7.1's inspector reads the user separately and falls back to
	// “(No author)” on a denied profile. Newer Gutenberg reads the embed.
	useLayoutEffect( () => {
		if ( ! contentOnly ) return;
		const namespace = 'spacepress-admin/saved-author';
		addFilter( 'i18n.gettext_default', namespace, ( translated: string, text: string ) => {
			if ( text !== '(No author)' ) return translated;
			const editor = select( editorStore );
			const post: {
				id?: number;
				author?: number;
				_embedded?: { author?: { code?: string; name?: string }[] };
			} = editor.getCurrentPost();
			if ( String( post?.id ) !== postId || ! post.author || post.author !== editor.getEditedPostAttribute( 'author' ) ) {
				return translated;
			}
			const embedded = post._embedded?.author?.[ 0 ];
			return embedded?.code === 'rest_user_cannot_view' && embedded.name ? embedded.name : translated;
		} );
		return () => { removeFilter( 'i18n.gettext_default', namespace ); };
	}, [ contentOnly, postId ] );
	// A retained preview can still be rendering template blocks. With no
	// template to load, core waits instead of applying the saved mode again.
	const needsPostMode = useSelect(
		( select ) => contentOnly && select( editorStore ).getRenderingMode() === 'template-locked',
		[ contentOnly ]
	);
	const { setRenderingMode } = useDispatch( editorStore );
	useLayoutEffect( () => {
		if ( needsPostMode ) void setRenderingMode( 'post-only' );
	}, [ needsPostMode, setRenderingMode ] );
	const allEditorSettings = useMemo( () => {
		return {
			...settings,
			...navigationEditorSettings,
			...( contentOnly && {
				supportsTemplateMode: false,
				availableTemplates: {},
				defaultRenderingMode: 'post-only',
			} ),
			// Gutenberg merges settings between renders, so explicitly restore
			// the document's own permissions when leaving Content.
			templateLock: canvas.mode === 'content' && settings.templateLock !== 'contentOnly' ? 'all' : settings.templateLock,
			canLockBlocks: canvas.mode === 'content' ? false : settings.canLockBlocks ?? true,
			codeEditingEnabled: canvas.mode === 'content' ? false : settings.codeEditingEnabled ?? true,
			isPreviewMode: isPreview || canvas.mode === 'interact',
		};
	}, [ settings, isPreview, contentOnly, navigationEditorSettings, canvas.mode ] );

	if ( ! postType || ! postId ) {
		return null;
	}
	return (
		<div ref={ revisionsRef } className="spacepress-admin-site-editor">
			<Editor
				postType={ postType }
				postId={ postId }
				templateId={ contentOnly ? undefined : templateId }
				settings={ allEditorSettings }
				styles={ settings.styles }
				forceDisableBlockTools={ isPreview }
				contentRef={ contentRef }
				iframeProps={ { tabIndex: isPreview ? -1 : 0 } }
			>
				{ ! isPreview && (
					<BackButton>
						<PageNavigation canvas={ canvas } page={ page } site={ site } body={ body } deck={ deck } styled={ styled } setStyled={ setStyled }>
							<EditorNavigation to={ backPath( postType, postId, editLink ) } />
						</PageNavigation>
					</BackButton>
				) }
				{ site && images.map( ( slot, index ) => (
					<LayoutImage key={ postId + ':' + index } postId={ postId } postType={ postType }
						slot={ slot } interact={ canvas.mode === 'interact' } />
				) ) }
				<PreferencesModal />
			</Editor>
			{ canvas.mode === 'interact' && <InteractExit body={ body } exit={ canvas.exit } /> }
			<FullscreenMode isActive={ ! isPreview } />
			{ isPreview && requestedEditLink !== null && (
				<a
					{ ...linkProps }
					className={ clsx(
						'spacepress-admin-site-editor__hyperlink',
						linkProps.className
					) }
					aria-label={ __( 'Edit', 'spacepress-admin' ) }
					ref={ linkRef }
				/>
			) }
		</div>
	);
}

const LazySiteEditor = lazy( async () => {
	const [ { withEditor, withStylesId }, { entityEditorPath } ] =
		await Promise.all( [
			import( '@spacepress-admin/lazy-editor' ),
			import( '@spacepress-admin/schema' ),
		] );
	function BoundSiteEditor( props: SiteEditorProps ) {
		return <SiteEditor { ...props } entityEditorPath={ entityEditorPath } />;
	}
	return { default: withStylesId( withEditor( BoundSiteEditor ) ) };
} );

export default LazySiteEditor;
