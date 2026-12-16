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

	public function __construct( mixed $transformer = JsUndefined::Value ) {
		$transformer = JsUndefined::Value === $transformer ? new JsObject() : $transformer;
		if ( null === $transformer || ! in_array( Js::typeOf( $transformer ), array( 'object', 'function' ), true ) ) {
			throw new JsError( 'TransformStream transformer must be an object', 'TypeError' );
		}

		$method = static function ( string $name ) use ( $transformer ): ?\Closure {
			$value = Js::dynamicGet( $transformer, $name );
			if ( 'start' === $name ? JsUndefined::Value === $value : ! Js::truthy( $value ) ) {
				return null;
			}
			if ( ! $value instanceof \Closure ) {
				throw new JsError( "TransformStream transformer $name is not a function", 'TypeError' );
			}
			return $value;
		};
		$start     = $method( 'start' );
		$transform = $method( 'transform' );
		$flush     = $method( 'flush' );

		$started             = new JsPromise();
		$readable_controller = null;
		$this->readable      = new JsReadableStream(
			new JsObject(
				array(
					'start' => static function ( $controller ) use ( &$readable_controller, $started ) {
						$readable_controller = $controller;
						return $started; },
				)
			),
			new JsObject( array( 'highWaterMark' => 0 ) )
		);
		$controller          = new JsObject(
			array(
				'enqueue'   => static function ( mixed $chunk = JsUndefined::Value ) use ( &$readable_controller ) {
					return Js::dynamicCallMethod( $readable_controller, 'enqueue', new JsArray( array( $chunk ) ) );
				},
				'error'     => static function ( mixed $reason = JsUndefined::Value ) use ( &$readable_controller ) {
					return Js::dynamicCallMethod( $readable_controller, 'error', new JsArray( array( $reason ) ) );
				},
				'terminate' => static function () use ( &$readable_controller ) {
					return Js::dynamicCallMethod( $readable_controller, 'close', new JsArray() );
				},
			)
		);
		$started->resolve( null === $start ? JsUndefined::Value : Js::invokeWithReceiver( $start, $transformer, array( $controller ) ) );

		$fail = static function ( mixed $reason ) use ( &$readable_controller ): never {
			Js::dynamicCallMethod( $readable_controller, 'error', new JsArray( array( $reason ) ) );
			throw Js::throwable( $reason );
		};

		$this->writable = new JsWritableStream(
			new JsObject(
				array(
					'start' => static fn (): JsPromise => $started,
					'write' => static function ( $chunk ) use ( $transform, $transformer, $controller, $fail ) {
						if ( null === $transform ) {
							return Js::dynamicCallMethod( $controller, 'enqueue', new JsArray( array( $chunk ) ) ); }
						try {
							$result = Js::invokeWithReceiver( $transform, $transformer, array( $chunk, $controller ) );
						} catch ( JsError $error ) {
							$fail( Js::thrownValue( $error ) );
						}
						return JsPromise::from( $result )->then( null, $fail );
					},
					'close' => static function () use ( $flush, $transformer, $controller, &$readable_controller, $fail ) {
						try {
							$done = null === $flush ? JsUndefined::Value : Js::invokeWithReceiver( $flush, $transformer, array( $controller ) );
						} catch ( JsError $error ) {
							$fail( Js::thrownValue( $error ) );
						}
						return JsPromise::from( $done )->then(
							static function () use ( &$readable_controller ) {
								Js::dynamicCallMethod( $readable_controller, 'close', new JsArray() );
								return JsUndefined::Value;
							},
							$fail
						);
					},
					'abort' => static function ( $reason ) use ( &$readable_controller ) {
						return Js::dynamicCallMethod( $readable_controller, 'error', new JsArray( array( $reason ) ) );
					},
				)
			)
		);
	}

	public function get( string $key ): mixed {
		return match ( $key ) {
			'readable' => $this->readable,
			'writable' => $this->writable,
			default => JsUndefined::Value,
		};
	}
}
