<?php

declare(strict_types=1);

namespace SpacePress\Wp;

use SpacePress\Access;
use SpacePress\HttpError;
use SpacePress\Viewer;
use SpacePress\Wp\Abilities\JsonSchema;
use SpacePress\Wp\Abilities\Register;

/** Editor discovery for the active build. Never accepts a viewer or a version from a client. */
final class Editing {
	public static function operation( string $app ): array {
		return array(
			'name'        => "$app/editing-describe",
			'op'          => 'editing-describe',
			'agents'      => true,
			'label'       => 'Describe editing destinations',
			'description' => 'List the current viewer’s destinations and resolve an optional app-relative path to its editable record.',
			'input'       => JsonSchema::input(
				array(
					'path' => array(
						'type'      => 'string',
						'maxLength' => 2048,
					),
				)
			) + array( 'additionalProperties' => false ),
			'output'      => array(
				'type'       => 'object',
				'required'   => array( 'current', 'destinations' ),
				'properties' => array(
					'current'      => array( 'type' => array( 'object', 'null' ) ),
					'destinations' => array(
						'type'  => 'array',
						'items' => array( 'type' => 'object' ),
					),
				),
			),
			'annotations' => array(
				'readonly'   => true,
				'idempotent' => true,
			),
			'rule'        => array( array( 'role' => 'authenticated' ), 'read', 'describe editing destinations' ),
			'spacepress'  => array( 'editing' => 'describe' ),
			'run'         => static function ( array $input ): array {
				if ( ! is_user_logged_in() ) {
					throw Access::deny( null, 'describe editing destinations' );
				}
				if ( array_diff_key( $input, array( 'path' => true ) ) ) {
					throw HttpError::invalidInput( 'Only path is accepted', '' );
				}
				if ( array_key_exists( 'path', $input ) && ! self::valid_path( $input['path'] ) ) {
					throw HttpError::invalidInput( 'Expected a local path without a query or fragment', '/path' );
				}
				return self::describe( $input['path'] ?? null );
			},
		);
	}

	private static function valid_path( mixed $path ): bool {
		return is_string( $path ) && str_starts_with( $path, '/' ) && ! str_starts_with( $path, '//' )
			&& strlen( $path ) <= 2048 && ! preg_match( '/[?#\\\\\x00-\x1f\x7f]|%(?![0-9a-f]{2})/i', $path )
			&& ! preg_match( '/%2f/i', $path ) && mb_check_encoding( rawurldecode( $path ), 'UTF-8' )
			&& ! preg_match( '~(?:^|/)\.{1,2}(?:/|$)|[\\\\\x00-\x1f\x7f]~', rawurldecode( $path ) );
	}

	/** A saved item can link back only through its own viewer-readable, local page. */
	public static function view_path( string $name, array $row ): ?string {
		$plugin = Runtime::plugin();
		$viewer = CoreAccess::viewer();
		$urls   = KindUrls::instance();
		if ( null === $plugin || null === $viewer?->user || null === $urls || null !== $plugin->schema->frontend() ) {
			return null;
		}
		$spec = $plugin->schema->collection( $name );
		$id   = (int) ( $row[ $spec['primaryKey'] ] ?? 0 );
		if ( $id <= 0 || ! isset( $spec['url'] ) || ! KindUrls::patternReadable( $spec, $viewer ) || ! current_user_can( 'edit_post', $id ) ) {
			return null;
		}
		$post = get_post( $id );
		if ( ! ( $post instanceof \WP_Post ) || $post->post_type !== $spec['wp']['postType'] || 'publish' !== $post->post_status || ! KindUrls::published( $post ) ) {
			return null;
		}
		$path = $urls->path( $name, $post );
		if ( null === $path || ! self::valid_path( $path ) || Feeds::owns_path( $path ) ) {
			return null;
		}
		$router = AppRouter::instance();
		if ( null !== $router && $router->editing_record( $path, $viewer ) !== array( $id, $name ) ) {
			return null;
		}

		return user_trailingslashit( $path );
	}

	/** @return array{current: ?array, destinations: list<array>} */
	public static function describe( ?string $path = null ): array {
		$plugin = Runtime::plugin();
		$viewer = CoreAccess::viewer();
		if ( null === $plugin || null !== $plugin->unavailable() || null === $viewer?->user ) {
			return array(
				'current'      => null,
				'destinations' => array(),
			);
		}
		$plugin->app();
		$destinations = self::destinations( $plugin, $viewer );
		$current      = null;
		if ( null !== $path && self::valid_path( $path ) && AgentScope::may( 'write' ) && null === $plugin->schema->frontend() ) {
			$current = self::current( $plugin, $viewer, $path, $destinations );
		}
		return array(
			'current'      => $current,
			'destinations' => $destinations,
		);
	}

	private static function current( Plugin $plugin, Viewer $viewer, string $path, array $destinations ): ?array {
		if ( Feeds::owns_path( $path ) ) {
			return null;
		}
		$router = AppRouter::instance();
		if ( null !== $router ) {
			$record = $router->editing_record( $path, $viewer );
			if ( null === $record ) {
				return null;
			}
			list( $id, $collection ) = $record;
		} else {
			$id         = url_to_postid( home_url( $path ) );
			$collection = null;
		}
		$post = $id > 0 ? get_post( $id ) : null;
		return $post instanceof \WP_Post && 'auto-draft' !== $post->post_status
			? self::record( $plugin, $viewer, $post, $collection, $destinations )
			: null;
	}

	/** Resolve the editor's record directly, even before WordPress assigns a permalink. */
	public static function canvas_path( \WP_Post $post, string $collection, Viewer $viewer ): ?string {
		$plugin = Runtime::plugin();
		$urls   = KindUrls::instance();
		if ( null === $plugin || null !== $plugin->unavailable() || null === $urls || null === $viewer->user
			|| null !== AgentScope::current() || null !== $plugin->schema->frontend() ) {
			return null;
		}
		$plugin->app();
		$record = self::record( $plugin, $viewer, $post, $collection, self::destinations( $plugin, $viewer ) );
		$spec   = $plugin->schema->collection( $collection );
		if ( empty( $record['inplace'] ) || ! isset( $spec['url'] ) || ! KindUrls::patternReadable( $spec, $viewer ) ) {
			return null;
		}
		$path = $urls->path( $collection, $post, canvas: true );
		return null !== $path && self::valid_path( $path ) && ! Feeds::owns_path( $path ) ? $path : null;
	}

	private static function record( Plugin $plugin, Viewer $viewer, \WP_Post $post, ?string $collection, array $destinations ): ?array {
		$id = $post->ID;
		if ( in_array( $post->post_status, array( 'trash', 'inherit' ), true ) || ! current_user_can( 'read_post', $id ) || ! current_user_can( 'edit_post', $id ) ) {
			return null;
		}
		foreach ( $destinations as $entry ) {
			if ( ( $entry['postType'] ?? null ) !== $post->post_type ) {
				continue;
			}
			if ( 'collection' === $entry['kind'] ) {
				$name = $entry['id'];
				$spec = $plugin->schema->collection( $name );
				if ( ( null !== $collection && $name !== $collection ) || ! ( $spec['api']['get'] ?? true ) || ! ( $spec['api']['update'] ?? true )
					|| ! self::granted( $plugin, Register::kebab( $name ) . '-get' )
					|| ! self::granted( $plugin, Register::kebab( $name ) . '-update' ) ) {
					return null;
				}
				// Add New belongs to the creator under the create rule until the first save.
				if ( 'auto-draft' === $post->post_status ) {
					if ( (int) $post->post_author !== $viewer->user['id'] || ! in_array( 'create', $entry['actions'], true ) ) {
						return null;
					}
				} elseif ( ! CoreAccess::covers( $name, 'read', $id, $viewer ) || ! CoreAccess::covers( $name, 'update', $id, $viewer ) ) {
					return null;
				}
				$collection = $name;
			} elseif ( null !== $collection ) {
				return null;
			}
			$record = array(
				'kind'       => 'record',
				'id'         => $id,
				'collection' => $collection,
				'postType'   => $post->post_type,
				'actions'    => array( 'edit' ),
			);
			// A site may install the admin and runtime independently. Older admins and
			// schema-only forms keep the ordinary record editor.
			if ( function_exists( 'sp_admin_inplace_request' ) && post_type_supports( $post->post_type, 'editor' )
				&& ( null === $collection || ! empty( $spec['content'] ) ) ) {
				$record['inplace'] = true;
			}
			return $record;
		}
		return null;
	}

	private static function granted( Plugin $plugin, string $operation ): bool {
		$allowed = AgentScope::current()['abilities'] ?? null;
		return null === $allowed || AgentScope::listed( Register::kebab( $plugin->schema->name() ) . '/' . $operation, $allowed );
	}

	private static function entry( string $kind, string $name, array $spec, bool $create = false ): array {
		$entry = array(
			'kind'    => $kind,
			'id'      => $name,
			'label'   => $spec['label'] ?? $name,
			'actions' => $create && AgentScope::may( 'write' ) ? array( 'read', 'create' ) : array( 'read' ),
		);
		if ( ! empty( $spec['ui']['icon'] ) ) {
			$entry['icon'] = $spec['ui']['icon'];
		}
		$singular = $spec['ui']['singularLabel'] ?? $spec['singularLabel'] ?? null;
		if ( ! empty( $singular ) ) {
			$entry['singularLabel'] = $singular;
		}
		if ( isset( $spec['wp']['postType'] ) ) {
			$entry['postType'] = $spec['wp']['postType'];
		}
		if ( ! empty( $spec['commerce'] ) ) {
			$entry['commerce'] = true;
		}
		return $entry;
	}

	/** Return metadata only. Never copy a schema, a record's fields or a callback into a response. */
	private static function destinations( Plugin $plugin, Viewer $viewer ): array {
		$out    = array();
		$scope  = AgentScope::current();
		$grants = 'subscriber' === ( $viewer->user['role'] ?? null ) ? CoreAccess::contributions( $plugin, $viewer ) : array();
		foreach ( $plugin->schema->collections() as $name => $spec ) {
			if ( $grants && ! isset( $grants[ $name ] ) ) {
				continue;
			}
			$key = Register::kebab( (string) $name );
			if ( ! empty( $spec['ui']['hidden'] ) || ! empty( $spec['auth'] ) || ! ( $spec['api']['list'] ?? true )
				|| ( null !== $scope && ! ( $spec['agents'] ?? true ) ) || ! self::granted( $plugin, "$key-list" )
				|| ( ! AgentScope::may( 'personal' ) && 'order' === ( $spec['commerce'] ?? null ) ) ) {
				continue;
			}
			$rules = Access::collectionRules( $spec );
			if ( false === Access::evaluate( $rules['read'], $viewer, 'read', null, null, $name ) ) {
				continue;
			}
			// A data-dependent create rule can only be decided by the actual write.
			$create = ( $spec['api']['create'] ?? true ) && empty( $spec['commerce'] ) && self::granted( $plugin, "$key-create" )
				&& ! isset( $rules['create']['fn'] ) && true === Access::evaluate( $rules['create'], $viewer, 'create' );
			$out[]  = self::entry( 'collection', (string) $name, $spec, $create );
		}
		if ( $grants ) {
			return $out;
		}
		foreach ( $plugin->schema->globals() as $name => $spec ) {
			if ( ! empty( $spec['ui']['hidden'] ) || ( null !== $scope && ! ( $spec['agents'] ?? true ) )
				|| ! self::granted( $plugin, 'global-' . Register::kebab( $name ) . '-get' )
				|| true !== Access::evaluate( Access::globalRules( $spec )['read'], $viewer, 'read' ) ) {
				continue;
			}
			$out[] = self::entry( 'global', $name, $spec );
		}
		if ( null !== ( $scope['abilities'] ?? null ) ) {
			return $out;
		}
		$types = get_post_types(
			array(
				'show_ui'      => true,
				'show_in_menu' => true,
				'show_in_rest' => true,
			),
			'objects'
		);
		foreach ( self::native_types( $plugin, $types ) as $type ) {
			if ( 'page' === $type->name && ! self::pages_relevant( $plugin ) ) {
				continue;
			}
			$out[] = self::entry(
				'postType',
				$type->name,
				array(
					'label'         => $type->labels->name,
					'singularLabel' => $type->labels->singular_name,
					'wp'            => array( 'postType' => $type->name ),
				),
				current_user_can( $type->cap->create_posts )
			);
		}
		if ( current_user_can( 'upload_files' ) && ( ! function_exists( 'sp_admin_media_relevant' ) || sp_admin_media_relevant() ) ) {
			$out[] = self::entry( 'media', 'media', array( 'label' => __( 'Media' ) ) );
		}
		if ( null === $scope && current_user_can( 'list_users' ) ) {
			$out[] = self::entry( 'users', 'users', array( 'label' => __( 'Users' ) ) );
		}
		if ( null === $scope && current_user_can( 'manage_options' ) ) {
			$out[] = self::entry( 'settings', 'settings', array( 'label' => __( 'Settings' ) ) );
			if ( function_exists( 'sp_admin_reading_relevant' ) && sp_admin_reading_relevant() ) {
				$out[] = self::entry( 'reading', 'reading', array( 'label' => __( 'Reading' ) ) );
			}
		}
		if ( null === $scope && current_user_can( 'edit_theme_options' ) && null === $plugin->schema->frontend() ) {
			// A separately installed admin knows which parts of the layout are mounted.
			if ( function_exists( 'sp_admin_styles_relevant' ) ? sp_admin_styles_relevant() : ThemeStyles::has_layer() ) {
				$out[] = self::entry( 'styles', 'styles', array( 'label' => __( 'Styles' ) ) );
			}
			if ( function_exists( 'sp_admin_navigation_relevant' ) && sp_admin_navigation_relevant() ) {
				$out[] = self::entry( 'navigation', 'navigation', array( 'label' => __( 'Navigation' ) ) );
			}
		}
		return $out;
	}

	/** Native editors are separate from typed collections, media and layout internals. */
	public static function native_types( Plugin $plugin, array $types ): array {
		unset( $types['attachment'], $types['wp_template'], $types['wp_template_part'], $types['wp_theme'] );
		foreach ( $plugin->schema->collections() as $collection ) {
			if ( isset( $collection['wp']['postType'] ) ) {
				unset( $types[ $collection['wp']['postType'] ] );
			}
		}
		return array_filter( $types, static fn ( $type ) => current_user_can( $type->cap->edit_posts ) );
	}

	public static function pages_relevant( Plugin $plugin ): bool {
		$app = $plugin->schema->app();
		if ( null === $app || ! empty( $app['content'] ) ) {
			return true;
		}
		return ! empty(
			get_posts(
				array(
					'post_type'    => 'page',
					'fields'       => 'ids',
					'numberposts'  => 1,
					'post_status'  => array( 'publish', 'draft', 'future', 'pending', 'private' ),
					'post__not_in' => array_values( RoutePages::instance()?->pages() ?? array() ),
				)
			)
		);
	}
}
