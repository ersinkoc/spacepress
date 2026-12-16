import { renderHook, waitFor } from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';
import { getCategories } from '@wordpress/blocks';
import { configureEditorAssets, loadEditorAssets, useEditorAssets } from './use-editor-assets';

let unavailable = false;
apiFetch.use( async ( { path } ) => {
	const url = new URL( path, 'https://example.test' );
	const id = url.searchParams.get( 'post' ) ?? 'default';
	if ( url.pathname === '/wp/v2/editor/settings' ) {
		return { blockCategories: [ { slug: id, title: id } ] };
	}
	if ( url.pathname !== '/wp/v2/editor/assets' || unavailable ) {
		throw new Error( 'Unavailable' );
	}
	return {
		scripts: { shared: { src: '' }, [ 'only-' + id ]: { src: '' } },
		inline_scripts: { before: { shared: '/* register */' }, after: {} },
	};
} );

it( 'activates categories per post and loads shared scripts only once across visits', async () => {
	await Promise.all( [ loadEditorAssets( 12 ), loadEditorAssets( 12 ) ] );
	expect( getCategories() ).toEqual( [ { slug: '12', title: '12' } ] );
	await Promise.all( [ loadEditorAssets(), loadEditorAssets( 18 ) ] );
	expect( getCategories() ).toEqual( [ { slug: '18', title: '18' } ] );
	await loadEditorAssets( 12 );
	expect( getCategories() ).toEqual( [ { slug: '12', title: '12' } ] );
	for ( const id of [ '12', '18', 'default' ] ) {
		expect( document.querySelectorAll( '#only-' + id + '-js' ) ).toHaveLength( 1 );
	}
	expect( document.querySelectorAll( '#shared-js' ) ).toHaveLength( 1 );
	expect( document.querySelectorAll( '#shared-before-js' ) ).toHaveLength( 1 );
} );

it( 'waits for categories to be restored when returning before the next post loads', async () => {
	const { result, rerender } = renderHook( useEditorAssets, { initialProps: 20 } );
	await waitFor( () => expect( result.current.isReady ).toBe( true ) );
	rerender( 21 );
	rerender( 20 );
	expect( result.current.isReady ).toBe( false );
	await waitFor( () => expect( result.current.isReady ).toBe( true ) );
	expect( getCategories() ).toEqual( [ { slug: '20', title: '20' } ] );
} );

it( 'retries a failed request for the same post', async () => {
	unavailable = true;
	await expect( loadEditorAssets( 37 ) ).rejects.toThrow();
	unavailable = false;
	await loadEditorAssets( 37 );
	expect( document.getElementById( 'only-37-js' ) ).toBeInTheDocument();
	expect( getCategories() ).toEqual( [ { slug: '37', title: '37' } ] );
} );

it( 'shares a host loader across posts and resets when the host changes', async () => {
	configureEditorAssets( async () => { document.title = 'First host'; } );
	await loadEditorAssets( 20 );
	expect( document.title ).toBe( 'First host' );
	document.title = 'Editing';
	await loadEditorAssets( 21 );
	expect( document.title ).toBe( 'Editing' );
	configureEditorAssets( async () => { document.title = 'Next host'; } );
	await loadEditorAssets( 21 );
	expect( document.title ).toBe( 'Next host' );
} );
