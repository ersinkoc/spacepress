<?php
declare(strict_types=1);
namespace SpacePress;

/**
 * A JavaScript integer or float TypedArray: a view of $length elements starting at byte $offset
 * of a shared JsArrayBuffer. Algorithms follow ECMA-262 §23.2 (and Boa's builtins/typed_array).
 * Element bytes are little-endian, as Node reports on every platform WordPress runs on.
 */
final class JsTypedArray {

	/** name => [bytes per element, pack format, kind] */
	public const KINDS = array(
		'Int8Array'         => array( 1, 'c', 'int' ),
		'Uint8Array'        => array( 1, 'C', 'int' ),
		'Uint8ClampedArray' => array( 1, 'C', 'clamp' ),
		'Int16Array'        => array( 2, 's', 'int' ),
		'Uint16Array'       => array( 2, 'v', 'int' ),
		'Int32Array'        => array( 4, 'l', 'int' ),
		'Uint32Array'       => array( 4, 'V', 'int' ),
		'Float32Array'      => array( 4, 'g', 'float' ),
		'Float64Array'      => array( 8, 'e', 'float' ),
	);

	public readonly int $size;

	/** A Node Buffer is a Uint8Array with Buffer-specific methods. */
	public bool $node_buffer = false;

	public function __construct( public readonly string $kind, public readonly JsArrayBuffer $buffer, public readonly int $offset, public readonly int $length ) {
		$this->size = self::KINDS[ $kind ][0];
	}

	/** A Uint8Array over its own copy of these bytes. */
	public static function fromBytes( string $bytes ): self { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- Preserve the existing PHP method name.
		return new self( 'Uint8Array', new JsArrayBuffer( $bytes ), 0, strlen( $bytes ) );
	}

	public static function isKind( mixed $name ): bool { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- Preserve the existing PHP method name.
		return is_string( $name ) && array_key_exists( $name, self::KINDS ); }

	public static function allocate( string $kind, int $length ): self {
		$size = self::KINDS[ $kind ][0];
		if ( ! JsArrayBuffer::can_allocate( $length * $size ) ) {
			throw new JsError( 'Array buffer allocation failed', 'RangeError' ); }
		return new self( $kind, new JsArrayBuffer( str_repeat( "\0", $length * $size ) ), 0, $length );
	}

	/** `new XArray(...)`: length, typed array, ArrayBuffer (+offset, length), or iterable/array-like. */
	public static function construct( string $kind, array $a ): self {
		$first = array_key_exists( 0, $a ) ? $a[0] : JsUndefined::Value;
		$size  = self::KINDS[ $kind ][0];
		if ( $first instanceof JsArrayBuffer ) {
			$offset     = JsArrayBuffer::byteCount( $a[1] ?? JsUndefined::Value );
			$length_arg = array_key_exists( 2, $a ) ? $a[2] : JsUndefined::Value;
			if ( 0 !== $offset % $size ) {
				throw new JsError( 'start offset of ' . $kind . ' should be a multiple of ' . $size, 'RangeError' ); }
			$byteLength = $first->byteLength(); // phpcs:ignore WordPress.NamingConventions.ValidVariableName.VariableNotSnakeCase -- Preserve the existing PHP variable name.
			if ( JsUndefined::Value === $length_arg ) {
				if ( 0 !== $byteLength % $size ) { // phpcs:ignore WordPress.NamingConventions.ValidVariableName.VariableNotSnakeCase -- Preserve the existing PHP variable name.
					throw new JsError( 'byte length of ' . $kind . ' should be a multiple of ' . $size, 'RangeError' ); }
				if ( $offset > $byteLength ) { // phpcs:ignore WordPress.NamingConventions.ValidVariableName.VariableNotSnakeCase -- Preserve the existing PHP variable name.
					throw new JsError( 'Start offset ' . $offset . ' is outside the bounds of the buffer', 'RangeError' ); }
				return new self( $kind, $first, $offset, intdiv( $byteLength - $offset, $size ) ); // phpcs:ignore WordPress.NamingConventions.ValidVariableName.VariableNotSnakeCase -- Preserve the existing PHP variable name.
			}
			$length = JsArrayBuffer::byteCount( $length_arg );
			if ( $offset + $length * $size > $byteLength ) { // phpcs:ignore WordPress.NamingConventions.ValidVariableName.VariableNotSnakeCase -- Preserve the existing PHP variable name.
				throw new JsError( 'Invalid typed array length: ' . $length, 'RangeError' ); }
			return new self( $kind, $first, $offset, $length );
		}
		if ( ! Js::is_object_value( $first ) ) {
			return self::allocate( $kind, JsArrayBuffer::byteCount( $first ) );
		}
		if ( $first instanceof \Closure || $first instanceof JsDataView || $first instanceof JsBlob ) {
			return self::allocate( $kind, 0 );
		}
		return self::from_source( $kind, $first );
	}

	public static function from( string $kind, array $a ): self {
		$mapper = array_key_exists( 1, $a ) ? $a[1] : JsUndefined::Value;
		$map    = JsUndefined::Value === $mapper ? null : Js::callback( $mapper, array_key_exists( 2, $a ) ? $a[2] : JsUndefined::Value );
		return self::from_source( $kind, Js::requirePresent( $a[0] ?? JsUndefined::Value ), $map );
	}

	/** Iterables are exhausted before mapping. Array-like reads interleave with conversion. */
	private static function from_source( string $kind, mixed $source, ?\Closure $map = null ): self {
		if ( $source instanceof JsArray ) {
			$values = $source->a;
		} elseif ( $source instanceof self ) {
			// Snapshot bytes only when copying directly or when a mapper could mutate the source.
			if ( null !== $map || $kind === $source->kind ) {
				$source = new self( $source->kind, new JsArrayBuffer( $source->bytes() ), 0, $source->length );
				if ( null === $map ) {
					return $source; }
			}
			$out = self::allocate( $kind, $source->length );
			for ( $i = 0; $i < $source->length; $i++ ) {
				$value = $source->at( $i );
				$out->put( $i, null === $map ? $value : Js::toNumber( $map( $value, $i ) ) ); }
			return $out;
		} elseif ( Js::has_native_iterator( $source ) ) {
			$values = iterator_to_array( Js::dynamicIterator( $source ), false );
		} else {
			$iter = JsIter::try_open_custom( $source );
			if ( null === $iter ) {
				$length = Js::toLength( Js::dynamicGet( $source, 'length' ) );
				$out    = self::allocate( $kind, $length );
				for ( $i = 0; $i < $length; $i++ ) {
					$value = Js::dynamicGet( $source, (string) $i );
					$out->put( $i, Js::toNumber( null === $map ? $value : $map( $value, $i ) ) ); }
				return $out;
			}
			$values = array();
			while ( $iter->step() ) {
				$values[] = $iter->value; }
		}
		$out = self::allocate( $kind, count( $values ) );
		foreach ( $values as $i => $value ) {
			$out->put( $i, Js::toNumber( null === $map ? $value : $map( $value, $i ) ) ); }
		return $out;
	}

	public static function of( string $kind, array $a ): self {
		$out = self::allocate( $kind, count( $a ) );
		foreach ( array_values( $a ) as $i => $value ) {
			$out->put( $i, Js::toNumber( $value ) ); }
		return $out;
	}

	public function byteLength(): int { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- Preserve the existing PHP method name.
		return $this->length * $this->size; }
	public function bytes(): string {
		return substr( $this->buffer->bytes, $this->offset, $this->length * $this->size ); }

	public function at( int $index ): int|float {
		if ( 1 === $this->size && 'Int8Array' !== $this->kind ) {
			return ord( $this->buffer->bytes[ $this->offset + $index ] ); }
		return self::decode( $this->kind, substr( $this->buffer->bytes, $this->offset + $index * $this->size, $this->size ) );
	}

	/** Store an already ToNumber-converted value (IntegerIndexedElementSet). */
	public function put( int $index, int|float $value ): void {
		$bytes = self::encode( $this->kind, $value );
		$at    = $this->offset + $index * $this->size;
		if ( 1 === $this->size ) {
			$this->buffer->bytes[ $at ] = $bytes;
			return;
		}
		for ( $i = 0; $i < $this->size; $i++ ) {
			$this->buffer->bytes[ $at + $i ] = $bytes[ $i ]; }
	}

	public static function decode( string $kind, string $bytes ): int|float {
		$value = unpack( self::KINDS[ $kind ][1], $bytes )[1];
		if ( 'Int16Array' === $kind && $value >= 0x8000 ) {
			return $value - 0x10000; }
		if ( 'Int32Array' === $kind && $value >= 0x80000000 ) {
			return $value - 0x100000000; }
		if ( is_float( $value ) ) {
			return 0.0 === $value && fdiv( 1, $value ) < 0 ? -0.0 : Js::n( floor( $value ) === $value && abs( $value ) < 9007199254740992 ? (int) $value : $value ); }
		return $value;
	}

	public static function encode( string $kind, int|float $value ): string {
		[, $format, $type] = self::KINDS[ $kind ];
		if ( 'float' === $type ) {
			return pack( $format, (float) $value ); }
		if ( 'clamp' === $type ) {
			if ( is_float( $value ) && is_nan( $value ) || $value <= 0 ) {
				return "\0"; }
			if ( $value >= 255 ) {
				return "\xFF"; }
			$floor   = floor( $value );
			$half    = $value - $floor;
			$rounded = $half < 0.5 ? $floor : ( $half > 0.5 ? $floor + 1 : ( 0 === (int) $floor % 2 ? $floor : $floor + 1 ) );
			return chr( (int) $rounded );
		}
		$size   = self::KINDS[ $kind ][0];
		$modulo = 2 ** ( 8 * $size );
		if ( is_float( $value ) ) {
			if ( ! is_finite( $value ) ) {
				return str_repeat( "\0", $size ); }
			$value = fmod( $value < 0 ? ceil( $value ) : floor( $value ), (float) $modulo );
			if ( $value < 0 ) {
				$value += $modulo; }
			$value = (int) $value;
		} else {
			$value %= $modulo;
			if ( $value < 0 ) {
				$value += $modulo; }
		}
		return match ( $size ) {
			1 => chr( $value ), 2 => pack( 'v', $value ), default => pack( 'V', $value ) };
	}

	/** @return list<int|float> */
	public function values(): array {
		if ( 0 === $this->length ) {
			return array(); }
		if ( 'Uint8Array' === $this->kind || 'Uint8ClampedArray' === $this->kind ) {
			return array_values( unpack( 'C*', $this->bytes() ) ); }
		$out = array();
		for ( $i = 0; $i < $this->length; $i++ ) {
			$out[] = $this->at( $i ); }
		return $out;
	}

	/** Relative start/end against a length, as for slice/subarray/fill. */
	public static function range( mixed $start, mixed $end, int $length ): array {
		$rel = static function ( mixed $value, int $default ) use ( $length ): int { // phpcs:ignore Universal.NamingConventions.NoReservedKeywordParameterNames.defaultFound -- Preserve the existing PHP parameter name.
			if ( JsUndefined::Value === $value ) {
				return $default; }
			$n = Js::toInteger( Js::toNumber( $value ) );
			return (int) ( $n < 0 ? max( $length + $n, 0 ) : min( $n, $length ) );
		};
		return array( $rel( $start, 0 ), $rel( $end, $length ) );
	}

	/** A canonical numeric index string (CanonicalNumericIndexString), or null for an ordinary key. */
	public static function numericIndex( string $key ): int|float|null { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- Preserve the existing PHP method name.
		if ( '-0' === $key ) {
			return -0.0; }
		if ( preg_match( '/^(?:0|[1-9][0-9]{0,15})$/D', $key ) ) {
			return (int) $key; }
		if ( '' === $key || ! preg_match( '/^[-0-9.eEIinfatyN+]+$/D', $key ) ) {
			return null; }
		$n = Js::toNumber( $key );
		return Js::str( $n ) === $key ? $n : null;
	}

	public function get( string $key ): mixed {
		$index = self::numericIndex( $key );
		if ( null !== $index ) {
			return is_int( $index ) && $index >= 0 && $index < $this->length ? $this->at( $index ) : JsUndefined::Value;
		}
		return match ( $key ) {
			'length' => $this->length, 'byteLength' => $this->byteLength(), 'byteOffset' => $this->offset,
			'buffer' => $this->buffer, 'BYTES_PER_ELEMENT' => $this->size,
			default => null,
		};
	}

	public function set( string $key, mixed $value ): bool {
		$index = self::numericIndex( $key );
		if ( null === $index ) {
			return false; }
		$number = Js::toNumber( $value );
		if ( is_int( $index ) && $index >= 0 && $index < $this->length ) {
			$this->put( $index, $number ); }
		return true;
	}

	public function subarray( mixed $start, mixed $end ): self {
		[$from, $to] = self::range( $start, $end, $this->length );
		return new self( $this->kind, $this->buffer, $this->offset + $from * $this->size, max( 0, $to - $from ) );
	}

	public function slice( mixed $start, mixed $end ): self {
		[$from, $to] = self::range( $start, $end, $this->length );
		$count       = max( 0, $to - $from );
		return new self( $this->kind, new JsArrayBuffer( substr( $this->buffer->bytes, $this->offset + $from * $this->size, $count * $this->size ) ), 0, $count );
	}

	/** %TypedArray%.prototype.set(source, offset): overlapping same-buffer sources are copied first. */
	public function setFrom( mixed $source, mixed $offset ): void { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- Preserve the existing PHP method name.
		$target = Js::toInteger( Js::toNumber( JsUndefined::Value === $offset ? 0 : $offset ) );
		if ( $target < 0 ) {
			throw new JsError( 'offset is out of bounds', 'RangeError' ); }
		if ( $source instanceof self ) {
			if ( $source->length + $target > $this->length ) {
				throw new JsError( 'offset is out of bounds', 'RangeError' ); }
			if ( $source->kind === $this->kind || 1 === $this->size && 1 === $source->size && 'Int8Array' !== $this->kind && 'Int8Array' !== $source->kind ) {
				$this->buffer->bytes = substr_replace( $this->buffer->bytes, $source->bytes(), $this->offset + (int) $target * $this->size, $source->byteLength() );
				return;
			}
			foreach ( $source->values() as $i => $value ) {
				$this->put( (int) $target + $i, $value ); }
			return;
		}
		if ( is_int( $source ) || is_float( $source ) || is_bool( $source ) || null === $source || JsUndefined::Value === $source ) {
			if ( null === $source || JsUndefined::Value === $source ) {
				throw new JsError( 'Cannot convert undefined or null to object', 'TypeError' ); }
			if ( $target > $this->length ) {
				throw new JsError( 'offset is out of bounds', 'RangeError' ); }
			return;
		}
		$length = is_string( $source ) ? Js::length( $source )
			: Js::toLength( Js::dynamicGet( $source, 'length' ) );
		if ( $length + $target > $this->length ) {
			throw new JsError( 'offset is out of bounds', 'RangeError' ); }
		for ( $i = 0; $i < $length; $i++ ) {
			$this->put( (int) $target + $i, Js::toNumber( Js::dynamicGet( $source, (string) $i ) ) );
		}
	}

	public function fill( mixed $value, mixed $start, mixed $end ): self {
		$number      = Js::toNumber( $value );
		[$from, $to] = self::range( $start, $end, $this->length );
		if ( $to <= $from ) {
			return $this; }
		$bytes               = str_repeat( self::encode( $this->kind, $number ), $to - $from );
		$this->buffer->bytes = substr_replace( $this->buffer->bytes, $bytes, $this->offset + $from * $this->size, strlen( $bytes ) );
		return $this;
	}

	/** indexOf/lastIndexOf/includes with a numeric search value (strict equality, NaN only for includes). */
	public function search( string $method, mixed $value, mixed $from ): int|bool {
		$length = $this->length;
		if ( 0 === $length ) {
			return 'includes' === $method ? false : -1; }
		$k = is_int( $from ) ? $from : Js::toInteger( Js::toNumber( $from ) );
		if ( 'lastIndexOf' === $method ) {
			$k = $k < 0 ? max( -1, $length + $k ) : min( $k, $length - 1 );
			if ( ! is_int( $value ) && ! is_float( $value ) ) {
				return -1; }
			for ( $i = (int) $k; $i >= 0; $i-- ) {
				if ( Js::strictEq( $this->at( $i ), $value ) ) {
					return $i; }
			}
			return -1;
		}
		$k   = $k < 0 ? max( $length + $k, 0 ) : $k;
		$nan = 'includes' === $method && is_float( $value ) && is_nan( $value );
		if ( $k >= $length || ( ! is_int( $value ) && ! is_float( $value ) ) ) {
			return 'includes' === $method ? false : -1; }
		if ( ( 'Uint8Array' === $this->kind || 'Uint8ClampedArray' === $this->kind ) && ! $nan ) {
			if ( ! is_int( $value ) && ! ( is_float( $value ) && floor( $value ) === $value ) || $value < 0 || $value > 255 ) {
				return 'includes' === $method ? false : -1;
			}
			$hit   = strpos( $this->buffer->bytes, chr( (int) $value ), $this->offset + (int) $k );
			$found = false !== $hit && $hit < $this->offset + $length ? $hit - $this->offset : -1;
			return 'includes' === $method ? $found >= 0 : $found;
		}
		for ( $i = (int) $k; $i < $length; $i++ ) {
			$item = $this->at( $i );
			if ( $nan ? is_float( $item ) && is_nan( $item ) : Js::strictEq( $item, $value ) ) {
				return 'includes' === $method ? true : $i; }
		}
		return 'includes' === $method ? false : -1;
	}

	private function iterate( string $kind ): \Generator {
		for ( $i = 0; $i < $this->length; $i++ ) {
			yield match ( $kind ) {
				'keys'    => $i,
				'values'  => $this->at( $i ),
				'entries' => new JsArray( array( $i, $this->at( $i ) ) ),
			};
		}
	}

	/** Numeric TypedArray ordering: -0 before +0, finite values ascending, NaN last. */
	private function sorted( mixed $comparator ): array {
		if ( JsUndefined::Value === $comparator ) {
			$less = static function ( int|float $left, int|float $right ): bool {
				$left_nan  = is_float( $left ) && is_nan( $left );
				$right_nan = is_float( $right ) && is_nan( $right );
				if ( $left_nan || $right_nan ) {
					return ! $left_nan && $right_nan; }
				if ( 0.0 === (float) $left && 0.0 === (float) $right ) {
					return fdiv( 1, (float) $left ) < fdiv( 1, (float) $right ); }
				return $left < $right;
			};
		} else {
			$callback = Js::callback( $comparator );
			$less     = static fn ( int|float $left, int|float $right ): bool => Js::toNumber( $callback( $left, $right ) ) < 0;
		}
		return JsSort::sort( $this->values(), $less );
	}

	public function call( string $name, array $a ): mixed {
		if ( 'valueOf' === $name ) {
			return $this; }
		$get = static fn ( int $i ): mixed => array_key_exists( $i, $a ) ? $a[ $i ] : JsUndefined::Value;
		switch ( $name ) {
			case 'subarray':
				return $this->subarray( $get( 0 ), $get( 1 ) );
			case 'slice':
				return $this->slice( $get( 0 ), $get( 1 ) );
			case 'set':
				$this->setFrom( $get( 0 ), $get( 1 ) );
				return JsUndefined::Value;
			case 'fill':
				return $this->fill( $get( 0 ), $get( 1 ), $get( 2 ) );
			case 'copyWithin':
				$target      = self::range( $get( 0 ), JsUndefined::Value, $this->length )[0];
				[$from, $to] = self::range( $get( 1 ), $get( 2 ), $this->length );
				$count       = min( $to - $from, $this->length - $target );
				if ( $count > 0 ) {
					$bytes               = substr( $this->buffer->bytes, $this->offset + $from * $this->size, $count * $this->size );
					$this->buffer->bytes = substr_replace( $this->buffer->bytes, $bytes, $this->offset + $target * $this->size, strlen( $bytes ) );
				}
				return $this;
			case 'with':
				$index = Js::toInteger( Js::toNumber( $get( 0 ) ) );
				$index = $index < 0 ? $this->length + $index : $index;
				$value = Js::toNumber( $get( 1 ) );
				if ( $index < 0 || $index >= $this->length ) {
					throw new JsError( 'Invalid typed array index', 'RangeError' ); }
				$out = new self( $this->kind, new JsArrayBuffer( $this->bytes() ), 0, $this->length );
				$out->put( (int) $index, $value );
				return $out;
			case 'indexOf':
			case 'lastIndexOf':
			case 'includes':
				// Only an omitted lastIndexOf position starts at the end.
				$from = 'lastIndexOf' === $name && count( $a ) < 2 ? $this->length - 1 : ( $a[1] ?? 0 );
				return $this->search( $name, $a[0] ?? null, $from );
			case 'at':
				$i = Js::toInteger( Js::toNumber( $get( 0 ) ) );
				$i = $i < 0 ? $this->length + $i : $i;
				return $i >= 0 && $i < $this->length ? $this->at( (int) $i ) : JsUndefined::Value;
			case 'join':
				$separator = $get( 0 ) === JsUndefined::Value ? ',' : Js::str( $get( 0 ) );
				return implode( $separator, array_map( Js::numStr( ... ), $this->values() ) );
			case 'toString':
				return implode( ',', array_map( Js::numStr( ... ), $this->values() ) );
			case 'toLocaleString':
				$parts = array();
				foreach ( $this->values() as $value ) {
					$parts[] = Js::toLocaleString( $value, $get( 0 ), $get( 1 ) ); }
				return implode( ',', $parts );
			case 'keys':
			case 'values':
			case 'entries':
				return new JsIterator( $this->iterate( $name ), 'Array Iterator' );
			case 'reverse':
				if ( $this->length < 2 ) {
					return $this; }
				$length = $this->byteLength();
				if ( 1 === $this->size ) {
					$reversed = strrev( $this->bytes() );
				} else {
					// Bound temporary arrays and keep each element's bytes (including NaN payloads) intact.
					$reversed = '';
					for ( $end = $length; $end > 0; $end -= 32768 ) {
						$chunk     = substr( $this->buffer->bytes, $this->offset + max( 0, $end - 32768 ), min( $end, 32768 ) );
						$reversed .= implode( '', array_reverse( str_split( $chunk, $this->size ) ) );
					}
				}
				$this->buffer->bytes = strlen( $this->buffer->bytes ) === $length
					? $reversed : substr_replace( $this->buffer->bytes, $reversed, $this->offset, $length );
				return $this;
			case 'toReversed':
				$out = new self( $this->kind, new JsArrayBuffer( $this->bytes() ), 0, $this->length );
				return $out->call( 'reverse', array() );
			case 'sort':
				foreach ( $this->sorted( $get( 0 ) ) as $i => $value ) {
					$this->put( $i, $value ); }
				return $this;
			case 'toSorted':
				$out = self::allocate( $this->kind, $this->length );
				foreach ( $this->sorted( $get( 0 ) ) as $i => $value ) {
					$out->put( $i, $value ); }
				return $out;
			case 'forEach':
				$f = Js::callback( $a[0] ?? null, $get( 1 ) );
				for ( $i = 0; $i < $this->length; $i++ ) {
					$f( $this->at( $i ), $i, $this ); }
				return JsUndefined::Value;
			case 'map':
				$f   = Js::callback( $a[0] ?? null, $get( 1 ) );
				$out = self::allocate( $this->kind, $this->length );
				for ( $i = 0; $i < $this->length; $i++ ) {
					$out->put( $i, Js::toNumber( $f( $this->at( $i ), $i, $this ) ) ); }
				return $out;
			case 'filter':
				$f    = Js::callback( $a[0] ?? null, $get( 1 ) );
				$kept = array();
				for ( $i = 0; $i < $this->length; $i++ ) {
					$v = $this->at( $i );
					if ( Js::truthy( $f( $v, $i, $this ) ) ) {
						$kept[] = $v; }
				}
				return self::of( $this->kind, $kept );
			case 'some':
			case 'every':
				$f = Js::callback( $a[0] ?? null, $get( 1 ) );
				for ( $i = 0; $i < $this->length; $i++ ) {
					$hit = Js::truthy( $f( $this->at( $i ), $i, $this ) );
					if ( 'some' === $name && $hit ) {
						return true; }
					if ( 'every' === $name && ! $hit ) {
						return false; }
				}
				return 'every' === $name;
			case 'find':
			case 'findIndex':
			case 'findLast':
			case 'findLastIndex':
				$f    = Js::callback( $a[0] ?? null, $get( 1 ) );
				$last = str_starts_with( $name, 'findLast' );
				for ( $n = 0; $n < $this->length; $n++ ) {
					$i = $last ? $this->length - 1 - $n : $n;
					$v = $this->at( $i );
					if ( Js::truthy( $f( $v, $i, $this ) ) ) {
						return str_ends_with( $name, 'Index' ) ? $i : $v; }
				}
				return str_ends_with( $name, 'Index' ) ? -1 : JsUndefined::Value;
			case 'reduce':
				$f = Js::callback( $a[0] ?? null );
				$i = 0;
				if ( count( $a ) < 2 ) {
					if ( 0 === $this->length ) {
						throw new JsError( 'Reduce of empty array with no initial value', 'TypeError' ); }
					$acc = $this->at( 0 );
					$i   = 1;
				} else {
					$acc = $a[1]; }
				for ( ; $i < $this->length; $i++ ) {
					$acc = $f( $acc, $this->at( $i ), $i, $this ); }
				return $acc;
			case 'reduceRight':
				$f = Js::callback( $a[0] ?? null );
				$i = $this->length - 1;
				if ( count( $a ) < 2 ) {
					if ( 0 === $this->length ) {
						throw new JsError( 'Reduce of empty array with no initial value', 'TypeError' ); }
					$acc = $this->at( $i );
					--$i;
				} else {
					$acc = $a[1]; }
				for ( ; $i >= 0; --$i ) {
					$acc = $f( $acc, $this->at( $i ), $i, $this ); }
				return $acc;
		}
		throw new JsError( $name . ' is not a function', 'TypeError' );
	}
}
