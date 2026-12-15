<?php

declare(strict_types=1);

namespace SpacePress\Wp;

use SpacePress\Db;
use SpacePress\Seam;
use SpacePress\Viewer;

/** An authenticated editor's canonical item. Its slug may be missing or shared with a public post. */
final class CanvasItem {
	private readonly ?string $slug;
	private readonly ?array $path;

	public function __construct(
		private readonly string $collection,
		private readonly \WP_Post $post,
		private readonly array $spec,
		array $fields,
		array $params,
	) {
		$path       = $params[ $fields['path'] ?? '' ] ?? null;
		$this->path = null === $path ? null : (array) $path;
		$this->slug = $params[ $fields['slug'] ?? '' ] ?? null;
	}

	public function matches( string $collection, array $selector ): bool {
		if ( $this->collection !== $collection ) {
			return false;
		}
		if ( isset( $selector['path'] ) ) {
			return Seam::path_segments( $selector['path'] ) === $this->path;
		}
		$where = Seam::toPhp( $selector['where'] );
		return array( $this->spec['primaryKey'] => $this->post->ID ) === $where
			|| ( null !== $this->slug && isset( $this->spec['slug'] ) && array( $this->spec['slug'] => $this->slug ) === $where );
	}

	public function read( Db $db, Viewer $viewer, array $opts ): ?array {
		$where = array( $this->spec['primaryKey'] => $this->post->ID );
		$read  = fn () => $db->findFirst( $this->collection, array( 'where' => $where ) + $opts, $viewer );
		$store = $db->store();
		return 'auto-draft' === $this->post->post_status && $store instanceof CompositeStore
			? $store->posts->with_auto_draft( $this->collection, $this->post->ID, $read )
			: $read();
	}
}
