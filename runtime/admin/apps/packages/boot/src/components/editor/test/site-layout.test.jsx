import { waitFor } from '@testing-library/react';
import { attachCanvasStyles, mountCanvasStyles } from '../site-layout';

it( 'activates only permitted layout images and leaves the title and article in Gutenberg', async () => {
	const frame = document.createElement( 'iframe' );
	document.body.append( frame );
	const { body } = frame.contentDocument;
	body.innerHTML = `
		<div class="editor-visual-editor__post-title-wrapper"><h1 class="native">Draft title</h1></div>
		<main><div hidden data-sp-image-field="cover"></div>Article</main>`;
	const title = body.querySelector( 'h1' );
	const layout = `
		<nav><a href="/news"><svg viewBox="0 0 20 20" onload="bad()">
			<path d="M1 1L2 2" fill="url(/paint)" /><use href="/icons.svg#logo" />
		</svg>News</a></nav>
		<header><h1 data-sp-title class="headline">Saved title</h1><time>Today</time></header>
		<div><div hidden data-sp-image-field="cover"></div><div hidden data-sp-image-field="private"></div></div>
		<div data-sp-page-slot></div><footer>Footer</footer>`;
	let targets;
	const undo = mountCanvasStyles( body, layout, [], false, {
		fields: { cover: 'media' }, mount: ( slots ) => { targets = slots; },
	} );
	expect( body ).toHaveAttribute( 'data-sp-post-layout' );
	expect( body.querySelector( '[data-sp-layout="middle"] time' ) ).toHaveTextContent( 'Today' );
	expect( body.querySelectorAll( 'h1' ) ).toHaveLength( 1 );
	expect( title ).toHaveTextContent( 'Draft title' );
	expect( title ).toHaveClass( 'native', 'headline' );
	title.className = 'native is-selected';
	await waitFor( () => expect( title ).toHaveClass( 'native', 'is-selected', 'headline' ) );
	expect( body.querySelectorAll( 'svg path' ) ).toHaveLength( 1 );
	expect( body.querySelector( '[href], [onload], use, path[fill]' ) ).toBeNull();
	expect( targets ).toHaveLength( 1 );
	expect( targets[ 0 ].target.closest( '[inert]' ) ).toBeNull();
	expect( body.querySelector( '[data-sp-image-field="private"]' ) ).toHaveAttribute( 'inert' );
	expect( body.querySelector( 'main [data-sp-image-field]' ) ).toHaveAttribute( 'hidden' );
	undo();
	expect( body ).not.toHaveAttribute( 'data-sp-post-layout' );
	expect( title ).toHaveClass( 'native' );
	expect( title ).not.toHaveClass( 'headline' );
	expect( body.querySelector( '[data-sp-layout]' ) ).toBeNull();
	expect( body.querySelector( 'main' ) ).toHaveTextContent( 'Article' );
	frame.remove();
} );

it( 'keeps unstyled chrome out of the autofocus path and cancels pending layouts', () => {
	const frame = document.createElement( 'iframe' );
	document.body.append( frame );
	const { body, head } = frame.contentDocument;
	const layout = '<nav>Navigation</nav><div data-sp-page-slot></div>';
	const dispose = mountCanvasStyles( body, layout, [ '/main.css', '/missing.css' ] );
	const [ main, missing ] = head.querySelectorAll( 'link' );
	main.dispatchEvent( new Event( 'load' ) );
	expect( body.querySelector( 'nav' ) ).toBeNull();
	missing.dispatchEvent( new Event( 'error' ) );
	expect( body.querySelector( 'nav' ) ).toHaveTextContent( 'Navigation' );
	dispose();
	const cancel = mountCanvasStyles( body, layout, [ '/late.css' ] );
	const late = head.querySelector( 'link' );
	cancel();
	late.dispatchEvent( new Event( 'load' ) );
	expect( body.querySelector( 'nav' ) ).toBeNull();
	frame.remove();
} );

it( 'refreshes the saved byline without reloading styles or losing the title', () => {
	const frame = document.createElement( 'iframe' );
	document.body.append( frame );
	const { body, head } = frame.contentDocument;
	body.innerHTML = '<div class="editor-visual-editor__post-title-wrapper"><h1>My title</h1></div>';
	const layout = ( byline ) => `<header><h1 data-sp-title class="headline"></h1><p>${ byline }</p></header><div data-sp-page-slot></div>`;
	const canvas = attachCanvasStyles( body, [ '/main.css' ] );
	canvas.render( layout( 'New' ) );
	const sheet = head.querySelector( 'link' );
	sheet.dispatchEvent( new Event( 'load' ) );
	const title = body.querySelector( 'h1' );
	expect( body.querySelector( 'p' ) ).toHaveTextContent( 'New' );
	canvas.render( layout( 'Saved' ) );
	expect( head.querySelector( 'link' ) ).toBe( sheet );
	expect( body.querySelector( 'h1' ) ).toBe( title );
	expect( title ).toHaveClass( 'headline' );
	expect( body.querySelector( 'p' ) ).toHaveTextContent( 'Saved' );
	canvas.dispose();
	expect( head.querySelector( 'link' ) ).toBeNull();
	frame.remove();
} );
