<?php
declare(strict_types=1);
namespace SpacePress;

/**
 * A JavaScript Blob, or a File when $name is set. The bytes are immutable.
 *
 * text(), arrayBuffer() and bytes() return already-fulfilled promises. stream() is a ReadableStream
 * with one Uint8Array chunk per non-empty part, as Node 22 streams an in-memory Blob: nested Blobs
 * contribute their own parts, and slice() cuts the parts it spans. $parts holds those byte lengths.
 */
final class JsBlob {

	/** @param list<int> $parts */
	public function __construct( public readonly string $bytes, public readonly string $type = '', public readonly ?string $name = null, public readonly int|float $lastModified = 0, public readonly array $parts = array() ) { // phpcs:ignore WordPress.NamingConventions.ValidVariableName.VariableNotSnakeCase -- Preserve the existing PHP variable name.
		assert( array_sum( $parts ) === strlen( $bytes ) );
	}

	public static function construct( string $constructor, array $a ): self {
		$file = 'File' === $constructor;
		if ( $file && count( $a ) < 2 ) {
			throw new JsError( "Failed to construct 'File': 2 arguments required", 'TypeError' ); }
		$source  = array_key_exists( 0, $a ) ? $a[0] : JsUndefined::Value;
		$options = $a[ $file ? 2 : 1 ] ?? JsUndefined::Value;
		if ( JsUndefined::Value !== $source && ! is_object( $source ) ) {
			throw new JsError( 'The provided value cannot be converted to a sequence', 'TypeError' ); }
		if ( ! Js::isNullish( $options ) && ! is_object( $options ) ) {
			throw new JsError( 'The provided options are not an object', 'TypeError' ); }
		$endings_arg = Js::isNullish( $options ) ? JsUndefined::Value : Js::dynamicGet( $options, 'endings' );
		$type_arg    = Js::isNullish( $options ) ? JsUndefined::Value : Js::dynamicGet( $options, 'type' );
		$endings     = JsUndefined::Value === $endings_arg ? 'transparent' : Js::str( $endings_arg );
		if ( 'transparent' !== $endings && 'native' !== $endings ) {
			throw new JsError( "The provided value '" . $endings . "' is not a valid enum value of type EndingType", 'TypeError' ); }
		$bytes = '';
		$parts = array();
		$iter  = JsUndefined::Value === $source ? null : JsIter::open( $source );
		while ( $iter?->step() ) {
			$part = $iter->value;
			if ( $part instanceof self ) {
				array_push( $parts, ...$part->parts );
				$bytes .= $part->bytes;
				continue; }
			try {
				$chunk = self::part( $part, 'native' === $endings );
			} catch ( \Throwable $error ) {
				$iter->abrupt();
				throw $error;
			}
			if ( '' !== $chunk ) {
				$parts[] = strlen( $chunk );
				$bytes  .= $chunk; }
		}
		$type = JsUndefined::Value === $type_arg ? '' : self::normal_type( Js::str( $type_arg ) );
		if ( ! $file ) {
			return new self( $bytes, $type, null, 0, $parts ); }
		$last_modified_arg = Js::isNullish( $options ) ? JsUndefined::Value : Js::dynamicGet( $options, 'lastModified' );
		$lastModified      = JsUndefined::Value === $last_modified_arg ? null : Js::toNumber( $last_modified_arg ); // phpcs:ignore WordPress.NamingConventions.ValidVariableName.VariableNotSnakeCase -- Preserve the existing PHP variable name.
		$lastModified ??= Js::now(); // phpcs:ignore WordPress.NamingConventions.ValidVariableName.VariableNotSnakeCase -- Preserve the existing PHP variable name.
		$lastModified   = is_float( $lastModified ) && ! is_finite( $lastModified ) ? 0 : Js::toInteger( $lastModified ); // phpcs:ignore WordPress.NamingConventions.ValidVariableName.VariableNotSnakeCase -- Preserve the existing PHP variable name.
		return new self( $bytes, $type, Js::str( $a[1] ), $lastModified, $parts ); // phpcs:ignore WordPress.NamingConventions.ValidVariableName.VariableNotSnakeCase -- Preserve the existing PHP variable name.
	}

	/** The part lengths that cover bytes [$from, $to). */
	private function parts_in( int $from, int $to ): array {
		$out   = array();
		$start = 0;
		foreach ( $this->parts as $length ) {
			$end   = $start + $length;
			$piece = min( $end, $to ) - max( $start, $from );
			if ( $piece > 0 ) {
				$out[] = $piece; }
			$start = $end;
		}
		return $out;
	}

	private static function part( mixed $part, bool $native_endings ): string {
		if ( $part instanceof JsArrayBuffer ) {
			return $part->bytes; }
		if ( $part instanceof JsTypedArray || $part instanceof JsDataView ) {
			return $part->bytes(); }
		$text = Js::str( $part );
		return $native_endings ? preg_replace( '/\r?\n/', PHP_EOL, $text ) : $text;
	}

	/** The type is lowercased; any character outside U+0020..U+007E makes it empty. */
	private static function normal_type( string $type ): string {
		return preg_match( '/^[\x20-\x7E]*$/D', $type ) ? strtolower( $type ) : '';
	}

	public function get( string $key ): mixed {
		return match ( $key ) {
			'size' => strlen( $this->bytes ), 'type' => $this->type,
			'name' => $this->name ?? null, 'lastModified' => null === $this->name ? null : $this->lastModified, // phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Preserve the existing PHP property name.
			'webkitRelativePath' => null === $this->name ? null : '',
			default => null,
		};
	}

	public function call( string $name, array $a ): mixed {
		$get = static fn ( int $i ): mixed => array_key_exists( $i, $a ) ? $a[ $i ] : JsUndefined::Value;
		switch ( $name ) {
			case 'slice':
				[$from, $to] = JsTypedArray::range( $get( 0 ), $get( 1 ), strlen( $this->bytes ) );
				$type        = $get( 2 ) === JsUndefined::Value ? '' : self::normal_type( Js::str( $get( 2 ) ) );
				return new self( $to > $from ? substr( $this->bytes, $from, $to - $from ) : '', $type, null, 0, $this->parts_in( $from, $to ) );
			case 'text':
				return JsPromise::from( JsText::decode( $this->bytes ) );
			case 'arrayBuffer':
				return JsPromise::from( new JsArrayBuffer( $this->bytes ) );
			case 'bytes':
				return JsPromise::from( JsTypedArray::fromBytes( $this->bytes ) );
			case 'stream':
				$bytes = $this->bytes;
				$parts = $this->parts;
				$at    = 0;
				// One chunk per pull, so a reader that cancels early never copies the rest.
				return new JsReadableStream(
					new JsObject(
						array(
							'pull' => static function ( mixed $controller ) use ( $bytes, &$parts, &$at ): JsUndefined {
								$length = array_shift( $parts );
								if ( null !== $length ) {
									Js::dynamicCallMethod( $controller, 'enqueue', new JsArray( array( JsTypedArray::fromBytes( substr( $bytes, $at, $length ) ) ) ) );
									$at += $length;
								}
								if ( array() === $parts ) {
									Js::dynamicCallMethod( $controller, 'close', new JsArray() ); }
								return JsUndefined::Value;
							},
						)
					),
					new JsObject( array( 'highWaterMark' => 0 ) )
				);
		}
		throw new JsError( $name . ' is not a function', 'TypeError' );
	}
}
