<?php
declare(strict_types=1);

require __DIR__ . '/wp.php';
require __DIR__ . '/harness.php';

$site = wpSite( 'editing', array( 'wpContent' => $argv[1] ) );
wp_set_current_user( 1 );
\SpacePress\db()->insert(
	'notes',
	array(
		'title'  => 'Private title',
		'slug'   => 'first',
		'status' => 'published',
	)
);
$note     = get_page_by_path( 'first', OBJECT, 'sp_notes' );
$ability  = wp_get_ability( 'journal/editing-describe' );
$describe = static function ( string $path ) use ( $ability ) {
	$result = $ability->execute( array( 'path' => $path ) );
	return is_wp_error( $result ) ? $result : json_decode( wp_json_encode( $result ), true );
};
$staff    = $describe( '/staff/contact' )['current'];
check( 'A permitted viewer can edit the guarded page', 0 < ( $staff['id'] ?? 0 ) && \SpacePress\Wp\ContentPages::pageId( '/staff/contact' ) === $staff['id'] );
$native = wp_insert_post(
	array(
		'post_type'   => 'page',
		'post_title'  => 'Independent',
		'post_status' => 'publish',
	)
);
eq( 'A native Page retains its editor beside app routes', $describe( '/independent/' )['current']['id'] ?? null, $native );
update_post_meta( $native, \SpacePress\Wp\ContentPages::META, '/staff/contact' );
eq( 'A backing Page cannot be edited by an alternate permalink', $describe( '/independent/' )['current'], null );
$site->actAs( 'editor' );
$record = static function ( string $method, array $fields = array() ) use ( $site, $note ): array {
	[ $status, , $body ] = \SpacePress\Wp\Facade::route( $site->plugin(), $method, '/notes/' . $note->ID, array( 'viewPath' => '1' ), wp_json_encode( $fields ) );
	eq( 'Record request succeeds', $status, 200 );
	return json_decode( $body, true );
};
[ , , $body ] = \SpacePress\Wp\Facade::route( $site->plugin(), 'GET', '/notes/' . $note->ID, array(), '' );
eq( 'Ordinary reads skip page discovery', isset( json_decode( $body, true )['viewPath'] ), false );
$published = $record( 'GET' );
eq( 'The editor gets the canonical URL path outside the fields', $published['viewPath'] ?? null, '/notes/first/' );
eq( 'The path is never a user field', isset( $published['data']['viewPath'] ), false );
eq( 'Saving a slug returns the new destination', $record( 'PATCH', array( 'slug' => 'river' ) )['viewPath'] ?? null, '/notes/river/' );
$unavailable = static function ( $url ) {
	if ( '/notes/river/' === $url ) {
		throw new RuntimeException( 'Cannot resolve the local page' );
	}
	return $url;
};
add_filter( 'user_trailingslashit', $unavailable );
$saved = $record( 'PATCH', array( 'title' => 'A new title' ) );
remove_filter( 'user_trailingslashit', $unavailable );
eq( 'An unavailable destination does not fail a committed write', array( $saved['data']['title'], isset( $saved['viewPath'] ) ), array( 'A new title', false ) );
eq( 'Unpublishing removes the destination', isset( $record( 'PATCH', array( 'status' => 'draft' ) )['viewPath'] ), false );
$record( 'PATCH', array( 'slug' => 'first', 'status' => 'published' ) );
$result = $describe( '/notes/first/' );
eq(
	'Canonical article opens its editor by ID',
	$result['current'],
	array(
		'kind'       => 'record',
		'id'         => $note->ID,
		'collection' => 'notes',
		'postType'   => 'sp_notes',
		'actions'    => array( 'edit' ),
	)
);
eq( 'A dependency on the article does not make the homepage editable', $describe( '/' )['current'], null );
$about = \SpacePress\Wp\ContentPages::pageId( 'id:company.about' );
check( 'The stored Markdown Page exists', is_int( $about ) && $about > 0 );
eq(
	'Markdown opens its stable Page',
	$describe( '/about' )['current'],
	array(
		'kind'       => 'record',
		'id'         => $about,
		'collection' => null,
		'postType'   => 'page',
		'actions'    => array( 'edit' ),
	)
);
eq( 'A guarded layout can withhold an editable Page', $describe( '/staff/contact' )['current'], null );
eq( 'Missing article stays unresolved', $describe( '/notes/missing' )['current'], null );
eq( 'A callback can hide a collection', in_array( 'restricted', array_column( $result['destinations'], 'id' ), true ), false );
eq( 'Editor may create notes', $result['destinations'][0]['actions'], array( 'read', 'create' ) );
eq( 'No extra authority in input', is_wp_error( $ability->execute( array( 'viewer' => 1 ) ) ), true );
eq( 'External URLs are rejected', is_wp_error( $describe( '//example.com' ) ), true );
$run = new WP_REST_Request( 'GET', '/wp-abilities/v1/abilities/journal/editing-describe/run' );
$run->set_query_params( array( 'input' => '{"path":"/notes/first"}' ) );
$answer = apply_filters( 'rest_post_dispatch', rest_do_request( $run ), rest_get_server(), $run );
eq( 'WordPress REST resolves the same record privately', array( $answer->get_status(), $answer->get_headers()['Cache-Control'] ?? null, json_decode( wp_json_encode( $answer->get_data() ), true )['current'] ?? null ), array( 200, 'private, no-store', $result['current'] ) );
// Installing the admin adds the native canvas without changing the existing public destinations.
require dirname( __DIR__, 2 ) . '/runtime/admin/lib/inplace.php';
$memo = wp_insert_post(
	array(
		'post_type'   => 'sp_memos',
		'post_title'  => 'Unpublished memo',
		'post_status' => 'draft',
		'post_author' => get_current_user_id(),
	)
);
update_post_meta( $memo, 'sp_internal', 'Restricted' );
$canvas = static fn () => \SpacePress\Wp\AppRouter::instance()->item_canvas( get_post( $memo ), 'memos' );
$layout = $canvas()['layout'] ?? '';
check( 'A custom collection gets its draft title and empty body slot', str_contains( $layout, '<h1>Unpublished memo</h1>' ) && str_contains( $layout, 'data-sp-page-slot' ) && ! str_contains( $layout, 'Page body' ) );
check( 'The layout still enforces field access and compound filters', str_contains( $layout, '<p>masked</p><p>unlisted</p>' ) );
eq( 'Opening the editor never assigns a slug', get_post( $memo )->post_name, '' );
eq( 'Missing URL fields never acquire public placeholders', \SpacePress\Wp\KindUrls::instance()->path( 'memos', get_post( $memo ) ), null );
eq( 'The temporary parameters do not become an editing destination', $describe( "/memos/sp-draft-$memo/sp-draft-$memo" )['current'], null );
wp_update_post( array( 'ID' => $memo, 'post_name' => 'new' ) );
eq( 'A more specific page owns the draft path', $canvas(), null );
wp_update_post( array( 'ID' => $memo, 'post_name' => 'safe' ) );
$site->actAs( 'admin' );
check( 'An authorized administrator can read the field in the same layout', str_contains( $canvas()['layout'] ?? '', '<p>Restricted</p>' ) );
$site->actAs( 'subscriber' );
eq( 'A subscriber has no draft canvas', $canvas(), null );
eq( 'No editor metadata for a reader', isset( $record( 'GET' )['viewPath'] ), false );
$result = $describe( '/notes/first' );
eq( 'A reader cannot edit the article', $result['current'], null );
eq( 'A reader cannot create notes', $result['destinations'][0]['actions'], array( 'read' ) );
$site->actAs( null );
eq( 'Anonymous discovery is refused', is_wp_error( $describe( '/about' ) ), true );
$site->actAs( 'editor' );
$uuid  = WP_Application_Passwords::get_user_application_passwords( get_current_user_id() )[0]['uuid'];
$scope = array(
	'write'     => false,
	'personal'  => false,
	'abilities' => array( 'journal/editing-describe', 'journal/notes-list' ),
);
eq( 'Scope the test editor to listing notes', \SpacePress\Wp\AgentScope::store( get_current_user_id(), $uuid, $scope ), true );
$GLOBALS['wp_rest_application_password_uuid'] = $uuid;
$limited                                      = $describe( '/notes/first' );
eq( 'A scoped editor sees only the allowed collection', array_column( $limited['destinations'], 'id' ), array( 'notes' ) );
eq( 'A read-only credential drops the editor’s create action', $limited['destinations'][0]['actions'], array( 'read' ) );
eq( 'A read-only credential drops the editor’s contextual action', $limited['current'], null );
finish( 'editing' );
