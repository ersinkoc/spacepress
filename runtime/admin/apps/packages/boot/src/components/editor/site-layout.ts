// The real title and block list stay in Gutenberg's React tree. Render the
// layout around them as inert siblings. No app script, link, form or embed
// should run inside the authenticated editing document.
const tags = new Set( (
	'header footer main nav aside article section div span p a ul ol li h1 h2 h3 h4 h5 h6 ' +
	'strong em small b i time figure figcaption picture img hr br address blockquote'
).split( ' ' ) );

// The site's wordmark can be a vector. Copy geometry only, never references,
// embedded HTML, animations, event attributes or external paint servers.
function logo( doc: Document, source: Element ) {
	const ns = 'http://www.w3.org/2000/svg';
	const svg = doc.createElementNS( ns, 'svg' );
	svg.setAttribute( 'aria-hidden', 'true' );
	for ( const key of [ 'viewBox', 'width', 'height', 'class' ] ) {
		const value = source.getAttribute( key );
		if ( value ) svg.setAttribute( key, value );
	}
	svg.setAttribute( 'fill', source.getAttribute( 'fill' ) === 'none' ? 'none' : 'currentColor' );
	for ( const child of source.children ) {
		if ( child.localName !== 'path' ) continue;
		const path = doc.createElementNS( ns, 'path' );
		path.setAttribute( 'd', child.getAttribute( 'd' ) ?? '' );
		if ( child.getAttribute( 'fill-rule' ) === 'evenodd' ) path.setAttribute( 'fill-rule', 'evenodd' );
		svg.append( path );
	}
	return svg;
}

export function localImage( src: unknown ) {
	if ( typeof src !== 'string' || ! src || ! URL.canParse( src, window.location.origin ) ) return null;
	const url = new URL( src, window.location.origin );
	return url.origin === window.location.origin && /^https?:$/.test( url.protocol ) ? url.href : null;
}

function copy( doc: Document, node: Node ): Node | null {
	if ( node.nodeType === Node.TEXT_NODE ) return doc.createTextNode( node.textContent ?? '' );
	if ( node.nodeType !== Node.ELEMENT_NODE ) return null;
	const source = node as Element;
	const tag = source.localName;
	if ( tag === 'svg' ) return logo( doc, source );
	if ( ! tags.has( tag ) ) return null;
	const element = doc.createElement( tag );
	element.className = source.getAttribute( 'class' ) ?? '';
	if ( tag === 'img' ) {
		const src = localImage( source.getAttribute( 'src' ) );
		if ( ! src && ! source.hasAttribute( 'data-sp-image-field' ) ) return null;
		if ( src ) element.setAttribute( 'src', src );
		else element.hidden = true;
		for ( const key of [ 'alt', 'width', 'height' ] ) {
			const value = source.getAttribute( key );
			if ( value ) element.setAttribute( key, value );
		}
	}
	if ( tag === 'h1' && source.hasAttribute( 'data-sp-title' ) ) element.dataset.spTitle = '';
	const field = source.getAttribute( 'data-sp-image-field' );
	if ( field && ( tag === 'img' || ( tag === 'div' && source.hasAttribute( 'hidden' ) ) ) ) {
		element.dataset.spImageField = field;
		if ( tag === 'div' ) element.hidden = true;
	}
	for ( const child of Array.from( source.childNodes ) ) {
		const clone = copy( doc, child );
		if ( clone ) element.append( clone );
	}
	return element;
}

// Gutenberg keeps ownership of the title, its selection and undo history.
// Split the inert header at the marker instead of copying a second title.
function placeTitle( body: HTMLElement, start: HTMLElement ) {
	const markers = start.querySelectorAll< HTMLElement >( 'h1[data-sp-title]' );
	if ( markers.length !== 1 ) return;
	const marker = markers[ 0 ];
	const tail = body.ownerDocument.createRange();
	tail.selectNodeContents( start );
	tail.setStartAfter( marker );
	const middle = body.ownerDocument.createElement( 'div' );
	middle.dataset.spLayout = 'middle';
	body.dataset.spPostLayout = '';
	middle.style.display = 'contents';
	middle.inert = true;
	middle.append( tail.extractContents() );
	marker.remove();
	start.after( middle );
	let current: HTMLElement | null = null;
	let added: string[] = [];
	// RichText rewrites the same heading's class attribute on focus and blur.
	// Observe just that heading and leave its selection and native classes intact.
	function styleTitle() {
		if ( ! current ) return;
		for ( const token of added ) {
			if ( ! current.classList.contains( token ) ) current.classList.add( token );
		}
	}
	const classes = new MutationObserver( styleTitle );
	function place() {
		if ( current?.isConnected && middle.isConnected ) return;
		const title = body.querySelector< HTMLElement >( '.editor-visual-editor__post-title-wrapper > h1' );
		if ( ! title ) return;
		if ( current !== title ) {
			classes.disconnect();
			current?.classList.remove( ...added );
			current = title;
			added = Array.from( marker.classList ).filter( ( token ) => ! title.classList.contains( token ) );
			styleTitle();
			classes.observe( title, { attributeFilter: [ 'class' ] } );
		}
		title.parentElement?.after( middle );
	}
	// The editor can remount its title after the iframe ref attaches.
	const observer = new MutationObserver( place );
	observer.observe( body, { childList: true, subtree: true } );
	place();
	return {
		middle,
		dispose() {
			observer.disconnect();
			classes.disconnect();
			current?.classList.remove( ...added );
			delete body.dataset.spPostLayout;
			middle.remove();
		},
	};
}

export type ImageFields = Record< string, 'media' | 'group' >;

export type ImageSlot = {
	kind: 'media' | 'group';
	target: HTMLElement;
	field: string;
	original: { src: string | null; alt: string; className: string };
};

type LayoutImages = { fields: ImageFields; mount: ( slots: ImageSlot[] ) => void };

// Only project controls into the sanitized layout. Markers in author-written
// block HTML are never inspected. Keep every other sibling inert.
function imageSlots( groups: HTMLElement[], fields: ImageFields ) {
	const slots: ImageSlot[] = [];
	for ( const group of groups ) {
		const active = new Set< Element >();
		for ( const node of group.querySelectorAll< HTMLElement >( '[data-sp-image-field]' ) ) {
			const field = node.dataset.spImageField;
			if ( ! field || ! Object.hasOwn( fields, field ) ) continue;
			const target = node.ownerDocument.createElement( 'span' );
			target.style.display = 'contents';
			node.replaceWith( target );
			slots.push( { target, field, kind: fields[ field ], original: {
				src: node.getAttribute( 'src' ), alt: node.getAttribute( 'alt' ) ?? '', className: node.className,
			} } );
			for ( let part: HTMLElement | null = target; part; part = part.parentElement ) {
				active.add( part );
				if ( part === group ) break;
			}
		}
		if ( active.size ) group.inert = false;
		for ( const parent of active ) {
			for ( const child of parent.children ) {
				if ( ! active.has( child ) ) child.setAttribute( 'inert', '' );
			}
		}
	}
	return slots;
}

function mountSiteLayout( body: HTMLElement, html: string, component: boolean, images?: LayoutImages ) {
	const doc = body.ownerDocument;
	const template = doc.createElement( 'template' );
	template.innerHTML = html;
	const slots = template.content.querySelectorAll( '[data-sp-page-slot]' );
	if ( slots.length !== 1 ) return;
	const before: Node[] = [];
	const after: Node[] = [];
	const classes = new Set< string >( [ 'spacepress-app' ] );
	// Project the wrappers' classes onto the canvas. Moving React's title or
	// block list into a new parent would break selection, undo and unmounting.
	for ( let part: Element | null = slots[ 0 ]; part; part = part.parentElement ) {
		if ( part !== slots[ 0 ] ) part.classList.forEach( ( token ) => classes.add( token ) );
		for ( let node = part.previousSibling; node; node = node.previousSibling ) before.unshift( node );
		for ( let node = part.nextSibling; node; node = node.nextSibling ) after.push( node );
	}
	const added = Array.from( classes ).filter( ( token ) => ! body.classList.contains( token ) );
	body.classList.add( ...added );
	// The inserter preview needs the layout's selectors, without the page chrome.
	if ( component ) return () => body.classList.remove( ...added );
	const surround = ( nodes: Node[], position: 'before' | 'after' ) => {
		const group = doc.createElement( 'div' );
		group.dataset.spLayout = position;
		group.inert = true;
		group.style.display = 'contents';
		for ( const child of nodes ) {
			const clone = copy( doc, child );
			if ( clone ) group.append( clone );
		}
		return group;
	};
	const start = surround( before, 'before' );
	const end = surround( after, 'after' );
	body.prepend( start );
	body.append( end );
	const title = placeTitle( body, start );
	if ( images ) images.mount( imageSlots( title ? [ start, title.middle, end ] : [ start, end ], images.fields ) );
	return () => {
		title?.dispose();
		start.remove();
		end.remove();
		body.classList.remove( ...added );
	};
}

export function mountCanvasStyles( body: HTMLElement, layout: string | null | undefined, styles: string[], component = false, images?: LayoutImages ) {
	const canvas = attachCanvasStyles( body, styles );
	canvas?.render( layout, component, images );
	return canvas?.dispose;
}

// Saving a draft refreshes the layout in the same iframe. Keep its loaded
// stylesheets in place while replacing the byline, image controls and chrome.
export function attachCanvasStyles( body: HTMLElement, styles: string[] ) {
	const doc = body.ownerDocument;
	// App CSS can style the document canvas, never wp-admin itself.
	if ( doc === document ) return;
	// A bare header can be taller than the viewport when Gutenberg autofocuses
	// the new title. Project it only once its styles have loaded or failed.
	let unmount: ( () => void ) | undefined;
	let pending = styles.length;
	let project: ( () => void ) | undefined;
	function render( layout: string | null | undefined, component = false, images?: LayoutImages ) {
		project = () => {
			unmount?.();
			unmount = layout ? mountSiteLayout( body, layout, component, images ) : undefined;
		};
		if ( ! pending ) project();
	}
	function settled() {
		if ( --pending === 0 ) project?.();
	}
	const canvas = doc.createElement( 'style' );
	canvas.textContent = `
		[data-sp-layout] button[data-sp-image] {
			display: block; position: relative; width: 100%; color: inherit; background: none;
			padding: 0; border: 0; cursor: pointer; font: inherit;
		}
		[data-sp-layout] button[data-sp-image="replace"] { height: 100% }
		[data-sp-layout] button[data-sp-image="add"] { border: 1px dashed currentColor; padding: 1rem }
		[data-sp-layout] button[data-sp-image]:is(:focus-visible, :hover) {
			outline: 2px solid var(--wp-admin-theme-color, currentColor); outline-offset: -3px;
		}
		.is-root-container > :is(.sp-inline-block, .sp-react-island-block) { max-width: none }
		.is-root-container:not(.is-preview-mode) :is(.sp-inline-preview, .sp-react-island-canvas) [data-sp-edit] { cursor: text }
		.is-root-container:not(.is-preview-mode) :is(.sp-inline-preview, .sp-react-island-canvas) [data-sp-edit]:is(:focus-visible, :hover) {
			outline: 1px dashed currentColor;
			outline-offset: 3px;
		}
	`;
	doc.head.append( canvas );
	const sheets = styles.map( ( href ) => {
		const link = doc.createElement( 'link' );
		link.rel = 'stylesheet';
		link.href = href;
		link.onload = link.onerror = settled;
		doc.head.append( link );
		return link;
	} );
	function dispose() {
		unmount?.();
		canvas.remove();
		for ( const link of sheets ) {
			link.onload = link.onerror = null;
			link.remove();
		}
	}
	function matches( next: HTMLElement, urls: string[] ) {
		return next === body && urls.length === styles.length && urls.every( ( url, i ) => url === styles[ i ] );
	}
	return { matches, render, dispose };
}

// Revisions and BlockPreview mount their own canvases without a contentRef.
// Gutenberg's React portal creates the body after the iframe loads.
export function onCanvasLoad( root: HTMLElement, selector: string, apply: ( body: HTMLElement ) => ( () => void ) | undefined ) {
	let dispose: ( () => void ) | undefined;
	function attach() {
		const doc = root.querySelector< HTMLIFrameElement >( selector )?.contentDocument;
		dispose?.();
		dispose = undefined;
		if ( ! doc ) return;
		const observer = new MutationObserver( mount );
		function mount() {
			const body = doc?.querySelector< HTMLElement >( 'body.editor-styles-wrapper' );
			if ( ! body ) return;
			observer.disconnect();
			dispose = apply( body );
		}
		dispose = () => observer.disconnect();
		observer.observe( doc, { childList: true, subtree: true } );
		mount();
	}
	function loaded( event: Event ) {
		if ( event.target instanceof HTMLIFrameElement && event.target.matches( selector ) ) attach();
	}
	root.addEventListener( 'load', loaded, true );
	attach();
	return () => {
		root.removeEventListener( 'load', loaded, true );
		dispose?.();
	};
}
