<?php

declare(strict_types=1);

require __DIR__ . '/wp.php';
require __DIR__ . '/harness.php';

$admin = var_export( dirname( __DIR__, 2 ) . '/runtime/admin/spacepress-admin.php', true );
$loader = <<<PHP
<?php
define( 'SP_HOST_LABEL', 'Spacefast' );
define( 'JETPACK__VERSION', 'test' );
require_once $admin;
add_action( 'plugins_loaded', static function () {
	if ( sp_admin_has_app() ) {
		( new ReflectionProperty( \\SpacePress\\Wp\\Runtime::class, 'managed' ) )->setValue( null, true );
	}
}, 4 );
PHP;
$site = wpSite(
	'admin-hosted',
	array(
		'schema'    => array(
			'name'        => 'admin-hosted',
			'collections' => array(
				'events' => array(
					'primaryKey' => 'id',
					'columns'    => array( 'id' => array( 'type' => 'integer', 'autoIncrement' => true ) ),
				),
			),
		),
		'muPlugins' => array( 'admin' => $loader ),
	)
);
require_once ABSPATH . 'wp-admin/includes/admin.php';
wp_set_current_user( 1 );

check( 'the table links back to the host dashboard', str_contains( sp_admin_screens()['table-events']['description'], 'Spacefast Dashboard' ) );
eq( 'the hosted dashboard accepts the WordPress handoff', sp_admin_framed_url( 'index.php', 'classic=1', '' ), sp_admin_url() );
eq( 'a plugin under Dashboard keeps its own page', sp_admin_framed_url( 'index.php', 'page=reports', 'reports' ), sp_admin_url( sp_admin_classic_route( 'index.php?page=reports' ) ) );
eq( 'Jetpack promotions stay out of the editor', apply_filters( 'jetpack_show_promotions', true ), false );
eq( 'the stats widget stays off the dashboard', apply_filters( 'jetpack_stats_dashboard_widget_show_to_user', true ), false );
add_menu_page( 'Dashboard (Beta)', 'Dashboard (Beta)', 'read', 'dashboard-wp-admin' );
add_options_page( 'Sharing', 'Sharing', 'read', 'sharing' );
add_menu_page( 'Jetpack', 'Jetpack', 'read', 'jetpack' );
add_submenu_page( 'jetpack', 'My Jetpack', 'My Jetpack', 'read', 'my-jetpack' );
add_menu_page( 'Stats', 'Stats', 'read', 'stats' );
add_options_page( 'Jetpack settings', 'Jetpack settings', 'read', 'jetpack-settings' );
add_menu_page( 'Bookings', 'Bookings', 'read', 'bookings' );
add_action( 'admin_bar_menu', static function ( $bar ) {
	$bar->add_node( array( 'id' => 'jetpack-stats', 'title' => 'Jetpack Stats' ) );
	$bar->add_node( array( 'id' => 'reservations', 'title' => 'Reservations' ) );
} );

$embedded = 'embedded' === ( $argv[1] ?? '' );
if ( $embedded ) {
	// The host retains embed mode even when the redirect dropped the query parameters.
	add_filter( 'sp_admin_boot_context', static fn( $context ) => array_merge( $context, array( 'embed' => true, 'theme' => 'dark' ) ) );
}
$_GET['page']           = 'spacepress-admin';
$_GET['p']              = '/';
$_SERVER['REQUEST_URI'] = '/wp-admin/admin.php?page=spacepress-admin&p=%2F';
ob_start();
require SP_ADMIN_PLUGIN_DIR . 'lib/pages/admin.php';
$html = (string) ob_get_clean();
$doc  = new DOMDocument();
$doc->loadHTML( $html, LIBXML_NOERROR | LIBXML_NOWARNING | LIBXML_NONET );
preg_match( '/window\.spAdmin = (\{[^\n]*\});/', $html, $matches );
$boot = json_decode( $matches[1], true, 512, JSON_THROW_ON_ERROR );
$title = $embedded ? 'Widgets' : 'Spacefast Dashboard';
eq( 'the document title matches the host surface', $doc->getElementsByTagName( 'title' )[0]->textContent, $title );
eq( 'the client receives the same title', $boot['documentTitle'], $title );
if ( $embedded ) {
	eq( 'the host owns the home screen', trim( $doc->getElementById( 'spacepress-admin-app' )->textContent ), '' );
	eq( 'the first paint honors the host theme', $doc->documentElement->getAttribute( 'class' ), 'sp-admin-theme-dark' );
	check( 'the frame boots without standalone navigation', str_contains( $doc->getElementsByTagName( 'body' )[0]->getAttribute( 'class' ), 'is-embedded' ) );
	eq( 'the frame receives no standalone home', array_intersect_key( $boot, array_flip( array( 'homeTitle', 'homeItems', 'homeActions' ) ) ), array() );
} else {
	eq( 'the first paint names the host dashboard', $doc->getElementById( 'spacepress-admin-app' )->getElementsByTagName( 'h1' )[0]->textContent, $title );
	eq( 'the standalone client keeps the same heading', $boot['homeTitle'], $title );
}
$labels = array_column( array_merge( $sp_admin_menu, sp_admin_get_admin_meta_menu_items() ), 'label' );
eq( 'no competing dashboard or Jetpack controls', array_intersect( $labels, array( 'Dashboard (Beta)', 'Sharing', 'Jetpack', 'My Jetpack', 'Stats', 'Jetpack settings', 'Jetpack Stats' ) ), array() );
check( 'other plugins retain navigation', in_array( 'Bookings', $labels, true ) && in_array( 'Reservations', $labels, true ) );

if ( ! $embedded ) {
	// In wp-admin, Jetpack enqueues its editor after enqueue_block_editor_assets.
	add_action( 'admin_enqueue_scripts', static function () {
		wp_enqueue_script( 'jetpack-blocks-editor', 'https://example.test/blocks.js', array(), 'test', true );
		wp_register_script( 'editor-alias', false, array( 'jetpack-blocks-editor' ) );
		wp_enqueue_script( 'editor-alias' );
		wp_enqueue_script( 'editor-plugin', 'https://example.test/editor.js?lang=en#app', array(), 'v2', true );
		wp_enqueue_style( 'editor-theme', 'https://example.test/theme.css', array(), 'v3' );
		wp_enqueue_style( 'editor-direction', 'https://example.test/layout.css', array(), 'v4' );
		wp_style_add_data( 'editor-direction', 'rtl', 'replace' );
		wp_styles()->text_direction = 'rtl';
	} );
	add_filter( 'style_loader_src', static fn ( $src, $handle ) => 'editor-theme' === $handle ? $src . '&theme=dark' : $src, 10, 2 );
	$assets = rest_do_request( new WP_REST_Request( 'GET', '/wp/v2/editor/assets' ) )->get_data();
	$blocks = $assets['scripts']['jetpack-blocks-editor'];
	eq( 'Jetpack blocks use the final versioned URL', array( $blocks['src'], $blocks['version'] ), array( 'https://example.test/blocks.js?ver=test', null ) );
	$alias = $assets['scripts']['editor-alias'];
	eq( 'a script alias has only its dependencies', array( $alias['src'], $alias['deps'] ), array( '', array( 'jetpack-blocks-editor' ) ) );
	$theme = $assets['styles']['editor-theme'];
	$rtl = $assets['styles']['editor-direction'];
	eq( 'a replacement stylesheet uses the right-to-left URL', array( $rtl['src'], $rtl['version'] ), array( 'https://example.test/layout-rtl.css?ver=v4', null ) );
	$plugin = $assets['scripts']['editor-plugin'];
	eq( 'the editor gets one version between the query and fragment', array( $plugin['src'], $plugin['version'] ), array( 'https://example.test/editor.js?lang=en&ver=v2#app', null ) );
	eq( 'the theme uses the filtered stylesheet URL without a second version', array( $theme['src'], $theme['version'] ), array( 'https://example.test/theme.css?ver=v3&theme=dark', null ) );
	check( 'the sidebar hook runs after the blocks load', ! empty( $assets['inline_scripts']['after']['jetpack-blocks-editor'] ) );

	wp_set_current_user( 0 );
	add_filter( 'wp_die_handler', static fn () => static function ( $message, $title, $args ) {
		throw new RuntimeException( $message, $args['response'] );
	}, PHP_INT_MAX );
	try {
		sp_admin_render_page();
		check( 'the dashboard requires access', false );
	} catch ( RuntimeException $error ) {
		eq( 'the refusal names the host dashboard', array( $error->getCode(), $error->getMessage() ), array( 403, 'You cannot access Spacefast Dashboard.' ) );
	}
}
finish( $embedded ? 'admin_hosted_embedded' : 'admin_hosted' );
