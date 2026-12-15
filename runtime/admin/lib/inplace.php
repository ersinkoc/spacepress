<?php
/**
 * Contextual editing for the current page. Both the local bar and the hosted
 * launch resolve the public URL again as the signed-in WordPress user.
 *
 * @package SpacePress_Admin
 */

use SpacePress\Wp\AppRouter;
use SpacePress\Wp\CoreAccess;
use SpacePress\Wp\Editing;
use SpacePress\Wp\FieldBindings;
use SpacePress\Wp\RevisionVersions;

/** Translate a browser pathname to the local path expected by editing-describe. */
function sp_admin_app_path( string $path ): ?string {
	$path = (string) wp_parse_url( $path, PHP_URL_PATH );
	$base = rtrim( (string) wp_parse_url( home_url( '/' ), PHP_URL_PATH ), '/' );
	if ( '' !== $base && $base !== $path && ! str_starts_with( $path, $base . '/' ) ) {
		return null;
	}
	return $path === $base ? '/' : substr( $path, strlen( $base ) );
}

/** The record editor chosen by the active app. */
function sp_admin_record_route( array $record ): string {
	return null === $record['collection']
		? '/types/' . rawurlencode( $record['postType'] ) . '/edit/' . $record['id']
		: '/collections/' . rawurlencode( $record['collection'] ) . '/' . $record['id'];
}

/** Query hints never grant access or supply styles. A stale launch opens the normal editor. */
function sp_admin_inplace_request(): ?array {
	$route = sp_admin_initial_route();
	$query = $route['query'];
	if ( '1' !== ( $query['inplace'] ?? null ) ) {
		return null;
	}
	$back = sp_admin_return_path_request();
	$path = null !== $back ? sp_admin_app_path( $back ) : null;
	if ( null === $path || ! is_callable( array( Editing::class, 'describe' ) ) ) {
		return null;
	}
	$record = Editing::describe( $path )['current'];
	if ( empty( $record['inplace'] ) || sp_admin_record_route( $record ) !== $route['path'] || ! method_exists( AppRouter::class, 'editing_styles' ) ) {
		return null;
	}
	$index = $query['block'] ?? null;
	return array(
		'postId'   => (string) $record['id'],
		'postType' => $record['postType'],
		'block'    => is_string( $index ) && preg_match( '/^(0|[1-9][0-9]{0,5})$/D', $index ) ? (int) $index : null,
		'styles'   => AppRouter::instance()?->editing_styles( $path, $record['id'] ) ?? array(),
		'history'  => post_type_supports( $record['postType'], 'revisions' ),
	);
}

/** Resolve each editor independently, including navigation within the admin app. */
function sp_admin_page_canvas( WP_REST_Request $request ): WP_REST_Response {
	$id      = (int) $request['id'];
	$type    = get_post_type( $id );
	$version = class_exists( RevisionVersions::class ) && post_type_supports( $type, 'revisions' ) ? RevisionVersions::current() : null;
	if ( null !== $version && '1' === $request->get_param( 'history' ) ) {
		$response = new WP_REST_Response( RevisionVersions::recent( get_post( $id ) ) );
		$response->header( 'Cache-Control', 'private, no-store' );
		return $response;
	}
	$router     = AppRouter::instance();
	$path       = 'page' === $type && method_exists( AppRouter::class, 'page_layout_path' ) ? $router?->page_layout_path( $id ) : null;
	$collection = null === $path && method_exists( AppRouter::class, 'item_canvas' ) ? CoreAccess::collection( $type ) : null;
	if ( null === $collection && null === $path && is_callable( array( Editing::class, 'describe' ) ) ) {
		$permalink = get_permalink( $id );
		$path      = $permalink ? sp_admin_app_path( $permalink ) : null;
		$record    = null === $path ? null : Editing::describe( $path )['current'];
		if ( empty( $record['inplace'] ) || $record['id'] !== $id ) {
			$path = null;
		}
	}
	$layout = null;
	$styles = array();
	if ( null !== $router ) {
		try {
			if ( null !== $collection ) {
				$canvas = $router->item_canvas( get_post( $id ), $collection );
				$styles = $canvas['styles'] ?? array();
				$layout = $canvas['layout'] ?? null;
			} elseif ( null !== $path ) {
				$styles = $router->editing_styles( $path, $id );
				$layout = $router->editing_layout( $path );
			}
		} catch ( Throwable ) {
			// A layout can depend on a front-end request. The document is still editable.
			$layout = null;
		}
	}
	$creating = 'auto-draft' === get_post_status( $id );
	$response = new WP_REST_Response(
		array(
			'versionId'   => $version,
			'postId'      => (string) $id,
			'postType'    => $type,
			'layout'      => $layout,
			'imageFields' => is_callable( array( FieldBindings::class, 'image_fields' ) ) ? FieldBindings::image_fields( $type, $creating ) : array(),
			'styles'      => $styles,
			'canCopyPage' => 'page' === $type && sp_admin_can_copy_page( $id ),
		)
	);
	$response->header( 'Cache-Control', 'private, no-store' );
	return $response;
}

add_action(
	'rest_api_init',
	static function () {
		register_rest_route(
			'spacepress-admin/v1',
			'/page-canvas/(?P<id>[1-9][0-9]*)',
			array(
				'methods'             => WP_REST_Server::READABLE,
				'callback'            => 'sp_admin_page_canvas',
				'permission_callback' => static function ( WP_REST_Request $request ): bool {
					$id = (int) $request['id'];
					return is_user_logged_in() && current_user_can( 'read_post', $id ) && current_user_can( 'edit_post', $id )
						&& post_type_supports( get_post_type( $id ), 'editor' ) && null === \SpacePress\Wp\AgentScope::current();
				},
			)
		);
	}
);

// Keep the dev toolbar out of exported pages, production and embedded previews.
// The cacheable document contains only the address of a private, read-only lookup.
if ( defined( 'SP_DEV_BAR' ) && SP_DEV_BAR ) {
	add_action(
		'wp_enqueue_scripts',
		static function () {
			if ( isset( $_SERVER['HTTP_X_SPACEPRESS_EXPORT'] ) || isset( $_SERVER['HTTP_X_SPACEPRESS_PRERENDER'] ) || is_preview() ) {
				return;
			}
			wp_enqueue_script( 'spacepress-dev-bar', SP_ADMIN_PLUGIN_URL . 'dev-bar.js', array(), SP_ADMIN_VERSION, true );
			wp_add_inline_script( 'spacepress-dev-bar', 'window.spDevBarUrl = ' . wp_json_encode( admin_url( 'admin-ajax.php?action=sp_dev_bar' ), JSON_HEX_TAG ) . ';', 'before' );
		}
	);
	add_action( 'wp_ajax_sp_dev_bar', 'sp_admin_dev_bar' );
	add_action( 'wp_ajax_nopriv_sp_dev_bar', 'sp_admin_dev_bar' );
}

/** Ask again after client navigation. Never embed a user's destination in a cached page. */
function sp_admin_dev_bar() {
	nocache_headers();
	// phpcs:ignore WordPress.Security.NonceVerification.Recommended, WordPress.Security.ValidatedSanitizedInput -- read-only, local path validated before discovery.
	$back = is_string( $_GET['path'] ?? null ) ? sp_admin_sanitize_return_path( wp_unslash( $_GET['path'] ) ) : null;
	$path = null !== $back ? sp_admin_app_path( $back ) : null;
	if ( null === $path ) {
		wp_send_json( null, 400 );
	}
	if ( ! is_user_logged_in() ) {
		wp_send_json( array( 'login' => wp_login_url( home_url( $path ) ) ) );
	}
	$editing = Editing::describe( $path );
	$record  = $editing['current'];
	$links   = array();
	if ( $editing['destinations'] ) {
		$links['admin'] = sp_admin_url();
	}
	if ( null !== $record ) {
		$links['edit']    = sp_admin_url( sp_admin_record_route( $record ) );
		$links['inplace'] = ! empty( $record['inplace'] );
	}
	wp_send_json( $links );
}
