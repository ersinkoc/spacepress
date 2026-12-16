<?php
// Exercise the deployment program with the actual website abilities on disposable WordPress.
require __DIR__ . '/../../tests/php/wp.php';

$site = wpSite( 'www-sync', array( 'wpContent' => realpath( __DIR__ . '/../../www/sp/dist/wp-content' ) ) );
$user = $site->userId( 'admin' );
$cli  = array( PHP_BINARY, wpCliPhar(), '--path=' . wpCliRoot( $site->dir ), "--user=$user", 'eval-file', __DIR__ . '/apply.php' );

$record = array(
	'uid'    => 'zr_0123456789abcdef0123',
	'fields' => array(
		'title'       => 'Example',
		'slug'        => 'example',
		'description' => 'A guide',
		'parent'      => null,
		'order'       => 1,
		'status'      => 'published',
		'publishedAt' => '2026-11-21T09:00:00.000Z',
	),
	'body'   => str_repeat( "A developer's guide to WordPress. ", 4500 ) . "End.\n",
);
$update = array(
	'collection' => 'docs',
	'input'      => array( 'record' => $record, 'expect' => 'absent' ),
	'after'      => SpacePress\Sync\Canon::digest( $record ),
);
$batch = array( 'site' => $site->url(), 'user' => $user, 'updates' => array( $update ) );

function apply_batch( array $cli, array $batch, bool $expect_success ): void {
	$log     = tmpfile();
	$process = proc_open( $cli, array( 0 => array( 'pipe', 'r' ), 1 => $log, 2 => $log ), $pipes );
	fwrite( $pipes[0], json_encode( $batch, JSON_THROW_ON_ERROR ) );
	fclose( $pipes[0] );
	if ( ( 0 === proc_close( $process ) ) !== $expect_success ) {
		rewind( $log );
		throw new RuntimeException( 'Unexpected WP-CLI result: ' . stream_get_contents( $log ) );
	}
}

apply_batch( $cli, array( 'user' => $user + 1 ) + $batch, false );
apply_batch( $cli, array( 'site' => 'https://other.example' ) + $batch, false );
// A later invalid destination must not consume the reviewed create in the first update.
$invalid               = $batch;
$invalid['updates'][]  = array( 'collection' => 'unknown' ) + $update;
apply_batch( $cli, $invalid, false );
apply_batch( $cli, $batch, true );

// Another writer still thinks the guide is absent. Its write must fail and leave the first one intact.
$batch['updates'][0]['input']['record']['body'] = "Overlapping edit\n";
apply_batch( $cli, $batch, false );
[, $page] = $site->call( 'GET', '/sync/docs', null, 'admin' );
if ( $page['records'][0]['record'] !== $record ) {
	throw new RuntimeException( 'The stored guide changed.' );
}
