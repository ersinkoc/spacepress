<?php

declare(strict_types=1);

namespace SpacePress;

/**
 * WHATWG TransformStream: a writable side whose writes run `transform(chunk, controller)` and a
 * readable side that receives what the controller enqueues. `flush` runs on close.
 */
final class JsTransformStream {

	public JsReadableStream $readable;
	public JsWritableStream $writable;

	public function __construct( mixed $transformer = JsUndefined::Value, mixed $writable_strategy = JsUndefined::Value, mixed $readable_strategy = JsUndefined::Value ) {
		$start     = null;
		$transform = null;
		$flush     = null;
		if ( JsUndefined::Value !== $transformer ) {
			if ( ! Js::is_object_value( $transformer ) ) {
				throw new JsError( 'TransformStream transformer must be an object', 'TypeError' );
			}
			$readable_type = Js::dynamicGet( $transformer, 'readableType' );
			$writable_type = Js::dynamicGet( $transformer, 'writableType' );
			$start         = Js::dynamicGet( $transformer, 'start' );
			if ( JsUndefined::Value !== $readable_type || JsUndefined::Value !== $writable_type ) {
				throw new JsError( 'Invalid TransformStream type', 'RangeError' );
			}
		}
		$readable_strategy = self::strategy( $readable_strategy, 0, 'readableStrategy' );
		$writable_strategy = self::strategy( $writable_strategy, 1, 'writableStrategy' );
		if ( JsUndefined::Value !== $transformer ) {
			// Read all hooks before validating them. A later getter may throw.
			$transform = Js::dynamicGet( $transformer, 'transform' );
			$flush     = Js::dynamicGet( $transformer, 'flush' );
			$cancel    = Js::dynamicGet( $transformer, 'cancel' );
			foreach ( array(
				'transform' => $transform,
				'flush'     => $flush,
				'cancel'    => $cancel,
			) as $name => $hook ) {
				if ( ! $hook instanceof \Closure && Js::truthy( $hook ) ) {
					throw new JsError( "TransformStream transformer $name is not a function", 'TypeError' );
				}
			}
			if ( JsUndefined::Value !== $start && ! $start instanceof \Closure ) {
				throw new JsError( 'TransformStream transformer start is not a function', 'TypeError' );
			}
		}

		// Both sides subscribe before user code can error or terminate the stream.
		$started        = new JsPromise();
		$this->readable = new JsReadableStream(
			new JsObject(
				array(
					'start' => static function ( $source ) use ( &$enqueue, $started ) {
						$enqueue = $source->p['enqueue'];
						return $started;
					},
				)
			),
			$readable_strategy
		);
		$controller     = new JsObject(
			array(
				'enqueue'   => $enqueue,
				'error'     => function ( mixed $reason = JsUndefined::Value ) {
					$this->readable->error( $reason );
					return $this->writable->fail( $reason );
				},
				'terminate' => function () {
					$this->readable->finish_transform( true );
					return $this->writable->fail( new JsError( 'TransformStream terminated', 'TypeError' ) );
				},
			)
		);
		$fail           = function ( mixed $reason ): never {
			$this->readable->error( $reason );
			throw Js::throwable( $reason );
		};
		$this->writable = new JsWritableStream(
			new JsObject(
				array(
					'start' => static fn () => $started,
					'write' => ! $transform instanceof \Closure ? $enqueue : static function ( $chunk ) use ( $transform, $transformer, $controller, $fail ) {
						try {
							$result = Js::invokeWithReceiver( $transform, $transformer, array( $chunk, $controller ) );
						} catch ( JsError $error ) {
							$fail( Js::thrownValue( $error ) );
						}
						return JsPromise::from( $result )->then( null, $fail );
					},
					'close' => function () use ( $flush, $transformer, $controller, $fail ) {
						if ( ! $flush instanceof \Closure ) {
							return $this->readable->finish_transform();
						}
						try {
							$done = Js::invokeWithReceiver( $flush, $transformer, array( $controller ) );
						} catch ( JsError $error ) {
							$fail( Js::thrownValue( $error ) );
						}
						return JsPromise::from( $done )->then( fn () => $this->readable->finish_transform(), $fail );
					},
					'abort' => $this->readable->error( ... ),
				)
			),
			$writable_strategy
		);
		$started->resolve( $start instanceof \Closure ? Js::invokeWithReceiver( $start, $transformer, array( $controller ) ) : JsUndefined::Value );
	}

	private static function strategy( mixed $strategy, int|float $default_hwm, string $name ): JsObject {
		if ( JsUndefined::Value === $strategy ) {
			return new JsObject( array( 'highWaterMark' => $default_hwm ) ); }
		if ( ! Js::is_object_value( $strategy ) ) {
			throw new JsError( "TransformStream $name must be an object", 'TypeError' ); }
		$mark = Js::dynamicGet( $strategy, 'highWaterMark' );
		$size = Js::dynamicGet( $strategy, 'size' );
		if ( JsUndefined::Value !== $mark ) {
			$mark = Js::toNumber( $mark );
			if ( is_nan( $mark ) || $mark < 0 ) {
				throw new JsError( 'Invalid highWaterMark', 'RangeError' ); }
		} else {
			$mark = $default_hwm;
		}
		if ( JsUndefined::Value !== $size ) {
			throw new JsError( 'Custom size() strategies are not supported', 'TypeError' ); }
		return new JsObject( array( 'highWaterMark' => $mark ) );
	}

	public function get( string $key ): mixed {
		return match ( $key ) {
			'readable' => $this->readable,
			'writable' => $this->writable,
			default => JsUndefined::Value,
		};
	}
}
