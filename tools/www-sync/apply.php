<?php
// Run inside WP-CLI. Only the fixed program goes on the command line.
$batch = json_decode( stream_get_contents( STDIN ), true, 512, JSON_THROW_ON_ERROR );
if ( home_url() !== $batch['site'] || ! get_current_user_id() || get_current_user_id() !== $batch['user'] ) {
	WP_CLI::error( 'Unexpected WordPress site or deploy user.' );
}
// Check every destination before applying the first update.
$abilities = array();
foreach ( $batch['updates'] as $update ) {
	$collection = $update['collection'];
	if ( ! in_array( $collection, array( 'docs', 'posts' ), true ) ) {
		WP_CLI::error( 'Unexpected website collection.' );
	}
	$abilities[ $collection ] ??= wp_get_ability( "spacepress-site/$collection-sync-apply" );
	if ( ! $abilities[ $collection ] ) {
		WP_CLI::error( "Missing sync ability for $collection." );
	}
}
foreach ( $batch['updates'] as $update ) {
	$collection = $update['collection'];
	$uid        = $update['input']['record']['uid'];
	$result     = $abilities[ $collection ]->execute( $update['input'] );
	if ( is_wp_error( $result ) ) {
		WP_CLI::error( "$collection/$uid sync failed: " . $result->get_error_code() );
	}
	if ( ( $result['digest'] ?? null ) !== $update['after'] ) {
		WP_CLI::error( "$collection/$uid returned an unexpected digest." );
	}
}
