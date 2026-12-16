<?php
declare(strict_types=1);
namespace SpacePress;

use SpacePress\Vendor\Rowbot\URL\URLSearchParams as WhatwgParams;

/**
 * WHATWG `URLSearchParams`, backed by the bundled rowbot/url. A URL's `searchParams` shares its
 * list with that URL, so writes update `url.search` exactly as the standard's update steps do.
 */
final class JsUrlSearchParams implements \Stringable {

	private function __construct( private readonly WhatwgParams $params ) {}

	public static function of( WhatwgParams $params ): self {
		return new self( $params ); }

	/** `new URLSearchParams(init?)`: a string, a sequence of [name, value] pairs, or a record. */
	public static function construct( mixed $init = JsUndefined::Value ): self {
		if ( null === $init || JsUndefined::Value === $init ) {
			return new self( new WhatwgParams() ); }
		if ( $init instanceof self ) {
			return new self( new WhatwgParams( (string) $init->params ) ); }
		$outer = $init instanceof JsObject && ( $init->symbols || $init->class ) ? JsIter::try_open_custom( $init ) : null;
		if ( null !== $outer || $init instanceof JsArray || $init instanceof JsMap || $init instanceof JsSet || $init instanceof JsArguments
			|| $init instanceof JsIterator || $init instanceof JsGenerator || $init instanceof JsFormData || $init instanceof FetchHeaders || $init instanceof JsTypedArray ) {
			$outer ??= JsIter::open( $init );
			$inner   = null;
			$params  = new WhatwgParams();
			try {
				while ( $outer->step() ) {
					$pair = $outer->value;
					// Key conversion can change the value before it is read.
					if ( $pair instanceof JsArray ) {
						if ( 2 === count( $pair->a ) ) {
							$name = Js::str( $pair->a[0] );
							$params->append( $name, Js::str( array_key_exists( 1, $pair->a ) ? $pair->a[1] : JsUndefined::Value ) );
							continue;
						}
					} elseif ( is_object( $pair ) ) {
						$inner  = JsIter::open( $pair );
						$length = 0;
						while ( $inner->step() ) {
							$value = Js::str( $inner->value );
							if ( 1 === ++$length ) {
								$name = $value; }
						}
						if ( 2 === $length ) {
							$params->append( $name, $value );
							continue;
						}
					}
					throw new JsError( "Failed to construct 'URLSearchParams': Each query pair must be an iterable [name, value] tuple", 'TypeError' );
				}
			} catch ( JsError $error ) {
				$inner?->abrupt();
				$outer->abrupt();
				throw $error;
			}
			return new self( $params );
		}
		if ( $init instanceof JsObject ) {
			$params     = new WhatwgParams();
			$symbol_ids = array_keys( $init->symbols );
			foreach ( Js::ownKeys( $init->p ) as $name ) {
				if ( array_key_exists( $name, $init->p ) ) {
					$params->append( (string) $name, Js::str( $init->p[ $name ] ) ); }
			}
			foreach ( $symbol_ids as $id ) {
				if ( $init->symbols[ $id ][2] ?? false ) {
					throw new JsError( 'Cannot convert a Symbol value to a string', 'TypeError' ); }
			}
			return new self( $params );
		}
		if ( $init instanceof JsDate || $init instanceof RegExp || $init instanceof JsUrl ) {
			return new self( new WhatwgParams() );
		}
		return new self( new WhatwgParams( Js::str( $init ) ) );
	}

	public function size(): int {
		return $this->params->size; }
	public function append( mixed $name, mixed $value ): JsUndefined {
		$this->params->append( Js::str( $name ), Js::str( $value ) );
		return JsUndefined::Value; }
	public function set( mixed $name, mixed $value ): JsUndefined {
		$this->params->set( Js::str( $name ), Js::str( $value ) );
		return JsUndefined::Value; }
	public function sort(): JsUndefined {
		$this->params->sort();
		return JsUndefined::Value; }

	public function delete( mixed $name, mixed $value = JsUndefined::Value ): JsUndefined {
		$this->params->delete( Js::str( $name ), JsUndefined::Value === $value ? null : Js::str( $value ) );
		return JsUndefined::Value;
	}

	public function has( mixed $name, mixed $value = JsUndefined::Value ): bool {
		return $this->params->has( Js::str( $name ), JsUndefined::Value === $value ? null : Js::str( $value ) );
	}

	public function get( mixed $name ): ?string {
		return $this->params->get( Js::str( $name ) ); }
	public function getAll( mixed $name ): JsArray {
		return new JsArray( $this->params->getAll( Js::str( $name ) ) ); }
	public function toString(): string {
		return $this->params->toString(); }
	public function __toString(): string {
		return $this->params->toString(); }

	/**
	 * The live pairs, as the URL Standard's iterator reads them: index i against the current list on
	 * each step, so pairs added during iteration are visited and removed ones shift the rest.
	 * rowbot exposes one shared Iterator cursor, so each read seeks it and nested loops stay
	 * independent.
	 *
	 * @return \Generator<int, array{0: string, 1: string}>
	 */
	private function pairs(): \Generator {
		for ( $i = 0; $i < $this->params->count(); $i++ ) {
			$this->params->rewind();
			for ( $j = 0; $j < $i; $j++ ) {
				$this->params->next(); }
			$pair = $this->params->current();
			if ( null === $pair ) {
				return; }
			yield array( $pair[0], $pair[1] );
		}
	}

	public function entriesIterator(): \Generator {
		foreach ( $this->pairs() as $pair ) {
			yield new JsArray( $pair ); } }
	public function keysIterator(): \Generator {
		foreach ( $this->pairs() as [$name] ) {
			yield $name; } }
	public function valuesIterator(): \Generator {
		foreach ( $this->pairs() as [, $value] ) {
			yield $value; } }

	public function forEach( \Closure $callback, mixed $receiver = JsUndefined::Value ): JsUndefined {
		foreach ( $this->pairs() as [$name, $value] ) {
			Js::invokeWithReceiver( $callback, $receiver, array( $value, $name, $this ) ); }
		return JsUndefined::Value;
	}
}
