<?php

declare(strict_types=1);

namespace SpacePress;

/**
 * One `for…of` / `for await…of` loop over a checked JavaScript value (GetIterator, IteratorStep,
 * IteratorClose, CreateAsyncFromSyncIterator). Compiled loops call step() before each body and
 * close() when the loop ends for any reason, so an early exit runs the iterator's `return()`
 * (and a generator's `finally`) at that point, not at garbage collection.
 */
final class JsIter {

	public mixed $value         = JsUndefined::Value;
	private ?\Generator $native = null;
	private mixed $iterator     = null;
	private mixed $next_method  = null;
	private bool $done          = false;
	private bool $from_sync     = false;

	private function __construct( private readonly bool $async ) {}

	public static function open( mixed $iterable ): self { // phpcs:ignore Universal.NamingConventions.NoReservedKeywordParameterNames.iterableFound -- Preserve the existing PHP parameter name.
		$iter = new self( false );
		$iter->init( $iterable );
		return $iter;
	}

	/** GetIteratorFromMethod: consume the iterator object returned by a captured `keys` method. */
	public static function fromIterator( mixed $iterator ): self { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid
		if ( ! Js::is_object_value( $iterator ) ) {
			throw new JsError( 'Iterator method returned a non-object', 'TypeError' );
		}
		$iter           = new self( false );
		$iter->iterator = $iterator;
		if ( ! $iterator instanceof JsGenerator && ! $iterator instanceof JsAsyncGenerator ) {
			$iter->next_method = Js::dynamicGet( $iterator, 'next' );
			Js::callback( $iter->next_method );
		}
		return $iter;
	}

	/** Select the custom synchronous iteration protocol without falling back to native iteration. */
	public static function try_open_custom( mixed $iterable ): ?self { // phpcs:ignore Universal.NamingConventions.NoReservedKeywordParameterNames.iterableFound -- Match the iterator entry points.
		$method = self::wellKnownMethod( $iterable, 'iterator' );
		if ( null === $method ) {
			return null; }
		$iter = new self( false );
		$iter->init_custom( $method, $iterable );
		return $iter;
	}

	public static function openAsync( mixed $iterable ): self { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid, Universal.NamingConventions.NoReservedKeywordParameterNames.iterableFound -- Preserve the existing PHP method name. Preserve the existing PHP parameter name.
		$iter = new self( true );
		$iter->init( $iterable );
		return $iter;
	}

	private function init( mixed $iterable ): void { // phpcs:ignore Universal.NamingConventions.NoReservedKeywordParameterNames.iterableFound -- Preserve the existing PHP parameter name.
		if ( $this->async ) {
			$method = self::wellKnownMethod( $iterable, 'asyncIterator' );
			if ( $iterable instanceof JsAsyncGenerator ) {
				$this->iterator = $iterable;
				return;
			}
			if ( null !== $method ) {
				$this->init_custom( $method, $iterable );
				return;
			}
			$this->from_sync = true;
		}
		if ( $iterable instanceof JsGenerator ) {
			$this->iterator = $iterable;
			return;
		}
		$method = self::wellKnownMethod( $iterable, 'iterator' );
		if ( null !== $method ) {
			$this->init_custom( $method, $iterable );
			return;
		}
		$this->native = Js::dynamicIterator( $iterable );
	}

	private function init_custom( \Closure $method, mixed $receiver ): void {
		$iterator = Js::invokeWithReceiver( $method, $receiver, array() );
		if ( ! Js::is_object_value( $iterator ) ) {
			throw new JsError( 'Result of the Symbol.iterator method is not an object', 'TypeError' );
		}
		$this->iterator = $iterator;
		if ( ! $iterator instanceof JsGenerator && ! $iterator instanceof JsAsyncGenerator ) {
			$this->next_method = Js::dynamicGet( $iterator, 'next' ); }
	}

	/**
	 * The `[Symbol.iterator]` / `[Symbol.asyncIterator]` method of a value, if it has one.
	 * Native values (promises, generators, streams) answer here; symbol-keyed properties on
	 * plain objects are read through the Symbol runtime once it is available.
	 */
	public static function wellKnownMethod( mixed $value, string $name ): ?\Closure { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- Preserve the existing PHP method name.
		if ( $value instanceof JsReadableStream && 'asyncIterator' === $name ) {
			return static fn () => $value->values();
		}
		if ( $value instanceof JsGenerator && 'iterator' === $name || $value instanceof JsAsyncGenerator && 'asyncIterator' === $name ) {
			return static fn () => $value;
		}
		if ( $value instanceof JsObject ) {
			$method = Js::dynamicGet( $value, JsSymbol::wellKnown( $name ) );
			return Js::isNullish( $method ) ? null : Js::callback( $method );
		}
		return null;
	}

	private bool $started = false;

	/** A delegated yield forwards next/throw/return and reads even a completed result's value. */
	public function step( ?string $mode = null, mixed $received = null ): bool {
		if ( $this->done ) {
			return false; }
		if ( null !== $this->native ) {
			if ( $this->started ) {
				$this->native->next();
			} else {
				$this->started = true; }
			if ( $this->native->valid() ) {
				$this->value = $this->native->current();
				if ( ! $this->from_sync ) {
					return true; }
			} else {
				$this->done = true;
				if ( ! $this->from_sync ) {
					return false; }
				$this->value = JsUndefined::Value;
			}
		}
		try {
			if ( null === $this->native ) {
				$result = $this->next_result( $mode, $received );
				if ( $this->async && ! $this->from_sync ) {
					$result = JsJobs::await( $result ); }
				if ( ! Js::is_object_value( $result ) ) {
					throw new JsError( 'Iterator result ' . Js::thrownDescription( $result ) . ' is not an object', 'TypeError' ); }
				$this->done = Js::truthy( Js::dynamicGet( $result, 'done' ) );
				if ( ! $this->done || $this->from_sync || null !== $mode ) {
					$this->value = Js::dynamicGet( $result, 'value' ); }
			}
			if ( $this->from_sync ) {
				$this->value = JsJobs::await( $this->value ); }
			return ! $this->done;
		} catch ( \Throwable $error ) {
			// Failure in next(), done or value ends the step without calling return().
			$this->done = true;
			throw $error;
		} finally {
			// AsyncFromSyncIterator unwraps value first. The consumer awaits the result separately.
			if ( $this->from_sync ) {
				JsJobs::await( null ); }
		}
	}

	/** The loop threw: close the iterator, and let the loop's own error win over return()'s. */
	public function abrupt(): void {
		try {
			$this->close();
		} catch ( JsError ) {
		}
	}

	/** The loop finished, broke or returned: an unfinished iterator gets return(), whose errors propagate. */
	public function close(): void {
		if ( $this->done ) {
			return; }
		$this->done = true;
		try {
			if ( null !== $this->native ) {
				return; }
			if ( $this->iterator instanceof JsGenerator || $this->iterator instanceof JsAsyncGenerator ) {
				$result = $this->iterator->call( 'return', array() );
			} else {
				$method = Js::dynamicGet( $this->iterator, 'return' );
				if ( Js::isNullish( $method ) ) {
					return; }
				$result = Js::invokeWithReceiver( $method, $this->iterator, array() );
			}
			if ( $this->async && ! $this->from_sync ) {
				$result = JsJobs::await( $result ); }
			if ( ! Js::is_object_value( $result ) ) {
				throw new JsError( 'Iterator result ' . Js::thrownDescription( $result ) . ' is not an object', 'TypeError' ); }
			if ( $this->from_sync ) {
				Js::dynamicGet( $result, 'done' );
				JsJobs::await( Js::dynamicGet( $result, 'value' ) );
			}
		} finally {
			// The adapter returns a promise even when the sync source has no return method.
			if ( $this->from_sync ) {
				JsJobs::await( null ); }
		}
	}

	private function next_result( ?string $mode, mixed $received ): mixed {
		$args = null === $mode ? array() : array( $received );
		if ( $this->iterator instanceof JsGenerator || $this->iterator instanceof JsAsyncGenerator ) {
			return $this->iterator->call( $mode ?? 'next', $args ); }
		if ( null === $mode || 'next' === $mode ) {
			return Js::invokeWithReceiver( $this->next_method, $this->iterator, $args ); }
		$method = Js::dynamicGet( $this->iterator, $mode );
		if ( Js::isNullish( $method ) ) {
			if ( 'return' === $mode ) {
				throw new JsGeneratorReturn( $received ); }
			$this->close();
			throw new JsError( "The iterator does not provide a 'throw' method", 'TypeError' );
		}
		return Js::invokeWithReceiver( $method, $this->iterator, $args );
	}

	/** `yield* iterable` in a generator: forwards next/throw/return to the inner iterator. */
	public static function delegate( mixed $iterable ): \Generator { // phpcs:ignore Universal.NamingConventions.NoReservedKeywordParameterNames.iterableFound -- Preserve the existing PHP parameter name.
		return self::delegation( $iterable, false );
	}

	/** `yield* iterable` in an async generator. */
	// phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid, Universal.NamingConventions.NoReservedKeywordParameterNames.iterableFound -- Preserve the method name used by compiled PHP.
	public static function asyncDelegate( mixed $iterable ): \Generator {
		return self::delegation( $iterable, true );
	}

	private static function delegation( mixed $iterable, bool $async ): \Generator { // phpcs:ignore Universal.NamingConventions.NoReservedKeywordParameterNames.iterableFound -- Preserve the existing PHP parameter name.
		$iter = $async ? self::openAsync( $iterable ) : self::open( $iterable );
		if ( null !== $iter->native ) {
			// Built-in iterators have no throw(): the delegation closes and throws a TypeError
			// into the delegating generator (YieldExpression evaluation, step 7.b.iii).
			while ( $iter->step() ) {
				try {
					yield $iter->value;
				} catch ( JsError ) {
					$iter->done = true;
					throw new JsError( 'The iterator does not provide a \'throw\' method', 'TypeError' );
				}
			}
			return JsUndefined::Value;
		}
		$received = JsUndefined::Value;
		$mode     = 'next';
		while ( $iter->step( $mode, $received ) ) {
			try {
				$received = yield $iter->value;
				$mode     = 'next';
			} catch ( JsGeneratorReturn $returned ) {
				$received = $returned->value;
				$mode     = 'return';
			} catch ( JsError $error ) {
				$received = Js::thrownValue( $error );
				$mode     = 'throw';
			}
		}
		if ( 'return' === $mode ) {
			throw new JsGeneratorReturn( $iter->value ); }
		return $iter->value;
	}
}
