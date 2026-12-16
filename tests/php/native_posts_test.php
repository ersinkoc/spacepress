<?php

declare(strict_types=1);

/*
 * WordPress's own posts in an app (`wp.posts.extend()`, `wp.posts.clone()`), in-process
 * (tests/php/wp.php), on tests/fixtures/native-posts as `spacepress build` emits it
 * (tests/compiler.rs `native_posts_run_on_wordpress` builds it and runs this):
 *
 * - a post written in WordPress (wp_insert_post, as the editor does) is a row of the app's `posts`:
 *   title, slug, content, excerpt, status, publishedAt from the post itself, fields from post meta;
 * - the app's writes land in core's `post` type, and core's revisions record them;
 * - each post's URL is the kind's `url`, through core's `post_link`;
 * - core's capabilities still decide (a subscriber can't write a post, an author can't edit another's),
 *   and the app's rules narrow them;
 * - comments are open on posts, through core's comment API;
 * - `wp.posts.clone()` is its own post type with the same fields.
 *
 *   php tests/php/native_posts_test.php <wp-content dir>
 */

require __DIR__ . '/wp.php';
require __DIR__ . '/harness.php';

$wp = wpSite(
	'native-posts',
	array(
		'wpContent' => $argv[1],
		'users'     => array(
			'ed'    => 'editor',
			'alice' => 'author',
			'bob'   => 'author',
			'sub'   => 'subscriber',
			'writer' => 'subscriber',
			'peer' => 'subscriber',
		),
	)
);
$db = \SpacePress\db();

/** A request to the facade (`/wp-json/spacepress/v1`), where the staged-version routes live: [status, data or problem]. */
function facade( string $method, string $path, mixed $body = null, ?string $as = null ): array {
	global $wp;
	$wp->actAs( $as );
	try {
		[$code, , $out] = \SpacePress\Wp\Facade::route( \SpacePress\Wp\Plugin::instance(), $method, $path, array(), null === $body ? '' : (string) json_encode( $body ) );
		$json           = json_decode( (string) $out, true );

		return array( $code, $json['data'] ?? $json );
	} catch ( \SpacePress\HttpError | \SpacePress\JsError $e ) {
		return array( \SpacePress\App::problem( $e )['status'], \SpacePress\App::problem( $e ) );
	} finally {
		wp_set_current_user( 0 );
	}
}

// Give a subscriber just this collection's WordPress capability. Their blog role stays unchanged.
$writer = get_userdata( $wp->userId( 'writer' ) );
$writer->add_cap( 'sp_contribute_guides' );
get_userdata( $wp->userId( 'peer' ) )->add_cap( 'sp_contribute_guides' );
$wp->actAs( 'writer' );
check( 'the Guides capability opens the editor without blog or publishing rights',
	current_user_can( 'edit_sp_guides' ) && ! current_user_can( 'publish_sp_guides' )
	&& ! current_user_can( 'edit_posts' ) && ! current_user_can( 'edit_sp_notes' ) && ! current_user_can( 'upload_files' ) );
$wp->actAs( null );
[$s, $me] = facade( 'GET', '/me', null, 'writer' );
check( 'the admin learns which collections accept my drafts', 200 === $s && array( 'guides' => $writer->ID ) === ( $me['contributions'] ?? null ), $me );
[$s, $me] = facade( 'GET', '/me', null, 'sub' );
check( 'no contribution controls without a grant', 200 === $s && ! isset( $me['contributions'] ), $me );
[$s, $guide] = $wp->call( 'POST', '/guides', array( 'title' => 'First guide', 'status' => 'draft' ), 'writer' );
check( 'the writer creates an owned draft', 201 === $s && $guide['author'] === $writer->ID && 'draft' === $guide['status'], array( $s, $guide ) );
$guide_id = (int) ( $guide['id'] ?? 0 );
eq( 'draft creation leaves the public address for the editor', get_post_field( 'post_name', $guide_id ), '' );
[$s] = $wp->call( 'PATCH', "/guides/$guide_id", array( 'slug' => 'private-title' ), 'writer' );
eq( 'a contributor cannot probe for existing slugs', $s, 403 );
foreach ( array( 'sub', 'alice' ) as $unassigned ) {
	[$s] = $wp->call( 'POST', '/guides', array( 'title' => 'Unassigned', 'status' => 'draft' ), $unassigned );
	eq( 'other accounts need the collection grant', $s, 403 );
}
[$s] = $wp->call( 'POST', '/guides', array( 'title' => 'Implicit publish' ), 'writer' );
eq( 'omitting the status cannot publish', $s, 403 );
[$s, $submitted] = facade( 'PATCH', "/guides/$guide_id", array( 'status' => 'pending' ), 'writer' );
check( 'WordPress and SpacePress agree on Pending Review', 200 === $s && 'pending' === $submitted['status'] && 'pending' === get_post_status( $guide_id ), array( $s, $submitted ) );
[$s, $peer_draft] = $wp->call( 'POST', '/guides', array( 'title' => 'Private draft', 'status' => 'draft' ), 'peer' );
eq( 'another writer can draft independently', $s, 201 );
[$s, $queue] = $wp->call( 'GET', '/guides', null, 'ed', array( 'status' => 'pending' ) );
check( 'the reviewer can filter pending submissions', 200 === $s && array( $guide_id ) === array_column( $queue, 'id' ), array( $s, $queue ) );
foreach ( array( null, 'peer', 'sub' ) as $other ) {
	[$s] = $wp->call( 'GET', "/guides/$guide_id", null, $other );
	eq( 'unpublished guides are private to the writer and reviewers', $s, 404 );
}
[$s] = $wp->call( 'PATCH', "/guides/$guide_id", array( 'title' => 'Taken over' ), 'peer' );
eq( 'another contributor cannot edit the guide', $s, 404 );
[$s, $original] = facade( 'GET', "/guides/$guide_id", null, 'ed' );
check( 'the review identifies the submitted revision', 200 === $s && isset( $original['_rev'] ), $original );
$wp->actAs( 'writer' );
$list = new WP_REST_Request( 'GET', '/wp/v2/sp_guides' );
$list->set_query_params( array( 'context' => 'view', 'author' => (string) $writer->ID, 'status' => 'draft,pending', 'orderby' => 'id', 'order' => 'desc' ) );
$response = rest_do_request( $list );
check( 'the admin lists my submissions', 200 === $response->get_status() && array( $guide_id ) === array_column( $response->get_data(), 'id' ), $response->get_data() );
$list->set_query_params( array( 'status' => 'draft,pending' ) );
$response = rest_do_request( $list );
check( 'removing the author filter cannot reveal a peer draft', 200 === $response->get_status() && array( $guide_id ) === array_column( $response->get_data(), 'id' ), $response->get_data() );
$read = new WP_REST_Request( 'GET', "/wp/v2/sp_guides/$guide_id" );
$read->set_query_params( array( 'context' => 'edit' ) );
$response = rest_do_request( $read );
check( 'the writer can reopen the submitted draft in the form', 200 === $response->get_status() && 'pending' === $response->get_data()['status'] && $writer->ID === $response->get_data()['author'], $response->get_data() );
$create = new WP_REST_Request( 'POST', '/wp/v2/sp_guides' );
$create->set_header( 'Content-Type', 'application/json' );
$create->set_body( json_encode( array( 'title' => 'Another submission', 'content' => '<p>Draft text</p>', 'status' => 'draft' ) ) );
$response = rest_do_request( $create );
check( 'the collection form can create a WordPress draft', 201 === $response->get_status() && $writer->ID === (int) get_post( $response->get_data()['id'] )->post_author && 'draft' === $response->get_data()['status'], $response->get_data() );
check( 'core grants edit but denies publish and delete', current_user_can( 'edit_post', $guide_id ) && ! current_user_can( 'publish_post', $guide_id ) && ! current_user_can( 'delete_post', $guide_id ) );
$core_guide = static function ( array $data ) use ( $guide_id ) {
	$request = new WP_REST_Request( 'POST', "/wp/v2/sp_guides/$guide_id" );
	$request->set_header( 'Content-Type', 'application/json' );
	$request->set_body( json_encode( $data ) );
	return rest_do_request( $request );
};
$response = $core_guide( array( 'author' => $wp->userId( 'peer' ) ) );
check( 'writers cannot transfer ownership', $response->get_status() >= 400 && $writer->ID === (int) get_post( $guide_id )->post_author, $response->get_data() );
foreach ( array( 'publish', 'future', 'private' ) as $status ) {
	$response = $core_guide( array( 'status' => $status ) );
	check( "core refuses $status", 403 === $response->get_status() && 'pending' === get_post_status( $guide_id ), $response->get_data() );
}
$response = $core_guide( array( 'title' => 'Updated guide', 'status' => 'pending' ) );
check( 'the core route can save a pending guide', 200 === $response->get_status() && 'Updated guide' === get_post( $guide_id )->post_title && 'pending' === get_post_status( $guide_id ), $response->get_data() );
$wp->actAs( null );
foreach ( array( 'published', 'scheduled' ) as $status ) {
	[$s] = $wp->call( 'PATCH', "/guides/$guide_id", array( 'status' => $status, 'publishedAt' => '2099-01-01T00:00:00.000Z' ), 'writer' );
	check( "the writer cannot switch a submission to $status", in_array( $s, array( 403, 404 ), true ) && 'pending' === get_post_status( $guide_id ), $s );
}
[$s] = facade( 'PATCH', "/guides/$guide_id/staged", array( 'title' => 'Not a review' ), 'writer' );
eq( 'contributors cannot change staged revisions', $s, 404 );
$writer->remove_cap( 'sp_contribute_guides' );
[$s] = $wp->call( 'GET', "/guides/$guide_id", null, 'writer' );
eq( 'revocation hides a pending submission', $s, 404 );
[$s] = $wp->call( 'PATCH', "/guides/$guide_id", array( 'title' => 'Revoked' ), 'writer' );
check( 'revocation stops further writes', 403 === $s && 'Updated guide' === get_post( $guide_id )->post_title, $s );
$writer->add_cap( 'sp_contribute_guides' );
[$s, $stale] = facade( 'PATCH', "/guides/$guide_id", array( 'status' => 'published', '_rev' => $original['_rev'] ?? null ), 'ed' );
check( 'a stale review cannot publish revised content', 409 === $s && 'pending' === get_post_status( $guide_id ), $stale );
[$s, $latest] = facade( 'GET', "/guides/$guide_id", null, 'ed' );
[$s, $reviewed] = facade( 'PATCH', "/guides/$guide_id", array( 'status' => 'published', '_rev' => $latest['_rev'] ?? null ), 'ed' );
check( 'an editor can publish the submission', 200 === $s && 'publish' === get_post_status( $guide_id ), $reviewed );
eq( 'publication assigns the reviewed address', get_post_field( 'post_name', $guide_id ), 'updated-guide' );
[$s] = $wp->call( 'PATCH', "/guides/$guide_id", array( 'status' => 'draft', 'title' => 'Replace live' ), 'writer' );
check( 'the writer cannot replace or unpublish live content', 404 === $s && 'Updated guide' === get_post( $guide_id )->post_title && 'publish' === get_post_status( $guide_id ), $s );

$wp->actAs( 'writer' );
$response = $core_guide( array( 'title' => 'Overwrite published text', 'status' => 'draft' ) );
check( 'WordPress refuses to reopen a published submission', 403 === $response->get_status() && 'publish' === get_post_status( $guide_id ) && 'Updated guide' === get_post( $guide_id )->post_title, $response->get_data() );
$wp->actAs( null );

// A writer suggests a change to someone else's live guide without ever getting edit_post.
$paragraph = '<!-- wp:paragraph --><p>First</p><!-- /wp:paragraph -->';
$replacement = '<!-- wp:paragraph --><p>Second</p><!-- /wp:paragraph -->';
$body = "<!-- wp:separator /-->\n\n<!-- wp:group --><div class=\"wp-block-group\">$paragraph</div><!-- /wp:group -->";
[$s, $published] = facade( 'POST', '/guides', array( 'title' => 'Editorial guide', 'content' => $body, 'status' => 'published' ), 'ed' );
$pid = (int) ( $published['id'] ?? 0 );
[$s, $base] = facade( 'GET', "/guides/$pid", null, 'writer' );
check( 'a writer can read the live version token', 200 === $s && isset( $base['_rev'] ) && $base['content'] === $body, $base );
$path = "/guides/$pid/staged";
eq( 'proposal requires the live token', facade( 'PATCH', $path, array( 'title' => 'Proposed' ), 'writer' )[0], 422 );
foreach ( array( 'slug' => 'hijack', 'status' => 'draft', 'author' => $writer->ID, 'takeover' => true ) as $key => $value ) {
	eq( "a writer cannot propose $key", facade( 'PATCH', $path, array( 'title' => 'Proposed', '_rev' => $base['_rev'], $key => $value ), 'writer' )[0], 403 );
}
$wp->actAs( 'writer' );
$ability = wp_get_ability( 'nativeposts/guides-stage-block' );
$offered = rest_do_request( new WP_REST_Request( 'GET', '/wp-abilities/v1/abilities/nativeposts/guides-stage-block' ) );
$restricted = rest_do_request( new WP_REST_Request( 'GET', '/wp-abilities/v1/abilities/nativeposts/guides-staged-promote' ) );
eq( 'the writer can discover the block edit but cannot discover publishing', array( $offered->get_status(), $restricted->get_status() ), array( 200, 404 ) );
$proposal = array( 'id' => $pid, '_rev' => $base['_rev'], 'path' => array( 1, 0 ), 'block' => $replacement );
foreach ( array( array( 'path' => array( 1, 4 ) ), array( 'block' => $replacement . $replacement ), array( 'block' => '<!-- wp:paragraph -->' ) ) as $invalid ) {
	$result = $ability->execute( $invalid + $proposal );
	check( 'the block edit rejects invalid input', is_wp_error( $result ) && 422 === $result->get_error_data()['status'], $result );
}
$run = new WP_REST_Request( 'POST', '/wp-abilities/v1/abilities/nativeposts/guides-stage-block/run' );
$run->set_header( 'Content-Type', 'application/json' );
$run->set_body( json_encode( array( 'input' => $proposal ) ) );
$changed = rest_do_request( $run );
$output = json_decode( (string) wp_json_encode( $changed->get_data() ), true );
check( 'the ability changes only the nested paragraph', 200 === $changed->get_status() && $output['row']['content'] === str_replace( $paragraph, $replacement, $body ), $output );
$stale = $ability->execute( $proposal );
check( 'the agent cannot replay a stale block edit', is_wp_error( $stale ) && 409 === $stale->get_error_data()['status'], $stale );
check( 'the writer still lacks live edit permission', ! current_user_can( 'edit_post', $pid ) && get_post( $pid )->post_content === $body );
eq( 'a writer cannot discover pending reviews', \SpacePress\Wp\Staged::proposal_ids( array( $pid ) ), array() );
$wp->actAs( 'ed' );
eq( 'review markers identify the guide awaiting review', \SpacePress\Wp\Staged::proposal_ids( array( $pid, $guide_id ) ), array( $pid ) );
$wp->actAs( null );
[$s, $own] = facade( 'GET', $path, null, 'writer' );
check( 'the writer can reopen the submitted change', 200 === $s && $own['by']['id'] === $writer->ID && $own['_rev'] !== $base['_rev'], $own );
[$s, $writer_diff] = facade( 'GET', "$path/compare", null, 'writer' );
eq( 'the writer can compare with live', $writer_diff['changes'][0]['live'], $body );
eq( 'the writer sees no review marker', $writer_diff['proposal'] ?? null, null );
foreach ( array( 'peer', 'sub', null ) as $other ) {
	eq( 'other people cannot read the proposal', facade( 'GET', $path, null, $other )[0], 404 );
	eq( 'other people cannot replace the proposal', facade( 'PATCH', $path, array( 'title' => 'No', '_rev' => $base['_rev'] ), $other )[0], 404 );
}
foreach ( array( array( 'POST', '/promote', array() ), array( 'POST', '/promote', array( 'at' => '2099-01-01T00:00:00Z' ) ), array( 'POST', '/preview', array() ), array( 'DELETE', '', array() ) ) as [$method, $suffix, $data] ) {
	eq( "the writer cannot $method $suffix", facade( $method, $path . $suffix, $data + array( '_rev' => $own['_rev'] ), 'writer' )[0], 404 );
}
$writer->remove_cap( 'sp_contribute_guides' );
eq( 'grant removal stops proposal access immediately', facade( 'GET', $path, null, 'writer' )[0], 404 );
$writer->add_cap( 'sp_contribute_guides' );
[$s, $updated] = facade( 'PATCH', $path, array( 'title' => 'Proposed', '_rev' => $own['_rev'] ), 'writer' );
check( 'the writer can make another suggestion', 200 === $s && $updated['row']['title'] === 'Proposed', $updated );
eq( 'review requires the token', facade( 'POST', "$path/promote", array(), 'ed' )[0], 422 );
eq( 'review cannot accept an earlier version', facade( 'POST', "$path/promote", array( '_rev' => $own['_rev'] ), 'ed' )[0], 409 );
[$s, $comparison] = facade( 'GET', "$path/compare", null, 'ed' );
eq( 'the reviewer can identify an active suggestion', $comparison['proposal'] ?? null, true );
[$s, $scheduled] = facade( 'POST', "$path/promote", array( 'at' => '2099-01-01T00:00:00Z', '_rev' => $comparison['_rev'] ), 'ed' );
check( 'the editor schedules the reviewed version', 200 === $s && isset( $scheduled['promoteAt'] ), $scheduled );
// A pre-proposal editor finds staged revisions by this exact name and rewrites their metadata.
eq( 'a legacy scheduler cannot find the proposal', $wp->scalar( 'SELECT ID FROM {prefix}posts WHERE post_parent = ? AND post_name = ?', array( $pid, "$pid-autosave-staged-v1" ) ), null );
// The previous cron handler accepts scalar user IDs, 'system' and 'anonymous' without checking approval.
$approval = json_decode( get_post_meta( $scheduled['id'], \SpacePress\Wp\Staged::META, true ), true )['promoteBy'];
check( 'a worker without proposal support cannot act as the reviewer', is_array( $approval ) && $approval['reviewer'] === $wp->userId( 'ed' ), $approval );
eq( 'the writer cannot change the approved version', facade( 'PATCH', $path, array( 'title' => 'No', '_rev' => $scheduled['_rev'] ), 'writer' )[0], 404 );
eq( 'editing a scheduled proposal needs an explicit cancellation', facade( 'PATCH', $path, array( 'title' => 'No', '_rev' => $scheduled['_rev'] ), 'ed' )[0], 409 );
eq( 'scheduling preserves the live guide', get_post( $pid )->post_title, 'Editorial guide' );
eq( 'a scheduled version is no longer a pending suggestion', facade( 'GET', "$path/compare", null, 'ed' )[1]['proposal'] ?? null, null );
$wp->actAs( 'ed' );
eq( 'scheduled proposals leave the review list', \SpacePress\Wp\Staged::proposal_ids( array( $pid ) ), array() );
$wp->actAs( null );
putenv( 'SP_NOW=2099-01-02T00:00:00Z' );
do_action( 'publish_future_post', $scheduled['id'] );
putenv( 'SP_NOW' );
check( 'only the reviewed version goes live', 'Proposed' === get_post( $pid )->post_title && str_replace( $paragraph, $replacement, $body ) === get_post( $pid )->post_content, facade( 'GET', $path, null, 'ed' ) );
[, $current] = facade( 'GET', "/guides/$pid", null, 'writer' );
[, $second] = facade( 'PATCH', $path, array( 'title' => 'Obsolete', '_rev' => $current['_rev'] ), 'writer' );
[, $planned] = facade( 'POST', "$path/promote", array( 'at' => '2099-01-01T00:00:00Z', '_rev' => $second['_rev'] ), 'ed' );
// An old worker may consume the WordPress event without being able to run it.
wp_clear_scheduled_hook( 'publish_future_post', array( $planned['id'] ) );
putenv( 'SP_NOW=2099-01-02T00:00:00Z' );
$wp->actAs( 'ed' );
eq( 'a missed schedule returns to review', \SpacePress\Wp\Staged::proposal_ids( array( $pid ) ), array( $pid ) );
putenv( 'SP_NOW' );
facade( 'PATCH', "/guides/$pid", array( 'title' => 'New live copy' ), 'ed' );
putenv( 'SP_NOW=2099-01-02T00:00:00Z' );
do_action( 'publish_future_post', $planned['id'] );
putenv( 'SP_NOW' );
[, $blocked] = facade( 'GET', $path, null, 'ed' );
check( 'a later live edit stops the scheduled proposal', 'New live copy' === get_post( $pid )->post_title && 'stale_revision' === ( $blocked['error']['code'] ?? null ) && null === $blocked['promoteAt'], $blocked );
eq( 'the reviewer can accept the proposal after a fresh review', facade( 'POST', "$path/promote", array( '_rev' => $blocked['_rev'] ), 'ed' )[0], 200 );
[$s, $held] = facade( 'PATCH', $path, array( 'title' => 'Editor working' ), 'ed' );
eq( 'an ordinary staged version is not a suggestion', facade( 'GET', "$path/compare", null, 'ed' )[1]['proposal'] ?? null, null );
eq( 'writers cannot open an editor’s staged changes', facade( 'GET', $path, null, 'writer' )[0], 404 );
eq( 'writers cannot replace an editor’s staged changes', facade( 'PATCH', $path, array( 'title' => 'No', '_rev' => $held['_rev'] ), 'writer' )[0], 404 );

// A post as the WordPress editor writes one, with the app's field as its post meta.
wp_set_current_user( $wp->userId( 'ed' ) );
$hello = wp_insert_post(
	array(
		'post_type'    => 'post',
		'post_status'  => 'publish',
		'post_title'   => 'Hello native',
		'post_name'    => 'hello-native',
		'post_content' => '<!-- wp:paragraph --><p>Body</p><!-- /wp:paragraph -->',
		'post_excerpt' => 'Short',
	),
	true
);
check( 'wp_insert_post writes a post', is_int( $hello ) && $hello > 0, $hello );
update_post_meta( $hello, 'sp_minutes', '4' );
wp_set_current_user( 0 );

$row = $db->findFirst( 'posts', array( 'where' => array( 'id' => $hello ) ) );
check(
	'a core post is a row of posts',
	( $row['title'] ?? null ) === 'Hello native' && ( $row['slug'] ?? null ) === 'hello-native'
	&& ( $row['excerpt'] ?? null ) === 'Short' && ( $row['status'] ?? null ) === 'published' && ( $row['minutes'] ?? null ) === 4
	&& str_contains( (string) ( $row['content'] ?? '' ), '<p>Body</p>' ),
	$row
);
check( 'publishedAt is the post date', is_string( $row['publishedAt'] ?? null ) && str_ends_with( $row['publishedAt'], 'Z' ), $row );

// The post's URL is the kind's pattern, through core's post_link.
check( 'get_permalink follows url', get_permalink( $hello ) === home_url( '/blog/hello-native/' ) || get_permalink( $hello ) === home_url( '/blog/hello-native' ), get_permalink( $hello ) );

// The fields are an SCF field group on posts, so the block editor shows them.
$groups = array_column( acf_get_field_groups( array( 'post_type' => 'post' ) ), 'key' );
check( 'posts get the app\'s field group', in_array( 'group_sp_wp_posts', $groups, true ), $groups );
// Other plugins' fields on posts are not the app's to lock (SchemaLock leaves `post` alone).
check( 'core keeps registering posts', post_type_exists( 'post' ) && get_post_type_object( 'post' )->_builtin, null );

// The API: list, read and write as signed-in people.
[$s, $list] = $wp->call( 'GET', '/posts', null, null );
check( 'anyone lists published posts', 200 === $s && in_array( 'Hello native', array_column( (array) $list, 'title' ), true ), array( $s, $list ) );
[$s, $created] = $wp->call(
	'POST',
	'/posts',
	array(
		'title'   => 'From the API',
		'content' => '<p>Hi</p>',
		'excerpt' => 'Via API',
		'minutes' => 2,
	),
	'alice'
);
check( 'an author creates a post through the API', 201 === $s && ( $created['title'] ?? null ) === 'From the API' && ( $created['minutes'] ?? null ) === 2, array( $s, $created ) );
$apiId = (int) ( $created['id'] ?? 0 );
check( 'it is core\'s post type', get_post_type( $apiId ) === 'post' && 'Via API' === get_post( $apiId )->post_excerpt, get_post( $apiId ) );
check( 'its field is post meta sp_minutes', get_post_meta( $apiId, 'sp_minutes', true ) === '2', get_post_meta( $apiId ) );
check( 'it has a uid of its own', is_string( $created['uid'] ?? null ) ? true : ! array_key_exists( 'uid', (array) $created ), $created );

[$s, $p] = $wp->call( 'POST', '/posts', array( 'title' => 'Nope' ), 'sub' );
check( 'a subscriber can\'t create a post', in_array( $s, array( 401, 403 ), true ), array( $s, $p ) );
[$s, $p] = $wp->call( 'PATCH', "/posts/$apiId", array( 'title' => 'Taken over' ), 'bob' );
check( 'an author can\'t edit another author\'s post (core\'s edit_others_posts)', in_array( $s, array( 403, 404 ), true ) && 'From the API' === get_post( $apiId )->post_title, array( $s, $p ) );
[$s, $p] = $wp->call(
	'PATCH',
	"/posts/$apiId",
	array(
		'title'   => 'From the API, edited',
		'minutes' => 3,
	),
	'alice'
);
check( 'the author edits their own post', 200 === $s && ( $p['title'] ?? null ) === 'From the API, edited' && ( $p['minutes'] ?? null ) === 3, array( $s, $p ) );
check( 'core keeps revisions of the edit', count( wp_get_post_revisions( $apiId ) ) >= 1, count( wp_get_post_revisions( $apiId ) ) );
[$s, $p] = $wp->call( 'PATCH', "/posts/$apiId", array( 'minutes' => 0 ), 'alice' );
check( 'a field rule still applies', 422 === $s, array( $s, $p ) );

// Core's own REST route for posts answers through SpacePress's controller, as the block editor uses it.
wp_set_current_user( $wp->userId( 'alice' ) );
$request = new WP_REST_Request( 'POST', "/wp/v2/posts/$apiId" );
$request->set_body_params(
	array(
		'title' => 'Edited in the editor',
		'meta'  => array( 'minutes' => 5 ),
	)
);
$response = rest_do_request( $request );
wp_set_current_user( 0 );
check(
	'core\'s /wp/v2/posts writes the app\'s field',
	$response->get_status() === 200 && get_post_meta( $apiId, 'sp_minutes', true ) === '5'
	&& 'Edited in the editor' === get_post( $apiId )->post_title,
	array( $response->get_status(), $response->get_data()['message'] ?? null )
);

// Comments: open on posts, through core's comment API.
check( 'comments are open on a post', comments_open( $hello ), get_post( $hello )->comment_status );
wp_set_current_user( $wp->userId( 'sub' ) );
$request = new WP_REST_Request( 'POST', '/wp/v2/comments' );
$request->set_body_params(
	array(
		'post'    => $hello,
		'content' => 'Nice post',
	)
);
$response = rest_do_request( $request );
wp_set_current_user( 0 );
check( 'a signed-in reader comments on a post (core\'s comments route)', $response->get_status() === 201, array( $response->get_status(), $response->get_data() ) );
check(
	'the comment is core\'s',
	(int) get_comments(
		array(
			'post_id' => $hello,
			'count'   => true,
			'status'  => 'all',
		)
	) === 1,
	get_comments(
		array(
			'post_id' => $hello,
			'status'  => 'all',
		)
	)
);

// Core's posts route as a visitor (what the facade dispatches, and any core client sees).
wp_set_current_user( 0 );
$response = rest_do_request( new WP_REST_Request( 'GET', '/wp/v2/posts' ) );
check( 'a visitor lists published posts on core\'s route', $response->get_status() === 200 && in_array( $hello, array_column( $response->get_data(), 'id' ), true ), array( $response->get_status(), count( (array) $response->get_data() ) ) );
$response = rest_do_request( new WP_REST_Request( 'GET', "/wp/v2/posts/$hello" ) );
check( 'a visitor reads a published post on core\'s route', $response->get_status() === 200, $response->get_status() );

// A draft is read by whom core lets read it: its author and editors, never a visitor or another author.
[$s, $draft] = $wp->call(
	'POST',
	'/posts',
	array(
		'title'  => 'Unfinished',
		'status' => 'draft',
	),
	'alice'
);
$draftId     = (int) ( $draft['id'] ?? 0 );
[$s2]        = $wp->call( 'GET', "/posts/$draftId", null, null );
check( 'a draft is hidden from visitors', 201 === $s && 404 === $s2, array( $s, $s2, $draft ) );
[$s3, $own] = $wp->call( 'GET', "/posts/$draftId", null, 'alice' );
check( 'an author reopens their own draft', 200 === $s3 && ( $own['title'] ?? null ) === 'Unfinished', array( $s3, $own ) );
[$s4] = $wp->call( 'GET', "/posts/$draftId", null, 'bob' );
check( 'another author doesn\'t see it', 404 === $s4, $s4 );
[$s5] = $wp->call( 'GET', "/posts/$draftId", null, 'ed' );
check( 'an editor sees it', 200 === $s5, $s5 );
$private = wp_insert_post(
	array(
		'post_type'   => 'post',
		'post_status' => 'private',
		'post_title'  => 'Private',
		'post_author' => $wp->userId( 'alice' ),
	),
	true
);
wp_set_current_user( $wp->userId( 'bob' ) );
check( 'read_post on another author\'s draft and private post stays core\'s answer', ! current_user_can( 'read_post', $draftId ) && ! current_user_can( 'read_post', $private ), null );
wp_set_current_user( 0 );
check( 'a visitor has no read_post on a draft', ! current_user_can( 'read_post', $draftId ), null );
$response = rest_do_request( new WP_REST_Request( 'GET', "/wp/v2/posts/$private" ) );
check( 'a visitor can\'t read a private post on core\'s route', $response->get_status() !== 200, $response->get_status() );

$locked    = wp_insert_post(
	array(
		'post_type'     => 'post',
		'post_status'   => 'publish',
		'post_title'    => 'Locked',
		'post_content'  => 'Locked body',
		'post_password' => 'sesame',
	),
	true
);
$zero      = wp_insert_post(
	array(
		'post_type'     => 'post',
		'post_status'   => 'publish',
		'post_title'    => 'Zero',
		'post_content'  => 'Zero body',
		'post_password' => '0',
	),
	true
);
$concealed = wp_insert_post(
	array(
		'post_type'     => 'post',
		'post_status'   => 'publish',
		'post_title'    => 'Hidden by app',
		'post_password' => 'sesame',
	),
	true
);
$read      = static function ( int $post, array $query = array() ): array {
	$request = new WP_REST_Request( 'GET', "/wp/v2/posts/$post" );
	$request->set_query_params( $query );
	$response = rest_do_request( $request );

	return array( $response->get_status(), $response->get_data()['content']['rendered'] ?? '' );
};
eq( 'core masks a locked post without proof', $read( $locked ), array( 404, '' ) );
eq( 'core refuses a wrong password', $read( $locked, array( 'password' => 'Sesame' ) ), array( 403, '' ) );
[$status, $body] = $read( $locked, array( 'password' => 'sesame' ) );
check( 'a visitor with the password reads the body on core’s route', 200 === $status && str_contains( $body, 'Locked body' ), array( $status, $body ) );
eq( 'the proof expires when the request returns', $read( $locked ), array( 404, '' ) );
eq( 'the correct password cannot open a post hidden by the app', $read( $concealed, array( 'password' => 'sesame' ) ), array( 404, '' ) );
eq( 'the wrong password cannot reveal a post hidden by the app', $read( $concealed, array( 'password' => 'Sesame' ) ), array( 404, '' ) );
require_once ABSPATH . WPINC . '/class-phpass.php';
$_COOKIE[ 'wp-postpass_' . COOKIEHASH ] = ( new \PasswordHash( 8, true ) )->HashPassword( 'sesame' );
[$status, $body]                        = $read( $locked );
unset( $_COOKIE[ 'wp-postpass_' . COOKIEHASH ] );
check( 'a visitor with a valid cookie reads the body on core’s route', 200 === $status && str_contains( $body, 'Locked body' ), array( $status, $body ) );
[$status, $body] = $read( $zero );
check( 'WordPress treats an exact password of "0" as public', 200 === $status && str_contains( $body, 'Zero body' ), array( $status, $body ) );

// Bindings read the post supplied by core. No field value travels in the block or editor script.
$bound = static function ( int $id, string $key, array $context = array(), array $args = array() ): string {
	$binding = array( 'source' => 'spacepress/field', 'args' => array( 'key' => $key ) + $args );
	$attrs   = array( 'metadata' => array( 'bindings' => array( 'content' => $binding ) ) );
	$block   = parse_blocks( '<!-- wp:paragraph ' . wp_json_encode( $attrs ) . ' --><p>Fallback</p><!-- /wp:paragraph -->' )[0];
	return wp_strip_all_tags( ( new WP_Block( $block, $context + array( 'postId' => $id, 'postType' => get_post_type( $id ) ) ) )->render() );
};
wp_set_current_user( $wp->userId( 'alice' ) );
$edit_field = static function ( string $key, string $value ) use ( $apiId ): int {
	$request = new WP_REST_Request( 'POST', "/wp/v2/posts/$apiId" );
	$request->set_body_params( array( 'meta' => array( $key => $value ) ) );
	return rest_do_request( $request )->get_status();
};
$GLOBALS['SPACEFAST_SPACEPRESS_CONTEXT']['version_id'] = 'build-A';
eq( 'normal editor saves persist a bound field', $edit_field( 'tagline', 'Original' ), 200 );
$GLOBALS['SPACEFAST_SPACEPRESS_CONTEXT']['version_id'] = 'build-B';
eq( 'a field-only edit saves', $edit_field( 'tagline', 'New & <b>literal</b>' ), 200 );
unset( $GLOBALS['SPACEFAST_SPACEPRESS_CONTEXT']['version_id'] );
$history = new WP_REST_Request( 'GET', "/wp/v2/posts/$apiId/revisions" );
$history->set_query_params( array( 'context' => 'edit', 'per_page' => 2 ) );
$versions = rest_do_request( $history )->get_data();
eq( 'each field-only revision preserves its own value', array_column( array_column( $versions, 'meta' ), 'tagline' ), array( 'New & <b>literal</b>', 'Original' ) );
$recent = array_slice( \SpacePress\Wp\RevisionVersions::recent( get_post( $apiId ) ), 0, 2 );
eq( 'the history links each of those revisions to its serving version', array_column( $recent, 'versionId', 'id' ), array(
	$versions[0]['id'] => 'build-B',
	$versions[1]['id'] => 'build-A',
) );
update_post_meta( $apiId, 'sp_internal', 'Restricted' );
update_post_meta( $apiId, 'sp_imprint', 'Imprint' );
eq( 'the save still applies update rules', $edit_field( 'imprint', 'Overwrite' ), 403 );
\SpacePress\Wp\FieldBindings::enqueue();
$before = wp_scripts()->get_data( 'spacepress-field-bindings', 'before' );
$fields = json_decode( substr( end( $before ), strlen( 'window.spFieldBindings = ' ), -1 ), true );
eq( 'the catalogue includes no hidden fields or values', $fields['post'], array(
	'tagline' => array( 'label' => 'tagline', 'writable' => true ),
	'imprint' => array( 'label' => 'imprint', 'writable' => false ),
) );
wp_set_current_user( 0 );
eq( 'an anonymous visitor sees escaped text', $bound( $apiId, 'tagline' ), 'New &amp; &lt;b&gt;literal&lt;/b&gt;' );
eq( 'a write-restricted field is readable', $bound( $apiId, 'imprint' ), 'Imprint' );
eq( 'a hidden field uses the fallback', $bound( $apiId, 'internal' ), 'Fallback' );
eq( 'a non-text field uses the fallback', $bound( $apiId, 'minutes' ), 'Fallback' );
eq( 'the context must match the type', $bound( $apiId, 'tagline', array( 'postType' => 'sp_notes' ) ), 'Fallback' );
eq( 'query-loop records are outside current-post bindings', $bound( $apiId, 'tagline', array( 'queryId' => 0 ) ), 'Fallback' );
wp_set_current_user( $wp->userId( 'ed' ) );
eq( 'an authorized viewer sees the field', $bound( $apiId, 'internal' ), 'Restricted' );
wp_set_current_user( 0 );
$filtered = wp_insert_post( array( 'post_status' => 'publish', 'post_title' => 'Hidden by app' ) );
foreach ( array( $draftId, $locked, $private, $filtered ) as $unreadable ) {
	update_post_meta( $unreadable, 'sp_tagline', 'Not public' );
	eq( 'a binding cannot expose a protected row or read another post from args', $bound( $unreadable, 'tagline', array(), array( 'postId' => $apiId ) ), 'Fallback' );
}

// Slugs are WordPress's: a taken one is made unique, as in the block editor.
[$sa, $a] = $wp->call(
	'POST',
	'/posts',
	array(
		'title' => 'Same A',
		'slug'  => 'same-url',
	),
	'alice'
);
[$sb, $b] = $wp->call(
	'POST',
	'/posts',
	array(
		'title' => 'Same B',
		'slug'  => 'same-url',
	),
	'alice'
);
check( 'a taken slug is made unique', 201 === $sa && 201 === $sb && ( $a['slug'] ?? null ) === 'same-url' && ( $b['slug'] ?? null ) !== 'same-url', array( $a['slug'] ?? null, $b['slug'] ?? null ) );

// Staged versions: staging is editing, so core's edit_post decides first.
[$st, $staged] = facade(
	'PATCH',
	"/posts/$apiId/staged",
	array(
		'title'   => 'Staged title',
		'excerpt' => 'Staged excerpt',
	),
	'alice'
);
check( 'the author stages a change to their post', 200 === $st, array( $st, $staged ) );
// A preview link shows the staged excerpt on the theme's page too, not only the staged title.
[, $link]                                     = facade( 'POST', "/posts/$apiId/staged/preview", null, 'alice' );
$_GET[ \SpacePress\Wp\Staged::PREVIEW_PARAM ] = wp_slash( (string) ( $link['token'] ?? '' ) );
$GLOBALS['wp_query']                          = new WP_Query(
	array(
		'p'         => $apiId,
		'post_type' => 'post',
	)
);
$GLOBALS['wp_the_query']                      = $GLOBALS['wp_query'];
\SpacePress\Wp\Staged::previewPage();
check(
	'a staged preview shows the staged excerpt',
	( $GLOBALS['wp_query']->posts[0]->post_excerpt ?? null ) === 'Staged excerpt'
	&& ( $GLOBALS['wp_query']->posts[0]->post_title ?? null ) === 'Staged title',
	array( $link, $GLOBALS['wp_query']->posts[0] ?? null )
);
unset( $_GET[ \SpacePress\Wp\Staged::PREVIEW_PARAM ] );
foreach ( array( array( 'GET', '' ), array( 'DELETE', '' ), array( 'GET', '/compare' ) ) as [$verb, $sub] ) {
	[$sx] = facade( $verb, "/posts/$apiId/staged$sub", null, 'bob' );
	check( "another author can't $verb staged$sub of it", 404 === $sx, $sx );
}
[$sp] = facade( 'POST', "/posts/$apiId/staged/preview", null, 'bob' );
check( 'another author can\'t mint its preview link', in_array( $sp, array( 404, 405 ), true ), $sp );

// A separate collection shaped like posts, with its own post type and permalink.
[$s, $note] = $wp->call(
	'POST',
	'/notes',
	array(
		'title'   => 'A note',
		'excerpt' => 'Note excerpt',
		'mood'    => 'calm',
	),
	'ed'
);
check(
	'a collection is its own post type',
	201 === $s && get_post_type( (int) ( $note['id'] ?? 0 ) ) === 'sp_notes'
	&& 'Note excerpt' === ( $note['excerpt'] ?? null ) && ( $note['mood'] ?? null ) === 'calm',
	array( $s, $note )
);
eq( 'a collection reads its own post type', $bound( (int) $note['id'], 'mood' ), 'calm' );
check( 'a collection has comments on', comments_open( (int) ( $note['id'] ?? 0 ) ), null );
check( 'a collection item\'s URL follows its url', str_contains( (string) get_permalink( (int) ( $note['id'] ?? 0 ) ), '/notes/a-note' ), get_permalink( (int) ( $note['id'] ?? 0 ) ) );
check( 'posts are not in the collection', $db->findFirst( 'notes', array( 'where' => array( 'id' => $hello ) ) ) === null, null );

// A site that ran the app's `posts` as a collection (post type sp_posts): the deploy that switches it to
// wp.posts makes those items core posts in place, keeping ids, fields, uids and history.
$old = wp_insert_post(
	array(
		'post_type'      => 'sp_posts',
		'post_status'    => 'publish',
		'post_title'     => 'From the collection',
		'post_name'      => 'from-the-collection',
		'comment_status' => 'closed',
	),
	true
);
update_post_meta( $old, 'sp_excerpt', 'Kept excerpt' );
update_post_meta( $old, 'sp_minutes', '7' );
update_post_meta( $old, '_sp_uid', 'zr_0123456789abcdef0123' );
$rev = wp_insert_post(
	array(
		'post_type'   => 'revision',
		'post_status' => 'inherit',
		'post_parent' => $old,
		'post_title'  => 'From the collection',
		'post_name'   => "$old-revision-v1",
	),
	true
);
add_metadata( 'post', $rev, 'sp_excerpt', 'Kept excerpt' ); // revision meta, as acf_copy_metadata writes it
// One of them has the slug a core post already has.
$clash = wp_insert_post(
	array(
		'post_type'   => 'sp_posts',
		'post_status' => 'publish',
		'post_title'  => 'Clash',
		'post_name'   => 'hello-native',
	),
	true
);
global $wpdb;
$wpdb->update( $wpdb->posts, array( 'post_name' => 'hello-native' ), array( 'ID' => $clash ) ); // as the collection stored it
$plugin        = $wp->plugin();
$postTypes     = 'sp_' . $plugin->schema->name() . '_post_types';
$schemaOption  = 'sp_' . $plugin->schema->name() . '_schema';
$adopted       = 'sp_' . $plugin->schema->name() . '_adopted_posts';
$nativeInstall = array(
	'schemaHash' => get_option( $schemaOption ),
	'types'      => array( 'post', 'sp_notes', 'sp_guides' ),
);
eq( 'installation records the app’s actual post types', get_option( $postTypes ), $nativeInstall );
check(
	'an earlier build with no matching collection leaves other apps’ posts alone',
	\SpacePress\Wp\NativePosts::adopt( $plugin ) === 0 && get_post_type( $old ) === 'sp_posts' && get_option( $adopted ) === false,
	get_post_type( $old )
);
// Model a deployment from a runtime that predates tracking the app's post types.
delete_option( $postTypes );
check(
	'a schema hash alone does not authorize adoption',
	\SpacePress\Wp\NativePosts::adopt( $plugin ) === 0 && get_post_type( $old ) === 'sp_posts' && get_option( $adopted ) === false,
	get_post_type( $old )
);
// Record a preceding installation in which this app used the custom post type.
$previous                                   = $plugin->schema->raw();
$previous['collections']['posts']['native'] = false;
$previous['collections']['posts']['wp']['postType'] = 'sp_posts';
$previousHash                                       = hash( 'sha256', 'previous collection build' );
\SpacePress\Wp\NativePosts::rememberPostTypes( new \SpacePress\Schema( $previous ), $previousHash );
check(
	'a post type recorded for a different build cannot authorize adoption',
	\SpacePress\Wp\NativePosts::adopt( $plugin ) === 0 && get_post_type( $old ) === 'sp_posts',
	get_post_type( $old )
);
update_option( $schemaOption, $previousHash );
// A failure part way leaves nothing moved: the whole adoption is one transaction, and it runs again.
$calls = 0;
$fail  = static function ( string $slug ) use ( &$calls ): string {
	if ( 2 === ++$calls ) {
		throw new \RuntimeException( 'injected failure' ); // after the first item's UPDATE ran
	}
	return $slug;
};
add_filter( 'wp_unique_post_slug', $fail );
try {
	$plugin->initialize();
	$threw = false;
} catch ( \RuntimeException $e ) {
	$threw = $e->getMessage() === 'injected failure';
}
remove_filter( 'wp_unique_post_slug', $fail );
clean_post_cache( $old );
check( 'an interrupted adoption moves nothing and records nothing', $threw && get_post_type( $old ) === 'sp_posts' && get_option( $adopted ) === false, array( $threw, get_post_type( $old ), get_option( $adopted ) ) );
$plugin->initialize();
eq( 'deployment records the two old items it moved', get_option( $adopted ), '2' );
eq( 'deployment replaces the ownership record with the new post types', get_option( $postTypes ), $nativeInstall );
clean_post_cache( $old );
$moved = $db->findFirst( 'posts', array( 'where' => array( 'id' => $old ) ) );
check(
	'an adopted item is a post with its excerpt, fields and uid',
	get_post_type( $old ) === 'post' && ( $moved['excerpt'] ?? null ) === 'Kept excerpt'
	&& ( $moved['minutes'] ?? null ) === 7 && get_post_meta( $old, '_sp_uid', true ) === 'zr_0123456789abcdef0123',
	$moved
);
check( 'an adopted item takes comments, as posts do', comments_open( $old ), get_post( $old )->comment_status );
check( 'its revisions keep the excerpt', 'Kept excerpt' === get_post( $rev )->post_excerpt && (int) get_post( $rev )->post_parent === $old, get_post( $rev ) );
check( 'adopting again moves nothing', \SpacePress\Wp\NativePosts::adopt( $plugin ) === 0, null );
check(
	'a slug a core post already had is made unique, and the old one redirects',
	'hello-native' !== get_post( $clash )->post_name
	&& in_array( 'hello-native', get_post_meta( $clash, '_wp_old_slug' ), true ) && 'hello-native' === get_post( $hello )->post_name,
	array( get_post( $clash )->post_name, get_post( $hello )->post_name )
);

// Sync: an author pulls only what core lets them read, and can't trash another author's post.
$secret      = wp_insert_post(
	array(
		'post_type'   => 'post',
		'post_status' => 'draft',
		'post_title'  => 'Ed\'s secret draft',
		'post_author' => $wp->userId( 'ed' ),
	),
	true
);
[$ss, $page] = $wp->call( 'GET', '/sync/posts', null, 'bob', array( 'first' => '100' ) );
$titles      = array_map( static fn ( $r ) => $r['record']['fields']['title'] ?? null, array_filter( (array) ( $page['records'] ?? array() ), static fn ( $r ) => isset( $r['record'] ) ) );
check( 'sync lists published posts to an author', 200 === $ss && in_array( 'Hello native', $titles, true ), array( $ss, $page ) );
check( 'sync hides drafts, private and protected posts from other authors', array_intersect( $titles, array( "Ed's secret draft", 'Unfinished', 'Private', 'Locked' ) ) === array(), $titles );
$addPost = static fn ( string $title, array $extra = array() ): int => wp_insert_post(
	$extra + array(
		'post_type'   => 'post',
		'post_status' => 'publish',
		'post_title'  => $title,
		'post_author' => $wp->userId( 'ed' ),
	),
	true
);
$cursor  = $addPost( 'Before hidden posts' );
$addPost( 'Hidden draft on page', array( 'post_status' => 'draft' ) );
$addPost( 'Hidden password on page', array( 'post_password' => 'private' ) );
$addPost( 'Hidden by app' );
$nextId = $addPost( 'Visible after hidden posts' );
$addPost(
	'Final readable draft',
	array(
		'post_status' => 'draft',
		'post_author' => $wp->userId( 'bob' ),
	)
);
[$sp, $chunk] = $wp->call(
	'GET',
	'/sync/posts',
	null,
	'bob',
	array(
		'first' => '1',
		'after' => (string) $cursor,
	)
);
eq(
	'sync filters skipped rows before deciding whether there is a next page',
	array( $sp, $chunk['records'][0]['record']['fields']['title'] ?? null, $chunk['next'] ?? null ),
	array( 200, 'Visible after hidden posts', $nextId )
);
[$sp, $chunk] = $wp->call(
	'GET',
	'/sync/posts',
	null,
	'bob',
	array(
		'first' => '1',
		'after' => (string) $nextId,
	)
);
eq(
	'following the sync cursor reaches the final visible row and stops',
	array( $sp, $chunk['records'][0]['record']['fields']['title'] ?? null, $chunk['next'] ?? null ),
	array( 200, 'Final readable draft', null )
);
$target    = array_values( array_filter( (array) ( $page['records'] ?? array() ), static fn ( $r ) => ( $r['record']['fields']['title'] ?? null ) === 'Hello native' ) )[0] ?? null;
[$sx, $px] = $wp->call(
	'POST',
	'/sync/posts/trash',
	array(
		'uid'    => $target['record']['uid'] ?? '',
		'expect' => $target['digest'] ?? '',
	),
	'bob'
);
check( 'an author can\'t trash another author\'s post through sync', 404 === $sx && get_post_status( $hello ) === 'publish', array( $sx, $px, get_post_status( $hello ) ) );

finish( 'native posts' );
