<?php
declare(strict_types=1);
namespace SpacePress;

/**
 * DOM `AbortSignal` (https://dom.spec.whatwg.org/#interface-AbortSignal). Without an event loop,
 * `abort()` dispatches the abort event synchronously, exactly as Node does; `AbortSignal.timeout`
 * is a Timers entry, so it fires only while the request waits and is observed at the next await.
 */
final class JsAbortSignal {

	public int|float $max_listeners = 0;
	public bool $aborted            = false;
	public mixed $reason            = JsUndefined::Value;
	private ?\Closure $onabort      = null;
	/** @var array<int, array{0: \Closure, 1: bool}|\Closure> Public [listener, once] or private cancellation step, in registration order. */
	private array $listeners = array();
	/** Dependents of AbortSignal.any: aborted with this signal's reason. */
	private array $dependents = array();
	/** For a composite (AbortSignal.any) signal: the non-composite signals it follows. */
	private ?array $sources = null;

	public function add_abort_step( \Closure $step ): int {
		$this->listeners[] = $step;
		return array_key_last( $this->listeners );
	}

	public function remove_abort_step( int $id ): void {
		unset( $this->listeners[ $id ] );
	}

	public function abort_listeners(): JsArray {
		$result = new JsArray();
		foreach ( $this->listeners as $entry ) {
			if ( is_array( $entry ) ) {
				$result->a[] = $entry[0] === self::$handler_marker ? $this->onabort : $entry[0];
			}
		}
		return $result;
	}

	public function onabort(): ?\Closure {
		return $this->onabort; }

	public static function abortError(): JsError { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- Preserve the existing PHP method name.
		return new JsError( 'This operation was aborted', 'AbortError' );
	}

	public static function aborted( mixed $reason = JsUndefined::Value ): self {
		$signal          = new self();
		$signal->aborted = true;
		$signal->reason  = JsUndefined::Value === $reason ? self::abortError() : $reason;
		return $signal;
	}

	public static function timeout( mixed $ms ): self {
		if ( ! is_int( $ms ) && ! is_float( $ms ) ) {
			throw new JsError( 'AbortSignal timeout must be a number', 'TypeError' ); }
		$delay = (float) $ms;
		if ( ! is_finite( $delay ) || $delay < 0 || $delay > 0xFFFFFFFF || floor( $delay ) !== $delay ) {
			throw new JsError( 'AbortSignal timeout must be an unsigned 32-bit integer', 'RangeError' ); }
		$signal = new self();
		Timers::set(
			static function () use ( $signal ): void {
				$signal->signalAbort( new JsError( 'The operation was aborted due to timeout', 'TimeoutError' ) );
			},
			$delay,
			array(),
			'AbortSignal.timeout',
			true
		);
		return $signal;
	}

	/** @param iterable<mixed> $signals */
	public static function any( iterable $signals ): self {
		$signals       = is_array( $signals ) ? $signals : iterator_to_array( $signals, false );
		$first_aborted = null;
		foreach ( $signals as $signal ) {
			if ( ! $signal instanceof self ) {
				throw new JsError( "Failed to execute 'any' on 'AbortSignal': Failed to convert value to 'AbortSignal'.", 'TypeError' ); }
			if ( $signal->aborted ) {
				$first_aborted ??= $signal;
			}
		}
		$result = new self();
		if ( null !== $first_aborted ) {
			$result->aborted = true;
			$result->reason  = $first_aborted->reason;
			return $result;
		}
		// https://dom.spec.whatwg.org/#create-a-dependent-abort-signal: a composite follows the
		// sources of its composite inputs, so nested AbortSignal.any folds flatten to the roots.
		$result->sources = array();
		foreach ( $signals as $signal ) {
			foreach ( $signal->sources ?? array( $signal ) as $source ) {
				if ( ! in_array( $source, $result->sources, true ) ) {
					$result->sources[]    = $source;
					$source->dependents[] = \WeakReference::create( $result );
				}
			}
		}
		return $result;
	}

	public function throwIfAborted(): JsUndefined { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- Preserve the existing PHP method name.
		if ( $this->aborted ) {
			throw $this->reason instanceof \Throwable ? $this->reason : Js::throwable( $this->reason ); }
		return JsUndefined::Value;
	}

	public function addEventListener( mixed $type, mixed $listener, mixed $options = JsUndefined::Value ): JsUndefined { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- Preserve the existing PHP method name.
		if ( Js::str( $type ) !== 'abort' || Js::isNullish( $listener ) ) {
			return JsUndefined::Value; }
		if ( ! $listener instanceof \Closure ) {
			throw new JsError( 'Event listener objects are not supported; pass a function', 'TypeError' ); }
		$once = false;
		if ( $options instanceof JsObject ) {
			foreach ( array( 'capture', 'passive', 'signal' ) as $unsupported ) {
				if ( array_key_exists( $unsupported, $options->p ) && JsUndefined::Value !== $options->p[ $unsupported ] && false !== $options->p[ $unsupported ] ) {
					throw new JsError( "addEventListener option '$unsupported' is not supported", 'TypeError' );
				}
			}
			$once = Js::truthy( $options->p['once'] ?? false );
		} elseif ( ! Js::isNullish( $options ) && ! is_bool( $options ) ) {
			throw new JsError( 'addEventListener options must be an object or boolean', 'TypeError' );
		}
		foreach ( $this->listeners as $entry ) {
			if ( is_array( $entry ) && $entry[0] === $listener ) {
				return JsUndefined::Value; }
		}
		$this->listeners[] = array( $listener, $once );
		return JsUndefined::Value;
	}

	public function removeEventListener( mixed $type, mixed $listener, mixed $options = JsUndefined::Value ): JsUndefined { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- Preserve the existing PHP method name.
		if ( Js::str( $type ) !== 'abort' ) {
			return JsUndefined::Value; }
		foreach ( $this->listeners as $i => $entry ) {
			if ( is_array( $entry ) && $entry[0] === $listener ) {
				unset( $this->listeners[ $i ] );
				break;
			}
		}
		return JsUndefined::Value;
	}

	/** https://dom.spec.whatwg.org/#abortsignal-signal-abort */
	public function signalAbort( mixed $reason ): void { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- Preserve the existing PHP method name.
		if ( $this->aborted ) {
			return; }
		$this->aborted = true;
		$this->reason  = JsUndefined::Value === $reason ? self::abortError() : $reason;
		$dependents    = array();
		foreach ( $this->dependents as $ref ) {
			$dependent = $ref->get();
			if ( null !== $dependent && ! $dependent->aborted ) {
				$dependent->aborted = true;
				$dependent->reason  = $this->reason;
				$dependents[]       = $dependent;
			}
		}
		$this->dependents = array();
		// A listener's exception doesn't stop dispatch: every listener, then every dependent's,
		// runs; the first exception is rethrown afterwards, as Node reports it once dispatch ends
		// (there as an uncaught exception, which ends the process; here it ends the request).
		$error = $this->dispatch();
		foreach ( $dependents as $dependent ) {
			$dependent_error = $dependent->dispatch();
			$error         ??= $dependent_error;
		}
		if ( null !== $error ) {
			throw $error; }
	}

	private function dispatch(): ?\Throwable {
		$event = null;
		$error = null;
		// Snapshot keys only. A callback can remove a later entry or add a new one.
		foreach ( array_keys( $this->listeners ) as $i ) {
			$entry = $this->listeners[ $i ] ?? null;
			if ( null === $entry ) {
				continue;
			}
			try {
				if ( $entry instanceof \Closure ) {
					unset( $this->listeners[ $i ] );
					$entry();
					continue;
				}
				if ( $entry[1] ) {
					unset( $this->listeners[ $i ] );
				}
				$event ??= new JsObject(
					array(
						'type'          => 'abort',
						'target'        => $this,
						'currentTarget' => $this,
					)
				);
				( $entry[0] === self::$handler_marker ? $this->onabort : $entry[0] )( $event );
			} catch ( \Throwable $e ) {
				$error ??= $e;
			}
		}
		if ( null !== $event ) {
			$event->p['currentTarget'] = null;
		}
		return $error;
	}

	private static ?\Closure $handler_marker = null;

	/** An event handler attribute keeps the listener slot of its first non-null assignment. */
	public function setOnabort( mixed $handler ): void { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- Preserve the existing PHP method name.
		self::$handler_marker ??= static function (): void {};
		$handler                = $handler instanceof \Closure ? $handler : null;
		if ( null !== $handler && null === $this->onabort ) {
			$this->listeners[] = array( self::$handler_marker, false ); }
		if ( null === $handler && null !== $this->onabort ) {
			$this->removeEventListener( 'abort', self::$handler_marker );
		}
		$this->onabort = $handler;
	}
}
