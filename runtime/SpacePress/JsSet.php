<?php
declare(strict_types=1);
namespace SpacePress;

/** JavaScript Set: the JsMap slot model with value = key. */
final class JsSet {

	/** @var list<array{0: mixed}|null> */
	private array $slots = array();
	/** @var array<string, int> */
	private array $index = array();
	private int $live    = 0;

	public function add( mixed $value ): self {
		$value = JsMap::normalize( $value );
		$k     = JsMap::key( $value );
		if ( ! isset( $this->index[ $k ] ) ) {
			$this->index[ $k ] = count( $this->slots );
			$this->slots[]     = array( $value );
			++$this->live;
		}
		return $this;
	}

	public function has( mixed $value ): bool {
		return isset( $this->index[ JsMap::key( JsMap::normalize( $value ) ) ] ); }

	public function delete( mixed $value ): bool {
		$k = JsMap::key( JsMap::normalize( $value ) );
		if ( ! isset( $this->index[ $k ] ) ) {
			return false; }
		$this->slots[ $this->index[ $k ] ] = null;
		unset( $this->index[ $k ] );
		--$this->live;
		return true;
	}

	public function clear(): void {
		foreach ( $this->slots as $i => $_ ) {
			$this->slots[ $i ] = null; }
		$this->index = array();
		$this->live  = 0;
	}

	public function size(): int {
		return $this->live; }

	public function iterate(): \Generator {
		for ( $i = 0; $i < count( $this->slots ); $i++ ) {
			if ( null !== $this->slots[ $i ] ) {
				yield $this->slots[ $i ][0]; }
		}
	}

	/** @return list<mixed> */
	public function values(): array {
		$out = array();
		foreach ( $this->slots as $slot ) {
			if ( null !== $slot ) {
				$out[] = $slot[0]; }
		}
		return $out;
	}

	/** @return array{object: mixed, size: int|float, has: \Closure, keys: \Closure} */
	private static function record( mixed $other ): array {
		if ( ! Js::is_object_value( $other ) ) {
			throw new JsError( 'Set-like argument must be an object', 'TypeError' );
		}
		$size = Js::toNumber( Js::dynamicGet( $other, 'size' ) );
		if ( is_nan( (float) $size ) ) {
			throw new JsError( 'Set-like size must be a number', 'TypeError' );
		}
		$size = Js::toInteger( $size );
		if ( $size < 0 ) {
			throw new JsError( 'Set-like size must not be negative', 'RangeError' );
		}
		$has = Js::dynamicGet( $other, 'has' );
		Js::callback( $has );
		$keys = Js::dynamicGet( $other, 'keys' );
		Js::callback( $keys );
		return array(
			'object' => $other,
			'size'   => $size,
			'has'    => $has,
			'keys'   => $keys,
		);
	}

	/** @param array{object: mixed, size: int|float, has: \Closure, keys: \Closure} $record */
	private static function record_iterator( array $record ): JsIter {
		return JsIter::fromIterator( Js::invokeWithReceiver( $record['keys'], $record['object'], array() ) );
	}

	/** @param array{object: mixed, size: int|float, has: \Closure, keys: \Closure} $record */
	private static function record_has( array $record, mixed $value ): bool {
		return Js::truthy( Js::invokeWithReceiver( $record['has'], $record['object'], array( $value ) ) );
	}

	public function union( mixed $other ): self {
		$record = self::record( $other );
		$result = new self();
		foreach ( $this->iterate() as $value ) {
			$result->add( $value );
		}
		$iter = self::record_iterator( $record );
		while ( $iter->step() ) {
			$result->add( $iter->value );
		}
		return $result;
	}

	public function intersection( mixed $other ): self {
		$record = self::record( $other );
		$result = new self();
		if ( $this->live <= $record['size'] ) {
			foreach ( $this->iterate() as $value ) {
				if ( self::record_has( $record, $value ) ) {
					$result->add( $value );
				}
			}
			return $result;
		}
		$iter = self::record_iterator( $record );
		while ( $iter->step() ) {
			if ( $this->has( $iter->value ) ) {
				$result->add( $iter->value );
			}
		}
		return $result;
	}

	public function difference( mixed $other ): self {
		$record = self::record( $other );
		$result = new self();
		foreach ( $this->iterate() as $value ) {
			$result->add( $value );
		}
		if ( $this->live <= $record['size'] ) {
			foreach ( $result->iterate() as $value ) {
				if ( self::record_has( $record, $value ) ) {
					$result->delete( $value );
				}
			}
			return $result;
		}
		$iter = self::record_iterator( $record );
		while ( $iter->step() ) {
			$result->delete( $iter->value );
		}
		return $result;
	}

	public function symmetricDifference( mixed $other ): self { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid
		$record = self::record( $other );
		$result = new self();
		foreach ( $this->iterate() as $value ) {
			$result->add( $value );
		}
		$iter = self::record_iterator( $record );
		while ( $iter->step() ) {
			if ( $this->has( $iter->value ) ) {
				$result->delete( $iter->value );
			} else {
				$result->add( $iter->value );
			}
		}
		return $result;
	}

	public function isSubsetOf( mixed $other ): bool { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid
		$record = self::record( $other );
		if ( $this->live > $record['size'] ) {
			return false;
		}
		foreach ( $this->iterate() as $value ) {
			if ( ! self::record_has( $record, $value ) ) {
				return false;
			}
		}
		return true;
	}

	public function isSupersetOf( mixed $other ): bool { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid
		$record = self::record( $other );
		if ( $this->live < $record['size'] ) {
			return false;
		}
		$iter = self::record_iterator( $record );
		while ( $iter->step() ) {
			if ( ! $this->has( $iter->value ) ) {
				$iter->close();
				return false;
			}
		}
		return true;
	}

	public function isDisjointFrom( mixed $other ): bool { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid
		$record = self::record( $other );
		if ( $this->live <= $record['size'] ) {
			foreach ( $this->iterate() as $value ) {
				if ( self::record_has( $record, $value ) ) {
					return false;
				}
			}
			return true;
		}
		$iter = self::record_iterator( $record );
		while ( $iter->step() ) {
			if ( $this->has( $iter->value ) ) {
				$iter->close();
				return false;
			}
		}
		return true;
	}

	public function entriesIterator(): \Generator { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- Preserve the existing PHP method name.
		foreach ( $this->iterate() as $value ) {
			yield new JsArray( array( $value, $value ) ); } }
	public function valuesIterator(): \Generator { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- Preserve the existing PHP method name.
		yield from $this->iterate(); }

	public function forEach( \Closure $callback ): void { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- Preserve the existing PHP method name.
		foreach ( $this->iterate() as $value ) {
			$callback( $value, $value, $this ); }
	}

	/** Receipts persist the live values; object ids are per-process, so the index is rebuilt. */
	public function __serialize(): array {
		return array( 'values' => $this->values() ); }

	/** Also reads receipts written before the index existed (the same public `values` list). */
	public function __unserialize( array $data ): void {
		$this->slots = array();
		$this->index = array();
		$this->live  = 0;
		foreach ( $data['values'] ?? array() as $value ) {
			$this->add( $value ); }
	}
}
