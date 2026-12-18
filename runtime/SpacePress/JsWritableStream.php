<?php

declare(strict_types=1);

namespace SpacePress;

/**
 * WHATWG WritableStream with a default writer. Writes queue in order; each one waits for the
 * sink's previous `write` promise, so a sink sees one chunk at a time, as in the standard.
 */
final class JsWritableStream {

	private const WRITABLE = 0;
	private const CLOSED   = 1;
	private const ERRORED  = 2;
	private const ERRORING = 3;

	private int $state         = self::WRITABLE;
	private mixed $storedError = JsUndefined::Value; // phpcs:ignore WordPress.NamingConventions.ValidVariableName.PropertyNotSnakeCase -- Preserve the existing PHP property name.
	private JsPromise $tail;
	private bool $starting            = false;
	private bool $close_started       = false;
	private ?JsPromise $close_request = null;
	private ?JsPromise $pending_abort = null;

	private JsObject|JsReadableStream|null $writer = null;

	private JsObject $controller;
	private mixed $sink;
	private ?\Closure $write_callback = null;
	private ?\Closure $close_callback = null;
	private ?\Closure $abort_callback = null;

	public function __construct( mixed $sink = JsUndefined::Value, mixed $strategy = JsUndefined::Value ) {
		$this->sink = JsUndefined::Value === $sink ? new JsObject() : $sink;
		JsReadableStream::high_water_mark( $this->sink, $strategy, true );
		$this->controller     = new JsObject( array( 'error' => fn ( mixed $e = JsUndefined::Value ) => $this->fail( $e ) ) );
		$start                = $this->sink_method( 'start' );
		$this->write_callback = $this->sink_method( 'write' );
		$this->close_callback = $this->sink_method( 'close' );
		$this->abort_callback = $this->sink_method( 'abort' );
		if ( null === $start ) {
			$this->tail = JsPromise::from( JsUndefined::Value );
			return;
		}

		// Queued operations wait for startup and then consult the stream's first error.
		$this->starting = true;
		$this->tail     = JsPromise::from( $this->call_sink( $start, array( $this->controller ) ) )->then(
			fn () => $this->finish_start( false ),
			fn ( $reason ) => $this->finish_start( true, $reason )
		);
	}

	private function finish_start( bool $rejected, mixed $reason = JsUndefined::Value ): JsUndefined {
		$this->starting = false;
		return $rejected || self::ERRORING === $this->state ? $this->fail( $reason ) : JsUndefined::Value;
	}

	/** A stream into a PHP stream resource: each chunk is written as bytes. */
	public static function toResource( mixed $handle ): self { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- Preserve the existing PHP method name.
		return new self(
			new JsObject(
				array(
					'write' => static function ( $chunk ) use ( $handle ) {
						$bytes = is_string( $chunk ) ? $chunk : ( is_object( $chunk ) && method_exists( $chunk, 'bytes' ) ? $chunk->bytes() : Js::str( $chunk ) );
						if ( fwrite( $handle, $bytes ) !== strlen( $bytes ) ) {
							throw new JsError( 'The stream resource could not be written', 'TypeError' ); }
						return JsUndefined::Value;
					},
				)
			)
		);
	}

	private function sink_method( string $name ): ?\Closure {
		$method = Js::dynamicGet( $this->sink, $name );
		if ( ! Js::truthy( $method ) ) {
			return null; }
		if ( ! $method instanceof \Closure ) {
			throw new JsError( "WritableStream sink $name is not a function", 'TypeError' ); }
		return $method;
	}

	private function call_sink( \Closure $method, array $args ): mixed {
		try {
			return Js::invokeWithReceiver( $method, $this->sink, $args );
		} catch ( JsError $error ) {
			return JsPromise::rejected( Js::thrownValue( $error ) );
		}
	}

	public function fail( mixed $reason ): JsUndefined {
		if ( self::WRITABLE === $this->state ) {
			$this->storedError = $reason; // phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Preserve the existing PHP property name.
			$this->state       = self::ERRORING;
		}
		if ( ! $this->starting && self::ERRORING === $this->state ) {
			$this->state = self::ERRORED;
			$this->settle_writer_closed( true, $this->storedError ); // phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Preserve the existing PHP property name.
			if ( $this->writer instanceof JsReadableStream ) {
				$this->writer->pipe_failed( $this->storedError ); // phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Preserve the existing PHP property name.
			}
		}
		return JsUndefined::Value;
	}

	/** Runs one sink operation after every earlier one has settled. */
	private function chain( \Closure $operation ): JsPromise {
		$next       = $this->tail->then(
			function () use ( $operation ) {
				if ( self::ERRORED === $this->state ) {
					throw Js::throwable( $this->storedError ); } // phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Preserve the existing PHP property name.
				return $operation();
			}
		);
		$this->tail = $next->then( null, $this->fail( ... ) );
		return $next;
	}

	public function write( mixed $chunk ): JsPromise {
		if ( null !== $this->close_request && self::ERRORED !== $this->state ) {
			return JsPromise::rejected( new JsError( 'Cannot write to a closing or closed stream', 'TypeError' ) ); }
		if ( self::WRITABLE !== $this->state ) {
			return JsPromise::rejected( $this->storedError ); } // phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Preserve the existing PHP property name.
		return $this->chain(
			function () use ( $chunk ) {
				$write = $this->write_callback;
				return null === $write ? JsUndefined::Value : $this->call_sink( $write, array( $chunk, $this->controller ) );
			}
		)->then( static fn () => JsUndefined::Value );
	}

	public function close(): JsPromise {
		if ( null !== $this->close_request || self::ERRORED === $this->state ) {
			return JsPromise::rejected( new JsError( 'The stream cannot be closed', 'TypeError' ) ); }
		$this->close_request = $this->chain(
			function () {
				$this->close_started = true;
				$close               = $this->close_callback;
				$result              = null === $close ? JsUndefined::Value : $this->call_sink( $close, array() );
				return JsPromise::from( $result )->then(
					function () {
						$this->state = self::CLOSED;
						$this->settle_writer_closed( false );
						return JsUndefined::Value;
					}
				);
			}
		);
		return $this->close_request;
	}

	public function abort( mixed $reason = JsUndefined::Value ): JsPromise {
		// Abort can preempt a queued close, but must follow a close already running.
		if ( $this->close_started && JsPromise::PENDING === $this->close_request->state ) {
			return $this->close_request; }
		if ( self::ERRORED === $this->state || self::CLOSED === $this->state ) {
			return JsPromise::from( JsUndefined::Value ); }
		if ( null !== $this->pending_abort ) {
			return $this->pending_abort; }
		$erroring = self::ERRORING === $this->state;
		$this->fail( $reason );
		if ( ! $this->starting ) {
			return $this->abort_sink( $reason ); }
		$this->pending_abort = $this->tail->then(
			fn () => $erroring ? throw Js::throwable( $this->storedError ) : $this->abort_sink( $reason ) // phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Preserve the existing PHP property name.
		);
		return $this->pending_abort;
	}

	private function abort_sink( mixed $reason ): JsPromise {
		$abort  = $this->abort_callback;
		$result = null === $abort ? JsUndefined::Value : $this->call_sink( $abort, array( $reason ) );
		return JsPromise::from( $result )->then( static fn () => JsUndefined::Value );
	}

	/** A pipe owns the writer lock directly, without allocating a public writer. */
	public function pipe_from( ?JsReadableStream $source ): bool {
		$this->writer = $source;
		if ( null !== $source && self::ERRORED === $this->state ) {
			$source->pipe_failed( $this->storedError ); // phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Preserve the existing PHP property name.
		}
		return null !== $this->close_request && self::ERRORED !== $this->state;
	}

	public function writable(): bool {
		return self::WRITABLE === $this->state && null === $this->close_request;
	}

	private static function released(): JsPromise {
		return JsPromise::rejected( new JsError( 'This writer has been released', 'TypeError' ) );
	}

	public function getWriter(): JsObject { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- Preserve the existing PHP method name.
		if ( null !== $this->writer ) {
			throw new JsError( 'WritableStream is locked to a writer', 'TypeError' ); }
		$closed = new JsPromise();
		if ( self::CLOSED === $this->state ) {
			$closed->resolve( JsUndefined::Value );
		} elseif ( self::ERRORED === $this->state ) {
			$closed->reject( $this->storedError ); // phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Preserve the existing PHP property name.
			$closed->then( null, null, false );
		}
		$writer       = new JsObject();
		$writer->p    = array(
			'write'       => fn ( mixed $chunk = JsUndefined::Value ) => $this->writer === $writer ? $this->write( $chunk ) : self::released(),
			'close'       => fn () => $this->writer === $writer ? $this->close() : self::released(),
			'abort'       => fn ( mixed $reason = JsUndefined::Value ) => $this->writer === $writer ? $this->abort( $reason ) : self::released(),
			'releaseLock' => function () use ( $writer, $closed ) {
				if ( $this->writer === $writer ) {
					$this->writer = null;
					if ( JsPromise::PENDING === $closed->state ) {
						$closed->reject( new JsError( 'This writer has been released', 'TypeError' ) );
						$closed->then( null, null, false );
					}
				}
				return JsUndefined::Value;
			},
			'ready'       => JsPromise::from( JsUndefined::Value ),
			'closed'      => $closed,
		);
		$this->writer = $writer;
		return $writer;
	}

	private function settle_writer_closed( bool $rejected, mixed $reason = JsUndefined::Value ): void {
		if ( ! $this->writer instanceof JsObject ) {
			return; }
		$closed = $this->writer->p['closed'];
		if ( JsPromise::PENDING !== $closed->state ) {
			return; }
		if ( ! $rejected ) {
			$closed->resolve( JsUndefined::Value );
			return; }
		$closed->reject( $reason );
		$closed->then( null, null, false );
	}

	public function call( string $method, array $args ): mixed {
		$arg = static fn ( int $i ) => array_key_exists( $i, $args ) ? $args[ $i ] : JsUndefined::Value;
		if ( null !== $this->writer && in_array( $method, array( 'close', 'abort' ), true ) ) {
			return JsPromise::rejected( new JsError( 'Cannot ' . $method . ' a locked stream', 'TypeError' ) );
		}
		return match ( $method ) {
			'getWriter' => $this->getWriter(),
			'close' => $this->close(),
			'abort' => $this->abort( $arg( 0 ) ),
			default => throw new JsError( $method . ' is not a function', 'TypeError' ),
		};
	}

	public function get( string $key ): mixed {
		return match ( $key ) {
			'locked' => null !== $this->writer,
			default => in_array( $key, array( 'getWriter', 'close', 'abort' ), true ) ? fn ( mixed ...$args ) => $this->call( $key, $args ) : JsUndefined::Value,
		};
	}
}
