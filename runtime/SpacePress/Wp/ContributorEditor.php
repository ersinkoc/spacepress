<?php

declare(strict_types=1);

namespace SpacePress\Wp;

use SpacePress\Access;

/** Gutenberg on a writer's own submission, without granting WordPress's blog-wide edit_posts. */
final class ContributorEditor {

	public static function allowed( \WP_Post $post ): bool {
		$collection = CoreAccess::collection( $post->post_type );
		if ( null === $collection || ! post_type_supports( $post->post_type, 'editor' ) ) {
			return false;
		}
		$viewer = CoreAccess::viewer();
		$spec   = Plugin::instance()?->schema->collection( $collection );

		return null !== $viewer && Access::contributes( $spec['access']['update'] ?? array(), $viewer )
			&& current_user_can( 'edit_post', $post->ID );
	}

	/**
	 * Core checks edit_post for Notes, then denies the type/status query to anyone without
	 * edit_posts. Keep core's validation, query and per-note permissions. Only its protected
	 * parameter error for Gutenberg's single-document query can be relaxed.
	 */
	public static function endpoints( array $routes ): array {
		foreach ( $routes['/wp/v2/comments'] ?? array() as $key => $endpoint ) {
			$check = $endpoint['permission_callback'] ?? null;
			if ( ! is_array( $check ) || 'get_items_permissions_check' !== ( $check[1] ?? null )
				|| ! is_object( $check[0] ) || \WP_REST_Comments_Controller::class !== get_class( $check[0] ) ) {
				continue;
			}
			$routes['/wp/v2/comments'][ $key ]['permission_callback'] = static function ( $request ) use ( $check ) {
				$result = $check( $request );
				if ( ! is_wp_error( $result ) || 'rest_forbidden_param' !== $result->get_error_code()
					|| 'note' !== $request['type'] || ! in_array( (array) $request['status'], array( array( 'approve' ), array( 'all' ) ), true )
					// WordPress searches reviewer email addresses and IPs as well as the note text.
					|| '' !== (string) $request['search']
					|| ! empty( $request['author'] ) || ! empty( $request['author_exclude'] ) || ! empty( $request['author_email'] ) ) {
					return $result;
				}
				$ids = (array) $request['post'];
				if ( 1 !== count( $ids ) || (int) ( $ids[0] ?? 0 ) <= 0 ) {
					return $result;
				}
				$post = get_post( (int) $ids[0] );

				return $post instanceof \WP_Post && self::allowed( $post ) ? true : $result;
			};
		}

		return $routes;
	}

	/** Core's edit context includes the reviewer's email, IP address and user agent. */
	public static function note( $response, $comment ) {
		if ( 'note' !== $comment->comment_type ) {
			return $response;
		}
		$post = get_post( (int) $comment->comment_post_ID );
		if ( $post instanceof \WP_Post && self::allowed( $post ) ) {
			$data = $response->get_data();
			unset( $data['author_email'], $data['author_ip'], $data['author_user_agent'] );
			$response->set_data( $data );
		}

		return $response;
	}
}
